const express = require('express');
const bcrypt = require('bcrypt');
const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');
const { createToken, verifyToken, requirePermission, userHasPermission, getRolePermissions, clearPermissionsCache, clearUserCache } = require('../middleware/auth');
const { roleName, savedNames } = require('../utils/roles');

// Roles a portal user can hold
const VALID_PORTAL_ROLES = ['Super Admin', 'Sales Admin', 'Sales Executive', 'Support Team', 'Technician', 'Admin', 'Developer', 'Read Only Viewer'];
// The only role a user with just "users.invite_technician" (e.g. Admin) may create
const TECHNICIAN_ROLE = 'Technician';
const { logActivity } = require('../config/helpers');
const { withMobileNumbers, readMobileNumber, saveMobileNumber } = require('../services/staffPhone');
const { withPhotos } = require('../services/staffPhoto');

const router = express.Router();
router.use(require('./staffPhotos')); // /me/profile, /me/photo and /users/:id/photo

// ─── LOGIN ───────────────────────────────────────────────────────────────────
router.post('/login', async (req, res) => {
    const { email, password } = req.body;

    if (!email || !password) {
        return res.status(400).json({ message: 'Email and password are required' });
    }

    try {
        const [rows] = await pool.query(
            "SELECT * FROM `portal_users` WHERE email = ? LIMIT 1",
            [email]
        );

        if (rows.length === 0) {
            return res.status(401).json({ message: 'Invalid credentials' });
        }

        const user = rows[0];

        if (!user.is_active) {
            return res.status(403).json({ message: 'Your account has been deactivated' });
        }

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            return res.status(401).json({ message: 'Invalid credentials' });
        }

        const token = createToken(user);

        // Track action
        await logActivity(user.id, user.email, 'login', { ip: req.ip }, req.ip);

        // Set Cookie — lifetime matches JWT expiry (30 days)
        res.cookie('portal_token', token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'Strict',
            maxAge: 30 * 24 * 60 * 60 * 1000 // 30 days
        });

        res.json({
            token,
            user: {
                id: user.id,
                email: user.email,
                name: user.name,
                role: roleName(user.role)
            }
        });
    } catch (err) {
        console.error("Login route error:", err.code || '', err.message);
        res.status(500).json({ message: 'Internal server error during login' });
    }
});

// ─── CURRENT USER SESSION ────────────────────────────────────────────────────
router.get('/me', verifyToken, async (req, res) => {
    try {
        const permissions = await getRolePermissions(req.user.role);
        res.json({
            user: {
                id: req.user.id,
                email: req.user.email,
                name: req.user.name,
                role: req.user.role
            },
            permissions
        });
    } catch (err) {
        console.error("Session retrieval error:", err.message);
        res.status(500).json({ message: 'Internal server error during session retrieval' });
    }
});

// ─── ONLINE / OFFLINE ────────────────────────────────────────────────────────
// Online = the technician can be given new jobs. Only technicians have it, and each sets their own.
const technicianOnly = (req, res, next) => (req.user.role === TECHNICIAN_ROLE
    ? next()
    : res.status(403).json({ message: 'Only technicians can go online or offline' }));

router.get('/me/online', verifyToken, technicianOnly, async (req, res) => {
    try {
        const [[row]] = await pool.query("SELECT is_online FROM `portal_users` WHERE id = ? LIMIT 1", [req.user.id]);
        res.json({ is_online: Boolean(row?.is_online) });
    } catch (err) {
        console.error("Fetch online status error:", err.message);
        res.status(500).json({ message: 'Internal server error fetching the online status' });
    }
});

router.put('/me/online', verifyToken, technicianOnly, async (req, res) => {
    const { is_online } = req.body;
    if (typeof is_online !== 'boolean') {
        return res.status(400).json({ message: 'is_online must be true or false' });
    }
    try {
        await pool.query("UPDATE `portal_users` SET is_online = ? WHERE id = ?", [is_online ? 1 : 0, req.user.id]);
        res.json({ is_online });
    } catch (err) {
        console.error("Update online status error:", err.message);
        res.status(500).json({ message: 'Internal server error updating the online status' });
    }
});

// ─── LOGOUT ──────────────────────────────────────────────────────────────────
router.post('/logout', verifyToken, async (req, res) => {
    try {
        await logActivity(req.user.id, req.user.email, 'logout', {}, req.ip);
        res.clearCookie('portal_token');
        res.json({ message: 'Logged out successfully' });
    } catch (err) {
        console.error("Logout error:", err.message);
        res.status(500).json({ message: 'Internal server error' });
    }
});

// ─── GET PORTAL USERS ────────────────────────────────────────────────────────
router.get('/users', verifyToken, requirePermission(['users.view', 'users.invite_technician']), async (req, res) => {
    try {
        // Technician-only users (can invite technicians but not any role, e.g. Admin)
        // see the technician list only, even if they also hold users.view
        const canInviteAnyRole = await userHasPermission(req.user, 'users.invite');
        const canInviteTechnician = await userHasPermission(req.user, 'users.invite_technician');
        const technicianOnly = !canInviteAnyRole && canInviteTechnician;
        const canViewAll = !technicianOnly && await userHasPermission(req.user, 'users.view');
        const [rows] = canViewAll
            ? await pool.query(
                "SELECT id, email, name, role, is_active, is_online, created_at FROM `portal_users` ORDER BY created_at DESC"
            )
            : await pool.query(
                "SELECT id, email, name, role, is_active, is_online, created_at FROM `portal_users` WHERE role = ? ORDER BY created_at DESC",
                [TECHNICIAN_ROLE]
            );
        res.json(await withPhotos(await withMobileNumbers(rows.map(u => ({ ...u, role: roleName(u.role) })))));
    } catch (err) {
        console.error("Fetch users error:", err.message);
        res.status(500).json({ message: 'Internal server error fetching users' });
    }
});

// ─── SALES STAFF (Super Admin): customers added and documents made by each one ───
router.get('/users/sales-summary', verifyToken, async (req, res) => {
    if (req.user.role !== 'Super Admin') {
        return res.status(403).json({ message: 'Only a Super Admin can open the sales staff list' });
    }
    try {
        const [rows] = await pool.query(`
            SELECT u.id, u.name, u.email, u.role, u.is_active, u.created_at,
                   COALESCE(d.proformas, 0) as proformas,
                   COALESCE(d.invoices, 0) as invoices,
                   COALESCE(d.invoice_value, 0) as invoice_value,
                   d.last_invoice_at,
                   (SELECT COUNT(*) FROM portal_activity_logs l WHERE l.user_id = u.id AND l.action = 'customer_create') as customers
            FROM portal_users u
            LEFT JOIN (
                SELECT created_by,
                       SUM(document_type = 'proforma') as proformas,
                       SUM(document_type <> 'proforma') as invoices,
                       SUM(CASE WHEN document_type <> 'proforma' THEN total_amount ELSE 0 END) as invoice_value,
                       MAX(CASE WHEN document_type <> 'proforma' THEN created_at END) as last_invoice_at
                FROM (SELECT created_by, COALESCE(document_type, 'invoice') as document_type, total_amount, created_at
                      FROM portal_invoices WHERE status NOT IN ('cancelled', 'declined', 'rejected')) docs
                GROUP BY created_by
            ) d ON d.created_by = u.id
            WHERE u.role IN ('Sales Admin', 'Sales Executive')
            ORDER BY u.name`);
        const staff = rows.map(r => ({ ...r, proformas: Number(r.proformas), invoices: Number(r.invoices), invoice_value: Number(r.invoice_value) }));
        res.json(await withPhotos(await withMobileNumbers(staff)));
    } catch (err) {
        console.error("Fetch sales staff error:", err.message);
        res.status(500).json({ message: 'Failed to load the sales staff' });
    }
});

// ─── GET ASSIGNABLE USERS ────────────────────────────────────────────────────
// Lightweight list of active staff for coordinator/developer/technician pickers.
// Any logged-in user may read it; full staff management stays behind users.view.
router.get('/users/assignable', verifyToken, async (req, res) => {
    try {
        const [rows] = await pool.query(
            "SELECT id, email, name, role, is_active, is_online FROM `portal_users` WHERE is_active = 1 ORDER BY name ASC"
        );
        res.json(await withPhotos(rows.map(u => ({ ...u, role: roleName(u.role) }))));
    } catch (err) {
        console.error("Fetch assignable users error:", err.message);
        res.status(500).json({ message: 'Internal server error fetching users' });
    }
});

// ─── INVITE PORTAL USER ──────────────────────────────────────────────────────
router.post('/users', verifyToken, requirePermission(['users.invite', 'users.invite_technician']), async (req, res) => {
    const { email, password, name, role } = req.body;

    if (!email || !password || !name || !role) {
        return res.status(400).json({ message: 'All fields are required' });
    }

    if (!VALID_PORTAL_ROLES.includes(role)) {
        return res.status(400).json({ message: 'Invalid role specified' });
    }

    try {
        // Without full users.invite, only Technician accounts may be created
        const canInviteAnyRole = await userHasPermission(req.user, 'users.invite');
        if (!canInviteAnyRole && role !== TECHNICIAN_ROLE) {
            return res.status(403).json({ message: 'You can only invite users with the Technician role' });
        }

        // Check if user already exists
        const [existing] = await pool.query("SELECT id FROM `portal_users` WHERE email = ? LIMIT 1", [email]);
        if (existing.length > 0) {
            return res.status(400).json({ message: 'User with this email already exists' });
        }

        const mobile = req.body.mobile_number ? await readMobileNumber(req.body.mobile_number) : null;
        if (mobile?.problem) return res.status(400).json({ message: mobile.problem });

        const id = uuidv4();
        const hashedPassword = await bcrypt.hash(password, 10);

        await pool.query(
            `INSERT INTO \`portal_users\` (\`id\`, \`email\`, \`password\`, \`name\`, \`role\`, \`is_active\`)
             VALUES (?, ?, ?, ?, ?, 1)`,
            [id, email, hashedPassword, name, role]
        );
        if (mobile) await saveMobileNumber(id, mobile.value);

        await logActivity(req.user.id, req.user.email, 'user_invite', { invitee: email, role }, req.ip);

        res.status(201).json({
            message: 'User invited successfully',
            user: { id, email, name, role, is_active: 1 }
        });
    } catch (err) {
        console.error("Invite user error:", err.message);
        res.status(500).json({ message: 'Internal server error inviting user' });
    }
});

// Full permission → any user; 'users.invite_technician' (e.g. Admin) → Technician accounts only
const allowTechnicianManager = (fullPermission) => async (req, res, next) => {
    try {
        if (await userHasPermission(req.user, fullPermission)) return next();
        if (await userHasPermission(req.user, 'users.invite_technician')) {
            const [[target]] = await pool.query("SELECT role FROM `portal_users` WHERE id = ? LIMIT 1", [req.params.id]);
            if (target?.role === 'Technician') return next();
            return res.status(403).json({ message: 'You can only manage Technician accounts' });
        }
        return res.status(403).json({ message: `Forbidden: You do not have permission to perform this action (${fullPermission})` });
    } catch (err) {
        return res.status(503).json({ message: 'Unable to verify permissions right now. Please try again.' });
    }
};

// ─── EDIT PORTAL USER ────────────────────────────────────────────────────────
router.put('/users/:id', verifyToken, allowTechnicianManager('users.invite'), async (req, res) => {
    const { id } = req.params;
    const { name, email } = req.body;

    if (!name || !email) {
        return res.status(400).json({ message: 'Name and email are required' });
    }

    try {
        // Check if email is taken by another user
        const [existing] = await pool.query("SELECT id FROM `portal_users` WHERE email = ? AND id != ? LIMIT 1", [email, id]);
        if (existing.length > 0) {
            return res.status(400).json({ message: 'Email is already used by another user' });
        }

        const mobile = req.body.mobile_number !== undefined ? await readMobileNumber(req.body.mobile_number) : null;
        if (mobile?.problem) return res.status(400).json({ message: mobile.problem });

        await pool.query(
            "UPDATE `portal_users` SET name = ?, email = ? WHERE id = ?",
            [name, email, id]
        );
        if (mobile) await saveMobileNumber(id, mobile.value);
        clearUserCache(id);

        await logActivity(req.user.id, req.user.email, 'user_update', { target_id: id, email, name }, req.ip);

        res.json({ message: 'User updated successfully' });
    } catch (err) {
        console.error("Edit user error:", err.message);
        res.status(500).json({ message: 'Internal server error updating user' });
    }
});

// ─── UPDATE USER STATUS ──────────────────────────────────────────────────────
router.put('/users/:id/status', verifyToken, allowTechnicianManager('users.status'), async (req, res) => {
    const { id } = req.params;
    const { is_active } = req.body;

    if (is_active === undefined) {
        return res.status(400).json({ message: 'is_active is required' });
    }

    try {
        // Prevent deactivating own account
        if (id === req.user.id) {
            return res.status(400).json({ message: 'You cannot change your own status' });
        }

        const [userCheck] = await pool.query("SELECT email, role FROM `portal_users` WHERE id = ?", [id]);
        if (userCheck.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }

        await pool.query(
            "UPDATE `portal_users` SET is_active = ? WHERE id = ?",
            [is_active ? 1 : 0, id]
        );
        clearUserCache(id);

        await logActivity(req.user.id, req.user.email, is_active ? 'user_activated' : 'user_deactivated', { user_id: id, email: userCheck[0].email }, req.ip);

        res.json({ message: 'User status updated successfully' });
    } catch (err) {
        console.error("Update user status error:", err.message);
        res.status(500).json({ message: 'Internal server error updating user' });
    }
});

// ─── UPDATE USER ROLE ────────────────────────────────────────────────────────
router.put('/users/:id/role', verifyToken, requirePermission('users.status'), async (req, res) => {
    const { id } = req.params;
    const { role } = req.body;

    const validRoles = ['Super Admin', 'Sales Admin', 'Sales Executive', 'Support Team', 'Technician', 'Admin', 'Developer', 'Read Only Viewer'];
    if (!role || !validRoles.includes(role)) {
        return res.status(400).json({ message: 'Invalid role selection' });
    }

    try {
        // Prevent changing own role
        if (id === req.user.id) {
            return res.status(400).json({ message: 'You cannot change your own role' });
        }

        const [userCheck] = await pool.query("SELECT email, role FROM `portal_users` WHERE id = ?", [id]);
        if (userCheck.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }

        await pool.query(
            "UPDATE `portal_users` SET role = ? WHERE id = ?",
            [role, id]
        );
        clearUserCache(id);

        await logActivity(req.user.id, req.user.email, 'user_role_updated', { user_id: id, email: userCheck[0].email, oldRole: roleName(userCheck[0].role), newRole: role }, req.ip);

        res.json({ message: 'User role updated successfully' });
    } catch (err) {
        console.error("Update user role error:", err.message);
        res.status(500).json({ message: 'Internal server error updating user role' });
    }
});

// ─── RESET USER PASSWORD ─────────────────────────────────────────────────────
router.post('/users/:id/reset-password', verifyToken, allowTechnicianManager('users.status'), async (req, res) => {
    const { id } = req.params;
    const { password } = req.body;

    if (!password || password.length < 6) {
        return res.status(400).json({ message: 'Password must be at least 6 characters long' });
    }

    try {
        const [userCheck] = await pool.query("SELECT email FROM `portal_users` WHERE id = ?", [id]);
        if (userCheck.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        await pool.query("UPDATE `portal_users` SET password = ? WHERE id = ?", [hashedPassword, id]);

        await logActivity(req.user.id, req.user.email, 'user_password_reset', { user_id: id, email: userCheck[0].email }, req.ip);

        res.json({ message: 'Password reset completed successfully' });
    } catch (err) {
        console.error("Reset password error:", err.message);
        res.status(500).json({ message: 'Internal server error resetting password' });
    }
});

// ─── GET ALL ROLES & PERMISSIONS ─────────────────────────────────────────────
router.get('/roles', verifyToken, requirePermission('users.view'), async (req, res) => {
    try {
        const [rows] = await pool.query("SELECT * FROM `portal_role_permissions`");
        const rolesObj = {};
        // 'Admin' wins over a row saved under its old name
        rows.sort((a, b) => (a.role === roleName(a.role)) - (b.role === roleName(b.role))).forEach(r => {
            rolesObj[roleName(r.role)] = typeof r.permissions === 'string' ? JSON.parse(r.permissions) : r.permissions;
        });
        res.json(rolesObj);
    } catch (err) {
        console.error("Get roles permissions error:", err.message);
        res.status(500).json({ message: 'Internal server error' });
    }
});

// ─── UPDATE ROLE PERMISSIONS ─────────────────────────────────────────────────
router.put('/roles/permissions', verifyToken, requirePermission('users.invite'), async (req, res) => {
    const { role, permissions } = req.body;

    if (!role || !Array.isArray(permissions)) {
        return res.status(400).json({ message: 'Invalid payload' });
    }

    // Super Admin permissions should remain wildcard
    if (role === 'Super Admin') {
        return res.status(400).json({ message: 'Super Admin permissions cannot be modified' });
    }

    try {
        const permissionsString = JSON.stringify(permissions);
        const [saved] = await pool.query("UPDATE `portal_role_permissions` SET permissions = ? WHERE role IN (?)", [permissionsString, savedNames(role)]);
        if (saved.affectedRows === 0) {
            await pool.query("INSERT INTO `portal_role_permissions` (role, permissions) VALUES (?, ?)", [role, permissionsString]);
        }

        clearPermissionsCache(role);

        await logActivity(req.user.id, req.user.email, 'role_permissions_updated', { role, permissions }, req.ip);

        res.json({ message: `Permissions for role ${role} updated successfully` });
    } catch (err) {
        console.error("Update permissions error:", err.message);
        res.status(500).json({ message: 'Internal server error updating role permissions' });
    }
});

module.exports = router;
