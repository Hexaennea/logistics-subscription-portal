const express = require('express');
const pool = require('../config/db');
const { verifyToken, requirePermission } = require('../middleware/auth');

const router = express.Router();

router.get('/', verifyToken, requirePermission('dashboard.view'), async (req, res) => {
    try {
        // 1. Get customer and active user counts
        const [customerCountRows] = await pool.query("SELECT COUNT(*) AS count FROM `hexaennea_logistics_customers`");
        const totalCustomers = customerCountRows[0].count;

        const [userCountRows] = await pool.query("SELECT COUNT(*) AS count FROM `User` WHERE is_active = 1");
        const activeUsers = userCountRows[0].count;

        // 2. Subscription counts: active, expired, expiring soon, lifetime
        const [activeSubCountRows] = await pool.query(
            "SELECT COUNT(*) AS count FROM `subscription_plan_purchases` WHERE status = 'active'"
        );
        const activeSubscriptions = activeSubCountRows[0].count;

        const [expiredSubCountRows] = await pool.query(
            "SELECT COUNT(*) AS count FROM `subscription_plan_purchases` WHERE status = 'expired'"
        );
        const expiredSubscriptions = expiredSubCountRows[0].count;

        // Expiring soon (within 7 days, excluding lifetime)
        const [expiringSubCountRows] = await pool.query(`
            SELECT COUNT(*) AS count FROM \`subscription_plan_purchases\` spp
            JOIN \`subscription_plans\` sp ON spp.subscription_plan_id = sp.id
            WHERE spp.status = 'active'
              AND sp.is_lifetime = 0
              AND spp.ends_at <= DATE_ADD(NOW(), INTERVAL 7 DAY)
              AND spp.ends_at >= NOW()
        `);
        const expiringSoonSubscriptions = expiringSubCountRows[0].count;

        // Lifetime subscriptions
        const [lifetimeSubCountRows] = await pool.query(`
            SELECT COUNT(*) AS count FROM \`subscription_plan_purchases\` spp
            JOIN \`subscription_plans\` sp ON spp.subscription_plan_id = sp.id
            WHERE spp.status = 'active' AND sp.is_lifetime = 1
        `);
        const lifetimeSubscriptions = lifetimeSubCountRows[0].count;

        // 3. Financial Metrics: Total Revenue, Addon Revenue, MRR
        const [subRevenueRows] = await pool.query(
            "SELECT SUM(bought_price) AS sum FROM `subscription_plan_purchases`"
        );
        const subRevenue = parseFloat(subRevenueRows[0].sum || '0');

        const [addonRevenueRows] = await pool.query(
            "SELECT SUM(price) AS sum FROM `addons_purchases`"
        );
        const addonRevenue = parseFloat(addonRevenueRows[0].sum || '0');

        const [deviceRevenueRows] = await pool.query(`
            SELECT SUM(inv.sell_price) AS sum 
            FROM \`device_purchase\` dp
            JOIN \`device_inventory\` inv ON dp.inventory_id = inv.id
        `);
        const deviceRevenue = parseFloat(deviceRevenueRows[0].sum || '0');

        const totalRevenue = subRevenue + addonRevenue + deviceRevenue;

        // MRR estimation: active subscriptions normalized to monthly
        // If a plan's validity_days is 30, it contributes its price.
        // If 365, it contributes price / 12.
        const [mrrRows] = await pool.query(`
            SELECT spp.bought_price, sp.validity_days, sp.is_lifetime
            FROM \`subscription_plan_purchases\` spp
            JOIN \`subscription_plans\` sp ON spp.subscription_plan_id = sp.id
            WHERE spp.status = 'active'
        `);
        
        let mrr = 0;
        mrrRows.forEach(row => {
            if (row.is_lifetime) {
                // Lifetime contributor factor: spread price over 36 months for MRR estimate
                mrr += parseFloat(row.bought_price || '0') / 36;
            } else {
                const days = row.validity_days || 30;
                const price = parseFloat(row.bought_price || '0');
                mrr += (price / days) * 30;
            }
        });

        // 4. API Usage Statistics (GST & E-Way)
        const [gstUsageRows] = await pool.query(
            "SELECT COUNT(*) AS count FROM `fetch_logs` WHERE type = 'gst' AND status = 'success'"
        );
        const gstUsageSuccess = gstUsageRows[0].count;

        const [ewayUsageRows] = await pool.query(
            "SELECT COUNT(*) AS count FROM `fetch_logs` WHERE type = 'eway' AND status = 'success'"
        );
        const ewayUsageSuccess = ewayUsageRows[0].count;

        // 5. Recent Purchases (Join with customer)
        const [recentPurchases] = await pool.query(`
            (SELECT spp.id, spp.bought_price, spp.purchased_at, c.Name AS customer_name, sp.plan_name AS item_name
            FROM \`subscription_plan_purchases\` spp
            JOIN \`hexaennea_logistics_customers\` c ON spp.Customer_ID = c.id
            JOIN \`subscription_plans\` sp ON spp.subscription_plan_id = sp.id)
            UNION ALL
            (SELECT dp.id, inv.sell_price as bought_price, dp.purchase_at as purchased_at, c.Name AS customer_name, dev.name as item_name
            FROM \`device_purchase\` dp
            JOIN \`hexaennea_logistics_customers\` c ON dp.Customer_ID = c.id
            JOIN \`device_inventory\` inv ON dp.inventory_id = inv.id
            JOIN \`devices\` dev ON dp.device_id = dev.id)
            ORDER BY purchased_at DESC
            LIMIT 5
        `);

        // 6. Recent Renewals
        const [recentRenewals] = await pool.query(`
            SELECT pal.created_at, pal.details, c.Name AS customer_name
            FROM \`portal_activity_logs\` pal
            LEFT JOIN \`hexaennea_logistics_customers\` c ON JSON_UNQUOTE(JSON_EXTRACT(pal.details, '$.Customer_ID')) = c.id
            WHERE pal.action = 'subscription_renewed'
            ORDER BY pal.created_at DESC
            LIMIT 5
        `);

        // 7. Upcoming Expiries (Join with customer, active subscriptions ending in 15 days)
        const [upcomingExpiries] = await pool.query(`
            SELECT spp.id, spp.ends_at, c.Name AS customer_name, sp.plan_name
            FROM \`subscription_plan_purchases\` spp
            JOIN \`hexaennea_logistics_customers\` c ON spp.Customer_ID = c.id
            JOIN \`subscription_plans\` sp ON spp.subscription_plan_id = sp.id
            WHERE spp.status = 'active'
              AND sp.is_lifetime = 0
              AND spp.ends_at <= DATE_ADD(NOW(), INTERVAL 15 DAY)
              AND spp.ends_at >= NOW()
            ORDER BY spp.ends_at ASC
            LIMIT 5
        `);

        // 8. 6-Month Sales Growth Data for Charts
        const [salesGrowthRows] = await pool.query(`
            SELECT 
                DATE_FORMAT(purchased_at, '%b %Y') AS month_name,
                SUM(bought_price) AS sales_volume,
                COUNT(*) AS sales_count,
                YEAR(purchased_at) AS yr,
                MONTH(purchased_at) AS mn
            FROM (
                SELECT purchased_at, bought_price FROM \`subscription_plan_purchases\`
                UNION ALL
                SELECT dp.purchase_at as purchased_at, inv.sell_price as bought_price 
                FROM \`device_purchase\` dp 
                JOIN \`device_inventory\` inv ON dp.inventory_id = inv.id
            ) AS combined_sales
            WHERE purchased_at >= DATE_SUB(NOW(), INTERVAL 6 MONTH)
            GROUP BY month_name, yr, mn
            ORDER BY yr ASC, mn ASC
        `);

        res.json({
            metrics: {
                totalCustomers,
                activeUsers,
                activeSubscriptions,
                expiredSubscriptions,
                expiringSoonSubscriptions,
                lifetimeSubscriptions,
                totalRevenue: parseFloat(totalRevenue.toFixed(2)),
                subRevenue: parseFloat(subRevenue.toFixed(2)),
                addonRevenue: parseFloat(addonRevenue.toFixed(2)),
                mrr: parseFloat(mrr.toFixed(2)),
                gstUsageSuccess,
                ewayUsageSuccess
            },
            recent: {
                purchases: recentPurchases,
                renewals: recentRenewals.map(r => {
                    let detailsObj = {};
                    try {
                        detailsObj = typeof r.details === 'string' ? JSON.parse(r.details) : r.details;
                    } catch (_) {}
                    return {
                        created_at: r.created_at,
                        customer_name: r.customer_name || detailsObj.companyName || 'Unknown Customer',
                        planName: detailsObj.planName || 'Plan',
                        renewalPrice: detailsObj.renewalPrice || 0
                    };
                }),
                expiries: upcomingExpiries
            },
            charts: {
                salesGrowth: salesGrowthRows
            }
        });
    } catch (err) {
        console.error("Dashboard route metrics fetch error:", err.message);
        res.status(500).json({ message: 'Internal server error computing dashboard metrics' });
    }
});

// ─── CUSTOMER OVERVIEW (invoices, purchases, installations, payments) ────────
// Six bulk queries in parallel; the page groups everything per customer itself.
const CUSTOMER_OVERVIEW_ROLES = ['Super Admin', 'Support Team', 'Sales Admin', 'Sales Executive'];

router.get('/customer-overview', verifyToken, async (req, res) => {
    if (!CUSTOMER_OVERVIEW_ROLES.includes(req.user?.role)) {
        return res.status(403).json({ message: 'You do not have access to the customer dashboard' });
    }
    try {
        const [[customers], [invoices], [items], [devices], [projects], [subscriptions]] = await Promise.all([
            pool.query(`
                SELECT id, Name AS name, Company_short_name AS short_name, email_address, gstin
                FROM \`hexaennea_logistics_customers\`
                ORDER BY Name
            `),
            pool.query(`
                SELECT pi.id, pi.customer_id, pi.invoice_number, COALESCE(pi.document_type, 'invoice') AS document_type,
                       pi.status, pi.total_amount, pi.order_confirmation, pi.created_at, pi.estimated_completion_date,
                       pu.name AS coordinator_name,
                       COALESCE(rp.paid_amount, 0) AS paid_amount, rp.last_payment_date
                FROM \`portal_invoices\` pi
                LEFT JOIN \`portal_users\` pu ON pi.assigned_coordinator_id = pu.id
                LEFT JOIN (
                    SELECT invoice_id, SUM(amount) AS paid_amount, MAX(payment_date) AS last_payment_date
                    FROM \`received_payments\`
                    WHERE COALESCE(is_refunded, 0) = 0
                    GROUP BY invoice_id
                ) rp ON rp.invoice_id = pi.id
                WHERE pi.customer_id IS NOT NULL
                ORDER BY pi.created_at DESC
            `),
            pool.query(`
                SELECT pii.invoice_id, pii.item_type, pii.description, pii.quantity, pii.unit,
                       COALESCE(pii.net_amount, pii.total, 0) AS amount
                FROM \`portal_invoice_items\` pii
                JOIN \`portal_invoices\` pi ON pi.id = pii.invoice_id
                WHERE pi.customer_id IS NOT NULL
            `),
            pool.query(`
                SELECT dp.id, dp.customer_id, dp.portal_invoice_id, dp.truck_id, dp.sim_number, dp.installed_at,
                       dp.expires_at, dp.is_attached, d.name AS device_name, d.type AS device_type,
                       inv.imei_number, t.\`Truck Number\` AS truck_number
                FROM \`device_purchase\` dp
                LEFT JOIN \`devices\` d ON dp.device_id = d.id
                LEFT JOIN \`device_inventory\` inv ON dp.inventory_id = inv.id
                LEFT JOIN \`truck_details\` t ON dp.truck_id = t.id
                WHERE dp.customer_id IS NOT NULL
            `),
            pool.query(`
                SELECT ip.id, ip.customer_id, ip.portal_invoice_id, ip.truck_id, ip.status, ip.eta,
                       ip.approved_at, ip.completed_at, tech.name AS technician_name
                FROM \`installation_projects\` ip
                LEFT JOIN \`portal_users\` tech ON ip.technician_id = tech.id
                WHERE ip.customer_id IS NOT NULL AND ip.is_archived = 0
            `),
            pool.query(`
                SELECT spp.Customer_ID AS customer_id, sp.plan_name, sp.is_device_subscription, spp.status, spp.ends_at
                FROM \`subscription_plan_purchases\` spp
                JOIN \`subscription_plans\` sp ON spp.subscription_plan_id = sp.id
            `)
        ]);

        res.json({ customers, invoices, items, devices, projects, subscriptions });
    } catch (err) {
        console.error('Customer overview fetch error:', err.message);
        res.status(500).json({ message: 'Failed to load customer overview' });
    }
});

module.exports = router;
