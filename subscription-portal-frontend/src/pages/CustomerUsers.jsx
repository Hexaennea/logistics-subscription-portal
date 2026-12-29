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
  EyeOff
} from 'lucide-react';
import axios from 'axios';
import Select from '../components/AppSelect';
import { useAuth } from '../App';
import ReusableTable from '../components/ReusableTable';
import { API_URL } from '../config';
import { getPageTitle } from '../navigation';
import { showAlert } from '../utils/alerts';
import { isLoginEmailTaken } from '../utils/validation';
import { createPortal } from 'react-dom';
import useUnsavedChanges from '../hooks/useUnsavedChanges';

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
            {checkPermission('customers.edit') && (
              <button
                className="btn btn-sm text-start hover-bg-fade d-flex align-items-center gap-2 border-0 bg-transparent text-primary px-3 py-2 fw-semibold"
                onClick={() => { setOpen(false); openEditModal(row); }}
              >
                <Edit2 size={14} /> Edit User
              </button>
            )}
            {checkPermission('customers.edit') && (
              <button
                className={`btn btn-sm text-start hover-bg-fade d-flex align-items-center gap-2 border-0 bg-transparent px-3 py-2 fw-semibold ${row.is_active ? 'text-warning' : 'text-success'}`}
                onClick={() => { setOpen(false); handleToggleStatus(row.EmailID, !!row.is_active, row.Name, row.Role, row.Customer_ID); }}
              >
                {row.is_active ? <UserX size={14} /> : <UserCheck size={14} />}
                {row.is_active ? 'Deactivate' : 'Activate'}
              </button>
            )}
            {checkPermission('customers.edit') && (
              <button
                className="btn btn-sm text-start hover-bg-fade d-flex align-items-center gap-2 border-0 bg-transparent text-danger px-3 py-2 fw-semibold"
                onClick={() => { setOpen(false); handleDelete(row.EmailID, row.Customer_ID); }}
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

export default function CustomerUsers() {
  const { checkPermission, user } = useAuth();
  // Project Coordinators only view subscription users; the Actions column is hidden for them
  const showActions = user?.role !== 'Project Coordinator';
  const [users, setUsers] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(true);

  // Filtering & Pagination
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [selectedRole, setSelectedRole] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;

  // Modals
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [confirmModal, setConfirmModal] = useState({ show: false, email: '', customerId: '' });

  // Form States
  const [formData, setFormData] = useState({
    EmailID: '',
    Name: '',
    Password: '',
    Role: '',
    Customer_ID: ''
  });

  const [editFormData, setEditFormData] = useState({
    EmailID: '',
    Name: '',
    Role: '',
    account_status: '',
    Password: '',
    Customer_ID: ''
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

  // The customer filter only lists customers that already have subscription users
  const filterCustomers = customers.filter(c => users.some(u => u.Customer_ID === c.id));

  const filteredUsers = users.filter(u => {
    const matchesSearch = (u.Name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (u.EmailID || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (u.Role || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (u.customer_name || u.Customer || '').toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCustomer = selectedCustomerId ? u.Customer_ID === selectedCustomerId : true;
    const matchesRole = selectedRole ? (u.Role || '').toLowerCase() === selectedRole.toLowerCase() : true;
    return matchesSearch && matchesCustomer && matchesRole;
  });

  // Shared look for the Customer and Role filter dropdowns
  const filterSelectStyles = {
    control: (base) => ({
      ...base,
      background: 'var(--bg-primary)',
      borderColor: 'var(--border-color)',
      minHeight: '42px',
      boxShadow: 'none',
      '&:hover': {
        borderColor: 'var(--text-secondary)'
      }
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
      '&:active': {
        backgroundColor: 'var(--primary-color)'
      }
    }),
    singleValue: (base) => ({
      ...base,
      color: 'var(--text-primary)'
    }),
    input: (base) => ({
      ...base,
      color: 'var(--text-primary)'
    })
  };

  const totalPages = Math.ceil(filteredUsers.length / itemsPerPage);
  const paginatedUsers = filteredUsers.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, selectedCustomerId, selectedRole]);

  const fetchUsers = async () => {
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/customer-users`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setUsers(res.data);
      setLoading(false);
    } catch (err) {
      console.error(err);
      setError('Failed to load customer users');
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
      // Filter out customers that haven't purchased any plans (invoice_count > 0)
      setCustomers(customersList.filter(c => c.invoice_count > 0));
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
      const res = await axios.get(`${API_URL}/customer-users/quota/${customerId}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setQuotaInfo(res.data);
    } catch (err) {
      console.error("Failed to fetch quota", err);
      setQuotaInfo(null);
      setQuotaFetchFailed(true);
    } finally {
      setQuotaLoading(false);
    }
  };

  const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const ROLES = ['Admin', 'Manager', 'Executive', 'Accountant'];
  const ACCOUNT_STATUSES = ['ACTIVE', 'INACTIVE', 'SUSPENDED'];

  const validatePassword = (password) => {
    if (/\s/.test(password)) return 'Password must not contain spaces.';
    if (password.length < 6) return 'Password must be at least 6 characters.';
    if (password.length > 64) return 'Password must not exceed 64 characters.';
    return null;
  };

  const validateName = (rawName) => {
    const name = (rawName || '').trim();
    if (!name) return 'Full name is required.';
    if (name.length < 2 || name.length > 100) return 'Full name must be between 2 and 100 characters.';
    if (!/^[A-Za-z][A-Za-z0-9 .'-]*$/.test(name)) return 'Full name must start with a letter and can contain only letters, numbers, spaces, dot, apostrophe and hyphen.';
    return null;
  };

  // Plan / user-limit message shown under the Customer field as soon as a customer is selected.
  const renderQuotaMessage = () => {
    if (!formData.Customer_ID) return null;
    if (quotaLoading) {
      return <div className="small text-muted mt-2">Checking subscription plan...</div>;
    }
    if (quotaFetchFailed) {
      return <div className="small text-danger mt-2">Unable to verify the subscription plan for this customer. Please reselect the customer.</div>;
    }
    if (!quotaInfo) return null;
    if (!quotaInfo.hasActivePlan) {
      return <div className="small text-danger mt-2">This customer has no active subscription plan. Purchase a plan before creating users.</div>;
    }
    if (!quotaInfo.hasInvoices) {
      return <div className="small text-danger mt-2">Cannot create subscription users for a customer without any invoiced purchases.</div>;
    }
    if (quotaInfo.remaining <= 0) {
      return <div className="small text-danger mt-2">User limit reached ({quotaInfo.currentUsers} / {quotaInfo.maxUsers}). Deactivate a user or purchase more users.</div>;
    }
    return <div className="small text-muted mt-2">Active users: {quotaInfo.currentUsers} / {quotaInfo.maxUsers} ({quotaInfo.remaining} remaining)</div>;
  };

  const validateCreateForm = () => {
    const email = (formData.EmailID || '').trim();
    const password = formData.Password || '';

    if (!formData.Customer_ID) return 'Please select a customer.';
    if (!email) return 'Email address is required.';
    if (email.length > 150) return 'Email address must not exceed 150 characters.';
    if (!EMAIL_REGEX.test(email)) return 'Enter a valid email address.';
    const owners = users.filter(u => (u.EmailID || '').toLowerCase() === email.toLowerCase()).map(u => u.Customer_ID);
    if (isLoginEmailTaken(owners, customers.find(c => c.id === formData.Customer_ID), email)) return 'Email already exists.';
    const nameError = validateName(formData.Name);
    if (nameError) return nameError;
    if (!formData.Role) return 'Please select a role.';
    if (!ROLES.includes(formData.Role)) return 'Select a valid role.';
    if (!password) return 'Password is required.';
    const passwordError = validatePassword(password);
    if (passwordError) return passwordError;

    // A user can be created only when the customer has an active plan, invoices and free user slots.
    if (quotaLoading) return 'Still checking the subscription plan. Please wait a moment.';
    if (!quotaInfo) return 'Unable to verify the subscription plan for this customer. Please reselect the customer and try again.';
    if (!quotaInfo.hasActivePlan) return 'This customer has no active subscription plan. Purchase a plan before creating users.';
    if (!quotaInfo.hasInvoices) return 'Cannot create subscription users for a customer without any invoiced purchases.';
    if (quotaInfo.remaining <= 0) {
      return `User limit reached (${quotaInfo.currentUsers} / ${quotaInfo.maxUsers}). Deactivate a user or purchase more users.`;
    }
    return null;
  };

  const validateEditForm = () => {
    const password = editFormData.Password || '';

    const nameError = validateName(editFormData.Name);
    if (nameError) return nameError;
    if (!editFormData.Role) return 'Please select a role.';
    if (!ROLES.includes(editFormData.Role)) return 'Select a valid role.';
    // Password is optional on edit: blank keeps the current password.
    if (password) {
      const passwordError = validatePassword(password);
      if (passwordError) return passwordError;
    }
    if (!ACCOUNT_STATUSES.includes(editFormData.account_status)) return 'Select a valid account status.';
    return null;
  };

  const closeCreateModal = () => {
    setShowCreateModal(false);
    setFormData({ EmailID: '', Name: '', Password: '', Role: '', Customer_ID: '' });
    setQuotaInfo(null);
    setQuotaFetchFailed(false);
    setShowCreatePassword(false);
    setError(null);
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
      // Find customer name
      const cust = customers.find(c => c.id === formData.Customer_ID);

      await axios.post(`${API_URL}/customer-users`, {
        ...formData,
        EmailID: formData.EmailID.trim(),
        Name: formData.Name.trim(),
        Customer: cust ? cust.Name : null
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });

      closeCreateModal();
      fetchUsers();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to create user');
    } finally {
      setSubmitLoading(false);
    }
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
      await axios.put(`${API_URL}/customer-users/${encodeURIComponent(editFormData.EmailID)}`, {
        Name: editFormData.Name.trim(),
        Role: editFormData.Role,
        account_status: editFormData.account_status,
        Password: editFormData.Password,
        Customer_ID: editFormData.Customer_ID
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });

      setShowEditModal(false);
      fetchUsers();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to update user');
    } finally {
      setSubmitLoading(false);
    }
  };

  const handleToggleStatus = async (email, currentActive, name, role, customerId) => {
    try {
      const token = localStorage.getItem('portal_token');
      await axios.put(`${API_URL}/customer-users/${encodeURIComponent(email)}`, {
        Name: name,
        Role: role,
        account_status: currentActive ? 'INACTIVE' : 'ACTIVE',
        Customer_ID: customerId
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      fetchUsers();
    } catch (err) {
      showAlert(err.response?.data?.message || 'Failed to change status');
    }
  };

  const handleDelete = (email, customerId) => {
    setConfirmModal({ show: true, email, customerId });
  };

  const confirmDelete = async () => {
    setSubmitLoading(true);
    try {
      const token = localStorage.getItem('portal_token');
      await axios.delete(`${API_URL}/customer-users/${encodeURIComponent(confirmModal.email)}?Customer_ID=${encodeURIComponent(confirmModal.customerId)}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      fetchUsers();
      setConfirmModal({ show: false, email: '', customerId: '' });
    } catch (err) {
      showAlert(err.response?.data?.message || 'Failed to delete user');
      setConfirmModal({ show: false, email: '', customerId: '' });
    } finally {
      setSubmitLoading(false);
    }
  };

  const openEditModal = (row) => {
    setError(null);
    setEditFormData({
      EmailID: row.EmailID,
      Name: row.Name || '',
      Role: row.Role || '',
      account_status: row.account_status || 'ACTIVE',
      Password: '',
      Customer_ID: row.Customer_ID
    });
    setShowEditPassword(false);
    setShowEditModal(true);
  };

  const headers = ['Email Address', 'Full Name', 'Role', 'Customer', 'Status'];

  const columns = [
    'EmailID',
    'Name',
    'Role',
    (row) => row.customer_name || row.Customer || 'Unknown',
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
          <h2 className="fw-extrabold" style={{ letterSpacing: '-0.8px' }}>{getPageTitle('/customer-users', user?.role)}</h2>
          <p className="text-muted" style={{ fontSize: '0.9rem' }}>Manage users for each customer, subject to subscription plan quotas.</p>
        </div>
        {checkPermission('customers.edit') && (
          <button className="btn btn-premium d-flex align-items-center gap-2" onClick={() => { setError(null); setShowCreateModal(true); }}>
            <Plus size={18} />
            <span>Create Subscription User</span>
          </button>
        )}
      </div>

      {error && !showCreateModal && !showEditModal && (
        <div className="alert alert-danger border-0 rounded-3 p-3 mb-4">{error}</div>
      )}

      <div className="d-flex flex-wrap gap-3 mb-4">
        <div className="position-relative flex-grow-1" style={{ maxWidth: '400px' }}>
          <Search size={18} className="position-absolute text-muted" style={{ left: '12px', top: '10px' }} />
          <input
            type="text"
            className="form-control form-control-premium ps-5"
            placeholder="Search by name, email, role or customer..."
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
            styles={filterSelectStyles}
          />
        </div>
        <div className="position-relative" style={{ minWidth: '200px' }}>
          <Select
            options={[{ value: '', label: 'All Roles' }, ...ROLES.map(r => ({ value: r, label: r }))]}
            value={selectedRole ? { value: selectedRole, label: selectedRole } : { value: '', label: 'All Roles' }}
            onChange={(option) => setSelectedRole(option ? option.value : '')}
            isClearable={false}
            isSearchable={false}
            placeholder="All Roles"
            styles={filterSelectStyles}
          />
        </div>
      </div>

      <div className="row">
        <div className="col-12 mb-4">
          <ReusableTable
            headers={headers}
            data={paginatedUsers}
            loading={loading}
            columns={columns}
            pagination={{ page: currentPage, pages: totalPages, total: filteredUsers.length, limit: itemsPerPage }}
            onPageChange={setCurrentPage}
            actions={showActions ? (row) => (
              <div className="d-flex justify-content-end pe-2">
                <ActionMenu
                  row={row}
                  handleToggleStatus={handleToggleStatus}
                  handleDelete={handleDelete}
                  openEditModal={openEditModal}
                  checkPermission={checkPermission}
                />
              </div>
            ) : undefined}
          />
        </div>
      </div>

      {/* Modal - Create User */}
      {showCreateModal && createPortal(
        <div
          className="modal fade show d-block"
          style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content border-0 rounded-4 shadow modal-content-premium">
              <div className="modal-header border-bottom">
                <h5 className="modal-title fw-extrabold">Create Subscription User</h5>
                <button type="button" className="btn-close" onClick={() => guardCreateForm(() => { setShowCreateModal(false); setError(null); })}></button>
              </div>
              <form onSubmit={handleCreateSubmit} autoComplete="off" noValidate>
                <div className="modal-body p-4">
                  {error && (
                    <div className="alert alert-danger border-0 rounded-3 p-3 mb-3">{error}</div>
                  )}
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Customer</label>
                    <Select
                      options={customers.map(c => ({ value: c.id, label: c.Name }))}
                      value={customers.map(c => ({ value: c.id, label: c.Name })).find(o => o.value === formData.Customer_ID) || null}
                      onChange={(option) => {
                        const newId = option ? option.value : '';
                        setFormData({ ...formData, Customer_ID: newId });
                        fetchQuota(newId);
                      }}
                      placeholder="Select Customer..."
                      isClearable
                      menuPortalTarget={document.body}
                      menuPosition={'fixed'}
                      styles={{
                        menuPortal: base => ({ ...base, zIndex: 9999 }),
                        control: (base) => ({
                          ...base,
                          background: 'var(--bg-primary)',
                          borderColor: 'var(--border-color)',
                          minHeight: '42px',
                          boxShadow: 'none',
                          '&:hover': {
                            borderColor: 'var(--text-secondary)'
                          }
                        }),
                        menu: (base) => ({
                          ...base,
                          background: 'var(--bg-secondary)',
                          border: '1px solid var(--border-color)',
                          boxShadow: '0 10px 30px rgba(0,0,0,0.1)'
                        }),
                        option: (base, state) => ({
                          ...base,
                          backgroundColor: state.isFocused ? 'var(--bg-tertiary)' : 'transparent',
                          color: 'var(--text-primary)',
                          '&:active': {
                            backgroundColor: 'var(--primary-color)'
                          }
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
                    {renderQuotaMessage()}
                  </div>
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Email Address</label>
                    <input
                      type="email"
                      name="new_user_email"
                      autoComplete="off"
                      className="form-control form-control-premium"
                      value={formData.EmailID}
                      autoComplete="off"
                      maxLength={150}
                      onChange={(e) => setFormData({ ...formData, EmailID: e.target.value })}
                      required
                      placeholder="user@customer.com"
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Full Name</label>
                    <input
                      type="text"
                      className="form-control form-control-premium"
                      value={formData.Name}
                      autoComplete="off"
                      maxLength={100}
                      onChange={(e) => setFormData({ ...formData, Name: e.target.value })}
                      required
                      placeholder="Jane Doe"
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Role</label>
                    <select
                      className="form-select form-control-premium"
                      value={formData.Role}
                      onChange={(e) => setFormData({ ...formData, Role: e.target.value })}
                      required
                    >
                      <option value="" disabled>Select Role...</option>
                      <option value="Admin">Admin</option>
                      <option value="Manager">Manager</option>
                      <option value="Executive">Executive</option>
                      <option value="Accountant">Accountant</option>
                    </select>
                  </div>
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Password</label>
                    <div className="position-relative">
                      <input
                        type={showCreatePassword ? "text" : "password"}
                        className="form-control form-control-premium placeholder-light"
                        value={formData.Password}
                        autoComplete="new-password"
                        maxLength={64}
                        onChange={(e) => setFormData({ ...formData, Password: e.target.value })}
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
                </div>
                <div className="modal-footer border-top">
                  <button type="button" className="btn btn-secondary" onClick={() => guardCreateForm(() => { setShowCreateModal(false); setError(null); })} disabled={submitLoading}>Cancel</button>
                  <button 
                    type="submit" 
                    className="btn btn-premium px-4" 
                    disabled={submitLoading || (quotaInfo && quotaInfo.remaining <= 0) || (quotaInfo && !quotaInfo.hasInvoices) || !quotaInfo}
                  >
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
        <div
          className="modal fade show d-block"
          style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content border-0 rounded-4 shadow modal-content-premium">
              <div className="modal-header border-bottom">
                <h5 className="modal-title fw-extrabold">Edit User: {editFormData.EmailID}</h5>
                <button type="button" className="btn-close" onClick={() => guardEditForm(() => { setShowEditModal(false); setError(null); })}></button>
              </div>
              <form onSubmit={handleEditSubmit} autoComplete="off" noValidate>
                <div className="modal-body p-4">
                  {error && (
                    <div className="alert alert-danger border-0 rounded-3 p-3 mb-3">{error}</div>
                  )}
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Full Name</label>
                    <input
                      type="text"
                      className="form-control form-control-premium"
                      value={editFormData.Name}
                      autoComplete="off"
                      maxLength={100}
                      onChange={(e) => setEditFormData({ ...editFormData, Name: e.target.value })}
                      required
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Role</label>
                    <select
                      className="form-select form-control-premium"
                      value={editFormData.Role}
                      onChange={(e) => setEditFormData({ ...editFormData, Role: e.target.value })}
                      required
                    >
                      <option value="" disabled>Select Role...</option>
                      <option value="Admin">Admin</option>
                      <option value="Manager">Manager</option>
                      <option value="Executive">Executive</option>
                      <option value="Accountant">Accountant</option>
                    </select>
                  </div>
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Password</label>
                    <div className="position-relative">
                      <input
                        type={showEditPassword ? "text" : "password"}
                        className="form-control form-control-premium placeholder-light"
                        value={editFormData.Password}
                        autoComplete="new-password"
                        maxLength={64}
                        onChange={(e) => setEditFormData({ ...editFormData, Password: e.target.value })}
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
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Account Status</label>
                    <select
                      className="form-select form-control-premium"
                      value={editFormData.account_status}
                      onChange={(e) => setEditFormData({ ...editFormData, account_status: e.target.value })}
                    >
                      <option value="ACTIVE">ACTIVE</option>
                      <option value="INACTIVE">INACTIVE</option>
                      <option value="SUSPENDED">SUSPENDED</option>
                    </select>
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
                  Are you sure you want to delete user <strong>{confirmModal.email}</strong>?<br/>This action cannot be undone.
                </p>
                <div className="d-flex justify-content-center gap-3">
                  <button type="button" className="btn btn-light px-4" onClick={() => setConfirmModal({ show: false, email: '', customerId: '' })} disabled={submitLoading}>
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
