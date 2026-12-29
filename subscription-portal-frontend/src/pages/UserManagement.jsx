import React, { useState, useEffect } from 'react';
import { roleLabel } from '../utils/roles';
import { 
  UserSquare2, 
  Plus, 
  Key, 
  ShieldCheck, 
  Eye,
  EyeOff,
  UserCheck,
  UserX,
  Lock,
  Edit2
} from 'lucide-react';
import axios from 'axios';
import { useAuth } from '../App';
import ReusableTable from '../components/ReusableTable';
import { API_URL } from '../config';
import { createPortal } from 'react-dom';
import { showAlert } from '../utils/alerts';
import useUnsavedChanges from '../hooks/useUnsavedChanges';
import { validateEmail, validateMobile, validateName, validatePassword } from '../utils/staff';

export default function UserManagement() {
  const { checkPermission, user: loggedUser } = useAuth();

  // Full staff access vs. "invite technicians only" (e.g. Project Coordinator)
  const canInviteAnyRole = checkPermission('users.invite');
  const canInvite = canInviteAnyRole || checkPermission('users.invite_technician');
  const technicianOnly = canInvite && !canInviteAnyRole;
  // Technician-only users never get the full staff view, even if they also hold users.view
  const canViewStaff = checkPermission('users.view') && !technicianOnly;
  const [users, setUsers] = useState([]);
  const [roles, setRoles] = useState({});
  const [loading, setLoading] = useState(true);

  // Modals
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);

  // Edit Form
  const [editUserId, setEditUserId] = useState(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editRole, setEditRole] = useState('');
  const [editMobile, setEditMobile] = useState('');
  const [savedMobile, setSavedMobile] = useState('');
  const [editLoading, setEditLoading] = useState(false);

  // Invite Form
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState('Read Only Viewer');
  const [invitePassword, setInvitePassword] = useState('');
  const [inviteMobile, setInviteMobile] = useState('');
  const [inviteLoading, setInviteLoading] = useState(false);
  const [showInvitePassword, setShowInvitePassword] = useState(false);

  // Validation error shown inside whichever modal is open (only one is open at a time)
  const [formError, setFormError] = useState(null);

  // Password Reset Form
  const [resetUserId, setResetUserId] = useState(null);
  const [resetUserEmail, setResetUserEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [resetLoading, setResetLoading] = useState(false);

  const { guard: guardInviteForm } = useUnsavedChanges([inviteEmail, inviteName, inviteRole, invitePassword, inviteMobile], showInviteModal);
  const { guard: guardPasswordForm } = useUnsavedChanges(newPassword, showPasswordModal);
  const { guard: guardEditForm } = useUnsavedChanges([editName, editEmail, editMobile], showEditModal);

  // Permission Matrix state
  const [selectedRole, setSelectedRole] = useState('Sales Admin');
  const [selectedPermissions, setSelectedPermissions] = useState([]);
  const [updatingPermissions, setUpdatingPermissions] = useState(false);


  const allAvailablePermissionKeys = [
    { key: 'dashboard.view', label: 'View Dashboard Telemetry' },
    { key: 'plans.view', label: 'View Subscription Catalog' },
    { key: 'plans.create', label: 'Create Subscription Plans' },
    { key: 'plans.edit', label: 'Edit & Toggle Plans' },
    { key: 'plans.duplicate', label: 'Duplicate Plans' },
    { key: 'plans.delete', label: 'Delete/Archive Plans' },
    { key: 'devices.view', label: 'View Device Inventory & Assignments' },
    { key: 'devices.create', label: 'Create Device Assignments' },
    { key: 'devices.edit', label: 'Edit Devices & Inventory Items' },
    { key: 'devices.renew', label: 'Renew Device / SIM Subscriptions' },
    { key: 'devices.delete', label: 'Delete Devices & Inventory Items' },
    { key: 'customers.view', label: 'View Customer Profiles & Quotas' },
    { key: 'customers.create', label: 'Create / Onboard New Customers' },
    { key: 'customers.edit', label: 'Edit Customer Fields' },
    { key: 'purchases.view', label: 'View Purchase Logs' },
    { key: 'purchases.create', label: 'Issue New Subscriptions' },
    { key: 'purchases.edit', label: 'Edit Purchase Records' },
    { key: 'purchases.renew', label: 'Renew/Extend Subscriptions' },
    { key: 'purchases.upgrade', label: 'Upgrade/Convert Lifetime' },
    { key: 'purchases.cancel', label: 'Cancel/Suspend Subscriptions' },
    { key: 'addons.view', label: 'View Addon Quotas' },
    { key: 'addons.assign', label: 'Assign Quota Addons' },
    { key: 'users.view', label: 'View Internal Staff Profiles' },
    { key: 'users.invite', label: 'Invite & Modify Staff Users' },
    { key: 'users.invite_technician', label: 'Invite Technician Users Only' },
    { key: 'users.status', label: 'Deactivate / Change User Roles' },
    { key: 'reports.view', label: 'View Analytics Reports' },
    { key: 'reports.export', label: 'Download Sales Excel Reports' },
    { key: 'logs.view', label: 'View Audit Logs' },
    { key: 'notifications.view', label: 'View Notifications' },
    { key: 'notifications.clear', label: 'Clear & Read Notifications' },
    { key: 'invoices.view', label: 'View Invoices' },
    { key: 'invoices.create', label: 'Create Invoices & Proformas' },
    { key: 'invoices.edit', label: 'Edit Invoices' },
    { key: 'invoices.delete', label: 'Cancel / Delete Invoices' },
    { key: 'projects.view', label: 'Manage Installation Projects' },
    { key: 'projects.edit', label: 'Delete Project Proof Files' },
    { key: 'projects.technician', label: 'Technician Dashboard Access' }
  ];

  useEffect(() => {
    fetchUsers();
    // The role permission matrix is only for users with full staff access
    if (canViewStaff) fetchRolesPermissions();
  }, []);

  // Update permissions checkboxes when selected role changes
  useEffect(() => {
    if (roles[selectedRole]) {
      // Expand module wildcards (e.g. "devices.*") into the individual checkboxes they grant,
      // so the matrix shows what the role can really do and unticking actually removes access
      const perms = roles[selectedRole];
      const expanded = perms.includes('*') ? perms : [...new Set(perms.flatMap(perm => {
        if (!perm.endsWith('.*')) return [perm];
        const moduleName = perm.slice(0, -2);
        return allAvailablePermissionKeys.filter(p => p.key.startsWith(`${moduleName}.`)).map(p => p.key);
      }))];
      setSelectedPermissions(expanded);
    } else {
      setSelectedPermissions([]);
    }
  }, [selectedRole, roles]);

  const fetchUsers = async () => {
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/auth/users`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setUsers(res.data);
      setLoading(false);
    } catch (err) {
      console.error(err);
      setLoading(false);
    }
  };

  const fetchRolesPermissions = async () => {
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/auth/roles`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setRoles(res.data);
    } catch (err) {
      console.error(err);
    }
  };

  const ADMIN_ROLE = 'Project Coordinator'; // shown as Admin; technicians call them, so they have a mobile number
  const INVITABLE_ROLES = ['Sales Admin', 'Sales Executive', 'Support Team', 'Technician', 'Project Coordinator', 'Developer', 'Read Only Viewer'];

  const validateInviteForm = () => {
    return validateEmail(inviteEmail, users)
      || validateName(inviteName)
      || (technicianOnly && inviteRole !== 'Technician' ? 'You can only invite users with the Technician role.' : null)
      || (!INVITABLE_ROLES.includes(inviteRole) ? 'Please select a valid portal role.' : null)
      || (inviteRole === ADMIN_ROLE ? validateMobile(inviteMobile) : null)
      || validatePassword(invitePassword);
  };

  const openInviteModal = () => {
    setInviteEmail('');
    setInviteName('');
    setInviteRole(technicianOnly ? 'Technician' : 'Read Only Viewer');
    setInvitePassword('');
    setInviteMobile('');
    setShowInvitePassword(false);
    setFormError(null);
    setShowInviteModal(true);
  };

  const closeInviteModal = () => {
    setShowInviteModal(false);
    setFormError(null);
  };

  const handleInviteSubmit = async (e) => {
    e.preventDefault();
    setFormError(null);

    const validationError = validateInviteForm();
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setInviteLoading(true);
    try {
      const token = localStorage.getItem('portal_token');
      await axios.post(`${API_URL}/auth/users`, {
        email: inviteEmail.trim(),
        name: inviteName.trim(),
        role: inviteRole,
        password: invitePassword,
        ...(inviteRole === ADMIN_ROLE && inviteMobile.trim() ? { mobile_number: inviteMobile.trim() } : {})
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      closeInviteModal();
      setInviteEmail('');
      setInviteName('');
      setInvitePassword('');
      fetchUsers();
    } catch (err) {
      setFormError(err.response?.data?.message || 'Failed to invite user');
    } finally {
      setInviteLoading(false);
    }
  };

  const handleToggleStatus = async (id, currentStatus) => {
    if (id === loggedUser.id) {
      showAlert('You cannot deactivate your own account.');
      return;
    }
    try {
      const token = localStorage.getItem('portal_token');
      await axios.put(`${API_URL}/auth/users/${id}/status`, {
        is_active: !currentStatus
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      fetchUsers();
    } catch (err) {
      showAlert(err.response?.data?.message || 'Failed to change status');
    }
  };

  const handleRoleChange = async (id, newRole) => {
    if (id === loggedUser.id) {
      showAlert('You cannot change your own role.');
      return;
    }
    try {
      const token = localStorage.getItem('portal_token');
      await axios.put(`${API_URL}/auth/users/${id}/role`, {
        role: newRole
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      fetchUsers();
    } catch (err) {
      showAlert(err.response?.data?.message || 'Failed to update user role');
    }
  };

  const openPasswordReset = (userItem) => {
    setResetUserId(userItem.id);
    setResetUserEmail(userItem.email);
    setNewPassword('');
    setFormError(null);
    setShowPasswordModal(true);
  };

  const handlePasswordResetSubmit = async (e) => {
    e.preventDefault();
    setFormError(null);

    const validationError = validatePassword(newPassword);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setResetLoading(true);
    try {
      const token = localStorage.getItem('portal_token');
      await axios.post(`${API_URL}/auth/users/${resetUserId}/reset-password`, {
        password: newPassword
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setShowPasswordModal(false);
      showAlert('Password reset completed successfully.', 'success');
    } catch (err) {
      setFormError(err.response?.data?.message || 'Password reset failed');
    } finally {
      setResetLoading(false);
    }
  };

  const openEditModal = (userItem) => {
    setEditUserId(userItem.id);
    setEditName(userItem.name);
    setEditEmail(userItem.email);
    setEditRole(userItem.role);
    setEditMobile(userItem.mobile_number || '');
    setSavedMobile(userItem.mobile_number || '');
    setFormError(null);
    setShowEditModal(true);
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    setFormError(null);

    const validationError = validateEmail(editEmail, users.filter(u => u.id !== editUserId)) || validateName(editName)
      || (editRole === ADMIN_ROLE ? validateMobile(editMobile) : null);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setEditLoading(true);
    try {
      const token = localStorage.getItem('portal_token');
      await axios.put(`${API_URL}/auth/users/${editUserId}`, {
        name: editName.trim(),
        email: editEmail.trim(),
        ...(editRole === ADMIN_ROLE && editMobile.trim() !== savedMobile ? { mobile_number: editMobile.trim() } : {})
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setShowEditModal(false);
      fetchUsers();
    } catch (err) {
      setFormError(err.response?.data?.message || 'Failed to update user');
    } finally {
      setEditLoading(false);
    }
  };

  const handlePermissionCheckboxChange = (permissionKey, checked) => {
    if (checked) {
      setSelectedPermissions(prev => [...prev, permissionKey]);
    } else {
      setSelectedPermissions(prev => prev.filter(k => k !== permissionKey));
    }
  };

  const handleSavePermissions = async () => {
    setUpdatingPermissions(true);
    try {
      const token = localStorage.getItem('portal_token');
      await axios.put(`${API_URL}/auth/roles/permissions`, {
        role: selectedRole,
        permissions: selectedPermissions
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      showAlert(`Permissions configured for ${selectedRole} successfully.`, 'success');
      fetchRolesPermissions();
    } catch (err) {
      showAlert('Failed to save permissions configuration.');
    } finally {
      setUpdatingPermissions(false);
    }
  };

  const headers = ['Full Name', 'Email Address', 'Role Assign', 'Activation Status'];
  
  const columns = [
    (row) => (
      <span className="fw-medium text-break" style={{ wordBreak: 'break-word' }}>
        {row.name}
      </span>
    ),
    (row) => (
      <span className="text-break" style={{ wordBreak: 'break-all', fontSize: '0.88rem' }}>
        {row.email}
      </span>
    ),
    (row) => (
      <div className="role-assign-wrapper">
        <select 
          className="form-select form-select-sm form-control-premium role-assign-select"
          value={row.role}
          onChange={(e) => handleRoleChange(row.id, e.target.value)}
          disabled={row.id === loggedUser.id || !checkPermission('users.status')}
          style={{ 
            paddingTop: '0.45rem',
            paddingBottom: '0.45rem',
            paddingLeft: '0.85rem',
            fontSize: '0.85rem',
            lineHeight: 1.4,
            cursor: row.id === loggedUser.id || !checkPermission('users.status') ? 'not-allowed' : 'pointer'
          }}
        >
          <option value="Super Admin">Super Admin</option>
          <option value="Sales Admin">Sales Admin</option>
          <option value="Sales Executive">Sales Executive</option>
          <option value="Support Team">Support Team</option>
          <option value="Technician">Technician</option>
          <option value="Project Coordinator">{roleLabel('Project Coordinator')}</option>
          <option value="Developer">Developer</option>
          <option value="Read Only Viewer">Read Only Viewer</option>
        </select>
      </div>
    ),
    (row) => {
      const isSelf = row.id === loggedUser.id;
      return (
        <div className="d-flex align-items-center">
          <button
            className={`btn btn-sm py-1.5 px-3 d-inline-flex align-items-center gap-1 rounded-3 ${row.is_active ? 'btn-outline-success' : 'btn-outline-danger'}`}
            onClick={() => handleToggleStatus(row.id, !!row.is_active)}
            disabled={isSelf || !checkPermission('users.status')}
            style={{ fontSize: '0.78rem', whiteSpace: 'nowrap' }}
          >
            {row.is_active ? <UserCheck size={14} /> : <UserX size={14} />}
            <span>{row.is_active ? 'Active' : 'Inactive'}</span>
          </button>
        </div>
      );
    }
  ];

  return (
    <div className="py-2">
      <div className="d-flex justify-content-between align-items-center mb-4">
        <div>
          <h2 className="fw-extrabold" style={{ letterSpacing: '-0.8px' }}>
            {canViewStaff ? 'Staff & Permissions Management' : 'Technician Users'}
          </h2>
          <p className="text-muted" style={{ fontSize: '0.9rem' }}>
            {canViewStaff
              ? 'Invite internal sales/support users, manage access levels, reset credentials, and audit user permissions.'
              : 'Invite technicians to the portal and see the technician accounts.'}
          </p>
        </div>
        {canInvite && (
          <button className="btn btn-premium d-flex align-items-center gap-2" onClick={openInviteModal}>
            <Plus size={18} />
            <span>{technicianOnly ? 'Invite Technician' : 'Invite Portal User'}</span>
          </button>
        )}
      </div>

      <div className="row g-4">
        {/* Users list */}
        <div className={`col-12 ${canViewStaff ? 'col-xl-8' : ''} mb-4`}>
          <ReusableTable 
            headers={headers}
            data={users}
            loading={loading}
            columns={columns}
            actions={(row) => (
              // Full staff managers act on anyone; technician-only managers (Project Coordinator) on Technician accounts
              (checkPermission('users.status') || (technicianOnly && row.role === 'Technician')) && (
                <div className="d-flex align-items-center gap-2">
                  <button 
                    className="btn btn-sm btn-outline-secondary p-2 rounded-3 hover-lift d-flex align-items-center justify-content-center"
                    style={{ width: '36px', height: '36px', borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}
                    onClick={() => openEditModal(row)}
                    title="Edit User"
                  >
                    <Edit2 size={14} />
                  </button>
                  <button 
                    className="btn btn-sm btn-outline-secondary p-2 rounded-3 hover-lift d-flex align-items-center justify-content-center"
                    style={{ width: '36px', height: '36px', borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}
                    onClick={() => openPasswordReset(row)}
                    title="Reset Password"
                  >
                    <Lock size={14} />
                  </button>
                </div>
              )
            )}
          />
        </div>

        {/* Roles & Permissions Matrix (full staff access only) */}
        {canViewStaff && (
        <div className="col-12 col-xl-4 mb-4">
          <div className="glass-card">
            <h5 className="fw-bold mb-3 d-flex align-items-center gap-2">
              <ShieldCheck size={20} className="text-primary" />
              <span>Role Permissions Configurator</span>
            </h5>
            
            <div className="mb-4">
              <label className="form-label text-muted fw-semibold">Select Role to Configure</label>
              <select 
                className="form-select form-control-premium"
                value={selectedRole}
                onChange={(e) => setSelectedRole(e.target.value)}
              >
                <option value="Sales Admin">Sales Admin</option>
                <option value="Sales Executive">Sales Executive</option>
                <option value="Support Team">Support Team</option>
                <option value="Technician">Technician</option>
                <option value="Project Coordinator">{roleLabel('Project Coordinator')}</option>
                <option value="Developer">Developer</option>
                <option value="Read Only Viewer">Read Only Viewer</option>
              </select>
            </div>

            {selectedRole === 'Super Admin' ? (
              <div className="alert alert-info border-0 rounded-3" style={{ fontSize: '0.85rem' }}>
                Super Admin has absolute root privileges (wildcard permissions). Changes are restricted.
              </div>
            ) : (
              <div>
                <h6 className="fw-bold mb-3">Permission Scopes Matrix:</h6>
                <div 
                  className="border rounded-3 p-3 mb-4 bg-tertiary"
                  style={{ maxHeight: '300px', overflowY: 'auto', borderColor: 'var(--border-color)' }}
                >
                  {allAvailablePermissionKeys.map((p) => {
                    const isChecked = selectedPermissions.includes(p.key) || selectedPermissions.includes('*');
                    return (
                      <div key={p.key} className="form-check mb-2">
                        <input 
                          className="form-check-input" 
                          type="checkbox" 
                          id={`permCheck_${p.key}`}
                          checked={isChecked}
                          disabled={selectedPermissions.includes('*') || !checkPermission('users.invite')}
                          onChange={(e) => handlePermissionCheckboxChange(p.key, e.target.checked)}
                        />
                        <label className="form-check-label text-muted" htmlFor={`permCheck_${p.key}`} style={{ fontSize: '0.85rem' }}>
                          {p.label} <code className="ms-1" style={{ fontSize: '0.75rem' }}>({p.key})</code>
                        </label>
                      </div>
                    );
                  })}
                </div>

                {checkPermission('users.invite') && (
                  <button 
                    className="w-100 btn-premium py-2 d-flex align-items-center justify-content-center gap-2"
                    onClick={handleSavePermissions}
                    disabled={updatingPermissions}
                  >
                    {updatingPermissions ? <><span className="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>Saving Permissions...</> : 'Save Permissions Matrix'}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
        )}
      </div>

      {/* Modal - Invite User */}
      {showInviteModal && createPortal(
        <div 
          className="modal fade show d-block" 
          style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content border-0 rounded-4 shadow modal-content-premium">
              <div className="modal-header border-bottom">
                <h5 className="modal-title fw-extrabold">{technicianOnly ? 'Invite Technician' : 'Invite Portal User'}</h5>
                <button type="button" className="btn-close" onClick={() => guardInviteForm(closeInviteModal)}></button>
              </div>
              <form onSubmit={handleInviteSubmit} autoComplete="off" noValidate>
                <div className="modal-body">
                  {formError && (
                    <div className="alert alert-danger border-0 rounded-3 p-3 mb-3">{formError}</div>
                  )}
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Email Address <span className="text-danger">*</span></label>
                    <input
                      type="email"
                      className="form-control form-control-premium"
                      value={inviteEmail}
                      autoComplete="off"
                      maxLength={150}
                      onChange={(e) => setInviteEmail(e.target.value)}
                      required
                      placeholder="user@logistics.com"
                    />
                  </div>

                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Full Name <span className="text-danger">*</span></label>
                    <input
                      type="text"
                      className="form-control form-control-premium"
                      value={inviteName}
                      autoComplete="off"
                      maxLength={100}
                      onChange={(e) => setInviteName(e.target.value)}
                      required
                      placeholder="Jane Doe"
                    />
                  </div>

                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Portal Role <span className="text-danger">*</span></label>
                    <select 
                      className="form-select form-control-premium"
                      value={inviteRole}
                      onChange={(e) => setInviteRole(e.target.value)}
                      disabled={technicianOnly}
                      required
                    >
                      {(technicianOnly ? ['Technician'] : INVITABLE_ROLES).map(r => (
                        <option key={r} value={r}>{roleLabel(r)}</option>
                      ))}
                    </select>
                    {technicianOnly && (
                      <div className="form-text text-muted" style={{ fontSize: '0.78rem' }}>
                        You can invite users with the Technician role only.
                      </div>
                    )}
                  </div>

                  {inviteRole === ADMIN_ROLE && (
                    <div className="mb-3">
                      <label htmlFor="invite-mobile" className="form-label text-muted fw-semibold">Mobile Number</label>
                      <input
                        id="invite-mobile"
                        type="tel"
                        className="form-control form-control-premium"
                        value={inviteMobile}
                        autoComplete="off"
                        maxLength={14}
                        onChange={(e) => setInviteMobile(e.target.value)}
                        placeholder="9876543210"
                      />
                      <div className="form-text text-muted" style={{ fontSize: '0.78rem' }}>
                        The admin's technicians call this number with "Call us".
                      </div>
                    </div>
                  )}

                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Initial Password <span className="text-danger">*</span></label>
                    <div className="position-relative">
                      <input
                        type={showInvitePassword ? 'text' : 'password'}
                        className="form-control form-control-premium placeholder-light"
                        style={{ paddingRight: '2.5rem' }}
                        value={invitePassword}
                        autoComplete="new-password"
                        maxLength={64}
                        onChange={(e) => setInvitePassword(e.target.value)}
                        required
                        placeholder="Enter password"
                      />
                      <button
                        type="button"
                        className="btn btn-sm btn-link text-muted position-absolute end-0 top-50 translate-middle-y text-decoration-none"
                        onClick={() => setShowInvitePassword(!showInvitePassword)}
                        title={showInvitePassword ? 'Hide password' : 'Show password'}
                      >
                        {showInvitePassword ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                    <div className="form-text text-muted" style={{ fontSize: '0.78rem' }}>
                      Minimum 8 characters, with at least one letter and one number. No spaces.
                    </div>
                  </div>
                </div>
                <div className="modal-footer border-top">
                  <button type="button" className="btn btn-secondary" onClick={() => guardInviteForm(closeInviteModal)} disabled={inviteLoading}>Cancel</button>
                  <button type="submit" className="btn-premium px-4" disabled={inviteLoading}>
                    {inviteLoading ? <><span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Creating...</> : 'Create Account'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Modal - Password Reset */}
      {showPasswordModal && createPortal(
        <div 
          className="modal fade show d-block" 
          style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered modal-sm">
            <div className="modal-content border-0 rounded-4 shadow modal-content-premium">
              <div className="modal-header border-bottom">
                <h5 className="modal-title fw-extrabold text-danger">Reset Password</h5>
                <button type="button" className="btn-close" onClick={() => guardPasswordForm(() => setShowPasswordModal(false))}></button>
              </div>
              <form onSubmit={handlePasswordResetSubmit} autoComplete="off" noValidate>
                <div className="modal-body">
                  {formError && (
                    <div className="alert alert-danger border-0 rounded-3 p-2 mb-3" style={{ fontSize: '0.85rem' }}>{formError}</div>
                  )}
                  <p className="text-muted mb-3" style={{ fontSize: '0.85rem' }}>
                    Resetting password for: <br /><strong>{resetUserEmail}</strong>
                  </p>
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">New Password</label>
                    <input 
                      type="password" 
                      className="form-control form-control-premium"
                      value={newPassword}
                      autoComplete="new-password"
                      maxLength={64}
                      onChange={(e) => setNewPassword(e.target.value)}
                      required
                      placeholder="Enter new password"
                    />
                    <div className="form-text text-muted" style={{ fontSize: '0.75rem' }}>
                      Minimum 8 characters, with a letter and a number. No spaces.
                    </div>
                  </div>
                </div>
                <div className="modal-footer border-top">
                  <button type="button" className="btn btn-secondary" onClick={() => guardPasswordForm(() => setShowPasswordModal(false))} disabled={resetLoading}>Cancel</button>
                  <button type="submit" className="btn-premium-danger px-4" disabled={resetLoading}>
                    {resetLoading ? <><span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Resetting...</> : 'Reset Credentials'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Modal - Edit User */}
      {showEditModal && createPortal(
        <div 
          className="modal fade show d-block" 
          style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content border-0 rounded-4 shadow modal-content-premium">
              <div className="modal-header border-bottom p-4">
                <h5 className="modal-title fw-extrabold text-primary">Edit Portal User</h5>
                <button type="button" className="btn-close" onClick={() => guardEditForm(() => setShowEditModal(false))}></button>
              </div>
              <form onSubmit={handleEditSubmit} autoComplete="off" noValidate>
                <div className="modal-body p-4">
                  {formError && (
                    <div className="alert alert-danger border-0 rounded-3 p-3 mb-3">{formError}</div>
                  )}
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Email Address <span className="text-danger">*</span></label>
                    <input 
                      type="email" 
                      className="form-control form-control-premium"
                      value={editEmail}
                      autoComplete="off"
                      maxLength={150}
                      onChange={(e) => setEditEmail(e.target.value)}
                      required
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Full Name <span className="text-danger">*</span></label>
                    <input 
                      type="text" 
                      className="form-control form-control-premium"
                      value={editName}
                      autoComplete="off"
                      maxLength={100}
                      onChange={(e) => setEditName(e.target.value)}
                      required
                    />
                  </div>
                  {editRole === ADMIN_ROLE && (
                    <div className="mb-3">
                      <label htmlFor="edit-mobile" className="form-label text-muted fw-semibold">Mobile Number</label>
                      <input
                        id="edit-mobile"
                        type="tel"
                        className="form-control form-control-premium"
                        value={editMobile}
                        autoComplete="off"
                        maxLength={14}
                        onChange={(e) => setEditMobile(e.target.value)}
                        placeholder="9876543210"
                      />
                      <div className="form-text text-muted" style={{ fontSize: '0.78rem' }}>
                        The admin's technicians call this number with "Call us".
                      </div>
                    </div>
                  )}
                </div>
                <div className="modal-footer border-top p-4">
                  <button type="button" className="btn btn-secondary px-4 py-2" onClick={() => guardEditForm(() => setShowEditModal(false))} disabled={editLoading}>Cancel</button>
                  <button type="submit" className="btn btn-primary px-4 py-2 d-flex align-items-center gap-2 fw-bold" disabled={editLoading}>
                    {editLoading ? <><span className="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span> Saving...</> : 'Save Changes'}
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
