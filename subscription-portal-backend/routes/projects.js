const express = require('express');
const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');
const { verifyToken, requirePermission, userHasPermission } = require('../middleware/auth');
const { logActivity, recordInventoryHistory } = require('../config/helpers');
const { bucket } = require('../services/gcs');
const { getDeviceFlowSteps, saveFlowStepProgress } = require('../services/deviceFlows');
const jobChecklist = require('../services/jobChecklist');
const liveGps = require('../services/liveGps');
const gpsSimulator = require('../services/gpsSimulator');
const { withMobileNumbers } = require('../services/staffPhone');
const { customersToSetUp, remindToCreateLogin } = require('../services/appLogins');
const multer = require('multer');

const { getPendingAssignments } = require('./invoices');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });
const { Readable } = require('stream');

// Helper to support Multer in Google Cloud Functions (where req.rawBody is pre-consumed)
const handleMulter = (multerMiddleware) => (req, res, next) => {
    if (req.rawBody && req.headers['content-type'] && req.headers['content-type'].includes('multipart/form-data')) {
        const stream = new Readable();
        stream.push(req.rawBody);
        stream.push(null);
        stream.headers = req.headers;
        stream.method = req.method;
        stream.url = req.url;

        multerMiddleware(stream, res, (err) => {
            if (err) return next(err);
            if (stream.file) req.file = stream.file;
            if (stream.files) req.files = stream.files;
            if (stream.body) req.body = { ...req.body, ...stream.body };
            next();
        });
    } else {
        multerMiddleware(req, res, next);
    }
};

// ─── HELPER FUNCTIONS ────────────────────────────────────────────────────────
// Service projects (technician work for invoice Service lines, no devices to fit) are
// recognised by their checklist items, which are named "Service: <service name> ...".
const SERVICE_CHECKLIST_PREFIX = 'Service: ';
const SERVICE_PROJECT_SQL = `EXISTS (SELECT 1 FROM installation_checklist sc
    WHERE sc.project_id = p.id AND sc.item_name LIKE '${SERVICE_CHECKLIST_PREFIX}%')`;

// A project's current coordinator is its invoice's Project Coordinator (so a coordinator change on
// the invoice moves the project), falling back to the project's own coordinator when there's no
// invoice coordinator. Needs `p` = installation_projects and `pi` = its portal_invoices row joined.
const CURRENT_COORDINATOR_SQL = 'COALESCE(pi.assigned_coordinator_id, p.coordinator_id)';

async function isServiceProject(conn, projectId) {
    const [rows] = await conn.query(
        "SELECT 1 FROM installation_checklist WHERE project_id = ? AND item_name LIKE ? LIMIT 1",
        [projectId, `${SERVICE_CHECKLIST_PREFIX}%`]
    );
    return rows.length > 0;
}

// Marks the project's own devices as attached when they are known (devices to fit saved with their
// inventory unit). Returns false when they aren't, so the caller falls back to invoice + truck.
// `projectDeviceId` limits it to one device of the project.
async function attachProjectDevices(conn, projectId, projectDeviceId = null) {
    const [units] = await conn.query(
        `SELECT inventory_id FROM project_devices_to_fit WHERE project_id = ? AND inventory_id IS NOT NULL${projectDeviceId ? ' AND id = ?' : ''}`,
        projectDeviceId ? [projectId, projectDeviceId] : [projectId]
    );
    if (units.length === 0) return false;
    await conn.query("UPDATE device_purchase SET is_attached = 1 WHERE inventory_id IN (?)", [units.map(u => u.inventory_id)]);
    return true;
}

async function addHistory(conn, projectId, status, changedBy, remarks = null) {
    await conn.query(
        `INSERT INTO installation_history (id, project_id, status, changed_by, remarks) VALUES (?, ?, ?, ?, ?)`,
        [uuidv4(), projectId, status, changedBy, remarks]
    );
}

// A notification for each of these users; an unknown (empty) user is skipped
async function notifyUsers(conn, userIds, title, message) {
    for (const userId of new Set(userIds.filter(Boolean).map(String))) {
        await conn.query(
            "INSERT INTO `portal_notifications` (id, title, message, type, user_id) VALUES (?, ?, ?, ?, ?)",
            [uuidv4(), title, message, 'assignment', userId]
        );
    }
}

// Who reviews a job: its coordinator, or the Super Admins when it has none
async function reviewerIds(conn, coordinatorId) {
    if (coordinatorId) return [coordinatorId];
    const [admins] = await conn.query("SELECT id FROM portal_users WHERE role = 'Super Admin' AND is_active = 1");
    return admins.map(a => a.id);
}

// The job with its current coordinator, ticket number and vehicle. `lock` keeps it for this transaction.
async function findJob(conn, id, lock = false) {
    const [[job]] = await conn.query(
        `SELECT p.*, ${CURRENT_COORDINATOR_SQL} AS current_coordinator_id, COALESCE(pi.invoice_number, p.assignment_id) AS ticket_number,
                pi.status AS invoice_status, td.\`Truck Number\` AS truck_number
         FROM installation_projects p
         LEFT JOIN portal_invoices pi ON pi.id = p.portal_invoice_id
         LEFT JOIN truck_details td ON td.id = p.truck_id
         WHERE p.id = ? AND p.is_archived = 0${lock ? ' FOR UPDATE OF p' : ''}`,
        [id]
    );
    return job;
}

const isAssignedTo = (user, job) => Boolean(job.technician_id) && String(job.technician_id) === String(user.id);
// Coordinators manage the jobs they currently coordinate; the other roles that see projects manage every job
const canManage = async (user, job) => await userHasPermission(user, 'projects.view')
    && (user.role !== 'Project Coordinator' || String(job.current_coordinator_id) === String(user.id));

// Only the job's technician and the people who manage it get to a job; `manage` leaves out the technician
const jobAccess = ({ manage = false } = {}) => async (req, res, next) => {
    try {
        const job = await findJob(pool, req.params.id);
        if (!job) return res.status(404).json({ error: 'Project not found', message: 'Project not found' });
        if ((!manage && isAssignedTo(req.user, job)) || await canManage(req.user, job)) return next();
        const message = req.user.role === 'Project Coordinator' ? 'This project is assigned to another Admin.'
            : manage ? 'You can\'t change this job' : 'This job is given to another technician';
        res.status(403).json({ error: message, message });
    } catch (err) {
        console.error('Job access error:', err);
        res.status(500).json({ error: 'Failed to open the job', message: 'Failed to open the job' });
    }
};

// ─── GET ALL PROJECTS ────────────────────────────────────────────────────────
router.get('/', verifyToken, async (req, res) => {
    try {
        // The ticket lists also show the tickets of cancelled invoices, marked as cancelled
        const includeCancelled = req.query.include_cancelled === '1';
        let query = `
            SELECT p.*, 
                   COALESCE(pi.invoice_number, p.assignment_id) as assignment_id,
                   c.Name as customer_name,
                   c.mobile_number as customer_phone,
                   c.Address as customer_address,
                   pi.status as invoice_status,
                   t.name as technician_name,
                   co.name as coordinator_name,
                   td.\`Truck Number\` as truck_number,
                   (SELECT GROUP_CONCAT(DISTINCT pf.device_name ORDER BY pf.device_name SEPARATOR ', ') FROM project_devices_to_fit pf WHERE pf.project_id = p.id) as device_names,
                   ${SERVICE_PROJECT_SQL} as is_service_project,
                   (SELECT COUNT(*) FROM installation_messages m WHERE m.project_id = p.id AND m.sender_id != ? AND m.read_at IS NULL) as unread_count
            FROM installation_projects p
            LEFT JOIN portal_invoices pi ON (p.portal_invoice_id = pi.id OR p.assignment_id = pi.invoice_number OR p.assignment_id = pi.id)
            JOIN hexaennea_logistics_customers c ON p.customer_id = c.id
            LEFT JOIN portal_users t ON p.technician_id = t.id
            LEFT JOIN portal_users co ON ${CURRENT_COORDINATOR_SQL} = co.id
            LEFT JOIN truck_details td ON p.truck_id = td.id
            WHERE p.is_archived = 0
              ${includeCancelled ? '' : "AND (pi.status IS NULL OR pi.status NOT IN ('declined', 'rejected', 'cancelled'))"}
        `;
        const params = [req.user.id];

        // Technicians see their assigned projects; Project Coordinators see the projects of the
        // invoices they currently coordinate (after a coordinator change, the previous coordinator
        // no longer sees them). Admins and Sales Admins see all installation projects.
        if (req.user.role === 'Project Coordinator') {
            query += ` AND ${CURRENT_COORDINATOR_SQL} = ?`;
            params.push(req.user.id);
        } else if (req.user.role === 'Technician') {
            query += ` AND p.technician_id = ?
                AND (
                    p.assignment_id IS NULL
                    OR pi.id IS NOT NULL
                    OR EXISTS (
                        SELECT 1 FROM device_purchase dp
                        JOIN portal_invoices pi2 ON (pi2.id = dp.portal_invoice_id OR pi2.id = p.portal_invoice_id)
                        WHERE (pi2.invoice_number = p.assignment_id OR pi2.id = p.assignment_id OR pi2.id = p.portal_invoice_id)
                          AND pi2.status NOT IN ('declined', 'rejected', 'cancelled')
                    )
                    OR ${SERVICE_PROJECT_SQL}
                )`;
            params.push(req.user.id);
        }


        query += ` ORDER BY p.created_at DESC`;

        const [rows] = await pool.query(query, params);
        // A ticket can match two invoices through its old assignment number; list it once
        const projects = [...new Map(rows.map(row => [row.id, row])).values()];
        res.json(projects);
    } catch (err) {
        console.error("Fetch projects error:", err);
        res.status(500).json({ error: 'Failed to fetch projects' });
    }
});

// ─── TICKET COUNTS (sidebar badges) ──────────────────────────────────────────
router.get('/counts', verifyToken, requirePermission('projects.view'), async (req, res) => {
    try {
        const ownOnly = req.user.role === 'Project Coordinator';
        const [[row]] = await pool.query(`
            SELECT COUNT(DISTINCT CASE WHEN p.status = 'Waiting Approval' THEN p.id END) as in_review,
                   COUNT(DISTINCT CASE WHEN p.status = 'Assigned' AND p.technician_id IS NULL THEN p.id END) as needs_technician
            FROM installation_projects p
            LEFT JOIN portal_invoices pi ON (p.portal_invoice_id = pi.id OR p.assignment_id = pi.invoice_number OR p.assignment_id = pi.id)
            WHERE p.is_archived = 0
              AND (pi.status IS NULL OR pi.status NOT IN ('declined', 'rejected', 'cancelled'))
              ${ownOnly ? `AND ${CURRENT_COORDINATOR_SQL} = ?` : ''}
        `, ownOnly ? [req.user.id] : []);
        let needsTechnician = Number(row.needs_technician) || 0;
        // The coordinator's Tickets page also lists confirmed invoices that have no ticket yet
        if (ownOnly) {
            for (const inv of await getPendingAssignments(req.user)) {
                if (Number(inv.order_confirmation) !== 1) continue;
                if (Number(inv.total_devices) > Number(inv.assigned_devices)) needsTechnician++;
                if (inv.service_items && (inv.coordinator_status || 'pending') === 'pending') needsTechnician++;
            }
        }
        // Urgent invoices of the admins, waiting for a Super Admin
        let invoiceRequests = 0;
        if (req.user.role === 'Super Admin') {
            try {
                const [[pending]] = await pool.query("SELECT COUNT(*) AS total FROM invoice_requests WHERE status = 'pending'");
                invoiceRequests = Number(pending.total);
            } catch (err) {
                if (err.code !== 'ER_NO_SUCH_TABLE') throw err; // a database without the table yet
            }
        }
        // Finished installations whose customer still needs a Device app login
        const appLogins = (await customersToSetUp(pool, req.user)).length;
        res.json({ in_review: Number(row.in_review) || 0, needs_technician: needsTechnician, invoice_requests: invoiceRequests, app_logins: appLogins });
    } catch (err) {
        console.error("Fetch project counts error:", err);
        res.status(500).json({ error: 'Failed to fetch ticket counts' });
    }
});

// ─── TECHNICIAN: WHO TO CALL ─────────────────────────────────────────────────
// The admins (Project Coordinators) of the technician's open jobs, with their mobile number. Without an
// open job: the admin of the newest one.
router.get('/my-admins', verifyToken, requirePermission('projects.technician'), async (req, res) => {
    try {
        const [rows] = await pool.query(`
            SELECT co.id, co.name, p.status, COALESCE(pi.invoice_number, p.assignment_id) as ticket
            FROM installation_projects p
            LEFT JOIN portal_invoices pi ON (p.portal_invoice_id = pi.id OR p.assignment_id = pi.invoice_number OR p.assignment_id = pi.id)
            JOIN portal_users co ON ${CURRENT_COORDINATOR_SQL} = co.id AND co.is_active = 1
            WHERE p.technician_id = ? AND p.is_archived = 0
              AND (pi.status IS NULL OR pi.status NOT IN ('declined', 'rejected', 'cancelled'))
            ORDER BY p.created_at DESC
        `, [req.user.id]);
        const open = rows.filter(row => !['Approved', 'Completed', 'Cancelled'].includes(row.status));
        const admins = new Map();
        for (const { id, name, ticket } of open.length ? open : rows.slice(0, 1)) {
            if (!admins.has(id)) admins.set(id, { id, name, tickets: [] });
            if (ticket && !admins.get(id).tickets.includes(ticket)) admins.get(id).tickets.push(ticket);
        }
        res.json(await withMobileNumbers([...admins.values()]));
    } catch (err) {
        console.error("Fetch technician admins error:", err);
        res.status(500).json({ error: 'Failed to fetch the admin numbers' });
    }
});

// ─── TECHNICIAN: DEVICES ON MY JOBS ──────────────────────────────────────────
router.get('/my-devices', verifyToken, requirePermission('projects.technician'), async (req, res) => {
    try {
        const [devices] = await pool.query(`
            SELECT pf.id, pf.project_id, pf.device_name, d.type as device_type,
                   COALESCE(di.imei_number, pf.imei) as imei,
                   COALESCE(pf.sim_number, di.sim_number) as sim_number,
                   p.status as project_status, p.approved_at, p.created_at,
                   c.Name as customer_name, td.\`Truck Number\` as truck_number
            FROM project_devices_to_fit pf
            JOIN installation_projects p ON p.id = pf.project_id
            LEFT JOIN portal_invoices pi ON pi.id = p.portal_invoice_id
            LEFT JOIN devices d ON d.id = pf.device_model_id
            LEFT JOIN device_inventory di ON di.id = pf.inventory_id
            LEFT JOIN hexaennea_logistics_customers c ON c.id = p.customer_id
            LEFT JOIN truck_details td ON td.id = p.truck_id
            WHERE p.technician_id = ? AND p.is_archived = 0
              AND (pi.status IS NULL OR pi.status NOT IN ('declined', 'rejected', 'cancelled'))
            ORDER BY p.created_at DESC, pf.device_name
        `, [req.user.id]);
        res.json(devices);
    } catch (err) {
        console.error("Fetch technician devices error:", err);
        res.status(500).json({ error: 'Failed to fetch your devices' });
    }
});

// ─── GET SINGLE PROJECT DETAILS ──────────────────────────────────────────────
router.get('/:id', verifyToken, jobAccess(), async (req, res) => {
    try {
        const { id } = req.params;
        const [projects] = await pool.query(`
            SELECT p.*,
                   ${CURRENT_COORDINATOR_SQL} as coordinator_id,
                   c.Name as customer_name,
                   c.mobile_number as customer_phone,
                   c.email_address as customer_email,
                   c.Address as customer_address,
                   pi.status as invoice_status,
                   t.name as technician_name,
                   co.name as coordinator_name,
                   td.\`Truck Number\` as truck_number
            FROM installation_projects p
            LEFT JOIN portal_invoices pi ON p.portal_invoice_id = pi.id
            JOIN hexaennea_logistics_customers c ON p.customer_id = c.id
            LEFT JOIN portal_users t ON p.technician_id = t.id
            LEFT JOIN portal_users co ON ${CURRENT_COORDINATOR_SQL} = co.id
            LEFT JOIN truck_details td ON p.truck_id = td.id
            WHERE p.id = ? AND p.is_archived = 0
        `, [id]);

        // Archived projects (coordinator removed on invoice edit) are hidden like missing ones
        if (projects.length === 0) return res.status(404).json({ error: 'Project not found' });
        const project = projects[0];

        // A Project Coordinator only opens projects they currently coordinate (not ones moved to another coordinator)
        if (req.user.role === 'Project Coordinator' && String(project.coordinator_id) !== String(req.user.id)) {
            return res.status(403).json({ error: 'This project is assigned to another Admin.' });
        }

        // Fetch related data (independent queries, run in parallel)
        const [[files], [messages], [checklist], [history], [invoices], [invoiceItems]] = await Promise.all([
            pool.query(`SELECT f.*, u.name as uploader_name FROM installation_files f JOIN portal_users u ON f.uploaded_by = u.id WHERE f.project_id = ? ORDER BY f.uploaded_at DESC`, [id]),
            pool.query(`SELECT m.*, u.name as sender_name FROM installation_messages m JOIN portal_users u ON m.sender_id = u.id WHERE m.project_id = ? ORDER BY m.created_at ASC`, [id]),
            pool.query(`SELECT * FROM installation_checklist WHERE project_id = ?`, [id]),
            pool.query(`SELECT h.*, u.name as changer_name FROM installation_history h JOIN portal_users u ON h.changed_by = u.id WHERE h.project_id = ? ORDER BY h.created_at ASC`, [id]),
            // Without prices: coordinators and technicians have no access to invoice amounts
            pool.query(`SELECT id, invoice_number, company_name, status, order_confirmation, customer_reference, created_at FROM portal_invoices WHERE id = ?`, [project.portal_invoice_id]),
            pool.query(`SELECT id, parent_item_id, description, item_type, quantity FROM portal_invoice_items WHERE invoice_id = ? ORDER BY created_at, id`, [project.portal_invoice_id])
        ]);

        const signedUrlOptions = {
            version: 'v4',
            action: 'read',
            expires: Date.now() + 12 * 60 * 60 * 1000, // 12 hours
        };

        const generateSignedUrl = async (url) => {
            if (!url || !url.includes(`storage.googleapis.com/${bucket.name}/`)) return url;
            try {
                const fileName = url.split(`https://storage.googleapis.com/${bucket.name}/`)[1];
                if (fileName) {
                    const [signedUrl] = await bucket.file(decodeURIComponent(fileName)).getSignedUrl(signedUrlOptions);
                    return signedUrl;
                }
            } catch (e) {
                console.error("Signed URL error:", e);
            }
            return url;
        };

        const processedFiles = await Promise.all(files.map(async f => ({
            ...f,
            file_url: await generateSignedUrl(f.file_url)
        })));

        // Chat files are saved in the `attachment` column; the bucket is private, so the stored
        // URL must be swapped for a signed one or the browser gets "Access denied"
        const processedMessages = await Promise.all(messages.map(async m => ({
            ...m,
            attachment: await generateSignedUrl(m.attachment)
        })));

        // Fetch purchase-allocated inventory items for this project (1-to-1 matching by device model using ROW_NUMBER)
        const [purchaseRows] = await pool.query(`
            SELECT 
                dp.inventory_id as purchase_inventory_id,
                dp.device_id as purchase_device_id,
                di.imei_number as purchase_imei,
                di.mac_id as purchase_mac_id,
                COALESCE(di.sim_number, dp.sim_number) as purchase_sim_number,
                di.sim_provider as purchase_sim_provider,
                dp.sim_provider as purchase_sim_provider_direct,
                ROW_NUMBER() OVER (PARTITION BY dp.device_id ORDER BY dp.id ASC) as rn
            FROM device_purchase dp
            JOIN portal_invoices pi2 ON pi2.id = dp.portal_invoice_id
            LEFT JOIN device_inventory di ON di.id = dp.inventory_id
            WHERE pi2.invoice_number = ?
              -- skip units already held by another project of this invoice (one invoice can have
              -- several projects, e.g. its second device assigned to a technician on a later day)
              AND NOT EXISTS (
                  SELECT 1 FROM project_devices_to_fit opf
                  JOIN installation_projects op ON op.id = opf.project_id
                  WHERE opf.inventory_id = dp.inventory_id AND op.id <> ? AND op.is_archived = 0
              )
        `, [project.assignment_id || '', id]);

        // Build lookup: device_model_id -> list of purchase rows (ordered)
        const purchaseByModel = {};
        for (const row of purchaseRows) {
            if (!purchaseByModel[row.purchase_device_id]) purchaseByModel[row.purchase_device_id] = [];
            purchaseByModel[row.purchase_device_id].push(row);
        }
        // Track how many slots we've assigned per model
        const purchaseUsageCount = {};

        // Fetch devices to fit with their device_type and flow steps
        let [rawDevices] = await pool.query(`
            SELECT 
                pf.*,
                d.type as device_type,
                fs.id as flow_step_id,
                fs.step_name,
                fs.requires_file,
                fs.file_description,
                fs.is_fuel_calibration,
                fs.step_order,
                fp.completed as step_completed,
                fp.uploaded_file_url as step_file_url,
                fp.remarks as step_remarks,
                fp.completed_at as step_completed_at
            FROM project_devices_to_fit pf
            LEFT JOIN devices d ON d.id = pf.device_model_id
            LEFT JOIN device_model_flows fs ON fs.device_model_id = pf.device_model_id
            LEFT JOIN project_device_flow_progress fp ON fp.project_device_id = pf.id AND fp.flow_step_id = fs.id
            WHERE pf.project_id = ?
            ORDER BY pf.id, fs.step_order ASC
        `, [id]);

        // Service projects have no devices to fit; only their checklist applies
        const isService = checklist.some(c => (c.item_name || '').startsWith(SERVICE_CHECKLIST_PREFIX));

        // Auto-heal: If project_devices_to_fit is empty, auto-populate from invoice/purchases/checklist
        if (rawDevices.length === 0 && !isService) {
            let portalInvoiceId = null;
            if (project.assignment_id) {
                const [invRows] = await pool.query("SELECT id FROM portal_invoices WHERE invoice_number = ?", [project.assignment_id]);
                if (invRows.length > 0) portalInvoiceId = invRows[0].id;
            }

            let devicesToAdd = [];
            if (portalInvoiceId) {
                let activeTruckId = project.truck_id;
                if (!activeTruckId) {
                    const [recent] = await pool.query("SELECT truck_id FROM device_purchase WHERE portal_invoice_id = ? ORDER BY id DESC LIMIT 1", [portalInvoiceId]);
                    if (recent.length > 0) activeTruckId = recent[0].truck_id;
                }
                if (activeTruckId) {
                    // Devices another project of this invoice already holds belong to that project
                    const [dpRows] = await pool.query(`
                        SELECT dp.device_id, d.name
                        FROM device_purchase dp
                        JOIN devices d ON dp.device_id = d.id
                        WHERE dp.portal_invoice_id = ? AND dp.truck_id = ?
                          AND NOT EXISTS (
                              SELECT 1 FROM project_devices_to_fit opf
                              JOIN installation_projects op ON op.id = opf.project_id
                              WHERE opf.inventory_id = dp.inventory_id AND op.id <> ? AND op.is_archived = 0
                          )
                    `, [portalInvoiceId, activeTruckId, id]);
                    devicesToAdd = dpRows.map(d => ({ device_id: d.device_id, name: d.name }));
                }

                if (devicesToAdd.length === 0) {
                    const [items] = await pool.query(`
                        SELECT COALESCE(pii.device_id, d.id) as device_id, d.name
                        FROM portal_invoice_items pii
                        JOIN devices d ON (pii.device_id = d.id OR (pii.device_id IS NULL AND LOWER(TRIM(pii.description)) = LOWER(TRIM(d.name))))
                        WHERE pii.invoice_id = ? AND LOWER(COALESCE(d.type, pii.item_type)) = 'device'
                    `, [portalInvoiceId]);
                    devicesToAdd = items.map(i => ({ device_id: i.device_id, name: i.name }));
                }
            }

            if (devicesToAdd.length === 0) {
                const [chkRows] = await pool.query("SELECT item_name FROM installation_checklist WHERE project_id = ?", [id]);
                const [allDevs] = await pool.query("SELECT id, name FROM devices");
                
                for (const chk of chkRows) {
                    const cleanName = chk.item_name.replace(/\s+Installed$/i, '').trim();
                    const matched = allDevs.find(d => d.name.toLowerCase() === cleanName.toLowerCase());
                    if (matched) {
                        devicesToAdd.push({ device_id: matched.id, name: matched.name });
                    }
                }
            }

            if (devicesToAdd.length > 0) {
                for (const d of devicesToAdd) {
                    const projDeviceId = uuidv4();
                    await pool.query(`
                        INSERT INTO project_devices_to_fit (id, project_id, device_model_id, device_name, status)
                        VALUES (?, ?, ?, ?, 'Pending')
                    `, [projDeviceId, id, d.device_id, d.name]);

                    const [flowSteps] = await pool.query(`
                        SELECT id FROM device_model_flows WHERE device_model_id = ?
                    `, [d.device_id]);

                    for (const step of flowSteps) {
                        await pool.query(`
                            INSERT INTO project_device_flow_progress (id, project_device_id, flow_step_id, completed)
                            VALUES (?, ?, ?, 0)
                        `, [uuidv4(), projDeviceId, step.id]);
                    }
                }

                const [reQueried] = await pool.query(`
                    SELECT 
                        pf.*,
                        d.type as device_type,
                        fs.id as flow_step_id,
                        fs.step_name,
                        fs.requires_file,
                        fs.file_description,
                        fs.is_fuel_calibration,
                        fs.step_order,
                        fp.completed as step_completed,
                        fp.uploaded_file_url as step_file_url,
                        fp.remarks as step_remarks,
                        fp.completed_at as step_completed_at
                    FROM project_devices_to_fit pf
                    LEFT JOIN devices d ON d.id = pf.device_model_id
                    LEFT JOIN device_model_flows fs ON fs.device_model_id = pf.device_model_id
                    LEFT JOIN project_device_flow_progress fp ON fp.project_device_id = pf.id AND fp.flow_step_id = fs.id
                    WHERE pf.project_id = ?
                    ORDER BY pf.id, fs.step_order ASC
                `, [id]);

                rawDevices = reQueried;
            }
        }

        // Group by device id and collect flow steps
        const devicesMap = {};
        for (const row of rawDevices) {
            if (!devicesMap[row.id]) {
                // If the device slot already has an inventory_id from a previous save, use it
                // Otherwise, auto-assign from purchase rows for this device model
                let preAssignedImei = row.imei;
                let preAssignedMacId = row.mac_id;
                let preAssignedSim = row.sim_number;
                let preAssignedInventoryId = row.inventory_id;
                let preAssignedSimProvider = null;

                if (!preAssignedInventoryId && purchaseByModel[row.device_model_id]) {
                    const usageIdx = purchaseUsageCount[row.device_model_id] || 0;
                    const purchaseEntry = purchaseByModel[row.device_model_id][usageIdx];
                    if (purchaseEntry) {
                        preAssignedImei = purchaseEntry.purchase_imei;
                        preAssignedMacId = purchaseEntry.purchase_mac_id;
                        preAssignedSim = purchaseEntry.purchase_sim_number;
                        // Use inventory sim_provider, fall back to purchase sim_provider
                        preAssignedSimProvider = purchaseEntry.purchase_sim_provider || purchaseEntry.purchase_sim_provider_direct;
                        preAssignedInventoryId = purchaseEntry.purchase_inventory_id;
                        purchaseUsageCount[row.device_model_id] = usageIdx + 1;
                    }
                }

                devicesMap[row.id] = {
                    id: row.id,
                    project_id: row.project_id,
                    device_model_id: row.device_model_id,
                    device_name: row.device_name,
                    device_type: row.device_type || 'device',
                    status: row.status,
                    uploaded_file_url: row.uploaded_file_url ? await generateSignedUrl(row.uploaded_file_url) : null,
                    remarks: row.remarks,
                    imei: preAssignedImei,
                    mac_id: preAssignedMacId,
                    sim_number: preAssignedSim,
                    sim_provider: preAssignedSimProvider,
                    inventory_id: preAssignedInventoryId,
                    flow_steps: []
                };
            }
            if (row.flow_step_id) {
                devicesMap[row.id].flow_steps.push({
                    id: row.flow_step_id,
                    step_name: row.step_name,
                    requires_file: row.requires_file,
                    file_description: row.file_description,
                    is_fuel_calibration: row.is_fuel_calibration || 0,
                    step_order: row.step_order,
                    completed: row.step_completed || 0,
                    uploaded_file_url: row.step_file_url ? await generateSignedUrl(row.step_file_url) : null,
                    remarks: row.step_remarks,
                    completed_at: row.step_completed_at
                });
            }
        }
        const devicesToFit = Object.values(devicesMap);
        const stepChecklist = await jobChecklist.getJobChecklist(pool, id);

        let existingCalibration = null;
        if (project.truck_number) {
            const [cals] = await pool.query(`SELECT calibration FROM fuel_calibration WHERE truck_no = ? LIMIT 1`, [project.truck_number]);
            if (cals.length > 0) {
                try {
                    existingCalibration = typeof cals[0].calibration === 'string' ? JSON.parse(cals[0].calibration) : cals[0].calibration;
                } catch (e) {
                    console.error("Failed to parse existing calibration:", e);
                }
            }
        }

        res.json({
            ...project,
            is_service_project: isService,
            files: processedFiles,
            messages: processedMessages,
            checklist,
            history,
            invoice: invoices.length > 0 ? { ...invoices[0], items: invoiceItems } : null,
            existingCalibration,
            devicesToFit,
            step_checklist: stepChecklist // null while the job uses the earlier checklist
        });
    } catch (err) {
        console.error("Fetch project details error:", err);
        res.status(500).json({ error: 'Failed to fetch project details' });
    }
});

// ─── CREATE PROJECT ──────────────────────────────────────────────────────────
router.post('/', verifyToken, async (req, res) => {
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();

        const { assignment_id, portal_invoice_id, customer_id, truck_id, technician_id, coordinator_id, priority, eta, remarks } = req.body;
        const projectId = uuidv4();

        // Resolve portalInvoiceId if not passed explicitly
        let resolvedPortalInvoiceId = portal_invoice_id || null;
        if (!resolvedPortalInvoiceId && assignment_id) {
            const [invRows] = await conn.query("SELECT id FROM portal_invoices WHERE invoice_number = ? OR id = ?", [assignment_id, assignment_id]);
            if (invRows.length > 0) {
                resolvedPortalInvoiceId = invRows[0].id;
            }
        }

        await conn.query(`
            INSERT INTO installation_projects 
            (id, assignment_id, portal_invoice_id, customer_id, truck_id, technician_id, coordinator_id, priority, eta, remarks, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Assigned')
        `, [projectId, assignment_id || null, resolvedPortalInvoiceId, customer_id, truck_id || null, technician_id, coordinator_id, priority, eta || null, remarks || null]);

        // Create checklist items from purchased devices
        let checklistItems = [];

        // Find portal_invoice_id from invoice_number (assignment_id)
        let portalInvoiceId = null;
        if (assignment_id) {
            const [invRows] = await conn.query("SELECT id FROM portal_invoices WHERE invoice_number = ?", [assignment_id]);
            if (invRows.length > 0) {
                portalInvoiceId = invRows[0].id;
            }
        }

        if (portalInvoiceId) {
            let activeTruckId = truck_id;
            if (!activeTruckId) {
                // If truck_id was null (e.g. newly created truck), find the truck_id of the most recent device for this invoice
                const [recentDevices] = await conn.query(`SELECT truck_id FROM device_purchase WHERE portal_invoice_id = ? ORDER BY id DESC LIMIT 1`, [portalInvoiceId]);
                if (recentDevices.length > 0) {
                    activeTruckId = recentDevices[0].truck_id;
                }
            }

            if (activeTruckId) {
                const [devices] = await conn.query(`
                    SELECT dp.device_id, d.name 
                    FROM device_purchase dp
                    JOIN devices d ON dp.device_id = d.id
                    WHERE dp.portal_invoice_id = ? AND dp.truck_id = ?
                `, [portalInvoiceId, activeTruckId]);

                if (devices.length > 0) {
                    checklistItems = devices.map(d => `${d.name} Installed`);
                    
                    // Populate project_devices_to_fit
                    for (const d of devices) {
                        const projDeviceId = uuidv4();
                        await conn.query(`
                            INSERT INTO project_devices_to_fit 
                            (id, project_id, device_model_id, device_name, status)
                            VALUES (?, ?, ?, ?, 'Pending')
                        `, [projDeviceId, projectId, d.device_id, d.name]);
                        
                        // Check if this device model has flow steps
                        const [flowSteps] = await conn.query(`
                            SELECT id FROM device_model_flows WHERE device_model_id = ?
                        `, [d.device_id]);
                        
                        for (const step of flowSteps) {
                            await conn.query(`
                                INSERT INTO project_device_flow_progress
                                (id, project_device_id, flow_step_id, completed)
                                VALUES (?, ?, ?, 0)
                            `, [uuidv4(), projDeviceId, step.id]);
                        }
                    }
                }
            }
        }

        // Fallback to defaults if no devices found
        if (checklistItems.length === 0) {
            checklistItems = ['GPS Installed', 'Fuel Sensor Installed', 'Relay Connected', 'SIM Activated'];
        }

        // Populate project_devices_to_fit for any checklist items that match catalog devices if not already populated
        const [existingFit] = await conn.query("SELECT id FROM project_devices_to_fit WHERE project_id = ?", [projectId]);
        if (existingFit.length === 0) {
            const [allDevs] = await conn.query("SELECT id, name FROM devices");
            for (const item of checklistItems) {
                const cleanName = item.replace(/\s+Installed$/i, '').trim();
                const matched = allDevs.find(d => d.name.toLowerCase() === cleanName.toLowerCase());
                if (matched) {
                    const projDeviceId = uuidv4();
                    await conn.query(`
                        INSERT INTO project_devices_to_fit (id, project_id, device_model_id, device_name, status)
                        VALUES (?, ?, ?, ?, 'Pending')
                    `, [projDeviceId, projectId, matched.id, matched.name]);

                    const [flowSteps] = await conn.query(`
                        SELECT id FROM device_model_flows WHERE device_model_id = ?
                    `, [matched.id]);

                    for (const step of flowSteps) {
                        await conn.query(`
                            INSERT INTO project_device_flow_progress (id, project_device_id, flow_step_id, completed)
                            VALUES (?, ?, ?, 0)
                        `, [uuidv4(), projDeviceId, step.id]);
                    }
                }
            }
        }

        // Always add Testing Completed
        checklistItems.push('Testing Completed');

        for (const item of checklistItems) {
            await conn.query(`INSERT INTO installation_checklist (id, project_id, item_name) VALUES (?, ?, ?)`, [uuidv4(), projectId, item]);
        }

        // Add history
        await addHistory(conn, projectId, 'Assigned', req.user.id, 'Project created and assigned to technician');

        await conn.commit();
        await logActivity(req.user.id, req.user.email, 'project_created', { projectId, customer_id, technician_id, coordinator_id, assignment_id: assignment_id || null }, req.ip);
        res.status(201).json({ message: 'Project created successfully', projectId });
    } catch (err) {
        await conn.rollback();
        console.error("Create project error:", err);
        res.status(500).json({ error: 'Failed to create project' });
    } finally {
        conn.release();
    }
});

// ─── UPDATE PROJECT DETAILS ───────────────────────────────────────────────────
router.put('/:id', verifyToken, jobAccess({ manage: true }), async (req, res) => {
    try {
        const { id } = req.params;
        const { technician_id, coordinator_id, priority, eta, remarks } = req.body;

        // Another technician has to accept the job again, so it can't change once the work has started
        const job = await findJob(pool, id);
        const changesTechnician = String(job?.technician_id || '') !== String(technician_id || '');
        if (changesTechnician && !['Assigned', 'Accepted'].includes(job?.status)) {
            return res.status(409).json({ error: 'The technician can only be changed before the work starts', message: 'The technician can only be changed before the work starts' });
        }

        await pool.query(
            `UPDATE installation_projects 
             SET ${changesTechnician ? "status = 'Assigned', " : ''}technician_id = ?, coordinator_id = ?, priority = ?, eta = ?, remarks = ?
             WHERE id = ?`,
            [technician_id || null, coordinator_id || null, priority, eta || null, remarks || null, id]
        );
        if (changesTechnician) await notifyUsers(pool, [technician_id], 'New Job', `You have been assigned the job ${job.ticket_number || job.truck_number || ''}.`);
        await logActivity(req.user.id, req.user.email, 'project_updated', { projectId: id, technician_id, coordinator_id, priority }, req.ip);
        res.json({ message: 'Project details updated' });
    } catch (err) {
        console.error("Update project error:", err);
        res.status(500).json({ error: 'Failed to update project' });
    }
});

// ─── REASSIGN TECHNICIAN (only before the work starts) ────────────────
router.put('/:id/reassign-technician', verifyToken, jobAccess({ manage: true }), async (req, res) => {
    const { id } = req.params;
    const { technician_id, remarks } = req.body;
    if (!technician_id) return res.status(400).json({ message: 'Select a technician' });

    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const project = await findJob(conn, id, true);
        if (!project) {
            await conn.rollback();
            return res.status(404).json({ message: 'Project not found' });
        }
        if (!['Assigned', 'Accepted'].includes(project.status)) {
            await conn.rollback();
            return res.status(409).json({ message: 'The technician can only be changed before the work starts' });
        }
        if (String(project.technician_id) === String(technician_id)) {
            await conn.rollback();
            return res.status(400).json({ message: 'Project is already assigned to this technician' });
        }
        const [[tech]] = await conn.query("SELECT name FROM portal_users WHERE id = ? AND role = 'Technician' AND is_active = 1", [technician_id]);
        if (!tech) {
            await conn.rollback();
            return res.status(400).json({ message: 'Selected user is not a technician' });
        }

        await conn.query("UPDATE installation_projects SET technician_id = ?, status = 'Assigned' WHERE id = ?", [technician_id, id]);
        await addHistory(conn, id, 'Assigned', req.user.id, `Reassigned to ${tech.name}${remarks ? `: ${remarks}` : ''}`);
        await notifyUsers(conn, [technician_id], 'New Job', `You have been assigned the job ${project.ticket_number || project.truck_number || ''}.`);
        if (project.technician_id) await notifyUsers(conn, [project.technician_id], 'Job Given to Another Technician', `The job ${project.ticket_number || project.truck_number || ''} is no longer yours.`);
        await conn.commit();

        await logActivity(req.user.id, req.user.email, 'project_technician_reassigned', { projectId: id, from: project.technician_id, to: technician_id, remarks: remarks || null }, req.ip);
        res.json({ message: `Project reassigned to ${tech.name}` });
    } catch (err) {
        await conn.rollback();
        console.error("Reassign technician error:", err);
        res.status(500).json({ message: 'Failed to reassign technician' });
    } finally {
        conn.release();
    }
});

// ─── TECHNICIAN: REJECT A NEW JOB ────────────────────────────────────────────
// The job stays 'Assigned' without a technician, so its coordinator can give it to someone else
// with "Reassign Technician". The reason goes on the timeline and to the coordinator's notifications.
router.put('/:id/decline', verifyToken, requirePermission('projects.technician'), async (req, res) => {
    const { id } = req.params;
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 3 || reason.length > 500) return res.status(400).json({ message: 'Give a reason of 3 to 500 characters' });

    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const project = await findJob(conn, id, true);
        if (!project || String(project.technician_id) !== String(req.user.id)) {
            await conn.rollback();
            return res.status(project ? 403 : 404).json({ message: 'This job is not assigned to you' });
        }
        if (project.status !== 'Assigned') {
            await conn.rollback();
            return res.status(409).json({ message: 'Only a new job can be rejected' });
        }

        await conn.query("UPDATE installation_projects SET technician_id = NULL WHERE id = ?", [id]);
        await addHistory(conn, id, 'Assigned', req.user.id, `Rejected by ${req.user.name}: ${reason}`);

        await notifyUsers(conn, await reviewerIds(conn, project.current_coordinator_id), 'Job Rejected',
            `${req.user.name} rejected the job ${project.ticket_number || ''}: ${reason}. Assign another technician.`);
        await conn.commit();

        await logActivity(req.user.id, req.user.email, 'project_declined', { projectId: id, reason }, req.ip);
        res.json({ message: 'Job rejected' });
    } catch (err) {
        await conn.rollback();
        console.error("Decline project error:", err);
        res.status(500).json({ message: 'Failed to reject the job' });
    } finally {
        conn.release();
    }
});

// ─── UPDATE STATUS ───────────────────────────────────────────────────────────
// Who may move a job to a status, and from which ones
const STATUS_RULES = {
    'Accepted': { by: 'technician', from: ['Assigned'] },
    'In Progress': { by: 'technician', from: ['Accepted', 'Changes Requested'] },
    'Waiting Approval': { by: 'technician', from: ['In Progress'] },
    'Approved': { by: 'manager', from: ['Waiting Approval'] },
    'Changes Requested': { by: 'manager', from: ['Waiting Approval'], needsReason: true },
    'Cancelled': { by: 'manager', from: ['Assigned', 'Accepted', 'In Progress', 'Changes Requested', 'Waiting Approval'], needsReason: true }
};

router.put('/:id/status', verifyToken, async (req, res) => {
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const { id } = req.params;
        const { status, remarks, from_step } = req.body;

        const fail = (code, message) => { throw jobChecklist.problem(code, message); };
        const rule = Object.hasOwn(STATUS_RULES, String(status)) ? STATUS_RULES[status] : fail(400, 'Unknown status');
        const reason = String(remarks || '').trim();
        const job = await findJob(conn, id, true) || fail(404, 'Project not found');
        if (rule.by === 'technician' ? !isAssignedTo(req.user, job) : !(await canManage(req.user, job))) {
            fail(403, rule.by === 'technician' ? 'This job is given to another technician' : 'You can\'t change this job');
        }
        const stepChecklist = await jobChecklist.getJobChecklist(conn, id);
        // The earlier checklist is corrected and submitted again without a new start
        const from = status === 'Waiting Approval' && !stepChecklist ? [...rule.from, 'Changes Requested'] : rule.from;
        if (!from.includes(job.status)) fail(409, `This can't be done now: the job is ${String(job.status).toLowerCase()}. Refresh the page.`);
        if (rule.needsReason && (reason.length < 3 || reason.length > 500)) fail(400, 'Give a reason of 3 to 500 characters');
        if (rule.by === 'technician' && ['declined', 'rejected', 'cancelled'].includes(String(job.invoice_status || '').toLowerCase())) fail(409, 'This job is cancelled');

        let note = null; // something the reviewer has to do by hand
        if (stepChecklist && status === 'Waiting Approval') {
            await jobChecklist.finishChecklist(conn, id, stepChecklist);
        } else if (stepChecklist && status === 'Changes Requested') {
            await jobChecklist.reopenChecklist(conn, id, stepChecklist, from_step);
        } else if (stepChecklist && status === 'Approved') {
            await jobChecklist.checkApproval(conn, id, stepChecklist);
            note = await jobChecklist.applyReplacement(conn, job, stepChecklist, req.user);
        } else if (status === 'Cancelled') {
            await jobChecklist.releaseDevices(conn, id, req.user);
        }

        // The approval request to the coordinator needs at least one installation proof
        // (the step-by-step checklist has its own photos)
        if (status === 'Waiting Approval' && !stepChecklist) {
            const [[{ proofCount }]] = await conn.query("SELECT COUNT(*) AS proofCount FROM installation_files WHERE project_id = ?", [id]);
            if (!proofCount) {
                await conn.rollback();
                return res.status(400).json({ error: 'Upload at least one installation proof before submitting for approval', message: 'Upload at least one installation proof before submitting for approval' });
            }
        }

        let updateQuery = `UPDATE installation_projects SET status = ?`;
        const updateParams = [status];

        if (status === 'In Progress') {
            updateQuery += `, started_at = COALESCE(started_at, CURRENT_TIMESTAMP)`; // a rework keeps the first start
        } else if (status === 'Approved') {
            updateQuery += `, approved_at = CURRENT_TIMESTAMP`;
        }

        const serviceProject = await isServiceProject(conn, id);

        // Cancelling a service project puts the invoice's service work back in the pending list
        if (serviceProject && status === 'Cancelled' && job.portal_invoice_id) {
            await conn.query("UPDATE portal_invoices SET coordinator_status = 'pending' WHERE id = ?", [job.portal_invoice_id]);
        }

        // Approving a service project closes the invoice's service work for the coordinator
        if (serviceProject && status === 'Approved') {
            await conn.query(`
                UPDATE portal_invoices pi
                JOIN installation_projects p ON p.portal_invoice_id = pi.id
                SET pi.coordinator_status = 'completed'
                WHERE p.id = ?
            `, [id]);
        }

        if (status === 'Approved' && !serviceProject && !(await attachProjectDevices(conn, id))) {
            // Set is_attached = 1 for related devices in device_purchase (older projects without known devices)
            const [projRows] = await conn.query("SELECT assignment_id, truck_id FROM installation_projects WHERE id = ?", [id]);
            if (projRows.length > 0) {
                const { assignment_id, truck_id } = projRows[0];
                if (assignment_id) {
                    const [invRows] = await conn.query("SELECT id FROM portal_invoices WHERE invoice_number = ?", [assignment_id]);
                    if (invRows.length > 0) {
                        const portalInvoiceId = invRows[0].id;
                        let activeTruckId = truck_id;
                        if (!activeTruckId) {
                            const [recentDevices] = await conn.query("SELECT truck_id FROM device_purchase WHERE portal_invoice_id = ? ORDER BY id DESC LIMIT 1", [portalInvoiceId]);
                            if (recentDevices.length > 0) {
                                activeTruckId = recentDevices[0].truck_id;
                            }
                        }
                        if (activeTruckId) {
                            await conn.query("UPDATE device_purchase SET is_attached = 1 WHERE portal_invoice_id = ? AND truck_id = ?", [portalInvoiceId, activeTruckId]);
                        } else {
                            await conn.query("UPDATE device_purchase SET is_attached = 1 WHERE portal_invoice_id = ?", [portalInvoiceId]);
                        }
                    }
                }
            }
        }


        updateQuery += ` WHERE id = ?`;
        updateParams.push(id);

        await conn.query(updateQuery, updateParams);
        await addHistory(conn, id, status, req.user.id, [remarks, note].filter(Boolean).join(' '));

        const name = [job.ticket_number, job.truck_number].filter(Boolean).join(' · ') || 'your job';
        if (status === 'Accepted') await notifyUsers(conn, await reviewerIds(conn, job.current_coordinator_id), 'Job Accepted', `${req.user.name} accepted the job ${name}.`);
        if (status === 'Waiting Approval') await notifyUsers(conn, await reviewerIds(conn, job.current_coordinator_id), 'Job Submitted for Review', `${req.user.name} submitted the job ${name}.`);
        if (status === 'Approved') await notifyUsers(conn, [job.technician_id], 'Job Approved', `Your job ${name} was approved.`);
        if (status === 'Approved') await remindToCreateLogin(conn, job.current_coordinator_id, id);
        if (status === 'Changes Requested') await notifyUsers(conn, [job.technician_id], 'Job Sent Back', `Your job ${name} was sent back: ${reason}`);
        if (status === 'Cancelled') await notifyUsers(conn, [job.technician_id], 'Job Cancelled', `The job ${name} was cancelled: ${reason}`);

        await conn.commit();
        await logActivity(req.user.id, req.user.email, 'project_status_changed', { projectId: id, newStatus: status, remarks }, req.ip);
        res.json({ message: `Status updated to ${status}`, note });
    } catch (err) {
        await conn.rollback();
        if (err.isUserError) return res.status(err.status).json({ error: err.message, message: err.message });
        console.error("Update status error:", err);
        res.status(500).json({ error: 'Failed to update status' });
    } finally {
        conn.release();
    }
});

// ─── UPLOAD FILES ────────────────────────────────────────────────────────────
router.post('/:id/files', verifyToken, jobAccess(), handleMulter(upload.array('files', 10)), async (req, res) => {
    try {
        const { id } = req.params;
        const files = req.files;

        if (!files || files.length === 0) {
            return res.status(400).json({ error: 'No files uploaded' });
        }

        const uploadedFileRecords = [];

        for (const file of files) {
            const fileName = `projects/${id}/${uuidv4()}_${file.originalname}`;
            const fileUpload = bucket.file(fileName);

            await new Promise((resolve, reject) => {
                const stream = fileUpload.createWriteStream({
                    metadata: { contentType: file.mimetype }
                });
                stream.on('error', reject);
                stream.on('finish', () => {
                    resolve();
                });
                stream.end(file.buffer);
            });

            // Make public to get a standard URL (Requires bucket to have public access enabled or uniform bucket level access)
            // If the bucket is not public, we need to generate signed URLs later. For now, store the path or public URL.
            const fileUrl = `https://storage.googleapis.com/${bucket.name}/${fileName}`;

            const fileId = uuidv4();
            await pool.query(
                `INSERT INTO installation_files (id, project_id, file_url, file_type, uploaded_by) VALUES (?, ?, ?, ?, ?)`,
                [fileId, id, fileUrl, file.mimetype, req.user.id]
            );

            uploadedFileRecords.push({ id: fileId, file_url: fileUrl, file_type: file.mimetype });
        }

        await logActivity(req.user.id, req.user.email, 'project_files_uploaded', { projectId: id, count: uploadedFileRecords.length }, req.ip);
        res.json({ message: 'Files uploaded successfully', files: uploadedFileRecords });
    } catch (err) {
        console.error("File upload error:", err);
        res.status(500).json({ error: 'Failed to upload files' });
    }
});

// ─── DELETE FILE ─────────────────────────────────────────────────────────────
router.delete('/:id/files/:fileId', verifyToken, jobAccess(), async (req, res) => {
    try {
        const { id, fileId } = req.params;
        
        // Optionally, check if user has permission.
        
        // Get the file record to delete from bucket if needed
        const [files] = await pool.query("SELECT file_url FROM installation_files WHERE id = ? AND project_id = ?", [fileId, id]);
        
        if (files.length === 0) {
            return res.status(404).json({ error: 'File not found' });
        }
        
        // Delete from database
        await pool.query("DELETE FROM installation_files WHERE id = ? AND project_id = ?", [fileId, id]);
        
        await logActivity(req.user.id, req.user.email, 'project_file_deleted', { projectId: id, fileId }, req.ip);
        res.json({ message: 'File deleted successfully' });
    } catch (err) {
        console.error("File delete error:", err);
        res.status(500).json({ error: 'Failed to delete file' });
    }
});

// ─── POST MESSAGE ────────────────────────────────────────────────────────────
router.post('/:id/messages', verifyToken, jobAccess(), handleMulter(upload.single('attachment')), async (req, res) => {
    try {
        const { id } = req.params;
        const { message } = req.body;
        let attachmentUrl = null;

        if (req.file) {
            const fileName = `projects/${id}/chat/${uuidv4()}_${req.file.originalname}`;
            const fileUpload = bucket.file(fileName);
            await new Promise((resolve, reject) => {
                const stream = fileUpload.createWriteStream({
                    metadata: { contentType: req.file.mimetype }
                });
                stream.on('error', reject);
                stream.on('finish', () => resolve());
                stream.end(req.file.buffer);
            });
            attachmentUrl = `https://storage.googleapis.com/${bucket.name}/${fileName}`;
        }

        const msgId = uuidv4();
        await pool.query(
            `INSERT INTO installation_messages (id, project_id, sender_id, message, attachment) VALUES (?, ?, ?, ?, ?)`,
            [msgId, id, req.user.id, message || null, attachmentUrl]
        );

        await logActivity(req.user.id, req.user.email, 'project_message_sent', { projectId: id, hasAttachment: !!attachmentUrl }, req.ip);
        res.json({ message: 'Message sent', id: msgId, attachmentUrl });
    } catch (err) {
        console.error("Send message error:", err);
        res.status(500).json({ error: 'Failed to send message' });
    }
});

// ─── UPDATE CHECKLIST ────────────────────────────────────────────────────────
router.put('/:id/checklist/:itemId', verifyToken, jobAccess(), async (req, res) => {
    try {
        const { id, itemId } = req.params;
        const { completed, remarks } = req.body;

        await pool.query(
            `UPDATE installation_checklist SET completed = ?, remarks = ? WHERE id = ? AND project_id = ?`,
            [completed ? 1 : 0, remarks || null, itemId, id]
        );

        await logActivity(req.user.id, req.user.email, 'project_checklist_updated', { projectId: id, itemId, completed: !!completed }, req.ip);
        res.json({ message: 'Checklist updated' });
    } catch (err) {
        console.error("Update checklist error:", err);
        res.status(500).json({ error: 'Failed to update checklist' });
    }
});
// ─── MARK MESSAGES AS READ ───────────────────────────────────────────────────
router.put('/:id/messages/read', verifyToken, jobAccess(), async (req, res) => {
    try {
        const { id } = req.params;
        await pool.query(
            `UPDATE installation_messages SET read_at = CURRENT_TIMESTAMP WHERE project_id = ? AND sender_id != ? AND read_at IS NULL`,
            [id, req.user.id]
        );
        res.json({ message: 'Messages marked as read' });
    } catch (err) {
        console.error("Mark messages read error:", err);
        res.status(500).json({ error: 'Failed to mark messages as read' });
    }
});

// ─── UPLOAD CALIBRATION ───────────────────────────────────────────────────────────
router.post('/:id/calibration', verifyToken, jobAccess(), async (req, res) => {
    try {
        const { id } = req.params;
        const { calibration, odometer } = req.body;

        if (!calibration || !Array.isArray(calibration) || calibration.length === 0) {
            return res.status(400).json({ error: 'Valid calibration data is required' });
        }

        const [projects] = await pool.query(`SELECT customer_id, truck_id FROM installation_projects WHERE id = ?`, [id]);
        if (projects.length === 0) {
            return res.status(404).json({ error: 'Project not found' });
        }

        const { customer_id, truck_id } = projects[0];

        if (!truck_id) {
            return res.status(400).json({ error: 'No truck assigned to this project' });
        }

        const [trucks] = await pool.query("SELECT `Truck Number` as truck_number FROM truck_details WHERE id = ?", [truck_id]);
        if (trucks.length === 0) {
            return res.status(404).json({ error: 'Truck not found in details' });
        }

        const truck_number = trucks[0].truck_number;
        const calUuid = uuidv4();

        await pool.query("DELETE FROM fuel_calibration WHERE truck_no = ?", [truck_number]);

        await pool.query(
            "INSERT INTO fuel_calibration (uuid, truck_no, calibration, Customer_ID, Odometer) VALUES (?, ?, ?, ?, ?)",
            [calUuid, truck_number, JSON.stringify(calibration), customer_id, odometer || null]
        );

        await logActivity(req.user.id, req.user.email, 'project_calibration_uploaded', { projectId: id, truckNumber: truck_number, customer_id }, req.ip);
        res.json({ message: 'Fuel calibration uploaded successfully' });
    } catch (err) {
        console.error("Upload calibration error:", err);
        res.status(500).json({ error: 'Failed to upload calibration data' });
    }
});

// ─── DELETE DEVICE FLOW STEP FILE ───────────────────────────────────────────────
router.delete('/:id/devices/:deviceId/flow/:stepId/file', verifyToken, jobAccess(), async (req, res) => {
    try {
        const { id, deviceId, stepId } = req.params;

        await pool.query(
            "UPDATE project_device_flow_progress SET uploaded_file_url = NULL WHERE project_device_id = ? AND flow_step_id = ?",
            [deviceId, stepId]
        );
        await pool.query(
            "UPDATE project_devices_to_fit SET uploaded_file_url = NULL WHERE id = ?",
            [deviceId]
        );

        res.json({ message: 'File deleted successfully', file_url: null });
    } catch (err) {
        console.error("Delete flow step file error:", err);
        res.status(500).json({ error: 'Failed to delete file' });
    }
});

// ─── UPDATE DEVICE FLOW STEP ───────────────────────────────────────────────────
router.put('/:id/devices/:deviceId/flow/:stepId', verifyToken, jobAccess(), handleMulter(upload.single('file')), async (req, res) => {
    try {
        const { id, deviceId, stepId } = req.params;
        const { completed, remarks, clearFile } = req.body;
        
        if (clearFile === 'true' || clearFile === true) {
            await pool.query("UPDATE project_device_flow_progress SET uploaded_file_url = NULL WHERE project_device_id = ? AND flow_step_id = ?", [deviceId, stepId]);
            await pool.query("UPDATE project_devices_to_fit SET uploaded_file_url = NULL WHERE id = ?", [deviceId]);
            return res.json({ message: 'File deleted successfully', file_url: null });
        }
        
        let fileUrl = null;
        if (req.file) {
            const fileName = `projects/${id}/flow_${Date.now()}_${req.file.originalname.replace(/\s+/g, '_')}`;
            const file = bucket.file(fileName);
            await file.save(req.file.buffer, {
                metadata: { contentType: req.file.mimetype },
                resumable: false
            });
            fileUrl = `https://storage.googleapis.com/${bucket.name}/${fileName}`;
        }
        
        // check sequential step completion if user is trying to mark step as complete
        const isTargetCompleted = completed === 'true' || completed === true || completed === '1' || completed === 1;
        if (isTargetCompleted) {
            const orderedSteps = await getDeviceFlowSteps(deviceId);
            const targetIndex = orderedSteps.findIndex(s => s.flow_step_id === stepId);
            if (targetIndex > 0) {
                const firstIncomplete = orderedSteps.slice(0, targetIndex).find(s => Number(s.completed) !== 1);
                if (firstIncomplete) {
                    return res.status(400).json({ error: `Cannot complete this step until Step "${firstIncomplete.step_name}" is completed.` });
                }
            }
        }

        // save progress and sync device status
        await saveFlowStepProgress(deviceId, stepId, { completed: isTargetCompleted, remarks: remarks || undefined, fileUrl });

        // Add history
        const conn = await pool.getConnection();
        try {
            await addHistory(conn, id, 'Updated', req.user.id, `Updated flow step for device`);
        } finally {
            conn.release();
        }
        
        await logActivity(req.user.id, req.user.email, 'project_device_flow_updated', { projectId: id, deviceId, stepId, completed: isTargetCompleted }, req.ip);
        res.json({ message: 'Flow step updated successfully', file_url: fileUrl });
    } catch (err) {
        console.error("Update flow step error:", err);
        res.status(500).json({ error: 'Failed to update flow step' });
    }
});

// ─── UPDATE COMPLETE DEVICE (NO FLOWS) ───────────────────────────────────────
router.put('/:id/devices/:deviceId/complete', verifyToken, jobAccess(), handleMulter(upload.single('file')), async (req, res) => {
    try {
        const { id, deviceId } = req.params;
        const { completed, remarks, sim_number, inventory_id } = req.body;
        
        // Uploads are held in memory (multer memoryStorage), so the file must be saved to GCS here
        let fileUrl = null;
        if (req.file) {
            const fileName = `projects/${id}/device_${Date.now()}_${req.file.originalname.replace(/\s+/g, '_')}`;
            await bucket.file(fileName).save(req.file.buffer, {
                metadata: { contentType: req.file.mimetype },
                resumable: false
            });
            fileUrl = `https://storage.googleapis.com/${bucket.name}/${fileName}`;
        }

        const isComplete = (completed === 'true' || completed === true || completed === 1 || completed === '1');
        const status = isComplete ? 'Completed' : 'Pending';

        const conn = await pool.getConnection();
        try {
            await conn.beginTransaction();

            if (fileUrl) {
                await conn.query(
                    `UPDATE project_devices_to_fit SET status = ?, remarks = ?, sim_number = ?, inventory_id = ?, uploaded_file_url = ? WHERE id = ? AND project_id = ?`,
                    [status, remarks || null, sim_number || null, inventory_id || null, fileUrl, deviceId, id]
                );
            } else {
                await conn.query(
                    `UPDATE project_devices_to_fit SET status = ?, remarks = ?, sim_number = ?, inventory_id = ? WHERE id = ? AND project_id = ?`,
                    [status, remarks || null, sim_number || null, inventory_id || null, deviceId, id]
                );
            }

            if (inventory_id) {
                await conn.query(
                    `UPDATE device_inventory SET status = 'Assigned' WHERE id = ?`,
                    [inventory_id]
                );
                await recordInventoryHistory(conn, {
                    inventory_id,
                    created_by: req.user?.email || req.user?.id,
                    status: 'Assigned',
                    remarks: `Assigned in installation project (${id})`
                });
            }

            if (isComplete && !(await attachProjectDevices(conn, id, deviceId))) {
                const [pRows] = await conn.query("SELECT assignment_id, truck_id FROM installation_projects WHERE id = ?", [id]);
                if (pRows.length > 0 && pRows[0].assignment_id) {
                    const [invRows] = await conn.query("SELECT id FROM portal_invoices WHERE invoice_number = ?", [pRows[0].assignment_id]);
                    if (invRows.length > 0) {
                        const portalInvoiceId = invRows[0].id;
                        const activeTruckId = pRows[0].truck_id;
                        if (activeTruckId) {
                            await conn.query("UPDATE device_purchase SET is_attached = 1 WHERE portal_invoice_id = ? AND truck_id = ?", [portalInvoiceId, activeTruckId]);
                        } else {
                            await conn.query("UPDATE device_purchase SET is_attached = 1 WHERE portal_invoice_id = ? LIMIT 1", [portalInvoiceId]);
                        }
                    }
                }
            }


            await conn.commit();
            await logActivity(req.user.id, req.user.email, 'project_device_completed', { projectId: id, deviceId, status, inventory_id: inventory_id || null }, req.ip);
            res.json({ message: 'Device updated successfully', file_url: fileUrl });
        } catch (err) {
            await conn.rollback();
            throw err;
        } finally {
            conn.release();
        }
    } catch (err) {
        console.error("Update device complete error:", err);
        res.status(500).json({ error: 'Failed to update device' });
    }
});

// ─── UPDATE DEVICE INFO (IMEI, MAC ID) ───────────────────────────────────────
router.put('/:id/devices/:deviceId/info', verifyToken, jobAccess(), async (req, res) => {
    try {
        const { id, deviceId } = req.params;
        const { imei, mac_id, inventory_id } = req.body;

        const conn = await pool.getConnection();
        try {
            await conn.beginTransaction();

            await conn.query(
                `UPDATE project_devices_to_fit SET imei = ?, mac_id = ?, inventory_id = ? WHERE id = ? AND project_id = ?`,
                [imei || null, mac_id || null, inventory_id || null, deviceId, id]
            );

            if (inventory_id) {
                await conn.query(
                    `UPDATE device_inventory SET status = 'Assigned' WHERE id = ?`,
                    [inventory_id]
                );
                await recordInventoryHistory(conn, {
                    inventory_id,
                    created_by: req.user?.email || req.user?.id,
                    status: 'Assigned',
                    remarks: `Assigned in installation project (${id})`
                });
            }
            
            await conn.commit();
            await logActivity(req.user.id, req.user.email, 'project_device_info_updated', { projectId: id, deviceId, imei: imei || null, mac_id: mac_id || null }, req.ip);
            res.json({ message: 'Device information updated successfully' });
        } catch (err) {
            await conn.rollback();
            throw err;
        } finally {
            conn.release();
        }
    } catch (err) {
        console.error("Update device info error:", err);
        res.status(500).json({ error: 'Failed to update device info' });
    }
});

// ─── STEP-BY-STEP CHECKLIST (technician) ─────────────────────────────────────
// Runs `work` in a transaction; the checklist's own messages reach the technician as they are
const checklistRoute = (failure, work) => async (req, res) => {
    let conn;
    try {
        conn = await pool.getConnection();
        await conn.beginTransaction();
        const result = await work(conn, req);
        await conn.commit();
        res.json(result);
    } catch (err) {
        if (conn) await conn.rollback().catch(() => {});
        if (err.isUserError) return res.status(err.status).json({ message: err.message });
        console.error(`${failure}:`, err);
        res.status(500).json({ message: failure });
    } finally {
        if (conn) conn.release();
    }
};

const storedFile = (url) => {
    const name = (url || '').split(`https://storage.googleapis.com/${bucket.name}/`)[1];
    return name ? bucket.file(decodeURIComponent(name)) : null;
};
// A replaced or deleted photo; the job doesn't depend on it any more, so a failure is only logged
const deleteStoredFile = (url) => {
    storedFile(url)?.delete().catch(err => console.error('Delete stored file error:', err.message));
};

const text = (value, max) => String(value ?? '').trim().slice(0, max);

const LIVE_FAILED = "The live GPS data can't be read right now. Try again in a minute.";
async function readLiveData(job) {
    try {
        return await liveGps.getLiveData(pool, job);
    } catch (err) {
        console.error('Live GPS data error:', err.message);
        throw jobChecklist.problem(502, LIVE_FAILED);
    }
}

// Where the technician's phone is, as sent with the location step
const phoneLocation = (value) => {
    const [latitude, longitude, accuracy] = ['latitude', 'longitude', 'accuracy'].map(key => (typeof value?.[key] === 'number' ? value[key] : NaN));
    if (!(Math.abs(latitude) <= 90) || !(Math.abs(longitude) <= 180)) return null;
    return { latitude, longitude, accuracy: accuracy > 0 ? accuracy : 0 };
};

router.post('/:id/steps/:stepKey/complete', verifyToken, requirePermission('projects.technician'), checklistRoute('Failed to save the step', async (conn, req) => {
    const { id, stepKey } = req.params;
    let live = null;
    if (liveGps.isLiveStep(stepKey)) {
        const job = await findJob(conn, id);
        if (job && isAssignedTo(req.user, job)) live = await readLiveData(job);
    }
    const step = await jobChecklist.completeStep(conn, id, {
        stepKey, deviceId: text(req.body.device_id, 36), notes: text(req.body.notes, 1000),
        identifier: text(req.body.device_identifier, 100), live, phone: live?.simulator?.phone || phoneLocation(req.body.phone)
    }, req.user);
    await addHistory(conn, id, 'Step Completed', req.user.id, [step.title, step.device_name].filter(Boolean).join(': ') + (live?.simulator ? ' (simulated data)' : ''));
    return { message: `${step.title} saved` };
}));

// The devices attached to the job for its IMEI step, to pick from
router.get('/:id/device-options', verifyToken, jobAccess(), checklistRoute('Failed to load the devices', async (conn, req) =>
    jobChecklist.deviceOptions(conn, req.params.id, text(req.query.device_id, 36))));

const MAX_PHOTO_MB = Number(process.env.MAX_STEP_FILE_MB) > 0 ? Number(process.env.MAX_STEP_FILE_MB) : 5;
const stepFileUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PHOTO_MB * 1024 * 1024, files: 1 } }).single('file');
const receiveStepFile = (req, res, next) => handleMulter(stepFileUpload)(req, res, (err) => {
    if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ message: `The file is too large. The limit is ${MAX_PHOTO_MB} MB.` });
    if (err instanceof multer.MulterError) return res.status(400).json({ message: 'Send one file at a time' });
    next(err);
});
// The file's own first bytes, since a name or type can say anything
const IMAGE_TYPES = {
    'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8,
    'image/png': (b) => b.subarray(1, 4).toString() === 'PNG',
    'image/webp': (b) => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP'
};
const isCsvFile = (file) => /\.csv$/i.test(file.originalname) && !file.buffer.includes(0) // a renamed Excel file has zero bytes
    && ['text/csv', 'application/csv', 'text/plain', 'application/vnd.ms-excel', 'application/octet-stream'].includes(file.mimetype);

const PHOTO_EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
router.put('/:id/step-photos/:slot', verifyToken, jobAccess(), requirePermission('projects.technician'), receiveStepFile, async (req, res) => {
    const { id, slot } = req.params;
    const item = Object.hasOwn(jobChecklist.PHOTO_ITEMS, slot) ? jobChecklist.PHOTO_ITEMS[slot] : null;
    if (!item) return res.status(404).json({ message: 'Unknown photo' });
    if (!req.file) return res.status(400).json({ message: 'Choose a file first' });
    const isCsv = item.kind === 'csv';
    if (isCsv ? !isCsvFile(req.file) : !IMAGE_TYPES[req.file.mimetype]?.(req.file.buffer)) {
        return res.status(400).json({ message: isCsv ? 'Upload a .csv file' : 'The photo must be a JPG, PNG or WEBP image' });
    }
    const extension = isCsv ? 'csv' : PHOTO_EXTENSIONS[req.file.mimetype];
    const mime = isCsv ? 'text/csv' : req.file.mimetype;

    const photo = { slot, deviceId: text(req.body.device_id, 36) };
    const fileName = `projects/${id}/steps/${slot}_${uuidv4()}.${extension}`;
    const fileUrl = `https://storage.googleapis.com/${bucket.name}/${fileName}`;
    let saved = false;
    let replaced = null;
    await checklistRoute('Failed to upload the file', async (conn) => {
        await jobChecklist.findPhoto(conn, id, photo, req.user); // nothing is stored for a job they can't change
        await bucket.file(fileName).save(req.file.buffer, { metadata: { contentType: mime }, resumable: false });
        saved = true;
        replaced = await jobChecklist.savePhoto(conn, id, { ...photo, fileUrl, mime, size: req.file.size }, req.user);
        return { message: `${item.label} uploaded` };
    })(req, res);
    if (res.statusCode === 200) deleteStoredFile(replaced);
    else if (saved) deleteStoredFile(fileUrl);
});

// The file itself, for the people who can open the job
router.get('/:id/step-photos/:slot', verifyToken, jobAccess(), async (req, res) => {
    try {
        const photo = await jobChecklist.storedPhoto(pool, req.params.id, { slot: req.params.slot, deviceId: text(req.query.device_id, 36) });
        const file = photo && storedFile(photo.file_url);
        if (!file) return res.status(404).json({ message: 'This photo is not there any more' });
        const [content] = await file.download();
        res.set({ 'Content-Type': photo.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
        res.send(content);
    } catch (err) {
        console.error('Fetch step photo error:', err.message);
        res.status(500).json({ message: 'Failed to load the photo' });
    }
});

router.delete('/:id/step-photos/:slot', verifyToken, jobAccess(), requirePermission('projects.technician'), async (req, res) => {
    let removed = null;
    await checklistRoute('Failed to delete the file', async (conn) => {
        removed = await jobChecklist.removePhoto(conn, req.params.id, { slot: req.params.slot, deviceId: text(req.query.device_id, 36) }, req.user);
        return { message: 'Deleted' };
    })(req, res);
    if (res.statusCode === 200) deleteStoredFile(removed);
});

// What the vehicle's GPS device last reported, for the technician's checks and the review page
router.get('/:id/live', verifyToken, jobAccess(), async (req, res) => {
    try {
        const job = await findJob(pool, req.params.id);
        res.json({ live: job ? await readLiveData(job) : null });
    } catch (err) {
        if (err.isUserError) return res.status(err.status).json({ message: err.message });
        console.error('Fetch live data error:', err);
        res.status(500).json({ message: 'Failed to load the device data' });
    }
});

// Testing only: changes what the simulated device of the technician's job reports (GPS_SIMULATOR=on)
router.put('/:id/simulator', verifyToken, async (req, res) => {
    if (!gpsSimulator.isOn()) return res.status(404).json({ message: 'The simulator is off' });
    try {
        const job = await findJob(pool, req.params.id);
        if (!job || !isAssignedTo(req.user, job)) return res.status(403).json({ message: 'This job is not assigned to you' });
        if (!gpsSimulator.change(job.id, req.body?.key, req.body?.value)) return res.status(400).json({ message: 'Unknown simulator setting' });
        res.json({ message: 'Simulator updated' });
    } catch (err) {
        console.error('Simulator error:', err);
        res.status(500).json({ message: 'Failed to change the simulator' });
    }
});

router.delete('/:id', verifyToken, jobAccess({ manage: true }), async (req, res) => {
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const { id } = req.params;

        const [pRows] = await conn.query("SELECT * FROM installation_projects WHERE id = ?", [id]);
        if (pRows.length === 0) {
            await conn.rollback();
            conn.release();
            return res.status(404).json({ error: 'Project not found' });
        }

        // Deleting a service project puts the invoice's service work back in the coordinator's pending list
        if (pRows[0].portal_invoice_id && await isServiceProject(conn, id)) {
            await conn.query("UPDATE portal_invoices SET coordinator_status = 'pending' WHERE id = ?", [pRows[0].portal_invoice_id]);
        }

        await conn.query("DELETE FROM installation_checklist WHERE project_id = ?", [id]);
        await conn.query("DELETE FROM installation_files WHERE project_id = ?", [id]);
        await conn.query("DELETE FROM installation_history WHERE project_id = ?", [id]);
        await conn.query("DELETE FROM installation_messages WHERE project_id = ?", [id]);
        await conn.query("DELETE FROM project_device_flow_progress WHERE project_device_id IN (SELECT id FROM project_devices_to_fit WHERE project_id = ?)", [id]);
        await conn.query("DELETE FROM project_devices_to_fit WHERE project_id = ?", [id]);
        await conn.query("DELETE FROM installation_projects WHERE id = ?", [id]);
        for (const table of ['installation_steps', 'installation_step_photos']) {
            await conn.query(`DELETE FROM ${table} WHERE project_id = ?`, [id])
                .catch(err => { if (err.code !== 'ER_NO_SUCH_TABLE') throw err; });
        }


        await conn.commit();
        conn.release();

        await logActivity(req.user.id, req.user.email, 'DELETE_PROJECT', { projectId: id }, req.ip);
        res.json({ message: 'Project deleted successfully' });
    } catch (err) {
        await conn.rollback();
        conn.release();
        console.error("Delete project error:", err);
        res.status(500).json({ error: 'Failed to delete project' });
    }
});

module.exports = router;

