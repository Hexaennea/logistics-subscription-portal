import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Offcanvas } from 'react-bootstrap';
import axios from 'axios';
import { ArrowLeft, ChevronRight, Mail, Search, Wrench } from 'lucide-react';
import { API_URL } from '../config';
import { useAuth } from '../App';
import Availability from '../components/Availability';
import { Detail, Photos, Steps, Timeline } from '../components/TicketPanel';
import MyTickets from './technician/MyTickets';
import { ErrorCard, JobStatus, ListLoading } from './technician/TechnicianUi';
import { buildSteps, errorMessage, formatDate, getJob, getMyJobs, isFinished, jobStatus, vehicleName } from './technician/jobHelpers';
import '../technician.css';

const REFRESH_MS = 60000;
const config = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });

// The stages of the work, in order, with the technician's jobs in each
const STAGES = [
  { key: 'new', label: 'New', match: s => s === 'Assigned' },
  { key: 'accepted', label: 'Assigned', match: s => s === 'Accepted' },
  { key: 'progress', label: 'In progress', match: s => s === 'In Progress' },
  { key: 'rework', label: 'Rework', match: s => s === 'Changes Requested' },
  { key: 'review', label: 'In review', match: s => s === 'Waiting Approval' },
  { key: 'done', label: 'Completed', match: isFinished }
];
const isOpen = (job) => !isFinished(jobStatus(job)) && jobStatus(job) !== 'Cancelled';

function Avatar({ name }) {
  return <span className="tech-avatar" aria-hidden="true">{(name || '?').trim()[0]?.toUpperCase()}</span>;
}

function Person({ technician, heading: Heading = 'h3' }) {
  return (
    <div className="tech-person">
      <Avatar name={technician.name} />
      <div className="tech-min flex-grow-1">
        <Heading className="text-truncate">{technician.name}</Heading>
        <small className="d-block text-truncate"><Mail size={13} /> {technician.email || 'No email'}</small>
        {technician.created_at && <small className="d-block">Joined {formatDate(technician.created_at)}</small>}
      </div>
      <div className="d-flex flex-column align-items-end gap-1 flex-shrink-0">
        <span className={`tech-status ${technician.is_active ? 'success' : ''}`}>{technician.is_active ? 'Active' : 'Inactive'}</span>
        <Availability technician={technician} />
      </div>
    </div>
  );
}

function StageCounts({ jobs }) {
  return (
    <dl className="tech-stages">
      {STAGES.map(({ key, label, match }) => {
        const count = jobs.filter(j => match(jobStatus(j))).length;
        return <div key={key} className={count ? '' : 'none'}><dd>{count}</dd><dt>{label}</dt></div>;
      })}
    </dl>
  );
}

/** How far one job is: the steps done, the photos and everything that happened. Read only. */
function WorkPanel({ jobId, onClose }) {
  const [job, setJob] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      setJob(await getJob(jobId));
      setError('');
    } catch (err) {
      setError(errorMessage(err, 'Could not load the job'));
    }
  }, [jobId]);
  useEffect(() => {
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  if (!job) {
    return error ? <div className="p-3"><ErrorCard message={error} onRetry={load} /></div>
      : <div className="tk-empty" role="status"><span className="spinner-border text-primary" /><p className="mt-2 mb-0">Loading job...</p></div>;
  }
  const steps = buildSteps(job);
  const done = steps.filter(s => s.done).length;
  return (
    <>
      <div className="tp-body">
        <div className="d-flex flex-wrap align-items-center gap-2"><strong>{vehicleName(job)}</strong><JobStatus status={jobStatus(job)} /></div>
        {steps.length > 0 && (
          <div>
            <div className="d-flex justify-content-between mb-1"><span>Work done</span><strong>{done} of {steps.length} steps</strong></div>
            <div className="tech-progress" role="progressbar" aria-label="Steps done" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done}><i style={{ width: `${(done / steps.length) * 100}%` }} /></div>
          </div>
        )}
        <dl className="tp-details">
          <Detail label="Technician">{job.technician_name}</Detail>
          <Detail label="Customer">{job.customer_name}</Detail>
          <Detail label="Due date">{formatDate(job.eta)}</Detail>
          <Detail label="Work started">{job.started_at ? formatDate(job.started_at) : ['Assigned', 'Accepted'].includes(jobStatus(job)) && 'Not started yet'}</Detail>
        </dl>
        <Steps job={job} steps={steps} />
        <Photos job={job} steps={steps} />
        <Timeline history={job.history || []} />
      </div>
      <footer className="tp-foot">
        <button type="button" className="btn btn-outline-secondary" onClick={onClose}>Close</button>
        <Link to={`/projects/${job.id}`} className="btn btn-primary">Open full details</Link>
      </footer>
    </>
  );
}

/**
 * Every technician with their details and work. ?technician=<id> shows one technician's jobs, in the design
 * of their own My Tickets; &job=<id> opens how far that job is.
 */
export default function TechnicianBoard() {
  const { checkPermission } = useAuth();
  const [params, setParams] = useSearchParams();
  const openId = params.get('technician');
  const jobId = params.get('job');
  const [technicians, setTechnicians] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  // Without staff access only the active technicians can be read
  const usersUrl = checkPermission('users.view') ? '/auth/users' : '/auth/users/assignable';
  const load = useCallback(async () => {
    try {
      const [users, allJobs] = await Promise.all([axios.get(`${API_URL}${usersUrl}`, config()), getMyJobs()]);
      setTechnicians((users.data || []).filter(u => u.role === 'Technician'));
      setJobs(allJobs);
      setError('');
    } catch (err) {
      setError(errorMessage(err, 'Could not load the technicians'));
    } finally {
      setLoading(false);
    }
  }, [usersUrl]);
  useEffect(() => {
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  if (loading) return <div className="tech-board"><ListLoading /></div>;
  if (error && technicians.length === 0) return <div className="tech-board"><ErrorCard message={error} onRetry={load} /></div>;

  const jobsOf = (technician) => jobs.filter(j => String(j.technician_id) === String(technician.id));

  if (openId) {
    const technician = technicians.find(t => String(t.id) === openId);
    return (
      <div className="tech-board">
        <button type="button" className="btn btn-link btn-sm p-0 mb-3 d-inline-flex align-items-center gap-1" onClick={() => setParams({})}><ArrowLeft size={15} /> All technicians</button>
        {!technician ? <div className="tech-card tech-empty">This technician was not found.</div> : (
          <>
            <div className="tech-card tech-card-body mb-3"><Person technician={technician} heading="h2" /><StageCounts jobs={jobsOf(technician)} /></div>
            <MyTickets key={openId} technicianId={openId} onOpenJob={id => setParams({ technician: openId, job: id })} />
          </>
        )}
        <Offcanvas show={Boolean(jobId)} onHide={() => setParams({ technician: openId })} placement="end" className="tp-panel">
          <Offcanvas.Header closeButton className="tp-head">
            <div><Offcanvas.Title as="h2">Work progress</Offcanvas.Title><p>What the technician has done on this job so far.</p></div>
          </Offcanvas.Header>
          {jobId && <WorkPanel key={jobId} jobId={jobId} onClose={() => setParams({ technician: openId })} />}
        </Offcanvas>
      </div>
    );
  }

  const term = search.trim().toLowerCase();
  const rows = technicians
    .map(t => ({ ...t, jobs: jobsOf(t) }))
    .filter(t => !term || [t.name, t.email, ...t.jobs.flatMap(j => [j.truck_number, j.assignment_id])].some(v => String(v || '').toLowerCase().includes(term)))
    .sort((a, b) => Number(b.is_active) - Number(a.is_active) || b.jobs.filter(isOpen).length - a.jobs.filter(isOpen).length || a.name.localeCompare(b.name));

  return (
    <div className="tech-people">
      <div className="position-relative mb-3">
        <Search className="tech-search-icon" size={16} />
        <input className="form-control" style={{ paddingLeft: 38 }} value={search} onChange={e => setSearch(e.target.value)} placeholder="Technician, vehicle or ticket ID" aria-label="Search technicians" />
      </div>
      {rows.length === 0 ? <div className="tech-card tech-empty">{term ? 'No technicians match this search.' : 'There are no technicians yet.'}</div> : (
        <div className="tech-people-grid">
          {rows.map(t => {
            const working = t.jobs.filter(j => jobStatus(j) === 'In Progress');
            const open = t.jobs.filter(isOpen).length;
            const show = () => setParams({ technician: t.id });
            return (
              <article key={t.id} className="tech-card tech-job" onClick={show}>
                <div className="tech-card-body"><Person technician={t} /><StageCounts jobs={t.jobs} /></div>
                {working.length > 0 && <p className="tech-pending"><Wrench size={16} /> <span className="text-truncate">Working on {working.map(vehicleName).join(', ')}</span></p>}
                <button type="button" className="tech-job-open" onClick={e => { e.stopPropagation(); show(); }} aria-label={`Show the jobs of ${t.name}`}>
                  <span>{open === 0 ? 'No open jobs' : `${open} open ${open === 1 ? 'job' : 'jobs'}`}</span><ChevronRight size={16} />
                </button>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
