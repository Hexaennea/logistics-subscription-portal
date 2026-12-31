import { useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { Dropdown } from 'react-bootstrap';
import { Edit2, MoreVertical, UserCheck, UserX } from 'lucide-react';
import { API_URL } from '../config';
import { useAuth } from '../App';
import useUnsavedChanges from '../hooks/useUnsavedChanges';
import { showAlert, showConfirm, showToast } from '../utils/alerts';
import { validateEmail, validateMobile, validateName } from '../utils/staff';
import { openTickets } from '../utils/technicians';

const options = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });
const itemClass = 'btn btn-sm text-start hover-bg-fade d-flex align-items-center gap-2 border-0 bg-transparent px-3 py-2 fw-semibold';

function EditStaffModal({ person, staff, onClose, onSaved }) {
  const [form, setForm] = useState({ name: person.name || '', email: person.email || '', mobile: person.mobile_number || '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { guard } = useUnsavedChanges(form);
  const set = (field) => (e) => setForm(prev => ({ ...prev, [field]: e.target.value }));
  const close = () => { if (!saving) guard(onClose); };

  const submit = async (e) => {
    e.preventDefault();
    const problem = validateName(form.name) || validateEmail(form.email, staff.filter(s => s.id !== person.id)) || validateMobile(form.mobile);
    setError(problem || '');
    if (problem) return;
    setSaving(true);
    try {
      const saved = { name: form.name.trim(), email: form.email.trim() };
      const mobile = form.mobile.trim().replace(/^\+91[\s-]?/, '');
      if (mobile !== (person.mobile_number || '')) saved.mobile_number = mobile;
      await axios.put(`${API_URL}/auth/users/${person.id}`, saved, options());
      onSaved(saved);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to save the changes. Please try again.');
      setSaving(false);
    }
  };

  return createPortal(
    <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }} role="dialog" aria-modal="true" aria-labelledby="edit-staff-title">
      <div className="modal-dialog modal-dialog-centered">
        <div className="modal-content border-0 rounded-4 shadow modal-content-premium">
          <div className="modal-header border-bottom">
            <h5 id="edit-staff-title" className="modal-title fw-extrabold">Edit {person.role}</h5>
            <button type="button" className="btn-close" aria-label="Close" onClick={close} />
          </div>
          <form onSubmit={submit} autoComplete="off" noValidate>
            <div className="modal-body">
              {error && <div className="alert alert-danger border-0 rounded-3 p-3 mb-3" role="alert">{error}</div>}
              <div className="mb-3">
                <label htmlFor="staff-name" className="form-label text-muted fw-semibold">Full Name <span className="text-danger">*</span></label>
                <input id="staff-name" type="text" className="form-control form-control-premium" autoFocus maxLength={100} value={form.name} onChange={set('name')} />
              </div>
              <div className="mb-3">
                <label htmlFor="staff-email" className="form-label text-muted fw-semibold">Email Address <span className="text-danger">*</span></label>
                <input id="staff-email" type="email" className="form-control form-control-premium" maxLength={150} value={form.email} onChange={set('email')} />
                <div className="form-text text-muted" style={{ fontSize: '0.78rem' }}>They sign in with this email.</div>
              </div>
              <div>
                <label htmlFor="staff-mobile" className="form-label text-muted fw-semibold">Mobile Number</label>
                <input id="staff-mobile" type="tel" className="form-control form-control-premium" maxLength={14} value={form.mobile} onChange={set('mobile')} placeholder="9876543210" />
              </div>
            </div>
            <div className="modal-footer border-top">
              <button type="button" className="btn btn-secondary" onClick={close} disabled={saving}>Cancel</button>
              <button type="submit" className="btn-premium px-4" disabled={saving}>
                {saving ? <><span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />Saving...</> : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>,
    document.body
  );
}

/** Three-dots menu of one row in the STAFF tables. onChanged(id, changes): put the saved changes in the list. */
export default function StaffActions({ person, staff, onChanged }) {
  const { checkPermission } = useAuth();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);

  const toggleActive = async () => {
    const active = !person.is_active;
    const open = openTickets(person) || 0; // sales staff have no tickets
    const { isConfirmed } = await showConfirm(active
      ? `${person.name} will be able to sign in again.`
      : `${person.name} will not be able to sign in.${open ? ` They still have ${open} open ticket${open === 1 ? '' : 's'}.` : ''}`);
    if (!isConfirmed) return;
    setBusy(true);
    try {
      await axios.put(`${API_URL}/auth/users/${person.id}/status`, { is_active: active }, options());
      onChanged(person.id, { is_active: active ? 1 : 0 });
      showToast(active ? 'Activated' : 'Deactivated', person.name, 'success');
    } catch (err) {
      showAlert(err.response?.data?.message || 'Failed to change the status');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dropdown align="end">
        <Dropdown.Toggle as="button" type="button" bsPrefix="staff-actions" disabled={busy} aria-label={`Actions for ${person.name}`}
          className="btn btn-sm btn-action-icon p-2 rounded-3 d-inline-flex align-items-center justify-content-center"
          style={{ width: 32, height: 32, border: '1px solid var(--border-color)', color: 'var(--text-secondary)' }}>
          <MoreVertical size={16} />
        </Dropdown.Toggle>
        {createPortal( // outside the table, which would cut it off
          <Dropdown.Menu className="p-1 shadow-lg" style={{ zIndex: 1040, minWidth: 170, backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 12 }}>
            {checkPermission('users.invite') && (
              <Dropdown.Item as="button" type="button" className={`${itemClass} text-primary`} onClick={() => setEditing(true)}><Edit2 size={14} /> Edit</Dropdown.Item>
            )}
            {checkPermission('users.status') && (
              <Dropdown.Item as="button" type="button" className={`${itemClass} ${person.is_active ? 'text-warning' : 'text-success'}`} onClick={toggleActive}>
                {person.is_active ? <><UserX size={14} /> Deactivate</> : <><UserCheck size={14} /> Activate</>}
              </Dropdown.Item>
            )}
          </Dropdown.Menu>,
          document.body
        )}
      </Dropdown>
      {editing && (
        <EditStaffModal person={person} staff={staff} onClose={() => setEditing(false)}
          onSaved={(saved) => { setEditing(false); onChanged(person.id, saved); showToast('Changes saved', saved.name, 'success'); }} />
      )}
    </>
  );
}
