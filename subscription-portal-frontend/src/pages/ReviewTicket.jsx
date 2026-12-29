import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import axios from 'axios';
import { ArrowLeft, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { API_URL } from '../config';
import { CustomerSection, DecisionForm, Detail, formatTime, Photos, Section, Steps, Timeline } from '../components/TicketPanel';
import TicketStatusBadge from '../components/TicketStatusBadge';
import SkeletonLoader from '../components/SkeletonLoader';
import useLiveData, { agoText, deviceStatus } from '../hooks/useLiveData';
import { buildSteps, errorMessage, RELAY_SKIPPED } from './technician/jobHelpers';
import { statusOf, TYPES, typeOf } from '../utils/tickets';
import '../tickets.css';

const get = async (path) => (await axios.get(`${API_URL}${path}`, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } })).data;

const tone = (good, text) => <span className={good ? 'rv-good' : 'rv-bad'}>{text}</span>;

// What the fitted device reports now, refreshed every 30 seconds
function DeviceHealth({ job }) {
  const { live, loading, fetching, error, reload } = useLiveData(job.id);
  const relayStep = job.step_checklist?.steps.find(s => s.key === 'RELAY');
  const relayTest = !relayStep || relayStep.status !== 'COMPLETED' ? 'Not done' : relayStep.notes === RELAY_SKIPPED ? 'Skipped' : 'Passed';
  const sims = [...new Set((job.devicesToFit || []).map(d => d.sim_number).filter(Boolean))].join(', ');
  const status = deviceStatus(live);
  return (
    <Section title="Device health" aside={<button type="button" className="btn btn-link btn-sm p-0" onClick={reload} disabled={fetching} aria-label="Reload device health"><RefreshCw size={15} /></button>}>
      {loading ? <div className="placeholder-glow" role="status" aria-label="Loading device data"><span className="placeholder col-12 mb-2" /><span className="placeholder col-8" /></div> : (
        <>
          {error ? <p className="text-danger" role="alert">{error} <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={reload}>Retry</button></p>
            : !live && <p className="tk-muted">No GPS data for this vehicle yet.</p>}
          {live?.simulator && <p className="alert alert-warning py-2 px-3 small">Simulated test data, not the real device.</p>}
          <dl className="tp-details">
            {live && (
              <>
                <Detail label="Device status">{tone(status === 'Active', status)}</Detail>
                <Detail label="Last packet">{agoText(live.age)}</Detail>
                <Detail label="Power">{tone(live.external_power, live.external_power ? 'True' : 'False')}</Detail>
                <Detail label="Ignition">{live.ignition === null ? 'Unknown' : live.ignition ? 'On' : 'Off'}</Detail>
                <Detail label="Relay">{{ off: 'Normal', on: tone(false, 'Engine cut') }[live.relay_status] || 'Not reported'}</Detail>
              </>
            )}
            <Detail label="Relay test">{relayTest}</Detail>
            {live && <Detail label="Fuel sensor">{live.fuel_sensor === 'Error' ? tone(false, 'Error') : live.fuel_sensor}</Detail>}
            <Detail label="SIM">{sims}</Detail>
            {live && <Detail label="Location" wide>{live.place || (live.latitude !== null ? `${live.latitude.toFixed(5)}, ${live.longitude.toFixed(5)}` : 'No GPS fix')}</Detail>}
          </dl>
        </>
      )}
    </Section>
  );
}

// Why the job can't be approved yet; the server checks the same
function approvalBlock(job, steps) {
  if (!job.step_checklist) return '';
  if (steps.some(s => !s.done)) return 'Every step must be done first.';
  if (steps.some(s => s.photos.some(p => !p.optional && !p.uploaded))) return 'Every mandatory photo must be uploaded first.';
  const linked = (id) => (job.devicesToFit || []).some(d => d.id === id && d.inventory_id);
  if (steps.some(s => s.data.needs_device === 'required' && !linked(s.data.device_id))) return 'A device must be linked first.';
  return '';
}

function Review({ job, onDecided }) {
  const [decision, setDecision] = useState(null);
  const steps = buildSteps(job);
  const type = typeOf(job);
  const devices = job.devicesToFit || [];
  const submitted = [...(job.history || [])].reverse().find(h => h.status === 'Waiting Approval');
  const block = approvalBlock(job, steps);
  const waiting = statusOf(job) === 'review';

  return (
    <div className="rv-page">
      <div>
        <Steps job={job} steps={steps} />
        <Photos job={job} steps={steps} />
      </div>
      <div className="rv-side">
        {decision ? <DecisionForm job={job} decision={decision} onBack={() => setDecision(null)} onDone={onDecided} /> : (
          <Section title="Decision">
            {!waiting ? <p className="tk-muted mb-0">This job is not waiting for a review now.</p> : (
              <>
                <div className="d-flex gap-2">
                  <button type="button" className="btn btn-outline-danger flex-fill" onClick={() => setDecision('rework')}>Send back</button>
                  <button type="button" className="btn btn-success flex-fill" onClick={() => setDecision('approve')} disabled={Boolean(block)}>Approve</button>
                </div>
                {block && <p className="tk-muted mt-2 mb-0">{block}</p>}
              </>
            )}
          </Section>
        )}
        {job.truck_number && <DeviceHealth job={job} />}
        <Section title="Job details">
          <dl className="tp-details">
            <Detail label="Job type">{TYPES[type]}</Detail>
            <Detail label="Technician">{job.technician_name}</Detail>
            <Detail label="Submitted">{submitted && formatTime(submitted.created_at)}</Detail>
            <Detail label="Due date">{job.eta && formatTime(job.eta)}</Detail>
            <Detail label="Devices" wide>{devices.map(d => <span key={d.id} className="d-block">{d.device_name}{(d.imei || d.mac_id) && <span className="tk-muted"> · {d.imei || d.mac_id}</span>}</span>)}</Detail>
            {job.step_checklist?.service_lines.length > 0 && <Detail label="Issue" wide>{job.step_checklist.service_lines.join(', ')}</Detail>}
            {job.remarks && <Detail label="Note" wide>{job.remarks}</Detail>}
          </dl>
        </Section>
        <CustomerSection job={job} />
        <Timeline history={job.history || []} />
      </div>
    </div>
  );
}

/** One submitted job on its own page, with "Job 2 of 5" to move through the jobs waiting for a review. */
export default function ReviewTicket() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [job, setJob] = useState(null);
  const [queue, setQueue] = useState([]); // ids of the submitted jobs, oldest first
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const [details, projects] = await Promise.all([get(`/projects/${id}`), get('/projects')]);
      setJob(details);
      setQueue(projects.filter(p => p.status === 'Waiting Approval').sort((a, b) => new Date(a.created_at) - new Date(b.created_at)).map(p => p.id));
    } catch (err) {
      setError(errorMessage(err, 'Failed to load the job'));
    }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const position = queue.indexOf(id);
  const open = (jobId) => navigate(jobId ? `/tickets-review/${jobId}` : '/tickets-review');
  const decided = () => open(queue[position + 1] || queue.find(q => q !== id));

  if (error) {
    return <div className="tk-empty" role="alert"><p className="text-danger">{error}</p><button type="button" className="btn btn-outline-secondary btn-sm" onClick={load}>Retry</button></div>;
  }
  if (!job || job.id !== id) return <SkeletonLoader type="detail" />;
  return (
    <div className="container-fluid py-4">
      <header className="rv-head">
        <Link to="/tickets-review" className="btn btn-outline-secondary btn-sm" aria-label="Back to Tickets Review"><ArrowLeft size={16} /></Link>
        <h2>{job.truck_number || job.customer_name} <span className="tk-muted small">{job.assignment_id}</span></h2>
        <TicketStatusBadge row={{ status: statusOf(job), type: typeOf(job) }} />
        {position !== -1 && (
          <nav aria-label="Jobs waiting for a review">
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => open(queue[position - 1])} disabled={position === 0} aria-label="Previous job"><ChevronLeft size={16} /></button>
            <span>Job {position + 1} of {queue.length}</span>
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => open(queue[position + 1])} disabled={position === queue.length - 1} aria-label="Next job"><ChevronRight size={16} /></button>
          </nav>
        )}
      </header>
      <Review key={id} job={job} onDecided={decided} />
    </div>
  );
}
