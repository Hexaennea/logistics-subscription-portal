import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import Select from './AppSelect';
import { API_URL } from '../config';
import { technicianLabel } from '../utils/technicians';
import { useAuth } from '../App';
import { etaError, todayInputMin } from '../utils/validation';
import { showToast } from '../utils/alerts';

const selectMenuStyles = { menuPortal: base => ({ ...base, zIndex: 9999 }) };
const authHeaders = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });

// Service lines carry no devices: the coordinator assigns a technician, which creates a
// service project (Installation Projects / Tickets). Approving it completes the service.
// embedded: only the form, for the ticket panel, which shows the invoice and its own way back.
export default function ServiceAssignModal({ invoice, onClose, onAssigned, embedded = false }) {
  const { user } = useAuth();
  const [form, setForm] = useState({ technician_id: '', priority: 'Medium', eta: '', remarks: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [technicians, setTechnicians] = useState([]);

  useEffect(() => {
    const loadTechnicians = async () => {
      try {
        const res = await axios.get(`${API_URL}/auth/users/assignable`, authHeaders());
        setTechnicians((res.data || []).filter(u => u.role === 'Technician'));
      } catch (err) {
        setError(err.response?.data?.message || 'Failed to load technicians');
      }
    };
    loadTechnicians();
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.technician_id) return setError('Please select a technician');
    if (!form.eta) return setError('Please select the expected date & time');
    const dateError = etaError(form.eta);
    if (dateError) return setError(dateError);
    setSaving(true);
    setError('');
    try {
      // Same ETA format as the device assignment flow: browser local time → UTC 'YYYY-MM-DD HH:MM:SS'
      const payload = { ...form, eta: new Date(form.eta).toISOString().slice(0, 19).replace('T', ' ') };
      await axios.post(`${API_URL}/invoices/${invoice.id}/service-project`, payload, authHeaders());
      showToast('Technician assigned', `${invoice.invoice_number} is now in ${['Super Admin', 'Admin'].includes(user?.role) ? 'Tickets' : 'Installation Projects'}`, 'success');
      onAssigned();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to assign technician');
      setSaving(false);
    }
  };

  const fields = (
    <>
      <div className="mb-3">
        <label className="form-label small fw-semibold mb-1">Technician <span className="text-danger">*</span></label>
        <Select
          options={technicians.map(t => ({ value: t.id, label: technicianLabel(t) }))}
          value={technicians.filter(t => t.id === form.technician_id).map(t => ({ value: t.id, label: technicianLabel(t) }))[0] || null}
          onChange={(opt) => setForm(prev => ({ ...prev, technician_id: opt ? opt.value : '' }))}
          placeholder="Select Technician..."
          noOptionsMessage={() => 'No active technicians found'}
          isClearable
          menuPortalTarget={document.body}
          styles={selectMenuStyles}
        />
      </div>

      <div className="row g-3 mb-3">
        <div className="col-md-6">
          <label className="form-label small fw-semibold mb-1">Priority</label>
          <Select
            options={['Low', 'Medium', 'High', 'Critical'].map(p => ({ value: p, label: p }))}
            value={{ value: form.priority, label: form.priority }}
            onChange={(opt) => setForm(prev => ({ ...prev, priority: opt.value }))}
            menuPortalTarget={document.body}
            styles={selectMenuStyles}
          />
        </div>
        <div className="col-md-6">
          <label className="form-label small fw-semibold mb-1">Expected Date & Time <span className="text-danger">*</span></label>
          <input
            type="datetime-local"
            className="form-control form-control-premium"
            min={todayInputMin()}
            value={form.eta}
            onChange={(e) => setForm(prev => ({ ...prev, eta: e.target.value }))}
          />
        </div>
      </div>

      <div>
        <label className="form-label small fw-semibold mb-1">Remarks / Instructions for Technician</label>
        <textarea
          className="form-control form-control-premium"
          rows={3}
          value={form.remarks}
          onChange={(e) => setForm(prev => ({ ...prev, remarks: e.target.value }))}
        />
      </div>
    </>
  );

  if (embedded) {
    return (
      <form onSubmit={handleSubmit}>
        {error && <div className="alert alert-danger border-0 rounded-3 py-2 px-3 mb-3" role="alert">{error}</div>}
        {fields}
        <button type="submit" className="btn btn-primary w-100 mt-3" disabled={saving}>{saving ? 'Assigning...' : 'Assign technician'}</button>
      </form>
    );
  }

  return createPortal(
    <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}>
      <div className="modal-dialog modal-dialog-centered">
        <form className="modal-content border-0 rounded-4 shadow-lg modal-content-premium" onSubmit={handleSubmit}>
          <div className="modal-header border-bottom p-4">
            <h5 className="modal-title fw-extrabold">Assign Technician – {invoice.invoice_number}</h5>
            <button type="button" className="btn-close" onClick={onClose} disabled={saving}></button>
          </div>
          <div className="modal-body p-4">
            {error && <div className="alert alert-danger border-0 rounded-3 py-2 px-3 mb-3">{error}</div>}

            <div className="mb-3 p-2 px-3 bg-light rounded-3" style={{ fontSize: '0.85rem' }}>
              <div><span className="text-muted">Customer: </span><strong>{invoice.company_name || invoice.client_name}</strong></div>
              <div><span className="text-muted">Service: </span><strong>{invoice.service_items}</strong></div>
            </div>

            {fields}
          </div>
          <div className="modal-footer border-top p-3">
            <button type="button" className="btn btn-outline-secondary rounded-pill px-4" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="submit" className="btn btn-primary rounded-pill px-4 fw-bold" disabled={saving || !form.technician_id}>
              {saving ? 'Assigning...' : 'Assign Technician'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
