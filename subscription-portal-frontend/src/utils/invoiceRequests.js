// Urgent invoices an admin created (GET /invoice-requests), as shown to the admin and the Super Admin
export const formatRupees = (value) => `₹${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// The lines entered by the admin; the items inside a kit are listed under it
export const requestLines = (request) => {
  const items = request.items || [];
  return items.filter(i => !i.parentKey).map(line => ({
    ...line, parts: line.kitKey ? items.filter(i => i.parentKey === line.kitKey) : []
  }));
};

export const requestModels = (request) => {
  const names = requestLines(request).filter(l => String(l.type).toLowerCase() !== 'sim').map(l => l.name);
  return [...new Set(names.length ? names : requestLines(request).map(l => l.name))];
};

// Key of STATUSES (utils/tickets)
export const requestStatus = (request) => ({ pending: 'approval', rejected: 'not_approved', approved: 'closed' }[request.status]);
