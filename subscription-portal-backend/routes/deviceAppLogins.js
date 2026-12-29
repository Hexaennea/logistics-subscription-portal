const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { verifyToken } = require('../middleware/auth');
const bcrypt = require('bcrypt');
const { v4: uuidv4 } = require('uuid');
const redisClient = require('../config/redis');
const { logActivity, isLoginEmailTaken } = require('../config/helpers');
const { insertPlanPurchase } = require('./purchases');
const { customersToSetUp } = require('../services/appLogins');

// Get all device app users
router.get('/', verifyToken, async (req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT d.id, d.name, d.email, d.is_active, d.Customer_ID as customer_id, d.created_at, c.Name as customer_name
            FROM Device_App_Login d
            LEFT JOIN hexaennea_logistics_customers c ON d.Customer_ID = c.id
            ORDER BY d.created_at DESC
        `);
        res.json(rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to fetch device app users' });
    }
});

// Customers whose installation is finished but who have no app login yet (an admin: only their own)
router.get('/needed', verifyToken, async (req, res) => {
    try {
        res.json(await customersToSetUp(db, req.user));
    } catch (err) {
        console.error('Fetch customers without app login error:', err);
        res.status(500).json({ error: 'Failed to load the customers without an app login' });
    }
});

// Get quota for device app users
router.get('/quota/:customerId', verifyToken, async (req, res) => {
    try {
        const { customerId } = req.params;

        const quotaQuery = `
            SELECT sp.max_users 
            FROM \`subscription_plan_purchases\` spp
            JOIN \`subscription_plans\` sp ON spp.subscription_plan_id = sp.id
            WHERE spp.Customer_ID = ? AND spp.status = 'active' AND sp.is_device_subscription = 1
            ORDER BY spp.purchased_at DESC
            LIMIT 1
        `;
        const [quotaRows] = await db.query(quotaQuery, [customerId]);

        if (quotaRows.length === 0) {
            // needsPlan: no active plan of any kind, so the device app would refuse login.
            // devicePlans: what a Project Coordinator can activate while creating the user (Device Custom Plans only).
            const [[[anyActive]], [devicePlans]] = await Promise.all([
                db.query("SELECT COUNT(*) AS count FROM `subscription_plan_purchases` WHERE Customer_ID = ? AND status = 'active'", [customerId]),
                db.query("SELECT id, plan_name, price, validity_days, is_lifetime, max_users FROM `subscription_plans` WHERE is_device_subscription = 1 AND is_active = 1 AND plan_name LIKE 'Device Custom Plan%' ORDER BY max_users ASC, plan_name ASC")
            ]);
            return res.json({
                maxUsers: 0, currentUsers: 0, remaining: 0, hasActivePlan: false,
                needsPlan: anyActive.count === 0,
                devicePlans
            });
        }
        
        let maxUsers = quotaRows[0].max_users;

        const addonQuery = `
            SELECT COALESCE(SUM(quantity), 0) AS extra_users 
            FROM \`addons_purchases\` 
            WHERE Customer_ID = ? AND type = 'user' AND status = 'active' 
              AND (ends_at IS NULL OR ends_at >= NOW())
        `;
        const [addonRows] = await db.query(addonQuery, [customerId]);
        maxUsers += parseInt(addonRows[0].extra_users || 0);

        const countQuery = `SELECT COUNT(*) as count FROM \`Device_App_Login\` WHERE Customer_ID = ? AND is_active = 1`;
        const [countRows] = await db.query(countQuery, [customerId]);
        const currentUsers = countRows[0].count;

        res.json({
            maxUsers,
            currentUsers,
            remaining: Math.max(0, maxUsers - currentUsers),
            hasActivePlan: true
        });
    } catch (err) {
        console.error("Fetch device app quota error:", err);
        res.status(500).json({ message: 'Internal server error' });
    }
});

// Create device app user
router.post('/', verifyToken, async (req, res) => {
    const { name, email, password, is_active, customer_id, subscription_plan_id } = req.body;
    if (!name || !email || !password || !customer_id) {
        return res.status(400).json({ error: 'Name, email, password and customer are required.' });
    }

    const id = uuidv4();
    const isActive = is_active !== undefined ? is_active : 1;
    // Customer without an active subscription:
    //  - Project Coordinator may create the user anyway, optionally activating a plan with it
    //  - every other role is blocked until a plan is activated in Purchases & Renewals
    const isCoordinator = req.user?.role === 'Project Coordinator';

    const connection = await db.getConnection();
    try {
        // Check if email exists (the customer's own onboarding email may be reused for its logins)
        if (await isLoginEmailTaken(connection, { table: 'Device_App_Login', emailColumn: 'email', email, customerId: customer_id })) {
            return res.status(400).json({ error: 'Email already exists.' });
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        await connection.beginTransaction();

        let planPurchase = null;
        const [activePlans] = await connection.query(
            "SELECT id FROM `subscription_plan_purchases` WHERE Customer_ID = ? AND status = 'active' LIMIT 1 FOR UPDATE",
            [customer_id]
        );
        if (activePlans.length === 0) {
            if (!isCoordinator) {
                await connection.rollback();
                return res.status(400).json({ error: 'This customer has no active subscription. Activate a plan in Purchases & Renewals before creating app users.' });
            }
            // Coordinator: a plan is optional; when one is picked for an active user, activate it with the user
            if (subscription_plan_id && Boolean(Number(isActive))) {
                const [plans] = await connection.query(
                    "SELECT * FROM `subscription_plans` WHERE id = ? AND is_device_subscription = 1 AND is_active = 1 AND plan_name LIKE 'Device Custom Plan%' LIMIT 1",
                    [subscription_plan_id]
                );
                if (plans.length === 0) {
                    await connection.rollback();
                    return res.status(400).json({ error: 'Selected subscription plan is not available. Pick another plan or leave it empty.' });
                }
                planPurchase = { plan: plans[0], ...(await insertPlanPurchase(connection, { Customer_ID: customer_id, plan: plans[0] })) };
            }
        }

        await connection.query(
            'INSERT INTO Device_App_Login (id, name, email, password, is_active, Customer_ID) VALUES (?, ?, ?, ?, ?, ?)',
            [id, name, email, hashedPassword, isActive, customer_id]
        );

        await connection.commit();

        if (planPurchase) {
            await logActivity(req.user.id, req.user.email, 'subscription_purchased', {
                purchaseId: planPurchase.purchaseId, Customer_ID: customer_id, planId: planPurchase.plan.id,
                planName: planPurchase.plan.plan_name, price: planPurchase.price, source: 'device_app_user_created'
            }, req.ip);
        }

        res.status(201).json({
            message: planPurchase
                ? `Device user created and "${planPurchase.plan.plan_name}" plan activated for the customer`
                : 'Device user created successfully',
            id,
            planPurchaseId: planPurchase?.purchaseId || null
        });
    } catch (err) {
        await connection.rollback().catch(() => {});
        console.error(err);
        res.status(500).json({ error: 'Failed to create device app user' });
    } finally {
        connection.release();
    }
});

// Update device app user
router.put('/:id', verifyToken, async (req, res) => {
    const { id } = req.params;
    const { name, email, password, is_active, customer_id } = req.body;
    try {
        if (!name || !email || !customer_id) {
            return res.status(400).json({ error: 'Name, email and customer are required.' });
        }

        // Check email uniqueness
        if (await isLoginEmailTaken(db, { table: 'Device_App_Login', emailColumn: 'email', email, customerId: customer_id, exclude: { column: 'id', value: id } })) {
            return res.status(400).json({ error: 'Email already exists.' });
        }

        // Email before this update: the user's FCM tokens are stored against it
        const [current] = await db.query('SELECT email FROM Device_App_Login WHERE id = ?', [id]);

        const isActive = is_active ? 1 : 0;
        let query = 'UPDATE Device_App_Login SET name = ?, email = ?, is_active = ?, Customer_ID = ?';
        let params = [name, email, isActive, customer_id];

        if (password && password.trim() !== '') {
            const hashedPassword = await bcrypt.hash(password, 10);
            query += ', password = ?';
            params.push(hashedPassword);
        }

        query += ' WHERE id = ?';
        params.push(id);

        await db.query(query, params);

        // Inactive users must not receive push notifications: remove their Device FCM tokens
        if (isActive === 0 && current.length > 0) {
            try {
                await db.query("DELETE FROM fcm_details WHERE email = ? AND app = 'Device'", [current[0].email]);
            } catch (fcmErr) {
                console.error("Failed to remove FCM tokens on device user deactivation:", fcmErr);
            }

            // Log the inactive user out of the Device app
            try {
                const oldEmail = current[0].email;
                const [sessions] = await db.query('SELECT token FROM active_sessions_device_app WHERE email = ?', [oldEmail]);
                for (const session of sessions) {
                    await redisClient.del(`hexigo_device:session:${session.token}`);
                    await redisClient.del(`hexigo_device:session_fcm:${session.token}`);
                }
                await db.query('DELETE FROM active_sessions_device_app WHERE email = ?', [oldEmail]);
            } catch (sessionErr) {
                console.error("Failed to clear Device app sessions on user deactivation:", sessionErr);
            }
        }

        res.json({ message: 'Device user updated successfully' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to update device app user' });
    }
});

// Delete device app user
router.delete('/:id', verifyToken, async (req, res) => {
    const { id } = req.params;
    try {
        await db.query('DELETE FROM Device_App_Login WHERE id = ?', [id]);
        res.json({ message: 'Device user deleted successfully' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to delete device app user' });
    }
});

module.exports = router;
