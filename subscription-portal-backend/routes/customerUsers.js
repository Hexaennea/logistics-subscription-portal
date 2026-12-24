const express = require('express');
const router = express.Router();
const pool = require('../config/db');
const { verifyToken, requirePermission } = require('../middleware/auth');
const { logActivity, isLoginEmailTaken } = require('../config/helpers');
const bcrypt = require('bcrypt');
const redisClient = require('../config/redis');

// GET /api/customer-users
router.get('/', verifyToken, requirePermission('customers.view'), async (req, res) => {
    try {
        const query = `
            SELECT 
                u.EmailID,
                u.Name,
                u.Role,
                u.Customer_ID,
                u.Customer,
                u.account_status,
                u.is_active,
                u.created_at,
                u.Password,
                c.Name AS customer_name
            FROM \`User\` u
            LEFT JOIN \`hexaennea_logistics_customers\` c ON u.Customer_ID = c.id
            ORDER BY u.created_at DESC
        `;
        const [rows] = await pool.query(query);
        res.json(rows);
    } catch (err) {
        console.error("Fetch customer users error:", err);
        res.status(500).json({ message: 'Internal server error' });
    }
});

// GET /api/customer-users/quota/:customerId
router.get('/quota/:customerId', verifyToken, requirePermission('customers.view'), async (req, res) => {
    try {
        const { customerId } = req.params;

        const quotaQuery = `
            SELECT sp.max_users 
            FROM \`subscription_plan_purchases\` spp
            JOIN \`subscription_plans\` sp ON spp.subscription_plan_id = sp.id
            WHERE spp.Customer_ID = ? AND spp.status = 'active'
            ORDER BY spp.purchased_at DESC
            LIMIT 1
        `;
        const [quotaRows] = await pool.query(quotaQuery, [customerId]);
        
        if (quotaRows.length === 0) {
            return res.json({ maxUsers: 0, currentUsers: 0, remaining: 0, hasActivePlan: false });
        }
        
        let maxUsers = quotaRows[0].max_users;

        const addonQuery = `
            SELECT COALESCE(SUM(quantity), 0) AS extra_users 
            FROM \`addons_purchases\` 
            WHERE Customer_ID = ? AND type = 'user' AND status = 'active' 
              AND (ends_at IS NULL OR ends_at >= NOW())
        `;
        const [addonRows] = await pool.query(addonQuery, [customerId]);
        maxUsers += parseInt(addonRows[0].extra_users || 0);

        const countQuery = `SELECT COUNT(*) as count FROM \`User\` WHERE Customer_ID = ? AND is_active = 1`;
        const [countRows] = await pool.query(countQuery, [customerId]);
        const currentUsers = countRows[0].count;

        const [invoiceRows] = await pool.query(
            "SELECT COUNT(*) as count FROM `portal_invoices` WHERE customer_id = ?",
            [customerId]
        );
        const hasInvoices = invoiceRows[0].count > 0;

        res.json({
            maxUsers,
            currentUsers,
            remaining: Math.max(0, maxUsers - currentUsers),
            hasActivePlan: true,
            hasInvoices
        });
    } catch (err) {
        console.error("Fetch customer quota error:", err);
        res.status(500).json({ message: 'Internal server error' });
    }
});

// POST /api/customer-users
router.post('/', verifyToken, requirePermission('customers.edit'), async (req, res) => {
    const { EmailID, Name, Password, Role, Customer_ID, Customer } = req.body;

    if (!EmailID || !Customer_ID || !Name || !Role || !Password) {
        return res.status(400).json({ message: 'All fields are required' });
    }

    try {
        // 1. Check if user already exists
        if (await isLoginEmailTaken(pool, { table: 'User', emailColumn: 'EmailID', email: EmailID, customerId: Customer_ID })) {
            return res.status(400).json({ message: 'User with this email already exists' });
        }

        // 2. Validate Quota
        const quotaQuery = `
            SELECT sp.max_users 
            FROM \`subscription_plan_purchases\` spp
            JOIN \`subscription_plans\` sp ON spp.subscription_plan_id = sp.id
            WHERE spp.Customer_ID = ? AND spp.status = 'active'
            ORDER BY spp.purchased_at DESC
            LIMIT 1
        `;
        const [quotaRows] = await pool.query(quotaQuery, [Customer_ID]);
        
        if (quotaRows.length === 0) {
            return res.status(400).json({ message: 'Customer does not have an active subscription plan' });
        }
        
        let maxUsers = quotaRows[0].max_users;

        const addonQuery = `
            SELECT COALESCE(SUM(quantity), 0) AS extra_users 
            FROM \`addons_purchases\` 
            WHERE Customer_ID = ? AND type = 'user' AND status = 'active' 
              AND (ends_at IS NULL OR ends_at >= NOW())
        `;
        const [addonRows] = await pool.query(addonQuery, [Customer_ID]);
        maxUsers += parseInt(addonRows[0].extra_users || 0);

        // Get current active users count
        const countQuery = `SELECT COUNT(*) as count FROM \`User\` WHERE Customer_ID = ? AND is_active = 1`;
        const [countRows] = await pool.query(countQuery, [Customer_ID]);
        const currentUsers = countRows[0].count;

        if (currentUsers >= maxUsers) {
            return res.status(400).json({ 
                message: `Quota Exceeded: The customer's plan allows a maximum of ${maxUsers} user(s). They currently have ${currentUsers} active user(s).`
            });
        }

        // 3. Insert User
        const hashedPassword = await bcrypt.hash(Password, 10);

        const insertQuery = `
            INSERT INTO \`User\` (
                EmailID, Name, Password, Role, Customer_ID, Customer, is_active, account_status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, 1, 'ACTIVE', NOW())
        `;
        await pool.query(insertQuery, [
            EmailID, 
            Name, 
            hashedPassword, 
            Role, 
            Customer_ID, 
            Customer || null
        ]);

        await logActivity(req.user.id, req.user.email, 'customer_user_created', { emailID: EmailID, name: Name, role: Role, customer_id: Customer_ID }, req.ip);
        res.status(201).json({ message: 'User created successfully' });

    } catch (err) {
        console.error("Create customer user error:", err);
        res.status(500).json({ message: 'Internal server error' });
    }
});

// PUT /api/customer-users/:email
router.put('/:email', verifyToken, requirePermission('customers.edit'), async (req, res) => {
    const { email } = req.params;
    const { Name, Role, account_status, Password, Customer_ID } = req.body;

    if (!Customer_ID) {
        return res.status(400).json({ message: 'Customer ID is required' });
    }

    try {
        const [existing] = await pool.query('SELECT EmailID, Password FROM `User` WHERE EmailID = ? AND Customer_ID = ?', [email, Customer_ID]);
        if (existing.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }

        let is_active = 1;
        if (account_status === 'INACTIVE' || account_status === 'SUSPENDED') {
            is_active = 0;
        }

        let finalPassword = existing[0].Password;
        if (Password && Password.trim() !== '') {
            finalPassword = await bcrypt.hash(Password, 10);
        }

        const updateQuery = `
            UPDATE \`User\`
            SET Name = ?, Role = ?, account_status = ?, is_active = ?, Password = ?
            WHERE EmailID = ? AND Customer_ID = ?
        `;
        await pool.query(updateQuery, [Name || null, Role || null, account_status || 'ACTIVE', is_active, finalPassword, email, Customer_ID]);

        // Inactive users must not receive push notifications: remove their Logistic FCM tokens
        if (is_active === 0) {
            try {
                await pool.query("DELETE FROM fcm_details WHERE email = ? AND app = 'Logistic'", [email]);
            } catch (fcmErr) {
                console.error("Failed to remove FCM tokens on user deactivation:", fcmErr);
            }
        }

        // Clear active sessions to enforce new role/status
        try {
            const [sessions] = await pool.query('SELECT token FROM active_sessions WHERE email = ?', [email]);
            
            for (const session of sessions) {
                const redisKey = `session:${session.token}`;
                await redisClient.del(redisKey);
            }
            
            await pool.query('DELETE FROM active_sessions WHERE email = ?', [email]);
        } catch (sessionErr) {
            console.error("Failed to clear session on user update:", sessionErr);
        }

        await logActivity(req.user.id, req.user.email, 'customer_user_updated', { emailID: email, name: Name, role: Role, account_status, customer_id: Customer_ID }, req.ip);
        res.json({ message: 'User updated successfully' });
    } catch (err) {
        console.error("Update customer user error:", err);
        res.status(500).json({ message: 'Internal server error' });
    }
});

// DELETE /api/customer-users/:email
router.delete('/:email', verifyToken, requirePermission('customers.edit'), async (req, res) => {
    const { email } = req.params;
    const { Customer_ID } = req.query;

    if (!Customer_ID) {
        return res.status(400).json({ message: 'Customer ID is required' });
    }

    try {
        const [existing] = await pool.query('SELECT EmailID FROM `User` WHERE EmailID = ? AND Customer_ID = ?', [email, Customer_ID]);
        if (existing.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }

        await pool.query('DELETE FROM `User` WHERE EmailID = ? AND Customer_ID = ?', [email, Customer_ID]);
        await logActivity(req.user.id, req.user.email, 'customer_user_deleted', { emailID: email, customer_id: Customer_ID }, req.ip);
        res.json({ message: 'User deleted successfully' });
    } catch (err) {
        console.error("Delete customer user error:", err);
        res.status(500).json({ message: 'Internal server error' });
    }
});

module.exports = router;
