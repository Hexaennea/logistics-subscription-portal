const express = require('express');
const pool = require('../config/db');
const { verifyToken, requirePermission } = require('../middleware/auth');

const router = express.Router();

// ─── SALES REVENUE REPORT ───────────────────────────────────────────────────
router.get('/sales', verifyToken, requirePermission('reports.view'), async (req, res) => {
    const { startDate, endDate } = req.query;

    try {
        let whereClauses = [];
        let params = [];

        if (startDate) {
            whereClauses.push("purchased_at >= ?");
            params.push(startDate);
        }
        if (endDate) {
            whereClauses.push("purchased_at <= ?");
            params.push(endDate);
        }

        const whereString = whereClauses.length > 0 ? "WHERE " + whereClauses.join(" AND ") : "";

        const query = `
            SELECT 
                spp.id,
                DATE(spp.purchased_at) AS date,
                DATE(spp.ends_at) AS expiry_date,
                c.id AS customer_id,
                c.Name AS customer_name,
                sp.plan_name,
                sp.is_device_subscription,
                spp.bought_price,
                spp.cgst,
                spp.sgst,
                spp.gst_details,
                spp.status
            FROM \`subscription_plan_purchases\` spp
            JOIN \`hexaennea_logistics_customers\` c ON spp.Customer_ID = c.id
            JOIN \`subscription_plans\` sp ON spp.subscription_plan_id = sp.id
            ${whereString}
            ORDER BY spp.purchased_at DESC
        `;

        const [rows] = await pool.query(query, params);
        res.json(rows);
    } catch (err) {
        console.error("Fetch sales report error:", err.message);
        res.status(500).json({ message: 'Internal server error' });
    }
});

// ─── ADDON SALES REPORT ─────────────────────────────────────────────────────
router.get('/addons', verifyToken, requirePermission('reports.view'), async (req, res) => {
    const { startDate, endDate } = req.query;

    try {
        let whereClauses = [];
        let params = [];

        if (startDate) {
            whereClauses.push("purchased_at >= ?");
            params.push(startDate);
        }
        if (endDate) {
            whereClauses.push("purchased_at <= ?");
            params.push(endDate);
        }

        const whereString = whereClauses.length > 0 ? "WHERE " + whereClauses.join(" AND ") : "";

        const query = `
            SELECT 
                DATE(ap.purchased_at) AS date,
                c.Name AS customer_name,
                ap.type AS addon_type,
                ap.quantity,
                ap.price,
                ap.status
            FROM \`addons_purchases\` ap
            JOIN \`hexaennea_logistics_customers\` c ON ap.Customer_ID = c.id
            ${whereString}
            ORDER BY ap.purchased_at DESC
        `;

        const [rows] = await pool.query(query, params);
        res.json(rows);
    } catch (err) {
        console.error("Fetch addon sales error:", err.message);
        res.status(500).json({ message: 'Internal server error' });
    }
});

// ─── CUSTOMER USAGE ANALYTICS REPORT ─────────────────────────────────────────
router.get('/usage', verifyToken, requirePermission('reports.view'), async (req, res) => {
    try {
        const query = `
            SELECT 
                c.id AS customer_id,
                c.Name AS customer_name,
                sub.plan_name,
                sub.subscription_status,
                sub.eway_total_limit,
                sub.eway_used,
                sub.eway_balance,
                sub.gst_total_limit,
                sub.gst_used,
                sub.gst_balance,
                (SELECT COUNT(*) FROM \`truck_details\` t WHERE t.Customer_ID = c.id) AS truck_count
            FROM \`hexaennea_logistics_customers\` c
            JOIN \`vw_customer_subscription_summary\` sub ON c.id = sub.customer_id
            ORDER BY sub.eway_used DESC, sub.gst_used DESC
        `;
        const [rows] = await pool.query(query);
        res.json(rows);
    } catch (err) {
        console.error("Fetch usage analytics error:", err.message);
        res.status(500).json({ message: 'Internal server error' });
    }
});

module.exports = router;
