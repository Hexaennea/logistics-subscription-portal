import React, { useState, useEffect } from 'react';
import { 
  Package, 
  Plus, 
  Trash2, 
  Copy, 
  Edit, 
  Check, 
  AlertTriangle,
  Info
} from 'lucide-react';
import axios from 'axios';
import { useAuth } from '../App';
import ReusableTable from '../components/ReusableTable';
import { API_URL } from '../config';
import { createPortal } from 'react-dom';
import useUnsavedChanges from '../hooks/useUnsavedChanges';
import SkeletonLoader from '../components/SkeletonLoader';

export default function Plans() {
  const { checkPermission } = useAuth();
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitLoading, setSubmitLoading] = useState(false);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');

  // Form Modals states
  const [showModal, setShowModal] = useState(false);
  const [modalMode, setModalMode] = useState('create'); // 'create' or 'edit'
  const [currentPlanId, setCurrentPlanId] = useState(null);

  // Confirm Modal state
  const [confirmModal, setConfirmModal] = useState({ show: false, action: null, message: '', title: '' });

  // Form Fields
  const [name, setName] = useState('');
  const [price, setPrice] = useState(0);
  const [validity, setValidity] = useState(30);
  const [ewayQuota, setEwayQuota] = useState(100);
  const [gstQuota, setGstQuota] = useState(5);
  const [maxUsers, setMaxUsers] = useState(5);
  const [features, setFeatures] = useState('');
  const [ewayBillRenewalPeriod, setEwayBillRenewalPeriod] = useState('monthly');
  const [isLifetime, setIsLifetime] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [isDeviceSubscription, setIsDeviceSubscription] = useState(false);

  // Which plan list is shown: 'software' or 'hardware'
  const [planType, setPlanType] = useState('software');

  const { guard } = useUnsavedChanges(
    { name, price, validity, ewayQuota, gstQuota, maxUsers, features, ewayBillRenewalPeriod, isLifetime, isActive, isDeviceSubscription },
    showModal
  );

  useEffect(() => {
    fetchPlans();
  }, []);

  const fetchPlans = async () => {
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/plans`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setPlans(res.data);
      setError('');
      setLoading(false);
    } catch (err) {
      console.error(err);
      setError('Failed to fetch subscription plans catalog.');
      setLoading(false);
    }
  };

  const openCreateModal = () => {
    setModalMode('create');
    setCurrentPlanId(null);
    setName('');
    setPrice(0);
    setValidity(30);
    setEwayQuota(100);
    setGstQuota(5);
    setMaxUsers(5);
    setFeatures('');
    setEwayBillRenewalPeriod('monthly');
    setIsLifetime(false);
    setIsActive(true);
    // New plan defaults to the type of the tab currently selected
    setIsDeviceSubscription(planType === 'hardware');
    setShowModal(true);
  };

  const openEditModal = (plan) => {
    setModalMode('edit');
    setCurrentPlanId(plan.id);
    setName(plan.plan_name);
    setPrice(parseFloat(plan.price));
    setValidity(plan.validity_days);
    setEwayQuota(plan.eway_bill_fetch_per_truck || 0);
    setGstQuota(plan.gst_quota || 0);
    setMaxUsers(plan.max_users || 0);
    
    setEwayBillRenewalPeriod(plan.eway_bill_renewal_period || 'monthly');
    setIsLifetime(!!plan.is_lifetime);
    setIsActive(!!plan.is_active);
    setIsDeviceSubscription(!!plan.is_device_subscription);
    setFormError('');
    setShowModal(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const token = localStorage.getItem('portal_token');


    const payload = {
      plan_name: name,
      price,
      validity_days: validity,
      eway_bill_fetch_per_truck: ewayQuota,
      gst_quota: gstQuota,
      max_users: maxUsers,
      eway_bill_renewal_period: isDeviceSubscription ? 'lifetime' : ewayBillRenewalPeriod,
      is_lifetime: isLifetime,
      is_active: isActive,
      is_device_subscription: isDeviceSubscription
    };

    try {
      setSubmitLoading(true);
      setFormError('');
      if (modalMode === 'create') {
        await axios.post(`${API_URL}/plans`, payload, {
          headers: { Authorization: `Bearer ${token}` }
        });
      } else {
        await axios.put(`${API_URL}/plans/${currentPlanId}`, payload, {
          headers: { Authorization: `Bearer ${token}` }
        });
      }
      setShowModal(false);
      fetchPlans();
    } catch (err) {
      setFormError(err.response?.data?.message || 'Transaction failed. Please check plan fields.');
    } finally {
      setSubmitLoading(false);
    }
  };

  const requestConfirmation = (title, message, action) => {
    setConfirmModal({ show: true, action, message, title });
  };

  const handleDuplicate = (id) => {
    requestConfirmation(
      "Duplicate Plan",
      "Are you sure you want to duplicate this plan?",
      async () => {
        setSubmitLoading(true);
        try {
          const token = localStorage.getItem('portal_token');
          await axios.post(`${API_URL}/plans/${id}/duplicate`, {}, {
            headers: { Authorization: `Bearer ${token}` }
          });
          fetchPlans();
        } catch (err) {
          console.error(err);
          setError('Failed to duplicate plan');
        } finally {
          setSubmitLoading(false);
          setConfirmModal({ show: false, action: null, message: '', title: '' });
        }
      }
    );
  };

  const handleDelete = (id) => {
    requestConfirmation(
      "Delete Plan",
      "Are you sure you want to delete or archive this plan?",
      async () => {
        setSubmitLoading(true);
        try {
          const token = localStorage.getItem('portal_token');
          await axios.delete(`${API_URL}/plans/${id}`, {
            headers: { Authorization: `Bearer ${token}` }
          });
          fetchPlans();
        } catch (err) {
          console.error(err);
          setError('Failed to delete/archive plan');
        } finally {
          setSubmitLoading(false);
          setConfirmModal({ show: false, action: null, message: '', title: '' });
        }
      }
    );
  };

  const toggleStatus = async (id, currentStatus) => {
    try {
      const token = localStorage.getItem('portal_token');
      await axios.put(`${API_URL}/plans/${id}/status`, { is_active: !currentStatus }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      fetchPlans();
    } catch (err) {
      console.error(err);
      setError('Failed to toggle status');
    }
  };

  const renderPlanCard = (plan) => {
            let parsedFeatures = [];
            if (plan.features) {
              try {
                parsedFeatures = typeof plan.features === 'string' ? JSON.parse(plan.features) : plan.features;
              } catch (_) {}
            }

            return (
              <div key={plan.id} className="col-12 col-sm-6 col-md-4 col-lg-3 mb-4">
                <div 
                  className={`glass-card h-100 hover-lift d-flex flex-column position-relative ${plan.recommended ? 'border-primary-accent' : ''}`}
                  style={{
                    border: plan.recommended ? '2px solid var(--primary)' : '1px solid var(--border-color)',
                    opacity: plan.is_active ? 1 : 0.65,
                    padding: '1rem'
                  }}
                >
                  {plan.recommended && (
                    <span 
                      className="position-absolute badge bg-primary text-white py-1 px-2 rounded-pill"
                      style={{ top: '-10px', left: '15px', fontSize: '0.65rem', fontWeight: 600 }}
                    >
                      RECOMMENDED
                    </span>
                  )}

                  <div className="d-flex justify-content-between align-items-start mb-3">
                    <div>
                      <h5 className="fw-extrabold mb-1">{plan.plan_name}</h5>
                      <div className="d-flex flex-wrap gap-1 mt-1">
                        <span className={`badge-premium ${plan.is_active ? 'badge-premium-active' : 'badge-premium-danger'}`} style={{ fontSize: '0.7rem', padding: '2px 8px' }}>
                          {plan.is_active ? 'Active' : 'Inactive'}
                        </span>
                        {plan.is_lifetime === 1 && (
                          <span className="badge-premium badge-premium-info" style={{ fontSize: '0.7rem', padding: '2px 8px' }}>Lifetime</span>
                        )}
                        {plan.is_device_subscription === 1 && (
                          <span className="badge-premium badge-premium-info" style={{ backgroundColor: '#fff1e8', color: '#ea580c', fontSize: '0.7rem', padding: '2px 8px' }}>Device Plan</span>
                        )}
                      </div>
                    </div>
                    <span className="fs-4 fw-black text-primary">
                      ₹{parseFloat(plan.price).toLocaleString('en-IN')}
                    </span>
                  </div>

                  <p className="text-muted mb-2" style={{ fontSize: '0.8rem' }}>
                    Validity: {plan.is_lifetime === 1 ? 'Lifetime Access' : `${plan.validity_days} Days`}
                  </p>

                  <div className="border-top pt-2 mb-2 flex-grow-1">
                    <h6 className="fw-bold mb-1" style={{ fontSize: '0.85rem' }}>Quota Allowances:</h6>
                    <ul className="list-unstyled d-flex flex-column gap-1" style={{ fontSize: '0.8rem' }}>
                      <li className="d-flex align-items-center gap-2">
                        <Check size={16} className="text-success" />
                        <span>Max Users: <strong>{plan.is_lifetime === 1 ? 'Unlimited' : plan.max_users}</strong></span>
                      </li>
                      {plan.is_device_subscription !== 1 ? (
                        <>
                          <li className="d-flex align-items-center gap-2">
                            <Check size={16} className="text-success" />
                            <span>E-Way Bill Fetch: <strong>{plan.is_lifetime === 1 ? 'Unlimited' : `${plan.eway_bill_fetch_per_truck} / truck`}</strong></span>
                          </li>
                          <li className="d-flex align-items-center gap-2">
                            <Check size={16} className="text-success" />
                            <span>GST Quota: <strong>{plan.is_lifetime === 1 ? 'Unlimited' : `${plan.gst_quota} filings`}</strong></span>
                          </li>
                        </>
                      ) : (
                        <li className="d-flex align-items-center gap-2">
                          <Check size={16} className="text-success" />
                          <span>Hardware Device Subscription</span>
                        </li>
                      )}
                      {plan.lifetime_support === 1 && (
                        <li className="d-flex align-items-center gap-2">
                          <Check size={16} className="text-success" />
                          <span>Lifetime Support Inclusions</span>
                        </li>
                      )}
                    </ul>

                    {parsedFeatures.length > 0 && (
                      <div className="mt-2">
                        <h6 className="fw-bold mb-1" style={{ fontSize: '0.85rem' }}>Features Included:</h6>
                        <ul className="list-unstyled d-flex flex-column gap-1 text-muted" style={{ fontSize: '0.75rem' }}>
                          {parsedFeatures.map((feat, i) => (
                            <li key={i} className="d-flex align-items-start gap-1">
                              <span className="text-primary">•</span>
                              <span>{feat}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>

                  {/* Actions Row */}
                  <div className="border-top pt-2 d-flex justify-content-between gap-2">
                    <div className="d-flex gap-2">
                      {checkPermission('plans.edit') && (
                        <button 
                          className="btn btn-sm btn-outline-secondary p-2 rounded-3 hover-lift d-flex align-items-center justify-content-center"
                          style={{ width: '36px', height: '36px', borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}
                          onClick={() => openEditModal(plan)}
                          title="Edit Plan"
                        >
                          <Edit size={16} />
                        </button>
                      )}
                      {checkPermission('plans.duplicate') && (
                        <button 
                          className="btn btn-sm btn-outline-secondary p-2 rounded-3 hover-lift d-flex align-items-center justify-content-center"
                          style={{ width: '36px', height: '36px', borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}
                          onClick={() => handleDuplicate(plan.id)}
                          title="Duplicate Plan"
                        >
                          <Copy size={16} />
                        </button>
                      )}
                    </div>

                    <div className="d-flex gap-2 align-items-center">
                      {checkPermission('plans.edit') && (
                        <div className="form-check form-switch p-0 m-0 d-flex align-items-center" title="Toggle active status">
                          <input 
                            className="form-check-input ms-0" 
                            type="checkbox" 
                            checked={!!plan.is_active}
                            onChange={() => toggleStatus(plan.id, !!plan.is_active)}
                            style={{ cursor: 'pointer', width: '2.5rem', height: '1.25rem' }}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
  };

  return (
    <div className="py-2">
      <div className="d-flex justify-content-between align-items-center mb-4">
        <div>
          <h2 className="fw-extrabold" style={{ letterSpacing: '-0.8px' }}>Subscription Catalog</h2>
          <p className="text-muted" style={{ fontSize: '0.9rem' }}>Configure and publish billing plans, usage parameters, and feature inclusions.</p>
        </div>
        {checkPermission('plans.create') && (
          <button className="btn btn-premium d-flex align-items-center gap-2" onClick={openCreateModal}>
            <Plus size={18} />
            <span>Create New Plan</span>
          </button>
        )}
      </div>

      {error && (
        <div className="alert alert-danger border-0 rounded-3 p-3 mb-4">{error}</div>
      )}

      {loading ? (
        <SkeletonLoader type="card" count={4} />
        ) : (
        (() => {
          const softwarePlans = plans.filter(p => p.is_device_subscription !== 1);
          const hardwarePlans = plans.filter(p => p.is_device_subscription === 1);
          const visiblePlans = planType === 'hardware' ? hardwarePlans : softwarePlans;
          const tabs = [
            { key: 'software', label: 'Software Subscription Plans', count: softwarePlans.length },
            { key: 'hardware', label: 'Hardware Device Plans', count: hardwarePlans.length }
          ];

          return (
            <div className="mb-4">
              <div className="d-flex flex-wrap gap-2 mb-4" role="tablist">
                {tabs.map(tab => (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={planType === tab.key}
                    className={`btn ${planType === tab.key ? 'btn-primary' : 'btn-outline-secondary'} fw-semibold`}
                    onClick={() => setPlanType(tab.key)}
                  >
                    {tab.label} ({tab.count})
                  </button>
                ))}
              </div>
              <div className="row">
                {visiblePlans.length > 0 ?
                  visiblePlans.map(renderPlanCard) :
                  <div className="col-12">
                    <p className="text-muted fst-italic">
                      {planType === 'hardware' ? 'No hardware device plans available.' : 'No software plans available.'}
                    </p>
                  </div>
                }
              </div>
            </div>
          );
        })()
      )}

      {/* Modal - Create/Edit Plan */}
      {showModal && createPortal(
        <div 
          className="modal fade show d-block" 
          style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050, overflowY: 'auto' }}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered modal-dialog-scrollable modal-lg">
            <form onSubmit={handleSubmit} className="modal-content border-0 rounded-4 shadow-lg modal-content-premium">
              <div className="modal-header border-bottom">
                <h5 className="modal-title fw-extrabold">{modalMode === 'create' ? 'Create New Plan' : 'Edit Plan Configuration'}</h5>
                <button 
                  type="button" 
                  className="btn-close"
                  onClick={() => guard(() => setShowModal(false))}
                ></button>
              </div>
              <div className="modal-body p-4" style={{ overflowY: 'auto' }}>
                {formError && <div className="alert alert-danger border-0 rounded-3 p-3 mb-3">{formError}</div>}
                <div className="row mb-3">
                    <div className="col-12 col-md-6 mb-3">
                      <label className="form-label text-muted fw-semibold">Plan Name</label>
                      <input 
                        type="text" 
                        className="form-control form-control-premium"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        required
                        placeholder="Enterprise Premium Plan"
                      />
                    </div>
                    <div className="col-12 col-md-6 mb-3">
                      <label className="form-label text-muted fw-semibold">Price (INR)</label>
                      <input 
                        type="number" 
                        className="form-control form-control-premium"
                        value={price}
                        onChange={(e) => setPrice(parseFloat(e.target.value))}
                        required
                        min="0"
                        placeholder="4999.00"
                      />
                    </div>
                  </div>

                  <div 
                    className={`mb-4 p-3 rounded-4 border transition-all ${isLifetime ? 'border-primary bg-primary-subtle' : 'border-light-subtle bg-light'}`}
                    style={{ cursor: 'pointer' }}
                    onClick={() => {
                        const newVal = !isLifetime;
                        setIsLifetime(newVal);
                        if (newVal) setValidity(36500);
                    }}
                  >
                    <div className="d-flex align-items-center justify-content-between">
                      <div>
                        <h6 className={`fw-bold mb-1 ${isLifetime ? 'text-primary' : 'text-dark'}`}>
                          Lifetime Subscription Plan
                        </h6>
                        <p className="text-muted mb-0" style={{ fontSize: '0.8rem' }}>
                          Enable this to offer the plan as a one-time purchase without expiration or recurring renewals.
                        </p>
                      </div>
                      <div className="form-check form-switch m-0" style={{ pointerEvents: 'none' }}>
                        <input 
                          className="form-check-input" 
                          type="checkbox" 
                          role="switch"
                          checked={isLifetime}
                          readOnly
                          style={{ width: '3rem', height: '1.5rem' }}
                        />
                      </div>
                    </div>
                  </div>

                    <div 
                      className={`mb-4 p-3 rounded-4 border transition-all ${isDeviceSubscription ? 'border-primary bg-primary-subtle' : 'border-light-subtle bg-light'}`}
                      style={{ cursor: 'pointer' }}
                      onClick={() => setIsDeviceSubscription(!isDeviceSubscription)}
                    >
                      <div className="d-flex align-items-center justify-content-between">
                        <div>
                          <h6 className={`fw-bold mb-1 ${isDeviceSubscription ? 'text-primary' : 'text-dark'}`}>
                            Device Subscription Plan
                          </h6>
                          <p className="text-muted mb-0" style={{ fontSize: '0.8rem' }}>
                            Enable this to mark the plan as a hardware device subscription. Hides software limits like E-Way Bills.
                          </p>
                        </div>
                        <div className="form-check form-switch m-0" style={{ pointerEvents: 'none' }}>
                          <input 
                            className="form-check-input" 
                            type="checkbox" 
                            role="switch"
                            checked={isDeviceSubscription}
                            readOnly
                            style={{ width: '3rem', height: '1.5rem' }}
                          />
                        </div>
                      </div>
                    </div>

                  {!isLifetime && (
                    <>
                      <div className="row mb-3">
                    <div className="col-12 col-md-6 mb-3">
                      <label className="form-label text-muted fw-semibold">Validity (Days)</label>
                      <input 
                        type="number" 
                        className="form-control form-control-premium"
                        value={validity}
                        onChange={(e) => setValidity(parseInt(e.target.value, 10))}
                        required
                        disabled={isLifetime}
                        min="1"
                        placeholder="30"
                      />
                    </div>
                    <div className="col-12 col-md-6 mb-3">
                      <label className="form-label text-muted fw-semibold">Max Users Allowed</label>
                      <input 
                        type="number" 
                        className="form-control form-control-premium"
                        value={maxUsers}
                        onChange={(e) => setMaxUsers(parseInt(e.target.value, 10))}
                        required
                        min="1"
                        placeholder="10"
                      />
                    </div>
                  </div>

                  {!isDeviceSubscription && (
                    <>
                  <div className="row mb-3">
                    <div className="col-12 col-md-6 mb-3">
                      <label className="form-label text-muted fw-semibold">E-Way Fetch Limit (per truck)</label>
                      <input 
                        type="number" 
                        className="form-control form-control-premium"
                        value={ewayQuota}
                        onChange={(e) => setEwayQuota(parseInt(e.target.value, 10))}
                        required
                        min="0"
                        placeholder="250"
                      />
                    </div>
                    <div className="col-12 col-md-6 mb-3">
                      <label className="form-label text-muted fw-semibold">GST Filings Quota (quantity)</label>
                      <input 
                        type="number" 
                        className="form-control form-control-premium"
                        value={gstQuota}
                        onChange={(e) => setGstQuota(parseInt(e.target.value, 10))}
                        required
                        min="0"
                        placeholder="12"
                      />
                    </div>
                  </div>

                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">E-Way Bill Renewal Period</label>
                    <select 
                      className="form-select form-control-premium"
                      value={ewayBillRenewalPeriod}
                      onChange={(e) => setEwayBillRenewalPeriod(e.target.value)}
                    >
                      <option value="daily">Daily</option>
                      <option value="monthly">Monthly</option>
                      <option value="quarterly">Quarterly</option>
                      <option value="yearly">Yearly</option>
                      <option value="lifetime">Lifetime</option>
                    </select>
                    </div>
                    </>
                  )}
                    </>
                  )}

                </div>
                <div className="modal-footer border-top">
                  <button type="button" className="btn btn-secondary px-4" onClick={() => guard(() => setShowModal(false))} disabled={submitLoading}>Cancel</button>
                  <button type="submit" className="btn-premium px-4 py-2" disabled={submitLoading}>
                    {submitLoading ? <><span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>{modalMode === 'create' ? 'Creating...' : 'Saving...'}</> : (modalMode === 'create' ? 'Create Plan' : 'Save Changes')}
                  </button>
                </div>
              </form>
          </div>
        </div>,
        document.body
      )}

      {/* Confirmation Modal */}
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
                  <AlertTriangle size={20} className={confirmModal.title.includes("Delete") ? "text-danger" : "text-primary"} />
                  {confirmModal.title}
                </h5>
                <button 
                  type="button" 
                  className="btn-close" 
                  onClick={() => setConfirmModal({ ...confirmModal, show: false })}
                ></button>
              </div>
              <div className="modal-body py-4">
                <p className="mb-0 fs-6 text-muted">{confirmModal.message}</p>
              </div>
              <div className="modal-footer border-top">
                <button 
                  type="button" 
                  className="btn btn-secondary px-4" 
                  onClick={() => setConfirmModal({ ...confirmModal, show: false })}
                  disabled={submitLoading}
                >
                  Cancel
                </button>
                <button 
                  type="button" 
                  className={`btn ${confirmModal.title.includes("Delete") ? "btn-danger" : "btn-primary"} px-4 py-2 fw-bold`}
                  onClick={() => {
                    if (confirmModal.action) confirmModal.action();
                  }}
                  disabled={submitLoading}
                >
                  {submitLoading ? <><span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Processing...</> : 'Confirm'}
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
