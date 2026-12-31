// Text starting with = + - @ would run as a formula in Excel, so it gets a leading apostrophe
const cell = (value) => {
  const text = value === null || value === undefined ? '' : String(value);
  return `"${(typeof value === 'string' && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
};

/** Downloads a CSV file. columns: [{ label, value: row => … }] */
export default function exportCsv(fileName, columns, rows) {
  const lines = [columns.map(c => cell(c.label)), ...rows.map(row => columns.map(c => cell(c.value(row))))];
  const blob = new Blob([`\uFEFF${lines.map(line => line.join(',')).join('\r\n')}`], { type: 'text/csv;charset=utf-8;' }); // the mark makes Excel read ₹ and names correctly
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `${fileName}_${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
