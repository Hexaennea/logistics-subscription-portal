const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');

/**
 * All catalog flow steps of a project device's model, with that device's progress.
 * Steps added to the model after the project was created are included (completed = 0).
 */
async function getDeviceFlowSteps(projectDeviceId) {
    const [steps] = await pool.query(`
        SELECT fs.id AS flow_step_id, fs.step_name, fs.step_order, COALESCE(fp.completed, 0) AS completed
        FROM project_devices_to_fit pf
        JOIN device_model_flows fs ON fs.device_model_id = pf.device_model_id
        LEFT JOIN project_device_flow_progress fp ON fp.project_device_id = pf.id AND fp.flow_step_id = fs.id
        WHERE pf.id = ?
        ORDER BY fs.step_order ASC
    `, [projectDeviceId]);
    return steps;
}

/**
 * Save a flow step's progress (creating the progress row if missing)
 * and sync the project device status with its steps.
 */
async function saveFlowStepProgress(projectDeviceId, stepId, { completed, remarks, fileUrl }) {
    const [existing] = await pool.query(
        "SELECT id FROM project_device_flow_progress WHERE project_device_id = ? AND flow_step_id = ?",
        [projectDeviceId, stepId]
    );

    if (existing.length > 0) {
        let q = `UPDATE project_device_flow_progress SET completed = ?, completed_at = ?`;
        const params = [completed ? 1 : 0, completed ? new Date() : null]; // same clock as the insert below
        if (remarks !== undefined) { q += ", remarks = ?"; params.push(remarks); }
        if (fileUrl) { q += ", uploaded_file_url = ?"; params.push(fileUrl); }
        q += " WHERE id = ?";
        params.push(existing[0].id);
        await pool.query(q, params);
    } else {
        await pool.query(`
            INSERT INTO project_device_flow_progress
            (id, project_device_id, flow_step_id, completed, completed_at, remarks, uploaded_file_url)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `, [uuidv4(), projectDeviceId, stepId, completed ? 1 : 0, completed ? new Date() : null, remarks || null, fileUrl || null]);
    }

    const steps = await getDeviceFlowSteps(projectDeviceId);
    const allCompleted = steps.every(s => Number(s.completed) === 1);
    await pool.query("UPDATE project_devices_to_fit SET status = ? WHERE id = ?", [allCompleted ? 'Completed' : 'Pending', projectDeviceId]);
}

module.exports = { getDeviceFlowSteps, saveFlowStepProgress };
