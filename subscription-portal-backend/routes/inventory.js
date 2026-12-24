const express = require('express');
const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');
const { verifyToken, requirePermission } = require('../middleware/auth');
const { logActivity, recordInventoryHistory } = require('../config/helpers');
const { toISTDateTime } = require('../utils/istDateTime');


const router = express.Router();

// History + activity log rows for newly inwarded items: one INSERT per table for all items,
// both run together. The DB is ~250 ms away, so one query per item made large inwards slow.
// Failures are logged, not thrown (same as recordInventoryHistory / logActivity).
function recordInwardEntries(entries, req) {
    const now = new Date();
    const createdBy = req.user?.email || req.user?.id || null;
    return Promise.all([
        pool.query(`
            INSERT INTO device_inventory_history (
                id, device_id, inventory_id, customer_id, created_at, created_by, status, remarks, replaced_inventory_id
            ) VALUES ?
        `, [entries.map(e => [uuidv4(), e.device_id, e.inventory_id, e.customer_id || null, now, createdBy, 'In Stock', e.remarks, null])])
            .catch(err => console.error("Failed to record inventory history:", err.message)),
        pool.query(
            "INSERT INTO `portal_activity_logs` (`id`, `user_id`, `user_email`, `action`, `details`, `ip_address`) VALUES ?",
            [entries.map(e => [uuidv4(), req.user.id, req.user.email, 'inventory_inwarded', JSON.stringify(e.log), req.ip])]
        ).catch(err => console.error("Failed to log activity to database:", err.message))
    ]);
}

// Units that can be assigned to a project or used as a replacement (refurbished units included)
const ASSIGNABLE_STATUSES_SQL = "'In Stock', 'Refurbished'";

// ─── INVENTORY: GET ALL ────────────────────────────────────────────────────────
router.get('/', verifyToken, requirePermission('devices.view'), async (req, res) => {
    try {
        const query = `
            SELECT 
                inv.*,
                COALESCE(inv.hsn_code, dev.hsn_code) as hsn_code,
                COALESCE(inv.sac_code, dev.sac_code) as sac_code,
                COALESCE(inv.tax_type, dev.tax_type, 'goods') as tax_type,
                COALESCE(inv.gst_rate, dev.gst_rate, 18.00) as gst_rate,
                COALESCE(inv.is_taxable, dev.is_taxable, 1) as is_taxable,
                dev.name as device_name,
                dev.type as device_type_name,
                dev.is_serialized as device_is_serialized,
                dev.default_unit as device_default_unit,
                c.Name as customer_name,
                dp.truck_id as assigned_truck_id,
                dp.Customer_ID as assigned_customer_id,
                dp.portal_invoice_id as assigned_invoice_id,
                ac.Name as assigned_customer_name,
                t.\`Truck Number\` as assigned_truck_number,
                pi.invoice_number as assigned_invoice_number,
                dp.installed_at,
                dp.expires_at,
                dp.sim_expiry_date
            FROM device_inventory inv
            JOIN devices dev ON inv.device_id = dev.id
            LEFT JOIN hexaennea_logistics_customers c ON inv.customer_id = c.id
            LEFT JOIN device_purchase dp ON ((inv.sim_number IS NULL OR inv.sim_number = '') AND dp.inventory_id = inv.id) OR (inv.sim_number IS NOT NULL AND inv.sim_number != '' AND dp.sim_number = inv.sim_number)
            LEFT JOIN hexaennea_logistics_customers ac ON dp.Customer_ID = ac.id
            LEFT JOIN truck_details t ON dp.truck_id = t.id
            LEFT JOIN portal_invoices pi ON dp.portal_invoice_id = pi.id
            ORDER BY inv.created_at DESC, dp.installed_at IS NULL, dp.installed_at DESC
        `;
        const [rows] = await pool.query(query);

        // A SIM can match several device_purchase rows (e.g. reassigned), which duplicated the
        // inventory item. Keep one row per item: the most recent assignment, ordered first above.
        const seen = new Set();
        const inventory = rows.filter(item => !seen.has(item.id) && seen.add(item.id));

        // "Last Used" date: latest time the unit came back In Stock through a device deactivation (Returned)
        const [returns] = await pool.query(`
            SELECT JSON_UNQUOTE(JSON_EXTRACT(details, '$.inventory_id')) AS inventory_id, MAX(created_at) AS returned_at
            FROM portal_activity_logs
            WHERE action = 'device_deactivated' AND JSON_UNQUOTE(JSON_EXTRACT(details, '$.reason')) = 'Returned'
            GROUP BY inventory_id
        `);
        const returnedAtMap = new Map(returns.map(r => [String(r.inventory_id), r.returned_at]));
        inventory.forEach(item => { item.last_used_at = returnedAtMap.get(String(item.id)) || null; });

        let inStock = 0;
        let assigned = 0;
        let defective = 0;
        let refurbished = 0;

        inventory.forEach(item => {
            const q = Number(item.quantity_available ?? item.quantity ?? 1);
            if (item.status === 'In Stock') inStock += q;
            else if (item.status === 'Assigned') assigned += q;
            else if (item.status === 'Defective') defective += q;
            else if (item.status === 'Refurbished') refurbished += q;
        });

        res.json({
            inventory,
            metrics: {
                total: inventory.length,
                inStock,
                assigned,
                defective,
                refurbished
            }
        });
    } catch (err) {
        console.error("Fetch inventory error:", err.message);
        res.status(500).json({ message: 'Internal server error fetching inventory' });
    }
});

// ─── INVENTORY: GET AVAILABLE DEVICES ──────────────────────────────────────────
router.get('/available', verifyToken, async (req, res) => {
    try {
        const query = `
            SELECT 
                inv.id, inv.status, inv.imei_number, inv.mac_id, inv.bought_price, inv.sell_price, inv.cgst_percentage, inv.sgst_percentage, inv.ownership_type, inv.customer_id, inv.unit_type, inv.quantity, inv.quantity_available, inv.item_type,
                COALESCE(inv.hsn_code, dev.hsn_code) as hsn_code,
                COALESCE(inv.sac_code, dev.sac_code) as sac_code,
                COALESCE(inv.tax_type, dev.tax_type, 'goods') as tax_type,
                COALESCE(inv.gst_rate, dev.gst_rate, 18.00) as gst_rate,
                COALESCE(inv.is_taxable, dev.is_taxable, 1) as is_taxable,
                dev.id as device_id, dev.name as device_name, dev.type as device_type_name,
                c.Name as customer_name
            FROM device_inventory inv
            JOIN devices dev ON inv.device_id = dev.id
            LEFT JOIN hexaennea_logistics_customers c ON inv.customer_id = c.id
            WHERE inv.status IN (${ASSIGNABLE_STATUSES_SQL}) AND dev.type != 'SIM'
            ORDER BY dev.name ASC
        `;
        const [inventory] = await pool.query(query);
        res.json(inventory);
    } catch (err) {
        console.error("Fetch available inventory error:", err.message);
        res.status(500).json({ message: 'Internal server error fetching available inventory' });
    }
});

// ─── INVENTORY: GET AVAILABLE SIMS ─────────────────────────────────────────────
router.get('/available-sims', verifyToken, async (req, res) => {
    try {
        const query = `
            SELECT 
                inv.id, inv.status, inv.sim_number, inv.sim_provider, inv.bought_price, inv.sell_price, inv.ownership_type, inv.customer_id, inv.unit_type, inv.quantity, inv.quantity_available, inv.item_type,
                COALESCE(inv.hsn_code, dev.hsn_code) as hsn_code,
                COALESCE(inv.sac_code, dev.sac_code) as sac_code,
                COALESCE(inv.tax_type, dev.tax_type, 'goods') as tax_type,
                COALESCE(inv.gst_rate, dev.gst_rate, 18.00) as gst_rate,
                COALESCE(inv.is_taxable, dev.is_taxable, 1) as is_taxable,
                dev.id as device_id, dev.name as device_name,
                c.Name as customer_name
            FROM device_inventory inv
            LEFT JOIN devices dev ON inv.device_id = dev.id
            LEFT JOIN hexaennea_logistics_customers c ON inv.customer_id = c.id
            WHERE inv.status IN (${ASSIGNABLE_STATUSES_SQL}) AND dev.type = 'SIM'
            ORDER BY inv.sim_number ASC
        `;
        const [sims] = await pool.query(query);
        res.json(sims);
    } catch (err) {
        console.error("Fetch available sims error:", err.message);
        res.status(500).json({ message: 'Internal server error fetching available sims' });
    }
});

// ─── INVENTORY: INWARD ITEM ───────────────────────────────────────────────────
router.post('/', verifyToken, requirePermission('devices.create'), async (req, res) => {
    const {
        device_id,
        item_type = 'device',
        is_serialized = true,
        identifiers,
        quantity,
        unit_type = 'Piece',
        sim_provider,
        bought_from,
        bought_price,
        sell_price,
        cgst_percentage,
        sgst_percentage,
        is_sim,
        ownership_type,
        customer_id,
        tax_type,
        hsn_code,
        sac_code,
        gst_rate,
        is_taxable,
        update_master = true
    } = req.body;

    if (!device_id) {
        return res.status(400).json({ message: 'Item Model is required' });
    }

    const effectiveItemType = item_type || (is_sim ? 'sim' : 'device');
    const effectiveTaxType = tax_type || (effectiveItemType === 'service' ? 'service' : 'goods');
    const finalHsn = effectiveTaxType === 'goods' ? (hsn_code || null) : null;
    const finalSac = effectiveTaxType === 'service' ? (sac_code || null) : null;
    const finalGstRate = gst_rate !== undefined ? Number(gst_rate) : (Number(cgst_percentage || 0) + Number(sgst_percentage || 0) || 18.00);
    const finalIsTaxable = is_taxable === false ? 0 : 1;

    // Derived CGST/SGST if not explicitly provided
    const numCgst = cgst_percentage !== undefined ? Number(cgst_percentage) : (finalGstRate / 2);
    const numSgst = sgst_percentage !== undefined ? Number(sgst_percentage) : (finalGstRate / 2);

    // Synchronize item master tax configuration if provided or requested.
    // Not awaited: the inward never waits for it (a locked model row made every save wait 50 s),
    // and the UPDATE only runs when a value actually changed (the SELECT takes no lock).
    if (update_master && device_id) {
        const master = [effectiveTaxType, finalHsn, finalSac, finalGstRate, finalIsTaxable, unit_type || 'Piece'];
        (async () => {
            const [[cur]] = await pool.query(
                "SELECT tax_type, hsn_code, sac_code, gst_rate, is_taxable, default_unit FROM devices WHERE id = ?",
                [device_id]
            );
            const current = cur ? [cur.tax_type, cur.hsn_code, cur.sac_code, Number(cur.gst_rate), Number(cur.is_taxable), cur.default_unit] : null;
            if (!current || current.every((v, i) => String(v ?? '') === String(master[i] ?? ''))) return;
            await pool.query(
                "UPDATE devices SET tax_type = ?, hsn_code = ?, sac_code = ?, gst_rate = ?, is_taxable = ?, default_unit = ? WHERE id = ?",
                [...master, device_id]
            );
        })().catch(mErr => console.warn('Failed to update device master tax config:', mErr.message));
    }

    const effectiveIsSerialized = (effectiveItemType === 'sim') ? true :
        (effectiveItemType === 'attachment' || effectiveItemType === 'accessory' || effectiveItemType === 'other') ? false :
            (is_serialized !== false);

    const numBoughtPrice = Number(bought_price) || 0;
    const numSellPrice = Number(sell_price) || 0;

    if (numBoughtPrice < 0 || numSellPrice < 0 || numCgst < 0 || numSgst < 0) {
        return res.status(400).json({ message: 'Prices and GST percentages cannot be negative' });
    }

    if (effectiveIsSerialized) {
        if (!identifiers || !Array.isArray(identifiers) || identifiers.length === 0) {
            return res.status(400).json({ message: `At least one ${is_sim || effectiveItemType === 'sim' ? 'SIM' : 'IMEI/Serial'} number is required` });
        }

        let uniqueIdentifiers;
        let valuesToCheck;
        const isSimType = is_sim || effectiveItemType === 'sim';

        if (isSimType) {
            // Each SIM needs its IMEI: identifiers = [{ sim_number, imei }]
            const map = new Map();
            identifiers.forEach(ident => {
                const sim_number = (typeof ident === 'string' ? ident : (ident.sim_number || '')).toString().trim();
                const imei = (typeof ident === 'string' ? '' : (ident.imei || '')).toString().trim();
                if (sim_number && !map.has(sim_number)) {
                    map.set(sim_number, { sim_number, imei });
                }
            });
            uniqueIdentifiers = Array.from(map.values());
            const missingImei = uniqueIdentifiers.filter(s => !s.imei).map(s => s.sim_number);
            if (missingImei.length > 0) {
                return res.status(400).json({ message: `IMEI number is required for SIM: ${missingImei.join(', ')}` });
            }
            // SIM number: digits only, at most 12
            const invalidSims = uniqueIdentifiers.filter(s => !/^\d{1,12}$/.test(s.sim_number)).map(s => s.sim_number);
            if (invalidSims.length > 0) {
                return res.status(400).json({ message: `SIM number must be digits only, max 12 digits: ${invalidSims.join(', ')}` });
            }
            valuesToCheck = uniqueIdentifiers.map(s => s.sim_number);
        } else {
            const map = new Map();
            identifiers.forEach(ident => {
                const imei = typeof ident === 'string' ? ident : ident.imei;
                const mac_id = typeof ident === 'string' ? null : (ident.mac_id || null);
                if (!map.has(imei)) {
                    map.set(imei, { imei, mac_id });
                }
            });
            uniqueIdentifiers = Array.from(map.values());
            valuesToCheck = uniqueIdentifiers.map(i => i.imei);
        }

        try {
            const checkColumn = isSimType ? 'sim_number' : 'imei_number';
            const [existingItems] = await pool.query(`SELECT ${checkColumn} FROM device_inventory WHERE ${checkColumn} IN (?)`, [valuesToCheck]);

            if (existingItems.length > 0) {
                const duplicates = existingItems.map(item => item[checkColumn]);
                return res.status(400).json({
                    message: `Duplicate ${isSimType ? 'SIM' : 'IMEI/Serial'} numbers found: ${duplicates.join(', ')}`
                });
            }

            const values = [];
            const logs = [];
            const createdAt = toISTDateTime(); // created_at as IST time; the DB clock runs on UTC

            uniqueIdentifiers.forEach(ident => {
                const id = uuidv4();
                const isCod = ownership_type === 'Customer Own Device';
                const imeiVal = isSimType ? ident.imei : (typeof ident === 'string' ? ident : ident.imei);
                const simVal = isSimType ? ident.sim_number : null;
                const macVal = isSimType ? null : (typeof ident === 'string' ? null : ident.mac_id);

                values.push([
                    id,
                    device_id,
                    imeiVal,
                    macVal,
                    simVal,
                    isSimType ? sim_provider : null,
                    bought_from || null,
                    isCod ? 0 : numBoughtPrice,
                    isCod ? 0 : numSellPrice,
                    isCod ? 0 : numCgst,
                    isCod ? 0 : numSgst,
                    'In Stock',
                    ownership_type || 'Company',
                    isCod ? (customer_id || null) : null,
                    unit_type || 'Piece',
                    1.00,
                    1.00,
                    effectiveItemType,
                    effectiveTaxType,
                    finalHsn,
                    finalSac,
                    finalGstRate,
                    finalIsTaxable,
                    createdAt
                ]);
                logs.push({ id, device_id });
            });

            await pool.query(`
                INSERT INTO device_inventory (
                    id, device_id, imei_number, mac_id, sim_number, sim_provider,
                    bought_from, bought_price, sell_price, cgst_percentage, sgst_percentage,
                    status, ownership_type, customer_id, unit_type, quantity, quantity_available, item_type,
                    tax_type, hsn_code, sac_code, gst_rate, is_taxable, created_at
                ) VALUES ?
            `, [values]);

            const { replacing_inventory_id, remarks: inwardRemarks } = req.body || {};
            const entries = values.map((val, i) => ({
                device_id: val[1],
                inventory_id: val[0],
                customer_id: val[13],
                remarks: replacing_inventory_id && i === 0
                    ? (inwardRemarks || `Replacement item for defective unit (${replacing_inventory_id})`)
                    : (inwardRemarks || 'Inwarded to stock'),
                log: logs[i]
            }));
            await Promise.all([
                replacing_inventory_id && pool.query(
                    "UPDATE device_inventory_history SET replaced_inventory_id = ? WHERE inventory_id = ? AND status = 'Defective' ORDER BY created_at DESC LIMIT 1",
                    [values[0][0], replacing_inventory_id]
                ),
                recordInwardEntries(entries, req)
            ]);

            res.status(201).json({ message: `${uniqueIdentifiers.length} item(s) inwarded successfully` });
        } catch (err) {
            console.error("Inward inventory error:", err.message);
            res.status(500).json({ message: 'Internal server error inwarding inventory' });
        }
    } else {
        // Non-serialized inventory flow (quantity-based attachments / accessories)
        const qtyNum = Number(quantity);
        if (!qtyNum || qtyNum <= 0) {
            return res.status(400).json({ message: 'Quantity is required and must be greater than 0' });
        }
        if (!unit_type) {
            return res.status(400).json({ message: 'Unit Type is required' });
        }

        try {
            const id = uuidv4();
            const isCod = ownership_type === 'Customer Own Device';

            await pool.query(`
                INSERT INTO device_inventory (
                    id, device_id, imei_number, mac_id, sim_number, sim_provider,
                    bought_from, bought_price, sell_price, cgst_percentage, sgst_percentage,
                    status, ownership_type, customer_id, unit_type, quantity, quantity_available, item_type,
                    tax_type, hsn_code, sac_code, gst_rate, is_taxable, created_at
                ) VALUES (?, ?, NULL, NULL, NULL, NULL, ?, ?, ?, ?, ?, 'In Stock', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [
                id,
                device_id,
                bought_from || null,
                isCod ? 0 : numBoughtPrice,
                isCod ? 0 : numSellPrice,
                isCod ? 0 : numCgst,
                isCod ? 0 : numSgst,
                ownership_type || 'Company',
                isCod ? (customer_id || null) : null,
                unit_type,
                qtyNum,
                qtyNum,
                effectiveItemType,
                effectiveTaxType,
                finalHsn,
                finalSac,
                finalGstRate,
                finalIsTaxable,
                toISTDateTime() // created_at as IST time; the DB clock runs on UTC
            ]);

            const { replacing_inventory_id, remarks: inwardRemarks } = req.body || {};
            await Promise.all([
                replacing_inventory_id && pool.query(
                    "UPDATE device_inventory_history SET replaced_inventory_id = ? WHERE inventory_id = ? AND status = 'Defective' ORDER BY created_at DESC LIMIT 1",
                    [id, replacing_inventory_id]
                ),
                recordInwardEntries([{
                    device_id,
                    inventory_id: id,
                    customer_id: isCod ? (customer_id || null) : null,
                    remarks: replacing_inventory_id
                        ? (inwardRemarks || `Replacement item for defective unit (${replacing_inventory_id})`)
                        : (inwardRemarks || 'Inwarded to stock'),
                    log: { id, device_id, quantity: qtyNum }
                }], req)
            ]);
            res.status(201).json({ message: `Inwarded ${qtyNum} ${unit_type}(s) successfully` });
        } catch (err) {
            console.error("Inward non-serialized inventory error:", err.message);
            res.status(500).json({ message: 'Internal server error inwarding inventory' });
        }
    }
});

// ─── INVENTORY: UPDATE STATUS ─────────────────────────────────────────────────
router.put('/:id/status', verifyToken, requirePermission('devices.edit'), async (req, res) => {
    const { id } = req.params;
    const { status, remarks } = req.body;

    const allowedStatuses = ['In Stock', 'Assigned', 'Defective', 'Refurbished'];
    if (!allowedStatuses.includes(status)) {
        return res.status(400).json({ message: 'Invalid status' });
    }

    try {
        const [rows] = await pool.query("SELECT id, device_id, customer_id, status FROM device_inventory WHERE id = ?", [id]);
        if (rows.length === 0) return res.status(404).json({ message: 'Inventory item not found' });
        const item = rows[0];

        const cleanRemarks = remarks ? String(remarks).trim() : null;
        await pool.query(
            "UPDATE device_inventory SET status = ?, remarks = COALESCE(?, remarks) WHERE id = ?",
            [status, cleanRemarks, id]
        );

        await recordInventoryHistory(pool, {
            device_id: item.device_id,
            inventory_id: id,
            customer_id: item.customer_id,
            created_by: req.user?.email || req.user?.id,
            status,
            remarks: cleanRemarks,
            replaced_inventory_id: null
        });

        await logActivity(req.user.id, req.user.email, 'inventory_status_updated', { id, status, remarks: cleanRemarks }, req.ip);
        res.json({ message: `Inventory status updated to ${status} successfully` });
    } catch (err) {
        console.error("Update inventory status error:", err.message);
        res.status(500).json({ message: 'Internal server error updating inventory status' });
    }
});

// ─── INVENTORY: BULK DELETE ITEMS ───────────────────────────────────────────────
router.post('/bulk-delete', verifyToken, requirePermission('devices.delete'), async (req, res) => {
    const { ids } = req.body;
    if (!ids || !Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ message: 'No items selected' });
    }

    try {
        const [rows] = await pool.query("SELECT id, status FROM device_inventory WHERE id IN (?)", [ids]);
        if (rows.length === 0) return res.status(404).json({ message: 'Items not found' });

        const assignedItems = rows.filter(r => r.status === 'Assigned');
        if (assignedItems.length > 0) {
            return res.status(400).json({ message: 'Cannot delete assigned items. Please unselect them and try again.' });
        }

        await pool.query("DELETE FROM device_inventory WHERE id IN (?)", [ids]);

        for (const id of ids) {
            await logActivity(req.user.id, req.user.email, 'inventory_item_deleted', { id }, req.ip);
        }

        res.json({ message: `${ids.length} item(s) deleted successfully` });
    } catch (err) {
        console.error("Bulk delete inventory error:", err.message);
        res.status(500).json({ message: 'Internal server error deleting items' });
    }
});

// ─── INVENTORY: DELETE ITEM ───────────────────────────────────────────────────
router.delete('/:id', verifyToken, requirePermission('devices.delete'), async (req, res) => {
    const { id } = req.params;
    try {
        const [rows] = await pool.query("SELECT status FROM device_inventory WHERE id = ?", [id]);
        if (rows.length === 0) return res.status(404).json({ message: 'Item not found' });
        if (rows[0].status === 'Assigned') return res.status(400).json({ message: 'Cannot delete an assigned item' });

        await pool.query("DELETE FROM device_inventory WHERE id = ?", [id]);
        await logActivity(req.user.id, req.user.email, 'inventory_item_deleted', { id }, req.ip);
        res.json({ message: 'Item deleted successfully' });
    } catch (err) {
        console.error("Delete inventory error:", err.message);
        res.status(500).json({ message: 'Internal server error deleting item' });
    }
});

// ─── INVENTORY: EDIT ITEM ─────────────────────────────────────────────────────
router.put('/:id', verifyToken, requirePermission('devices.edit'), async (req, res) => {
    const { id } = req.params;
    const { bought_price, sell_price, bought_from, mac_id, remarks } = req.body;
    try {
        const updateParams = [bought_price || 0, sell_price || 0, bought_from || null];
        let sql = "UPDATE device_inventory SET bought_price = ?, sell_price = ?, bought_from = ?";
        if (mac_id !== undefined) {
            sql += ", mac_id = ?";
            updateParams.push(mac_id || null);
        }
        if (remarks !== undefined) {
            sql += ", remarks = ?";
            updateParams.push(remarks ? String(remarks).trim() : null);
        }
        sql += " WHERE id = ?";
        updateParams.push(id);

        await pool.query(sql, updateParams);
        await logActivity(req.user.id, req.user.email, 'inventory_item_edited', { id }, req.ip);
        res.json({ message: 'Item updated successfully' });
    } catch (err) {
        console.error("Edit inventory error:", err.message);
        res.status(500).json({ message: 'Internal server error editing item' });
    }
});

// ─── INVENTORY: GET ITEM HISTORY ──────────────────────────────────────────────
router.get('/:id/history', verifyToken, requirePermission('devices.view'), async (req, res) => {
    const { id } = req.params;
    try {
        const [rows] = await pool.query(`
            SELECT h.*, dev.name as device_name, c.Name as customer_name
            FROM device_inventory_history h
            LEFT JOIN devices dev ON h.device_id = dev.id
            LEFT JOIN hexaennea_logistics_customers c ON h.customer_id = c.id
            WHERE h.inventory_id = ?
            ORDER BY h.created_at DESC
        `, [id]);
        res.json(rows);
    } catch (err) {
        console.error("Fetch item history error:", err.message);
        res.status(500).json({ message: 'Internal server error fetching item history' });
    }
});

module.exports = router;
