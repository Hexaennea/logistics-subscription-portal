const express = require('express');
const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');
const { savedNames } = require('../utils/roles');
const { verifyToken } = require('../middleware/auth');
const { logActivity } = require('../config/helpers');
const multer = require('multer');
const { bucket } = require('../services/gcs');
const { PAYMENT_MODES, assignReceiptNumber, getReceiptData, generateReceiptPDF } = require('../services/receiptService');
const { toISTDateTime, parseIST, isValidDate } = require('../utils/istDateTime');

// The Record Payment form sends a date only ("2026-12-03"): the payment is saved with that date and
// the current IST time. A full date-time is kept as given (read as IST). Returns null when invalid.
function toPaymentDateTime(value) {
    const text = String(value ?? '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return `${text} ${toISTDateTime().slice(11)}`;
    const parsed = parseIST(text);
    return isValidDate(parsed) ? toISTDateTime(parsed) : null;
}

const PAYMENT_MODE_LABELS = { cash: 'Cash', upi: 'UPI', bank_transfer: 'Bank Transfer', cheque: 'Cheque' };
const REMARKS_MAX = 60;
// Roles that can be picked as "Received By" on Record Payment (printed on the receipt)
const RECEIVED_BY_ROLES = ['Super Admin', 'Sales Admin', 'Admin'];

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });

// Add payment to invoice
const handleOptionalUpload = (req, res, next) => {
    const contentType = req.headers['content-type'] || '';
    if (contentType.includes('multipart/form-data')) {
        upload.single('receipt')(req, res, (err) => {
            if (err) {
                console.warn('Multer parse warning (proceeding without receipt file):', err.message);
                req.file = undefined;
            }
            next();
        });
    } else {
        next();
    }
};

router.post('/', verifyToken, handleOptionalUpload, async (req, res) => {
    try {
        const { invoice_id, amount, payment_date, transaction_id, payment_mode, remarks, show_seal, received_by } = req.body;
        // "Add company seal" (default yes); JSON sends true/false, a form upload sends "1"/"0"
        const showSeal = ![false, 0, '0', 'false'].includes(show_seal);
        // Remarks print on one receipt line: single spaces, at most REMARKS_MAX characters
        const cleanRemarks = String(remarks ?? '').replace(/\s+/g, ' ').trim();
        if (cleanRemarks.length > REMARKS_MAX) {
            return res.status(400).json({ success: false, message: `Remarks must be ${REMARKS_MAX} characters or fewer` });
        }
        // "Received By": an active Super Admin / Sales Admin / Admin; not given, the user recording the payment
        let receivedBy = req.user?.id || null;
        if (received_by) {
            const [[receiver]] = await pool.query(
                "SELECT id FROM `portal_users` WHERE id = ? AND is_active = 1 AND role IN (?)",
                [received_by, savedNames(...RECEIVED_BY_ROLES)]
            );
            if (!receiver) {
                return res.status(400).json({ success: false, message: 'Received By must be an active Super Admin, Sales Admin or Admin' });
            }
            receivedBy = receiver.id;
        }
        const file = req.file;

        if (!invoice_id || !amount || !payment_date) {
            return res.status(400).json({ success: false, message: 'Missing required payment details' });
        }
        if (payment_mode && !PAYMENT_MODES.includes(payment_mode)) {
            return res.status(400).json({ success: false, message: 'Invalid payment mode' });
        }
        const paymentDateTime = toPaymentDateTime(payment_date);
        if (!paymentDateTime) {
            return res.status(400).json({ success: false, message: 'Invalid payment date' });
        }

        let receiptUrl = null;
        if (file) {
            const fileName = `receipts/${uuidv4()}-${file.originalname}`;
            const gcsFile = bucket.file(fileName);
            await gcsFile.save(file.buffer, {
                contentType: file.mimetype,
                resumable: false
            });
            receiptUrl = `https://storage.googleapis.com/${bucket.name}/${fileName}`;
        }

        // created_at is saved as IST time: the column default (CURRENT_TIMESTAMP) is the DB clock, which runs in UTC
        const paymentId = uuidv4();
        await pool.query(
            `INSERT INTO received_payments
                (id, invoice_id, amount, payment_date, transaction_id, receipt_url, payment_mode, received_by, remarks, show_seal, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                paymentId, invoice_id, parseFloat(amount), paymentDateTime, transaction_id || null, receiptUrl,
                payment_mode || null, receivedBy, cleanRemarks || null,
                showSeal ? 1 : 0, toISTDateTime()
            ]
        );
        const receiptNumber = await assignReceiptNumber(paymentId);

        // Calculate total payments to update invoice status
        const [paymentRows] = await pool.query(
            "SELECT SUM(amount) as total_paid FROM received_payments WHERE invoice_id = ?",
            [invoice_id]
        );
        const totalPaid = parseFloat(paymentRows[0].total_paid || 0);

        const [invoiceRows] = await pool.query("SELECT total_amount, invoice_number FROM portal_invoices WHERE id = ?", [invoice_id]);
        let paymentStatus = null;
        if (invoiceRows.length > 0) {
            const totalAmount = parseFloat(invoiceRows[0].total_amount);
            let status = 'pending';
            let updateQuery = "UPDATE portal_invoices SET status = ? WHERE id = ?";
            
            if (totalPaid >= totalAmount) {
                status = 'paid';
            } else if (totalPaid > 0) {
                status = 'partially_paid';
            }

            if (totalPaid > 0) {
                updateQuery = "UPDATE portal_invoices SET status = ?, order_confirmation = 1 WHERE id = ?";
            }

            await pool.query(updateQuery, [status, invoice_id]);
            paymentStatus = status.toUpperCase();   // PAID / PARTIALLY_PAID / PENDING

            // Rebuild the stored PDF (Amount Paid / Balance Due) in the background so the payment
            // responds straight away. If it fails, the PDF endpoint regenerates a stale PDF on demand.
            const { regenerateSingleInvoicePDF } = require('./invoices');
            setImmediate(() => regenerateSingleInvoicePDF(invoice_id)
                .catch(pdfErr => console.error('Failed to regenerate invoice PDF after payment:', pdfErr.message)));
        }

        const invoiceNumber = invoiceRows.length > 0 ? invoiceRows[0].invoice_number : invoice_id;
        await logActivity(req.user?.id, req.user?.email, 'payment_recorded', { paymentId, receiptNumber, invoice_id, invoiceNumber, amount: parseFloat(amount), payment_date: paymentDateTime, transaction_id: transaction_id || null, payment_mode: payment_mode || null }, req.ip);

        const paidBy = PAYMENT_MODE_LABELS[payment_mode] || null;
        res.status(201).json({
            success: true,
            message: 'Payment receipt created successfully',
            data: {
                payment_id: paymentId,
                receipt_number: receiptNumber,
                invoice_id,
                invoice_number: invoiceNumber,
                amount: Math.round(parseFloat(amount) * 100) / 100,
                payment_date: paymentDateTime,
                paid_by: paidBy,
                payment_method: paidBy,
                payment_status: paymentStatus
            }
        });
    } catch (error) {
        console.error('Error recording payment:', error);
        res.status(500).json({ success: false, message: 'Failed to record payment' });
    }
});

// Get payments for an invoice
router.get('/invoice/:invoiceId', verifyToken, async (req, res) => {
    try {
        const { invoiceId } = req.params;
        const [payments] = await pool.query(
            "SELECT * FROM received_payments WHERE invoice_id = ? ORDER BY payment_date DESC",
            [invoiceId]
        );

        // Generate signed URLs for receipts to bypass private bucket restrictions
        for (let payment of payments) {
            if (payment.receipt_url && payment.receipt_url.includes('storage.googleapis.com')) {
                try {
                    const bucketPrefix = `https://storage.googleapis.com/${bucket.name}/`;
                    if (payment.receipt_url.startsWith(bucketPrefix)) {
                        const fileName = payment.receipt_url.substring(bucketPrefix.length);
                        const file = bucket.file(fileName);
                        const [signedUrl] = await file.getSignedUrl({
                            action: 'read',
                            expires: Date.now() + 1000 * 60 * 60, // 1 hour
                        });
                        payment.receipt_url = signedUrl;
                    }
                } catch (err) {
                    console.error('Error generating signed URL for payment receipt:', err);
                }
            }
        }

        res.json({ payments });
    } catch (error) {
        console.error('Error fetching payments:', error);
        res.status(500).json({ message: 'Failed to fetch payments' });
    }
});

// Payment receipt PDF (built on request; older payments get their receipt number here)
// The receipt is never stored: the PDF is built from the payment in MySQL each time the user prints
// or downloads it, so it always shows the current data and costs no storage.
// Content-Disposition carries the file name (Receipt-HX-7.pdf); it is exposed so the app can read it.
router.get('/:id/receipt/pdf', verifyToken, async (req, res) => {
    try {
        const receipt = await getReceiptData(req.params.id);
        if (!receipt) return res.status(404).json({ success: false, message: 'Payment not found' });

        const pdf = await generateReceiptPDF(receipt);
        res.set({
            'Content-Type': 'application/pdf',
            'Content-Length': pdf.length,
            'Content-Disposition': `inline; filename="Receipt-${receipt.receiptNumber}.pdf"`,
            'Access-Control-Expose-Headers': 'Content-Disposition',
            'Cache-Control': 'private, no-store'
        });
        res.send(pdf);
    } catch (error) {
        console.error('Error generating payment receipt:', error);
        res.status(500).json({ success: false, message: 'Failed to generate the payment receipt' });
    }
});

module.exports = router;
