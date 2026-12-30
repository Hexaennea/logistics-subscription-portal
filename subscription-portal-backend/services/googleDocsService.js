const path = require('path');
const fs = require('fs');
const { bucket } = require('./gcs');
const { categoryLabel } = require('./itemCategories');

const SERVICE_ACCOUNT_FILE = path.join(__dirname, '../serviceAccount.json');
const FRONT_PAGE_TEMPLATE_ID = '1i9evX4e4XjHcN292UzA-HAmSKykWGf8Gm-pX_56dpR8';
const PAGE_2_TEMPLATE_ID = '1e9AAi77BnXh0PRQK6a3E1o4OwiIHQ7Yhx8u5ZPThlu4';

// Bump when the Amount Paid / Balance Due rows change: stored PDFs of paid invoices made with an
// older layout are then rebuilt the next time they are opened
const PAYMENT_LAYOUT_VERSION = '2';

// googleapis and puppeteer are heavy to load, so they are required on first use
// instead of at startup (which would slow every cold start, including login).
let driveClient = null;
function getDrive() {
    if (!driveClient) {
        const { google } = require('googleapis');
        const auth = new google.auth.GoogleAuth({
            credentials: require(SERVICE_ACCOUNT_FILE),
            scopes: [
                'https://www.googleapis.com/auth/documents',
                'https://www.googleapis.com/auth/drive'
            ]
        });
        driveClient = google.drive({ version: 'v3', auth });
    }
    return driveClient;
}

// Chrome holds a lot of memory, so it is shared while PDFs are being generated
// and closed once it has been idle, instead of staying alive for the whole instance.
const BROWSER_IDLE_MS = 60 * 1000;
let browserPromise = null;
let activePages = 0;
let idleTimer = null;

function closeBrowser() {
    const closing = browserPromise;
    browserPromise = null;
    if (closing) closing.then(b => b.close()).catch(() => {});
}

async function withBrowserPage(fn) {
    clearTimeout(idleTimer);
    activePages++;
    let page;
    try {
        if (browserPromise) {
            const current = await browserPromise.catch(() => null);
            if (!current || !current.connected) browserPromise = null;
        }
        if (!browserPromise) {
            browserPromise = require('puppeteer').launch({
                headless: 'new',
                args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
            });
        }
        page = await (await browserPromise).newPage();
        return await fn(page);
    } finally {
        if (page) await page.close().catch(() => {});
        if (--activePages === 0) idleTimer = setTimeout(closeBrowser, BROWSER_IDLE_MS);
    }
}

function convertNumberToIndianWords(amount) {
    const absAmt = Math.abs(parseFloat(amount) || 0);
    const num = Math.floor(absAmt);
    const paise = Math.round((absAmt - num) * 100);

    const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
               'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
    const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

    function inWords(n) {
        if (n === 0) return 'Zero';
        if (n < 20) return a[n];
        if (n < 100) return b[Math.floor(n / 10)] + (n % 10 ? ' ' + a[n % 10] : '');
        if (n < 1000) return a[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' + inWords(n % 100) : '');
        if (n < 100000) return inWords(Math.floor(n / 1000)) + ' Thousand' + (n % 1000 ? ' ' + inWords(n % 1000) : '');
        if (n < 10000000) return inWords(Math.floor(n / 100000)) + ' Lakh' + (n % 100000 ? ' ' + inWords(n % 100000) : '');
        return inWords(Math.floor(n / 10000000)) + ' Crore' + (n % 10000000 ? ' ' + inWords(n % 10000000) : '');
    }

    let str = num === 0 ? 'Zero' : inWords(num);
    if (paise > 0) {
        return 'Rupees ' + str + ' and ' + inWords(paise) + ' Paise Only';
    }
    return 'Rupees ' + str + ' Only';
}

function formatDate(d) {
    if (!d) return new Date().toLocaleDateString('en-GB');
    const dt = new Date(d);
    if (isNaN(dt.getTime())) return String(d);
    const day = String(dt.getDate()).padStart(2, '0');
    const month = String(dt.getMonth() + 1).padStart(2, '0');
    const year = dt.getFullYear();
    return `${day}/${month}/${year}`;
}

/**
 * Downloads the latest HTML templates (Page 1 and Page 2) from Google Docs and stores them locally.
 */
async function syncInvoiceTemplateFromGoogleDocs() {
    const templatesDir = path.join(__dirname, '../templates');
    if (!fs.existsSync(templatesDir)) {
        fs.mkdirSync(templatesDir, { recursive: true });
    }

    const drive = getDrive();

    // Page 1
    const res1 = await drive.files.export({
        fileId: FRONT_PAGE_TEMPLATE_ID,
        mimeType: 'text/html'
    }, { responseType: 'text' });
    const templatePath1 = path.join(templatesDir, 'invoiceTemplate.html');
    fs.writeFileSync(templatePath1, res1.data, 'utf8');

    // Page 2
    const res2 = await drive.files.export({
        fileId: PAGE_2_TEMPLATE_ID,
        mimeType: 'text/html'
    }, { responseType: 'text' });
    const templatePath2 = path.join(templatesDir, 'page2Template.html');
    fs.writeFileSync(templatePath2, res2.data, 'utf8');

    return { templatePath1, templatePath2, bytes1: res1.data.length, bytes2: res2.data.length };
}

// Reads the local Page 1 / Page 2 templates, syncing them from Google Docs first when missing
async function loadInvoiceTemplates() {
    const templatePath = path.join(__dirname, '../templates/invoiceTemplate.html');
    const page2Path = path.join(__dirname, '../templates/page2Template.html');

    if (!fs.existsSync(templatePath) || !fs.existsSync(page2Path)) {
        await syncInvoiceTemplateFromGoogleDocs();
    }
    return {
        html: fs.readFileSync(templatePath, 'utf8'),
        page2Html: fs.readFileSync(page2Path, 'utf8')
    };
}

// The numbered list that follows the "TERMS & CONDITIONS" heading on Page 2
const TERMS_LIST_PATTERN = /(TERMS &amp; CONDITIONS[\s\S]*?<ol[^>]*>)([\s\S]*?)(<\/ol>)/i;

const HTML_ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };
const decodeHtml = (s) => s.replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, e => HTML_ENTITIES[e]);
const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Custom terms are sent as text, one term per line
const toTermLines = (terms) => String(terms || '').split(/\r?\n/).map(t => t.trim()).filter(Boolean);

/**
 * Default Terms & Conditions printed on Page 2, one term per line (prefills the invoice form).
 */
async function getDefaultInvoiceTerms() {
    const { page2Html } = await loadInvoiceTemplates();
    const list = page2Html.match(TERMS_LIST_PATTERN)?.[2] || '';
    return [...list.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)]
        .map(m => decodeHtml(m[1].replace(/<[^>]+>/g, '')).trim())
        .filter(Boolean)
        .join('\n');
}

/**
 * Populates local HTML template with invoice data, line items, and Page 2 (Bank Details + T&C).
 */
async function renderInvoiceHTML(data) {
    let { html, page2Html } = await loadInvoiceTemplates();

    // Kit parts (Rover, Relay, SIM under a "GPS Tracker" line) point to their kit line through parentKey = kitKey.
    // They are never priced rows. When the kit line has "Split up on PDF" ticked, they are printed as
    // sub-rows under it, by category (GPS Tracker, SIM, Relay) with qty, never by model name.
    const allItems = data.items || [];
    const isPart = item => item.parentKey || item.parent_item_id;
    const partsByKit = new Map();
    allItems.filter(isPart).forEach(part => {
        const key = String(part.parentKey || part.parent_item_id);
        if (!partsByKit.has(key)) partsByKit.set(key, []);
        partsByKit.get(key).push(part);
    });
    const items = allItems.filter(item => !isPart(item));
    const escapeHtml = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const kitSplitRows = item => {
        if (!item.showSplitOnPdf || item.kitKey == null) return [];
        const qtyByCategory = new Map();
        (partsByKit.get(String(item.kitKey)) || []).forEach(part => {
            const label = categoryLabel(part.category || part.catalog_type || part.type);
            qtyByCategory.set(label, (qtyByCategory.get(label) || 0) + (parseFloat(part.quantity || 1) || 1));
        });
        return [...qtyByCategory].map(([label, qty]) => ({ label, qty: Math.round(qty * 100) / 100 }));
    };
    const subRowText = text => `<span style="font-size:8pt;font-weight:normal;color:#555555;">${text}</span>`;
    let calculatedGross = 0;
    let calculatedItemDiscount = 0;
    let calculatedQty = 0;

    let rowsHtml = '';
    // Find all individual <tr>...</tr> rows, then isolate the one that is the data template row
    // (the one containing &lt;ITEM&gt;). We cannot use a single spanning regex because
    // [\s\S]*? can cross </tr><tr> boundaries and accidentally capture the header row too.
    const allTableRows = [...html.matchAll(/<tr[^>]*>[\s\S]*?<\/tr>/gi)];
    const templateRowMatch = allTableRows.find(m => m[0].includes('&lt;ITEM&gt;'));
    const templateRow = templateRowMatch ? templateRowMatch[0] : '';

    items.forEach((item, index) => {
        const qty = parseFloat(item.quantity || 1);
        const catP = parseFloat(item.catalogPrice || item.unitPrice || 0);
        const unitP = parseFloat(item.unitPrice || 0);
        const gross = catP * qty;

        let discVal = parseFloat(item.discountAmount || 0);
        let discPct = parseFloat(item.discountPercentage || 0);
        const discType = item.discountType || 'percentage';

        if (discVal === 0 && parseFloat(item.discountValue) > 0) {
            if (discType === 'percentage') {
                discPct = parseFloat(item.discountValue);
                discVal = gross * (discPct / 100);
            } else {
                discVal = Math.min(gross, parseFloat(item.discountValue));
                discPct = gross > 0 ? (discVal / gross) * 100 : 0;
            }
        } else if (discVal === 0 && catP > unitP) {
            discVal = (catP - unitP) * qty;
            discPct = catP > 0 ? ((catP - unitP) / catP) * 100 : 0;
        }

        const net = item.netAmount !== undefined ? parseFloat(item.netAmount) : Math.max(0, gross - discVal);
        calculatedGross += gross;
        calculatedItemDiscount += discVal;
        calculatedQty += qty;

        let desc = item.name || item.description || 'Item';
        if (item.validityPeriod) desc += `<br/><span style="font-size:7.5pt;color:#666666;">Validity: ${item.validityPeriod}</span>`;
        const hsnVal = item.hsn_sac || item.hsn_code || item.sac_code || item.hsnSac || '-';
        const rateStr = catP > 0 ? catP.toFixed(2) : unitP.toFixed(2);

        if (templateRow) {
            let row = templateRow;
            row = row.replace(/<span[^>]*>\s*1\s*<\/span>/, `<span style="font-size:9pt;font-family:'Cambria';color:#131313;">${index + 1}</span>`);
            row = row.replace(/&lt;ITEM&gt;/g, desc);
            row = row.replace(/&lt;HSN&gt;/g, hsnVal);
            row = row.replace(/&lt;RATE&gt;/g, rateStr);
            row = row.replace(/&lt;QTY&gt;/g, qty.toString());
            row = row.replace(/&lt;Item Amount&gt;/g, net.toFixed(2));
            rowsHtml += row;

            kitSplitRows(item).forEach(part => {
                let subRow = templateRow;
                subRow = subRow.replace(/<span[^>]*>\s*1\s*<\/span>/, '<span></span>');
                subRow = subRow.replace(/&lt;ITEM&gt;/g, subRowText(`&nbsp;&nbsp;&nbsp;- ${escapeHtml(part.label)}`));
                subRow = subRow.replace(/&lt;HSN&gt;/g, '');
                subRow = subRow.replace(/&lt;RATE&gt;/g, '');
                subRow = subRow.replace(/&lt;QTY&gt;/g, subRowText(String(part.qty)));
                subRow = subRow.replace(/&lt;Item Amount&gt;/g, '');
                rowsHtml += subRow;
            });
        }
    });

    if (templateRow && rowsHtml) {
        // Use a function to avoid $ special characters in rowsHtml being interpreted as regex replacement tokens
        html = html.replace(templateRow, () => rowsHtml);
    }

    // ─── Restructure Google Docs 3-column layout into proper HTML ────────────────
    // Google Docs exports the 3-column header (Logo | Company Info | Invoice Details)
    // using <hr style="page-break-before:always;display:none;"> as column break markers.
    // Puppeteer/Chrome does not render these as column breaks, so everything collapses
    // into a single column. We split at those markers and rebuild as a proper HTML table.
    const colBreakPattern = /<hr style="page-break-before:always;display:none;"\s*\/?>/gi;
    const colSections = html.split(colBreakPattern);

    if (colSections.length === 3) {
        // colSections[0] = <html><head>...</head><body...>  +  col1 content (logo)
        // colSections[1] = col2 content (company name, GSTIN, address — hardcoded in template)
        // colSections[2] = col3 content (invoice details) + full-width content (customer details, items, footer)

        // Extract HTML head + body opening tag vs col1 content
        const headBodyMatch = colSections[0].match(/^([\s\S]*?<body[^>]*>)([\s\S]*)$/i);
        const htmlStart  = headBodyMatch ? headBodyMatch[1] : '';
        let col1Content = headBodyMatch ? headBodyMatch[2] : colSections[0];
        const col2Content = colSections[1];

        const imgMatches = col1Content.match(/<p[^>]*>[\s\S]*?<img[\s\S]*?<\/p>/gi);
        col1Content = imgMatches ? imgMatches.join('') : col1Content;

        // Compute customer field values
        const clientNameVal = data.clientName || data.companyName || '';
        const customerGstVal = data.customerGstNo || data.companyGstNo || (data.gstNo && data.gstNo !== 'ALFKDJAOFJFASFD' ? data.gstNo : '');
        const phoneVal = data.phone && String(data.phone).trim() ? String(data.phone).trim() : '';
        const emailVal = data.email && String(data.email).trim() ? String(data.email).trim() : '';
        const addressVal = data.address && String(data.address).trim() ? String(data.address).trim() : '';
        const gstinVal = customerGstVal && String(customerGstVal).trim() ? String(customerGstVal).trim() : '';
        const posVal = data.placeOfSupply || '33-TAMILNADU';

        // Extract customer block and replace with clean, aligned HTML structure
        const sec3 = colSections[2];
        const custIdx = sec3.indexOf('&lt;CUSTOMERNAME&gt;');
        let col3Content, fullWidthHtml;
        if (custIdx !== -1) {
            const h3Start = sec3.lastIndexOf('<h3', custIdx);
            const splitAt = h3Start !== -1 ? h3Start : custIdx;
            col3Content = sec3.substring(0, splitAt);
            const rawCustBlock = sec3.substring(splitAt);

            // Find end of Customer block (at Place of Supply tag)
            const posIdx = rawCustBlock.indexOf('Place of Supply');
            const endIdx = posIdx !== -1 ? rawCustBlock.indexOf('33-TAMILNADU') + 12 : -1;
            const fullEndIdx = posIdx !== -1 ? rawCustBlock.indexOf('</h3>', posIdx) + 5 : -1;
            const targetEnd = fullEndIdx !== -1 ? fullEndIdx : (endIdx !== -1 ? endIdx : -1);

            if (targetEnd !== -1) {
                const restOfHtml = rawCustBlock.substring(targetEnd);

                const gstinLine = gstinVal ? `<span style="font-weight:bold;">GSTIN:</span> ${gstinVal}<br/>` : '';
                const phoneLine = phoneVal ? `<span style="font-weight:bold;">Ph:</span> ${phoneVal}<br/>` : '';
                const emailLine = emailVal ? `${emailVal}<br/>` : '';
                const addressLine = addressVal ? `${addressVal}<br/>` : '';

                const cleanCustomerBlock = `<div style="margin-top:12pt;margin-bottom:14pt;margin-left:0pt;font-family:'Cambria', serif;">
    <div style="font-size:9.5pt;font-weight:bold;color:#333333;margin-bottom:3pt;">Bill To:</div>
    <div style="font-size:10.5pt;font-weight:bold;color:#131313;margin-bottom:3pt;">${clientNameVal}</div>
    <div style="font-size:9pt;color:#131313;line-height:1.4;">
        ${gstinLine}${phoneLine}${emailLine}${addressLine}<span style="font-weight:bold;">Place of Supply:</span> <span style="font-weight:normal;">${posVal}</span>
    </div>
</div>`;
                fullWidthHtml = cleanCustomerBlock + restOfHtml;
            } else {
                fullWidthHtml = rawCustBlock;
            }
        } else {
            col3Content   = sec3;
            fullWidthHtml = '';
        }

        const threeColTable = `<table style="width:100%;border-collapse:collapse;border:none;table-layout:fixed;margin-bottom:6pt;">
            <colgroup>
                <col style="width:30%;">
                <col style="width:40%;">
                <col style="width:30%;">
            </colgroup>
            <tr>
                <td style="vertical-align:top;border:none;padding:0;">${col1Content}</td>
                <td style="vertical-align:top;border:none;padding:0;">${col2Content}</td>
                <td style="vertical-align:top;border:none;padding:0;">${col3Content}</td>
            </tr>
        </table>`;

        html = `${htmlStart}${threeColTable}${fullWidthHtml}`;
    }
    // ─────────────────────────────────────────────────────────────────────────────

    const subtotalAfterItemDiscounts = Math.max(0, calculatedGross - calculatedItemDiscount);
    const invDiscAmt = data.invoiceDiscountAmount !== undefined ? parseFloat(data.invoiceDiscountAmount) : 0;
    const finalTaxable = data.taxableAmount !== undefined ? parseFloat(data.taxableAmount) : Math.max(0, subtotalAfterItemDiscounts - invDiscAmt);

    const gstRate = (value) => (value === undefined || value === null ? 9 : parseFloat(value) || 0);
    const cgstPct = gstRate(data.cgstPercentage);
    const sgstPct = gstRate(data.sgstPercentage);
    const finalCgst = data.cgstGrandTotal !== undefined ? parseFloat(data.cgstGrandTotal) : (finalTaxable * (cgstPct / 100));
    const finalSgst = data.sgstGrandTotal !== undefined ? parseFloat(data.sgstGrandTotal) : (finalTaxable * (sgstPct / 100));
    const finalDiscount = data.discountValue !== undefined ? parseFloat(data.discountValue) : (calculatedItemDiscount + invDiscAmt);
    const finalGrandTotal = data.netTotal !== undefined ? parseFloat(data.netTotal) : (data.grandTotal !== undefined ? parseFloat(data.grandTotal) : (finalTaxable + finalCgst + finalSgst));
    const totalQty = calculatedQty || 1;

    const invoiceDateFormatted = formatDate(data.date || data.invoiceDate);
    const dueDateFormatted = formatDate(data.dueDate || data.validUntil || data.date || data.invoiceDate);

    // Only taxes above 0% are printed. They fill the template's CGST slot first, then the SGST slot.
    // The SGST slot has a row of its own, so it is removed when unused; the CGST slot shares its row
    // with "Total Amount (in words)", so only its cells are cleared.
    const taxLines = [
        { label: 'CGST', pct: cgstPct, amount: finalCgst },
        { label: 'SGST', pct: sgstPct, amount: finalSgst }
    ].filter(line => line.pct > 0);
    if (!taxLines[1]) {
        html = html.replace(/<tr[^>]*>(?:(?!<\/tr>)[\s\S])*?SGST &lt;PERCENTAGE&gt;[\s\S]*?<\/tr>/gi, '');
    }

    // A partly paid invoice lists the amount received and the balance still due under the TOTAL row
    const paidAmount = parseFloat(data.paidAmount) || 0;
    if (paidAmount > 0 && paidAmount < finalGrandTotal) {
        const totalRow = html.match(/<tr[^>]*>(?:(?!<\/tr>)[\s\S])*?&lt;Total Amount&gt;[\s\S]*?<\/tr>/i)?.[0];
        if (totalRow) {
            // Same layout as TOTAL, in medium weight and a smaller size so TOTAL stays the emphasis
            const summaryRow = (label, amount) => totalRow
                .replace(/border-top-width:1pt/g, 'border-top-width:0pt')
                .replace(/font-weight:700/g, 'font-weight:600')
                .replace(/font-size:12\.5pt/g, 'font-size:10pt')
                .replace('>TOTAL<', `>${label}<`)
                .replace('&lt;Total Amount&gt;', amount.toFixed(2));
            html = html.replace(totalRow, () =>
                totalRow + summaryRow('AMOUNT PAID', paidAmount) + summaryRow('BALANCE DUE', finalGrandTotal - paidAmount));
        }
    }

    const clientNameVal = data.clientName || data.companyName || '';
    const customerGstVal = data.customerGstNo || data.companyGstNo || (data.gstNo && data.gstNo !== 'ALFKDJAOFJFASFD' ? data.gstNo : '');

    // Replace PROFORMA prefix tags
    html = html.replaceAll('&lt;PROFORMA&gt; INVOICE', data.documentType === 'proforma' ? 'PROFORMA INVOICE' : 'TAX INVOICE');
    html = html.replaceAll('&lt;PROFORMA&gt; Invoice #:', data.documentType === 'proforma' ? 'Proforma Invoice #:' : 'Invoice #:');
    html = html.replaceAll('&lt;PROFORMA&gt; Invoice Date:', data.documentType === 'proforma' ? 'Proforma Invoice Date:' : 'Invoice Date:');
    html = html.replaceAll('Due Date :', 'Due Date:');

    // Replace the two <dd_mon_year> placeholders sequentially (1st = Invoice Date, 2nd = Due Date)
    html = html.replace('&lt;dd_mon_year&gt;', invoiceDateFormatted);
    html = html.replace('&lt;dd_mon_year&gt;', dueDateFormatted);

    const replacements = {
        '&lt;INVOICENO&gt;': data.invoiceNumber || 'PREVIEW',
        '&lt;CUSTOMERNAME&gt;': clientNameVal,
        '&lt;GSTIN&gt;': customerGstVal,
        '&lt;PH.NO&gt;': data.phone || '',
        '&lt;EMAILADDRESS&gt;': data.email || '',
        '&lt;ADDRESS&gt;': data.address || '',
        'Place of Supply: 33-TAMILNADU': `Place of Supply: ${data.placeOfSupply || '33-TAMILNADU'}`,
        '&lt;Tax Amount&gt;': finalTaxable.toFixed(2),
        // Tax lines with a 0% rate are left out (see taxLines above)
        'CGST &lt;PERCENTAGE&gt;': taxLines[0] ? `${taxLines[0].label} (${taxLines[0].pct}%)` : '',
        '&lt;CGST Value&gt;': taxLines[0] ? taxLines[0].amount.toFixed(2) : '',
        'SGST &lt;PERCENTAGE&gt;': taxLines[1] ? `${taxLines[1].label} (${taxLines[1].pct}%)` : '',
        '&lt;SGST Value&gt;': taxLines[1] ? taxLines[1].amount.toFixed(2) : '',
        '&lt;Discount Amount&gt;': finalDiscount.toFixed(2),
        '&lt;Total Amount&gt;': finalGrandTotal.toFixed(2),
        '&lt;TotalItems&gt;': (items.length || 1).toString(),
        '&lt;Quantity&gt;': totalQty.toString(),
        '&lt;TotalAmountInWords&gt;': convertNumberToIndianWords(finalGrandTotal)
    };

    for (const [key, val] of Object.entries(replacements)) {
        html = html.replaceAll(key, val);
    }

    // Strip empty <p> tags on Page 1 to prevent extra spacing
    html = html.replace(/<p[^>]*>\s*(?:<span[^>]*>\s*<\/span>)?\s*<\/p>/gi, '');

    // ─── Attach Page 2 (Bank Details + Terms & Conditions) ─────────────────────
    if (page2Html) {
        // Custom Terms & Conditions replace the template's list, keeping its list-item styling
        const customTerms = toTermLines(data.termsAndConditions);
        if (customTerms.length > 0) {
            page2Html = page2Html.replace(TERMS_LIST_PATTERN, (match, open, list, close) => {
                const itemTemplate = list.match(/<li[^>]*>[\s\S]*?<\/li>/i)?.[0];
                if (!itemTemplate) return match;
                const items = customTerms
                    .map(term => itemTemplate.replace(/(<span[^>]*>)[\s\S]*?(<\/span>)/, (m, a, b) => a + escapeHtml(term) + b))
                    .join('');
                return open + items + close;
            });
        }

        // Extract Page 2 extra styles and body content
        const p2StyleMatch = page2Html.match(/<style[^>]*>([\s\S]*?)<\/style>/i);
        if (p2StyleMatch) {
            html = html.replace('</head>', `<style>${p2StyleMatch[1]}</style></head>`);
        }

        const p2BodyMatch = page2Html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
        if (p2BodyMatch) {
            let p2Body = p2BodyMatch[1];
            // Strip trailing empty <p> tags from page 2 as well
            p2Body = p2Body.replace(/<p[^>]*>\s*(?:<span[^>]*>\s*<\/span>)?\s*<\/p>/gi, '');

            const page2Container = `<div style="page-break-before: always; break-before: page; padding-top: 10pt;">${p2Body}</div>`;
            html = html.replace('</body>', `${page2Container}</body>`);
        }
    }

    // ─── Inject CSS Overrides for Full-Width A4 Rendering ──────────────────────
    const fullWidthStyles = `<style>
      @page {
        size: A4;
        margin: 0;
      }
      body.doc-content {
        max-width: 100% !important;
        width: 100% !important;
        padding: 36pt 36pt 36pt 36pt !important;
        box-sizing: border-box !important;
      }
      table {
        width: 100% !important;
        margin-left: 0 !important;
        margin-right: 0 !important;
      }
    </style>`;
    html = html.replace('</head>', `${fullWidthStyles}</head>`);

    // Remove inline max-width:451.5pt and padding:72pt from <body ...> tag
    html = html.replace(/(<body[^>]*style=")([^"]*)(")/i, (match, open, style, close) => {
        const cleanedStyle = style
            .replace(/max-width\s*:[^;]+;?/gi, '')
            .replace(/padding\s*:[^;]+;?/gi, '')
            .trim();
        return `${open}${cleanedStyle};max-width:100%;width:100%;padding:36pt 36pt 36pt 36pt;box-sizing:border-box;${close}`;
    });

    // A fixed element is printed on every page
    if (data.cancelled) {
        html = html.replace('</body>', `<div style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none;"><span style="font:110px Helvetica,Arial,sans-serif;color:rgba(230,26,26,0.4);transform:rotate(-45deg);">CANCELLED</span></div></body>`);
    }

    return html;
}

/**
 * Uploads a PDF buffer to Google Cloud Storage bucket (private, no ACL).
 * Returns the GCS object path (not a public URL).
 * Files are accessed securely through the backend streaming endpoint.
 */
async function uploadPdfToGCS(pdfBuffer, invoiceNumber, isProforma = false, paidAmount = 0, cancelled = false) {
    const folder = isProforma ? 'proforma-invoices' : 'invoices';
    const fileName = `${folder}/${invoiceNumber}.pdf`;
    const file = bucket.file(fileName);

    await file.save(pdfBuffer, {
        // Records what is printed on this PDF and the layout used (see getStoredPdfInfo)
        metadata: {
            contentType: 'application/pdf',
            metadata: { paidAmount: String(parseFloat(paidAmount) || 0), paymentLayout: PAYMENT_LAYOUT_VERSION, cancelled: cancelled ? '1' : '0' }
        },
        resumable: false
        // No 'public: true' — bucket uses uniform access, no legacy ACLs allowed
    });

    // Store the GCS path — file is served via the backend /api/invoices/:id/pdf endpoint
    const gcsPath = `gs://${bucket.name}/${fileName}`;
    return gcsPath;
}

/**
 * Downloads a file from GCS by its object path and returns the buffer.
 */
async function downloadPdfFromGCS(gcsPath) {
    // gcsPath format: gs://bucket-name/folder/file.pdf
    const objectName = gcsPath.replace(/^gs:\/\/[^/]+\//, '');
    const file = bucket.file(objectName);
    const [buffer] = await file.download();
    return buffer;
}

/**
 * Paid amount printed on a stored PDF (0 for PDFs made before payments were printed), the
 * Amount Paid / Balance Due layout version it was made with, and whether it is marked CANCELLED.
 */
async function getStoredPdfInfo(gcsPath) {
    const objectName = gcsPath.replace(/^gs:\/\/[^/]+\//, '');
    const [meta] = await bucket.file(objectName).getMetadata();
    return {
        paidAmount: parseFloat(meta.metadata?.paidAmount) || 0,
        paymentLayout: meta.metadata?.paymentLayout || null,
        cancelled: meta.metadata?.cancelled === '1'
    };
}

/**
 * Step 1: Generates PDF buffer using local HTML template + Puppeteer.
 * Step 2: Uploads PDF to GCS bucket (private).
 * Step 3: Returns the GCS path for storage in database.
 * isPreview=true skips the GCS upload and returns the raw buffer only.
 */
async function generateInvoicePDF(data, isPreview = false) {
    try {
        const html = await renderInvoiceHTML(data);
        const pdfBuffer = await withBrowserPage(async (page) => {
            // Set viewport to A4 at 96dpi (595.28pt * 96/72 ≈ 794px).
            // Google Docs body (max-width:451.5pt + padding:72pt×2) = 595.5pt total,
            // so this viewport makes the template render at exactly A4 dimensions.
            await page.setViewport({ width: 794, height: 1123, deviceScaleFactor: 1 });
            await page.setContent(html, { waitUntil: 'domcontentloaded' });

            // Puppeteer 22+ returns a Uint8Array: wrap it in a Buffer so toString('base64') and
            // res.send() treat it as binary (a Uint8Array becomes "37,80,68,…" / a JSON object)
            return Buffer.from(await page.pdf({
                format: 'A4',
                printBackground: true,
                margin: { top: '0px', right: '0px', bottom: '0px', left: '0px' }
            }));

        });
        
        if (isPreview) {
            // For preview: just return the raw PDF buffer, skip GCS upload
            return { pdfBuffer, html, contentType: 'application/pdf' };
        }

        // For real invoice creation/update: upload to GCS (private) and return the GCS path
        const isProforma = data.documentType === 'proforma';
        const invoiceNumber = data.invoiceNumber || `preview_${Date.now()}`;
        const gcsPath = await uploadPdfToGCS(pdfBuffer, invoiceNumber, isProforma, data.paidAmount, data.cancelled);

        return {
            pdfBuffer,
            html,
            contentType: 'application/pdf',
            webViewLink: gcsPath,   // gs://bucket/folder/file.pdf — stored in DB
            previewUrl: gcsPath
        };
    } catch (error) {
        console.error('Error generating invoice PDF:', error);
        throw error;
    }
}

module.exports = {
    withBrowserPage,
    convertNumberToIndianWords,
    generateInvoicePDF,
    syncInvoiceTemplateFromGoogleDocs,
    renderInvoiceHTML,
    getDefaultInvoiceTerms,
    uploadPdfToGCS,
    downloadPdfFromGCS,
    getStoredPdfInfo,
    PAYMENT_LAYOUT_VERSION
};
