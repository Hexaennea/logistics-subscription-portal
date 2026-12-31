import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import Select from '../components/AppSelect';
import CreatableSelect from 'react-select/creatable';
import axios from 'axios';
import { API_URL } from '../config';
import { useAuth } from '../App';
import { ACCESSORY_TYPES, PRODUCT_TYPE_OPTIONS, categoryLabel, matchesItemType } from '../utils/itemTypes';
import { stockProblem, unitsNeeded, withStockLeft } from '../utils/itemStock';
import Swal from 'sweetalert2';
import { FileText, Plus, Eye, XCircle, AlertTriangle, FileCheck2, Loader2, Info, CreditCard, X, UserPlus, Calendar, User, List, MoreVertical, CheckCircle2, Clock, Circle, ArrowRight, ArrowLeft, Search, MessageCircle, ArrowUpDown, Edit3 } from 'lucide-react';

import InvoiceDetail from '../components/InvoiceDetail';
import InvoiceViewer from '../components/InvoiceViewer';
import { fetchInvoiceHtml } from '../utils/invoiceHtml';
import useUnsavedChanges from '../hooks/useUnsavedChanges';
import { formatINR, formatINRFull, invoiceAmountLimitError, MAX_AMOUNT } from '../utils/formatAmount';
import SkeletonLoader from '../components/SkeletonLoader';
import { dbTime, indiaTime } from '../utils/savedTime';

// Sort dropdown on the Invoices / Proformas list: borderless inside its pill, padded rounded menu
const SORT_SELECT_STYLES = {
  control: (base) => ({ ...base, minHeight: 38, border: 0, boxShadow: 'none', background: 'transparent', cursor: 'pointer' }),
  valueContainer: (base) => ({ ...base, padding: '0 2px' }),
  singleValue: (base) => ({ ...base, fontWeight: 600, fontSize: '0.875rem', color: 'var(--text-primary)' }),
  indicatorSeparator: () => ({ display: 'none' }),
  dropdownIndicator: (base) => ({ ...base, padding: '0 8px', color: 'var(--text-secondary)' }),
  menuPortal: (base) => ({ ...base, zIndex: 9999 }),
  menu: (base) => ({ ...base, minWidth: 220, marginTop: 6, borderRadius: 12, overflow: 'hidden', background: 'var(--bg-secondary)', boxShadow: '0 8px 24px rgba(15, 23, 42, 0.15)', border: '1px solid var(--border-color)' }),
  menuList: (base) => ({ ...base, padding: 6 }),
  option: (base, state) => ({
    ...base,
    padding: '9px 12px',
    borderRadius: 8,
    fontSize: '0.875rem',
    cursor: 'pointer',
    fontWeight: state.isSelected ? 600 : 400,
    backgroundColor: state.isSelected ? 'var(--bs-primary, #ea580c)' : state.isFocused ? 'var(--bg-tertiary)' : 'transparent',
    color: state.isSelected ? '#fff' : 'var(--text-primary)',
  }),
};

// Invoice-level GST fields: rate key in invoiceData, amount key in calculateTotals()
const GST_FIELDS = [
  { key: 'cgstPercentage', amountKey: 'cgst', label: 'CGST' },
  { key: 'sgstPercentage', amountKey: 'sgst', label: 'SGST' }
];

// Keeps a typed percentage within 0–100 while still allowing an empty field or partial input like "9."
const clampPercent = (value) => {
  const num = parseFloat(value);
  if (num > 100) return '100';
  if (num < 0) return '0';
  return value;
};

// GST rate of a saved invoice (resolved by the backend) for the edit form; 0% shows as an empty field
const savedGstRate = (value) => parseFloat(value) || '';

// Message modal header colour per variant; Success / Warning titles pick theirs automatically
const MODAL_HEADER_CLASS = { danger: 'bg-danger', success: 'bg-success', warning: 'bg-warning text-dark' };
const MODAL_VARIANT_BY_TITLE = { Error: 'danger', Success: 'success', Warning: 'warning' };

// Kits / packages (pages/Kits.jsx): one invoice line (e.g. "GPS Tracker") with several catalog items
// underneath (e.g. Rover + Relay + SIM). Only the invoice item panel offers it, not Create Project.
const INVOICE_PRODUCT_TYPE_OPTIONS = [...PRODUCT_TYPE_OPTIONS, { subType: 'kit', type: 'Kit', label: 'Kit / Package' }];
const isKitLine = (item) => String(item?.type || item?.item_type || '').toLowerCase() === 'kit';

// Item type saved on a kit's part row (same values the Product Type dropdown saves)
const kitPartLineType = (catalogType) => {
  const t = (catalogType || '').toLowerCase();
  if (t.includes('sim')) return 'SIM';
  if (ACCESSORY_TYPES.includes(t)) return 'Attachment';
  return 'Device';
};

// Invoices and proformas share this page; the address decides which list is shown
const listPath = (isProforma) => (isProforma ? '/proforma-invoices' : '/invoices');

export default function Invoices() {
  const { id: routeInvoiceId } = useParams();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { user, checkPermission } = useAuth();

  // Admins work with proformas only: they can create one (when their role has
  // invoices.create) and view their own, but every other action stays hidden.
  const proformaOnly = user?.role === 'Admin';
  const canCreate = !proformaOnly || checkPermission('invoices.create');

  const [activeTab, setActiveTab] = useState('view');
  const activeMainTab = proformaOnly || pathname.startsWith('/proforma-invoices') ? 'proforma' : 'invoices';
  const basePath = listPath(activeMainTab === 'proforma');
  const [selectedInvoice, setSelectedInvoice] = useState(null);
  const [viewingInvoiceId, setViewingInvoiceId] = useState(null);
  const [invoiceView, setInvoiceView] = useState(null);

  const [invoices, setInvoices] = useState([]);
  const [loadingInvoices, setLoadingInvoices] = useState(true);
  const [activeStatusTab, setActiveStatusTab] = useState(activeMainTab === 'proforma' ? 'All' : 'All Invoices');
  const [searchTerm, setSearchTerm] = useState('');
  const [sortBy, setSortBy] = useState('date_desc');

  // Convert Proforma Modal State
  const [showConvertModal, setShowConvertModal] = useState(false);
  const [proformaToConvert, setProformaToConvert] = useState(null);
  const [convertingProforma, setConvertingProforma] = useState(false);

  // Create Invoice State
  const [editInvoiceId, setEditInvoiceId] = useState(null);
  const [customers, setCustomers] = useState([]);
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [customerDetails, setCustomerDetails] = useState(null);
  const [lockError, setLockError] = useState(null);
  const [lineItems, setLineItems] = useState([]);
  // Kit lines whose "Split up" (the items inside the kit) is open in the item list
  const [openKitSplits, setOpenKitSplits] = useState({});
  const [itemOptions, setItemOptions] = useState({ plans: [], devices: [] });

  const [invoiceData, setInvoiceData] = useState({
    documentType: 'invoice',
    date: new Date().toLocaleDateString('en-GB'),
    validUntil: '',
    customerReference: '',
    clientName: '',
    companyName: '',
    gstNo: '',
    placeOfSupply: '',
    companyGstNo: '',
    address: '',
    phone: '',
    email: '',
    discountPercentage: 0,
    roundOff: '',
    cgstPercentage: '',
    sgstPercentage: ''
  });

  const [discountType, setDiscountType] = useState('global'); // 'global' or 'item'
  const [itemDiscounts, setItemDiscounts] = useState({}); // { itemId: percentage }

  // Invoice-Level Discount State
  const [showInvoiceDiscount, setShowInvoiceDiscount] = useState(false);
  const [invoiceDiscountType, setInvoiceDiscountType] = useState('percentage'); // 'percentage' or 'fixed'
  const [invoiceDiscountValue, setInvoiceDiscountValue] = useState('');

  // Optional custom Terms & Conditions for the PDF (null = the template's default terms are printed)
  const [customTerms, setCustomTerms] = useState(null);
  const [loadingTerms, setLoadingTerms] = useState(false);
  const defaultTermsRef = useRef(null);

  // Invoice that was open when the create/edit form was opened — the form's Back button returns to it
  const formReturnRef = useRef(null);

  // Leaving the create/edit form with unsaved changes asks to discard them first
  const { guard: guardInvoiceForm, markClean: markInvoiceFormClean } = useUnsavedChanges(
    [selectedCustomer, invoiceData, lineItems, customTerms, showInvoiceDiscount, invoiceDiscountType, invoiceDiscountValue],
    activeTab === 'create'
  );

  const [generating, setGenerating] = useState(false);
  const [previewGenerating, setPreviewGenerating] = useState(false);
  const [showOverrideDetails, setShowOverrideDetails] = useState(false);
  // Invoice Builder UI State
  const [showAddItemPanel, setShowAddItemPanel] = useState(false);
  const [editingItemIndex, setEditingItemIndex] = useState(null);

  // Constants
  const [serviceOptions, setServiceOptions] = useState(['Installation', 'Device Configuration', 'SIM Activation', 'Maintenance', 'AMC', 'Repair', 'Consultation', 'Custom Service']);
  const UNIT_OPTIONS = ['Piece', 'Meter', 'Set', 'Pair', 'Box', 'Pack', 'Kg', 'Litre', 'Service', 'Year', 'Month', 'Charge'];

  const selectStyles = {
    control: (base, state) => ({
      ...base,
      borderRadius: '0.75rem',
      borderColor: state.isFocused ? '#ea580c' : '#dee2e6',
      boxShadow: state.isFocused ? '0 0 0 3px rgba(234, 88, 12,0.15)' : 'none',
      '&:hover': { borderColor: '#ea580c' },
      minHeight: '42px',
      fontSize: '0.95rem'
    }),
    menuPortal: base => ({ ...base, zIndex: 9999 }),
    // One-line placeholder so a long hint can't wrap and push the caret onto another line on phones
    placeholder: base => ({ ...base, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }),
    option: (base, state) => ({
      ...base,
      backgroundColor: state.isSelected ? '#ea580c' : state.isFocused ? '#f3f4f6' : 'white',
      color: state.isSelected ? 'white' : '#1f2937',
      opacity: state.isDisabled ? 0.55 : 1,
      fontSize: '0.9rem', padding: '8px 12px', cursor: state.isDisabled ? 'not-allowed' : 'pointer'
    })
  };

  const DEFAULT_DRAFTS = {
    product: { category: 'product', subType: 'device', type: 'Device', description: '', device_id: null, catalogPrice: '', unitPrice: '', itemDiscountType: 'percentage', itemDiscountValue: '', quantity: 1, unit: 'Piece', validityPeriod: '1 Year', showDiscountOnPdf: true, hsn_sac: '' },
    service: { category: 'service', subType: null, type: 'Service', description: '', device_id: null, catalogPrice: '', unitPrice: '', itemDiscountType: 'percentage', itemDiscountValue: '', quantity: 1, unit: 'Service', validityPeriod: '', showDiscountOnPdf: true, hsn_sac: '' },
    subscription: { category: 'subscription', subType: null, type: 'Subscription', description: '', device_id: null, catalogPrice: '', unitPrice: '', itemDiscountType: 'percentage', itemDiscountValue: '', quantity: 1, unit: 'Year', validityPeriod: '1 Year', showDiscountOnPdf: true, hsn_sac: '' },
    other: { category: 'other', subType: null, type: 'Other', description: '', device_id: null, catalogPrice: '', unitPrice: '', itemDiscountType: 'percentage', itemDiscountValue: '', quantity: 1, unit: 'Charge', validityPeriod: '', showDiscountOnPdf: true, hsn_sac: '' }
  };

  const [categoryDrafts, setCategoryDrafts] = useState(DEFAULT_DRAFTS);
  const [addItemForm, setAddItemForm] = useState(DEFAULT_DRAFTS.product);

  const resetAddItemForm = () => {
    setCategoryDrafts(DEFAULT_DRAFTS);
    setAddItemForm(DEFAULT_DRAFTS.product);
  };

  // GST typed in the item panel stays a draft until "Save Changes" / "Add Item" is clicked
  const [gstDraft, setGstDraft] = useState({});

  // Opens the add/edit item panel: index = line being edited (null = new item), draft = its form values
  const openItemPanel = (index = null, draft = null) => {
    if (draft) {
      setAddItemForm(draft);
      setCategoryDrafts({ ...DEFAULT_DRAFTS, [draft.category]: draft });
    } else {
      resetAddItemForm();
    }
    setGstDraft(Object.fromEntries(GST_FIELDS.map(({ key }) => [key, invoiceData[key]])));
    setEditingItemIndex(index);
    setShowAddItemPanel(true);
    fetchItemOptions(); // stock may have changed since the page was opened
  };

  const updateAddItemForm = (updater) => {
    setAddItemForm(prev => {
      const next = typeof updater === 'function' ? updater(prev) : { ...prev, ...updater };
      setCategoryDrafts(drafts => ({
        ...drafts,
        [next.category]: next
      }));
      return next;
    });
  };

  const handleCategorySwitch = (targetCatId) => {
    if (addItemForm.category === targetCatId) return;
    setCategoryDrafts(prevDrafts => {
      const updatedDrafts = {
        ...prevDrafts,
        [addItemForm.category]: addItemForm
      };
      const targetForm = updatedDrafts[targetCatId] || DEFAULT_DRAFTS[targetCatId];
      setAddItemForm(targetForm);
      return updatedDrafts;
    });
  };

  const mapTypeToMeta = (type) => {
    const t = (type || '').toLowerCase();
    if (t === 'kit') return { category: 'product', subType: 'kit' };
    if (t === 'subscription') return { category: 'subscription', subType: null };
    if (t === 'service') return { category: 'service', subType: null };
    if (t === 'other') return { category: 'other', subType: null };
    if (ACCESSORY_TYPES.includes(t)) return { category: 'product', subType: 'attachment' };
    if (t === 'sim' || t === 'sim card') return { category: 'product', subType: 'sim' };
    return { category: 'product', subType: 'device' };
  };

  const getCategoryBadge = (item) => {
    const t = (item.type || '').toLowerCase();
    if (t === 'kit') return { label: 'Kit', color: '#b45309', bg: '#fffbeb' };
    if (t === 'subscription') return { label: 'Subscription', color: '#ea580c', bg: '#fff1e8' };
    if (t === 'service') return { label: 'Service', color: '#0891b2', bg: '#ecfeff' };
    if (ACCESSORY_TYPES.includes(t) || item.subType === 'attachment') return { label: 'Accessory', color: '#059669', bg: '#f0fdf4' };
    if (t === 'other') return { label: 'Other', color: '#78716c', bg: '#f5f5f4' };
    if (t === 'sim' || item.subType === 'sim') return { label: 'SIM', color: '#7c3aed', bg: '#faf5ff' };
    return { label: 'Product', color: '#2563eb', bg: '#eff6ff' };
  };

  // Payment State
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [paymentData, setPaymentData] = useState({ invoiceId: null, amount: '', paymentDate: new Date().toISOString().split('T')[0], transactionId: '', receipt: null });
  const [recordingPayment, setRecordingPayment] = useState(false);
  const [previewDocUrl, setPreviewDocUrl] = useState(null);
  const [togglingConfirmId, setTogglingConfirmId] = useState(null);
  const togglingConfirmRef = useRef(false);

  // Assign Roles State
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [assigningRoles, setAssigningRoles] = useState(false);
  const [assignData, setAssignData] = useState({ invoiceId: null, coordinatorId: '', coordinatorEta: '', developerId: '', developerEta: '', has_device: 0, has_subscription: 0 });

  // Chat State
  const [activeChatInvoice, setActiveChatInvoice] = useState(null);

  // Transactions State
  const [showTransactionsModal, setShowTransactionsModal] = useState(false);
  const [transactions, setTransactions] = useState([]);
  const [loadingTransactions, setLoadingTransactions] = useState(false);

  // Custom Modal State (modalBusy: the confirm action is still running)
  const [modalConfig, setModalConfig] = useState({ show: false, title: '', message: '', isConfirm: false, onConfirm: null });
  const [modalBusy, setModalBusy] = useState(false);

  // Dropdown State
  const [openDropdownId, setOpenDropdownId] = useState(null);

  useEffect(() => {
    const handleClickOutside = () => setOpenDropdownId(null);
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, []);

  const handleViewTransactions = async (invoiceId) => {
    setShowTransactionsModal(true);
    setLoadingTransactions(true);
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/payments/invoice/${invoiceId}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setTransactions(res.data.payments || []);
    } catch (err) {
      console.error('Failed to fetch transactions', err);
      showError('Transactions Not Loaded', 'Failed to fetch transactions');
    } finally {
      setLoadingTransactions(false);
    }
  };

  // `variant` colours the header; by default it follows the Success / Warning title
  const showModal = (title, message, isConfirm = false, onConfirm = null, variant = MODAL_VARIANT_BY_TITLE[title]) => {
    setModalConfig({ show: true, title, message, isConfirm, onConfirm, variant });
  };
  // Error modal titled with what failed (e.g. "Duplicate Failed") instead of a generic "Error"
  const showError = (title, message) => showModal(title, message, false, null, 'danger');

  // The customer still holds this plan on another invoice (message from the server names it)
  const showSubscriptionOnOtherInvoice = (message) => showModal('Subscription Already Invoiced', message, false, null, 'warning');

  // New invoice, Subscription category only: a plan the customer still holds on another invoice is not
  // added again (see findSubscriptionOnOtherInvoice on the server). Returns true when the line was refused.
  // Editing an invoice is not checked; generating a new invoice is checked again on the server.
  const subscriptionAlreadyInvoiced = async (item) => {
    if (editInvoiceId || item.category !== 'subscription' || !selectedCustomer) return false;
    try {
      const token = localStorage.getItem('portal_token');
      await axios.post(`${API_URL}/invoices/subscription-check`, {
        customerId: selectedCustomer,
        items: [{ type: 'Subscription', device_id: item.device_id || null, name: item.description, description: item.description }]
      }, { headers: { Authorization: `Bearer ${token}` } });
      return false;
    } catch (err) {
      if (err.response?.data?.existingInvoice) {
        showSubscriptionOnOtherInvoice(err.response.data.message);
        return true;
      }
      console.error('Failed to check the subscription plan', err);
      return false;
    }
  };

  const closeModal = () => {
    setModalConfig({ show: false, title: '', message: '', isConfirm: false, onConfirm: null });
  };

  // Keeps the confirm modal open with a spinner until its action finishes. The modal is then closed
  // unless the action already replaced it (e.g. with an error message).
  const runModalConfirm = async () => {
    const config = modalConfig;
    setModalBusy(true);
    try {
      await config.onConfirm();
    } finally {
      setModalBusy(false);
      setModalConfig(prev => (prev === config ? { show: false, title: '', message: '', isConfirm: false, onConfirm: null } : prev));
    }
  };

  const loadDefaultTerms = async () => {
    if (defaultTermsRef.current === null) {
      setLoadingTerms(true);
      try {
        const token = localStorage.getItem('portal_token');
        const res = await axios.get(`${API_URL}/invoices/default-terms`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        defaultTermsRef.current = res.data?.terms || '';
      } catch (err) {
        console.error('Failed to load default terms', err);
        showError('Terms Not Loaded', 'Failed to load the default Terms & Conditions');
        return null;
      } finally {
        setLoadingTerms(false);
      }
    }
    return defaultTermsRef.current;
  };

  const resetTermsToDefault = async () => {
    const terms = await loadDefaultTerms();
    if (terms !== null) setCustomTerms(terms);
  };

  // Clears the create/edit form (after saving it or leaving it)
  const resetInvoiceForm = () => {
    setEditInvoiceId(null);
    setSelectedCustomer('');
    setCustomerDetails(null);
    setLineItems([]);
    setShowAddItemPanel(false);
    setEditingItemIndex(null);
    setCustomTerms(null);
    setActiveTab('view');
  };

  // Form Back button: return to the invoice that was open before, otherwise to the list
  const handleFormBack = () => {
    const returnTo = formReturnRef.current;
    formReturnRef.current = null;
    resetInvoiceForm();
    if (returnTo) {
      setSelectedInvoice(invoices.find(i => String(i.id) === String(returnTo.id)) || returnTo);
      navigate(`${basePath}/${returnTo.id}`);
    } else {
      setSelectedInvoice(null);
      navigate(basePath);
    }
  };

  const fetchItemOptions = async () => {
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/invoices/item-options`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setItemOptions(res.data);
    } catch (err) {
      console.error('Failed to fetch item options', err);
    }
  };

  useEffect(() => {
    fetchInvoices();
    fetchCustomers();
    fetchItemOptions();
  }, []);

  // Switching between Invoices and Proforma Invoices: show the whole list and leave an open form
  useEffect(() => {
    setActiveStatusTab(activeMainTab === 'proforma' ? 'All' : 'All Invoices');
    if (activeTab === 'create') {
      formReturnRef.current = null;
      resetInvoiceForm();
    }
  }, [activeMainTab]);

  useEffect(() => {
    if (routeInvoiceId && invoices.length > 0) {
      const found = invoices.find(i => i.id === routeInvoiceId || i.invoice_number === routeInvoiceId);
      if (found) {
        setSelectedInvoice(found);
        setActiveTab('view');
        // Older links open proformas under /invoices: move them to their own address
        const foundIsProforma = found.document_type === 'proforma';
        if (foundIsProforma !== (activeMainTab === 'proforma')) {
          navigate(`${listPath(foundIsProforma)}/${routeInvoiceId}${search}`, { replace: true });
        }
      }
    } else if (!routeInvoiceId && selectedInvoice) {
      setSelectedInvoice(null);
    }
  }, [routeInvoiceId, invoices]);

  const fetchInvoices = async () => {
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/invoices`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setInvoices(res.data || []);
      return res.data || [];
    } catch (err) {
      console.error('Failed to fetch invoices', err);
      return [];
    } finally {
      setLoadingInvoices(false);
    }
  };

  const fetchCustomers = async () => {
    try {
      const token = localStorage.getItem('portal_token');
      // Pass a high limit to get all customers for the dropdown
      const res = await axios.get(`${API_URL}/customers?limit=1000`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setCustomers(res.data.data || []);
    } catch (err) {
      console.error('Failed to fetch customers', err);
    }
  };


  const unlockCustomer = async (customerId) => {
    try {
      const token = localStorage.getItem('portal_token');
      await axios.post(`${API_URL}/invoices/unlock/${customerId}`, {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
    } catch (err) {
      console.error('Failed to unlock customer', err);
    }
  };

  const handleCustomerChange = async (selectedOptionOrEvent) => {
    const customerId = selectedOptionOrEvent?.value !== undefined
      ? selectedOptionOrEvent.value
      : (selectedOptionOrEvent?.target?.value || '');

    setLockError(null);
    setSelectedCustomer(customerId);
    setLineItems([]);
    setShowAddItemPanel(false);
    setEditingItemIndex(null);

    if (!customerId) {
      setCustomerDetails(null);
      setInvoiceData(prev => ({
        ...prev,
        clientName: '',
        companyName: '',
        gstNo: '',
        companyGstNo: '',
        address: '',
        phone: '',
        email: '',
      }));
      return;
    }

    const cDetails = customers.find(c => String(c.id) === String(customerId));
    setCustomerDetails(cDetails);

    // Auto-fill some data
    setInvoiceData(prev => ({
      ...prev,
      clientName: cDetails?.Name || '',
      companyName: cDetails?.Company_short_name || cDetails?.Name || '',
      gstNo: cDetails?.gstin || '',
      companyGstNo: cDetails?.gstin || '',
      address: cDetails?.Address || '',
      phone: cDetails?.mobile_number || cDetails?.Contact_Number || '',
      email: cDetails?.email_address || '',
    }));

    setLockError(null);
  };

  // items/rates default to the form state; pass drafts to check totals before they're saved
  const calculateTotals = (items = lineItems, rates = invoiceData) => {
    let grossItemSubtotal = 0;
    let totalItemDiscounts = 0;

    const processedItems = items.filter(i => i.description).map(item => {
      const qty = parseInt(item.quantity || 1, 10);
      const catP = item.catalogPrice > 0 ? parseFloat(item.catalogPrice) : (parseFloat(item.unitPrice) > 0 ? parseFloat(item.unitPrice) : 0);
      const itemGross = catP * qty;

      let discType = item.itemDiscountType || 'percentage';
      let discVal = parseFloat(item.itemDiscountValue) || 0;
      let discAmt = 0;
      let discPct = 0;

      if (discVal > 0) {
        if (discType === 'percentage') {
          discAmt = itemGross * (discVal / 100);
          discPct = discVal;
        } else {
          discAmt = Math.min(itemGross, discVal);
          discPct = itemGross > 0 ? (discAmt / itemGross) * 100 : 0;
        }
      } else if (item.catalogPrice > 0 && parseFloat(item.unitPrice) < item.catalogPrice && item.showDiscountOnPdf !== false) {
        const unitP = parseFloat(item.unitPrice || 0);
        discAmt = (catP - unitP) * qty;
        discPct = catP > 0 ? ((catP - unitP) / catP) * 100 : 0;
        discType = 'fixed';
        discVal = discAmt;
      } else if (discountType === 'item' && itemDiscounts[item.id]) {
        discPct = parseFloat(itemDiscounts[item.id]) || 0;
        discAmt = itemGross * (discPct / 100);
        discType = 'percentage';
        discVal = discPct;
      }

      const itemNet = Math.max(0, itemGross - discAmt);
      grossItemSubtotal += itemGross;
      totalItemDiscounts += discAmt;

      return {
        ...item,
        catalogPrice: catP,
        grossTotal: itemGross,
        discountType: discType,
        discountValue: discVal,
        discountAmount: discAmt,
        discountPercentage: discPct,
        netAmount: itemNet
      };
    });

    const subtotalAfterItemDiscounts = Math.max(0, grossItemSubtotal - totalItemDiscounts);

    // Invoice-Level Discount
    let invDiscAmt = 0;
    const invDiscVal = parseFloat(invoiceDiscountValue) || 0;
    if (showInvoiceDiscount && invDiscVal > 0) {
      if (invoiceDiscountType === 'percentage') {
        invDiscAmt = subtotalAfterItemDiscounts * (invDiscVal / 100);
      } else {
        invDiscAmt = Math.min(subtotalAfterItemDiscounts, invDiscVal);
      }
    } else if (discountType === 'global' && parseFloat(rates.discountPercentage) > 0) {
      const globalPct = parseFloat(rates.discountPercentage);
      invDiscAmt = subtotalAfterItemDiscounts * (globalPct / 100);
    }

    const taxableAmount = Math.max(0, subtotalAfterItemDiscounts - invDiscAmt);

    const cgstPct = parseFloat(rates.cgstPercentage) || 0;
    const sgstPct = parseFloat(rates.sgstPercentage) || 0;
    const cgst = parseFloat((taxableAmount * (cgstPct / 100)).toFixed(2));
    const sgst = parseFloat((taxableAmount * (sgstPct / 100)).toFixed(2));

    const rawGrandTotal = taxableAmount + cgst + sgst;
    const roundOff = parseFloat(rates.roundOff || 0);
    const roundedGrandTotal = rawGrandTotal + roundOff;

    return {
      itemsCount: processedItems.length,
      grossSubtotal: grossItemSubtotal.toFixed(2),
      catalogPriceTotal: grossItemSubtotal.toFixed(2),
      price: subtotalAfterItemDiscounts.toFixed(2),
      totalItemDiscounts: totalItemDiscounts.toFixed(2),
      subtotalAfterItemDiscounts: subtotalAfterItemDiscounts.toFixed(2),
      showInvoiceDiscount,
      invoiceDiscountType,
      invoiceDiscountValue: invDiscVal,
      invoiceDiscountAmount: invDiscAmt.toFixed(2),
      discountValue: (totalItemDiscounts + invDiscAmt).toFixed(2),
      taxableAmount: taxableAmount.toFixed(2),
      cgstPercentage: cgstPct,
      sgstPercentage: sgstPct,
      cgst: cgst.toFixed(2),
      sgst: sgst.toFixed(2),
      total: rawGrandTotal.toFixed(2),
      cgstGrandTotal: cgst.toFixed(2),
      sgstGrandTotal: sgst.toFixed(2),
      grandTotal: rawGrandTotal.toFixed(2),
      roundOff: roundOff.toFixed(2),
      netTotal: roundedGrandTotal.toFixed(2),
      processedItems
    };
  };

  // Invoice currently open in the edit form; once assigned, its items can no longer be added to
  const editingInvoice = editInvoiceId ? invoices.find(i => String(i.id) === String(editInvoiceId)) : null;
  // Editing an existing line and picking its own item again keeps the rate saved on that line
  // (new lines, or a different item, take today's catalog price)
  const savedLineRate = (itemId, itemName) => {
    const original = editingItemIndex !== null ? lineItems[editingItemIndex] : null;
    if (!original) return null;
    const sameItem = original.device_id ? String(original.device_id) === String(itemId) : original.description === itemName;
    return sameItem ? parseFloat(original.catalogPrice || original.unitPrice || 0) : null;
  };

  // Once a payment is recorded, item prices/quantities are fixed and only discounts can change;
  // the discount can't take the total below what's already been paid (i.e. at most the outstanding amount)
  const paidOnEditingInvoice = parseFloat(editingInvoice?.paid_amount || 0);
  const invoicePaid = paidOnEditingInvoice > 0;
  // Lines saved before the payment keep their item/qty/rate; new lines added after it are fully editable
  const isPaidLine = (item) => invoicePaid && !!item?.savedLine;
  const priceLocked = editingItemIndex !== null && isPaidLine(lineItems[editingItemIndex]);
  const outstandingOnEditingInvoice = Math.max(0, parseFloat(editingInvoice?.total_amount || 0) - paidOnEditingInvoice);
  const discountExceedsOutstanding = (totals) => invoicePaid && parseFloat(totals.netTotal) < paidOnEditingInvoice - 0.005;
  const outstandingDiscountMessage = () =>
    `A payment of ₹${paidOnEditingInvoice.toFixed(2)} is already recorded. The extra discount can be at most the outstanding amount (₹${outstandingOnEditingInvoice.toFixed(2)}), so the total can't go below ₹${paidOnEditingInvoice.toFixed(2)}.`;
  // Items stay locked once a Developer is assigned. An Admin doesn't lock them: saving the
  // edit removes the coordinator assignment instead (PUT /invoices/:id), to be assigned again
  const itemsLocked = !!editingInvoice?.assigned_developer_id;

  // Stock left for the item panel. Units already on a saved invoice may have been given to it and left
  // the stock, so those devices stay selectable and the server checks them.
  const otherLines = lineItems.filter((_, index) => index !== editingItemIndex);
  const savedDevices = new Set(unitsNeeded(lineItems.filter(item => item.savedLine)).keys());

  const buildPayload = () => {
    const totals = calculateTotals();
    const isProforma = activeMainTab === 'proforma';

    const items = totals.processedItems.flatMap((item, index) => {
      const quantity = parseInt(item.quantity || 1, 10);
      const line = {
        type: item.type || 'Device',
        device_id: item.device_id || null,
        name: item.description || 'Item',
        description: item.description || 'Item',
        quantity,
        unit: item.unit || 'Piece',
        catalogPrice: item.catalogPrice,
        unitPrice: item.catalogPrice,
        discountType: item.discountType,
        discountValue: item.discountValue,
        discountAmount: item.discountAmount,
        discountPercentage: item.discountPercentage,
        netAmount: item.netAmount,
        price: item.netAmount,
        totalPrice: item.netAmount,
        validityPeriod: item.validityPeriod || '',
        showDiscountOnPdf: item.showDiscountOnPdf !== false,
        hsn_sac: item.hsn_sac || item.hsnSac || null
      };
      if (!isKitLine(item)) return [line];

      // Kit: the kit line carries the name and price; each part follows as its own row (price 0)
      // so stock, device registration and quotas count the real items. The PDF prints only the kit line.
      const kitKey = `kit-${index}`;
      const parts = (item.kitComponents || []).map(part => ({
        type: kitPartLineType(part.type),
        device_id: part.device_id || null,
        name: part.name || 'Item',
        description: part.name || 'Item',
        quantity: quantity * (parseInt(part.quantity, 10) || 1),
        unit: part.unit || 'Piece',
        catalogPrice: 0,
        unitPrice: 0,
        discountType: 'percentage',
        discountValue: 0,
        discountAmount: 0,
        discountPercentage: 0,
        netAmount: 0,
        price: 0,
        totalPrice: 0,
        validityPeriod: '',
        showDiscountOnPdf: false,
        hsn_sac: part.hsn_code || null,
        category: part.type || null,
        kit_id: item.kit_id || null,
        parentKey: kitKey
      }));
      return [{ ...line, device_id: null, kit_id: item.kit_id || null, kitKey, showSplitOnPdf: !!item.showSplitOnPdf }, ...parts];
    });

    return {
      documentType: isProforma ? 'proforma' : 'invoice',
      customerId: selectedCustomer,
      validUntil: invoiceData.validUntil || null,
      customerReference: invoiceData.customerReference || null,
      ...invoiceData,
      items,
      invoiceDiscountType: totals.showInvoiceDiscount ? totals.invoiceDiscountType : 'none',
      invoiceDiscountValue: totals.showInvoiceDiscount ? totals.invoiceDiscountValue : 0,
      invoiceDiscountAmount: parseFloat(totals.invoiceDiscountAmount),
      itemDiscountsTotal: parseFloat(totals.totalItemDiscounts),
      grossSubtotal: parseFloat(totals.grossSubtotal),
      ...totals,
      termsAndConditions: customTerms,
      // Payments already received on the invoice being edited (shown as Amount Paid / Balance Due)
      paidAmount: parseFloat(editingInvoice?.paid_amount || 0)
    };
  };

  const handlePreview = async () => {
    if (!selectedCustomer) return;
    const previewItems = lineItems.filter(i => i.description);
    if (previewItems.length === 0) {
      showModal('Warning', 'Please add at least one item to invoice.');
      return;
    }

    // Validate line items
    for (let i = 0; i < previewItems.length; i++) {
      const item = previewItems[i];
      if (!item.description || !item.quantity || (item.unitPrice === '' || item.unitPrice === null || item.unitPrice === undefined)) {
        showModal('Warning', `Please fill Description, Qty and Price for item #${i + 1}`);
        return;
      }
    }
    const previewLimitError = invoiceAmountLimitError(calculateTotals());
    if (previewLimitError) {
      showModal('Warning', previewLimitError);
      return;
    }

    setPreviewGenerating(true);
    try {
      const payload = buildPayload();
      const token = localStorage.getItem('portal_token');
      const res = await axios.post(`${API_URL}/invoices/preview`, payload, {
        headers: { Authorization: `Bearer ${token}` }
      });

      let rawBase64 = res.data.pdfBase64 || '';
      if (!rawBase64 && res.data.url && res.data.url.includes('base64,')) {
        rawBase64 = res.data.url.split('base64,')[1];
      }

      if (rawBase64) {
        const cleaned = rawBase64.replace(/\s/g, '');
        const binaryStr = atob(cleaned);
        const bytes = new Uint8Array(binaryStr.length);
        for (let i = 0; i < binaryStr.length; i++) {
          bytes[i] = binaryStr.charCodeAt(i);
        }
        const blob = new Blob([bytes], { type: 'application/pdf' });
        const blobUrl = URL.createObjectURL(blob);
        setPreviewDocUrl(blobUrl);
      } else if (res.data.url) {
        setPreviewDocUrl(res.data.url);
      }
    } catch (err) {
      showError('Preview Failed', err.response?.data?.message || 'Failed to generate invoice preview.');
      console.error('Preview Generation Error:', err);
    } finally {
      setPreviewGenerating(false);
    }
  };

  const handleRegenerateAssigned = async (inv) => {
    showModal('Processing', 'Regenerating invoice PDF...', false);
    try {
      const token = localStorage.getItem('portal_token');
      await axios.post(`${API_URL}/invoices/${inv.id}/regenerate-pdf`, {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      closeModal();
      showModal('Success', 'Invoice PDF regenerated successfully!');
      fetchInvoices();
    } catch (err) {
      console.error(err);
      closeModal();
      showError('PDF Regeneration Failed', 'Failed to regenerate invoice PDF');
    }
  };

  const handleMarkAsRead = async (id) => {
    try {
      const token = localStorage.getItem('portal_token');
      await axios.put(`${API_URL}/invoices/${id}/mark-read`, {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setInvoices(prev => prev.map(inv => {
        if (inv.id === id) {
          return { ...inv, unread_chat_count: 0 };
        }
        return inv;
      }));
    } catch (err) {
      console.error('Failed to mark chat as read:', err);
    }
  };

  const handleConvertProforma = async (proforma) => {
    if (!proforma) return;
    setConvertingProforma(true);
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.post(`${API_URL}/invoices/${proforma.id}/convert`, {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      showModal('Success', `Proforma ${proforma.invoice_number} converted to Invoice ${res.data.invoiceNumber}!`);
      setShowConvertModal(false);
      setProformaToConvert(null);
      const latest = await fetchInvoices();
      const newInv = latest.find(i => String(i.id) === String(res.data.invoiceId) || i.invoice_number === res.data.invoiceNumber);
      if (newInv) {
        setSelectedInvoice(newInv);
        setActiveTab('view');
        // Keep the URL on the new invoice, or the route sync re-opens the proforma on the next refresh
        navigate(`/invoices/${newInv.id}`, { replace: true });
      }
    } catch (err) {
      console.error('Error converting proforma:', err);
      if (err.response?.data?.missingItems && err.response.data.missingItems.length > 0) {
        const itemNames = err.response.data.missingItems.map(m => `• ${m.description} (${m.item_type || 'Item'})`).join('<br/>');
        Swal.fire({
          icon: 'warning',
          title: 'Tax Classification Required',
          html: `<div style="text-align: left;"><p>Cannot convert to final invoice yet. The following line items are missing HSN/SAC tax classification:</p><div style="background:#fff5f5; border:1px solid #fecaca; padding:10px 14px; border-radius:8px; font-weight:600; color:#991b1b; margin-top:8px;">${itemNames}</div><p style="font-size:0.82rem; color:#666; margin-top:12px;">Please edit the proforma line items to add HSN/SAC codes before converting.</p></div>`,
          confirmButtonText: 'Got it'
        });
      } else {
        showError('Conversion Failed', err.response?.data?.message || 'Failed to convert proforma to invoice');
      }
    } finally {
      setConvertingProforma(false);
    }
  };

  const handleDuplicateProforma = async (proforma) => {
    if (!proforma) return;
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.post(`${API_URL}/invoices/${proforma.id}/duplicate`, {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      showModal('Success', `Proforma duplicated successfully as ${res.data.invoiceNumber}`);
      await fetchInvoices();
    } catch (err) {
      console.error('Error duplicating proforma:', err);
      showError('Duplicate Failed', err.response?.data?.message || 'Failed to duplicate proforma');
    }
  };

  const handleEditInvoice = async (inv) => {
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/invoices/${inv.id}/items`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const items = res.data;

      setEditInvoiceId(inv.id);
      setSelectedCustomer(inv.customer_id);

      const cDetails = customers.find(c => String(c.id) === String(inv.customer_id));
      setCustomerDetails(cDetails);

      setInvoiceData({
        date: new Date().toLocaleDateString('en-GB'),
        gstNo: cDetails?.gstin || '',
        placeOfSupply: '',
        companyGstNo: cDetails?.gstin || '',
        address: cDetails?.Address || '',
        phone: cDetails?.mobile_number || cDetails?.Contact_Number || '',
        email: cDetails?.email_address || '',
        discountPercentage: 0,
        roundOff: '',
        cgstPercentage: savedGstRate(inv.cgst_percentage),
        sgstPercentage: savedGstRate(inv.sgst_percentage)
      });

      setDiscountType('global');
      setItemDiscounts({});

      // Invoice-level discount as last saved
      const savedInvDiscount = parseFloat(inv.invoice_discount_value || 0);
      const hasInvDiscount = inv.invoice_discount_type && inv.invoice_discount_type !== 'none' && savedInvDiscount > 0;
      setShowInvoiceDiscount(!!hasInvDiscount);
      setInvoiceDiscountType(hasInvDiscount ? inv.invoice_discount_type : 'percentage');
      setInvoiceDiscountValue(hasInvDiscount ? savedInvDiscount : '');

      // Kit parts are saved as their own rows under the kit line; the form keeps them on the kit line
      const kitParts = items.filter(i => i.parent_item_id);
      const partsOf = (kitLine) => kitParts
        .filter(p => p.parent_item_id === kitLine.id)
        .map(p => ({
          device_id: p.device_id || null,
          name: p.device_name || p.description,
          type: p.catalog_type || p.device_type || p.item_type,
          unit: p.unit || 'Piece',
          hsn_code: p.hsn_sac || null,
          // Saved as kit qty × qty per kit
          quantity: Math.max(1, Math.round((parseFloat(p.quantity) || 1) / (parseFloat(kitLine.quantity) || 1)))
        }));

      setLineItems(items.filter(i => !i.parent_item_id).map(item => {
        const type = item.item_type || item.device_type || 'Device';
        // The rate saved on this line wins over today's catalog price
        let catPrice = parseFloat(item.catalog_price || item.catalogPrice || 0) || parseFloat(item.unit_price || 0);

        if (!catPrice) {
          if (type.toLowerCase() === 'subscription') {
            const match = itemOptions.plans.find(p => String(p.id) === String(item.device_id) || p.name === item.description);
            if (match) catPrice = parseFloat(match.price || 0);
          } else {
            const match = itemOptions.devices.find(d => String(d.device_id || d.id) === String(item.device_id) || d.name === item.description);
            if (match) catPrice = parseFloat(match.price || 0);
          }
        }

        const unitP = parseFloat(item.unit_price || 0);
        if (catPrice < unitP) catPrice = unitP;

        const typeMeta = mapTypeToMeta(type);
        const savedDiscount = parseFloat(item.discount_value || 0);

        return {
          id: item.id || Date.now() + Math.random(),
          ...typeMeta,
          type: type,
          device_id: item.device_id || null,
          description: item.description,
          quantity: item.quantity,
          unit: item.unit || 'Piece',
          catalogPrice: catPrice,
          unitPrice: item.unit_price,
          // Item discount as last saved (it used to be dropped here, so it vanished on the next edit)
          itemDiscountType: savedDiscount > 0 ? (item.discount_type === 'fixed' ? 'fixed' : 'percentage') : 'percentage',
          itemDiscountValue: savedDiscount > 0 ? savedDiscount : '',
          savedLine: true, // already on the invoice (locked once a payment is recorded)
          validityPeriod: item.validity_period || '',
          hsn_sac: item.hsn_sac || '',
          showDiscountOnPdf: item.show_discount_on_pdf !== undefined && item.show_discount_on_pdf !== null
            ? Boolean(item.show_discount_on_pdf)
            : true,
          ...(isKitLine({ type }) ? { kit_id: item.kit_id || null, kitComponents: partsOf(item), showSplitOnPdf: !!item.show_split_on_pdf } : {})
        };
      }));
      setShowAddItemPanel(false);
      setEditingItemIndex(null);
      setCustomTerms(inv.terms_conditions || null);

      // Switch straight from the current view to the form (no flash of the list while loading)
      formReturnRef.current = selectedInvoice;
      setSelectedInvoice(null);
      setActiveTab('create');
      setOpenDropdownId(null);
    } catch (err) {
      console.error('Failed to fetch invoice items', err);
      showError('Items Not Loaded', 'Failed to fetch invoice items for editing');
    }
  };

  const handleGenerate = async () => {
    if (!selectedCustomer) return;
    const genItems = lineItems.filter(i => i.description);
    if (genItems.length === 0) {
      showModal('Warning', 'Please add at least one item to invoice.');
      return;
    }

    // Validate line items
    for (let i = 0; i < genItems.length; i++) {
      const item = genItems[i];
      if (!item.description || !item.quantity || (item.unitPrice === '' || item.unitPrice === null || item.unitPrice === undefined)) {
        showModal('Warning', `Please fill Description, Qty and Price for item #${i + 1}`);
        return;
      }
    }

    if (editInvoiceId && discountExceedsOutstanding(calculateTotals())) {
      showModal('Warning', outstandingDiscountMessage());
      return;
    }
    const generateLimitError = invoiceAmountLimitError(calculateTotals());
    if (generateLimitError) {
      showModal('Warning', generateLimitError);
      return;
    }
    setGenerating(true);
    try {
      const token = localStorage.getItem('portal_token');

      // Attempt lock first
      try {
        await axios.post(`${API_URL}/invoices/lock/${selectedCustomer}`, {}, {
          headers: { Authorization: `Bearer ${token}` }
        });
      } catch (lockErr) {
        if (lockErr.response && lockErr.response.status === 409) {
          showError('Customer Busy', lockErr.response.data.message);
          return;
        }
        throw lockErr;
      }

      const payload = buildPayload();
      let createdInvoiceId = editInvoiceId;

      if (editInvoiceId) {
        const res = await axios.put(`${API_URL}/invoices/${editInvoiceId}`, payload, {
          headers: { Authorization: `Bearer ${token}` }
        });
        const notes = [
          res.data?.coordinatorRemoved && 'Please assign the Admin again.',
          res.data?.developerRemoved && 'The Developer was removed because the invoice no longer has subscriptions.'
        ].filter(Boolean);
        showModal('Success', notes.length ? `Invoice updated. ${notes.join(' ')}` : 'Invoice updated successfully!');
      } else {
        const res = await axios.post(`${API_URL}/invoices`, payload, {
          headers: { Authorization: `Bearer ${token}` }
        });
        createdInvoiceId = res.data?.invoice?.id;
        showModal('Success', 'Invoice generated successfully!');
      }

      // Reset state and fetch invoices again
      formReturnRef.current = null;
      resetInvoiceForm();

      const latestInvoices = await fetchInvoices();
      if (createdInvoiceId) {
        const newlyCreated = latestInvoices.find(i => i.id === createdInvoiceId || i.invoice_number === createdInvoiceId);
        if (newlyCreated) {
          setSelectedInvoice(newlyCreated);
        }
        navigate(`${basePath}/${createdInvoiceId}`);
      }
    } catch (err) {
      if (err.response?.data?.existingInvoice) {
        showSubscriptionOnOtherInvoice(err.response.data.message);
        return;
      }
      const errorMsg = err.response?.data?.message || 'Failed to generate invoice. Make sure Google Drive quota is available.';
      showError(editInvoiceId ? 'Update Failed' : 'Generation Failed', errorMsg);
      console.error(err);
    } finally {
      if (selectedCustomer) {
        await unlockCustomer(selectedCustomer);
      }
      setGenerating(false);
    }
  };

  const handleCancelInvoice = (row) => {
    const paidAmount = parseFloat(row.paid_amount || 0);
    const message = paidAmount > 0
      ? `This invoice has a received payment of ₹${paidAmount.toFixed(2)}. Cancelling it will automatically mark the received payment as REFUNDED. Are you sure you want to proceed?`
      : 'Are you sure you want to cancel this invoice?';

    showModal('Confirm Cancellation', message, true, async () => {
      try {
        const token = localStorage.getItem('portal_token');
        await axios.put(`${API_URL}/invoices/${row.id}/cancel`, {}, {
          headers: { Authorization: `Bearer ${token}` }
        });
        fetchInvoices();
      } catch (err) {
        showError('Cancellation Failed', 'Failed to cancel invoice');
      }
    });
  };

  // View button on a list row: the invoice is built from its current data and shown with Print / Download
  const openInvoiceView = async (inv) => {
    const view = { title: inv.invoice_number || 'Invoice', customerName: inv.client_name || inv.company_name };
    setViewingInvoiceId(inv.id);
    setInvoiceView({ ...view, loading: true }); // the viewer opens at once with a spinner
    try {
      const html = await fetchInvoiceHtml(inv.id);
      // Only fill it if the viewer was not closed while loading
      setInvoiceView(current => (current ? { ...view, html } : current));
    } catch (err) {
      setInvoiceView(null);
      showError('View Failed', err.response?.data?.message || 'Failed to load the invoice');
    } finally {
      setViewingInvoiceId(null);
    }
  };

  const handleHardDeleteInvoice = (row) => {
    const isOpenInDetail = String(selectedInvoice?.id) === String(row.id);
    const message = 'Are you SURE you want to completely delete this invoice and all of its associated items, purchases, and payments? This is for testing only and cannot be undone!';

    showModal('HARD DELETE (TESTING)', message, true, async () => {
      try {
        const token = localStorage.getItem('portal_token');
        await axios.delete(`${API_URL}/invoices/${row.id}`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        // Remove it from the UI right away (the modal spinner runs until here), then refresh in the background
        setInvoices(prev => prev.filter(i => i.id !== row.id));
        if (isOpenInDetail) {
          setSelectedInvoice(null);
          navigate(basePath, { replace: true });
        }
        fetchInvoices();
      } catch (err) {
        showError('Delete Failed', 'Failed to fully delete invoice');
      }
    });
  };

  const handleToggleOrderConfirmation = (invoiceId, currentStatus) => {
    if (togglingConfirmRef.current || togglingConfirmId) return;
    const action = currentStatus ? 'remove' : 'confirm';
    const message = `Are you sure you want to ${action} the order confirmation for this invoice?`;

    showModal('Confirm Action', message, true, async () => {
      if (togglingConfirmRef.current) return;
      togglingConfirmRef.current = true;
      setTogglingConfirmId(invoiceId);
      try {
        const token = localStorage.getItem('portal_token');
        await axios.put(`${API_URL}/invoices/${invoiceId}/order_confirmation`, { order_confirmation: !currentStatus }, {
          headers: { Authorization: `Bearer ${token}` }
        });
        await fetchInvoices();
      } catch (err) {
        showError('Order Confirmation Failed', err.response?.data?.message || 'Failed to update order confirmation');
      } finally {
        togglingConfirmRef.current = false;
        setTogglingConfirmId(null);
      }
    });
  };

  const handleRecordPayment = async (e) => {
    e.preventDefault();
    setRecordingPayment(true);
    try {
      const token = localStorage.getItem('portal_token');
      let payload;
      let headers = { Authorization: `Bearer ${token}` };

      if (paymentData.receipt) {
        const formData = new FormData();
        formData.append('invoice_id', paymentData.invoiceId);
        formData.append('amount', paymentData.amount);
        formData.append('payment_date', paymentData.paymentDate);
        if (paymentData.transactionId) formData.append('transaction_id', paymentData.transactionId);
        formData.append('receipt', paymentData.receipt);
        payload = formData;
      } else {
        payload = {
          invoice_id: paymentData.invoiceId,
          amount: paymentData.amount,
          payment_date: paymentData.paymentDate,
          transaction_id: paymentData.transactionId || null
        };
      }

      await axios.post(`${API_URL}/payments`, payload, { headers });
      setShowPaymentModal(false);
      setPaymentData({ invoiceId: null, amount: '', paymentDate: new Date().toISOString().split('T')[0], transactionId: '', receipt: null });
      fetchInvoices();
      showModal('Success', 'Payment recorded successfully');
    } catch (err) {
      showError('Payment Failed', err.response?.data?.message || 'Failed to record payment');
    } finally {
      setRecordingPayment(false);
    }
  };
  const handleAssignRoles = async (e) => {
    e.preventDefault();
    setAssigningRoles(true);
    try {
      const token = localStorage.getItem('portal_token');
      await axios.put(`${API_URL}/invoices/${assignData.invoiceId}/assign-roles`, {
        coordinator_id: assignData.coordinatorId,
        coordinator_eta: assignData.coordinatorEta,
        developer_id: assignData.developerId,
        developer_eta: assignData.developerEta
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setShowAssignModal(false);
      setAssignData({ invoiceId: null, coordinatorId: '', coordinatorEta: '', developerId: '', developerEta: '', has_device: 0, has_subscription: 0 });
      fetchInvoices();
      showModal('Success', 'Roles assigned and notified successfully');
    } catch (err) {
      showError('Assignment Failed', 'Failed to assign roles');
    } finally {
      setAssigningRoles(false);
    }
  };

  const invoiceColumns = [
    { key: 'invoice_number', label: 'Invoice No' },
    { key: 'client_name', label: 'Client' },
    {
      key: 'assignments', label: 'Assignments', render: (row) => (
        <div className="d-flex flex-column gap-1">
          {row.has_device > 0 && (
            row.assigned_coordinator_name ?
              <div className="d-flex flex-column"><span className="fw-bold" style={{ fontSize: '0.8rem' }}>A: {row.assigned_coordinator_name}</span><span className="text-muted" style={{ fontSize: '0.7rem' }}>{row.estimated_completion_date ? 'ETA: ' + indiaTime(row.estimated_completion_date).toLocaleDateString() : 'No ETA'}</span><span style={{ fontSize: '0.65rem', width: 'fit-content' }} className={'badge rounded-pill ' + (row.coordinator_status === 'completed' ? 'bg-success' : (row.coordinator_status === 'in_progress' ? 'bg-primary' : 'bg-warning text-dark'))}>{row.coordinator_status || 'pending'}</span></div>
              : <span className="text-muted fst-italic" style={{ fontSize: '0.8rem' }}>A: Unassigned</span>
          )}
          {row.has_subscription > 0 && (
            row.assigned_developer_name ?
              <div className="d-flex flex-column mt-1"><span className="fw-bold text-success" style={{ fontSize: '0.8rem' }}>D: {row.assigned_developer_name}</span><span className="text-muted" style={{ fontSize: '0.7rem' }}>{row.developer_estimated_completion_date ? 'ETA: ' + indiaTime(row.developer_estimated_completion_date).toLocaleDateString() : 'No ETA'}</span><span style={{ fontSize: '0.65rem', width: 'fit-content' }} className={'badge rounded-pill ' + (row.developer_status === 'completed' ? 'bg-success' : 'bg-warning text-dark')}>{row.developer_status || 'pending'}</span></div>
              : <span className="text-muted fst-italic mt-1" style={{ fontSize: '0.8rem' }}>D: Unassigned</span>
          )}
        </div>
      )
    },
    {
      key: 'total_amount', label: 'Amount (₹)', render: (row) => {
        const balance = parseFloat(row.total_amount) - parseFloat(row.paid_amount || 0);
        return (
          <div className="d-flex flex-column">
            <span className="fw-bold text-dark" style={{ fontSize: '0.95rem' }} title={formatINRFull(row.total_amount)}>{formatINR(row.total_amount)}</span>
            <span className="text-success" style={{ fontSize: '0.75rem', fontWeight: 600 }} title={formatINRFull(row.paid_amount)}>Paid: {formatINR(row.paid_amount)}</span>
            {balance > 0 && <span className="text-danger" style={{ fontSize: '0.75rem', fontWeight: 600 }} title={formatINRFull(balance)}>Bal: {formatINR(balance)}</span>}
          </div>
        );
      }
    },
    {
      key: 'order_confirmation', label: 'Order Confirmed', render: (row) => {
        return row.status === 'cancelled' ? (
          <span className="text-muted fw-bold d-inline-block ps-3">-</span>
        ) : togglingConfirmId === row.id ? (
          <div className="spinner-border spinner-border-sm text-primary ms-3" role="status"></div>
        ) : (
          <div className="form-check form-switch m-0 p-0 ps-3 d-flex align-items-center">
            <input
              className="form-check-input m-0 shadow-sm"
              type="checkbox"
              checked={row.order_confirmation === 1}
              onChange={() => handleToggleOrderConfirmation(row.id, row.order_confirmation === 1)}
              disabled={togglingConfirmId === row.id}
              style={{ cursor: 'pointer' }}
            />
          </div>
        );
      }
    },
    {
      key: 'status', label: 'Payment Status', render: (row) => {
        let bg = 'bg-secondary';
        let label = row.status?.toUpperCase() || 'UNKNOWN';
        if (row.status === 'paid') bg = 'bg-success';
        if (row.status === 'partially_paid') { bg = 'bg-warning text-dark'; label = 'PARTIAL'; }
        if (row.status === 'pending') bg = 'bg-danger';
        if (row.status === 'active') bg = 'bg-primary'; // legacy
        if (row.status === 'cancelled') bg = 'bg-dark';
        return <span className={`badge rounded-pill px-3 py-2 shadow-sm ${bg}`} style={{ fontWeight: 600, letterSpacing: '0.5px' }}>{label}</span>;
      }
    },
    { key: 'created_at', label: 'Date', render: (row) => dbTime(row.created_at).toLocaleDateString() },
  ];

  const totals = selectedCustomer && !lockError ? calculateTotals() : null;
  const activeLineItems = lineItems.filter(i => i.description);

  // --- New Helper Functions for UI Redesign ---
  const getInvoiceStatus = (inv) => {
    if (inv.status === 'cancelled') return { label: 'Cancelled', color: 'danger', hex: '#dc3545' };

    const paid = parseFloat(inv.paid_amount || 0);
    const total = parseFloat(inv.total_amount || 0);

    if (paid >= total && total > 0) return { label: 'Paid', color: 'success', hex: '#198754' };
    if (paid > 0 && paid < total) return { label: 'Partially Paid', color: 'warning', hex: '#ffc107' };

    const hasAssignments = inv.has_device > 0 || inv.has_subscription > 0;
    const devAssigned = !!inv.assigned_developer_id;
    const coordAssigned = !!inv.assigned_coordinator_id;
    const devComplete = devAssigned && inv.developer_status === 'completed';
    const coordComplete = coordAssigned && inv.coordinator_status === 'completed';

    // If it has assignments and all assignments are completed
    if (hasAssignments && (devAssigned || coordAssigned)) {
      if ((!devAssigned || devComplete) && (!coordAssigned || coordComplete)) {
        return { label: 'Completed', color: 'success', hex: '#20c997' };
      }
    }

    // Check if overdue (assuming 30 days from created_at if no due date)
    const createdDate = new Date(inv.created_at);
    const today = new Date();
    const daysDiff = (today - createdDate) / (1000 * 60 * 60 * 24);
    if (daysDiff > 30) return { label: 'Overdue', color: 'danger', hex: '#dc3545' };

    if (devAssigned || coordAssigned) {
      if ((devAssigned && inv.developer_status === 'in_progress') || (coordAssigned && inv.coordinator_status === 'in_progress')) {
        return { label: 'In Progress', color: 'primary', hex: '#ea580c' };
      }
      return { label: 'Assigned', color: 'info', hex: '#0dcaf0' };
    }

    return { label: 'Pending', color: 'secondary', hex: '#6c757d' };
  };

  // A role the invoice needs is still unassigned: an Admin for devices, a Developer
  // for subscriptions; an invoice with neither kind of item counts until anyone is assigned.
  const isAwaitingAssignment = (inv) => {
    const hasDevice = Number(inv.has_device) > 0;
    const hasSubscription = Number(inv.has_subscription) > 0;
    const coordinatorMissing = !inv.assigned_coordinator_id;
    const developerMissing = !inv.assigned_developer_id;
    if (!hasDevice && !hasSubscription) return coordinatorMissing && developerMissing;
    return (hasDevice && coordinatorMissing) || (hasSubscription && developerMissing);
  };

  const isProforma = activeMainTab === 'proforma';

  const getProformaStatus = (inv) => {
    const s = (inv.status || 'draft').toLowerCase();
    if (s === 'draft') return { label: 'Draft', color: 'secondary', hex: '#6b7280' };
    if (s === 'sent') return { label: 'Sent', color: 'primary', hex: '#2563eb' };
    if (s === 'viewed') return { label: 'Viewed', color: 'info', hex: '#0891b2' };
    if (s === 'accepted') return { label: 'Accepted', color: 'success', hex: '#16a34a' };
    if (s === 'rejected') return { label: 'Rejected', color: 'danger', hex: '#dc2626' };
    if (s === 'expired') return { label: 'Expired', color: 'warning', hex: '#d97706' };
    if (s === 'converted') return { label: 'Converted', color: 'indigo', hex: '#9333ea' };
    if (s === 'cancelled') return { label: 'Cancelled', color: 'secondary', hex: '#4b5563' };
    return { label: s, color: 'primary', hex: '#2563eb' };
  };

  const getSummaryStats = () => {
    if (isProforma) {
      const pfDocs = invoices.filter(doc => doc.document_type === 'proforma');
      return {
        total: pfDocs.length,
        unconverted: pfDocs.filter(d => (d.status || 'draft') !== 'converted' && d.status !== 'cancelled').length,
        draft: pfDocs.filter(d => (d.status || 'draft') === 'draft').length,
        awaiting: pfDocs.filter(d => ['sent', 'viewed'].includes(d.status)).length,
        accepted: pfDocs.filter(d => d.status === 'accepted').length,
        converted: pfDocs.filter(d => d.status === 'converted').length,
        totalValue: pfDocs.filter(d => d.status !== 'cancelled').reduce((sum, d) => sum + (parseFloat(d.total_amount) || 0), 0)
      };
    }

    const finalDocs = invoices.filter(doc => (doc.document_type || 'invoice') === 'invoice');
    const stats = { total: finalDocs.length, outstanding: 0, overdueAmt: 0, collected: 0 };
    finalDocs.forEach(inv => {
      const status = getInvoiceStatus(inv).label;
      const totalAmount = parseFloat(inv.total_amount || 0);
      const paidAmount = parseFloat(inv.paid_amount || 0);
      const balance = totalAmount - paidAmount;

      stats.collected += paidAmount;
      if (balance > 0 && inv.status !== 'cancelled') {
        stats.outstanding += balance;
      }
      if (status === 'Overdue') {
        stats.overdueAmt += balance;
      }
    });
    return stats;
  };

  const stats = getSummaryStats();

  const filteredInvoices = invoices.filter(inv => {
    // Document type matching
    if (isProforma) {
      if (inv.document_type !== 'proforma') return false;
    } else {
      if (inv.document_type && inv.document_type !== 'invoice') return false;
    }

    if (searchTerm) {
      const term = searchTerm.toLowerCase();
      const match = inv.invoice_number?.toLowerCase().includes(term) ||
        inv.client_name?.toLowerCase().includes(term) ||
        inv.company_name?.toLowerCase().includes(term) ||
        inv.customer_reference?.toLowerCase().includes(term);
      if (!match) return false;
    }

    if (isProforma) {
      const s = (inv.status || 'draft').toLowerCase();
      if (activeStatusTab === 'All' || activeStatusTab === 'All Invoices') return true;
      if (activeStatusTab === 'Unconverted') return s !== 'converted';
      if (activeStatusTab === 'Draft') return s === 'draft';
      if (activeStatusTab === 'Sent') return s === 'sent';
      if (activeStatusTab === 'Viewed') return s === 'viewed';
      if (activeStatusTab === 'Awaiting Response') return ['sent', 'viewed'].includes(s);
      if (activeStatusTab === 'Accepted') return s === 'accepted';
      if (activeStatusTab === 'Rejected') return s === 'rejected';
      if (activeStatusTab === 'Expired') return s === 'expired';
      if (activeStatusTab === 'Converted') return s === 'converted';
      if (activeStatusTab === 'Cancelled') return s === 'cancelled';
      return true;
    }

    const status = getInvoiceStatus(inv).label;
    let statusMatch = false;
    if (activeStatusTab === 'All Invoices' || activeStatusTab === 'All') statusMatch = true;
    else if (activeStatusTab === 'Action Required') statusMatch = (status === 'Pending' || status === 'Overdue' || status === 'Assigned' || status === 'Confirmed' || status === 'In Progress' || status === 'Completed');
    else if (activeStatusTab === 'Not Assigned') statusMatch = (status !== 'Cancelled' && isAwaitingAssignment(inv));
    else if (activeStatusTab === 'Cancelled') statusMatch = (status === 'Cancelled');
    else statusMatch = (status === activeStatusTab);

    return statusMatch;
  });

  const sortedInvoices = [...filteredInvoices].sort((a, b) => {
    if (sortBy === 'valid_asc') {
      return new Date(a.valid_until || '9999-12-31') - new Date(b.valid_until || '9999-12-31');
    }
    if (sortBy === 'date_desc') {
      return new Date(b.created_at || 0) - new Date(a.created_at || 0);
    }
    if (sortBy === 'date_asc') {
      return new Date(a.created_at || 0) - new Date(b.created_at || 0);
    }
    if (sortBy === 'amount_desc') {
      return parseFloat(b.total_amount || 0) - parseFloat(a.total_amount || 0);
    }
    if (sortBy === 'amount_asc') {
      return parseFloat(a.total_amount || 0) - parseFloat(b.total_amount || 0);
    }
    if (sortBy === 'balance_desc') {
      const balA = (parseFloat(a.total_amount || 0) - parseFloat(a.paid_amount || 0));
      const balB = (parseFloat(b.total_amount || 0) - parseFloat(b.paid_amount || 0));
      return balB - balA;
    }
    return new Date(b.created_at || 0) - new Date(a.created_at || 0);
  });

  return (
    <div>
      <div className="d-flex flex-column flex-md-row justify-content-between align-items-md-center gap-3 mb-4">
        <div>
          <div className="d-flex align-items-center gap-3 mb-1">
            {activeTab === 'create' && (
              <button
                type="button"
                className="btn btn-light rounded-circle border shadow-sm d-flex align-items-center justify-content-center flex-shrink-0"
                style={{ width: '36px', height: '36px', padding: 0 }}
                disabled={generating || previewGenerating}
                onClick={() => guardInvoiceForm(handleFormBack)}
                title="Back"
              >
                <ArrowLeft size={18} />
              </button>
            )}
            <h2 className="mb-0 fw-bold text-dark">
              {activeTab === 'create'
                ? (editInvoiceId ? (isProforma ? 'Update Proforma' : 'Update Invoice') : (isProforma ? 'Create Proforma Invoice' : 'Create Invoice'))
                : (isProforma ? 'Proforma Invoices' : 'Invoices')}
            </h2>
          </div>
          {activeTab === 'create' && (
            <p className="text-muted mb-0 small">
              {isProforma
                ? 'Prepare a price proposal for your customer before creating the final invoice.'
                : 'Add products, devices, subscriptions, services, or other charges to generate an invoice.'}
            </p>
          )}
        </div>
        <div className="btn-group page-switch">
          <button
            className={`btn ${activeTab === 'view' ? 'btn-primary' : 'btn-outline-primary'}`}
            onClick={() => guardInvoiceForm(() => {
              setActiveTab('view');
              setSelectedInvoice(null);
              navigate(basePath);
            })}
          >
            <FileText size={16} className="me-2" /> {isProforma ? 'View Proformas' : 'View Invoices'}
          </button>
          {canCreate && (
            <button
              className={`btn ${activeTab === 'create' ? 'btn-primary' : 'btn-outline-primary'}`}
              onClick={() => guardInvoiceForm(() => {
                if (activeTab !== 'create') formReturnRef.current = selectedInvoice;
                else markInvoiceFormClean(); // restarting the form from inside it: the blank form is the new start
                setActiveTab('create');
                setSelectedInvoice(null);
                setEditInvoiceId(null);
                setLineItems([]);
                setShowAddItemPanel(false);
                setEditingItemIndex(null);
                setCustomTerms(null);
                setInvoiceData(prev => ({ ...prev, documentType: isProforma ? 'proforma' : 'invoice' }));
                navigate(basePath);
              })}
            >
              <Plus size={16} className="me-2" /> {editInvoiceId && activeTab === 'create' ? (isProforma ? 'Update Proforma' : 'Update Invoice') : (isProforma ? 'Create Proforma' : 'Create Invoice')}
            </button>
          )}
        </div>
      </div>

      {loadingInvoices && (
        <div className="my-4"><SkeletonLoader type="table" rows={8} cols={7} /></div>
      )}

      {!loadingInvoices && activeTab === 'view' && !selectedInvoice && (
        <>
          {/* Summary Statistics */}
          {isProforma ? (
            <div className="row g-3 mb-4">
              <div className="col-md" style={{ cursor: 'pointer' }} onClick={() => setActiveStatusTab('All')}>
                <div className="card border-0 shadow-sm rounded-4 h-100 p-3 bg-white">
                  <span className="text-muted" style={{ fontSize: '0.85rem', fontWeight: 500 }}>Total Proformas</span>
                  <h3 className="mb-0 mt-1 fw-bold text-dark">{stats.total}</h3>
                </div>
              </div>
              <div className="col-md" style={{ cursor: 'pointer' }} onClick={() => setActiveStatusTab('Unconverted')}>
                <div className="card border-0 shadow-sm rounded-4 h-100 p-3 bg-white border-start border-4 border-warning">
                  <span className="text-muted" style={{ fontSize: '0.85rem', fontWeight: 500 }}>Unconverted</span>
                  <h3 className="mb-0 mt-1 fw-bold text-warning">{stats.unconverted}</h3>
                </div>
              </div>
              <div className="col-md" style={{ cursor: 'pointer' }} onClick={() => setActiveStatusTab('Draft')}>
                <div className="card border-0 shadow-sm rounded-4 h-100 p-3 bg-white border-start border-4 border-secondary">
                  <span className="text-muted" style={{ fontSize: '0.85rem', fontWeight: 500 }}>Draft</span>
                  <h3 className="mb-0 mt-1 fw-bold text-secondary">{stats.draft}</h3>
                </div>
              </div>
              <div className="col-md" style={{ cursor: 'pointer' }} onClick={() => setActiveStatusTab('Converted')}>
                <div className="card border-0 shadow-sm rounded-4 h-100 p-3 bg-white border-start border-4 border-purple" style={{ borderLeftColor: '#9333ea' }}>
                  <span className="text-muted" style={{ fontSize: '0.85rem', fontWeight: 500 }}>Converted</span>
                  <h3 className="mb-0 mt-1 fw-bold text-primary">{stats.converted || 0}</h3>
                </div>
              </div>
              <div className="col-md">
                <div className="card border-0 shadow-sm rounded-4 h-100 p-3 bg-white border-start border-4 border-success">
                  <span className="text-muted" style={{ fontSize: '0.85rem', fontWeight: 500 }}>Estimated Value</span>
                  <h3 className="mb-0 mt-1 fw-bold text-dark" title={formatINRFull(stats.totalValue)}>{formatINR(stats.totalValue)}</h3>
                </div>
              </div>
            </div>
          ) : (
            <div className="row g-3 mb-4">
              <div className="col-md" style={{ cursor: 'pointer' }} onClick={() => setActiveStatusTab('All Invoices')}>
                <div className="card border-0 shadow-sm rounded-4 h-100 p-3 bg-white">
                  <span className="text-muted" style={{ fontSize: '0.85rem', fontWeight: 500 }}>Total Invoices</span>
                  <h3 className="mb-0 mt-1 fw-bold text-dark">{stats.total}</h3>
                </div>
              </div>
              <div className="col-md">
                <div className="card border-0 shadow-sm rounded-4 h-100 p-3 bg-white border-start border-4 border-warning">
                  <span className="text-muted" style={{ fontSize: '0.85rem', fontWeight: 500 }}>Outstanding Amount</span>
                  <h3 className="mb-0 mt-1 fw-bold text-dark" title={formatINRFull(stats.outstanding)}>{formatINR(stats.outstanding)}</h3>
                </div>
              </div>
              <div className="col-md" style={{ cursor: 'pointer' }} onClick={() => setActiveStatusTab('Action Required')}>
                <div className="card border-0 shadow-sm rounded-4 h-100 p-3 bg-white border-start border-4 border-danger">
                  <span className="text-muted" style={{ fontSize: '0.85rem', fontWeight: 500 }}>Overdue Amount</span>
                  <h3 className="mb-0 mt-1 fw-bold text-danger" title={formatINRFull(stats.overdueAmt)}>{formatINR(stats.overdueAmt)}</h3>
                </div>
              </div>
              <div className="col-md">
                <div className="card border-0 shadow-sm rounded-4 h-100 p-3 bg-white border-start border-4 border-success">
                  <span className="text-muted" style={{ fontSize: '0.85rem', fontWeight: 500 }}>Total Collected</span>
                  <h3 className="mb-0 mt-1 fw-bold text-success" title={formatINRFull(stats.collected)}>{formatINR(stats.collected)}</h3>
                </div>
              </div>
            </div>
          )}

          {/* Controls: Search, Sort and Tabs */}
          <div className="d-flex flex-column flex-xl-row justify-content-between align-items-xl-center gap-3 mb-4">
            {/* Status Tabs */}
            <div style={{ overflowX: 'auto', scrollbarWidth: 'none' }}>
              <ul className="nav nav-tabs border-bottom-0 gap-2 m-0 " style={{ paddingBottom: '2px' }}>
                {(isProforma
                  ? ['All', 'Unconverted', 'Draft', 'Sent', 'Viewed', 'Accepted', 'Converted', 'Rejected', 'Expired', 'Cancelled']
                  : ['All Invoices', 'Action Required', 'Not Assigned', 'Partially Paid', 'Paid', 'Cancelled']
                ).map(tab => (
                  <li className="nav-item" key={tab}>
                    <button
                      className={`nav-link rounded-pill px-4 py-2 ${activeStatusTab === tab ? 'active bg-primary text-white border-primary shadow-sm' : 'bg-white text-muted border-light shadow-sm'}`}
                      style={{ border: '1px solid #dee2e6', whiteSpace: 'nowrap', fontWeight: 500, fontSize: '0.9rem' }}
                      onClick={() => setActiveStatusTab(tab)}
                    >
                      {tab}
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            {/* Right Controls: Sort Dropdown & Search Box */}
            <div className="invoice-list-controls d-flex align-items-center gap-2 flex-wrap">
              {/* Sort Dropdown */}
              {(() => {
                const sortOptions = [
                  { value: 'date_desc', label: 'Date: Newest First' },
                  { value: 'date_asc', label: 'Date: Oldest First' },
                  ...(isProforma ? [{ value: 'valid_asc', label: 'Valid Until: Nearest' }] : []),
                  { value: 'amount_desc', label: 'Amount: High to Low' },
                  { value: 'amount_asc', label: 'Amount: Low to High' },
                  ...(!isProforma ? [{ value: 'balance_desc', label: 'Due Balance: High to Low' }] : []),
                ];
                return (
                  <div className="invoice-sort d-flex align-items-center gap-2 bg-white ps-3 pe-1 rounded-pill shadow-sm border">
                    <ArrowUpDown size={16} className="text-primary flex-shrink-0" />
                    <span className="text-muted small fw-semibold flex-shrink-0">Sort:</span>
                    <Select
                      className="flex-grow-1"
                      options={sortOptions}
                      value={sortOptions.find(o => o.value === sortBy) || sortOptions[0]}
                      onChange={(opt) => setSortBy(opt.value)}
                      isSearchable={false}
                      aria-label="Sort invoices"
                      menuPortalTarget={document.body}
                      menuPlacement="auto"
                      styles={SORT_SELECT_STYLES}
                    />
                  </div>
                );
              })()}

              {/* Search Box */}
              <div className="invoice-search position-relative flex-grow-1">
                <Search size={18} className="position-absolute text-muted" style={{ left: '16px', top: '50%', transform: 'translateY(-50%)' }} />
                <input
                  type="text"
                  className="form-control rounded-pill bg-white shadow-sm"
                  placeholder={isProforma ? "Search proformas, customers..." : "Search invoices, clients..."}
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  style={{ height: '42px', fontSize: '0.95rem', paddingLeft: '45px', paddingRight: '40px', border: '1px solid #dee2e6' }}
                />
                {searchTerm && (
                  <X
                    size={16}
                    className="position-absolute text-muted"
                    style={{ right: '16px', top: '50%', transform: 'translateY(-50%)', cursor: 'pointer' }}
                    onClick={() => setSearchTerm('')}
                  />
                )}
              </div>
            </div>
          </div>

          {/* Custom Cards List */}
          <div className="d-flex flex-column gap-3 pe-2 pb-4">
            {loadingInvoices ? (
              <SkeletonLoader type="list" count={4} />
            ) : filteredInvoices.length === 0 ? (
              <div className="text-center py-5 bg-white rounded-4 shadow-sm">
                <Info size={48} className="mb-3 opacity-50" />
                <h5>No {isProforma ? 'Proforma Invoices' : 'Invoices'} Found in {activeStatusTab}</h5>
              </div>
            ) : (
              sortedInvoices.map(inv => {
                const statusInfo = isProforma ? getProformaStatus(inv) : getInvoiceStatus(inv);
                const totalAmount = parseFloat(inv.total_amount || 0);
                const paidAmount = parseFloat(inv.paid_amount || 0);
                const balance = totalAmount - paidAmount;

                return (
                  <div
                    key={inv.id}
                    className="card border-0 shadow-sm rounded-4 hover-lift position-relative overflow-hidden bg-white"
                    style={{ cursor: 'pointer', transition: 'all 0.2s ease-in-out' }}
                    onClick={() => {
                      setSelectedInvoice(inv);
                      navigate(`${basePath}/${inv.id}`);
                    }}
                  >
                    <div className="card-body p-3 d-flex align-items-center justify-content-between">
                      {/* Fixed-width columns so every row lines up, however long the customer name */}
                      <div className="row g-2 mx-0 align-items-center flex-grow-1" style={{ minWidth: 0 }}>
                        <div className="col-6 col-md-3 col-lg-2">
                          <h6 className="fw-bold mb-1 text-dark text-nowrap">{inv.invoice_number}</h6>
                          <small className="text-muted">{dbTime(inv.created_at).toLocaleDateString()}</small>
                        </div>
                        {/* Customer sits right after the number and gets the widest column; long names wrap instead of being cut */}
                        <div className="col-6 col-md-6 col-lg-4">
                          <h6 className="mb-1 fw-semibold text-dark text-break">{inv.client_name || inv.company_name || 'Unknown Client'}</h6>
                          <span className="badge" style={{ backgroundColor: `${statusInfo.hex}20`, color: statusInfo.hex }}>{statusInfo.label}</span>
                        </div>
                        <div className="col-6 col-md-3">
                          <h6 className="fw-bold mb-1 text-dark" title={formatINRFull(totalAmount)}>{formatINR(totalAmount)}</h6>
                          <small className="text-muted">
                            {isProforma
                              ? (inv.valid_until ? `Valid till: ${new Date(inv.valid_until).toLocaleDateString()}` : 'Estimated Value')
                              : (balance <= 0 ? 'Fully Paid' : `Due: ₹${balance.toFixed(2)}`)}
                          </small>
                        </div>
                        {isProforma ? (
                          <div className="d-none d-lg-block col-lg-3">
                            {inv.customer_reference && (
                              <span className="badge bg-light text-secondary border text-truncate mw-100">Ref: {inv.customer_reference}</span>
                            )}
                          </div>
                        ) : (
                          <div className="d-none d-lg-block col-lg-3">
                            {(inv.assigned_coordinator_id || inv.assigned_developer_id) ? (
                              <>
                                {inv.assigned_coordinator_id && (
                                  <div className="text-muted mb-1 d-flex align-items-center" style={{ fontSize: '0.85rem' }} title={`Admin: ${inv.assigned_coordinator_name || ''}`}>
                                    <User size={12} className="me-1 flex-shrink-0" />
                                    <span className="text-truncate"><span className="text-secondary">Admin:</span> <span className="text-dark">{inv.assigned_coordinator_name}</span></span>
                                  </div>
                                )}
                                {inv.assigned_developer_id && (
                                  <div className="text-muted d-flex align-items-center" style={{ fontSize: '0.85rem' }} title={`Developer: ${inv.assigned_developer_name || ''}`}>
                                    <User size={12} className="me-1 flex-shrink-0" />
                                    <span className="text-truncate"><span className="text-secondary">Developer:</span> <span className="text-dark">{inv.assigned_developer_name}</span></span>
                                  </div>
                                )}
                              </>
                            ) : (
                              <span className="text-muted fst-italic" style={{ fontSize: '0.85rem' }}>Not Assigned</span>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="d-flex align-items-center gap-2">
                        <button
                          type="button"
                          className="btn btn-xs btn-outline-primary rounded-pill px-3 py-1 fw-semibold"
                          style={{ fontSize: '0.78rem', minWidth: '64px' }}
                          disabled={viewingInvoiceId === inv.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            openInvoiceView(inv);
                          }}
                        >
                          {viewingInvoiceId === inv.id ? <span className="spinner-border spinner-border-sm" role="status"></span> : 'View'}
                        </button>
                        {isProforma && !proformaOnly && inv.status !== 'converted' && inv.status !== 'cancelled' && (
                          <button
                            type="button"
                            className="btn btn-xs btn-primary rounded-pill px-3 py-1 fw-semibold d-flex align-items-center gap-1 me-2"
                            style={{ fontSize: '0.78rem' }}
                            onClick={(e) => {
                              e.stopPropagation();
                              setProformaToConvert(inv);
                              setShowConvertModal(true);
                            }}
                          >
                            <FileCheck2 size={13} /> Convert
                          </button>
                        )}
                        <div className="text-secondary d-flex align-items-center ps-2 border-start">
                          <ArrowRight size={20} className="text-muted" />
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </>
      )}

      <InvoiceViewer html={invoiceView?.html} loading={!!invoiceView?.loading} title={invoiceView?.title} customerName={invoiceView?.customerName} onClose={() => setInvoiceView(null)} />

      {selectedInvoice && (
        <InvoiceDetail
          readOnly={proformaOnly}
          invoice={{
            ...selectedInvoice,
            onConvert: proformaOnly ? undefined : (pf) => {
              setProformaToConvert(pf);
              setShowConvertModal(true);
            },
            onDuplicate: proformaOnly ? undefined : (pf) => handleDuplicateProforma(pf),
            onOpenInvoice: (invId) => {
              const found = invoices.find(i => String(i.id) === String(invId) || i.invoice_number === invId);
              if (found) {
                setSelectedInvoice(found);
                navigate(`${listPath(found.document_type === 'proforma')}/${found.id}`);
              }
            }
          }}
          onBack={() => {
            setSelectedInvoice(null);
            navigate(basePath);
          }}
          onRefresh={async () => {
            const latestInvoices = await fetchInvoices();
            if (selectedInvoice) {
              const updated = latestInvoices.find(i => String(i.id) === String(selectedInvoice.id));
              if (updated) setSelectedInvoice(updated);
            }
          }}
          onEdit={proformaOnly ? undefined : handleEditInvoice}
          onCancel={proformaOnly ? undefined : handleCancelInvoice}
          onDelete={proformaOnly ? undefined : handleHardDeleteInvoice}
          onRegenerate={proformaOnly ? undefined : (inv) => handleRegenerateAssigned(inv)}
        />
      )}
      {activeTab === 'create' && (
        <div className="create-invoice row g-4">
          {/* LEFT COLUMN: Customer Selection, Invoice Details, Invoice Items */}
          <div className="col-lg-8">
            <fieldset disabled={generating || previewGenerating} className="border-0 p-0 m-0">

              {/* 1. CUSTOMER SELECTION CARD */}
              <div className="card shadow-sm border-0 rounded-4 mb-4 bg-white">
                <div className="card-body p-4">
                  <div className="mb-3">
                    <h6 className="fw-bold mb-1 text-dark" style={{ fontSize: '1rem' }}>Customer</h6>
                    <p className="text-muted small mb-0">Select a customer for this invoice</p>
                  </div>

                  <Select
                    className="react-select-container"
                    classNamePrefix="react-select"
                    isDisabled={generating || previewGenerating}
                    options={customers.map(c => ({
                      value: c.id,
                      label: `${c.Name}${c.Company_short_name ? ` (${c.Company_short_name})` : ''}${c.gstin ? ` — GST: ${c.gstin}` : ''}`,
                      customer: c
                    }))}
                    value={
                      customers
                        .map(c => ({
                          value: c.id,
                          label: `${c.Name}${c.Company_short_name ? ` (${c.Company_short_name})` : ''}${c.gstin ? ` — GST: ${c.gstin}` : ''}`,
                          customer: c
                        }))
                        .find(o => String(o.value) === String(selectedCustomer)) || null
                    }
                    onChange={handleCustomerChange}
                    isClearable
                    isSearchable
                    placeholder="Search / Select Customer..."
                    styles={selectStyles}
                    menuPortalTarget={document.body}
                  />

                  {customerDetails && (
                    <div className="mt-3 p-3 bg-light rounded-3 d-flex flex-wrap align-items-center gap-3 border" style={{ fontSize: '0.85rem' }}>
                      <div>
                        <span className="text-muted me-1">Client:</span>
                        <strong className="text-dark">{customerDetails.Name}</strong>
                      </div>
                      {customerDetails.Company_short_name && (
                        <div>
                          <span className="text-muted me-1">Company:</span>
                          <strong className="text-dark">{customerDetails.Company_short_name}</strong>
                        </div>
                      )}
                      {customerDetails.gstin && (
                        <div>
                          <span className="text-muted me-1">GSTIN:</span>
                          <span className="badge bg-white text-dark border">{customerDetails.gstin}</span>
                        </div>
                      )}
                      {customerDetails.email_address && (
                        <div>
                          <span className="text-muted me-1">Email:</span>
                          <span className="text-dark">{customerDetails.email_address}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {lockError && (
                    <div className="alert alert-danger d-flex align-items-center mt-3 mb-0 rounded-3" style={{ fontSize: '0.88rem' }}>
                      <AlertTriangle className="me-2 flex-shrink-0" size={18} />
                      <div>{lockError}</div>
                    </div>
                  )}
                </div>
              </div>

              {selectedCustomer && !lockError && (
                <>
                  {/* 2. INVOICE DETAILS OVERRIDE (COLLAPSIBLE) */}
                  <div className="card shadow-sm border-0 rounded-4 mb-4 bg-white">
                    <div
                      className="card-header bg-transparent border-0 p-4 d-flex justify-content-between align-items-center"
                      style={{ cursor: generating || previewGenerating ? 'not-allowed' : 'pointer' }}
                      onClick={() => !generating && !previewGenerating && setShowOverrideDetails(!showOverrideDetails)}
                    >
                      <div>
                        <h6 className="mb-1 fw-bold text-dark" style={{ fontSize: '1rem' }}>Invoice Details</h6>
                        <p className="text-muted small mb-0">Invoice date, GST numbers & address</p>
                      </div>
                      <button type="button" disabled={generating || previewGenerating} className="btn btn-sm btn-outline-secondary rounded-pill px-3 py-1 fw-semibold" style={{ fontSize: '0.8rem' }}>
                        {showOverrideDetails ? 'Hide Details ▲' : 'Customize Details ▼'}
                      </button>
                    </div>

                    {showOverrideDetails && (
                      <div className="card-body px-4 pb-4 pt-0 border-top mt-2">
                        <div className="row g-3 pt-3">
                          {isProforma && (
                            <>
                              <div className="col-md-6">
                                <label className="form-label small fw-semibold text-muted mb-1">Valid Until Date</label>
                                <input type="date" className="form-control form-control-sm rounded-3 bg-white" value={invoiceData.validUntil || ''} onChange={e => setInvoiceData({ ...invoiceData, validUntil: e.target.value })} />
                              </div>
                              <div className="col-md-6">
                                <label className="form-label small fw-semibold text-muted mb-1">Customer Reference / PO Number</label>
                                <input type="text" className="form-control form-control-sm rounded-3 bg-white" placeholder="e.g. PO-2026-9812" value={invoiceData.customerReference || ''} onChange={e => setInvoiceData({ ...invoiceData, customerReference: e.target.value })} />
                              </div>
                            </>
                          )}
                          <div className="col-md-6">
                            <label className="form-label small fw-semibold text-muted mb-1">Document Date</label>
                            <input type="text" className="form-control form-control-sm rounded-3" value={invoiceData.date} onChange={e => setInvoiceData({ ...invoiceData, date: e.target.value })} />
                          </div>
                          <div className="col-md-6">
                            <label className="form-label small fw-semibold text-muted mb-1">Client Name Override</label>
                            <input type="text" className="form-control form-control-sm rounded-3" value={invoiceData.clientName || ''} onChange={e => setInvoiceData({ ...invoiceData, clientName: e.target.value })} />
                          </div>
                          <div className="col-md-6">
                            <label className="form-label small fw-semibold text-muted mb-1">Customer GST No</label>
                            <input type="text" className="form-control form-control-sm rounded-3" value={invoiceData.gstNo} onChange={e => setInvoiceData({ ...invoiceData, gstNo: e.target.value })} />
                          </div>
                          <div className="col-md-6">
                            <label className="form-label small fw-semibold text-muted mb-1">Place of Supply</label>
                            <input type="text" className="form-control form-control-sm rounded-3" value={invoiceData.placeOfSupply} onChange={e => setInvoiceData({ ...invoiceData, placeOfSupply: e.target.value })} />
                          </div>
                          <div className="col-md-12">
                            <label className="form-label small fw-semibold text-muted mb-1">Billing Address</label>
                            <input type="text" className="form-control form-control-sm rounded-3" value={invoiceData.address} onChange={e => setInvoiceData({ ...invoiceData, address: e.target.value })} />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 3. INVOICE ITEMS CARD */}
                  <div className="card shadow-sm border-0 rounded-4 mb-4 bg-white">
                    <div className="card-header bg-transparent border-0 p-4 d-flex justify-content-between align-items-center">
                      <div>
                        <h6 className="mb-1 fw-bold text-dark" style={{ fontSize: '1rem' }}>Invoice Items</h6>
                        <p className="text-muted small mb-0">Add products, devices, subscriptions, services, or charges</p>
                      </div>
                      {!itemsLocked && (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary rounded-pill px-3 py-1 fw-semibold d-flex align-items-center gap-1"
                          disabled={generating || previewGenerating}
                          onClick={() => openItemPanel()}
                        >
                          <Plus size={15} /> Add Item
                        </button>
                      )}
                    </div>

                    <div className="card-body px-4 pb-4 pt-0">
                      {/* INLINE ADD / EDIT ITEM FORM PANEL */}
                      {showAddItemPanel && (
                        <div className="p-4 mb-4 rounded-4 bg-light border border-primary-subtle shadow-sm">
                          <div className="d-flex justify-content-between align-items-center mb-3">
                            <h6 className="fw-bold mb-0 text-primary" style={{ fontSize: '0.92rem' }}>
                              {editingItemIndex !== null ? 'Edit Item' : 'Add Invoice Item'}
                            </h6>
                            <button
                              type="button"
                              className="btn-close btn-close-sm"
                              onClick={() => {
                                setShowAddItemPanel(false);
                                setEditingItemIndex(null);
                              }}
                            ></button>
                          </div>

                          {priceLocked && (
                            <div className="alert alert-warning border-0 rounded-3 py-2 px-3 mb-3" style={{ fontSize: '0.8rem' }}>
                              A payment of ₹{paidOnEditingInvoice.toFixed(2)} is recorded on this invoice, so this item's quantity and rate can't be changed. You can only add a discount, up to the outstanding ₹{outstandingOnEditingInvoice.toFixed(2)}.
                            </div>
                          )}

                          {/* Category Selection Tabs */}
                          <div className="mb-3">
                            <label className="form-label small fw-bold text-muted uppercase mb-1" style={{ fontSize: '0.7rem', letterSpacing: '0.5px' }}>Category</label>
                            <div className="d-flex gap-2 flex-wrap">
                              {[
                                { id: 'product', label: 'Product / Hardware' },
                                { id: 'service', label: 'Service' },
                                { id: 'subscription', label: 'Subscription' },
                                { id: 'other', label: 'Other Charge' }
                              ].map(cat => (
                                <button
                                  key={cat.id}
                                  type="button"
                                  className={`btn btn-sm rounded-pill px-3 py-1 ${addItemForm.category === cat.id ? 'btn-primary shadow-sm' : 'btn-outline-secondary bg-white text-dark'}`}
                                  style={{ fontSize: '0.8rem' }}
                                  disabled={priceLocked}
                                  onClick={() => handleCategorySwitch(cat.id)}
                                >
                                  {cat.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          {/* Category-specific Selector */}
                          {addItemForm.category === 'product' && (
                            <div className="row g-3 mb-3">
                              <div className="col-md-4">
                                <label className="form-label small fw-semibold mb-1">Product Type</label>
                                <select
                                  className="form-select form-select-sm rounded-3"
                                  disabled={priceLocked}
                                  value={addItemForm.subType}
                                  onChange={(e) => {
                                    const st = e.target.value;
                                    updateAddItemForm(prev => ({
                                      ...prev,
                                      subType: st,
                                      type: INVOICE_PRODUCT_TYPE_OPTIONS.find(o => o.subType === st)?.type || 'Device',
                                      description: '',
                                      device_id: null,
                                      kit_id: null,
                                      kitComponents: null,
                                      catalogPrice: 0,
                                      unitPrice: '',
                                      validityPeriod: st === 'device' ? '1 Year' : ''
                                    }));
                                  }}
                                >
                                  {INVOICE_PRODUCT_TYPE_OPTIONS.map(o => <option key={o.subType} value={o.subType}>{o.label}</option>)}
                                </select>
                              </div>
                              {addItemForm.subType === 'kit' ? (
                              <div className="col-md-8">
                                <label className="form-label small fw-semibold mb-1">Select Kit / Package</label>
                                <Select
                                  className="react-select-container"
                                  classNamePrefix="react-select"
                                  options={(itemOptions.kits || []).map(kit => ({
                                    value: kit.id,
                                    label: `${kit.name} (prints as "${kit.display_name}")`,
                                    kit
                                  }))}
                                  value={addItemForm.kit_id
                                    ? { value: addItemForm.kit_id, label: addItemForm.description }
                                    : null}
                                  onChange={(opt) => {
                                    if (!opt) {
                                      updateAddItemForm(prev => ({ ...prev, description: '', kit_id: null, kitComponents: null, catalogPrice: 0, unitPrice: '' }));
                                      return;
                                    }
                                    const kit = opt.kit;
                                    const parts = (kit.items || []).map(p => ({
                                      device_id: p.device_id, name: p.name, type: p.type, unit: p.unit, hsn_code: p.hsn_code, quantity: p.quantity
                                    }));
                                    // Default price from the kit, else the parts' catalog prices added up; editable below
                                    const partsTotal = (kit.items || []).reduce((sum, p) => sum + (parseFloat(p.price) || 0) * (p.quantity || 1), 0);
                                    const savedRate = savedLineRate(null, kit.display_name);
                                    const price = savedRate ?? (kit.default_price !== null && kit.default_price !== undefined ? parseFloat(kit.default_price) : partsTotal);
                                    updateAddItemForm(prev => ({
                                      ...prev,
                                      type: 'Kit',
                                      kit_id: kit.id,
                                      kitComponents: parts,
                                      device_id: null,
                                      description: kit.display_name,
                                      catalogPrice: price,
                                      unitPrice: price,
                                      unit: 'Piece',
                                      validityPeriod: '',
                                      hsn_sac: kit.hsn_code || parts.find(p => p.hsn_code)?.hsn_code || prev.hsn_sac || ''
                                    }));
                                  }}
                                  isClearable
                                  isSearchable
                                  isDisabled={priceLocked}
                                  placeholder={(itemOptions.kits || []).length ? '-- Search / Select Kit --' : 'No kits yet. Create them under Kits / Packages.'}
                                  styles={selectStyles}
                                  menuPortalTarget={document.body}
                                />
                                {addItemForm.kitComponents?.length > 0 && (
                                  <div className="small text-muted mt-1">
                                    Items: {addItemForm.kitComponents.map(p => `${categoryLabel(p.type)}${p.quantity > 1 ? ` x${p.quantity}` : ''}`).join(' + ')}
                                  </div>
                                )}
                              </div>
                              ) : (
                              <div className="col-md-8">
                                <label className="form-label small fw-semibold mb-1">Select Item from Inventory Catalog</label>
                                <Select
                                  className="react-select-container"
                                  classNamePrefix="react-select"
                                  options={withStockLeft(itemOptions.devices.filter(d => matchesItemType(d, addItemForm.subType)), otherLines).map(d => {
                                    const stock = d.stock_left;
                                    return {
                                      value: `${d.device_id || d.id || ''}|${d.name}|${parseFloat(d.price || 0)}`,
                                      label: `${d.name} — ₹${parseFloat(d.price || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })} (${stock > 0 ? `${stock} in stock` : 'Out of stock'})`,
                                      device: d
                                    };
                                  })}
                                  isOptionDisabled={({ device }) => device?.stock_left <= 0 && !savedDevices.has(String(device.device_id || device.id))}
                                  formatOptionLabel={(option) => {
                                    if (option.device) {
                                      const stock = option.device.stock_left;
                                      return (
                                        <div className="item-option d-flex justify-content-between align-items-center w-100 gap-2" style={{ fontSize: '0.88rem' }}>
                                          <span className="item-option-name fw-semibold">{option.device.name}</span>
                                          <div className="d-flex align-items-center gap-2 flex-shrink-0">
                                            <span className="fw-bold text-primary">₹{parseFloat(option.device.price || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                                            <span className={`badge ${stock > 0 ? 'bg-success-subtle text-success border border-success-subtle' : 'bg-secondary-subtle text-secondary border border-secondary-subtle'}`} style={{ fontSize: '0.7rem', padding: '3px 8px', borderRadius: '12px' }}>
                                              {stock > 0 ? `${stock} in stock` : 'Out of stock'}
                                            </span>
                                          </div>
                                        </div>
                                      );
                                    }
                                    return option.label;
                                  }}
                                  value={addItemForm.description ? { value: `${addItemForm.device_id || ''}|${addItemForm.description}`, label: addItemForm.description } : null}
                                  onChange={(opt) => {
                                    if (!opt) {
                                      updateAddItemForm(prev => ({ ...prev, description: '', device_id: null, catalogPrice: 0, unitPrice: '', unit: 'Piece' }));
                                      return;
                                    }
                                    const selectedDevice = opt.device;
                                    const [dId, dName, dPrice] = opt.value.split('|');
                                    const cp = savedLineRate(dId, dName) ?? parseFloat(dPrice || 0);
                                    const defaultUnit = selectedDevice ? (selectedDevice.default_unit || 'Piece') : 'Piece';
                                    updateAddItemForm(prev => ({
                                      ...prev,
                                      device_id: dId || null,
                                      description: dName || '',
                                      catalogPrice: cp,
                                      unitPrice: cp,
                                      unit: defaultUnit || prev.unit || 'Piece'
                                    }));
                                  }}
                                  isClearable
                                  isSearchable
                                  isDisabled={priceLocked}
                                  placeholder="-- Search / Select Item --"
                                  styles={selectStyles}
                                  menuPortalTarget={document.body}
                                />
                              </div>
                              )}
                            </div>
                          )}

                          {addItemForm.category === 'service' && (
                            <div className="row g-3 mb-3">
                              <div className="col-md-6">
                                <label className="form-label small fw-semibold mb-1">Predefined / Custom Service</label>
                                <CreatableSelect
                                  className="react-select-container"
                                  classNamePrefix="react-select"
                                  isClearable
                                  isSearchable
                                  isDisabled={priceLocked}
                                  options={serviceOptions.map(s => ({ value: s, label: s }))}
                                  value={addItemForm.description ? { value: addItemForm.description, label: addItemForm.description } : null}
                                  onChange={(opt) => {
                                    if (!opt) {
                                      updateAddItemForm(prev => ({ ...prev, description: '' }));
                                      return;
                                    }
                                    const val = opt.value;
                                    if (val && !serviceOptions.includes(val)) {
                                      setServiceOptions(prev => [...prev, val]);
                                    }
                                    updateAddItemForm(prev => ({
                                      ...prev,
                                      description: val === 'Custom Service' ? '' : val,
                                      unit: prev.unit || 'Service'
                                    }));
                                  }}
                                  onCreateOption={(inputValue) => {
                                    const newService = inputValue.trim();
                                    if (newService) {
                                      if (!serviceOptions.includes(newService)) {
                                        setServiceOptions(prev => [...prev, newService]);
                                      }
                                      updateAddItemForm(prev => ({
                                        ...prev,
                                        description: newService,
                                        unit: prev.unit || 'Service'
                                      }));
                                    }
                                  }}
                                  placeholder="-- Search or Type New Service --"
                                  formatCreateLabel={(inputValue) => `+ Add custom service: "${inputValue}"`}
                                  styles={selectStyles}
                                  menuPortalTarget={document.body}
                                />
                              </div>
                              <div className="col-md-6">
                                <label className="form-label small fw-semibold mb-1">Service Description / Title</label>
                                <input
                                  type="text"
                                  className="form-control form-control-sm rounded-3 bg-white"
                                  placeholder="e.g. On-site Installation Service"
                                  disabled={priceLocked}
                                  value={addItemForm.description}
                                  onChange={e => updateAddItemForm(prev => ({ ...prev, description: e.target.value }))}
                                />
                              </div>
                            </div>
                          )}

                          {addItemForm.category === 'subscription' && (
                            <div className="row g-3 mb-3">
                              <div className="col-md-12">
                                <label className="form-label small fw-semibold mb-1">Select Subscription Plan</label>
                                <Select
                                  className="react-select-container"
                                  classNamePrefix="react-select"
                                  options={[
                                    {
                                      label: 'Software Subscription Plans',
                                      options: itemOptions.plans.filter(p => Number(p.is_device_subscription) !== 1).map(p => ({
                                        value: `${p.id}|${p.name}`,
                                        label: `${p.name} — ₹${parseFloat(p.price || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
                                        plan: p
                                      }))
                                    },
                                    {
                                      label: 'Hardware Device Plans',
                                      options: itemOptions.plans.filter(p => Number(p.is_device_subscription) === 1).map(p => ({
                                        value: `${p.id}|${p.name}`,
                                        label: `${p.name} — ₹${parseFloat(p.price || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
                                        plan: p
                                      }))
                                    }
                                  ]}
                                  value={addItemForm.description ? { value: `${addItemForm.device_id || ''}|${addItemForm.description}`, label: addItemForm.description } : null}
                                  onChange={(opt) => {
                                    if (!opt) {
                                      updateAddItemForm(prev => ({ ...prev, description: '', device_id: null, catalogPrice: 0, unitPrice: '', validityPeriod: '', unit: 'Month' }));
                                      return;
                                    }
                                    const [pId, pName] = opt.value.split('|');
                                    const match = opt.plan || itemOptions.plans.find(p => String(p.id) === String(pId) || p.name === pName);
                                    const cp = savedLineRate(match ? match.id : pId, match ? match.name : pName) ?? (match ? parseFloat(match.price || 0) : 0);
                                    let valPeriod = '';
                                    if (match?.validity_days) {
                                      const days = parseInt(match.validity_days);
                                      if (days > 0 && days % 365 === 0) valPeriod = `${days / 365} Year${days / 365 > 1 ? 's' : ''}`;
                                      else valPeriod = `${days} Days`;
                                    }
                                    updateAddItemForm(prev => ({
                                      ...prev,
                                      device_id: match ? match.id : (pId || null),
                                      description: match ? match.name : pName,
                                      catalogPrice: cp,
                                      unitPrice: cp,
                                      validityPeriod: valPeriod,
                                      unit: 'Month'
                                    }));
                                  }}
                                  isClearable
                                  isSearchable
                                  isDisabled={priceLocked}
                                  placeholder="-- Search / Select Subscription Plan --"
                                  styles={selectStyles}
                                  menuPortalTarget={document.body}
                                />
                              </div>
                            </div>
                          )}

                          {addItemForm.category === 'other' && (
                            <div className="row g-3 mb-3">
                              <div className="col-md-12">
                                <label className="form-label small fw-semibold mb-1">Description / Charge Title</label>
                                <input
                                  type="text"
                                  className="form-control form-control-sm rounded-3 bg-white"
                                  placeholder="e.g. Transportation / Custom Charge"
                                  disabled={priceLocked}
                                  value={addItemForm.description}
                                  onChange={e => updateAddItemForm(prev => ({ ...prev, description: e.target.value }))}
                                />
                              </div>
                            </div>
                          )}

                          {/* Common Form Fields: Qty, Unit, Rate, Discount, Validity, HSN/SAC */}
                          {(() => {
                            const isSubscription = addItemForm.category === 'subscription';
                            const showValidity = isSubscription || (addItemForm.category === 'product' && addItemForm.subType === 'device');
                            // Subscriptions are billed per plan: no Quantity / Unit, so HSN and rate take the full row
                            const fieldCol = isSubscription ? 'col-md-6' : 'col-md-3';
                            const catRate = parseFloat(addItemForm.catalogPrice || addItemForm.unitPrice || 0);
                            const qty = parseInt(addItemForm.quantity || 1, 10);
                            const itemDiscVal = parseFloat(addItemForm.itemDiscountValue) || 0;
                            const itemDiscType = addItemForm.itemDiscountType || 'percentage';

                            let itemDiscAmt = 0;
                            if (itemDiscVal > 0) {
                              if (itemDiscType === 'percentage') {
                                itemDiscAmt = (catRate * qty) * (itemDiscVal / 100);
                              } else {
                                itemDiscAmt = Math.min(catRate * qty, itemDiscVal);
                              }
                            }
                            const itemNet = Math.max(0, (catRate * qty) - itemDiscAmt);

                            return (
                              <>
                                <div className="row g-3 mb-3">
                                  <div className={fieldCol}>
                                    <label className="form-label small fw-semibold mb-1">HSN / SAC Code</label>
                                    <input
                                      type="text"
                                      className="form-control form-control-sm rounded-3 bg-white"
                                      placeholder="Enter HSN / SAC code"
                                      value={addItemForm.hsn_sac || ''}
                                      onChange={e => updateAddItemForm(prev => ({ ...prev, hsn_sac: e.target.value }))}
                                    />
                                  </div>
                                  {!isSubscription && (<>
                                  <div className="col-md-3">
                                    <label className="form-label small fw-semibold mb-1">{addItemForm.category === 'service' ? 'No. of Devices' : 'Quantity'}</label>
                                    <input
                                      type="number"
                                      min="1"
                                      className="form-control form-control-sm rounded-3 bg-white"
                                      disabled={priceLocked}
                                      value={addItemForm.quantity}
                                      onChange={e => updateAddItemForm(prev => ({ ...prev, quantity: parseInt(e.target.value) || 1 }))}
                                    />
                                  </div>
                                  <div className="col-md-3">
                                    <label className="form-label small fw-semibold mb-1">Unit</label>
                                    <select
                                      className="form-select form-select-sm rounded-3"
                                      value={addItemForm.unit}
                                      onChange={e => updateAddItemForm(prev => ({ ...prev, unit: e.target.value }))}
                                    >
                                      {UNIT_OPTIONS.map(u => <option key={u} value={u}>{u}</option>)}
                                    </select>
                                  </div>
                                  </>)}
                                  <div className={fieldCol}>
                                    <label className="form-label small fw-semibold mb-1">Catalog Rate (₹)</label>
                                    <input
                                      type="number"
                                      min="0"
                                      max={MAX_AMOUNT}
                                      step="0.01"
                                      className="form-control form-control-sm rounded-3 bg-white"
                                      placeholder="0.00"
                                      disabled={priceLocked}
                                      value={addItemForm.catalogPrice !== undefined && addItemForm.catalogPrice !== '' ? addItemForm.catalogPrice : addItemForm.unitPrice}
                                      onChange={e => updateAddItemForm(prev => ({ ...prev, catalogPrice: e.target.value, unitPrice: e.target.value }))}
                                    />
                                  </div>
                                </div>

                                {/* Item-Level Discount & GST Row */}
                                <div className="row g-3 mb-3 align-items-end">
                                  <div className="col-md-6">
                                    <label className="form-label small fw-semibold mb-1">Item Discount (Optional)</label>
                                    <div className="input-group input-group-sm">
                                      <input
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        className="form-control bg-white rounded-start-3"
                                        placeholder="0"
                                        value={addItemForm.itemDiscountValue || ''}
                                        onChange={e => updateAddItemForm(prev => ({ ...prev, itemDiscountValue: e.target.value }))}
                                      />
                                      <button
                                        type="button"
                                        className={`btn px-3 text-nowrap fw-semibold ${itemDiscType === 'percentage' ? 'btn-primary' : 'btn-outline-secondary'}`}
                                        style={{ fontSize: '0.8rem' }}
                                        onClick={() => updateAddItemForm(prev => ({ ...prev, itemDiscountType: 'percentage' }))}
                                      >
                                        %
                                      </button>
                                      <button
                                        type="button"
                                        className={`btn px-3 text-nowrap fw-semibold rounded-end-3 ${itemDiscType === 'fixed' ? 'btn-primary' : 'btn-outline-secondary'}`}
                                        style={{ fontSize: '0.8rem' }}
                                        onClick={() => updateAddItemForm(prev => ({ ...prev, itemDiscountType: 'fixed' }))}
                                      >
                                        ₹ Amount
                                      </button>
                                    </div>
                                  </div>

                                  {/* GST applies to the whole invoice; leave empty or 0 for no tax */}
                                  {GST_FIELDS.map(({ key, label }) => (
                                    <div key={key} className="col-6 col-md-3">
                                      <label className="form-label small fw-semibold mb-1">{label} (%)</label>
                                      <input
                                        type="number"
                                        min="0"
                                        max="100"
                                        step="0.1"
                                        className="form-control form-control-sm rounded-3 bg-white"
                                        placeholder="0"
                                        value={gstDraft[key] ?? ''}
                                        onChange={e => {
                                          const value = clampPercent(e.target.value);
                                          setGstDraft(prev => ({ ...prev, [key]: value }));
                                        }}
                                      />
                                    </div>
                                  ))}
                                </div>

                                {/* Validity & Net Amount Row */}
                                <div className="row g-3 mb-3 align-items-end">
                                  {showValidity && (
                                    <div className="col-md-6">
                                      <label className="form-label small fw-semibold mb-1">Validity Period</label>
                                      <input
                                        type="text"
                                        className="form-control form-control-sm rounded-3 bg-white"
                                        placeholder="e.g. 1 Year"
                                        value={addItemForm.validityPeriod}
                                        onChange={e => updateAddItemForm(prev => ({ ...prev, validityPeriod: e.target.value }))}
                                      />
                                    </div>
                                  )}
                                  <div className={`${showValidity ? 'col-md-6' : 'col-12'} text-end`}>
                                    {catRate > 0 && (
                                      <span className="badge bg-light text-dark border p-2" style={{ fontSize: '0.82rem' }}>
                                        Net Amount: <strong className="text-primary" title={formatINRFull(itemNet)}>{formatINR(itemNet)}</strong>
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </>
                            );
                          })()}

                          {/* Submit Item Button */}
                          <div className="add-item-actions d-flex justify-content-end gap-2">
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-secondary rounded-pill px-3"
                              onClick={() => {
                                setShowAddItemPanel(false);
                                setEditingItemIndex(null);
                              }}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-primary rounded-pill px-4 fw-semibold"
                              onClick={async () => {
                                if (!addItemForm.description) {
                                  showModal('Warning', 'Please select or enter an item description.');
                                  return;
                                }
                                if (isKitLine(addItemForm) && !(addItemForm.kitComponents || []).length) {
                                  showModal('Warning', 'This kit has no items. Add items to it under Kits / Packages first.');
                                  return;
                                }
                                const noStock = addItemForm.category === 'product' && stockProblem(itemOptions.devices, otherLines, addItemForm, savedDevices);
                                if (noStock) {
                                  showModal('Warning', noStock);
                                  return;
                                }
                                if (await subscriptionAlreadyInvoiced(addItemForm)) return;

                                const catP = parseFloat(addItemForm.catalogPrice || addItemForm.unitPrice || 0);
                                const qty = parseInt(addItemForm.quantity || 1, 10);
                                const itemDiscVal = parseFloat(addItemForm.itemDiscountValue) || 0;
                                const itemDiscType = addItemForm.itemDiscountType || 'percentage';

                                let itemDiscAmt = 0;
                                if (itemDiscVal > 0) {
                                  if (itemDiscType === 'percentage') {
                                    itemDiscAmt = (catP * qty) * (itemDiscVal / 100);
                                  } else {
                                    itemDiscAmt = Math.min(catP * qty, itemDiscVal);
                                  }
                                }
                                const itemNet = Math.max(0, (catP * qty) - itemDiscAmt);
                                const effUnitPrice = qty > 0 ? (itemNet / qty) : catP;

                                const newItem = {
                                  id: editingItemIndex !== null ? lineItems[editingItemIndex].id : (Date.now() + Math.random()),
                                  ...addItemForm,
                                  type: addItemForm.type || 'Device',
                                  quantity: qty,
                                  catalogPrice: catP,
                                  itemDiscountType: itemDiscType,
                                  itemDiscountValue: itemDiscVal,
                                  discountAmount: itemDiscAmt,
                                  netAmount: itemNet,
                                  unitPrice: effUnitPrice,
                                  // A line already on the invoice stays marked as saved after it's edited
                                  savedLine: editingItemIndex !== null ? !!lineItems[editingItemIndex].savedLine : false
                                };

                                let nextItems;
                                if (editingItemIndex !== null) {
                                  nextItems = [...lineItems];
                                  nextItems[editingItemIndex] = newItem;
                                } else {
                                  nextItems = [...lineItems, newItem];
                                }
                                if (discountExceedsOutstanding(calculateTotals(nextItems, { ...invoiceData, ...gstDraft }))) {
                                  showModal('Warning', outstandingDiscountMessage());
                                  return;
                                }
                                setLineItems(nextItems);
                                setInvoiceData(prev => ({ ...prev, ...gstDraft }));

                                setShowAddItemPanel(false);
                                setEditingItemIndex(null);
                                resetAddItemForm();
                              }}
                            >
                              {editingItemIndex !== null ? 'Save Changes' : (isProforma ? '+ Add Item to Proforma' : '+ Add Item to Invoice')}
                            </button>
                          </div>
                        </div>
                      )}

                      {/* LINE ITEM CARDS LIST */}
                      {lineItems.length === 0 && !showAddItemPanel ? (
                        <div className="text-center py-5 border rounded-4 bg-light">
                          <Info size={36} className="text-muted mb-2 opacity-50" />
                          <h6 className="fw-semibold text-dark mb-1">No items added yet</h6>
                          <p className="text-muted small mb-3">Add a product, device, subscription, service, or custom charge to build this document.</p>
                          {!itemsLocked && (
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-primary rounded-pill px-4 fw-semibold"
                              disabled={generating || previewGenerating}
                              onClick={() => openItemPanel()}
                            >
                              <Plus size={15} className="me-1" /> Add First Item
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="d-flex flex-column gap-3">
                          {lineItems.map((item, index) => {
                            // The line being edited is shown in the edit panel above, not repeated here
                            if (index === editingItemIndex) return null;
                            const badge = getCategoryBadge(item);
                            const qty = parseInt(item.quantity || 1, 10);
                            const catRate = item.catalogPrice > 0 ? parseFloat(item.catalogPrice) : (parseFloat(item.unitPrice) > 0 ? parseFloat(item.unitPrice) : 0);
                            const itemGross = catRate * qty;

                            let discType = item.itemDiscountType || 'percentage';
                            let discVal = parseFloat(item.itemDiscountValue) || 0;
                            let discAmt = 0;
                            let discPct = 0;

                            if (discVal > 0) {
                              if (discType === 'percentage') {
                                discAmt = itemGross * (discVal / 100);
                                discPct = discVal;
                              } else {
                                discAmt = Math.min(itemGross, discVal);
                                discPct = itemGross > 0 ? (discAmt / itemGross) * 100 : 0;
                              }
                            } else if (item.catalogPrice > 0 && parseFloat(item.unitPrice) < item.catalogPrice && item.showDiscountOnPdf !== false) {
                              const unitP = parseFloat(item.unitPrice || 0);
                              discAmt = (catRate - unitP) * qty;
                              discPct = catRate > 0 ? ((catRate - unitP) / catRate) * 100 : 0;
                            }

                            const itemNet = Math.max(0, itemGross - discAmt);

                            return (
                              <div key={item.id || index} className="card border rounded-4 p-3 bg-white shadow-sm hover-shadow transition">
                                <div className="d-flex justify-content-between align-items-start gap-2">
                                  <div className="flex-grow-1">
                                    <div className="d-flex align-items-center justify-content-between mb-1">
                                      <div className="d-flex align-items-center gap-2 flex-wrap">
                                        <h6 className="fw-bold text-dark mb-0" style={{ fontSize: '0.98rem' }}>
                                          {item.description || 'Unnamed Item'}
                                        </h6>
                                        <span className="badge font-semibold" style={{ backgroundColor: badge.bg, color: badge.color, fontSize: '0.72rem', padding: '3px 8px', borderRadius: '12px' }}>
                                          {badge.label}
                                        </span>
                                      </div>
                                      <div className="fw-extrabold text-dark ms-2 text-nowrap" style={{ fontSize: '1.05rem' }} title={formatINRFull(itemNet)}>
                                        {formatINR(itemNet)}
                                      </div>
                                    </div>

                                    <div className="text-muted small mb-1" style={{ fontSize: '0.8rem' }}>
                                      {(item.hsn_sac || item.hsnSac) && <span>HSN/SAC: {item.hsn_sac || item.hsnSac}</span>}
                                      {(item.hsn_sac || item.hsnSac) && item.validityPeriod && <span className="mx-1">•</span>}
                                      {item.validityPeriod && <span>Validity: {item.validityPeriod}</span>}
                                    </div>

                                    <div className="text-secondary small d-flex align-items-center gap-2 flex-wrap" style={{ fontSize: '0.82rem' }}>
                                      <span>
                                        <strong>{qty}</strong> {item.unit || 'Piece'} × <span title={formatINRFull(catRate)}>{formatINR(catRate)}</span>
                                      </span>
                                      {discAmt > 0 && (
                                        <span className="badge bg-danger-subtle text-danger border border-danger-subtle px-2 py-0.5 fw-semibold" style={{ fontSize: '0.73rem', borderRadius: '8px' }}>
                                          Discount: {discPct > 0 ? `${discPct.toFixed(2)}% ` : ''}(-{formatINR(discAmt)})
                                        </span>
                                      )}
                                      {isKitLine(item) && (item.kitComponents || []).length > 0 && (
                                        <button
                                          type="button"
                                          className="btn btn-link btn-sm p-0 fw-semibold"
                                          style={{ fontSize: '0.8rem' }}
                                          onClick={() => setOpenKitSplits(prev => ({ ...prev, [item.id]: !prev[item.id] }))}
                                        >
                                          {openKitSplits[item.id] ? 'Hide split up' : 'Split up'}
                                        </button>
                                      )}
                                      {isKitLine(item) && (item.kitComponents || []).length > 0 && (
                                        <label className="d-inline-flex align-items-center gap-1 mb-0" style={{ fontSize: '0.8rem', cursor: 'pointer' }}>
                                          <input
                                            type="checkbox"
                                            className="form-check-input m-0"
                                            checked={!!item.showSplitOnPdf}
                                            disabled={generating || previewGenerating}
                                            onChange={(e) => {
                                              const checked = e.target.checked;
                                              setLineItems(prev => prev.map((line, i) => (i === index ? { ...line, showSplitOnPdf: checked } : line)));
                                            }}
                                          />
                                          Show split up on PDF
                                        </label>
                                      )}
                                    </div>
                                    {isKitLine(item) && openKitSplits[item.id] && (
                                      <table className="table table-sm mb-0 mt-2" style={{ fontSize: '0.8rem' }}>
                                        <thead>
                                          <tr><th>Item in kit</th><th className="text-end">Qty</th></tr>
                                        </thead>
                                        <tbody>
                                          {(item.kitComponents || []).map((part, partIndex) => (
                                            <tr key={partIndex}>
                                              <td>{categoryLabel(part.type)}</td>
                                              <td className="text-end">{qty * (parseInt(part.quantity, 10) || 1)} {part.unit || 'Piece'}</td>
                                            </tr>
                                          ))}
                                        </tbody>
                                      </table>
                                    )}
                                  </div>

                                  <div className="line-item-actions d-flex align-items-center gap-1 ms-2">
                                    <button
                                      type="button"
                                      className="btn btn-xs btn-light text-secondary border px-2 py-0"
                                      style={{ fontSize: '0.75rem', borderRadius: '6px', height: '24px' }}
                                      disabled={generating || previewGenerating}
                                      onClick={() => {
                                        openItemPanel(index, {
                                          category: item.category || mapTypeToMeta(item.type).category,
                                          subType: item.subType || mapTypeToMeta(item.type).subType,
                                          type: item.type || 'Device',
                                          description: item.description || '',
                                          device_id: item.device_id || null,
                                          catalogPrice: item.catalogPrice || item.unitPrice || 0,
                                          unitPrice: item.unitPrice || 0,
                                          itemDiscountType: item.itemDiscountType || 'percentage',
                                          itemDiscountValue: item.itemDiscountValue || '',
                                          quantity: item.quantity || 1,
                                          unit: item.unit || 'Piece',
                                          validityPeriod: item.validityPeriod || '',
                                          hsn_sac: item.hsn_sac || item.hsnSac || '',
                                          showDiscountOnPdf: item.showDiscountOnPdf !== false,
                                          kit_id: item.kit_id || null,
                                          kitComponents: item.kitComponents || null,
                                          showSplitOnPdf: !!item.showSplitOnPdf
                                        });
                                      }}
                                    >
                                      Edit
                                    </button>
                                    {!isPaidLine(item) && (
                                      <button
                                        type="button"
                                        className="btn btn-xs btn-outline-danger border-0 p-0 ms-1"
                                        disabled={generating || previewGenerating}
                                        onClick={() => setLineItems(lineItems.filter((_, i) => i !== index))}
                                      >
                                        <XCircle size={18} />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 4. TERMS & CONDITIONS (OPTIONAL) */}
                  <div className="card shadow-sm border-0 rounded-4 mb-4 bg-white">
                    <div className="card-header bg-transparent border-0 p-4 d-flex justify-content-between align-items-center">
                      <div>
                        <h6 className="mb-1 fw-bold text-dark" style={{ fontSize: '1rem' }}>
                          Terms & Conditions <span className="text-muted fw-normal small">(Optional)</span>
                        </h6>
                        <p className="text-muted small mb-0">
                          {customTerms === null ? 'The standard terms are printed on the document' : 'Edit the terms for this document — one term per line'}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-secondary rounded-pill px-3 py-1 fw-semibold d-flex align-items-center gap-1"
                        style={{ fontSize: '0.8rem' }}
                        disabled={loadingTerms}
                        onClick={() => (customTerms === null ? resetTermsToDefault() : setCustomTerms(null))}
                      >
                        {loadingTerms && <Loader2 size={13} className="spin" />}
                        {customTerms === null ? 'Customize Terms ▼' : 'Use Standard Terms ▲'}
                      </button>
                    </div>
                    {customTerms !== null && (
                      <div className="card-body px-4 pb-4 pt-0">
                        <textarea
                          className="form-control rounded-3"
                          rows={8}
                          style={{ fontSize: '0.88rem' }}
                          value={customTerms}
                          onChange={e => setCustomTerms(e.target.value)}
                          placeholder="One term per line"
                        />
                        <div className="d-flex justify-content-between align-items-center mt-2">
                          <small className="text-muted">Leave empty to print the standard terms.</small>
                          <button type="button" className="btn btn-link btn-sm p-0 text-decoration-none fw-semibold" disabled={loadingTerms} onClick={resetTermsToDefault}>
                            Reset to standard terms
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </fieldset>
          </div>

          {/* RIGHT COLUMN: STICKY SUMMARY SIDEBAR */}
          <div className="col-lg-4">
            <div className="card shadow-sm border-0 rounded-4 sticky-top bg-white overflow-hidden" style={{ top: '20px' }}>
              <div className="card-header bg-primary text-white border-0 py-3 px-4">
                <h6 className="mb-0 text-white fw-bold">{isProforma ? 'Proforma Summary' : 'Invoice Summary'}</h6>
              </div>
              <div className="card-body p-4">
                {selectedCustomer && !lockError && totals ? (
                  <>
                    {customerDetails && (
                      <div className="pb-3 mb-3 border-bottom">
                        <span className="text-muted small d-block mb-1">Billed To</span>
                        <strong className="text-dark d-block fs-6">{customerDetails.Name}</strong>
                        {customerDetails.Company_short_name && <span className="text-secondary small d-block">{customerDetails.Company_short_name}</span>}
                      </div>
                    )}

                    <div className="d-flex justify-content-between mb-2">
                      <span className="text-muted small">Items Count</span>
                      <strong className="small text-dark">{totals.itemsCount}</strong>
                    </div>

                    <div className="d-flex justify-content-between mb-2">
                      <span className="text-muted small">Subtotal</span>
                      <strong className="small text-dark" title={formatINRFull(totals.grossSubtotal)}>{formatINR(totals.grossSubtotal)}</strong>
                    </div>

                    {parseFloat(totals.totalItemDiscounts) > 0 && (
                      <div className="d-flex justify-content-between mb-2 text-danger">
                        <span className="small">Item Discounts</span>
                        <strong className="small" title={formatINRFull(totals.totalItemDiscounts)}>-{formatINR(totals.totalItemDiscounts)}</strong>
                      </div>
                    )}

                    {/* Invoice Discount Section */}
                    <div className="my-3 py-2 border-top border-bottom bg-light-subtle rounded-3 px-2">
                      {!showInvoiceDiscount ? (
                        <button
                          type="button"
                          className="btn btn-link text-primary p-0 small fw-semibold text-decoration-none d-flex align-items-center gap-1"
                          onClick={() => {
                            setShowInvoiceDiscount(true);
                            if (!invoiceDiscountValue) setInvoiceDiscountValue('');
                          }}
                        >
                          <Plus size={14} /> Add Invoice Discount
                        </button>
                      ) : (
                        <div>
                          <div className="d-flex justify-content-between align-items-center mb-2">
                            <span className="text-muted small fw-semibold">Invoice Discount</span>
                            <button
                              type="button"
                              className="btn btn-link text-danger p-0 border-0 text-decoration-none"
                              style={{ fontSize: '0.75rem' }}
                              onClick={() => {
                                setShowInvoiceDiscount(false);
                                setInvoiceDiscountValue(0);
                              }}
                            >
                              Remove
                            </button>
                          </div>
                          <div className="d-flex align-items-center flex-wrap gap-2 mb-2">
                            <div className="input-group input-group-sm flex-grow-1">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                className="form-control bg-white rounded-start-3"
                                placeholder="0"
                                value={invoiceDiscountValue}
                                onChange={e => setInvoiceDiscountValue(e.target.value)}
                              />
                              <button
                                type="button"
                                className={`btn px-2 text-nowrap fw-semibold ${invoiceDiscountType === 'percentage' ? 'btn-primary' : 'btn-outline-secondary'}`}
                                style={{ fontSize: '0.75rem' }}
                                onClick={() => setInvoiceDiscountType('percentage')}
                              >
                                %
                              </button>
                              <button
                                type="button"
                                className={`btn px-2 text-nowrap fw-semibold rounded-end-3 ${invoiceDiscountType === 'fixed' ? 'btn-primary' : 'btn-outline-secondary'}`}
                                style={{ fontSize: '0.75rem' }}
                                onClick={() => setInvoiceDiscountType('fixed')}
                              >
                                ₹ Amount
                              </button>
                            </div>
                            <div className="ms-auto text-danger fw-bold small text-nowrap">
                              -{formatINR(totals.invoiceDiscountAmount)}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="d-flex justify-content-between mb-2">
                      <span className="text-muted small">Taxable Amount</span>
                      <strong className="small text-dark" title={formatINRFull(totals.taxableAmount)}>{formatINR(totals.taxableAmount)}</strong>
                    </div>

                    {/* GST rows appear only when a rate above 0% is entered */}
                    {GST_FIELDS.filter(({ key }) => totals[key] > 0).map(({ key, amountKey, label }) => (
                      <div key={key} className="d-flex justify-content-between mb-2">
                        <span className="text-muted small">{label} ({totals[key]}%)</span>
                        <strong className="small text-dark" title={formatINRFull(totals[amountKey])}>{formatINR(totals[amountKey])}</strong>
                      </div>
                    ))}

                    {parseFloat(totals.roundOff || 0) !== 0 && (
                      <div className="d-flex justify-content-between mb-3">
                        <span className="text-muted small">Round Off</span>
                        <strong className="small text-dark">₹{parseFloat(totals.roundOff).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
                      </div>
                    )}

                    <hr className="my-3" />

                    <div className="d-flex justify-content-between align-items-center mb-3">
                      <span className="text-muted fw-bold small">Total</span>
                      <strong className="text-dark fw-bold" title={formatINRFull(totals.grandTotal)}>{formatINR(totals.grandTotal)}</strong>
                    </div>

                    <div className="d-flex justify-content-between align-items-center p-3 bg-primary-subtle rounded-3 border border-primary-subtle mb-4">
                      <span className="fw-bold text-primary" style={{ fontSize: '0.9rem' }}>Net Payable</span>
                      <h4 className="mb-0 text-primary fw-bold text-end" title={formatINRFull(totals.netTotal)}>{formatINR(totals.netTotal)}</h4>
                    </div>

                    <div className="d-grid gap-2">
                      <button
                        className="btn btn-outline-primary btn-md rounded-pill d-flex align-items-center justify-content-center fw-semibold"
                        onClick={handlePreview}
                        disabled={previewGenerating || generating || activeLineItems.length === 0}
                      >
                        {previewGenerating ? <span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span> : <Eye className="me-2" size={18} />}
                        {previewGenerating ? 'Generating Preview...' : (isProforma ? 'Preview Proforma' : 'Preview Invoice')}
                      </button>
                      <button
                        className="btn btn-primary btn-md rounded-pill d-flex align-items-center justify-content-center fw-bold shadow-sm"
                        onClick={handleGenerate}
                        disabled={generating || previewGenerating || activeLineItems.length === 0}
                      >
                        {generating ? <span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span> : <FileCheck2 className="me-2" size={18} />}
                        {generating ? 'Processing...' : (editInvoiceId ? (isProforma ? 'Update Proforma' : 'Update & Regenerate Invoice') : (isProforma ? 'Create Proforma Invoice' : 'Generate Invoice'))}
                      </button>
                      <button
                        className="btn btn-link text-secondary btn-sm mt-1"
                        onClick={() => guardInvoiceForm(handleFormBack)}
                        disabled={generating || previewGenerating}
                      >
                        {isProforma ? 'Go Back to Proformas' : 'Go Back to Invoices'}
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="text-center py-5 text-muted">
                    <Info size={32} className="mb-2 opacity-50" />
                    <p className="mb-0 small">Select a customer and add items to view the live summary.</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Convert Proforma Modal */}
      {showConvertModal && proformaToConvert && createPortal(
        <>
          <div className="modal-backdrop fade show" style={{ zIndex: 1060, backgroundColor: 'rgba(0,0,0,0.5)' }}></div>
          <div className="modal fade show d-block" tabIndex="-1" style={{ zIndex: 1070 }}>
            <div className="modal-dialog modal-dialog-centered">
              <div className="modal-content rounded-4 border-0 shadow-lg">
                <div className="modal-header border-0 pb-0">
                  <h5 className="modal-title fw-bold text-dark d-flex align-items-center gap-2">
                    <FileCheck2 size={22} className="text-primary" /> Convert to Final Invoice?
                  </h5>
                  <button type="button" className="btn-close" onClick={() => setShowConvertModal(false)}></button>
                </div>
                <div className="modal-body py-4 px-4">
                  <p className="text-muted small mb-3">
                    This action will convert this Proforma Invoice into an official <strong>Final Tax Invoice</strong> (e.g. INV-2026-XXXX) with its own lifecycle.
                  </p>
                  <div className="p-3 bg-light rounded-3 border mb-3" style={{ fontSize: '0.9rem' }}>
                    <div className="d-flex justify-content-between mb-2">
                      <span className="text-muted">Proforma Number:</span>
                      <strong className="text-dark">{proformaToConvert.invoice_number}</strong>
                    </div>
                    <div className="d-flex justify-content-between mb-2">
                      <span className="text-muted">Customer:</span>
                      <strong className="text-dark">{proformaToConvert.client_name || proformaToConvert.company_name || 'Customer'}</strong>
                    </div>
                    <div className="d-flex justify-content-between">
                      <span className="text-muted">Estimated Total:</span>
                      <strong className="text-primary fs-6" title={formatINRFull(proformaToConvert.total_amount)}>{formatINR(proformaToConvert.total_amount)}</strong>
                    </div>
                  </div>
                  <div className="alert alert-warning small mb-0 rounded-3 d-flex align-items-center">
                    <Info size={16} className="me-2 flex-shrink-0" /> Once converted, the proforma status will be set to 'Converted' and linked to the new Invoice.
                  </div>
                </div>
                <div className="modal-footer border-0 pt-0 px-4 pb-4 d-flex justify-content-between align-items-center">
                  <button type="button" className="btn btn-outline-secondary rounded-pill px-3 fw-semibold d-flex align-items-center gap-1" onClick={() => {
                    const pfToEdit = proformaToConvert;
                    setShowConvertModal(false);
                    setProformaToConvert(null);
                    handleEditInvoice(pfToEdit);
                  }}>
                    <Edit3 size={15} /> Edit Proforma First
                  </button>
                  <div className="d-flex gap-2">
                    <button type="button" className="btn btn-outline-secondary rounded-pill px-4" onClick={() => setShowConvertModal(false)}>Cancel</button>
                    <button type="button" className="btn type-button btn-primary rounded-pill px-4 fw-semibold d-flex align-items-center gap-2" disabled={convertingProforma} onClick={() => handleConvertProforma(proformaToConvert)}>
                      {convertingProforma ? <Loader2 size={16} className="spin" /> : <FileCheck2 size={16} />} Convert to Invoice
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </>,
        document.body
      )}

      {/* Custom Modal */}
      {modalConfig.show && createPortal(
        <>
          <div className="modal-backdrop fade show" style={{ zIndex: 1040 }}></div>
          <div className="modal fade show d-block" tabIndex="-1" style={{ zIndex: 1050 }}>
            <div className="modal-dialog modal-dialog-centered">
              <div className="modal-content border-0 shadow-lg">
                <div className={`modal-header border-0 text-white ${MODAL_HEADER_CLASS[modalConfig.variant] || 'bg-primary'}`}>
                  <h5 className="modal-title fw-bold" style={{ color: 'white' }}>{modalConfig.title}</h5>
                  <button type="button" className={`btn-close ${modalConfig.variant !== 'warning' ? 'btn-close-white' : ''}`} disabled={modalBusy} onClick={closeModal}></button>
                </div>
                <div className="modal-body py-4">
                  <p className="mb-0 fs-5">{modalConfig.message}</p>
                </div>
                <div className="modal-footer border-0">
                  <button type="button" className="btn btn-light fw-bold" disabled={modalBusy} onClick={closeModal}>
                    {modalConfig.isConfirm ? 'Cancel' : 'Close'}
                  </button>
                  {modalConfig.isConfirm && (
                    <button type="button" className="btn btn-primary fw-bold d-flex align-items-center gap-2" disabled={modalBusy} onClick={runModalConfirm}>
                      {modalBusy && <Loader2 size={16} className="spin" />}
                      {modalBusy ? 'Please wait...' : 'Confirm'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </>,
        document.body
      )}

      {/* PDF Preview Modal */}
      {previewDocUrl && createPortal(
        <>
          <div className="modal-backdrop fade show" style={{ zIndex: 1040, backgroundColor: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(3px)' }}></div>
          <div className="modal fade show d-block" tabIndex="-1" style={{ zIndex: 1050 }}>
            <div className="modal-dialog modal-xl modal-dialog-centered" style={{ maxWidth: '90%' }}>
              <div className="modal-content overflow-hidden border-0 shadow-lg" style={{ backgroundColor: '#323639', borderRadius: '12px' }}>
                <div className="modal-header border-0 py-2 px-4" style={{ backgroundColor: '#323639' }}>
                  <h5 className="modal-title fs-6 text-light fw-semibold m-0">{isProforma ? 'Proforma Invoice Preview' : 'Invoice Preview'}</h5>
                  <div className="ms-auto d-flex align-items-center">
                    <button type="button" className="btn-close btn-close-white" onClick={() => setPreviewDocUrl(null)}></button>
                  </div>
                </div>
                <div className="modal-body p-0" style={{ height: '80vh', backgroundColor: '#525659' }}>
                  <iframe src={previewDocUrl} style={{ width: '100%', height: '100%', border: 'none' }} title="Invoice Preview" />
                </div>
              </div>
            </div>
          </div>
        </>,
        document.body
      )}

    </div>
  );
}
