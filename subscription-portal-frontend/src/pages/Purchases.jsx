import React, { useState, useEffect } from 'react';
import Select from '../components/AppSelect';
import { 
  CreditCard, 
  Plus, 
  RefreshCw, 
  AlertOctagon, 
  Sparkles, 
  Calendar, 
  ArrowUpDown,
  Search,
  Check,
  ChevronDown,
  Edit2,
  Trash2,
  AlertTriangle,
  CheckCircle,
  Clock,
  MoreVertical
} from 'lucide-react';
import axios from 'axios';
import { useAuth } from '../App';
import ReusableTable from '../components/ReusableTable';
import { API_URL } from '../config';
import { createPortal } from 'react-dom';
import useUnsavedChanges from '../hooks/useUnsavedChanges';

const ActionMenu = ({ row, openStatusModal, handleDelete, openEditModal, checkPermission }) => {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0 });
  const buttonRef = React.useRef(null);
  
  const toggleMenu = (e) => {
    e.stopPropagation();
    if (!open && buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect();
      setCoords({
        top: rect.bottom + window.scrollY + 4,
        left: rect.right + window.scrollX - 220
      });
    }
    setOpen(!open);
  };

  return (
    <div className="position-relative">
      <button 
        ref={buttonRef}
        className="btn btn-sm btn-action-icon p-2 rounded-3 hover-lift d-flex align-items-center justify-content-center"
        style={{ width: '32px', height: '32px', border: '1px solid var(--border-color)', color: 'var(--text-secondary)' }}
        onClick={toggleMenu}
        title="More Actions"
      >
        <MoreVertical size={16} />
      </button>
      
      {open && createPortal(
        <>
          <div 
            className="position-fixed top-0 start-0 w-100 h-100" 
            style={{ zIndex: 9999 }} 
            onClick={(e) => { e.stopPropagation(); setOpen(false); }} 
          />
          <div 
            className="position-absolute glass-card p-1 shadow-lg d-flex flex-column gap-1 fade-in"
            style={{ 
              top: coords.top + 'px', 
              left: coords.left + 'px', 
              zIndex: 10000, 
              width: '220px', 
              backgroundColor: 'var(--bg-secondary)', 
              borderRadius: '12px', 
              border: '1px solid var(--border-color)' 
            }}
          >
            {checkPermission('purchases.edit') && (
              <button 
                className="btn btn-sm text-start hover-bg-fade d-flex align-items-center gap-2 border-0 bg-transparent text-primary px-3 py-2 fw-semibold"
                onClick={() => { setOpen(false); openEditModal(row); }}
              >
                <Edit2 size={14} /> Edit Purchase
              </button>
            )}


            {checkPermission('purchases.cancel') && (
              <button 
                className="btn btn-sm text-start hover-bg-fade d-flex align-items-center gap-2 border-0 bg-transparent text-secondary px-3 py-2 fw-semibold"
                onClick={() => { setOpen(false); openStatusModal(row.id, row.status); }}
              >
                <AlertOctagon size={14} /> Change Status
              </button>
            )}
            {checkPermission('purchases.cancel') && (
              <button 
                className="btn btn-sm text-start hover-bg-fade d-flex align-items-center gap-2 border-0 bg-transparent text-danger px-3 py-2 fw-semibold"
                onClick={() => { setOpen(false); handleDelete(row.id); }}
              >
                <Trash2 size={14} /> Delete Purchase
              </button>
            )}
        </div>
        </>,
        document.body
      )}
    </div>
  );
};

export default function Purchases() {
  const { checkPermission } = useAuth();
  const [purchases, setPurchases] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [summaryCounts, setSummaryCounts] = useState({ expired: 0, expiring: 0, active: 0 });

  // Confirm/Prompt Modal state
  const [confirmModal, setConfirmModal] = useState({ 
    show: false, 
    action: null, 
    message: '', 
    title: '',
    isPrompt: false,
    promptValue: '',
    promptLabel: ''
  });

  // Modals
  const [showPurchaseModal, setShowPurchaseModal] = useState(false);
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);

  // Form Fields
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [customPrice, setCustomPrice] = useState(0);
  const [cgstAmount, setCgstAmount] = useState(0);
  const [sgstAmount, setSgstAmount] = useState(0);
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

  // Search boxes above the Software and Hardware purchase tables
  const [softwareSearch, setSoftwareSearch] = useState('');
  const [hardwareSearch, setHardwareSearch] = useState('');
  // Which purchase list is shown: 'software' or 'hardware' (tab buttons, same style as the Plans page)
  const [purchaseType, setPurchaseType] = useState('software');

  // Status Modals Target
  const [targetPurchaseId, setTargetPurchaseId] = useState(null);
  const [targetStatus, setTargetStatus] = useState('active');

  // Edit Modal Target
  const [editData, setEditData] = useState({ id: '', price: 0, date: '', cgst: 0, sgst: 0, gstDetails: '' });

  const { guard: guardPurchase } = useUnsavedChanges(
    { selectedCustomerId, selectedPlanId, customPrice, cgstAmount, sgstAmount, gstDetails, startDate },
    showPurchaseModal
  );
  const { guard: guardStatus } = useUnsavedChanges(targetStatus, showStatusModal);
  const { guard: guardEdit } = useUnsavedChanges(editData, showEditModal);


  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    setLoading(true);
    try {
      const token = localStorage.getItem('portal_token');
      
      // Get plans
      const plansRes = await axios.get(`${API_URL}/plans`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setPlans(plansRes.data);

      // Get customers list (for select dropdown)
      const custRes = await axios.get(`${API_URL}/customers?limit=100`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      // Store all customers. We will dynamically filter them in the dropdown based on the selected plan.
      setCustomers(custRes.data.data);

      // Get recent purchases listing
      // Using reports/sales endpoint to get sales history with detailed joins
      const salesRes = await axios.get(`${API_URL}/reports/sales`, {
        headers: { Authorization: `Bearer ${token}` }
      });

      const now = new Date();
      now.setHours(0, 0, 0, 0);

      let expiredCount = 0;
      let expiringCount = 0;
      let activeCount = 0;

      const customerMaxExpiry = {};
      salesRes.data.forEach(p => {
        if (p.status !== 'cancelled' && p.status !== 'suspended') {
            const custId = p.Customer_ID || p.customer_id || p.customer_name || p.id;
            const expTime = p.expiry_date ? new Date(p.expiry_date).getTime() : Infinity;
            if (!customerMaxExpiry[custId] || expTime > customerMaxExpiry[custId]) {
                customerMaxExpiry[custId] = expTime;
            }
        }
      });

      const processedPurchases = salesRes.data.map(p => {
        let computedStatus = p.status;
        let daysLeft = null;
        
        const custId = p.Customer_ID || p.customer_id || p.customer_name || p.id;
        const currentExpTime = p.expiry_date ? new Date(p.expiry_date).getTime() : Infinity;
        const isSuperseded = currentExpTime < customerMaxExpiry[custId];

        if (p.status !== 'cancelled' && p.status !== 'suspended' && p.expiry_date) {
            const expDate = new Date(p.expiry_date);
            expDate.setHours(0, 0, 0, 0);
            
            const diffTime = expDate - now;
            daysLeft = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
            
            if (daysLeft < 0) {
                if (isSuperseded) {
                    computedStatus = 'expired_renewed';
                } else {
                    computedStatus = 'expired';
                    expiredCount++;
                }
            } else if (daysLeft >= 0 && daysLeft <= 7) {
                if (isSuperseded) {
                    computedStatus = 'active';
                } else {
                    computedStatus = 'expiring_soon';
                    expiringCount++;
                }
            } else if (daysLeft > 10000) {
                computedStatus = 'lifetime';
                activeCount++;
            } else if (p.status === 'active') {
                activeCount++;
            }
        } else if (p.status === 'active') {
             activeCount++;
        }
        
        return {
            ...p,
            computedStatus,
            daysLeft
        };
      });

      const priority = {
        'expired': 1,
        'expiring_soon': 2,
        'active': 3,
        'lifetime': 4,
        'suspended': 5,
        'cancelled': 6,
        'expired_renewed': 7
      };

      processedPurchases.sort((a, b) => {
        const pA = priority[a.computedStatus] || 99;
        const pB = priority[b.computedStatus] || 99;
        if (pA !== pB) return pA - pB;
        return new Date(b.date || b.purchased_at || 0) - new Date(a.date || a.purchased_at || 0);
      });

      setSummaryCounts({ expired: expiredCount, expiring: expiringCount, active: activeCount });
      setPurchases(processedPurchases);

      setLoading(false);
    } catch (err) {
      console.error(err);
      setError('Failed to load transaction catalogs.');
      setLoading(false);
    }
  };

  // When a plan is picked, fill price/GST from the customer's invoice for that plan;
  // fall back to the plan's catalog price when no invoice line is found.
  useEffect(() => {
    setInvoicedSource(null);
    if (!selectedPlanId) return;
    const plan = plans.find(p => p.id === selectedPlanId);
    if (plan) setCustomPrice(parseFloat(plan.price));
    if (!selectedCustomerId) return;

    let cancelled = false;
    axios.get(`${API_URL}/purchases/invoiced-price`, {
      params: { customerId: selectedCustomerId, planId: selectedPlanId },
      headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
    }).then(({ data }) => {
      if (cancelled || !data?.found) return;
      setCustomPrice(data.amount);
      setCgstAmount(data.cgst);
      setSgstAmount(data.sgst);
      setInvoicedSource({ id: data.invoice_id, number: data.invoice_number });
    }).catch(() => { /* keep catalog price */ });

    return () => { cancelled = true; };
  }, [selectedPlanId, selectedCustomerId, plans]);

  const requestConfirmation = (title, message, action, isPrompt = false, promptLabel = '', defaultValue = '') => {
    setConfirmModal({ 
      show: true, 
      action, 
      message, 
      title,
      isPrompt,
      promptLabel,
      promptValue: defaultValue
    });
  };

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
        cgst: cgstAmount,
        sgst: sgstAmount,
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
      cgst: row.cgst || 0,
      sgst: row.sgst || 0,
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
        cgst: editData.cgst,
        sgst: editData.sgst,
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

  const handleDelete = (id) => {
    requestConfirmation(
      "Delete Purchase",
      "Are you sure you want to permanently delete this subscription purchase?",
      async () => {
        try {
          const token = localStorage.getItem('portal_token');
          await axios.delete(`${API_URL}/purchases/${id}`, {
            headers: { Authorization: `Bearer ${token}` }
          });
          fetchData();
        } catch (err) {
          setError(err.response?.data?.message || 'Failed to delete subscription purchase');
        }
      }
    );
  };

  const handleRenew = (id, originalPrice) => {
    requestConfirmation(
      "Renew Subscription",
      "Extend subscription validity by 1 billing cycle?",
      async () => {
        setError('');
        try {
          const token = localStorage.getItem('portal_token');
          await axios.post(`${API_URL}/purchases/${id}/renew`, {
            renew_price: parseFloat(originalPrice)
          }, {
            headers: { Authorization: `Bearer ${token}` }
          });
          fetchData();
        } catch (err) {
          setError(err.response?.data?.message || 'Failed to renew subscription');
        }
      }
    );
  };

  const handleConvertToLifetime = (id) => {
    requestConfirmation(
      "Convert to Lifetime",
      "Enter conversion fee amount (INR):",
      async (price) => {
        if (!price) return;
        setError('');
        try {
          const token = localStorage.getItem('portal_token');
          await axios.post(`${API_URL}/purchases/${id}/convert-lifetime`, {
            price: parseFloat(price)
          }, {
            headers: { Authorization: `Bearer ${token}` }
          });
          fetchData();
        } catch (err) {
          setError(err.response?.data?.message || 'Failed to convert to lifetime');
        }
      },
      true,
      "Conversion Fee (INR)",
      "99999.00"
    );
  };

  // Table search: matches customer name, plan name or status (e.g. "active", "expired", "expiring soon", "renewed")
  const matchesSearch = (row, query) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    const status = `${row.computedStatus || ''} ${row.status || ''} ${row.computedStatus === 'expired_renewed' ? 'expired (renewed)' : ''}`.replace(/_/g, ' ');
    return [row.customer_name, row.plan_name, status].some(v => String(v || '').toLowerCase().includes(q));
  };
  const renderTableSearch = (value, onChange, label) => (
    <div className="position-relative" style={{ width: '100%', maxWidth: 320 }}>
      <Search size={16} className="position-absolute text-muted" style={{ left: 12, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
      <input
        type="search"
        className="form-control form-control-premium"
        style={{ paddingLeft: 36 }}
        placeholder="Search customer, plan or status..."
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );

  const headers = ['Purchase Date', 'Customer Name', 'Plan Name', 'Bought Price', 'Status'];
  const columns = [
    (row) => (
      <div className="d-flex flex-column gap-1">
        <span className="fw-semibold text-dark-mode-primary">{new Date(row.date || row.purchased_at).toLocaleDateString('en-IN')}</span>
        {row.expiry_date && (
          <span className="text-muted fw-medium" style={{ fontSize: '0.75rem' }}>
            Exp: {new Date(row.expiry_date).toLocaleDateString('en-IN')}
          </span>
        )}
      </div>
    ),
    'customer_name',
    (row) => <span className="fw-medium text-dark-mode-primary">{row.plan_name}</span>,
    (row) => `₹${parseFloat(row.bought_price).toLocaleString('en-IN')}`,
    (row) => {
      if (row.computedStatus === 'expired') {
        return (
          <div className="d-flex align-items-center gap-1 text-danger fw-bold" style={{ fontSize: '0.85rem' }}>
            <AlertTriangle size={14} />
            <span>Expired {Math.abs(row.daysLeft)} days ago</span>
          </div>
        );
      }
      if (row.computedStatus === 'expired_renewed') {
        return (
          <div className="d-flex align-items-center gap-1 text-muted fw-bold" style={{ fontSize: '0.85rem' }}>
            <CheckCircle size={14} />
            <span>Expired (Renewed)</span>
          </div>
        );
      }
      if (row.computedStatus === 'expiring_soon') {
        return (
          <div className="d-flex align-items-center gap-1 text-warning fw-bold" style={{ fontSize: '0.85rem' }}>
            <Clock size={14} />
            <span>{row.daysLeft === 0 ? 'Expires today' : `Expiring in ${row.daysLeft} days`}</span>
          </div>
        );
      }
      
      let theme = 'danger';
      if (row.computedStatus === 'active') theme = 'active';
      if (row.computedStatus === 'suspended') theme = 'warning';
      if (row.computedStatus === 'lifetime') theme = 'primary';
      
      return <span className={`badge-premium badge-premium-${theme} text-capitalize`}>{row.computedStatus}</span>;
    }
  ];

  return (
    <div className="py-2">
      <div className="d-flex justify-content-between align-items-center mb-4">
        <div>
          <h2 className="fw-extrabold" style={{ letterSpacing: '-0.8px' }}>Billing & Purchases</h2>
          <p className="text-muted" style={{ fontSize: '0.9rem' }}>Issue new plans, extend client expiries, convert accounts to lifetime, and manage cancellation lifecycles.</p>
        </div>
        {checkPermission('purchases.create') && (
          <button 
            className="btn btn-premium d-flex align-items-center gap-2" 
            onClick={() => {
              setSelectedCustomerId('');
              setSearchQuery('');
              setIsOpen(false);
              setSelectedPlanId('');
              setCustomPrice(0);
              setStartDate(todayIST());
              setError('');
              setShowPurchaseModal(true);
            }}
          >
            <Plus size={18} />
            <span>New Subscription Purchase</span>
          </button>
        )}
      </div>

      <div className="row mb-4 fade-in">
        {[
          { label: 'Expired Subscriptions', value: summaryCounts.expired, tone: 'danger', Icon: AlertTriangle },
          { label: 'Expiring This Week', value: summaryCounts.expiring, tone: 'warning', Icon: Clock },
          { label: 'Active Plans', value: summaryCounts.active, tone: 'success', Icon: CheckCircle },
        ].map(({ label, value, tone, Icon }, i, cards) => (
          <div key={label} className={`col-12 col-md-4 ${i < cards.length - 1 ? 'mb-3 mb-md-0' : ''}`}>
            {/* h-100 stretches every card to the row height, so a wrapped label doesn't make one card taller */}
            <div className="glass-card h-100 d-flex align-items-center gap-3 mb-0" style={{ borderLeft: `4px solid var(--${tone})` }}>
              <div className="p-3 rounded-circle flex-shrink-0" style={{ backgroundColor: `var(--${tone}-light)` }}>
                <Icon size={24} className={`text-${tone}`} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="text-muted fw-semibold" style={{ fontSize: '0.85rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>{label}</div>
                <h3 className="mb-0 fw-extrabold">{value}</h3>
              </div>
            </div>
          </div>
        ))}
      </div>

      {error && !showPurchaseModal && !showStatusModal && !showEditModal && !confirmModal.show && (
        <div className="alert alert-danger border-0 rounded-3 p-3 mb-4">{error}</div>
      )}

      {(() => {
        const isHardware = purchaseType === 'hardware';
        const softwarePurchases = purchases.filter(p => Number(p.is_device_subscription) !== 1);
        const hardwarePurchases = purchases.filter(p => Number(p.is_device_subscription) === 1);
        const tabs = [
          { key: 'software', label: 'Software Subscription Purchases', count: softwarePurchases.length },
          { key: 'hardware', label: 'Hardware Device Purchases', count: hardwarePurchases.length }
        ];
        const search = isHardware ? hardwareSearch : softwareSearch;
        const setSearch = isHardware ? setHardwareSearch : setSoftwareSearch;
        const visiblePurchases = (isHardware ? hardwarePurchases : softwarePurchases).filter(p => matchesSearch(p, search));

        return (
      <div className="mb-4">
        <div className="d-flex flex-column flex-md-row align-items-md-center justify-content-between gap-2 mb-3">
          <div className="d-flex flex-wrap gap-2" role="tablist">
            {tabs.map(tab => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={purchaseType === tab.key}
                className={`btn ${purchaseType === tab.key ? 'btn-primary' : 'btn-outline-secondary'} fw-semibold`}
                onClick={() => setPurchaseType(tab.key)}
              >
                {tab.label} ({tab.count})
              </button>
            ))}
          </div>
          {renderTableSearch(search, setSearch, isHardware ? 'Search hardware device purchases' : 'Search software subscription purchases')}
        </div>
        <ReusableTable
          key={purchaseType}
          headers={headers}
          data={visiblePurchases}
          loading={loading}
          columns={columns}
          rowClassName={(row) => {
            if (row.computedStatus === 'expired') return 'row-expired';
            if (row.computedStatus === 'expiring_soon') return 'row-expiring-soon';
            if (row.computedStatus === 'lifetime') return 'row-lifetime';
            if (row.computedStatus === 'suspended') return 'row-suspended';
            return '';
          }}
          actions={(row) => (
            <div className="d-flex justify-content-end align-items-center gap-2 pe-2">
              <ActionMenu 
                row={row} 
                openStatusModal={openStatusModal} 
                handleDelete={handleDelete} 
                openEditModal={openEditModal} 
                checkPermission={checkPermission} 
              />
            </div>
          )}
        />
      </div>
        );
      })()}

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
                      className="form-control form-control-premium"
                      value={cgstAmount}
                      onChange={(e) => setCgstAmount(parseFloat(e.target.value) || 0)}
                    />
                  </div>

                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">SGST Amount (INR)</label>
                    <input 
                      type="number" 
                      step="0.01"
                      className="form-control form-control-premium"
                      value={sgstAmount}
                      onChange={(e) => setSgstAmount(parseFloat(e.target.value) || 0)}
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
                      className="form-control form-control-premium"
                      value={editData.cgst}
                      onChange={(e) => setEditData({ ...editData, cgst: parseFloat(e.target.value) || 0 })}
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">SGST Amount (INR)</label>
                    <input 
                      type="number" 
                      step="0.01"
                      className="form-control form-control-premium"
                      value={editData.sgst}
                      onChange={(e) => setEditData({ ...editData, sgst: parseFloat(e.target.value) || 0 })}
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

      {/* Confirmation / Prompt Modal */}
      {confirmModal.show && createPortal(
        <div 
          className="modal fade show d-block" 
          style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1100 }}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content border-0 rounded-4 shadow-lg modal-content-premium">
              <div className="modal-header border-bottom">
                <h5 className="modal-title fw-extrabold text-primary d-flex align-items-center gap-2">
                  <AlertOctagon size={20} className={confirmModal.title.includes("Convert") ? "text-info" : "text-primary"} />
                  {confirmModal.title}
                </h5>
                <button 
                  type="button" 
                  className="btn-close" 
                  onClick={() => setConfirmModal({ ...confirmModal, show: false })}
                ></button>
              </div>
              <div className="modal-body py-4">
                <p className={`fs-6 text-muted ${confirmModal.isPrompt ? 'mb-3' : 'mb-0'}`}>{confirmModal.message}</p>
                {confirmModal.isPrompt && (
                  <div className="mt-2">
                    <label className="form-label fw-semibold text-muted">{confirmModal.promptLabel}</label>
                    <input 
                      type="number" 
                      className="form-control form-control-premium"
                      value={confirmModal.promptValue}
                      onChange={(e) => setConfirmModal({ ...confirmModal, promptValue: e.target.value })}
                      autoFocus
                    />
                  </div>
                )}
              </div>
              <div className="modal-footer border-top">
                <button 
                  type="button" 
                  className="btn btn-secondary px-4" 
                  onClick={() => setConfirmModal({ ...confirmModal, show: false })}
                  disabled={submitting}
                >
                  Cancel
                </button>
                <button 
                  type="button" 
                  className={`btn ${confirmModal.title.includes("Convert") ? "btn-info text-white" : "btn-primary"} px-4 py-2 fw-bold`}
                  onClick={() => {
                    if (confirmModal.isPrompt) {
                      confirmModal.action(confirmModal.promptValue);
                    } else {
                      confirmModal.action();
                    }
                    setConfirmModal({ ...confirmModal, show: false });
                  }}
                  disabled={submitting}
                >
                  {submitting ? <><span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Processing...</> : 'Confirm'}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

    </div>
  );
}
