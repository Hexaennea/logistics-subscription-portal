import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { roleName } from '../utils/roles';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { API_URL } from '../config';
import {
  ArrowLeft, FileText, CreditCard, UserPlus, XCircle, AlertTriangle,
  MessageCircle, Loader2, Calendar, User, CheckCircle2, Clock,
  ChevronDown, ChevronRight, Building2, Phone, Mail, FileCheck2, List, Info, Edit3, Send, Eye,
  MoreVertical, Download, Printer, Trash2, Copy, Lock, Globe, Key, MapPin, Activity, Camera, Cpu, AlertCircle, Truck, Package, Search, Code
} from 'lucide-react';
import AssignmentChat from './AssignmentChat';
import { useAuth } from '../App';
import { etaError, todayInputMin } from '../utils/validation';
import { formatINR, formatINRFull } from '../utils/formatAmount';
import SkeletonLoader from './SkeletonLoader';
import InvoiceViewer from './InvoiceViewer';
import { fetchInvoiceHtml } from '../utils/invoiceHtml';
import { categoryLabel } from '../utils/itemTypes';

// How a payment was received (printed on its payment receipt)
const PAYMENT_MODE_OPTIONS = [['cash', 'Cash'], ['upi', 'UPI'], ['bank_transfer', 'Bank Transfer'], ['cheque', 'Cheque']];
const PAYMENT_MODE_LABELS = Object.fromEntries(PAYMENT_MODE_OPTIONS);

// Payment remarks fit on one receipt line; the quick picks keep common remarks spelled the same
const REMARKS_MAX = 60;
// Roles listed in "Received By" on Record Payment (the backend accepts only these)
const RECEIVED_BY_ROLES = ['Super Admin', 'Sales Admin', 'Admin'];
const REMARK_SUGGESTIONS = ['Advance Payment', 'Part Payment', 'Balance Payment', 'Final Payment', 'After Installation'];

// payment_date is saved as IST wall-clock time and arrives as "…Z", so it is shown in UTC to keep the
// saved date and time. Payments saved before the time was recorded (00:00:00) show the date only.
const formatPaymentDate = (value) => {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  const date = d.toLocaleDateString('en-GB', { timeZone: 'UTC' });
  if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0) return date;
  return `${date}, ${d.toLocaleTimeString('en-US', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit' })}`;
};

// ─── Payment receipt PDF (built by the backend each time it is viewed, never stored) ──
// The receipt viewer owns the PDF's object URL and revokes it when it closes.
const downloadPdf = ({ url, fileName }) => {
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
};

// Prints the PDF shown in the viewer. On a phone the preview frame is hidden (mobile browsers cannot
// show a PDF inside a page), so the PDF opens in a new tab where the browser offers print and share.
const printPdf = (frame, { url }) => {
  try {
    if (!frame?.offsetParent) throw new Error('Preview frame not visible');
    frame.contentWindow.focus();
    frame.contentWindow.print();
  } catch {
    window.open(url, '_blank', 'noopener');
  }
};

// ─── Activity history (Timeline tab) ─────────────────────────────────────────
const CREATED_ACTIONS = ['invoice_created', 'proforma_created'];
const ACTIVITY_LABELS = {
  invoice_created: 'Invoice Created',
  proforma_created: 'Proforma Created',
  invoice_updated: 'Document Updated',
  invoice_status_changed: 'Status Changed',
  invoice_declined: 'Declined',
  invoice_email_sent: 'Sent via Email',
  proforma_converted: 'Proforma Converted',
  proforma_duplicated: 'Proforma Duplicated',
  invoice_pdf_regenerated: 'PDF Regenerated',
  invoice_cancelled: 'Cancelled',
  invoice_order_confirmed: 'Order Confirmed',
  invoice_order_unconfirmed: 'Order Confirmation Removed',
  invoice_coordinator_assigned: 'Admin Assigned',
  invoice_developer_assigned: 'Developer Assigned',
  invoice_roles_assigned: 'Roles Assigned',
  payment_recorded: 'Payment Recorded'
};
const activityLabel = (action) =>
  ACTIVITY_LABELS[action] || String(action || '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

const activityColor = (action) => {
  if (action === 'payment_recorded' || action === 'invoice_order_confirmed') return '#16a34a';
  if (['invoice_declined', 'invoice_cancelled', 'invoice_order_unconfirmed'].includes(action)) return '#dc2626';
  if (CREATED_ACTIONS.includes(action)) return '#f97316';
  return '#2563eb';
};

const formatRupees = (value) => formatINR(value);

// One-line summary of an activity entry's details
const describeActivity = ({ action, details }, documentId) => {
  const d = details || {};
  switch (action) {
    case 'payment_recorded':
      return `${formatRupees(d.amount)} received${d.transaction_id ? ` · Txn ${d.transaction_id}` : ''}`;
    case 'invoice_email_sent':
      return d.recipient ? `To ${d.recipient}` : null;
    case 'invoice_status_changed':
      return d.newStatus ? `Marked as ${d.newStatus}` : null;
    case 'invoice_declined':
      return d.reason ? `Reason: ${d.reason}` : null;
    case 'proforma_converted':
      return String(d.proformaId) === String(documentId) ? `Converted to invoice ${d.invoiceNumber || ''}` : 'Created from proforma';
    case 'proforma_duplicated':
      return d.newInvoiceNumber ? `Copied as ${d.newInvoiceNumber}` : null;
    case 'invoice_created':
    case 'proforma_created':
    case 'invoice_updated':
      return d.grandTotal !== undefined ? `Total ${formatRupees(d.grandTotal)}` : null;
    default:
      return null;
  }
};

// After a popup menu opens, measure where it actually landed and slide it sideways so it stays
// inside the viewport (8px margin) — e.g. the ⋮ menu opens leftwards but wraps to the left edge on phones
const useKeepInViewport = (ref, open) => {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!open || !el) return;
    el.style.transform = '';
    const { left, right } = el.getBoundingClientRect();
    const maxRight = document.documentElement.clientWidth - 8;
    const shift = left < 8 ? 8 - left : right > maxRight ? Math.max(8 - left, maxRight - right) : 0;
    if (shift) el.style.transform = `translateX(${shift}px)`;
  }, [ref, open]);
};

// Summary strip of icon + label + value tiles: 4 across from md, 2 per row on phones (see .stat-bar in index.css)
const StatBar = ({ items, squareIcons = false }) => (
  <div className="stat-bar bg-white border mb-4 shadow-xs">
    <div className="row g-0 align-items-center">
      {items.map(({ label, icon: Icon, bg, color, content }) => (
        <div key={label} className="stat-item col-6 col-md-3">
          <div className="d-flex align-items-center">
            <div className={`stat-icon ${squareIcons ? 'rounded-3' : 'rounded-circle'}`} style={{ backgroundColor: bg, color }}>
              <Icon size={20} />
            </div>
            <div className="stat-body">
              <small className="text-muted d-block fw-medium" style={{ fontSize: '0.75rem' }}>{label}</small>
              {content}
            </div>
          </div>
        </div>
      ))}
    </div>
  </div>
);

// A saved ETA as a datetime-local input value ("YYYY-MM-DDTHH:mm"), '' when empty. The API sends the
// stored DATETIME as UTC ISO ("2026-11-30T12:15:00.000Z" for a stored 12:15), so the UTC parts are the
// stored wall-clock time; the backend stores a typed value as-is, so this round-trips unchanged.
const toDateTimeLocal = (value) => {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 16);
};

// readOnly: view the document and its PDF only — no status changes, email, convert, decline,
// duplicate, cancel, assign or payment actions (used for Admins)
export default function InvoiceDetail({ invoice, onBack, onRefresh, onEdit, onCancel, onDelete, onRegenerate, readOnly = false }) {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState('overview');
  const [searchParams, setSearchParams] = useSearchParams();
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [isStatusDropdownOpen, setIsStatusDropdownOpen] = useState(false);
  const statusMenuRef = useRef(null);
  const actionsMenuRef = useRef(null);
  useKeepInViewport(statusMenuRef, isStatusDropdownOpen);
  useKeepInViewport(actionsMenuRef, isDropdownOpen);
  const [confirmingOrder, setConfirmingOrder] = useState(false);
  const confirmingRef = useRef(false);

  // Modals State
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  // "Received By" starts as the logged-in user when they have one of RECEIVED_BY_ROLES
  const defaultReceivedBy = () => (RECEIVED_BY_ROLES.includes(user?.role) ? user?.id || '' : '');
  const emptyPayment = () => ({ amount: '', paymentDate: new Date().toISOString().split('T')[0], transactionId: '', paymentMode: '', receivedBy: defaultReceivedBy(), remarks: '', showSeal: true, receipt: null });
  const [receivers, setReceivers] = useState(null); // users with RECEIVED_BY_ROLES, loaded with the form
  const [paymentData, setPaymentData] = useState(emptyPayment);
  const [recordingPayment, setRecordingPayment] = useState(false);

  const [showAssignModal, setShowAssignModal] = useState(false);
  const [assignData, setAssignData] = useState({ coordinatorId: '', coordinatorEta: '', developerId: '', developerEta: '' });
  const [assigningRoles, setAssigningRoles] = useState(false);

  // Decline Modal State
  const [showDeclineModal, setShowDeclineModal] = useState(false);
  const [declineReason, setDeclineReason] = useState('Pricing / Budget Constraints');
  const [declineNotes, setDeclineNotes] = useState('');
  const [declining, setDeclining] = useState(false);

  // Send Email Modal State
  const [showSendEmailModal, setShowSendEmailModal] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [emailData, setEmailData] = useState({
    from: localStorage.getItem('user_email'),
    authType: 'google',
    googleAccessToken: '',
    isGoogleAuthenticated: false,
    googleUserEmail: localStorage.getItem('user_email'),
    senderPassword: '',
    to: invoice?.email || '',
    subject: `Proforma Invoice ${invoice?.invoice_number} from Hexaennea`,
    message: `Dear ${invoice?.client_name || 'Client'},\n\nPlease find attached your Proforma Invoice ${invoice?.invoice_number} for ₹${parseFloat(invoice?.total_amount || 0).toFixed(2)}.\n\nThank you for choosing Hexaennea Technology & Solutions.`,
    markAsSent: true
  });

  const [coordinators, setCoordinators] = useState([]);
  const [developers, setDevelopers] = useState([]);
  const [techStaff, setTechStaff] = useState([]);

  useEffect(() => {
    const handleOutsideClick = () => {
      setIsDropdownOpen(false);
      setIsStatusDropdownOpen(false);
    };
    window.addEventListener('click', handleOutsideClick);
    return () => window.removeEventListener('click', handleOutsideClick);
  }, []);

  const [previewHtml, setPreviewHtml] = useState(null);
  // Payment receipt viewer: id of the payment whose receipt is loading, and the open receipt
  // ({ url, fileName, receiptNumber }) with its preview frame (Print prints from that frame)
  const [receiptLoadingId, setReceiptLoadingId] = useState(null);
  const [receiptView, setReceiptView] = useState(null);
  const receiptFrameRef = useRef(null);

  // View: the invoice is built from the current invoice data and shown with Print / Download
  const [previewLoading, setPreviewLoading] = useState(false);
  const previewRequestRef = useRef(0); // a viewer closed while loading ignores its late result
  const handleOpenPdfPreview = async () => {
    setIsDropdownOpen(false);
    const request = ++previewRequestRef.current;
    setPreviewLoading(true); // the viewer opens at once with a spinner
    try {
      const html = await fetchInvoiceHtml(invoice.id);
      if (request === previewRequestRef.current) setPreviewHtml(html);
    } catch (err) {
      console.error('Error loading invoice for view:', err);
      if (request === previewRequestRef.current) alert('Failed to load the invoice');
    } finally {
      if (request === previewRequestRef.current) setPreviewLoading(false);
    }
  };
  const closePreview = () => {
    previewRequestRef.current += 1;
    setPreviewHtml(null);
    setPreviewLoading(false);
  };

  // Saves the PDF file, made by the backend from the current data, to share with the customer
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const handleDownloadPdf = async () => {
    setDownloadingPdf(true);
    try {
      const { data } = await axios.get(`${API_URL}/invoices/${invoice.id}/pdf`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }, responseType: 'blob'
      });
      const url = URL.createObjectURL(data);
      downloadPdf({ url, fileName: `${invoice.invoice_number}.pdf` });
      setTimeout(() => URL.revokeObjectURL(url), 60000); // after the browser has saved it
      showToast(`${invoice.invoice_number}.pdf downloaded`);
    } catch (err) {
      console.error('Failed to download the PDF:', err);
      showToast('Failed to download the PDF. Please try again.', 'danger');
    } finally {
      setDownloadingPdf(false);
    }
  };

  // Sections start in their loading state: the page renders at once and each one fills in when its data arrives
  const [transactions, setTransactions] = useState([]);
  const [loadingTransactions, setLoadingTransactions] = useState(true);

  const [items, setItems] = useState(invoice.items || []);
  // Kit lines whose "Split up" (the items inside the kit) is open
  const [openKitSplits, setOpenKitSplits] = useState({});
  const [loadingItems, setLoadingItems] = useState(true);
  const [modalConfig, setModalConfig] = useState({ show: false, title: '', message: '', isConfirm: false, onConfirm: null });

  const [installationData, setInstallationData] = useState(null);
  const [loadingInstallation, setLoadingInstallation] = useState(true);

  // Activity history (Timeline tab) — fetched the first time the tab is opened
  const [activity, setActivity] = useState(null);
  const [loadingActivity, setLoadingActivity] = useState(false);
  const [openingEdit, setOpeningEdit] = useState(false);
  const [lightboxImage, setLightboxImage] = useState(null);

  // Installation Tab Interactive States
  const [expandedProjectIds, setExpandedProjectIds] = useState(new Set());
  const [installStatusConfirmModal, setInstallStatusConfirmModal] = useState({ show: false, project: null, targetStatus: '' });
  const [assignTechModal, setAssignTechModal] = useState({ show: false, project: null });
  const [uploadProofModal, setUploadProofModal] = useState({ show: false, project: null });
  const [selectedTechId, setSelectedTechId] = useState('');
  const [selectedTechEta, setSelectedTechEta] = useState('');
  const [proofFile, setProofFile] = useState(null);
  const [proofDescription, setProofDescription] = useState('');
  const [actionSubmitting, setActionSubmitting] = useState(false);
  const [showAllProjects, setShowAllProjects] = useState(false);
  const [projectSearchQuery, setProjectSearchQuery] = useState('');
  const [projectStatusFilter, setProjectStatusFilter] = useState('');

  // Saved ETAs arrive as ISO ("2026-11-27T04:30:00.000Z"); the date pickers need local "YYYY-MM-DDTHH:mm"
  const savedCoordinatorEta = toDateTimeLocal(invoice?.estimated_completion_date);
  const savedDeveloperEta = toDateTimeLocal(invoice?.developer_estimated_completion_date);

  // The page is shown straight away; the sections' data loads in the background
  useEffect(() => {
    setAssignData({
      coordinatorId: invoice?.assigned_coordinator_id || '',
      coordinatorEta: savedCoordinatorEta,
      developerId: invoice?.assigned_developer_id || '',
      developerEta: savedDeveloperEta
    });
    if (!invoice?.id) return;

    fetchCoordinators();
    fetchTransactions();
    fetchInvoiceItems(invoice.id);
    fetchInstallationDetails(invoice.id);
  }, [invoice?.id]);

  // History is re-read after the document changes (status, payment, assignment, email)
  useEffect(() => {
    setActivity(null);
  }, [invoice?.id, invoice?.status, invoice?.paid_amount, invoice?.order_confirmation, invoice?.assigned_coordinator_id, invoice?.assigned_developer_id, invoice?.sent_at]);

  useEffect(() => {
    if (activeTab === 'timeline' && activity === null && invoice?.id) fetchActivity();
  }, [activeTab, activity, invoice?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchActivity = async () => {
    setLoadingActivity(true);
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/invoices/${invoice.id}/activity`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setActivity(res.data || []);
    } catch (err) {
      console.error('Failed to fetch activity history', err);
      setActivity([]);
    } finally {
      setLoadingActivity(false);
    }
  };

  const fetchInstallationDetails = async (invoiceId) => {
    setLoadingInstallation(true);
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/invoices/${invoiceId}/installation`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = res.data || null;
      setInstallationData(data);
      setExpandedProjectIds(new Set());
    } catch (err) {
      console.error('Failed to fetch installation details', err);
    } finally {
      setLoadingInstallation(false);
    }
  };

  const toggleVehicleExpand = (id) => {
    setExpandedProjectIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const openStatusConfirmModal = (project, targetStatus) => {
    setInstallStatusConfirmModal({
      show: true,
      project,
      targetStatus
    });
  };

  const handleConfirmInstallStatusChange = async () => {
    if (!installStatusConfirmModal.project || !installStatusConfirmModal.targetStatus) return;
    setActionSubmitting(true);
    try {
      const token = localStorage.getItem('portal_token');
      const projectId = installStatusConfirmModal.project.id;
      await axios.put(
        `${API_URL}/projects/${projectId}/status`,
        { status: installStatusConfirmModal.targetStatus },
        { headers: { Authorization: `Bearer ${token}` } }
      );
      showToast(`Installation status updated to "${installStatusConfirmModal.targetStatus}"`, 'success');
      setInstallStatusConfirmModal({ show: false, project: null, targetStatus: '' });
      fetchInstallationDetails(invoice.id);
      if (onRefresh) onRefresh();
    } catch (err) {
      console.error('Failed to update project status:', err);
      showToast('Failed to update status. Please try again.', 'danger');
    } finally {
      setActionSubmitting(false);
    }
  };

  // Saved ETA → value for a datetime-local input (browser local time)
  const toLocalInputValue = (value) => {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const openAssignTechModal = (project) => {
    setSelectedTechId(project.technician_id || '');
    setSelectedTechEta(toLocalInputValue(project.eta));
    setAssignTechModal({ show: true, project });
  };

  const handleSaveTechnicianAssignment = async () => {
    if (!assignTechModal.project) return;
    if (!selectedTechId) return showToast('Please select a technician.', 'danger');
    if (!selectedTechEta) return showToast('Estimated date & time is required.', 'danger');
    const savedEta = toLocalInputValue(assignTechModal.project.eta);
    const dateError = etaError(selectedTechEta, savedEta);
    if (dateError) return showToast(dateError, 'danger');
    setActionSubmitting(true);
    try {
      const token = localStorage.getItem('portal_token');
      const projectId = assignTechModal.project.id;
      const tech = techStaff.find(u => String(u.id) === String(selectedTechId));
      await axios.put(
        `${API_URL}/projects/${projectId}`,
        {
          technician_id: selectedTechId || null,
          coordinator_id: assignTechModal.project.coordinator_id || null,
          priority: assignTechModal.project.priority || 'Normal',
          eta: selectedTechEta === savedEta && assignTechModal.project.eta
            ? assignTechModal.project.eta
            : new Date(selectedTechEta).toISOString().slice(0, 19).replace('T', ' '),
          remarks: assignTechModal.project.remarks || null
        },
        { headers: { Authorization: `Bearer ${token}` } }
      );
      showToast(`Technician ${tech ? tech.name : 'assigned'} successfully!`, 'success');
      setAssignTechModal({ show: false, project: null });
      fetchInstallationDetails(invoice.id);
    } catch (err) {
      console.error('Failed to assign technician:', err);
      showToast('Failed to assign technician', 'danger');
    } finally {
      setActionSubmitting(false);
    }
  };

  const openUploadProofModal = (project) => {
    setProofFile(null);
    setProofDescription('');
    setUploadProofModal({ show: true, project });
  };

  const handleUploadProofSubmit = async () => {
    if (!uploadProofModal.project || !proofFile) return;
    setActionSubmitting(true);
    try {
      const token = localStorage.getItem('portal_token');
      const projectId = uploadProofModal.project.id;
      const formData = new FormData();
      formData.append('files', proofFile);
      if (proofDescription) formData.append('description', proofDescription);

      await axios.post(
        `${API_URL}/projects/${projectId}/files`,
        formData,
        { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'multipart/form-data' } }
      );
      showToast('Proof photo uploaded successfully!', 'success');
      setUploadProofModal({ show: false, project: null });
      setProofFile(null);
      setProofDescription('');
      fetchInstallationDetails(invoice.id);
    } catch (err) {
      console.error('Failed to upload proof photo:', err);
      showToast('Failed to upload proof photo', 'danger');
    } finally {
      setActionSubmitting(false);
    }
  };

  const fetchInvoiceItems = async (invoiceId) => {
    setLoadingItems(true);
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/invoices/${invoiceId}/items`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setItems(res.data || []);
    } catch (err) {
      console.error('Failed to fetch invoice items', err);
    } finally {
      setLoadingItems(false);
    }
  };

  const fetchCoordinators = async () => {
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/auth/users/assignable`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const allUsers = res.data || [];
      // Active users, minus the logged-in user (you don't assign the work to yourself)
      const activeUsers = allUsers.filter(u => (Number(u.is_active) === 1 || u.is_active === true) && u.id !== user?.id);

      // Admins only. Developer: same staff as before, minus Super Admins
      setCoordinators(activeUsers.filter(u => u.role === 'Admin'));
      setDevelopers(activeUsers.filter(u => ['Developer', 'Sales Admin'].includes(u.role)));

      // Field technician picker keeps its broader staff list
      const staff = activeUsers.filter(u => ['Admin', 'Super Admin', 'Sales Admin'].includes(u.role));
      setTechStaff(staff.length > 0 ? staff : activeUsers);
    } catch (err) {
      console.error('Failed to fetch coordinators', err);
    }
  };

  const fetchTransactions = async () => {
    setLoadingTransactions(true);
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/payments/invoice/${invoice.id}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setTransactions(res.data.payments || []);
    } catch (err) {
      console.error('Failed to fetch transactions', err);
    } finally {
      setLoadingTransactions(false);
    }
  };

  // Receipt PDF of one payment, built by the backend from MySQL for this request
  const fetchReceiptPdf = async (payment) => {
    const token = localStorage.getItem('portal_token');
    const response = await axios.get(`${API_URL}/payments/${payment.id}/receipt/pdf`, {
      headers: { Authorization: `Bearer ${token}` },
      responseType: 'blob'
    });
    const fileName = response.headers['content-disposition']?.match(/filename="([^"]+)"/)?.[1]
      || `Receipt-${payment.receipt_number || payment.id}.pdf`;
    // A payment recorded before receipts existed gets its number the first time its receipt is made
    if (!payment.receipt_number) fetchTransactions();
    return {
      url: URL.createObjectURL(new Blob([response.data], { type: 'application/pdf' })),
      fileName,
      receiptNumber: fileName.replace(/^Receipt-|\.pdf$/g, '')
    };
  };

  // View: one PDF is fetched and shown; Print and Download inside the viewer reuse it
  const openReceipt = async (payment) => {
    setReceiptLoadingId(payment.id);
    try {
      setReceiptView(await fetchReceiptPdf(payment));
    } catch (err) {
      console.error('Error generating payment receipt:', err);
      showError('Receipt Failed', 'Failed to generate the payment receipt. Please try again.');
    } finally {
      setReceiptLoadingId(null);
    }
  };

  const closeReceipt = () => {
    if (receiptView) URL.revokeObjectURL(receiptView.url);
    setReceiptView(null);
  };

  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [statusConfirmModal, setStatusConfirmModal] = useState({
    show: false,
    targetStatus: null,
    statusLabel: '',
    description: '',
    isDestructive: false
  });

  const [toast, setToast] = useState({ show: false, message: '', type: 'success' });

  const showToast = (message, type = 'success') => {
    setToast({ show: true, message, type });
    setTimeout(() => setToast({ show: false, message: '', type: 'success' }), 3500);
  };

  const proformaStatusOptions = [
    { key: 'draft', label: 'Mark as Draft', icon: Edit3, color: 'text-secondary', desc: 'Reopen document for editing & revisions', isDestructive: false },
    { key: 'sent', label: 'Mark as Sent', icon: Send, color: 'text-primary', desc: 'Indicate proposal has been delivered to client', isDestructive: false },
    { key: 'viewed', label: 'Mark as Viewed', icon: Eye, color: 'text-info', desc: 'Client has opened and reviewed the proposal', isDestructive: false },
    { key: 'accepted', label: 'Mark as Accepted', icon: CheckCircle2, color: 'text-success', desc: 'Client has approved proposal terms', isDestructive: false },
    { key: 'rejected', label: 'Mark as Rejected', icon: XCircle, color: 'text-danger', desc: 'Client has declined or rejected proposal', isDestructive: true },
    { key: 'expired', label: 'Mark as Expired', icon: Clock, color: 'text-warning', desc: 'Validity timeframe for this proposal has passed', isDestructive: true },
    { key: 'active', label: 'Reactivate Invoice', icon: CheckCircle2, color: 'text-success', desc: 'Restore this invoice back to active status', isDestructive: false }
  ];

  const openSendEmailModal = () => {
    setIsDropdownOpen(false);
    setIsStatusDropdownOpen(false);
    setEmailData(prev => ({
      ...prev,
      from: localStorage.getItem('user_email') || 'akash@hexaennea.com',
      authType: 'google',
      to: invoice?.email || invoice?.client_email || '',
      subject: `${invoice?.document_type === 'proforma' ? 'Proforma Invoice' : 'Tax Invoice'} ${invoice?.invoice_number} from Hexaennea`,
      message: `Dear ${invoice?.client_name || 'Client'},\n\nPlease find attached your ${invoice?.document_type === 'proforma' ? 'Proforma Invoice' : 'Tax Invoice'} ${invoice?.invoice_number} for ₹${parseFloat(invoice?.total_amount || 0).toFixed(2)}.\n\nThank you for choosing Hexaennea Technology & Solutions.`,
      markAsSent: true
    }));
    setShowSendEmailModal(true);
  };

  const handleGoogleSignIn = () => {
    const runOAuth = () => {
      if (window.google?.accounts?.oauth2) {
        const client = window.google.accounts.oauth2.initTokenClient({
          client_id: import.meta.env.VITE_GOOGLE_CLIENT_ID || '105829367123-sample.apps.googleusercontent.com',
          scope: 'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/userinfo.email',
          hint: emailData.from || '',
          callback: async (response) => {
            if (response.access_token) {
              try {
                const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
                  headers: { Authorization: `Bearer ${response.access_token}` }
                });
                const userData = await userRes.json();
                const authedEmail = userData.email || emailData.from;

                setEmailData(prev => ({
                  ...prev,
                  from: authedEmail,
                  authType: 'google',
                  googleAccessToken: response.access_token,
                  isGoogleAuthenticated: true,
                  googleUserEmail: authedEmail
                }));
                showToast(`Google Authenticated: ${authedEmail}`, 'success');
              } catch (err) {
                setEmailData(prev => ({
                  ...prev,
                  authType: 'google',
                  googleAccessToken: response.access_token,
                  isGoogleAuthenticated: true
                }));
                showToast('Google Account authenticated successfully!', 'success');
              }
            } else if (response.error) {
              alert(`Google Sign-In failed: ${response.error}`);
            }
          }
        });
        client.requestAccessToken({ prompt: 'select_account' });
      } else {
        const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?` +
          `client_id=${import.meta.env.VITE_GOOGLE_CLIENT_ID || '105829367123-sample.apps.googleusercontent.com'}&` +
          `redirect_uri=${encodeURIComponent(window.location.origin)}&` +
          `response_type=token&` +
          `scope=${encodeURIComponent('https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/userinfo.email')}&` +
          `login_hint=${encodeURIComponent(emailData.from || '')}`;

        const width = 500, height = 600;
        const left = (window.innerWidth - width) / 2;
        const top = (window.innerHeight - height) / 2;
        window.open(authUrl, 'GoogleAuthPopup', `width=${width},height=${height},top=${top},left=${left}`);
      }
    };

    if (!window.google?.accounts?.oauth2) {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.onload = runOAuth;
      document.body.appendChild(script);
    } else {
      runOAuth();
    }
  };

  const handleSendEmailSubmit = async (e) => {
    e.preventDefault();
    if (emailData.authType === 'app_password' && !emailData.senderPassword) {
      alert('Please enter your App Password or SMTP credentials.');
      return;
    }
    if (emailData.authType === 'google' && !emailData.isGoogleAuthenticated) {
      alert('Please click "Sign in with Google Account" to authenticate before sending.');
      return;
    }
    setSendingEmail(true);
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.post(`${API_URL}/invoices/${invoice.id}/send-email`, {
        to: emailData.to,
        from: emailData.from,
        authType: emailData.authType,
        senderPassword: emailData.senderPassword,
        googleAccessToken: emailData.googleAccessToken,
        subject: emailData.subject,
        message: emailData.message,
        markAsSent: emailData.markAsSent
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });

      setShowSendEmailModal(false);
      await onRefresh();
      showToast(res.data.message || `Email sent successfully from ${emailData.from} to ${emailData.to}!`, 'success');
    } catch (err) {
      console.error('Failed to send email:', err);
      const errMsg = err.response?.data?.message || 'Failed to send email. Please check your authentication credentials.';
      alert(`Email Delivery Failed: ${errMsg}`);
    } finally {
      setSendingEmail(false);
    }
  };

  const handleInitiateStatusChange = (statusKey) => {
    setIsStatusDropdownOpen(false);
    setIsDropdownOpen(false);

    if (statusKey === 'sent') {
      // Prompt user option: Send Email vs Quick Mark as Sent
      openSendEmailModal();
      return;
    }

    const targetOpt = proformaStatusOptions.find(o => o.key === statusKey);
    if (!targetOpt) return;

    const isDestructive = ['rejected', 'expired', 'cancelled'].includes(statusKey);

    setStatusConfirmModal({
      show: true,
      targetStatus: statusKey,
      statusLabel: targetOpt.label.replace('Mark as ', ''),
      description: targetOpt.desc,
      isDestructive
    });
  };

  const handleConfirmStatusChange = async () => {
    if (!statusConfirmModal.targetStatus) return;
    const newStatus = statusConfirmModal.targetStatus;
    const statusLabel = statusConfirmModal.statusLabel;
    setStatusConfirmModal(prev => ({ ...prev, show: false }));
    setUpdatingStatus(true);
    try {
      const token = localStorage.getItem('portal_token');
      await axios.post(`${API_URL}/invoices/${invoice.id}/status`, { status: newStatus }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      showToast(`Proforma status updated to ${statusLabel}`, 'success');
      if (onRefresh) await onRefresh();
    } catch (err) {
      console.error('Failed to update status:', err);
      showToast('Failed to update status. Please try again.', 'danger');
    } finally {
      setUpdatingStatus(false);
      setStatusConfirmModal({ show: false, targetStatus: null, statusLabel: '', description: '', isDestructive: false });
    }
  };

  // `danger` gives the red header to error titles that name what failed (not just "Error")
  const showModal = (title, message, isConfirm = false, onConfirm = null, danger = title === 'Error') => {
    setModalConfig({ show: true, title, message, isConfirm, onConfirm, danger });
  };
  const showError = (title, message) => showModal(title, message, false, null, true);
  const closeModal = () => setModalConfig({ show: false, title: '', message: '', isConfirm: false, onConfirm: null });

  const handleRecordPayment = async (e) => {
    e.preventDefault();
    if (paymentAmountError) return;
    setRecordingPayment(true);
    try {
      const token = localStorage.getItem('portal_token');
      let payload;
      let headers = { Authorization: `Bearer ${token}` };
      // One line on the receipt: no line breaks or repeated spaces
      const remarks = paymentData.remarks.replace(/\s+/g, ' ').trim();

      if (paymentData.receipt) {
        const formData = new FormData();
        formData.append('amount', paymentData.amount);
        formData.append('payment_date', paymentData.paymentDate);
        if (paymentData.transactionId) formData.append('transaction_id', paymentData.transactionId);
        formData.append('payment_mode', paymentData.paymentMode);
        if (remarks) formData.append('remarks', remarks);
        if (paymentData.receivedBy) formData.append('received_by', paymentData.receivedBy);
        formData.append('show_seal', paymentData.showSeal ? '1' : '0');
        formData.append('receipt', paymentData.receipt);
        formData.append('invoice_id', invoice.id);
        payload = formData;
      } else {
        payload = {
          amount: paymentData.amount,
          payment_date: paymentData.paymentDate,
          transaction_id: paymentData.transactionId || null,
          payment_mode: paymentData.paymentMode,
          remarks: remarks || null,
          received_by: paymentData.receivedBy || null,
          show_seal: paymentData.showSeal,
          invoice_id: invoice.id
        };
      }

      const res = await axios.post(`${API_URL}/payments`, payload, { headers });
      setShowPaymentModal(false);
      setPaymentData(emptyPayment());
      const receiptNumber = res.data?.data?.receipt_number;
      showModal('Success', receiptNumber
        ? `Payment recorded successfully. Receipt ${receiptNumber} is ready in Payment History.`
        : 'Payment recorded successfully');
      // Refresh the totals and transactions in the background behind the success message
      fetchTransactions();
      onRefresh();
    } catch (err) {
      showError('Payment Failed', err.response?.data?.message || 'Failed to record payment');
    } finally {
      setRecordingPayment(false);
    }
  };

  const handleAssignRoles = async (e) => {
    e.preventDefault();
    if (isDeclined) {
      setShowAssignModal(false);
      return showModal('Warning', DECLINED_ASSIGN_MSG);
    }
    const dateError = etaError(assignData.coordinatorEta, savedCoordinatorEta)
      || etaError(assignData.developerEta, savedDeveloperEta);
    if (dateError) return showModal('Warning', dateError);
    setAssigningRoles(true);
    try {
      const token = localStorage.getItem('portal_token');
      await axios.put(`${API_URL}/invoices/${invoice.id}/assign-roles`, {
        coordinator_id: assignData.coordinatorId,
        coordinator_eta: assignData.coordinatorEta,
        developer_id: assignData.developerId,
        developer_eta: assignData.developerEta
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setShowAssignModal(false);
      await onRefresh();
      showModal('Success', 'Roles assigned and notified successfully');
    } catch (err) {
      showError('Assignment Failed', err.response?.data?.message || 'Failed to assign roles');
    } finally {
      setAssigningRoles(false);
    }
  };

  const handleToggleOrderConfirmation = async () => {
    if (confirmingRef.current || confirmingOrder) return;
    confirmingRef.current = true;
    setConfirmingOrder(true);
    try {
      const token = localStorage.getItem('portal_token');
      await axios.put(`${API_URL}/invoices/${invoice.id}/order_confirmation`, { order_confirmation: invoice.order_confirmation !== 1 }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      await onRefresh();
    } catch (err) {
      alert(err.response?.data?.message || 'Failed to update order confirmation');
    } finally {
      confirmingRef.current = false;
      setConfirmingOrder(false);
    }
  };

  const handleDeclineInvoice = async (e) => {
    if (e) e.preventDefault();
    try {
      setDeclining(true);
      const token = localStorage.getItem('portal_token');
      await axios.post(`${API_URL}/invoices/${invoice.id}/decline`, {
        reason: declineReason,
        notes: declineNotes
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setShowDeclineModal(false);
      setDeclineNotes('');
      if (onRefresh) await onRefresh();
    } catch (err) {
      console.error('Failed to decline document:', err);
      alert(err.response?.data?.message || 'Failed to decline document');
    } finally {
      setDeclining(false);
    }
  };

  const isProforma = invoice.document_type === 'proforma';

  const getProformaStatus = () => {
    const s = (invoice.status || 'draft').toLowerCase();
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

  const getInvoiceStatus = () => {
    const totalAmount = parseFloat(invoice.total_amount || 0);
    const paidAmount = parseFloat(invoice.paid_amount || 0);
    const balance = totalAmount - paidAmount;

    if (invoice.status === 'cancelled') return { label: 'Cancelled', color: 'danger', hex: '#dc3545' };
    if (paidAmount > 0 && balance <= 0) return { label: 'Paid', color: 'success', hex: '#198754' };
    if (paidAmount > 0 && balance > 0) return { label: 'Partially Paid', color: 'warning', hex: '#ffc107' };

    const hasAssignments = invoice.has_device > 0 || invoice.has_subscription > 0;
    const devAssigned = !!invoice.assigned_developer_id;
    const coordAssigned = !!invoice.assigned_coordinator_id;
    const devComplete = devAssigned && invoice.developer_status === 'completed';
    const coordComplete = coordAssigned && invoice.coordinator_status === 'completed';

    if (hasAssignments && (devAssigned || coordAssigned)) {
      if ((!devAssigned || devComplete) && (!coordAssigned || coordComplete)) {
        return { label: 'Completed', color: 'success', hex: '#20c997' };
      }
    }

    const createdDate = new Date(invoice.created_at);
    const daysDiff = (new Date() - createdDate) / (1000 * 60 * 60 * 24);
    if (daysDiff > 30) return { label: 'Overdue', color: 'danger', hex: '#dc3545' };

    if (devAssigned || coordAssigned) {
      if ((devAssigned && invoice.developer_status === 'in_progress') || (coordAssigned && invoice.coordinator_status === 'in_progress')) {
        return { label: 'In Progress', color: 'primary', hex: '#ea580c' };
      }
      return { label: 'Assigned', color: 'info', hex: '#0dcaf0' };
    }

    if (invoice.order_confirmation === 1) return { label: 'Confirmed', color: 'primary', hex: '#ea580c' };

    return { label: 'Pending', color: 'secondary', hex: '#6c757d' };
  };

  const statusInfo = isProforma ? getProformaStatus() : getInvoiceStatus();
  const totalAmount = parseFloat(invoice.total_amount || 0);
  const paidAmount = parseFloat(invoice.paid_amount || 0);
  const balance = totalAmount - paidAmount;
  // A cancelled or declined (rejected) invoice cannot take payments: Record Payment is shown disabled
  const paymentBlocked = ['cancelled', 'declined', 'rejected'].includes(invoice.status);
  const paymentBlockedMsg = `Payments cannot be recorded on a ${invoice.status === 'cancelled' ? 'cancelled' : 'declined'} invoice.`;
  const showRecordPayment = !readOnly && balance > 0 && invoice.order_confirmation === 1;
  const canRecordPayment = showRecordPayment && !paymentBlocked;
  // Payment must be positive and no more than what is still outstanding on the invoice
  const amountInput = String(paymentData.amount).trim();
  const paymentAmountError = amountInput === '' ? ''
    : !(Number(amountInput) > 0) ? 'Enter an amount greater than ₹0.'
    : Number(amountInput) > balance + 0.001 ? `Amount cannot exceed the outstanding balance of ₹${balance.toFixed(2)}.`
    : '';

  const openPaymentModal = () => {
    setPaymentData(prev => ({ ...prev, amount: balance.toFixed(2), receivedBy: prev.receivedBy || defaultReceivedBy() }));
    setShowPaymentModal(true);
    if (receivers === null) {
      axios.get(`${API_URL}/auth/users/assignable`, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } })
        .then(res => setReceivers((res.data || []).filter(u => RECEIVED_BY_ROLES.includes(u.role))))
        .catch(err => { console.error('Failed to load Received By users:', err); setReceivers([]); });
    }
  };

  // Deep link (e.g. from the Customer Dashboard): /invoices/:id?action=payment opens the
  // Payments tab and, when a payment can be recorded, the Record Payment form
  useEffect(() => {
    if (searchParams.get('action') !== 'payment') return;
    if (!isProforma) setActiveTab('payments');
    if (canRecordPayment) openPaymentModal();
    searchParams.delete('action');
    setSearchParams(searchParams, { replace: true });
  }, [searchParams]); // eslint-disable-line react-hooks/exhaustive-deps

  const hasDevice = Number(invoice.has_device) > 0 || (Array.isArray(invoice.items) && invoice.items.some(i => String(i.type || i.item_type).toLowerCase() === 'device'));
  const hasSubscription = Number(invoice.has_subscription) > 0 || (Array.isArray(invoice.items) && invoice.items.some(i => String(i.type || i.item_type).toLowerCase() === 'subscription'));
  const showCoordinator = !isProforma && (hasDevice || (!hasDevice && !hasSubscription));
  const showDeveloper = !isProforma && (hasSubscription || (!hasDevice && !hasSubscription));
  // A declined / rejected invoice cannot get an Admin (or Developer) assigned
  const isDeclined = invoice?.status === 'declined' || invoice?.status === 'rejected';
  const DECLINED_ASSIGN_MSG = `This ${isProforma ? 'proposal' : 'invoice'} was declined, so an Admin cannot be assigned.`;

  const getValidStatusActions = (status) => {
    const s = (status || 'draft').toLowerCase();
    const allActions = [
      { key: 'draft', label: 'Mark as Draft', icon: Edit3, color: 'text-secondary' },
      { key: 'sent', label: 'Mark as Sent', icon: Send, color: 'text-primary' },
      { key: 'viewed', label: 'Mark as Viewed', icon: Eye, color: 'text-info' },
      { key: 'accepted', label: 'Mark as Accepted', icon: CheckCircle2, color: 'text-success' },
      { key: 'rejected', label: 'Mark as Rejected', icon: XCircle, color: 'text-danger' },
      { key: 'expired', label: 'Mark as Expired', icon: Clock, color: 'text-warning' }
    ];

    if (s === 'draft') {
      return allActions.filter(a => ['sent', 'viewed', 'accepted', 'rejected', 'expired'].includes(a.key));
    }
    if (s === 'sent') {
      return allActions.filter(a => ['viewed', 'accepted', 'rejected', 'expired', 'draft'].includes(a.key));
    }
    if (s === 'viewed') {
      return allActions.filter(a => ['accepted', 'rejected', 'expired', 'draft', 'sent'].includes(a.key));
    }
    if (s === 'accepted') {
      return allActions.filter(a => ['draft', 'rejected'].includes(a.key));
    }
    if (s === 'rejected' || s === 'expired' || s === 'declined') {
      return isProforma ? [
        { key: 'draft', label: 'Reopen as Draft', icon: Edit3, color: 'text-secondary' },
        { key: 'sent', label: 'Mark as Sent', icon: Send, color: 'text-primary' }
      ] : [
        { key: 'active', label: 'Reactivate Invoice', icon: CheckCircle2, color: 'text-success' }
      ];
    }
    return allActions.filter(a => a.key !== s);
  };

  // Editing (and regenerating) is allowed until the Admin assigns a technician
  const hasInstallationProjects = (installationData?.installation_projects || []).length > 0;
  const technicianAssigned = (installationData?.installation_projects || []).some(p => p.technician_id || p.technician_name);
  const EDIT_LOCKED_MSG = 'This invoice cannot be edited because a technician has already been assigned.';

  // Waits for the edit form's data, so the detail stays on screen (with a spinner) until the form opens
  const handleEditClick = async () => {
    if (technicianAssigned) return showModal('Edit Not Allowed', EDIT_LOCKED_MSG);
    setOpeningEdit(true);
    try {
      await onEdit(invoice);
    } finally {
      setOpeningEdit(false);
    }
  };

  return (
    <div className="invoice-detail-container pb-5">
      {/* Document Relationship Banner */}
      {isProforma && invoice.converted_invoice_id && (
        <div className="alert alert-info border-0 rounded-4 d-flex align-items-center justify-content-between mb-4 shadow-sm">
          <div className="d-flex align-items-center gap-2">
            <CheckCircle2 className="text-info" size={20} />
            <span>This Proforma has been <strong>converted to a Final Invoice</strong> ({invoice.converted_invoice_number || 'Final Invoice'}).</span>
          </div>
          {invoice.onOpenInvoice && (
            <button className="btn btn-sm btn-info text-white rounded-pill px-3 fw-semibold" onClick={() => invoice.onOpenInvoice(invoice.converted_invoice_id)}>
              View Invoice →
            </button>
          )}
        </div>
      )}

      {!isProforma && invoice.source_proforma_id && (
        <div className="alert alert-light border rounded-4 d-flex align-items-center justify-content-between mb-4 shadow-sm py-2 px-3">
          <div className="d-flex align-items-center gap-2">
            <FileText className="text-primary" size={18} />
            <span>Created from Proforma Invoice: <strong className="text-dark me-1">{invoice.source_proforma_number || invoice.source_proforma_id}</strong></span>
          </div>
          {invoice.onOpenInvoice && (
            <button
              className="btn btn-sm btn-outline-primary rounded-pill px-3 fw-semibold d-flex align-items-center gap-1"
              onClick={() => invoice.onOpenInvoice(invoice.source_proforma_id)}
            >
              <FileText size={14} /> View Proforma Invoice →
            </button>
          )}
        </div>
      )}

      {/* Breadcrumb Trail */}
      <div className="d-flex align-items-center gap-1 text-muted mb-2 small" style={{ fontSize: '0.78rem' }}>
        <span>Home</span>
        <span>›</span>
        <span>Invoices</span>
        <span>›</span>
        <span className="fw-semibold text-dark">{invoice.invoice_number}</span>
      </div>

      {/* SaaS Compact Header */}
      <div className="d-flex align-items-center justify-content-between mb-4 pb-3 border-bottom">
        <div className="d-flex align-items-center gap-3">
          <button
            className="btn btn-light rounded-circle border shadow-sm d-flex align-items-center justify-content-center"
            disabled={confirmingOrder}
            onClick={onBack}
            style={{ width: '36px', height: '36px', padding: 0 }}
          >
            <ArrowLeft size={18} />
          </button>
          <div>
            <div className="d-flex align-items-center gap-2">
              <h4 className="mb-0 fw-bold text-dark">{invoice.invoice_number}</h4>

              {/* Interactive Status Badge Popover */}
              {isProforma && !readOnly && invoice.status !== 'converted' && invoice.status !== 'cancelled' ? (
                <div className="dropdown position-relative d-inline-block">
                  <button
                    className="badge border-0 d-inline-flex align-items-center gap-1 py-1 px-2.5 rounded-pill fw-semibold shadow-sm text-decoration-none"
                    style={{
                      backgroundColor: `${statusInfo.hex}18`,
                      color: statusInfo.hex,
                      cursor: 'pointer',
                      fontSize: '0.8rem',
                      transition: 'all 0.15s ease'
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsStatusDropdownOpen(!isStatusDropdownOpen);
                    }}
                    title="Click to view and change status"
                  >
                    {statusInfo.label} <ChevronDown size={13} className="ms-0.5 opacity-75" />
                  </button>

                  {isStatusDropdownOpen && (
                    <ul
                      ref={statusMenuRef}
                      className="dropdown-menu show shadow-lg border-0 py-2 mt-1 position-absolute"
                      style={{
                        borderRadius: '14px',
                        zIndex: 1060,
                        left: 0,
                        top: '100%',
                        minWidth: '260px',
                        maxWidth: 'calc(100vw - 16px)'
                      }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <li>
                        <div className="px-3 py-1.5 text-uppercase fw-bold text-muted" style={{ fontSize: '0.65rem', letterSpacing: '0.5px' }}>
                          Workflow Status Popover
                        </div>
                      </li>
                      <li><hr className="dropdown-divider my-1" /></li>

                      {/* Current Status */}
                      <li>
                        <div className="dropdown-item py-2 px-3 d-flex align-items-center justify-content-between bg-light fw-bold" style={{ cursor: 'default' }}>
                          <div className="d-flex align-items-center">
                            <CheckCircle2 size={15} className="me-2 text-success" />
                            <span style={{ fontSize: '0.85rem' }}>{statusInfo.label}</span>
                          </div>
                          <span className="badge rounded-pill text-uppercase" style={{ backgroundColor: `${statusInfo.hex}20`, color: statusInfo.hex, fontSize: '0.62rem' }}>
                            Current
                          </span>
                        </div>
                      </li>

                      <li><hr className="dropdown-divider my-1" /></li>

                      {/* Valid transitions */}
                      {getValidStatusActions(invoice.status).map(opt => {
                        const IconComp = opt.icon;
                        const fullOpt = proformaStatusOptions.find(o => o.key === opt.key);
                        return (
                          <li key={opt.key}>
                            <button
                              type="button"
                              className="dropdown-item py-2 px-3 d-flex flex-column align-items-start"
                              style={{ transition: 'background-color 0.15s ease' }}
                              onClick={() => handleInitiateStatusChange(opt.key)}
                            >
                              <div className="d-flex align-items-center fw-semibold text-dark">
                                <IconComp size={15} className={`me-2 ${opt.color}`} />
                                <span style={{ fontSize: '0.85rem' }}>{opt.label}</span>
                              </div>
                              {fullOpt?.desc && (
                                <small className="text-muted ms-4" style={{ fontSize: '0.73rem' }}>
                                  {fullOpt.desc}
                                </small>
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              ) : (
                <span className="badge rounded-pill px-2.5 py-1 fw-semibold" style={{ backgroundColor: `${statusInfo.hex}18`, color: statusInfo.hex, fontSize: '0.8rem' }}>
                  {statusInfo.label}
                </span>
              )}
            </div>
            <small className="text-muted fw-medium">{isProforma ? 'Proforma Invoice / Proposal' : 'Final Tax Invoice'}</small>
          </div>
        </div>

        {/* Top-Right Header Actions: [Download PDF] [Send via Email] [Edit] [Convert to Invoice] [⋮] */}
        <div className="d-flex align-items-center gap-2 flex-wrap">
          {isProforma && (
            <button
              className="btn btn-outline-primary btn-sm rounded-pill fw-semibold d-flex align-items-center gap-2 px-3 py-1.5 shadow-sm"
              disabled={downloadingPdf}
              onClick={handleDownloadPdf}
            >
              {downloadingPdf ? <Loader2 size={14} className="spin" /> : <Download size={14} />} {downloadingPdf ? 'Downloading…' : 'Download PDF'}
            </button>
          )}
          {!readOnly && (<>
            {invoice.status !== 'cancelled' && (
              <button
                className="btn btn-outline-primary btn-sm rounded-pill fw-semibold d-flex align-items-center gap-2 px-3 py-1.5 shadow-sm"
                onClick={openSendEmailModal}
              >
                <Send size={14} /> Send via Email
              </button>
            )}

            {onEdit && invoice.status !== 'converted' && invoice.status !== 'cancelled' && (
              <button
                className={`btn btn-outline-secondary btn-sm rounded-pill fw-semibold d-flex align-items-center gap-2 px-3 py-1.5 shadow-sm ${technicianAssigned ? 'opacity-50' : ''}`}
                disabled={openingEdit}
                onClick={handleEditClick}
                title={technicianAssigned ? EDIT_LOCKED_MSG : 'Edit invoice'}
              >
                {openingEdit ? <Loader2 size={15} className="spin" /> : technicianAssigned ? <Lock size={15} /> : <Edit3 size={15} />} Edit
              </button>
            )}

            {isProforma ? (
              <>
                {invoice.status !== 'converted' && invoice.status !== 'cancelled' && (
                  <button
                    className="btn btn-primary btn-sm rounded-pill fw-bold d-flex align-items-center gap-2 px-3.5 py-1.5 shadow-sm"
                    onClick={() => invoice.onConvert && invoice.onConvert(invoice)}
                  >
                    <FileCheck2 size={15} /> Convert to Invoice
                  </button>
                )}
              </>
            ) : (
              <>
                {invoice.order_confirmation !== 1 && invoice.status !== 'cancelled' && (
                  <button className="btn btn-primary btn-sm rounded-pill fw-bold d-flex align-items-center gap-2 px-3.5 py-1.5 shadow-sm" disabled={confirmingOrder} onClick={handleToggleOrderConfirmation}>
                    {confirmingOrder ? <span className="spinner-border spinner-border-sm" /> : <CheckCircle2 size={15} />}
                    Confirm Order
                  </button>
                )}
                {showRecordPayment && (
                  // the span carries the tooltip, since a disabled button gets no hover events
                  <span className="d-inline-block" title={paymentBlocked ? paymentBlockedMsg : undefined}>
                    <button
                      className="btn btn-success btn-sm rounded-pill fw-bold d-flex align-items-center gap-2 px-3.5 py-1.5 shadow-sm"
                      disabled={confirmingOrder || paymentBlocked}
                      style={paymentBlocked ? { pointerEvents: 'none' } : undefined}
                      onClick={() => { if (canRecordPayment) openPaymentModal(); }}
                    >
                      <CreditCard size={15} /> Record Payment
                    </button>
                  </span>
                )}
              </>
            )}

            {invoice.status !== 'cancelled' && invoice.status !== 'declined' && invoice.status !== 'converted' && paidAmount === 0 && (
              <button
                className="btn btn-outline-danger btn-sm rounded-pill fw-semibold d-flex align-items-center gap-2 px-3 py-1.5 shadow-sm"
                onClick={() => setShowDeclineModal(true)}
                title="Decline invoice / proposal"
              >
                <XCircle size={15} /> Decline
              </button>
            )}
          </>)}

          {/* Context-Aware Overflow ⋮ Menu */}
          <div className="dropdown position-relative">
            <button
              className="btn btn-light btn-sm rounded-circle border shadow-sm d-flex align-items-center justify-content-center"
              style={{ width: '36px', height: '36px', padding: 0 }}
              disabled={confirmingOrder || updatingStatus}
              onClick={(e) => {
                if (confirmingOrder || updatingStatus) return;
                e.stopPropagation();
                setIsDropdownOpen(!isDropdownOpen);
              }}
              title="More actions"
            >
              <MoreVertical size={18} className="text-secondary" />
            </button>
            <ul
              ref={actionsMenuRef}
              className={`dropdown-menu dropdown-menu-end shadow-lg border-0 py-2 ${isDropdownOpen ? 'show' : ''}`}
              style={{ borderRadius: '14px', minWidth: '220px', maxWidth: 'calc(100vw - 16px)', position: 'absolute', zIndex: 1060, right: 0, left: 'auto', marginTop: '6px' }}
            >
              {/* DOCUMENT SECTION: built from the invoice data, so it is always available */}
              {invoice.id && (
                <>
                  <li><h6 className="dropdown-header text-uppercase fw-bold text-muted px-3 py-1" style={{ fontSize: '0.65rem', letterSpacing: '0.5px' }}>DOCUMENT</h6></li>
                  <li>
                    <button className="dropdown-item py-2 px-3 d-flex align-items-center gap-2" onClick={handleOpenPdfPreview}>
                      <Eye size={15} className="text-primary" /> View Invoice
                    </button>
                  </li>
                  <li><hr className="dropdown-divider my-1" /></li>
                </>
              )}

              {/* ACTIONS SECTION */}
              <li><h6 className="dropdown-header text-uppercase fw-bold text-muted px-3 py-1" style={{ fontSize: '0.65rem', letterSpacing: '0.5px' }}>ACTIONS</h6></li>
              {!readOnly && (
                <li>
                  <button className="dropdown-item py-2 px-3 d-flex align-items-center gap-2 text-primary fw-medium" onClick={openSendEmailModal}>
                    <Send size={15} className="text-primary" /> Send via Email
                  </button>
                </li>
              )}
              {isProforma && !readOnly && (
                <li>
                  <button className="dropdown-item py-2 px-3 d-flex align-items-center gap-2 text-dark" onClick={() => { setIsDropdownOpen(false); invoice.onDuplicate && invoice.onDuplicate(invoice); }}>
                    <Copy size={15} className="text-secondary" /> Duplicate
                  </button>
                </li>
              )}

              {!readOnly && invoice.status !== 'cancelled' && invoice.status !== 'declined' && invoice.status !== 'converted' && paidAmount === 0 && (
                <li>
                  <button className="dropdown-item py-2 px-3 d-flex align-items-center gap-2 text-danger" onClick={() => { setIsDropdownOpen(false); setShowDeclineModal(true); }}>
                    <XCircle size={15} className="text-danger" /> Decline {isProforma ? 'Proposal' : 'Invoice'}
                  </button>
                </li>
              )}

              <li>
                <button className="dropdown-item py-2 px-3 d-flex align-items-center gap-2 text-dark" onClick={() => { setIsDropdownOpen(false); setActiveTab('timeline'); }}>
                  <Clock size={15} className="text-secondary" /> Activity History
                </button>
              </li>

              {!readOnly && !isProforma && invoice.order_confirmation === 1 && ((!invoice.assigned_coordinator_id && invoice.has_device > 0) || (!invoice.assigned_developer_id && invoice.has_subscription > 0)) && invoice.status !== 'cancelled' && (
                <li>
                  <button className="dropdown-item py-2 px-3 d-flex align-items-center gap-2 text-primary" onClick={() => { setIsDropdownOpen(false); setShowAssignModal(true); }}>
                    <UserPlus size={15} className="text-primary" /> Assign Roles
                  </button>
                </li>
              )}

              {/* DANGER ZONE SECTION */}
              {!readOnly && ((invoice.status !== 'cancelled' && invoice.status !== 'converted') || onDelete) ? (
                <>
                  <li><hr className="dropdown-divider my-1" /></li>
                  <li><h6 className="dropdown-header text-uppercase fw-bold text-danger px-3 py-1" style={{ fontSize: '0.65rem', letterSpacing: '0.5px' }}>DANGER ZONE</h6></li>
                  {invoice.status !== 'cancelled' && invoice.status !== 'converted' && (
                    <li>
                      <button className="dropdown-item py-2 px-3 d-flex align-items-center gap-2 text-danger fw-medium" onClick={() => { setIsDropdownOpen(false); onCancel(invoice); }}>
                        <XCircle size={15} className="text-danger" /> Cancel {isProforma ? 'Proforma' : 'Invoice'}
                      </button>
                    </li>
                  )}
                  {onDelete && (
                    <li>
                      <button className="dropdown-item py-2 px-3 d-flex align-items-center gap-2 text-danger fw-medium" onClick={() => { setIsDropdownOpen(false); onDelete(invoice); }}>
                        <Trash2 size={15} className="text-danger" /> Delete
                      </button>
                    </li>
                  )}
                </>
              ) : null}
            </ul>
          </div>
        </div>
      </div>

      {/* Horizontal SaaS Summary Bar */}
      {(() => {
        const fmtDate = (d) => new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' });
        const amount = (value, cls = 'text-dark') => <div className={`stat-value fw-bold ${cls}`} title={formatINRFull(value)}>{formatINR(value)}</div>;
        const text = (value, cls = 'fw-bold') => <div className={`stat-value stat-value-sm text-dark ${cls}`}>{value}</div>;
        const createdTile = { label: 'Creation Date', icon: isProforma ? Clock : Calendar, bg: '#f8fafc', color: '#64748b', content: text(fmtDate(invoice.created_at), 'fw-semibold') };
        return (
          <StatBar items={isProforma ? [
            { label: 'Estimated Value', icon: FileText, bg: '#f0f9ff', color: '#0284c7', content: amount(totalAmount) },
            { label: 'Items Count', icon: List, bg: '#f4f3ff', color: '#6941c6', content: <div className="stat-value fw-bold text-dark">{loadingItems ? '...' : `${items.length} ${items.length === 1 ? 'Item' : 'Items'}`}</div> },
            { label: 'Valid Until', icon: Calendar, bg: '#fffaeb', color: '#f59e0b', content: text(invoice.valid_until ? fmtDate(invoice.valid_until) : 'No Limit') },
            createdTile
          ] : [
            { label: 'Invoice Amount', icon: FileText, bg: '#f0f9ff', color: '#0284c7', content: amount(totalAmount) },
            { label: 'Paid Amount', icon: CheckCircle2, bg: '#ecfdf3', color: '#12b76a', content: amount(paidAmount, 'text-success') },
            { label: 'Outstanding', icon: Clock, bg: '#fffaeb', color: '#f59e0b', content: amount(balance, 'text-warning') },
            createdTile
          ]} />
        );
      })()}

      {/* Visual Workflow Progress Timeline */}
      {isProforma && (
        <div className="card border-0 shadow-sm rounded-3 bg-white mb-4 p-3.5 overflow-hidden">
          <div className="d-flex align-items-center justify-content-between mb-3">
            <span className="text-uppercase fw-bold text-muted" style={{ fontSize: '0.68rem', letterSpacing: '0.6px' }}>
              Workflow Progress Timeline
            </span>
            {invoice.status === 'rejected' && (
              <span className="badge bg-danger-subtle text-danger border border-danger-subtle px-2.5 py-1 rounded-pill" style={{ fontSize: '0.75rem' }}>
                Proposal Declined
              </span>
            )}
            {invoice.status === 'expired' && (
              <span className="badge bg-warning-subtle text-warning border border-warning-subtle px-2.5 py-1 rounded-pill" style={{ fontSize: '0.75rem' }}>
                Validity Expired
              </span>
            )}
            {invoice.status === 'cancelled' && (
              <span className="badge bg-secondary-subtle text-secondary border border-secondary-subtle px-2.5 py-1 rounded-pill" style={{ fontSize: '0.75rem' }}>
                Cancelled
              </span>
            )}
          </div>

          <div className="position-relative px-2 py-1">
            {/* Background Stepper Track Line (Green for completed workflow progress) */}
            <div
              className="position-absolute start-0 end-0 bg-success opacity-75"
              style={{ height: '3px', top: '18px', zIndex: 1, marginLeft: '6%', marginRight: '6%' }}
            ></div>

            {/* Stepper Steps */}
            <div className="d-flex justify-content-between position-relative" style={{ zIndex: 2 }}>
              {(() => {
                const s = (invoice.status || 'draft').toLowerCase();
                const isCancelled = s === 'cancelled';
                const isRejected = s === 'rejected';
                const isExpired = s === 'expired';

                const steps = [
                  { key: 'draft', label: 'Draft', icon: Edit3 },
                  { key: 'sent', label: 'Sent', icon: Send },
                  { key: 'viewed', label: 'Viewed', icon: Eye },
                  { key: 'accepted', label: 'Accepted', icon: CheckCircle2 },
                  { key: 'converted', label: 'Converted', icon: FileCheck2 }
                ];

                const order = ['draft', 'sent', 'viewed', 'accepted', 'converted'];
                const currentIndex = order.indexOf(s);

                return steps.map((step, idx) => {
                  let isCompleted = false;
                  let isCurrent = false;

                  if (s === 'converted') {
                    isCompleted = true;
                    isCurrent = step.key === 'converted';
                  } else if (currentIndex !== -1) {
                    if (idx < currentIndex) isCompleted = true;
                    if (idx === currentIndex) isCurrent = true;
                  } else if (isRejected || isExpired || isCancelled) {
                    if (step.key === 'draft') isCompleted = true;
                  }

                  let isClickable = false;
                  if (!readOnly && !isCancelled && !isCompleted && !isCurrent) {
                    if (step.key === 'converted' && s === 'accepted') {
                      isClickable = true;
                    } else if (['draft', 'sent', 'viewed', 'accepted'].includes(step.key)) {
                      isClickable = true;
                    }
                  }

                  const IconComponent = step.icon;

                  return (
                    <div
                      key={step.key}
                      className="d-flex flex-column align-items-center"
                      style={{ cursor: isClickable ? 'pointer' : 'default', minWidth: '60px' }}
                      onClick={() => {
                        if (readOnly) return;
                        if (step.key === 'converted' && s === 'accepted') {
                          invoice.onConvert && invoice.onConvert(invoice);
                        } else if (isClickable) {
                          handleInitiateStatusChange(step.key);
                        }
                      }}
                      title={
                        isClickable
                          ? (step.key === 'converted' ? 'Click to convert to Final Invoice' : `Click to transition to ${step.label}`)
                          : ''
                      }
                    >
                      {/* Circle Indicator */}
                      <div
                        className={`rounded-circle d-flex align-items-center justify-content-center border ${isCompleted && !isCurrent
                            ? 'bg-success text-white border-success'
                            : isCurrent
                              ? 'bg-white text-primary border-primary shadow-sm'
                              : 'bg-white text-muted border-light-subtle'
                          }`}
                        style={{
                          width: '32px',
                          height: '32px',
                          transition: 'all 0.2s ease',
                          boxShadow: isCurrent ? '0 0 0 4px rgba(37,99,235,0.2)' : 'none'
                        }}
                      >
                        {isCompleted && !isCurrent ? (
                          <CheckCircle2 size={18} className="text-white" />
                        ) : isCurrent ? (
                          <div className="rounded-circle bg-primary" style={{ width: '10px', height: '10px' }}></div>
                        ) : (
                          <IconComponent size={14} />
                        )}
                      </div>

                      {/* Step Label */}
                      <span
                        className={`mt-1.5 fw-semibold ${isCurrent
                            ? 'text-primary fw-bold'
                            : isCompleted
                              ? 'text-dark'
                              : 'text-muted'
                          }`}
                        style={{ fontSize: '0.8rem' }}
                      >
                        {step.label}
                      </span>

                      {/* Step Date & Time Subtext */}
                      {(() => {
                        let rawDate = null;
                        if (step.key === 'draft') {
                          rawDate = invoice.created_at;
                        } else if (step.key === 'sent') {
                          rawDate = invoice.sent_at || (isCompleted || isCurrent ? invoice.updated_at || invoice.created_at : null);
                        } else if (step.key === 'viewed') {
                          rawDate = invoice.viewed_at || (isCompleted || isCurrent ? invoice.updated_at : null);
                        } else if (step.key === 'accepted') {
                          rawDate = invoice.accepted_at || (isCompleted || isCurrent ? invoice.updated_at : null);
                        } else if (step.key === 'converted') {
                          rawDate = invoice.converted_at || (s === 'converted' ? invoice.updated_at : null);
                        }

                        let dateStr = null;
                        if (rawDate) {
                          try {
                            let d;
                            if (typeof rawDate === 'string' && !rawDate.endsWith('Z') && !/[+-]\d{2}:\d{2}$/.test(rawDate)) {
                              d = new Date(rawDate.trim().replace(' ', 'T') + 'Z');
                            } else {
                              d = new Date(rawDate);
                            }
                            if (!isNaN(d.getTime())) {
                              dateStr = d.toLocaleString('en-IN', {
                                day: '2-digit',
                                month: '2-digit',
                                year: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                                hour12: true
                              });
                            }
                          } catch (e) { }
                        }

                        return (
                          <small
                            className={`mt-0.5 text-center ${isCurrent ? 'text-primary fw-medium' : isCompleted ? 'text-muted' : 'text-black-50 opacity-40'}`}
                            style={{ fontSize: '0.68rem', minHeight: '1.1rem', whiteSpace: 'nowrap' }}
                          >
                            {dateStr || (isCompleted ? 'Completed' : '—')}
                          </small>
                        );
                      })()}
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="detail-tabs d-flex align-items-center mb-4 border-bottom" role="tablist" style={{ borderColor: '#e2e8f0', overflowX: 'auto' }}>
        {(isProforma
          ? ['overview', 'items', 'timeline']
          : ['overview', 'items', 'installation', 'payments', 'timeline']
        ).map(tab => {
          const isActive = activeTab === tab;
          const tabLabel = tab === 'installation' ? 'Installation & Proofs' : tab.charAt(0).toUpperCase() + tab.slice(1).replace('-', ' ');
          return (
            <button
              key={tab}
              className={`btn border-0 pb-3 pt-1 px-1 position-relative ${isActive ? 'fw-semibold' : 'fw-medium'}`}
              onClick={() => setActiveTab(tab)}
              style={{
                fontSize: '0.92rem',
                background: 'transparent',
                borderRadius: 0,
                borderBottom: isActive ? '2px solid #2563eb' : '2px solid transparent',
                marginBottom: '-1px',
                transition: 'all 0.15s ease',
                color: isActive ? '#2563eb' : '#64748b',
                whiteSpace: 'nowrap'
              }}
            >
              {tabLabel}
            </button>
          );
        })}
      </div>

      {/* Tab Content */}
      <div className="tab-content">
        {activeTab === 'overview' && (
          <div className="row g-4">
            {(invoice.status === 'declined' || invoice.status === 'rejected') && (
              <div className="col-12">
                <div className="alert alert-danger border-0 rounded-4 p-4 shadow-sm bg-danger bg-opacity-10 text-danger border border-danger-subtle mb-0">
                  <div className="d-flex align-items-start justify-content-between gap-3">
                    <div className="d-flex align-items-start gap-3">
                      <div className="p-2.5 rounded-circle bg-danger text-white flex-shrink-0 mt-0.5 d-flex align-items-center justify-content-center">
                        <XCircle size={22} />
                      </div>
                      <div>
                        <h6 className="fw-bold text-danger mb-1" style={{ fontSize: '1rem' }}>
                          This {isProforma ? 'Proforma Invoice / Proposal' : 'Tax Invoice'} was Declined
                        </h6>
                        <p className="text-dark mb-1" style={{ fontSize: '0.88rem' }}>
                          <strong>Reason:</strong> {invoice.decline_reason || 'Pricing / Budget Constraints'}
                        </p>
                        <small className="text-muted" style={{ fontSize: '0.78rem' }}>
                          Logged on {invoice.declined_at ? new Date(invoice.declined_at).toLocaleString('en-GB') : 'Recent update'}
                        </small>
                      </div>
                    </div>
                    <div className="d-flex align-items-center gap-2">
                      <button
                        className="btn btn-sm btn-success text-white rounded-pill px-3 py-1.5 fw-bold d-flex align-items-center gap-1.5 shadow-sm"
                        onClick={() => handleInitiateStatusChange(isProforma ? 'draft' : 'active')}
                      >
                        <CheckCircle2 size={14} /> {isProforma ? 'Reopen as Draft' : 'Reactivate Invoice'}
                      </button>
                      {onEdit && (
                        <button
                          className="btn btn-sm btn-outline-danger rounded-pill px-3 py-1.5 fw-bold d-flex align-items-center gap-1.5 shadow-sm"
                          onClick={() => handleInitiateStatusChange('draft')}
                        >
                          <Edit3 size={14} /> Reopen as Draft & Edit
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Top Left: Customer Information */}
            <div className="col-lg-6">
              <div className="card border-0 shadow-sm rounded-4 h-100 p-4 bg-white">
                <h6 className="fw-bold mb-3 d-flex align-items-center text-dark" style={{ fontSize: '0.95rem' }}>
                  <User size={18} className="me-2 text-primary" /> Customer Information
                </h6>
                <div className="row g-3 mb-3">
                  <div className="col-6">
                    <small className="text-muted d-block fw-medium" style={{ fontSize: '0.75rem' }}>Client Name</small>
                    <span className="fw-bold text-dark" style={{ fontSize: '0.95rem' }}>{invoice.client_name || 'Unknown Client'}</span>
                  </div>
                  <div className="col-6">
                    <small className="text-muted d-block fw-medium" style={{ fontSize: '0.75rem' }}>Company</small>
                    <span className="fw-bold text-dark" style={{ fontSize: '0.95rem' }}>{invoice.company_name || '-'}</span>
                  </div>
                </div>

                <div className="p-3 rounded-3" style={{ backgroundColor: '#f8fafc', border: '1px solid #f1f5f9' }}>
                  <div className="row g-3 align-items-center">
                    <div className="col-md-7 d-flex align-items-start gap-2">
                      <MapPin size={16} className="text-muted mt-0.5 flex-shrink-0" />
                      <div>
                        <small className="text-muted d-block fw-medium" style={{ fontSize: '0.72rem' }}>Billing Address</small>
                        <span className="text-dark fw-medium" style={{ fontSize: '0.82rem', lineHeight: '1.4' }}>
                          {invoice.address || '-'}
                        </span>
                      </div>
                    </div>
                    <div className="col-md-5 d-flex align-items-start gap-2 border-start ps-3">
                      <Phone size={16} className="text-muted mt-0.5 flex-shrink-0" />
                      <div>
                        <small className="text-muted d-block fw-medium" style={{ fontSize: '0.72rem' }}>Mobile</small>
                        <span className="text-dark fw-medium" style={{ fontSize: '0.82rem' }}>
                          {invoice.customer_mobile || invoice.phone || '-'}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Top Right: Assignment Details & Work Status (Invoices only) */}
            {!isProforma && (
              <div className="col-lg-6">
                <div className="card border-0 shadow-sm rounded-4 h-100 p-4 bg-white">
                  <div className="d-flex align-items-center justify-content-between mb-3">
                    <h6 className="fw-bold mb-0 d-flex align-items-center text-dark" style={{ fontSize: '0.95rem' }}>
                      <UserPlus size={18} className="me-2 text-info" /> Assignment & Work Status
                    </h6>
                    {(installationData?.installation_projects?.length > 0 || installationData?.purchased_devices?.length > 0) && (
                      <button
                        className="btn btn-sm btn-outline-primary rounded-pill px-3 py-1 fw-semibold d-flex align-items-center gap-1.5"
                        onClick={() => setActiveTab('installation')}
                        style={{ fontSize: '0.78rem' }}
                      >
                        <Eye size={13} /> View Installation & Photos →
                      </button>
                    )}
                  </div>

                  <div className="d-flex flex-column gap-2.5">
                    {isDeclined ? (
                      <div className="p-3 rounded-3 d-flex flex-column flex-sm-row align-items-start gap-2 gap-sm-3" style={{ backgroundColor: '#fef2f2', border: '1px solid #fecaca' }}>
                        <div className="p-2 rounded-circle bg-danger bg-opacity-10 text-danger d-flex align-items-center justify-content-center flex-shrink-0">
                          <XCircle size={18} />
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <h6 className="fw-bold text-danger mb-1" style={{ fontSize: '0.85rem' }}>Assignment Not Allowed</h6>
                          <p className="text-muted mb-0" style={{ fontSize: '0.78rem', lineHeight: '1.4', overflowWrap: 'anywhere' }}>
                            {DECLINED_ASSIGN_MSG}
                          </p>
                        </div>
                      </div>
                    ) : invoice.order_confirmation !== 1 ? (
                      <div className="p-3.5 rounded-3 d-flex align-items-start gap-3" style={{ backgroundColor: '#fffbeb', border: '1px solid #fef3c7' }}>
                        <div className="p-2 rounded-circle bg-warning bg-opacity-20 text-warning-emphasis d-flex align-items-center justify-content-center flex-shrink-0">
                          <Lock size={18} />
                        </div>
                        <div>
                          <h6 className="fw-bold text-dark mb-1" style={{ fontSize: '0.85rem' }}>Order Confirmation Required</h6>
                          <p className="text-muted mb-0" style={{ fontSize: '0.78rem', lineHeight: '1.4' }}>
                            Please click the <strong className="text-primary">Confirm Order</strong> button above to confirm this order and enable Admin and Developer role assignments.
                          </p>
                        </div>
                      </div>
                    ) : (
                      <>
                        {/* Admin Row (devices only; not for ERP / device-subscription invoices) */}
                        {showCoordinator && (
                        <div className="p-3 rounded-3 d-flex align-items-center justify-content-between" style={{ backgroundColor: '#f8fafc', border: '1px solid #f1f5f9' }}>
                          <div>
                            <div className="d-flex align-items-center gap-2">
                              <span className="fw-bold text-dark" style={{ fontSize: '0.85rem' }}>Admin (Devices)</span>
                              {invoice.assigned_coordinator_name && (
                                <span className="badge bg-primary bg-opacity-10 text-primary border border-primary-subtle px-2 py-0.5 rounded-pill" style={{ fontSize: '0.7rem' }}>
                                  Assigned
                                </span>
                              )}
                            </div>
                            <div className="text-muted mt-0.5" style={{ fontSize: '0.8rem' }}>
                              {invoice.assigned_coordinator_name ? (
                                <span className="fw-semibold text-dark">{invoice.assigned_coordinator_name}</span>
                              ) : (
                                <span className="fst-italic">Not Assigned</span>
                              )}
                            </div>
                          </div>
                          {readOnly ? null : invoice.assigned_coordinator_name ? (
                            <button
                              className="btn btn-sm btn-outline-secondary border rounded-pill px-2.5 py-1 d-flex align-items-center gap-1 shadow-sm text-dark fw-medium"
                              style={{ fontSize: '0.78rem' }}
                              onClick={() => setShowAssignModal(true)}
                              title="Change Admin"
                            >
                              <Edit3 size={13} className="text-muted" /> Edit
                            </button>
                          ) : (
                            <button
                              className="btn bg-white border rounded-circle d-flex align-items-center justify-content-center p-0 shadow-sm"
                              style={{ width: '32px', height: '32px' }}
                              onClick={() => setShowAssignModal(true)}
                              title="Assign Admin"
                            >
                              <span style={{ fontSize: '1.2rem', lineHeight: 1, color: '#334155' }}>+</span>
                            </button>
                          )}
                        </div>
                        )}

                        {/* Developer Row */}
                        {showDeveloper && (
                        <div className="p-3 rounded-3 d-flex align-items-center justify-content-between" style={{ backgroundColor: '#f8fafc', border: '1px solid #f1f5f9' }}>
                          <div>
                            <div className="d-flex align-items-center gap-2">
                              <span className="fw-bold text-dark" style={{ fontSize: '0.85rem' }}>Developer (Subscriptions)</span>
                              {invoice.assigned_developer_name && (
                                <span className="badge bg-info bg-opacity-10 text-info border border-info-subtle px-2 py-0.5 rounded-pill" style={{ fontSize: '0.7rem' }}>
                                  Assigned
                                </span>
                              )}
                            </div>
                            <div className="text-muted mt-0.5" style={{ fontSize: '0.8rem' }}>
                              {invoice.assigned_developer_name ? (
                                <span className="fw-semibold text-dark">{invoice.assigned_developer_name}</span>
                              ) : (
                                <span className="fst-italic">Not Assigned</span>
                              )}
                            </div>
                          </div>
                          {readOnly ? null : invoice.assigned_developer_name ? (
                            <button
                              className="btn btn-sm btn-outline-secondary border rounded-pill px-2.5 py-1 d-flex align-items-center gap-1 shadow-sm text-dark fw-medium"
                              style={{ fontSize: '0.78rem' }}
                              onClick={() => setShowAssignModal(true)}
                              title="Change Developer"
                            >
                              <Edit3 size={13} className="text-muted" /> Edit
                            </button>
                          ) : (
                            <button
                              className="btn bg-white border rounded-circle d-flex align-items-center justify-content-center p-0 shadow-sm"
                              style={{ width: '32px', height: '32px' }}
                              onClick={() => setShowAssignModal(true)}
                              title="Assign Developer"
                            >
                              <span style={{ fontSize: '1.2rem', lineHeight: 1, color: '#334155' }}>+</span>
                            </button>
                          )}
                        </div>
                        )}

                        {/* Technician & Installation Work Summary Box */}
                        {installationData?.installation_projects?.length > 0 && (
                          <div className="p-3 rounded-3" style={{ backgroundColor: '#f0fdf4', border: '1px solid #dcfce7' }}>
                            <div className="d-flex align-items-center justify-content-between mb-1">
                              <span className="fw-bold text-dark" style={{ fontSize: '0.85rem' }}>Technician & Device Fitting</span>
                              <span className="badge bg-success text-white px-2 py-0.5 rounded-pill" style={{ fontSize: '0.7rem' }}>
                                {installationData.installation_projects.filter(p => p.status === 'Completed' || p.status === 'Approved').length} / {installationData.installation_projects.length} Work Done
                              </span>
                            </div>
                            <div className="d-flex align-items-center justify-content-between mt-2">
                              <div className="text-muted" style={{ fontSize: '0.8rem' }}>
                                Technician: <strong className="text-dark">{installationData.installation_projects[0].technician_name || 'Assigned'}</strong>
                              </div>
                              <button
                                className="btn btn-sm btn-success text-white rounded-pill px-3 py-1 fw-semibold d-flex align-items-center gap-1"
                                onClick={() => setActiveTab('installation')}
                                style={{ fontSize: '0.75rem' }}
                              >
                                📷 View Step Photos
                              </button>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Bottom Left: Invoice Summary */}
            <div className="col-lg-6">
              <div className="card border-0 shadow-sm rounded-4 h-100 p-4 bg-white">
                <h6 className="fw-bold mb-3 d-flex align-items-center text-dark" style={{ fontSize: '0.95rem' }}>
                  <FileText size={18} className="me-2 text-primary" /> Invoice Summary
                </h6>

                <div className="d-flex flex-column gap-2.5">
                  <div className="d-flex align-items-center justify-content-between py-2 border-bottom">
                    <span className="text-muted fw-medium" style={{ fontSize: '0.83rem' }}>Invoice Number</span>
                    <span className="fw-bold text-dark" style={{ fontSize: '0.88rem' }}>{invoice.invoice_number}</span>
                  </div>
                  <div className="d-flex align-items-center justify-content-between py-2 border-bottom">
                    <span className="text-muted fw-medium" style={{ fontSize: '0.83rem' }}>Invoice Date</span>
                    <span className="fw-bold text-dark" style={{ fontSize: '0.88rem' }}>
                      {new Date(invoice.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })}
                    </span>
                  </div>
                  <div className="d-flex align-items-center justify-content-between py-2 border-bottom">
                    <span className="text-muted fw-medium" style={{ fontSize: '0.83rem' }}>Payment Terms</span>
                    <span className="fw-bold text-dark" style={{ fontSize: '0.88rem' }}>Immediate</span>
                  </div>
                  <div className="d-flex align-items-center justify-content-between py-2">
                    <span className="text-muted fw-medium" style={{ fontSize: '0.83rem' }}>Due Date</span>
                    <span className="fw-bold text-dark" style={{ fontSize: '0.88rem' }}>
                      {new Date(invoice.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom Right: Recent Activity */}
            <div className="col-lg-6">
              <div className="card border-0 shadow-sm rounded-4 h-100 p-4 bg-white">
                <div className="d-flex align-items-center justify-content-between mb-3">
                  <h6 className="fw-bold mb-0 d-flex align-items-center text-dark" style={{ fontSize: '0.95rem' }}>
                    <Activity size={18} className="me-2 text-info" /> Recent Activity
                  </h6>
                  <button className="btn btn-link text-decoration-none p-0 fw-semibold text-primary" style={{ fontSize: '0.8rem' }} onClick={() => setActiveTab('timeline')}>
                    View Timeline ›
                  </button>
                </div>

                <div className="position-relative ps-3">
                  <div className="position-absolute start-0 top-0 bottom-0 ms-1 border-start" style={{ width: '2px', borderColor: '#e2e8f0' }}></div>

                  <div className="d-flex flex-column gap-3">
                    <div className="position-relative ps-3">
                      <div className="position-absolute rounded-circle" style={{ width: '10px', height: '10px', left: '-19px', top: '4px', backgroundColor: '#f97316' }}></div>
                      <div className="fw-bold text-dark" style={{ fontSize: '0.85rem' }}>{isProforma ? 'Proforma Created' : 'Invoice Created'}</div>
                      <small className="text-muted" style={{ fontSize: '0.75rem' }}>
                        {invoice.created_by_name ? `${invoice.created_by_name}${invoice.created_by_role ? ` (${roleName(invoice.created_by_role)})` : ''} · ` : ''}{new Date(invoice.created_at).toLocaleDateString('en-GB')} {new Date(invoice.created_at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                      </small>
                    </div>

                    {invoice.sent_at && (
                      <div className="position-relative ps-3">
                        <div className="position-absolute rounded-circle" style={{ width: '10px', height: '10px', left: '-19px', top: '4px', backgroundColor: '#2563eb' }}></div>
                        <div className="fw-bold text-dark" style={{ fontSize: '0.85rem' }}>Sent via Email</div>
                        <small className="text-muted" style={{ fontSize: '0.75rem' }}>
                          {new Date(invoice.sent_at).toLocaleDateString('en-GB')} {new Date(invoice.sent_at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                        </small>
                      </div>
                    )}

                    <div className="position-relative ps-3">
                      <div className="position-absolute rounded-circle bg-secondary border" style={{ width: '10px', height: '10px', left: '-19px', top: '4px' }}></div>
                      <div className="fw-bold text-dark" style={{ fontSize: '0.85rem' }}>{statusInfo.label}</div>
                      <small className="text-muted" style={{ fontSize: '0.75rem' }}>
                        Current Status · {new Date(invoice.updated_at || invoice.created_at).toLocaleDateString('en-GB')}
                      </small>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'installation' && (
          <div className="d-flex flex-column gap-3.5" style={{ color: '#0f172a' }}>
            {loadingInstallation ? (
              <SkeletonLoader type="list" count={2} />
            ) : !installationData || (
              (!installationData.installation_projects || installationData.installation_projects.length === 0) &&
              (!installationData.purchased_devices || installationData.purchased_devices.length === 0) &&
              (!installationData.subscription_purchases || installationData.subscription_purchases.length === 0) &&
              !installationData.assigned_developer_name &&
              !invoice.assigned_developer_name
            ) ? (
              <div className="text-center py-5 bg-white rounded-3 border p-4" style={{ borderColor: '#eaecf0' }}>
                <div className="d-inline-flex p-3 rounded-circle bg-slate-100 text-slate-400 mb-3" style={{ backgroundColor: '#f1f5f9' }}>
                  <Building2 size={32} />
                </div>
                <h6 className="fw-bold text-dark mb-1" style={{ fontSize: '0.95rem' }}>No Installation Workflow Recorded</h6>
                <p className="small mb-3 text-muted mx-auto" style={{ maxWidth: '420px', fontSize: '0.82rem' }}>
                  No device installation projects or technician workflow items have been assigned to this invoice yet.
                </p>
                {invoice.assigned_coordinator_id ? (
                  <span className="badge bg-primary-subtle text-primary border border-primary-subtle px-3 py-1.5 rounded-pill" style={{ fontSize: '0.78rem' }}>
                    Coordinator Assigned: {invoice.assigned_coordinator_name}
                  </span>
                ) : showCoordinator && (
                  <button
                    className="btn btn-sm btn-primary rounded-pill px-3.5 py-1.5 fw-semibold d-inline-flex align-items-center gap-1.5 shadow-xs"
                    onClick={() => setShowAssignModal(true)}
                    style={{ fontSize: '0.8rem' }}
                  >
                    + Assign Admin
                  </button>
                )}
              </div>
            ) : (
              <>
                {/* ─── 0. SOFTWARE SUBSCRIPTION SETUP & APP DEPLOYMENT (DEVELOPER WORKFLOW) ───────── */}
                {(installationData?.subscription_purchases?.length > 0 || installationData?.assigned_developer_name || invoice?.assigned_developer_name) && (
                  <div className="bg-white rounded-3 border p-4 shadow-xs mb-3" style={{ borderColor: '#eaecf0' }}>
                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3 pb-3 border-bottom">
                      <div className="d-flex align-items-center gap-2.5">
                        <div className="p-2 rounded-3 bg-success bg-opacity-10 text-success">
                          <Code size={20} />
                        </div>
                        <div>
                          <h6 className="fw-bold text-dark mb-0" style={{ fontSize: '0.95rem' }}>Software Subscriptions & App Setup</h6>
                          <span className="small text-muted">Assigned Developer: <strong className="text-dark">{installationData?.assigned_developer_name || invoice?.assigned_developer_name || 'Assigned'}</strong></span>
                        </div>
                      </div>
                      <div className="d-flex align-items-center gap-2">
                        <span className={`badge ${(installationData?.developer_status === 'completed' || invoice?.developer_status === 'completed') ? 'bg-success text-white' : 'bg-warning text-dark'} px-3 py-1.5 rounded-pill fw-semibold`} style={{ fontSize: '0.78rem' }}>
                          {(installationData?.developer_status === 'completed' || invoice?.developer_status === 'completed') ? '✓ Setup Completed' : 'Pending Setup'}
                        </span>
                      </div>
                    </div>

                    {installationData?.subscription_purchases?.length > 0 ? (
                      <div className="table-responsive">
                        <table className="table table-cards table-hover align-middle border rounded-3 mb-0">
                          <thead className="bg-light small">
                            <tr>
                              <th className="py-2.5 px-3 border-bottom-0">Subscription Plan</th>
                              <th className="py-2.5 px-3 border-bottom-0">Status</th>
                              <th className="py-2.5 px-3 border-bottom-0">Start Date</th>
                              <th className="py-2.5 px-3 border-bottom-0">Expiry Date</th>
                              <th className="py-2.5 px-3 border-bottom-0 text-end">Price</th>
                            </tr>
                          </thead>
                          <tbody>
                            {installationData.subscription_purchases.map(sub => (
                              <tr key={sub.id}>
                                <td data-label="Plan" className="py-2.5 px-3 fw-bold text-dark">{sub.plan_name}</td>
                                <td data-label="Status" className="py-2.5 px-3">
                                  <span className="badge bg-success bg-opacity-10 text-success border border-success-subtle px-2.5 py-1 rounded-pill text-capitalize" style={{ fontSize: '0.75rem' }}>
                                    {sub.status || 'active'}
                                  </span>
                                </td>
                                <td data-label="Start Date" className="py-2.5 px-3 text-muted small">{sub.starts_at ? new Date(sub.starts_at).toLocaleDateString('en-IN') : '-'}</td>
                                <td data-label="Expiry Date" className="py-2.5 px-3 text-muted small">{sub.ends_at ? new Date(sub.ends_at).toLocaleDateString('en-IN') : (sub.is_lifetime ? 'Lifetime' : '-')}</td>
                                <td data-label="Price" className="py-2.5 px-3 text-end fw-bold text-dark">₹{parseFloat(sub.bought_price || 0).toLocaleString('en-IN')}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="p-3 bg-light rounded-3 text-muted small text-center">
                        Subscription package assignment is in progress with the software developer.
                      </div>
                    )}
                  </div>
                )}
                {/* ─── 1. TOP INSTALLATION OVERVIEW (MATCHING IMAGE 2 EXACTLY) ───────── */}
                {(installationData?.installation_projects?.length > 0 || installationData?.purchased_devices?.length > 0) && (
                  <>
                    {(() => {
                      const projects = installationData.installation_projects || [];
                      const devices = installationData.purchased_devices || [];
                      const totalProjects = projects.length || (devices.length ? 1 : 0);

                      // Count fitted devices from purchased_devices (device_purchase table where is_attached is true/1)
                      const attachedCountFromPurchases = devices.filter(d => d.is_attached === 1 || d.is_attached === true || d.is_attached === '1').length;

                      // Count fitted devices from installation_projects (project_devices_to_fit)
                      let attachedCountFromProjects = 0;
                      let totalDevicesInProjects = 0;
                      projects.forEach(p => {
                        const devs = p.devices || [];
                        if (devs.length > 0) {
                          totalDevicesInProjects += devs.length;
                          attachedCountFromProjects += devs.filter(d => d.status === 'Completed' || d.is_attached === 1 || d.is_attached === true).length;
                        } else if (p.status === 'Completed' || p.status === 'Approved') {
                          attachedCountFromProjects += 1;
                          totalDevicesInProjects += 1;
                        } else {
                          totalDevicesInProjects += 1;
                        }
                      });

                      // If is_attached is true in subscription purchase table or project device is completed
                      const progressDone = Math.max(attachedCountFromPurchases, attachedCountFromProjects);
                      const progressTotal = Math.max(devices.length, totalDevicesInProjects, projects.length || 1);
                      const progressPct = progressTotal > 0 ? Math.round((progressDone / progressTotal) * 100) : 0;



                      let totalPhotos = 0;
                      projects.forEach(p => {
                        (p.flow_progress || []).forEach(step => {
                          if (step.uploaded_file_url || step.signed_uploaded_file_url) totalPhotos++;
                        });
                        totalPhotos += (p.files || []).length;
                      });

                      const coordName = installationData.assigned_coordinator_name || invoice.assigned_coordinator_name;

                      const subText = (value) => <small className="text-muted d-block" style={{ fontSize: '0.72rem' }}>{value}</small>;

                      return (
                        <StatBar squareIcons items={[
                          {
                            label: 'Installation Projects', icon: Package, bg: '#f4f3ff', color: '#6941c6',
                            content: <>
                              <div className="stat-value stat-value-sm fw-bold text-dark">{projects.length} {projects.length === 1 ? 'Project' : 'Projects'}</div>
                              {subText(`${devices.length} ${devices.length === 1 ? 'Device' : 'Devices'}`)}
                            </>
                          },
                          {
                            label: 'Admin', icon: User, bg: '#f9f5ff', color: '#9e77ed',
                            content: coordName ? (
                              <div className="d-flex align-items-center gap-1 flex-wrap">
                                <span className="stat-value stat-value-sm fw-bold text-dark">{coordName}</span>
                                <span className="badge bg-primary-subtle text-primary border border-primary-subtle rounded-pill" style={{ fontSize: '0.62rem' }}>Assigned</span>
                              </div>
                            ) : (
                              <span
                                className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle px-2 py-1 rounded-2 fw-semibold cursor-pointer"
                                style={{ fontSize: '0.72rem' }}
                                onClick={() => setShowAssignModal(true)}
                                title="Click to assign admin"
                              >
                                Not Assigned
                              </span>
                            )
                          },
                          {
                            label: 'Installation Progress', icon: CheckCircle2, bg: '#ecfdf3', color: '#12b76a',
                            content: <>
                              <div className="stat-value stat-value-sm fw-bold text-dark">
                                {progressDone} of {progressTotal} {progressTotal === progressDone && progressTotal > 0 ? 'done ✓' : (devices.length > 0 || totalDevicesInProjects > 0) ? 'devices done' : 'projects done'}
                              </div>
                              <div className="d-flex align-items-center gap-2 mt-1">
                                <div className="progress flex-grow-1" style={{ height: '4px', backgroundColor: '#eaecf0', borderRadius: '2px' }}>
                                  <div
                                    className="progress-bar"
                                    role="progressbar"
                                    style={{ width: `${progressPct}%`, backgroundColor: '#12b76a', borderRadius: '2px', transition: 'width 0.3s ease' }}
                                  ></div>
                                </div>
                                <span className="fw-bold text-dark" style={{ fontSize: '0.72rem' }}>{progressPct}%</span>
                              </div>
                            </>
                          },
                          {
                            label: 'Proof Photos', icon: Camera, bg: '#f0f9ff', color: '#0284c7',
                            content: <>
                              <div className="stat-value stat-value-sm fw-bold text-dark">{totalPhotos} Uploaded</div>
                              {subText('Upload to verify completion')}
                            </>
                          }
                        ]} />
                      );
                    })()}

                    {/* ─── 2. VEHICLE INSTALLATION PROJECTS TABLE (MATCHING IMAGE 2 EXACTLY) ─── */}
                    <div className="bg-white rounded-3 border overflow-hidden shadow-xs" style={{ borderColor: '#eaecf0', borderRadius: '12px' }}>
                      {/* Table Header Bar */}
                      <div className="px-3 py-2 border-bottom d-flex align-items-center gap-2 flex-wrap" style={{ borderColor: '#eaecf0' }}>
                        {/* Left: Title */}
                        <h6 className="fw-bold mb-0 d-flex align-items-center gap-2 me-auto" style={{ fontSize: '0.9rem', color: '#101828', whiteSpace: 'nowrap' }}>
                          <Truck size={16} className="text-primary" />
                          Vehicle Installation Projects
                          <span className="badge bg-primary-subtle text-primary fw-semibold" style={{ fontSize: '0.72rem', borderRadius: '20px', padding: '2px 8px' }}>
                            {(installationData.installation_projects || []).filter(p => {
                              const matchSearch = !projectSearchQuery || (p.truck_number || '').toLowerCase().includes(projectSearchQuery.toLowerCase()) || (p.technician_name || '').toLowerCase().includes(projectSearchQuery.toLowerCase());
                              const matchStatus = !projectStatusFilter || (p.status || 'Assigned') === projectStatusFilter;
                              return matchSearch && matchStatus;
                            }).length}
                          </span>
                        </h6>

                        {/* Right: Filters */}
                        <div className="installation-filters d-flex align-items-center gap-2 flex-wrap">
                          {/* Search */}
                          <div className="installation-search position-relative">
                            <Search size={12} className="position-absolute text-muted" style={{ left: '9px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                            <input
                              type="text"
                              className="form-control form-control-sm ps-4"
                              placeholder="Search truck / technician…"
                              value={projectSearchQuery}
                              onChange={e => { setProjectSearchQuery(e.target.value); setShowAllProjects(false); }}
                              style={{ fontSize: '0.75rem', borderColor: '#e2e8f0', backgroundColor: '#f8fafc', borderRadius: '8px' }}
                            />
                          </div>

                          {/* Status Filter */}
                          <select
                            className="installation-status-filter form-select form-select-sm"
                            value={projectStatusFilter}
                            onChange={e => { setProjectStatusFilter(e.target.value); setShowAllProjects(false); }}
                            style={{ fontSize: '0.75rem', borderColor: '#e2e8f0', backgroundColor: '#f8fafc', borderRadius: '8px' }}
                          >
                            <option value="">All Statuses</option>
                            <option value="Assigned">Assigned</option>
                            <option value="In Progress">In Progress</option>
                            <option value="Completed">Completed</option>
                            <option value="Approved">Approved</option>
                          </select>

                          {/* Clear */}
                          {(projectSearchQuery || projectStatusFilter) && (
                            <button
                              className="installation-clear-btn btn btn-sm d-flex align-items-center gap-1 px-2"
                              style={{ fontSize: '0.72rem', color: '#ef4444', border: '1px solid #fecaca', borderRadius: '7px', backgroundColor: '#fff5f5', whiteSpace: 'nowrap' }}
                              onClick={() => { setProjectSearchQuery(''); setProjectStatusFilter(''); }}
                            >
                              <XCircle size={12} /> Clear
                            </button>
                          )}

                          {/* Info */}
                          <small className="installation-hint text-muted d-flex align-items-center gap-1 flex-shrink-0" style={{ fontSize: '0.72rem', color: '#94a3b8' }}>
                            <Info size={12} /> Click row for details
                          </small>
                        </div>
                      </div>


                      {/* Table Column Headers */}
                      <div className="installation-grid-header row g-0 px-3 py-2 border-bottom bg-slate-50 text-muted fw-bold align-items-center user-select-none" style={{ backgroundColor: '#f8fafc', borderColor: '#eaecf0', fontSize: '0.68rem', letterSpacing: '0.5px' }}>
                        <div style={{ width: '28px' }}></div>
                        <div className="col-2 text-uppercase">VEHICLE / TRUCK</div>
                        <div className="col-2 text-uppercase">TECHNICIAN</div>
                        <div className="col-1.5 text-uppercase" style={{ width: '12%' }}>HARDWARE</div>
                        <div className="col-1.5 text-uppercase" style={{ width: '12%' }}>PROOF PHOTOS</div>
                        <div className="col-1.5 text-uppercase" style={{ width: '12%' }}>STATUS</div>
                        <div className="col flex-grow-1 text-uppercase text-center">PROGRESS</div>
                        <div style={{ width: '24px' }}></div>
                      </div>

                      {/* Table Body Rows */}
                      {(() => {
                        const allProjects = (installationData.installation_projects || []).filter(p => {
                          const matchSearch = !projectSearchQuery || (p.truck_number || '').toLowerCase().includes(projectSearchQuery.toLowerCase()) || (p.technician_name || '').toLowerCase().includes(projectSearchQuery.toLowerCase());
                          const matchStatus = !projectStatusFilter || (p.status || 'Assigned') === projectStatusFilter;
                          return matchSearch && matchStatus;
                        });
                        const displayProjects = showAllProjects ? allProjects : allProjects.slice(0, 4);

                        return (
                          <>
                            {displayProjects.length === 0 && (
                              <div className="py-5 text-center text-muted" style={{ fontSize: '0.85rem' }}>
                                <Search size={28} className="mb-2 opacity-40" />
                                <div className="fw-medium">No projects match your filters</div>
                                <button className="btn btn-link btn-sm text-primary p-0 mt-1" onClick={() => { setProjectSearchQuery(''); setProjectStatusFilter(''); }}>
                                  Clear filters
                                </button>
                              </div>
                            )}
                            {displayProjects.map((project, pIdx) => {
                              const isExpanded = expandedProjectIds.has(project.id || pIdx);
                              const truckName = project.truck_number || `Vehicle #${pIdx + 1}`;
                              const statusStr = project.status || 'Assigned';
                              const techName = project.technician_name || 'Unassigned';
                              const devicesList = project.devices || [];

                              // Count proof photos for this project
                              let projectPhotos = [];
                              (project.flow_progress || []).forEach(step => {
                                if (step.uploaded_file_url || step.signed_uploaded_file_url) {
                                  projectPhotos.push({
                                    url: step.signed_uploaded_file_url || step.uploaded_file_url,
                                    title: step.step_name,
                                    subtitle: step.device_name ? `(${step.device_name})` : '',
                                    remarks: step.remarks,
                                    completed_at: step.completed_at,
                                    technician: project.technician_name
                                  });
                                }
                              });
                              (project.files || []).forEach(f => {
                                if (f.file_url || f.signed_file_url) {
                                  projectPhotos.push({
                                    url: f.signed_file_url || f.file_url,
                                    title: f.file_name || 'Proof Photo',
                                    subtitle: 'Uploaded Proof',
                                    remarks: f.description || '',
                                    completed_at: f.uploaded_at,
                                    technician: f.uploader_name
                                  });
                                }
                              });

                              return (
                                <React.Fragment key={project.id || pIdx}>
                                  {/* Compact Table Row */}
                                  <div
                                    className="installation-grid-row row g-0 px-3 py-3 border-bottom align-items-center cursor-pointer transition-all user-select-none"
                                    style={{
                                      borderColor: '#f1f5f9',
                                      backgroundColor: isExpanded ? '#f8fafc' : '#ffffff',
                                      fontSize: '0.84rem'
                                    }}
                                    onClick={() => toggleVehicleExpand(project.id || pIdx)}
                                  >
                                    {/* 1. Chevron */}
                                    <div className="ig-chevron" style={{ width: '28px' }}>
                                      <ChevronRight size={16} className="text-muted transition-transform" style={{ transform: isExpanded ? 'rotate(90deg)' : 'rotate(0deg)' }} />
                                    </div>

                                    {/* 2. Vehicle / Truck */}
                                    <div className="ig-truck col-2 d-flex align-items-center gap-2">
                                      <Truck size={16} className="text-primary flex-shrink-0" />
                                      <span className="fw-bold text-dark text-break">{truckName}</span>
                                    </div>

                                    {/* 3. Technician */}
                                    <div className="ig-tech col-2 text-slate-700 fw-medium">
                                      {techName}
                                    </div>

                                    {/* 4. Hardware */}
                                    <div className="ig-hw col-1.5 text-slate-700" style={{ width: '12%' }}>
                                      {devicesList.length || 1} {devicesList.length === 1 ? 'Device' : 'Devices'}
                                    </div>

                                    {/* 5. Proof Photos */}
                                    <div className="ig-photos col-1.5 text-slate-600" style={{ width: '12%' }}>
                                      {projectPhotos.length} {projectPhotos.length === 1 ? 'Photo' : 'Photos'}
                                    </div>

                                    {/* 6. Status Pill */}
                                    <div className="ig-status col-1.5" style={{ width: '12%' }}>
                                      <span className={`badge px-2.5 py-1 rounded-2 fw-semibold ${statusStr === 'Completed' || statusStr === 'Approved'
                                          ? 'bg-success-subtle text-success border border-success-subtle'
                                          : statusStr === 'In Progress'
                                            ? 'bg-warning-subtle text-warning-emphasis border border-warning-subtle'
                                            : statusStr === 'Assigned'
                                              ? 'bg-primary-subtle text-primary border border-primary-subtle'
                                              : 'bg-secondary-subtle text-secondary border border-secondary-subtle'
                                        }`} style={{ fontSize: '0.72rem' }}>
                                        {statusStr}
                                      </span>
                                    </div>

                                    {/* 7. PROGRESS STEPPER LINE (MATCHING IMAGE 2 EXACTLY!) */}
                                    <div className="ig-progress col flex-grow-1 px-3">
                                      <div className="position-relative w-100 py-1" style={{ maxWidth: '280px', margin: '0 auto' }}>
                                        {/* Line track */}
                                        <div className="position-absolute top-50 start-0 end-0 translate-middle-y" style={{ height: '2px', backgroundColor: '#eaecf0', zIndex: 1 }}></div>

                                        {/* Line progress fill */}
                                        <div
                                          className="position-absolute top-50 start-0 translate-middle-y"
                                          style={{
                                            height: '2px',
                                            backgroundColor: statusStr === 'Completed' || statusStr === 'Approved' ? '#12b76a' : statusStr === 'In Progress' ? '#f59e0b' : '#2563eb',
                                            width: (statusStr === 'Completed' || statusStr === 'Approved') ? '100%' : (statusStr === 'In Progress') ? '50%' : '0%',
                                            zIndex: 1,
                                            transition: 'width 0.3s ease'
                                          }}
                                        ></div>

                                        {/* 3 Step Dots & Labels */}
                                        <div className="d-flex justify-content-between position-relative" style={{ zIndex: 2 }}>
                                          {['Assigned', 'In Progress', 'Completed'].map((st) => {
                                            const isCurrent = statusStr === st || (st === 'Completed' && statusStr === 'Approved');
                                            const isPast = (st === 'Assigned' && ['In Progress', 'Completed', 'Approved'].includes(statusStr)) ||
                                              (st === 'In Progress' && ['Completed', 'Approved'].includes(statusStr));

                                            return (
                                              <div key={st} className="d-flex flex-column align-items-center">
                                                <div
                                                  className={`rounded-circle ${isCurrent || isPast
                                                      ? (statusStr === 'Completed' || statusStr === 'Approved' ? 'bg-success' : isCurrent && statusStr === 'In Progress' ? 'bg-warning' : 'bg-primary')
                                                      : 'bg-white'
                                                    }`}
                                                  style={{
                                                    width: '8px',
                                                    height: '8px',
                                                    border: (!isCurrent && !isPast) ? '2px solid #cbd5e1' : 'none'
                                                  }}
                                                ></div>
                                                <span
                                                  className={`mt-1 ${isCurrent ? 'fw-bold text-dark' : isPast ? 'fw-medium text-slate-600' : 'text-muted'}`}
                                                  style={{ fontSize: '0.62rem' }}
                                                >
                                                  {st}
                                                </span>
                                              </div>
                                            );
                                          })}
                                        </div>
                                      </div>
                                    </div>

                                    {/* 8. Right Arrow */}
                                    <div style={{ width: '24px' }} className="ig-arrow text-end">
                                      <ChevronRight size={16} className="text-muted" />
                                    </div>
                                  </div>

                                  {/* Expanded Details Body */}
                                  {isExpanded && (
                                    <div className="border-bottom p-3.5 bg-slate-50" style={{ backgroundColor: '#f8fafc', borderColor: '#eaecf0' }}>
                                      <div className="d-flex flex-column gap-3.5">

                                        {/* Static Read-Only Installation Status Stepper */}
                                        <div className="p-3 rounded-3 border bg-white" style={{ borderColor: '#eaecf0' }}>
                                          <div className="d-flex align-items-center justify-content-between mb-2">
                                            <span className="text-uppercase fw-bold text-muted" style={{ fontSize: '0.68rem', letterSpacing: '0.5px' }}>
                                              INSTALLATION STATUS STEPPER
                                            </span>
                                            <span className="text-muted" style={{ fontSize: '0.75rem' }}>
                                              Current Status: <strong className="text-dark">{statusStr}</strong>
                                            </span>
                                          </div>

                                          <div className="d-flex align-items-center justify-content-between gap-2">
                                            {['Assigned', 'In Progress', 'Completed'].map((st) => {
                                              const isCurrent = statusStr === st || (st === 'Completed' && statusStr === 'Approved');
                                              const isPast = (st === 'Assigned' && ['In Progress', 'Completed', 'Approved'].includes(statusStr)) ||
                                                (st === 'In Progress' && ['Completed', 'Approved'].includes(statusStr));
                                              return (
                                                <div
                                                  key={st}
                                                  className={`p-2 rounded-3 flex-grow-1 d-flex align-items-center justify-content-center gap-2 ${isCurrent
                                                      ? 'bg-primary text-white fw-bold shadow-xs'
                                                      : isPast
                                                        ? 'bg-success-subtle text-success border border-success-subtle fw-semibold'
                                                        : 'bg-white text-muted border fw-normal'
                                                    }`}
                                                  style={{ fontSize: '0.8rem' }}
                                                >
                                                  {isPast ? <CheckCircle2 size={14} /> : <Clock size={14} />}
                                                  {st}
                                                </div>
                                              );
                                            })}
                                          </div>
                                        </div>

                                        <div className="row g-3">
                                          {/* Left Column: Technician & Fitted Devices */}
                                          <div className="col-md-6">
                                            <div className="p-3 rounded-3 border h-100 bg-white" style={{ borderColor: '#eaecf0' }}>
                                              <div className="d-flex align-items-center justify-content-between mb-2">
                                                <span className="text-uppercase fw-bold text-muted" style={{ fontSize: '0.68rem', letterSpacing: '0.5px' }}>
                                                  TECHNICIAN & ASSIGNED STAFF
                                                </span>
                                              </div>

                                              <div className="p-2.5 rounded-2 bg-light mb-3">
                                                <div className="fw-bold text-dark" style={{ fontSize: '0.88rem' }}>
                                                  {project.technician_name || 'No Technician Assigned'}
                                                </div>
                                                <small className="text-muted d-block" style={{ fontSize: '0.72rem' }}>
                                                  {project.technician_phone ? `Contact: ${project.technician_phone}` : 'Field technician responsible for device fitting'}
                                                </small>
                                              </div>

                                              <span className="text-uppercase fw-bold text-muted d-block mb-2" style={{ fontSize: '0.68rem', letterSpacing: '0.5px' }}>
                                                FITTED HARDWARE DEVICES
                                              </span>
                                              <div className="d-flex flex-column gap-1.5">
                                                {devicesList.length > 0 ? (
                                                  devicesList.map((dev, dIdx) => (
                                                    <div key={dIdx} className="d-flex align-items-center justify-content-between p-2 rounded-2 border bg-light" style={{ fontSize: '0.8rem' }}>
                                                      <span className="fw-medium text-dark d-flex align-items-center gap-1.5">
                                                        <Cpu size={14} className="text-primary" />
                                                        {dev.device_name || 'Hardware Device'}
                                                      </span>
                                                      <span className={`badge rounded-pill ${dev.status === 'Completed' ? 'bg-success-subtle text-success' : 'bg-secondary-subtle text-secondary'}`} style={{ fontSize: '0.65rem' }}>
                                                        {dev.status || 'Pending'}
                                                      </span>
                                                    </div>
                                                  ))
                                                ) : (
                                                  <div className="p-2 rounded-2 border bg-light text-muted small" style={{ fontSize: '0.78rem' }}>
                                                    Standard GPS / Relay fitting
                                                  </div>
                                                )}
                                              </div>
                                            </div>
                                          </div>

                                          {/* Right Column: Proof Photos Gallery */}
                                          <div className="col-md-6">
                                            <div className="p-3 rounded-3 border h-100 bg-white d-flex flex-column justify-content-between" style={{ borderColor: '#eaecf0' }}>
                                              <div>
                                                <div className="d-flex align-items-center justify-content-between mb-2">
                                                  <span className="text-uppercase fw-bold text-muted" style={{ fontSize: '0.68rem', letterSpacing: '0.5px' }}>
                                                    PROOF PHOTOS ({projectPhotos.length})
                                                  </span>
                                                </div>

                                                {projectPhotos.length > 0 ? (
                                                  <div className="row g-2">
                                                    {projectPhotos.map((photo, pIdx) => (
                                                      <div key={pIdx} className="col-4">
                                                        <div
                                                          className="border rounded-2 overflow-hidden position-relative hover-lift cursor-pointer bg-dark"
                                                          style={{ height: '70px' }}
                                                          onClick={(e) => { e.stopPropagation(); setLightboxImage(photo); }}
                                                          title="Click to view full photo"
                                                        >
                                                          <img src={photo.url} alt={photo.title} className="w-100 h-100 object-fit-cover opacity-90" />
                                                          <div className="position-absolute bottom-0 start-0 end-0 p-1 bg-dark bg-opacity-75 text-white text-truncate" style={{ fontSize: '0.62rem' }}>
                                                            {photo.title}
                                                          </div>
                                                        </div>
                                                      </div>
                                                    ))}
                                                  </div>
                                                ) : (
                                                  <div className="text-center py-4 px-2 rounded-3 border border-dashed bg-light my-1" style={{ borderColor: '#cbd5e1' }}>
                                                    <Camera size={24} className="text-secondary opacity-40 mb-1" />
                                                    <div className="fw-semibold text-dark mb-0.5" style={{ fontSize: '0.82rem' }}>No proof photos uploaded yet</div>
                                                    <p className="text-muted mb-0" style={{ fontSize: '0.72rem' }}>
                                                      No proof photos available for this vehicle.
                                                    </p>
                                                  </div>
                                                )}
                                              </div>
                                            </div>
                                          </div>
                                        </div>
                                      </div>
                                    </div>
                                  )}
                                </React.Fragment>
                              );
                            })}

                            {/* Table Footer Bar (Matching Image 2!) */}
                            <div className="p-3 bg-white d-flex align-items-center justify-content-between border-top" style={{ borderColor: '#eaecf0' }}>
                              <small className="text-muted fw-medium" style={{ fontSize: '0.78rem', color: '#667085' }}>
                                Showing {displayProjects.length} of {allProjects.length} projects
                              </small>
                              {allProjects.length > 4 && (
                                <button
                                  className="btn btn-link text-decoration-none p-0 fw-semibold text-primary d-flex align-items-center gap-1"
                                  style={{ fontSize: '0.82rem' }}
                                  onClick={() => setShowAllProjects(!showAllProjects)}
                                >
                                  {showAllProjects ? 'Show fewer projects ›' : 'View all projects ›'}
                                </button>
                              )}
                            </div>
                          </>
                        );
                      })()}
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        )}

        {activeTab === 'items' && (
          <div className="card border-0 shadow-sm rounded-4 p-4 bg-white">
            <h5 className="fw-bold mb-4 d-flex align-items-center">
              <List size={20} className="me-2 text-primary" /> Line Items
            </h5>
            {loadingItems ? (
              <SkeletonLoader type="lines" rows={5} />
            ) : (!items || items.length === 0) ? (
              <div className="text-center py-5 text-muted">
                <Info size={36} className="mb-2 opacity-50" />
                <p className="mb-0">No line items recorded for this document.</p>
              </div>
            ) : (
              <div className="table-responsive">
                <table className="table table-cards table-hover align-middle mb-0" style={{ fontSize: '0.9rem' }}>
                  <thead className="table-light">
                    <tr>
                      <th style={{ width: '50px' }}>#</th>
                      <th>Description & HSN/SAC</th>
                      <th>Category</th>
                      <th>Quantity</th>
                      <th>Unit Price</th>
                      <th className="text-end">Total Price</th>
                    </tr>
                  </thead>
                  <tbody>
                    {/* Kit parts are saved as their own rows under the kit line; they show only under "Split up" */}
                    {items.filter(item => !item.parent_item_id).map((item, idx) => {
                      const parts = items.filter(p => p.parent_item_id && p.parent_item_id === item.id);
                      const splitOpen = !!openKitSplits[item.id];
                      return (
                      <React.Fragment key={item.id || idx}>
                      <tr>
                        <td data-label="#" className="fw-bold text-muted">{idx + 1}</td>
                        <td data-label="Description">
                          <div>
                            <div className="fw-bold text-dark">
                              {item.description || item.name}
                              {parts.length > 0 && (
                                <button
                                  type="button"
                                  className="btn btn-link btn-sm p-0 ms-2 fw-semibold align-baseline"
                                  style={{ fontSize: '0.8rem' }}
                                  onClick={() => setOpenKitSplits(prev => ({ ...prev, [item.id]: !prev[item.id] }))}
                                >
                                  {splitOpen ? 'Hide split up' : 'Split up'}
                                </button>
                              )}
                              {parts.length > 0 && !!item.show_split_on_pdf && (
                                <span className="badge bg-light text-secondary border ms-2 fw-normal" style={{ fontSize: '0.7rem' }}>Split up shown on PDF</span>
                              )}
                            </div>
                            <div className="d-flex align-items-center justify-content-end justify-content-md-start gap-2 mt-1 flex-wrap">
                              {item.hsn_sac ? (
                                <span className="badge bg-light text-secondary border">HSN/SAC: {item.hsn_sac}</span>
                              ) : (
                                <span className="badge bg-warning-subtle text-warning border border-warning-subtle" style={{ fontSize: '0.7rem' }}>HSN/SAC not configured</span>
                              )}
                              {item.validity_period && (
                                <span className="badge bg-light text-muted border">Validity: {item.validity_period}</span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td data-label="Category">
                          <span className="badge bg-light text-dark border">
                            {item.item_type || 'Item'}
                          </span>
                        </td>
                        <td data-label="Quantity" className="fw-bold">{item.quantity || 1} {item.unit || 'Piece'}</td>
                        <td data-label="Unit Price" title={formatINRFull(item.unit_price)}>{formatINR(item.unit_price)}</td>
                        <td data-label="Total Price" className="fw-bold text-end" title={formatINRFull(item.total || (item.unit_price * item.quantity))}>{formatINR(item.total || (item.unit_price * item.quantity))}</td>
                      </tr>
                      {splitOpen && parts.map(part => (
                        <tr key={part.id} className="table-light">
                          <td></td>
                          <td data-label="Item in kit" className="ps-4 text-secondary">{categoryLabel(part.catalog_type || part.device_type || part.item_type)}</td>
                          <td data-label="Category"></td>
                          <td data-label="Quantity" className="text-secondary">{part.quantity || 1} {part.unit || 'Piece'}</td>
                          <td colSpan={2} className="text-end text-muted small">Included in kit</td>
                        </tr>
                      ))}
                      </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {activeTab === 'payments' && (
          <div className="card border-0 shadow-sm rounded-4 p-4">
            <div className="mb-4">
              <h5 className="fw-bold mb-0">Payment History</h5>
            </div>

            {loadingTransactions ? (
              <SkeletonLoader type="lines" rows={4} />
            ) : transactions.length > 0 ? (
              <div className="table-responsive">
                <table className="table table-cards table-hover align-middle">
                  <thead className="table-light">
                    <tr>
                      <th>Date</th>
                      <th>Receipt No</th>
                      <th>Amount (₹)</th>
                      <th>Paid By</th>
                      <th>Transaction ID</th>
                      <th>Proof</th>
                      <th>Receipt</th>
                    </tr>
                  </thead>
                  <tbody>
                    {transactions.map(t => (
                      <tr key={t.id}>
                        <td data-label="Date" className="text-nowrap">{formatPaymentDate(t.payment_date)}</td>
                        <td data-label="Receipt No" className="fw-semibold">{t.receipt_number || '-'}</td>
                        <td data-label="Amount" className="fw-bold text-success" title={formatINRFull(t.amount)}>{formatINR(t.amount)}</td>
                        <td data-label="Paid By">{PAYMENT_MODE_LABELS[t.payment_mode] || '-'}</td>
                        <td data-label="Transaction ID" className="text-break">{t.transaction_id || '-'}</td>
                        <td data-label="Proof">
                          {t.receipt_url ? (
                            <a href={t.receipt_url} target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-outline-primary rounded-pill px-3">
                              <FileCheck2 size={14} className="me-1" /> View
                            </a>
                          ) : '-'}
                        </td>
                        <td data-label="Receipt">
                          <button type="button"
                            className="btn btn-sm btn-outline-success rounded-pill px-3 d-inline-flex align-items-center"
                            onClick={() => openReceipt(t)} disabled={receiptLoadingId !== null}>
                            {receiptLoadingId === t.id
                              ? <Loader2 size={14} className="me-1 spin" />
                              : <Eye size={14} className="me-1" />}
                            View
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="text-center py-5 text-muted bg-light rounded-4">
                <CreditCard size={48} className="mb-3 opacity-50" />
                <h5>No payments recorded yet</h5>
                <p>Click "Record Payment" to log a received payment.</p>
              </div>
            )}
          </div>
        )}

        {activeTab === 'timeline' && (
          <div className="card border-0 shadow-sm rounded-4 p-4 bg-white">
            <h5 className="fw-bold mb-4 d-flex align-items-center">
              <Activity size={20} className="me-2 text-info" /> Activity History
            </h5>
            {loadingActivity || activity === null ? (
              <SkeletonLoader type="lines" rows={5} />
            ) : (() => {
              // Documents created before activity logging have no "created" entry — show it from created_at
              const entries = activity.some(a => CREATED_ACTIONS.includes(a.action))
                ? activity
                : [...activity, { id: 'created', action: isProforma ? 'proforma_created' : 'invoice_created', created_at: invoice.created_at }];
              return (
                <div className="position-relative ps-3">
                  <div className="position-absolute start-0 top-0 bottom-0 ms-1 border-start" style={{ width: '2px', borderColor: '#e2e8f0' }}></div>
                  <div className="d-flex flex-column gap-3">
                    {entries.map(entry => {
                      const detail = describeActivity(entry, invoice.id);
                      const when = new Date(entry.created_at);
                      return (
                        <div key={entry.id} className="position-relative ps-3">
                          <div className="position-absolute rounded-circle" style={{ width: '10px', height: '10px', left: '-19px', top: '5px', backgroundColor: activityColor(entry.action) }}></div>
                          <div className="fw-bold text-dark" style={{ fontSize: '0.88rem' }}>{activityLabel(entry.action)}</div>
                          {detail && <div className="text-dark" style={{ fontSize: '0.8rem' }}>{detail}</div>}
                          <small className="text-muted" style={{ fontSize: '0.75rem' }}>
                            {entry.user_name || entry.user_email ? `${entry.user_name || entry.user_email} · ` : ''}
                            {when.toLocaleDateString('en-GB')} {when.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                          </small>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </div>
        )}
      </div>

      {/* Embedded Modals from Invoices.jsx */}

      {/* Payment Modal */}
      {showPaymentModal && createPortal(
        <>
          <div className="modal-backdrop fade show" style={{ zIndex: 1040, backgroundColor: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)' }}></div>
          <div className="modal fade show d-block" tabIndex="-1" style={{ zIndex: 1050 }}>
            <div className="modal-dialog modal-dialog-centered">
              <div className="modal-content border-0 shadow-lg">
                <form onSubmit={handleRecordPayment}>
                  <div className="modal-header border-0 bg-success text-white">
                    <h5 className="modal-title fw-bold" style={{ color: 'white' }}>Record Payment</h5>
                    <button type="button" className="btn-close btn-close-white" onClick={() => setShowPaymentModal(false)}></button>
                  </div>
                  <div className="modal-body p-4">
                    <div className="mb-3">
                      <label className="form-label fw-semibold">Payment Amount (₹)</label>
                      <input
                        type="number" step="0.01" min="0.01" max={balance} inputMode="decimal" required
                        className={`form-control ${paymentAmountError ? 'is-invalid' : ''}`}
                        value={paymentData.amount}
                        onKeyDown={e => { if (['-', '+', 'e', 'E'].includes(e.key)) e.preventDefault(); }}
                        onChange={e => setPaymentData({ ...paymentData, amount: e.target.value })}
                      />
                      {paymentAmountError
                        ? <div className="invalid-feedback">{paymentAmountError}</div>
                        : (
                          <small className="text-muted">
                            <span title={formatINRFull(totalAmount)}>Invoice Amount: {formatINR(totalAmount)}</span>
                            <span className="mx-2">|</span>
                            <span title={formatINRFull(balance)}>Outstanding: {formatINR(balance)}</span>
                          </small>
                        )}
                    </div>
                    <div className="mb-3">
                      <label className="form-label fw-semibold">Payment Date</label>
                      <input type="date" className="form-control" required value={paymentData.paymentDate} onChange={e => setPaymentData({ ...paymentData, paymentDate: e.target.value })} />
                    </div>
                    <div className="mb-3">
                      <label className="form-label fw-semibold">Paid By</label>
                      <select className="form-select" required value={paymentData.paymentMode} onChange={e => setPaymentData({ ...paymentData, paymentMode: e.target.value })}>
                        <option value="" disabled>Select payment mode</option>
                        {PAYMENT_MODE_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                    </div>
                    <div className="mb-3">
                      <label className="form-label fw-semibold">Transaction / Cheque No (Optional)</label>
                      <input type="text" className="form-control" value={paymentData.transactionId} onChange={e => setPaymentData({ ...paymentData, transactionId: e.target.value })} />
                    </div>
                    <div className="mb-3">
                      <label className="form-label fw-semibold">Received By</label>
                      <select
                        className="form-select" required disabled={receivers === null}
                        value={paymentData.receivedBy}
                        onChange={e => setPaymentData({ ...paymentData, receivedBy: e.target.value })}
                      >
                        <option value="" disabled>{receivers === null ? 'Loading...' : 'Select who received the payment'}</option>
                        {RECEIVED_BY_ROLES.map(role => {
                          const people = (receivers || []).filter(u => u.role === role);
                          return people.length > 0 && (
                            <optgroup key={role} label={roleName(role)}>
                              {people.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
                            </optgroup>
                          );
                        })}
                      </select>
                    </div>
                    <div className="mb-3">
                      <label className="form-label fw-semibold">Remarks (Optional)</label>
                      <input
                        type="text" className="form-control" maxLength={REMARKS_MAX} list="payment-remark-suggestions"
                        placeholder="e.g. After Installation" value={paymentData.remarks}
                        onChange={e => setPaymentData({ ...paymentData, remarks: e.target.value })}
                      />
                      <datalist id="payment-remark-suggestions">
                        {REMARK_SUGGESTIONS.map(s => <option key={s} value={s} />)}
                      </datalist>
                      <small className={`d-block text-end ${paymentData.remarks.length >= REMARKS_MAX - 10 ? 'text-danger' : 'text-muted'}`}>
                        {paymentData.remarks.length} / {REMARKS_MAX}
                      </small>
                    </div>
                    <div className="mb-3">
                      <label className="form-label fw-semibold">Payment Proof (Optional)</label>
                      <input type="file" className="form-control" accept="image/*,.pdf" onChange={e => setPaymentData({ ...paymentData, receipt: e.target.files[0] })} />
                    </div>
                    <div className="form-check">
                      <input type="checkbox" className="form-check-input" id="payment-show-seal" checked={paymentData.showSeal} onChange={e => setPaymentData({ ...paymentData, showSeal: e.target.checked })} />
                      <label className="form-check-label fw-semibold" htmlFor="payment-show-seal">Add company seal to the payment receipt</label>
                    </div>
                  </div>
                  <div className="modal-footer border-0 p-4 pt-0">
                    <button type="button" className="btn btn-light fw-bold" onClick={() => setShowPaymentModal(false)}>Cancel</button>
                    <button type="submit" className="btn btn-success fw-bold text-white d-flex align-items-center" disabled={recordingPayment || !!paymentAmountError}>
                      {recordingPayment ? <Loader2 size={16} className="me-2 spin" /> : <CreditCard size={16} className="me-2" />}
                      Save Payment
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        </>, document.body
      )}

      {/* Assign Roles Modal */}
      {showAssignModal && createPortal(
        <>
          <div className="modal-backdrop fade show" style={{ zIndex: 1040, backgroundColor: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)' }}></div>
          <div className="modal fade show d-block" tabIndex="-1" style={{ zIndex: 1050 }}>
            <div className="modal-dialog modal-dialog-centered">
              <div className="modal-content border-0 shadow-lg">
                <form onSubmit={handleAssignRoles}>
                  <div className="modal-header border-0 bg-primary text-white">
                    <h5 className="modal-title fw-bold" style={{ color: 'white' }}>Assign Roles</h5>
                    <button type="button" className="btn-close btn-close-white" onClick={() => setShowAssignModal(false)}></button>
                  </div>
                  <div className="modal-body p-4">
                    {showCoordinator && (
                      <div className="mb-4 pb-3 border-bottom border-light-subtle">
                        <h6 className="fw-bold mb-3 text-primary d-flex align-items-center gap-2">Admin (For Devices)</h6>
                        {hasInstallationProjects && invoice.assigned_coordinator_name && (
                          <div className="alert alert-info py-2 px-3 mb-3 d-flex align-items-start gap-2" style={{ fontSize: '0.8rem' }}>
                            <Info size={14} className="flex-shrink-0 mt-1" />
                            <span>Changing the admin also moves this invoice's installation projects to the new admin. Assigned technicians stay the same.</span>
                          </div>
                        )}
                        <div className="mb-3">
                          <label className="form-label fw-bold d-flex align-items-center gap-2"><User size={16} /> Select Admin</label>
                          <select className="form-select form-control-premium" value={assignData.coordinatorId} onChange={(e) => setAssignData({ ...assignData, coordinatorId: e.target.value })}>
                            <option value="">-- Choose Admin --</option>
                            {coordinators.map(c => <option key={c.id} value={c.id}>{c.name} ({roleName(c.role) || c.email})</option>)}
                          </select>
                        </div>
                        <div>
                          <label className="form-label fw-bold d-flex align-items-center gap-2"><Calendar size={16} /> Estimated Completion Date <span className="text-danger">*</span></label>
                          <input type="datetime-local" className="form-control form-control-premium" required={!!assignData.coordinatorId} min={todayInputMin()} value={assignData.coordinatorEta} onChange={(e) => setAssignData({ ...assignData, coordinatorEta: e.target.value })} />
                        </div>
                      </div>
                    )}

                    {showDeveloper && (
                      <div className="mb-2">
                        <h6 className="fw-bold mb-3 text-success d-flex align-items-center gap-2">Developer (For Subscriptions)</h6>
                        <div className="mb-3">
                          <label className="form-label fw-bold d-flex align-items-center gap-2"><User size={16} /> Select Developer</label>
                          <select className="form-select form-control-premium" value={assignData.developerId} onChange={(e) => setAssignData({ ...assignData, developerId: e.target.value })}>
                            <option value="">-- Choose Developer --</option>
                            {developers.map(d => <option key={d.id} value={d.id}>{d.name} ({roleName(d.role) || d.email})</option>)}
                          </select>
                        </div>
                        <div>
                          <label className="form-label fw-bold d-flex align-items-center gap-2"><Calendar size={16} /> Estimated Completion Date</label>
                          <input type="datetime-local" className="form-control form-control-premium" min={todayInputMin()} value={assignData.developerEta} onChange={(e) => setAssignData({ ...assignData, developerEta: e.target.value })} />
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="modal-footer border-0 p-4 pt-0">
                    <button type="button" className="btn btn-outline-secondary px-4 rounded-pill" onClick={() => setShowAssignModal(false)} disabled={assigningRoles}>Cancel</button>
                    <button type="submit" className="btn btn-primary px-4 rounded-pill d-flex align-items-center shadow-sm" disabled={assigningRoles || (!assignData.coordinatorId && !assignData.developerId)}>
                      {assigningRoles ? <Loader2 size={16} className="me-2 spin" /> : <UserPlus size={16} className="me-2" />} Assign & Notify
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        </>, document.body
      )}

      {/* Invoice viewer with Print / Download */}
      <InvoiceViewer html={previewHtml} loading={previewLoading} title={invoice.invoice_number || 'Invoice'} customerName={invoice.client_name || invoice.company_name} onClose={closePreview} />

      {/* Payment Receipt Viewer: full screen on phones, where the PDF cannot be previewed in the page */}
      {receiptView && createPortal(
        <>
          <div className="modal-backdrop fade show" style={{ zIndex: 1040, backgroundColor: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(3px)' }}></div>
          <div className="modal fade show d-block" tabIndex="-1" style={{ zIndex: 1050 }} onClick={e => e.target === e.currentTarget && closeReceipt()}>
            <div className="modal-dialog modal-xl modal-dialog-centered modal-fullscreen-sm-down">
              <div className="modal-content overflow-hidden border-0 shadow-lg" style={{ backgroundColor: '#323639' }}>
                <div className="modal-header border-0 py-2 px-3 px-sm-4 flex-wrap gap-2" style={{ backgroundColor: '#323639' }}>
                  <h5 className="modal-title fs-6 text-light fw-semibold m-0 me-auto">Payment Receipt {receiptView.receiptNumber}</h5>
                  <div className="d-flex align-items-center gap-2">
                    <button type="button" className="btn btn-sm btn-outline-light rounded-pill px-3 d-inline-flex align-items-center"
                      onClick={() => printPdf(receiptFrameRef.current, receiptView)}>
                      <Printer size={14} className="me-1" /> Print
                    </button>
                    <button type="button" className="btn btn-sm btn-success rounded-pill px-3 d-inline-flex align-items-center"
                      onClick={() => downloadPdf(receiptView)}>
                      <Download size={14} className="me-1" /> Download
                    </button>
                    <button type="button" className="btn-close btn-close-white ms-1" aria-label="Close" onClick={closeReceipt}></button>
                  </div>
                </div>
                <div className="modal-body p-0" style={{ backgroundColor: '#525659' }}>
                  <iframe ref={receiptFrameRef} src={receiptView.url} title="Payment Receipt"
                    className="d-none d-sm-block w-100 border-0" style={{ height: '80vh' }} />
                  <div className="d-sm-none h-100 d-flex flex-column align-items-center justify-content-center text-center text-light p-4">
                    <FileText size={48} className="mb-3 opacity-75" />
                    <p className="mb-1 fw-semibold">{receiptView.fileName}</p>
                    <p className="small opacity-75 mb-0">Preview is not available on this screen. Use Print to open the receipt, or Download to save it.</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </>, document.body
      )}

      {/* Action Status Modal */}
      {modalConfig.show && createPortal(
        <>
          <div className="modal-backdrop fade show" style={{ zIndex: 1040 }}></div>
          <div className="modal fade show d-block" tabIndex="-1" style={{ zIndex: 1050 }}>
            <div className="modal-dialog modal-dialog-centered">
              <div className="modal-content border-0 shadow-lg">
                <div className={`modal-header border-0 text-white ${modalConfig.danger ? 'bg-danger' : modalConfig.title === 'Success' ? 'bg-success' : 'bg-primary'}`}>
                  <h5 className="modal-title fw-bold" style={{ color: 'white' }}>{modalConfig.title}</h5>
                  <button type="button" className="btn-close btn-close-white" onClick={closeModal}></button>
                </div>
                <div className="modal-body py-4">
                  <p className="mb-0 fs-5">{modalConfig.message}</p>
                </div>
                <div className="modal-footer border-0">
                  <button type="button" className="btn btn-light fw-bold" onClick={closeModal}>Close</button>
                </div>
              </div>
            </div>
          </div>
        </>, document.body
      )}

      {/* Status Change Confirmation Modal */}
      {statusConfirmModal.show && createPortal(
        <>
          <div className="modal-backdrop fade show" style={{ zIndex: 1050, backgroundColor: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(3px)' }}></div>
          <div className="modal fade show d-block" tabIndex="-1" style={{ zIndex: 1060 }}>
            <div className="modal-dialog modal-dialog-centered" style={{ maxWidth: '440px' }}>
              <div className="modal-content border-0 shadow-lg" style={{ borderRadius: '16px', overflow: 'hidden' }}>
                <div className={`p-4 border-0 text-white ${statusConfirmModal.isDestructive ? 'bg-danger' : 'bg-primary'}`}>
                  <div className="d-flex align-items-center justify-content-between mb-2">
                    <div className="p-2 rounded-circle bg-white bg-opacity-20">
                      {statusConfirmModal.isDestructive ? <AlertTriangle size={22} className="text-white" /> : <Info size={22} className="text-white" />}
                    </div>
                    <button type="button" className="btn-close btn-close-white opacity-75" onClick={() => setStatusConfirmModal(prev => ({ ...prev, show: false }))}></button>
                  </div>
                  <h5 className="modal-title fw-bold mb-1" style={{ color: 'white', fontSize: '1.15rem' }}>
                    Change status to {statusConfirmModal.statusLabel}?
                  </h5>
                  <p className="mb-0 small text-white opacity-90">
                    This will mark this proforma invoice as <strong className="text-white">{statusConfirmModal.statusLabel.toLowerCase()}</strong>.
                  </p>
                </div>

                <div className="modal-body p-4 bg-white">
                  <div className="p-3 bg-light rounded-3 border mb-3">
                    <div className="text-muted small fw-medium mb-1" style={{ fontSize: '0.75rem' }}>Workflow Impact:</div>
                    <div className="text-dark small fw-semibold" style={{ fontSize: '0.85rem' }}>
                      {statusConfirmModal.description}
                    </div>
                  </div>

                  {statusConfirmModal.isDestructive && (
                    <div className="alert alert-warning py-2 px-3 border-warning-subtle small mb-0 d-flex align-items-center gap-2" style={{ fontSize: '0.78rem' }}>
                      <AlertTriangle size={15} className="text-warning flex-shrink-0" />
                      <span>Warning: Changing to a terminal state may affect document conversion options.</span>
                    </div>
                  )}
                </div>

                <div className="modal-footer border-0 p-3 bg-light d-flex justify-content-end gap-2">
                  <button
                    type="button"
                    className="btn btn-outline-secondary btn-sm rounded-pill px-4 fw-semibold"
                    onClick={() => setStatusConfirmModal(prev => ({ ...prev, show: false }))}
                    disabled={updatingStatus}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm rounded-pill px-4 fw-bold shadow-sm d-flex align-items-center gap-1.5 ${statusConfirmModal.isDestructive ? 'btn-danger' : 'btn-primary'}`}
                    onClick={handleConfirmStatusChange}
                    disabled={updatingStatus}
                  >
                    {updatingStatus ? <Loader2 size={14} className="spin" /> : null}
                    Confirm
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>, document.body
      )}

      {/* Send Email & Sender Auth Modal */}
      {showSendEmailModal && createPortal(
        <>
          <div className="modal-backdrop fade show" style={{ zIndex: 1050, backgroundColor: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(3px)' }}></div>
          <div className="modal fade show d-block" tabIndex="-1" style={{ zIndex: 1060 }}>
            <div className="modal-dialog modal-dialog-centered" style={{ maxWidth: '540px' }}>
              <div className="modal-content border-0 shadow-lg" style={{ borderRadius: '16px', overflow: 'hidden' }}>
                <div className="p-4 bg-primary text-white border-0">
                  <div className="d-flex align-items-center justify-content-between mb-2">
                    <div className="p-2 rounded-circle bg-white bg-opacity-20">
                      <Send size={22} className="text-white" />
                    </div>
                    <button type="button" className="btn-close btn-close-white opacity-75" onClick={() => setShowSendEmailModal(false)}></button>
                  </div>
                  <h5 className="modal-title fw-bold mb-1" style={{ color: 'white' }}>
                    Send {isProforma ? 'Proforma Invoice' : 'Tax Invoice'} via Email
                  </h5>
                  <p className="mb-0 small text-white opacity-90">
                    Authenticate your email account to send the document directly to the client.
                  </p>
                </div>

                <form onSubmit={handleSendEmailSubmit}>
                  <div className="modal-body p-4 bg-white" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
                    {/* Sender Email & Auth Mode */}
                    <div className="p-3 bg-light rounded-3 border mb-3">
                      <div className="d-flex align-items-center justify-content-between mb-2">
                        <div className="d-flex align-items-center gap-1.5">
                          <Lock size={15} className="text-primary" />
                          <span className="fw-bold text-dark small">Sender Authentication</span>
                        </div>
                      </div>

                      {/* Mode Tabs */}
                      <div className="d-flex border rounded-3 overflow-hidden mb-3 bg-white" style={{ fontSize: '0.8rem' }}>
                        <button
                          type="button"
                          className={`btn btn-sm flex-fill rounded-0 fw-semibold py-1.5 d-flex align-items-center justify-content-center gap-1.5 ${emailData.authType === 'google' ? 'btn-primary text-white' : 'btn-light text-secondary'}`}
                          onClick={() => setEmailData(prev => ({ ...prev, authType: 'google' }))}
                        >
                          <Globe size={14} /> Google Account (OAuth)
                        </button>
                        <button
                          type="button"
                          className={`btn btn-sm flex-fill rounded-0 fw-semibold py-1.5 d-flex align-items-center justify-content-center gap-1.5 ${emailData.authType === 'app_password' ? 'btn-primary text-white' : 'btn-light text-secondary'}`}
                          onClick={() => setEmailData(prev => ({ ...prev, authType: 'app_password' }))}
                        >
                          <Key size={14} /> App Password / SMTP
                        </button>
                      </div>

                      <div className="row g-2">
                        <div className="col-12">
                          <label className="form-label small fw-medium text-secondary mb-1">From (Sender Email)</label>
                          <input
                            type="email"
                            className="form-control form-control-sm"
                            value={emailData.from}
                            onChange={e => setEmailData(prev => ({ ...prev, from: e.target.value }))}
                            placeholder="your.email@company.com"
                            required
                          />
                        </div>

                        {emailData.authType === 'google' ? (
                          <div className="col-12 mt-2">
                            {emailData.isGoogleAuthenticated ? (
                              <div className="d-flex align-items-center justify-content-between bg-success-subtle p-2.5 rounded-3 border border-success-subtle">
                                <div className="d-flex align-items-center gap-2">
                                  <CheckCircle2 size={18} className="text-success" />
                                  <div>
                                    <span className="small fw-bold text-success me-1">Google Authenticated</span>
                                    <small className="d-block text-muted" style={{ fontSize: '0.72rem' }}>Ready to send email via Google OAuth</small>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  className="btn btn-xs btn-outline-secondary py-0.5 px-2 rounded-pill"
                                  style={{ fontSize: '0.72rem' }}
                                  onClick={() => setEmailData(prev => ({ ...prev, isGoogleAuthenticated: false, googleAccessToken: '' }))}
                                >
                                  Re-authenticate
                                </button>
                              </div>
                            ) : (
                              <div className="p-3 bg-white rounded-3 border text-center">
                                <p className="small text-muted mb-2.5" style={{ fontSize: '0.78rem', lineHeight: '1.4' }}>
                                  Sign in with your Google Account to authenticate and send emails directly from your account.
                                </p>
                                <button
                                  type="button"
                                  className="btn btn-outline-dark btn-sm rounded-pill fw-bold px-3.5 py-1.5 d-inline-flex align-items-center gap-2 shadow-sm"
                                  onClick={handleGoogleSignIn}
                                >
                                  <svg width="18" height="18" viewBox="0 0 24 24">
                                    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                                    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                                    <path fill="#FBBC05" d="M5.84 14.1c-.22-.66-.35-1.36-.35-2.1s.13-1.44.35-2.1V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.62z" />
                                    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
                                  </svg>
                                  Sign in with Google Account
                                </button>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="col-12 mt-2">
                            <label className="form-label small fw-medium text-secondary mb-1 d-flex justify-content-between">
                              <span>App Password / SMTP Password</span>
                              <a href="https://support.google.com/accounts/answer/185833" target="_blank" rel="noreferrer" className="text-primary text-decoration-none" style={{ fontSize: '0.72rem' }}>
                                Get Gmail App Password ↗
                              </a>
                            </label>
                            <input
                              type="password"
                              className="form-control form-control-sm"
                              value={emailData.senderPassword}
                              onChange={e => setEmailData(prev => ({ ...prev, senderPassword: e.target.value }))}
                              placeholder="Enter App Password / SMTP credentials"
                              required={emailData.authType === 'app_password'}
                            />
                            <small className="text-muted d-block mt-1" style={{ fontSize: '0.72rem' }}>
                              Authenticates directly with your mail provider (Gmail / Outlook / Custom SMTP).
                            </small>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Recipient Email */}
                    <div className="mb-3">
                      <label className="form-label small fw-medium text-secondary mb-1">To (Recipient Email)</label>
                      <input
                        type="email"
                        className="form-control form-control-sm"
                        value={emailData.to}
                        onChange={e => setEmailData(prev => ({ ...prev, to: e.target.value }))}
                        placeholder="client@company.com"
                        required
                      />
                    </div>

                    {/* Subject */}
                    <div className="mb-3">
                      <label className="form-label small fw-medium text-secondary mb-1">Subject</label>
                      <input
                        type="text"
                        className="form-control form-control-sm"
                        value={emailData.subject}
                        onChange={e => setEmailData(prev => ({ ...prev, subject: e.target.value }))}
                        required
                      />
                    </div>

                    {/* Message Body */}
                    <div className="mb-3">
                      <label className="form-label small fw-medium text-secondary mb-1">Message</label>
                      <textarea
                        className="form-control form-control-sm"
                        rows="4"
                        value={emailData.message}
                        onChange={e => setEmailData(prev => ({ ...prev, message: e.target.value }))}
                      ></textarea>
                    </div>

                    {/* Document Preview Attachment */}
                    <div className="d-flex align-items-center justify-content-between p-2.5 bg-primary-subtle rounded-3 border border-primary-subtle">
                      <div className="d-flex align-items-center gap-2">
                        <FileText size={18} className="text-primary" />
                        <span className="small fw-semibold text-primary">{invoice.invoice_number}.pdf Document</span>
                      </div>
                      <span className="badge bg-primary text-white">PDF Included</span>
                    </div>

                    {/* Checkbox: Mark as sent */}
                    <div className="form-check mt-3">
                      <input
                        className="form-check-input"
                        type="checkbox"
                        id="markAsSentCheck"
                        checked={emailData.markAsSent}
                        onChange={e => setEmailData(prev => ({ ...prev, markAsSent: e.target.checked }))}
                      />
                      <label className="form-check-label small text-dark fw-medium" htmlFor="markAsSentCheck">
                        Automatically update proforma status to <strong className="text-primary">Sent</strong> after sending
                      </label>
                    </div>
                  </div>

                  <div className="modal-footer border-0 p-3 bg-light d-flex justify-content-end gap-2">
                    <button
                      type="button"
                      className="btn btn-outline-secondary btn-sm rounded-pill px-4 fw-semibold"
                      onClick={() => setShowSendEmailModal(false)}
                      disabled={sendingEmail}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="btn btn-primary btn-sm rounded-pill px-4 fw-bold shadow-sm d-flex align-items-center gap-1.5"
                      disabled={sendingEmail}
                    >
                      {sendingEmail ? <Loader2 size={14} className="spin" /> : <Send size={14} />}
                      Send Email
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        </>, document.body
      )}

      {/* Toast Alert */}
      {toast.show && createPortal(
        <div
          className="position-fixed top-0 end-0 p-3"
          style={{ zIndex: 1090, animation: 'fadeInDown 0.3s ease' }}
        >
          <div className={`toast show align-items-center text-white bg-${toast.type} border-0 shadow-lg rounded-3 py-1.5 px-3 d-flex`}>
            <div className="toast-body d-flex align-items-center gap-2 fw-semibold" style={{ fontSize: '0.88rem' }}>
              <CheckCircle2 size={18} /> {toast.message}
            </div>
            <button type="button" className="btn-close btn-close-white me-1 m-auto" onClick={() => setToast({ show: false, message: '', type: 'success' })}></button>
          </div>
        </div>,
        document.body
      )}

      {/* Fullscreen Image Lightbox Modal */}
      {lightboxImage && createPortal(
        <div
          className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center p-3"
          style={{ backgroundColor: 'rgba(15, 23, 42, 0.85)', zIndex: 1100, backdropFilter: 'blur(4px)' }}
          onClick={() => setLightboxImage(null)}
        >
          <div className="position-relative bg-white rounded-4 shadow-lg overflow-hidden w-100" style={{ maxWidth: '750px', maxHeight: '90vh' }} onClick={e => e.stopPropagation()}>
            <div className="d-flex align-items-center justify-content-between p-3 border-bottom bg-light">
              <div>
                <h6 className="fw-bold text-dark mb-0">{lightboxImage.title || 'Installation Proof Photo'}</h6>
                {lightboxImage.subtitle && <small className="text-muted">{lightboxImage.subtitle}</small>}
              </div>
              <button type="button" className="btn-close" onClick={() => setLightboxImage(null)} />
            </div>
            <div className="p-3 text-center bg-dark d-flex align-items-center justify-content-center" style={{ minHeight: '350px', maxHeight: '60vh' }}>
              <img src={lightboxImage.url} alt="Proof" className="img-fluid rounded" style={{ maxHeight: '55vh', objectFit: 'contain' }} />
            </div>
            <div className="p-3 bg-light border-top d-flex align-items-center justify-content-between">
              <div>
                {lightboxImage.remarks && <small className="text-dark d-block"><strong>Remarks:</strong> {lightboxImage.remarks}</small>}
                {lightboxImage.technician && <small className="text-muted d-block">Uploaded by Technician: {lightboxImage.technician}</small>}
              </div>
              <a href={lightboxImage.url} download target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-primary rounded-pill px-3.5 d-flex align-items-center gap-1.5">
                <Download size={14} /> Download Image
              </a>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ── Status Change Confirmation Modal ── */}
      {installStatusConfirmModal.show && createPortal(
        <div className="modal fade show d-block" tabIndex="-1" style={{ backgroundColor: 'rgba(15,23,42,0.6)', zIndex: 1080 }}>
          <div className="modal-dialog modal-dialog-centered" style={{ maxWidth: '420px' }}>
            <div className="modal-content border-0 shadow-lg rounded-4 overflow-hidden">
              <div className="p-4 text-center">
                <div className="d-inline-flex p-3 rounded-circle bg-primary-subtle text-primary mb-3">
                  <AlertCircle size={28} />
                </div>
                <h6 className="fw-bold text-dark mb-1" style={{ fontSize: '1rem' }}>Change Installation Status?</h6>
                <p className="text-muted small mb-4" style={{ fontSize: '0.84rem' }}>
                  Change status for <strong>{installStatusConfirmModal.project?.truck_number || 'Vehicle'}</strong> from{' '}
                  <span className="badge bg-secondary-subtle text-secondary">{installStatusConfirmModal.project?.status || 'Assigned'}</span> to{' '}
                  <span className="badge bg-primary text-white">{installStatusConfirmModal.targetStatus}</span>?
                </p>
                <div className="d-flex align-items-center justify-content-center gap-2">
                  <button
                    className="btn btn-light border rounded-pill px-4 py-1.5 fw-medium"
                    onClick={() => setInstallStatusConfirmModal({ show: false, project: null, targetStatus: '' })}
                    disabled={actionSubmitting}
                    style={{ fontSize: '0.85rem' }}
                  >
                    Cancel
                  </button>
                  <button
                    className="btn btn-primary rounded-pill px-4 py-1.5 fw-semibold d-flex align-items-center gap-1.5 shadow-sm"
                    onClick={handleConfirmInstallStatusChange}
                    disabled={actionSubmitting}
                    style={{ fontSize: '0.85rem' }}
                  >
                    {actionSubmitting ? <Loader2 size={14} className="spin" /> : null}
                    Confirm Change
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ── Assign Technician Modal ── */}
      {assignTechModal.show && createPortal(
        <div className="modal fade show d-block" tabIndex="-1" style={{ backgroundColor: 'rgba(15,23,42,0.6)', zIndex: 1080 }}>
          <div className="modal-dialog modal-dialog-centered" style={{ maxWidth: '440px' }}>
            <div className="modal-content border-0 shadow-lg rounded-4 overflow-hidden">
              <div className="modal-header bg-dark text-white p-3.5">
                <h6 className="modal-title fw-bold" style={{ fontSize: '0.9rem' }}>
                  Assign Technician — {assignTechModal.project?.truck_number || 'Vehicle'}
                </h6>
                <button type="button" className="btn-close btn-close-white" onClick={() => setAssignTechModal({ show: false, project: null })}></button>
              </div>
              <div className="modal-body p-4">
                <label className="form-label text-muted small fw-semibold">Select Technician / Staff <span className="text-danger">*</span></label>
                <select
                  className="form-select mb-3"
                  value={selectedTechId}
                  onChange={(e) => setSelectedTechId(e.target.value)}
                >
                  <option value="">-- Select Field Technician --</option>
                  {techStaff.map(u => (
                    <option key={u.id} value={u.id}>{u.name} ({u.email || roleName(u.role)})</option>
                  ))}
                </select>
                <label className="form-label text-muted small fw-semibold">Estimated Date & Time <span className="text-danger">*</span></label>
                <input
                  type="datetime-local"
                  className="form-control"
                  min={todayInputMin()}
                  value={selectedTechEta}
                  onChange={(e) => setSelectedTechEta(e.target.value)}
                />
                <div className="d-flex justify-content-end gap-2 mt-4">
                  <button className="btn btn-light border rounded-pill px-3 py-1.5 text-muted" onClick={() => setAssignTechModal({ show: false, project: null })}>Cancel</button>
                  <button className="btn btn-primary rounded-pill px-4 py-1.5 fw-semibold" onClick={handleSaveTechnicianAssignment} disabled={actionSubmitting}>
                    {actionSubmitting ? <Loader2 size={14} className="spin me-1" /> : null}
                    Save Assignment
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ── Upload Proof Photos Modal ── */}
      {uploadProofModal.show && createPortal(
        <div className="modal fade show d-block" tabIndex="-1" style={{ backgroundColor: 'rgba(15,23,42,0.6)', zIndex: 1080 }}>
          <div className="modal-dialog modal-dialog-centered" style={{ maxWidth: '460px' }}>
            <div className="modal-content border-0 shadow-lg rounded-4 overflow-hidden">
              <div className="modal-header bg-dark text-white p-3.5">
                <h6 className="modal-title fw-bold" style={{ fontSize: '0.9rem' }}>
                  Upload Installation Proof — {uploadProofModal.project?.truck_number || 'Vehicle'}
                </h6>
                <button type="button" className="btn-close btn-close-white" onClick={() => setUploadProofModal({ show: false, project: null })}></button>
              </div>
              <div className="modal-body p-4">
                <div className="mb-3">
                  <label className="form-label text-muted small fw-semibold">Select Photo / Image</label>
                  <input
                    type="file"
                    accept="image/*"
                    className="form-control"
                    onChange={(e) => setProofFile(e.target.files[0] || null)}
                  />
                </div>
                <div className="mb-3">
                  <label className="form-label text-muted small fw-semibold">Remarks / Description (Optional)</label>
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    placeholder="e.g. Device fitting completed, relay wired"
                    value={proofDescription}
                    onChange={(e) => setProofDescription(e.target.value)}
                  />
                </div>
                <div className="d-flex justify-content-end gap-2 mt-4">
                  <button className="btn btn-light border rounded-pill px-3 py-1.5 text-muted" onClick={() => setUploadProofModal({ show: false, project: null })}>Cancel</button>
                  <button className="btn btn-primary rounded-pill px-4 py-1.5 fw-semibold" onClick={handleUploadProofSubmit} disabled={!proofFile || actionSubmitting}>
                    {actionSubmitting ? <Loader2 size={14} className="spin me-1" /> : null}
                    Upload Proof Photo
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ── Decline Document Modal ── */}
      {showDeclineModal && createPortal(
        <>
          <div className="modal-backdrop fade show" style={{ zIndex: 1060, backgroundColor: 'rgba(15,23,42,0.6)', backdropFilter: 'blur(4px)' }}></div>
          <div className="modal fade show d-block" tabIndex="-1" style={{ zIndex: 1070 }}>
            <div className="modal-dialog modal-dialog-centered">
              <div className="modal-content border-0 shadow-lg" style={{ borderRadius: '16px' }}>
                <form onSubmit={handleDeclineInvoice}>
                  <div className="modal-header border-0 bg-danger text-white rounded-top-4 p-4">
                    <h5 className="modal-title fw-bold d-flex align-items-center gap-2 text-white" style={{ fontSize: '1.05rem' }}>
                      <XCircle size={20} /> Decline {isProforma ? 'Proposal / Proforma' : 'Invoice'}
                    </h5>
                    <button type="button" className="btn-close btn-close-white" onClick={() => setShowDeclineModal(false)}></button>
                  </div>
                  <div className="modal-body p-4">
                    <p className="text-muted mb-3" style={{ fontSize: '0.88rem' }}>
                      You are marking <strong>{invoice.invoice_number}</strong> as <span className="text-danger fw-bold">Declined</span>. Please specify the decline reason for tracking and records.
                    </p>

                    <div className="mb-3">
                      <label className="form-label fw-semibold text-dark" style={{ fontSize: '0.85rem' }}>Decline Reason <span className="text-danger">*</span></label>
                      <select
                        className="form-select rounded-3"
                        value={declineReason}
                        onChange={e => setDeclineReason(e.target.value)}
                        required
                      >
                        <option value="Pricing / Budget Constraints">Pricing / Budget Constraints</option>
                        <option value="Incorrect Items / Scope">Incorrect Items / Scope</option>
                        <option value="Terms & Conditions Disagreement">Terms & Conditions Disagreement</option>
                        <option value="Project Cancelled or Postponed">Project Cancelled or Postponed</option>
                        <option value="Competitor Chosen">Competitor Chosen</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>

                    <div className="mb-3">
                      <label className="form-label fw-semibold text-dark" style={{ fontSize: '0.85rem' }}>Additional Feedback / Notes (Optional)</label>
                      <textarea
                        className="form-control rounded-3"
                        rows="3"
                        placeholder="Enter details, customer comments, or negotiation notes..."
                        value={declineNotes}
                        onChange={e => setDeclineNotes(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="modal-footer border-0 p-4 pt-0">
                    <button type="button" className="btn btn-light fw-semibold rounded-pill px-4" onClick={() => setShowDeclineModal(false)}>Cancel</button>
                    <button type="submit" className="btn btn-danger fw-bold text-white rounded-pill px-4 d-flex align-items-center gap-2" disabled={declining}>
                      {declining ? <Loader2 size={16} className="spin" /> : <XCircle size={16} />}
                      Confirm Decline
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        </>,
        document.body
      )}
    </div>
  );
}
