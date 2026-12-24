const express = require('express');
const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');
const { verifyToken, requirePermission } = require('../middleware/auth');
const { logActivity } = require('../config/helpers');

const router = express.Router();

// Kit create / edit / delete: anyone with devices.create, and Project Coordinators
const canManageKits = (req, res, next) => (
    req.user?.role === 'Project Coordinator' ? next() : requirePermission('devices.create')(req, res, next)
);

// Kits / packages: one invoice line (display_name, e.g. "GPS Tracker") made of several catalog
// items (e.g. Rover + Relay + SIM). Tables: device_kits, device_kit_items (sql/portal_schema.sql).

// Kits with their parts. Each part carries the catalog item's name, type, HSN, unit and price
// so the invoice form can build the kit line without another request.
async function loadKits({ activeOnly = false, id = null } = {}, db = pool) {
    const where = [];
    const params = [];
    if (activeOnly) where.push('k.is_active = 1');
    if (id) { where.push('k.id = ?'); params.push(id); }
    const [kits] = await db.query(
        `SELECT * FROM \`device_kits\` k ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY k.name ASC`,
        params
    );
    if (kits.length === 0) return [];

    const [parts] = await db.query(`
        SELECT ki.kit_id, ki.device_id, ki.quantity, ki.sort_order,
               d.name, d.type, d.hsn_code, d.sac_code, COALESCE(d.default_unit, 'Piece') AS unit,
               (SELECT MAX(COALESCE(i.sell_price, 0)) FROM \`device_inventory\` i WHERE i.device_id = d.id) AS price
        FROM \`device_kit_items\` ki
        LEFT JOIN \`devices\` d ON d.id = ki.device_id
        WHERE ki.kit_id IN (?)
        ORDER BY ki.sort_order ASC
    `, [kits.map(k => k.id)]);

    return kits.map(k => ({
        ...k,
        items: parts
            .filter(p => p.kit_id === k.id)
            .map(p => ({
                device_id: p.device_id,
                name: p.name || 'Removed item',
                type: p.type || null,
                hsn_code: p.hsn_code || p.sac_code || null,
                unit: p.unit,
                price: parseFloat(p.price || 0),
                quantity: Number(p.quantity) || 1
            }))
    }));
}

// Validates the kit form; returns { error } or { kit } with clean values
async function readKitBody(body) {
    const name = String(body?.name || '').trim();
    const displayName = String(body?.display_name || '').trim();
    const hsnCode = String(body?.hsn_code || '').trim() || null;
    const rawPrice = body?.default_price;
    const defaultPrice = rawPrice === '' || rawPrice === null || rawPrice === undefined ? null : parseFloat(rawPrice);
    const items = Array.isArray(body?.items) ? body.items : [];

    if (!name) return { error: 'Kit name is required' };
    if (name.length > 255) return { error: 'Kit name is too long' };
    if (!displayName) return { error: 'Invoice name is required' };
    if (displayName.length > 255) return { error: 'Invoice name is too long' };
    if (defaultPrice !== null && (isNaN(defaultPrice) || defaultPrice < 0)) return { error: 'Default price must be 0 or more' };
    if (items.length === 0) return { error: 'Add at least one item to the kit' };

    const cleanItems = [];
    for (const item of items) {
        const deviceId = String(item?.device_id || '').trim();
        const quantity = parseInt(item?.quantity, 10);
        if (!deviceId) return { error: 'Select an item for every row' };
        if (!Number.isInteger(quantity) || quantity < 1) return { error: 'Quantity must be at least 1 for every item' };
        if (cleanItems.some(i => i.device_id === deviceId)) return { error: 'The same item is added twice. Increase its quantity instead.' };
        cleanItems.push({ device_id: deviceId, quantity });
    }

    const [found] = await pool.query('SELECT id FROM `devices` WHERE id IN (?)', [cleanItems.map(i => i.device_id)]);
    if (found.length !== cleanItems.length) return { error: 'One or more selected items no longer exist in the catalog' };

    // The kit line is saved without a device_id, and several quota/stock queries match such lines
    // to the catalog by name. An Invoice Name equal to a catalog item or plan name would be counted twice.
    const [sameName] = await pool.query(
        `SELECT name FROM \`devices\` WHERE LOWER(TRIM(name)) = LOWER(?)
         UNION SELECT plan_name FROM \`subscription_plans\` WHERE LOWER(TRIM(plan_name)) = LOWER(?)`,
        [displayName, displayName]
    );
    if (sameName.length > 0) {
        return { error: `"${displayName}" is already the name of a catalog item or plan. Use a different Invoice Name (e.g. "GPS Tracker Kit").` };
    }

    return {
        kit: {
            name,
            display_name: displayName,
            hsn_code: hsnCode,
            default_price: defaultPrice,
            is_active: body?.is_active === false || body?.is_active === 0 ? 0 : 1,
            items: cleanItems
        }
    };
}

async function insertKitItems(conn, kitId, items) {
    const values = items.map((item, index) => [uuidv4(), kitId, item.device_id, item.quantity, index]);
    await conn.query('INSERT INTO `device_kit_items` (id, kit_id, device_id, quantity, sort_order) VALUES ?', [values]);
}

// ─── LIST (also used by the invoice form) ────────────────────────────────────
router.get('/', verifyToken, async (req, res) => {
    try {
        res.json(await loadKits({ activeOnly: req.query.active === '1' }));
    } catch (err) {
        if (err.code === 'ER_NO_SUCH_TABLE') return res.json([]);
        console.error('Fetch kits error:', err);
        res.status(500).json({ message: 'Failed to fetch kits' });
    }
});

// ─── CREATE ──────────────────────────────────────────────────────────────────
router.post('/', verifyToken, canManageKits, async (req, res) => {
    const { error, kit } = await readKitBody(req.body);
    if (error) return res.status(400).json({ message: error });

    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const id = uuidv4();
        await conn.query(
            'INSERT INTO `device_kits` (id, name, display_name, hsn_code, default_price, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [id, kit.name, kit.display_name, kit.hsn_code, kit.default_price, kit.is_active, req.user?.id || null]
        );
        await insertKitItems(conn, id, kit.items);
        await conn.commit();

        await logActivity(req.user?.id, req.user?.email, 'kit_created', { kitId: id, name: kit.name }, req.ip);
        const [saved] = await loadKits({ id });
        res.status(201).json(saved);
    } catch (err) {
        await conn.rollback();
        console.error('Create kit error:', err);
        res.status(500).json({ message: 'Failed to create kit' });
    } finally {
        conn.release();
    }
});

// ─── UPDATE ──────────────────────────────────────────────────────────────────
// Invoices already made keep their own copy of the parts, so editing a kit only affects new lines
router.put('/:id', verifyToken, canManageKits, async (req, res) => {
    const { id } = req.params;
    const { error, kit } = await readKitBody(req.body);
    if (error) return res.status(400).json({ message: error });

    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const [result] = await conn.query(
            'UPDATE `device_kits` SET name = ?, display_name = ?, hsn_code = ?, default_price = ?, is_active = ? WHERE id = ?',
            [kit.name, kit.display_name, kit.hsn_code, kit.default_price, kit.is_active, id]
        );
        if (result.affectedRows === 0) {
            await conn.rollback();
            return res.status(404).json({ message: 'Kit not found' });
        }
        await conn.query('DELETE FROM `device_kit_items` WHERE kit_id = ?', [id]);
        await insertKitItems(conn, id, kit.items);
        await conn.commit();

        await logActivity(req.user?.id, req.user?.email, 'kit_updated', { kitId: id, name: kit.name }, req.ip);
        const [saved] = await loadKits({ id });
        res.json(saved);
    } catch (err) {
        await conn.rollback();
        console.error('Update kit error:', err);
        res.status(500).json({ message: 'Failed to update kit' });
    } finally {
        conn.release();
    }
});

// ─── DELETE ──────────────────────────────────────────────────────────────────
// Invoice lines made from the kit keep their name and parts; only the kit template goes away
router.delete('/:id', verifyToken, canManageKits, async (req, res) => {
    const { id } = req.params;
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        await conn.query('DELETE FROM `device_kit_items` WHERE kit_id = ?', [id]);
        const [result] = await conn.query('DELETE FROM `device_kits` WHERE id = ?', [id]);
        if (result.affectedRows === 0) {
            await conn.rollback();
            return res.status(404).json({ message: 'Kit not found' });
        }
        await conn.commit();

        await logActivity(req.user?.id, req.user?.email, 'kit_deleted', { kitId: id }, req.ip);
        res.json({ message: 'Kit deleted' });
    } catch (err) {
        await conn.rollback();
        console.error('Delete kit error:', err);
        res.status(500).json({ message: 'Failed to delete kit' });
    } finally {
        conn.release();
    }
});

module.exports = router;
module.exports.loadKits = loadKits;
