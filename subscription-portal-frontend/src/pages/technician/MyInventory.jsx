import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CircleCheckBig, Clock, Search } from 'lucide-react';
import { ErrorCard, JobStatus, ListLoading } from './TechnicianUi';
import { errorMessage, getMyDevices, isFinished } from './jobHelpers';

const TABS = [
  { id: 'progress', label: 'Progress', icon: Clock, match: d => !isFinished(d.project_status), empty: 'Devices on your current jobs appear here until the job is approved.' },
  { id: 'completed', label: 'Completed', icon: CircleCheckBig, match: d => isFinished(d.project_status), empty: 'Devices you install appear here once the job is approved.' }
];

/** Technician inventory (view only): the devices on this technician's jobs. */
export default function MyInventory() {
  const [devices, setDevices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tabId, setTabId] = useState('progress');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setDevices(await getMyDevices());
      setError('');
    } catch (err) {
      setError(errorMessage(err, 'Could not load your devices'));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const tab = TABS.find(t => t.id === tabId);
  const term = search.trim().toLowerCase();
  const items = devices.filter(tab.match).filter(d => !term
    || [d.device_name, d.imei, d.sim_number, d.truck_number].some(v => String(v || '').toLowerCase().includes(term)));

  if (loading) return <ListLoading />;
  if (error) return <ErrorCard message={error} onRetry={load} />;

  return (
    <>
      <div className="tech-segment" role="tablist" aria-label="Inventory">
        {TABS.map(({ id, label, icon: Icon, match }) => (
          <button key={id} type="button" role="tab" aria-selected={id === tabId} className={id === tabId ? 'active' : ''} onClick={() => setTabId(id)}>
            <Icon size={16} /> {label} <span>{devices.filter(match).length}</span>
          </button>
        ))}
      </div>
      <div className="position-relative mb-3">
        <Search className="tech-search-icon" size={16} />
        <input className="form-control ps-5" value={search} onChange={e => setSearch(e.target.value)} placeholder="Device, IMEI, SIM or vehicle" aria-label="Search my devices" />
      </div>
      {items.length === 0 ? (
        <div className="tech-card tech-empty">{term ? 'No devices match your search.' : tab.empty}</div>
      ) : items.map(d => (
        <Link key={d.id} to={`/my-tickets?ticket=${d.project_id}`} className="tech-card tech-card-body tech-device">
          <div className="d-flex justify-content-between gap-2 mb-2">
            <strong className="text-break">{d.device_name}</strong>
            <JobStatus status={d.project_status} />
          </div>
          <dl className="tech-rows">
            <div><dt>IMEI / serial</dt><dd className="font-monospace">{d.imei || '—'}</dd></div>
            {d.sim_number && <div><dt>SIM</dt><dd className="font-monospace">{d.sim_number}</dd></div>}
            <div><dt>Vehicle</dt><dd>{d.truck_number || '—'}</dd></div>
            <div><dt>Customer</dt><dd>{d.customer_name || '—'}</dd></div>
          </dl>
        </Link>
      ))}
    </>
  );
}
