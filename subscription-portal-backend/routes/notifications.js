const express = require('express');
const pool = require('../config/db');
const { verifyToken, requirePermission, getRolePermissions } = require('../middleware/auth');

const router = express.Router();

// Broadcast notifications (no user_id) are only relevant to roles that work with
// that module, e.g. subscription activations should not reach technicians/coordinators.
const BROADCAST_TYPE_PERMISSIONS = {
    activation: 'purchases.view',
    upgrade: 'purchases.view',
    addon: 'addons.view'
};

// Returns the broadcast notification types the user's role may see
async function getVisibleBroadcastTypes(role) {
    const permissions = await getRolePermissions(role);
    const has = (perm) => permissions.includes('*')
        || permissions.includes(perm)
        || permissions.includes(`${perm.split('.')[0]}.*`);
    return Object.keys(BROADCAST_TYPE_PERMISSIONS).filter(type => has(BROADCAST_TYPE_PERMISSIONS[type]));
}

// ─── FETCH ALL PORTAL NOTIFICATIONS ──────────────────────────────────────────
// WHERE clause (and params) for the notifications this user can see, excluding ones they cleared
async function visibleNotificationsFilter(user) {
    const types = await getVisibleBroadcastTypes(user.role);
    const audience = types.length > 0
        ? { sql: "(n.user_id = ? OR (n.user_id IS NULL AND n.type IN (?)))", params: [user.id, types] }
        : { sql: "n.user_id = ?", params: [user.id] };
    return {
        sql: `${audience.sql} AND NOT EXISTS (
                SELECT 1 FROM \`portal_notification_dismissals\` d
                WHERE d.notification_id = n.id AND d.user_id = ?)`,
        params: [...audience.params, user.id]
    };
}

router.get('/', verifyToken, requirePermission('notifications.view'), async (req, res) => {
    try {
        const filter = await visibleNotificationsFilter(req.user);
        const [rows] = await pool.query(
            `SELECT n.* FROM \`portal_notifications\` n WHERE ${filter.sql} ORDER BY n.created_at DESC LIMIT 50`,
            filter.params
        );
        res.json(rows);
    } catch (err) {
        console.error("Fetch notifications error:", err.message);
        res.status(500).json({ message: 'Internal server error' });
    }
});

// ─── MARK NOTIFICATION AS READ ───────────────────────────────────────────────
router.put('/:id/read', verifyToken, requirePermission('notifications.view'), async (req, res) => {
    const { id } = req.params;
    try {
        // Only one this user can actually see
        const filter = await visibleNotificationsFilter(req.user);
        await pool.query(
            `UPDATE \`portal_notifications\` n SET n.is_read = 1 WHERE n.id = ? AND ${filter.sql}`,
            [id, ...filter.params]
        );
        res.json({ message: 'Notification marked as read' });
    } catch (err) {
        console.error("Mark notification read error:", err.message);
        res.status(500).json({ message: 'Internal server error' });
    }
});

// ─── MARK ALL AS READ ────────────────────────────────────────────────────────
router.put('/read-all', verifyToken, requirePermission('notifications.view'), async (req, res) => {
    try {
        // Only mark what this user can actually see, not every user's notifications
        const filter = await visibleNotificationsFilter(req.user);
        await pool.query(
            `UPDATE \`portal_notifications\` n SET n.is_read = 1 WHERE ${filter.sql}`,
            filter.params
        );
        res.json({ message: 'All notifications marked as read' });
    } catch (err) {
        console.error("Mark all read error:", err.message);
        res.status(500).json({ message: 'Internal server error' });
    }
});

// ─── CLEAR ALL (for the current user only) ───────────────────────────────────
router.post('/clear-all', verifyToken, requirePermission('notifications.view'), async (req, res) => {
    try {
        const filter = await visibleNotificationsFilter(req.user);
        await pool.query(
            `INSERT IGNORE INTO \`portal_notification_dismissals\` (notification_id, user_id)
             SELECT n.id, ? FROM \`portal_notifications\` n WHERE ${filter.sql}`,
            [req.user.id, ...filter.params]
        );
        res.json({ message: 'Notifications cleared' });
    } catch (err) {
        console.error("Clear notifications error:", err.message);
        res.status(500).json({ message: 'Internal server error' });
    }
});

// ─── CLEAR ONE (for the current user only) ───────────────────────────────────
router.post('/:id/dismiss', verifyToken, requirePermission('notifications.view'), async (req, res) => {
    try {
        await pool.query(
            "INSERT IGNORE INTO `portal_notification_dismissals` (notification_id, user_id) VALUES (?, ?)",
            [req.params.id, req.user.id]
        );
        res.json({ message: 'Notification cleared' });
    } catch (err) {
        console.error("Dismiss notification error:", err.message);
        res.status(500).json({ message: 'Internal server error' });
    }
});

// ─── DELETE NOTIFICATION ─────────────────────────────────────────────────────
router.delete('/:id', verifyToken, requirePermission('notifications.clear'), async (req, res) => {
    const { id } = req.params;
    try {
        await pool.query("DELETE FROM `portal_notifications` WHERE id = ?", [id]);
        res.json({ message: 'Notification removed' });
    } catch (err) {
        console.error("Delete notification error:", err.message);
        res.status(500).json({ message: 'Internal server error' });
    }
});

module.exports = router;
