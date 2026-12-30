// Urgent invoices raised by an Admin. They wait in `invoice_requests` until a Super
// Admin approves; only then is the invoice saved in portal_invoices, confirmed and assigned to that admin.
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');
const { savedNames } = require('../utils/roles');
const { verifyToken, requirePermission } = require('../middleware/auth');
const { logActivity } = require('../config/helpers');
const { syncEntitlementsFromInvoice } = require('./entitlements');
const { loadKits } = require('./kits');
const {
    acquireInvoiceNumberLock, releaseInvoiceNumberLock, getNextInvoiceNumber, insertInvoiceItems,
    findStockShortages, stockShortageMessage, kitPartLineType, toSqlDateTime, regenerateSingleInvoicePDF
} = require('./invoices');

const router = express.Router();

const NO_TABLE = 'ER_NO_SUCH_TABLE';
const problem = (status, message) => Object.assign(new Error(message), { status });
const fail = (res, err, message) => {
    if (err.status) return res.status(err.status).json({ message: err.message });
    if (err.code === NO_TABLE) return res.status(503).json({ message: 'Invoice requests are not set up yet: the invoice_requests table is missing in the database.' });
    console.error(`${message}:`, err);
    return res.status(500).json({ message });
};
const requireRole = (role, message) => (req, res, next) => (req.user?.role === role ? next() : res.status(403).json({ message }));
const adminOnly = requireRole('Admin', 'Only Admins can request an invoice');
const superAdminOnly = requireRole('Super Admin', 'Only a Super Admin can approve or reject an invoice request');

const isKit = (item) => String(item?.type || '').toLowerCase() === 'kit';
const round2 = (value) => Math.round(value * 100) / 100;

async function notify(conn, userIds, title, message, link) {
    for (const userId of userIds) {
        await conn.query('INSERT INTO `portal_notifications` SET ?', [{ id: uuidv4(), title, message, type: 'invoice', user_id: userId, link }]);
    }
}

// The form's items as invoice lines, in the shape the invoice form sends them, with the totals worked out
// here. A kit is one priced line (its invoice name) followed by its items at price 0.
async function buildLines(items) {
    if (!Array.isArray(items) || items.length === 0) throw problem(400, 'Add at least one device');
    if (items.some(i => (isKit(i) ? !i.kit_id : !i.device_id) || !Number.isInteger(Number(i.quantity)) || Number(i.quantity) <= 0
        || !(Number(i.unit_price || 0) >= 0) || !(Number(i.discount_value || 0) >= 0))) {
        throw problem(400, 'Each device needs a valid quantity, rate and discount');
    }
    const deviceIds = [...new Set(items.filter(i => !isKit(i)).map(i => i.device_id))];
    const kitIds = [...new Set(items.filter(isKit).map(i => String(i.kit_id)))];
    const [[deviceRows], kits] = await Promise.all([
        deviceIds.length ? pool.query('SELECT id, name FROM `devices` WHERE id IN (?)', [deviceIds]) : Promise.resolve([[]]),
        Promise.all(kitIds.map(id => loadKits({ id, activeOnly: true }).then(rows => rows[0] || null)))
    ]);
    const deviceNames = new Map(deviceRows.map(d => [String(d.id), d.name]));
    if (items.some(i => !isKit(i) && !deviceNames.has(String(i.device_id)))) throw problem(400, 'One or more selected devices no longer exist');
    const kitsById = new Map(kits.filter(Boolean).map(k => [String(k.id), k]));
    if (items.some(i => isKit(i) && !(kitsById.get(String(i.kit_id))?.items || []).length)) {
        throw problem(400, 'One or more selected kits are inactive, removed or have no items');
    }

    return items.flatMap((item, index) => {
        const quantity = Number(item.quantity);
        const rate = Number(item.unit_price || 0);
        const gross = quantity * rate;
        const discountType = item.discount_type === 'amount' ? 'amount' : 'percentage';
        const discountValue = Number(item.discount_value || 0);
        const discountAmount = Math.min(gross, discountType === 'amount' ? discountValue : gross * Math.min(discountValue, 100) / 100);
        const priced = {
            quantity, unitPrice: rate, catalogPrice: rate, unit: item.unit || 'Piece', hsn_sac: item.hsn_sac || null,
            // The invoice form calls an amount discount "fixed"
            validityPeriod: item.validity_period || null, discountType: discountType === 'amount' ? 'fixed' : 'percentage', discountValue, discountAmount,
            discountPercentage: gross > 0 ? (discountAmount / gross) * 100 : 0, netAmount: gross - discountAmount, gross
        };
        if (!isKit(item)) {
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
}

// ─── CUSTOMERS FOR THE FORM ──────────────────────────────────────────────────
router.get('/customers', verifyToken, adminOnly, async (req, res) => {
    try {
        const [customers] = await pool.query('SELECT id, Name AS name FROM `hexaennea_logistics_customers` ORDER BY Name');
        res.json(customers);
    } catch (err) {
        fail(res, err, 'Failed to load customers');
    }
});

// ─── LIST ────────────────────────────────────────────────────────────────────
// Super Admins see every request, an admin sees their own
router.get('/', verifyToken, async (req, res) => {
    const own = req.user.role === 'Admin';
    if (!own && req.user.role !== 'Super Admin') return res.status(403).json({ message: 'You cannot see invoice requests' });
    try {
        const [rows] = await pool.query(`
            SELECT r.id, r.customer_id, r.items, r.gross_subtotal, r.item_discounts_total, r.cgst_percentage, r.sgst_percentage,
                   r.total_amount, r.note, r.status, r.reject_reason, r.invoice_id, r.created_at, r.reviewed_at,
                   DATE_FORMAT(r.estimated_completion_date, '%Y-%m-%dT%H:%i') AS eta,
                   c.Name AS customer_name, c.mobile_number AS customer_phone, c.Address AS customer_address,
                   u.name AS requested_by_name, u.email AS requested_by_email, rv.name AS reviewed_by_name, pi.invoice_number
            FROM invoice_requests r
            LEFT JOIN hexaennea_logistics_customers c ON c.id = r.customer_id
            LEFT JOIN portal_users u ON u.id = r.requested_by
            LEFT JOIN portal_users rv ON rv.id = r.reviewed_by
            LEFT JOIN portal_invoices pi ON pi.id = r.invoice_id
            ${own ? 'WHERE r.requested_by = ?' : ''}
            ORDER BY (r.status = 'pending') DESC, r.created_at DESC
        `, own ? [req.user.id] : []);
        res.json(rows.map(row => ({ ...row, items: typeof row.items === 'string' ? JSON.parse(row.items) : row.items })));
    } catch (err) {
        if (err.code === NO_TABLE && own) return res.json([]); // the Tickets page works without it
        fail(res, err, 'Failed to load the invoice requests');
    }
});

// ─── CREATE (ADMIN) ──────────────────────────────────────────────────────────
router.post('/', verifyToken, adminOnly, requirePermission('invoices.create'), async (req, res) => {
    let conn;
    try {
        const { customer_id, items } = req.body;
        const note = String(req.body.note || '').trim();
        const eta = toSqlDateTime(req.body.eta);
        const rates = [req.body.cgst_percentage, req.body.sgst_percentage].map(v => Number(v || 0));
        if (!customer_id) throw problem(400, 'Customer is required');
        if (!eta) throw problem(400, 'Valid estimated date and time is required');
        if (rates.some(p => !(p >= 0 && p <= 100))) throw problem(400, 'CGST and SGST must be between 0 and 100');
        if (note.length > 500) throw problem(400, 'The reason must not exceed 500 characters');

        const [[customer]] = await pool.query('SELECT Name AS name FROM `hexaennea_logistics_customers` WHERE id = ?', [customer_id]);
        if (!customer) throw problem(404, 'Customer not found');
        const lines = await buildLines(items);
        const shortages = await findStockShortages(lines);
        if (shortages.length > 0) throw problem(400, stockShortageMessage(shortages));

        const gross = lines.reduce((sum, l) => sum + l.gross, 0);
        const discounts = lines.reduce((sum, l) => sum + l.discountAmount, 0);
        const taxable = gross - discounts;
        // CGST/SGST rounded per amount, as the invoice form does
        const total = round2(taxable + rates.reduce((sum, rate) => sum + Math.round(taxable * rate) / 100, 0));

        conn = await pool.getConnection();
        await conn.beginTransaction();
        const id = uuidv4();
        await conn.query('INSERT INTO invoice_requests SET ?', [{
            id, customer_id, items: JSON.stringify(lines), gross_subtotal: round2(gross), item_discounts_total: round2(discounts),
            cgst_percentage: rates[0], sgst_percentage: rates[1], total_amount: total, estimated_completion_date: eta,
            note: note || null, status: 'pending', requested_by: req.user.id, created_at: new Date()
        }]);
        const [superAdmins] = await conn.query("SELECT id FROM portal_users WHERE role = 'Super Admin' AND is_active = 1");
        await notify(conn, superAdmins.map(u => u.id), 'Invoice Approval Needed',
            `${req.user.name || req.user.email} created an urgent invoice for ${customer.name}. Approve or reject it.`, `/invoice-requests?request=${id}`);
        await conn.commit();

        await logActivity(req.user.id, req.user.email, 'invoice_request_created', { requestId: id, customerId: customer_id, grandTotal: total }, req.ip);
        res.status(201).json({ message: 'Sent to the Super Admin for approval', id });
    } catch (err) {
        await conn?.rollback().catch(() => { });
        fail(res, err, 'Failed to send the invoice for approval');
    } finally {
        conn?.release();
    }
});

// The request, kept for this transaction so two Super Admins cannot both decide it
async function lockPending(conn, id) {
    const [[request]] = await conn.query(
        "SELECT r.*, DATE_FORMAT(r.estimated_completion_date, '%Y-%m-%d %H:%i:%s') AS eta FROM invoice_requests r WHERE r.id = ? FOR UPDATE", [id]
    );
    if (!request) throw problem(404, 'Invoice request not found');
    if (request.status !== 'pending') throw problem(409, `This request is already ${request.status}`);
    return request;
}

// ─── APPROVE (SUPER ADMIN): SAVES THE INVOICE ────────────────────────────────
router.post('/:id/approve', verifyToken, superAdminOnly, async (req, res) => {
    let conn;
    let locked = false;
    try {
        locked = await acquireInvoiceNumberLock();
        if (!locked) throw problem(409, 'System is currently generating another invoice. Please try again in a moment.');
        conn = await pool.getConnection();
        await conn.beginTransaction();
        const request = await lockPending(conn, req.params.id);
        const lines = typeof request.items === 'string' ? JSON.parse(request.items) : request.items;

        const [[customer]] = await conn.query('SELECT Name, Company_short_name FROM `hexaennea_logistics_customers` WHERE id = ?', [request.customer_id]);
        if (!customer) throw problem(404, 'The customer no longer exists');
        const [[admin]] = await conn.query("SELECT id FROM portal_users WHERE id = ? AND role IN (?) AND is_active = 1", [request.requested_by, savedNames('Admin')]);
        if (!admin) throw problem(409, 'The admin who created this is no longer active. Reject it and create the invoice yourself.');
        const shortages = await findStockShortages(lines, { db: conn });
        if (shortages.length > 0) throw problem(400, stockShortageMessage(shortages));

        const invoiceId = uuidv4();
        const invoiceNumber = await getNextInvoiceNumber('invoice', conn);
        await conn.query(`
            INSERT INTO \`portal_invoices\` (
                id, invoice_number, customer_id, client_name, company_name, total_amount, status, document_type,
                invoice_discount_type, invoice_discount_value, invoice_discount_amount, item_discounts_total, gross_subtotal,
                cgst_percentage, sgst_percentage, created_by,
                order_confirmation, assigned_coordinator_id, assignment_date, estimated_completion_date
            ) VALUES (?, ?, ?, ?, ?, ?, 'active', 'invoice', 'none', 0, 0, ?, ?, ?, ?, ?, 1, ?, CURRENT_TIMESTAMP, ?)
        `, [invoiceId, invoiceNumber, request.customer_id, customer.Name || customer.Company_short_name || null, customer.Company_short_name || customer.Name || null,
            request.total_amount, request.item_discounts_total, request.gross_subtotal, request.cgst_percentage, request.sgst_percentage,
            request.requested_by, request.requested_by, request.eta]);
        await insertInvoiceItems(invoiceId, lines, conn);

        // The order is confirmed, so book the quota (same-named lines summed into one entitlement)
        const quota = new Map();
        for (const line of lines) {
            const key = `${line.name}|${line.unit}`;
            quota.set(key, { ...line, quantity: line.quantity + (quota.get(key)?.quantity || 0) });
        }
        await syncEntitlementsFromInvoice(invoiceId, request.customer_id, [...quota.values()], conn);

        await conn.query("UPDATE invoice_requests SET status = 'approved', reviewed_by = ?, reviewed_at = ?, invoice_id = ? WHERE id = ?",
            [req.user.id, new Date(), invoiceId, request.id]);
        await notify(conn, [request.requested_by], 'Invoice Approved',
            `Your urgent invoice for ${customer.Name} is approved as ${invoiceNumber}. Add a technician in Tickets.`, `/projects?invoice=${invoiceId}`);
        await conn.commit();
        await releaseInvoiceNumberLock();
        locked = false;

        try {
            await regenerateSingleInvoicePDF(invoiceId);
        } catch (pdfErr) {
            console.error('PDF of the approved invoice failed (it is made again when opened):', pdfErr.message);
        }
        await logActivity(req.user.id, req.user.email, 'invoice_created', {
            invoiceId, invoiceNumber, customerId: request.customer_id, docType: 'invoice', grandTotal: request.total_amount, requestId: request.id, requestedBy: request.requested_by
        }, req.ip);
        res.status(201).json({ message: `Approved as ${invoiceNumber}`, invoice: { id: invoiceId, invoice_number: invoiceNumber } });
    } catch (err) {
        await conn?.rollback().catch(() => { });
        fail(res, err, 'Failed to approve the invoice');
    } finally {
        conn?.release();
        if (locked) await releaseInvoiceNumberLock();
    }
});

// ─── REJECT (SUPER ADMIN) ────────────────────────────────────────────────────
router.post('/:id/reject', verifyToken, superAdminOnly, async (req, res) => {
    let conn;
    try {
        const reason = String(req.body.reason || '').trim();
        if (!reason) throw problem(400, 'Give the reason for rejecting');
        if (reason.length > 500) throw problem(400, 'The reason must not exceed 500 characters');
        conn = await pool.getConnection();
        await conn.beginTransaction();
        const request = await lockPending(conn, req.params.id);
        const [[customer]] = await conn.query('SELECT Name AS name FROM `hexaennea_logistics_customers` WHERE id = ?', [request.customer_id]);
        await conn.query("UPDATE invoice_requests SET status = 'rejected', reviewed_by = ?, reviewed_at = ?, reject_reason = ? WHERE id = ?",
            [req.user.id, new Date(), reason, request.id]);
        await notify(conn, [request.requested_by], 'Invoice Rejected',
            `Your urgent invoice for ${customer?.name || 'the customer'} was rejected: ${reason}`, `/projects?request=${request.id}`);
        await conn.commit();
        await logActivity(req.user.id, req.user.email, 'invoice_request_rejected', { requestId: request.id, reason }, req.ip);
        res.json({ message: 'Invoice rejected' });
    } catch (err) {
        await conn?.rollback().catch(() => { });
        fail(res, err, 'Failed to reject the invoice');
    } finally {
        conn?.release();
    }
});

module.exports = router;
