// How a ticket reads to the Project Coordinator (Tickets list, ticket panel)
export const TYPES = { installation: 'Installation', service: 'Service' };

// Every status a row can have: filter name, colour, and the text of the badge
export const STATUSES = {
  unconfirmed: { label: 'Order not confirmed yet', tone: 'neutral' },
  needs_technician: { label: 'Needs a technician', tone: 'amber' },
  waiting: { label: 'Waiting for acceptance', tone: 'amber' },
  accepted: { label: 'Accepted', tone: 'neutral' },
  progress: { label: 'In progress', tone: 'orange', badge: type => `${type} in progress` },
  review: { label: 'Waiting for your review', tone: 'blue', badge: () => 'Waiting for your review' },
  rework: { label: 'Rework needed', tone: 'red', badge: () => 'Rework needed' },
  closed: { label: 'Closed', tone: 'green' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  approval: { label: 'Waiting for Super Admin approval', tone: 'blue', badge: () => 'Waiting for approval' },
  not_approved: { label: 'Invoice rejected', tone: 'red', badge: () => 'Invoice rejected' }
};
const PROJECT_STATUS = {
  Accepted: 'accepted', 'In Progress': 'progress', 'Waiting Approval': 'review',
  'Changes Requested': 'rework', Cancelled: 'cancelled', Approved: 'closed', Completed: 'closed'
};

export const typeOf = (project) => (Number(project.is_service_project) ? 'service' : 'installation');

// The technician can be given or changed until the work starts
export const canChangeTechnician = (status) => ['waiting', 'needs_technician', 'accepted'].includes(status);

// An unfinished ticket of a cancelled invoice is cancelled too
export const statusOf = (project) => {
  const status = PROJECT_STATUS[project.status];
  if (status !== 'closed' && ['cancelled', 'declined', 'rejected'].includes(String(project.invoice_status || '').toLowerCase())) return 'cancelled';
  return status || (project.technician_id ? 'waiting' : 'needs_technician');
};
