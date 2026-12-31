const express = require('express');
const pool = require('../config/db');
const { verifyToken, requirePermission } = require('../middleware/auth');
const { logActivity } = require('../config/helpers');
const { findCustomerRecords } = require('../services/customerRecords');

const router = express.Router();

// Optional mobile number: Indian 10-digit mobile (starts 6–9), with an optional +91 / 0 prefix.
// Returns { value } (digits only, or null when empty) or { error }.
const parseMobileNumber = (input) => {
    const raw = typeof input === 'string' ? input.trim() : '';
    if (!raw) return { value: null };
    const digits = raw.replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, '');
    return /^[6-9]\d{9}$/.test(digits) ? { value: digits } : { error: 'Enter a valid 10-digit mobile number.' };
};

// ─── GET CUSTOMER DIRECTORY (PAGINATED & FILTERABLE) ─────────────────────────
router.get('/', verifyToken, requirePermission('customers.view'), async (req, res) => {
    const search = req.query.search || '';
    const status = req.query.status || ''; // active, expired, expiring, free, suspended, inactive
    const page = parseInt(req.query.page || '1', 10);
    const limit = parseInt(req.query.limit || '10', 10);
    const offset = (page - 1) * limit;

    try {
        let whereClauses = [];
        let params = [];

        if (search) {
            whereClauses.push("(c.Name LIKE ? OR c.id LIKE ? OR c.gstin LIKE ? OR c.email_address LIKE ?)");
            const searchParam = `%${search}%`;
            params.push(searchParam, searchParam, searchParam, searchParam);
        }

        if (status) {
            if (status === 'active') {
                whereClauses.push("sub.subscription_status = 'active'");
            } else if (status === 'expired') {
                whereClauses.push("sub.subscription_status = 'expired'");
            } else if (status === 'suspended') {
                whereClauses.push("sub.subscription_status = 'suspended'");
            } else if (status === 'free') {
                whereClauses.push("(sub.subscription_status IS NULL OR sub.subscription_status = 'inactive' OR sub.plan_name = 'Free Plan')");
            } else if (status === 'expiring') {
                // Expiring within 7 days
                whereClauses.push("sub.subscription_status = 'active' AND sub.is_lifetime_subscription = 0 AND sub.subscription_valid_to <= DATE_ADD(NOW(), INTERVAL 7 DAY) AND sub.subscription_valid_to >= NOW()");
            } else if (status === 'inactive') {
                whereClauses.push("(sub.subscription_status = 'inactive' OR sub.subscription_status IS NULL)");
            }
        }

        const whereString = whereClauses.length > 0 ? "WHERE " + whereClauses.join(" AND ") : "";

        // Query to get total count
        const countQuery = `
            SELECT COUNT(*) AS total
            FROM \`hexaennea_logistics_customers\` c
            LEFT JOIN \`vw_customer_subscription_summary\` sub ON c.id = sub.customer_id
            ${whereString}
        `;
        const [countResult] = await pool.query(countQuery, params);
        const total = countResult[0].total;

        // Query to get paginated results
        const dataQuery = `
            SELECT 
                c.*,
                sub.plan_name, sub.subscription_status, sub.subscription_valid_from, sub.subscription_valid_to,
                sub.is_lifetime_subscription,
                (SELECT COUNT(*) FROM \`truck_details\` t WHERE LOWER(TRIM(t.Customer_ID)) = LOWER(TRIM(c.id))) AS truck_count,
                (SELECT COUNT(*) FROM \`portal_invoices\` pi WHERE pi.customer_id = c.id) AS invoice_count,
                (SELECT GROUP_CONCAT(DISTINCT COALESCE(d.name, pii.description)) FROM \`portal_invoices\` pi JOIN \`portal_invoice_items\` pii ON pi.id = pii.invoice_id LEFT JOIN \`devices\` d ON (pii.device_id = d.id OR (pii.device_id IS NULL AND LOWER(TRIM(pii.description)) = LOWER(TRIM(d.name)))) WHERE pi.customer_id = c.id) AS invoiced_plans
            FROM \`hexaennea_logistics_customers\` c
            LEFT JOIN \`vw_customer_subscription_summary\` sub ON c.id = sub.customer_id
            ${whereString}
            ORDER BY c.created_at DESC
            LIMIT ? OFFSET ?
        `;

        // mysql2 requires limit/offset parameters as numbers (or we append them if query doesn't enforce typed bindings, but to be safe we bind them or use raw digits since limit/offset are validated numbers)
        const [rows] = await pool.query(dataQuery, [...params, limit, offset]);

        res.json({
            data: rows,
            pagination: {
                total,
                page,
                limit,
                pages: Math.ceil(total / limit)
            }
        });
    } catch (err) {
        console.error("Fetch customers directory error:", err.message);
        res.status(500).json({ message: 'Internal server error fetching customers' });
    }
});

// ─── GET CUSTOMER PROFILE DETAILS & USAGE SUMMARY ────────────────────────────
router.get('/:id', verifyToken, requirePermission('customers.view'), async (req, res) => {
    const { id } = req.params;

    try {
        // 1. Fetch customer details
        const [customerRows] = await pool.query(
            "SELECT * FROM `hexaennea_logistics_customers` WHERE id = ? LIMIT 1",
            [id]
        );
        if (customerRows.length === 0) {
            return res.status(404).json({ message: 'Customer not found' });
        }
        const customer = customerRows[0];

        // 2. Fetch current subscription summary metrics
        const [subRows] = await pool.query(
            "SELECT * FROM `vw_customer_subscription_summary` WHERE customer_id = ? LIMIT 1",
            [id]
        );
        const subscriptionSummary = subRows.length > 0 ? subRows[0] : {
            customer_id: id,
            customer_name: customer.Name,
            is_subscribed: 0,
            subscription_plan_id: null,
            subscription_purchase_id: null,
            plan_name: 'No active plan',
            subscription_valid_from: null,
            subscription_valid_to: null,
            is_lifetime_subscription: 0,
            subscription_status: 'inactive',
            eway_bill_fetch_per_truck: 0,
            total_eway_addons: 0,
            global_eway_addon_used: 0,
            global_eway_addon_balance: 0,
            eway_total_limit: 0,
            eway_used: 0,
            eway_balance: 0,
            gst_total_limit: 0,
            gst_used: 0,
            gst_balance: 0
        };

        // 3. Fetch count of trucks linked to customer
        const [truckRows] = await pool.query(
            "SELECT COUNT(*) AS count FROM `truck_details` WHERE Customer_ID = ?",
            [id]
        );
        const truckCount = truckRows[0].count;

        // 4. Fetch subscription purchases history
        const [purchasesHistory] = await pool.query(`
            SELECT spp.*, sp.plan_name, sp.is_lifetime, sp.validity_days
            FROM \`subscription_plan_purchases\` spp
            JOIN \`subscription_plans\` sp ON spp.subscription_plan_id = sp.id
            WHERE spp.Customer_ID = ?
            ORDER BY spp.starts_at DESC
        `, [id]);

        // 5. Fetch addons purchases history
        const [addonsHistory] = await pool.query(
            "SELECT * FROM `addons_purchases` WHERE Customer_ID = ? ORDER BY purchased_at DESC",
            [id]
        );

        // 6. Fetch recent activity (e.g. usage logs from fetch_logs)
        const [recentFetches] = await pool.query(
            "SELECT type, status, fetched_at, truck_number, failure_reason FROM `fetch_logs` WHERE Customer_ID = ? ORDER BY fetched_at DESC LIMIT 15",
            [id]
        );

        // 7. Fetch purchased devices
        const [devicesHistory] = await pool.query(`
            SELECT dp.*, d.name as device_name
            FROM \`device_purchase\` dp
            LEFT JOIN \`devices\` d ON dp.device_id = d.id
            WHERE dp.Customer_ID = ?
            ORDER BY dp.purchase_at DESC
        `, [id]);

        res.json({
            customer,
            summary: {
                ...subscriptionSummary,
                truck_count: truckCount
            },
            history: {
                subscriptions: purchasesHistory,
                addons: addonsHistory,
                devices: devicesHistory
            },
            usageLogs: recentFetches
        });
    } catch (err) {
        console.error("Fetch customer profile error:", err.message);
        res.status(500).json({ message: 'Internal server error fetching customer profile' });
    }
});

// ─── CUSTOMER BILLING (INVOICES + SUBSCRIPTION PLANS) — SUPER ADMIN ONLY ─────
router.get('/:id/billing', verifyToken, async (req, res) => {
    if (req.user.role !== 'Super Admin') {
        return res.status(403).json({ message: 'Only Super Admin can view customer billing details' });
    }

    const { id } = req.params;

    try {
        const [invoices] = await pool.query(`
            SELECT pi.id, pi.invoice_number, COALESCE(pi.document_type, 'invoice') AS document_type,
                   pi.total_amount, pi.status, pi.created_at,
                   COALESCE(SUM(rp.amount), 0) AS paid_amount
            FROM \`portal_invoices\` pi
            LEFT JOIN \`received_payments\` rp ON pi.id = rp.invoice_id
            WHERE pi.customer_id = ?
            GROUP BY pi.id
            ORDER BY pi.created_at DESC
        `, [id]);

        const [subscriptions] = await pool.query(`
            SELECT spp.id, sp.plan_name, sp.is_device_subscription, sp.is_lifetime,
                   spp.bought_price, spp.starts_at, spp.ends_at, spp.status,
                   pi.invoice_number
            FROM \`subscription_plan_purchases\` spp
            JOIN \`subscription_plans\` sp ON spp.subscription_plan_id = sp.id
            LEFT JOIN \`portal_invoices\` pi ON spp.portal_invoice_id = pi.id
            WHERE spp.Customer_ID = ?
            ORDER BY spp.starts_at DESC
        `, [id]);

        res.json({ invoices, subscriptions });
    } catch (err) {
        console.error("Fetch customer billing error:", err.message);
        res.status(500).json({ message: 'Internal server error fetching customer billing' });
    }
});

// ─── CREATE NEW CUSTOMER (ONBOARDING) ─────────────────────────────────────────
router.post('/', verifyToken, requirePermission('customers.create'), async (req, res) => {
    const { 
        id, 
        name, 
        gstin, 
        gst_login_username,
        gst_password,
        ewb_api_username,
        ewb_api_password,
        email_address,
        mobile_number,
        pan_no,
        state_code,
        address,
        website,
        company_short_name,
        fuel_card,
        sac_code,
        account_number,
        account_name,
        ifsc_code,
        bank_name,
        payout_feature
    } = req.body;

    // Validate required fields
    if (!name || !company_short_name || !email_address) {
        return res.status(400).json({ message: 'Please provide all required fields: name, company_short_name, and email_address.' });
    }

    const normalizedGstin = gstin && typeof gstin === 'string' && gstin.trim() !== '' ? gstin.trim().toUpperCase() : null;

    if (normalizedGstin && normalizedGstin.length !== 15) {
        return res.status(400).json({ message: 'GSTIN must be exactly 15 characters long if provided.' });
    }

    const mobile = parseMobileNumber(mobile_number);
    if (mobile.error) return res.status(400).json({ message: mobile.error });

    // Generate UUID if not provided or empty
    const customerId = id && id.trim() !== '' ? id.trim() : require('uuid').v4();

    try {
        // Check if customer ID or GSTIN already exists
        let existing = [];
        if (normalizedGstin) {
            const [rows] = await pool.query(
                "SELECT id, gstin FROM `hexaennea_logistics_customers` WHERE id = ? OR gstin = ? LIMIT 1",
                [customerId, normalizedGstin]
            );
            existing = rows;
        } else {
            const [rows] = await pool.query(
                "SELECT id, gstin FROM `hexaennea_logistics_customers` WHERE id = ? LIMIT 1",
                [customerId]
            );
            existing = rows;
        }

        if (existing.length > 0) {
            if (existing[0].id === customerId) {
                return res.status(400).json({ message: `Customer ID "${customerId}" already exists.` });
            }
            if (existing[0].gstin && normalizedGstin && existing[0].gstin === normalizedGstin) {
                return res.status(400).json({ message: `GSTIN "${normalizedGstin}" is already registered.` });
            }
        }

        // Insert new customer
        const insertQuery = `
            INSERT INTO \`hexaennea_logistics_customers\` (
                \`id\`, \`Name\`, \`gstin\`, \`gst_login_username\`, \`gst_password\`, \`ewb_api_username\`, \`ewb_api_password\`, \`email_address\`, \`mobile_number\`,
                \`Pan_No\`, \`State_Code\`, \`Address\`, \`Website\`, \`Company_short_name\`, \`App_Name_and_ID\`, \`fuel_card\`,
                \`SAC_Code\`, \`Account_Number\`, \`Account_Name\`, \`IFSC_Code\`, \`Bank_Name\`, \`Payout_feature\`
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `;

        await pool.query(insertQuery, [
            customerId,
            name.trim(),
            normalizedGstin,
            gst_login_username && gst_login_username.trim() !== '' ? gst_login_username.trim() : null,
            gst_password && gst_password.trim() !== '' ? gst_password : null,
            ewb_api_username && ewb_api_username.trim() !== '' ? ewb_api_username.trim() : null,
            ewb_api_password && ewb_api_password.trim() !== '' ? ewb_api_password : null,
            email_address.trim().toLowerCase(),
            mobile.value,
            pan_no ? pan_no.trim().toUpperCase() : null,
            state_code ? parseInt(state_code, 10) : null,
            address ? address.trim() : null,
            website ? website.trim() : null,
            company_short_name ? company_short_name.trim() : null,
            customerId, // Store customer ID into App_Name_and_ID too
            fuel_card ? 1 : 0, // Fuel card program is off unless explicitly enabled
            sac_code ? parseInt(sac_code, 10) : null,
            account_number ? account_number.trim() : null,
            account_name ? account_name.trim() : null,
            ifsc_code ? ifsc_code.trim() : null,
            bank_name ? bank_name.trim() : null,
            payout_feature !== undefined ? (payout_feature ? 1 : 0) : 0
        ]);

        // Log portal activity
        await logActivity(
            req.user.id,
            req.user.email,
            'customer_create',
            { customer_id: customerId, customer_name: name, gstin: normalizedGstin },
            req.ip
        );

        res.status(201).json({
            message: 'Customer onboarded successfully',
            customer_id: customerId
        });
    } catch (err) {
        console.error("Create customer error:", err.message);
        res.status(500).json({ message: 'Internal server error onboarding customer: ' + err.message });
    }
});

// ─── UPDATE EXISTING CUSTOMER ────────────────────────────────────────────────
router.put('/:id', verifyToken, requirePermission('customers.create'), async (req, res) => {
    const { id } = req.params;
    const { 
        name, 
        gstin, 
        gst_login_username,
        gst_password,
        ewb_api_username,
        ewb_api_password,
        email_address,
        mobile_number,
        pan_no,
        state_code,
        address,
        website,
        company_short_name,
        fuel_card,
        sac_code,
        account_number,
        account_name,
        ifsc_code,
        bank_name,
        payout_feature
    } = req.body;

    // Validate required fields
    if (!name || !company_short_name || !email_address) {
        return res.status(400).json({ message: 'Please provide all required fields: name, company_short_name, and email_address.' });
    }

    const normalizedGstin = gstin && typeof gstin === 'string' && gstin.trim() !== '' ? gstin.trim().toUpperCase() : null;

    if (normalizedGstin && normalizedGstin.length !== 15) {
        return res.status(400).json({ message: 'GSTIN must be exactly 15 characters long if provided.' });
    }

    const mobile = parseMobileNumber(mobile_number);
    if (mobile.error) return res.status(400).json({ message: mobile.error });

    try {
        // Check if customer exists
        const [customerRows] = await pool.query(
            "SELECT id FROM `hexaennea_logistics_customers` WHERE id = ? LIMIT 1",
            [id]
        );
        if (customerRows.length === 0) {
            return res.status(404).json({ message: 'Customer not found.' });
        }

        // Check if GSTIN already exists for another customer
        if (normalizedGstin) {
            const [existing] = await pool.query(
                "SELECT id FROM `hexaennea_logistics_customers` WHERE gstin = ? AND id != ? LIMIT 1",
                [normalizedGstin, id]
            );
            if (existing.length > 0) {
                return res.status(400).json({ message: `GSTIN "${normalizedGstin}" is already registered by another customer.` });
            }
        }

        // Update customer
        const updateQuery = `
            UPDATE \`hexaennea_logistics_customers\` SET
                \`Name\` = ?, 
                \`gstin\` = ?, 
                \`gst_login_username\` = ?, 
                \`gst_password\` = ?,
                \`ewb_api_username\` = ?,
                \`ewb_api_password\` = ?,
                \`email_address\` = ?,
                \`mobile_number\` = ?,
                \`Pan_No\` = ?,
                \`State_Code\` = ?, 
                \`Address\` = ?, 
                \`Website\` = ?, 
                \`Company_short_name\` = ?, 
                \`fuel_card\` = ?,
                \`SAC_Code\` = ?,
                \`Account_Number\` = ?,
                \`Account_Name\` = ?, 
                \`IFSC_Code\` = ?,
                \`Bank_Name\` = ?,
                \`Payout_feature\` = ?
            WHERE \`id\` = ?
        `;

        await pool.query(updateQuery, [
            name.trim(),
            normalizedGstin,
            gst_login_username && gst_login_username.trim() !== '' ? gst_login_username.trim() : null,
            gst_password && gst_password.trim() !== '' ? gst_password : null,
            ewb_api_username && ewb_api_username.trim() !== '' ? ewb_api_username.trim() : null,
            ewb_api_password && ewb_api_password.trim() !== '' ? ewb_api_password : null,
            email_address.trim().toLowerCase(),
            mobile.value,
            pan_no ? pan_no.trim().toUpperCase() : null,
            state_code ? parseInt(state_code, 10) : null,
            address ? address.trim() : null,
            website ? website.trim() : null,
            company_short_name ? company_short_name.trim() : null,
            fuel_card !== undefined ? (fuel_card ? 1 : 0) : 1,
            sac_code ? parseInt(sac_code, 10) : null,
            account_number ? account_number.trim() : null,
            account_name ? account_name.trim() : null,
            ifsc_code ? ifsc_code.trim() : null,
            bank_name ? bank_name.trim() : null,
            payout_feature !== undefined ? (payout_feature ? 1 : 0) : 0,
            id
        ]);

        // Log portal activity
        await logActivity(
            req.user.id,
            req.user.email,
            'customer_update',
            { customer_id: id, customer_name: name },
            req.ip
        );

        res.json({ message: 'Customer updated successfully' });
    } catch (err) {
        console.error("Update customer error:", err.message);
        res.status(500).json({ message: 'Internal server error updating customer: ' + err.message });
    }
});

// ─── DELETE A CUSTOMER WITH NO SAVED RECORDS — SUPER ADMIN ONLY ──────────────
router.delete('/:id', verifyToken, async (req, res) => {
    if (req.user.role !== 'Super Admin') {
        return res.status(403).json({ message: 'Only Super Admin can delete customers' });
    }

    const { id } = req.params;

    try {
        const [[customer]] = await pool.query("SELECT id, Name AS name, email_address FROM `hexaennea_logistics_customers` WHERE id = ?", [id]);
        if (!customer) return res.status(404).json({ message: 'Customer not found' });

        const records = await findCustomerRecords(customer.id);
        if (records.length > 0) {
            return res.status(409).json({ message: `${customer.name} can't be deleted because they have ${records.join(', ')}.` });
        }

        await pool.query("DELETE FROM `hexaennea_logistics_customers` WHERE id = ?", [customer.id]);
        await logActivity(
            req.user.id,
            req.user.email,
            'customer_delete',
            { customer_id: customer.id, customer_name: customer.name, email_address: customer.email_address },
            req.ip
        );
        res.json({ message: 'Customer deleted' });
    } catch (err) {
        console.error("Delete customer error:", err.message);
        res.status(500).json({ message: 'Failed to delete the customer. Please try again.' });
    }
});

module.exports = router;
