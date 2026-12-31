const express = require('express');
const pool = require('../config/db');
const { verifyToken, requirePermission } = require('../middleware/auth');

const router = express.Router();

router.get('/', verifyToken, requirePermission('logs.view'), async (req, res) => {
    const search = req.query.search || ''; // email or action search
    const action = req.query.action || ''; // specific action filter
    const user = req.query.user || ''; // one person's activity (portal_users.id)
    const page = parseInt(req.query.page || '1', 10);
    const limit = parseInt(req.query.limit || '20', 10);
    const offset = (page - 1) * limit;

    try {
        let whereClauses = [];
        let params = [];

        if (search) {
            whereClauses.push("(user_email LIKE ? OR action LIKE ?)");
            const searchParam = `%${search}%`;
            params.push(searchParam, searchParam);
        }

        if (action) {
            whereClauses.push("action = ?");
            params.push(action);
        }

        if (user) {
            whereClauses.push("user_id = ?");
            params.push(String(user));
        }

        const whereString = whereClauses.length > 0 ? "WHERE " + whereClauses.join(" AND ") : "";

        // Total count
        const countQuery = `SELECT COUNT(*) AS total FROM \`portal_activity_logs\` ${whereString}`;
        const [countResult] = await pool.query(countQuery, params);
        const total = countResult[0].total;

        // Paginated logs
        const logsQuery = `
            SELECT id, user_id, user_email, action, details, ip_address, created_at
            FROM \`portal_activity_logs\`
            ${whereString}
            ORDER BY created_at DESC
            LIMIT ? OFFSET ?
        `;
        const [rows] = await pool.query(logsQuery, [...params, limit, offset]);

        const parsedRows = rows.map(r => {
            let detailsObj = null;
            if (r.details) {
                try {
                    detailsObj = typeof r.details === 'string' ? JSON.parse(r.details) : r.details;
                } catch (_) {
                    detailsObj = r.details;
                }
            }
            return {
                ...r,
                details: detailsObj
            };
        });

        res.json({
            data: parsedRows,
            pagination: {
                total,
                page,
                limit,
                pages: Math.ceil(total / limit)
            }
        });
    } catch (err) {
        console.error("Fetch activity logs error:", err.message);
        res.status(500).json({ message: 'Internal server error fetching logs' });
    }
});

module.exports = router;
