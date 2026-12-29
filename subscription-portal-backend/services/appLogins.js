const { v4: uuidv4 } = require('uuid');

/**
 * Customers whose installation is finished (closed after review) and who have no Device app login yet.
 * `coordinatorId` keeps the installations of that admin (Project Coordinator); `projectId` one ticket.
 * Service jobs don't count: nothing was installed.
 */
async function customersWithoutLogin(conn, { coordinatorId = null, projectId = null } = {}) {
    const [rows] = await conn.query(`
        SELECT c.id AS customer_id, c.Name AS customer_name, c.email_address,
               GROUP_CONCAT(DISTINCT COALESCE(pi.invoice_number, p.assignment_id) ORDER BY pi.invoice_number SEPARATOR ', ') AS tickets,
               COUNT(DISTINCT p.id) AS installations, MAX(p.approved_at) AS finished_at
        FROM installation_projects p
        LEFT JOIN portal_invoices pi ON (p.portal_invoice_id = pi.id OR p.assignment_id = pi.invoice_number OR p.assignment_id = pi.id)
        JOIN hexaennea_logistics_customers c ON c.id = COALESCE(p.customer_id, pi.customer_id)
        WHERE p.status = 'Approved' AND p.is_archived = 0
          ${coordinatorId ? 'AND COALESCE(pi.assigned_coordinator_id, p.coordinator_id) = ?' : ''}
          ${projectId ? 'AND p.id = ?' : ''}
          AND NOT EXISTS (SELECT 1 FROM installation_checklist sc WHERE sc.project_id = p.id AND sc.item_name LIKE 'Service: %')
          AND NOT EXISTS (SELECT 1 FROM Device_App_Login d WHERE d.Customer_ID = c.id)
        GROUP BY c.id, c.Name, c.email_address
        ORDER BY finished_at DESC
    `, [coordinatorId, projectId].filter(Boolean));
    return rows;
}

/** The list a user sees: a Super Admin all customers, an admin their own, other roles none */
async function customersToSetUp(conn, user) {
    if (user.role === 'Super Admin') return customersWithoutLogin(conn);
    if (user.role === 'Project Coordinator') return customersWithoutLogin(conn, { coordinatorId: user.id });
    return [];
}

/** After a ticket is closed: asks its admin and the Super Admins to create the customer's app login (one unread reminder per customer) */
async function remindToCreateLogin(conn, coordinatorId, projectId) {
    const [customer] = await customersWithoutLogin(conn, { projectId });
    if (!customer) return;
    const link = `/device-app-users?customer=${encodeURIComponent(customer.customer_id)}`;
    const [superAdmins] = await conn.query("SELECT id FROM portal_users WHERE role = 'Super Admin' AND is_active = 1");
    const [waiting] = await conn.query('SELECT user_id FROM portal_notifications WHERE link = ? AND is_read = 0', [link]);
    const reminded = new Set(waiting.map(n => String(n.user_id)));
    for (const userId of new Set([coordinatorId, ...superAdmins.map(a => a.id)].filter(Boolean).map(String))) {
        if (reminded.has(userId)) continue;
        await conn.query('INSERT INTO portal_notifications SET ?', [{
            id: uuidv4(), title: 'Create App User', type: 'assignment', user_id: userId, link,
            message: `The installation for ${customer.customer_name} (${customer.tickets}) is finished. Create their Device App login.`
        }]);
    }
}

module.exports = { customersToSetUp, remindToCreateLogin };
