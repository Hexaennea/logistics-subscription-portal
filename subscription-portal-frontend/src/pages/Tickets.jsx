import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { ChevronLeft, ChevronRight, MessageCircle, Pencil, Plus, Search } from 'lucide-react';
import { API_URL } from '../config';
import { useAuth } from '../App';
import CreateInvoiceModal from '../components/CreateInvoiceModal';
import InvoicePanel from '../components/InvoicePanel';
import InvoiceRequestPanel from '../components/InvoiceRequestPanel';
import TicketPanel from '../components/TicketPanel';
import StatusBadge from '../components/TicketStatusBadge';
import SkeletonLoader from '../components/SkeletonLoader';
import { showToast } from '../utils/alerts';
import { requestModels, requestStatus } from '../utils/invoiceRequests';
import { STATUSES, TYPES, canChangeTechnician, statusOf, typeOf } from '../utils/tickets';
import { dbTime, indiaTime } from '../utils/savedTime';
import '../tickets.css';

const PAGE_SIZE = 20;

const time = (value) => {
  const t = value ? new Date(value).getTime() : NaN;
  return Number.isNaN(t) ? null : t;
};
const SORTS = {
  // Invoices waiting for approval stay on top
  newest: { label: 'Newest first', compare: (a, b) => (b.status === 'approval') - (a.status === 'approval') || (time(b.created) || 0) - (time(a.created) || 0) },
  oldest: { label: 'Oldest first', compare: (a, b) => (time(a.created) || 0) - (time(b.created) || 0) },
  due: { label: 'Due soonest', compare: (a, b) => (time(a.due) ?? Infinity) - (time(b.due) ?? Infinity) || 0 }
};

const formatDate = (value) => (time(value) === null ? '—'
  : new Date(value).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }));

// "GPS Tracker, SIM" → the device models, without the SIM that comes with them
const modelsOf = (names) => {
  const all = String(names || '').split(', ').filter(Boolean);
  const devices = all.filter(name => !/\bsim\b/i.test(name));
  return devices.length ? devices : all;
};

// A ticket already given to (or rejected by) a technician
const fromProject = (p) => ({
  key: `ticket-${p.id}`, to: `/projects/${p.id}`, invoiceId: p.portal_invoice_id, code: p.assignment_id || '—', type: typeOf(p), status: statusOf(p),
  vehicle: p.truck_number, models: modelsOf(p.device_names), customer: p.customer_name,
  assignee: p.technician_name, admin: p.coordinator_name, created: dbTime(p.created_at), due: p.eta, unread: Number(p.unread_count) || 0
});

// An invoice whose devices or service work have no ticket yet. Until its order is confirmed
// (by the admin) nothing can be raised. `invoice` opens the invoice's panel.
const fromInvoice = (inv) => {
  const customer = inv.company_name || inv.client_name;
  const confirmed = Number(inv.order_confirmation) === 1;
  const base = {
    code: inv.invoice_number, status: confirmed ? 'needs_technician' : 'unconfirmed', customer, admin: inv.assigned_coordinator_name,
    created: dbTime(inv.created_at), due: indiaTime(inv.estimated_completion_date), unread: 0, toRaise: true, invoice: inv
  };
  const rows = [];
  const devicesLeft = Number(inv.total_devices) - Number(inv.assigned_devices);
  if (devicesLeft > 0) {
    rows.push({
      ...base, key: `devices-${inv.id}`, type: 'installation', count: devicesLeft, models: modelsOf(inv.device_names),
      note: `${devicesLeft} ${devicesLeft === 1 ? 'device' : 'devices'} to assign`
    });
  }
  if (inv.service_items && (inv.coordinator_status || 'pending') === 'pending') {
    rows.push({
      ...base, key: `service-${inv.id}`, type: 'service', count: Number(inv.service_devices) || 1, models: [inv.service_items],
      note: 'Service work'
    });
  }
  return rows;
};

// An urgent invoice the admin created, until the Super Admin approves it (then it is an invoice above).
// A rejected one stays for a week.
const REJECTED_DAYS = 7;
const fromRequest = (r) => ({
  key: `request-${r.id}`, code: 'Request', type: 'installation', status: requestStatus(r), note: 'Not an invoice yet', models: requestModels(r),
  customer: r.customer_name, admin: r.requested_by_name, created: r.created_at, due: r.eta, unread: 0, request: r
});
const listedRequest = (r) => r.status === 'pending'
  || (r.status === 'rejected' && Date.now() - time(r.reviewed_at) < REJECTED_DAYS * 86400000);

// 1 … 4 5 [6] 7 8 … 20
const pageItems = (page, total) => {
  const pages = [...new Set([1, total, page - 1, page, page + 1])].filter(p => p >= 1 && p <= total).sort((a, b) => a - b);
  return pages.flatMap((p, i) => (i > 0 && p - pages[i - 1] > 1 ? [`gap-${p}`, p] : [p]));
};

/**
 * Tickets of the Admin: their installation and service jobs. Invoices the Super Admin
 * assigned to them with devices still to fit are listed too. Every row opens in the panel on the right.
 * A Super Admin sees the tickets of every Admin, with their name.
 */
export default function Tickets() {
  const { checkPermission, user } = useAuth();
  const allAdmins = user?.role === 'Super Admin';
  const navigate = useNavigate();
  const location = useLocation();
  const { id: openTicket } = useParams(); // /projects/:id opens the ticket's panel over the list
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState({ search: '', status: '', type: '', model: '', sort: 'newest' });
  const [page, setPage] = useState(1);
  const [openInvoice, setOpenInvoice] = useState(null); // a row to raise, shown in the invoice panel
  const [openRequest, setOpenRequest] = useState(null); // an invoice waiting for approval
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const headers = { Authorization: `Bearer ${localStorage.getItem('portal_token')}` };
      const [projects, invoices, requests] = await Promise.all([
        axios.get(`${API_URL}/projects`, { headers, params: { include_cancelled: 1 } }),
        axios.get(`${API_URL}/invoices/pending-assignments`, { headers }),
        axios.get(`${API_URL}/invoice-requests`, { headers })
      ]);
      const list = [
        ...(projects.data || []).map(fromProject), ...(invoices.data || []).filter(inv => inv.assigned_coordinator_name).flatMap(fromInvoice),
        ...(requests.data || []).filter(listedRequest).map(fromRequest)
      ];
      setRows(list);
      setError('');
      return list;
    } catch (err) {
      setError(err.response?.data?.message || err.response?.data?.error || 'Failed to load tickets');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  // /projects?invoice=… (from a notification) opens that invoice, or its ticket once it has one
  const [searchParams] = useSearchParams();
  const wanted = searchParams.get('invoice');
  useEffect(() => {
    if (!wanted) return undefined;
    let active = true;
    load().then(list => { // read again: the invoice may be newer than the list
      if (!active || !list) return;
      const row = list.find(r => r.toRaise && [r.invoice.id, r.code].includes(wanted))
        || list.find(r => [r.invoiceId, r.code].includes(wanted));
      navigate(row && !row.toRaise ? row.to : '/projects', { replace: true });
      if (row?.toRaise) setOpenInvoice(row);
      if (!row) showToast('Ticket not found', 'This invoice is no longer in your tickets.', 'info');
    });
    return () => { active = false; };
  }, [wanted, load, navigate]);

  // /projects?request=… (from a notification) opens the rejected invoice with its reason
  const wantedRequest = searchParams.get('request');
  useEffect(() => {
    if (!wantedRequest) return undefined;
    let active = true;
    load().then(list => {
      if (!active || !list) return;
      const row = list.find(r => r.request?.id === wantedRequest);
      navigate('/projects', { replace: true });
      if (row) setOpenRequest(row.request);
      else showToast('Invoice not found', 'This request is no longer in your list.', 'info');
    });
    return () => { active = false; };
  }, [wantedRequest, load, navigate]);

  const changed = () => { load(); window.dispatchEvent(new Event('tickets-changed')); };

  const setFilter = (name) => (e) => {
    setFilters(prev => ({ ...prev, [name]: e.target.value }));
    setPage(1);
  };

  const models = useMemo(() => [...new Set(rows.flatMap(r => (r.type === 'installation' ? r.models : [])))].sort(), [rows]);

  const search = filters.search.trim().toLowerCase();
  const has = (value, term) => String(value || '').toLowerCase().includes(term);
  const visible = rows
    .filter(r => (!filters.status || r.status === filters.status)
      && (!filters.type || r.type === filters.type)
      && (!filters.model || r.models.includes(filters.model))
      && (!search || [r.vehicle, r.code, r.customer, r.assignee, allAdmins && r.admin].some(v => has(v, search))))
    .sort(SORTS[filters.sort].compare);
  const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const shown = visible.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  const canRaise = checkPermission('devices.create');
  const open = (row) => (row.request ? setOpenRequest(row.request) : row.toRaise ? setOpenInvoice(row) : navigate(row.to));
  const code = (row) => (row.toRaise || row.request
    ? <button type="button" className="tk-code">{row.code}</button> // the row's click opens it
    : <Link to={row.to} className="tk-code" onClick={e => e.stopPropagation()}>{row.code}</Link>);
  const vehicle = (row) => (
    <>
      {row.vehicle || <span className="tk-muted">{row.note || 'No vehicle'}</span>}
      {row.unread > 0 && <span className="tk-unread" title={`${row.unread} unread messages`}><MessageCircle size={11} /> {row.unread}</span>}
    </>
  );
  const assignee = (row) => (
    <span className="tk-assignee">
      {row.assignee || <span className="tk-muted">Nobody yet</span>}
      {!row.toRaise && !row.request && canChangeTechnician(row.status) && (
        <button
          type="button" title={row.assignee ? 'Change technician' : 'Assign technician'}
          aria-label={`${row.assignee ? 'Change' : 'Assign'} technician of ${row.code}`}
          onClick={e => { e.stopPropagation(); navigate(row.to, { state: { pickTechnician: true } }); }}
        ><Pencil size={14} /></button>
      )}
    </span>
  );

  if (loading && rows.length === 0) return <SkeletonLoader type="page" rows={8} cols={7} />;

  return (
    <div className="container-fluid py-4">
      <div className="tk-filters">
        <div className="tk-search">
          <Search size={16} />
          <input className="form-control" value={filters.search} onChange={setFilter('search')} placeholder={allAdmins ? 'Vehicle, invoice, customer, technician or admin' : 'Vehicle, invoice, customer or technician'} aria-label="Search tickets" />
        </div>
        <select className="form-select" value={filters.status} onChange={setFilter('status')} aria-label="Status">
          <option value="">All statuses</option>
          {Object.entries(STATUSES).map(([key, s]) => <option key={key} value={key}>{s.label}</option>)}
        </select>
        <select className="form-select" value={filters.type} onChange={setFilter('type')} aria-label="Job type">
          <option value="">All job types</option>
          {Object.entries(TYPES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <select className="form-select" value={filters.model} onChange={setFilter('model')} aria-label="Device model">
          <option value="">All device models</option>
          {models.map(name => <option key={name}>{name}</option>)}
        </select>
        {/* A Super Admin creates invoices on the Invoices page, without an approval */}
        {!allAdmins && checkPermission('invoices.create') && (
          <button type="button" className="btn btn-primary d-inline-flex align-items-center justify-content-center gap-1 text-nowrap" onClick={() => setCreating(true)}><Plus size={16} /> Create invoice</button>
        )}
        <select className="form-select tk-sort" value={filters.sort} onChange={setFilter('sort')} aria-label="Sort">
          {Object.entries(SORTS).map(([key, s]) => <option key={key} value={key}>{s.label}</option>)}
        </select>
      </div>

      <div className="tk-card">
        {error ? (
          <div className="tk-empty" role="alert">
            <p className="text-danger">{error}</p>
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={load} disabled={loading}>Try again</button>
          </div>
        ) : shown.length === 0 ? (
          <div className="tk-empty">No tickets match these filters.</div>
        ) : (
          <>
            <div className="tk-scroll">
              <table className="tk-table">
                <thead><tr><th>ID</th><th>Vehicle</th><th>Device model</th><th>Status</th><th>Customer</th>{allAdmins && <th>Admin</th>}<th>Technician</th><th>Created</th><th>Due date</th></tr></thead>
                <tbody>
                  {shown.map(row => (
                    <tr key={row.key} onClick={() => open(row)} className="clickable">
                      <td>{code(row)}</td>
                      <td className="tk-vehicle">{vehicle(row)}</td>
                      <td><span className="tk-clip" title={row.models.join(', ')}>{row.models.join(', ') || '—'}</span></td>
                      <td><StatusBadge row={row} /></td>
                      <td><span className="tk-clip" title={row.customer}>{row.customer || '—'}</span></td>
                      {allAdmins && <td>{row.admin || <span className="tk-muted">Unassigned</span>}</td>}
                      <td>{assignee(row)}</td>
                      <td className="text-nowrap">{formatDate(row.created)}</td>
                      <td className="text-nowrap">{formatDate(row.due)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="tk-list">
              {shown.map(row => (
                <li key={row.key} onClick={() => open(row)}>
                  <div>{code(row)} · <strong>{vehicle(row)}</strong></div>
                  <div className="tk-muted text-truncate">{[row.models.join(', '), row.customer].filter(Boolean).join(' · ')}</div>
                  <StatusBadge row={row} />
                  <dl>
                    {allAdmins && <div><dt>Admin</dt><dd>{row.admin || 'Unassigned'}</dd></div>}
                    <div><dt>Technician</dt><dd>{assignee(row)}</dd></div>
                    <div><dt>Created</dt><dd>{formatDate(row.created)}</dd></div>
                    <div><dt>Due</dt><dd>{formatDate(row.due)}</dd></div>
                  </dl>
                </li>
              ))}
            </ul>
            <div className="tk-foot">
              <span><b>{(current - 1) * PAGE_SIZE + 1}–{(current - 1) * PAGE_SIZE + shown.length}</b> of <b>{visible.length}</b> {visible.length === 1 ? 'ticket' : 'tickets'}</span>
              {pages > 1 && (
                <nav aria-label="Pages">
                  <button type="button" onClick={() => setPage(current - 1)} disabled={current === 1} aria-label="Previous page"><ChevronLeft size={16} /></button>
                  {pageItems(current, pages).map(p => (typeof p === 'number'
                    ? <button key={p} type="button" className={p === current ? 'active' : ''} aria-current={p === current ? 'page' : undefined} onClick={() => setPage(p)}>{p}</button>
                    : <span key={p} aria-hidden="true">…</span>))}
                  <button type="button" onClick={() => setPage(current + 1)} disabled={current === pages} aria-label="Next page"><ChevronRight size={16} /></button>
                </nav>
              )}
            </div>
          </>
        )}
      </div>

      <TicketPanel ticketId={openTicket} pickTechnician={Boolean(location.state?.pickTechnician)} onClose={() => navigate('/projects')} onChanged={changed} />
      <InvoiceRequestPanel request={openRequest} canDecide={allAdmins} onClose={() => setOpenRequest(null)} onDecided={() => { setOpenRequest(null); changed(); }} />
      {creating && (
        <CreateInvoiceModal
          onClose={() => setCreating(false)}
          onSent={(customer) => { setCreating(false); showToast('Sent for approval', `The Super Admin will check the invoice for ${customer}`, 'success'); load(); }}
        />
      )}
      <InvoicePanel row={openInvoice} canAssign={canRaise} onClose={() => setOpenInvoice(null)} onAssigned={() => { setOpenInvoice(null); changed(); }} />
    </div>
  );
}
