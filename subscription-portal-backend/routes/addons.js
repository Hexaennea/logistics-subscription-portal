const express = require('express');
const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');
const { verifyToken, requirePermission } = require('../middleware/auth');
const { logActivity, createNotification } = require('../config/helpers');

const router = express.Router();

// ─── ASSIGN ADDON TO CUSTOMER ────────────────────────────────────────────────
router.post('/assign', verifyToken, requirePermission('addons.assign'), async (req, res) => {
    const { Customer_ID, type, quantity, price, starts_at, ends_at } = req.body;

    const validTypes = ['user', 'eway_bill', 'gst', 'truck', 'feature'];
    if (!Customer_ID || !type || !quantity || price === undefined) {
        return res.status(400).json({ message: 'Customer ID, addon type, quantity, and price are required' });
    }

    if (!validTypes.includes(type)) {
        return res.status(400).json({ message: 'Invalid addon type selection' });
    }

    try {
        // Find current active subscription purchase to link to
        const [activeSubs] = await pool.query(
            "SELECT id FROM `subscription_plan_purchases` WHERE Customer_ID = ? AND status = 'active' ORDER BY starts_at DESC LIMIT 1",
            [Customer_ID]
        );

        if (activeSubs.length === 0) {
            return res.status(400).json({ message: 'Cannot assign addon: Customer has no active plan subscription.' });
        }

        const subscription_plan_purchase_id = activeSubs[0].id;
        const id = uuidv4();
        const start = starts_at ? new Date(starts_at) : new Date();
        const end = ends_at ? new Date(ends_at) : null;

        // If no end date, default to the active subscription end date!
        let resolvedEnd = end;
        if (!resolvedEnd) {
            const [subDetails] = await pool.query(
                "SELECT ends_at FROM `subscription_plan_purchases` WHERE id = ?",
                [subscription_plan_purchase_id]
            );
            if (subDetails.length > 0) {
                resolvedEnd = subDetails[0].ends_at;
            }
        }

        const query = `
            INSERT INTO \`addons_purchases\` (
                \`id\`, \`Customer_ID\`, \`subscription_plan_purchase_id\`, \`type\`,
                \`quantity\`, \`price\`, \`starts_at\`, \`ends_at\`, \`status\`
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')
        `;

        await pool.query(query, [
            id, Customer_ID, subscription_plan_purchase_id, type, quantity, price, start, resolvedEnd
        ]);

        const [customers] = await pool.query("SELECT Name FROM `hexaennea_logistics_customers` WHERE id = ?", [Customer_ID]);
        const customerName = customers.length > 0 ? customers[0].Name : 'Unknown';

        await logActivity(req.user.id, req.user.email, 'addon_assigned', {
            id, Customer_ID, companyName: customerName, type, quantity, price
        }, req.ip);

        await createNotification(
            'Addon Package Assigned',
            `Assigned addon type "${type}" (Qty: ${quantity}) to "${customerName}".`,
            'addon',
            Customer_ID
        );

        res.status(201).json({ message: 'Addon assigned successfully', addonId: id });
    } catch (err) {
        console.error("Assign addon error:", err.message);
        res.status(500).json({ message: 'Internal server error assigning addon' });
    }
});

// ─── GET ADDON PURCHASES LOGS FOR A CUSTOMER ─────────────────────────────────
router.get('/customer/:customerId', verifyToken, requirePermission('addons.view'), async (req, res) => {
    const { customerId } = req.params;
    try {
        const [rows] = await pool.query(
            "SELECT * FROM `addons_purchases` WHERE Customer_ID = ? ORDER BY purchased_at DESC",
            [customerId]
        );
        res.json(rows);
    } catch (err) {
        console.error("Fetch addon purchases error:", err.message);
        res.status(500).json({ message: 'Internal server error fetching addons' });
    }
});

// ─── GET DYNAMIC QUOTA USAGE OVERVIEW ─────────────────────────────────────────
router.get('/usage/:customerId', verifyToken, requirePermission('addons.view'), async (req, res) => {
    const { customerId } = req.params;

    try {
        const [summaryRows] = await pool.query(
            "SELECT * FROM `vw_customer_subscription_summary` WHERE customer_id = ? LIMIT 1",
            [customerId]
        );
        if (summaryRows.length === 0) {
            return res.status(404).json({ message: 'Customer summary details not found' });
        }
        res.json(summaryRows[0]);
    } catch (err) {
        console.error("Fetch usage summary error:", err.message);
        res.status(500).json({ message: 'Internal server error fetching usage overview' });
    }
});

module.exports = router;
