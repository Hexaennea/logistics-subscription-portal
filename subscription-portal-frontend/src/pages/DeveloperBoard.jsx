import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { API_URL } from '../config';
import { Code, Clock, CheckCircle, Search, MessageCircle, AlertTriangle, Plus, CreditCard } from 'lucide-react';
import AssignmentChat from '../components/AssignmentChat';
import useUnsavedChanges from '../hooks/useUnsavedChanges';
import SkeletonLoader from '../components/SkeletonLoader';
import { indiaTime } from '../utils/savedTime';

export default function DeveloperBoard() {
  const [assignments, setAssignments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeChatInvoice, setActiveChatInvoice] = useState(null);
  const [updatingStatusId, setUpdatingStatusId] = useState(null);
  const [selectedAddAssignment, setSelectedAddAssignment] = useState(null);

  useEffect(() => {
    fetchAssignments();
  }, []);

  const fetchAssignments = async () => {
    try {
      const res = await axios.get(`${API_URL}/invoices/developer-assignments`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
      });
      setAssignments(res.data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleUpdateStatus = async (invoiceId, newStatus) => {
    setUpdatingStatusId(invoiceId);
    try {
      await axios.put(`${API_URL}/invoices/${invoiceId}/developer-status`, { status: newStatus }, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
      });
      fetchAssignments();
    } catch (error) {
      console.error('Error updating status:', error);
      alert('Failed to update status');
    } finally {
      setUpdatingStatusId(null);
    }
  };

  const filteredAssignments = assignments.filter(a => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    const invNum = (a.invoice_number || '').toLowerCase();
    const client = (a.client_name || '').toLowerCase();
    return invNum.includes(q) || client.includes(q);
  });

  const activeAssignments = filteredAssignments.filter(a => a.developer_status !== 'completed');
  const completedAssignments = filteredAssignments.filter(a => a.developer_status === 'completed');

  if (loading) {
    return <div className="container-fluid py-4" style={{ maxWidth: '1000px', margin: '0 auto' }}><SkeletonLoader type="list" count={4} /></div>;
  }

  return (
    <div className="container-fluid py-4" style={{ maxWidth: '1000px', margin: '0 auto' }}>
      <div className="mb-4 text-center">
        <h3 className="fw-extrabold text-success mb-1 d-flex align-items-center justify-content-center gap-2">
          <Code size={24} /> Subscription Assignments
        </h3>
        <p className="text-muted mb-0">Manage and deploy your assigned subscription packages</p>
      </div>

      <div className="mb-4 position-relative mx-auto" style={{ maxWidth: '600px' }}>
        <Search className="position-absolute text-muted" size={18} style={{ left: '15px', top: '50%', transform: 'translateY(-50%)' }} />
        <input 
          type="text" 
          className="form-control form-control-premium ps-5 rounded-pill shadow-sm" 
          placeholder="Search by Invoice Number or Client..." 
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
        />
      </div>

      <div className="row g-4">
        {/* Active Assignments Column */}
        <div className="col-md-6">
          <h5 className="fw-bold mb-3 d-flex align-items-center gap-2">
            <AlertTriangle className="text-warning" size={20} /> Action Required ({activeAssignments.length})
          </h5>
          <div className="d-flex flex-column gap-3">
            {activeAssignments.length === 0 ? (
              <div className="text-center py-4 text-muted bg-light rounded-4 border">
                No active assignments at the moment.
              </div>
            ) : (
              activeAssignments.map(assignment => (
                  <AssignmentCard 
                    key={assignment.id} 
                    assignment={assignment} 
                    onChat={() => setActiveChatInvoice(assignment.id)} 
                    onUpdateStatus={handleUpdateStatus} 
                    updatingStatusId={updatingStatusId} 
                    onAddSubscription={() => setSelectedAddAssignment(assignment)}
                  />
              ))
            )}
          </div>
        </div>

        {/* Completed Assignments Column */}
        <div className="col-md-6">
          <h5 className="fw-bold mb-3 d-flex align-items-center gap-2">
            <CheckCircle className="text-success" size={20} /> Recently Completed ({completedAssignments.length})
          </h5>
          <div className="d-flex flex-column gap-3">
            {completedAssignments.length === 0 ? (
              <div className="text-center py-4 text-muted bg-light rounded-4 border">
                No completed assignments yet.
              </div>
            ) : (
              completedAssignments.map(assignment => (
                  <AssignmentCard 
                    key={assignment.id} 
                    assignment={assignment} 
                    onChat={() => setActiveChatInvoice(assignment.id)} 
                    onUpdateStatus={handleUpdateStatus} 
                    updatingStatusId={updatingStatusId}
                    isCompleted
                    onAddSubscription={() => setSelectedAddAssignment(assignment)}
                  />
              ))
            )}
          </div>
        </div>
      </div>

      {activeChatInvoice && createPortal(
        <>
          <div className="modal-backdrop fade show" style={{ zIndex: 1060, backgroundColor: 'rgba(0,0,0,0.5)' }}></div>
          <div className="modal fade show d-block" tabIndex="-1" style={{ zIndex: 1070 }}>
            <div className="modal-dialog modal-dialog-centered modal-lg">
              <div className="modal-content border-0 bg-transparent shadow-none">
                <AssignmentChat invoiceId={activeChatInvoice} onClose={() => setActiveChatInvoice(null)} />
              </div>
            </div>
          </div>
        </>,
        document.body
      )}

      {selectedAddAssignment && (
        <AddSubscriptionModal 
          assignment={selectedAddAssignment} 
          onClose={() => setSelectedAddAssignment(null)} 
          onSuccess={() => {
            setSelectedAddAssignment(null);
            fetchAssignments();
          }} 
        />
      )}
    </div>
  );
}

function AssignmentCard({ assignment, onChat, onUpdateStatus, updatingStatusId, isCompleted, onAddSubscription }) {
  const isUpdating = updatingStatusId === assignment.id;
  
  return (
    <div className={`glass-card rounded-4 border p-3 border-start border-4 ${isCompleted ? 'border-success opacity-75' : 'border-primary'} shadow-sm`}>
      <div className="d-flex justify-content-between align-items-start mb-2">
        <h6 className="fw-bold mb-0 text-dark" style={{ wordBreak: 'break-word' }}>{assignment.client_name || assignment.company_name}</h6>
        <span className={`badge bg-${isCompleted ? 'success' : 'primary'} bg-opacity-10 text-${isCompleted ? 'success' : 'primary'}`}>
          {assignment.invoice_number}
        </span>
      </div>
      
      <div className="d-flex flex-column gap-1 mb-3 small text-muted">
        <div className="d-flex align-items-center gap-2">
          <Code size={14} />
          <span>Subscriptions to Setup: <strong className="text-dark">{assignment.total_subscriptions}</strong></span>
        </div>
        <div className="d-flex align-items-center gap-2">
          <Clock size={14} />
          <span>ETA: <strong className={isCompleted ? 'text-muted' : 'text-danger'}>{assignment.developer_estimated_completion_date ? indiaTime(assignment.developer_estimated_completion_date).toLocaleString() : 'Not Set'}</strong></span>
        </div>
      </div>

      {assignment.added_subscriptions && assignment.added_subscriptions.length > 0 && (
        <div className="mb-3 p-2 bg-success bg-opacity-10 border border-success border-opacity-25 rounded-3">
          <div className="small fw-bold text-success mb-1 d-flex align-items-center gap-1">
            <CheckCircle size={14} /> Configured Subscriptions ({assignment.added_subscriptions.length}):
          </div>
          <div className="d-flex flex-wrap gap-1">
            {assignment.added_subscriptions.map((sub, idx) => (
              <span key={sub.id || idx} className="badge bg-success text-white fw-semibold d-inline-flex align-items-center gap-1 px-2 py-1" style={{ fontSize: '0.75rem' }}>
                <CheckCircle size={12} /> {sub.plan_name}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="d-flex flex-wrap gap-2 justify-content-end mt-3 border-top pt-3">
        {(!assignment.added_subscriptions || assignment.added_subscriptions.length === 0) && (
          <button 
            className="btn btn-sm btn-outline-success d-flex align-items-center gap-2 rounded-pill px-3 flex-grow-1 justify-content-center shadow-sm"
            onClick={onAddSubscription}
          >
            <Plus size={14} /> Add Subscription Row
          </button>
        )}
        <button 
          className="btn btn-sm btn-outline-primary d-flex align-items-center gap-2 rounded-pill px-3 flex-grow-1 justify-content-center shadow-sm position-relative"
          onClick={onChat}
        >
          <MessageCircle size={14} /> Team Chat
          {assignment.unread_chat_count > 0 && (
            <span className="position-absolute top-0 start-100 translate-middle badge rounded-pill bg-danger" style={{ fontSize: '0.6rem' }}>
              {assignment.unread_chat_count}
            </span>
          )}
        </button>
        
        {!isCompleted ? (
          <button 
            className="btn btn-sm btn-success text-white d-flex align-items-center gap-2 rounded-pill px-3 flex-grow-1 justify-content-center shadow-sm"
            onClick={() => onUpdateStatus(assignment.id, 'completed')}
            disabled={isUpdating}
          >
            {isUpdating ? <span className="spinner-border spinner-border-sm" /> : <CheckCircle size={14} />} Mark Complete
          </button>
        ) : (
          <button 
            className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-2 rounded-pill px-3 flex-grow-1 justify-content-center"
            onClick={() => onUpdateStatus(assignment.id, 'pending')}
            disabled={isUpdating}
          >
            {isUpdating ? <span className="spinner-border spinner-border-sm" /> : 'Mark Incomplete'}
          </button>
        )}
      </div>
    </div>
  );
}

function AddSubscriptionModal({ assignment, onClose, onSuccess }) {
  const [plans, setPlans] = useState([]);
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [startDate, setStartDate] = useState(new Date().toISOString().split('T')[0]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const [successMsg, setSuccessMsg] = useState('');

  // Mounted only while open, so the form is always active
  const { guard, markClean } = useUnsavedChanges([selectedPlanId, startDate], true);

  // Only the plans billed on this invoice can be activated; the first one is pre-selected
  useEffect(() => {
    const fetchPlans = async () => {
      try {
        const token = localStorage.getItem('portal_token');
        const res = await axios.get(`${API_URL}/invoices/${assignment.id}/subscription-plans`, { headers: { Authorization: `Bearer ${token}` } });
        const invoicePlans = res.data || [];
        setPlans(invoicePlans);
        if (invoicePlans.length > 0) {
          setSelectedPlanId(invoicePlans[0].id);
          markClean(); // default plan is not a user change
        } else {
          setError(`Invoice ${assignment.invoice_number} has no subscription plan to activate.`);
        }
      } catch (err) {
        console.error(err);
        setError(err.response?.data?.message || 'Failed to load plans');
      } finally {
        setLoading(false);
      }
    };
    fetchPlans();
  }, [assignment.id]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!selectedPlanId) return setError('Please select a plan');
    setSubmitting(true);
    setError('');
    setSuccessMsg('');

    try {
      const token = localStorage.getItem('portal_token');
      const plan = plans.find(p => p.id === selectedPlanId);
      await axios.post(`${API_URL}/purchases`, {
        Customer_ID: assignment.customer_id,
        subscription_plan_id: selectedPlanId,
        portal_invoice_id: assignment.id,
        starts_at: startDate
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      
      const planName = plan?.plan_name || 'Subscription Plan';
      setSuccessMsg(`✅ ${planName} added successfully!`);
      setTimeout(() => {
        onSuccess();
      }, 700);
    } catch (err) {
      console.error(err);
      setError(err.response?.data?.message || 'Failed to add subscription purchase record');
      setSubmitting(false);
    }
  };

  return createPortal(
    <>
      <div className="modal-backdrop fade show" style={{ zIndex: 1060, backgroundColor: 'rgba(0,0,0,0.5)' }}></div>
      <div className="modal fade show d-block" tabIndex="-1" style={{ zIndex: 1070 }}>
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content border-0 rounded-4 shadow-lg overflow-hidden">
            <div className="modal-header bg-light border-bottom p-4">
              <h5 className="modal-title fw-bold text-dark d-flex align-items-center gap-2">
                <CreditCard size={20} className="text-success" /> Add Subscription Purchase Row
              </h5>
              <button type="button" className="btn-close" onClick={() => guard(onClose)}></button>
            </div>
            <form onSubmit={handleSubmit}>
              <div className="modal-body p-4 bg-white">
                {error && <div className="alert alert-danger p-2 small mb-3">{error}</div>}
                {successMsg && <div className="alert alert-success p-2 small mb-3 fw-bold">{successMsg}</div>}

                <div className="mb-3 p-3 bg-light rounded-3 border">
                  <div className="row g-2 small">
                    <div className="col-6">
                      <span className="text-muted d-block">Client / Customer</span>
                      <strong className="text-dark fs-6">{assignment.client_name || assignment.company_name}</strong>
                    </div>
                    <div className="col-6 text-end">
                      <span className="text-muted d-block">Invoice Number</span>
                      <span className="badge bg-primary bg-opacity-10 text-primary">{assignment.invoice_number}</span>
                    </div>
                  </div>
                </div>

                {loading ? (
                  <SkeletonLoader type="lines" rows={3} />
                ) : (
                  <>
                    <div className="mb-3">
                      <label className="form-label fw-bold small text-muted">Subscription Plan</label>
                      <select className="form-select rounded-3" value={selectedPlanId} onChange={e => setSelectedPlanId(e.target.value)} required>
                        {plans.map(plan => {
                          const validityText = plan.is_lifetime ? 'Lifetime' : `${plan.validity_days} Days`;
                          return (
                            <option key={plan.id} value={plan.id}>
                              {plan.plan_name} — ₹{parseFloat(plan.price).toLocaleString('en-IN')} ({validityText})
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    <div className="mb-3">
                      <label className="form-label fw-bold small text-muted">Start Date</label>
                      <input 
                        type="date" 
                        className="form-control rounded-3" 
                        value={startDate} 
                        onChange={e => setStartDate(e.target.value)} 
                        required 
                      />
                    </div>
                  </>
                )}
              </div>
              <div className="modal-footer bg-light p-3 border-top justify-content-end gap-2">
                <button type="button" className="btn btn-outline-secondary px-4 fw-semibold rounded-pill" onClick={() => guard(onClose)}>Cancel</button>
                <button type="submit" className="btn btn-success px-4 text-white fw-semibold rounded-pill shadow-sm" disabled={submitting || loading || plans.length === 0}>
                  {submitting ? <span className="spinner-border spinner-border-sm me-1" /> : <Plus size={16} className="me-1" />} Add Subscription Row
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}
