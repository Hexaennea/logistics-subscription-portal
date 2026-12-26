import * as XLSX from 'xlsx';

// File picker filter for fuel calibration sheets: every Excel format plus CSV / OpenDocument
export const CALIBRATION_FILE_ACCEPT = [
  '.xlsx', '.xls', '.xlsm', '.xlsb', '.xltx', '.xltm', '.csv', '.ods',
  'text/csv',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
].join(',');

// An empty sheet to fill in: 0 to 500 litres in steps of 10
export function downloadCalibrationTemplate() {
  const sheet = XLSX.utils.json_to_sheet(Array.from({ length: 51 }, (_, i) => ({ liters: i * 10, sensor: '' })));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Fuel Calibration');
  XLSX.writeFile(book, 'Fuel_Calibration_Template.xlsx');
}

// Header detection, after lower-casing and stripping spaces/BOM/punctuation.
// Partial matches so headers like "Fuel (L)", "Litres Filled" or "Sensor Value (mV)" are recognised.
const normalizeKey = (key) => String(key).replace(/^﻿/, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const isSensorHeader = (key) => /sensor|adc|reading|value/.test(key);
const isLitersHeader = (key) => /lit|ltr|volume/.test(key) || key === 'l' || (key.includes('fuel') && !isSensorHeader(key));

const toNumber = (val) => {
  if (val === undefined || val === null || String(val).trim() === '') return NaN;
  return typeof val === 'number' ? val : Number(String(val).replace(/,/g, '').trim());
};

// Locates the header row (it may sit below a title row) and the liters/sensor columns.
// With no recognisable headers, falls back to the first two columns.
const findColumns = (rows) => {
  for (let r = 0; r < Math.min(rows.length, 10); r++) {
    const keys = rows[r].map(normalizeKey);
    const litersCol = keys.findIndex(isLitersHeader);
    const sensorCol = keys.findIndex((k, i) => i !== litersCol && isSensorHeader(k));
    if (litersCol !== -1 && sensorCol !== -1) return { headerRow: r, litersCol, sensorCol };
  }
  return { headerRow: -1, litersCol: 0, sensorCol: 1 };
};

/**
 * Reads a calibration file (xlsx/xls/xlsm/xlsb/csv/ods) and resolves to [{ liters, sensor }].
 * Rejects with a user-facing message when the file can't be read or has no valid rows.
 */
export function parseCalibrationFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read the file.'));
    reader.onload = (evt) => {
      try {
        // ArrayBuffer input lets SheetJS detect the format (including UTF-8 CSV) itself
        const wb = XLSX.read(new Uint8Array(evt.target.result), { type: 'array' });
        // Raw rows (arrays) so the header row and columns can be detected rather than assumed
        const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '', blankrows: false });
        const { headerRow, litersCol, sensorCol } = findColumns(rows);

        const data = rows.slice(headerRow + 1).reduce((acc, row) => {
          const liters = toNumber(row[litersCol]);
          const sensor = toNumber(row[sensorCol]);
          if (!isNaN(liters) && !isNaN(sensor)) acc.push({ liters, sensor });
          return acc;
        }, []);

        if (data.length === 0) {
          reject(new Error('No valid calibration data found. Please ensure both liters and sensor columns are filled.'));
        } else {
          resolve(data);
        }
      } catch {
        reject(new Error('Failed to parse the file. Upload an Excel (.xlsx, .xls) or CSV file.'));
      }
    };
    reader.readAsArrayBuffer(file);
  });
}
