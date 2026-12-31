import React, { useState, useEffect } from 'react';
import { 
  Plus, 
  Layers, 
  Search, 
  Activity, 
  Database,
  Users,
  Compass,
  ChevronDown,
  Check
} from 'lucide-react';
import axios from 'axios';
import { useAuth } from '../App';
import ReusableTable from '../components/ReusableTable';
import { API_URL } from '../config';
import { showAlert } from '../utils/alerts';
import { createPortal } from 'react-dom';
import useUnsavedChanges from '../hooks/useUnsavedChanges';
import SkeletonLoader from '../components/SkeletonLoader';

export default function Addons() {
  const { checkPermission } = useAuth();
  const [addons, setAddons] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Balance Check Widget state
  const [balanceSearchId, setBalanceSearchId] = useState('');
  const [customerSummary, setCustomerSummary] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(false);

  // Modal State
  const [showModal, setShowModal] = useState(false);

  // Form Fields
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [addonType, setAddonType] = useState('eway_bill'); // user, eway_bill, gst, truck, feature
  const [quantity, setQuantity] = useState(1);
  const [price, setPrice] = useState(0);

  // Searchable select states
  const [balanceSearchQuery, setBalanceSearchQuery] = useState('');
  const [isBalanceOpen, setIsBalanceOpen] = useState(false);

  const [selectedSearchQuery, setSelectedSearchQuery] = useState('');
  const [isSelectedOpen, setIsSelectedOpen] = useState(false);

  const { guard } = useUnsavedChanges({ selectedCustomerId, addonType, quantity, price }, showModal);


  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    setLoading(true);
    try {
      const token = localStorage.getItem('portal_token');

      // Get customers list
      const custRes = await axios.get(`${API_URL}/customers?limit=1000`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setCustomers(custRes.data.data);

      // Get recent addons purchases listing
      const reportsRes = await axios.get(`${API_URL}/reports/addons`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setAddons(reportsRes.data);

      setLoading(false);
    } catch (err) {
      console.error(err);
      showAlert('Failed to load addons details.');
      setLoading(false);
    }
  };

  const handleAssignAddon = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const token = localStorage.getItem('portal_token');
      await axios.post(`${API_URL}/addons/assign`, {
        Customer_ID: selectedCustomerId,
        type: addonType,
        quantity,
        price
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setShowModal(false);
      fetchData();
      
      // If we are looking at this customer in balance checker, refresh it
      if (selectedCustomerId === balanceSearchId) {
        handleCheckBalance(selectedCustomerId);
      }
    } catch (err) {
      showAlert(err.response?.data?.message || 'Failed to assign addon quota.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckBalance = async (customerIdVal) => {
    const cid = customerIdVal || selectedCustomerId;
    if (!cid) return;
    
    setSummaryLoading(true);
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/addons/usage/${cid}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setCustomerSummary(res.data);
      setSummaryLoading(false);
    } catch (err) {
      console.error(err);
      setCustomerSummary(null);
      setSummaryLoading(false);
      showAlert('Could not retrieve quota details for this customer ID');
    }
  };

  const headers = ['Purchase Date', 'Customer Name', 'Addon Type', 'Quantity Added', 'Billing Price', 'Status'];
  
  const columns = [
    (row) => new Date(row.date || row.purchased_at).toLocaleDateString('en-IN'),
    'customer_name',
    (row) => {
      let label = row.addon_type || row.type;
      return <span className="text-capitalize">{label ? label.replace('_', ' ') : ''}</span>;
    },
    'quantity',
    (row) => `₹${parseFloat(row.price).toLocaleString('en-IN')}`,
    (row) => {
      let theme = 'danger';
      if (row.status === 'active') theme = 'active';
      else if (row.status === 'consumed') theme = 'info';
      return <span className={`badge-premium badge-premium-${theme} text-capitalize`}>{row.status}</span>;
    }
  ];

  return (
    <div className="py-2">
      <div className="d-flex justify-content-between align-items-center mb-4">
        <div>
          <h2 className="fw-extrabold" style={{ letterSpacing: '-0.8px' }}>Addons Upgrades</h2>
          <p className="text-muted" style={{ fontSize: '0.9rem' }}>Assign extra users, e-way bills fetch tokens, and GST filing quotas to customer balances.</p>
        </div>
      </div>

      <div className="row">
        {/* Balance checker widget */}
        <div className="col-12 col-lg-4 mb-4">
          <div className="glass-card">
            <h5 className="fw-bold mb-3">Quota Balance Lookup</h5>
            <div className="mb-4">
              <label className="form-label text-muted fw-semibold" style={{ fontSize: '0.85rem' }}>Target Customer</label>
              <div className="d-flex gap-2 align-items-start">
                <div className="position-relative searchable-select-container flex-grow-1">
                  {/* Trigger / Search Input */}
                  <div className="position-relative">
                    <input
                      type="text"
                      className="form-control form-control-premium ps-4 pe-5"
                      placeholder="Search customer..."
                      value={isBalanceOpen ? balanceSearchQuery : (balanceSearchId ? (customers.find(c => c.id === balanceSearchId)?.Name || '') : '')}
                      onChange={(e) => {
                        setBalanceSearchQuery(e.target.value);
                        if (!isBalanceOpen) setIsBalanceOpen(true);
                      }}
                      onFocus={() => {
                        setIsBalanceOpen(true);
                        setBalanceSearchQuery('');
                      }}
                      style={{
                        cursor: 'text',
                        caretColor: 'var(--primary)',
                        borderColor: isBalanceOpen ? 'var(--primary)' : 'var(--border-color)',
                        boxShadow: isBalanceOpen ? '0 0 0 3px rgba(234, 88, 12, 0.15)' : 'none'
                      }}
                    />
                    <div className="position-absolute d-flex align-items-center gap-2" style={{ right: '12px', top: '50%', transform: 'translateY(-50%)', zIndex: 5 }}>
                      {balanceSearchId && (
                        <button
                          type="button"
                          className="btn-close"
                          style={{ fontSize: '0.65rem', padding: '0.2rem' }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setBalanceSearchId('');
                            setBalanceSearchQuery('');
                          }}
                          title="Clear selection"
                        />
                      )}
                      <ChevronDown 
                        size={16} 
                        className="text-muted" 
                        style={{ 
                          transform: isBalanceOpen ? 'rotate(180deg)' : 'none', 
                          transition: 'transform 0.2s ease',
                          pointerEvents: 'none'
                        }}
                      />
                    </div>
                  </div>

                  {/* Dropdown Menu */}
                  {isBalanceOpen && (
                    <>
                      <div 
                        style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 999 }} 
                        onClick={() => setIsBalanceOpen(false)}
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
                          const nameMatch = c.Name?.toLowerCase().includes(balanceSearchQuery.toLowerCase());
                          const emailMatch = c.email_address?.toLowerCase().includes(balanceSearchQuery.toLowerCase());
                          return nameMatch || emailMatch;
                        }).length === 0 ? (
                          <div className="text-center text-muted py-3 fs-7" style={{ fontSize: '0.85rem' }}>
                            No customers found matching "{balanceSearchQuery}"
                          </div>
                        ) : (
                          customers.filter(c => {
                            const nameMatch = c.Name?.toLowerCase().includes(balanceSearchQuery.toLowerCase());
                            const emailMatch = c.email_address?.toLowerCase().includes(balanceSearchQuery.toLowerCase());
                            return nameMatch || emailMatch;
                          }).map(c => {
                            const isSelected = c.id === balanceSearchId;
                            return (
                              <button
                                key={c.id}
                                type="button"
                                className="w-100 text-start border-0 px-3 py-2 rounded-3 d-flex flex-column gap-0.5 mb-1 hover-bg-fade"
                                style={{ 
                                  backgroundColor: isSelected ? 'rgba(234, 88, 12, 0.12)' : 'transparent',
                                  color: 'var(--text-primary)',
                                  transition: 'background-color 0.15s ease'
                                }}
                                onClick={() => {
                                  setBalanceSearchId(c.id);
                                  setBalanceSearchQuery(c.Name);
                                  setIsBalanceOpen(false);
                                }}
                              >
                                <div className="d-flex justify-content-between align-items-center w-100">
                                  <span className="fw-bold" style={{ fontSize: '0.85rem' }}>{c.Name}</span>
                                  {isSelected && <Check size={14} className="text-primary" />}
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
                <button className="btn btn-premium px-3" onClick={() => handleCheckBalance(balanceSearchId)} style={{ height: '42px' }}>
                  Lookup
                </button>
              </div>
            </div>

            {summaryLoading && (
              <SkeletonLoader type="lines" rows={4} />
            )}

            {!summaryLoading && customerSummary && (
              <div className="p-3 border rounded-3 bg-tertiary">
                <h6 className="fw-extrabold text-primary mb-3 text-capitalize">{customerSummary.customer_name}</h6>
                <div className="mb-2 text-muted" style={{ fontSize: '0.8rem' }}>
                  Plan: <strong className="text-dark-mode-primary">
                    {(!customerSummary.plan_name || customerSummary.subscription_status?.toLowerCase() !== 'active') ? 'No Plan' : customerSummary.plan_name}
                  </strong>
                </div>
                <div className="mb-3 text-muted" style={{ fontSize: '0.8rem' }}>
                  Status: <strong className={`text-capitalize ${customerSummary.subscription_status?.toLowerCase() === 'active' ? 'text-success' : 'text-danger'}`}>
                    {customerSummary.subscription_status || 'None'}
                  </strong>
                </div>

                {(!customerSummary.plan_name || customerSummary.subscription_status?.toLowerCase() !== 'active') ? (
                  <div className="border-top pt-3">
                    <span className="text-danger fw-semibold" style={{ fontSize: '0.85rem' }}>No active plan found for this customer.</span>
                  </div>
                ) : (
                  <div className="border-top pt-3 d-flex flex-column gap-3">
                    <div>
                      <div className="d-flex justify-content-between mb-1" style={{ fontSize: '0.8rem' }}>
                        <span className="fw-bold d-flex align-items-center gap-1"><Compass size={14} /> E-Way Quota</span>
                        <span>{customerSummary.eway_used} / {customerSummary.eway_total_limit} used</span>
                      </div>
                      <div className="fw-bold text-success" style={{ fontSize: '0.75rem' }}>
                        Balance: {customerSummary.eway_balance} remaining
                      </div>
                    </div>

                    <div>
                      <div className="d-flex justify-content-between mb-1" style={{ fontSize: '0.8rem' }}>
                        <span className="fw-bold d-flex align-items-center gap-1"><Database size={14} /> GST Filing Quota</span>
                        <span>{customerSummary.gst_used} / {customerSummary.gst_total_limit} used</span>
                      </div>
                      <div className="fw-bold text-primary" style={{ fontSize: '0.75rem' }}>
                        Balance: {customerSummary.gst_balance} remaining
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Addons Purchases Log */}
        <div className="col-12 col-lg-8 mb-4">
          <ReusableTable 
            headers={headers}
            data={addons}
            loading={loading}
            columns={columns}
          />
        </div>
      </div>

      {/* Modal - Assign Addon */}
      {showModal && createPortal(
        <div 
          className="modal fade show d-block" 
          style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content border-0 rounded-4 shadow modal-content-premium">
              <div className="modal-header border-bottom">
                <h5 className="modal-title fw-extrabold">Assign Addon Package</h5>
                <button 
                  type="button" 
                  className="btn-close"
                  onClick={() => guard(() => {
                    setShowModal(false);
                    setSelectedCustomerId('');
                    setSelectedSearchQuery('');
                    setIsSelectedOpen(false);
                  })}
                ></button>
              </div>
              <form onSubmit={handleAssignAddon}>
                <div className="modal-body" style={{ overflow: 'visible' }}>
                  <div className="mb-3 position-relative">
                    <label className="form-label text-muted fw-semibold">Target Customer</label>
                    <div className="position-relative searchable-select-container">
                      {/* Trigger / Search Input */}
                      <div className="position-relative">
                        <input
                          type="text"
                          className="form-control form-control-premium ps-4 pe-5"
                          placeholder="Search customer by name or email..."
                          value={isSelectedOpen ? selectedSearchQuery : (selectedCustomerId ? (customers.find(c => c.id === selectedCustomerId)?.Name || '') : '')}
                          onChange={(e) => {
                            setSelectedSearchQuery(e.target.value);
                            if (!isSelectedOpen) setIsSelectedOpen(true);
                          }}
                          onFocus={() => {
                            setIsSelectedOpen(true);
                            setSelectedSearchQuery('');
                          }}
                          style={{
                            cursor: 'text',
                            caretColor: 'var(--primary)',
                            borderColor: isSelectedOpen ? 'var(--primary)' : 'var(--border-color)',
                            boxShadow: isSelectedOpen ? '0 0 0 3px rgba(234, 88, 12, 0.15)' : 'none'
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
                                setSelectedSearchQuery('');
                              }}
                              title="Clear selection"
                            />
                          )}
                          <ChevronDown 
                            size={16} 
                            className="text-muted" 
                            style={{ 
                              transform: isSelectedOpen ? 'rotate(180deg)' : 'none', 
                              transition: 'transform 0.2s ease',
                              pointerEvents: 'none'
                            }}
                          />
                        </div>
                      </div>

                      {/* Dropdown Menu */}
                      {isSelectedOpen && (
                        <>
                          <div 
                            style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 999 }} 
                            onClick={() => setIsSelectedOpen(false)}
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
                              const nameMatch = c.Name?.toLowerCase().includes(selectedSearchQuery.toLowerCase());
                              const emailMatch = c.email_address?.toLowerCase().includes(selectedSearchQuery.toLowerCase());
                              return nameMatch || emailMatch;
                            }).length === 0 ? (
                              <div className="text-center text-muted py-3 fs-7" style={{ fontSize: '0.85rem' }}>
                                No customers found matching "{selectedSearchQuery}"
                              </div>
                            ) : (
                              customers.filter(c => {
                                const nameMatch = c.Name?.toLowerCase().includes(selectedSearchQuery.toLowerCase());
                                const emailMatch = c.email_address?.toLowerCase().includes(selectedSearchQuery.toLowerCase());
                                return nameMatch || emailMatch;
                              }).map(c => {
                                const isSelected = c.id === selectedCustomerId;
                                const isActive = c.subscription_status === 'active';
                                const isLifetime = c.is_lifetime_subscription === 1 || c.is_lifetime_subscription === true;
                                const canSelect = isActive && !isLifetime;
                                return (
                                  <button
                                    key={c.id}
                                    type="button"
                                    className={`w-100 text-start border-0 px-3 py-2 rounded-3 d-flex flex-column gap-0.5 mb-1 ${
                                      !canSelect ? 'hover-bg-fade' : ''
                                    }`}
                                    style={{ 
                                      backgroundColor: isSelected ? 'rgba(234, 88, 12, 0.12)' : 'transparent',
                                      color: 'var(--text-primary)',
                                      opacity: !canSelect ? 0.6 : 1,
                                      cursor: !canSelect ? 'not-allowed' : 'pointer',
                                      transition: 'background-color 0.15s ease'
                                    }}
                                    onClick={() => {
                                      if (!canSelect) return;
                                      setSelectedCustomerId(c.id);
                                      setSelectedSearchQuery(c.Name);
                                      setIsSelectedOpen(false);
                                    }}
                                    disabled={!canSelect}
                                  >
                                    <div className="d-flex justify-content-between align-items-center w-100">
                                      <span className="fw-bold" style={{ fontSize: '0.85rem' }}>{c.Name}</span>
                                      {isSelected && <Check size={14} className="text-primary" />}
                                      {!canSelect && (
                                        <span className="badge-premium badge-premium-danger" style={{ fontSize: '0.7rem', padding: '0.15rem 0.4rem' }}>
                                          {isLifetime ? "Lifetime Sub" : "No active sub"}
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

                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Addon Resource Type</label>
                    <select 
                      className="form-select form-control-premium"
                      value={addonType}
                      onChange={(e) => setAddonType(e.target.value)}
                      required
                    >
                      <option value="eway_bill">E-Way Fetch Token (+Qty)</option>
                      <option value="gst">GST Filings Quota (+Qty)</option>
                      <option value="user">Extra Portal Users (+Qty)</option>
                      <option value="truck">Extra Active Vehicles (+Qty)</option>
                      <option value="feature">Premium Feature Flag (+Qty)</option>
                    </select>
                  </div>

                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Quantity / Allowance Volume</label>
                    <input 
                      type="number" 
                      className="form-control form-control-premium"
                      value={quantity}
                      onChange={(e) => setQuantity(parseInt(e.target.value, 10))}
                      required
                      min="1"
                    />
                  </div>

                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Purchase Price (INR)</label>
                    <input 
                      type="number" 
                      className="form-control form-control-premium"
                      value={price}
                      onChange={(e) => setPrice(parseFloat(e.target.value))}
                      required
                      min="0"
                    />
                  </div>
                </div>
                <div className="modal-footer border-top">
                  <button 
                    type="button" 
                    className="btn btn-secondary"
                    onClick={() => guard(() => {
                      setShowModal(false);
                      setSelectedCustomerId('');
                      setSelectedSearchQuery('');
                      setIsSelectedOpen(false);
                    })}
                    disabled={submitting}
                  >Cancel</button>
                  <button type="submit" className="btn-premium px-4" disabled={submitting}>
                    {submitting ? <><span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Processing...</> : 'Assign Addon'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
