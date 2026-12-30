// Online = the technician can be given new jobs. Someone who can't sign in is never online.
export const isOnline = (technician) => Boolean(technician.is_active && technician.is_online);

// Tickets of one person (technician or admin), counted by how far they are
export const TICKET_COUNTS = [
  { key: 'waiting', label: 'New', match: s => s === 'Assigned' },
  { key: 'open', label: 'Open', match: s => ['Accepted', 'In Progress', 'Changes Requested'].includes(s) },
  { key: 'review', label: 'In review', match: s => s === 'Waiting Approval' },
  { key: 'closed', label: 'Closed', match: s => ['Approved', 'Completed'].includes(s) }
];
export const countTickets = (tickets) => Object.fromEntries(TICKET_COUNTS.map(({ key, match }) => [key, tickets.filter(t => match(t.status)).length]));
export const openTickets = (person) => person.waiting + person.open;

// A technician in the "choose a technician" lists
export const technicianLabel = (technician) => `${technician.name} · ${isOnline(technician) ? 'Online' : 'Offline'}`;
