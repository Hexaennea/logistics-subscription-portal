import { useState, useEffect } from 'react';
import Select from '../components/AppSelect';
import { AlertOctagon, AlertTriangle, Check, CheckCircle, ChevronDown, Clock, CreditCard, Edit2, Pencil, Plus, Trash2 } from 'lucide-react';
import axios from 'axios';
import { useAuth } from '../App';
import ListPage, { StatusLabel } from '../components/ListPage';
import { API_URL } from '../config';
import { createPortal } from 'react-dom';
import useUnsavedChanges from '../hooks/useUnsavedChanges';
import { showAlert, showConfirm, showToast } from '../utils/alerts';
import { isExpired, isExpiring, isHardware, isRunning, purchaseDate, statusText, statusTone, withStatus } from '../utils/purchases';

const rupees = (value) => `₹${Number(value || 0).toLocaleString('en-IN')}`;
const ROW_COLOURS = { expired: 'row-expired', expiring_soon: 'row-expiring-soon', lifetime: 'row-lifetime', suspended: 'row-suspended' };

export default function Purchases() {
  const { checkPermission } = useAuth();
  const [purchases, setPurchases] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [deletingId, setDeletingId] = useState(null);

  // Modals
  const [showPurchaseModal, setShowPurchaseModal] = useState(false);
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);

  // Form Fields
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [customPrice, setCustomPrice] = useState(0);
  // As typed; an empty field is saved as 0
  const [cgstAmount, setCgstAmount] = useState('');
  const [sgstAmount, setSgstAmount] = useState('');
  const [gstDetails, setGstDetails] = useState('');
  // Invoice the price was filled from ({ id, number }), sent as portal_invoice_id on activation
  const [invoicedSource, setInvoicedSource] = useState(null);
  // Today in IST as YYYY-MM-DD
  const todayIST = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  // A new subscription may start at most one week back from today (IST)
  const MAX_BACKDATE_DAYS = 7;
  const earliestStartIST = () => {
    const d = new Date(`${todayIST()}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - MAX_BACKDATE_DAYS);
    return d.toISOString().slice(0, 10);
  };
  const [startDate, setStartDate] = useState(todayIST);

  // Searchable select state
  const [searchQuery, setSearchQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);

  // Status Modals Target
  const [targetPurchaseId, setTargetPurchaseId] = useState(null);
  const [targetStatus, setTargetStatus] = useState('active');

  // Edit Modal Target
  const [editData, setEditData] = useState({ id: '', price: 0, date: '', cgst: '', sgst: '', gstDetails: '' });

  const { guard: guardPurchase } = useUnsavedChanges(
    { selectedCustomerId, selectedPlanId, customPrice, cgstAmount, sgstAmount, gstDetails, startDate },
    showPurchaseModal
  );
  const { guard: guardStatus } = useUnsavedChanges(targetStatus, showStatusModal);
  const { guard: guardEdit } = useUnsavedChanges(editData, showEditModal);

  const fetchData = async () => {
    setLoading(true);
    try {
      const get = (path, params) => axios.get(`${API_URL}${path}`, { params, headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });
      const [plansRes, customersRes, salesRes] = await Promise.all([get('/plans'), get('/customers', { limit: 1000 }), get('/reports/sales')]);
      setPlans(plansRes.data);
      setCustomers(customersRes.data.data); // the form lists the ones that fit the chosen plan
      setPurchases(withStatus(salesRes.data));
      setLoadError('');
    } catch (err) {
      console.error(err);
      setLoadError('Failed to load transaction catalogs.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  // When a plan is picked, fill price/GST from the customer's invoice for that plan;
  // fall back to the plan's catalog price when no invoice line is found.
  useEffect(() => {
    setInvoicedSource(null);
    if (!selectedPlanId) return;
    const plan = plans.find(p => p.id === selectedPlanId);
    if (plan) setCustomPrice(parseFloat(plan.price));
    setCgstAmount('');
    setSgstAmount('');
    if (!selectedCustomerId) return;

    let cancelled = false;
    axios.get(`${API_URL}/purchases/invoiced-price`, {
      params: { customerId: selectedCustomerId, planId: selectedPlanId },
      headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
    }).then(({ data }) => {
      if (cancelled || !data?.found) return;
      setCustomPrice(data.amount);
      setCgstAmount(data.cgst || '');
      setSgstAmount(data.sgst || '');
      setInvoicedSource({ id: data.invoice_id, number: data.invoice_number });
    }).catch(() => { /* keep catalog price */ });

    return () => { cancelled = true; };
  }, [selectedPlanId, selectedCustomerId, plans]);

  // Name of the selected customer's active plan, if any — a customer can hold only one active plan.
  const selectedCustomer = customers.find(c => c.id === selectedCustomerId);
  const selectedCustomerActivePlan = selectedCustomer?.subscription_status === 'active'
    ? (selectedCustomer.plan_name || 'Active plan')
    : '';

  const handleCreatePurchase = async (e) => {
    e.preventDefault();
    setError('');
    if (selectedCustomerActivePlan) {
      setError('This customer already has an active plan. Please use Renew or Upgrade instead.');
      return;
    }
    if (!startDate || startDate < earliestStartIST()) {
      setError(`Activation start date can be at most ${MAX_BACKDATE_DAYS} days before today.`);
      return;
    }
    setSubmitting(true);
    try {
      const token = localStorage.getItem('portal_token');
      await axios.post(`${API_URL}/purchases`, {
        Customer_ID: selectedCustomerId,
        subscription_plan_id: selectedPlanId,
        starts_at: startDate,
        bought_price: customPrice,
        cgst: Number(cgstAmount) || 0,
        sgst: Number(sgstAmount) || 0,
        gst_details: gstDetails,
        portal_invoice_id: invoicedSource?.id || null
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setShowPurchaseModal(false);
      fetchData();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to complete subscription purchase.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChangeSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const token = localStorage.getItem('portal_token');
      await axios.put(`${API_URL}/purchases/${targetPurchaseId}/status`, {
        status: targetStatus
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setShowStatusModal(false);
      fetchData();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to update status');
    } finally {
      setSubmitting(false);
    }
  };




  const openStatusModal = (id, currentStatus) => {
    setTargetPurchaseId(id);
    setTargetStatus(currentStatus);
    setError('');
    setShowStatusModal(true);
  };

  const openEditModal = (row) => {
    const d = new Date(row.date || row.purchased_at);
    setEditData({
      id: row.id,
      price: row.bought_price,
      date: d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }),
      cgst: Number(row.cgst) || '', // as typed; an empty field is saved as 0
      sgst: Number(row.sgst) || '',
      gstDetails: row.gst_details || ''
    });
    setError('');
    setShowEditModal(true);
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const token = localStorage.getItem('portal_token');
      await axios.put(`${API_URL}/purchases/${editData.id}`, {
        bought_price: editData.price,
        purchased_at: editData.date,
        cgst: Number(editData.cgst) || 0,
        sgst: Number(editData.sgst) || 0,
        gst_details: editData.gstDetails
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setShowEditModal(false);
      fetchData();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to update purchase details');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (row) => {
    const { isConfirmed } = await showConfirm(`The ${row.plan_name} purchase of ${row.customer_name} will be deleted permanently. This can't be undone.`);
    if (!isConfirmed) return;
    setDeletingId(row.id);
    try {
      await axios.delete(`${API_URL}/purchases/${row.id}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
      });
      await fetchData();
      showToast('Purchase deleted', row.customer_name, 'success');
    } catch (err) {
      showAlert(err.response?.data?.message || 'Failed to delete subscription purchase');
    } finally {
      setDeletingId(null);
    }
  };

  const openPurchaseModal = () => {
    setSelectedCustomerId('');
    setSearchQuery('');
    setIsOpen(false);
    setSelectedPlanId('');
    setCustomPrice(0);
    setCgstAmount('');
    setSgstAmount('');
    setGstDetails('');
    setStartDate(todayIST());
    setError('');
    setShowPurchaseModal(true);
  };

  const hardwareCount = purchases.filter(isHardware).length;
  const types = [
    { value: 'software', label: `Software (${purchases.length - hardwareCount})`, match: p => !isHardware(p) },
    { value: 'hardware', label: `Hardware (${hardwareCount})`, match: isHardware }
  ];
  const stats = [ // of both types
    { label: 'Expired', more: ' Subscriptions', value: purchases.filter(isExpired).length, icon: AlertTriangle, tone: 'danger' },
    { label: 'Expiring', more: ' This Week', value: purchases.filter(isExpiring).length, icon: Clock, tone: 'warning' },
    { label: 'Active', more: ' Plans', value: purchases.filter(isRunning).length, icon: CheckCircle, tone: 'success' }
  ];
  const columns = [
    { label: 'Customer Name', cell: p => p.customer_name },
    { label: 'Plan Name', short: 'Plan', wrap: true, cell: p => p.plan_name },
    { label: 'Bought Price', short: 'Price', cell: p => rupees(p.bought_price) },
    { label: 'Purchase Date', short: 'Purchased', cell: p => purchaseDate(p.date) },
    { label: 'Expiry Date', short: 'Expires', cell: p => purchaseDate(p.expiry_date) },
    { label: 'Status', status: true, cell: p => <StatusLabel tone={statusTone(p)}>{statusText(p)}</StatusLabel> }
  ];
  const canEdit = checkPermission('purchases.edit');
  const canCancel = checkPermission('purchases.cancel');
  const menu = (p) => [
    canEdit && { label: 'Edit Purchase', icon: Pencil, run: () => openEditModal(p) },
    canCancel && { label: 'Change Status', icon: AlertOctagon, run: () => openStatusModal(p.id, p.status) },
    canCancel && { label: 'Delete Purchase', icon: Trash2, tone: 'is-danger', run: () => handleDelete(p) }
  ];
  const file = {
    name: 'Purchases',
    columns: [
      { label: 'Customer Name', value: p => p.customer_name }, { label: 'Plan Name', value: p => p.plan_name }, { label: 'Bought Price', value: p => Number(p.bought_price) },
      { label: 'Purchase Date', value: p => purchaseDate(p.date) }, { label: 'Expiry Date', value: p => purchaseDate(p.expiry_date) }, { label: 'Status', value: statusText }
    ]
  };

  return (
    <>
      <ListPage
        icon={CreditCard}
        title="Billing & Purchases"
        text="Issue new plans, extend client expiries, and manage cancellation lifecycles."
        action={checkPermission('purchases.create') && <button type="button" className="btn btn-primary" onClick={openPurchaseModal}><Plus size={18} /> New Subscription Purchase</button>}
        noun="purchases"
        rows={purchases}
        loading={loading}
        error={loadError}
        onRetry={fetchData}
        search={{ placeholder: 'Search customer, plan or status...', fields: p => [p.customer_name, p.plan_name, statusText(p), p.status, p.computedStatus?.replace(/_/g, ' ')] }}
        filters={[{ name: 'type', label: 'Purchase type', wide: true, options: types }]}
        stats={() => stats}
        columns={columns}
        rowClass={p => ROW_COLOURS[p.computedStatus]}
        menu={canEdit || canCancel ? menu : undefined}
        busyKey={deletingId}
        file={file}
      />

      {/* Modal - New Subscription Purchase */}
      {showPurchaseModal && createPortal(
        <div 
          className="modal fade show d-block" 
          style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content border-0 rounded-4 shadow modal-content-premium">
              <div className="modal-header border-bottom">
                <h5 className="modal-title fw-extrabold">New Subscription Activation</h5>
                <button 
                  type="button" 
                  className="btn-close"
                  onClick={() => guardPurchase(() => {
                    setShowPurchaseModal(false);
                    setError('');
                    setSelectedCustomerId('');
                    setSearchQuery('');
                    setIsOpen(false);
                  })}
                ></button>
              </div>
              <form onSubmit={handleCreatePurchase} autoComplete="off">
                {/* overflow visible keeps the customer dropdown from being clipped; maxHeight none lifts the
                    mobile 75vh cap so the fields can't spill over the footer (the modal itself scrolls instead) */}
                <div className="modal-body" style={{ overflow: 'visible', maxHeight: 'none' }}>
                  {error && (
                    <div className="alert alert-danger border-0 rounded-3 p-2 mb-3" style={{ fontSize: '0.85rem' }}>{error}</div>
                  )}
                  {/* Field 1: Target Customer */}
                  <div className="mb-3 position-relative">
                    <label className="form-label text-muted fw-semibold">Target Customer</label>
                    <div className="position-relative searchable-select-container">
                      {/* Trigger / Search Input */}
                      <div className="position-relative">
                        <input
                          type="text"
                          className="form-control form-control-premium ps-4 pe-5"
                          name="purchase_customer_search"
                          autoComplete="off"
                          role="combobox"
                          aria-autocomplete="list"
                          aria-expanded={isOpen}
                          spellCheck={false}
                          placeholder="Search customer by name or email..."
                          value={isOpen ? searchQuery : (selectedCustomerId ? (customers.find(c => c.id === selectedCustomerId)?.Name || '') : '')}
                          onChange={(e) => {
                            setSearchQuery(e.target.value);
                            if (!isOpen) setIsOpen(true);
                          }}
                          onFocus={() => {
                            setIsOpen(true);
                            setSearchQuery(''); // Show all on focus
                          }}
                          style={{
                            cursor: 'text',
                            caretColor: 'var(--primary)',
                            borderColor: isOpen ? 'var(--primary)' : 'var(--border-color)',
                            boxShadow: isOpen ? '0 0 0 3px rgba(234, 88, 12, 0.15)' : 'none'
                          }}
                          required={!selectedCustomerId}
                        />
                        <div className="position-absolute d-flex align-items-center gap-2" style={{ right: '12px', top: '50%', transform: 'translateY(-50%)', zIndex: 5 }}>
                          {selectedCustomerId && (
                            <button
                              type="button"
                              className="btn-close"
                              style={{ fontSize: '0.65rem', padding: '0.2rem' }}
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedCustomerId('');
                                setSearchQuery('');
                                setSelectedPlanId('');
                              }}
                              title="Clear selection"
                            />
                          )}
                          <ChevronDown 
                            size={16} 
                            className="text-muted" 
                            style={{ 
                              transform: isOpen ? 'rotate(180deg)' : 'none', 
                              transition: 'transform 0.2s ease',
                              pointerEvents: 'none'
                            }}
                          />
                        </div>
                      </div>

                      {/* Dropdown Menu */}
                      {isOpen && (
                        <>
                          {/* Invisible backdrop to capture clicks outside */}
                          <div 
                            style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 999 }} 
                            onClick={() => setIsOpen(false)}
                          />
                          <div 
                            className="glass-card position-absolute w-100 mt-1 shadow-lg overflow-y-auto p-1"
                            style={{ 
                              zIndex: 1000, 
                              maxHeight: '200px', 
                              backgroundColor: 'var(--bg-secondary)', 
                              border: '1px solid var(--border-color)', 
                              borderRadius: '12px',
                              boxShadow: '0 10px 25px -5px rgba(0,0,0,0.3)'
                            }}
                          >
                            {customers.filter(c => {
                              const query = searchQuery.toLowerCase();
                              const nameMatch = c.Name?.toLowerCase().includes(query);
                              const emailMatch = c.email_address?.toLowerCase().includes(query);
                              const companyMatch = c.company_name?.toLowerCase().includes(query);
                              return nameMatch || emailMatch || companyMatch;
                            }).length === 0 ? (
                              <div className="text-center text-muted py-3 fs-7" style={{ fontSize: '0.85rem' }}>
                                No customers found matching "{searchQuery}"
                              </div>
                            ) : (
                              customers.filter(c => {
                                const query = searchQuery.toLowerCase();
                                const nameMatch = c.Name?.toLowerCase().includes(query);
                                const emailMatch = c.email_address?.toLowerCase().includes(query);
                                const companyMatch = c.company_name?.toLowerCase().includes(query);
                                return nameMatch || emailMatch || companyMatch;
                              }).map(c => {
                                const isSelected = c.id === selectedCustomerId;
                                const cHasActiveSub = c.subscription_status === 'active';

                                return (
                                  <button
                                    key={c.id}
                                    type="button"
                                    className="w-100 text-start border-0 px-3 py-2 rounded-3 d-flex flex-column gap-0.5 mb-1 hover-bg-fade"
                                    style={{ 
                                      backgroundColor: isSelected ? 'rgba(234, 88, 12, 0.12)' : 'transparent',
                                      color: 'var(--text-primary)',
                                      cursor: 'pointer',
                                      transition: 'background-color 0.15s ease'
                                    }}
                                    onClick={() => {
                                      setSelectedCustomerId(c.id);
                                      setSearchQuery(c.Name);
                                      setSelectedPlanId('');
                                      setIsOpen(false);
                                    }}
                                  >
                                    <div className="d-flex justify-content-between align-items-center w-100">
                                      <span className="fw-bold" style={{ fontSize: '0.85rem' }}>{c.Name}</span>
                                      {isSelected && <Check size={14} className="text-primary" />}
                                      {cHasActiveSub && (
                                        <span className="badge-premium badge-premium-danger" style={{ fontSize: '0.7rem', padding: '0.15rem 0.4rem' }}>
                                          Active: {c.plan_name}
                                        </span>
                                      )}
                                    </div>
                                    <span className="text-muted" style={{ fontSize: '0.75rem' }}>{c.email_address}</span>
                                  </button>
                                );
                              })
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  {selectedCustomerActivePlan && (
                    <div className="alert alert-warning border-0 rounded-3 p-2 mb-3" style={{ fontSize: '0.85rem' }}>
                      This customer already has an active plan ({selectedCustomerActivePlan}). Please use Renew or Upgrade instead.
                    </div>
                  )}

                  {/* Field 2: Subscription Plan */}
                  {(() => {
                    const selectedCustomer = customers.find(c => c.id === selectedCustomerId);
                    const invoicedPlansString = selectedCustomer?.invoiced_plans || '';
                    
                    const boughtPlans = selectedCustomerId
                      ? plans.filter(p => p.plan_name && invoicedPlansString.toLowerCase().includes(p.plan_name.toLowerCase().trim()))
                      : [];

                    // Inactive plans are not offered for new activations
                    const availablePlans = ((selectedCustomerId && boughtPlans.length > 0) ? boughtPlans : (selectedCustomerId ? plans : []))
                      .filter(p => Number(p.is_active) === 1 || p.is_active === true);
                    
                    const softwarePlans = availablePlans.filter(p => Number(p.is_device_subscription) !== 1);
                    const hardwarePlans = availablePlans.filter(p => Number(p.is_device_subscription) === 1);
                    
                    // ERP (software) and Device (hardware) plans get distinct colours so they are easy to tell apart.
                    const PLAN_KIND = {
                      erp: { tag: 'ERP', color: '#2563eb', tint: 'rgba(37, 99, 235, 0.08)' },
                      device: { tag: 'Device', color: '#059669', tint: 'rgba(5, 150, 105, 0.08)' }
                    };

                    const toOption = (p, kind) => ({
                      value: p.id,
                      label: `${p.plan_name} - ₹${parseFloat(p.price).toLocaleString('en-IN')}`,
                      kind
                    });

                    const planOptions = [
                      ...(softwarePlans.length > 0 ? [{
                        label: 'ERP Subscription Plans',
                        kind: 'erp',
                        options: softwarePlans.map(p => toOption(p, 'erp'))
                      }] : []),
                      ...(hardwarePlans.length > 0 ? [{
                        label: 'Device Plans',
                        kind: 'device',
                        options: hardwarePlans.map(p => toOption(p, 'device'))
                      }] : [])
                    ];

                    const allFormattedOptions = [
                      ...softwarePlans.map(p => toOption(p, 'erp')),
                      ...hardwarePlans.map(p => toOption(p, 'device'))
                    ];

                    const formatPlanLabel = (option) => {
                      const kind = PLAN_KIND[option.kind];
                      return (
                        <div className="d-flex align-items-center justify-content-between gap-2">
                          <span>{option.label}</span>
                          {kind && (
                            <span
                              style={{
                                fontSize: '0.7rem',
                                fontWeight: 600,
                                color: kind.color,
                                border: `1px solid ${kind.color}`,
                                borderRadius: '4px',
                                padding: '0 6px',
                                whiteSpace: 'nowrap'
                              }}
                            >
                              {kind.tag}
                            </span>
                          )}
                        </div>
                      );
                    };

                    return (
                      <div className="mb-3">
                        <label className="form-label text-muted fw-semibold">Subscription Plan</label>
                        <Select
                          options={planOptions}
                          formatOptionLabel={formatPlanLabel}
                          formatGroupLabel={(group) => (
                            <span style={{ color: PLAN_KIND[group.kind]?.color, fontWeight: 700 }}>
                              {group.label} ({group.options.length})
                            </span>
                          )}
                          value={allFormattedOptions.find(o => o.value === selectedPlanId) || null}
                          onChange={(option) => {
                            setSelectedPlanId(option ? option.value : '');
                          }}
                          isDisabled={!selectedCustomerId}
                          placeholder={!selectedCustomerId ? "Select a customer first..." : "Select plan bought by customer..."}
                          noOptionsMessage={() => !selectedCustomerId ? "Select a customer first..." : "No invoiced subscriptions found for this customer"}
                          isClearable
                          menuPortalTarget={document.body}
                          menuPosition={'fixed'}
                          styles={{
                            menuPortal: base => ({ ...base, zIndex: 9999 }),
                            control: (base, state) => ({
                              ...base,
                              background: state.isDisabled ? 'var(--bg-tertiary)' : 'var(--bg-primary)',
                              borderColor: 'var(--border-color)',
                              minHeight: '42px',
                              boxShadow: 'none',
                              opacity: state.isDisabled ? 0.7 : 1,
                              '&:hover': {
                                borderColor: 'var(--text-secondary)'
                              }
                            }),
                            menu: (base) => ({
                              ...base,
                              background: 'var(--bg-secondary)',
                              border: '1px solid var(--border-color)',
                              boxShadow: '0 10px 30px rgba(0,0,0,0.1)'
                            }),
                            group: (base) => ({
                              ...base,
                              paddingTop: 0,
                              paddingBottom: 4
                            }),
                            groupHeading: (base) => ({
                              ...base,
                              fontSize: '0.75rem',
                              letterSpacing: '0.04em',
                              padding: '8px 12px',
                              marginBottom: 4,
                              borderBottom: '1px solid var(--border-color)'
                            }),
                            option: (base, state) => {
                              const kind = PLAN_KIND[state.data.kind];
                              return {
                                ...base,
                                backgroundColor: state.isFocused ? (kind?.tint || 'var(--bg-tertiary)') : 'transparent',
                                borderLeft: `3px solid ${kind ? kind.color : 'transparent'}`,
                                color: 'var(--text-primary)',
                                '&:active': {
                                  backgroundColor: 'var(--primary-color)'
                                }
                              };
                            },
                            singleValue: (base) => ({
                              ...base,
                              color: 'var(--text-primary)',
                              width: 'calc(100% - 8px)'
                            }),
                            input: (base) => ({
                              ...base,
                              color: 'var(--text-primary)'
                            })
                          }}
                        />
                      </div>
                    );
                  })()}



                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Custom Price (INR)</label>
                    <input 
                      type="number" 
                      step="0.01"
                      className="form-control form-control-premium"
                      value={customPrice}
                      onChange={(e) => setCustomPrice(parseFloat(e.target.value))}
                      required
                      min="0"
                    />
                    {invoicedSource && (
                      <div className="text-muted mt-1" style={{ fontSize: '0.75rem' }}>
                        Amount from invoice {invoicedSource.number}
                      </div>
                    )}
                  </div>

                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">CGST Amount (INR)</label>
                    <input 
                      type="number" 
                      step="0.01"
                      min="0"
                      className="form-control form-control-premium"
                      value={cgstAmount}
                      onChange={(e) => setCgstAmount(e.target.value)}
                      placeholder="0"
                    />
                  </div>

                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">SGST Amount (INR)</label>
                    <input 
                      type="number" 
                      step="0.01"
                      min="0"
                      className="form-control form-control-premium"
                      value={sgstAmount}
                      onChange={(e) => setSgstAmount(e.target.value)}
                      placeholder="0"
                    />
                  </div>

                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">GST Details / GSTIN</label>
                    <input 
                      type="text" 
                      className="form-control form-control-premium"
                      value={gstDetails}
                      onChange={(e) => setGstDetails(e.target.value)}
                      placeholder="Optional"
                    />
                  </div>

                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Activation Starts At</label>
                    <input 
                      type="date" 
                      className="form-control form-control-premium"
                      value={startDate}
                      min={earliestStartIST()}
                      onChange={(e) => setStartDate(e.target.value)}
                      required
                    />
                  </div>
                </div>
                <div className="modal-footer border-top">
                  <button 
                    type="button" 
                    className="btn btn-secondary"
                    onClick={() => guardPurchase(() => {
                      setShowPurchaseModal(false);
                      setError('');
                      setSelectedCustomerId('');
                      setSearchQuery('');
                      setIsOpen(false);
                    })}
                    disabled={submitting}
                  >Cancel</button>
                  <button type="submit" className="btn-premium px-4" disabled={submitting || !!selectedCustomerActivePlan}>
                    {submitting ? <><span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Processing...</> : 'Activate Plan'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Modal - Change Status */}
      {showStatusModal && createPortal(
        <div 
          className="modal fade show d-block" 
          style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered modal-sm">
            <div className="modal-content border-0 rounded-4 shadow modal-content-premium">
              <div className="modal-header border-bottom">
                <h5 className="modal-title fw-extrabold">Modify Status</h5>
                <button type="button" className="btn-close" onClick={() => guardStatus(() => { setShowStatusModal(false); setError(''); })}></button>
              </div>
              <form onSubmit={handleStatusChangeSubmit}>
                <div className="modal-body">
                  {error && (
                    <div className="alert alert-danger border-0 rounded-3 p-2 mb-3" style={{ fontSize: '0.85rem' }}>{error}</div>
                  )}
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Subscription State</label>
                    <Select
                      options={[
                        { value: 'active', label: 'Active' },
                        { value: 'suspended', label: 'Suspended' },
                        { value: 'cancelled', label: 'Cancelled' }
                      ]}
                      value={[
                        { value: 'active', label: 'Active' },
                        { value: 'suspended', label: 'Suspended' },
                        { value: 'cancelled', label: 'Cancelled' }
                      ].find(o => o.value === targetStatus) || null}
                      onChange={(option) => {
                        setTargetStatus(option ? option.value : '');
                      }}
                      placeholder="Select status..."
                      isSearchable={false}
                      menuPortalTarget={document.body}
                      menuPosition={'fixed'}
                      styles={{
                        menuPortal: base => ({ ...base, zIndex: 9999 }),
                        control: (base) => ({
                          ...base,
                          background: 'var(--bg-primary)',
                          borderColor: 'var(--border-color)',
                          minHeight: '42px',
                          boxShadow: 'none',
                          '&:hover': {
                            borderColor: 'var(--text-secondary)'
                          }
                        }),
                        menu: (base) => ({
                          ...base,
                          background: 'var(--bg-secondary)',
                          border: '1px solid var(--border-color)',
                          boxShadow: '0 10px 30px rgba(0,0,0,0.1)'
                        }),
                        option: (base, state) => ({
                          ...base,
                          backgroundColor: state.isFocused ? 'var(--bg-tertiary)' : 'transparent',
                          color: 'var(--text-primary)',
                          '&:active': {
                            backgroundColor: 'var(--primary-color)'
                          }
                        }),
                        singleValue: (base) => ({
                          ...base,
                          color: 'var(--text-primary)'
                        })
                      }}
                    />
                  </div>
                </div>
                <div className="modal-footer border-top">
                  <button type="button" className="btn btn-secondary" onClick={() => guardStatus(() => { setShowStatusModal(false); setError(''); })} disabled={submitting}>Cancel</button>
                  <button type="submit" className="btn-premium px-4" disabled={submitting}>
                    {submitting ? <><span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Updating...</> : 'Update Status'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Modal - Edit Purchase */}
      {showEditModal && createPortal(
        <div 
          className="modal fade show d-block" 
          style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered modal-sm">
            <div className="modal-content border-0 rounded-4 shadow modal-content-premium">
              <div className="modal-header border-bottom">
                <h5 className="modal-title fw-extrabold text-primary d-flex align-items-center gap-2">
                  <Edit2 size={20} className="text-primary" />
                  Edit Purchase Details
                </h5>
                <button type="button" className="btn-close" onClick={() => guardEdit(() => { setShowEditModal(false); setError(''); })}></button>
              </div>
              <form onSubmit={handleEditSubmit}>
                <div className="modal-body">
                  {error && (
                    <div className="alert alert-danger border-0 rounded-3 p-2 mb-3" style={{ fontSize: '0.85rem' }}>{error}</div>
                  )}
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Bought Price (INR)</label>
                    <input 
                      type="number" 
                      step="0.01"
                      className="form-control form-control-premium"
                      value={editData.price}
                      onChange={(e) => setEditData({ ...editData, price: parseFloat(e.target.value) })}
                      required
                      min="0"
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">CGST Amount (INR)</label>
                    <input 
                      type="number" 
                      step="0.01"
                      min="0"
                      className="form-control form-control-premium"
                      value={editData.cgst}
                      onChange={(e) => setEditData({ ...editData, cgst: e.target.value })}
                      placeholder="0"
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">SGST Amount (INR)</label>
                    <input 
                      type="number" 
                      step="0.01"
                      min="0"
                      className="form-control form-control-premium"
                      value={editData.sgst}
                      onChange={(e) => setEditData({ ...editData, sgst: e.target.value })}
                      placeholder="0"
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">GST Details / GSTIN</label>
                    <input 
                      type="text" 
                      className="form-control form-control-premium"
                      value={editData.gstDetails}
                      onChange={(e) => setEditData({ ...editData, gstDetails: e.target.value })}
                      placeholder="Optional"
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Purchase Date</label>
                    <input 
                      type="date" 
                      className="form-control form-control-premium"
                      value={editData.date}
                      onChange={(e) => setEditData({ ...editData, date: e.target.value })}
                      required
                    />
                  </div>
                </div>
                <div className="modal-footer border-top">
                  <button type="button" className="btn btn-secondary" onClick={() => guardEdit(() => { setShowEditModal(false); setError(''); })} disabled={submitting}>Cancel</button>
                  <button type="submit" className="btn-premium px-4" disabled={submitting}>
                    {submitting ? <><span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Saving...</> : 'Save Changes'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
