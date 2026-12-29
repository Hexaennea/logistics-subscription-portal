import { useState } from 'react';
import { declineJob, errorMessage, vehicleName } from './jobHelpers';

/** Asks why a new job is rejected. onPage: opened from a list instead of the full-screen job. */
export default function RejectForm({ job, onCancel, onDone, onPage = false }) {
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
    <div className={`tech-sheet-backdrop ${onPage ? 'on-page' : ''}`}>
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
