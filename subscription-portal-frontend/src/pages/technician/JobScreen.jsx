import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, CircleCheck, Download, FileSpreadsheet, Lock, MessageCircle, Phone, RefreshCw, Trash2, X } from 'lucide-react';
import PhotoInput, { UploadedFileButton } from '../../components/PhotoInput';
import { CALIBRATION_FILE_ACCEPT, downloadCalibrationTemplate, parseCalibrationFile } from '../../utils/parseCalibrationFile';
import ChecklistStep from './ChecklistStep';
import { ErrorCard, JobStatus, ListLoading } from './TechnicianUi';
import {
  buildSteps, declineJob, deleteProof, errorMessage, formatDate, getJob, jobStatus, reworkReason, saveStep, setJobStatus, uploadProofs, vehicleName
} from './jobHelpers';

const WORKFLOWS = { GPS: ' GPS', FUEL_SENSOR: ' Fuel sensor', DASHCAM: ' Dashcam', SERVICE: ' Service' };

/**
 * One job as a full-screen phone page: job details with Accept / Reject or Start,
 * then one step per screen with a step bar on top, then Submit for review.
 */
export default function JobScreen({ jobId, onClose }) {
  const [job, setJob] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [working, setWorking] = useState(false); // on the steps instead of the job details
  const [submitted, setSubmitted] = useState(false);
  const opened = useRef(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const loaded = await getJob(jobId);
      setJob(loaded);
      // A job in progress opens on its next step
      if (!opened.current) setWorking(jobStatus(loaded) === 'In Progress');
      opened.current = true;
      setLoadError('');
    } catch (err) {
      setLoadError(errorMessage(err, 'Could not load this job'));
    } finally {
      setRefreshing(false);
    }
  }, [jobId]);
  useEffect(() => { load(); }, [load]);

  // The list behind doesn't scroll while a job is open
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, []);

  // Work sent back on the step-by-step checklist is started again first
  const canWork = job && (jobStatus(job) === 'In Progress' || (jobStatus(job) === 'Changes Requested' && !job.step_checklist));

  return createPortal(
    <div className="tech-job-backdrop">
      <div className="tech-job-screen" role="dialog" aria-modal="true" aria-label={job ? `Job ${vehicleName(job)}` : 'Job'}>
        {submitted ? (
          <>
            <div className="tech-done" role="status">
              <span><Check size={64} strokeWidth={2.5} /></span>
              <h2>Job submitted</h2>
              <p className="text-muted">It's now waiting for review.</p>
              <strong>{vehicleName(job)}</strong>
              {job.assignment_id && <small className="text-muted mt-1">Ticket {job.assignment_id}</small>}
            </div>
            <footer className="tech-footer"><button type="button" className="btn btn-primary btn-lg" onClick={onClose}>Done</button></footer>
          </>
        ) : (
          <>
            <header className="tech-job-header">
              <button type="button" className="tech-icon-btn" onClick={() => (working && canWork ? setWorking(false) : onClose())} aria-label="Back"><ArrowLeft size={20} /></button>
              <h2 className="text-truncate">{job ? `${vehicleName(job)}${(job.truck_number && WORKFLOWS[job.step_checklist?.workflow]) || ''}` : 'Job'}</h2>
              <button type="button" className="tech-icon-btn" onClick={load} disabled={refreshing} aria-label="Refresh"><RefreshCw size={19} className={refreshing ? 'tech-spin' : ''} /></button>
              {job && <Link className="tech-icon-btn" to={`/projects/${job.id}`} aria-label="Chat and history"><MessageCircle size={19} /></Link>}
              {job?.customer_phone && <a className="tech-icon-btn call" href={`tel:${job.customer_phone}`} aria-label={`Call ${job.customer_name}`}><Phone size={18} /></a>}
            </header>
            {!job ? (
              <div className="tech-body">{loadError ? <ErrorCard message={loadError} onRetry={load} /> : <ListLoading />}</div>
            ) : canWork && working ? (
              <Wizard job={job} reload={load} onSubmitted={() => setSubmitted(true)} />
            ) : (
              <Overview job={job} reload={load} onWork={() => setWorking(true)} onClose={onClose} />
            )}
          </>
        )}
      </div>
    </div>,
    document.body
  );
}

// ---------- Before the work starts, or after it is submitted ----------

function Overview({ job, reload, onWork, onClose }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const status = jobStatus(job); // a cancelled job can only be read
  const steps = buildSteps(job);
  const done = steps.filter(s => s.done).length;
  const next = steps.findIndex(s => !s.done);
  const devices = job.devicesToFit || [];
  const ofType = (type) => devices.filter(d => d.device_type === type);
  const numbers = (values) => [...new Set(values.filter(Boolean))].join(', ');

  const changeStatus = async (status, then) => {
    setBusy(true);
    setError('');
    try {
      await setJobStatus(job.id, status);
      await reload();
      then?.();
    } catch (err) {
      setError(errorMessage(err, 'Could not update the job'));
    } finally {
      setBusy(false);
    }
  };

  const mainAction = {
    Accepted: { label: 'Start installation', run: () => changeStatus('In Progress', onWork) },
    'In Progress': { label: next === -1 ? 'Review & submit' : 'Continue installation', run: onWork },
    'Changes Requested': { label: job.step_checklist && next !== -1 ? `Redo from step ${next + 1}` : 'Fix and submit again', run: job.step_checklist ? () => changeStatus('In Progress', onWork) : onWork }
  }[status];

  return (
    <>
      <div className="tech-body">
        <section className="tech-card tech-card-body">
          <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
            <strong>{job.assignment_id ? `Ticket ${job.assignment_id}` : 'Ticket'}</strong>
            <JobStatus status={status} />
          </div>
          <dl className="tech-facts">
            <div><dt>Customer</dt><dd>{job.customer_name}</dd></div>
            <div><dt>Due date</dt><dd>{formatDate(job.eta)}</dd></div>
            <div><dt>Priority</dt><dd>{job.priority}</dd></div>
            <div><dt>Coordinator</dt><dd>{job.coordinator_name || '—'}</dd></div>
            {job.customer_phone && <div className="full"><dt>Phone</dt><dd><a href={`tel:${job.customer_phone}`}>{job.customer_phone}</a></dd></div>}
            {job.customer_address && <div className="full"><dt>Address</dt><dd>{job.customer_address}</dd></div>}
            {devices.length > 0 && <div><dt>Device</dt><dd>{numbers(devices.filter(d => !['sim', 'controller'].includes(d.device_type)).map(d => d.device_name)) || '—'}</dd></div>}
            {devices.length > 0 && <div><dt>Relay</dt><dd>{ofType('controller').length > 0 ? 'Yes' : 'No'}</dd></div>}
            {numbers(devices.map(d => d.imei)) && <div className="full"><dt>Attached device (IMEI)</dt><dd>{numbers(devices.map(d => d.imei))}</dd></div>}
            {numbers(devices.map(d => d.sim_number)) && <div className="full"><dt>SIM number</dt><dd>{numbers(devices.map(d => d.sim_number))}</dd></div>}
            {job.step_checklist?.service_lines.length > 0 && <div className="full"><dt>Issue</dt><dd>{job.step_checklist.service_lines.join(', ')}</dd></div>}
            {job.remarks && <div className="full"><dt>Note</dt><dd>{job.remarks}</dd></div>}
          </dl>
        </section>

        {status === 'Cancelled' && <section className="tech-note"><strong>This job is cancelled</strong><p>There is nothing more to do here.</p></section>}
        {status === 'Assigned' && (
          <section className="tech-note"><strong>New job for you</strong><p>Accept it to start the installation, or reject it with a reason so the coordinator can give it to someone else.</p></section>
        )}
        {status === 'Changes Requested' && <ReworkNote job={job} steps={steps} />}

        <section className="tech-card">
          <header className="tech-steps-head">
            <span className={next === -1 ? 'done' : ''}>{next === -1 ? <Check size={16} strokeWidth={3} /> : next + 1}</span>
            <div><strong>{job.step_checklist?.title || (job.is_service_project ? 'Service' : 'Installation')}</strong><small>{done} of {steps.length} steps done</small></div>
          </header>
          <ol className="tech-steps-list">
            {steps.map((step, i) => (
              <li key={step.key} className={i === next ? 'next' : step.done ? 'done' : ''}>
                <div className="tech-min"><small>Step {i + 1}{step.group && ` · ${step.group}`}</small><span className="d-block text-truncate">{step.title}</span></div>
                {step.done ? <span className="tech-tick"><Check size={14} strokeWidth={3} /><span className="visually-hidden">Done</span></span> : i !== next && <Lock size={16} className="text-muted flex-shrink-0" aria-label="Not started" />}
              </li>
            ))}
          </ol>
        </section>
        {error && <p role="alert" className="text-danger small">{error}</p>}
      </div>

      <footer className="tech-footer">
        {status === 'Assigned' ? (
          <>
            <button type="button" className="btn btn-outline-danger btn-lg" onClick={() => setRejecting(true)} disabled={busy}><X size={18} /> Reject</button>
            <button type="button" className="btn btn-primary btn-lg" onClick={() => changeStatus('Accepted')} disabled={busy}><Check size={18} /> {busy ? 'Accepting…' : 'Accept'}</button>
          </>
        ) : mainAction ? (
          <button type="button" className="btn btn-primary btn-lg" onClick={mainAction.run} disabled={busy}>{busy ? 'Please wait…' : <>{mainAction.label} <ArrowRight size={18} /></>}</button>
        ) : (
          <button type="button" className="btn btn-outline-secondary btn-lg" onClick={onClose}>Close</button>
        )}
      </footer>
      {rejecting && <RejectForm job={job} onCancel={() => setRejecting(false)} onDone={onClose} />}
    </>
  );
}

// Why the job was sent back, and where to start again
function ReworkNote({ job, steps }) {
  const next = steps.findIndex(s => !s.done);
  return (
    <section className="tech-note danger" role="alert">
      <strong>Sent back for rework</strong>
      <p>{reworkReason(job)}</p>
      {job.step_checklist && next !== -1 && <p>Redo from <strong className="text-reset">Step {next + 1}: {steps[next].title}</strong>.{next > 0 && ' The steps before it are kept.'}</p>}
    </section>
  );
}

function RejectForm({ job, onCancel, onDone }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (reason.trim().length < 3) return setError('Give a reason (at least 3 characters)');
    setBusy(true);
    try {
      await declineJob(job.id, reason.trim());
      onDone();
    } catch (err) {
      setError(errorMessage(err, 'Could not reject the job'));
      setBusy(false);
    }
  };

  return (
    <div className="tech-sheet-backdrop">
      <form className="tech-sheet" onSubmit={submit} role="dialog" aria-label="Reject job">
        <h3>Reject job</h3>
        <p className="text-muted small">{vehicleName(job)}. The coordinator is told why and gives it to someone else.</p>
        <label htmlFor="reject-reason" className="form-label small fw-semibold">Reason</label>
        <textarea id="reject-reason" className="form-control" rows={3} maxLength={500} autoFocus value={reason} onChange={e => { setReason(e.target.value); setError(''); }} placeholder="e.g. On leave that day, too far from my area" />
        {error && <p role="alert" className="text-danger small mt-2 mb-0">{error}</p>}
        <div className="d-flex gap-2 mt-3">
          <button type="button" className="btn btn-outline-secondary flex-fill" onClick={onCancel} disabled={busy}>Back</button>
          <button type="submit" className="btn btn-danger flex-fill" disabled={busy}>{busy ? 'Rejecting…' : 'Reject job'}</button>
        </div>
      </form>
    </div>
  );
}

// ---------- Work in progress: one step per screen ----------

function Wizard({ job, reload, onSubmitted }) {
  const steps = buildSteps(job);
  const firstOpen = steps.findIndex(s => !s.done);
  // Opens on the next step to do; when all are done, on the review screen (index = steps.length)
  const [index, setIndex] = useState(firstOpen === -1 ? steps.length : firstOpen);
  const step = steps[index];
  const back = index > 0 ? () => setIndex(index - 1) : null;
  const Screen = job.step_checklist ? ChecklistStep : StepScreen;

  return (
    <>
      <StepBar steps={steps} index={index} onSelect={setIndex} />
      {step
        ? <Screen key={step.key} job={job} step={step} number={index + 1} total={steps.length} reload={reload} onBack={back} onNext={() => setIndex(index + 1)}
            notice={reworkReason(job) !== null && <ReworkNote job={job} steps={steps} />} />
        : <ReviewScreen job={job} steps={steps} reload={reload} onBack={back} onSubmitted={onSubmitted} />}
    </>
  );
}

function StepBar({ steps, index, onSelect }) {
  const listRef = useRef(null);
  useEffect(() => {
    const list = listRef.current;
    const item = list?.children[Math.min(index, steps.length - 1)];
    if (item) list.scrollTo({ left: item.offsetLeft - list.clientWidth / 2 + item.clientWidth / 2, behavior: 'smooth' });
  }, [index, steps.length]);

  return (
    <ol className="tech-stepbar" ref={listRef} aria-label="Steps">
      {steps.map((step, i) => (
        <li key={step.key} className={`${step.done ? 'done' : ''} ${i === index ? 'current' : ''}`}>
          <button type="button" onClick={() => onSelect(i)} disabled={step.locked} aria-current={i === index ? 'step' : undefined} aria-label={`Step ${i + 1}: ${step.title}, ${step.done ? 'done' : 'not done'}`}>
            <span>{step.done && i !== index ? <Check size={14} strokeWidth={3} /> : i + 1}</span>
            <small>{step.short || step.title}</small>
          </button>
        </li>
      ))}
    </ol>
  );
}

function StepScreen({ job, step, number, total, reload, onBack, onNext }) {
  const [file, setFile] = useState(null);
  const [remarks, setRemarks] = useState(step.remarks);
  const [rows, setRows] = useState(null); // rows read from a new calibration sheet
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const savedRows = Array.isArray(job.existingCalibration) ? job.existingCalibration.length : 0;
  const noSim = step.isSim && !step.device.sim_number;
  const fileMissing = step.isFuel ? !rows && !savedRows : step.needsFile && !step.fileUrl && !file;

  const pickCalibration = async (e) => {
    const picked = e.target.files?.[0];
    e.target.value = ''; // the same corrected file can be picked again
    if (!picked) return;
    setError('');
    try {
      setRows(await parseCalibrationFile(picked));
      setFile(picked);
    } catch (err) {
      setRows(null);
      setFile(null);
      setError(err.message);
    }
  };

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await saveStep(job.id, step, { file, remarks: remarks.trim(), calibration: rows });
      await reload();
      onNext();
    } catch (err) {
      setError(errorMessage(err, 'Could not save this step'));
      setBusy(false);
    }
  };

  const changed = Boolean(file); // a finished step is saved again only for a new photo / file
  const device = step.device;

  return (
    <>
      <div className="tech-body">
        <div className="tech-step-title"><small>Step {number} of {total} · {step.group}</small><h2>{step.title}</h2>{step.hint && <p>{step.hint}</p>}</div>

        {step.done && (
          <div className="tech-note success" role="status"><strong><CircleCheck size={18} /> Step completed</strong>{(step.needsFile || step.isFuel) && <p>You can still replace the file until the job is submitted.</p>}</div>
        )}

        {device && (device.imei || device.mac_id || device.sim_number) && (
          <section className="tech-card tech-card-body">
            <dl className="tech-rows">
              {device.imei && <div><dt>IMEI</dt><dd className="font-monospace">{device.imei}</dd></div>}
              {device.mac_id && <div><dt>MAC ID</dt><dd className="font-monospace">{device.mac_id}</dd></div>}
              {device.sim_number && <div><dt>SIM number</dt><dd className="font-monospace">{device.sim_number}</dd></div>}
              {device.sim_provider && <div><dt>SIM provider</dt><dd>{device.sim_provider}</dd></div>}
            </dl>
          </section>
        )}
        {noSim && <div className="tech-note danger"><strong>No SIM given yet</strong><p>Ask the coordinator to add a SIM to this job.</p></div>}

        {step.isFuel ? (
          <section className="tech-card tech-card-body">
            <h3>Fuel calibration sheet</h3>
            <p className="text-muted small">{rows ? `${rows.length} rows read from ${file.name}` : savedRows ? `${savedRows} rows already saved for this vehicle` : 'Fill the template with litres and sensor values, then upload it.'}</p>
            <div className="d-flex flex-wrap gap-2">
              <button type="button" className="btn btn-outline-secondary btn-sm" onClick={downloadCalibrationTemplate}><Download size={15} /> Template</button>
              <label className={`btn btn-primary btn-sm mb-0 ${busy ? 'disabled' : ''}`}><FileSpreadsheet size={15} /> Upload sheet<input type="file" className="visually-hidden" accept={CALIBRATION_FILE_ACCEPT} onChange={pickCalibration} disabled={busy} /></label>
              {step.fileUrl && <UploadedFileButton url={step.fileUrl} />}
            </div>
          </section>
        ) : (step.needsFile || step.isSim) && (
          <section className="tech-card tech-card-body">
            <h3>{step.done && step.fileUrl ? 'Replace photo' : 'Photo'} {step.isSim && <span className="text-muted fw-normal">(optional)</span>}</h3>
            {step.fileUrl && <div className="mb-3 d-flex"><UploadedFileButton url={step.fileUrl} /></div>}
            <PhotoInput value={file} onChange={setFile} allowDocuments={!step.isSim} disabled={busy} />
          </section>
        )}

        {(!step.done || changed) ? (
          <section className="tech-card tech-card-body">
            <label htmlFor="step-remarks" className="fw-semibold small mb-2">Remarks <span className="text-muted fw-normal">(optional)</span></label>
            <textarea id="step-remarks" className="form-control" rows={2} maxLength={500} value={remarks} onChange={e => setRemarks(e.target.value)} disabled={busy} />
          </section>
        ) : step.remarks && <section className="tech-card tech-card-body"><small className="text-muted">Remarks</small><div>{step.remarks}</div></section>}

        {error && <p role="alert" className="text-danger small">{error}</p>}
      </div>

      <footer className="tech-footer">
        {onBack && <button type="button" className="btn btn-outline-secondary btn-lg" onClick={onBack} disabled={busy}>Back</button>}
        {step.done && !changed
          ? <button type="button" className="btn btn-primary btn-lg main" onClick={onNext}>{number === total ? 'Review & submit' : 'Next step'}</button>
          : <button type="button" className="btn btn-primary btn-lg main" onClick={save} disabled={busy || step.locked || fileMissing || noSim}>{busy ? 'Saving…' : 'Save & continue'}</button>}
      </footer>
    </>
  );
}

// After the last step: add the installation photos, then submit
function ReviewScreen({ job, steps, reload, onBack, onSubmitted }) {
  const [busy, setBusy] = useState(''); // '', 'upload', 'submit' or the id of the photo being removed
  const [error, setError] = useState('');
  const done = steps.filter(s => s.done).length;
  const allDone = done === steps.length;
  const files = job.files || [];
  const needsProof = !job.step_checklist; // the step-by-step checklist has its own photos

  const run = async (name, action, fallback) => {
    setBusy(name);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err, fallback));
    } finally {
      setBusy('');
    }
  };

  return (
    <>
      <div className="tech-body">
        <div className="tech-step-title"><small className={allDone ? 'text-success' : ''}>{done} of {steps.length} steps done</small><h2>{allDone ? 'Ready to submit' : 'Steps left to do'}</h2><p>{allDone ? needsProof ? 'Add photos of the finished installation, then submit it for review.' : 'Check your work, then submit it for review.' : 'Finish every step before submitting.'}</p></div>
        {needsProof && <section className="tech-card tech-card-body">
          <h3>Installation proof</h3>
          <p className="text-muted small">At least one photo of the finished work is needed.</p>
          {files.map((f, i) => (
            <div key={f.id} className="d-flex align-items-center justify-content-between gap-2 mb-2">
              <span className="small">Proof {files.length - i}</span>
              <span className="d-flex gap-2">
                <UploadedFileButton url={f.file_url} label="View file" />
                <button type="button" className="btn btn-sm btn-outline-danger" aria-label={`Remove proof ${files.length - i}`} disabled={busy !== ''}
                  onClick={() => window.confirm('Remove this photo?') && run(f.id, async () => { await deleteProof(job.id, f.id); await reload(); }, 'Could not remove the photo')}><Trash2 size={14} /></button>
              </span>
            </div>
          ))}
          {busy === 'upload'
            ? <div className="small text-muted py-2"><span className="spinner-border spinner-border-sm me-2" />Uploading…</div>
            : <PhotoInput allowDocuments disabled={busy !== ''} onSelectImmediate={file => run('upload', async () => { await uploadProofs(job.id, [file]); await reload(); }, 'Could not upload the photo')} />}
        </section>}
        <section className="tech-card tech-card-body">
          <ol className="tech-review">
            {steps.map(s => <li key={s.key} className={s.done ? 'done' : ''}><span>{s.done && <Check size={12} strokeWidth={3} />}</span><div className="tech-min">{s.title}<small className="text-truncate">{needsProof ? s.group : s.remarks}</small></div></li>)}
          </ol>
        </section>
        {error && <p role="alert" className="text-danger small">{error}</p>}
      </div>
      <footer className="tech-footer">
        {onBack && <button type="button" className="btn btn-outline-secondary btn-lg" onClick={onBack} disabled={busy !== ''}>Back</button>}
        <button type="button" className="btn btn-primary btn-lg main" disabled={!allDone || (needsProof && files.length === 0) || busy !== ''}
          onClick={() => run('submit', async () => { await setJobStatus(job.id, 'Waiting Approval'); onSubmitted(); }, 'Could not submit the job')}>{busy === 'submit' ? 'Submitting…' : 'Submit for review'}</button>
      </footer>
    </>
  );
}
