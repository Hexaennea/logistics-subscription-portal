// Online = the technician can be given new jobs. Someone who can't sign in is never online.
export const isOnline = (technician) => Boolean(technician.is_active && technician.is_online);

// A technician in the "choose a technician" lists
export const technicianLabel = (technician) => `${technician.name} · ${isOnline(technician) ? 'Online' : 'Offline'}`;
