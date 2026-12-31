const express = require('express');
const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');
const { verifyToken, requirePermission, userHasPermission } = require('../middleware/auth');
const { logActivity, recordInventoryHistory } = require('../config/helpers');
const { bucket } = require('../services/gcs');
const { saveFlowStepProgress } = require('../services/deviceFlows');
const { newJobsAlert, saveAlert, sendAlerts } = require('../services/jobAlerts');
const { toISTDateTime, parseIST, fromDbDate, calculateExpiry } = require('../utils/istDateTime');
const multer = require('multer');
const upload = multer({ storage: multer.memoryStorage() });
const { Readable } = require('stream');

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

const router = express.Router();

// True when the inventory unit of device_purchase row `dp` is now on another active assignment
// (it was deactivated → returned to stock → assigned to another project). Such a row can't be reactivated.
const INVENTORY_IN_USE_ELSEWHERE_SQL = `EXISTS (
    SELECT 1 FROM device_purchase other
    WHERE other.inventory_id = dp.inventory_id AND other.id != dp.id AND COALESCE(other.is_active, 1) = 1
)`;

// ─── DEVICE QUOTA HELPERS ───────────────────────────────────────────────────
// The quota shown in the Register Device form (GET /available-quota) and the quota enforced
// when devices are saved (POST / and POST /bulk-assign) must be computed the same way,
// otherwise the form can show "4 left" while saving fails. Both go through these helpers.

// Invoice lines that count as device stock (not subscriptions, services, charges...)
const DEVICE_LINE_FILTER = `
    LOWER(COALESCE(d.type, pii.item_type, '')) NOT IN ('subscription', 'other', 'service', 'installation', 'charge', 'labor', 'shipping')
    AND LOWER(pii.description) NOT LIKE '%installation%'
    AND LOWER(pii.description) NOT LIKE '%fitting%'
    AND LOWER(pii.description) NOT LIKE '%service%'
    AND LOWER(pii.description) NOT LIKE '%labor%'
    AND LOWER(pii.description) NOT LIKE '%shipping%'`;

const normalizeDeviceName = (name) => String(name || '').trim().toLowerCase();

// Finds the invoice a registration belongs to. Prefers the invoice id; an invoice number is
// only looked up within the customer's own invoices (numbers were reused in the past).
async function resolvePortalInvoiceId(db, { invoiceId, invoiceNumber, customerId }) {
    const customer = customerId || null;
    if (invoiceId) {
        const [rows] = await db.query(
            "SELECT id FROM portal_invoices WHERE id = ? AND (? IS NULL OR customer_id = ?)",
            [invoiceId, customer, customer]
        );
        if (rows.length > 0) return rows[0].id;
    }
    if (invoiceNumber) {
        const [rows] = await db.query(
            `SELECT id FROM portal_invoices
             WHERE invoice_number = ? AND (? IS NULL OR customer_id = ?)
             ORDER BY (status = 'cancelled') ASC, order_confirmation DESC
             LIMIT 1`,
            [invoiceNumber, customer, customer]
        );
        if (rows.length > 0) return rows[0].id;
    }
    return null;
}

// Invoiced and already-assigned device counts per device name, for one invoice
// (portalInvoiceId given) or for all of the customer's confirmed invoices.
async function getDeviceQuotaRows(db, customerId, portalInvoiceId) {
    const invoiceScope = portalInvoiceId ? 'pi.id = ? AND ' : '';
    const invoiceParams = portalInvoiceId ? [portalInvoiceId] : [];

    const [invoicedRows] = await db.query(`
        SELECT
            COALESCE(d.name, pii.description) as device_name,
            COALESCE(SUM(pii.quantity), 0) as total_invoiced,
            MAX(pii.validity_period) as validity_period,
            MAX(COALESCE(d.type, pii.item_type)) as device_type
        FROM portal_invoice_items pii
        JOIN portal_invoices pi ON pii.invoice_id = pi.id
        LEFT JOIN devices d ON (
            pii.device_id = d.id OR
            (pii.device_id IS NULL AND LOWER(TRIM(pii.description)) = LOWER(TRIM(d.name)))
        )
        WHERE ${invoiceScope}pi.customer_id = ?
          AND pi.order_confirmation = 1
          AND pi.status != 'cancelled'
          AND ${DEVICE_LINE_FILTER}
        GROUP BY COALESCE(d.name, pii.description)
    `, [...invoiceParams, customerId]);

    const [assignedRows] = await db.query(`
        SELECT d.name as device_name, COUNT(*) as total_assigned
        FROM device_purchase dp
        JOIN devices d ON dp.device_id = d.id
        LEFT JOIN device_inventory inv ON dp.inventory_id = inv.id
        WHERE dp.customer_id = ?
          ${portalInvoiceId ? 'AND dp.portal_invoice_id = ?' : ''}
          AND (inv.ownership_type = 'Company' OR inv.ownership_type IS NULL)
        GROUP BY d.name
    `, [customerId, ...invoiceParams]);

    return { invoicedRows, assignedRows };
}

// { invoiced, assigned } for one device name, matched case/space-insensitively
async function getDeviceQuotaForName(db, customerId, portalInvoiceId, deviceName) {
    const { invoicedRows, assignedRows } = await getDeviceQuotaRows(db, customerId, portalInvoiceId);
    const key = normalizeDeviceName(deviceName);
    const sum = (rows, field) => rows
        .filter(r => normalizeDeviceName(r.device_name) === key)
        .reduce((total, r) => total + Number(r[field] || 0), 0);
    return { invoiced: sum(invoicedRows, 'total_invoiced'), assigned: sum(assignedRows, 'total_assigned') };
}

// Masters endpoints removed.

// ─── DEVICES: GET CUSTOMER TRUCKS ────────────────────────────────────────────
router.get('/trucks/:customerId', verifyToken, requirePermission('devices.view'), async (req, res) => {
    try {
        const [trucks] = await pool.query("SELECT * FROM truck_details WHERE Customer_ID = ?", [req.params.customerId]);
        res.json(trucks);
    } catch (err) {
        console.error("Fetch customer trucks error:", err.message);
        res.status(500).json({ message: 'Internal server error fetching trucks' });
    }
});

// ─── DEVICES: GET AVAILABLE QUOTA ──────────────────────────────────────────
// Supports per-invoice quota tracking via optional ?invoiceId= query param.
// When invoiceId is provided, quota = that invoice's items, used = devices registered to that invoice.
// When invoiceId is absent, falls back to aggregating all confirmed invoices for the customer.
router.get('/available-quota/:customerId', verifyToken, requirePermission('devices.view'), async (req, res) => {
    try {
        const { customerId } = req.params;
        const { invoiceId } = req.query;

        // Invoiced / used device counts (shared with the checks run when devices are saved)
        const { invoicedRows, assignedRows } = await getDeviceQuotaRows(pool, customerId, invoiceId || null);


        let assignedSims;

        if (invoiceId) {
            // ── PER-INVOICE MODE: quota = items on this invoice only ─────
            // Used SIMs registered against this specific invoice
            [assignedSims] = await pool.query(`
                SELECT d.name as device_name, COUNT(*) as total_assigned
                FROM device_purchase dp
                JOIN device_inventory inv ON dp.sim_number = inv.sim_number
                JOIN devices d ON inv.device_id = d.id
                WHERE dp.customer_id = ?
                  AND dp.portal_invoice_id = ?
                  AND LOWER(dp.sim_bought_from) = 'hexigo'
                  AND dp.sim_number IS NOT NULL AND dp.sim_number != ''
                GROUP BY d.name
            `, [customerId, invoiceId]);

        } else {
            // ── LEGACY WHOLE-CUSTOMER MODE (fallback) ────────────────────
            [assignedSims] = await pool.query(`
                SELECT d.name as device_name, COUNT(*) as total_assigned
                FROM device_purchase dp
                JOIN device_inventory inv ON dp.sim_number = inv.sim_number
                JOIN devices d ON inv.device_id = d.id
                WHERE dp.customer_id = ? AND LOWER(dp.sim_bought_from) = 'hexigo' AND dp.sim_number IS NOT NULL AND dp.sim_number != ''
                GROUP BY d.name
            `, [customerId]);
        }

        // Hexigo SIMs count against the invoice's SIM lines whatever SIM model was picked
        // (the save-time check counts any SIM too), so this matches the pending-assignments count.
        let simsToPlace = assignedSims.reduce((sum, r) => sum + Number(r.total_assigned || 0), 0);
        const invoicedSimRows = invoicedRows.filter(r => (r.device_type || '').toLowerCase() === 'sim');
        invoicedSimRows.forEach((simLine, idx) => {
            if (simsToPlace <= 0) return;
            const isLast = idx === invoicedSimRows.length - 1;
            const take = isLast ? simsToPlace : Math.min(simsToPlace, Number(simLine.total_invoiced || 0));
            simsToPlace -= take;
            const existingRow = assignedRows.find(r => r.device_name === simLine.device_name);
            if (existingRow) {
                existingRow.total_assigned = Number(existingRow.total_assigned) + take;
            } else {
                assignedRows.push({ device_name: simLine.device_name, total_assigned: take });
            }
        });
        // No SIM line on the invoice: keep the SIMs under their own model names
        if (invoicedSimRows.length === 0) {
            assignedSims.forEach(simRow => {
                const existingRow = assignedRows.find(r => r.device_name === simRow.device_name);
                if (existingRow) {
                    existingRow.total_assigned = Number(existingRow.total_assigned) + Number(simRow.total_assigned);
                } else {
                    assignedRows.push({ device_name: simRow.device_name, total_assigned: Number(simRow.total_assigned) });
                }
            });
        }

        // Calculate remaining quota per device name
        const quotaMap = {};       // remaining available
        const totalQuotaMap = {};  // total invoiced (before subtraction)
        const usedQuotaMap = {};   // total assigned so far
        const validityMap = {};
        const deviceTypeMap = {};

        invoicedRows.forEach(row => {
            quotaMap[row.device_name] = Number(row.total_invoiced);
            totalQuotaMap[row.device_name] = Number(row.total_invoiced);
            usedQuotaMap[row.device_name] = 0;
            validityMap[row.device_name] = row.validity_period;
            deviceTypeMap[row.device_name] = row.device_type;
        });

        assignedRows.forEach(row => {
            const assigned = Number(row.total_assigned);
            if (quotaMap[row.device_name] !== undefined) {
                quotaMap[row.device_name] -= assigned;
                usedQuotaMap[row.device_name] = assigned;
            } else {
                quotaMap[row.device_name] = -assigned;
                usedQuotaMap[row.device_name] = assigned;
            }
        });

        // Clamp negatives to zero
        Object.keys(quotaMap).forEach(key => {
            quotaMap[key] = Math.max(0, quotaMap[key]);
        });

        // hasQuota = customer has at least one confirmed invoice with device items
        const hasQuota = invoicedRows.length > 0;

        res.json({
            availableQuota: quotaMap,
            totalQuota: totalQuotaMap,
            usedQuota: usedQuotaMap,
            validityMap,
            deviceTypeMap,
            hasQuota
        });
    } catch (err) {
        console.error("Fetch available quota error:", err.message);
        res.status(500).json({ message: 'Internal server error fetching quota' });
    }
});

// ─── DEVICES: GET SIM OPTIONS ──────────────────────────────────────────────────
router.get('/sim-options', verifyToken, requirePermission('devices.view'), async (req, res) => {
    try {
        const [rows] = await pool.query("SHOW COLUMNS FROM device_purchase WHERE Field IN ('sim_provider', 'sim_bought_from')");

        let providers = [];
        let sources = [];

        rows.forEach(row => {
            const match = row.Type.match(/^enum\((.*)\)$/);
            if (match) {
                const values = match[1].split(',').map(v => v.replace(/^'|'$/g, ''));
                if (row.Field === 'sim_provider') providers = values;
                if (row.Field === 'sim_bought_from') sources = values;
            }
        });

        res.json({ providers, sources });
    } catch (err) {
        console.error("Fetch sim options error:", err.message);
        res.status(500).json({ message: 'Internal server error fetching sim options' });
    }
});

// ─── DEVICES: ADD SIM OPTION ───────────────────────────────────────────────────
router.post('/sim-options', verifyToken, requirePermission('devices.create'), async (req, res) => {
    const { field, newValue } = req.body;

    if (!field || !newValue || (field !== 'provider' && field !== 'source')) {
        return res.status(400).json({ message: 'Valid field (provider or source) and newValue are required' });
    }

    try {
        const columnName = field === 'provider' ? 'sim_provider' : 'sim_bought_from';
        const [rows] = await pool.query(`SHOW COLUMNS FROM device_purchase LIKE ?`, [columnName]);

        if (rows.length === 0) return res.status(500).json({ message: 'Column not found' });

        const match = rows[0].Type.match(/^enum\((.*)\)$/);
        let values = [];
        if (match) {
            values = match[1].split(',').map(v => v.replace(/^'|'$/g, ''));
        }

        if (values.includes(newValue)) {
            return res.status(400).json({ message: 'Option already exists' });
        }

        values.push(newValue);
        const enumString = values.map(v => `'${v}'`).join(',');

        await pool.query(`ALTER TABLE device_purchase MODIFY COLUMN \`${columnName}\` ENUM(${enumString})`);

        res.json({ message: 'Option added successfully', values });
    } catch (err) {
        console.error("Add sim option error:", err.message);
        res.status(500).json({ message: 'Internal server error adding sim option' });
    }
});

// ─── DEVICES: GET DEVICE TYPE OPTIONS ──────────────────────────────────────────
router.get('/device-types', verifyToken, requirePermission('devices.view'), async (req, res) => {
    try {
        const [rows] = await pool.query("SHOW COLUMNS FROM devices WHERE Field = 'type'");
        let types = [];
        if (rows.length > 0) {
            const match = rows[0].Type.match(/^enum\((.*)\)$/i);
            if (match) {
                types = match[1].split(',').map(v => v.replace(/^'|'$/g, ''));
            }
        }
        res.json({ types });
    } catch (err) {
        console.error("Fetch device types error:", err.message);
        res.status(500).json({ message: 'Internal server error fetching device types' });
    }
});

// ─── DEVICES: ADD DEVICE TYPE OPTION ───────────────────────────────────────────
router.post('/device-types', verifyToken, requirePermission('devices.create'), async (req, res) => {
    const { newType } = req.body;

    if (!newType || typeof newType !== 'string') {
        return res.status(400).json({ message: 'newType is required' });
    }

    try {
        const [rows] = await pool.query("SHOW COLUMNS FROM devices LIKE 'type'");
        if (rows.length === 0) return res.status(500).json({ message: 'Column not found' });

        const match = rows[0].Type.match(/^enum\((.*)\)$/i);
        let values = [];
        if (match) {
            values = match[1].split(',').map(v => v.replace(/^'|'$/g, ''));
        }

        const formattedNewType = newType.toLowerCase().trim();

        if (values.includes(formattedNewType)) {
            return res.status(400).json({ message: 'Type already exists' });
        }

        values.push(formattedNewType);
        const enumString = values.map(v => `'${v}'`).join(',');

        await pool.query(`ALTER TABLE devices MODIFY COLUMN type ENUM(${enumString})`);

        res.json({ message: 'Type added successfully', types: values });
    } catch (err) {
        console.error("Add device type error:", err.message);
        res.status(500).json({ message: 'Internal server error adding device type' });
    }
});

// ─── DEVICES: GET CATALOG ────────────────────────────────────────────────────
router.get('/catalog', verifyToken, requirePermission('devices.view'), async (req, res) => {
    try {
        const [catalog] = await pool.query("SELECT * FROM devices ORDER BY name ASC");
        const [flows] = await pool.query("SELECT * FROM device_model_flows ORDER BY step_order ASC");

        const catalogWithFlows = catalog.map(device => ({
            ...device,
            flows: flows.filter(f => f.device_model_id === device.id)
        }));

        res.json(catalogWithFlows);
    } catch (err) {
        console.error("Fetch catalog error:", err.message);
        res.status(500).json({ message: 'Internal server error fetching catalog' });
    }
});

// ─── DEVICES: CREATE CATALOG ITEM ──────────────────────────────────────────────
router.post('/catalog', verifyToken, requirePermission('devices.create'), async (req, res) => {
    const {
        name, type, is_serialized = true, default_unit = 'Piece',
        tax_type, hsn_code, sac_code, gst_rate, is_taxable, flows
    } = req.body;

    if (!name || !type) {
        return res.status(400).json({ message: 'Name and type are required' });
    }

    const effectiveTaxType = tax_type || (type.toLowerCase() === 'service' ? 'service' : 'goods');
    const finalHsn = effectiveTaxType === 'goods' ? (hsn_code || null) : null;
    const finalSac = effectiveTaxType === 'service' ? (sac_code || null) : null;
    const finalGstRate = gst_rate !== undefined ? Number(gst_rate) : 18.00;
    const finalIsTaxable = is_taxable === false ? 0 : 1;

    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();

        const [existing] = await conn.query("SELECT id FROM devices WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))", [name]);
        if (existing.length > 0) {
            await conn.rollback();
            return res.status(400).json({ message: `A model named '${name.trim()}' already exists.` });
        }

        const id = uuidv4();
        await conn.query(
            "INSERT INTO devices (id, name, type, is_serialized, default_unit, tax_type, hsn_code, sac_code, gst_rate, is_taxable) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [id, name, type, is_serialized ? 1 : 0, default_unit || 'Piece', effectiveTaxType, finalHsn, finalSac, finalGstRate, finalIsTaxable]
        );

        if (flows && Array.isArray(flows)) {
            for (let i = 0; i < flows.length; i++) {
                const flow = flows[i];
                await conn.query(
                    "INSERT INTO device_model_flows (id, device_model_id, step_name, requires_file, file_description, is_fuel_calibration, step_order) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    [uuidv4(), id, flow.step_name, flow.requires_file ? 1 : 0, flow.file_description || null, flow.is_fuel_calibration ? 1 : 0, i]
                );
            }
        }
        await conn.commit();
        await logActivity(req.user.id, req.user.email, 'catalog_item_created', { id, name, type, hsn_code: finalHsn, sac_code: finalSac }, req.ip);
        res.status(201).json({ id, name, type, is_serialized, default_unit, tax_type: effectiveTaxType, hsn_code: finalHsn, sac_code: finalSac, gst_rate: finalGstRate, is_taxable: finalIsTaxable, flows });
    } catch (err) {
        await conn.rollback();
        console.error("Create catalog item error:", err.message);
        res.status(500).json({ message: 'Internal server error creating catalog item' });
    } finally {
        conn.release();
    }
});

// ─── DEVICES: UPDATE CATALOG ITEM ──────────────────────────────────────────────
router.put('/catalog/:id', verifyToken, requirePermission('devices.create'), async (req, res) => {
    const { id } = req.params;
    const {
        name, type, is_serialized = true, default_unit = 'Piece',
        tax_type, hsn_code, sac_code, gst_rate, is_taxable, flows
    } = req.body;

    if (!name || !type) {
        return res.status(400).json({ message: 'Name and type are required' });
    }

    const effectiveTaxType = tax_type || (type.toLowerCase() === 'service' ? 'service' : 'goods');
    const finalHsn = effectiveTaxType === 'goods' ? (hsn_code || null) : null;
    const finalSac = effectiveTaxType === 'service' ? (sac_code || null) : null;
    const finalGstRate = gst_rate !== undefined ? Number(gst_rate) : 18.00;
    const finalIsTaxable = is_taxable === false ? 0 : 1;

    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();

        const [existing] = await conn.query("SELECT id FROM devices WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) AND id != ?", [name, id]);
        if (existing.length > 0) {
            await conn.rollback();
            return res.status(400).json({ message: `A model named '${name.trim()}' already exists.` });
        }

        await conn.query(
            "UPDATE devices SET name = ?, type = ?, is_serialized = ?, default_unit = ?, tax_type = ?, hsn_code = ?, sac_code = ?, gst_rate = ?, is_taxable = ? WHERE id = ?",
            [name, type, is_serialized ? 1 : 0, default_unit || 'Piece', effectiveTaxType, finalHsn, finalSac, finalGstRate, finalIsTaxable, id]
        );

        if (flows && Array.isArray(flows)) {
            // Keep existing step ids so technician progress already recorded on them is preserved
            const [existingFlows] = await conn.query("SELECT id FROM device_model_flows WHERE device_model_id = ?", [id]);
            const existingIds = new Set(existingFlows.map(f => f.id));
            const keptIds = flows.filter(f => existingIds.has(f.id)).map(f => f.id);
            await conn.query(
                `DELETE FROM device_model_flows WHERE device_model_id = ?${keptIds.length > 0 ? ' AND id NOT IN (?)' : ''}`,
                keptIds.length > 0 ? [id, keptIds] : [id]
            );
            for (let i = 0; i < flows.length; i++) {
                const flow = flows[i];
                const values = [flow.step_name, flow.requires_file ? 1 : 0, flow.file_description || null, flow.is_fuel_calibration ? 1 : 0, i];
                if (existingIds.has(flow.id)) {
                    await conn.query(
                        "UPDATE device_model_flows SET step_name = ?, requires_file = ?, file_description = ?, is_fuel_calibration = ?, step_order = ? WHERE id = ?",
                        [...values, flow.id]
                    );
                } else {
                    await conn.query(
                        "INSERT INTO device_model_flows (step_name, requires_file, file_description, is_fuel_calibration, step_order, id, device_model_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
                        [...values, uuidv4(), id]
                    );
                }
            }
        }
        await conn.commit();
        await logActivity(req.user.id, req.user.email, 'catalog_item_updated', { id, name, type, hsn_code: finalHsn, sac_code: finalSac }, req.ip);
        res.json({ message: 'Device model updated successfully' });
    } catch (err) {
        await conn.rollback();
        console.error("Update catalog item error:", err.message);
        res.status(500).json({ message: 'Internal server error updating catalog item' });
    } finally {
        conn.release();
    }
});

// ─── DEVICES: DELETE CATALOG ITEM ──────────────────────────────────────────────
router.delete('/catalog/:id', verifyToken, requirePermission('devices.create'), async (req, res) => {
    const { id } = req.params;
    try {
        // Check if any inventory item uses this device model
        const [invRows] = await pool.query("SELECT id FROM device_inventory WHERE device_id = ? LIMIT 1", [id]);
        if (invRows.length > 0) {
            return res.status(400).json({ message: 'Cannot delete device model because it is used by items in inventory' });
        }

        // Also check if any subscription plan uses it (via portal_subscription_devices ? Wait, need to check if there is such table)
        // Let's just delete for now and rely on foreign key constraints or just general inventory check.
        await pool.query("DELETE FROM devices WHERE id = ?", [id]);
        await logActivity(req.user.id, req.user.email, 'catalog_item_deleted', { id }, req.ip);
        res.json({ message: 'Device model deleted successfully' });
    } catch (err) {
        console.error("Delete catalog item error:", err.message);
        if (err.code === 'ER_ROW_IS_REFERENCED_2' || err.code === 'ER_ROW_IS_REFERENCED') {
            return res.status(400).json({ message: 'Cannot delete device model because it is referenced in the system' });
        }
        res.status(500).json({ message: 'Internal server error deleting catalog item' });
    }
});

// ─── DEVICES: GET ALL ────────────────────────────────────────────────────────
router.get('/', verifyToken, requirePermission('devices.view'), async (req, res) => {
    try {
        let query = `
            SELECT 
                dp.*,
                inv.bought_price as bought_price,
                inv.cgst_percentage as cgst,
                inv.sgst_percentage as sgst,
                inv.imei_number as imei_number,
                dev.name as device_name,
                dev.type as device_type_name,
                dp.\`sim_provider\` as sim_provider_name,
                dp.sim_bought_from as sim_source_name,
                dp.expires_at as expiry_date,
                c.Name as customer_name,
                t.\`Truck Number\` as truck_number,
                pi.invoice_number as invoice_number,
                pi.status as invoice_status,
                sdev.name as sim_device_name
            FROM device_purchase dp
            LEFT JOIN device_inventory inv ON dp.inventory_id = inv.id
            LEFT JOIN devices dev ON dp.device_id = dev.id
            LEFT JOIN hexaennea_logistics_customers c ON dp.customer_id = c.id
            LEFT JOIN truck_details t ON dp.truck_id = t.id
            LEFT JOIN portal_invoices pi ON dp.portal_invoice_id = pi.id
            LEFT JOIN device_inventory sinv ON dp.sim_inventory_id = sinv.id
            LEFT JOIN devices sdev ON sinv.device_id = sdev.id
        `;
        let params = [];

        if (req.user.role === 'Admin') {
            query += " WHERE pi.assigned_coordinator_id = ?";
            params.push(req.user.id);
        }

        query += " ORDER BY dp.installed_at DESC";

        const [devices] = await pool.query(query, params);

        const now = new Date();
        const thirtyDaysFromNow = new Date();
        thirtyDaysFromNow.setDate(now.getDate() + 30);

        let active = 0;
        let expiringSoon = 0;
        let expired = 0;
        let declined = 0;

        const enriched = devices.map(d => {
            const expiry = new Date(d.expiry_date || d.expires_at);
            const invStatus = (d.invoice_status || '').toLowerCase();
            let status = 'Active';

            if (invStatus === 'declined' || invStatus === 'rejected') {
                status = 'Declined';
                declined++;
            } else if (invStatus === 'cancelled') {
                status = 'Cancelled';
            } else if (d.is_active === 0) {
                status = 'Inactive';
            } else if (expiry < now) {
                status = 'Expired';
                expired++;
            } else if (expiry < thirtyDaysFromNow) {
                status = 'Expiring Soon';
                expiringSoon++;
                active++;
            } else {
                active++;
            }

            return { ...d, status, invoice_status: d.invoice_status };
        });

        res.json({
            devices: enriched,
            metrics: {
                total: enriched.length,
                active,
                expiringSoon,
                expired,
                declined
            }
        });
    } catch (err) {
        console.error("Fetch devices error:", err.message);
        res.status(500).json({ message: 'Internal server error fetching devices' });
    }
});

// ─── DEVICES: GET BY ID ──────────────────────────────────────────────────────
router.get('/:id', verifyToken, requirePermission('devices.view'), async (req, res) => {
    try {
        const query = `
            SELECT
                dp.*,
                ${INVENTORY_IN_USE_ELSEWHERE_SQL} as inventory_in_use_elsewhere,
                (SELECT simInv.device_id FROM device_inventory simInv WHERE dp.sim_number IS NOT NULL AND simInv.sim_number = dp.sim_number LIMIT 1) as sim_model_id,
                inv.bought_price as bought_price,
                inv.cgst_percentage as cgst,
                inv.sgst_percentage as sgst,
                inv.imei_number as imei_number,
                dev.name as device_name,
                dev.type as device_type_name,
                dp.\`sim_provider\` as sim_provider_name,
                dp.sim_bought_from as sim_source_name,
                dp.expires_at as expiry_date,
                dp.installed_at as purchase_date,
                c.Name as customer_name,
                t.\`Truck Number\` as truck_number,
                pi.invoice_number as invoice_number,
                pi.status as invoice_status
            FROM device_purchase dp
            LEFT JOIN device_inventory inv ON dp.inventory_id = inv.id
            LEFT JOIN devices dev ON dp.device_id = dev.id
            LEFT JOIN hexaennea_logistics_customers c ON dp.customer_id = c.id
            LEFT JOIN truck_details t ON dp.truck_id = t.id
            LEFT JOIN portal_invoices pi ON dp.portal_invoice_id = pi.id
            WHERE dp.id = ?
        `;
        const [devices] = await pool.query(query, [req.params.id]);

        const deviceRow = devices[0];
        const [renewals] = await pool.query("SELECT * FROM device_renewals WHERE device_id = ? ORDER BY renewal_date DESC", [req.params.id]);

        // ── Fetch Installation Project & Flow Steps for this device ──
        let installation_project = null;
        let installation_steps = [];

        try {
            if (deviceRow.truck_id || deviceRow.portal_invoice_id) {
                let pQuery = `
                    SELECT p.*, 
                           t.name as technician_name,
                           co.name as coordinator_name,
                           td.\`Truck Number\` as truck_number
                    FROM installation_projects p
                    LEFT JOIN portal_users t ON p.technician_id = t.id
                    LEFT JOIN portal_users co ON p.coordinator_id = co.id
                    LEFT JOIN truck_details td ON p.truck_id = td.id
                    WHERE p.is_archived = 0
                `;
                const pParams = [];

                if (deviceRow.portal_invoice_id) {
                    const [invRows] = await pool.query("SELECT invoice_number FROM portal_invoices WHERE id = ?", [deviceRow.portal_invoice_id]);
                    if (invRows.length > 0) {
                        pQuery += ` AND (p.assignment_id = ? OR (p.truck_id = ? AND p.customer_id = ?))`;
                        pParams.push(invRows[0].invoice_number, deviceRow.truck_id, deviceRow.customer_id);
                    } else if (deviceRow.truck_id) {
                        pQuery += ` AND p.truck_id = ? AND p.customer_id = ?`;
                        pParams.push(deviceRow.truck_id, deviceRow.customer_id);
                    }
                } else if (deviceRow.truck_id) {
                    pQuery += ` AND p.truck_id = ? AND p.customer_id = ?`;
                    pParams.push(deviceRow.truck_id, deviceRow.customer_id);
                }

                pQuery += ` ORDER BY p.created_at DESC LIMIT 1`;
                const [projs] = await pool.query(pQuery, pParams);

                if (projs.length > 0) {
                    installation_project = projs[0];

                    const [steps] = await pool.query(`
                        SELECT 
                            fs.id as flow_step_id,
                            fs.step_name,
                            fs.requires_file,
                            fs.file_description,
                            fs.is_fuel_calibration,
                            fs.step_order,
                            COALESCE(fp.completed, 0) as step_completed,
                            fp.uploaded_file_url as step_file_url,
                            fp.remarks as step_remarks,
                            fp.completed_at as step_completed_at
                        FROM project_devices_to_fit pf
                        JOIN device_model_flows fs ON fs.device_model_id = pf.device_model_id
                        LEFT JOIN project_device_flow_progress fp ON fp.project_device_id = pf.id AND fp.flow_step_id = fs.id
                        WHERE pf.project_id = ? AND pf.device_model_id = ?
                        ORDER BY fs.step_order ASC
                    `, [installation_project.id, deviceRow.device_id]);

                    if (steps.length > 0) {
                        installation_steps = await Promise.all(steps.map(async s => {
                            let signedUrl = s.step_file_url;
                            if (signedUrl && signedUrl.includes(`storage.googleapis.com/${bucket.name}/`)) {
                                try {
                                    const fileName = signedUrl.split(`https://storage.googleapis.com/${bucket.name}/`)[1];
                                    if (fileName) {
                                        const [sUrl] = await bucket.file(decodeURIComponent(fileName)).getSignedUrl({
                                            version: 'v4', action: 'read', expires: Date.now() + 12 * 60 * 60 * 1000
                                        });
                                        signedUrl = sUrl;
                                    }
                                } catch (e) { }
                            }
                            return { ...s, step_file_url: signedUrl };
                        }));
                    }
                }
            }

            if (installation_steps.length === 0 && deviceRow.device_id) {
                const [defaultFlows] = await pool.query(`
                    SELECT 
                        id as flow_step_id,
                        step_name,
                        requires_file,
                        file_description,
                        is_fuel_calibration,
                        step_order,
                        0 as step_completed,
                        NULL as step_file_url,
                        NULL as step_remarks,
                        NULL as step_completed_at
                    FROM device_model_flows
                    WHERE device_model_id = ?
                    ORDER BY step_order ASC
                `, [deviceRow.device_id]);

                installation_steps = defaultFlows;
            }
        } catch (stepErr) {
            console.error("Fetch installation steps error:", stepErr);
        }

        // ── Fetch existing fuel calibration for this truck ──
        let existing_calibration = null;
        const truckNumberToSearch = deviceRow.truck_number || deviceRow.truck_id;
        if (truckNumberToSearch) {
            try {
                const [calRows] = await pool.query("SELECT * FROM fuel_calibration WHERE truck_no = ? LIMIT 1", [truckNumberToSearch]);
                if (calRows.length > 0) {
                    let parsedCal = calRows[0].calibration;
                    if (typeof parsedCal === 'string') {
                        parsedCal = JSON.parse(parsedCal);
                    }
                    existing_calibration = {
                        id: calRows[0].uuid || calRows[0].id,
                        uuid: calRows[0].uuid,
                        truck_no: calRows[0].truck_no,
                        calibration: parsedCal,
                        customer_id: calRows[0].Customer_ID,
                        odometer: calRows[0].Odometer,
                        updated_at: calRows[0].updated_at || calRows[0].created_at
                    };
                }
            } catch (e) {
                console.error("Fetch existing calibration error:", e);
            }
        }

        res.json({
            device: deviceRow,
            renewals,
            installation_project,
            installation_steps,
            existing_calibration
        });
    } catch (err) {
        console.error("Fetch device error:", err.message);
        res.status(500).json({ message: 'Internal server error fetching device' });
    }
});

// ─── DEVICES: CREATE ─────────────────────────────────────────────────────────
router.post('/', verifyToken, requirePermission('devices.create'), async (req, res) => {
    const {
        inventory_id, device_id, imei_number, truck_id, customer_id,
        sim_number, sim_provider_id, sim_source_id, sim_expiry_date,
        purchase_date, expiry_duration, expiry_duration_type,
        relay_status, sim_inventory_id, calibration,
        new_truck_number, invoice_number, invoice_id
    } = req.body;

    if (!inventory_id || !device_id || !imei_number || !purchase_date || !expiry_duration || !expiry_duration_type) {
        return res.status(400).json({ message: 'Missing required device information' });
    }

    try {
        const portal_invoice_id = await resolvePortalInvoiceId(pool, {
            invoiceId: invoice_id, invoiceNumber: invoice_number, customerId: customer_id
        });

        // Enforce Quota per device name
        if (customer_id) {
            const [invRows] = await pool.query("SELECT ownership_type FROM device_inventory WHERE id = ?", [inventory_id]);
            const ownership_type = invRows.length > 0 ? invRows[0].ownership_type : 'Company';

            if (ownership_type !== 'Customer Own Device') {
                const [deviceRows] = await pool.query("SELECT name FROM devices WHERE id = ?", [device_id]);
                if (deviceRows.length === 0) return res.status(400).json({ message: `Invalid device ID: ${device_id}` });
                const deviceName = deviceRows[0].name;

                const { invoiced: totalInvoiced, assigned: totalAssigned } =
                    await getDeviceQuotaForName(pool, customer_id, portal_invoice_id, deviceName);

                if (totalInvoiced - totalAssigned <= 0) {
                    return res.status(400).json({ message: `Registration failed: This customer has reached their limit of invoiced devices for ${deviceName}.` });
                }
            }

            // Enforce Hexigo SIM Quota
            if (sim_source_id?.toLowerCase() === 'hexigo' && (sim_number || sim_inventory_id)) {
                let totalInvoicedSims = 0;
                let totalAssignedHexigoSims = 0;

                if (portal_invoice_id) {
                    const [invoicedSimRows] = await pool.query(`
                        SELECT COALESCE(SUM(pii.quantity), 0) as total_invoiced
                        FROM portal_invoice_items pii
                        JOIN portal_invoices pi ON pii.invoice_id = pi.id
                        LEFT JOIN devices d ON (pii.device_id = d.id OR (pii.device_id IS NULL AND LOWER(TRIM(pii.description)) = LOWER(TRIM(d.name))))
                        WHERE pi.id = ? 
                          AND pi.customer_id = ? 
                          AND pi.order_confirmation = 1 
                          AND pi.status != 'cancelled'
                          AND (
                            LOWER(COALESCE(pii.item_type, '')) = 'sim' OR
                            LOWER(COALESCE(d.type, '')) = 'sim' OR
                            LOWER(COALESCE(d.name, pii.description)) LIKE '%sim%'
                          )
                    `, [portal_invoice_id, customer_id]);
                    totalInvoicedSims = Number(invoicedSimRows[0]?.total_invoiced || 0);

                    const [assignedSimRows] = await pool.query(`
                        SELECT COUNT(*) as total_assigned
                        FROM device_purchase
                        WHERE customer_id = ? AND portal_invoice_id = ? AND LOWER(sim_bought_from) = 'hexigo' AND sim_number IS NOT NULL AND sim_number != ''
                    `, [customer_id, portal_invoice_id]);
                    totalAssignedHexigoSims = Number(assignedSimRows[0]?.total_assigned || 0);
                } else {
                    const [invoicedSimRows] = await pool.query(`
                        SELECT COALESCE(SUM(pii.quantity), 0) as total_invoiced
                        FROM portal_invoice_items pii
                        JOIN portal_invoices pi ON pii.invoice_id = pi.id
                        LEFT JOIN devices d ON (pii.device_id = d.id OR (pii.device_id IS NULL AND LOWER(TRIM(pii.description)) = LOWER(TRIM(d.name))))
                        WHERE pi.customer_id = ? 
                          AND pi.order_confirmation = 1 
                          AND pi.status != 'cancelled'
                          AND (
                            LOWER(COALESCE(pii.item_type, '')) = 'sim' OR
                            LOWER(COALESCE(d.type, '')) = 'sim' OR
                            LOWER(COALESCE(d.name, pii.description)) LIKE '%sim%'
                          )
                    `, [customer_id]);
                    totalInvoicedSims = Number(invoicedSimRows[0]?.total_invoiced || 0);

                    const [assignedSimRows] = await pool.query(`
                        SELECT COUNT(*) as total_assigned
                        FROM device_purchase
                        WHERE customer_id = ? AND LOWER(sim_bought_from) = 'hexigo' AND sim_number IS NOT NULL AND sim_number != ''
                    `, [customer_id]);
                    totalAssignedHexigoSims = Number(assignedSimRows[0]?.total_assigned || 0);
                }

                if (totalInvoicedSims - totalAssignedHexigoSims <= 0) {
                    return res.status(400).json({ message: `Registration failed: This customer has reached their limit of invoiced Hexigo SIM cards (Invoiced: ${totalInvoicedSims}, Assigned: ${totalAssignedHexigoSims}).` });
                }
            }
        }

        const query = `
            INSERT INTO device_purchase (
                id, inventory_id, device_id, truck_id, customer_id,
                sim_number, \`sim_provider\`, sim_bought_from, sim_inventory_id, relay_status,
                expires_at, installed_at, purchase_at, sim_expiry_date, invoice_status, portal_invoice_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'invoiced', ?)
        `;

        const parsedSim = sim_number || null;

        await pool.query(query, [
            id, inventory_id, device_id, final_truck_id || null, customer_id || null,
            parsedSim, sim_provider_id || null, sim_source_id || null, (parsedSim && sim_inventory_id) || null, relay_status || '1',
            expiry_date, toISTDateTime(parseIST(purchase_date)), toISTDateTime(parseIST(purchase_date)), sim_expiry_date || null, portal_invoice_id
        ]);

        await pool.query("UPDATE device_inventory SET status = 'Assigned' WHERE id = ?", [inventory_id]);
        await recordInventoryHistory(pool, {
            device_id,
            inventory_id,
            customer_id: customer_id || null,
            created_by: req.user?.email || req.user?.id,
            status: 'Assigned',
            remarks: 'Assigned to customer/truck'
        });

        if (sim_inventory_id) {
            await pool.query("UPDATE device_inventory SET status = 'Assigned' WHERE id = ?", [sim_inventory_id]);
            await recordInventoryHistory(pool, {
                device_id: null,
                inventory_id: sim_inventory_id,
                customer_id: customer_id || null,
                created_by: req.user?.email || req.user?.id,
                status: 'Assigned',
                remarks: 'Assigned as SIM'
            });
        }

        if (calibration && truck_id && customer_id) {
            // Get truck_number
            const [trucks] = await pool.query("SELECT `Truck Number` as truck_number FROM truck_details WHERE id = ?", [truck_id]);
            if (trucks.length > 0) {
                const truck_number = trucks[0].truck_number;
                const calUuid = uuidv4();
                await pool.query(
                    "INSERT INTO fuel_calibration (uuid, truck_no, calibration, Customer_ID) VALUES (?, ?, ?, ?)",
                    [calUuid, truck_number, JSON.stringify(calibration), customer_id]
                );
            }
        }

        await logActivity(req.user.id, req.user.email, 'device_created', { id, imei_number }, req.ip);

        res.status(201).json({ message: 'Device registered successfully', deviceId: id });
    } catch (err) {
        console.error("Create device error:", err.message);
        res.status(500).json({ message: err.message || 'Internal server error creating device' });
    }
});

// ─── DEVICES: RENEW ──────────────────────────────────────────────────────────
router.post('/:id/renew', verifyToken, requirePermission('devices.renew'), async (req, res) => {
    const { id } = req.params;
    const { duration, duration_type, price, cgst, sgst, gst_details } = req.body;

    if (!duration || !duration_type) {
        return res.status(400).json({ message: 'Duration and duration type are required' });
    }

    try {
        const [devices] = await pool.query("SELECT * FROM device_purchase WHERE id = ?", [id]);
        if (devices.length === 0) return res.status(404).json({ message: 'Device not found' });

        const device = devices[0];

        // Start renewal from today if already expired, else from existing expiry date
        const savedExpiry = device.expires_at || device.installed_at;
        let baseDate = savedExpiry ? fromDbDate(savedExpiry) : new Date();
        const now = new Date();
        if (baseDate < now) {
            baseDate = now;
        }

        const newExpiryStr = calculateExpiry(toISTDateTime(baseDate), duration, duration_type);

        // Record Renewal History
        await pool.query(`
            INSERT INTO device_renewals (id, device_id, previous_expiry_date, new_expiry_date, duration, duration_type, price, Customer_ID, cgst, sgst, gst_details, renewal_date)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [uuidv4(), id, device.expires_at, newExpiryStr, duration, duration_type, price || null, device.customer_id, cgst || 0, sgst || 0, gst_details || null, toISTDateTime()]);

        // Update Device Expiry
        await pool.query("UPDATE device_purchase SET expires_at = ? WHERE id = ?", [newExpiryStr, id]);

        await logActivity(req.user.id, req.user.email, 'device_renewed', { id, new_expiry: newExpiryStr }, req.ip);

        res.json({ message: 'Device renewed successfully', newExpiry: newExpiryStr });
    } catch (err) {
        console.error("Renew device error:", err.message);
        res.status(500).json({ message: 'Internal server error renewing device' });
    }
});

// ─── DEVICES: RENEW SIM ────────────────────────────────────────────────────────
router.post('/:id/renew-sim', verifyToken, requirePermission('devices.renew'), async (req, res) => {
    const { id } = req.params;
    const { duration, duration_type, price, cgst, sgst, gst_details } = req.body;

    if (!duration || !duration_type) {
        return res.status(400).json({ message: 'Duration and duration type are required' });
    }

    try {
        const [devices] = await pool.query("SELECT * FROM device_purchase WHERE id = ?", [id]);
        if (devices.length === 0) return res.status(404).json({ message: 'Device not found' });

        const device = devices[0];

        let baseDate = device.sim_expiry_date ? fromDbDate(device.sim_expiry_date) : new Date();
        const now = new Date();
        if (baseDate < now) {
            baseDate = now;
        }

        const newExpiryStr = calculateExpiry(toISTDateTime(baseDate), duration, duration_type);

        // Record Renewal History
        await pool.query(`
            INSERT INTO device_renewals (id, device_id, previous_expiry_date, new_expiry_date, duration, duration_type, price, Customer_ID, renewal_type, cgst, sgst, gst_details, renewal_date)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'sim', ?, ?, ?, ?)
        `, [uuidv4(), id, device.sim_expiry_date || null, newExpiryStr, duration, duration_type, price || null, device.customer_id, cgst || 0, sgst || 0, gst_details || null, toISTDateTime()]);

        // Update SIM Expiry
        await pool.query("UPDATE device_purchase SET sim_expiry_date = ? WHERE id = ?", [newExpiryStr, id]);

        await logActivity(req.user.id, req.user.email, 'sim_renewed', { id, new_sim_expiry: newExpiryStr }, req.ip);

        res.json({ message: 'SIM renewed successfully', newExpiry: newExpiryStr });
    } catch (err) {
        console.error("Renew SIM error:", err.message);
        res.status(500).json({ message: 'Internal server error renewing SIM' });
    }
});

// ─── DEVICES: UPDATE ─────────────────────────────────────────────────────────
router.put('/:id', verifyToken, requirePermission('devices.edit'), async (req, res) => {
    const { id } = req.params;
    const {
        truck_id, customer_id, sim_number, sim_provider_id, sim_source_id, sim_expiry_date, bought_price, cgst, sgst, sim_inventory_id
    } = req.body;

    try {
        const [devices] = await pool.query("SELECT * FROM device_purchase WHERE id = ?", [id]);
        if (devices.length === 0) return res.status(404).json({ message: 'Device not found' });

        const targetCustomerId = customer_id || devices[0].customer_id;
        const targetInvoiceId = devices[0].portal_invoice_id;
        const oldSimSource = devices[0].sim_bought_from?.toLowerCase();
        const newSimSource = sim_source_id?.toLowerCase();

        // Enforce Hexigo SIM Quota Validation when assigning or changing to Hexigo SIM
        const isHexigoSim = newSimSource === 'hexigo' && (sim_number || sim_inventory_id);
        const isNewHexigoSim = isHexigoSim && (oldSimSource !== 'hexigo' || (sim_inventory_id && sim_inventory_id !== 'current_sim'));

        if (isNewHexigoSim && targetCustomerId) {
            let totalInvoicedSims = 0;
            let totalAssignedHexigoSims = 0;

            if (targetInvoiceId) {
                const [invoicedSimRows] = await pool.query(`
                    SELECT COALESCE(SUM(pii.quantity), 0) as total_invoiced
                    FROM portal_invoice_items pii
                    JOIN portal_invoices pi ON pii.invoice_id = pi.id
                    LEFT JOIN devices d ON (pii.device_id = d.id OR (pii.device_id IS NULL AND LOWER(TRIM(pii.description)) = LOWER(TRIM(d.name))))
                    WHERE pi.id = ? 
                      AND pi.customer_id = ? 
                      AND pi.order_confirmation = 1 
                      AND pi.status != 'cancelled'
                      AND (
                        LOWER(COALESCE(pii.item_type, '')) = 'sim' OR
                        LOWER(COALESCE(d.type, '')) = 'sim' OR
                        LOWER(COALESCE(d.name, pii.description)) LIKE '%sim%'
                      )
                `, [targetInvoiceId, targetCustomerId]);
                totalInvoicedSims = Number(invoicedSimRows[0]?.total_invoiced || 0);

                const [assignedSimRows] = await pool.query(`
                    SELECT COUNT(*) as total_assigned
                    FROM device_purchase
                    WHERE customer_id = ? AND portal_invoice_id = ? AND LOWER(sim_bought_from) = 'hexigo' AND sim_number IS NOT NULL AND sim_number != ''
                `, [targetCustomerId, targetInvoiceId]);
                totalAssignedHexigoSims = Number(assignedSimRows[0]?.total_assigned || 0);
            } else {
                const [invoicedSimRows] = await pool.query(`
                    SELECT COALESCE(SUM(pii.quantity), 0) as total_invoiced
                    FROM portal_invoice_items pii
                    JOIN portal_invoices pi ON pii.invoice_id = pi.id
                    LEFT JOIN devices d ON (pii.device_id = d.id OR (pii.device_id IS NULL AND LOWER(TRIM(pii.description)) = LOWER(TRIM(d.name))))
                    WHERE pi.customer_id = ? 
                      AND pi.order_confirmation = 1 
                      AND pi.status != 'cancelled'
                      AND (
                        LOWER(COALESCE(pii.item_type, '')) = 'sim' OR
                        LOWER(COALESCE(d.type, '')) = 'sim' OR
                        LOWER(COALESCE(d.name, pii.description)) LIKE '%sim%'
                      )
                `, [targetCustomerId]);
                totalInvoicedSims = Number(invoicedSimRows[0]?.total_invoiced || 0);

                const [assignedSimRows] = await pool.query(`
                    SELECT COUNT(*) as total_assigned
                    FROM device_purchase
                    WHERE customer_id = ? AND LOWER(sim_bought_from) = 'hexigo' AND sim_number IS NOT NULL AND sim_number != ''
                `, [targetCustomerId]);
                totalAssignedHexigoSims = Number(assignedSimRows[0]?.total_assigned || 0);
            }

            if (totalInvoicedSims - totalAssignedHexigoSims <= 0) {
                return res.status(400).json({
                    message: `Update failed: This customer has reached their limit of invoiced Hexigo SIM cards (Invoiced: ${totalInvoicedSims}, Assigned: ${totalAssignedHexigoSims}).`
                });
            }
        }

        const parsedSim = sim_number || null;

        await pool.query(`
            UPDATE device_purchase 
            SET truck_id = ?, customer_id = ?, sim_number = ?, \`sim_provider\` = ?, sim_bought_from = ?, sim_expiry_date = ?
            WHERE id = ?
        `, [
            truck_id || null, customer_id || null, parsedSim,
            sim_provider_id || null, sim_source_id || null, sim_expiry_date || null,
            id
        ]);

        if (devices[0].inventory_id) {
            await pool.query("UPDATE device_inventory SET bought_price = ?, cgst_percentage = ?, sgst_percentage = ? WHERE id = ?", [
                bought_price || 0, cgst || 0, sgst || 0, devices[0].inventory_id
            ]);
        }

        if (sim_inventory_id && sim_inventory_id !== 'current_sim') {
            await pool.query("UPDATE device_inventory SET status = 'Assigned' WHERE id = ?", [sim_inventory_id]);
            await recordInventoryHistory(pool, {
                inventory_id: sim_inventory_id,
                customer_id: customer_id || null,
                created_by: req.user?.email || req.user?.id,
                status: 'Assigned',
                remarks: 'Assigned as SIM'
            });
        }

        await logActivity(req.user.id, req.user.email, 'device_updated', { id }, req.ip);

        res.json({ message: 'Device updated successfully' });
    } catch (err) {
        console.error("Update device error:", err.message);
        res.status(500).json({ message: 'Internal server error updating device' });
    }
});

// ─── DEVICES: TOGGLE STATUS ──────────────────────────────────────────────────
router.put('/:id/toggle-status', verifyToken, requirePermission('devices.edit'), async (req, res) => {
    const { id } = req.params;
    // Deactivation returns the unit to stock ('Returned' → In Stock) and needs remarks;
    // defective units are handled by Replace (POST /:id/replace), not here
    const DEACTIVATE_INVENTORY_STATUS = { Returned: 'In Stock' };
    const { reason, remarks } = req.body || {};
    try {
        const [devices] = await pool.query(`SELECT dp.is_active, dp.inventory_id, ${INVENTORY_IN_USE_ELSEWHERE_SQL} AS in_use_elsewhere FROM device_purchase dp WHERE dp.id = ?`, [id]);
        if (devices.length === 0) return res.status(404).json({ message: 'Device not found' });

        const { is_active, inventory_id, in_use_elsewhere } = devices[0];
        const newStatus = is_active ? 0 : 1;
        if (newStatus && inventory_id && Number(in_use_elsewhere)) {
            return res.status(400).json({ message: 'This device can no longer be activated: the unit has been assigned to another project. Assign a different unit instead.' });
        }
        if (!newStatus && reason && !DEACTIVATE_INVENTORY_STATUS[reason]) {
            return res.status(400).json({ message: 'Deactivate only returns the unit to stock; use Replace for a defective unit' });
        }
        if (!newStatus && !(typeof remarks === 'string' && remarks.trim())) {
            return res.status(400).json({ message: 'Enter remarks for deactivating this device' });
        }

        await pool.query("UPDATE device_purchase SET is_active = ? WHERE id = ?", [newStatus, id]);

        if (inventory_id) {
            if (!newStatus && reason) {
                const targetStatus = DEACTIVATE_INVENTORY_STATUS[reason] || 'In Stock';
                await pool.query("UPDATE device_inventory SET status = ?, remarks = COALESCE(?, remarks) WHERE id = ?", [targetStatus, remarks ? String(remarks).trim() : null, inventory_id]);
                await recordInventoryHistory(pool, {
                    inventory_id,
                    created_by: req.user?.email || req.user?.id,
                    status: targetStatus,
                    remarks: remarks ? String(remarks).trim() : (reason || 'Device deactivated, returned to stock')
                });
            } else if (newStatus) {
                // Reactivated: the unit is back in use
                await pool.query("UPDATE device_inventory SET status = 'Assigned' WHERE id = ? AND status != 'Assigned'", [inventory_id]);
                await recordInventoryHistory(pool, {
                    inventory_id,
                    created_by: req.user?.email || req.user?.id,
                    status: 'Assigned',
                    remarks: 'Device reactivated'
                });
            }
        }

        await logActivity(req.user.id, req.user.email, newStatus ? 'device_activated' : 'device_deactivated', { id, inventory_id: inventory_id || null, reason: reason || null, remarks: remarks || null }, req.ip);

        res.json({ message: `Device marked as ${newStatus ? 'Active' : 'Inactive'}`, is_active: newStatus });
    } catch (err) {
        console.error("Toggle device status error:", err.message);
        res.status(500).json({ message: 'Internal server error toggling device status' });
    }
});

// ─── DEVICES: REPLACE A DEFECTIVE UNIT (DEVICE AND/OR SIM) ───────────────────
// Each replaced part takes over this device record (truck, customer, invoice, expiry, project stay the
// same): the device must be swapped for a unit of the same model, the SIM for an in-stock SIM. The old
// part only changes to Defective in device_inventory; device_inventory_history gets its Defective row
// (replaced_inventory_id = the new unit) followed by the new unit's Assigned row.
router.post('/:id/replace', verifyToken, requirePermission('devices.edit'), async (req, res) => {
    const { id } = req.params;
    const { inventory_id, hsn_code, sim_inventory_id, sim_hsn_code } = req.body || {};
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!reason) return res.status(400).json({ message: 'Enter the reason for the replacement' });
    if (!inventory_id && !sim_inventory_id) return res.status(400).json({ message: 'Select the replacement item from inventory' });

    const conn = await pool.getConnection();
    const fail = async (status, message) => { await conn.rollback(); return res.status(status).json({ message }); };
    try {
        await conn.beginTransaction();

        const [[current]] = await conn.query(`
            SELECT dp.id, dp.inventory_id, dp.device_id, dp.customer_id, dp.installed_at, dp.sim_number,
                   inv.imei_number, dev.name AS device_name, dev.type AS item_category, c.Name AS customer_name
            FROM device_purchase dp
            LEFT JOIN device_inventory inv ON dp.inventory_id = inv.id
            LEFT JOIN devices dev ON dp.device_id = dev.id
            LEFT JOIN hexaennea_logistics_customers c ON dp.customer_id = c.id
            WHERE dp.id = ? FOR UPDATE
        `, [id]);
        if (!current) return fail(404, 'Device not found');

        // In-stock or refurbished replacement unit; a customer-owned unit can only go to its own customer
        const lockReplacement = async (invId) => {
            const [[row]] = await conn.query(`
                SELECT inv.id, inv.device_id, inv.status, inv.sim_number, inv.sim_provider, inv.ownership_type, inv.customer_id, dev.type
                FROM device_inventory inv LEFT JOIN devices dev ON inv.device_id = dev.id
                WHERE inv.id = ? FOR UPDATE
            `, [invId]);
            if (!row || !['In Stock', 'Refurbished'].includes(row.status)) return null;
            if (row.ownership_type === 'Customer Own Device' && String(row.customer_id) !== String(current.customer_id)) return null;
            return row;
        };
        const setAssigned = (invId, hsn) => conn.query(
            "UPDATE device_inventory SET status = 'Assigned'" + (hsn && String(hsn).trim() ? ", hsn_code = ?" : '') + " WHERE id = ?",
            hsn && String(hsn).trim() ? [String(hsn).trim(), invId] : [invId]
        );
        const markDefective = (invId) => invId && conn.query("UPDATE device_inventory SET status = 'Defective', remarks = ? WHERE id = ?", [reason, invId]);

        let newDevice = null;
        let newSim = null;

        if (inventory_id) {
            newDevice = await lockReplacement(inventory_id);
            if (!newDevice || String(newDevice.id) === String(current.inventory_id)) return fail(400, 'The selected device is no longer in stock');
            if (String(newDevice.device_id) !== String(current.device_id)) return fail(400, `Replace ${current.device_name} with another ${current.device_name} unit`);

            await markDefective(current.inventory_id);
            if (current.inventory_id) {
                await recordInventoryHistory(conn, {
                    device_id: current.device_id,
                    inventory_id: current.inventory_id,
                    customer_id: current.customer_id,
                    created_by: req.user?.email || req.user?.id,
                    status: 'Defective',
                    remarks: reason,
                    replaced_inventory_id: newDevice.id
                });
            }

            await conn.query("UPDATE device_purchase SET inventory_id = ? WHERE id = ?", [newDevice.id, id]);
            await setAssigned(newDevice.id, hsn_code);
            await recordInventoryHistory(conn, {
                device_id: newDevice.device_id,
                inventory_id: newDevice.id,
                customer_id: current.customer_id,
                created_by: req.user?.email || req.user?.id,
                status: 'Assigned',
                remarks: 'Installed as replacement unit',
                replaced_inventory_id: null
            });

            // Active quota allocation tied to the old unit moves to the new one
            if (current.inventory_id) {
                await conn.query("UPDATE subscription_allocations SET item_id = ? WHERE item_id = ? AND status = 'active'", [newDevice.id, current.inventory_id]);
            }
        }

        if (sim_inventory_id) {
            if (!current.sim_number) return fail(400, 'This device has no SIM to replace');
            newSim = await lockReplacement(sim_inventory_id);
            if (!newSim || String(newSim.type || '').toLowerCase() !== 'sim' || !newSim.sim_number) return fail(400, 'The selected SIM is no longer in stock');

            const [[oldSim]] = await conn.query(`
                SELECT inv.id, inv.device_id, dev.name AS device_name
                FROM device_inventory inv LEFT JOIN devices dev ON inv.device_id = dev.id
                WHERE inv.sim_number = ? LIMIT 1
            `, [current.sim_number]);

            if (oldSim?.id) {
                await markDefective(oldSim.id);
                await recordInventoryHistory(conn, {
                    device_id: oldSim.device_id,
                    inventory_id: oldSim.id,
                    customer_id: current.customer_id,
                    created_by: req.user?.email || req.user?.id,
                    status: 'Defective',
                    remarks: reason,
                    replaced_inventory_id: newSim.id
                });
            }

            await conn.query("UPDATE device_purchase SET sim_number = ?, sim_provider = ? WHERE id = ?", [newSim.sim_number, newSim.sim_provider || null, id]);
            await setAssigned(newSim.id, sim_hsn_code);
            await recordInventoryHistory(conn, {
                device_id: newSim.device_id,
                inventory_id: newSim.id,
                customer_id: current.customer_id,
                created_by: req.user?.email || req.user?.id,
                status: 'Assigned',
                remarks: 'Installed as replacement SIM',
                replaced_inventory_id: null
            });
        }

        await conn.commit();
        await logActivity(req.user.id, req.user.email, 'device_replaced', {
            id,
            old_inventory_id: newDevice ? current.inventory_id : null, new_inventory_id: newDevice?.id || null,
            old_sim_number: newSim ? current.sim_number : null, new_sim_number: newSim?.sim_number || null,
            reason
        }, req.ip);
        res.json({ message: 'Replaced; the old item is marked Defective' });
    } catch (err) {
        await conn.rollback();
        console.error("Replace device error:", err.message);
        res.status(500).json({ message: 'Internal server error replacing device' });
    } finally {
        conn.release();
    }
});

// ─── DEVICES: DELETE ─────────────────────────────────────────────────────────
router.delete('/:id', verifyToken, async (req, res) => {
    const { id } = req.params;
    try {
        const canDelete = await userHasPermission(req.user, 'devices.delete');
        const [devices] = await pool.query(`
            SELECT dp.id, dp.inventory_id, dp.customer_id, dp.portal_invoice_id, pi.assigned_coordinator_id, pi.status as invoice_status
            FROM device_purchase dp
            LEFT JOIN portal_invoices pi ON dp.portal_invoice_id = pi.id
            WHERE dp.id = ?
        `, [id]);
        if (devices.length === 0) return res.status(404).json({ message: 'Device not found' });

        const dev = devices[0];
        const isAssignedCoordinator = req.user.role === 'Admin' && dev.assigned_coordinator_id === req.user.id;
        if (!canDelete && !isAssignedCoordinator) {
            return res.status(403).json({ message: 'Forbidden: You do not have permission to delete this device' });
        }

        // Release active allocation (Option A)
        await pool.query(
            "UPDATE subscription_allocations SET status = 'released', released_at = NOW(), released_by = ? WHERE (item_id = ? OR item_id = ?) AND status = 'active'",
            [req.user?.email || 'admin', id, dev.inventory_id]
        );

        if (dev.inventory_id) {
            await pool.query("UPDATE device_inventory SET status = 'In Stock' WHERE id = ?", [dev.inventory_id]);
            await recordInventoryHistory(pool, {
                inventory_id: dev.inventory_id,
                customer_id: dev.customer_id,
                created_by: req.user?.email || req.user?.id,
                status: 'In Stock',
                remarks: 'Device deleted, unit returned to stock'
            });
        }

        await pool.query("DELETE FROM device_purchase WHERE id = ?", [id]);

        await logActivity(req.user.id, req.user.email, 'device_deleted', { id }, req.ip);

        res.json({ message: 'Device deleted and quota released successfully' });
    } catch (err) {
        console.error("Delete device error:", err.message);
        res.status(500).json({ message: 'Internal server error deleting device' });
    }
});

// ─── DEVICES: BULK RENEW BY TRUCK ──────────────────────────────────────────────
router.post('/bulk-renew/truck/:truckId', verifyToken, requirePermission('devices.renew'), async (req, res) => {
    const { truckId } = req.params;
    const { duration, duration_type, price, renew_devices, renew_sims } = req.body;

    if (!duration || !duration_type) {
        return res.status(400).json({ message: 'Duration and duration type are required' });
    }

    if (!renew_devices && !renew_sims) {
        return res.status(400).json({ message: 'Select at least one renewal type (Device or SIM)' });
    }

    try {
        const [devices] = await pool.query("SELECT * FROM device_purchase WHERE truck_id = ?", [truckId]);
        if (devices.length === 0) return res.status(404).json({ message: 'No devices found for this truck' });

        const now = new Date();
        let devicesRenewed = 0;
        let simsRenewed = 0;

        for (const device of devices) {
            // Renew Device Subscription
            if (renew_devices) {
                const savedExpiry = device.expires_at || device.installed_at;
                let baseDate = savedExpiry ? fromDbDate(savedExpiry) : now;
                if (baseDate < now) baseDate = now;
                const newExpiryStr = calculateExpiry(toISTDateTime(baseDate), duration, duration_type);

                await pool.query(`
                    INSERT INTO device_renewals (id, device_id, previous_expiry_date, new_expiry_date, duration, duration_type, price, Customer_ID, renewal_type)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'device')
                `, [uuidv4(), device.id, device.expires_at, newExpiryStr, duration, duration_type, price || null, device.customer_id]);

                await pool.query("UPDATE device_purchase SET expires_at = ? WHERE id = ?", [newExpiryStr, device.id]);
                devicesRenewed++;
            }

            // Renew SIM Subscription
            if (renew_sims && device.sim_number) {
                let baseDate = device.sim_expiry_date ? fromDbDate(device.sim_expiry_date) : now;
                if (baseDate < now) baseDate = now;
                const newExpiryStr = calculateExpiry(toISTDateTime(baseDate), duration, duration_type);

                await pool.query(`
                    INSERT INTO device_renewals (id, device_id, previous_expiry_date, new_expiry_date, duration, duration_type, price, Customer_ID, renewal_type)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'sim')
                `, [uuidv4(), device.id, device.sim_expiry_date || null, newExpiryStr, duration, duration_type, price || null, device.customer_id]);

                await pool.query("UPDATE device_purchase SET sim_expiry_date = ? WHERE id = ?", [newExpiryStr, device.id]);
                simsRenewed++;
            }
        }

        await logActivity(req.user.id, req.user.email, 'bulk_renew_truck', { truckId, devicesRenewed, simsRenewed }, req.ip);

        res.json({ message: 'Bulk renewal successful', devicesRenewed, simsRenewed });
    } catch (err) {
        console.error("Bulk renew error:", err.message);
        res.status(500).json({ message: 'Internal server error during bulk renewal' });
    }
});


// ─── DEVICES: BULK ASSIGN (TRANSACTIONAL) ──────────────────────────────────────
router.post('/bulk-assign', verifyToken, requirePermission('devices.create'), async (req, res) => {
    const { devices, project } = req.body;

    if (!devices || !Array.isArray(devices) || devices.length === 0) {
        return res.status(400).json({ message: 'Devices array is required' });
    }

    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();

        let customer_id = null;
        let portal_invoice_id = null;
        const createdTrucks = new Map();      // new_truck_key → truck id created in this request
        const truckDeviceNames = new Map();   // truck id → device names (one project per truck)
        const truckDevices = new Map();       // truck id → the devices saved in this request (the project's devices to fit)
        let insertedHexigoSimsCount = 0;
        const logsToRun = [];

        // 1. Process all devices
        for (let i = 0; i < devices.length; i++) {
            const dev = devices[i];
            const {
                inventory_id, device_id, imei_number, truck_id, customer_id: dev_customer_id,
                sim_number, sim_provider_id, sim_source_id, sim_expiry_date,
                purchase_date, expiry_duration, expiry_duration_type,
                relay_status, sim_inventory_id, calibration, extra_sim,
                new_truck_number, new_truck_key, invoice_number, invoice_id
            } = dev;

            if (!inventory_id || !device_id || !imei_number || !purchase_date || !expiry_duration || !expiry_duration_type) {
                throw new Error(`Missing required information for device at index ${i}`);
            }
            // Optional for a SIM the coordinator added themselves (extra_sim)
            if (sim_number && String(sim_number).trim() && !sim_expiry_date && extra_sim !== true) {
                throw new Error(`SIM expiry date is required for the SIM on device ${imei_number}.`);
            }

            customer_id = dev_customer_id;

            // Each device has its own truck. A typed truck number always creates a new truck
            // (duplicates of an existing number are allowed); devices sharing the same typed
            // truck (same key) share the one truck created for it.
            let final_truck_id = truck_id || null;
            if (new_truck_number && customer_id) {
                const key = new_truck_key || new_truck_number;
                if (!createdTrucks.has(key)) {
                    const newTruckId = uuidv4();
                    await conn.query(
                        "INSERT INTO truck_details (id, \`Truck Number\`, Customer_ID, \`Created Date\`, status) VALUES (?, ?, ?, NOW(), 'Active')",
                        [newTruckId, new_truck_number.trim().toUpperCase(), customer_id]
                    );
                    createdTrucks.set(key, newTruckId);
                }
                final_truck_id = createdTrucks.get(key);
            }
            if (!truckDeviceNames.has(final_truck_id)) truckDeviceNames.set(final_truck_id, []);
            if (!truckDevices.has(final_truck_id)) truckDevices.set(final_truck_id, []);

            // Resolve the invoice once; the quota checks and the saved device rows use the same id
            if (!portal_invoice_id && (invoice_id || invoice_number)) {
                portal_invoice_id = await resolvePortalInvoiceId(conn, {
                    invoiceId: invoice_id, invoiceNumber: invoice_number, customerId: customer_id
                });
            }
            const current_portal_invoice_id = portal_invoice_id;

            // Enforce Quota per device name
            if (customer_id) {
                const [invRows] = await conn.query("SELECT ownership_type FROM device_inventory WHERE id = ?", [inventory_id]);
                const ownership_type = invRows.length > 0 ? invRows[0].ownership_type : 'Company';

                const [deviceRows] = await conn.query("SELECT name FROM devices WHERE id = ?", [device_id]);
                if (deviceRows.length === 0) throw new Error(`Invalid device ID: ${device_id}`);
                const deviceName = deviceRows[0].name;

                if (ownership_type !== 'Customer Own Device') {
                    // Devices saved earlier in this loop are already in device_purchase (same
                    // transaction, same connection), so this count includes them — don't add the
                    // batch again (that double-count rejected the 3rd of 4 invoiced devices).
                    const { invoiced: totalInvoiced, assigned: totalAssigned } =
                        await getDeviceQuotaForName(conn, customer_id, current_portal_invoice_id, deviceName);

                    if (totalInvoiced - totalAssigned <= 0) {
                        throw new Error(`Registration failed: This customer has reached their limit of invoiced devices for ${deviceName}.`);
                    }
                    truckDeviceNames.get(final_truck_id).push(deviceName);
                }

                // Enforce Hexigo SIM Quota in bulk assignment
                if (sim_source_id?.toLowerCase() === 'hexigo' && (sim_number || sim_inventory_id)) {
                    let totalInvoicedSims = 0;
                    let totalAssignedHexigoSims = 0;

                    if (current_portal_invoice_id) {
                        const [invoicedSimRows] = await conn.query(`
                            SELECT COALESCE(SUM(pii.quantity), 0) as total_invoiced
                            FROM portal_invoice_items pii
                            JOIN portal_invoices pi ON pii.invoice_id = pi.id
                            LEFT JOIN devices d ON (pii.device_id = d.id OR (pii.device_id IS NULL AND LOWER(TRIM(pii.description)) = LOWER(TRIM(d.name))))
                            WHERE pi.id = ? 
                              AND pi.customer_id = ? 
                              AND pi.order_confirmation = 1 
                              AND pi.status != 'cancelled'
                              AND (
                                LOWER(COALESCE(pii.item_type, '')) = 'sim' OR
                                LOWER(COALESCE(d.type, '')) = 'sim' OR
                                LOWER(COALESCE(d.name, pii.description)) LIKE '%sim%'
                              )
                        `, [current_portal_invoice_id, customer_id]);
                        totalInvoicedSims = Number(invoicedSimRows[0]?.total_invoiced || 0);

                        const [assignedSimRows] = await conn.query(`
                            SELECT COUNT(*) as total_assigned
                            FROM device_purchase
                            WHERE customer_id = ? AND portal_invoice_id = ? AND LOWER(sim_bought_from) = 'hexigo' AND sim_number IS NOT NULL AND sim_number != ''
                        `, [customer_id, current_portal_invoice_id]);
                        totalAssignedHexigoSims = Number(assignedSimRows[0]?.total_assigned || 0);
                    } else {
                        const [invoicedSimRows] = await conn.query(`
                            SELECT COALESCE(SUM(pii.quantity), 0) as total_invoiced
                            FROM portal_invoice_items pii
                            JOIN portal_invoices pi ON pii.invoice_id = pi.id
                            LEFT JOIN devices d ON (pii.device_id = d.id OR (pii.device_id IS NULL AND LOWER(TRIM(pii.description)) = LOWER(TRIM(d.name))))
                            WHERE pi.customer_id = ? 
                              AND pi.order_confirmation = 1 
                              AND pi.status != 'cancelled'
                              AND (
                                LOWER(COALESCE(pii.item_type, '')) = 'sim' OR
                                LOWER(COALESCE(d.type, '')) = 'sim' OR
                                LOWER(COALESCE(d.name, pii.description)) LIKE '%sim%'
                              )
                        `, [customer_id]);
                        totalInvoicedSims = Number(invoicedSimRows[0]?.total_invoiced || 0);

                        const [assignedSimRows] = await conn.query(`
                            SELECT COUNT(*) as total_assigned
                            FROM device_purchase
                            WHERE customer_id = ? AND LOWER(sim_bought_from) = 'hexigo' AND sim_number IS NOT NULL AND sim_number != ''
                        `, [customer_id]);
                        totalAssignedHexigoSims = Number(assignedSimRows[0]?.total_assigned || 0);
                    }

                    // SIMs saved earlier in this loop with a sim_number are already in the count above;
                    // only ones saved without a number are invisible to it and tracked here.
                    const effectiveAssignedSims = totalAssignedHexigoSims + insertedHexigoSimsCount;
                    // The coordinator added a company SIM to an invoice that has no SIM line at all
                    const extraCompanySim = extra_sim === true && current_portal_invoice_id && totalInvoicedSims === 0;
                    if (extraCompanySim) {
                        const [[stockSim]] = await conn.query(
                            "SELECT sim_number, status FROM device_inventory WHERE id = ? FOR UPDATE", [sim_inventory_id || null]);
                        if (!stockSim || !['In Stock', 'Refurbished'].includes(stockSim.status) || stockSim.sim_number !== sim_number) {
                            throw new Error('This company SIM is no longer in stock. Please select another SIM.');
                        }
                    } else if (totalInvoicedSims - effectiveAssignedSims <= 0) {
                        throw new Error(`Registration failed: This customer has reached their limit of invoiced Hexigo SIM cards (Invoiced: ${totalInvoicedSims}, Assigned: ${effectiveAssignedSims}).`);
                    }
                    if (!sim_number) insertedHexigoSimsCount++;
                }
            }

            const id = uuidv4();
            const expiry_date = calculateExpiry(purchase_date, expiry_duration, expiry_duration_type);

            const query = `
                INSERT INTO device_purchase (
                    id, inventory_id, device_id, truck_id, customer_id,
                    sim_number, \`sim_provider\`, sim_bought_from, sim_inventory_id, relay_status,
                    expires_at, installed_at, purchase_at, sim_expiry_date, invoice_status, portal_invoice_id
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'invoiced', ?)
            `;

            const parsedSim = sim_number || null;

            await conn.query(query, [
                id, inventory_id, device_id, final_truck_id || null, customer_id || null,
                parsedSim, sim_provider_id || null, sim_source_id || null, (parsedSim && sim_inventory_id) || null, relay_status || '1',
                expiry_date, toISTDateTime(parseIST(purchase_date)), toISTDateTime(parseIST(purchase_date)), sim_expiry_date || null, portal_invoice_id
            ]);

            truckDevices.get(final_truck_id).push({ purchase_id: id, device_id, inventory_id, sim_number: parsedSim });

            await conn.query("UPDATE device_inventory SET status = 'Assigned' WHERE id = ?", [inventory_id]);
            await recordInventoryHistory(conn, {
                device_id,
                inventory_id,
                customer_id: customer_id || null,
                created_by: req.user?.email || req.user?.id,
                status: 'Assigned',
                remarks: 'Assigned via bulk import'
            });

            if (sim_inventory_id) {
                await conn.query("UPDATE device_inventory SET status = 'Assigned' WHERE id = ?", [sim_inventory_id]);
                await recordInventoryHistory(conn, {
                    inventory_id: sim_inventory_id,
                    customer_id: customer_id || null,
                    created_by: req.user?.email || req.user?.id,
                    status: 'Assigned',
                    remarks: 'Assigned as SIM via bulk import'
                });
            }

            if (calibration && final_truck_id && customer_id) {
                const [trucks] = await conn.query("SELECT \`Truck Number\` as truck_number FROM truck_details WHERE id = ?", [final_truck_id]);
                if (trucks.length > 0) {
                    const truck_number = trucks[0].truck_number;
                    const calUuid = uuidv4();
                    await conn.query(
                        "INSERT INTO fuel_calibration (uuid, truck_no, calibration, Customer_ID) VALUES (?, ?, ?, ?)",
                        [calUuid, truck_number, JSON.stringify(calibration), customer_id]
                    );
                }
            }

            logsToRun.push({ action: 'device_created', data: { id, imei_number } });
        }

        // Link each truck's other parts (fuel sensor, relay, ...) to its GPS tracker row.
        // Only when the truck got exactly one tracker in this request, so the link is never a guess.
        for (const [truckId, saved] of truckDevices) {
            if (!truckId || saved.length < 2) continue;
            const [typeRows] = await conn.query(
                'SELECT id, LOWER(type) AS type FROM devices WHERE id IN (?)',
                [[...new Set(saved.map(d => d.device_id))]]
            );
            const typeOf = new Map(typeRows.map(r => [String(r.id), r.type]));
            const trackers = saved.filter(d => typeOf.get(String(d.device_id)) === 'tracker');
            if (trackers.length !== 1) continue;
            const parts = saved.filter(d => d !== trackers[0]).map(d => d.purchase_id);
            await conn.query(
                'UPDATE device_purchase SET parent_purchase_id = ? WHERE id IN (?)',
                [trackers[0].purchase_id, parts]
            );
        }

        // 2. Create one project per truck (a technician installs truck by truck)
        const alerts = [];
        if (project) {
            const { assignment_id, technician_id, coordinator_id, priority, eta, remarks } = project;
            const finalCoordinatorId = coordinator_id || req.user.id;

            let resolvedPortalInvoiceId = portal_invoice_id || null;
            if (!resolvedPortalInvoiceId && assignment_id) {
                const [invRows] = await conn.query("SELECT id FROM portal_invoices WHERE invoice_number = ? OR id = ?", [assignment_id, assignment_id]);
                if (invRows.length > 0) {
                    resolvedPortalInvoiceId = invRows[0].id;
                }
            }

            const jobs = [];
            for (const [truckId, deviceNames] of truckDeviceNames) {
                const projectId = uuidv4();
                const [[truck]] = await conn.query('SELECT `Truck Number` AS number FROM truck_details WHERE id = ?', [truckId || null]);
                jobs.push({ id: projectId, name: truck?.number || assignment_id || '' });
                await conn.query(`
                    INSERT INTO installation_projects
                    (id, assignment_id, portal_invoice_id, customer_id, truck_id, technician_id, coordinator_id, priority, eta, remarks, status)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Assigned')
                `, [projectId, assignment_id || null, resolvedPortalInvoiceId, customer_id, truckId || null, technician_id, finalCoordinatorId, priority, eta || null, remarks || null]);

                let checklistItems = deviceNames.map(name => `${name} Installed`);
                if (checklistItems.length === 0) {
                    checklistItems = ['GPS Installed', 'Fuel Sensor Installed', 'Relay Connected', 'SIM Activated'];
                }
                checklistItems.push('Testing Completed');

                for (const item of checklistItems) {
                    await conn.query(`INSERT INTO installation_checklist (id, project_id, item_name) VALUES (?, ?, ?)`, [uuidv4(), projectId, item]);
                }

                // The project's devices are exactly the ones assigned in this request. Saving them here
                // (with their inventory unit) keeps a later project on the same invoice and truck from
                // picking up devices that an earlier project already installed.
                for (const d of truckDevices.get(truckId) || []) {
                    const [[unit]] = await conn.query(`
                        SELECT d.name, di.imei_number, di.mac_id
                        FROM devices d LEFT JOIN device_inventory di ON di.id = ?
                        WHERE d.id = ?
                    `, [d.inventory_id, d.device_id]);
                    const projDeviceId = uuidv4();
                    await conn.query(`
                        INSERT INTO project_devices_to_fit (id, project_id, device_model_id, device_name, status, imei, mac_id, sim_number, inventory_id)
                        VALUES (?, ?, ?, ?, 'Pending', ?, ?, ?, ?)
                    `, [projDeviceId, projectId, d.device_id, unit?.name || null, unit?.imei_number || null, unit?.mac_id || null, d.sim_number, d.inventory_id]);
                    const [flowSteps] = await conn.query("SELECT id FROM device_model_flows WHERE device_model_id = ?", [d.device_id]);
                    for (const step of flowSteps) {
                        await conn.query(
                            "INSERT INTO project_device_flow_progress (id, project_device_id, flow_step_id, completed) VALUES (?, ?, ?, 0)",
                            [uuidv4(), projDeviceId, step.id]
                        );
                    }
                }

                await conn.query(
                    `INSERT INTO installation_history (id, project_id, status, changed_by, remarks) VALUES (?, ?, ?, ?, ?)`,
                    [uuidv4(), projectId, 'Assigned', req.user.id, 'Project created and assigned to technician']
                );
            }
            if (jobs.length > 0) alerts.push(newJobsAlert(technician_id, jobs));
            for (const alert of alerts) await saveAlert(conn, alert);
        }

        await conn.commit();
        await sendAlerts(alerts);

        for (const log of logsToRun) {
            await logActivity(req.user.id, req.user.email, log.action, log.data, req.ip);
        }

        res.status(201).json({ message: 'Devices registered and project created successfully' });
    } catch (err) {
        await conn.rollback();
        console.error("Bulk assign error:", err.message);
        res.status(500).json({ message: err.message || 'Internal server error during bulk assignment' });
    } finally {
        conn.release();
    }
});

// ─── UPDATE DEVICE FLOW STEP PROGRESS ─────────────────────────────────────────
router.put('/:id/flow-steps/:stepId', verifyToken, handleMulter(upload.single('file')), async (req, res) => {
    try {
        const { id, stepId } = req.params;
        const { completed, remarks } = req.body;

        const isCompleted = (completed === 'true' || completed === true || completed === '1' || completed === 1);

        let fileUrl = null;
        if (req.file) {
            const fileName = `devices/${id}/steps/${uuidv4()}_${req.file.originalname}`;
            const fileUpload = bucket.file(fileName);

            await new Promise((resolve, reject) => {
                const stream = fileUpload.createWriteStream({ metadata: { contentType: req.file.mimetype } });
                stream.on('error', reject);
                stream.on('finish', resolve);
                stream.end(req.file.buffer);
            });

            fileUrl = `https://storage.googleapis.com/${bucket.name}/${fileName}`;
        }

        const [devs] = await pool.query("SELECT * FROM device_purchase WHERE id = ?", [id]);
        if (devs.length === 0) return res.status(404).json({ message: 'Device not found' });
        const devRow = devs[0];

        if (devRow.truck_id || devRow.portal_invoice_id) {
            let pQuery = `
                SELECT p.id FROM installation_projects p WHERE p.is_archived = 0
            `;
            const pParams = [];
            if (devRow.portal_invoice_id) {
                const [invRows] = await pool.query("SELECT invoice_number FROM portal_invoices WHERE id = ?", [devRow.portal_invoice_id]);
                if (invRows.length > 0) {
                    pQuery += ` AND (p.assignment_id = ? OR (p.truck_id = ? AND p.customer_id = ?))`;
                    pParams.push(invRows[0].invoice_number, devRow.truck_id, devRow.customer_id);
                } else if (devRow.truck_id) {
                    pQuery += ` AND p.truck_id = ? AND p.customer_id = ?`;
                    pParams.push(devRow.truck_id, devRow.customer_id);
                }
            } else if (devRow.truck_id) {
                pQuery += ` AND p.truck_id = ? AND p.customer_id = ?`;
                pParams.push(devRow.truck_id, devRow.customer_id);
            }

            pQuery += ` ORDER BY p.created_at DESC LIMIT 1`;
            const [projs] = await pool.query(pQuery, pParams);

            if (projs.length > 0) {
                const projectId = projs[0].id;
                const [pfRows] = await pool.query(`
                    SELECT id FROM project_devices_to_fit 
                    WHERE project_id = ? AND device_model_id = ?
                `, [projectId, devRow.device_id]);

                if (pfRows.length > 0) {
                    await saveFlowStepProgress(pfRows[0].id, stepId, { completed: isCompleted, remarks, fileUrl });
                }
            }
        }

        let signedUrl = fileUrl;
        if (signedUrl && signedUrl.includes(`storage.googleapis.com/${bucket.name}/`)) {
            try {
                const fileName = signedUrl.split(`https://storage.googleapis.com/${bucket.name}/`)[1];
                if (fileName) {
                    const [sUrl] = await bucket.file(decodeURIComponent(fileName)).getSignedUrl({
                        version: 'v4', action: 'read', expires: Date.now() + 12 * 60 * 60 * 1000
                    });
                    signedUrl = sUrl;
                }
            } catch (e) { }
        }

        res.json({ message: 'Step progress updated successfully', file_url: signedUrl });
    } catch (err) {
        console.error("Update flow step error:", err);
        res.status(500).json({ message: 'Failed to update step progress' });
    }
});

// ─── UPLOAD FUEL CALIBRATION FOR DEVICE ──────────────────────────────────────
router.post('/:id/calibration', verifyToken, async (req, res) => {
    try {
        const { id } = req.params;
        const { calibration, odometer, customer_id: bodyCustomerId } = req.body;

        if (!calibration || !Array.isArray(calibration) || calibration.length === 0) {
            return res.status(400).json({ error: 'Valid calibration data is required' });
        }

        const [devs] = await pool.query(`
            SELECT 
                dp.*, 
                td.\`Truck Number\` as truck_number,
                td.customer_id as truck_customer_id,
                pi.customer_id as invoice_customer_id
            FROM device_purchase dp
            LEFT JOIN truck_details td ON dp.truck_id = td.id
            LEFT JOIN portal_invoices pi ON dp.portal_invoice_id = pi.id
            WHERE dp.id = ?
        `, [id]);

        if (devs.length === 0) {
            return res.status(404).json({ error: 'Device not found' });
        }

        const deviceRow = devs[0];
        const truck_number = deviceRow.truck_number || deviceRow.truck_id;

        let customer_id = deviceRow.customer_id || deviceRow.Customer_ID || deviceRow.truck_customer_id || deviceRow.invoice_customer_id || bodyCustomerId;

        if (!customer_id && (deviceRow.truck_id || deviceRow.portal_invoice_id)) {
            const [projRows] = await pool.query(`
                SELECT customer_id FROM installation_projects 
                WHERE truck_id = ? OR assignment_id = (SELECT invoice_number FROM portal_invoices WHERE id = ?) 
                ORDER BY id DESC LIMIT 1
            `, [deviceRow.truck_id, deviceRow.portal_invoice_id]);
            if (projRows.length > 0) {
                customer_id = projRows[0].customer_id;
            }
        }

        if (!truck_number) {
            return res.status(400).json({ error: 'No truck number assigned to this device' });
        }

        const calUuid = uuidv4();

        await pool.query("DELETE FROM fuel_calibration WHERE truck_no = ?", [truck_number]);

        await pool.query(
            "INSERT INTO fuel_calibration (uuid, truck_no, calibration, Customer_ID, Odometer) VALUES (?, ?, ?, ?, ?)",
            [calUuid, truck_number, JSON.stringify(calibration), customer_id || null, odometer || null]
        );

        res.json({ message: 'Fuel calibration saved successfully to fuel_calibration table', truck_no: truck_number, customer_id });
    } catch (err) {
        console.error("Upload device calibration error:", err);
        res.status(500).json({ error: 'Failed to save calibration data' });
    }
});

module.exports = router;
