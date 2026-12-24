const express = require('express');
const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');
const { verifyToken } = require('../middleware/auth');
const { logActivity } = require('../config/helpers');

const router = express.Router();

// Helper function to sync entitlements from an invoice line items
async function syncEntitlementsFromInvoice(invoiceId, customerId, items, conn = null) {
    const db = conn || pool;
    if (!invoiceId || !customerId || !items || items.length === 0) return;

    for (const item of items) {
        const qty = parseFloat(item.quantity || item.totalPrice || item.total || 1);
        const itemUnit = item.unit || 'Piece';
        const itemType = (item.item_type || item.type || 'device').toLowerCase();
        // A kit line is only the printed name; its parts are separate rows and get their own quota
        if (itemType === 'kit') continue;
        const refId = item.device_id || item.item_reference_id || null;
        const itemName = item.description || item.name || 'Item';

        // Check if an entitlement already exists for this invoice line item
        const [existing] = await db.query(
            "SELECT id FROM subscription_entitlements WHERE invoice_id = ? AND item_name = ? AND unit = ?",
            [invoiceId, itemName, itemUnit]
        );

        if (existing.length === 0) {
            const entId = uuidv4();
            await db.query(
                `INSERT INTO subscription_entitlements 
                 (id, customer_id, invoice_id, item_type, item_reference_id, item_name, total_quantity, unit, status)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
                [entId, customerId, invoiceId, itemType, refId, itemName, qty, itemUnit]
            );
        } else {
            // Update total quantity if confirmed invoice is edited
            await db.query(
                "UPDATE subscription_entitlements SET total_quantity = ? WHERE id = ?",
                [qty, existing[0].id]
            );
        }
    }
}

// ─── GET CUSTOMER ENTITLEMENTS (WITH USAGE & AVAILABLE CALCULATION) ───────────
router.get('/customer/:customerId', verifyToken, async (req, res) => {
    try {
        const { customerId } = req.params;

        const [entitlements] = await pool.query(
            `SELECT * FROM subscription_entitlements WHERE customer_id = ? AND status = 'active' ORDER BY created_at DESC`,
            [customerId]
        );

        // Calculate active usage for each entitlement
        const results = await Promise.all(entitlements.map(async (ent) => {
            const [allocRows] = await pool.query(
                `SELECT 
                    COALESCE(SUM(quantity), 0) as used_quantity
                 FROM subscription_allocations 
                 WHERE entitlement_id = ? AND status = 'active'`,
                [ent.id]
            );

            const [allocations] = await pool.query(
                `SELECT * FROM subscription_allocations WHERE entitlement_id = ? ORDER BY allocated_at DESC`,
                [ent.id]
            );

            const total = parseFloat(ent.total_quantity || 0);
            const used = parseFloat(allocRows[0].used_quantity || 0);
            const available = Math.max(0, total - used);

            return {
                ...ent,
                total_quantity: total,
                used_quantity: used,
                available_quantity: available,
                allocations
            };
        }));

        res.json(results);
    } catch (err) {
        console.error("Error fetching customer entitlements:", err);
        res.status(500).json({ message: "Failed to fetch customer entitlements" });
    }
});

// ─── GET CONSOLIDATED CUSTOMER QUOTA USAGE SUMMARY ───────────────────────────
router.get('/customer/:customerId/usage', verifyToken, async (req, res) => {
    try {
        const { customerId } = req.params;

        const [entitlements] = await pool.query(
            `SELECT * FROM subscription_entitlements WHERE customer_id = ? AND status = 'active'`,
            [customerId]
        );

        // Group by item_name + unit
        const summaryMap = {};

        for (const ent of entitlements) {
            const [allocRows] = await pool.query(
                `SELECT COALESCE(SUM(quantity), 0) as used_quantity
                 FROM subscription_allocations 
                 WHERE entitlement_id = ? AND status = 'active'`,
                [ent.id]
            );

            const key = `${ent.item_name || ent.item_type}|${ent.unit}`;
            if (!summaryMap[key]) {
                summaryMap[key] = {
                    item_name: ent.item_name || ent.item_type,
                    item_type: ent.item_type,
                    unit: ent.unit,
                    total: 0,
                    used: 0,
                    available: 0
                };
            }

            const t = parseFloat(ent.total_quantity || 0);
            const u = parseFloat(allocRows[0].used_quantity || 0);
            summaryMap[key].total += t;
            summaryMap[key].used += u;
        }

        const summaryList = Object.values(summaryMap).map(s => {
            s.available = Math.max(0, s.total - s.used);
            s.percentage = s.total > 0 ? Math.min(100, Math.round((s.used / s.total) * 100)) : 0;
            return s;
        });

        res.json(summaryList);
    } catch (err) {
        console.error("Error fetching customer usage summary:", err);
        res.status(500).json({ message: "Failed to fetch customer usage summary" });
    }
});

// ─── ALLOCATE QUOTA (TRANSACTIONAL & UNIT-SAFE) ────────────────────────────────
router.post('/allocate', verifyToken, async (req, res) => {
    const {
        entitlement_id,
        customer_id,
        item_id,
        item_identifier,
        quantity = 1,
        unit,
        reference_type,
        reference_id,
        reference_name
    } = req.body;

    if (!entitlement_id || !customer_id) {
        return res.status(400).json({ message: "entitlement_id and customer_id are required" });
    }

    const allocQty = parseFloat(quantity);
    if (allocQty <= 0) {
        return res.status(400).json({ message: "Allocation quantity must be greater than zero" });
    }

    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();

        // Lock entitlement row for concurrency
        const [entRows] = await conn.query(
            "SELECT * FROM subscription_entitlements WHERE id = ? AND customer_id = ? FOR UPDATE",
            [entitlement_id, customer_id]
        );

        if (entRows.length === 0) {
            await conn.rollback();
            return res.status(404).json({ message: "Entitlement not found for this customer" });
        }

        const ent = entRows[0];

        // Unit validation
        if (unit && ent.unit && unit.toLowerCase() !== ent.unit.toLowerCase()) {
            await conn.rollback();
            return res.status(400).json({
                message: `Unit mismatch: Entitlement is in '${ent.unit}' but requested allocation is in '${unit}'`
            });
        }

        // Calculate active usage
        const [usedRows] = await conn.query(
            "SELECT COALESCE(SUM(quantity), 0) as used_qty FROM subscription_allocations WHERE entitlement_id = ? AND status = 'active' FOR UPDATE",
            [entitlement_id]
        );

        const totalQty = parseFloat(ent.total_quantity || 0);
        const usedQty = parseFloat(usedRows[0].used_qty || 0);
        const availQty = Math.max(0, totalQty - usedQty);

        if (allocQty > availQty) {
            await conn.rollback();
            return res.status(400).json({
                message: `Insufficient quota. Available: ${availQty} ${ent.unit}, Requested: ${allocQty} ${ent.unit}`,
                available: availQty,
                requested: allocQty
            });
        }

        // For serialized items (e.g. IMEI / SIM / Device ID), prevent double allocation
        if (item_id) {
            const [existingActive] = await conn.query(
                "SELECT id, customer_id, reference_name FROM subscription_allocations WHERE item_id = ? AND status = 'active' FOR UPDATE",
                [item_id]
            );
            if (existingActive.length > 0) {
                await conn.rollback();
                return res.status(400).json({
                    message: `Device is already allocated to ${existingActive[0].reference_name || 'another assignment'}.`
                });
            }
        }

        // Insert active allocation
        const allocId = uuidv4();
        await conn.query(
            `INSERT INTO subscription_allocations 
             (id, entitlement_id, customer_id, item_type, item_id, item_identifier, quantity, unit, reference_type, reference_id, reference_name, status, allocated_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
            [
                allocId, entitlement_id, customer_id, ent.item_type,
                item_id || null, item_identifier || null, allocQty, ent.unit,
                reference_type || null, reference_id || null, reference_name || null,
                req.user?.email || 'admin'
            ]
        );

        await conn.commit();
        await logActivity(req.user?.id, req.user?.email, 'quota_allocated', { allocId, entitlement_id, customer_id, allocQty, unit: ent.unit }, req.ip);

        res.status(201).json({
            message: "Quota allocated successfully",
            allocationId: allocId,
            allocated_quantity: allocQty,
            unit: ent.unit,
            remaining_available: availQty - allocQty
        });
    } catch (err) {
        await conn.rollback();
        console.error("Allocation transaction error:", err);
        res.status(500).json({ message: "Failed to allocate quota" });
    } finally {
        conn.release();
    }
});

// ─── RELEASE ALLOCATION (OPTION A: RESTORE QUOTA INSTANTLY) ───────────────────
router.post('/release', verifyToken, async (req, res) => {
    const { allocation_id, release_quantity } = req.body;

    if (!allocation_id) {
        return res.status(400).json({ message: "allocation_id is required" });
    }

    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();

        const [allocRows] = await conn.query(
            "SELECT * FROM subscription_allocations WHERE id = ? FOR UPDATE",
            [allocation_id]
        );

        if (allocRows.length === 0) {
            await conn.rollback();
            return res.status(404).json({ message: "Allocation record not found" });
        }

        const alloc = allocRows[0];
        if (alloc.status === 'released') {
            await conn.rollback();
            return res.status(400).json({ message: "Allocation has already been released" });
        }

        const currentQty = parseFloat(alloc.quantity || 0);
        const relQty = release_quantity ? parseFloat(release_quantity) : currentQty;

        if (relQty <= 0 || relQty > currentQty) {
            await conn.rollback();
            return res.status(400).json({ message: `Release quantity must be between 0.01 and ${currentQty}` });
        }

        if (relQty < currentQty) {
            // Partial release: update active allocation to remaining quantity, insert released row for audit
            const newActiveQty = currentQty - relQty;
            await conn.query(
                "UPDATE subscription_allocations SET quantity = ? WHERE id = ?",
                [newActiveQty, alloc.id]
            );

            const relId = uuidv4();
            await conn.query(
                `INSERT INTO subscription_allocations 
                 (id, entitlement_id, customer_id, item_type, item_id, item_identifier, quantity, unit, reference_type, reference_id, reference_name, status, released_at, released_by)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'released', NOW(), ?)`,
                [
                    relId, alloc.entitlement_id, alloc.customer_id, alloc.item_type,
                    alloc.item_id, alloc.item_identifier, relQty, alloc.unit,
                    alloc.reference_type, alloc.reference_id, alloc.reference_name,
                    req.user?.email || 'admin'
                ]
            );
        } else {
            // Full release: mark existing allocation as released
            await conn.query(
                "UPDATE subscription_allocations SET status = 'released', released_at = NOW(), released_by = ?",
                [req.user?.email || 'admin', alloc.id]
            );
        }

        await conn.commit();
        await logActivity(req.user?.id, req.user?.email, 'quota_released', { allocation_id, released_qty: relQty, unit: alloc.unit }, req.ip);

        res.json({
            message: "Allocation released successfully. Quota is now available again.",
            allocation_id: alloc.id,
            released_quantity: relQty,
            unit: alloc.unit
        });
    } catch (err) {
        await conn.rollback();
        console.error("Release transaction error:", err);
        res.status(500).json({ message: "Failed to release allocation" });
    } finally {
        conn.release();
    }
});

// ─── GET AUDIT ALLOCATION HISTORY FOR CUSTOMER ─────────────────────────────────
router.get('/customer/:customerId/allocations', verifyToken, async (req, res) => {
    try {
        const { customerId } = req.params;
        const [allocations] = await pool.query(
            `SELECT a.*, e.item_name 
             FROM subscription_allocations a
             LEFT JOIN subscription_entitlements e ON a.entitlement_id = e.id
             WHERE a.customer_id = ? 
             ORDER BY a.allocated_at DESC`,
            [customerId]
        );
        res.json(allocations);
    } catch (err) {
        console.error("Error fetching allocation audit history:", err);
        res.status(500).json({ message: "Failed to fetch allocation audit history" });
    }
});

module.exports = {
    router,
    syncEntitlementsFromInvoice
};
