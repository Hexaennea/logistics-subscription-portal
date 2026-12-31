import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { Search, ChevronDown, ChevronRight, RefreshCw, Users, FileText, IndianRupee, AlertTriangle, Cpu, Wrench, CreditCard } from 'lucide-react';
import { API_URL } from '../config';
import { TablePagination } from '../components/ReusableTable';
import SkeletonLoader from '../components/SkeletonLoader';
import { indiaTime } from '../utils/savedTime';

const DEVICE_ITEM_TYPES = ['device', 'sim', 'hardware', 'attachment', 'product', 'camera', 'tracker', 'sensor', 'controller'];
const INSTALLED_PROJECT_STATUSES = ['Approved', 'Completed'];
const INACTIVE_PROFORMA_STATUSES = ['cancelled', 'converted', 'declined'];
const PAYMENT_STATUSES = ['All', 'Not Invoiced', 'Unpaid', 'Partially Paid', 'Paid'];
const PAYMENT_BADGES = { 'Not Invoiced': 'secondary', Unpaid: 'danger', 'Partially Paid': 'warning', Paid: 'success' };
const PAGE_SIZE = 10;
const BELOW_LAPTOP_QUERY = '(max-width: 1199.98px)'; // same point where the detail sections stop sitting side by side
const formatINR = (value) => `₹${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const formatDate = (value) => (value ? new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
// Payment dates are saved as IST wall-clock time and arrive as "…Z": read them in UTC so a payment
// made after 6:30 pm does not show as the next day
const formatPaymentDay = (value) => (value ? new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—');

const groupBy = (rows, getKey) => rows.reduce((map, row) => {
  const key = getKey(row);
  (map[key] = map[key] || []).push(row);
  return map;
}, {});
const sumBy = (rows, getValue) => rows.reduce((total, row) => total + Number(getValue(row) || 0), 0);
const getItemCategory = (itemType) => {
  const t = (itemType || '').toLowerCase();
  if (t === 'subscription') return 'Subscription';
  if (t === 'service') return 'Service';
  return DEVICE_ITEM_TYPES.includes(t) ? 'Device / Hardware' : 'Other';
};
const getPaymentStatus = (invoicedTotal, paidTotal, invoiceCount) => {
  if (invoiceCount === 0) return 'Not Invoiced';
  if (invoicedTotal - paidTotal <= 0.5) return 'Paid';
  return paidTotal > 0 ? 'Partially Paid' : 'Unpaid';
};

// One customer's figures, built from the prefetched rows
function buildCustomerSummary(customer, lookups) {
  const customerInvoices = lookups.invoicesByCustomer[customer.id] || [];
  const taxInvoices = customerInvoices.filter(i => i.document_type === 'invoice' && i.status !== 'cancelled');
  const openProformas = customerInvoices.filter(i => i.document_type === 'proforma' && !INACTIVE_PROFORMA_STATUSES.includes(i.status));

  // Purchased = tax invoices plus confirmed proformas, merged per item
  const billedInvoiceIds = [...taxInvoices, ...openProformas.filter(p => p.order_confirmation === 1)].map(i => i.id);
  const purchasedItems = Object.values(billedInvoiceIds
    .flatMap(id => lookups.itemsByInvoice[id] || [])
    .reduce((acc, item) => {
      const category = getItemCategory(item.item_type);
      const key = `${category}|${item.description}`;
      acc[key] = acc[key] || { category, description: item.description, unit: item.unit, quantity: 0, amount: 0 };
      acc[key].quantity += Number(item.quantity || 0);
      acc[key].amount += Number(item.amount || 0);
      return acc;
    }, {}));

  const installations = (lookups.devicesByCustomer[customer.id] || []).map(device => {
    const project = lookups.projectByInvoiceTruck[`${device.portal_invoice_id}|${device.truck_id}`] || lookups.projectByTruck[device.truck_id];
    const installed = device.is_attached === 1 || INSTALLED_PROJECT_STATUSES.includes(project?.status);
    return { ...device, project, installed };
  });

  const invoicedTotal = sumBy(taxInvoices, i => i.total_amount);
  const paidTotal = sumBy(taxInvoices, i => i.paid_amount);
  const lastPaymentDate = taxInvoices.reduce((latest, i) => (
    i.last_payment_date && (!latest || new Date(i.last_payment_date) > new Date(latest)) ? i.last_payment_date : latest
  ), null);
  const subscriptions = lookups.subscriptionsByCustomer[customer.id] || [];

  return {
    ...customer,
    invoices: customerInvoices,
    taxInvoiceCount: taxInvoices.length,
    proformaCount: openProformas.length,
    proformaTotal: sumBy(openProformas, p => p.total_amount),
    invoicedTotal,
    paidTotal,
    outstanding: Math.max(0, invoicedTotal - paidTotal),
    lastPaymentDate,
    paymentStatus: getPaymentStatus(invoicedTotal, paidTotal, taxInvoices.length),
    purchasedItems,
    devicesPurchased: sumBy(purchasedItems.filter(i => i.category === 'Device / Hardware'), i => i.quantity),
    installations,
    installedCount: installations.filter(d => d.installed).length,
    pendingProjects: (lookups.projectsByCustomer[customer.id] || []).filter(p => !INSTALLED_PROJECT_STATUSES.includes(p.status)).length,
    subscriptions,
    activeSubscriptions: subscriptions.filter(s => s.status === 'active').length
  };
}

export default function CustomerDashboard() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [expandedId, setExpandedId] = useState(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [isBelowLaptop, setIsBelowLaptop] = useState(() => window.matchMedia(BELOW_LAPTOP_QUERY).matches);

  useEffect(() => {
    const mediaQuery = window.matchMedia(BELOW_LAPTOP_QUERY);
    const handleChange = (e) => setIsBelowLaptop(e.matches);
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  const fetchOverview = async () => {
    try {
      setLoading(true);
      const res = await axios.get(`${API_URL}/dashboard/customer-overview`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
      });
      setData(res.data);
      setError('');
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load customer dashboard');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchOverview(); }, []);

  // Group the bulk rows once, then build every customer's summary from the lookups
  const summaries = useMemo(() => {
    if (!data) return [];
    const lookups = {
      invoicesByCustomer: groupBy(data.invoices, r => r.customer_id),
      itemsByInvoice: groupBy(data.items, r => r.invoice_id),
      devicesByCustomer: groupBy(data.devices, r => r.customer_id),
      projectsByCustomer: groupBy(data.projects, r => r.customer_id),
      subscriptionsByCustomer: groupBy(data.subscriptions, r => r.customer_id),
      projectByInvoiceTruck: Object.fromEntries(data.projects.map(p => [`${p.portal_invoice_id}|${p.truck_id}`, p])),
      projectByTruck: Object.fromEntries(data.projects.filter(p => p.truck_id).map(p => [p.truck_id, p]))
    };
    return data.customers
      .map(c => buildCustomerSummary(c, lookups))
      .sort((a, b) => b.outstanding - a.outstanding || b.invoicedTotal - a.invoicedTotal);
  }, [data]);

  const totals = useMemo(() => ({
    customers: summaries.length,
    invoicedCustomers: summaries.filter(s => s.taxInvoiceCount > 0).length,
    invoicedTotal: sumBy(summaries, s => s.invoicedTotal),
    paidTotal: sumBy(summaries, s => s.paidTotal),
    outstanding: sumBy(summaries, s => s.outstanding),
    proformaTotal: sumBy(summaries, s => s.proformaTotal),
    installed: sumBy(summaries, s => s.installedCount),
    assigned: sumBy(summaries, s => s.installations.length),
    pendingProjects: sumBy(summaries, s => s.pendingProjects)
  }), [summaries]);

  const filtered = useMemo(() => {
    const search = searchTerm.trim().toLowerCase();
    return summaries.filter(s =>
      (statusFilter === 'All' || s.paymentStatus === statusFilter) &&
      (!search || [s.name, s.short_name, s.email_address, s.gstin, ...s.invoices.map(i => i.invoice_number)]
        .some(v => v && String(v).toLowerCase().includes(search)))
    );
  }, [summaries, searchTerm, statusFilter]);

  useEffect(() => { setCurrentPage(1); }, [searchTerm, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const handlePageChange = (page) => {
    setCurrentPage(page);
    setExpandedId(null);
  };

  const kpis = [
    { label: 'Customers', value: totals.customers, sub: `${totals.invoicedCustomers} invoiced · ${totals.customers - totals.invoicedCustomers} not invoiced`, icon: Users, color: 'primary' },
    { label: 'Total Invoiced', value: formatINR(totals.invoicedTotal), sub: `Open proformas ${formatINR(totals.proformaTotal)}`, icon: FileText, color: 'info' },
    { label: 'Payments Received', value: formatINR(totals.paidTotal), sub: totals.invoicedTotal > 0 ? `${Math.round((totals.paidTotal / totals.invoicedTotal) * 100)}% collected` : 'No invoices yet', icon: IndianRupee, color: 'success' },
    { label: 'Outstanding', value: formatINR(totals.outstanding), sub: `${summaries.filter(s => s.outstanding > 0.5).length} customers with dues`, icon: AlertTriangle, color: 'danger' },
    { label: 'Devices Installed', value: `${totals.installed} / ${totals.assigned}`, sub: 'Installed / assigned to trucks', icon: Cpu, color: 'warning' },
    { label: 'Pending Installations', value: totals.pendingProjects, sub: 'Projects not yet approved', icon: Wrench, color: 'secondary' }
  ];

  // Each section describes its cells once ([content, className] per header); wide screens get a
  // table, below laptop width every record becomes its own card with "LABEL: value" lines
  const renderRecords = (headers, records, getKey, getCells, emptyText, renderCardFooter) => {
    if (records.length === 0) return <div className="text-muted small py-2">{emptyText}</div>;

    if (isBelowLaptop) {
      return (
        <div className="d-flex flex-column gap-2">
          {records.map((record, index) => {
            const [[title, titleClass], ...cells] = getCells(record, index);
            return (
              <div key={getKey(record, index)} className="bg-white border rounded-3 overflow-hidden">
                <div className={`px-3 py-2 border-bottom bg-light fw-bold ${titleClass || ''}`} style={{ fontSize: '0.9rem' }}>{title}</div>
                <div className="px-3 py-1">
                  {cells.map(([content, className], cellIndex) => (
                    <div key={headers[cellIndex + 1]} className="d-flex justify-content-between align-items-center gap-3 py-1" style={{ fontSize: '0.82rem' }}>
                      <span className="text-muted fw-semibold text-uppercase" style={{ fontSize: '0.7rem' }}>{headers[cellIndex + 1]}:</span>
                      <span className={`text-end ${className || ''}`}>{content}</span>
                    </div>
                  ))}
                </div>
                {renderCardFooter && renderCardFooter(record)}
              </div>
            );
          })}
        </div>
      );
    }

    return (
      <div className="table-responsive">
        <table className="table table-sm align-middle mb-0" style={{ fontSize: '0.8rem' }}>
          <thead className="table-light"><tr>{headers.map(h => <th key={h} className="text-nowrap">{h}</th>)}</tr></thead>
          <tbody>
            {records.map((record, index) => (
              <tr key={getKey(record, index)}>
                {getCells(record, index).map(([content, className], cellIndex) => (
                  <td key={headers[cellIndex]} className={className}>{content}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  const renderPaymentAction = (invoice, balance) => {
    if (balance <= 0.5) return '—';
    if (invoice.order_confirmation !== 1) {
      return <span className="text-muted text-nowrap" style={{ fontSize: '0.72rem' }} title="Confirm the order before recording a payment">Confirm order first</span>;
    }
    return (
      <Link to={`/invoices/${invoice.id}?action=payment`} className="btn btn-sm btn-success rounded-pill px-2 py-0 fw-semibold d-inline-flex align-items-center gap-1 text-nowrap" style={{ fontSize: '0.72rem' }}>
        <CreditCard size={12} /> Pay
      </Link>
    );
  };

  const renderDetails = (s) => (
    <div className="bg-light p-3">
    <div className="row g-3">
      <div className="col-12 col-xl-60">
        <h6 className="fw-bold mb-2">Invoices & Payments</h6>
        {renderRecords(['Number', 'Type', 'Status', 'Amount', 'Paid', 'Balance', 'Admin', 'Payment'], s.invoices, i => i.id, i => {
          const isOpenInvoice = i.document_type === 'invoice' && i.status !== 'cancelled';
          const balance = isOpenInvoice ? Math.max(0, i.total_amount - i.paid_amount) : 0;
          return [
            [<Link to={`/invoices/${i.id}`} className="fw-semibold text-decoration-none">{i.invoice_number}</Link>],
            [i.document_type === 'proforma' ? 'Proforma' : 'Tax Invoice'],
            [`${i.status}${i.order_confirmation === 1 ? ' · Confirmed' : ''}`, 'text-capitalize'],
            [formatINR(i.total_amount)],
            [i.document_type === 'invoice' ? formatINR(i.paid_amount) : '—', 'text-success'],
            [isOpenInvoice ? formatINR(balance) : '—', 'text-danger fw-semibold'],
            [i.coordinator_name || '—'],
            [renderPaymentAction(i, balance)]
          ];
        }, 'No invoices or proformas yet.')}
      </div>
      <div className="col-12 col-xl-40">
        <h6 className="fw-bold mb-2">Purchased Items</h6>
        {renderRecords(['Item', 'Category', 'Qty', 'Amount'], s.purchasedItems, item => `${item.category}|${item.description}`, item => [
          [item.description, 'fw-semibold'],
          [item.category],
          [`${item.quantity} ${item.unit || ''}`],
          [formatINR(item.amount)]
        ], 'Nothing purchased on invoices or confirmed proformas yet.')}
      </div>
      <div className="col-12 col-xl-8">
        <h6 className="fw-bold mb-2">Installed Devices</h6>
        {renderRecords(['Device', 'IMEI / SIM', 'Truck', 'Assigned On', 'Technician', 'Installation', 'Expires'], s.installations, d => d.id, d => [
          [d.device_name || '—', 'fw-semibold'],
          [d.imei_number || d.sim_number || '—'],
          [d.truck_number || '—'],
          [formatDate(d.installed_at && indiaTime(d.installed_at))],
          [d.project?.technician_name || '—'],
          [<span className={`badge ${d.installed ? 'bg-success' : 'bg-warning text-dark'}`}>{d.installed ? 'Installed' : (d.project?.status || 'Pending')}</span>],
          [formatDate(d.expires_at && indiaTime(d.expires_at))]
        ], 'No devices assigned to this customer yet.')}
      </div>
      <div className="col-12 col-xl-4">
        <h6 className="fw-bold mb-2">Subscriptions</h6>
        {renderRecords(['Plan', 'Status', 'Ends'], s.subscriptions, (sub, index) => `${sub.plan_name}-${index}`, sub => [
          [`${sub.plan_name}${sub.is_device_subscription ? ' (Device)' : ''}`, 'fw-semibold'],
          [sub.status, 'text-capitalize'],
          [formatDate(sub.ends_at)]
        ], 'No subscriptions.')}
      </div>
    </div>
    </div>
  );

  if (loading && !data) {
    return (
      <SkeletonLoader type="page" cards={4} rows={6} cols={5} />
    );
  }

  return (
    <div className="container-fluid py-4">
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-4">
        <div>
          <h2 className="fw-extrabold mb-1" style={{ letterSpacing: '-0.8px' }}>Customer Dashboard</h2>
          <p className="text-muted mb-0" style={{ fontSize: '0.9rem' }}>Invoices, purchases, installations and payments for every customer.</p>
        </div>
        <button type="button" className="btn btn-light border rounded-pill px-3 d-flex align-items-center gap-2" onClick={fetchOverview} disabled={loading}>
          <RefreshCw size={16} className={loading ? 'spin' : ''} /> Refresh
        </button>
      </div>

      {error && <div className="alert alert-danger border-0 rounded-3 p-3 mb-4">{error}</div>}

      <div className="row g-3 mb-4">
        {kpis.map(({ label, value, sub, icon: Icon, color }) => (
          <div key={label} className="col-6 col-md-4 col-xl-2">
            <div className="glass-card p-3 h-100 rounded-3 border bg-white" style={{ marginBottom: 0 }}>
              <div className="d-flex justify-content-between align-items-center mb-1">
                <span className="text-muted fw-semibold text-uppercase" style={{ fontSize: '0.68rem' }}>{label}</span>
                <Icon size={16} className={`text-${color}`} />
              </div>
              <div className={`fw-extrabold fs-5 text-${color === 'secondary' ? 'dark' : color}`}>{value}</div>
              <div className="text-muted" style={{ fontSize: '0.72rem' }}>{sub}</div>
            </div>
          </div>
        ))}
      </div>

      <div className="bg-white rounded-4 border shadow-sm overflow-hidden">
        <div className="p-3 border-bottom d-flex flex-wrap gap-2 justify-content-between align-items-center">
          <div className="input-group" style={{ flex: '1 1 260px', maxWidth: '360px' }}>
            <span className="input-group-text bg-white border-end-0"><Search size={16} className="text-muted" /></span>
            <input type="text" className="form-control border-start-0 ps-0" placeholder="Search customer, GSTIN, email, invoice no." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} />
          </div>
          <div className="status-filter-group">
            {PAYMENT_STATUSES.map(status => (
              <button key={status} type="button" className={`btn btn-sm rounded-pill px-3 text-nowrap ${statusFilter === status ? 'btn-primary' : 'btn-outline-secondary'}`} onClick={() => setStatusFilter(status)}>
                {status} ({status === 'All' ? summaries.length : summaries.filter(s => s.paymentStatus === status).length})
              </button>
            ))}
          </div>
        </div>

        {isBelowLaptop ? (
          <div className="p-3">
            {renderRecords(
              ['Customer', 'Invoices', 'Invoiced', 'Paid', 'Outstanding', 'Devices (Inst. / Asg. / Pur.)', 'Active Subs', 'Last Payment', 'Status'],
              pageRows,
              s => s.id,
              s => [
                [<div><div>{s.name}</div><div className="text-muted fw-normal" style={{ fontSize: '0.72rem' }}>{s.short_name || s.email_address || ''}</div></div>],
                [`${s.taxInvoiceCount} INV · ${s.proformaCount} PF`],
                [formatINR(s.invoicedTotal)],
                [formatINR(s.paidTotal), 'text-success'],
                [formatINR(s.outstanding), `fw-bold ${s.outstanding > 0.5 ? 'text-danger' : 'text-muted'}`],
                [`${s.installedCount} / ${s.installations.length} / ${s.devicesPurchased}`],
                [s.activeSubscriptions],
                [formatPaymentDay(s.lastPaymentDate)],
                [<span className={`badge bg-${PAYMENT_BADGES[s.paymentStatus]} ${s.paymentStatus === 'Partially Paid' ? 'text-dark' : ''}`}>{s.paymentStatus}</span>]
              ],
              'No customers match your filters.',
              s => (
                <>
                  <button type="button" className="btn btn-sm btn-link w-100 border-top rounded-0 fw-semibold text-decoration-none d-flex align-items-center justify-content-center gap-1" onClick={() => setExpandedId(prev => (prev === s.id ? null : s.id))}>
                    {expandedId === s.id ? <><ChevronDown size={16} /> Hide details</> : <><ChevronRight size={16} /> View details</>}
                  </button>
                  {expandedId === s.id && <div className="border-top">{renderDetails(s)}</div>}
                </>
              )
            )}
          </div>
        ) : (
        <div className="table-responsive">
          <table className="table table-hover align-middle mb-0" style={{ fontSize: '0.85rem' }}>
            <thead className="table-light">
              <tr>
                <th style={{ width: '32px' }}></th>
                <th>Customer</th>
                <th className="text-nowrap">Invoices</th>
                <th className="text-end text-nowrap">Invoiced</th>
                <th className="text-end text-nowrap">Paid</th>
                <th className="text-end text-nowrap">Outstanding</th>
                <th className="text-center text-nowrap">Devices (Installed / Assigned / Purchased)</th>
                <th className="text-center text-nowrap">Active Subs</th>
                <th className="text-nowrap">Last Payment</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map(s => (
                <React.Fragment key={s.id}>
                  <tr style={{ cursor: 'pointer' }} onClick={() => setExpandedId(prev => (prev === s.id ? null : s.id))}>
                    <td>{expandedId === s.id ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</td>
                    <td>
                      <div className="fw-bold text-dark">{s.name}</div>
                      <div className="text-muted" style={{ fontSize: '0.72rem' }}>{s.short_name || s.email_address || ''}</div>
                    </td>
                    <td className="text-nowrap">{s.taxInvoiceCount} INV · {s.proformaCount} PF</td>
                    <td className="text-end">{formatINR(s.invoicedTotal)}</td>
                    <td className="text-end text-success">{formatINR(s.paidTotal)}</td>
                    <td className={`text-end fw-bold ${s.outstanding > 0.5 ? 'text-danger' : 'text-muted'}`}>{formatINR(s.outstanding)}</td>
                    <td className="text-center">{s.installedCount} / {s.installations.length} / {s.devicesPurchased}</td>
                    <td className="text-center">{s.activeSubscriptions}</td>
                    <td className="text-nowrap">{formatPaymentDay(s.lastPaymentDate)}</td>
                    <td><span className={`badge bg-${PAYMENT_BADGES[s.paymentStatus]} ${s.paymentStatus === 'Partially Paid' ? 'text-dark' : ''}`}>{s.paymentStatus}</span></td>
                  </tr>
                  {expandedId === s.id && (
                    <tr><td colSpan={10} className="p-0">{renderDetails(s)}</td></tr>
                  )}
                </React.Fragment>
              ))}
              {filtered.length === 0 && (
                <tr><td colSpan={10} className="text-center text-muted py-5">No customers match your filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        )}

        <TablePagination
          pagination={{ page: currentPage, pages: totalPages, total: filtered.length, limit: PAGE_SIZE }}
          onPageChange={handlePageChange}
        />
      </div>
    </div>
  );
}
