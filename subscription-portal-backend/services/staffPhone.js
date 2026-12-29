// Mobile numbers of portal users (portal_users.mobile_number, 10 digits without +91). The column is added
// by hand, so everything here also works on a database that does not have it yet.
const pool = require('../config/db');

const MISSING_COLUMN = 'ER_BAD_FIELD_ERROR';

// Adds mobile_number to each user (null when not given)
async function withMobileNumbers(users) {
    const numbers = new Map();
    if (users.length > 0) {
        try {
            const [rows] = await pool.query('SELECT id, mobile_number FROM `portal_users` WHERE id IN (?)', [users.map(u => u.id)]);
            rows.forEach(row => numbers.set(row.id, row.mobile_number || null));
        } catch (err) {
            if (err.code !== MISSING_COLUMN) throw err;
        }
    }
    return users.map(user => ({ ...user, mobile_number: numbers.get(user.id) ?? null }));
}

// Checks a number sent by a form: { value } to save (null clears it), or { problem }
async function readMobileNumber(input) {
    const value = String(input ?? '').trim().replace(/^\+91[\s-]?/, '');
    if (value && !/^[6-9]\d{9}$/.test(value)) return { problem: 'Enter a valid 10-digit mobile number' };
    try {
        await pool.query('SELECT mobile_number FROM `portal_users` LIMIT 0');
    } catch (err) {
        if (err.code !== MISSING_COLUMN) throw err;
        return { problem: 'The mobile number cannot be saved yet: portal_users has no mobile_number column' };
    }
    return { value: value || null };
}

const saveMobileNumber = (userId, value) => pool.query('UPDATE `portal_users` SET mobile_number = ? WHERE id = ?', [value, userId]);

module.exports = { withMobileNumbers, readMobileNumber, saveMobileNumber };
