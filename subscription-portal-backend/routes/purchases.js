const express = require('express');
const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');
const { verifyToken, requirePermission, userHasPermission } = require('../middleware/auth');
const { logActivity, createNotification, getInvoiceSubscriptionPlans, isAssignedDeveloper } = require('../config/helpers');

const router = express.Router();

// Inserts an active plan purchase on the caller's connection (inside its transaction).
// Validity: lifetime plans run 75 years, others run validity_days from the start date.
// A purchase linked to an invoice is already billed ('invoiced'), so it is never offered for billing again.
async function insertPlanPurchase(connection, {
    Customer_ID, plan, starts_at, bought_price, cgst, sgst, gst_details, portal_invoice_id, truck_id, device_id
}) {
    const start = starts_at ? new Date(starts_at) : new Date();
    const end = new Date(start);
    if (plan.is_lifetime) {
        end.setFullYear(start.getFullYear() + 75);
    } else {
        end.setDate(start.getDate() + plan.validity_days);
    }

    const purchaseId = uuidv4();
    const price = bought_price !== undefined ? bought_price : plan.price;

    await connection.query(`
        INSERT INTO \`subscription_plan_purchases\` (
            \`id\`, \`Customer_ID\`, \`subscription_plan_id\`, \`device_id\`, \`bought_price\`,
            \`starts_at\`, \`ends_at\`, \`status\`, \`cgst\`, \`sgst\`, \`gst_details\`,
            \`portal_invoice_id\`, \`invoice_status\`, \`truck_id\`
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)
    `, [
        purchaseId, Customer_ID, plan.id, device_id || null, price, start, end,
        cgst || 0, sgst || 0, gst_details || null,
        portal_invoice_id || null, portal_invoice_id ? 'invoiced' : 'unbilled', truck_id || null
    ]);

    return { purchaseId, price, ends_at: end };
}

// What the customer was billed for a plan on an invoice: the line's net amount minus its share of any
// invoice-level discount, with GST at the invoice's rates. Subscription lines keep the plan id in
// device_id; older lines without it are matched by plan name. With `invoiceId` only that invoice is
// used; otherwise the customer's latest invoice of the plan, preferring one not yet linked to a purchase.
// Returns null when the plan is on no such invoice.
async function getInvoicedPlanPrice(db, { customerId, planId, planName, invoiceId = null }) {
    const [rows] = await db.query(`
        SELECT pi.id AS invoice_id, pi.invoice_number,
               pi.invoice_discount_amount, pi.cgst_percentage, pi.sgst_percentage,
               pii.net_amount, pii.total,
               (SELECT COALESCE(SUM(COALESCE(x.net_amount, x.total)), 0)
                  FROM \`portal_invoice_items\` x WHERE x.invoice_id = pi.id) AS items_net_total,
               EXISTS (SELECT 1 FROM \`subscription_plan_purchases\` spp
                        WHERE spp.portal_invoice_id = pi.id AND spp.subscription_plan_id = ?) AS already_linked
        FROM \`portal_invoices\` pi
        JOIN \`portal_invoice_items\` pii ON pii.invoice_id = pi.id
        WHERE pi.customer_id = ?
          AND (pii.device_id = ? OR (pii.device_id IS NULL AND LOWER(TRIM(pii.description)) = LOWER(TRIM(?))))
          AND COALESCE(pi.document_type, '') <> 'proforma'
          AND pi.status NOT IN ('cancelled', 'converted', 'declined', 'rejected')
          ${invoiceId ? 'AND pi.id = ?' : ''}
        ORDER BY already_linked ASC, pi.created_at DESC
        LIMIT 1
    `, [planId, customerId, planId, planName, ...(invoiceId ? [invoiceId] : [])]);

    if (rows.length === 0) return null;

    const r = rows[0];
    const itemNet = parseFloat(r.net_amount ?? r.total) || 0;
    const itemsTotal = parseFloat(r.items_net_total) || 0;
    const invDiscount = parseFloat(r.invoice_discount_amount) || 0;
    const discountShare = itemsTotal > 0 ? invDiscount * (itemNet / itemsTotal) : 0;
    const round2 = (n) => Math.round(n * 100) / 100;
    const amount = round2(Math.max(0, itemNet - discountShare));

    return {
        invoice_id: r.invoice_id,
        invoice_number: r.invoice_number,
        amount,
        cgst: round2(amount * (parseFloat(r.cgst_percentage) || 0) / 100),
        sgst: round2(amount * (parseFloat(r.sgst_percentage) || 0) / 100),
        already_linked: !!r.already_linked
    };
}

// ─── INVOICED PRICE FOR A PLAN ───────────────────────────────────────────────
// What the customer was actually billed for this plan, so activation uses the invoiced amount
// instead of the catalog price (see getInvoicedPlanPrice)
router.get('/invoiced-price', verifyToken, requirePermission('purchases.create'), async (req, res) => {
    const { customerId, planId } = req.query;
    if (!customerId || !planId) {
        return res.status(400).json({ message: 'customerId and planId are required' });
    }

    try {
        const [plans] = await pool.query("SELECT plan_name FROM `subscription_plans` WHERE id = ? LIMIT 1", [planId]);
        if (plans.length === 0) return res.status(404).json({ message: 'Plan not found' });

        const billed = await getInvoicedPlanPrice(pool, { customerId, planId, planName: plans[0].plan_name });
        res.json(billed ? { found: true, ...billed } : { found: false });
    } catch (err) {
        console.error('Fetch invoiced plan price error:', err.message);
        res.status(500).json({ message: 'Internal server error fetching invoiced price' });
    }
});

// Issuing a subscription needs purchases.create, except for the Developer assigned to the invoice,
// who may activate a plan billed on that invoice (Developer Board → Add Subscription Row)
async function canCreatePurchase(req, res, next) {
    try {
        if (await userHasPermission(req.user, 'purchases.create')) return next();
        const { portal_invoice_id, subscription_plan_id } = req.body || {};
        if (await isAssignedDeveloper(req.user, portal_invoice_id)) {
            const plans = await getInvoiceSubscriptionPlans(portal_invoice_id);
            if (plans.some(p => String(p.id) === String(subscription_plan_id))) return next();
            return res.status(403).json({ message: 'This plan is not on the invoice assigned to you' });
        }
        return res.status(403).json({ message: 'Forbidden: You do not have permission to perform this action (purchases.create)' });
    } catch (err) {
        console.error('Purchase permission check failed:', err.message);
        return res.status(503).json({ message: 'Unable to verify permissions right now. Please try again.' });
    }
}

// ─── PURCHASE SUBSCRIPTION (NEW PLAN ASSIGNMENT) ─────────────────────────────
router.post('/', verifyToken, canCreatePurchase, async (req, res) => {
    const { Customer_ID, subscription_plan_id, starts_at, bought_price, cgst, sgst, gst_details, portal_invoice_id, truck_id, device_id } = req.body;

    if (!Customer_ID || !subscription_plan_id) {
        return res.status(400).json({ message: 'Customer ID and subscription plan ID are required' });
    }

    const connection = await pool.getConnection();

    try {
        await connection.beginTransaction();

        // 1. Fetch details of the plan
        const [plans] = await connection.query(
            "SELECT * FROM `subscription_plans` WHERE id = ? LIMIT 1",
            [subscription_plan_id]
        );
        if (plans.length === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Plan not found' });
        }
        const plan = plans[0];

        // 2. Fetch customer details
        const [customers] = await connection.query(
            "SELECT Name FROM `hexaennea_logistics_customers` WHERE id = ? LIMIT 1",
            [Customer_ID]
        );
        if (customers.length === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Customer not found' });
        }
        const customer = customers[0];

        // One active plan per invoice (or per customer for a purchase not linked to an invoice);
        // changes go through Renew or Upgrade. FOR UPDATE stops two parallel requests from both passing.
        const [activePlans] = portal_invoice_id
            ? await connection.query(
                "SELECT id FROM `subscription_plan_purchases` WHERE portal_invoice_id = ? AND status = 'active' LIMIT 1 FOR UPDATE",
                [portal_invoice_id]
            )
            : await connection.query(
                "SELECT id FROM `subscription_plan_purchases` WHERE Customer_ID = ? AND status = 'active' LIMIT 1 FOR UPDATE",
                [Customer_ID]
            );
        if (activePlans.length > 0) {
            await connection.rollback();
            return res.status(409).json({
                message: portal_invoice_id
                    ? 'This invoice already has an active plan. Please use Renew or Upgrade instead.'
                    : 'This customer already has an active plan. Please use Renew or Upgrade instead.'
            });
        }

        // 3. Check invoice requirement
        if (!portal_invoice_id) {
            const [invoices] = await connection.query(
                "SELECT id FROM `portal_invoices` WHERE customer_id = ? LIMIT 1",
                [Customer_ID]
            );
            if (invoices.length === 0) {
                await connection.rollback();
                return res.status(403).json({ message: 'Activation denied. Please generate an invoice for this customer before activating a subscription.' });
            }
        }

        // 4. Activating a plan billed on an invoice: once per invoice, at the price and GST billed on it
        //    (the Developer Board sends no price; the Purchases page sends the invoiced price itself)
        let pricing = { bought_price, cgst, sgst };
        if (portal_invoice_id) {
            const [[linked]] = await connection.query(
                "SELECT id FROM `subscription_plan_purchases` WHERE portal_invoice_id = ? AND subscription_plan_id = ? LIMIT 1",
                [portal_invoice_id, plan.id]
            );
            if (linked) {
                await connection.rollback();
                return res.status(409).json({ message: `The "${plan.plan_name}" subscription has already been added for this invoice.` });
            }
            if (bought_price === undefined) {
                const billed = await getInvoicedPlanPrice(connection, {
                    customerId: Customer_ID, planId: plan.id, planName: plan.plan_name, invoiceId: portal_invoice_id
                });
                if (billed) pricing = { bought_price: billed.amount, cgst: billed.cgst, sgst: billed.sgst };
            }
        }

        // 5. Insert the active purchase (validity follows the plan)
        const { purchaseId, price } = await insertPlanPurchase(connection, {
            Customer_ID, plan, starts_at, ...pricing, gst_details, portal_invoice_id, truck_id, device_id
        });

        await connection.commit();

        // Audit & Alert
        await logActivity(req.user.id, req.user.email, 'subscription_purchased', {
            purchaseId, Customer_ID, companyName: customer.Name, planId: subscription_plan_id, planName: plan.plan_name, price
        }, req.ip);

        await createNotification(
            'New Subscription Activated',
            `Customer "${customer.Name}" is now active on plan "${plan.plan_name}".`,
            'activation',
            Customer_ID
        );

        res.status(201).json({ message: 'Subscription purchased and activated successfully', purchaseId });
    } catch (err) {
        await connection.rollback();
        console.error("Purchase subscription transaction failed:", err.message);
        res.status(500).json({ message: 'Internal server error processing purchase' });
    } finally {
        connection.release();
    }
});

// ─── RENEW SUBSCRIPTION ──────────────────────────────────────────────────────
router.post('/:id/renew', verifyToken, requirePermission('purchases.renew'), async (req, res) => {
    const { id } = req.params; // active subscription purchase id to renew
    const { renew_price, cgst, sgst, gst_details } = req.body;

    const connection = await pool.getConnection();

    try {
        await connection.beginTransaction();

        // 1. Fetch current purchase details
        const [purchases] = await connection.query(
            "SELECT * FROM `subscription_plan_purchases` WHERE id = ? LIMIT 1",
            [id]
        );
        if (purchases.length === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Subscription purchase not found' });
        }
        const purchase = purchases[0];

        // 2. Fetch plan details
        const [plans] = await connection.query(
            "SELECT * FROM `subscription_plans` WHERE id = ? LIMIT 1",
            [purchase.subscription_plan_id]
        );
        if (plans.length === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Plan details not found' });
        }
        const plan = plans[0];

        // 3. Fetch customer
        const [customers] = await connection.query(
            "SELECT Name FROM `hexaennea_logistics_customers` WHERE id = ? LIMIT 1",
            [purchase.Customer_ID]
        );
        const customerName = customers.length > 0 ? customers[0].Name : 'Unknown';

        // 4. Calculate new dates
        // If current subscription is active and has not expired, we stack the renewal!
        // Otherwise renewal starts from now.
        const currentEnd = new Date(purchase.ends_at);
        const now = new Date();
        const start = (purchase.status === 'active' && currentEnd > now) ? currentEnd : now;
        const end = new Date(start);

        if (plan.is_lifetime) {
            end.setFullYear(start.getFullYear() + 75);
        } else {
            end.setDate(start.getDate() + plan.validity_days);
        }

        const price = renew_price !== undefined ? renew_price : plan.price;
        const newPurchaseId = uuidv4();

        // Set previous one as expired/cancelled if it was already expired or to clean up
        // (only the plans of the same invoice; other invoices' plans stay active)
        if (purchase.status !== 'active') {
            await connection.query(
                "UPDATE `subscription_plan_purchases` SET status = 'expired' WHERE Customer_ID = ? AND portal_invoice_id <=> ? AND status = 'active'",
                [purchase.Customer_ID, purchase.portal_invoice_id]
            );
        } else {
            // If stacking, we just update the existing end date OR insert a stacked record.
            // Let's update the existing active purchase's end date, which is simpler and cleaner!
            await connection.query(
                "UPDATE `subscription_plan_purchases` SET ends_at = ?, bought_price = bought_price + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                [end, price, id]
            );

            await connection.commit();

            await logActivity(req.user.id, req.user.email, 'subscription_renewed', {
                purchaseId: id, Customer_ID: purchase.Customer_ID, companyName: customerName, planName: plan.plan_name, renewalPrice: price, newEndsAt: end
            }, req.ip);

            return res.json({ message: 'Subscription validity extended successfully', ends_at: end });
        }

        // Insert new active purchase record if previous was not active
        const insertQuery = `
            INSERT INTO \`subscription_plan_purchases\` (
                \`id\`, \`Customer_ID\`, \`subscription_plan_id\`, \`bought_price\`,
                \`starts_at\`, \`ends_at\`, \`status\`, \`cgst\`, \`sgst\`, \`gst_details\`
            ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
        `;

        await connection.query(insertQuery, [
            newPurchaseId, purchase.Customer_ID, purchase.subscription_plan_id, price, start, end,
            cgst || 0, sgst || 0, gst_details || null
        ]);

        await connection.commit();

        await logActivity(req.user.id, req.user.email, 'subscription_renewed_new_record', {
            purchaseId: newPurchaseId, Customer_ID: purchase.Customer_ID, companyName: customerName, planName: plan.plan_name, renewalPrice: price, ends_at: end
        }, req.ip);

        res.json({ message: 'Subscription renewed successfully', purchaseId: newPurchaseId, ends_at: end });
    } catch (err) {
        await connection.rollback();
        console.error("Renewal transaction failed:", err.message);
        res.status(500).json({ message: 'Internal server error processing renewal' });
    } finally {
        connection.release();
    }
});

// ─── SUSPEND / CANCEL / ACTIVATE MANUALLY ────────────────────────────────────
router.put('/:id/status', verifyToken, requirePermission('purchases.cancel'), async (req, res) => {
    const { id } = req.params;
    const { status } = req.body; // active, suspended, cancelled

    const validStatus = ['active', 'suspended', 'cancelled'];
    if (!status || !validStatus.includes(status)) {
        return res.status(400).json({ message: 'Invalid status selection' });
    }

    try {
        const [purchaseRows] = await pool.query(
            "SELECT Customer_ID, subscription_plan_id, portal_invoice_id FROM `subscription_plan_purchases` WHERE id = ? LIMIT 1",
            [id]
        );
        if (purchaseRows.length === 0) {
            return res.status(404).json({ message: 'Subscription purchase record not found' });
        }
        const purchase = purchaseRows[0];

        const [plans] = await pool.query("SELECT plan_name FROM `subscription_plans` WHERE id = ?", [purchase.subscription_plan_id]);
        const planName = plans.length > 0 ? plans[0].plan_name : 'Unknown';

        const [customers] = await pool.query("SELECT Name FROM `hexaennea_logistics_customers` WHERE id = ?", [purchase.Customer_ID]);
        const customerName = customers.length > 0 ? customers[0].Name : 'Unknown';

        // Same rule as a new purchase: one active plan per invoice (per customer when not linked to one)
        if (status === 'active') {
            const [activeRows] = purchase.portal_invoice_id
                ? await pool.query(
                    "SELECT id FROM `subscription_plan_purchases` WHERE portal_invoice_id = ? AND status = 'active' AND id != ? LIMIT 1",
                    [purchase.portal_invoice_id, id]
                )
                : await pool.query(
                    "SELECT id FROM `subscription_plan_purchases` WHERE Customer_ID = ? AND status = 'active' AND id != ? LIMIT 1",
                    [purchase.Customer_ID, id]
                );
            if (activeRows.length > 0) {
                return res.status(400).json({
                    message: purchase.portal_invoice_id
                        ? 'This invoice already has an active subscription. Please cancel or suspend it before activating another.'
                        : 'Customer already has an active subscription. Please cancel or suspend it before activating another.'
                });
            }
        }

        await pool.query(
            "UPDATE `subscription_plan_purchases` SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            [status, id]
        );

        await logActivity(req.user.id, req.user.email, `subscription_${status}`, {
            purchaseId: id, Customer_ID: purchase.Customer_ID, companyName: customerName, planName
        }, req.ip);

        res.json({ message: `Subscription status updated to ${status} successfully` });
    } catch (err) {
        console.error("Update subscription status error:", err.message);
        res.status(500).json({ message: 'Internal server error' });
    }
});

// ─── EDIT PURCHASE DETAILS ────────────────────────────────────────────────
router.put('/:id', verifyToken, requirePermission('purchases.edit'), async (req, res) => {
    const { id } = req.params;
    const { bought_price, purchased_at, cgst, sgst, gst_details } = req.body;

    try {
        const [purchaseRows] = await pool.query(
            "SELECT id FROM `subscription_plan_purchases` WHERE id = ? LIMIT 1",
            [id]
        );
        if (purchaseRows.length === 0) {
            return res.status(404).json({ message: 'Subscription purchase record not found' });
        }

        let updates = [];
        let params = [];
        
        if (bought_price !== undefined) {
            updates.push("`bought_price` = ?");
            params.push(bought_price);
        }
        if (purchased_at !== undefined && purchased_at !== null) {
            // The form sends only a date: keep the time already saved
            updates.push("`purchased_at` = TIMESTAMP(?, COALESCE(TIME(`purchased_at`), '00:00:00'))");
            params.push(purchased_at);
        }
        if (cgst !== undefined) {
            updates.push("`cgst` = ?");
            params.push(cgst);
        }
        if (sgst !== undefined) {
            updates.push("`sgst` = ?");
            params.push(sgst);
        }
        if (gst_details !== undefined) {
            updates.push("`gst_details` = ?");
            params.push(gst_details);
        }

        if (updates.length > 0) {
            params.push(id);
            await pool.query(
                `UPDATE \`subscription_plan_purchases\` SET ${updates.join(', ')} WHERE id = ?`,
                params
            );
            await logActivity(req.user.id, req.user.email, 'subscription_edited', { purchaseId: id, updates: req.body }, req.ip);
        }

        res.json({ message: 'Subscription purchase updated successfully' });
    } catch (err) {
        console.error("Update purchase error:", err.message);
        res.status(500).json({ message: 'Internal server error' });
    }
});

// ─── DELETE PURCHASE ────────────────────────────────────────────────────────
router.delete('/:id', verifyToken, requirePermission('purchases.cancel'), async (req, res) => {
    const { id } = req.params;

    try {
        const [purchaseRows] = await pool.query(
            "SELECT id, Customer_ID FROM `subscription_plan_purchases` WHERE id = ? LIMIT 1",
            [id]
        );
        if (purchaseRows.length === 0) {
            return res.status(404).json({ message: 'Subscription purchase record not found' });
        }

        await pool.query("DELETE FROM `subscription_plan_purchases` WHERE id = ?", [id]);
        
        await logActivity(req.user.id, req.user.email, 'subscription_deleted', { purchaseId: id }, req.ip);

        res.json({ message: 'Subscription purchase deleted successfully' });
    } catch (err) {
        console.error("Delete purchase error:", err.message);
        res.status(500).json({ message: 'Internal server error deleting purchase' });
    }
});

// ─── CONVERT TO LIFETIME SUBSCRIPTION ─────────────────────────────────────────
router.post('/:id/convert-lifetime', verifyToken, requirePermission('purchases.upgrade'), async (req, res) => {
    const { id } = req.params;
    const { price } = req.body;

    const connection = await pool.getConnection();

    try {
        await connection.beginTransaction();

        // 1. Fetch current purchase details
        const [purchases] = await connection.query(
            "SELECT * FROM `subscription_plan_purchases` WHERE id = ? LIMIT 1",
            [id]
        );
        if (purchases.length === 0) {
            await connection.rollback();
            return res.status(404).json({ message: 'Subscription purchase not found' });
        }
        const purchase = purchases[0];

        // 2. Fetch customer details
        const [customers] = await connection.query(
            "SELECT Name FROM `hexaennea_logistics_customers` WHERE id = ? LIMIT 1",
            [purchase.Customer_ID]
        );
        const customerName = customers.length > 0 ? customers[0].Name : 'Unknown';

        // 3. Create or find a Lifetime plan
        // Let's search if there is a plan designated as lifetime.
        const [lifetimePlans] = await connection.query(
            "SELECT id, plan_name FROM `subscription_plans` WHERE is_lifetime = 1 LIMIT 1"
        );
        
        let planId;
        let planName;
        if (lifetimePlans.length > 0) {
            planId = lifetimePlans[0].id;
            planName = lifetimePlans[0].plan_name;
        } else {
            // Create a default lifetime plan
            planId = uuidv4();
            planName = 'Enterprise Lifetime Support';
            await connection.query(`
                INSERT INTO \`subscription_plans\` (
                    \`id\`, \`plan_name\`, \`price\`, \`validity_days\`, \`is_lifetime\`, \`eway_bill_fetch_per_truck\`, \`max_users\`
                ) VALUES (?, ?, ?, 36500, 1, 9999, 99)
            `, [planId, planName, price || 99999.00]);
        }

        // 4. Update the active purchase record
        const end = new Date();
        end.setFullYear(end.getFullYear() + 75); // 75 years for far future

        await connection.query(`
            UPDATE \`subscription_plan_purchases\`
            SET \`subscription_plan_id\` = ?, \`ends_at\` = ?, \`bought_price\` = ?, \`status\` = 'active', \`updated_at\` = CURRENT_TIMESTAMP
            WHERE \`id\` = ?
        `, [planId, end, price || 0, id]);

        await connection.commit();

        await logActivity(req.user.id, req.user.email, 'subscription_converted_lifetime', {
            purchaseId: id, Customer_ID: purchase.Customer_ID, companyName: customerName, planName, price: price || 0
        }, req.ip);

        await createNotification(
            'Converted to Lifetime Subscription',
            `Customer "${customerName}" converted to lifetime plan "${planName}".`,
            'upgrade',
            purchase.Customer_ID
        );

        res.json({ message: 'Converted to Lifetime subscription successfully', ends_at: end });
    } catch (err) {
        await connection.rollback();
        console.error("Lifetime conversion failed:", err.message);
        res.status(500).json({ message: 'Internal server error processing lifetime conversion' });
    } finally {
        connection.release();
    }
});

module.exports = router;
module.exports.insertPlanPurchase = insertPlanPurchase;
