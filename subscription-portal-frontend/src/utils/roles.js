// Admin was called "Project Coordinator" before; old activity logs and saved logins still have that name
const OLD_NAMES = { 'Project Coordinator': 'Admin' };

export const roleName = (role) => OLD_NAMES[role] || role;
