import { statusInfo } from './jobHelpers';

// Small pieces shared by the technician pages

// `label` replaces the usual name of the status
export function JobStatus({ status, label }) {
  const info = statusInfo(status);
  return <span className={`tech-status ${info.tone}`}><span className="text-truncate">{label || info.label}</span></span>;
}

export function ErrorCard({ message, onRetry }) {
  return (
    <div className="tech-card tech-empty" role="alert">
      <p className="text-danger mb-3">{message}</p>
      <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onRetry}>Try again</button>
    </div>
  );
}

export function ListLoading({ rows = 3 }) {
  return (
    <div role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="tech-card tech-card-body placeholder-glow">
          <span className="placeholder col-5 mb-3" /><span className="placeholder col-12 mb-2" /><span className="placeholder col-8" />
        </div>
      ))}
    </div>
  );
}
