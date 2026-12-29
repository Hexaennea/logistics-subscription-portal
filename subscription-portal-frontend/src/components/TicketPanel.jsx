import { useCallback, useEffect, useRef, useState } from 'react';
import { Offcanvas } from 'react-bootstrap';
import axios from 'axios';
import { Check, FileText, Lock, Paperclip, Pencil, RefreshCw, Send, X } from 'lucide-react';
import { API_URL } from '../config';
import { useAuth } from '../App';
import useLiveData, { agoText, deviceStatus } from '../hooks/useLiveData';
import { buildSteps, errorMessage, RELAY_SKIPPED } from '../pages/technician/jobHelpers';
import { canChangeTechnician, statusOf, typeOf, TYPES } from '../utils/tickets';
import { etaError, todayInputMin } from '../utils/validation';
import { showToast } from '../utils/alerts';
import { technicianLabel } from '../utils/technicians';
import StepPhotos from './StepPhoto';
import TicketStatusBadge from './TicketStatusBadge';
import '../tickets.css';

const REFRESH_MS = 15000;
const MAX_FILE_MB = 10;
const config = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });

const validDate = (value) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};
const formatDate = (value) => validDate(value)?.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) || '—';
export const formatTime = (value) => {
  const date = validDate(value);
  return date ? `${formatDate(date)}, ${date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : '—';
};
// Saved date → the value of a datetime-local input, in the browser's time
const toInput = (value) => {
  const date = validDate(value);
  return date ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
};
const words = (value) => {
  const text = String(value || '').replace(/_/g, ' ');
  return text ? text[0].toUpperCase() + text.slice(1) : '—';
};

// Stored files are named "<uuid>_<original name>"; signed URLs add a query string
const fileName = (url) => {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').pop());
    return last.replace(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}_/i, '') || 'File';
  } catch {
    return 'File';
  }
};
const isImage = (url) => /\.(jpe?g|png|gif|webp|bmp)$/i.test(fileName(url));

export function Detail({ label, children, wide }) {
  return <div className={wide ? 'wide' : undefined}><dt>{label}</dt><dd>{children || '—'}</dd></div>;
}

export function Section({ title, aside, children }) {
  return (
    <section className="tp-section">
      <header><h3>{title}</h3>{aside && <span>{aside}</span>}</header>
      <div>{children}</div>
    </section>
  );
}

// Keeps the link it first loaded with: every refresh signs a new one, which would load the photo again
function FileTile({ url, label }) {
  const [src] = useState(url);
  return (
    <a href={url} target="_blank" rel="noreferrer" title={label}>
      <span className="tp-thumb">{isImage(src) ? <img src={src} alt={label} loading="lazy" /> : <FileText size={26} />}</span>
      <small>{label}</small>
    </a>
  );
}

export function Steps({ job, steps }) {
  const done = steps.filter(s => s.done).length;
  const state = done === 0 ? 'Not started' : done === steps.length ? 'Finished' : 'In progress';
  const manyDevices = new Set(steps.map(s => s.groupKey)).size > 1 && (job.devicesToFit || []).length > 0;
  return (
    <Section
      title={typeOf(job) === 'service' ? 'Service steps' : 'Installation steps'}
      aside={steps.length > 0 && `${state}, ${done} of ${steps.length} steps done`}
    >
      {steps.length === 0 ? <p className="tk-muted mb-0">This job has no steps.</p> : (
        <ol className="tp-steps">
          {steps.map((step, index) => (
            <li key={step.key} className={step.done ? 'done' : step.locked ? 'locked' : ''}>
              <i aria-hidden="true">{step.done ? <Check size={16} /> : step.locked && <Lock size={13} />}</i>
              <div>
                <div className="tp-step">
                  <span><span className="tk-muted">Step {index + 1}</span> <strong>{step.title}</strong></span>
                  <span className="tk-muted">{step.done ? (step.completedAt ? `Done ${formatTime(step.completedAt)}` : 'Done') : step.locked ? 'Locked' : 'Not done yet'}</span>
                </div>
                {(manyDevices || step.kind === 'checklist') && step.group && <small className="tk-muted d-block">{step.group}</small>}
                {step.remarks && <p className="tp-note">{step.remarks}</p>}
              </div>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}

export function Photos({ job, steps }) {
  const files = [
    ...steps.filter(s => s.fileUrl).map(s => ({ key: s.key, url: s.fileUrl, label: s.title })),
    ...(job.files || []).map(f => ({ key: f.id, url: f.file_url, label: 'Installation proof' }))
  ];
  const photos = steps.flatMap(s => s.photos || []); // of the step-by-step checklist
  const uploaded = files.length + photos.filter(p => p.uploaded).length;
  if (uploaded === 0) return null;
  return (
    <Section title="Photos" aside={photos.length > 0 ? `${uploaded} of ${files.length + photos.length} uploaded` : `${uploaded} uploaded`}>
      <StepPhotos photos={photos} />
      {files.length > 0 && <div className="tp-photos">{files.map(f => <FileTile key={f.key} url={f.url} label={f.label} />)}</div>}
    </Section>
  );
}

// Chat with the technician, closed until asked for; opening it marks the messages as read
function Messages({ job, onSent, onRead }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [file, setFile] = useState(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const messages = job.messages || [];
  const unread = messages.filter(m => String(m.sender_id) !== String(user?.id) && !m.read_at).length;

  useEffect(() => {
    if (!open || unread === 0) return;
    axios.put(`${API_URL}/projects/${job.id}/messages/read`, {}, config())
      .then(onRead)
      .catch(err => console.error('Failed to mark messages as read', err));
  }, [open, unread, job.id, onRead]);

  const pickFile = (e) => {
    const picked = e.target.files[0] || null;
    e.target.value = ''; // so the same file can be picked again
    if (picked && picked.size > MAX_FILE_MB * 1024 * 1024) return setError(`Files can be up to ${MAX_FILE_MB} MB`);
    setError('');
    setFile(picked);
  };
  const send = async (e) => {
    e.preventDefault();
    if (!text.trim() && !file) return;
    setSending(true);
    setError('');
    try {
      const form = new FormData();
      form.append('message', text.trim());
      if (file) form.append('attachment', file);
      await axios.post(`${API_URL}/projects/${job.id}/messages`, form, config());
      setText('');
      setFile(null);
      await onSent();
    } catch (err) {
      setError(errorMessage(err, 'Failed to send the message'));
    } finally {
      setSending(false);
    }
  };

  return (
    <Section
      title={<>Messages {unread > 0 && <span className="tk-unread">{unread} new</span>}</>}
      aside={<button type="button" className="btn btn-link btn-sm p-0" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide' : `Show (${messages.length})`}</button>}
    >
      {!open ? <p className="tk-muted mb-0">Chat with the technician about this job.</p> : (
        <>
          {messages.length === 0 && <p className="tk-muted">No messages yet.</p>}
          <ul className="tp-chat">
            {messages.map(m => (
              <li key={m.id} className={String(m.sender_id) === String(user?.id) ? 'mine' : ''}>
                <small>{m.sender_name} · {formatTime(m.created_at)}</small>
                {m.message && <p>{m.message}</p>}
                {m.attachment && <a href={m.attachment} target="_blank" rel="noreferrer"><Paperclip size={13} /> {fileName(m.attachment)}</a>}
              </li>
            ))}
          </ul>
          {file && <div className="tp-file"><Paperclip size={13} /> <span>{file.name}</span><button type="button" onClick={() => setFile(null)} aria-label="Remove file"><X size={14} /></button></div>}
          {error && <p className="text-danger small mb-2" role="alert">{error}</p>}
          <form className="d-flex gap-2" onSubmit={send}>
            <label className="btn btn-outline-secondary mb-0" title="Attach a file"><Paperclip size={16} /><input type="file" className="visually-hidden" onChange={pickFile} aria-label="Attach a file" /></label>
            <input className="form-control" value={text} onChange={e => setText(e.target.value)} placeholder="Write a message" aria-label="Message" />
            <button type="submit" className="btn btn-primary" disabled={sending || (!text.trim() && !file)} aria-label="Send">{sending ? <span className="spinner-border spinner-border-sm" /> : <Send size={16} />}</button>
          </form>
        </>
      )}
    </Section>
  );
}

const EVENTS = {
  Accepted: 'Technician accepted the job', 'In Progress': 'Work started', 'Waiting Approval': 'Submitted for review',
  'Changes Requested': 'Sent back for rework', Approved: 'Approved', Completed: 'Completed', 'Step Completed': 'Step completed', Cancelled: 'Cancelled'
};
// A technician who didn't take the job: saved as "Rejected by <name>: <reason>"
const isRejection = (h) => h?.status === 'Assigned' && /^Rejected by /.test(h.remarks || '');
export function Timeline({ history }) {
  const events = history.map((h, index) => ({
    ...h, title: EVENTS[h.status] || (h.status !== 'Assigned' ? h.status : index === 0 ? 'Ticket raised' : isRejection(h) ? 'Technician rejected the job' : 'Technician changed')
  })).reverse(); // newest first
  return (
    <Section title="Timeline" aside={`${events.length} ${events.length === 1 ? 'event' : 'events'}`}>
      {events.length === 0 ? <p className="tk-muted mb-0">Nothing has happened on this job yet.</p> : (
        <ol className="tp-timeline">
          {events.map(e => (
            <li key={e.id} data-status={e.status}>
              <strong>{e.title}</strong>
              {e.remarks && <p>{e.remarks}</p>}
              <small>{[e.changer_name, formatTime(e.created_at)].filter(Boolean).join(' · ')}</small>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}

const tone = (good, text) => <span className={good ? 'rv-good' : 'rv-bad'}>{text}</span>;

// What the fitted device reports now, refreshed every 30 seconds
export function DeviceHealth({ job }) {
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
            {job.step_checklist && <Detail label="Relay test">{relayTest}</Detail>}
            {live && <Detail label="Fuel sensor">{live.fuel_sensor === 'Error' ? tone(false, 'Error') : live.fuel_sensor}</Detail>}
            <Detail label="SIM">{sims}</Detail>
            {live && <Detail label="Location" wide>{live.place || (live.latitude !== null ? `${live.latitude.toFixed(5)}, ${live.longitude.toFixed(5)}` : 'No GPS fix')}</Detail>}
          </dl>
        </>
      )}
    </Section>
  );
}

export function CustomerSection({ job }) {
  const company = job.invoice?.company_name;
  return (
    <Section title="Customer details">
      <dl className="tp-details">
        <Detail label="Customer">{job.customer_name}</Detail>
        <Detail label="Phone">{job.customer_phone && <a href={`tel:${job.customer_phone}`}>{job.customer_phone}</a>}</Detail>
        {company && company !== job.customer_name && <Detail label="Company">{company}</Detail>}
        <Detail label="Email">{job.customer_email}</Detail>
        <Detail label="Address" wide>{job.customer_address}</Detail>
      </dl>
    </Section>
  );
}

export function InvoiceSection({ job }) {
  const { invoice } = job;
  return (
    <Section title="Invoice details" aside={job.assignment_id}>
      {!invoice ? <p className="tk-muted mb-0">{job.assignment_id ? `Invoice ${job.assignment_id} is no longer in the system.` : 'This job has no invoice.'}</p> : (
        <>
          <dl className="tp-details">
            <Detail label="Invoice number">{invoice.invoice_number}</Detail>
            <Detail label="Invoice date">{formatDate(invoice.created_at)}</Detail>
            <Detail label="Invoice status">{words(invoice.status)}</Detail>
            <Detail label="Order">{Number(invoice.order_confirmation) === 1 ? 'Confirmed' : 'Not confirmed yet'}</Detail>
            {invoice.customer_reference && <Detail label="Customer reference" wide>{invoice.customer_reference}</Detail>}
          </dl>
          {invoice.items.length > 0 && (
            <table className="tp-items">
              <thead><tr><th>Item</th><th>Type</th><th>Quantity</th></tr></thead>
              <tbody>
                {invoice.items.map(item => (
                  <tr key={item.id} className={item.parent_item_id ? 'part' : ''}><td>{item.description}</td><td>{words(item.item_type)}</td><td>{Number(item.quantity)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </Section>
  );
}

function EditForm({ job, onBack, onSaved }) {
  const savedDue = toInput(job.eta);
  const [form, setForm] = useState({ eta: savedDue, priority: job.priority || 'Medium', remarks: job.remarks || '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (name) => (e) => setForm(prev => ({ ...prev, [name]: e.target.value }));

  const save = async (e) => {
    e.preventDefault();
    const problem = !form.eta && job.technician_id ? 'Choose the due date' : etaError(form.eta, savedDue);
    if (problem) return setError(problem);
    setSaving(true);
    setError('');
    try {
      await axios.put(`${API_URL}/projects/${job.id}`, {
        technician_id: job.technician_id, coordinator_id: job.coordinator_id, // this request clears what is left out
        priority: form.priority, remarks: form.remarks.trim(),
        eta: form.eta ? new Date(form.eta).toISOString().slice(0, 19).replace('T', ' ') : null
      }, config());
      showToast('Ticket updated', '', 'success');
      await onSaved();
    } catch (err) {
      setError(errorMessage(err, 'Failed to save the ticket'));
      setSaving(false);
    }
  };

  return (
    <form className="tp-form" onSubmit={save}>
      <div className="tp-body">
        <label>Due date<input type="datetime-local" className="form-control" min={todayInputMin()} value={form.eta} onChange={set('eta')} /></label>
        <label>Priority<select className="form-select" value={form.priority} onChange={set('priority')}>{['Low', 'Medium', 'High', 'Critical'].map(p => <option key={p}>{p}</option>)}</select></label>
        <label>Note for the technician<textarea className="form-control" rows={4} value={form.remarks} onChange={set('remarks')} /></label>
        {error && <p className="text-danger small mb-0" role="alert">{error}</p>}
      </div>
      <footer className="tp-foot">
        <button type="button" className="btn btn-outline-secondary" onClick={onBack} disabled={saving}>Back</button>
        <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving...' : 'Save'}</button>
      </footer>
    </form>
  );
}

// What the coordinator can do with a job besides assigning it
const DECISIONS = {
  approve: { label: 'Approve', status: 'Approved', tone: 'success', done: 'Job approved', effect: () => 'This closes the ticket.' },
  rework: { label: 'Send back', status: 'Changes Requested', tone: 'danger', done: 'Job sent back', effect: name => `${name} will see the reason and do the work again.` },
  cancel: { label: 'Cancel ticket', status: 'Cancelled', tone: 'danger', done: 'Ticket cancelled', effect: name => `${name} can no longer work on it. This can't be undone.` }
};

// Approve the submitted job, send it back or cancel it, with a reason
export function DecisionForm({ job, decision, onBack, onDone }) {
  const { label, status, tone, done, effect } = DECISIONS[decision];
  const approve = decision === 'approve';
  const rework = decision === 'rework';
  const [reason, setReason] = useState('');
  const steps = job.step_checklist?.steps || [];
  const [from, setFrom] = useState(steps.length - 1); // the step to redo from
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async (e) => {
    e.preventDefault();
    if (!approve && reason.trim().length < 3) return setError('Give a reason (at least 3 characters)');
    setSaving(true);
    setError('');
    try {
      const res = await axios.put(`${API_URL}/projects/${job.id}/status`, {
        status, remarks: approve ? 'Looks good. Approved.' : reason.trim(),
        from_step: rework && steps[from] ? { step_key: steps[from].key, device_id: steps[from].device_id } : undefined
      }, config());
      showToast(done, res.data?.note || '', res.data?.note ? 'warning' : 'success');
      onDone();
    } catch (err) {
      setError(errorMessage(err, 'Failed to update the ticket'));
      setSaving(false);
    }
  };

  return (
    <form className="tp-form" onSubmit={save}>
      <div className="tp-body">
        <p className="mb-0">
          {rework ? 'Send back' : approve ? 'Approve' : 'Cancel'} the job for <strong>{job.truck_number || job.customer_name}</strong> ({job.assignment_id || 'no invoice'})?
          {' '}{effect(job.technician_name || 'The technician')}
        </p>
        {rework && steps.length > 0 && (
          <label>Redo from
            <select className="form-select" value={from} onChange={e => setFrom(Number(e.target.value))}>
              {steps.map((s, i) => <option key={`${s.key}-${s.device_id}`} value={i}>Step {i + 1}: {s.title}{s.device_name ? ` (${s.device_name})` : ''}</option>)}
            </select>
            <small className="tk-muted">This step and every step after it are done again. The steps before it, and every photo, are kept.</small>
          </label>
        )}
        {!approve && <label>Reason<textarea className="form-control" rows={4} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} placeholder={rework ? 'e.g. The device photo is not clear' : 'e.g. The customer cancelled the order'} autoFocus /></label>}
        {error && <p className="text-danger small mb-0" role="alert">{error}</p>}
      </div>
      <footer className="tp-foot">
        <button type="button" className="btn btn-outline-secondary" onClick={onBack} disabled={saving}>Back</button>
        <button type="submit" className={`btn btn-${tone}`} disabled={saving}>{saving ? 'Saving...' : label}</button>
      </footer>
    </form>
  );
}

function TicketInfo({ job, pickTechnician, refresh, onChanged, onClose }) {
  const [mode, setMode] = useState('view'); // view, edit, approve, rework, cancel
  const [technicians, setTechnicians] = useState(null); // null while loading
  const [technicianId, setTechnicianId] = useState('');
  const [assigning, setAssigning] = useState(false);
  const [error, setError] = useState('');

  const status = statusOf(job);
  const type = typeOf(job);
  const canAssign = canChangeTechnician(status);
  const canCancel = !['closed', 'cancelled'].includes(status);
  const steps = buildSteps(job);
  const devices = job.devicesToFit || [];
  const isSim = (d) => d.device_type === 'sim';
  const attached = devices.filter(d => d.imei || d.mac_id);
  const sims = [...new Set(devices.map(d => d.sim_number).filter(Boolean))];

  const loadTechnicians = useCallback(async () => {
    try {
      const res = await axios.get(`${API_URL}/auth/users/assignable`, config());
      setTechnicians((res.data || []).filter(u => u.role === 'Technician'));
      setError('');
    } catch (err) {
      setTechnicians([]);
      setError(errorMessage(err, 'Failed to load technicians'));
    }
  }, []);
  useEffect(() => { if (canAssign) loadTechnicians(); }, [canAssign, loadTechnicians]);

  // Opened with the edit button beside the technician: go straight to the technician list
  const technicianSelect = useRef(null);
  const techniciansLoaded = technicians !== null;
  useEffect(() => { if (pickTechnician && techniciansLoaded) technicianSelect.current?.focus(); }, [pickTechnician, techniciansLoaded]);

  const markRead = useCallback(() => { refresh(); onChanged(); }, [refresh, onChanged]);
  const saved = async () => { await refresh(); onChanged(); setMode('view'); };
  const finished = () => { onChanged(); onClose(); };

  const assign = async () => {
    if (!technicianId) return setError('Choose a technician');
    setAssigning(true);
    setError('');
    try {
      const res = await axios.put(`${API_URL}/projects/${job.id}/reassign-technician`, { technician_id: technicianId }, config());
      showToast('Technician assigned', res.data?.message || '', 'success');
      finished();
    } catch (err) {
      setError(errorMessage(err, 'Failed to assign the technician'));
      setAssigning(false);
    }
  };

  if (mode === 'edit') return <EditForm job={job} onBack={() => setMode('view')} onSaved={saved} />;
  if (mode !== 'view') return <DecisionForm job={job} decision={mode} onBack={() => setMode('view')} onDone={finished} />;

  const options = (technicians || []).filter(t => String(t.id) !== String(job.technician_id));
  const raised = job.history?.[0];
  const lastEvent = (job.history || []).at(-1);
  const rejection = status === 'needs_technician' && isRejection(lastEvent) && lastEvent;
  const lastRework = status === 'rework' && [...(job.history || [])].reverse().find(h => h.status === 'Changes Requested');
  return (
    <>
      <div className="tp-body">
        <div className="d-flex flex-wrap align-items-center gap-2">
          <strong>{job.truck_number || 'No vehicle'}</strong>
          <TicketStatusBadge row={{ status, type }} />
          {canAssign && <button type="button" className="btn btn-outline-secondary btn-sm ms-auto d-inline-flex align-items-center gap-1" onClick={() => setMode('edit')}><Pencil size={14} /> Edit</button>}
        </div>
        {rejection && <div className="alert alert-danger py-2 px-3 mb-0 small"><strong>{rejection.remarks}</strong><span className="d-block">Choose another technician below.</span></div>}
        {lastRework?.remarks && <div className="alert alert-danger py-2 px-3 mb-0 small"><strong>Sent back:</strong> {lastRework.remarks}</div>}

        <dl className="tp-details">
          <Detail label="Job type">{TYPES[type]}</Detail>
          <Detail label="Device model">{[...new Set((devices.some(d => !isSim(d)) ? devices.filter(d => !isSim(d)) : devices).map(d => d.device_name))].join(', ')}</Detail>
          <Detail label="Due date">{job.eta && formatTime(job.eta)}</Detail>
          <Detail label="Priority">{job.priority}</Detail>
          <Detail label="Raised by">{raised?.changer_name}<span className="tk-muted d-block">{formatTime(job.created_at)}</span></Detail>
          <Detail label="Technician">{job.technician_name || <span className="tk-muted">Nobody yet</span>}</Detail>
          {attached.length > 0 && <Detail label={attached.length === 1 ? 'Attached device' : 'Attached devices'}>{attached.map(d => <span key={d.id} className="tp-mono">{d.imei || d.mac_id}</span>)}</Detail>}
          {sims.length > 0 && <Detail label="SIM number">{sims.map(s => <span key={s} className="tp-mono">{s}</span>)}</Detail>}
          {job.remarks && <Detail label="Note" wide>{job.remarks}</Detail>}
        </dl>

        {canAssign && (
          <label className="tp-field">
            {job.technician_id ? 'Change technician (the new one accepts the job again)' : 'Assign technician'}
            <select ref={technicianSelect} className="form-select" value={technicianId} onChange={e => { setTechnicianId(e.target.value); setError(''); }} disabled={technicians === null}>
              <option value="">{technicians === null ? 'Loading technicians...' : options.length ? 'Choose a technician' : 'No active technicians'}</option>
              {options.map(t => <option key={t.id} value={t.id}>{technicianLabel(t)}</option>)}
            </select>
          </label>
        )}
        {error && <p className="text-danger small mb-0" role="alert">{error}</p>}

        {status === 'closed' && job.truck_number && <DeviceHealth job={job} />}
        <CustomerSection job={job} />
        <InvoiceSection job={job} />
        <Steps job={job} steps={steps} />
        <Photos job={job} steps={steps} />
        <Messages job={job} onSent={refresh} onRead={markRead} />
        <Timeline history={job.history || []} />
      </div>
      <footer className="tp-foot">
        {canCancel && <button type="button" className="btn btn-link text-danger text-decoration-none me-auto px-0" onClick={() => setMode('cancel')} disabled={assigning}>Cancel ticket</button>}
        <button type="button" className="btn btn-outline-secondary" onClick={onClose} disabled={assigning}>Close</button>
        {canAssign && <button type="button" className="btn btn-primary" onClick={assign} disabled={assigning || options.length === 0}>{assigning ? 'Assigning...' : job.technician_id ? 'Reassign' : 'Assign'}</button>}
        {status === 'review' && (
          <>
            <button type="button" className="btn btn-outline-danger" onClick={() => setMode('rework')}>Send back</button>
            <button type="button" className="btn btn-success" onClick={() => setMode('approve')}>Approve</button>
          </>
        )}
      </footer>
    </>
  );
}

function TicketLoader({ ticketId, pickTechnician, onClose, onChanged }) {
  const [job, setJob] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await axios.get(`${API_URL}/projects/${ticketId}`, config());
      setJob(res.data);
      setError('');
    } catch (err) {
      setError(errorMessage(err, 'Failed to load the ticket'));
    }
  }, [ticketId]);
  useEffect(() => {
    load();
    // New messages and finished steps show up by themselves; skipped while the tab is hidden
    const timer = setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  return (
    <>
      <Offcanvas.Header closeButton className="tp-head">
        <div>
          <Offcanvas.Title as="h2">Ticket {job?.assignment_id}</Offcanvas.Title>
          <p>Everything about this job, from raising it to now.</p>
        </div>
      </Offcanvas.Header>
      {job ? <TicketInfo job={job} pickTechnician={pickTechnician} refresh={load} onChanged={onChanged} onClose={onClose} />
        : error ? (
          <div className="tk-empty" role="alert">
            <p className="text-danger">{error}</p>
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={load}>Try again</button>
          </div>
        ) : <div className="tk-empty" role="status"><span className="spinner-border text-primary" /><p className="mt-2 mb-0">Loading ticket...</p></div>}
    </>
  );
}

/**
 * One ticket in a panel on the right, like App_Sub's: job, customer, invoice, steps, photos, messages
 * and timeline. The coordinator assigns the technician, edits, approves or sends the job back here.
 * Open while `ticketId` is set; `pickTechnician` opens it on the technician list; `onChanged` lets the list behind it load again.
 */
export default function TicketPanel({ ticketId, pickTechnician = false, onClose, onChanged }) {
  return (
    <Offcanvas show={Boolean(ticketId)} onHide={onClose} placement="end" className="tp-panel">
      {ticketId && <TicketLoader key={ticketId} ticketId={ticketId} pickTechnician={pickTechnician} onClose={onClose} onChanged={onChanged} />}
    </Offcanvas>
  );
}
