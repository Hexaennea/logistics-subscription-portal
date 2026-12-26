import { STATUSES, TYPES } from '../utils/tickets';

// `row`: { status, type }, keys of STATUSES and TYPES
export default function TicketStatusBadge({ row }) {
  const { label, tone, badge } = STATUSES[row.status];
  return <span className={`tk-status ${tone}`}>{badge ? badge(TYPES[row.type]) : `${TYPES[row.type]} · ${label}`}</span>;
}
