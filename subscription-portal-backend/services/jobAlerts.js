// What a technician is told about their jobs. saveAlert puts it in the bell, inside the caller's
// transaction; sendAlerts sends it to their phone, after the commit.
const { v4: uuidv4 } = require('uuid');
const { pushToUser } = require('./pushDevices');

const JOBS_PAGE = '/my-tickets';
const jobLink = (projectId) => `${JOBS_PAGE}?ticket=${encodeURIComponent(projectId)}`;

const jobAlert = (technicianId, projectId, title, message) => ({ user_id: technicianId, title, message, link: jobLink(projectId) });

const newJobAlert = (technicianId, projectId, name) =>
    jobAlert(technicianId, projectId, 'New Job', `You have been assigned the job ${name}.`);

/** One alert for the jobs given together, so the phone rings once. jobs: [{ id, name }] */
function newJobsAlert(technicianId, jobs) {
    if (jobs.length === 1) return newJobAlert(technicianId, jobs[0].id, jobs[0].name);
    return {
        user_id: technicianId, title: 'New Job', link: JOBS_PAGE,
        message: `You have been assigned ${jobs.length} jobs: ${jobs.map(job => job.name).join(', ')}.`
    };
}

/** To the technician who had the job before; they can't open it any more */
const jobMovedAlert = (technicianId, name) =>
    ({ user_id: technicianId, title: 'Job Given to Another Technician', message: `The job ${name} is no longer yours.`, link: JOBS_PAGE });

async function saveAlert(conn, alert) {
    if (!alert.user_id) return;
    const { link, ...row } = { id: uuidv4(), type: 'assignment', ...alert };
    try {
        await conn.query('INSERT INTO `portal_notifications` SET ?', [{ ...row, link }]);
    } catch (err) {
        if (err.code !== 'ER_BAD_FIELD_ERROR') throw err; // a database without the link column yet
        await conn.query('INSERT INTO `portal_notifications` SET ?', [row]);
    }
}

const sendAlerts = (alerts) => Promise.all(alerts.map(alert => pushToUser(alert.user_id, alert)));

module.exports = { jobAlert, newJobAlert, newJobsAlert, jobMovedAlert, saveAlert, sendAlerts };
