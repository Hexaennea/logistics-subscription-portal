import React, { useState, useEffect, useRef } from 'react';
import {
  Users,
  Plus,
  UserCheck,
  UserX,
  MoreVertical,
  Trash2,
  Edit2,
  Search,
  Filter,
  Eye,
  EyeOff,
  Smartphone
} from 'lucide-react';
import axios from 'axios';
import Select from '../components/AppSelect';
import { useAuth } from '../App';
import ReusableTable from '../components/ReusableTable';
import { API_URL } from '../config';
import { showAlert, showToast } from '../utils/alerts';
import { isLoginEmailTaken } from '../utils/validation';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import useUnsavedChanges from '../hooks/useUnsavedChanges';
import '../tickets.css';

const ActionMenu = ({ row, handleToggleStatus, handleDelete, openEditModal, checkPermission }) => {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0 });
  const buttonRef = useRef(null);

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
            {checkPermission('devices.edit') && (
              <button
                className="btn btn-sm text-start hover-bg-fade d-flex align-items-center gap-2 border-0 bg-transparent text-primary px-3 py-2 fw-semibold"
                onClick={() => { setOpen(false); openEditModal(row); }}
              >
                <Edit2 size={14} /> Edit User
              </button>
            )}
            {checkPermission('devices.edit') && (
              <button
                className={`btn btn-sm text-start hover-bg-fade d-flex align-items-center gap-2 border-0 bg-transparent px-3 py-2 fw-semibold ${row.is_active ? 'text-warning' : 'text-success'}`}
                onClick={() => { setOpen(false); handleToggleStatus(row); }}
              >
                {row.is_active ? <UserX size={14} /> : <UserCheck size={14} />}
                {row.is_active ? 'Deactivate' : 'Activate'}
              </button>
            )}
            {checkPermission('devices.edit') && (
              <button
                className="btn btn-sm text-start hover-bg-fade d-flex align-items-center gap-2 border-0 bg-transparent text-danger px-3 py-2 fw-semibold"
                onClick={() => { setOpen(false); handleDelete(row); }}
              >
                <Trash2 size={14} /> Delete User
              </button>
            )}
          </div>
        </>,
        document.body
      )}
    </div>
  );
};

export default function DeviceAppLogins() {
  const { checkPermission, user } = useAuth();
  const isCoordinator = user?.role === 'Project Coordinator';
  const seesNeeded = isCoordinator || user?.role === 'Super Admin';
  const [users, setUsers] = useState([]);
  const [allCustomers, setCustomers] = useState([]);
  const [needed, setNeeded] = useState([]); // installation finished, no app login yet (Super Admin and admins)
  // The customer list is limited to 100, so the customers above are added when missing
  const customers = [...allCustomers, ...needed.filter(n => !allCustomers.some(c => c.id === n.customer_id))
    .map(n => ({ id: n.customer_id, Name: n.customer_name, email_address: n.email_address }))];
  const [loading, setLoading] = useState(true);

  // Filtering & Pagination
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;

  // Modals
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [confirmModal, setConfirmModal] = useState({ show: false, user: null });

  // Form States
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    password: '',
    is_active: 1,
    customer_id: '',
    subscription_plan_id: ''
  });

  const [editFormData, setEditFormData] = useState({
    id: '',
    name: '',
    email: '',
    is_active: 1,
    password: '',
    customer_id: ''
  });

  const [quotaInfo, setQuotaInfo] = useState(null);
  const [quotaLoading, setQuotaLoading] = useState(false);
  const [quotaFetchFailed, setQuotaFetchFailed] = useState(false);
  const [error, setError] = useState(null);
  const [showCreatePassword, setShowCreatePassword] = useState(false);
  const [showEditPassword, setShowEditPassword] = useState(false);
  const [submitLoading, setSubmitLoading] = useState(false);

  const { guard: guardCreateForm } = useUnsavedChanges(formData, showCreateModal);
  const { guard: guardEditForm } = useUnsavedChanges(editFormData, showEditModal);

  useEffect(() => {
    fetchUsers();
    fetchCustomers();
  }, []);

  const fetchNeeded = async () => {
    if (!seesNeeded) return [];
    try {
      const res = await axios.get(`${API_URL}/device-app-logins/needed`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
      });
      setNeeded(res.data || []);
      return res.data || [];
    } catch (err) {
      console.error(err);
      setError('Failed to load the finished installations');
      return null;
    }
  };

  // The list above the table and the count in the sidebar
  const loginsChanged = () => {
    fetchNeeded();
    window.dispatchEvent(new Event('tickets-changed'));
  };

  const createFor = (customerId) => {
    setFormData({ name: '', email: '', password: '', is_active: 1, customer_id: customerId, subscription_plan_id: '' });
    fetchQuota(customerId);
    setShowCreateModal(true);
  };

  // ?customer=… (from the notification) opens the form for that customer
  const [searchParams, setSearchParams] = useSearchParams();
  const wantedCustomer = searchParams.get('customer');
  useEffect(() => {
    let active = true;
    fetchNeeded().then(list => {
      if (!active || !list || !wantedCustomer) return;
      setSearchParams({}, { replace: true });
      if (list.some(n => n.customer_id === wantedCustomer)) createFor(wantedCustomer);
      else if (seesNeeded) showToast('Already done', 'This customer already has an app login.', 'info');
    });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedCustomer]);

  // The customer filter only lists customers that already have device app users
  const filterCustomers = customers.filter(c => users.some(u => u.customer_id === c.id));

  const filteredUsers = users.filter(u => {
    const matchesSearch = (u.name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (u.email || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (u.customer_name || '').toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCustomer = selectedCustomerId ? u.customer_id === selectedCustomerId : true;
    return matchesSearch && matchesCustomer;
  });

  const totalPages = Math.ceil(filteredUsers.length / itemsPerPage);
  const paginatedUsers = filteredUsers.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, selectedCustomerId]);

  const fetchUsers = async () => {
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/device-app-logins`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setUsers(res.data);
      setLoading(false);
    } catch (err) {
      console.error(err);
      setError('Failed to load device app users');
      setLoading(false);
    }
  };

  const fetchCustomers = async () => {
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/customers?limit=100`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const customersList = res.data.data || res.data;
      setCustomers(customersList || []);
    } catch (err) {
      console.error(err);
    }
  };

  const fetchQuota = async (customerId) => {
    setQuotaInfo(null);
    setQuotaFetchFailed(false);
    setError(null);
    if (!customerId) return;
    setQuotaLoading(true);
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/device-app-logins/quota/${customerId}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setQuotaInfo(res.data);
    } catch (err) {
      console.error("Failed to fetch quota:", err);
      setQuotaInfo(null);
      setQuotaFetchFailed(true);
    } finally {
      setQuotaLoading(false);
    }
  };

  // Customer without an active subscription:
  //  - Project Coordinator may create the user anyway; a plan can optionally be activated with an active user
  //  - every other role is blocked until a plan is activated in Purchases & Renewals
  const customerHasNoPlan = Boolean(quotaInfo?.needsPlan);
  const showPlanPicker = isCoordinator && formData.is_active === 1 && customerHasNoPlan;
  const blockedNoPlan = !isCoordinator && customerHasNoPlan;
  // The plan dropdown lists only these three plans
  const ALLOWED_PLAN_NAMES = ['Device Custom Plan - 10 Users', 'Device Custom Plan - 3 Users', 'Device Custom Plan - 5 Users'];
  const customDevicePlans = ALLOWED_PLAN_NAMES
    .map(name => (quotaInfo?.devicePlans || []).find(p => (p.plan_name || '').trim().toLowerCase() === name.toLowerCase()))
    .filter(Boolean);

  // Plan / user-limit message shown under the Customer field as soon as a customer is selected.
  const renderQuotaMessage = () => {
    if (!formData.customer_id) return null;
    if (quotaLoading) {
      return <div className="small text-muted mt-2">Checking subscription plan...</div>;
    }
    if (quotaFetchFailed) {
      return <div className="small text-muted mt-2">Unable to check the user limit for this customer. You can still create the user.</div>;
    }
    if (!quotaInfo) return null;
    if (blockedNoPlan) {
      return <div className="small text-danger mt-2">This customer has no active subscription. Activate a plan in Purchases &amp; Renewals before creating app users.</div>;
    }
    if (isCoordinator && customerHasNoPlan) {
      return <div className="small text-danger mt-2">This customer has no active subscription. You can pick a plan below to activate it, or create the user without one (the user cannot log in to the device app until a plan is active).</div>;
    }
    // A device subscription plan is not required for app users; without one there is no user limit.
    if (!quotaInfo.hasActivePlan) {
      return <div className="small text-danger mt-2">No active device subscription plan. Users can still be created without a user limit.</div>;
    }
    if (quotaInfo.remaining <= 0) {
      return <div className="small text-danger mt-2">User limit reached ({quotaInfo.currentUsers} / {quotaInfo.maxUsers}). Deactivate a user or purchase more users.</div>;
    }
    return <div className="small text-muted mt-2">Active users: {quotaInfo.currentUsers} / {quotaInfo.maxUsers} ({quotaInfo.remaining} remaining)</div>;
  };

  // Customer IDs of the existing device logins using this email (excluding the one being edited)
  const emailOwners = (email, excludeId = null) => users
    .filter(u => u.id !== excludeId && (u.email || '').toLowerCase() === email.toLowerCase())
    .map(u => u.customer_id);

  const validateCreateForm = () => {
    const name = (formData.name || '').trim();
    const email = (formData.email || '').trim();
    const password = formData.password || '';

    if (!formData.customer_id) return 'Please select a customer.';
    if (!name) return 'Full name is required.';
    if (name.length < 2 || name.length > 100) return 'Full name must be between 2 and 100 characters.';
    if (!email) return 'Email address is required.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Enter a valid email address.';
    if (isLoginEmailTaken(emailOwners(email), customers.find(c => c.id === formData.customer_id), email)) return 'Email already exists.';
    if (!password) return 'Password is required.';
    if (/\s/.test(password)) return 'Password must not contain spaces.';
    if (password.length < 6) return 'Password must be at least 6 characters.';

    // A device subscription plan is optional. Only when the customer has one is its user limit enforced.
    if (quotaLoading) return 'Still checking the user limit. Please wait a moment.';
    if (blockedNoPlan) return 'This customer has no active subscription. Activate a plan in Purchases & Renewals before creating app users.';
    if (quotaInfo && quotaInfo.hasActivePlan && formData.is_active === 1 && quotaInfo.remaining <= 0) {
      return `User limit reached (${quotaInfo.currentUsers} / ${quotaInfo.maxUsers}). Deactivate a user or purchase more users.`;
    }
    return null;
  };

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    setError(null);

    const validationError = validateCreateForm();
    if (validationError) {
      setError(validationError);
      return;
    }

    setSubmitLoading(true);
    try {
      const token = localStorage.getItem('portal_token');
      await axios.post(`${API_URL}/device-app-logins`, {
        ...formData,
        subscription_plan_id: showPlanPicker && formData.subscription_plan_id ? formData.subscription_plan_id : undefined
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });

      setShowCreateModal(false);
      setFormData({ name: '', email: '', password: '', is_active: 1, customer_id: '', subscription_plan_id: '' });
      setQuotaInfo(null);
      fetchUsers();
      loginsChanged();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create user');
    } finally {
      setSubmitLoading(false);
    }
  };

  const validateEditForm = () => {
    const name = (editFormData.name || '').trim();
    const email = (editFormData.email || '').trim();
    const password = editFormData.password || '';

    if (!editFormData.customer_id) return 'Please select a customer.';
    if (!name) return 'Full name is required.';
    if (name.length < 2 || name.length > 100) return 'Full name must be between 2 and 100 characters.';
    if (!email) return 'Email address is required.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Enter a valid email address.';
    if (isLoginEmailTaken(emailOwners(email, editFormData.id), customers.find(c => c.id === editFormData.customer_id), email)) {
      return 'Email already exists.';
    }
    // Password is optional on edit: blank keeps the current password.
    if (password) {
      if (/\s/.test(password)) return 'Password must not contain spaces.';
      if (password.length < 6) return 'Password must be at least 6 characters.';
    }
    return null;
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    setError(null);

    const validationError = validateEditForm();
    if (validationError) {
      setError(validationError);
      return;
    }

    setSubmitLoading(true);
    try {
      const token = localStorage.getItem('portal_token');
      await axios.put(`${API_URL}/device-app-logins/${editFormData.id}`, {
        name: editFormData.name,
        email: editFormData.email,
        is_active: editFormData.is_active,
        password: editFormData.password,
        customer_id: editFormData.customer_id
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });

      setShowEditModal(false);
      fetchUsers();
      loginsChanged();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to update user');
    } finally {
      setSubmitLoading(false);
    }
  };

  const handleToggleStatus = async (user) => {
    try {
      const token = localStorage.getItem('portal_token');
      await axios.put(`${API_URL}/device-app-logins/${user.id}`, {
        name: user.name,
        email: user.email,
        is_active: user.is_active ? 0 : 1,
        customer_id: user.customer_id
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      fetchUsers();
    } catch (err) {
      showAlert(err.response?.data?.error || 'Failed to change status');
    }
  };

  const handleDelete = (user) => {
    setConfirmModal({ show: true, user });
  };

  const confirmDelete = async () => {
    setSubmitLoading(true);
    try {
      const token = localStorage.getItem('portal_token');
      await axios.delete(`${API_URL}/device-app-logins/${confirmModal.user.id}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      fetchUsers();
      loginsChanged();
      setConfirmModal({ show: false, user: null });
    } catch (err) {
      showAlert(err.response?.data?.error || 'Failed to delete user');
      setConfirmModal({ show: false, user: null });
    } finally {
      setSubmitLoading(false);
    }
  };

  const openEditModal = (row) => {
    setError(null);
    setEditFormData({
      id: row.id,
      email: row.email,
      name: row.name || '',
      is_active: row.is_active !== undefined ? row.is_active : 1,
      password: '',
      customer_id: row.customer_id
    });
    setShowEditModal(true);
  };

  const headers = ['Name', 'Email Address', 'Customer', 'Status'];

  const columns = [
    'name',
    'email',
    (row) => row.customer_name || 'Unknown',
    (row) => (
      <span className={`badge-premium badge-premium-${row.is_active ? 'success' : 'danger'}`}>
        {row.is_active ? 'Active' : 'Inactive'}
      </span>
    )
  ];

  return (
    <div className="py-2">
      <div className="d-flex justify-content-between align-items-center mb-4">
        <div>
          <h2 className="fw-extrabold" style={{ letterSpacing: '-0.8px' }}>Device App Logins</h2>
          <p className="text-muted" style={{ fontSize: '0.9rem' }}>Manage users who can log into the Device Application.</p>
        </div>
        {checkPermission('devices.edit') && (
          <button className="btn btn-premium d-flex align-items-center gap-2" onClick={() => { setError(null); setShowCreateModal(true); }}>
            <Plus size={18} />
            <span>Create App User</span>
          </button>
        )}
      </div>

      {error && !showCreateModal && !showEditModal && (
        <div className="alert alert-danger border-0 rounded-3 p-3 mb-4">{error}</div>
      )}

      {needed.length > 0 && (
        <section className="tk-card mb-4" aria-label="Installation finished, app user needed">
          <div className="al-needed-head">
            <strong>Installation finished, app user needed ({needed.length})</strong>
            <small className="tk-muted d-block">These customers cannot log into the Device Application yet.</small>
          </div>
          <ul className="al-needed">
            {needed.map(n => (
              <li key={n.customer_id}>
                <div>
                  <strong>{n.customer_name || '—'}</strong>
                  <small className="tk-muted d-block">{n.tickets}</small>
                </div>
                {checkPermission('devices.edit') && (
                  <button type="button" className="btn btn-outline-primary btn-sm text-nowrap" onClick={() => { setError(null); createFor(n.customer_id); }}>Create App User</button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="d-flex flex-wrap gap-3 mb-4">
        <div className="position-relative flex-grow-1" style={{ maxWidth: '400px' }}>
          <Search size={18} className="position-absolute text-muted" style={{ left: '12px', top: '10px' }} />
          <input
            type="text"
            className="form-control form-control-premium ps-5"
            placeholder="Search by name, email or customer..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
        <div className="position-relative" style={{ minWidth: '250px' }}>
          <Select
            options={[{ value: '', label: 'All Customers' }, ...filterCustomers.map(c => ({ value: c.id, label: c.Name }))]}
            value={
              selectedCustomerId
                ? { value: selectedCustomerId, label: customers.find(c => c.id === selectedCustomerId)?.Name || 'Unknown' }
                : { value: '', label: 'All Customers' }
            }
            onChange={(option) => setSelectedCustomerId(option ? option.value : '')}
            isClearable={false}
            placeholder="All Customers"
            styles={{
              control: (base) => ({
                ...base,
                background: 'var(--bg-primary)',
                borderColor: 'var(--border-color)',
                minHeight: '42px',
                boxShadow: 'none',
                '&:hover': { borderColor: 'var(--text-secondary)' }
              }),
              menu: (base) => ({
                ...base,
                background: 'var(--bg-secondary)',
                border: '1px solid var(--border-color)',
                boxShadow: '0 10px 30px rgba(0,0,0,0.1)',
                zIndex: 1000
              }),
              option: (base, state) => ({
                ...base,
                backgroundColor: state.isFocused ? 'var(--bg-tertiary)' : 'transparent',
                color: 'var(--text-primary)',
                '&:active': { backgroundColor: 'var(--primary-color)' }
              }),
              singleValue: (base) => ({
                ...base,
                color: 'var(--text-primary)'
              }),
              input: (base) => ({
                ...base,
                color: 'var(--text-primary)'
              })
            }}
          />
        </div>
      </div>

      {/* User count for the current search / customer filter */}
      {!loading && (() => {
        const activeCount = filteredUsers.filter(u => u.is_active).length;
        const inactiveCount = filteredUsers.length - activeCount;
        return (
          <div className="d-flex flex-wrap gap-3 mb-3 text-muted" style={{ fontSize: '0.9rem' }}>
            <span>Total Users: <span className="fw-bold text-body">{filteredUsers.length}</span></span>
            <span className="border-start ps-3">Active: <span className="fw-bold text-success">{activeCount}</span></span>
            <span className="border-start ps-3">Inactive: <span className="fw-bold text-danger">{inactiveCount}</span></span>
          </div>
        );
      })()}

      <div className="row">
        <div className="col-12 mb-4">
          <ReusableTable
            headers={headers}
            data={paginatedUsers}
            loading={loading}
            columns={columns}
            pagination={{ page: currentPage, pages: totalPages, total: filteredUsers.length, limit: itemsPerPage }}
            onPageChange={setCurrentPage}
            actions={(row) => (
              <div className="d-flex justify-content-end pe-2">
                <ActionMenu
                  row={row}
                  handleToggleStatus={handleToggleStatus}
                  handleDelete={handleDelete}
                  openEditModal={openEditModal}
                  checkPermission={checkPermission}
                />
              </div>
            )}
          />
        </div>
      </div>

      {/* Modal - Create User */}
      {showCreateModal && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content border-0 rounded-4 shadow modal-content-premium">
              <div className="modal-header border-bottom">
                <h5 className="modal-title fw-extrabold">Create App User</h5>
                <button type="button" className="btn-close" onClick={() => guardCreateForm(() => { setShowCreateModal(false); setError(null); })}></button>
              </div>
              <form onSubmit={handleCreateSubmit} autoComplete="off">
                <div className="modal-body p-4">
                  {error && (
                    <div className="alert alert-danger border-0 rounded-3 p-3 mb-3">{error}</div>
                  )}
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Customer</label>
                    <Select
                      options={customers.map(c => ({ value: c.id, label: c.Name }))}
                      value={customers.map(c => ({ value: c.id, label: c.Name })).find(o => o.value === formData.customer_id) || null}
                      onChange={(option) => {
                        const newId = option ? option.value : '';
                        setFormData({ ...formData, customer_id: newId, subscription_plan_id: '' });
                        fetchQuota(newId);
                      }}
                      placeholder="Select Customer..."
                      isClearable
                      menuPortalTarget={document.body}
                      menuPosition={'fixed'}
                      styles={{
                        menuPortal: base => ({ ...base, zIndex: 9999 }),
                        control: (base) => ({
                          ...base, background: 'var(--bg-primary)', borderColor: 'var(--border-color)',
                          minHeight: '42px', boxShadow: 'none'
                        }),
                        menu: (base) => ({
                          ...base, background: 'var(--bg-secondary)', border: '1px solid var(--border-color)',
                          boxShadow: '0 10px 30px rgba(0,0,0,0.1)'
                        }),
                        option: (base, state) => ({
                          ...base, backgroundColor: state.isFocused ? 'var(--bg-tertiary)' : 'transparent',
                          color: 'var(--text-primary)', '&:active': { backgroundColor: 'var(--primary-color)' }
                        }),
                        singleValue: (base) => ({ ...base, color: 'var(--text-primary)' }),
                        input: (base) => ({ ...base, color: 'var(--text-primary)' })
                      }}
                    />
                    {renderQuotaMessage()}
                  </div>
                  {showPlanPicker && (
                    <div className="mb-3">
                      <label className="form-label text-muted fw-semibold">Subscription Plan (Optional)</label>
                      {customDevicePlans.length ? (
                        <select
                          className="form-select form-control-premium"
                          value={formData.subscription_plan_id}
                          onChange={(e) => setFormData({ ...formData, subscription_plan_id: e.target.value })}
                        >
                          <option value="">No plan (create user only)</option>
                          {customDevicePlans.map(p => (
                            <option key={p.id} value={p.id}>
                              {p.plan_name} · ₹{Number(p.price).toLocaleString('en-IN')} · {p.is_lifetime ? 'Lifetime' : `${p.validity_days} days`} · {p.max_users} users
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className="small text-muted">No active Device Custom Plans exist. The user will be created without a plan.</div>
                      )}
                    </div>
                  )}
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Full Name</label>
                    <input
                      type="text"
                      className="form-control form-control-premium"
                      value={formData.name}
                      autoComplete="off"
                      onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                      required
                      placeholder="John Doe"
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Email Address</label>
                    <input
                      type="email"
                      name="new_login_email"
                      autoComplete="off"
                      className="form-control form-control-premium"
                      value={formData.email}
                   
                      onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                      required
                      placeholder="user@customer.com"
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Password</label>
                    <div className="position-relative">
                      <input
                        type={showCreatePassword ? "text" : "password"}
                        className="form-control form-control-premium placeholder-light"
                        value={formData.password}
                        autoComplete="new-password"
                        onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                        required
                        placeholder="Enter password"
                      />
                      <button
                        type="button"
                        className="btn btn-sm btn-link text-muted position-absolute end-0 top-50 translate-middle-y text-decoration-none"
                        onClick={() => setShowCreatePassword(!showCreatePassword)}
                      >
                        {showCreatePassword ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                  </div>
                  <div className="mb-3 form-check form-switch mt-3">
                    <input
                      className="form-check-input"
                      type="checkbox"
                      role="switch"
                      id="isActiveCreate"
                      checked={formData.is_active === 1}
                      onChange={(e) => setFormData({ ...formData, is_active: e.target.checked ? 1 : 0 })}
                    />
                    <label className="form-check-label" htmlFor="isActiveCreate">Account Active</label>
                  </div>
                </div>
                <div className="modal-footer border-top">
                  <button type="button" className="btn btn-secondary" onClick={() => guardCreateForm(() => { setShowCreateModal(false); setError(null); })} disabled={submitLoading}>Cancel</button>
                  {/* Block only when the customer has a plan and its user limit is full; with no plan, remaining is 0 but a plan can be picked above */}
                  <button type="submit" className="btn-premium px-4" disabled={submitLoading || blockedNoPlan || Boolean(quotaInfo?.hasActivePlan && formData.is_active === 1 && quotaInfo.remaining <= 0)}>
                    {submitLoading ? (
                      <><span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Creating...</>
                    ) : 'Create User'}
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
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content border-0 rounded-4 shadow modal-content-premium">
              <div className="modal-header border-bottom">
                <h5 className="modal-title fw-extrabold">Edit User: {editFormData.email}</h5>
                <button type="button" className="btn-close" onClick={() => guardEditForm(() => { setShowEditModal(false); setError(null); })}></button>
              </div>
              <form onSubmit={handleEditSubmit} autoComplete="off">
                <div className="modal-body p-4">
                  {error && (
                    <div className="alert alert-danger border-0 rounded-3 p-3 mb-3">{error}</div>
                  )}
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Customer</label>
                    <Select
                      options={customers.map(c => ({ value: c.id, label: c.Name }))}
                      value={customers.map(c => ({ value: c.id, label: c.Name })).find(o => o.value === editFormData.customer_id) || null}
                      onChange={(option) => setEditFormData({ ...editFormData, customer_id: option ? option.value : '' })}
                      placeholder="Select Customer..."
                      isClearable
                      menuPortalTarget={document.body}
                      menuPosition={'fixed'}
                      styles={{
                        menuPortal: base => ({ ...base, zIndex: 9999 }),
                        control: (base) => ({
                          ...base, background: 'var(--bg-primary)', borderColor: 'var(--border-color)',
                          minHeight: '42px', boxShadow: 'none'
                        }),
                        menu: (base) => ({
                          ...base, background: 'var(--bg-secondary)', border: '1px solid var(--border-color)',
                          boxShadow: '0 10px 30px rgba(0,0,0,0.1)'
                        }),
                        option: (base, state) => ({
                          ...base, backgroundColor: state.isFocused ? 'var(--bg-tertiary)' : 'transparent',
                          color: 'var(--text-primary)', '&:active': { backgroundColor: 'var(--primary-color)' }
                        }),
                        singleValue: (base) => ({ ...base, color: 'var(--text-primary)' }),
                        input: (base) => ({ ...base, color: 'var(--text-primary)' })
                      }}
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Full Name</label>
                    <input
                      type="text"
                      className="form-control form-control-premium"
                      value={editFormData.name}
                      onChange={(e) => setEditFormData({ ...editFormData, name: e.target.value })}
                      required
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Email Address</label>
                    <input
                      type="email"
                      name="edit_login_email"
                      autoComplete="off"
                      className="form-control form-control-premium"
                      value={editFormData.email}
                      
                      onChange={(e) => setEditFormData({ ...editFormData, email: e.target.value })}
                      required
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Password</label>
                    <div className="position-relative">
                      <input
                        type={showEditPassword ? "text" : "password"}
                        className="form-control form-control-premium placeholder-light"
                        value={editFormData.password}
                        autoComplete="new-password"
                        onChange={(e) => setEditFormData({ ...editFormData, password: e.target.value })}
                        placeholder="Leave blank to keep unchanged"
                      />
                      <button
                        type="button"
                        className="btn btn-sm btn-link text-muted position-absolute end-0 top-50 translate-middle-y text-decoration-none"
                        onClick={() => setShowEditPassword(!showEditPassword)}
                      >
                        {showEditPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                  </div>
                  <div className="mb-3 form-check form-switch mt-3">
                    <input
                      className="form-check-input"
                      type="checkbox"
                      role="switch"
                      id="isActiveEdit"
                      checked={editFormData.is_active === 1}
                      onChange={(e) => setEditFormData({ ...editFormData, is_active: e.target.checked ? 1 : 0 })}
                    />
                    <label className="form-check-label" htmlFor="isActiveEdit">Account Active</label>
                  </div>
                </div>
                <div className="modal-footer border-top">
                  <button type="button" className="btn btn-secondary" onClick={() => guardEditForm(() => { setShowEditModal(false); setError(null); })} disabled={submitLoading}>Cancel</button>
                  <button type="submit" className="btn btn-primary px-4" disabled={submitLoading}>
                    {submitLoading ? (
                      <><span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Saving...</>
                    ) : 'Save Changes'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Modal - Confirm Delete */}
      {confirmModal.show && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content border-0 rounded-4 shadow modal-content-premium">
              <div className="modal-body p-4 text-center">
                <div className="mb-3 d-flex justify-content-center">
                  <div className="bg-danger bg-opacity-10 text-danger p-3 rounded-circle">
                    <Trash2 size={32} />
                  </div>
                </div>
                <h4 className="fw-bold mb-2">Delete User</h4>
                <p className="text-muted mb-4">
                  Are you sure you want to delete user <strong>{confirmModal.user?.name}</strong>?<br />This action cannot be undone.
                </p>
                <div className="d-flex justify-content-center gap-3">
                  <button type="button" className="btn btn-light px-4" onClick={() => setConfirmModal({ show: false, user: null })} disabled={submitLoading}>
                    Cancel
                  </button>
                  <button type="button" className="btn btn-danger px-4" onClick={confirmDelete} disabled={submitLoading}>
                    {submitLoading ? (
                      <><span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Deleting...</>
                    ) : 'Delete'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
