const CRORE = 10000000;

// Largest amount the database stores (invoice money columns are DECIMAL(15,2)) ≈ ₹1 lakh crore
export const MAX_AMOUNT = 9999999999999.99;

// Error text when any invoice amount (a line, the subtotal or the total) is above MAX_AMOUNT, else null.
// totals = result of the create-invoice calculateTotals()
export const invoiceAmountLimitError = (totals) => {
  if (!totals) return null;
  const tooBig = v => Math.abs(Number(v) || 0) > MAX_AMOUNT;
  const badItem = (totals.processedItems || []).findIndex(i => tooBig(i.grossTotal) || tooBig(i.catalogPrice));
  if (badItem !== -1 || [totals.grossSubtotal, totals.grandTotal, totals.netTotal].some(tooBig)) {
    return `Invoice amount is too large${badItem !== -1 ? ` (item #${badItem + 1})` : ''}. The maximum allowed is ₹${MAX_AMOUNT.toLocaleString('en-IN', { minimumFractionDigits: 2 })} (about ₹1 lakh crore). Please reduce the rate or quantity.`;
  }
  return null;
};
const SHORT_FROM = 10 * CRORE; // ₹10 crore and above are shown in crores

// Full rupee amount in Indian grouping, e.g. ₹12,34,567.00
export const formatINRFull = (value) =>
  `₹${(Number(value) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Rupee amount for display: ₹10 crore and above in short form (₹10 Cr, ₹12.5 Cr, ₹10,000 Cr),
// smaller amounts in full. Pair with title={formatINRFull(value)} so the exact amount shows on hover.
export const formatINR = (value) => {
  const n = Number(value) || 0;
  if (Math.abs(n) < SHORT_FROM) return formatINRFull(n);
  return `₹${(n / CRORE).toLocaleString('en-IN', { maximumFractionDigits: 2 })} Cr`;
};
