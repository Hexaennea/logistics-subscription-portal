// Names shown for roles whose stored name differs. Role checks keep using the stored name.
const ROLE_LABELS = { 'Project Coordinator': 'Admin' };

export const roleLabel = (role) => ROLE_LABELS[role] || role;
