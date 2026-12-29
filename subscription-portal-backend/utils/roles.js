// The role that runs the installation tickets. It was called "Project Coordinator" before;
// users and permissions saved in the database under that name are still read as Admin.
const ADMIN_ROLE = 'Admin';
const OLD_ADMIN_ROLE = 'Project Coordinator';

const roleName = (role) => (role === OLD_ADMIN_ROLE ? ADMIN_ROLE : role);
/** The names a role can be saved under in the database, for `role IN (?)` */
const savedNames = (...roles) => roles.flatMap(role => (role === ADMIN_ROLE ? [ADMIN_ROLE, OLD_ADMIN_ROLE] : [role]));

module.exports = { ADMIN_ROLE, roleName, savedNames };
