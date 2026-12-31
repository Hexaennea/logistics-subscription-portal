import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BellRing, CalendarDays, ChevronDown, ChevronRight, Clock, MessageCircle, Phone, Search } from 'lucide-react';
import JobScreen from './JobScreen';
import RejectForm from './RejectForm';
import { JobStatus, ErrorCard, ListLoading } from './TechnicianUi';
import { errorMessage, formatDate, getMyJobs, isFinished, jobStatus, setJobStatus, statusInfo, vehicleName } from './jobHelpers';
import { showToast } from '../../utils/alerts';
import { dbTime } from '../../utils/savedTime';

const REFRESH_MS = 60000; // a job just assigned shows up without a reload

const CHIPS = [
  { value: 'all', label: 'All', match: () => true },
  { value: 'assigned', label: 'Assigned', match: s => s === 'Accepted' },
  { value: 'progress', label: 'In progress', match: s => s === 'In Progress' },
  { value: 'rework', label: 'Rework', match: s => s === 'Changes Requested' },
  { value: 'review', label: 'Under admin review', match: s => s === 'Waiting Approval' },
  { value: 'done', label: 'Completed', match: isFinished },
  { value: 'cancelled', label: 'Cancelled', match: s => s === 'Cancelled' }
];

const minutesSince = (value) => {
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : Math.max(0, Math.floor((Date.now() - time) / 60000));
};
const ageLabel = (m) => (m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`);
const jobKind = (job) => (Number(job.is_service_project) ? 'Service' : 'Installation');
// "Installation in progress (GPS Tracker)": the status with the device model, without its SIM
const badgeLabel = (job) => {
  const status = jobStatus(job);
  const name = status === 'In Progress' ? `${jobKind(job)} in progress` : statusInfo(status).label;
  const model = String(job.device_names || '').split(', ').find(d => d && !/\bsim\b/i.test(d));
  return model ? `${name} (${model})` : name;
};

/**
 * My Tickets: new jobs to accept on top, then the technician's other jobs. ?ticket=<id> opens one.
 * technicianId, onOpenJob: the same list on the Technician Board, with the jobs of that technician. Only
 * the technician accepts and works on a job, so there a job opens with onOpenJob.
 */
export default function MyTickets({ technicianId = null, onOpenJob }) {
  const board = technicianId !== null;
  const [params, setParams] = useSearchParams();
  const openId = board ? null : params.get('ticket');
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [chip, setChip] = useState('all');
  const [showNew, setShowNew] = useState(!board);
  const [acceptingId, setAcceptingId] = useState(null);
  const [rejectJob, setRejectJob] = useState(null); // the new job being rejected

  const load = useCallback(async () => {
    try {
      const all = await getMyJobs();
      setJobs(technicianId === null ? all : all.filter(j => String(j.technician_id) === String(technicianId)));
      setError('');
    } catch (err) {
      setError(errorMessage(err, 'Could not load the tickets'));
    } finally {
      setLoading(false);
    }
  }, [technicianId]);

  useEffect(() => {
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    window.addEventListener('jobs-changed', load); // a job alert came in
    return () => { clearInterval(timer); window.removeEventListener('jobs-changed', load); };
  }, [load]);

  const openJob = (id) => (board ? onOpenJob(id) : setParams(id ? { ticket: id } : {}, { replace: true }));

  const accept = async (job) => {
    setAcceptingId(job.id);
    try {
      await setJobStatus(job.id, 'Accepted');
      await load();
      showToast('Job accepted', vehicleName(job), 'success');
    } catch (err) {
      showToast('Not accepted', errorMessage(err, 'Could not accept the job'), 'error');
    } finally {
      setAcceptingId(null);
    }
  };

  const rejected = () => {
    showToast('Job rejected', 'The admin gets your reason', 'success');
    setRejectJob(null);
    load();
  };

  const newJobs = jobs.filter(j => jobStatus(j) === 'Assigned');
  const term = search.trim().toLowerCase();
  const activeChip = CHIPS.find(c => c.value === chip);
  const myJobs = jobs.filter(j => jobStatus(j) !== 'Assigned' && activeChip.match(jobStatus(j))
    && (!term || [j.truck_number, j.assignment_id, j.customer_name].some(v => String(v || '').toLowerCase().includes(term))));

  return (
    <>
      {rejectJob && <RejectForm key={rejectJob.id} job={rejectJob} onCancel={() => setRejectJob(null)} onDone={rejected} onPage />}
      {loading ? <ListLoading /> : error && jobs.length === 0 ? <ErrorCard message={error} onRetry={load} /> : (
        <>
          <section className={`tech-new ${newJobs.length ? 'has-jobs' : ''}`} aria-labelledby="new-jobs">
            <button type="button" className="tech-new-head" disabled={!newJobs.length} aria-expanded={newJobs.length ? showNew : undefined} onClick={() => setShowNew(v => !v)}>
              <span className="tech-round"><BellRing size={20} /></span>
              <span className="flex-grow-1 text-start">
                <strong id="new-jobs">Available jobs {newJobs.length > 0 && <span className="tech-count">{newJobs.length}</span>}</strong>
                <small>{newJobs.length ? (board ? 'Not accepted yet' : `${newJobs.length} for you`) : 'Nothing waiting right now'}</small>
              </span>
              {newJobs.length > 0 && <ChevronDown size={20} style={{ transform: showNew ? 'rotate(180deg)' : 'none' }} />}
            </button>
            {showNew && newJobs.map(job => {
              // Minutes since the job was given to the technician
              const waited = job.assigned_seconds == null ? null : Math.floor(Math.max(0, job.assigned_seconds) / 60);
              const tone = waited === null || waited < 60 ? 'fresh' : waited < 1440 ? 'waiting' : 'late';
              return (
                <div key={job.id} className="tech-new-card">
                  <button type="button" className="tech-new-open" onClick={() => openJob(job.id)}>
                    <span className={`tech-age ${tone}`}>{waited === null ? 'New' : ageLabel(waited)}</span>
                    <span className="tech-min">
                      <strong className="d-block text-truncate">{vehicleName(job)}</strong>
                      <small className="d-block text-truncate">{jobKind(job)}{job.device_names ? ` · ${job.device_names}` : ''}</small>
                      {job.eta && <small><CalendarDays size={13} /> {formatDate(job.eta)}</small>}
                    </span>
                  </button>
                  {board ? <ChevronRight size={16} /> : (
                    <div className="tech-new-actions">
                      <button type="button" className="btn btn-outline-danger rounded-pill" onClick={() => setRejectJob(job)} disabled={acceptingId !== null}>Reject</button>
                      <button type="button" className="btn btn-primary rounded-pill" onClick={() => accept(job)} disabled={acceptingId !== null}>
                        {acceptingId === job.id ? 'Accepting…' : 'Accept'}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </section>

          <h2 className="tech-heading">{board ? 'Jobs' : 'My jobs'}</h2>
          <div className="position-relative mb-3">
            <Search className="tech-search-icon" size={16} />
            <input className="form-control" style={{ paddingLeft: 38 }} value={search} onChange={e => setSearch(e.target.value)} placeholder="Vehicle, ticket ID or customer" aria-label="Search tickets" />
          </div>
          <div className="tech-chips" role="group" aria-label="Ticket status">
            {CHIPS.map(c => (
              <button key={c.value} type="button" className={chip === c.value ? 'active' : ''} aria-pressed={chip === c.value} onClick={() => setChip(c.value)}>{c.label}</button>
            ))}
          </div>

          {myJobs.length === 0 ? (
            <div className="tech-card tech-empty">{chip === 'all' && !term ? 'No accepted jobs yet.' : 'No tickets match these filters.'}</div>
          ) : myJobs.map(job => {
            const pending = ['Accepted', 'In Progress', 'Changes Requested'].includes(jobStatus(job));
            const days = Math.floor((minutesSince(dbTime(job.created_at)) || 0) / 1440);
            return (
              <article key={job.id} className="tech-card tech-job" onClick={() => openJob(job.id)}>
                <div className="tech-card-body">
                  <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                    <h3>{vehicleName(job)}</h3>
                    <JobStatus status={jobStatus(job)} label={badgeLabel(job)} />
                  </div>
                  <dl className="tech-rows">
                    <div><dt>Assigned to</dt><dd>{job.technician_name || '—'}</dd></div>
                    <div><dt>Job completion due date</dt><dd>{formatDate(job.eta)}</dd></div>
                    <div><dt>Fleet owner phone number</dt><dd>
                      {job.customer_phone
                        ? <a className="tech-call" href={`tel:${job.customer_phone}`} onClick={e => e.stopPropagation()}><Phone size={16} /> Call fleet owner</a>
                        : <span className="text-muted">Not given</span>}
                    </dd></div>
                  </dl>
                </div>
                {pending && <p className="tech-pending"><Clock size={16} /> {jobKind(job)} pending since {days === 0 ? 'today' : `${days} ${days === 1 ? 'day' : 'days'}`}</p>}
                <button type="button" className="tech-job-open" onClick={e => { e.stopPropagation(); openJob(job.id); }} aria-label={`Open job ${vehicleName(job)}`}>
                  <span>{job.assignment_id ? `ID ${job.assignment_id}` : 'Open job'}</span>
                  <span className="d-flex align-items-center gap-2">
                    {job.unread_count > 0 && <span className="tech-count"><MessageCircle size={12} /> {job.unread_count}</span>}
                    <ChevronRight size={16} />
                  </span>
                </button>
              </article>
            );
          })}
        </>
      )}

      {openId && <JobScreen key={openId} jobId={openId} onClose={() => { openJob(null); load(); }} />}
    </>
  );
}
