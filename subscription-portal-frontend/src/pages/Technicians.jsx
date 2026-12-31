import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { HardHat, Search, UserPlus } from 'lucide-react';
import { API_URL } from '../config';
import { useAuth } from '../App';
import SkeletonLoader from '../components/SkeletonLoader';
import AddTechnicianModal from '../components/AddTechnicianModal';
import Availability from '../components/Availability';
import StaffActions from '../components/StaffActions';
import { showToast } from '../utils/alerts';
import { TICKET_COUNTS as COUNTS, countTickets, isOnline, openTickets as workload } from '../utils/technicians';

const SORTS = {
  name: { label: 'Name A–Z', compare: (a, b) => a.name.localeCompare(b.name) },
  busiest: { label: 'Most open tickets', compare: (a, b) => workload(b) - workload(a) },
  free: { label: 'Fewest open tickets', compare: (a, b) => workload(a) - workload(b) }
};

/** Technicians and how much work each one has, for choosing who gets the next ticket. */
export default function Technicians() {
  const { user, checkPermission } = useAuth();
  const [technicians, setTechnicians] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('name');
  const [availability, setAvailability] = useState('all'); // all, online, offline

  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const options = { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } };
      const [users, projects] = await Promise.all([
        axios.get(`${API_URL}/auth/users`, options),
        axios.get(`${API_URL}/projects`, options)
      ]);
      setTechnicians((users.data || []).filter(u => u.role === 'Technician').map(u => {
        const jobs = (projects.data || []).filter(p => String(p.technician_id) === String(u.id));
        return { ...u, ...countTickets(jobs) };
      }));
      setError('');
    } catch (err) {
      setError(err.response?.data?.message || err.response?.data?.error || 'Failed to load technicians');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  const change = (id, changes) => setTechnicians(prev => prev.map(t => (t.id === id ? { ...t, ...changes } : t)));
  const canManage = checkPermission('users.invite') || checkPermission('users.status');

  if (loading) return <SkeletonLoader type="page" rows={6} cols={6} />;

  const term = search.trim().toLowerCase();
  const rows = technicians
    .filter(t => availability === 'all' || isOnline(t) === (availability === 'online'))
    .filter(t => !term || `${t.name} ${t.email}`.toLowerCase().includes(term))
    .sort(SORTS[sort].compare);

  return (
    <div className="container-fluid py-4">
      <div className="d-flex flex-wrap gap-2 justify-content-between align-items-center mb-4">
        <div>
          <h2 className="fw-extrabold text-primary mb-1 d-flex align-items-center gap-2"><HardHat size={28} /> Technicians</h2>
          <p className="text-muted mb-0">{user?.role === 'Admin' ? 'Work each technician has on your tickets' : 'Workload of each technician'}</p>
        </div>
        {checkPermission('users.invite') ? (
          <Link to="/users" className="btn btn-primary d-flex align-items-center gap-2"><UserPlus size={16} /> Add technician</Link>
        ) : checkPermission('users.invite_technician') && ( // the coordinator: technicians only, added here
          <button type="button" className="btn btn-primary d-flex align-items-center gap-2" onClick={() => setAdding(true)}><UserPlus size={16} /> Add technician</button>
        )}
      </div>

      <div className="glass-card rounded-4 border p-3 p-md-4">
        <div className="staff-tools d-flex flex-wrap gap-3 mb-4">
          <div className="flex-grow-1 position-relative" style={{ maxWidth: '400px' }}>
            <Search className="position-absolute top-50 translate-middle-y text-muted" size={18} style={{ left: '15px' }} />
            <input className="form-control form-control-premium ps-5" placeholder="Name or email" aria-label="Search technicians" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <select className="form-select form-control-premium" style={{ maxWidth: '150px' }} aria-label="Availability" value={availability} onChange={e => setAvailability(e.target.value)}>
            <option value="all">Anyone</option>
            <option value="online">Online</option>
            <option value="offline">Offline</option>
          </select>
          <select className="form-select form-control-premium" style={{ maxWidth: '220px' }} aria-label="Sort" value={sort} onChange={e => setSort(e.target.value)}>
            {Object.entries(SORTS).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </div>

        {error ? (
          <div className="text-center py-4" role="alert">
            <p className="text-danger">{error}</p>
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={load}>Try again</button>
          </div>
        ) : rows.length === 0 ? (
          <div className="text-center py-4 text-muted">No technicians found</div>
        ) : (
          <div className="table-responsive staff-list">
            <table className="table table-hover align-middle mb-0">
              <thead><tr>
                <th className="py-3 px-3">Name</th>
                <th className="py-3 px-3">Availability</th>
                {COUNTS.map(c => <th key={c.key} className="py-3 px-3 text-end">{c.label}</th>)}
                <th className="py-3 px-3">Status</th>
                {canManage && <th className="py-3 px-3 text-end">Actions</th>}
              </tr></thead>
              <tbody>
                {rows.map(t => (
                  <tr key={t.id} style={{ opacity: t.is_active ? 1 : 0.6 }}>
                    <td className="staff-name px-3 py-3"><div className="fw-semibold">{t.name}</div><div className="small text-muted text-break">{t.email}</div></td>
                    <td className="staff-line px-3 py-3" data-label="Availability"><Availability technician={t} /></td>
                    {COUNTS.map(c => <td key={c.key} data-label={c.label} className="px-3 py-3 text-end">{t[c.key]}</td>)}
                    <td className="staff-status px-3 py-3"><span className={`badge rounded-pill ${t.is_active ? 'bg-success-subtle text-success' : 'bg-secondary-subtle text-secondary'}`}>{t.is_active ? 'Active' : 'Inactive'}</span></td>
                    {canManage && <td className="staff-menu px-3 py-3 text-end"><StaffActions person={t} staff={technicians} onChanged={change} /></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {adding && (
        <AddTechnicianModal
          technicians={technicians}
          onClose={() => setAdding(false)}
          onAdded={(name) => { setAdding(false); showToast('Technician added', `${name} can sign in now`, 'success'); load(); }}
        />
      )}
    </div>
  );
}
