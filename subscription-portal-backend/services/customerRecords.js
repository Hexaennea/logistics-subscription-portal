const pool = require('../config/db');

// Names under which tables keep a customer's id. The tables are read from the database itself, so one
// added later is checked too. Most have no foreign key: the database alone would not stop a delete.
const ID_COLUMNS = ['customer_id', 'company_id', 'customer', 'target_customer_id', 'customer_details_id', 'hexaennea_logistics_customers_id'];

// What the user is told for the tables they know; anything else is "other saved records"
const LABELS = {
    portal_invoices: 'invoices',
    invoice_requests: 'invoice requests',
    installation_projects: 'tickets',
    subscription_plan_purchases: 'subscription plans',
    device_purchase: 'devices',
    device_inventory: 'devices',
    truck_details: 'trucks',
    device_app_login: 'app logins',
    user: 'app users',
    hexigo_customer_gst_details: 'GST details',
    chassis_list: 'chassis list'
};
const OTHER = 'other saved records';

/** What is saved for this customer, e.g. ['invoices', 'trucks']. Empty when nothing is: only then may they be deleted. */
async function findCustomerRecords(customerId) {
    const [columns] = await pool.query(`
        SELECT c.TABLE_NAME AS table_name, c.COLUMN_NAME AS column_name
        FROM information_schema.COLUMNS c
        JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
        WHERE c.TABLE_SCHEMA = DATABASE() AND t.TABLE_TYPE = 'BASE TABLE'
          AND c.TABLE_NAME <> 'hexaennea_logistics_customers' AND LOWER(c.COLUMN_NAME) IN (?)`, [ID_COLUMNS]);
    const isUsed = async ({ table_name, column_name }) => {
        const [rows] = await pool.query('SELECT 1 FROM ?? WHERE ?? = ? LIMIT 1', [table_name, column_name, customerId]);
        return rows.length > 0;
    };

    const found = new Set();
    for (const column of columns.filter(c => LABELS[c.table_name])) {
        if (await isUsed(column)) found.add(LABELS[column.table_name]);
    }
    if (found.size > 0) return [...found];

    for (const column of columns.filter(c => !LABELS[c.table_name])) {
        if (await isUsed(column)) return [OTHER];
    }
    return [];
}

module.exports = { findCustomerRecords };
