const express = require('express');
const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');
const redisClient = require('../config/redis');
const { generateInvoicePDF, renderInvoiceHTML, syncInvoiceTemplateFromGoogleDocs, getDefaultInvoiceTerms, getStoredPdfInfo, PAYMENT_LAYOUT_VERSION } = require('../services/googleDocsService');
const { verifyToken, userHasPermission } = require('../middleware/auth');
const multer = require('multer');
const { bucket } = require('../services/gcs');
const { syncEntitlementsFromInvoice } = require('./entitlements');
const { loadKits } = require('./kits');
const { logActivity, resolveGstRates, getInvoiceSubscriptionPlans, isAssignedDeveloper } = require('../config/helpers');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });

// Project Coordinators may only create proforma invoices (when their role has invoices.create);
// every other change to an invoice or proforma is closed to them.
const isProjectCoordinator = (req) => req.user?.role === 'Project Coordinator';
const blockCoordinator = (req, res, next) => (
    isProjectCoordinator(req)
        ? res.status(403).json({ message: 'Project Coordinators are not allowed to perform this action' })
        : next()
);

// GST rate entered on the invoice form (empty → 0). Stored so edits and PDF regeneration keep it.
const toGstRate = (value) => {
    const rate = parseFloat(value);
    return isNaN(rate) ? 0 : Math.min(100, Math.max(0, rate));
};

// Custom Terms & Conditions from the invoice form (empty → null, so the PDF prints the template's terms).
// The terms_conditions column is only written when needed (see sql/portal_schema.sql).
const toTermsText = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

// Total received against an invoice — printed on the PDF as Amount Paid / Balance Due
async function getPaidAmount(invoiceId) {
    const [[row]] = await pool.query("SELECT COALESCE(SUM(amount), 0) AS paid FROM `received_payments` WHERE invoice_id = ?", [invoiceId]);
    return parseFloat(row.paid) || 0;
}

// A stored PDF is out of date when the payments printed on it differ from those received (e.g.
// invoices already part-paid before Amount Paid / Balance Due were printed), or when a paid
// invoice's PDF was made with an older layout of those rows
async function isStoredPdfStale(invoiceId, gcsPath) {
    const [paid, printed] = await Promise.all([getPaidAmount(invoiceId), getStoredPdfInfo(gcsPath)]);
    return Math.abs(paid - printed.paidAmount) > 0.005 || (paid > 0 && printed.paymentLayout !== PAYMENT_LAYOUT_VERSION);
}

// Inserts the line items of an invoice (used by create and update)
async function insertInvoiceItems(invoiceId, items) {
    if (!items || items.length === 0) return;
    const itemQuery = `
        INSERT INTO portal_invoice_items (
            id, invoice_id, item_type, description, quantity, unit_price, total,
            validity_period, device_id, hsn_sac, unit, catalog_price,
            discount_type, discount_value, discount_amount, discount_percentage,
            net_amount, show_discount_on_pdf
        ) VALUES ?
    `;
    const itemValues = items.map(item => [
        uuidv4(),
        invoiceId,
        item.type || 'other',
        item.name || item.description || item.plan_name || 'Item',
        item.quantity || 1,
        item.unitPrice || item.bought_price || item.sell_price || 0,
        item.netAmount || item.totalPrice || (item.unitPrice ? item.unitPrice * item.quantity : 0) || item.bought_price || item.sell_price || 0,
        item.validityPeriod || null,
        item.device_id || item.deviceId || null,
        item.hsn_sac || item.hsnSac || null,
        item.unit || 'Piece',
        item.catalogPrice || item.unitPrice || 0,
        item.discountType || 'percentage',
        parseFloat(item.discountValue || 0),
        parseFloat(item.discountAmount || 0),
        parseFloat(item.discountPercentage || 0),
        item.netAmount || item.totalPrice || 0,
        item.showDiscountOnPdf !== false ? 1 : 0
    ]);
    await pool.query(itemQuery, [itemValues]);
}

// ─── INVENTORY STOCK CHECK ──────────────────────────────────────────────────
// A document may not ask for more units of a device than are In Stock (company-owned) right now.
// Lines that are not a catalogue device (subscriptions, services, charges) are not checked.
// When an existing invoice is given, units already assigned against it are credited, since they
// have already left the stock (so editing or confirming an assigned invoice is not blocked).
// 'kit' = the kit line itself; its parts are separate rows and are checked one by one
const NON_STOCK_LINE_TYPES = ['subscription', 'service', 'installation', 'charge', 'labor', 'shipping', 'kit'];

// Line type for a kit item, from its catalog type (same rule as the invoice form)
const KIT_ACCESSORY_TYPES = ['attachment', 'accessory', 'wire', 'cable', 'battery', 'relay', 'fuse', 'connector', 'mounting_kit', 'antenna'];
const kitPartLineType = (catalogType) => {
    const t = String(catalogType || '').toLowerCase();
    if (t.includes('sim')) return 'SIM';
    return KIT_ACCESSORY_TYPES.includes(t) ? 'Attachment' : 'Device';
};
const normalizeItemName = (name) => String(name || '').trim().toLowerCase();

async function findStockShortages(items, { invoiceId = null, db = pool } = {}) {
    const lines = (items || []).filter(i =>
        Number(i.quantity) > 0 && !NON_STOCK_LINE_TYPES.includes(String(i.type || i.item_type || '').toLowerCase())
    );
    if (lines.length === 0) return [];

    const ids = [...new Set(lines.map(i => i.device_id || i.deviceId).filter(Boolean).map(String))];
    const names = [...new Set(lines.map(i => normalizeItemName(i.name || i.description)).filter(Boolean))];
    const [devices] = await db.query(
        "SELECT id, name FROM `devices` WHERE id IN (?) OR LOWER(TRIM(name)) IN (?)",
        [ids.length ? ids : [''], names.length ? names : ['']]
    );
    if (devices.length === 0) return [];
    const byId = new Map(devices.map(d => [String(d.id), d]));
    const byName = new Map(devices.map(d => [normalizeItemName(d.name), d]));

    // Requested units per device
    const requested = new Map();
    lines.forEach(line => {
        const device = byId.get(String(line.device_id || line.deviceId || '')) || byName.get(normalizeItemName(line.name || line.description));
        if (device) requested.set(device.id, (requested.get(device.id) || 0) + Number(line.quantity));
    });
    if (requested.size === 0) return [];
    const deviceIds = [...requested.keys()];

    const [stockRows] = await db.query(`
        SELECT device_id, COALESCE(SUM(quantity_available), 0) AS in_stock
        FROM device_inventory
        WHERE status = 'In Stock'
          AND (ownership_type IS NULL OR ownership_type != 'Customer Own Device')
          AND device_id IN (?)
        GROUP BY device_id
    `, [deviceIds]);
    const stock = new Map(stockRows.map(r => [String(r.device_id), Number(r.in_stock)]));

    const assigned = new Map();
    if (invoiceId) {
        const [assignedRows] = await db.query(
            "SELECT device_id, COUNT(*) AS cnt FROM device_purchase WHERE portal_invoice_id = ? AND device_id IN (?) GROUP BY device_id",
            [invoiceId, deviceIds]
        );
        assignedRows.forEach(r => assigned.set(String(r.device_id), Number(r.cnt)));
    }

    const shortages = [];
    requested.forEach((qty, deviceId) => {
        const needed = qty - (assigned.get(String(deviceId)) || 0);
        const available = stock.get(String(deviceId)) || 0;
        if (needed > available) {
            shortages.push({ name: byId.get(String(deviceId)).name, requested: needed, available });
        }
    });
    return shortages;
}

const stockShortageMessage = (shortages) =>
    'Not enough stock in inventory: ' +
    shortages.map(s => `${s.name.trim()} (requested ${s.requested}, in stock ${s.available})`).join(', ');

// ─── SYNC HTML TEMPLATE FROM GOOGLE DOCS ────────────────────────────────────
router.post('/sync-template', verifyToken, blockCoordinator, async (req, res) => {
    try {
        const result = await syncInvoiceTemplateFromGoogleDocs();
        await logActivity(req.user?.id, req.user?.email, 'invoice_template_synced', result, req.ip);
        res.json({
            message: 'Invoice HTML template synced successfully from Google Docs',
            templatePath: result.templatePath,
            sizeBytes: result.bytes
        });
    } catch (error) {
        console.error('Error syncing template from Google Docs:', error);
        res.status(500).json({ message: 'Failed to sync template from Google Docs', error: error.message });
    }
});

router.get('/sync-template', verifyToken, async (req, res) => {
    try {
        const result = await syncInvoiceTemplateFromGoogleDocs();
        res.json({
            message: 'Invoice HTML template synced successfully from Google Docs',
            templatePath: result.templatePath,
            sizeBytes: result.bytes
        });
    } catch (error) {
        console.error('Error syncing template from Google Docs:', error);
        res.status(500).json({ message: 'Failed to sync template from Google Docs', error: error.message });
    }
});



// ─── FETCH UNBILLED ITEMS ────────────────────────────────────────────────────
router.get('/unbilled/:customerId', verifyToken, async (req, res) => {
    try {
        const { customerId } = req.params;

        const [subscriptions] = await pool.query(
            "SELECT p.*, s.plan_name FROM `subscription_plan_purchases` p JOIN `subscription_plans` s ON p.subscription_plan_id = s.id WHERE p.Customer_ID = ? AND p.invoice_status = 'unbilled'",
            [customerId]
        );

        const [devices] = await pool.query(
            `SELECT p.*, i.sell_price 
             FROM \`device_purchase\` p 
             LEFT JOIN \`device_inventory\` i ON p.sim_number = i.sim_number AND i.sim_number IS NOT NULL
             WHERE p.Customer_ID = ? AND p.invoice_status = 'unbilled' 
             AND LOWER(p.sim_bought_from) = 'hexigo'`,
            [customerId]
        );

        res.json({ subscriptions, devices });
    } catch (error) {
        console.error('Error fetching unbilled items:', error);
        res.status(500).json({ message: 'Failed to fetch unbilled items' });
    }
});

// ─── CONCURRENCY LOCKS ───────────────────────────────────────────────────────
router.post('/lock/:customerId', verifyToken, async (req, res) => {
    try {
        const { customerId } = req.params;
        const lockKey = `invoice_lock_customer:${customerId}`;
        const username = req.user?.email || 'Another user';

        // Try to set the lock only if it doesn't exist (NX) with 15 mins expiration (EX 900)
        const locked = await redisClient.set(lockKey, username, {
            NX: true,
            EX: 900
        });

        if (!locked) {
            const currentLockOwner = await redisClient.get(lockKey);
            return res.status(409).json({ message: `Another user (${currentLockOwner}) is currently generating an invoice for this customer.` });
        }

        res.json({ message: 'Lock acquired successfully' });
    } catch (error) {
        console.error('Error acquiring lock:', error);
        res.status(500).json({ message: 'Internal server error' });
    }
});

router.post('/unlock/:customerId', verifyToken, async (req, res) => {
    try {
        const { customerId } = req.params;
        const lockKey = `invoice_lock_customer:${customerId}`;

        const currentLockOwner = await redisClient.get(lockKey);
        if (currentLockOwner === req.user?.email) {
            await redisClient.del(lockKey);
        }
        res.json({ message: 'Lock released successfully' });
    } catch (error) {
        console.error('Error releasing lock:', error);
        res.status(500).json({ message: 'Internal server error' });
    }
});

router.post('/preview', verifyToken, async (req, res) => {
    try {
        const data = req.body;
        const pdfData = await generateInvoicePDF(data, true);
        const base64Pdf = pdfData.pdfBuffer.toString('base64');
        const dataUrl = `data:application/pdf;base64,${base64Pdf}`;
        res.json({
            message: 'Preview generated successfully',
            url: dataUrl,
            pdfBase64: base64Pdf
        });
    } catch (error) {
        console.error('Error generating preview:', error);
        res.status(500).json({ message: error.message || 'Failed to generate preview' });
    }
});

// ─── FETCH INVOICE ITEMS ─────────────────────────────────────────────────────
// ─── SUBSCRIPTION PLANS ON AN INVOICE ────────────────────────────────────────
// The plans to activate for this invoice (Developer Board → Add Subscription Row).
// Open to the invoice's assigned Developer and to staff who can issue subscriptions.
router.get('/:id/subscription-plans', verifyToken, async (req, res) => {
    try {
        const { id } = req.params;
        const allowed = await userHasPermission(req.user, 'purchases.create') || await isAssignedDeveloper(req.user, id);
        if (!allowed) {
            return res.status(403).json({ message: 'Only the Developer assigned to this invoice can view its subscription plans' });
        }
        res.json(await getInvoiceSubscriptionPlans(id));
    } catch (error) {
        console.error('Error fetching invoice subscription plans:', error);
        res.status(500).json({ message: 'Failed to load the subscription plans of this invoice' });
    }
});

router.get('/:id/items', verifyToken, async (req, res) => {
    try {
        const { id } = req.params;
        const [items] = await pool.query(`
            SELECT 
                pii.*,
                (SELECT dt.type FROM devices dt WHERE dt.id = pii.device_id) as catalog_type,
                COALESCE(pii.device_id, d.id, sp.id) as device_id,
                COALESCE(d.name, sp.plan_name, pii.description) as description,
                COALESCE(d.name, sp.plan_name, pii.description) as device_name,
                COALESCE(d.type, CASE WHEN sp.id IS NOT NULL THEN 'Subscription' ELSE NULL END, pii.item_type) as item_type,
                COALESCE(d.type, CASE WHEN sp.id IS NOT NULL THEN 'Subscription' ELSE NULL END, pii.item_type) as device_type,
                -- The rate saved on the line wins; today's catalog price is only a fallback for old rows
                COALESCE(NULLIF(pii.catalog_price, 0), NULLIF(pii.unit_price, 0), (SELECT MAX(i.sell_price) FROM device_inventory i WHERE i.device_id = d.id), sp.price, 0) as catalog_price
            FROM \`portal_invoice_items\` pii
            LEFT JOIN \`devices\` d ON (
                (LOWER(pii.item_type) = 'device' OR pii.item_type IS NULL) 
                AND (pii.device_id = d.id OR (pii.device_id IS NULL AND LOWER(TRIM(pii.description)) = LOWER(TRIM(d.name))))
            )
            LEFT JOIN \`subscription_plans\` sp ON (
                (LOWER(pii.item_type) = 'subscription' OR pii.item_type IS NULL) 
                AND (pii.device_id = sp.id OR (pii.device_id IS NULL AND LOWER(TRIM(pii.description)) = LOWER(TRIM(sp.plan_name))))
            )
            WHERE pii.invoice_id = ?
        `, [id]);
        res.json(items);
    } catch (error) {
        console.error('Error fetching invoice items:', error);
        res.status(500).json({ message: 'Failed to fetch invoice items' });
    }
});

// ─── CREATE INVOICE ──────────────────────────────────────────────────────────
// ─── SHARED INVOICE HELPERS ──────────────────────────────────────────────────
const GLOBAL_INVOICE_LOCK_KEY = 'global_invoice_generation_lock';

// Global lock so two requests never get the same invoice sequence number
async function acquireInvoiceNumberLock() {
    for (let retries = 0; retries < 30; retries++) {
        if (await redisClient.set(GLOBAL_INVOICE_LOCK_KEY, 'locked', { NX: true, EX: 60 })) return true;
        await new Promise(resolve => setTimeout(resolve, 1000));
    }
    return false;
}

const releaseInvoiceNumberLock = () => redisClient.del(GLOBAL_INVOICE_LOCK_KEY);

// Next INV-/PF- number (call while holding the lock). Count + 1 repeats an existing number
// once an invoice is deleted, so continue after the highest number already used.
async function getNextInvoiceNumber(docType, db = pool) {
    const prefix = docType === 'proforma' ? 'PF' : 'INV';
    const [[{ cnt, maxSeq }]] = await db.query(
        `SELECT COUNT(id) AS cnt, COALESCE(MAX(CAST(SUBSTRING_INDEX(invoice_number, '-', -1) AS UNSIGNED)), 0) AS maxSeq
         FROM \`portal_invoices\` WHERE invoice_number LIKE ?`,
        [`${prefix}-%`]
    );
    return `${prefix}-${new Date().getFullYear()}-${(Math.max(Number(cnt), Number(maxSeq)) + 1).toString().padStart(4, '0')}`;
}

// Client / company names come directly from the customer record in hexaennea_logistics_customers
// (matched by portal_invoices.customer_id). Use both pieces together on a query whose invoice alias is `pi`;
// the columns keep the aliases client_name / company_name, so callers read them as before.
const CUSTOMER_JOIN = 'LEFT JOIN `hexaennea_logistics_customers` cust ON cust.id = pi.customer_id';
const CUSTOMER_NAME_COLUMNS = 'cust.Name AS client_name, cust.Company_short_name AS company_name';

// Invoice number + current client name, for assignment notifications
async function getInvoiceLabel(id) {
    const [rows] = await pool.query(`SELECT pi.invoice_number, ${CUSTOMER_NAME_COLUMNS} FROM \`portal_invoices\` pi ${CUSTOMER_JOIN} WHERE pi.id = ?`, [id]);
    return rows[0] || null;
}

// Tells a coordinator about an invoice given to them. A click opens it on their Tickets page.
async function notifyNewTicket(invoiceId, inv, coordinatorId) {
    const row = {
        id: uuidv4(), title: 'New Ticket', type: 'assignment', user_id: coordinatorId,
        message: `Invoice ${inv.invoice_number} for ${inv.client_name} is assigned to you. Open it in Tickets.`
    };
    try {
        await pool.query("INSERT INTO `portal_notifications` SET ?", [{ ...row, link: `/projects?invoice=${invoiceId}` }]);
    } catch (err) {
        if (err.code !== 'ER_BAD_FIELD_ERROR') throw err; // a database without the link column yet
        await pool.query("INSERT INTO `portal_notifications` SET ?", [row]);
    }
}

// Saves invoice line items in the shape the invoice form sends them.
// A kit line has kitKey; its parts have parentKey = that kitKey and are saved with
// parent_item_id = the kit line's row id.
async function insertInvoiceItems(invoiceId, items, db = pool) {
    if (!items || items.length === 0) return;
    const rowIds = items.map(() => uuidv4());
    const idByKitKey = new Map();
    items.forEach((item, index) => { if (item.kitKey) idByKitKey.set(String(item.kitKey), rowIds[index]); });
    // kit_id / parent_item_id are only written when the invoice has a kit, so invoices without
    // kits keep saving even before those columns are added (sql/portal_schema.sql)
    const hasKits = idByKitKey.size > 0;

    const itemValues = items.map((item, index) => [
        rowIds[index],
        invoiceId,
        item.type || 'other',
        item.name || item.description || item.plan_name || 'Item',
        item.quantity || 1,
        item.unitPrice || item.bought_price || item.sell_price || 0,
        item.netAmount || item.totalPrice || (item.unitPrice ? item.unitPrice * item.quantity : 0) || item.bought_price || item.sell_price || 0,
        item.validityPeriod || null,
        item.device_id || item.deviceId || null,
        item.hsn_sac || item.hsnSac || null,
        item.unit || 'Piece',
        item.catalogPrice || item.unitPrice || 0,
        item.discountType || 'percentage',
        parseFloat(item.discountValue || 0),
        parseFloat(item.discountAmount || 0),
        parseFloat(item.discountPercentage || 0),
        item.netAmount || item.totalPrice || 0,
        item.showDiscountOnPdf !== false ? 1 : 0,
        ...(hasKits ? [
            item.kit_id || null,
            item.parentKey ? (idByKitKey.get(String(item.parentKey)) || null) : null,
            item.kitKey && item.showSplitOnPdf ? 1 : 0
        ] : [])
    ]);
    await db.query(`
        INSERT INTO portal_invoice_items (
            id, invoice_id, item_type, description, quantity, unit_price, total,
            validity_period, device_id, hsn_sac, unit, catalog_price,
            discount_type, discount_value, discount_amount, discount_percentage,
            net_amount, show_discount_on_pdf${hasKits ? ', kit_id, parent_item_id, show_split_on_pdf' : ''}
        ) VALUES ?
    `, [itemValues]);
}

// Copies saved line items to another invoice. Kit part rows are re-pointed at the copied kit line.
// columns = the columns to copy; valueOf(row, column) may adjust a value (defaults on convert).
async function copyInvoiceItemRows(rows, targetInvoiceId, columns, valueOf = (row, column) => row[column] ?? null, db = pool) {
    if (!rows || rows.length === 0) return;
    const newIds = new Map(rows.map(row => [row.id, uuidv4()]));
    const hasKits = rows.some(row => row.kit_id || row.parent_item_id);
    const allColumns = hasKits ? [...columns, 'kit_id', 'parent_item_id', 'show_split_on_pdf'] : columns;
    const values = rows.map(row => [
        newIds.get(row.id),
        targetInvoiceId,
        ...allColumns.map(column => {
            if (column === 'parent_item_id') return row.parent_item_id ? (newIds.get(row.parent_item_id) || null) : null;
            if (column === 'kit_id') return row.kit_id || null;
            if (column === 'show_split_on_pdf') return row.show_split_on_pdf ? 1 : 0;
            return valueOf(row, column);
        })
    ]);
    await db.query(
        `INSERT INTO \`portal_invoice_items\` (\`id\`, \`invoice_id\`, ${allColumns.map(c => `\`${c}\``).join(', ')}) VALUES ?`,
        [values]
    );
}

// A new invoice may not repeat a subscription plan the customer still holds on another invoice
// (that invoice is edited instead). An earlier invoice of the same plan blocks it while it is
// pending, generated, awaiting payment or its subscription is active. It no longer counts once the
// invoice is cancelled / declined / rejected / expired (or a converted proforma), or the subscription
// bought through it has expired or been cancelled. Only Subscription lines are checked.
async function findSubscriptionOnOtherInvoice(customerId, items) {
    const subscriptions = (items || []).filter(it => String(it?.type || '').toLowerCase() === 'subscription');
    if (!customerId || subscriptions.length === 0) return null;

    const [rows] = await pool.query(`
        SELECT pii.device_id AS plan_id, LOWER(TRIM(pii.description)) AS plan_name, pi.id AS invoice_id, pi.invoice_number
        FROM \`portal_invoice_items\` pii
        JOIN \`portal_invoices\` pi ON pii.invoice_id = pi.id
        WHERE pi.customer_id = ?
          AND LOWER(pii.item_type) = 'subscription'
          AND pi.status NOT IN ('cancelled', 'declined', 'rejected', 'expired', 'converted')
          -- The subscription bought through this invoice has ended (and none of it is still running)
          AND NOT (
              EXISTS (
                  SELECT 1 FROM \`subscription_plan_purchases\` spp
                  WHERE spp.portal_invoice_id = pi.id
                    AND (pii.device_id IS NULL OR spp.subscription_plan_id = pii.device_id)
                    AND (spp.status IN ('expired', 'cancelled') OR spp.ends_at < NOW())
              )
              AND NOT EXISTS (
                  SELECT 1 FROM \`subscription_plan_purchases\` spp
                  WHERE spp.portal_invoice_id = pi.id
                    AND (pii.device_id IS NULL OR spp.subscription_plan_id = pii.device_id)
                    AND spp.status IN ('active', 'suspended')
                    AND (spp.ends_at IS NULL OR spp.ends_at >= NOW())
              )
          )
    `, [customerId]);

    for (const item of subscriptions) {
        const planId = item.device_id || item.deviceId || null;
        const planName = String(item.name || item.description || '').trim().toLowerCase();
        const match = rows.find(row => (planId && row.plan_id)
            ? String(row.plan_id) === String(planId)
            : Boolean(planName) && row.plan_name === planName);
        if (match) {
            return {
                planName: item.name || item.description,
                invoiceId: match.invoice_id,
                invoiceNumber: match.invoice_number
            };
        }
    }
    return null;
}

// 409 response when a plan is already on another invoice (`existingInvoice` names that invoice)
function duplicateSubscriptionResponse(res, duplicate) {
    return res.status(409).json({
        message: `Customer already has the "${duplicate.planName}" plan (${duplicate.invoiceNumber}). Please edit the existing invoice.`,
        existingInvoice: { id: duplicate.invoiceId, invoice_number: duplicate.invoiceNumber }
    });
}

// Checks a subscription line while a new invoice is being built (before it is saved):
// 409 with the existing invoice when the customer still holds the plan, otherwise { ok: true }
router.post('/subscription-check', verifyToken, async (req, res) => {
    try {
        const { customerId, items } = req.body || {};
        const duplicate = await findSubscriptionOnOtherInvoice(customerId, items);
        if (duplicate) return duplicateSubscriptionResponse(res, duplicate);
        res.json({ ok: true });
    } catch (error) {
        console.error('Error checking subscription plan:', error);
        res.status(500).json({ message: 'Failed to check the subscription plan' });
    }
});

router.post('/', verifyToken, async (req, res) => {
    let invoiceNumber = null;
    let globalLockAcquired = false;

    try {
        const data = req.body;

        if (isProjectCoordinator(req)) {
            if (data.documentType !== 'proforma') {
                return res.status(403).json({ message: 'Project Coordinators can only create proforma invoices' });
            }
            if (!(await userHasPermission(req.user, 'invoices.create'))) {
                return res.status(403).json({ message: 'Forbidden: You do not have permission to create proforma invoices' });
            }
            // Coordinators create a fresh proforma: no custom number, always starts as draft
            delete data.invoiceNumber;
            delete data.status;
        }

        const duplicateSubscription = await findSubscriptionOnOtherInvoice(data.customerId, data.items);
        if (duplicateSubscription) return duplicateSubscriptionResponse(res, duplicateSubscription);

        const shortages = await findStockShortages(data.items);
        if (shortages.length > 0) {
            return res.status(400).json({ message: stockShortageMessage(shortages), shortages });
        }

        // 1. Acquire global lock to prevent sequence race conditions
        globalLockAcquired = await acquireInvoiceNumberLock();
        if (!globalLockAcquired) {
            return res.status(409).json({ message: 'System is currently generating another invoice. Please try again in a moment.' });
        }

        // 2. Get next invoice/proforma number
        const docType = data.documentType === 'proforma' ? 'proforma' : 'invoice';
        invoiceNumber = data.invoiceNumber || await getNextInvoiceNumber(docType);

        data.invoiceNumber = invoiceNumber;

        // 3. Generate PDF (from template) + Upload to GCS bucket
        const invoiceId = uuidv4();
        const initStatus = docType === 'proforma' ? (data.status || 'draft') : 'active';

        // Set invoice number in data so PDF has correct number
        const pdfData = await generateInvoicePDF(data, false);
        const gcsDocUrl = pdfData.webViewLink; // public GCS URL
        const termsText = toTermsText(data.termsAndConditions);

        const query = `
            INSERT INTO \`portal_invoices\` (
                \`id\`, \`invoice_number\`, \`customer_id\`, \`client_name\`,
                \`company_name\`, \`total_amount\`, \`status\`, \`doc_url\`,
                \`document_type\`, \`valid_until\`, \`customer_reference\`,
                \`invoice_discount_type\`, \`invoice_discount_value\`, \`invoice_discount_amount\`,
                \`item_discounts_total\`, \`gross_subtotal\`, \`cgst_percentage\`, \`sgst_percentage\`,
                \`created_by\`${termsText ? ', `terms_conditions`' : ''}
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${termsText ? ', ?' : ''})
        `;
        const values = [
            invoiceId,
            invoiceNumber,
            data.customerId || null,
            data.clientName || null,
            data.companyName || null,
            data.grandTotal || 0,
            initStatus,
            gcsDocUrl || null,
            docType,
            data.validUntil || null,
            data.customerReference || null,
            data.invoiceDiscountType || 'none',
            parseFloat(data.invoiceDiscountValue || 0),
            parseFloat(data.invoiceDiscountAmount || 0),
            parseFloat(data.itemDiscountsTotal || 0),
            parseFloat(data.grossSubtotal || data.price || 0),
            toGstRate(data.cgstPercentage),
            toGstRate(data.sgstPercentage),
            req.user?.id || null,
            ...(termsText ? [termsText] : [])
        ];

        await pool.query(query, values);

        // 5. Save line items
        await insertInvoiceItems(invoiceId, data.items);

        // 6. Release the customer-specific lock
        if (data.customerId) {
            const lockKey = `invoice_lock_customer:${data.customerId}`;
            await redisClient.del(lockKey);
        }

        await logActivity(req.user?.id, req.user?.email, docType === 'proforma' ? 'proforma_created' : 'invoice_created', { invoiceId, invoiceNumber, customerId: data.customerId, docType, grandTotal: data.grandTotal }, req.ip);

        res.status(201).json({
            message: `${docType === 'proforma' ? 'Proforma Invoice' : 'Invoice'} created successfully`,
            invoice: {
                id: invoiceId,
                invoiceNumber: invoiceNumber,
                url: gcsDocUrl,
                documentType: docType
            }
        });
    } catch (error) {
        console.error('Error creating invoice:', error);
        res.status(500).json({ message: 'Failed to create invoice' });
    } finally {
        if (globalLockAcquired) {
            await releaseInvoiceNumberLock();
        }
    }
});

// Removes an invoice's Project Coordinator assignment and archives its installation projects
// (is_archived = 1). Nothing is deleted: devices, checklist, files, history and messages stay in place,
// and archived projects are hidden from the active project screens.
async function discardCoordinatorWork(invoiceId) {
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        await conn.query("UPDATE installation_projects SET is_archived = 1 WHERE portal_invoice_id = ?", [invoiceId]);
        await conn.query(
            "UPDATE `portal_invoices` SET assigned_coordinator_id = NULL, assignment_date = NULL, estimated_completion_date = NULL, coordinator_status = 'pending' WHERE id = ?",
            [invoiceId]
        );
        await conn.commit();
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }
}

// ─── UPDATE INVOICE ──────────────────────────────────────────────────────────
router.put('/:id', verifyToken, blockCoordinator, async (req, res) => {
    try {
        const { id } = req.params;
        const data = req.body;

        const [invoiceRows] = await pool.query("SELECT * FROM `portal_invoices` WHERE id = ?", [id]);
        if (invoiceRows.length === 0) {
            return res.status(404).json({ message: 'Invoice not found' });
        }
        const invoice = invoiceRows[0];

        // Editing is allowed until the Project Coordinator assigns a technician
        const [[techCheck]] = await pool.query(
            "SELECT COUNT(*) AS n FROM installation_projects WHERE portal_invoice_id = ? AND technician_id IS NOT NULL AND is_archived = 0",
            [id]
        );
        if (Number(techCheck.n) > 0) {
            return res.status(400).json({ message: 'This invoice cannot be edited because a technician has already been assigned.' });
        }

        // An assigned Project Coordinator is removed when the invoice is edited; the edited invoice is assigned again
        const hadCoordinator = !!invoice.assigned_coordinator_id;
        if (invoice.status === 'cancelled') {
            return res.status(400).json({ message: 'Cannot edit a cancelled invoice' });
        }

        const paidAmount = await getPaidAmount(id);

        // After a payment: lines already on the invoice keep their quantity and rate (only discounts
        // may change), new lines may be added, and the new total can't go below what's already been paid
        if (paidAmount > 0) {
            // Every saved line's quantity × rate must still be there (the items API returns the same saved rate the form edits)
            const [oldItems] = await pool.query("SELECT quantity, catalog_price, unit_price FROM `portal_invoice_items` WHERE invoice_id = ?", [id]);
            const lineKey = (qty, rate) => `${parseInt(qty || 1, 10)}|${parseFloat(rate || 0).toFixed(2)}`;
            const remaining = (data.items || []).map(i => lineKey(i.quantity, i.catalogPrice || i.unitPrice));
            const allKept = oldItems.every(i => {
                const at = remaining.indexOf(lineKey(i.quantity, parseFloat(i.catalog_price) || i.unit_price));
                if (at === -1) return false;
                remaining.splice(at, 1);
                return true;
            });
            if (!allKept) {
                return res.status(400).json({ message: 'A payment is recorded on this invoice: existing items can\'t be removed and their quantities and rates can\'t be changed. You can add new items or edit discounts.' });
            }
            if (parseFloat(data.netTotal ?? data.grandTotal ?? 0) < paidAmount - 0.005) {
                const outstanding = Math.max(0, parseFloat(invoice.total_amount || 0) - paidAmount);
                return res.status(400).json({ message: `The discount can be at most the outstanding amount (₹${outstanding.toFixed(2)}); the total can't go below the ₹${paidAmount.toFixed(2)} already paid.` });
            }
        }

        const shortages = await findStockShortages(data.items, { invoiceId: id });
        if (shortages.length > 0) {
            return res.status(400).json({ message: stockShortageMessage(shortages), shortages });
        }

        // Use the same invoice number for update; payments already received are printed on the PDF
        data.invoiceNumber = invoice.invoice_number;
        data.paidAmount = paidAmount;

        // Generate PDF (from template) + Upload to GCS bucket
        const pdfData = await generateInvoicePDF(data, false);
        const gcsDocUrl = pdfData.webViewLink; // public GCS URL

        // Terms are saved when given, or cleared when the column already exists
        const termsText = toTermsText(data.termsAndConditions);
        const writeTerms = termsText !== null || 'terms_conditions' in invoice;

        // Update database with new GCS URL
        const updateQuery = `
            UPDATE \`portal_invoices\`
            SET \`total_amount\` = ?, \`doc_url\` = ?,
                \`invoice_discount_type\` = ?, \`invoice_discount_value\` = ?,
                \`invoice_discount_amount\` = ?, \`item_discounts_total\` = ?,
                \`gross_subtotal\` = ?, \`cgst_percentage\` = ?, \`sgst_percentage\` = ?,${writeTerms ? ' `terms_conditions` = ?,' : ''}
                \`updated_at\` = CURRENT_TIMESTAMP
            WHERE id = ?
        `;
        await pool.query(updateQuery, [
            data.grandTotal || 0,
            gcsDocUrl || null,
            data.invoiceDiscountType || 'none',
            parseFloat(data.invoiceDiscountValue || 0),
            parseFloat(data.invoiceDiscountAmount || 0),
            parseFloat(data.itemDiscountsTotal || 0),
            parseFloat(data.grossSubtotal || data.price || 0),
            toGstRate(data.cgstPercentage),
            toGstRate(data.sgstPercentage),
            ...(writeTerms ? [termsText] : []),
            id
        ]);

        // Replace old line items with the edited ones
        await pool.query("DELETE FROM `portal_invoice_items` WHERE invoice_id = ?", [id]);

        // Save new line items
        await insertInvoiceItems(id, data.items);

        // Discard the Project Coordinator assignment and the installation work done under it
        // (projects, technicians, checklists, photos, chat): the edited invoice is assigned again from scratch
        if (hadCoordinator) {
            await discardCoordinatorWork(id);
            await pool.query(
                "INSERT INTO `portal_notifications` (id, title, message, type, user_id) VALUES (?, ?, ?, ?, ?)",
                [uuidv4(), 'Project Assignment Removed', `Invoice ${invoice.invoice_number} was edited, so your assignment as Project Coordinator was removed.`, 'assignment', invoice.assigned_coordinator_id]
            );
        }

        // The Developer handles subscriptions: if the edited invoice no longer has a subscription line,
        // that assignment no longer applies and is removed too
        let developerRemoved = false;
        if (invoice.assigned_developer_id) {
            const [[subs]] = await pool.query(
                "SELECT COUNT(*) AS n FROM `portal_invoice_items` WHERE invoice_id = ? AND LOWER(item_type) = 'subscription'",
                [id]
            );
            if (Number(subs.n) === 0) {
                await pool.query(
                    "UPDATE `portal_invoices` SET assigned_developer_id = NULL, developer_assignment_date = NULL, developer_estimated_completion_date = NULL, developer_status = 'pending' WHERE id = ?",
                    [id]
                );
                await pool.query(
                    "INSERT INTO `portal_notifications` (id, title, message, type, user_id) VALUES (?, ?, ?, ?, ?)",
                    [uuidv4(), 'Subscription Assignment Removed', `Invoice ${invoice.invoice_number} no longer has subscriptions, so your assignment as Developer was removed.`, 'assignment', invoice.assigned_developer_id]
                );
                developerRemoved = true;
            }
        }

        await logActivity(req.user?.id, req.user?.email, 'invoice_updated', { invoiceId: id, invoiceNumber: invoice.invoice_number, grandTotal: data.grandTotal, coordinatorRemoved: hadCoordinator ? invoice.assigned_coordinator_id : undefined, developerRemoved: developerRemoved ? invoice.assigned_developer_id : undefined }, req.ip);

        res.status(200).json({
            coordinatorRemoved: hadCoordinator,
            developerRemoved,
            message: hadCoordinator ? 'Invoice updated. Please assign the Project Coordinator again.' : 'Invoice updated successfully',
            invoice: {
                id: id,
                invoiceNumber: invoice.invoice_number,
                url: gcsDocUrl
            }
        });
    } catch (error) {
        console.error('Error updating invoice:', error);
        res.status(500).json({ message: 'Failed to update invoice' });
    }
});

// ─── CONVERT PROFORMA TO INVOICE ──────────────────────────────────────────────
router.post('/:id/convert', verifyToken, blockCoordinator, async (req, res) => {
    let globalLockAcquired = false;
    try {
        const { id } = req.params;
        const [proformaRows] = await pool.query("SELECT * FROM `portal_invoices` WHERE id = ?", [id]);
        if (proformaRows.length === 0) {
            return res.status(404).json({ message: 'Proforma invoice not found' });
        }
        const proforma = proformaRows[0];

        if (proforma.status === 'converted' || proforma.converted_invoice_id) {
            return res.status(400).json({ message: 'Proforma is already converted to an invoice', convertedInvoiceId: proforma.converted_invoice_id });
        }

        const [proformaItems] = await pool.query("SELECT * FROM `portal_invoice_items` WHERE invoice_id = ?", [id]);
        const shortages = await findStockShortages(proformaItems, { invoiceId: id });
        if (shortages.length > 0) {
            return res.status(400).json({ message: stockShortageMessage(shortages), shortages });
        }

        // Acquire lock
        globalLockAcquired = await acquireInvoiceNumberLock();
        if (!globalLockAcquired) {
            return res.status(409).json({ message: 'System is currently processing another request. Please try again.' });
        }

        // Fetch proforma items
        const [items] = await pool.query("SELECT pii.*, (SELECT dt.type FROM `devices` dt WHERE dt.id = pii.device_id) AS catalog_type FROM `portal_invoice_items` pii WHERE pii.invoice_id = ?", [id]);

        // Ensure all line items have HSN/SAC code (assign sensible default if missing)
        for (const i of items) {
            if (!i.hsn_sac && !i.hsn_code && !i.sac_code) {
                const type = (i.item_type || i.type || 'other').toLowerCase();
                let defaultHsn = '9983';
                if (type === 'device' || type === 'product') defaultHsn = '8517';
                else if (type === 'subscription') defaultHsn = '9984';
                else if (type === 'service') defaultHsn = '9983';

                i.hsn_sac = defaultHsn;
                try {
                    await pool.query("UPDATE `portal_invoice_items` SET hsn_sac = ? WHERE id = ?", [defaultHsn, i.id]);
                } catch (e) {
                    console.error('Failed to auto-update item HSN/SAC code:', e);
                }
            }
        }

        // Generate next INV-YEAR-XXXX
        const invoiceId = uuidv4();
        const invoiceNumber = await getNextInvoiceNumber('invoice');

        let custDetails = {};
        if (proforma.customer_id) {
            const [custRows] = await pool.query("SELECT * FROM `hexaennea_logistics_customers` WHERE id = ?", [proforma.customer_id]);
            if (custRows.length > 0) custDetails = custRows[0];
        }

        const clientNameVal = proforma.client_name || custDetails.Name || custDetails.Company_short_name || proforma.company_name || '';
        const companyNameVal = proforma.company_name || custDetails.Company_short_name || custDetails.Name || proforma.client_name || '';
        const customerGstVal = custDetails.gstin || proforma.company_gst_no || '';
        const proformaGst = resolveGstRates(proforma);

        const payload = {
            documentType: 'invoice',
            invoiceNumber: invoiceNumber,
            customerId: proforma.customer_id,
            clientName: clientNameVal,
            companyName: companyNameVal,
            customerGstNo: customerGstVal,
            companyGstNo: customerGstVal,
            address: custDetails.Address || proforma.address || '',
            phone: custDetails.mobile_number || custDetails.Contact_Number || custDetails.phone || proforma.phone || '',
            email: custDetails.email_address || custDetails.email || proforma.email || '',
            grandTotal: proforma.total_amount,
            cgstPercentage: proformaGst.cgst,
            sgstPercentage: proformaGst.sgst,
            termsAndConditions: proforma.terms_conditions || null,
            date: new Date().toLocaleDateString('en-GB'),
            items: items.map(i => ({
                type: i.item_type,
                name: i.description,
                description: i.description,
                quantity: i.quantity,
                unitPrice: i.unit_price,
                totalPrice: i.total,
                validityPeriod: i.validity_period,
                deviceId: i.device_id,
                hsn_sac: i.hsn_sac || i.hsn_code || i.sac_code,
                unit: i.unit || 'Piece',
                // Kit parts are listed by category under their kit line (matched by the kit row id)
                kitKey: i.id,
                category: i.catalog_type || null,
                showSplitOnPdf: !!i.show_split_on_pdf,
                parentKey: i.parent_item_id || null
            }))
        };

        const pdfData = await generateInvoicePDF(payload, false);

        // Insert new Invoice record
        await pool.query(`
            INSERT INTO \`portal_invoices\` (
                \`id\`, \`invoice_number\`, \`customer_id\`, \`client_name\`, 
                \`company_name\`, \`total_amount\`, \`status\`, \`doc_url\`, 
                \`document_type\`, \`source_proforma_id\`, \`cgst_percentage\`, \`sgst_percentage\`
            ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, 'invoice', ?, ?, ?)
        `, [
            invoiceId,
            invoiceNumber,
            proforma.customer_id,
            proforma.client_name,
            proforma.company_name,
            proforma.total_amount,
            pdfData.webViewLink,
            id,
            payload.cgstPercentage,
            payload.sgstPercentage
        ]);

        // Copy items (kit parts stay linked to their copied kit line)
        const convertDefaults = {
            item_type: i => i.item_type || 'other',
            description: i => i.description || 'Item',
            quantity: i => i.quantity || 1,
            unit_price: i => i.unit_price || 0,
            total: i => i.total || 0,
            validity_period: i => i.validity_period || null,
            device_id: i => i.device_id || null,
            hsn_sac: i => i.hsn_sac || i.hsn_code || i.sac_code || null,
            unit: i => i.unit || 'Piece'
        };
        await copyInvoiceItemRows(items, invoiceId, Object.keys(convertDefaults), (row, column) => convertDefaults[column](row));

        // The invoice keeps the proforma's custom Terms & Conditions
        if (proforma.terms_conditions) {
            await pool.query("UPDATE `portal_invoices` SET terms_conditions = ? WHERE id = ?", [proforma.terms_conditions, invoiceId]);
        }

        // Update proforma status to converted and link invoice
        await pool.query("UPDATE `portal_invoices` SET status = 'converted', converted_invoice_id = ? WHERE id = ?", [invoiceId, id]);

        // A proforma that was already confirmed/assigned hands its order confirmation, assignment,
        // quota and assigned devices over to the invoice, so nothing is counted twice
        if (proforma.order_confirmation || proforma.assigned_coordinator_id) {
            await pool.query(`
                UPDATE \`portal_invoices\` inv JOIN \`portal_invoices\` pf ON pf.id = ?
                SET inv.order_confirmation = pf.order_confirmation, inv.assigned_coordinator_id = pf.assigned_coordinator_id,
                    inv.assignment_date = pf.assignment_date, inv.estimated_completion_date = pf.estimated_completion_date
                WHERE inv.id = ?
            `, [id, invoiceId]);
            await Promise.all(['subscription_entitlements|invoice_id', 'device_purchase|portal_invoice_id', 'installation_projects|portal_invoice_id']
                .map(target => {
                    const [table, column] = target.split('|');
                    return pool.query(`UPDATE \`${table}\` SET \`${column}\` = ? WHERE \`${column}\` = ?`, [invoiceId, id]);
                }));
        }

        // Sync customer subscription entitlements
        await syncEntitlementsFromInvoice(invoiceId, proforma.customer_id, items);

        await logActivity(req.user?.id, req.user?.email, 'proforma_converted', { proformaId: id, invoiceId, invoiceNumber, customerId: proforma.customer_id }, req.ip);

        res.status(201).json({
            message: 'Proforma converted to invoice successfully',
            invoiceId: invoiceId,
            invoiceNumber: invoiceNumber
        });
    } catch (error) {
        console.error('Error converting proforma to invoice:', error);
        res.status(500).json({ message: 'Failed to convert proforma to invoice' });
    } finally {
        if (globalLockAcquired) {
            await releaseInvoiceNumberLock();
        }
    }
});

// Automatically archive technician data (installation projects) when an invoice is declined
async function handleDeclineTechnicianData(invoiceId) {
    try {
        const [invRows] = await pool.query(
            "SELECT id, invoice_number FROM `portal_invoices` WHERE id = ?",
            [invoiceId]
        );
        if (invRows.length === 0) return;
        const { id, invoice_number } = invRows[0];

        // Archive installation projects so they are completely hidden from the technician
        await pool.query(
            "UPDATE `installation_projects` SET is_archived = 1 WHERE portal_invoice_id = ? OR assignment_id IN (?, ?)",
            [id, invoice_number, id]
        );

        // Reset coordinator_status to pending
        await pool.query("UPDATE `portal_invoices` SET coordinator_status = 'pending' WHERE id = ?", [id]);
    } catch (err) {
        console.error("Error hiding technician data for declined invoice:", err);
    }
}

// Automatically restore technician data (installation projects) when an invoice is reactivated
async function handleReactivateTechnicianData(invoiceId) {
    try {
        const [invRows] = await pool.query(
            "SELECT id, invoice_number FROM `portal_invoices` WHERE id = ?",
            [invoiceId]
        );
        if (invRows.length === 0) return;
        const { id, invoice_number } = invRows[0];

        // Unarchive installation projects so they reappear on the technician page
        await pool.query(
            "UPDATE `installation_projects` SET is_archived = 0 WHERE portal_invoice_id = ? OR assignment_id IN (?, ?)",
            [id, invoice_number, id]
        );
    } catch (err) {
        console.error("Error restoring technician data for reactivated invoice:", err);
    }
}

// ─── UPDATE DOCUMENT STATUS ───────────────────────────────────────────────────
router.post('/:id/status', verifyToken, blockCoordinator, async (req, res) => {
    try {
        const { id } = req.params;
        const { status } = req.body;
        const validStatuses = ['draft', 'sent', 'viewed', 'accepted', 'rejected', 'declined', 'expired', 'converted', 'cancelled', 'active', 'paid', 'partially_paid'];
        if (!validStatuses.includes(status)) {
            return res.status(400).json({ message: 'Invalid status' });
        }

        let timeColumn = '';
        if (status === 'sent') timeColumn = ', sent_at = COALESCE(sent_at, CURRENT_TIMESTAMP)';
        else if (status === 'viewed') timeColumn = ', viewed_at = COALESCE(viewed_at, CURRENT_TIMESTAMP)';
        else if (status === 'accepted') timeColumn = ', accepted_at = COALESCE(accepted_at, CURRENT_TIMESTAMP)';
        else if (status === 'converted') timeColumn = ', converted_at = COALESCE(converted_at, CURRENT_TIMESTAMP)';
        else if (status === 'declined' || status === 'rejected') timeColumn = ', declined_at = COALESCE(declined_at, CURRENT_TIMESTAMP)';

        try {
            await pool.query(`UPDATE \`portal_invoices\` SET status = ? ${timeColumn} WHERE id = ?`, [status, id]);
        } catch (colErr) {
            await pool.query(`UPDATE \`portal_invoices\` SET status = ? WHERE id = ?`, [status, id]);
        }

        // Automatically manage technician project visibility based on invoice status
        if (status === 'declined' || status === 'rejected') {
            await handleDeclineTechnicianData(id);
        } else if (status === 'active' || status === 'draft' || status === 'sent' || status === 'accepted') {
            await handleReactivateTechnicianData(id);
        }

        await logActivity(req.user?.id, req.user?.email, 'invoice_status_changed', { invoiceId: id, newStatus: status }, req.ip);
        res.json({ message: 'Status updated successfully', status });
    } catch (error) {
        console.error('Error updating status:', error);
        res.status(500).json({ message: 'Failed to update status' });
    }
});

// ─── DECLINE INVOICE / PROFORMA ───────────────────────────────────────────────
router.post('/:id/decline', verifyToken, blockCoordinator, async (req, res) => {
    try {
        const { id } = req.params;
        const { reason, notes } = req.body;

        const declineReasonStr = reason ? `${reason}${notes ? `: ${notes}` : ''}` : (notes || 'No reason provided');

        try {
            await pool.query(
                `UPDATE \`portal_invoices\` 
                 SET status = 'declined', 
                     declined_at = CURRENT_TIMESTAMP,
                     decline_reason = ? 
                 WHERE id = ?`,
                [declineReasonStr, id]
            );
        } catch (colErr) {
            // Fallback if declined_at or decline_reason columns don't exist yet
            await pool.query(`UPDATE \`portal_invoices\` SET status = 'declined' WHERE id = ?`, [id]);
        }

        // Automatically hide technician data for the declined invoice
        await handleDeclineTechnicianData(id);

        await logActivity(
            req.user?.id,
            req.user?.email,
            'invoice_declined',
            { invoiceId: id, newStatus: 'declined', reason: declineReasonStr },
            req.ip
        );

        res.json({ message: 'Invoice declined successfully', status: 'declined', declineReason: declineReasonStr });
    } catch (error) {
        console.error('Error declining invoice:', error);
        res.status(500).json({ message: 'Failed to decline invoice' });
    }
});

// ─── SEND INVOICE / PROFORMA VIA EMAIL ─────────────────────────────────────────
router.post('/:id/send-email', verifyToken, blockCoordinator, async (req, res) => {
    try {
        const { id } = req.params;
        const { to, from, authType, senderPassword, googleAccessToken, subject, message, markAsSent, smtpHost, smtpPort } = req.body;

        if (!to || !from) {
            return res.status(400).json({ message: 'Recipient email and sender email are required.' });
        }

        const [rows] = await pool.query("SELECT * FROM `portal_invoices` WHERE id = ?", [id]);
        if (rows.length === 0) {
            return res.status(404).json({ message: 'Document not found' });
        }
        const invoice = rows[0];

        const nodemailer = require('nodemailer');
        let transporter;

        if (authType === 'google' && googleAccessToken) {
            // Authentic Email Dispatch using Google OAuth2 Access Token
            transporter = nodemailer.createTransport({
                service: 'gmail',
                auth: {
                    type: 'OAuth2',
                    user: from,
                    accessToken: googleAccessToken
                }
            });
        } else if (senderPassword) {
            // Password / App Password / Custom SMTP
            const domain = from.split('@')[1]?.toLowerCase() || '';
            let transporterConfig;
            if (smtpHost) {
                transporterConfig = {
                    host: smtpHost,
                    port: parseInt(smtpPort || '587'),
                    secure: parseInt(smtpPort) === 465,
                    auth: { user: from, pass: senderPassword }
                };
            } else if (domain.includes('gmail')) {
                transporterConfig = {
                    host: 'smtp.gmail.com',
                    port: 465,
                    secure: true,
                    auth: { user: from, pass: senderPassword }
                };
            } else if (domain.includes('outlook') || domain.includes('hotmail') || domain.includes('live') || domain.includes('office365')) {
                transporterConfig = {
                    host: 'smtp.office365.com',
                    port: 587,
                    secure: false,
                    auth: { user: from, pass: senderPassword },
                    tls: { ciphers: 'SSLv3' }
                };
            } else if (domain.includes('yahoo')) {
                transporterConfig = {
                    host: 'smtp.mail.yahoo.com',
                    port: 465,
                    secure: true,
                    auth: { user: from, pass: senderPassword }
                };
            } else {
                transporterConfig = {
                    host: process.env.SMTP_HOST || 'smtp.gmail.com',
                    port: parseInt(process.env.SMTP_PORT || '587'),
                    secure: process.env.SMTP_SECURE === 'true',
                    auth: { user: from, pass: senderPassword }
                };
            }

            transporter = nodemailer.createTransport(transporterConfig);

            try {
                await transporter.verify();
            } catch (authErr) {
                console.error('SMTP authentication error:', authErr);
                return res.status(401).json({
                    message: `Authentication failed for ${from}. Please check your App Password or SMTP credentials. (${authErr.message || 'Invalid credentials'})`
                });
            }
        } else {
            return res.status(400).json({ message: 'Authentication required. Please sign in with Google or provide your App Password.' });
        }

        const docTitle = invoice.document_type === 'proforma' ? 'Proforma Invoice / Proposal' : 'Tax Invoice';
        const docNum = invoice.invoice_number;

        let pdfUrl = invoice.doc_url;
        // The emailed link points at the stored file, so bring its payment details up to date first
        if (pdfUrl && pdfUrl.startsWith('gs://')) {
            try {
                if (await isStoredPdfStale(id, pdfUrl)) await regenerateSingleInvoicePDF(id);
            } catch (e) {
                console.error('Failed to refresh invoice PDF before email:', e.message);
            }
        }
        if (pdfUrl && !pdfUrl.startsWith('http')) {
            try {
                const { bucket } = require('../services/gcs');
                const [signedUrl] = await bucket.file(pdfUrl).getSignedUrl({
                    version: 'v4',
                    action: 'read',
                    expires: Date.now() + 7 * 24 * 60 * 60 * 1000, // 7 days valid for link in email
                });
                pdfUrl = signedUrl;
            } catch (e) {
                console.error('Error generating signed URL for email link:', e.message);
                pdfUrl = null;
            }
        }

        const emailHtml = `
            <div style="font-family: Arial, sans-serif; color: #333; max-width: 600px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 12px; padding: 24px; background-color: #ffffff;">
                <div style="text-align: center; margin-bottom: 24px;">
                    <h2 style="color: #2563eb; margin-bottom: 4px;">Hexaennea Technology & Solutions</h2>
                    <p style="color: #6b7280; font-size: 14px; margin: 0;">${docTitle}: <strong>${docNum}</strong></p>
                </div>

                <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; margin-bottom: 20px;">
                    <p style="white-space: pre-wrap; font-size: 14px; line-height: 1.6; margin: 0; color: #1e293b;">${message || `Please find attached your ${docTitle} ${docNum}.`}</p>
                </div>

                ${pdfUrl ? `
                <div style="text-align: center; margin-top: 24px; margin-bottom: 24px;">
                    <a href="${pdfUrl}" target="_blank" style="background-color: #2563eb; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 14px; display: inline-block;">
                        📄 View & Download ${docNum} PDF
                    </a>
                </div>` : ''}

                <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 24px 0;" />
                <p style="font-size: 12px; color: #9ca3af; text-align: center; margin: 0;">
                    This email was sent securely via Hexaennea Subscription Portal on behalf of ${from}.
                </p>
            </div>
        `;

        if (authType === 'google' && googleAccessToken && !googleAccessToken.startsWith('oauth_simulated_')) {
            const rawMessage = [
                `From: "${req.user?.name || 'Sales Team'}" <${from}>`,
                `To: ${to}`,
                `Subject: ${subject || `${docTitle} ${docNum} from Hexaennea`}`,
                `Content-Type: text/html; charset=utf-8`,
                `MIME-Version: 1.0`,
                ``,
                emailHtml
            ].join('\r\n');

            const encodedMessage = Buffer.from(rawMessage)
                .toString('base64')
                .replace(/\+/g, '-')
                .replace(/\//g, '_')
                .replace(/=+$/, '');

            try {
                if (typeof fetch === 'function') {
                    const gRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
                        method: 'POST',
                        headers: {
                            'Authorization': `Bearer ${googleAccessToken}`,
                            'Content-Type': 'application/json'
                        },
                        body: JSON.stringify({ raw: encodedMessage })
                    });
                    if (!gRes.ok) {
                        const errText = await gRes.text();
                        console.error('Gmail REST API error response:', errText);
                        throw new Error(`Gmail API HTTP ${gRes.status}: ${errText}`);
                    }
                } else {
                    const axios = require('axios');
                    await axios.post(
                        'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
                        { raw: encodedMessage },
                        { headers: { Authorization: `Bearer ${googleAccessToken}` } }
                    );
                }
            } catch (gmailErr) {
                console.error('Gmail REST API error:', gmailErr.message);
                throw new Error(`Gmail sending failed: ${gmailErr.message}`);
            }
        } else if (transporter) {
            await transporter.sendMail(mailOptions);
        } else {
            return res.status(400).json({ message: 'Authentication required. Please sign in with Google or enter App Password.' });
        }

        if (markAsSent || invoice.status === 'draft') {
            await pool.query("UPDATE `portal_invoices` SET status = 'sent', sent_at = CURRENT_TIMESTAMP WHERE id = ?", [id]);
        }

        await logActivity(
            req.user?.id,
            req.user?.email,
            'invoice_email_sent',
            { invoice_id: id, invoice_number: docNum, recipient: to, sender: from },
            req.ip
        );

        res.json({
            message: `Email sent successfully from ${from} to ${to}!`,
            status: 'sent',
            sentAt: new Date().toISOString()
        });

    } catch (error) {
        console.error('Error sending invoice email:', error);
        res.status(500).json({ message: error.message || 'Failed to send email' });
    }
});

// ─── DUPLICATE PROFORMA INVOICE ───────────────────────────────────────────────
// Proforma header fields copied to the duplicate (number, status, PDF and creator are set fresh)
const DUPLICATED_INVOICE_COLUMNS = [
    'customer_id', 'client_name', 'company_name', 'total_amount', 'valid_until', 'customer_reference',
    'invoice_discount_type', 'invoice_discount_value', 'invoice_discount_amount',
    'item_discounts_total', 'gross_subtotal', 'cgst_percentage', 'sgst_percentage'
];
// Line-item columns copied as-is (same columns insertInvoiceItems writes)
const DUPLICATED_ITEM_COLUMN_NAMES = [
    'item_type', 'description', 'quantity', 'unit_price', 'total', 'validity_period', 'device_id', 'hsn_sac',
    'unit', 'catalog_price', 'discount_type', 'discount_value', 'discount_amount', 'discount_percentage',
    'net_amount', 'show_discount_on_pdf'
];
const DUPLICATED_ITEM_COLUMNS = DUPLICATED_ITEM_COLUMN_NAMES.map(c => `\`${c}\``).join(', ');

router.post('/:id/duplicate', verifyToken, blockCoordinator, async (req, res) => {
    let lockAcquired = false;
    try {
        const { id } = req.params;
        const [rows] = await pool.query("SELECT * FROM `portal_invoices` WHERE id = ?", [id]);
        if (rows.length === 0) return res.status(404).json({ message: 'Record not found' });
        const src = rows[0];

        // Same numbering as a new proforma: continue after the highest PF number already used
        // (a count-based number repeats an existing one once any proforma is deleted).
        lockAcquired = await acquireInvoiceNumberLock();
        if (!lockAcquired) return res.status(409).json({ message: 'System is currently generating another invoice. Please try again in a moment.' });
        const pfNum = await getNextInvoiceNumber('proforma');

        const newId = uuidv4();
        // terms_conditions is optional; only written when the source has custom terms (as on create)
        const columns = [...DUPLICATED_INVOICE_COLUMNS, ...(src.terms_conditions ? ['terms_conditions'] : [])];
        await pool.query(`
            INSERT INTO \`portal_invoices\` (\`id\`, \`invoice_number\`, \`status\`, \`document_type\`, \`created_by\`, ${columns.map(c => `\`${c}\``).join(', ')})
            VALUES (?, ?, 'draft', 'proforma', ?, ${columns.map(() => '?').join(', ')})
        `, [newId, pfNum, req.user?.id || null, ...columns.map(c => src[c] ?? null)]);

        const [sourceItems] = await pool.query("SELECT * FROM `portal_invoice_items` WHERE invoice_id = ?", [id]);
        if (sourceItems.some(i => i.kit_id || i.parent_item_id)) {
            // Kit parts must point at the copied kit line, so copy row by row
            await copyInvoiceItemRows(sourceItems, newId, DUPLICATED_ITEM_COLUMN_NAMES);
        } else {
            await pool.query(`
                INSERT INTO \`portal_invoice_items\` (\`id\`, \`invoice_id\`, ${DUPLICATED_ITEM_COLUMNS})
                SELECT UUID(), ?, ${DUPLICATED_ITEM_COLUMNS} FROM \`portal_invoice_items\` WHERE invoice_id = ?
            `, [newId, id]);
        }

        await releaseInvoiceNumberLock();
        lockAcquired = false;

        // The duplicate gets its own PDF with its own number (not the source's file)
        try {
            await regenerateSingleInvoicePDF(newId);
        } catch (pdfErr) {
            console.error('Duplicated proforma saved, but its PDF could not be generated:', pdfErr);
        }

        await logActivity(req.user?.id, req.user?.email, 'proforma_duplicated', { sourceId: id, newId, newInvoiceNumber: pfNum }, req.ip);
        res.status(201).json({ message: 'Proforma duplicated successfully', id: newId, invoiceNumber: pfNum });
    } catch (error) {
        console.error('Error duplicating proforma:', error);
        res.status(500).json({ message: 'Failed to duplicate proforma' });
    } finally {
        if (lockAcquired) await releaseInvoiceNumberLock();
    }
});

// ─── REGENERATE HELPER FUNCTION ──────────────────────────────────────────────
// upload=false builds the PDF in memory only without touching the stored copy.
// htmlOnly=true skips the PDF (no Puppeteer) and returns the filled invoice HTML (the View button).
async function regenerateSingleInvoicePDF(id, { upload = true, htmlOnly = false } = {}) {
    const [invoiceRows] = await pool.query("SELECT * FROM `portal_invoices` WHERE id = ?", [id]);
    if (invoiceRows.length === 0) throw new Error('Invoice not found');
    const invoice = invoiceRows[0];

    const [items] = await pool.query(`
        SELECT 
            pii.*,
            (SELECT dt.type FROM devices dt WHERE dt.id = pii.device_id) as catalog_type,
            COALESCE(d.name, sp.plan_name, pii.description) as description,
            COALESCE(d.type, CASE WHEN sp.id IS NOT NULL THEN 'Subscription' ELSE NULL END, pii.item_type) as item_type
        FROM \`portal_invoice_items\` pii
        LEFT JOIN \`devices\` d ON (
            (LOWER(pii.item_type) = 'device' OR pii.item_type IS NULL) 
            AND (pii.device_id = d.id OR (pii.device_id IS NULL AND LOWER(TRIM(pii.description)) = LOWER(TRIM(d.name))))
        )
        LEFT JOIN \`subscription_plans\` sp ON (
            (LOWER(pii.item_type) = 'subscription' OR pii.item_type IS NULL) 
            AND (pii.device_id = sp.id OR (pii.device_id IS NULL AND LOWER(TRIM(pii.description)) = LOWER(TRIM(sp.plan_name))))
        )
        WHERE pii.invoice_id = ?
    `, [id]);

    const [customerRows] = await pool.query("SELECT * FROM `hexaennea_logistics_customers` WHERE id = ?", [invoice.customer_id]);
    const cDetails = customerRows[0] || {};

    let grossItemSubtotal = 0;
    let totalItemDiscounts = 0;

    const lineItems = items.map(item => {
        const qty = parseFloat(item.quantity || 1);
        const catP = parseFloat(item.catalog_price || item.unit_price || 0);
        const unitP = parseFloat(item.unit_price || 0);
        const gross = catP * qty;

        let discVal = parseFloat(item.discount_amount || 0);
        let discPct = parseFloat(item.discount_percentage || 0);
        const discType = item.discount_type || 'percentage';

        if (discVal === 0 && parseFloat(item.discount_value) > 0) {
            if (discType === 'percentage') {
                discPct = parseFloat(item.discount_value);
                discVal = gross * (discPct / 100);
            } else {
                discVal = Math.min(gross, parseFloat(item.discount_value));
                discPct = gross > 0 ? (discVal / gross) * 100 : 0;
            }
        } else if (discVal === 0 && catP > unitP) {
            discVal = (catP - unitP) * qty;
            discPct = catP > 0 ? ((catP - unitP) / catP) * 100 : 0;
        }

        const net = item.net_amount !== undefined && item.net_amount !== null ? parseFloat(item.net_amount) : Math.max(0, gross - discVal);
        grossItemSubtotal += gross;
        totalItemDiscounts += discVal;

        return {
            type: item.item_type || 'Device',
            name: item.description || 'Item',
            description: item.description || 'Item',
            quantity: qty,
            catalogPrice: catP,
            unitPrice: catP > 0 ? catP : unitP,
            discountType: discType,
            discountValue: item.discount_value || discPct,
            discountAmount: discVal,
            discountPercentage: discPct,
            netAmount: net,
            price: net,
            totalPrice: net,
            validityPeriod: item.validity_period || '',
            hsn_sac: item.hsn_sac || null,
            unit: item.unit || 'Piece',
            showDiscountOnPdf: item.show_discount_on_pdf !== 0,
            // Kit parts are listed by category under their kit line (matched by the kit row id)
            kitKey: item.id,
            category: item.catalog_type || null,
            showSplitOnPdf: !!item.show_split_on_pdf,
            parentKey: item.parent_item_id || null
        };
    });

    const subtotalAfterItemDiscounts = Math.max(0, grossItemSubtotal - totalItemDiscounts);
    const invDiscAmt = parseFloat(invoice.invoice_discount_amount || 0);

    const calcTaxable = Math.max(0, subtotalAfterItemDiscounts - invDiscAmt);
    const taxableAmount = (invoice.taxable_amount !== null && invoice.taxable_amount !== undefined && !isNaN(parseFloat(invoice.taxable_amount)))
        ? parseFloat(invoice.taxable_amount)
        : calcTaxable;

    const { cgst: cgstPct, sgst: sgstPct } = resolveGstRates(invoice);
    const cgst = parseFloat(invoice.cgst || (taxableAmount * (cgstPct / 100)));
    const sgst = parseFloat(invoice.sgst || (taxableAmount * (sgstPct / 100)));
    const rawGrandTotal = taxableAmount + cgst + sgst;
    const roundOff = parseFloat(invoice.round_off || 0);
    const grandTotal = parseFloat(invoice.total_amount || (rawGrandTotal + roundOff));

    const clientNameVal = cDetails.Name || invoice.client_name || cDetails.Company_short_name || invoice.company_name || '';
    const companyNameVal = cDetails.Company_short_name || invoice.company_name || cDetails.Name || invoice.client_name || '';
    const customerGstVal = cDetails.gstin || invoice.company_gst_no || '';

    const data = {
        documentType: invoice.document_type || 'invoice',
        invoiceNumber: invoice.invoice_number,
        customerId: invoice.customer_id,
        clientName: clientNameVal,
        companyName: companyNameVal,
        date: invoice.created_at ? new Date(invoice.created_at).toLocaleDateString('en-GB') : new Date().toLocaleDateString('en-GB'),
        validUntil: invoice.valid_until ? new Date(invoice.valid_until).toLocaleDateString('en-GB') : null,
        customerReference: invoice.customer_reference || null,
        hexaenneaGstNo: 'ALFKDJAOFJFASFD',
        gstNo: 'ALFKDJAOFJFASFD',
        companyGstNo: customerGstVal,
        customerGstNo: customerGstVal,
        placeOfSupply: invoice.place_of_supply || '',
        address: cDetails.Address || invoice.address || '',
        phone: cDetails.mobile_number || cDetails.Contact_Number || cDetails.phone || invoice.phone || '',
        email: cDetails.email_address || cDetails.email || invoice.email || '',
        grossSubtotal: grossItemSubtotal,
        itemDiscountsTotal: totalItemDiscounts,
        invoiceDiscountType: invoice.invoice_discount_type || 'none',
        invoiceDiscountValue: parseFloat(invoice.invoice_discount_value || 0),
        invoiceDiscountAmount: invDiscAmt,
        discountValue: totalItemDiscounts + invDiscAmt,
        taxableAmount: taxableAmount.toFixed(2),
        cgstPercentage: cgstPct,
        sgstPercentage: sgstPct,
        cgstGrandTotal: cgst.toFixed(2),
        sgstGrandTotal: sgst.toFixed(2),
        grandTotal: grandTotal.toFixed(2),
        netTotal: grandTotal.toFixed(2),
        roundOff: roundOff.toFixed(2),
        paidAmount: await getPaidAmount(id),
        termsAndConditions: invoice.terms_conditions || null,
        items: lineItems
    };

    if (htmlOnly) {
        return { invoiceNumber: invoice.invoice_number, html: await renderInvoiceHTML(data) };
    }

    if (!upload) {
        const pdfData = await generateInvoicePDF(data, true);
        return { invoiceNumber: invoice.invoice_number, ...pdfData };
    }

    const pdfData = await generateInvoicePDF(data, false);
    const gcsDocUrl = pdfData.webViewLink;
    await pool.query("UPDATE `portal_invoices` SET `doc_url` = ? WHERE id = ?", [gcsDocUrl, id]);
    return { invoiceNumber: invoice.invoice_number, webViewLink: gcsDocUrl, previewUrl: gcsDocUrl, ...pdfData };
}

// ─── PDF ENDPOINT — generates the PDF on-the-fly from the invoice tables ──────
// Called by frontend with auth token (View / Download / Open in New Tab); streams PDF back to client.
// Not cached: the URL stays the same when an invoice is edited, so a cached copy would show old data.
const PDF_CACHE_CONTROL = 'private, no-store';
router.get('/:id/pdf', verifyToken, async (req, res) => {
    try {
        const { id } = req.params;

        // Built from the current invoice tables on every request; nothing is read from or written to storage
        const pdfData = await regenerateSingleInvoicePDF(id, { upload: false });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${pdfData.invoiceNumber}.pdf"`);
        res.setHeader('Cache-Control', PDF_CACHE_CONTROL);
        return res.send(pdfData.pdfBuffer);
    } catch (error) {
        console.error('Error serving invoice PDF:', error);
        res.status(500).json({ message: error.message || 'Failed to serve PDF' });
    }
});

// Invoice as HTML, filled from the current invoice tables (no PDF, nothing stored). The View
// button shows it and prints it; the browser's print dialog saves it as a PDF.
router.get('/:id/html', verifyToken, async (req, res) => {
    try {
        const { id } = req.params;
        const pdfData = await regenerateSingleInvoicePDF(id, { htmlOnly: true });
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', PDF_CACHE_CONTROL);
        return res.send(pdfData.html);
    } catch (error) {
        console.error('Error streaming invoice HTML fallback:', error);
        res.status(500).json({ message: error.message || 'Failed to stream HTML' });
    }
});

// ─── REGENERATE ALL INVOICES ────────────────────────────────────────────────
router.post('/regenerate-all', verifyToken, blockCoordinator, async (req, res) => {
    try {
        const [invoices] = await pool.query("SELECT id, invoice_number FROM `portal_invoices` WHERE status != 'cancelled'");

        const results = [];
        const errors = [];

        for (const inv of invoices) {
            try {
                const pdfData = await regenerateSingleInvoicePDF(inv.id);
                results.push({ id: inv.id, invoiceNumber: inv.invoice_number, url: pdfData.previewUrl });
            } catch (err) {
                console.error(`Failed to regenerate invoice ${inv.invoice_number} (${inv.id}):`, err.message);
                errors.push({ id: inv.id, invoiceNumber: inv.invoice_number, error: err.message });
            }
        }

        await logActivity(req.user?.id, req.user?.email, 'bulk_invoices_regenerated', { totalCount: invoices.length, successCount: results.length, errorCount: errors.length }, req.ip);

        res.json({
            message: `Successfully regenerated ${results.length} of ${invoices.length} invoices.`,
            successCount: results.length,
            errorCount: errors.length,
            results,
            errors
        });
    } catch (error) {
        console.error('Error during bulk regeneration:', error);
        res.status(500).json({ message: 'Failed to regenerate invoices' });
    }
});

// ─── REGENERATE INVOICE PDF (FOR SINGLE INVOICE) ─────────────────────────────
router.post('/:id/regenerate-pdf', verifyToken, blockCoordinator, async (req, res) => {
    try {
        const { id } = req.params;
        const pdfData = await regenerateSingleInvoicePDF(id);
        await logActivity(req.user?.id, req.user?.email, 'invoice_pdf_regenerated', { invoiceId: id, invoiceNumber: pdfData.invoiceNumber }, req.ip);
        res.json({ message: 'Invoice PDF regenerated successfully', url: pdfData.previewUrl });
    } catch (error) {
        console.error('Error regenerating PDF:', error);
        res.status(500).json({ message: error.message || 'Failed to regenerate PDF' });
    }
});

// ─── CANCEL INVOICE ──────────────────────────────────────────────────────────
router.put('/:id/cancel', verifyToken, blockCoordinator, async (req, res) => {
    try {
        const { id } = req.params;

        const [invoiceRows] = await pool.query("SELECT * FROM `portal_invoices` WHERE id = ?", [id]);
        if (invoiceRows.length === 0) {
            return res.status(404).json({ message: 'Invoice not found' });
        }
        const invoice = invoiceRows[0];

        await pool.query("UPDATE `portal_invoices` SET status = 'cancelled' WHERE id = ?", [id]);

        // Mark any received payments for this invoice as refunded
        await pool.query("UPDATE `received_payments` SET is_refunded = 1 WHERE invoice_id = ?", [id]);

        // Revert the items back to unbilled so they can be invoiced again
        await pool.query(
            "UPDATE `subscription_plan_purchases` SET invoice_status = 'unbilled', portal_invoice_id = NULL WHERE portal_invoice_id = ?",
            [id]
        );
        await pool.query(
            "UPDATE `device_purchase` SET invoice_status = 'unbilled', portal_invoice_id = NULL WHERE portal_invoice_id = ?",
            [id]
        );

        // Watermark the PDF as CANCELLED
        if (invoice.doc_url && !invoice.doc_url.startsWith('http')) {
            try {
                const { bucket } = require('../services/gcs');
                const file = bucket.file(invoice.doc_url);
                const [exists] = await file.exists();
                if (exists) {
                    const [buffer] = await file.download();
                    const { PDFDocument, rgb, degrees } = require('pdf-lib');
                    const pdfDoc = await PDFDocument.load(buffer);
                    const pages = pdfDoc.getPages();
                    for (const page of pages) {
                        const { width, height } = page.getSize();
                        page.drawText('CANCELLED', {
                            x: width / 2 - 250,
                            y: height / 2 - 100,
                            size: 100,
                            color: rgb(0.9, 0.1, 0.1),
                            opacity: 0.4,
                            rotate: degrees(45),
                        });
                    }
                    const modifiedPdfBytes = await pdfDoc.save();
                    await file.save(modifiedPdfBytes, {
                        contentType: 'application/pdf',
                        resumable: false
                    });
                }
            } catch (err) {
                console.error('Error watermarking cancelled PDF:', err);
            }
        }

        await logActivity(req.user?.id, req.user?.email, 'invoice_cancelled', { invoiceId: id, invoiceNumber: invoice.invoice_number }, req.ip);
        res.json({ message: 'Invoice cancelled successfully' });
    } catch (error) {
        console.error('Error cancelling invoice:', error);
        res.status(500).json({ message: 'Failed to cancel invoice' });
    }
});

// ─── GET ITEM OPTIONS (PLANS & DEVICE RATES) ──────────────────────────────────
router.get('/item-options', verifyToken, async (req, res) => {
    try {
        let plans, devices;
        try {
            [plans] = await pool.query("SELECT id, plan_name as name, price, validity_days, is_device_subscription, COALESCE(tax_type, 'service') as tax_type, hsn_code, COALESCE(sac_code, '9983') as sac_code, COALESCE(gst_rate, 18.00) as gst_rate, COALESCE(is_taxable, 1) as is_taxable, 'Month' as default_unit FROM `subscription_plans` WHERE is_active=1");
        } catch (planErr) {
            console.warn("Plan tax columns fallback query:", planErr.message);
            [plans] = await pool.query("SELECT id, plan_name as name, price, validity_days, is_device_subscription, 'service' as tax_type, NULL as hsn_code, '9983' as sac_code, 18.00 as gst_rate, 1 as is_taxable, 'Month' as default_unit FROM `subscription_plans` WHERE is_active=1");
        }

        try {
            [devices] = await pool.query("SELECT d.id as device_id, d.id, d.name, d.type, MAX(COALESCE(i.sell_price, 0)) as price, CAST(SUM(CASE WHEN LOWER(TRIM(COALESCE(i.status, ''))) IN ('in stock', 'in_stock', 'available') THEN 1 ELSE 0 END) AS UNSIGNED) as stock_count, COALESCE(d.tax_type, 'goods') as tax_type, d.hsn_code, d.sac_code, COALESCE(d.gst_rate, 18.00) as gst_rate, COALESCE(d.is_taxable, 1) as is_taxable, COALESCE(d.default_unit, 'Piece') as default_unit, d.is_serialized FROM `devices` d LEFT JOIN `device_inventory` i ON i.device_id = d.id GROUP BY d.id, d.name, d.type, d.tax_type, d.hsn_code, d.sac_code, d.gst_rate, d.is_taxable, d.default_unit, d.is_serialized");
        } catch (devErr) {
            console.warn("Devices tax columns fallback query:", devErr.message);
            [devices] = await pool.query("SELECT d.id as device_id, d.id, d.name, d.type, MAX(COALESCE(i.sell_price, 0)) as price, CAST(SUM(CASE WHEN LOWER(TRIM(COALESCE(i.status, ''))) IN ('in stock', 'in_stock', 'available') THEN 1 ELSE 0 END) AS UNSIGNED) as stock_count, 'goods' as tax_type, NULL as hsn_code, NULL as sac_code, 18.00 as gst_rate, 1 as is_taxable, COALESCE(d.default_unit, 'Piece') as default_unit FROM `devices` d LEFT JOIN `device_inventory` i ON i.device_id = d.id GROUP BY d.id, d.name, d.type, d.default_unit");
        }

        // Active kits for the "Kit / Package" product type (empty until the kit tables exist)
        let kits = [];
        try {
            kits = await loadKits({ activeOnly: true });
        } catch (kitErr) {
            if (kitErr.code !== 'ER_NO_SUCH_TABLE') console.warn('Kits not loaded for item options:', kitErr.message);
        }

        res.json({ plans, devices, kits });
    } catch (error) {
        console.error('Error fetching item options:', error);
        res.status(500).json({ message: 'Failed to fetch item options' });
    }
});

// ─── DEFAULT TERMS & CONDITIONS (prefills the optional terms editor) ─────────
router.get('/default-terms', verifyToken, async (req, res) => {
    try {
        res.json({ terms: await getDefaultInvoiceTerms() });
    } catch (error) {
        console.error('Error reading default terms:', error);
        res.status(500).json({ message: 'Failed to load default terms' });
    }
});

// ─── ACTIVITY HISTORY OF ONE INVOICE / PROFORMA ──────────────────────────────
// Activity log entries reference the document under different keys depending on the action
const ACTIVITY_DOC_KEYS = ['$.invoiceId', '$.invoice_id', '$.proformaId', '$.sourceId'];
router.get('/:id/activity', verifyToken, async (req, res) => {
    try {
        const { id } = req.params;
        const [rows] = await pool.query(`
            SELECT pal.id, pal.action, pal.details, pal.user_email, pu.name AS user_name, pal.created_at
            FROM \`portal_activity_logs\` pal
            LEFT JOIN \`portal_users\` pu ON pu.id = pal.user_id
            WHERE ${ACTIVITY_DOC_KEYS.map(() => 'JSON_UNQUOTE(JSON_EXTRACT(pal.details, ?)) = ?').join(' OR ')}
            ORDER BY pal.created_at DESC
            LIMIT 200
        `, ACTIVITY_DOC_KEYS.flatMap(key => [key, id]));

        res.json(rows.map(r => {
            let details = r.details;
            if (typeof details === 'string') {
                try { details = JSON.parse(details); } catch (_) { details = null; }
            }
            return { ...r, details };
        }));
    } catch (error) {
        console.error('Error fetching invoice activity:', error);
        res.status(500).json({ message: 'Failed to fetch activity history' });
    }
});

// ─── TOGGLE ORDER CONFIRMATION ───────────────────────────────────────────────
router.put('/:id/order_confirmation', verifyToken, blockCoordinator, async (req, res) => {
    try {
        const { id } = req.params;
        const { order_confirmation } = req.body;

        if (order_confirmation) {
            const [confirmItems] = await pool.query("SELECT * FROM portal_invoice_items WHERE invoice_id = ?", [id]);
            const shortages = await findStockShortages(confirmItems, { invoiceId: id });
            if (shortages.length > 0) {
                return res.status(400).json({ message: stockShortageMessage(shortages), shortages });
            }
        }

        await pool.query("UPDATE `portal_invoices` SET order_confirmation = ? WHERE id = ?", [order_confirmation ? 1 : 0, id]);
        if (order_confirmation) {
            const [invRows] = await pool.query("SELECT customer_id FROM portal_invoices WHERE id = ?", [id]);
            const [itemsRows] = await pool.query("SELECT * FROM portal_invoice_items WHERE invoice_id = ?", [id]);
            if (invRows.length > 0 && itemsRows.length > 0 && invRows[0].customer_id) {
                await syncEntitlementsFromInvoice(id, invRows[0].customer_id, itemsRows);
            }
        }
        await logActivity(req.user?.id, req.user?.email, order_confirmation ? 'invoice_order_confirmed' : 'invoice_order_unconfirmed', { invoiceId: id }, req.ip);
        res.json({ message: 'Order confirmation updated successfully' });
    } catch (error) {
        console.error('Error updating order confirmation:', error);
        res.status(500).json({ message: 'Failed to update order confirmation' });
    }
});

// When an invoice's Project Coordinator changes, its installation projects move to the new
// coordinator (the technician on each project is kept). Each moved project gets a timeline entry.
// Archived projects (is_archived = 1) are left untouched.
async function syncProjectCoordinator(invoiceId, newCoordinatorId, changedBy) {
    const [projects] = await pool.query(
        "SELECT id, status FROM installation_projects WHERE portal_invoice_id = ? AND is_archived = 0 AND (coordinator_id IS NULL OR coordinator_id <> ?)",
        [invoiceId, newCoordinatorId]
    );
    if (projects.length === 0) return 0;

    const [[coordinator]] = await pool.query("SELECT name FROM portal_users WHERE id = ?", [newCoordinatorId]);
    await pool.query(
        "UPDATE installation_projects SET coordinator_id = ? WHERE portal_invoice_id = ? AND is_archived = 0 AND (coordinator_id IS NULL OR coordinator_id <> ?)",
        [newCoordinatorId, invoiceId, newCoordinatorId]
    );
    if (changedBy) {
        const remarks = `Project Coordinator changed to ${coordinator?.name || 'new coordinator'}`;
        await Promise.all(projects.map(p => pool.query(
            "INSERT INTO installation_history (id, project_id, status, changed_by, remarks) VALUES (?, ?, ?, ?, ?)",
            [uuidv4(), p.id, p.status, changedBy, remarks]
        )));
    }
    return projects.length;
}

// ─── ASSIGN PROJECT COORDINATOR ────────────────────────────────────────────────
router.put('/:id/assign-coordinator', verifyToken, blockCoordinator, async (req, res) => {
    try {
        const { id } = req.params;
        const { assigned_coordinator_id, estimated_completion_date } = req.body;

        await pool.query(
            "UPDATE `portal_invoices` SET assigned_coordinator_id = ?, assignment_date = CURRENT_TIMESTAMP, estimated_completion_date = ? WHERE id = ?",
            [assigned_coordinator_id, estimated_completion_date || null, id]
        );
        if (assigned_coordinator_id) {
            await syncProjectCoordinator(id, assigned_coordinator_id, req.user?.id);
        }

        // Fetch invoice details for notification
        const inv = await getInvoiceLabel(id);
        if (inv && assigned_coordinator_id) await notifyNewTicket(id, inv, assigned_coordinator_id);

        await logActivity(req.user?.id, req.user?.email, 'invoice_coordinator_assigned', { invoiceId: id, assigned_coordinator_id, estimated_completion_date }, req.ip);
        res.json({ message: 'Coordinator assigned successfully' });
    } catch (error) {
        console.error('Error assigning coordinator:', error);
        res.status(500).json({ message: 'Failed to assign coordinator' });
    }
});

// ─── ASSIGN DEVELOPER ────────────────────────────────────────────────────────
router.put('/:id/assign-developer', verifyToken, blockCoordinator, async (req, res) => {
    try {
        const { id } = req.params;
        const { assigned_developer_id, estimated_completion_date } = req.body;

        await pool.query(
            "UPDATE `portal_invoices` SET assigned_developer_id = ?, developer_assignment_date = CURRENT_TIMESTAMP, developer_estimated_completion_date = ? WHERE id = ?",
            [assigned_developer_id, estimated_completion_date || null, id]
        );

        const inv = await getInvoiceLabel(id);
        if (inv) {
            const { v4: uuidv4 } = require('uuid');
            await pool.query(
                "INSERT INTO `portal_notifications` (id, title, message, type, user_id) VALUES (?, ?, ?, ?, ?)",
                [
                    uuidv4(),
                    "New Subscription Assignment",
                    `You have been assigned to subscriptions in invoice ${inv.invoice_number} for client ${inv.client_name}.`,
                    "assignment", 
                    assigned_developer_id
                ]
            );
        }

        await logActivity(req.user?.id, req.user?.email, 'invoice_developer_assigned', { invoiceId: id, assigned_developer_id, estimated_completion_date }, req.ip);
        res.json({ message: 'Developer assigned successfully' });
    } catch (error) {
        console.error('Error assigning developer:', error);
        res.status(500).json({ message: 'Failed to assign developer' });
    }
});

// ─── ASSIGN ROLES (COMBINED) ──────────────────────────────────────────────────
// Any date the browser sends, as a MySQL DATETIME (null when empty / not a date):
//  - a datetime-local value ("2026-11-27T10:00") is stored exactly as typed (as before)
//  - a saved value echoed back as ISO ("2026-11-30T12:15:00.000Z") is converted back in UTC,
//    because the DB pool reads DATETIMEs as UTC (config/db.js timezone '+00:00'), so it stays unchanged
const toSqlDateTime = (value) => {
    if (!value) return null;
    const text = String(value).trim();
    const plain = text.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2}))?$/);
    if (plain) return `${plain[1]} ${plain[2]}:${plain[3] || '00'}`;
    const d = new Date(text);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString().slice(0, 19).replace('T', ' ');
};

router.put('/:id/assign-roles', verifyToken, blockCoordinator, async (req, res) => {
    try {
        const { id } = req.params;
        const { coordinator_id, developer_id } = req.body;
        const coordinator_eta = toSqlDateTime(req.body.coordinator_eta);
        const developer_eta = toSqlDateTime(req.body.developer_eta);

        const updates = [];
        const params = [];

        // Previous coordinator, to know whether this save actually changes it
        let previousCoordinatorId = null;
        if (coordinator_id) {
            const [[current]] = await pool.query("SELECT assigned_coordinator_id FROM `portal_invoices` WHERE id = ?", [id]);
            previousCoordinatorId = current?.assigned_coordinator_id ?? null;
        }
        const coordinatorChanged = !!coordinator_id && String(previousCoordinatorId) !== String(coordinator_id);

        if (coordinator_id) {
            updates.push("assigned_coordinator_id = ?, assignment_date = CURRENT_TIMESTAMP, estimated_completion_date = ?");
            params.push(coordinator_id, coordinator_eta || null);
        }
        if (developer_id) {
            updates.push("assigned_developer_id = ?, developer_assignment_date = CURRENT_TIMESTAMP, developer_estimated_completion_date = ?");
            params.push(developer_id, developer_eta || null);
        }

        let projectsMoved = 0;
        if (updates.length > 0) {
            params.push(id);
            await pool.query(`UPDATE \`portal_invoices\` SET ${updates.join(', ')} WHERE id = ?`, params);

            // New coordinator takes over this invoice's installation projects (technicians stay as assigned)
            if (coordinatorChanged) {
                projectsMoved = await syncProjectCoordinator(id, coordinator_id, req.user?.id);
            }

            const inv = await getInvoiceLabel(id);
            if (inv) {
                const { v4: uuidv4 } = require('uuid');
                // Tell the previous coordinator (not on a first assignment)
                if (coordinatorChanged && previousCoordinatorId) {
                    await pool.query(
                        "INSERT INTO `portal_notifications` (id, title, message, type, user_id) VALUES (?, ?, ?, ?, ?)",
                        [uuidv4(), "Project Reassigned", `Invoice ${inv.invoice_number} for client ${inv.client_name} has been assigned to another Project Coordinator.`, "assignment", previousCoordinatorId]
                    );
                }
                // Not again when the same coordinator is saved again (e.g. only the date changed)
                if (coordinatorChanged) await notifyNewTicket(id, inv, coordinator_id);
                if (developer_id) {
                    await pool.query(
                        "INSERT INTO `portal_notifications` (id, title, message, type, user_id) VALUES (?, ?, ?, ?, ?)",
                        [uuidv4(), "New Subscription Assignment", `You have been assigned to subscriptions in invoice ${inv.invoice_number} for client ${inv.client_name}.`, "assignment", developer_id]
                    );
                }
            }
        }

        await logActivity(req.user?.id, req.user?.email, 'invoice_roles_assigned', {
            invoiceId: id, coordinator_id, developer_id,
            ...(coordinatorChanged ? { previousCoordinatorId, projectsMoved } : {})
        }, req.ip);
        res.json({ message: 'Roles assigned successfully' });
    } catch (error) {
        console.error('Error assigning roles:', error);
        res.status(500).json({ message: 'Failed to assign roles' });
    }
});

// ─── GET PENDING ASSIGNMENTS ──────────────────────────────────────────────────
// SIM line by catalog / item type first (a SIM model like "Testsms" has no "sim" in its name), name as fallback
const PENDING_SIM_LINE = `(
    LOWER(COALESCE(d.type, '')) = 'sim' OR
    LOWER(COALESCE(pii.item_type, '')) = 'sim' OR
    LOWER(COALESCE(d.name, pii.description)) LIKE '%sim%'
)`;

// Invoices with devices or service work that has no ticket yet (a coordinator: only their own)
async function getPendingAssignments(user) {
        let query = `
            SELECT 
                pi.id, pi.invoice_number, pi.customer_id, ${CUSTOMER_NAME_COLUMNS},
                pi.total_amount, pi.created_at, pi.estimated_completion_date,
                cust.Address as customer_address, cust.mobile_number as customer_phone, cust.email_address as customer_email,
                pi.customer_reference,
                (
                    SELECT GROUP_CONCAT(DISTINCT COALESCE(d.name, pii.description) ORDER BY 1 SEPARATOR ', ')
                    FROM portal_invoice_items pii
                    LEFT JOIN devices d ON (pii.device_id = d.id OR (pii.device_id IS NULL AND LOWER(TRIM(pii.description)) = LOWER(TRIM(d.name))))
                    WHERE pii.invoice_id = pi.id
                      AND (LOWER(pii.item_type) IN ('device', 'sim', 'hardware') OR LOWER(d.type) IN ('camera', 'tracker', 'sim', 'controller', 'sensor', 'device', 'hardware'))
                ) as device_names,
                pi.status, pi.order_confirmation,
                pu.name as assigned_coordinator_name,
                (
                    SELECT GREATEST(
                        COALESCE(SUM(CASE WHEN ${PENDING_SIM_LINE} THEN 0 ELSE pii.quantity END), 0),
                        COALESCE(SUM(CASE WHEN ${PENDING_SIM_LINE} THEN pii.quantity ELSE 0 END), 0)
                    )
                    FROM portal_invoice_items pii 
                    LEFT JOIN devices d ON (pii.device_id = d.id OR (pii.device_id IS NULL AND LOWER(TRIM(pii.description)) = LOWER(TRIM(d.name)))) 
                    WHERE pii.invoice_id = pi.id 
                      AND (LOWER(pii.item_type) IN ('device', 'sim', 'hardware') OR LOWER(d.type) IN ('camera', 'tracker', 'sim', 'controller', 'sensor', 'device', 'hardware'))
                ) as total_devices,
                (SELECT COUNT(*) FROM device_purchase WHERE portal_invoice_id = pi.id) as assigned_devices,
                pi.coordinator_status,
                (SELECT GROUP_CONCAT(CONCAT(sv.description, ' (', sv.quantity, ')') ORDER BY sv.description SEPARATOR ', ')
                   FROM portal_invoice_items sv
                  WHERE sv.invoice_id = pi.id AND LOWER(sv.item_type) = 'service') as service_items,
                (SELECT COALESCE(SUM(sv.quantity), 0)
                   FROM portal_invoice_items sv
                  WHERE sv.invoice_id = pi.id AND LOWER(sv.item_type) = 'service') as service_devices
            FROM \`portal_invoices\` pi
            ${CUSTOMER_JOIN}
            LEFT JOIN \`portal_users\` pu ON pi.assigned_coordinator_id = pu.id
            WHERE (pi.order_confirmation = 1 OR pi.assigned_coordinator_id IS NOT NULL OR pi.status IN ('active', 'paid', 'partially_paid', 'assigned', 'in_progress'))
              AND pi.status NOT IN ('cancelled', 'converted', 'declined', 'rejected')
        `;
        let params = [];

        // If user is a Project Coordinator, only show their assignments
        if (user.role === 'Project Coordinator') {
            query += " AND pi.assigned_coordinator_id = ?";
            params.push(user.id);
        }

        query += " ORDER BY pi.assignment_date DESC, pi.created_at DESC";
        let [rows] = await pool.query(query, params);

        // Keep invoices that still have devices to assign, or service work the coordinator
        // has not marked completed (services show even with a device count of 0)
        rows = rows.filter(row => {
            const invStatus = String(row.status || '').toLowerCase();
            if (['declined', 'rejected', 'cancelled', 'converted'].includes(invStatus)) return false;
            const total = Number(row.total_devices) || 0;
            const assigned = Number(row.assigned_devices) || 0;
            const devicesPending = total > 0 && (total - assigned) > 0;
            // 'in_progress' = a technician project already exists; 'completed' = it was approved
            const servicePending = Boolean(row.service_items) && (row.coordinator_status || 'pending') === 'pending';
            return devicesPending || servicePending;
        });

        return rows;
}

router.get('/pending-assignments', verifyToken, async (req, res) => {
    try {
        res.json(await getPendingAssignments(req.user));
    } catch (error) {
        console.error('Error fetching pending assignments:', error);
        res.status(500).json({ message: 'Failed to fetch pending assignments' });
    }
});

// ─── SERVICE PROJECT: ASSIGN A TECHNICIAN TO AN INVOICE'S SERVICE LINES ──────
// Creates one installation project for all Service items on the invoice. Its checklist has one
// "Service: ..." item per service line (this prefix marks it as a service project, see projects.js).
// The invoice moves to coordinator_status 'in_progress'; approving the project marks it 'completed'.
router.post('/:id/service-project', verifyToken, async (req, res) => {
    const { id } = req.params;
    const { technician_id, priority, eta, remarks } = req.body;

    if (!technician_id) {
        return res.status(400).json({ message: 'Please select a technician' });
    }
    if (eta && !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(eta)) {
        return res.status(400).json({ message: 'Invalid expected date' });
    }
    if (priority && !['Low', 'Medium', 'High', 'Critical'].includes(priority)) {
        return res.status(400).json({ message: 'Invalid priority' });
    }

    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();

        const [[invoice]] = await conn.query(
            "SELECT id, invoice_number, customer_id, assigned_coordinator_id, coordinator_status, status FROM `portal_invoices` WHERE id = ? FOR UPDATE",
            [id]
        );
        if (!invoice) {
            await conn.rollback();
            return res.status(404).json({ message: 'Invoice not found' });
        }
        if (['cancelled', 'converted'].includes(invoice.status)) {
            await conn.rollback();
            return res.status(400).json({ message: 'This invoice is no longer active' });
        }
        if (isProjectCoordinator(req) && invoice.assigned_coordinator_id !== req.user.id) {
            await conn.rollback();
            return res.status(403).json({ message: 'This invoice is not assigned to you' });
        }
        if ((invoice.coordinator_status || 'pending') !== 'pending') {
            await conn.rollback();
            return res.status(400).json({ message: 'A technician is already assigned for the services on this invoice' });
        }

        const [services] = await conn.query(
            "SELECT description, quantity FROM `portal_invoice_items` WHERE invoice_id = ? AND LOWER(item_type) = 'service'",
            [id]
        );
        if (services.length === 0) {
            await conn.rollback();
            return res.status(400).json({ message: 'This invoice has no service items' });
        }

        const [[technician]] = await conn.query(
            "SELECT id, name FROM `portal_users` WHERE id = ? AND role = 'Technician' AND is_active = 1",
            [technician_id]
        );
        if (!technician) {
            await conn.rollback();
            return res.status(400).json({ message: 'Selected technician is not valid' });
        }

        const projectId = uuidv4();
        const coordinatorId = invoice.assigned_coordinator_id || req.user.id;
        // The client sends UTC 'YYYY-MM-DD HH:MM:SS' (same as the device assignment flow)
        const etaValue = eta || null;

        await conn.query(`
            INSERT INTO installation_projects
            (id, assignment_id, portal_invoice_id, customer_id, truck_id, technician_id, coordinator_id, priority, eta, remarks, status)
            VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 'Assigned')
        `, [projectId, invoice.invoice_number, invoice.id, invoice.customer_id, technician.id, coordinatorId, priority || 'Medium', etaValue, remarks || null]);

        for (const s of services) {
            const qty = Number(s.quantity) || 0;
            const itemName = `Service: ${s.description} (${qty} ${qty === 1 ? 'device' : 'devices'})`;
            await conn.query("INSERT INTO installation_checklist (id, project_id, item_name) VALUES (?, ?, ?)", [uuidv4(), projectId, itemName]);
        }

        await conn.query(
            "INSERT INTO installation_history (id, project_id, status, changed_by, remarks) VALUES (?, ?, ?, ?, ?)",
            [uuidv4(), projectId, 'Assigned', req.user.id, 'Service project created and assigned to technician']
        );

        await conn.query("UPDATE `portal_invoices` SET coordinator_status = 'in_progress' WHERE id = ?", [id]);

        await conn.query(
            "INSERT INTO `portal_notifications` (id, title, message, type, user_id) VALUES (?, ?, ?, ?, ?)",
            [uuidv4(), 'New Service Job', `You have been assigned the service work for ${invoice.invoice_number}.`, 'assignment', technician.id]
        );

        await conn.commit();
        await logActivity(req.user.id, req.user.email, 'service_project_created', {
            invoiceId: id, invoiceNumber: invoice.invoice_number, projectId, technicianId: technician.id
        }, req.ip);

        res.status(201).json({ message: `Service assigned to ${technician.name}`, projectId });
    } catch (err) {
        await conn.rollback();
        console.error('Create service project error:', err.message);
        res.status(500).json({ message: 'Failed to assign technician for the service' });
    } finally {
        conn.release();
    }
});

// ─── PROJECT COORDINATOR: CREATE PROJECT (as a confirmed, assigned proforma) ──
const requireCoordinator = (req, res, next) => (
    req.user?.role === 'Project Coordinator'
        ? next()
        : res.status(403).json({ message: 'Only Project Coordinators can create projects' })
);

// Customers with a flag for whether they have an active (non-cancelled) tax invoice
router.get('/coordinator-project/customers', verifyToken, requireCoordinator, async (req, res) => {
    try {
        const [customers] = await pool.query(`
            SELECT c.id, c.Name AS name,
                EXISTS (
                    SELECT 1 FROM \`portal_invoices\` pi
                    WHERE pi.customer_id = c.id AND COALESCE(pi.document_type, 'invoice') = 'invoice' AND pi.status != 'cancelled'
                ) AS has_active_invoice
            FROM \`hexaennea_logistics_customers\` c
            ORDER BY c.Name
        `);
        res.json(customers);
    } catch (error) {
        console.error('Error fetching coordinator project customers:', error);
        res.status(500).json({ message: 'Failed to load customers' });
    }
});

router.post('/coordinator-project', verifyToken, requireCoordinator, async (req, res) => {
    const { customer_id, eta, items } = req.body;
    // GST entered on the Create Project form; left blank it is 0% (same as the invoice form)
    const cgstPct = Number(req.body.cgst_percentage || 0);
    const sgstPct = Number(req.body.sgst_percentage || 0);
    if ([cgstPct, sgstPct].some(p => !(p >= 0 && p <= 100))) {
        return res.status(400).json({ message: 'CGST and SGST must be between 0 and 100' });
    }

    if (!customer_id) return res.status(400).json({ message: 'Customer is required' });
    if (!eta || isNaN(new Date(eta).getTime())) return res.status(400).json({ message: 'Valid estimated date and time is required' });
    if (!Array.isArray(items) || items.length === 0) return res.status(400).json({ message: 'Add at least one device' });
    const isKitItem = (i) => String(i.type || '').toLowerCase() === 'kit';
    if (items.some(i => (isKitItem(i) ? !i.kit_id : !i.device_id) || !Number.isInteger(Number(i.quantity)) || Number(i.quantity) <= 0
        || !(Number(i.unit_price || 0) >= 0) || !(Number(i.discount_value || 0) >= 0))) {
        return res.status(400).json({ message: 'Each device needs a valid quantity, rate and discount' });
    }

    let lockAcquired = false;
    const conn = await pool.getConnection();
    try {
        const deviceIds = [...new Set(items.filter(i => !isKitItem(i)).map(i => i.device_id))];
        const kitIds = [...new Set(items.filter(isKitItem).map(i => String(i.kit_id)))];
        const [[customerRows], [deviceRows], kits] = await Promise.all([
            pool.query("SELECT Name, Company_short_name FROM `hexaennea_logistics_customers` WHERE id = ?", [customer_id]),
            deviceIds.length ? pool.query("SELECT id, name FROM `devices` WHERE id IN (?)", [deviceIds]) : Promise.resolve([[]]),
            Promise.all(kitIds.map(id => loadKits({ id, activeOnly: true }).then(rows => rows[0] || null)))
        ]);
        if (customerRows.length === 0) return res.status(404).json({ message: 'Customer not found' });
        const deviceNames = new Map(deviceRows.map(d => [String(d.id), d.name]));
        if (items.some(i => !isKitItem(i) && !deviceNames.has(String(i.device_id)))) {
            return res.status(400).json({ message: 'One or more selected devices no longer exist' });
        }
        const kitsById = new Map(kits.filter(Boolean).map(k => [String(k.id), k]));
        if (items.some(i => isKitItem(i) && !(kitsById.get(String(i.kit_id))?.items || []).length)) {
            return res.status(400).json({ message: 'One or more selected kits are inactive, removed or have no items' });
        }

        // Line items in the same shape the invoice form sends, with totals worked out here.
        // A kit is one priced line (its invoice name) followed by its items at price 0, as the invoice form saves it.
        const lines = items.flatMap((item, index) => {
            const quantity = Number(item.quantity);
            const rate = Number(item.unit_price || 0);
            const gross = quantity * rate;
            const discountType = item.discount_type === 'amount' ? 'amount' : 'percentage';
            const discountValue = Number(item.discount_value || 0);
            const discountAmount = Math.min(gross, discountType === 'amount' ? discountValue : gross * Math.min(discountValue, 100) / 100);
            const priced = {
                quantity, unitPrice: rate, catalogPrice: rate, unit: item.unit || 'Piece', hsn_sac: item.hsn_sac || null,
                validityPeriod: item.validity_period || null, discountType, discountValue, discountAmount,
                discountPercentage: gross > 0 ? (discountAmount / gross) * 100 : 0, netAmount: gross - discountAmount, gross
            };
            if (!isKitItem(item)) {
                return [{ ...priced, type: item.type || 'Device', name: deviceNames.get(String(item.device_id)), device_id: item.device_id }];
            }
            const kit = kitsById.get(String(item.kit_id));
            const kitKey = `kit-${index}`;
            const parts = kit.items.map(part => ({
                type: kitPartLineType(part.type), name: part.name, device_id: part.device_id,
                quantity: quantity * (Number(part.quantity) || 1), unit: part.unit || 'Piece', hsn_sac: part.hsn_code || null,
                unitPrice: 0, catalogPrice: 0, discountType: 'percentage', discountValue: 0, discountAmount: 0,
                discountPercentage: 0, netAmount: 0, gross: 0, showDiscountOnPdf: false,
                // Same validity as the kit, so device registration can work out each item's expiry
                validityPeriod: item.validity_period || null,
                kit_id: kit.id, parentKey: kitKey
            }));
            return [{
                ...priced, type: 'Kit', name: kit.display_name, device_id: null,
                hsn_sac: item.hsn_sac || kit.hsn_code || parts.find(p => p.hsn_sac)?.hsn_sac || null,
                kit_id: kit.id, kitKey, showSplitOnPdf: false
            }, ...parts];
        });
        const grossSubtotal = lines.reduce((sum, l) => sum + l.gross, 0);
        const itemDiscounts = lines.reduce((sum, l) => sum + l.discountAmount, 0);
        // CGST/SGST rounded per amount, as the invoice form does
        const taxable = grossSubtotal - itemDiscounts;
        const cgstAmount = Math.round(taxable * cgstPct) / 100;
        const sgstAmount = Math.round(taxable * sgstPct) / 100;
        const grandTotal = Math.round((taxable + cgstAmount + sgstAmount) * 100) / 100;

        const shortages = await findStockShortages(lines);
        if (shortages.length > 0) {
            return res.status(400).json({ message: stockShortageMessage(shortages), shortages });
        }

        lockAcquired = await acquireInvoiceNumberLock();
        if (!lockAcquired) return res.status(409).json({ message: 'System is currently generating another invoice. Please try again in a moment.' });

        await conn.beginTransaction();
        const proformaId = uuidv4();
        const proformaNumber = await getNextInvoiceNumber('proforma', conn);
        const { Name, Company_short_name } = customerRows[0];

        await conn.query(`
            INSERT INTO \`portal_invoices\` (
                id, invoice_number, customer_id, client_name, company_name, total_amount, status, document_type,
                invoice_discount_type, invoice_discount_value, invoice_discount_amount, item_discounts_total, gross_subtotal,
                cgst_percentage, sgst_percentage,
                order_confirmation, assigned_coordinator_id, assignment_date, estimated_completion_date
            ) VALUES (?, ?, ?, ?, ?, ?, 'accepted', 'proforma', 'none', 0, 0, ?, ?, ?, ?, 1, ?, CURRENT_TIMESTAMP, ?)
        `, [proformaId, proformaNumber, customer_id, Name || Company_short_name || null, Company_short_name || Name || null,
            grandTotal, itemDiscounts, grossSubtotal, cgstPct, sgstPct, req.user.id, eta]);

        await insertInvoiceItems(proformaId, lines, conn);

        // Order is confirmed, so book the quota (same-named lines summed into one entitlement)
        const entitlementLines = Object.values(lines.reduce((acc, l) => {
            const key = `${l.name}|${l.unit}`;
            acc[key] = acc[key] ? { ...acc[key], quantity: acc[key].quantity + l.quantity } : { ...l };
            return acc;
        }, {}));
        await syncEntitlementsFromInvoice(proformaId, customer_id, entitlementLines, conn);

        await conn.commit();
        await releaseInvoiceNumberLock();
        lockAcquired = false;

        try {
            await regenerateSingleInvoicePDF(proformaId);
        } catch (pdfErr) {
            console.error('PDF generation for coordinator project failed:', pdfErr);
        }

        await logActivity(req.user.id, req.user.email, 'coordinator_project_created', {
            invoiceId: proformaId, invoiceNumber: proformaNumber, customerId: customer_id, devices: lines.length, eta
        }, req.ip);

        res.status(201).json({ message: `Project created as proforma ${proformaNumber}`, id: proformaId, invoice_number: proformaNumber });
    } catch (error) {
        await conn.rollback().catch(() => { });
        console.error('Error creating coordinator project:', error);
        res.status(500).json({ message: 'Failed to create project' });
    } finally {
        conn.release();
        if (lockAcquired) await releaseInvoiceNumberLock();
    }
});
// ─── GET DEVELOPER ASSIGNMENTS ────────────────────────────────────────────────
router.get('/developer-assignments', verifyToken, async (req, res) => {
    try {
        let query = `
            SELECT pi.id, pi.invoice_number, pi.customer_id, ${CUSTOMER_NAME_COLUMNS}, pi.total_amount, pi.created_at, pi.developer_estimated_completion_date, pi.developer_status, pi.developer_assignment_date,
            (SELECT COUNT(*) FROM portal_invoice_items WHERE invoice_id = pi.id AND LOWER(item_type) = 'subscription') as total_subscriptions,
            (SELECT COUNT(*) FROM portal_assignment_messages pam WHERE pam.invoice_id = pi.id AND pam.created_at > COALESCE((SELECT last_read_at FROM portal_chat_reads pcr WHERE pcr.invoice_id = pi.id AND pcr.user_id = ?), '1970-01-01')) as unread_chat_count
            FROM \`portal_invoices\` pi
            ${CUSTOMER_JOIN}
            WHERE pi.order_confirmation = 1 AND pi.status != 'cancelled' AND pi.assigned_developer_id = ?
            ORDER BY pi.developer_assignment_date DESC, pi.created_at DESC
        `;
        const [rows] = await pool.query(query, [req.user.id, req.user.id]);

        // Only subscriptions added for this invoice: another invoice's (or any active) subscription of
        // the same customer must not mark this card as done
        const detailedRows = await Promise.all(rows.map(async (row) => {
            const [purchases] = await pool.query(`
                SELECT spp.id, spp.starts_at, spp.ends_at, spp.status, sp.plan_name
                FROM \`subscription_plan_purchases\` spp
                JOIN \`subscription_plans\` sp ON spp.subscription_plan_id = sp.id
                WHERE spp.portal_invoice_id = ?
                ORDER BY spp.created_at DESC
            `, [row.id]);

            return {
                ...row,
                added_subscriptions: purchases
            };
        }));

        res.json(detailedRows);
    } catch (error) {
        console.error('Error fetching developer assignments:', error);
        res.status(500).json({ message: 'Failed to fetch developer assignments' });
    }
});

// ─── UPDATE ROLE STATUS ───────────────────────────────────────────────────────
router.put('/:id/developer-status', verifyToken, async (req, res) => {
    try {
        const { id } = req.params;
        const { status } = req.body;
        await pool.query("UPDATE `portal_invoices` SET developer_status = ? WHERE id = ?", [status, id]);
        res.json({ message: 'Status updated successfully' });
    } catch (error) {
        console.error('Error updating developer status:', error);
        res.status(500).json({ message: 'Failed to update status' });
    }
});

router.put('/:id/coordinator-status', verifyToken, async (req, res) => {
    try {
        const { id } = req.params;
        const { status } = req.body;
        if (!['pending', 'in_progress', 'completed'].includes(status)) {
            return res.status(400).json({ message: 'Invalid status' });
        }
        // A coordinator may only update invoices assigned to them
        if (req.user.role === 'Project Coordinator') {
            const [[inv]] = await pool.query("SELECT assigned_coordinator_id FROM `portal_invoices` WHERE id = ?", [id]);
            if (!inv) return res.status(404).json({ message: 'Invoice not found' });
            if (inv.assigned_coordinator_id !== req.user.id) {
                return res.status(403).json({ message: 'This invoice is not assigned to you' });
            }
        }
        await pool.query("UPDATE `portal_invoices` SET coordinator_status = ? WHERE id = ?", [status, id]);
        await logActivity(req.user?.id, req.user?.email, 'invoice_coordinator_status', { invoiceId: id, status }, req.ip);
        res.json({ message: 'Status updated successfully' });
    } catch (error) {
        console.error('Error updating coordinator status:', error);
        res.status(500).json({ message: 'Failed to update status' });
    }
});

// ─── ASSIGNMENT MESSAGES ──────────────────────────────────────────────────────
router.get('/:id/messages', verifyToken, async (req, res) => {
    try {
        const { id } = req.params;
        const query = `
            SELECT m.*, u.name as sender_name, u.role as sender_role
            FROM \`portal_assignment_messages\` m
            LEFT JOIN \`portal_users\` u ON m.sender_id = u.id
            WHERE m.invoice_id = ?
            ORDER BY m.created_at ASC
        `;
        const [rows] = await pool.query(query, [id]);

        // Mark as read for this user
        if (req.user && req.user.id) {
            await pool.query(
                "INSERT INTO `portal_chat_reads` (user_id, invoice_id, last_read_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON DUPLICATE KEY UPDATE last_read_at = CURRENT_TIMESTAMP",
                [req.user.id, id]
            );
        }

        res.json(rows);
    } catch (error) {
        console.error('Error fetching messages:', error);
        res.status(500).json({ message: 'Failed to fetch messages' });
    }
});

router.put('/:id/mark-read', verifyToken, async (req, res) => {
    try {
        const { id } = req.params;
        if (req.user && req.user.id) {
            await pool.query(
                "INSERT INTO `portal_chat_reads` (user_id, invoice_id, last_read_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON DUPLICATE KEY UPDATE last_read_at = CURRENT_TIMESTAMP",
                [req.user.id, id]
            );
        }
        res.json({ message: 'Chat marked as read' });
    } catch (error) {
        console.error('Error marking chat as read:', error);
        res.status(500).json({ message: 'Failed to mark chat as read' });
    }
});

router.post('/:id/messages', verifyToken, upload.single('attachment'), async (req, res) => {
    try {
        const { id } = req.params;
        const { message } = req.body;
        const file = req.file;
        const { v4: uuidv4 } = require('uuid');

        if (!message && !file) {
            return res.status(400).json({ message: 'Message or attachment is required' });
        }

        let attachmentUrl = null;
        let attachmentName = null;

        if (file) {
            const fileName = `chat-attachments/${uuidv4()}-${file.originalname}`;
            const gcsFile = bucket.file(fileName);
            await gcsFile.save(file.buffer, {
                contentType: file.mimetype,
                resumable: false
            });
            attachmentUrl = `https://storage.googleapis.com/${bucket.name}/${fileName}`;
            attachmentName = file.originalname;
        }

        await pool.query(
            "INSERT INTO `portal_assignment_messages` (id, invoice_id, sender_id, message, attachment_url, attachment_name) VALUES (?, ?, ?, ?, ?, ?)",
            [uuidv4(), id, req.user.id, message || '', attachmentUrl, attachmentName]
        );

        // Fetch invoice details for notifications
        const [invs] = await pool.query("SELECT invoice_number, assigned_coordinator_id, assigned_developer_id FROM `portal_invoices` WHERE id = ?", [id]);
        if (invs.length > 0) {
            const inv = invs[0];
            const senderName = req.user.name || 'Team member';
            const notificationMsg = `New message from ${senderName} regarding assignment ${inv.invoice_number}.`;

            // Notify other parties (Support would normally check manually, but we notify assigned folks)
            const recipients = [];
            if (inv.assigned_coordinator_id && inv.assigned_coordinator_id !== req.user.id) recipients.push(inv.assigned_coordinator_id);
            if (inv.assigned_developer_id && inv.assigned_developer_id !== req.user.id) recipients.push(inv.assigned_developer_id);

            for (const recipientId of recipients) {
                await pool.query(
                    "INSERT INTO \`portal_notifications\` (id, title, message, type, user_id) VALUES (?, ?, ?, ?, ?)",
                    [uuidv4(), "New Assignment Message", notificationMsg, "message", recipientId]
                );
            }
        }

        res.json({ message: 'Message sent successfully' });
    } catch (error) {
        console.error('Error sending message:', error);
        res.status(500).json({ message: 'Failed to send message' });
    }
});

// ─── GET INVOICE INSTALLATION & TECHNICIAN WORK DETAILS ───────────────────────
router.get('/:id/installation', verifyToken, async (req, res) => {
    try {
        const { id } = req.params;

        const [invs] = await pool.query(`
            SELECT pi.*, ${CUSTOMER_NAME_COLUMNS},
                   pu.name as assigned_coordinator_name,
                   pu.email as assigned_coordinator_email,
                   dev_pu.name as assigned_developer_name
            FROM \`portal_invoices\` pi
            ${CUSTOMER_JOIN}
            LEFT JOIN \`portal_users\` pu ON pi.assigned_coordinator_id = pu.id
            LEFT JOIN \`portal_users\` dev_pu ON pi.assigned_developer_id = dev_pu.id
            WHERE pi.id = ?
        `, [id]);

        if (invs.length === 0) {
            return res.status(404).json({ message: 'Invoice not found' });
        }
        const invoice = invs[0];

        const { bucket } = require('../services/gcs');
        const generateSignedUrl = async (url) => {
            if (!url) return null;
            if (url.startsWith('http') && !url.includes(`storage.googleapis.com/${bucket.name}/`)) {
                return url;
            }
            try {
                let objectPath = url;
                if (url.includes(`storage.googleapis.com/${bucket.name}/`)) {
                    objectPath = url.split(`storage.googleapis.com/${bucket.name}/`)[1];
                }
                objectPath = decodeURIComponent(objectPath);
                const [signedUrl] = await bucket.file(objectPath).getSignedUrl({
                    version: 'v4',
                    action: 'read',
                    expires: Date.now() + 24 * 60 * 60 * 1000 // 24 hours
                });
                return signedUrl;
            } catch (e) {
                console.error("Signed URL generation failed for:", url, e.message);
                return url;
            }
        };

        // Fetch purchased devices for this invoice
        const [purchasedDevices] = await pool.query(`
            SELECT dp.*, 
                   d.name as device_name,
                   d.type as device_type,
                   td.\`Truck Number\` as truck_number
            FROM \`device_purchase\` dp
            LEFT JOIN \`devices\` d ON dp.device_id = d.id
            LEFT JOIN \`truck_details\` td ON dp.truck_id = td.id
            WHERE dp.portal_invoice_id = ?
            ORDER BY dp.id DESC
        `, [id]);

        // Build valid assignment identifiers for THIS specific invoice (and its source proforma if converted)
        const validInvoiceIds = [invoice.id];
        const validAssignmentIds = [invoice.invoice_number, invoice.id];
        if (invoice.source_proforma_id) {
            validInvoiceIds.push(invoice.source_proforma_id);
            validAssignmentIds.push(invoice.source_proforma_id);
            const [pfRows] = await pool.query("SELECT invoice_number FROM portal_invoices WHERE id = ?", [invoice.source_proforma_id]);
            if (pfRows.length > 0 && pfRows[0].invoice_number) {
                validAssignmentIds.push(pfRows[0].invoice_number);
            }
        }

        // Fetch installation projects strictly assigned to this invoice and customer
        const [projects] = await pool.query(`
            SELECT p.*, 
                   t.name as technician_name,
                   t.email as technician_email,
                   co.name as coordinator_name,
                   td.\`Truck Number\` as truck_number
            FROM \`installation_projects\` p
            LEFT JOIN \`portal_users\` t ON p.technician_id = t.id
            LEFT JOIN \`portal_users\` co ON p.coordinator_id = co.id
            LEFT JOIN \`truck_details\` td ON p.truck_id = td.id
            WHERE p.customer_id = ? AND (p.portal_invoice_id IN (?) OR p.assignment_id IN (?))
              AND p.is_archived = 0
            ORDER BY p.created_at DESC
        `, [invoice.customer_id, validInvoiceIds, validAssignmentIds]);

        // Fetch devices, flow steps progress, uploaded files, and checklist per project
        const detailedProjects = await Promise.all(projects.map(async (project) => {
            const [fitDevices] = await pool.query(`
                SELECT pf.*, d.type as device_type
                FROM \`project_devices_to_fit\` pf
                LEFT JOIN \`devices\` d ON pf.device_model_id = d.id
                WHERE pf.project_id = ?
            `, [project.id]);

            const [flowProgress] = await pool.query(`
                SELECT fp.*, 
                       fs.step_name, 
                       fs.requires_file, 
                       fs.file_description, 
                       fs.is_fuel_calibration,
                       fs.step_order,
                       pdf.device_name
                FROM \`project_device_flow_progress\` fp
                JOIN \`device_model_flows\` fs ON fp.flow_step_id = fs.id
                JOIN \`project_devices_to_fit\` pdf ON fp.project_device_id = pdf.id
                WHERE pdf.project_id = ?
                ORDER BY pdf.id, fs.step_order ASC
            `, [project.id]);

            const processedFlow = await Promise.all(flowProgress.map(async (step) => ({
                ...step,
                signed_uploaded_file_url: await generateSignedUrl(step.uploaded_file_url)
            })));

            const [files] = await pool.query(`
                SELECT f.*, u.name as uploader_name
                FROM \`installation_files\` f
                LEFT JOIN \`portal_users\` u ON f.uploaded_by = u.id
                WHERE f.project_id = ?
                ORDER BY f.uploaded_at DESC
            `, [project.id]);

            const processedFiles = await Promise.all(files.map(async (f) => ({
                ...f,
                signed_file_url: await generateSignedUrl(f.file_url)
            })));

            const [checklist] = await pool.query(`
                SELECT * FROM \`installation_checklist\` WHERE project_id = ?
            `, [project.id]);

            return {
                ...project,
                devices: fitDevices,
                flow_progress: processedFlow,
                files: processedFiles,
                checklist
            };
        }));

        // Fetch configured subscription purchases for this invoice (not the customer's other invoices)
        const [subscriptionPurchases] = await pool.query(`
            SELECT spp.*, sp.plan_name, sp.validity_days, sp.is_lifetime
            FROM \`subscription_plan_purchases\` spp
            JOIN \`subscription_plans\` sp ON spp.subscription_plan_id = sp.id
            WHERE spp.portal_invoice_id = ?
            ORDER BY spp.created_at DESC
        `, [id]);

        res.json({
            invoice_id: invoice.id,
            invoice_number: invoice.invoice_number,
            assigned_coordinator_id: invoice.assigned_coordinator_id,
            assigned_coordinator_name: invoice.assigned_coordinator_name,
            assigned_coordinator_email: invoice.assigned_coordinator_email,
            assigned_developer_id: invoice.assigned_developer_id,
            assigned_developer_name: invoice.assigned_developer_name,
            coordinator_status: invoice.coordinator_status || 'pending',
            developer_status: invoice.developer_status || 'pending',
            developer_assignment_date: invoice.developer_assignment_date,
            developer_estimated_completion_date: invoice.developer_estimated_completion_date,
            purchased_devices: purchasedDevices,
            installation_projects: detailedProjects,
            subscription_purchases: subscriptionPurchases
        });
    } catch (error) {
        console.error('Error fetching invoice installation status:', error);
        res.status(500).json({ message: 'Failed to fetch installation status' });
    }
});

// ─── GET INVOICES LIST ───────────────────────────────────────────────────────
router.get('/', verifyToken, async (req, res) => {
    try {
        let query = `
            SELECT pi.*, ${CUSTOMER_NAME_COLUMNS},
                pf.invoice_number as source_proforma_number,
                -- Billing address from the customer record (same source as the invoice PDF)
                (SELECT c.Address FROM \`hexaennea_logistics_customers\` c WHERE c.id = pi.customer_id LIMIT 1) as address,
                (SELECT c.mobile_number FROM \`hexaennea_logistics_customers\` c WHERE c.id = pi.customer_id LIMIT 1) as customer_mobile,
                COALESCE(SUM(rp.amount), 0) as paid_amount,
                pu.name as assigned_coordinator_name,
                dev_pu.name as assigned_developer_name,
                cr_pu.name as created_by_name,
                cr_pu.role as created_by_role,
                (SELECT COUNT(*) FROM \`portal_invoice_items\` pii LEFT JOIN devices d ON (pii.device_id = d.id OR (pii.device_id IS NULL AND LOWER(TRIM(pii.description)) = LOWER(TRIM(d.name)))) WHERE pii.invoice_id = pi.id AND (LOWER(pii.item_type) IN ('device', 'sim', 'hardware') OR d.id IS NOT NULL OR LOWER(COALESCE(d.type, '')) IN ('camera', 'tracker', 'sim', 'controller', 'sensor', 'device', 'hardware'))) as has_device,
                (SELECT COUNT(*) FROM \`portal_invoice_items\` pii LEFT JOIN subscription_plans sp ON (pii.device_id = sp.id OR (pii.device_id IS NULL AND LOWER(TRIM(pii.description)) = LOWER(TRIM(sp.plan_name)))) WHERE pii.invoice_id = pi.id AND (LOWER(pii.item_type) = 'subscription' OR sp.id IS NOT NULL)) as has_subscription,
                (SELECT COUNT(*) FROM \`portal_assignment_messages\` pam WHERE pam.invoice_id = pi.id AND pam.created_at > COALESCE((SELECT last_read_at FROM \`portal_chat_reads\` pcr WHERE pcr.invoice_id = pi.id AND pcr.user_id = ?), '1970-01-01')) as unread_chat_count
            FROM \`portal_invoices\` pi
            ${CUSTOMER_JOIN}
            LEFT JOIN \`portal_invoices\` pf ON pi.source_proforma_id = pf.id
            LEFT JOIN \`received_payments\` rp ON pi.id = rp.invoice_id 
            LEFT JOIN \`portal_users\` pu ON pi.assigned_coordinator_id = pu.id
            LEFT JOIN \`portal_users\` dev_pu ON pi.assigned_developer_id = dev_pu.id
            LEFT JOIN \`portal_users\` cr_pu ON pi.created_by = cr_pu.id
        `;
        const docTypeFilter = req.query.document_type || req.query.doc_type;
        const whereConditions = [];
        const params = [req.user.id];

        if (req.user.role === 'Developer') {
            whereConditions.push("pi.assigned_developer_id = ?");
            params.push(req.user.id);
        } else if (req.user.role === 'Project Coordinator') {
            // Documents assigned to them, plus the proformas they created themselves
            whereConditions.push("(pi.assigned_coordinator_id = ? OR pi.created_by = ?)");
            params.push(req.user.id, req.user.id);
        }

        if (docTypeFilter === 'proforma') {
            whereConditions.push("pi.document_type = 'proforma'");
        } else if (docTypeFilter === 'invoice') {
            whereConditions.push("COALESCE(pi.document_type, 'invoice') = 'invoice'");
        }

        if (whereConditions.length > 0) {
            query += " WHERE " + whereConditions.join(" AND ");
        }

        query += " GROUP BY pi.id ORDER BY pi.created_at DESC";

        const [rows] = await pool.query(query, params);

        const { bucket } = require('../services/gcs');
        const signedRows = await Promise.all(rows.map(async (row) => {
            if (row.doc_url && !row.doc_url.startsWith('http')) {
                try {
                    const [signedUrl] = await bucket.file(row.doc_url).getSignedUrl({
                        version: 'v4',
                        action: 'read',
                        expires: Date.now() + 12 * 60 * 60 * 1000, // 12 hours
                    });
                    row.doc_url = signedUrl;
                } catch (e) {
                    console.error('Error signing URL for', row.doc_url, e.message);
                }
            }
            // Send the effective GST rates so the edit form shows what the PDF used
            const gst = resolveGstRates(row);
            row.cgst_percentage = gst.cgst;
            row.sgst_percentage = gst.sgst;
            return row;
        }));

        res.json(signedRows);
    } catch (error) {
        console.error('Error fetching invoices:', error);
        res.status(500).json({ message: 'Failed to fetch invoices' });
    }
});

// ─── HARD DELETE INVOICE (TESTING) ───────────────────────────────────────────
router.delete('/:id', verifyToken, blockCoordinator, async (req, res) => {
    try {
        const { id } = req.params;

        const [invoiceRows] = await pool.query("SELECT * FROM `portal_invoices` WHERE id = ?", [id]);
        if (invoiceRows.length === 0) {
            return res.status(404).json({ message: 'Invoice not found' });
        }
        const invoice = invoiceRows[0];

        // 1. Delete associated received payments
        await pool.query("DELETE FROM `received_payments` WHERE invoice_id = ?", [id]);

        // 2. Delete associated invoice items
        await pool.query("DELETE FROM `portal_invoice_items` WHERE invoice_id = ?", [id]);

        // 3. Delete associated subscription purchases
        await pool.query("DELETE FROM `subscription_plan_purchases` WHERE portal_invoice_id = ?", [id]);

        // 4. Delete associated device purchases
        await pool.query("DELETE FROM `device_purchase` WHERE portal_invoice_id = ?", [id]);

        // 5. Delete the invoice itself
        await pool.query("DELETE FROM `portal_invoices` WHERE id = ?", [id]);

        // 6. Delete PDF from GCS
        if (invoice.doc_url && !invoice.doc_url.startsWith('http')) {
            try {
                const { bucket } = require('../services/gcs');
                await bucket.file(invoice.doc_url).delete();
            } catch (err) {
                console.error('Error deleting PDF from GCS:', err.message);
            }
        }

        await logActivity(req.user?.id, req.user?.email, 'invoice_deleted', { invoiceId: id, invoiceNumber: invoice.invoice_number }, req.ip);
        res.json({ message: 'Invoice and all related items completely deleted' });
    } catch (error) {
        console.error('Error completely deleting invoice:', error);
        res.status(500).json({ message: 'Failed to fully delete invoice' });
    }
});

module.exports = router;
module.exports.getPendingAssignments = getPendingAssignments; // the Tickets count in the sidebar
module.exports.regenerateSingleInvoicePDF = regenerateSingleInvoicePDF;
