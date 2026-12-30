import { useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { Eye, EyeOff } from 'lucide-react';
import { API_URL } from '../config';
import useUnsavedChanges from '../hooks/useUnsavedChanges';
import { validateEmail, validateName, validatePassword } from '../utils/staff';

/** Creates a Technician account. `technicians`: the ones already listed. */
export default function AddTechnicianModal({ technicians, onClose, onAdded }) {
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { guard } = useUnsavedChanges(form);
  const set = (field) => (e) => setForm(prev => ({ ...prev, [field]: e.target.value }));
  const close = () => { if (!saving) guard(onClose); };

  const submit = async (e) => {
    e.preventDefault();
    const problem = validateName(form.name) || validateEmail(form.email, technicians) || validatePassword(form.password);
    setError(problem || '');
    if (problem) return;
    setSaving(true);
    try {
      const name = form.name.trim();
      await axios.post(`${API_URL}/auth/users`, { name, email: form.email.trim(), password: form.password, role: 'Technician' }, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
      });
      onAdded(name);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to add the technician. Please try again.');
      setSaving(false);
    }
  };

  return createPortal(
    <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }} role="dialog" aria-modal="true" aria-labelledby="add-technician-title">
      <div className="modal-dialog modal-dialog-centered">
        <div className="modal-content border-0 rounded-4 shadow modal-content-premium">
          <div className="modal-header border-bottom">
            <h5 id="add-technician-title" className="modal-title fw-extrabold">Add technician</h5>
            <button type="button" className="btn-close" aria-label="Close" onClick={close} />
          </div>
          <form onSubmit={submit} autoComplete="off" noValidate>
            <div className="modal-body">
              {error && <div className="alert alert-danger border-0 rounded-3 p-3 mb-3" role="alert">{error}</div>}
              <div className="mb-3">
                <label htmlFor="technician-name" className="form-label text-muted fw-semibold">Full Name <span className="text-danger">*</span></label>
                <input id="technician-name" type="text" className="form-control form-control-premium" autoComplete="off" autoFocus maxLength={100} value={form.name} onChange={set('name')} placeholder="Jane Doe" />
              </div>
              <div className="mb-3">
                <label htmlFor="technician-email" className="form-label text-muted fw-semibold">Email Address <span className="text-danger">*</span></label>
                <input id="technician-email" type="email" className="form-control form-control-premium" autoComplete="off" maxLength={150} value={form.email} onChange={set('email')} placeholder="technician@company.com" />
              </div>
              <div>
                <label htmlFor="technician-password" className="form-label text-muted fw-semibold">Initial Password <span className="text-danger">*</span></label>
                <div className="position-relative">
                  <input id="technician-password" type={showPassword ? 'text' : 'password'} className="form-control form-control-premium placeholder-light" style={{ paddingRight: '2.5rem' }} autoComplete="new-password" maxLength={64} value={form.password} onChange={set('password')} placeholder="Enter password" />
                  <button type="button" className="btn btn-sm btn-link text-muted position-absolute end-0 top-50 translate-middle-y text-decoration-none" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? 'Hide password' : 'Show password'}>
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                <div className="form-text text-muted" style={{ fontSize: '0.78rem' }}>Minimum 8 characters, with at least one letter and one number. No spaces. The technician signs in with this email and password.</div>
              </div>
            </div>
            <div className="modal-footer border-top">
              <button type="button" className="btn btn-secondary" onClick={close} disabled={saving}>Cancel</button>
              <button type="submit" className="btn-premium px-4" disabled={saving}>
                {saving ? <><span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />Adding...</> : 'Add technician'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>,
    document.body
  );
}
