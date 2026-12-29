import { isOnline } from '../utils/technicians';

/** "● Online" / "● Offline" of a technician. */
export default function Availability({ technician }) {
  const online = isOnline(technician);
  return (
    <span className={`d-inline-flex align-items-center gap-1 small text-nowrap ${online ? 'text-success fw-medium' : 'text-muted'}`}>
      <span className="rounded-circle" style={{ width: 8, height: 8, background: 'currentColor' }} aria-hidden="true" />
      {online ? 'Online' : 'Offline'}
    </span>
  );
}
