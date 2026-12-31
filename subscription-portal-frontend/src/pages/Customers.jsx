import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Dropdown } from 'react-bootstrap';
import {
  AlertCircle, BarChart3, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Clock, Download, Eye, EyeOff, Info, MoreVertical, Pencil, Plus, Search, Trash2, Users
} from 'lucide-react';
import axios from 'axios';
import { useAuth } from '../App';
import CustomerReport from '../components/CustomerReport';
import { API_URL } from '../config';
import useUnsavedChanges from '../hooks/useUnsavedChanges';
import SkeletonLoader from '../components/SkeletonLoader';
import { showAlert as showMessage, showConfirm, showToast } from '../utils/alerts';
import exportCsv from '../utils/exportCsv';
import { STATUS_FILTERS, addedThisMonth, isActive, pageButtons, planName, savedDate, statusLabel } from '../utils/customers';
import '../technician.css';

const PAGE_SIZE = 20;

// GSTIN: 2-digit state code + 10-char PAN + entity number + 'Z' + checksum, e.g. 07AAAAA1111A1Z1
const GSTIN_PATTERN = '[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]';
// IFSC: 4-letter bank code + '0' + 6-char branch code, e.g. SBIN0001234
const IFSC_PATTERN = '[A-Z]{4}0[A-Z0-9]{6}';
// Indian bank account numbers are 9 to 18 digits
const ACCOUNT_NUMBER_PATTERN = '[0-9]{9,18}';
// Indian mobile: 10 digits starting 6–9 (optional field)
const MOBILE_PATTERN = '[6-9][0-9]{9}';
// Company short name: up to 4 letters, kept as typed (upper or lower case)
const SHORT_NAME_MAX = 4;
const SHORT_NAME_PATTERN = `[A-Za-z]{1,${SHORT_NAME_MAX}}`;
const matches = (pattern, value) => new RegExp(`^${pattern}$`).test(value);

export default function Customers() {
  const { checkPermission, user } = useAuth();
  const isSuperAdmin = user?.role === 'Super Admin';

  // Invoices + subscription plans for the open profile (Super Admin only)
  const [billingData, setBillingData] = useState(null);
  const [billingLoading, setBillingLoading] = useState(false);
  const [billingError, setBillingError] = useState(null);
  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [page, setPage] = useState(1);
  const [view, setView] = useState({ search: '', status: '', plan: '' });
  const choose = (field, value) => { setView(prev => ({ ...prev, [field]: value })); setPage(1); };
  const [reportFor, setReportFor] = useState(null); // customer whose usage report is open
  const [deletingId, setDeletingId] = useState(null);

  // Profile modal state
  const [showProfile, setShowProfile] = useState(false);
  const [profileData, setProfileData] = useState(null);
  const [profileLoading, setProfileLoading] = useState(false);

  // Onboarding modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [onboarding, setOnboarding] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [editCustomerId, setEditCustomerId] = useState(null);
  const [modalLoading, setModalLoading] = useState(false);

  // Form fields
  const [cName, setCName] = useState('');
  const [cGstin, setCGstin] = useState('');
  const [cGstUser, setCGstUser] = useState('');
  const [cGstPass, setCGstPass] = useState('');
  const [cEwbUser, setCEwbUser] = useState('');
  const [cEwbPass, setCEwbPass] = useState('');
  const [cEmail, setCEmail] = useState('');
  const [cMobile, setCMobile] = useState('');
  const [cPan, setCPan] = useState('');
  const [cStateCode, setCStateCode] = useState('');
  const [cAddress, setCAddress] = useState('');
  const [cWebsite, setCWebsite] = useState('');
  const [cShortName, setCShortName] = useState('');
  const [cFuelCard, setCFuelCard] = useState(false);
  const [cSACCode, setCSACCode] = useState('');
  const [cAccountNumber, setCAccountNumber] = useState('');
  const [cAccountName, setCAccountName] = useState('');
  const [cIFSCCode, setCIFSCCode] = useState('');
  const [cBankName, setCBankName] = useState('');
  const [cPayoutFeature, setCPayoutFeature] = useState(false);

  const { guard: guardCustomerForm } = useUnsavedChanges(
    [cName, cGstin, cGstUser, cGstPass, cEwbUser, cEwbPass, cEmail, cMobile, cPan, cStateCode, cAddress, cWebsite, cShortName, cFuelCard, cSACCode, cAccountNumber, cAccountName, cIFSCCode, cBankName, cPayoutFeature],
    showCreateModal
  );

  // Alert modal state
  const [alertConfig, setAlertConfig] = useState({ show: false, message: '', type: 'success' });

  // Password visibility
  const [showGstPassword, setShowGstPassword] = useState(false);
  const [showEwbPassword, setShowEwbPassword] = useState(false);

  const showAlert = (message, type = 'success') => {
    setAlertConfig({ show: true, message, type });
  };

  const closeAlert = () => {
    setAlertConfig({ show: false, message: '', type: 'success' });
  };

  const resetForm = () => {
    setCName('');
    setCGstin('');
    setCGstUser('');
    setCGstPass('');
    setCEwbUser('');
    setCEwbPass('');
    setCEmail('');
    setCMobile('');
    setCPan('');
    setCStateCode('');
    setCAddress('');
    setCWebsite('');
    setCShortName('');
    setCFuelCard(false);
    setCSACCode('');
    setCAccountNumber('');
    setCAccountName('');
    setCIFSCCode('');
    setCBankName('');
    setCPayoutFeature(false);
  };

  const handleEditClick = (row) => {
    setEditMode(true);
    setEditCustomerId(row.id);
    setShowCreateModal(true);
    setModalLoading(false);

    // Prefill immediately and completely from the row object
    setCName(row.Name || '');
    setCGstin(row.gstin || '');
    setCGstUser(row.gst_login_username || '');
    setCGstPass(row.gst_password || '');
    setCEwbUser(row.ewb_api_username || '');
    setCEwbPass(row.ewb_api_password || '');
    setCEmail(row.email_address || '');
    setCMobile(row.mobile_number || '');
    setCPan(row.Pan_No || '');
    setCStateCode(row.State_Code ? String(row.State_Code) : '');
    setCAddress(row.Address || '');
    setCWebsite(row.Website || '');
    setCShortName(row.Company_short_name || '');
    setCFuelCard(row.fuel_card === 1);
    setCSACCode(row.SAC_Code ? String(row.SAC_Code) : '');
    setCAccountNumber(row.Account_Number || '');
    setCAccountName(row.Account_Name || '');
    setCIFSCCode(row.IFSC_Code || '');
    setCBankName(row.Bank_Name || '');
    setCPayoutFeature(row.Payout_feature === 1);
  };

  // The first 2 digits of a GSTIN are the state code, so fill it in as the GSTIN is typed
  const handleGstinChange = (value) => {
    const gstin = value.toUpperCase().replace(/[^0-9A-Z]/g, '');
    setCGstin(gstin);
    if (/^\d{2}/.test(gstin)) setCStateCode(String(parseInt(gstin.slice(0, 2), 10)));
  };

  // Banking is optional, but once any bank field is filled (or payouts are on) all of them are required
  const bankingRequired = cPayoutFeature || [cAccountName, cAccountNumber, cIFSCCode, cBankName].some(v => v.trim());

  const handleOnboardSubmit = async (e) => {
    e.preventDefault();
    // Also catches an older saved value (e.g. 5 letters) when an existing customer is edited
    if (!matches(SHORT_NAME_PATTERN, cShortName.trim())) {
      showAlert(`Company Short Name must be 1 to ${SHORT_NAME_MAX} letters only.`, 'warning');
      return;
    }
    if (cGstin && !matches(GSTIN_PATTERN, cGstin)) {
      showAlert('Enter a valid 15-character GSTIN, e.g. 07AAAAA1111A1Z1.', 'warning');
      return;
    }
    if (cMobile && !matches(MOBILE_PATTERN, cMobile)) {
      showAlert('Enter a valid 10-digit mobile number starting with 6, 7, 8 or 9.', 'warning');
      return;
    }
    if (bankingRequired) {
      if (![cAccountName, cAccountNumber, cIFSCCode, cBankName].every(v => v.trim())) {
        showAlert('Fill in all banking details: Account Name, Account Number, IFSC Code and Bank Name.', 'warning');
        return;
      }
      if (!matches(ACCOUNT_NUMBER_PATTERN, cAccountNumber)) {
        showAlert('Account Number must be 9 to 18 digits.', 'warning');
        return;
      }
      if (!matches(IFSC_PATTERN, cIFSCCode)) {
        showAlert('Enter a valid IFSC Code: 4 letters, then 0, then 6 letters or digits (e.g. SBIN0001234).', 'warning');
        return;
      }
    }
    setOnboarding(true);
    try {
      const token = localStorage.getItem('portal_token');
      const payload = {
        name: cName.trim(),
        gstin: cGstin.trim() ? cGstin.trim().toUpperCase() : null,
        gst_login_username: cGstUser.trim() || undefined,
        gst_password: cGstPass || undefined,
        ewb_api_username: cEwbUser.trim() || undefined,
        ewb_api_password: cEwbPass || undefined,
        email_address: cEmail.trim().toLowerCase(),
        mobile_number: cMobile || null,
        pan_no: cPan.trim() || undefined,
        state_code: cStateCode.trim() ? parseInt(cStateCode.trim(), 10) : undefined,
        address: cAddress.trim() || undefined,
        website: cWebsite.trim() || undefined,
        company_short_name: cShortName.trim(),
        fuel_card: cFuelCard ? 1 : 0,
        sac_code: cSACCode.trim() ? parseInt(cSACCode.trim(), 10) : undefined,
        account_number: cAccountNumber.trim() || undefined,
        account_name: cAccountName.trim() || undefined,
        ifsc_code: cIFSCCode.trim() || undefined,
        bank_name: cBankName.trim() || undefined,
        payout_feature: cPayoutFeature ? 1 : 0
      };

      if (editMode) {
        await axios.put(`${API_URL}/customers/${editCustomerId}`, payload, {
          headers: { Authorization: `Bearer ${token}` }
        });
        showAlert('Customer updated successfully!', 'success');
      } else {
        await axios.post(`${API_URL}/customers`, payload, {
          headers: { Authorization: `Bearer ${token}` }
        });
        showAlert('Customer added successfully!', 'success');
      }

      setShowCreateModal(false);
      resetForm();
      setEditMode(false);
      setEditCustomerId(null);
      fetchCustomers();
    } catch (err) {
      console.error(err);
      showAlert(err.response?.data?.message || `Failed to ${editMode ? 'update' : 'add'} customer.`, 'danger');
    } finally {
      setOnboarding(false);
    }
  };

  // Every customer is loaded once, so search, filters and totals work on the full list
  const fetchCustomers = async () => {
    try {
      const res = await axios.get(`${API_URL}/customers`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` },
        params: { limit: 1000 }
      });
      setCustomers(res.data.data || []);
      setLoadError('');
    } catch (err) {
      setLoadError(err.response?.data?.message || 'Failed to load customer list.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchCustomers();
  }, []);

  // The server refuses when anything is saved for the customer, and says what
  const handleDelete = async (row) => {
    const { isConfirmed } = await showConfirm(`${row.Name} will be deleted permanently. This can't be undone.`);
    if (!isConfirmed) return;
    setDeletingId(row.id);
    try {
      await axios.delete(`${API_URL}/customers/${encodeURIComponent(row.id)}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
      });
      setCustomers(prev => prev.filter(c => c.id !== row.id));
      showToast('Customer deleted', row.Name, 'success');
    } catch (err) {
      showMessage(err.response?.data?.message || 'Failed to delete the customer. Please try again.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleViewProfile = (row) => {
    setProfileData({ customer: row });
    setShowProfile(true);
    setBillingData(null);
    setBillingError(null);
    if (isSuperAdmin) fetchBilling(row.id);
  };

  const fetchBilling = async (customerId) => {
    setBillingLoading(true);
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/customers/${encodeURIComponent(customerId)}/billing`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setBillingData(res.data);
    } catch (err) {
      console.error('Failed to load customer billing', err);
      setBillingError(err.response?.data?.message || 'Failed to load invoices and subscription plans.');
    } finally {
      setBillingLoading(false);
    }
  };

  const formatAmount = (value) => `₹${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  const formatDate = (value) => (value ? new Date(value).toLocaleDateString('en-IN') : '-');

  const term = view.search.trim().toLowerCase();
  const rows = customers
    .filter(STATUS_FILTERS.find(s => s.value === view.status).match)
    .filter(c => !view.plan || planName(c) === view.plan)
    .filter(c => !term || [c.Name, c.id, c.gstin, c.email_address, c.mobile_number].some(v => String(v || '').toLowerCase().includes(term)));
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const start = (current - 1) * PAGE_SIZE;
  const shown = rows.slice(start, start + PAGE_SIZE);
  const plans = [...new Set(customers.map(planName))].sort((a, b) => a.localeCompare(b));
  const active = customers.filter(isActive).length;
  const stats = [
    { label: 'Total', more: ' Customers', value: customers.length, icon: Users, tone: 'primary' },
    { label: 'Active', more: ' Customers', value: active, icon: CheckCircle2, tone: 'success' },
    { label: 'Inactive', more: ' Customers', value: customers.length - active, icon: Clock, tone: 'warning' },
    { label: 'This Month', value: customers.filter(addedThisMonth).length, icon: CalendarDays, tone: 'info' }
  ];
  const canEdit = checkPermission('customers.create');

  const download = () => exportCsv('Customers', [
    { label: 'Company Name', value: c => c.Name }, { label: 'Customer ID', value: c => c.id }, { label: 'GSTIN', value: c => c.gstin },
    { label: 'Email Address', value: c => c.email_address }, { label: 'Contact No', value: c => c.mobile_number }, { label: 'Plan', value: planName },
    { label: 'Status', value: statusLabel }, { label: 'Added On', value: c => savedDate(c.created_at) }
  ], rows);

  return (
    <div className="staff-page">
      <header className="staff-head customer-head">
        <span className="staff-head-icon"><Users size={26} /></span>
        <div><h2>Customers</h2><p>Monitor client statuses, e-way/GST usage metrics, and historical logs.</p></div>
        {canEdit && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              resetForm();
              setEditMode(false);
              setEditCustomerId(null);
              setShowCreateModal(true);
            }}
          >
            <Plus size={18} /> Add Customer
          </button>
        )}
      </header>

      {loading ? <SkeletonLoader type="page" rows={6} cols={6} /> : loadError ? (
        <div className="glass-card text-center py-5" role="alert">
          <p className="text-danger">{loadError}</p>
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={fetchCustomers}>Try again</button>
        </div>
      ) : (
        <>
          <div className="customer-bar">
            <div className="staff-tools">
              <div className="staff-search">
                <Search className="tech-search-icon" size={18} />
                <input className="form-control form-control-premium" placeholder="Search company name, ID, email or GSTIN..." aria-label="Search customers" value={view.search} onChange={e => choose('search', e.target.value)} />
              </div>
              <select className="form-select form-control-premium" aria-label="Status" value={view.status} onChange={e => choose('status', e.target.value)}>
                {STATUS_FILTERS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
              <select className="form-select form-control-premium" aria-label="Plan" value={view.plan} onChange={e => choose('plan', e.target.value)}>
                <option value="">All Plans</option>
                {plans.map(plan => <option key={plan} value={plan}>{plan}</option>)}
              </select>
              <dl className="customer-stats">
                {stats.map(({ label, more, value, icon: Icon, tone }) => (
                  <div key={label} className={tone}><Icon size={20} /><div><dt>{label}{more && <span>{more}</span>}</dt><dd>{value.toLocaleString('en-IN')}</dd></div></div>
                ))}
              </dl>
              <button type="button" title="Export" aria-label="Export" className="btn staff-export" disabled={rows.length === 0} onClick={download}><Download size={17} /> <span>Export</span></button>
            </div>
          </div>

          <div className="glass-card staff-card">
            {rows.length === 0 ? (
              <div className="text-center py-5 text-muted">{customers.length === 0 ? 'No customers added yet' : 'No customers match'}</div>
            ) : (
              <>
                <div className="table-responsive staff-list customer-list">
                  <table className="table align-middle mb-0">
                    <thead><tr><th>Company Name</th><th>GSTIN</th><th>Email Address</th><th>Contact No</th><th className="staff-status">Status</th><th className="text-end">Actions</th></tr></thead>
                    <tbody>
                      {shown.map(c => (
                        <tr key={c.id}>
                          <td className="staff-name"><strong>{c.Name}</strong></td>
                          <td className="customer-line" data-label="GSTIN"><span className={`customer-gstin ${c.gstin ? '' : 'is-empty'}`}>{c.gstin || 'Not Provided'}</span></td>
                          <td className="customer-line customer-email" data-label="Email">{c.email_address || '—'}</td>
                          <td className="customer-line" data-label="Contact">{c.mobile_number || '—'}</td>
                          <td className="staff-status customer-line" data-label="Status"><span className={`tech-status ${isActive(c) ? 'success' : ''}`}>{statusLabel(c)}</span></td>
                          <td className="staff-menu">
                              <Dropdown align="end">
                                <Dropdown.Toggle as="button" type="button" bsPrefix="staff-dots" disabled={deletingId === c.id} aria-label={`More actions for ${c.Name}`}>{deletingId === c.id ? <span className="spinner-border spinner-border-sm" role="status" aria-label="Deleting" /> : <MoreVertical size={17} />}</Dropdown.Toggle>
                                {createPortal( // outside the table, which would cut it off
                                  <Dropdown.Menu className="staff-actions">
                                    <Dropdown.Item as="button" type="button" onClick={() => handleViewProfile(c)}><Eye size={17} /> View Details</Dropdown.Item>
                                    {canEdit && <Dropdown.Item as="button" type="button" onClick={() => handleEditClick(c)}><Pencil size={17} /> Edit Customer</Dropdown.Item>}
                                    <Dropdown.Item as="button" type="button" onClick={() => setReportFor(c)}><BarChart3 size={17} /> View Reports</Dropdown.Item>
                                    {isSuperAdmin && <Dropdown.Item as="button" type="button" className="is-danger" onClick={() => handleDelete(c)}><Trash2 size={17} /> Delete Customer</Dropdown.Item>}
                                  </Dropdown.Menu>,
                                  document.body
                                )}
                              </Dropdown>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <footer className="staff-foot">
                  <span>Showing {start + 1} – {start + shown.length} of {rows.length} records</span>
                  <nav aria-label="Pages">
                    <button type="button" disabled={current === 1} onClick={() => setPage(current - 1)} aria-label="Previous page"><ChevronLeft size={17} /></button>
                    {pageButtons(current, pages).map((n, i) => (n === null ? <span key={`gap-${i}`}>…</span> : (
                      <button key={n} type="button" className={n === current ? 'active' : ''} aria-current={n === current ? 'page' : undefined} onClick={() => setPage(n)}>{n}</button>
                    )))}
                    <button type="button" disabled={current === pages} onClick={() => setPage(current + 1)} aria-label="Next page"><ChevronRight size={17} /></button>
                  </nav>
                </footer>
              </>
            )}
          </div>
        </>
      )}

      {reportFor && <CustomerReport customer={reportFor} onClose={() => setReportFor(null)} />}

      {/* Drawer - Profile Detail View (Exposed on the Right) */}
      {/* Drawer - Profile Detail View (Exposed on the Right) */}
      {showProfile && createPortal(
        <>
          {/* Backdrop overlay */}
          <div
            className="modal-backdrop fade show"
            style={{ zIndex: 1040 }}
            onClick={() => {
              setShowProfile(false);
              setProfileData(null);
            }}
          />
          <div
            className="offcanvas offcanvas-end show border-start shadow-lg"
            style={{
              zIndex: 1045,
              width: '650px',
              maxWidth: '100%',
              visibility: 'visible',
              backgroundColor: 'var(--bg-secondary)',
              color: 'var(--text-primary)',
              borderColor: 'var(--border-color)',
              transition: 'transform 0.3s ease-in-out'
            }}
            role="dialog"
          >
            <div className="offcanvas-header border-bottom py-3">
              <h5 className="offcanvas-title fw-extrabold">Logistics Customer Profile</h5>
              <button
                type="button"
                className="btn-close"
                onClick={() => {
                  setShowProfile(false);
                  setProfileData(null);
                }}
              ></button>
            </div>
            <div className="offcanvas-body overflow-y-auto p-4">
              {profileLoading || !profileData ? (
                <SkeletonLoader type="lines" rows={8} />
                ) : (
                <div>
                {/* Header Details */}
                  <div className="row mb-4">
                    <div className="col-12">
                      <h3 className="fw-black mb-1 text-capitalize">{profileData.customer.Name}</h3>
                      <p className="text-muted mb-2" style={{ fontSize: '0.85rem' }}>
                        Registered: {new Date(profileData.customer.created_at).toLocaleDateString('en-IN')}
                      </p>
                      <div className="d-flex flex-column gap-1 text-muted" style={{ fontSize: '0.85rem' }}>
                        <div>GSTIN: <strong>{profileData.customer.gstin || '-'}</strong></div>
                        <div>Email: <strong>{profileData.customer.email_address}</strong></div>
                        {profileData.customer.mobile_number && <div>Mobile: <strong>{profileData.customer.mobile_number}</strong></div>}
                      </div>
                    </div>
                  </div>

                  {/* Detailed Information Card */}
                  <div className="glass-card p-3 mb-4 bg-tertiary">
                    <h6 className="fw-bold mb-4 d-flex align-items-center gap-2 border-bottom pb-3">
                      <Info size={18} className="text-primary" />
                      <span>Company & Billing Details</span>
                    </h6>
                    <div className="d-flex flex-column gap-3 text-muted" style={{ fontSize: '0.85rem' }}>
                      <div className="d-flex justify-content-between align-items-center pb-2 border-bottom border-secondary border-opacity-10">
                        <span className="text-uppercase" style={{ fontSize: '0.75rem', fontWeight: 600 }}>Short Name</span>
                        <strong className="text-body text-end">{profileData.customer.Company_short_name || '-'}</strong>
                      </div>
                      <div className="d-flex justify-content-between align-items-center pb-2 border-bottom border-secondary border-opacity-10">
                        <span className="text-uppercase" style={{ fontSize: '0.75rem', fontWeight: 600 }}>Website</span>
                        <strong className="text-body text-end">
                          {profileData.customer.Website ? (
                            <a href={profileData.customer.Website} target={profileData.customer.Website} rel="noopener noreferrer" className="text-primary text-decoration-none hover-lift">{profileData.customer.Website}</a>
                          ) : '-'}
                        </strong>
                      </div>
                      <div className="d-flex justify-content-between align-items-center pb-2 border-bottom border-secondary border-opacity-10">
                        <span className="text-uppercase" style={{ fontSize: '0.75rem', fontWeight: 600 }}>PAN Number</span>
                        <strong className="text-body text-end">{profileData.customer.Pan_No || '-'}</strong>
                      </div>
                      <div className="d-flex justify-content-between align-items-center pb-2 border-bottom border-secondary border-opacity-10">
                        <span className="text-uppercase" style={{ fontSize: '0.75rem', fontWeight: 600 }}>GST Username</span>
                        <strong className="text-body text-end">{profileData.customer.gst_login_username || '-'}</strong>
                      </div>
                      <div className="d-flex justify-content-between align-items-center pb-2 border-bottom border-secondary border-opacity-10">
                        <span className="text-uppercase" style={{ fontSize: '0.75rem', fontWeight: 600 }}>State / SAC Code</span>
                        <strong className="text-body text-end">{profileData.customer.State_Code || '-'} / {profileData.customer.SAC_Code || '-'}</strong>
                      </div>
                      <div className="d-flex justify-content-between align-items-center pb-2 border-bottom border-secondary border-opacity-10">
                        <span className="text-uppercase" style={{ fontSize: '0.75rem', fontWeight: 600 }}>Fuel Card Prog</span>
                        <strong className="text-body text-end">{profileData.customer.fuel_card === 1 ? 'Enabled' : 'Disabled'}</strong>
                      </div>
                      <div className="d-flex flex-column pb-2 border-bottom border-secondary border-opacity-10">
                        <span className="text-uppercase mb-1" style={{ fontSize: '0.75rem', fontWeight: 600 }}>Address</span>
                        <strong className="text-body">{profileData.customer.Address || '-'}</strong>
                      </div>

                      <div className="mt-3">
                        <span className="d-block text-uppercase mb-3" style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-primary)' }}>Banking & Payout</span>
                        <div className="d-flex flex-column gap-3">
                          <div className="d-flex justify-content-between align-items-center pb-2 border-bottom border-secondary border-opacity-10">
                            <span className="text-muted">Bank:</span>
                            <strong className="text-body text-end">{profileData.customer.Bank_Name || '-'}</strong>
                          </div>
                          <div className="d-flex justify-content-between align-items-center pb-2 border-bottom border-secondary border-opacity-10">
                            <span className="text-muted">A/C Number:</span>
                            <strong className="text-body text-end">{profileData.customer.Account_Number || '-'}</strong>
                          </div>
                          <div className="d-flex justify-content-between align-items-center pb-2 border-bottom border-secondary border-opacity-10">
                            <span className="text-muted">A/C Name:</span>
                            <strong className="text-body text-end">{profileData.customer.Account_Name || '-'}</strong>
                          </div>
                          <div className="d-flex justify-content-between align-items-center pb-2 border-bottom border-secondary border-opacity-10">
                            <span className="text-muted">IFSC Code:</span>
                            <strong className="text-body text-end">{profileData.customer.IFSC_Code || '-'}</strong>
                          </div>
                          <div className="d-flex justify-content-between align-items-center pb-2 border-bottom border-secondary border-opacity-10">
                            <span className="text-muted">Payout Feature:</span>
                            <strong className="text-body text-end">{profileData.customer.Payout_feature === 1 ? 'Enabled' : 'Disabled'}</strong>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Subscription plans + invoices for this customer (Super Admin only) */}
                  {isSuperAdmin && (
                    <div className="mb-4">
                      {billingLoading ? (
                        <SkeletonLoader type="lines" rows={4} />
                      ) : billingError ? (
                        <div className="alert alert-danger border-0 rounded-3 p-3" style={{ fontSize: '0.85rem' }}>{billingError}</div>
                      ) : billingData && (
                        <>
                          <div className="glass-card p-3 mb-4">
                            <h6 className="fw-bold mb-3 border-bottom pb-2">
                              Subscription Plans ({billingData.subscriptions.length})
                            </h6>
                            {billingData.subscriptions.length === 0 ? (
                              <div className="text-muted" style={{ fontSize: '0.85rem' }}>No subscription plans purchased.</div>
                            ) : (
                              <div className="table-responsive">
                                <table className="table table-sm align-middle mb-0" style={{ fontSize: '0.82rem', color: 'var(--text-primary)' }}>
                                  <thead>
                                    <tr className="text-muted">
                                      <th>Plan</th>
                                      <th>Type</th>
                                      <th>Start</th>
                                      <th>End</th>
                                      <th className="text-end">Price</th>
                                      <th>Status</th>
                                      <th>Invoice</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {billingData.subscriptions.map(s => (
                                      <tr key={s.id}>
                                        <td className="fw-semibold">{s.plan_name}</td>
                                        <td>{s.is_device_subscription === 1 ? 'Hardware' : 'Software'}</td>
                                        <td>{formatDate(s.starts_at)}</td>
                                        <td>{s.is_lifetime ? 'Lifetime' : formatDate(s.ends_at)}</td>
                                        <td className="text-end">{formatAmount(s.bought_price)}</td>
                                        <td className="text-capitalize">{s.status || '-'}</td>
                                        <td>{s.invoice_number || '-'}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>

                          <div className="glass-card p-3">
                            <h6 className="fw-bold mb-3 border-bottom pb-2">
                              Invoices ({billingData.invoices.length})
                            </h6>
                            {billingData.invoices.length === 0 ? (
                              <div className="text-muted" style={{ fontSize: '0.85rem' }}>No invoices for this customer.</div>
                            ) : (
                              <div className="table-responsive">
                                <table className="table table-sm align-middle mb-0" style={{ fontSize: '0.82rem', color: 'var(--text-primary)' }}>
                                  <thead>
                                    <tr className="text-muted">
                                      <th>Number</th>
                                      <th>Type</th>
                                      <th>Date</th>
                                      <th className="text-end">Total</th>
                                      <th className="text-end">Paid</th>
                                      <th className="text-end">Balance</th>
                                      <th>Status</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {billingData.invoices.map(inv => {
                                      const balance = Number(inv.total_amount || 0) - Number(inv.paid_amount || 0);
                                      return (
                                        <tr key={inv.id}>
                                          <td className="fw-semibold">{inv.invoice_number || '-'}</td>
                                          <td>{inv.document_type === 'proforma' ? 'Proforma' : 'Invoice'}</td>
                                          <td>{formatDate(inv.created_at)}</td>
                                          <td className="text-end">{formatAmount(inv.total_amount)}</td>
                                          <td className="text-end">{formatAmount(inv.paid_amount)}</td>
                                          <td className={`text-end ${balance > 0 ? 'text-danger' : ''}`}>{formatAmount(balance)}</td>
                                          <td className="text-capitalize">{inv.status || '-'}</td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  <div className="pt-3 border-top text-end">
                    <button
                      type="button"
                      className="btn btn-secondary px-4 w-100"
                      onClick={() => {
                        setShowProfile(false);
                        setProfileData(null);
                      }}
                    >
                      Close Profile Drawer
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </>,
        document.body
      )}

      {/* Modal - Onboard Customer */}
      {showCreateModal && createPortal(
        <div
          className="modal fade show d-block"
          style={{ backgroundColor: 'rgba(0,0,0,0.6)', zIndex: 1050, backdropFilter: 'blur(4px)' }}
          role="dialog"
        >
          <div className="modal-dialog modal-lg modal-dialog-centered">
            <div className="modal-content border-0 rounded-4 shadow modal-content-premium">
              <div className="modal-header border-bottom py-3">
                <h5 className="modal-title fw-extrabold">{editMode ? 'Edit Customer Details' : 'Add New Customer'}</h5>
                <button type="button" className="btn-close" onClick={() => guardCustomerForm(() => { setShowCreateModal(false); resetForm(); setEditMode(false); setEditCustomerId(null); })}></button>
              </div>
              <form onSubmit={handleOnboardSubmit} autoComplete="off">
                <div className="modal-body overflow-y-auto" style={{ maxHeight: 'calc(100vh - 200px)' }}>
                  {modalLoading ? (
                    <SkeletonLoader type="lines" rows={8} />
                  ) : (
                    <div className="row g-3">
                      {/* Primary Info Column */}
                      <div className="col-md-6 border-end pe-md-4" style={{ borderColor: 'var(--border-color)' }}>
                        <h6 className="fw-bold mb-3 text-primary">Primary Info</h6>

                        <div className="mb-3">
                          <label className="form-label text-muted fw-semibold" style={{ fontSize: '0.85rem' }}>Company Name <span className="text-danger">*</span></label>
                          <input
                            type="text"
                            className="form-control form-control-premium"
                            autoComplete="off"
                            value={cName}
                            onChange={(e) => setCName(e.target.value)}
                            required
                            placeholder="Hexigo Logistics"
                          />
                        </div>

                        <div className="mb-3">
                          <label className="form-label text-muted fw-semibold" style={{ fontSize: '0.85rem' }}>Company Short Name <span className="text-danger">*</span></label>
                          <input
                            type="text"
                            className="form-control form-control-premium"
                            autoComplete="off"
                            value={cShortName}
                            onChange={(e) => setCShortName(e.target.value.replace(/[^A-Za-z]/g, '').slice(0, SHORT_NAME_MAX))}
                            required
                            maxLength={SHORT_NAME_MAX}
                            placeholder="Hexi"
                          />
                          <div className="form-text" style={{ fontSize: '0.75rem' }}>Up to {SHORT_NAME_MAX} letters only, e.g. Hexi</div>
                        </div>

                        <div className="mb-3">
                          <label className="form-label text-muted fw-semibold" style={{ fontSize: '0.85rem' }}>Email Address <span className="text-danger">*</span></label>
                          <input
                            type="email"
                            className="form-control form-control-premium"
                            autoComplete="off"
                            value={cEmail}
                            onChange={(e) => setCEmail(e.target.value)}
                            required
                            placeholder="accounts@hexigo.com"
                          />
                        </div>

                        <div className="mb-3">
                          <label className="form-label text-muted fw-semibold" style={{ fontSize: '0.85rem' }}>Mobile Number (Optional)</label>
                          <input
                            type="tel"
                            inputMode="numeric"
                            className={`form-control form-control-premium ${cMobile.length === 10 && !matches(MOBILE_PATTERN, cMobile) ? 'is-invalid' : ''}`}
                            autoComplete="off"
                            maxLength={10}
                            value={cMobile}
                            onChange={(e) => setCMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                            pattern={MOBILE_PATTERN}
                            title="10-digit mobile number starting with 6, 7, 8 or 9"
                            placeholder="9876543210"
                          />
                          {cMobile.length === 10 && !matches(MOBILE_PATTERN, cMobile) && (
                            <div className="invalid-feedback">Mobile number must start with 6, 7, 8 or 9.</div>
                          )}
                        </div>

                        <div className="mb-3">
                          <label className="form-label text-muted fw-semibold" style={{ fontSize: '0.85rem' }}>Website (Optional)</label>
                          <input
                            type="url"
                            className="form-control form-control-premium"
                            autoComplete="off"
                            value={cWebsite}
                            onChange={(e) => setCWebsite(e.target.value)}
                            placeholder="https://hexigo.com"
                          />
                        </div>

                        <div className="mb-3">
                          <div className="form-check form-switch form-control-premium p-2 px-3 rounded-3 d-flex justify-content-between align-items-center" style={{ border: '1px solid var(--border-color)', height: '42px' }}>
                            <label className="form-check-label fw-semibold text-muted mb-0" htmlFor="fuelCardSwitch" style={{ fontSize: '0.85rem', cursor: 'pointer' }}>
                              Enable Fuel Card Program
                            </label>
                            <input
                              className="form-check-input ms-0"
                              type="checkbox"
                              role="switch"
                              id="fuelCardSwitch"
                              checked={cFuelCard}
                              onChange={(e) => setCFuelCard(e.target.checked)}
                              style={{ cursor: 'pointer', width: '2.2rem', height: '1.1rem' }}
                            />
                          </div>
                          <div className="form-text text-muted ms-1" style={{ fontSize: '0.7rem' }}>
                            Allows this client to use integrated fleet fuel card limits.
                          </div>
                        </div>
                      </div>

                      {/* Compliance & GST Column */}
                      <div className="col-md-6 ps-md-4">
                        <h6 className="fw-bold mb-3 text-primary">Compliance & GST Credentials (Optional)</h6>

                        <div className="mb-3">
                          <label className="form-label text-muted fw-semibold" style={{ fontSize: '0.85rem' }}>GSTIN (Optional)</label>
                          <input
                            type="text"
                            className="form-control form-control-premium"
                            autoComplete="off"
                            value={cGstin}
                            onChange={(e) => handleGstinChange(e.target.value)}
                            maxLength={15}
                            pattern={GSTIN_PATTERN}
                            title="15-character GSTIN, e.g. 07AAAAA1111A1Z1"
                            placeholder="e.g. 07AAAAA1111A1Z1"
                          />
                          {cGstin.length === 15 && !matches(GSTIN_PATTERN, cGstin) ? (
                            <div className="form-text text-danger" style={{ fontSize: '0.75rem' }}>
                              Invalid GSTIN format. Example: 07AAAAA1111A1Z1
                            </div>
                          ) : (
                            <div className="form-text text-muted" style={{ fontSize: '0.75rem' }}>
                              15-digit alphanumeric GSTIN. Current length: {cGstin.length}/15
                            </div>
                          )}
                        </div>

                        <div className="mb-3">
                          <label className="form-label text-muted fw-semibold" style={{ fontSize: '0.85rem' }}>GST Portal Username</label>
                          <input
                            type="text"
                            className="form-control form-control-premium"
                            autoComplete="off"
                            value={cGstUser}
                            onChange={(e) => setCGstUser(e.target.value)}
                            name="gst_portal_username"
                            placeholder="gst_user123"
                          />
                        </div>

                        <div className="mb-3">
                          <label className="form-label text-muted fw-semibold" style={{ fontSize: '0.85rem' }}>GST Portal Password</label>
                          <div className="position-relative">
                            <input
                              type={showGstPassword ? "text" : "password"}
                              className="form-control form-control-premium pe-5"
                              value={cGstPass}
                              onChange={(e) => setCGstPass(e.target.value)}
                              name="gst_portal_password"
                              autoComplete="new-password"
                              placeholder="••••••••"
                            />
                            <button
                              type="button"
                              className="btn position-absolute top-50 translate-middle-y end-0 text-muted px-3 border-0 bg-transparent hover-bg-fade"
                              onClick={() => setShowGstPassword(!showGstPassword)}
                              style={{ zIndex: 10 }}
                            >
                              {showGstPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                            </button>
                          </div>
                        </div>

                        {/* Made by the customer on ewaybillgst.gov.in: Registration -> For GSP -> BVM IT Consulting (WhiteBooks) */}
                        <div className="mb-3">
                          <label className="form-label text-muted fw-semibold" style={{ fontSize: '0.85rem' }}>E-Way Bill API Username</label>
                          <input
                            type="text"
                            className="form-control form-control-premium"
                            value={cEwbUser}
                            onChange={(e) => setCEwbUser(e.target.value)}
                            name="ewb_api_username"
                            autoComplete="off"
                            placeholder="ewb_api_user"
                          />
                        </div>

                        <div className="mb-3">
                          <label className="form-label text-muted fw-semibold" style={{ fontSize: '0.85rem' }}>E-Way Bill API Password</label>
                          <div className="position-relative">
                            <input
                              type={showEwbPassword ? "text" : "password"}
                              className="form-control form-control-premium pe-5"
                              value={cEwbPass}
                              onChange={(e) => setCEwbPass(e.target.value)}
                              name="ewb_api_password"
                              autoComplete="new-password"
                              placeholder="••••••••"
                            />
                            <button
                              type="button"
                              className="btn position-absolute top-50 translate-middle-y end-0 text-muted px-3 border-0 bg-transparent hover-bg-fade"
                              onClick={() => setShowEwbPassword(!showEwbPassword)}
                              style={{ zIndex: 10 }}
                              aria-label={showEwbPassword ? "Hide password" : "Show password"}
                            >
                              {showEwbPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                            </button>
                          </div>
                        </div>

                        <div className="mb-3">
                          <label className="form-label text-muted fw-semibold" style={{ fontSize: '0.85rem' }}>PAN Card No (Optional)</label>
                          <input
                            type="text"
                            className="form-control form-control-premium"
                            autoComplete="off"
                            value={cPan}
                            onChange={(e) => setCPan(e.target.value)}
                            maxLength={10}
                            placeholder="ABCDE1234F"
                          />
                        </div>

                        <div className="mb-3">
                          <label className="form-label text-muted fw-semibold" style={{ fontSize: '0.85rem' }}>State Code (Optional)</label>
                          <input
                            type="number"
                            className="form-control form-control-premium"
                            autoComplete="off"
                            value={cStateCode}
                            onChange={(e) => setCStateCode(e.target.value)}
                            readOnly={/^\d{2}/.test(cGstin)}
                            placeholder="e.g. 27"
                          />
                          {/^\d{2}/.test(cGstin) && (
                            <div className="form-text text-muted" style={{ fontSize: '0.75rem' }}>
                              Auto-filled from the first 2 digits of the GSTIN.
                            </div>
                          )}
                        </div>

                        <div className="mb-3">
                          <label className="form-label text-muted fw-semibold" style={{ fontSize: '0.85rem' }}>SAC Code (Optional)</label>
                          <input
                            type="text"
                            className="form-control form-control-premium"
                            autoComplete="off"
                            value={cSACCode}
                            onChange={(e) => setCSACCode(e.target.value)}
                            placeholder="e.g. 996719"
                          />
                        </div>
                      </div>

                      {/* Full Width Address */}
                      <div className="col-12 mt-2">
                        <hr className="my-2" style={{ borderColor: 'var(--border-color)' }} />
                        <div className="mb-2">
                          <label className="form-label text-muted fw-semibold" style={{ fontSize: '0.85rem' }}>Company Address (Optional)</label>
                          <textarea
                            className="form-control form-control-premium"
                            autoComplete="off"
                            value={cAddress}
                            onChange={(e) => setCAddress(e.target.value)}
                            rows={2}
                            placeholder="123 Logistics St, Suite 100, Sector 5..."
                          />
                        </div>
                      </div>

                      {/* Banking Details */}
                      <div className="col-12 mt-2">
                        <hr className="my-2" style={{ borderColor: 'var(--border-color)' }} />
                        <h6 className="fw-bold mb-3 text-primary mt-2">Banking Details {cPayoutFeature ? '(Required for Payouts)' : bankingRequired ? '(All fields required)' : '(Optional)'}</h6>
                        <div className="row g-3">
                          <div className="col-md-6 mb-2">
                            <label className="form-label text-muted fw-semibold" style={{ fontSize: '0.85rem' }}>Account Name</label>
                            <input
                              type="text"
                              className="form-control form-control-premium"
                              autoComplete="off"
                              value={cAccountName}
                              onChange={(e) => setCAccountName(e.target.value)}
                              placeholder="e.g. Hexigo Logistics Pvt Ltd"
                              required={bankingRequired}
                            />
                          </div>
                          <div className="col-md-6 mb-2">
                            <label className="form-label text-muted fw-semibold" style={{ fontSize: '0.85rem' }}>Account Number</label>
                            <input
                              type="text"
                              className="form-control form-control-premium"
                              autoComplete="off"
                              value={cAccountNumber}
                              onChange={(e) => setCAccountNumber(e.target.value.replace(/\D/g, ''))}
                              inputMode="numeric"
                              maxLength={18}
                              pattern={ACCOUNT_NUMBER_PATTERN}
                              title="Account Number must be 9 to 18 digits"
                              placeholder="e.g. 123456789012"
                              required={bankingRequired}
                            />
                          </div>
                          <div className="col-md-6 mb-2">
                            <label className="form-label text-muted fw-semibold" style={{ fontSize: '0.85rem' }}>IFSC Code</label>
                            <input
                              type="text"
                              className="form-control form-control-premium"
                              autoComplete="off"
                              value={cIFSCCode}
                              onChange={(e) => setCIFSCCode(e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, ''))}
                              maxLength={11}
                              pattern={IFSC_PATTERN}
                              title="4 letters, then 0, then 6 letters or digits (e.g. SBIN0001234)"
                              placeholder="e.g. HDFC0001234"
                              required={bankingRequired}
                            />
                            {cIFSCCode.length === 11 && !matches(IFSC_PATTERN, cIFSCCode) && (
                              <div className="form-text text-danger" style={{ fontSize: '0.75rem' }}>
                                Invalid IFSC: 4 letters, then 0, then 6 letters or digits.
                              </div>
                            )}
                          </div>
                          <div className="col-md-6 mb-2">
                            <label className="form-label text-muted fw-semibold" style={{ fontSize: '0.85rem' }}>Bank Name</label>
                            <input
                              type="text"
                              className="form-control form-control-premium"
                              value={cBankName}
                              onChange={(e) => setCBankName(e.target.value)}
                              placeholder="e.g. HDFC Bank"
                              required={bankingRequired}
                            />
                          </div>
                          <div className="col-md-6 mb-2">
                            <div className="form-check form-switch form-control-premium p-2 px-3 rounded-3 d-flex justify-content-between align-items-center" style={{ border: '1px solid var(--border-color)', height: '42px' }}>
                              <label className="form-check-label fw-semibold text-muted mb-0" htmlFor="payoutSwitch" style={{ fontSize: '0.85rem', cursor: 'pointer' }}>
                                Enable Payout Feature
                              </label>
                              <input
                                className="form-check-input ms-0"
                                type="checkbox"
                                role="switch"
                                id="payoutSwitch"
                                checked={cPayoutFeature}
                                onChange={(e) => setCPayoutFeature(e.target.checked)}
                                style={{ cursor: 'pointer', width: '2.2rem', height: '1.1rem' }}
                              />
                            </div>
                            <div className="form-text text-muted ms-1" style={{ fontSize: '0.7rem' }}>
                              Enables automatic payouts for this customer.
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
                <div className="modal-footer border-top py-3">
                  <button type="button" className="btn btn-secondary px-4" onClick={() => guardCustomerForm(() => { setShowCreateModal(false); resetForm(); setEditMode(false); setEditCustomerId(null); })} disabled={onboarding}>Cancel</button>
                  <button type="submit" className="btn-premium px-4" disabled={onboarding || modalLoading}>
                    {onboarding ? <><span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>{editMode ? 'Saving...' : 'Adding...'}</> : (editMode ? 'Save Changes' : 'Add Customer')}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Custom Alert Modal */}
      {alertConfig.show && createPortal(
        <div
          className="modal fade show d-block animate-fade-in"
          style={{ backgroundColor: 'rgba(0,0,0,0.6)', zIndex: 1100, backdropFilter: 'blur(4px)' }}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered" style={{ maxWidth: '380px' }}>
            <div className="modal-content border-0 rounded-4 shadow-lg modal-content-premium text-center p-4">
              <div className="d-flex justify-content-center mb-3">
                {alertConfig.type === 'success' && (
                  <div className="rounded-circle p-3 text-success d-inline-flex justify-content-center align-items-center" style={{ width: '64px', height: '64px', backgroundColor: 'rgba(25, 135, 84, 0.15)' }}>
                    <CheckCircle2 size={32} />
                  </div>
                )}
                {alertConfig.type === 'danger' && (
                  <div className="rounded-circle p-3 text-danger d-inline-flex justify-content-center align-items-center" style={{ width: '64px', height: '64px', backgroundColor: 'rgba(220, 53, 69, 0.15)' }}>
                    <AlertCircle size={32} />
                  </div>
                )}
                {alertConfig.type === 'warning' && (
                  <div className="rounded-circle p-3 text-warning d-inline-flex justify-content-center align-items-center" style={{ width: '64px', height: '64px', backgroundColor: 'rgba(255, 193, 7, 0.15)' }}>
                    <AlertCircle size={32} />
                  </div>
                )}
              </div>
              <h4 className="fw-extrabold mb-2" style={{ color: 'var(--text-primary)' }}>
                {alertConfig.type === 'success' ? 'Success!' : alertConfig.type === 'warning' ? 'Notice' : 'Error'}
              </h4>
              <p className="text-muted mb-4" style={{ fontSize: '0.92rem', lineHeight: '1.4' }}>
                {alertConfig.message}
              </p>
              <button
                type="button"
                className="btn btn-premium w-100 py-2.5 rounded-3 fw-bold animate-pulse-subtle"
                onClick={closeAlert}
              >
                Okay
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
