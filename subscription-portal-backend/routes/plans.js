const express = require('express');
const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');
const { verifyToken, requirePermission } = require('../middleware/auth');
const { logActivity } = require('../config/helpers');

const router = express.Router();

// ─── GET ALL PLANS ───────────────────────────────────────────────────────────
router.get('/', verifyToken, requirePermission('plans.view'), async (req, res) => {
    try {
        const [rows] = await pool.query(
            "SELECT *, COALESCE(tax_type, 'service') as tax_type, COALESCE(sac_code, '9983') as sac_code, COALESCE(gst_rate, 18.00) as gst_rate FROM `subscription_plans` ORDER BY plan_name ASC"
        );
        res.json(rows);
    } catch (err) {
        console.error("Fetch plans error:", err.message);
        res.status(500).json({ message: 'Internal server error fetching plans' });
    }
});

// ─── GET PLAN BY ID ──────────────────────────────────────────────────────────
router.get('/:id', verifyToken, requirePermission('plans.view'), async (req, res) => {
    const { id } = req.params;
    try {
        const [rows] = await pool.query("SELECT *, COALESCE(tax_type, 'service') as tax_type, COALESCE(sac_code, '9983') as sac_code, COALESCE(gst_rate, 18.00) as gst_rate FROM `subscription_plans` WHERE id = ? LIMIT 1", [id]);
        if (rows.length === 0) {
            return res.status(404).json({ message: 'Plan not found' });
        }
        res.json(rows[0]);
    } catch (err) {
        console.error("Fetch plan error:", err.message);
        res.status(500).json({ message: 'Internal server error fetching plan' });
    }
});

// ─── CREATE PLAN ─────────────────────────────────────────────────────────────
router.post('/', verifyToken, requirePermission('plans.create'), async (req, res) => {
    const {
        plan_name, price, validity_days, eway_bill_fetch_per_truck,
        eway_bill_renewal_period, max_users, gst_quota, 
        is_active, is_lifetime, is_device_subscription,
        tax_type = 'service', hsn_code = null, sac_code = '9983', gst_rate = 18.00, is_taxable = 1
    } = req.body;

    if (!plan_name || price === undefined || !validity_days) {
        return res.status(400).json({ message: 'Plan name, price, and validity days are required' });
    }

    try {
        const id = uuidv4();

        const query = `
            INSERT INTO \`subscription_plans\` (
                \`id\`, \`plan_name\`, \`price\`, \`validity_days\`, \`eway_bill_fetch_per_truck\`,
                \`eway_bill_renewal_period\`, \`max_users\`, \`gst_quota\`, 
                \`is_active\`, \`is_lifetime\`, \`is_device_subscription\`,
                \`tax_type\`, \`hsn_code\`, \`sac_code\`, \`gst_rate\`, \`is_taxable\`
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `;

        await pool.query(query, [
            id, plan_name, price, validity_days, eway_bill_fetch_per_truck || 0,
            eway_bill_renewal_period || 'monthly', max_users || 0, gst_quota || 0, 
            is_active === false ? 0 : 1, is_lifetime ? 1 : 0, is_device_subscription ? 1 : 0,
            tax_type, hsn_code || null, sac_code || '9983', Number(gst_rate || 18.00), is_taxable === false ? 0 : 1
        ]);

        await logActivity(req.user.id, req.user.email, 'plan_created', { id, plan_name, price }, req.ip);

        res.status(201).json({ message: 'Subscription plan created successfully', planId: id });
    } catch (err) {
        console.error("Create plan error:", err.message);
        if (err.code === 'ER_DUP_ENTRY') {
            return res.status(400).json({ message: 'A plan with this name already exists' });
        }
        res.status(500).json({ message: 'Internal server error creating plan' });
    }
});

// ─── EDIT PLAN ───────────────────────────────────────────────────────────────
router.put('/:id', verifyToken, requirePermission('plans.edit'), async (req, res) => {
    const { id } = req.params;
    const {
        plan_name, price, validity_days, eway_bill_fetch_per_truck,
        eway_bill_renewal_period, max_users, gst_quota, 
        is_active, is_lifetime, is_device_subscription,
        tax_type = 'service', hsn_code = null, sac_code = '9983', gst_rate = 18.00, is_taxable = 1
    } = req.body;

    if (!plan_name || price === undefined || !validity_days) {
        return res.status(400).json({ message: 'Plan name, price, and validity days are required' });
    }

    try {
        const [planCheck] = await pool.query("SELECT plan_name FROM `subscription_plans` WHERE id = ?", [id]);
        if (planCheck.length === 0) {
            return res.status(404).json({ message: 'Plan not found' });
        }

        const query = `
            UPDATE \`subscription_plans\` SET
                \`plan_name\` = ?, \`price\` = ?, \`validity_days\` = ?, \`eway_bill_fetch_per_truck\` = ?,
                \`eway_bill_renewal_period\` = ?, \`max_users\` = ?, \`gst_quota\` = ?, 
                \`is_active\` = ?, \`is_lifetime\` = ?, \`is_device_subscription\` = ?,
                \`tax_type\` = ?, \`hsn_code\` = ?, \`sac_code\` = ?, \`gst_rate\` = ?, \`is_taxable\` = ?
            WHERE \`id\` = ?
        `;

        await pool.query(query, [
            plan_name, price, validity_days, eway_bill_fetch_per_truck || 0,
            eway_bill_renewal_period || 'monthly', max_users || 0, gst_quota || 0, 
            is_active === false ? 0 : 1, is_lifetime ? 1 : 0, is_device_subscription ? 1 : 0,
            tax_type, hsn_code || null, sac_code || '9983', Number(gst_rate || 18.00), is_taxable === false ? 0 : 1, id
        ]);

        await logActivity(req.user.id, req.user.email, 'plan_edited', { id, plan_name, price }, req.ip);

        res.json({ message: 'Subscription plan updated successfully' });
    } catch (err) {
        console.error("Edit plan error:", err.message);
        if (err.code === 'ER_DUP_ENTRY') {
            return res.status(400).json({ message: 'Another plan with this name already exists' });
        }
        res.status(500).json({ message: 'Internal server error updating plan' });
    }
});

// ─── DUPLICATE PLAN ──────────────────────────────────────────────────────────
router.post('/:id/duplicate', verifyToken, requirePermission('plans.duplicate'), async (req, res) => {
    const { id } = req.params;

    try {
        const [rows] = await pool.query("SELECT * FROM `subscription_plans` WHERE id = ? LIMIT 1", [id]);
        if (rows.length === 0) {
            return res.status(404).json({ message: 'Plan not found' });
        }

        const originalPlan = rows[0];
        const newId = uuidv4();
        const newName = `${originalPlan.plan_name} (Copy)`;

        const query = `
            INSERT INTO \`subscription_plans\` (
                \`id\`, \`plan_name\`, \`price\`, \`validity_days\`, \`eway_bill_fetch_per_truck\`,
                \`eway_bill_renewal_period\`, \`max_users\`, \`gst_quota\`, 
                \`is_active\`, \`is_lifetime\`, \`is_device_subscription\`
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `;

        await pool.query(query, [
            newId, newName, originalPlan.price, originalPlan.validity_days, originalPlan.eway_bill_fetch_per_truck,
            originalPlan.eway_bill_renewal_period, originalPlan.max_users, originalPlan.gst_quota,
            originalPlan.is_active, originalPlan.is_lifetime, originalPlan.is_device_subscription || 0
        ]);

        await logActivity(req.user.id, req.user.email, 'plan_duplicated', { originalId: id, newId, name: newName }, req.ip);

        res.status(201).json({ message: 'Subscription plan duplicated successfully', planId: newId });
    } catch (err) {
        console.error("Duplicate plan error:", err.message);
        res.status(500).json({ message: 'Internal server error duplicating plan' });
    }
});

// ─── TOGGLE PLAN ACTIVE STATUS ───────────────────────────────────────────────
router.put('/:id/status', verifyToken, requirePermission('plans.edit'), async (req, res) => {
    const { id } = req.params;
    const { is_active } = req.body;

    if (is_active === undefined) {
        return res.status(400).json({ message: 'is_active state is required' });
    }

    try {
        const [planCheck] = await pool.query("SELECT plan_name FROM `subscription_plans` WHERE id = ?", [id]);
        if (planCheck.length === 0) {
            return res.status(404).json({ message: 'Plan not found' });
        }

        await pool.query("UPDATE `subscription_plans` SET is_active = ? WHERE id = ?", [is_active ? 1 : 0, id]);

        await logActivity(req.user.id, req.user.email, is_active ? 'plan_activated' : 'plan_deactivated', { id, name: planCheck[0].plan_name }, req.ip);

        res.json({ message: `Subscription plan ${is_active ? 'activated' : 'deactivated'} successfully` });
    } catch (err) {
        console.error("Toggle plan status error:", err.message);
        res.status(500).json({ message: 'Internal server error' });
    }
});

// ─── ARCHIVE/DELETE PLAN ─────────────────────────────────────────────────────
router.delete('/:id', verifyToken, requirePermission('plans.delete'), async (req, res) => {
    const { id } = req.params;

    try {
        const [planCheck] = await pool.query("SELECT plan_name FROM `subscription_plans` WHERE id = ?", [id]);
        if (planCheck.length === 0) {
            return res.status(404).json({ message: 'Plan not found' });
        }

        // Check if there are active purchases referencing this plan
        const [purchases] = await pool.query(
            "SELECT id FROM `subscription_plan_purchases` WHERE subscription_plan_id = ? AND status = 'active' LIMIT 1",
            [id]
        );

        if (purchases.length > 0) {
            // Plan is in use, soft delete by deactivating it
            await pool.query("UPDATE `subscription_plans` SET is_active = 0 WHERE id = ?", [id]);
            await logActivity(req.user.id, req.user.email, 'plan_archived_in_use', { id, name: planCheck[0].plan_name }, req.ip);
            return res.json({ message: 'Plan is active on customer subscriptions. It has been deactivated and archived instead of deleted.' });
        }

        // Not in use, hard delete
        await pool.query("DELETE FROM `subscription_plans` WHERE id = ?", [id]);
        await logActivity(req.user.id, req.user.email, 'plan_deleted', { id, name: planCheck[0].plan_name }, req.ip);
        res.json({ message: 'Plan deleted successfully from catalog' });
    } catch (err) {
        console.error("Delete plan error:", err.message);
        res.status(500).json({ message: 'Internal server error deleting plan' });
    }
});

module.exports = router;
