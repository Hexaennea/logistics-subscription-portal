import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { Dropdown } from 'react-bootstrap';
import { Ban, CalendarDays, CircleCheck, Eye, EyeOff, History, KeyRound, Mail, MoreVertical, Pencil, Phone } from 'lucide-react';
import { API_URL } from '../config';
import { useAuth } from '../App';
import useUnsavedChanges from '../hooks/useUnsavedChanges';
import { joinedDate } from '../pages/technician/jobHelpers';
import { showAlert, showConfirm, showToast } from '../utils/alerts';
import { validateEmail, validateMobile, validateName, validatePassword } from '../utils/staff';
import { openTickets } from '../utils/technicians';
import StaffAvatar from './StaffAvatar';

const options = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });

function StaffModal({ title, onClose, children }) {
  return createPortal(
    <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }} role="dialog" aria-modal="true" aria-labelledby="staff-modal-title">
      <div className="modal-dialog modal-dialog-centered">
        <div className="modal-content border-0 rounded-4 shadow modal-content-premium">
          <div className="modal-header border-bottom">
            <h5 id="staff-modal-title" className="modal-title fw-extrabold">{title}</h5>
            <button type="button" className="btn-close" aria-label="Close" onClick={onClose} />
          </div>
          {children}
        </div>
      </div>
    </div>,
    document.body
  );
}

/** A dialog with a form. check(form): the problem or null; save(form): sends it, its error is shown in the dialog. */
function StaffForm({ title, start, check, save, submit, onClose, children }) {
  const [form, setForm] = useState(start);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { guard } = useUnsavedChanges(form);
  const close = () => { if (!saving) guard(onClose); };

  const send = async (e) => {
    e.preventDefault();
    const problem = check(form);
    setError(problem || '');
    if (problem) return;
    setSaving(true);
    try {
      await save(form);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to save the changes. Please try again.');
      setSaving(false);
    }
  };

  return (
    <StaffModal title={title} onClose={close}>
      <form onSubmit={send} autoComplete="off" noValidate>
        <div className="modal-body">
          {error && <div className="alert alert-danger border-0 rounded-3 p-3 mb-3" role="alert">{error}</div>}
          {children((field) => ({ value: form[field], onChange: e => setForm(prev => ({ ...prev, [field]: e.target.value })) }))}
        </div>
        <div className="modal-footer border-top">
          <button type="button" className="btn btn-secondary" onClick={close} disabled={saving}>Cancel</button>
          <button type="submit" className="btn-premium px-4" disabled={saving}>
            {saving ? <><span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />Saving...</> : submit}
          </button>
        </div>
      </form>
    </StaffModal>
  );
}

function EditStaff({ person, staff, onClose, onSaved }) {
  const save = async (form) => {
    const saved = { name: form.name.trim(), email: form.email.trim() };
    const mobile = form.mobile.trim().replace(/^\+91[\s-]?/, '');
    if (mobile !== (person.mobile_number || '')) saved.mobile_number = mobile;
    await axios.put(`${API_URL}/auth/users/${person.id}`, saved, options());
    onSaved(saved);
  };
  return (
    <StaffForm title="Edit Staff" submit="Save Changes" onClose={onClose} save={save}
      start={{ name: person.name || '', email: person.email || '', mobile: person.mobile_number || '' }}
      check={form => validateName(form.name) || validateEmail(form.email, staff.filter(s => s.id !== person.id)) || validateMobile(form.mobile)}>
      {field => (
        <>
          <div className="mb-3">
            <label htmlFor="staff-name" className="form-label text-muted fw-semibold">Full Name <span className="text-danger">*</span></label>
            <input id="staff-name" type="text" className="form-control form-control-premium" autoFocus maxLength={100} {...field('name')} />
          </div>
          <div className="mb-3">
            <label htmlFor="staff-email" className="form-label text-muted fw-semibold">Email Address <span className="text-danger">*</span></label>
            <input id="staff-email" type="email" className="form-control form-control-premium" maxLength={150} {...field('email')} />
            <div className="form-text text-muted" style={{ fontSize: '0.78rem' }}>They sign in with this email.</div>
          </div>
          <div>
            <label htmlFor="staff-mobile" className="form-label text-muted fw-semibold">Mobile Number</label>
            <input id="staff-mobile" type="tel" className="form-control form-control-premium" maxLength={14} placeholder="9876543210" {...field('mobile')} />
          </div>
        </>
      )}
    </StaffForm>
  );
}

function ResetPassword({ person, onClose }) {
  const [visible, setVisible] = useState(false);
  const save = async (form) => {
    await axios.post(`${API_URL}/auth/users/${person.id}/reset-password`, { password: form.password }, options());
    onClose();
    showToast('Password reset', `${person.name} can sign in with the new password`, 'success');
  };
  return (
    <StaffForm title="Reset Password" submit="Reset Password" onClose={onClose} save={save} start={{ password: '' }} check={form => validatePassword(form.password)}>
      {field => (
        <>
          <p className="text-muted">Set a new password for <strong>{person.name}</strong>. They are not told by email, so give it to them yourself.</p>
          <label htmlFor="staff-password" className="form-label text-muted fw-semibold">New Password <span className="text-danger">*</span></label>
          <div className="position-relative">
            <input id="staff-password" type={visible ? 'text' : 'password'} className="form-control form-control-premium" style={{ paddingRight: '2.5rem' }} autoComplete="new-password" autoFocus maxLength={64} {...field('password')} />
            <button type="button" className="btn btn-sm btn-link text-muted position-absolute end-0 top-50 translate-middle-y" onClick={() => setVisible(!visible)} aria-label={visible ? 'Hide password' : 'Show password'}>
              {visible ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
          <div className="form-text text-muted" style={{ fontSize: '0.78rem' }}>Minimum 8 characters, with at least one letter and one number. No spaces.</div>
        </>
      )}
    </StaffForm>
  );
}

function StaffProfile({ person, columns, onClose }) {
  return (
    <StaffModal title="Staff Profile" onClose={onClose}>
      <div className="modal-body staff-profile">
        <div className="staff-profile-head">
          <StaffAvatar user={person} />
          <div><h3>{person.name}</h3><span className="staff-role">{person.role}</span></div>
          <span className={`tech-status ${person.is_active ? 'success' : ''}`}>{person.is_active ? 'Active' : 'Inactive'}</span>
        </div>
        <dl className="tech-rows">
          <div><dt><Mail size={17} /> Email</dt><dd>{person.email}</dd></div>
          <div><dt><Phone size={17} /> Phone</dt><dd>{person.mobile_number || '—'}</dd></div>
          <div><dt><CalendarDays size={17} /> Joined On</dt><dd>{joinedDate(person.created_at)}</dd></div>
        </dl>
        <dl className="staff-numbers">
          {columns.map(c => <div key={c.key}><dt>{c.label}</dt><dd>{c.format ? c.format(person[c.key]) : person[c.key]}</dd></div>)}
        </dl>
      </div>
    </StaffModal>
  );
}

/** Three-dots menu of one row in the STAFF tables. onChanged(id, changes): put the saved changes in the list. */
export default function StaffActions({ person, staff, columns, onChanged }) {
  const { user, checkPermission } = useAuth();
  // An Admin manages technician accounts only, as on the server
  const ownTechnician = person.role === 'Technician' && checkPermission('users.invite_technician');
  const canEdit = ownTechnician || checkPermission('users.invite');
  const canControl = ownTechnician || checkPermission('users.status');
  const navigate = useNavigate();
  const [dialog, setDialog] = useState(null); // profile, edit or password
  const [busy, setBusy] = useState(false);
  const close = () => setDialog(null);

  const toggleActive = async () => {
    const active = !person.is_active;
    const open = openTickets(person) || 0; // sales staff have no tickets
    const { isConfirmed } = await showConfirm(active
      ? `${person.name} will be able to sign in again.`
      : `${person.name} will not be able to sign in.${open ? ` They still have ${open} open ticket${open === 1 ? '' : 's'}${user?.role === 'Admin' ? ' from you' : ''}.` : ''}`);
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

  const items = [
    { label: 'View Profile', icon: Eye, run: () => setDialog('profile') },
    canEdit && { label: 'Edit Staff', icon: Pencil, run: () => setDialog('edit') },
    canControl && { label: 'Reset Password', icon: KeyRound, run: () => setDialog('password') },
    checkPermission('logs.view') && { label: 'View Activity', icon: History, run: () => navigate(`/logs?user=${encodeURIComponent(person.id)}`, { state: { name: person.name } }) },
    canControl && (person.is_active
      ? { label: 'Deactivate Staff', icon: Ban, tone: 'is-danger', run: toggleActive }
      : { label: 'Activate Staff', icon: CircleCheck, tone: 'is-success', run: toggleActive })
  ].filter(Boolean);

  return (
    <>
      <Dropdown align="end">
        <Dropdown.Toggle as="button" type="button" bsPrefix="staff-dots" disabled={busy} aria-label={`Actions for ${person.name}`}><MoreVertical size={17} /></Dropdown.Toggle>
        {createPortal( // outside the table, which would cut it off
          <Dropdown.Menu className="staff-actions">
            {items.map(({ label, icon: Icon, tone, run }) => <Dropdown.Item key={label} as="button" type="button" className={tone} onClick={run}><Icon size={17} /> {label}</Dropdown.Item>)}
          </Dropdown.Menu>,
          document.body
        )}
      </Dropdown>
      {dialog === 'profile' && <StaffProfile person={person} columns={columns} onClose={close} />}
      {dialog === 'edit' && <EditStaff person={person} staff={staff} onClose={close} onSaved={(saved) => { close(); onChanged(person.id, saved); showToast('Changes saved', saved.name, 'success'); }} />}
      {dialog === 'password' && <ResetPassword person={person} onClose={close} />}
    </>
  );
}
