import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { Search, ShoppingCart, UserPlus, UserRoundCheck } from 'lucide-react';
import { API_URL } from '../config';
import { useAuth } from '../App';
import SkeletonLoader from '../components/SkeletonLoader';
import StaffActions from '../components/StaffActions';
import { TICKET_COUNTS, countTickets, openTickets } from '../utils/technicians';

const get = async (path) => (await axios.get(`${API_URL}${path}`, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } })).data || [];
const rupees = (value) => `₹${Number(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// The database saves India time and it arrives as "…Z", so it is shown in UTC to keep the saved date
const savedDate = (value) => (value ? new Date(value).toLocaleDateString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' }) : 'None yet');
const byName = { label: 'Name A–Z', compare: (a, b) => a.name.localeCompare(b.name) };

const KINDS = {
  sales: {
    title: 'Sales', icon: ShoppingCart, text: 'Customers added and invoices made by each salesperson', add: 'Add sales staff', empty: 'No sales staff found', showRole: true,
    load: () => get('/auth/users/sales-summary'),
    columns: [
      { key: 'customers', label: 'Customers' },
      { key: 'proformas', label: 'Proformas' },
      { key: 'invoices', label: 'Invoices' },
      { key: 'invoice_value', label: 'Invoice value', format: rupees },
      { key: 'last_invoice_at', label: 'Last invoice', format: savedDate }
    ],
    sorts: {
      name: byName,
      value: { label: 'Highest invoice value', compare: (a, b) => b.invoice_value - a.invoice_value },
      recent: { label: 'Latest invoice', compare: (a, b) => new Date(b.last_invoice_at || 0) - new Date(a.last_invoice_at || 0) }
    }
  },
  admin: {
    title: 'Admin', icon: UserRoundCheck, text: 'Tickets each admin is handling', add: 'Add admin', empty: 'No admins found',
    load: async () => {
      const [users, tickets] = await Promise.all([get('/auth/users'), get('/projects')]);
      return users.filter(u => u.role === 'Admin').map(u => ({ ...u, ...countTickets(tickets.filter(t => String(t.current_coordinator_id) === String(u.id))) }));
    },
    columns: TICKET_COUNTS,
    sorts: {
      name: byName,
      busiest: { label: 'Most open tickets', compare: (a, b) => openTickets(b) - openTickets(a) },
      free: { label: 'Fewest open tickets', compare: (a, b) => openTickets(a) - openTickets(b) }
    }
  }
};

/** Super Admin's staff lists. kind: 'sales' or 'admin'. */
export default function StaffList({ kind }) {
  const { title, icon: Icon, text, add, empty, showRole, load: loadStaff, columns, sorts } = KINDS[kind];
  const { checkPermission } = useAuth();
  const [staff, setStaff] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('name');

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
  const canManage = checkPermission('users.invite') || checkPermission('users.status');

  if (loading) return <SkeletonLoader type="page" rows={6} cols={6} />;

  const term = search.trim().toLowerCase();
  const rows = staff.filter(s => !term || `${s.name} ${s.email} ${s.mobile_number || ''}`.toLowerCase().includes(term)).sort(sorts[sort].compare);

  return (
    <div className="container-fluid py-4">
      <div className="d-flex flex-wrap gap-2 justify-content-between align-items-center mb-4">
        <div>
          <h2 className="fw-extrabold text-primary mb-1 d-flex align-items-center gap-2"><Icon size={28} /> {title}</h2>
          <p className="text-muted mb-0">{text}</p>
        </div>
        {checkPermission('users.invite') && <Link to="/users" className="btn btn-primary d-flex align-items-center gap-2"><UserPlus size={16} /> {add}</Link>}
      </div>

      <div className="glass-card rounded-4 border p-3 p-md-4">
        <div className="staff-tools d-flex flex-wrap gap-3 mb-4">
          <div className="flex-grow-1 position-relative" style={{ maxWidth: '400px' }}>
            <Search className="position-absolute top-50 translate-middle-y text-muted" size={18} style={{ left: '15px' }} />
            <input className="form-control form-control-premium ps-5" placeholder="Name, email or phone" aria-label={`Search ${title}`} value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <select className="form-select form-control-premium" style={{ maxWidth: '220px' }} aria-label="Sort" value={sort} onChange={e => setSort(e.target.value)}>
            {Object.entries(sorts).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </div>

        {error ? (
          <div className="text-center py-4" role="alert">
            <p className="text-danger">{error}</p>
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={load}>Try again</button>
          </div>
        ) : rows.length === 0 ? (
          <div className="text-center py-4 text-muted">{empty}</div>
        ) : (
          <div className="table-responsive staff-list">
            <table className="table table-hover align-middle mb-0">
              <thead><tr>
                <th className="py-3 px-3" style={{ minWidth: 190 }}>Name</th>
                <th className="py-3 px-3">Phone</th>
                {columns.map(c => <th key={c.key} className="py-3 px-3 text-end text-nowrap">{c.label}</th>)}
                <th className="py-3 px-3">Status</th>
                {canManage && <th className="py-3 px-3 text-end">Actions</th>}
              </tr></thead>
              <tbody>
                {rows.map(s => (
                  <tr key={s.id} style={{ opacity: s.is_active ? 1 : 0.6 }}>
                    <td className="staff-name px-3 py-3"><div className="fw-semibold">{s.name}</div><div className="small text-muted text-break">{s.email}</div>{showRole && <div className="small text-muted">{s.role}</div>}</td>
                    <td className="staff-line px-3 py-3 text-nowrap" data-label="Phone">{s.mobile_number || '—'}</td>
                    {columns.map(c => <td key={c.key} data-label={c.label} className="px-3 py-3 text-end text-nowrap">{c.format ? c.format(s[c.key]) : s[c.key]}</td>)}
                    <td className="staff-status px-3 py-3"><span className={`badge rounded-pill ${s.is_active ? 'bg-success-subtle text-success' : 'bg-secondary-subtle text-secondary'}`}>{s.is_active ? 'Active' : 'Inactive'}</span></td>
                    {canManage && <td className="staff-menu px-3 py-3 text-end"><StaffActions person={s} staff={staff} onChanged={change} /></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
