const pool = require('../config/db');
const { generateInvoicePDF } = require('../services/googleDocsService');
const { resolveGstRates } = require('../config/helpers');

async function regenerateAll() {
    try {
        console.log("Fetching existing invoices from database...");
        const [invoices] = await pool.query("SELECT * FROM `portal_invoices` WHERE status != 'cancelled' ORDER BY created_at DESC");
        console.log(`Found ${invoices.length} active/pending/draft invoices to regenerate.`);

        let successCount = 0;
        let errorCount = 0;

        for (let i = 0; i < invoices.length; i++) {
            const invoice = invoices[i];
            console.log(`[${i + 1}/${invoices.length}] Regenerating ${invoice.invoice_number} (ID: ${invoice.id})...`);

            try {
                const [items] = await pool.query(`
                    SELECT 
                        pii.*,
                (SELECT dt.type FROM devices dt WHERE dt.id = pii.device_id) as catalog_type,
                        COALESCE(d.name, sp.plan_name, pii.description) as description,
                        COALESCE(d.type, CASE WHEN sp.id IS NOT NULL THEN 'Subscription' ELSE NULL END, pii.item_type) as item_type
                    FROM \`portal_invoice_items\` pii
                    LEFT JOIN \`devices\` d ON (
                        (LOWER(pii.item_type) = 'device' OR pii.item_type IS NULL) 
                        AND (pii.device_id = d.id OR (pii.device_id IS NULL AND LOWER(TRIM(pii.description)) = LOWER(TRIM(d.name))))
                    )
                    LEFT JOIN \`subscription_plans\` sp ON (
                        (LOWER(pii.item_type) = 'subscription' OR pii.item_type IS NULL) 
                        AND (pii.device_id = sp.id OR (pii.device_id IS NULL AND LOWER(TRIM(pii.description)) = LOWER(TRIM(sp.plan_name))))
                    )
                    WHERE pii.invoice_id = ?
                `, [invoice.id]);

                const [customerRows] = await pool.query("SELECT * FROM `hexaennea_logistics_customers` WHERE id = ?", [invoice.customer_id]);
                const cDetails = customerRows[0] || {};

                let grossItemSubtotal = 0;
                let totalItemDiscounts = 0;

                const lineItems = items.map(item => {
                    const qty = parseFloat(item.quantity || 1);
                    const catP = parseFloat(item.catalog_price || item.unit_price || 0);
                    const unitP = parseFloat(item.unit_price || 0);
                    const gross = catP * qty;

                    let discVal = parseFloat(item.discount_amount || 0);
                    let discPct = parseFloat(item.discount_percentage || 0);
                    const discType = item.discount_type || 'percentage';

                    if (discVal === 0 && parseFloat(item.discount_value) > 0) {
                        if (discType === 'percentage') {
                            discPct = parseFloat(item.discount_value);
                            discVal = gross * (discPct / 100);
                        } else {
                            discVal = Math.min(gross, parseFloat(item.discount_value));
                            discPct = gross > 0 ? (discVal / gross) * 100 : 0;
                        }
                    } else if (discVal === 0 && catP > unitP) {
                        discVal = (catP - unitP) * qty;
                        discPct = catP > 0 ? ((catP - unitP) / catP) * 100 : 0;
                    }

                    const net = item.net_amount !== undefined && item.net_amount !== null ? parseFloat(item.net_amount) : Math.max(0, gross - discVal);
                    grossItemSubtotal += gross;
                    totalItemDiscounts += discVal;

                    return {
                        type: item.item_type || 'Device',
                        name: item.description || 'Item',
                        description: item.description || 'Item',
                        quantity: qty,
                        catalogPrice: catP,
                        unitPrice: catP > 0 ? catP : unitP,
                        discountType: discType,
                        discountValue: item.discount_value || discPct,
                        discountAmount: discVal,
                        discountPercentage: discPct,
                        netAmount: net,
                        price: net,
                        totalPrice: net,
                        validityPeriod: item.validity_period || '',
                        hsn_sac: item.hsn_sac || null,
                        unit: item.unit || 'Piece',
                        showDiscountOnPdf: item.show_discount_on_pdf !== 0,
                        // Kit parts are listed by category under their kit line (matched by the kit row id)
                        kitKey: item.id,
                        category: item.catalog_type || null,
                        showSplitOnPdf: !!item.show_split_on_pdf,
                        parentKey: item.parent_item_id || null
                    };
                });

                const subtotalAfterItemDiscounts = Math.max(0, grossItemSubtotal - totalItemDiscounts);
                const invDiscAmt = parseFloat(invoice.invoice_discount_amount || 0);

                const calcTaxable = Math.max(0, subtotalAfterItemDiscounts - invDiscAmt);
                const taxableAmount = (invoice.taxable_amount !== null && invoice.taxable_amount !== undefined && !isNaN(parseFloat(invoice.taxable_amount)))
                    ? parseFloat(invoice.taxable_amount)
                    : calcTaxable;

                const { cgst: cgstPct, sgst: sgstPct } = resolveGstRates(invoice);
                const cgst = parseFloat(invoice.cgst || (taxableAmount * (cgstPct / 100)));
                const sgst = parseFloat(invoice.sgst || (taxableAmount * (sgstPct / 100)));
                const rawGrandTotal = taxableAmount + cgst + sgst;
                const roundOff = parseFloat(invoice.round_off || 0);
                const grandTotal = parseFloat(invoice.total_amount || (rawGrandTotal + roundOff));

                const clientNameVal = cDetails.Name || invoice.client_name || cDetails.Company_short_name || invoice.company_name || '';
                const companyNameVal = cDetails.Company_short_name || invoice.company_name || cDetails.Name || invoice.client_name || '';
                const customerGstVal = cDetails.gstin || invoice.company_gst_no || '';

                const data = {
                    documentType: invoice.document_type || 'invoice',
                    invoiceNumber: invoice.invoice_number,
                    customerId: invoice.customer_id,
                    clientName: clientNameVal,
                    companyName: companyNameVal,
                    date: invoice.created_at ? new Date(invoice.created_at).toLocaleDateString('en-GB') : new Date().toLocaleDateString('en-GB'),
                    validUntil: invoice.valid_until ? new Date(invoice.valid_until).toLocaleDateString('en-GB') : null,
                    customerReference: invoice.customer_reference || null,
                    hexaenneaGstNo: 'ALFKDJAOFJFASFD',
                    gstNo: 'ALFKDJAOFJFASFD',
                    companyGstNo: customerGstVal,
                    customerGstNo: customerGstVal,
                    placeOfSupply: invoice.place_of_supply || '',
                    address: cDetails.Address || invoice.address || '',
                    phone: cDetails.Contact_Number || cDetails.phone || invoice.phone || '',
                    email: cDetails.email_address || cDetails.email || invoice.email || '',
                    grossSubtotal: grossItemSubtotal,
                    itemDiscountsTotal: totalItemDiscounts,
                    invoiceDiscountType: invoice.invoice_discount_type || 'none',
                    invoiceDiscountValue: parseFloat(invoice.invoice_discount_value || 0),
                    invoiceDiscountAmount: invDiscAmt,
                    discountValue: totalItemDiscounts + invDiscAmt,
                    taxableAmount: taxableAmount.toFixed(2),
                    cgstPercentage: cgstPct,
                    sgstPercentage: sgstPct,
                    cgstGrandTotal: cgst.toFixed(2),
                    sgstGrandTotal: sgst.toFixed(2),
                    grandTotal: grandTotal.toFixed(2),
                    netTotal: grandTotal.toFixed(2),
                    roundOff: roundOff.toFixed(2),
                    items: lineItems
                };

                const pdfData = await generateInvoicePDF(data, false);
                await pool.query("UPDATE `portal_invoices` SET `doc_url` = ? WHERE id = ?", [pdfData.webViewLink, invoice.id]);
                console.log(`✅ Regenerated ${invoice.invoice_number} successfully -> ${pdfData.webViewLink}`);
                successCount++;
            } catch (err) {
                console.error(`❌ Failed to regenerate ${invoice.invoice_number}:`, err.message);
                errorCount++;
            }
        }

        console.log(`\n==============================================`);
        console.log(`Regeneration Complete!`);
        console.log(`Success: ${successCount} invoices`);
        console.log(`Failures: ${errorCount} invoices`);
        console.log(`==============================================\n`);
        process.exit(0);
    } catch (err) {
        console.error("Fatal error during batch regeneration:", err);
        process.exit(1);
    }
}

regenerateAll();
