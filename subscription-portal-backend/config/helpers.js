const { v4: uuidv4 } = require('uuid');
const pool = require('./db');

/**
 * Log a user action into the database
 */
async function logActivity(userId, email, action, details = null, ipAddress = null) {
    const id = uuidv4();
    try {
        const detailsString = details ? JSON.stringify(details) : null;
        await pool.query(
            `INSERT INTO \`portal_activity_logs\` (\`id\`, \`user_id\`, \`user_email\`, \`action\`, \`details\`, \`ip_address\`)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [id, userId, email, action, detailsString, ipAddress]
        );
    } catch (err) {
        console.error("Failed to log activity to database:", err.message);
    }
}

/**
 * Create a portal notification alert
 */
async function createNotification(title, message, type, customerId = null) {
    const id = uuidv4();
    try {
        await pool.query(
            `INSERT INTO \`portal_notifications\` (\`id\`, \`title\`, \`message\`, \`type\`, \`customer_id\`, \`is_read\`)
             VALUES (?, ?, ?, ?, ?, 0)`,
            [id, title, message, type, customerId]
        );
    } catch (err) {
        console.error("Failed to create notification in database:", err.message);
    }
}

/**
 * CGST/SGST rates of a saved invoice row.
 * Invoices saved before the rates were stored (NULL) get them worked out from the stored
 * total vs. taxable amount (total = taxable + CGST + SGST), so a 0% invoice stays 0%.
 * Falls back to 9% only when the stored amounts are missing.
 */
function resolveGstRates(invoice) {
    if (invoice.cgst_percentage != null && invoice.sgst_percentage != null) {
        return { cgst: parseFloat(invoice.cgst_percentage), sgst: parseFloat(invoice.sgst_percentage) };
    }
    const gross = parseFloat(invoice.gross_subtotal);
    const total = parseFloat(invoice.total_amount);
    if (!(gross > 0) || isNaN(total)) return { cgst: 9, sgst: 9 };

    const taxable = gross - parseFloat(invoice.item_discounts_total || 0) - parseFloat(invoice.invoice_discount_amount || 0);
    if (!(taxable > 0)) return { cgst: 0, sgst: 0 };

    const combined = Math.min(100, Math.max(0, ((total - taxable) / taxable) * 100));
    const half = Math.round(combined * 5) / 10; // each half, rounded to 0.1%
    return { cgst: half, sgst: half };
}

/**
 * Whether a login email (subscription `User` or `Device_App_Login`) is unavailable for a customer.
 * Taken when the customer already has a login with it. A login of another customer blocks it too,
 * except when it is this customer's own onboarding email, which the customer may always use.
 * `exclude` = { column, value } skips the row being edited.
 */
async function isLoginEmailTaken(db, { table, emailColumn, email, customerId, exclude = null }) {
    const params = [email];
    let sql = `SELECT Customer_ID FROM \`${table}\` WHERE ${emailColumn} = ?`;
    if (exclude) {
        sql += ` AND ${exclude.column} != ?`;
        params.push(exclude.value);
    }
    const [rows] = await db.query(sql, params);
    if (rows.length === 0) return false;
    if (rows.some(r => String(r.Customer_ID) === String(customerId))) return true;

    const [own] = await db.query(
        'SELECT 1 FROM `hexaennea_logistics_customers` WHERE id = ? AND LOWER(email_address) = LOWER(?) LIMIT 1',
        [customerId, String(email).trim()]
    );
    return own.length === 0;
}

/**
 * Record an entry into `device_inventory_history`
 * Automatically resolves device_id and customer_id from device_inventory if not supplied.
 */
async function recordInventoryHistory(db, {
    device_id = null,
    inventory_id = null,
    customer_id = null,
    created_by = null,
    status,
    remarks = null,
    replaced_inventory_id = null
}) {
    const id = uuidv4();
    const client = db || pool;
    try {
        let resolvedDeviceId = device_id;
        let resolvedCustomerId = customer_id;
        if (inventory_id && (!resolvedDeviceId || !resolvedCustomerId)) {
            const [invRows] = await client.query(
                "SELECT device_id, customer_id FROM device_inventory WHERE id = ? LIMIT 1",
                [inventory_id]
            );
            if (invRows.length > 0) {
                if (!resolvedDeviceId) resolvedDeviceId = invRows[0].device_id;
                if (!resolvedCustomerId) resolvedCustomerId = invRows[0].customer_id;
            }
        }

        await client.query(`
            INSERT INTO device_inventory_history (
                id, device_id, inventory_id, customer_id, created_at, created_by, status, remarks, replaced_inventory_id
            ) VALUES (?, ?, ?, ?, NOW(), ?, ?, ?, ?)
        `, [
            id,
            resolvedDeviceId || null,
            inventory_id || null,
            resolvedCustomerId || null,
            created_by || null,
            status,
            remarks || null,
            replaced_inventory_id || null
        ]);
        return id;
    } catch (err) {
        console.error("Failed to record inventory history:", err.message);
    }
}

/**
 * The subscription plans billed on an invoice (its Subscription lines), matched by plan id,
 * or by plan name for older lines saved without one
 */
async function getInvoiceSubscriptionPlans(invoiceId, db = pool) {
    const [plans] = await db.query(`
        SELECT DISTINCT sp.id, sp.plan_name, sp.price, sp.validity_days, sp.is_lifetime
        FROM \`portal_invoice_items\` pii
        JOIN \`subscription_plans\` sp ON (
            pii.device_id = sp.id
            OR (pii.device_id IS NULL AND LOWER(TRIM(pii.description)) = LOWER(TRIM(sp.plan_name)))
        )
        WHERE pii.invoice_id = ? AND LOWER(pii.item_type) = 'subscription'
        ORDER BY sp.plan_name
    `, [invoiceId]);
    return plans;
}

/**
 * True when the user is the Developer assigned to the invoice (Developer Board work)
 */
async function isAssignedDeveloper(user, invoiceId, db = pool) {
    if (!user?.id || !invoiceId) return false;
    const [[invoice]] = await db.query("SELECT assigned_developer_id FROM `portal_invoices` WHERE id = ?", [invoiceId]);
    return !!invoice && String(invoice.assigned_developer_id) === String(user.id);
}

module.exports = {
    logActivity,
    createNotification,
    resolveGstRates,
    isLoginEmailTaken,
    recordInventoryHistory,
    getInvoiceSubscriptionPlans,
    isAssignedDeveloper
};
