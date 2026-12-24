// Payment receipts: one receipt per row of received_payments, numbered HX-1, HX-2, …
// The PDF is built on request from the payment and its invoice, so it always shows the
// payment's position (1st, 2nd, …) and the balance left after it.
const fs = require('fs');
const path = require('path');
const pool = require('../config/db');
const { withBrowserPage, convertNumberToIndianWords } = require('./googleDocsService');

const RECEIPT_PREFIX = 'HX-';
const PAYMENT_MODES = ['cash', 'upi', 'bank_transfer', 'cheque'];
const PAYMENT_MODE_LABELS = { cash: 'Cash', upi: 'UPI', bank_transfer: 'Bank Transfer', cheque: 'Cheque' };

const COMPANY = {
    name: 'HEXAENNEA TECHNOLOGY & SOLUTIONS PVT LTD',
    address: 'Flat No.402, New No.12, Third Floor Sona Complex, 52nd Street, 7th Ave, Ashok Nagar, Chennai, Tamil Nadu 600083',
    phone: '+91 97 91 33 66 99',
    email: 'sales@hexaennea.com'
};

// The company logo is the first embedded image of the invoice template
let logoSrc;
function getLogoSrc() {
    if (logoSrc === undefined) {
        try {
            const html = fs.readFileSync(path.join(__dirname, '../templates/invoiceTemplate.html'), 'utf8');
            logoSrc = html.match(/<img[^>]+src="(data:image\/[^"]+)"/)?.[1] || null;
        } catch {
            logoSrc = null;
        }
    }
    return logoSrc;
}

// Company seal printed on receipts that ask for it (templates/receiptSeal.png)
let sealSrc;
function getSealSrc() {
    if (sealSrc === undefined) {
        try {
            sealSrc = `data:image/png;base64,${fs.readFileSync(path.join(__dirname, '../templates/receiptSeal.png')).toString('base64')}`;
        } catch {
            sealSrc = null;
        }
    }
    return sealSrc;
}

/**
 * Gives a payment the next receipt number, unless it already has one.
 * Two payments saved at the same moment could pick the same number: the unique index
 * rejects the second, which then retries with the next one.
 */
async function assignReceiptNumber(paymentId, db = pool) {
    for (let attempt = 0; attempt < 5; attempt++) {
        const [[current]] = await db.query("SELECT receipt_number FROM `received_payments` WHERE id = ?", [paymentId]);
        if (!current) return null;
        if (current.receipt_number) return current.receipt_number;

        const [[{ last }]] = await db.query(
            "SELECT COALESCE(MAX(CAST(SUBSTRING(receipt_number, ?) AS UNSIGNED)), 0) AS last FROM `received_payments` WHERE receipt_number LIKE ?",
            [RECEIPT_PREFIX.length + 1, `${RECEIPT_PREFIX}%`]
        );
        const receiptNumber = `${RECEIPT_PREFIX}${Number(last) + 1}`;
        try {
            await db.query(
                "UPDATE `received_payments` SET receipt_number = ? WHERE id = ? AND receipt_number IS NULL",
                [receiptNumber, paymentId]
            );
        } catch (err) {
            if (err.code === 'ER_DUP_ENTRY') continue;
            throw err;
        }
    }
    throw new Error('Could not assign a receipt number, please try again');
}

/**
 * Everything printed on a payment's receipt, or null when the payment does not exist.
 * Payments of the invoice are numbered in date order; "paid so far" and the balance
 * include this payment and the ones before it.
 */
async function getReceiptData(paymentId) {
    const receiptNumber = await assignReceiptNumber(paymentId);
    if (!receiptNumber) return null;

    const [[payment]] = await pool.query(`
        SELECT rp.*, pi.invoice_number, pi.total_amount, pi.created_at AS invoice_date,
               c.Name AS customer_name, pu.name AS received_by_user_name
        FROM \`received_payments\` rp
        JOIN \`portal_invoices\` pi ON pi.id = rp.invoice_id
        LEFT JOIN \`hexaennea_logistics_customers\` c ON c.id = pi.customer_id
        LEFT JOIN \`portal_users\` pu ON pu.id = rp.received_by
        WHERE rp.id = ?
    `, [paymentId]);
    if (!payment) return null;

    const [invoicePayments] = await pool.query(
        "SELECT id, amount, payment_date FROM `received_payments` WHERE invoice_id = ? ORDER BY payment_date, created_at, id",
        [payment.invoice_id]
    );
    const position = invoicePayments.findIndex(p => p.id === payment.id);
    const paidSoFar = invoicePayments.slice(0, position + 1).reduce((sum, p) => sum + (parseFloat(p.amount) || 0), 0);
    const invoiceTotal = parseFloat(payment.total_amount) || 0;

    return {
        receiptNumber,
        paymentDate: payment.payment_date,
        customerName: payment.customer_name || '-',
        invoiceNumber: payment.invoice_number,
        invoiceDate: payment.invoice_date,
        amount: parseFloat(payment.amount) || 0,
        paymentNumber: position + 1,
        previousPayments: invoicePayments.slice(0, position).map(p => ({ amount: parseFloat(p.amount) || 0, date: p.payment_date })),
        invoiceTotal,
        paidSoFar,
        balance: Math.max(0, Math.round((invoiceTotal - paidSoFar) * 100) / 100),
        paymentMode: payment.payment_mode,
        transactionId: payment.transaction_id,
        remarks: payment.remarks,
        // The portal user picked as "Received By" (or who recorded the payment)
        receivedBy: payment.received_by_user_name,
        // Seal unless the payment was saved with "Add company seal" unticked
        showSeal: payment.show_seal === undefined || payment.show_seal === null || !!Number(payment.show_seal),
        isRefunded: !!payment.is_refunded
    };
}

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, ch => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
));
const formatRupees = (n) => `₹${(parseFloat(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// DATETIMEs are read as UTC by the pool and hold the saved calendar date, so read them in UTC
const formatDate = (d) => {
    const dt = d instanceof Date ? d : new Date(d);
    if (Number.isNaN(dt.getTime())) return '-';
    return `${String(dt.getUTCDate()).padStart(2, '0')}/${String(dt.getUTCMonth() + 1).padStart(2, '0')}/${dt.getUTCFullYear()}`;
};
const ordinal = (n) => {
    const suffix = (n % 100 >= 11 && n % 100 <= 13) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
    return `${n}<sup>${suffix}</sup>`;
};

function renderReceiptHTML(r) {
    const logo = getLogoSrc();
    const seal = r.showSeal ? getSealSrc() : null;
    const modes = PAYMENT_MODES.map(mode => `
        <span class="mode"><span class="box">${r.paymentMode === mode ? '&#10004;' : ''}</span>${PAYMENT_MODE_LABELS[mode]}</span>`).join('');
    const earlier = r.previousPayments.map((p, i) => `
        <div class="history-row"><span>${ordinal(i + 1)} Payment</span><span>${formatRupees(p.amount)} <small>(${formatDate(p.date)})</small></span></div>`).join('');

    return `<!doctype html>
<html><head><meta charset="utf-8">
<style>
    @page { size: A5 landscape; margin: 0; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Calibri, 'Segoe UI', Arial, sans-serif; color: #1f2937; }
    /* A column so the footer (signatures) can sit at the bottom of the box */
    .receipt { position: relative; margin: 8mm; min-height: calc(148mm - 16mm); border: 1.5px solid #1e293b; padding: 7mm 9mm; overflow: hidden; display: flex; flex-direction: column; }
    .watermark { position: absolute; top: 45%; left: 50%; transform: translate(-50%, -50%) rotate(-20deg); font-size: 64px; font-weight: 800; color: rgba(220, 38, 38, 0.15); letter-spacing: 6px; }
    .head { display: flex; justify-content: space-between; align-items: flex-start; }
    h1 { margin: 0 0 4px; font-size: 26px; color: #0f172a; }
    .company { font-size: 11px; line-height: 1.45; color: #374151; max-width: 105mm; }
    /* Logo in a row: the icon is cropped (with CSS) from the stacked logo image, the name is text */
    .brand { display: flex; align-items: center; justify-content: flex-end; gap: 6px; }
    .brand-icon { position: relative; width: 41px; height: 40px; overflow: hidden; flex: none; }
    .brand-icon img { position: absolute; width: 89px; left: -24px; top: -1px; }
    .brand-text { display: flex; flex-direction: column; line-height: 1; }
    .brand-name { font-family: Georgia, 'Times New Roman', serif; font-size: 25px; font-weight: 700; letter-spacing: 0.5px; color: #6d1a4f; }
    .brand-tag { margin-top: 3px; font-size: 9.5px; letter-spacing: 1.6px; color: #5b2a6e; }
    .company-name { font-size: 11px; font-weight: 700; color: #7a1f5c; text-align: right; }
    .receipt-no { margin-top: 6px; font-size: 13px; text-align: right; color: #475569; line-height: 1.5; }
    .receipt-no span { color: #0f172a; }
    .meta { display: flex; justify-content: space-between; align-items: center; margin: 10px 0 6px; }
    .copy { font-size: 10px; font-weight: 700; letter-spacing: 3px; color: #9d174d; }
    .date { font-size: 14px; }
    .date b { font-size: 16px; margin-left: 12px; }
    .line { display: flex; align-items: baseline; gap: 10px; margin: 9px 0; font-size: 15px; }
    .line .label { white-space: nowrap; color: #374151; }
    .line .value { flex: 1; border-bottom: 1px solid #334155; padding: 0 4px 2px; font-weight: 700; }
    .amount-words { font-weight: 400; font-size: 12px; color: #475569; }
    .grid { display: flex; gap: 48px; margin-top: 8px; font-size: 13px; }
    .grid > div { flex: 1; }
    .history-row { display: flex; justify-content: space-between; border-bottom: 1px dashed #cbd5e1; padding: 3px 0; }
    .history-row.current { font-weight: 700; }
    .history-row small { color: #64748b; }
    .totals .history-row:last-child { border-bottom: none; font-weight: 700; color: #b91c1c; }
    .remarks { margin-top: 8px; font-size: 13px; color: #1f2937; overflow-wrap: anywhere; }
    .remarks span { color: #475569; }
    .modes { margin-top: 10px; font-size: 12px; color: #475569; }
    .mode { margin-right: 16px; }
    .box { display: inline-block; width: 13px; height: 13px; border: 1px solid #334155; margin-right: 4px; text-align: center; line-height: 12px; font-size: 11px; vertical-align: -2px; }
    .ref { margin-left: 8px; }
    /* Footer: both labels on top in one row with the seal; the customer signs on the line below its label.
       margin-top: auto pushes it to the bottom of the box. The 16px gap above it keeps the receipt
       no taller than before, so it stays on one A5 page. */
    .foot { display: flex; justify-content: space-between; align-items: flex-start; margin-top: auto; padding-top: 16px; font-size: 12px; letter-spacing: 1px; color: #475569; }
    .sign { text-align: center; min-width: 55mm; }
    .sign b { display: block; margin-top: 4px; font-size: 14px; color: #0f172a; text-transform: uppercase; }
    .sign .rule { width: 45mm; margin: 14mm auto 0; border-top: 1px solid #334155; }
    /* The seal sits just left of the customer signature */
    .foot-right { display: flex; align-items: flex-start; gap: 2mm; }
    .seal { width: 32mm; height: 32mm; margin-top: -2mm; object-fit: contain; mix-blend-mode: multiply; }
</style></head>
<body><div class="receipt">
    ${r.isRefunded ? '<div class="watermark">REFUNDED</div>' : ''}
    <div class="head">
        <div>
            <h1>Payment Receipt</h1>
            <div class="company">${escapeHtml(COMPANY.address)}<br>${escapeHtml(COMPANY.phone)} &nbsp;|&nbsp; ${escapeHtml(COMPANY.email)}</div>
        </div>
        <div>
            ${logo ? `
            <div class="brand">
                <div class="brand-icon"><img src="${logo}" alt=""></div>
                <div class="brand-text"><span class="brand-name">HEXAENNEA</span><span class="brand-tag">TECHNOLOGY &amp; SOLUTIONS</span></div>
            </div>` : `<div class="company-name">${escapeHtml(COMPANY.name)}</div>`}
            <div class="receipt-no">
                Invoice No: <span>${escapeHtml(r.invoiceNumber)}</span><br>
                Receipt No: <span>${escapeHtml(r.receiptNumber)}</span>
            </div>
        </div>
    </div>

    <div class="meta">
        <span class="copy">CUSTOMER COPY</span>
        <span class="date">DATE: <b>${formatDate(r.paymentDate)}</b></span>
    </div>

    <div class="line"><span class="label">Received From</span><span class="value">${escapeHtml(r.customerName)}</span></div>
    <div class="line"><span class="label">For</span><span class="value">${escapeHtml(COMPANY.name)}</span></div>
    <div class="line"><span class="label">Amount</span><span class="value">${formatRupees(r.amount)}/- <span class="amount-words">(${escapeHtml(convertNumberToIndianWords(r.amount))})</span></span></div>

    <div class="grid">
        <div>
            ${earlier}
            <div class="history-row current"><span>${ordinal(r.paymentNumber)} Payment (this receipt)</span><span>${formatRupees(r.amount)}</span></div>
        </div>
        <div class="totals">
            <div class="history-row"><span>Invoice Total</span><span>${formatRupees(r.invoiceTotal)}</span></div>
            <div class="history-row"><span>Paid so far</span><span>${formatRupees(r.paidSoFar)}</span></div>
            <div class="history-row"><span>Balance Due</span><span>${formatRupees(r.balance)}</span></div>
        </div>
    </div>

    ${r.remarks ? `<div class="remarks"><span>Remarks:</span> ${escapeHtml(r.remarks)}</div>` : ''}

    <div class="modes">Paid by: ${modes}
        ${r.transactionId ? `<span class="ref">Ref: <b>${escapeHtml(r.transactionId)}</b></span>` : ''}
    </div>

    <div class="foot">
        <div class="sign">RECEIVED BY<b>${escapeHtml(r.receivedBy || '')}</b></div>
        <div class="foot-right">
            ${seal ? `<img class="seal" src="${seal}" alt="">` : ''}
            <div class="sign">CUSTOMER SIGNATURE<div class="rule"></div></div>
        </div>
    </div>
</div></body></html>`;
}

// Runs in the page. A receipt with many earlier payments, remarks and a reference is taller than the
// A5 box: shrink its contents (CSS zoom) until it fits, keeping the 8mm page margin and the full width,
// so the PDF is always one page. A receipt that already fits is left as it is.
function fitReceiptToOnePage() {
    const box = document.querySelector('.receipt');
    if (!box) return;
    const limit = parseFloat(getComputedStyle(box).minHeight); // the A5 box height in px
    for (let i = 0; i < 20 && box.getBoundingClientRect().height > limit + 0.5; i++) {
        const zoom = (parseFloat(box.style.zoom) || 1) * Math.min(0.97, limit / box.getBoundingClientRect().height);
        box.style.zoom = zoom;
        // Margin and box height are in the box's own (zoomed) units: divide so they stay the same on paper
        box.style.margin = `${8 / zoom}mm`;
        box.style.minHeight = `calc((148mm - 16mm) / ${zoom})`;
    }
}

async function generateReceiptPDF(receipt) {
    const html = renderReceiptHTML(receipt);
    return withBrowserPage(async (page) => {
        // A5 landscape at 96 dpi, so the layout below is measured at the printed size
        await page.setViewport({ width: 794, height: 559 });
        await page.setContent(html, { waitUntil: 'domcontentloaded' });
        await page.evaluate(fitReceiptToOnePage);
        return Buffer.from(await page.pdf({ preferCSSPageSize: true, printBackground: true }));
    });
}

module.exports = { PAYMENT_MODES, assignReceiptNumber, getReceiptData, renderReceiptHTML, generateReceiptPDF };
