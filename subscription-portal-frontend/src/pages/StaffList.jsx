import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { ChevronLeft, ChevronRight, Download, HardHat, Plus, Search, UserRoundCheck, Users } from 'lucide-react';
import { API_URL } from '../config';
import { useAuth } from '../App';
import AddTechnicianModal from '../components/AddTechnicianModal';
import Availability from '../components/Availability';
import SkeletonLoader from '../components/SkeletonLoader';
import StaffActions from '../components/StaffActions';
import StaffAvatar from '../components/StaffAvatar';
import { showToast } from '../utils/alerts';
import exportCsv from '../utils/exportCsv';
import { TICKET_COUNTS, countTickets, isOnline, openTickets } from '../utils/technicians';
import '../technician.css';

const PAGE_SIZE = 10;
const get = async (path) => (await axios.get(`${API_URL}${path}`, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } })).data || [];
const rupees = (value) => `₹${Number(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// The database saves India time and it arrives as "…Z", so it is shown in UTC to keep the saved date
const savedDate = (value) => (value ? new Date(value).toLocaleDateString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' }) : 'None yet');

// Staff of one role with their tickets counted. owner: the ticket's field that holds the person
const loadWithTickets = (role, owner) => async () => {
  const [users, tickets] = await Promise.all([get('/auth/users'), get('/projects')]);
  return users.filter(u => u.role === role).map(u => ({ ...u, ...countTickets(tickets.filter(t => String(t[owner]) === String(u.id))) }));
};
const byName = { label: 'Name A–Z', compare: (a, b) => a.name.localeCompare(b.name) };
const ticketSorts = {
  name: byName,
  busiest: { label: 'Most open tickets', compare: (a, b) => openTickets(b) - openTickets(a) },
  free: { label: 'Fewest open tickets', compare: (a, b) => openTickets(a) - openTickets(b) }
};
const STATUSES = [
  { value: 'all', label: 'All Status', match: () => true },
  { value: 'active', label: 'Active', match: s => Boolean(s.is_active) },
  { value: 'inactive', label: 'Inactive', match: s => !s.is_active }
];

const KINDS = {
  sales: {
    title: 'Sales Staff Management', icon: Users, text: 'Manage sales team, view performance and control access', add: 'Add Sales Staff', file: 'Sales_Staff',
    load: () => get('/auth/users/sales-summary'),
    columns: [
      { key: 'customers', label: 'Customers' },
      { key: 'proformas', label: 'Proformas' },
      { key: 'invoices', label: 'Invoices' },
      { key: 'invoice_value', label: 'Invoice Value', format: rupees },
      { key: 'last_invoice_at', label: 'Last Invoice', format: savedDate, inFile: true }
    ],
    groups: [
      { value: 'all', label: 'All Staff', match: () => true },
      ...['Sales Admin', 'Sales Executive'].map(role => ({ value: role, label: role, match: s => s.role === role }))
    ],
    sorts: {
      name: byName,
      value: { label: 'Highest invoice value', compare: (a, b) => b.invoice_value - a.invoice_value },
      recent: { label: 'Latest invoice', compare: (a, b) => new Date(b.last_invoice_at || 0) - new Date(a.last_invoice_at || 0) }
    }
  },
  admin: {
    title: 'Admin Staff Management', icon: UserRoundCheck, text: 'Manage admins, view their tickets and control access', add: 'Add Admin', file: 'Admin_Staff',
    load: loadWithTickets('Admin', 'current_coordinator_id'), columns: TICKET_COUNTS, sorts: ticketSorts
  },
  technicians: {
    title: 'Technician Staff Management', icon: HardHat, text: 'Manage technicians, view their workload and control access', add: 'Add Technician', file: 'Technicians',
    load: loadWithTickets('Technician', 'technician_id'), columns: TICKET_COUNTS, sorts: ticketSorts, showAvailability: true,
    groups: [
      { value: 'all', label: 'All Staff', match: () => true },
      { value: 'online', label: 'Online', match: isOnline },
      { value: 'offline', label: 'Offline', match: s => !isOnline(s) }
    ]
  }
};

const Choice = ({ label, value, options, onChange }) => (
  <select className="form-select form-control-premium" aria-label={label} value={value} onChange={e => onChange(e.target.value)}>
    {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
  </select>
);

/** The STAFF pages. kind: 'sales', 'admin' or 'technicians'. */
export default function StaffList({ kind }) {
  const { title, icon: Icon, text, add, file, load: loadStaff, columns, groups, sorts, showAvailability } = KINDS[kind];
  const { checkPermission } = useAuth();
  const [staff, setStaff] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [page, setPage] = useState(1);
  const [view, setView] = useState({ search: '', group: 'all', status: 'all', sort: 'name' });
  const choose = (field) => (value) => { setView(prev => ({ ...prev, [field]: value })); setPage(1); };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setStaff(await loadStaff());
      setError('');
    } catch (err) {
      setError(err.response?.data?.message || err.response?.data?.error || 'Failed to load the staff list');
    } finally {
      setLoading(false);
    }
  }, [loadStaff]);
  useEffect(() => { load(); }, [load]);
  const change = (id, changes) => setStaff(prev => prev.map(s => (s.id === id ? { ...s, ...changes } : s)));
  const canManage = checkPermission('users.invite') || checkPermission('users.status') || (kind === 'technicians' && checkPermission('users.invite_technician'));

  if (loading) return <SkeletonLoader type="page" rows={6} cols={6} />;

  const term = view.search.trim().toLowerCase();
  const rows = staff
    .filter(groups?.find(g => g.value === view.group).match || (() => true))
    .filter(STATUSES.find(s => s.value === view.status).match)
    .filter(s => !term || `${s.name} ${s.email} ${s.mobile_number || ''}`.toLowerCase().includes(term))
    .sort(sorts[view.sort].compare);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const start = (current - 1) * PAGE_SIZE;
  const shown = rows.slice(start, start + PAGE_SIZE);

  const download = () => exportCsv(file, [
    { label: 'Name', value: s => s.name }, { label: 'Email', value: s => s.email }, { label: 'Role', value: s => s.role }, { label: 'Phone', value: s => s.mobile_number },
    ...(showAvailability ? [{ label: 'Availability', value: s => (isOnline(s) ? 'Online' : 'Offline') }] : []),
    ...columns.map(c => ({ label: c.label, value: s => (c.inFile ? c.format(s[c.key]) : s[c.key]) })), // amounts stay plain numbers
    { label: 'Status', value: s => (s.is_active ? 'Active' : 'Inactive') }
  ], rows);

  return (
    <div className="staff-page">
      <header className="staff-head">
        <span className="staff-head-icon"><Icon size={26} /></span>
        <div><h2>{title}</h2><p>{text}</p></div>
        {checkPermission('users.invite') ? (
          <Link to="/users" className="btn btn-primary"><Plus size={18} /> {add}</Link>
        ) : kind === 'technicians' && checkPermission('users.invite_technician') && ( // an Admin: technicians only, added here
          <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={18} /> {add}</button>
        )}
      </header>

      <div className="glass-card staff-card">
        <div className="staff-tools">
          <div className="staff-search">
            <Search className="tech-search-icon" size={18} />
            <input className="form-control form-control-premium" placeholder="Search by name, email or phone..." aria-label="Search staff" value={view.search} onChange={e => choose('search')(e.target.value)} />
          </div>
          {groups && <Choice label="Staff" value={view.group} options={groups} onChange={choose('group')} />}
          <Choice label="Status" value={view.status} options={STATUSES} onChange={choose('status')} />
          <Choice label="Sort" value={view.sort} options={Object.entries(sorts).map(([value, { label }]) => ({ value, label }))} onChange={choose('sort')} />
          <button type="button" className="btn staff-export" disabled={rows.length === 0} onClick={download}><Download size={17} /> Export</button>
        </div>

        {error ? (
          <div className="text-center py-5" role="alert">
            <p className="text-danger">{error}</p>
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={load}>Try again</button>
          </div>
        ) : rows.length === 0 ? (
          <div className="text-center py-5 text-muted">{staff.length === 0 ? 'No staff added yet' : 'No staff match'}</div>
        ) : (
          <>
            <div className="table-responsive staff-list">
              <table className="table align-middle mb-0">
                <thead><tr>
                  <th>Name</th>
                  <th>Phone</th>
                  {showAvailability && <th>Availability</th>}
                  {columns.map(c => <th key={c.key}>{c.label}</th>)}
                  <th className="staff-status">Status</th>
                  {canManage && <th className="text-end">Actions</th>}
                </tr></thead>
                <tbody>
                  {shown.map(s => (
                    <tr key={s.id} className={s.is_active ? '' : 'is-inactive'}>
                      <td className="staff-name"><div><StaffAvatar user={s} /><div><strong>{s.name}</strong><small>{s.email}</small><span className="staff-role">{s.role}</span></div></div></td>
                      <td className="staff-line" data-label="Phone">{s.mobile_number || '—'}</td>
                      {showAvailability && <td className="staff-line" data-label="Availability"><Availability technician={s} /></td>}
                      {columns.map(c => <td key={c.key} data-label={c.label}>{c.format ? c.format(s[c.key]) : s[c.key]}</td>)}
                      <td className="staff-status"><span className={`tech-status ${s.is_active ? 'success' : ''}`}>{s.is_active ? 'Active' : 'Inactive'}</span></td>
                      {canManage && <td className="staff-menu text-end"><StaffActions person={s} staff={staff} columns={columns} onChanged={change} /></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <footer className="staff-foot">
              <span>Showing {start + 1} – {start + shown.length} of {rows.length} records</span>
              <nav aria-label="Pages">
                <button type="button" disabled={current === 1} onClick={() => setPage(current - 1)} aria-label="Previous page"><ChevronLeft size={17} /></button>
                {Array.from({ length: pages }, (_, i) => i + 1).filter(n => Math.abs(n - current) <= 2).map(n => (
                  <button key={n} type="button" className={n === current ? 'active' : ''} aria-current={n === current ? 'page' : undefined} onClick={() => setPage(n)}>{n}</button>
                ))}
                <button type="button" disabled={current === pages} onClick={() => setPage(current + 1)} aria-label="Next page"><ChevronRight size={17} /></button>
              </nav>
            </footer>
          </>
        )}
      </div>

      {adding && (
        <AddTechnicianModal technicians={staff} onClose={() => setAdding(false)}
          onAdded={(name) => { setAdding(false); showToast('Technician added', `${name} can sign in now`, 'success'); load(); }} />
      )}
    </div>
  );
}
