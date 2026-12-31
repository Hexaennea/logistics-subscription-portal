import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { API_URL } from '../config';
import { ShieldCheck, Cpu, Wifi, Wrench, Package, RefreshCw, Loader2, CheckCircle2, AlertTriangle, Layers, Clock } from 'lucide-react';
import { dbTime } from '../utils/savedTime';

export default function CustomerEntitlementsCard({ customerId }) {
  const [entitlements, setEntitlements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('entitlements'); // 'entitlements' or 'allocations'
  const [allocations, setAllocations] = useState([]);
  const [loadingAllocations, setLoadingAllocations] = useState(false);

  useEffect(() => {
    if (customerId) {
      fetchEntitlements();
      fetchAllocations();
    }
  }, [customerId]);

  const fetchEntitlements = async () => {
    setLoading(true);
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/entitlements/customer/${customerId}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setEntitlements(res.data || []);
    } catch (err) {
      console.error('Failed to fetch entitlements:', err);
    } finally {
      setLoading(false);
    }
  };

  const fetchAllocations = async () => {
    setLoadingAllocations(true);
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/entitlements/customer/${customerId}/allocations`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setAllocations(res.data || []);
    } catch (err) {
      console.error('Failed to fetch allocation history:', err);
    } finally {
      setLoadingAllocations(false);
    }
  };

  const getItemIcon = (itemType) => {
    const t = (itemType || '').toLowerCase();
    if (t.includes('sim')) return <Wifi size={18} className="text-info" />;
    if (t.includes('device') || t.includes('tracker') || t.includes('camera')) return <Cpu size={18} className="text-primary" />;
    if (t.includes('service') || t.includes('maintenance')) return <Wrench size={18} className="text-warning" />;
    return <Package size={18} className="text-success" />;
  };

  const totalQuota = entitlements.reduce((sum, e) => sum + (parseFloat(e.total_quantity) || 0), 0);
  const totalUsed = entitlements.reduce((sum, e) => sum + (parseFloat(e.used_quantity) || 0), 0);
  const totalAvailable = Math.max(0, totalQuota - totalUsed);

  return (
    <div className="card border-0 shadow-sm rounded-4 bg-white p-4 mb-4">
      <div className="d-flex justify-content-between align-items-center mb-4">
        <div>
          <h5 className="fw-bold mb-1 d-flex align-items-center gap-2 text-dark">
            <ShieldCheck size={22} className="text-primary" /> Customer Quota & Entitlements
          </h5>
          <p className="text-muted small mb-0">Active allocations consume quota. Released slots return to the available pool.</p>
        </div>
        <div className="d-flex align-items-center gap-2">
          <div className="btn-group rounded-pill p-1 bg-light border">
            <button
              className={`btn btn-sm rounded-pill px-3 fw-semibold ${activeTab === 'entitlements' ? 'btn-primary shadow-sm' : 'btn-light text-muted'}`}
              onClick={() => setActiveTab('entitlements')}
            >
              Entitlements
            </button>
            <button
              className={`btn btn-sm rounded-pill px-3 fw-semibold ${activeTab === 'allocations' ? 'btn-primary shadow-sm' : 'btn-light text-muted'}`}
              onClick={() => setActiveTab('allocations')}
            >
              Audit History ({allocations.length})
            </button>
          </div>
          <button className="btn btn-sm btn-outline-secondary rounded-circle" onClick={() => { fetchEntitlements(); fetchAllocations(); }} style={{ width: '34px', height: '34px', padding: 0 }}>
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="row g-3 mb-4">
        <div className="col-md-4">
          <div className="p-3 bg-light rounded-4 border">
            <small className="text-muted d-block fw-semibold mb-1">TOTAL PURCHASED QUOTA</small>
            <h3 className="fw-bold mb-0 text-dark">{totalQuota} <small className="fs-6 text-muted font-normal">Units</small></h3>
          </div>
        </div>
        <div className="col-md-4">
          <div className="p-3 bg-primary-subtle rounded-4 border border-primary-subtle">
            <small className="text-primary fw-bold d-block mb-1">ACTIVE ALLOCATED</small>
            <h3 className="fw-bold mb-0 text-primary">{totalUsed} <small className="fs-6 font-normal">Units</small></h3>
          </div>
        </div>
        <div className="col-md-4">
          <div className="p-3 bg-success-subtle rounded-4 border border-success-subtle">
            <small className="text-success fw-bold d-block mb-1">AVAILABLE QUOTA</small>
            <h3 className="fw-bold mb-0 text-success">{totalAvailable} <small className="fs-6 font-normal">Units</small></h3>
          </div>
        </div>
      </div>

      {/* Tab 1: Entitlements View */}
      {activeTab === 'entitlements' && (
        <>
          {loading ? (
            <div className="text-center py-5">
              <Loader2 size={28} className="spin text-primary mb-2" />
              <p className="text-muted small">Loading customer entitlements...</p>
            </div>
          ) : entitlements.length === 0 ? (
            <div className="text-center py-5 text-muted bg-light rounded-4 border">
              <Layers size={36} className="mb-2 opacity-50 text-secondary" />
              <h6 className="fw-bold">No Entitlements Found</h6>
              <p className="small mb-0">No active subscription or invoice entitlements registered for this customer yet.</p>
            </div>
          ) : (
            <div className="row g-3">
              {entitlements.map((ent) => {
                const total = parseFloat(ent.total_quantity || 0);
                const used = parseFloat(ent.used_quantity || 0);
                const avail = parseFloat(ent.available_quantity || 0);
                const pct = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0;
                const isExhausted = avail <= 0;

                return (
                  <div key={ent.id} className="col-md-6">
                    <div className="card border rounded-4 p-3 h-100 bg-white shadow-sm">
                      <div className="d-flex justify-content-between align-items-start mb-2">
                        <div className="d-flex align-items-center gap-2">
                          <div className="p-2 bg-light rounded-3">{getItemIcon(ent.item_type)}</div>
                          <div>
                            <h6 className="fw-bold mb-0 text-dark">{ent.item_name || ent.item_type}</h6>
                            <span className="badge bg-light text-secondary border" style={{ fontSize: '0.72rem' }}>
                              Unit: {ent.unit || 'Piece'}
                            </span>
                          </div>
                        </div>
                        <span className={`badge ${isExhausted ? 'bg-danger-subtle text-danger border border-danger-subtle' : 'bg-success-subtle text-success border border-success-subtle'}`} style={{ borderRadius: '12px' }}>
                          {isExhausted ? 'Fully Allocated' : `${avail} ${ent.unit} Available`}
                        </span>
                      </div>

                      {/* Progress Bar */}
                      <div className="mt-3">
                        <div className="d-flex justify-content-between small fw-semibold text-muted mb-1" style={{ fontSize: '0.8rem' }}>
                          <span>{used} / {total} {ent.unit} used</span>
                          <span>{avail} available</span>
                        </div>
                        <div className="progress rounded-pill" style={{ height: '8px', backgroundColor: '#e9ecef' }}>
                          <div
                            className={`progress-bar rounded-pill ${pct >= 100 ? 'bg-danger' : pct >= 75 ? 'bg-warning' : 'bg-primary'}`}
                            style={{ width: `${pct}%`, transition: 'width 0.4s ease' }}
                          ></div>
                        </div>
                      </div>

                      {/* Active allocations preview */}
                      {ent.allocations && ent.allocations.filter(a => a.status === 'active').length > 0 && (
                        <div className="mt-3 pt-2 border-top">
                          <small className="fw-semibold text-muted d-block mb-1" style={{ fontSize: '0.75rem' }}>CURRENTLY ALLOCATED TO:</small>
                          <div className="d-flex flex-wrap gap-1">
                            {ent.allocations.filter(a => a.status === 'active').map(a => (
                              <span key={a.id} className="badge bg-light text-dark border" style={{ fontSize: '0.72rem' }}>
                                {a.reference_name || a.item_identifier || 'Assignment'} ({a.quantity} {a.unit})
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Tab 2: Allocation & Release Audit History */}
      {activeTab === 'allocations' && (
        <>
          {loadingAllocations ? (
            <div className="text-center py-5">
              <Loader2 size={28} className="spin text-primary mb-2" />
              <p className="text-muted small">Loading allocation audit trail...</p>
            </div>
          ) : allocations.length === 0 ? (
            <div className="text-center py-5 text-muted bg-light rounded-4 border">
              <Clock size={36} className="mb-2 opacity-50 text-secondary" />
              <h6 className="fw-bold">No Allocation Records</h6>
              <p className="small mb-0">No active or released resource allocations recorded yet.</p>
            </div>
          ) : (
            <div className="table-responsive">
              <table className="table table-hover align-middle mb-0" style={{ fontSize: '0.85rem' }}>
                <thead className="table-light">
                  <tr>
                    <th>Item & Unit</th>
                    <th>Target Assignment</th>
                    <th>Quantity</th>
                    <th>Status</th>
                    <th>Allocated At</th>
                    <th>Released At</th>
                  </tr>
                </thead>
                <tbody>
                  {allocations.map((a) => (
                    <tr key={a.id}>
                      <td className="fw-bold text-dark">{a.item_name || a.item_type} ({a.unit})</td>
                      <td>{a.reference_name || a.item_identifier || '-'}</td>
                      <td className="fw-bold">{a.quantity} {a.unit}</td>
                      <td>
                        {a.status === 'active' ? (
                          <span className="badge bg-success-subtle text-success border border-success-subtle px-2 py-1" style={{ borderRadius: '12px' }}>
                            <CheckCircle2 size={12} className="me-1" /> Active
                          </span>
                        ) : (
                          <span className="badge bg-secondary-subtle text-secondary border border-secondary-subtle px-2 py-1" style={{ borderRadius: '12px' }}>
                            <Clock size={12} className="me-1" /> Released
                          </span>
                        )}
                      </td>
                      <td>{a.allocated_at ? dbTime(a.allocated_at).toLocaleString() : '-'}</td>
                      <td>{a.released_at ? dbTime(a.released_at).toLocaleString() : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
