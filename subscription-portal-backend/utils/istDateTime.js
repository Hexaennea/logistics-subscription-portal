// IST date helpers. Dates are saved as IST wall-clock time ("YYYY-MM-DD HH:mm:ss"), but the server
// runs in UTC, so nothing here may depend on the server's own timezone (that added +5:30 to saved
// dates, and +11:00 on renewals).

const IST_OFFSET_MS = 330 * 60 * 1000;

const IST_DATE_TIME_FORMAT = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23', // 00-23, so midnight is never written as 24:00:00
});

function isValidDate(date) {
    return date instanceof Date && !Number.isNaN(date.getTime());
}

// A moment as IST wall-clock text, ready to save in a DATETIME column
function toISTDateTime(date = new Date()) {
    const p = {};
    for (const part of IST_DATE_TIME_FORMAT.formatToParts(date)) p[part.type] = part.value;
    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

// A date string without a timezone ("2026-12-01T10:00", "2026-12-01 10:00:00", "2026-12-01") is IST time
function parseIST(value) {
    if (value instanceof Date) return new Date(value.getTime());
    const text = String(value).trim();
    const m = text.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::(\d{2}))?)?$/);
    if (m) return new Date(`${m[1]}T${m[2] || '00:00'}:${m[3] || '00'}+05:30`);
    return new Date(text);
}

// A DATETIME read from the DB: the pool reads it as UTC (config/db.js timezone '+00:00'),
// but the saved value is IST wall-clock time, so shift it back to the real moment
function fromDbDate(value) {
    if (value instanceof Date) return new Date(value.getTime() - IST_OFFSET_MS);
    return parseIST(value);
}

// Start date + duration ("days" / "months" / "years"), as IST wall-clock text
function calculateExpiry(startDate, duration, type) {
    // Step on the IST wall-clock fields, so a month/year lands on the same IST date and time
    const d = new Date(parseIST(startDate).getTime() + IST_OFFSET_MS);
    const n = parseInt(duration, 10);
    const unit = String(type).toLowerCase();
    if (unit === 'days' || unit === 'day') {
        d.setUTCDate(d.getUTCDate() + n);
    } else if (unit === 'months' || unit === 'month') {
        d.setUTCMonth(d.getUTCMonth() + n);
    } else if (unit === 'years' || unit === 'year') {
        d.setUTCFullYear(d.getUTCFullYear() + n);
    }
    return d.toISOString().slice(0, 19).replace('T', ' ');
}

module.exports = { isValidDate, toISTDateTime, parseIST, fromDbDate, calculateExpiry };
