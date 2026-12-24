import React, { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus, Search, Cpu, Signal, AlertTriangle, AlertCircle, Settings, List, Truck, RefreshCw, X, IndianRupee, ChevronDown, ChevronRight, ClipboardList, Edit2, LayoutGrid, Download, FileSpreadsheet, Check } from 'lucide-react';
import * as XLSX from 'xlsx';
import axios from 'axios';
import { useAuth } from '../App';
import { API_URL } from '../config';
import Select from '../components/AppSelect';
import { createPortal } from 'react-dom';
import { etaError, todayInputMin } from '../utils/validation';
import { PRODUCT_TYPE_OPTIONS } from '../utils/itemTypes';
import { showToast } from '../utils/alerts';
import useUnsavedChanges from '../hooks/useUnsavedChanges';
import SkeletonLoader from '../components/SkeletonLoader';

// ─── Create Project (Project Coordinator) helpers ───
const EMPTY_PROJECT_ITEM = { type: 'Device', device_id: null, kit_id: null, kit_parts: null, name: '', hsn_sac: '', quantity: 1, unit: 'Piece', unit_price: '', discount_type: 'percentage', discount_value: '', validity_period: '1 Year' };
const PRODUCT_UNITS = ['Piece', 'Meter', 'Set', 'Pair', 'Box', 'Pack', 'Kg', 'Litre'];
const ATTACHMENT_TYPES = ['attachment', 'accessory', 'wire', 'cable', 'battery', 'relay', 'fuse', 'connector', 'mounting_kit', 'antenna'];
const getProductType = (deviceType) => {
  const t = (deviceType || '').toLowerCase();
  if (t.includes('sim')) return 'SIM';
  return ATTACHMENT_TYPES.includes(t) ? 'Attachment' : 'Device';
};
const getProjectLineNet = (item) => {
  const gross = Number(item.quantity || 0) * Number(item.unit_price || 0);
  const disc = Number(item.discount_value || 0);
  return Math.max(0, gross - (item.discount_type === 'amount' ? disc : gross * Math.min(disc, 100) / 100));
};
// Create Project product types: the catalog types plus Kit / Package (a kit saves as one line with its items under it)
const PROJECT_TYPE_OPTIONS = [...PRODUCT_TYPE_OPTIONS, { subType: 'kit', type: 'Kit', label: 'Kit / Package' }];
const kitPartsLabel = (parts) => (parts || []).map(p => `${p.name}${p.quantity > 1 ? ` x${p.quantity}` : ''}`).join(' + ');
const formatINR = (value) => `₹${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
const selectMenuStyles = { menuPortal: base => ({ ...base, zIndex: 9999 }) };

export default function Devices() {
  const { checkPermission, user } = useAuth();
  const navigate = useNavigate();
  const isCoordinator = user?.role === 'Project Coordinator';

  const [showProjectModal, setShowProjectModal] = useState(false);
  // Assign Technician modal for an invoice's service lines
  const [serviceAssign, setServiceAssign] = useState(null);
  const [serviceForm, setServiceForm] = useState({ technician_id: '', priority: 'Medium', eta: '', remarks: '' });
  const [serviceError, setServiceError] = useState('');
  const [serviceSaving, setServiceSaving] = useState(false);
  const [technicians, setTechnicians] = useState([]);
  const [projectOptions, setProjectOptions] = useState({ customers: [], devices: [], kits: [] });
  const [projectCustomer, setProjectCustomer] = useState(null);
  const [projectItem, setProjectItem] = useState(EMPTY_PROJECT_ITEM);
  const [projectItems, setProjectItems] = useState([]);
  const [projectEta, setProjectEta] = useState('');
  const [projectGst, setProjectGst] = useState({ cgst: '', sgst: '' });
  const [projectError, setProjectError] = useState('');
  const [projectSaving, setProjectSaving] = useState(false);
  const [devices, setDevices] = useState([]);
  const [pendingAssignments, setPendingAssignments] = useState([]);
  const [metrics, setMetrics] = useState({ total: 0, active: 0, expiringSoon: 0, expired: 0 });
  const [loading, setLoading] = useState(true);
  const [pendingLoading, setPendingLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedTruck, setSelectedTruck] = useState(null);
  const [viewMode, setViewMode] = useState(() => sessionStorage.getItem('devicesViewMode') || 'list');
  const [expandedCustomers, setExpandedCustomers] = useState({});

  const [pendingSearchTerm, setPendingSearchTerm] = useState('');
  const [pendingFilterBy, setPendingFilterBy] = useState('All');
  const [pendingSortBy, setPendingSortBy] = useState('Priority');
  const [pendingViewMode, setPendingViewMode] = useState('grid');
  const [expandedPendingGroups, setExpandedPendingGroups] = useState({});

  const togglePendingGroup = (group) => {
    setExpandedPendingGroups(prev => ({
      ...prev,
      [group]: !prev[group]
    }));
  };

  const toggleCustomer = (customerName) => {
    setExpandedCustomers(prev => ({
      ...prev,
      [customerName]: !prev[customerName]
    }));
  };

  const handleViewModeChange = (mode) => {
    setViewMode(mode);
    sessionStorage.setItem('devicesViewMode', mode);
  };
  const [showBulkRenewModal, setShowBulkRenewModal] = useState(false);
  const [selectedBulkTruck, setSelectedBulkTruck] = useState(null);
  const [bulkRenewLoading, setBulkRenewLoading] = useState(false);
  const [bulkRenewError, setBulkRenewError] = useState('');
  const [bulkRenewData, setBulkRenewData] = useState({ duration: 12, duration_type: 'Month', price: '', renew_devices: true, renew_sims: false });

  // Export Modal State
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportSelectedCustomers, setExportSelectedCustomers] = useState([]);
  const [exportStatusFilter, setExportStatusFilter] = useState('All');
  const [exportDeviceTypeFilter, setExportDeviceTypeFilter] = useState('All');

  const [catalog, setCatalog] = useState([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [showAddDeviceModal, setShowAddDeviceModal] = useState(false);
  const [addDeviceError, setAddDeviceError] = useState('');
  const [newDeviceData, setNewDeviceData] = useState({ name: '', type: 'controller' });

  const DEFAULT_DEVICE_TYPES = useMemo(() => [
    'controller',
    'tracker',
    'sensor',
    'camera',
    'attachment',
    'accessory',
    'wire',
    'battery',
    'relay',
    'fuse',
    'connector',
    'mounting_kit',
    'antenna',
    'sim',
    'other'
  ], []);

  const normalizeCategory = (item) => {
    if (!item) return '';
    if (typeof item === 'string') return item.trim().toLowerCase();
    if (typeof item === 'object') return (item.name || item.type || item.value || '').trim().toLowerCase();
    return String(item).trim().toLowerCase();
  };

  const mergeDeviceTypes = (existing = [], newItems = []) => {
    const combined = [...existing, ...newItems]
      .map(normalizeCategory)
      .filter(Boolean);
    const unique = Array.from(new Set(combined));
    return unique.length > 0 ? unique : DEFAULT_DEVICE_TYPES;
  };

  const [deviceTypes, setDeviceTypes] = useState(DEFAULT_DEVICE_TYPES);
  const [showNewTypeInput, setShowNewTypeInput] = useState(false);
  const [customType, setCustomType] = useState('');
  const [addingType, setAddingType] = useState(false);

  const { guard: guardProjectModal } = useUnsavedChanges([projectCustomer, projectItem, projectItems, projectEta, projectGst], showProjectModal);
  const { guard: guardAddDeviceModal } = useUnsavedChanges([newDeviceData, customType], showAddDeviceModal);

  const fetchDeviceTypes = async () => {
    try {
      const token = localStorage.getItem('portal_token');
      const response = await axios.get(`${API_URL}/devices/device-types`, { headers: { Authorization: `Bearer ${token}` } });
      const data = response.data;
      const rawList = Array.isArray(data)
        ? data
        : (Array.isArray(data?.types) ? data.types : (Array.isArray(data?.data) ? data.data : []));

      const parsed = rawList.map(normalizeCategory).filter(Boolean);
      if (parsed.length > 0) {
        setDeviceTypes(prev => mergeDeviceTypes(prev, parsed));
      }
    } catch (err) {
      console.warn('Could not fetch device types from server, using catalog & defaults:', err);
    }
  };

  const handleAddNewType = async () => {
    const trimmed = customType.trim();
    if (!trimmed) return;
    const cleanType = normalizeCategory(trimmed);
    setAddingType(true);
    setAddDeviceError('');
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.post(`${API_URL}/devices/device-types`, { newType: cleanType }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const rawList = Array.isArray(res.data?.types)
        ? res.data.types
        : (Array.isArray(res.data?.data) ? res.data.data : []);
      const returnedTypes = rawList.map(normalizeCategory).filter(Boolean);
      setDeviceTypes(prev => mergeDeviceTypes(prev, [cleanType, ...returnedTypes]));
    } catch (err) {
      console.warn('Backend device-types endpoint error, adding locally:', err);
      // Fallback: keep category in local state so user workflow is uninterrupted
      setDeviceTypes(prev => mergeDeviceTypes(prev, [cleanType]));
    } finally {
      setNewDeviceData(prev => ({ ...prev, type: cleanType }));
      setShowNewTypeInput(false);
      setCustomType('');
      setAddingType(false);
    }
  };

  const fetchCatalog = async () => {
    setCatalogLoading(true);
    try {
      const token = localStorage.getItem('portal_token');
      const response = await axios.get(`${API_URL}/devices/catalog`, { headers: { Authorization: `Bearer ${token}` } });
      const catalogData = Array.isArray(response.data) ? response.data : (response.data?.catalog || []);
      setCatalog(catalogData);
      const catalogTypes = catalogData.map(c => normalizeCategory(c.type)).filter(Boolean);
      if (catalogTypes.length > 0) {
        setDeviceTypes(prev => mergeDeviceTypes(prev, catalogTypes));
      }
    } catch (err) {
      console.error(err);
    } finally {
      setCatalogLoading(false);
    }
  };

  const fetchPendingAssignments = async () => {
    try {
      setPendingLoading(true);
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/invoices/pending-assignments`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      // The backend already keeps only invoices with devices to assign or service work pending
      setPendingAssignments(res.data || []);
    } catch (err) {
      console.error('Failed to fetch pending assignments', err);
    } finally {
      setPendingLoading(false);
    }
  };

  const fetchDevices = async () => {
    try {
      setLoading(true);
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/devices`, {
        headers: { Authorization: `Bearer ${token}` },
        withCredentials: true
      });
      setDevices(res.data.devices || []);
      setMetrics(res.data.metrics || { total: 0, active: 0, expiringSoon: 0, expired: 0 });
      setError('');
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to fetch devices');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDevices();
    fetchPendingAssignments();
    fetchCatalog();
    fetchDeviceTypes();
  }, []);

  const filteredDevices = (devices || []).filter(d => {
    const matchesSearch = d.device_name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      d.imei_number?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      d.customer_name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      d.invoice_number?.toLowerCase().includes(searchTerm.toLowerCase());

    const matchesTruck = selectedTruck ? d.truck_number === selectedTruck.value : true;

    return matchesSearch && matchesTruck;
  });

  const processedPendingAssignments = useMemo(() => {
    let processed = (pendingAssignments || [])
      // Show invoices with devices left to assign or service work not yet completed,
      // AND a Project Coordinator assigned
      .filter(assignment => {
        const invStatus = String(assignment.status || '').toLowerCase();
        if (['declined', 'rejected', 'cancelled', 'converted'].includes(invStatus)) {
          return false;
        }
        const pending = Number(assignment.total_devices) - Number(assignment.assigned_devices);
        const servicePending = Boolean(assignment.service_items) && (assignment.coordinator_status || 'pending') === 'pending';
        const hasCoordinator = Boolean(assignment.assigned_coordinator_id || assignment.assigned_coordinator_name);
        return (pending > 0 || servicePending) && hasCoordinator;
      })
      .map(assignment => {
        const pendingCount = Math.max(0, Number(assignment.total_devices) - Number(assignment.assigned_devices));
        const servicePending = Boolean(assignment.service_items) && (assignment.coordinator_status || 'pending') === 'pending';
        const isUnassigned = !assignment.assigned_coordinator_name;

        const createdDate = new Date(assignment.created_at);
        const etaDate = assignment.estimated_completion_date ? new Date(assignment.estimated_completion_date) : null;
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        let daysRemaining = null;
        let daysOld = Math.floor((today - createdDate) / (1000 * 60 * 60 * 24));

        let priorityScore = 0;
        let category = 'Future';
        let urgencyBadge = { label: 'Low', color: 'secondary' };

        if (etaDate) {
          const etaStartOfDay = new Date(etaDate);
          etaStartOfDay.setHours(0, 0, 0, 0);
          daysRemaining = Math.ceil((etaStartOfDay - today) / (1000 * 60 * 60 * 24));

          if (daysRemaining < 0) {
            priorityScore += 150;
            category = 'Overdue';
            urgencyBadge = { label: 'Overdue', color: 'danger' };
          } else if (daysRemaining === 0) {
            priorityScore += 100;
            category = 'Today';
            urgencyBadge = { label: 'Critical', color: 'danger' };
          } else if (daysRemaining === 1) {
            priorityScore += 80;
            category = 'Tomorrow';
            urgencyBadge = { label: 'High', color: 'warning-emphasis' };
          } else if (daysRemaining <= 3) {
            priorityScore += 60;
            category = 'Next 3 Days';
            urgencyBadge = { label: 'Medium', color: 'warning' };
          } else {
            category = 'Future';
          }
        } else {
          category = 'Not Set';
        }

        if (isUnassigned) priorityScore += 30;
        if (pendingCount > 10) priorityScore += 20;
        if (daysOld > 3) priorityScore += 10;

        return {
          ...assignment,
          pendingCount,
          servicePending,
          isUnassigned,
          daysRemaining,
          daysOld,
          priorityScore,
          category,
          urgencyBadge
        };
      });

    // Count before search/filters, so the section stays visible when a filter matches nothing
    const totalCount = processed.length;

    // 1. Search Filter
    if (pendingSearchTerm) {
      const term = pendingSearchTerm.toLowerCase();
      processed = processed.filter(p =>
        p.invoice_number?.toLowerCase().includes(term) ||
        p.client_name?.toLowerCase().includes(term) ||
        p.company_name?.toLowerCase().includes(term)
      );
    }

    // 2. Quick Filters
    if (pendingFilterBy === 'Critical') processed = processed.filter(p => p.category === 'Overdue' || p.category === 'Today');
    if (pendingFilterBy === 'Today') processed = processed.filter(p => p.category === 'Today');
    if (pendingFilterBy === 'Tomorrow') processed = processed.filter(p => p.category === 'Tomorrow');
    if (pendingFilterBy === 'Unassigned') processed = processed.filter(p => p.isUnassigned);
    if (pendingFilterBy === 'High Device Count') processed = processed.filter(p => p.pendingCount > 10);
    // Note: Add 'My Assignments' logic if we have current user context, otherwise skip for now.

    // 3. Sorting
    processed.sort((a, b) => {
      if (pendingSortBy === 'Priority') return b.priorityScore - a.priorityScore;
      if (pendingSortBy === 'ETA') {
        if (!a.estimated_completion_date) return 1;
        if (!b.estimated_completion_date) return -1;
        return new Date(a.estimated_completion_date) - new Date(b.estimated_completion_date);
      }
      if (pendingSortBy === 'Added Date') return new Date(b.created_at) - new Date(a.created_at);
      if (pendingSortBy === 'Pending Devices') return b.pendingCount - a.pendingCount;
      return 0;
    });

    // 4. Grouping (Only for Priority sort, otherwise flat)
    if (pendingSortBy === 'Priority') {
      const groups = {
        '🔴 Overdue': processed.filter(p => p.category === 'Overdue'),
        '🔴 ETA Today': processed.filter(p => p.category === 'Today'),
        '🟠 ETA Tomorrow': processed.filter(p => p.category === 'Tomorrow'),
        '🟡 Next 3 Days': processed.filter(p => p.category === 'Next 3 Days'),
        '⚪ Future / Not Set': processed.filter(p => p.category === 'Future' || p.category === 'Not Set')
      };
      // Clean empty groups
      Object.keys(groups).forEach(key => {
        if (groups[key].length === 0) delete groups[key];
      });
      return { grouped: groups, isGrouped: true, list: processed, totalCount };
    }

    return { grouped: {}, isGrouped: false, list: processed, totalCount };
  }, [pendingAssignments, pendingSearchTerm, pendingFilterBy, pendingSortBy]);

  const truckOptions = Array.from(new Set(devices.map(d => d.truck_number).filter(Boolean)))
    .map(t => ({ value: t, label: t }));

  const trucksGrouped = filteredDevices.reduce((acc, d) => {
    if (!d.truck_id) return acc;
    if (!acc[d.truck_id]) {
      acc[d.truck_id] = {
        truck_id: d.truck_id,
        truck_number: d.truck_number,
        customer_name: d.customer_name,
        devices: []
      };
    }
    acc[d.truck_id].devices.push(d);
    return acc;
  }, {});

  const customerGroupedDevices = filteredDevices.reduce((acc, d) => {
    const customer = d.customer_name || 'Unassigned';
    if (!acc[customer]) {
      acc[customer] = {
        customer_name: customer,
        devices: [],
        total: 0,
        active: 0,
        declined: 0,
        expiringSoon: 0,
        expired: 0,
        sims: 0
      };
    }
    acc[customer].devices.push(d);
    acc[customer].total += 1;
    if (d.sim_number) acc[customer].sims += 1;
    if (d.status === 'Active') acc[customer].active += 1;
    else if (d.status === 'Declined') acc[customer].declined += 1;
    else if (d.status === 'Expiring Soon') acc[customer].expiringSoon += 1;
    else if (d.status === 'Expired') acc[customer].expired += 1;
    return acc;
  }, {});

  const handleExportDevices = (deviceList, titlePrefix = 'Assigned_Devices') => {
    if (!deviceList || deviceList.length === 0) return;

    const formattedData = deviceList.map((d, index) => {
      const expiryDate = d.expiry_date || d.expires_at;
      const expiryDays = expiryDate ? Math.ceil((new Date(expiryDate) - new Date()) / (1000 * 60 * 60 * 24)) : '—';
      const installedDate = d.installed_at || d.purchase_at;

      return {
        'S.No': index + 1,
        'Customer Name': d.customer_name || 'Unassigned',
        'Device Name': d.device_name || '—',
        'Device Type': d.device_type_name || '—',
        'IMEI / Serial Number': d.imei_number || '—',
        'Assigned Truck Number': d.truck_number || 'Unassigned',
        'SIM Card Number': d.sim_number || '—',
        'SIM Provider': d.sim_provider || d.sim_provider_name || '—',
        'SIM Source': d.sim_bought_from || d.sim_source_name || '—',
        'SIM Expiry Date': d.sim_expiry_date ? new Date(d.sim_expiry_date).toLocaleDateString('en-IN') : '—',
        'Subscription Expiry Date': expiryDate ? new Date(expiryDate).toLocaleDateString('en-IN') : '—',
        'Days Remaining': typeof expiryDays === 'number' ? `${expiryDays} days` : '—',
        'Subscription Status': d.status || 'Active',
        'Installation / Purchase Date': installedDate ? new Date(installedDate).toLocaleDateString('en-IN') : '—',
        'Invoice Reference': d.invoice_number || (d.portal_invoice_id ? `Inv #${d.portal_invoice_id.slice(0, 8)}` : '—')
      };
    });

    const ws = XLSX.utils.json_to_sheet(formattedData);

    ws['!cols'] = [
      { wch: 6 },
      { wch: 32 },
      { wch: 24 },
      { wch: 16 },
      { wch: 22 },
      { wch: 20 },
      { wch: 18 },
      { wch: 16 },
      { wch: 16 },
      { wch: 18 },
      { wch: 24 },
      { wch: 16 },
      { wch: 18 },
      { wch: 24 },
      { wch: 22 }
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Assigned Devices');

    const dateStr = new Date().toISOString().split('T')[0];
    const safeTitle = titlePrefix.replace(/[^a-zA-Z0-9_-]/g, '_');
    XLSX.writeFile(wb, `Hexigo_${safeTitle}_${dateStr}.xlsx`);
  };

  const handleExportPendingAssignments = (assignmentsList) => {
    if (!assignmentsList || assignmentsList.length === 0) return;

    const formattedData = assignmentsList.map((a, index) => ({
      'S.No': index + 1,
      'Invoice Number': a.invoice_number || '—',
      'Customer / Client Name': a.company_name || a.client_name || '—',
      'Assigned Coordinator': a.assigned_coordinator_name || 'Unassigned',
      'Pending Devices to Assign': a.pendingCount || 0,
      'Total Devices Invoiced': a.total_devices || 0,
      'Already Assigned': a.assigned_devices || 0,
      'Urgency Status': a.urgencyBadge?.label || 'Normal',
      'Order Date': a.created_at ? new Date(a.created_at).toLocaleDateString('en-IN') : '—',
      'ETA Date': a.estimated_completion_date ? new Date(a.estimated_completion_date).toLocaleDateString('en-IN') : 'Not Set'
    }));

    const ws = XLSX.utils.json_to_sheet(formattedData);
    ws['!cols'] = [
      { wch: 6 },
      { wch: 18 },
      { wch: 32 },
      { wch: 24 },
      { wch: 22 },
      { wch: 22 },
      { wch: 18 },
      { wch: 16 },
      { wch: 16 },
      { wch: 16 }
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Pending Assignments');
    const dateStr = new Date().toISOString().split('T')[0];
    XLSX.writeFile(wb, `Hexigo_Pending_Assignments_${dateStr}.xlsx`);
  };

  const openExportModal = () => {
    const allCustomers = Object.keys(customerGroupedDevices);
    setExportSelectedCustomers(allCustomers);
    setExportStatusFilter('All');
    setExportDeviceTypeFilter('All');
    setShowExportModal(true);
  };

  const toggleExportCustomer = (customerName) => {
    setExportSelectedCustomers(prev =>
      prev.includes(customerName)
        ? prev.filter(c => c !== customerName)
        : [...prev, customerName]
    );
  };

  const handleSelectAllCustomers = (e) => {
    if (e.target.checked) {
      setExportSelectedCustomers(Object.keys(customerGroupedDevices));
    } else {
      setExportSelectedCustomers([]);
    }
  };

  const devicesToExport = useMemo(() => {
    return (devices || []).filter(d => {
      const customer = d.customer_name || 'Unassigned';
      const matchesCustomer = exportSelectedCustomers.includes(customer);

      let matchesStatus = true;
      if (exportStatusFilter === 'Active') matchesStatus = d.status === 'Active';
      else if (exportStatusFilter === 'Expiring Soon') matchesStatus = d.status === 'Expiring Soon';
      else if (exportStatusFilter === 'Expired') matchesStatus = d.status === 'Expired';

      let matchesType = true;
      if (exportDeviceTypeFilter !== 'All') {
        matchesType = d.device_name === exportDeviceTypeFilter || d.device_type_name === exportDeviceTypeFilter;
      }

      return matchesCustomer && matchesStatus && matchesType;
    });
  }, [devices, exportSelectedCustomers, exportStatusFilter, exportDeviceTypeFilter]);

  const handleBulkRenew = async (e) => {
    e.preventDefault();
    setBulkRenewLoading(true);
    setBulkRenewError('');
    try {
      const token = localStorage.getItem('portal_token');
      await axios.post(`${API_URL}/devices/bulk-renew/truck/${selectedBulkTruck.truck_id}`, bulkRenewData, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setShowBulkRenewModal(false);
      fetchDevices();
    } catch (err) {
      setBulkRenewError(err.response?.data?.message || 'Failed to bulk renew');
    } finally {
      setBulkRenewLoading(false);
    }
  };

  const handleAddDeviceType = async (e) => {
    e.preventDefault();
    setAddDeviceError('');
    try {
      const token = localStorage.getItem('portal_token');
      await axios.post(`${API_URL}/devices/catalog`, newDeviceData, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setShowAddDeviceModal(false);
      setShowNewTypeInput(false);
      setCustomType('');
      setNewDeviceData({ name: '', type: deviceTypes[0] || 'controller' });
      fetchCatalog();
    } catch (err) {
      setAddDeviceError(err.response?.data?.message || 'Failed to add device type');
    }
  };

  const getStatusBadge = (status) => {
    switch (status) {
      case 'Active': return <span className="badge bg-success text-white px-2 py-1">Active</span>;
      case 'Declined': return <span className="badge bg-danger text-white px-2 py-1">Declined</span>;
      case 'Cancelled': return <span className="badge bg-secondary text-white px-2 py-1">Cancelled</span>;
      case 'Expiring Soon': return <span className="badge bg-warning text-dark px-2 py-1">Expiring Soon</span>;
      case 'Expired': return <span className="badge bg-danger text-white px-2 py-1">Expired</span>;
      default: return <span className="badge bg-secondary text-white px-2 py-1">{status}</span>;
    }
  };

  // Customers (with their active-invoice flag) and the inventory catalog are loaded once and reused
  const openProjectModal = async () => {
    setShowProjectModal(true);
    if (projectOptions.customers.length > 0) return;
    try {
      const headers = { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } };
      const [customersRes, itemOptionsRes] = await Promise.all([
        axios.get(`${API_URL}/invoices/coordinator-project/customers`, headers),
        axios.get(`${API_URL}/invoices/item-options`, headers)
      ]);
      setProjectOptions({ customers: customersRes.data || [], devices: itemOptionsRes.data?.devices || [], kits: itemOptionsRes.data?.kits || [] });
    } catch (err) {
      setProjectError(err.response?.data?.message || 'Failed to load customers and devices');
    }
  };

  const closeProjectModal = () => {
    setShowProjectModal(false);
    setProjectCustomer(null);
    setProjectItem(EMPTY_PROJECT_ITEM);
    setProjectItems([]);
    setProjectEta('');
    setProjectGst({ cgst: '', sgst: '' });
    setProjectError('');
  };

  const handleAddProjectItem = () => {
    const quantity = Number(projectItem.quantity);
    if (projectItem.type === 'Kit' ? !projectItem.kit_id : !projectItem.device_id) {
      return setProjectError(projectItem.type === 'Kit' ? 'Select a kit' : 'Select an item from the inventory catalog');
    }
    if (!Number.isInteger(quantity) || quantity <= 0) return setProjectError('Quantity must be a whole number greater than 0');
    if (Number(projectItem.unit_price || 0) < 0 || Number(projectItem.discount_value || 0) < 0) return setProjectError('Rate and discount cannot be negative');
    const item = { ...projectItem, quantity };
    delete item.device; // catalog row is only needed for the picker
    setProjectItems(prev => [...prev, item]);
    setProjectItem(EMPTY_PROJECT_ITEM);
    setProjectError('');
  };

  const handleCreateProject = async (e) => {
    e.preventDefault();
    if (!projectCustomer) return setProjectError('Select a customer');
    if (projectItems.length === 0) return setProjectError('Add at least one device');
    if (!projectEta) return setProjectError('Select the estimated date and time');
    const dateError = etaError(projectEta);
    if (dateError) return setProjectError(dateError);
    if ([projectGst.cgst, projectGst.sgst].some(v => v !== '' && !(Number(v) >= 0 && Number(v) <= 100))) {
      return setProjectError('CGST and SGST must be between 0 and 100');
    }
    setProjectSaving(true);
    setProjectError('');
    try {
      await axios.post(`${API_URL}/invoices/coordinator-project`, {
        customer_id: projectCustomer.value, eta: projectEta, items: projectItems,
        cgst_percentage: Number(projectGst.cgst || 0), sgst_percentage: Number(projectGst.sgst || 0)
      }, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
      });
      closeProjectModal();
      fetchPendingAssignments();
    } catch (err) {
      setProjectError(err.response?.data?.message || 'Failed to create project');
    } finally {
      setProjectSaving(false);
    }
  };

  // Service lines carry no devices: the coordinator assigns a technician, which creates a
  // service project (Installation Projects / Technician Board). Approving it completes the service.
  const openServiceAssign = async (assignment) => {
    setServiceAssign(assignment);
    setServiceForm({ technician_id: '', priority: 'Medium', eta: '', remarks: '' });
    setServiceError('');
    if (technicians.length === 0) {
      try {
        const res = await axios.get(`${API_URL}/auth/users/assignable`, {
          headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
        });
        setTechnicians((res.data || []).filter(u => u.role === 'Technician'));
      } catch (err) {
        setServiceError(err.response?.data?.message || 'Failed to load technicians');
      }
    }
  };

  const handleServiceAssign = async (e) => {
    e.preventDefault();
    if (!serviceForm.technician_id) {
      setServiceError('Please select a technician');
      return;
    }
    if (!serviceForm.eta) {
      setServiceError('Please select the expected date & time');
      return;
    }
    const dateError = etaError(serviceForm.eta);
    if (dateError) {
      setServiceError(dateError);
      return;
    }
    setServiceSaving(true);
    setServiceError('');
    try {
      // Same ETA format as the device assignment flow: browser local time → UTC 'YYYY-MM-DD HH:MM:SS'
      const payload = { ...serviceForm, eta: new Date(serviceForm.eta).toISOString().slice(0, 19).replace('T', ' ') };
      await axios.post(`${API_URL}/invoices/${serviceAssign.id}/service-project`, payload, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
      });
      showToast('Technician assigned', `${serviceAssign.invoice_number} is now in Installation Projects`, 'success');
      setServiceAssign(null);
      fetchPendingAssignments();
    } catch (err) {
      setServiceError(err.response?.data?.message || 'Failed to assign technician');
    } finally {
      setServiceSaving(false);
    }
  };

  const assignDevicesLink = (assignment) =>
    `/devices/new?invoice=${assignment.invoice_number}&invoiceId=${assignment.id}&customerId=${assignment.customer_id}&customerName=${encodeURIComponent(assignment.company_name || assignment.client_name)}`;

  const renderPendingCard = (assignment) => (
    <div key={assignment.id} className="col-12 col-sm-6 col-lg-4 col-xl-3">
      <div className={`card border-0 shadow-sm rounded-3 h-100 hover-lift modal-content-premium d-flex flex-column ${assignment.category === 'Overdue' ? 'border-danger' : ''}`} style={{ border: assignment.category === 'Overdue' ? '2px solid #dc3545' : '1px solid #e9ecef' }}>
        <div className="card-header bg-white border-bottom p-2.5 px-3 d-flex justify-content-between align-items-center rounded-top-3">
          <div>
            <span className={`badge bg-${assignment.urgencyBadge.color} text-white px-2 py-0.5 rounded-pill fw-bold`} style={{ fontSize: '0.7rem' }}>
              {assignment.urgencyBadge.label}
            </span>
            <div className="fw-bold text-dark fs-6 mt-1">
              {assignment.invoice_number}
            </div>
          </div>
          <div className="text-end">
            <span className="text-muted text-uppercase fw-semibold d-block" style={{ fontSize: '0.65rem' }}>Needed</span>
            <span className="badge bg-primary text-white fw-black fs-6 px-2 py-0.5 rounded-pill">{assignment.pendingCount > 0 ? assignment.pendingCount : Number(assignment.service_devices) || 0}</span>
          </div>
        </div>
        <div className="card-body p-2.5 bg-light d-flex flex-column gap-2">
          <div className="fw-semibold text-dark text-truncate" style={{ fontSize: '0.85rem' }} title={assignment.company_name || assignment.client_name}>
            {assignment.company_name || assignment.client_name}
          </div>

          {assignment.servicePending && (
            <div className="p-1.5 px-2 bg-white rounded-2 border border-light" style={{ fontSize: '0.75rem' }}>
              <span className="text-muted fw-medium">Service: </span>
              <span className="fw-semibold text-dark">{assignment.service_items}</span>
            </div>
          )}

          <div className="d-flex justify-content-between align-items-center p-1.5 px-2 bg-white rounded-2 border border-light">
            <span className="text-muted fw-medium" style={{ fontSize: '0.75rem' }}>Coord:</span>
            {assignment.isUnassigned ? (
              <span className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle rounded-pill px-2 py-0.5" style={{ fontSize: '0.7rem' }}>Unassigned</span>
            ) : (
              <span className="fw-bold text-dark" style={{ fontSize: '0.8rem' }}>{assignment.assigned_coordinator_name}</span>
            )}
          </div>

          <div className="d-flex justify-content-between align-items-center text-muted" style={{ fontSize: '0.75rem' }}>
            <span>Order: <strong className="text-dark">{new Date(assignment.created_at).toLocaleDateString()}</strong></span>
            <span>ETA: <strong className={assignment.daysRemaining !== null && assignment.daysRemaining < 0 ? 'text-danger' : 'text-dark'}>
              {assignment.estimated_completion_date ? new Date(assignment.estimated_completion_date).toLocaleDateString() : 'Not Set'}
            </strong></span>
          </div>
        </div>
        <div className="card-footer bg-white border-top p-2 text-center mt-auto rounded-bottom-3 d-flex flex-column gap-1">
          {assignment.pendingCount > 0 && (
            <Link to={assignDevicesLink(assignment)} className={`btn ${assignment.category === 'Overdue' ? 'btn-danger' : 'btn-primary'} btn-sm w-100 rounded-2 fw-bold d-flex align-items-center justify-content-center gap-1 py-1`}>
              <Plus size={14} /> Assign Devices
            </Link>
          )}
          {assignment.servicePending && (
            <button type="button" onClick={() => openServiceAssign(assignment)} className="btn btn-outline-primary btn-sm w-100 rounded-2 fw-bold d-flex align-items-center justify-content-center gap-1 py-1">
              <Plus size={14} /> Assign Technician
            </button>
          )}
        </div>
      </div>
    </div>
  );

  const renderPendingTable = (assignments) => (
    <div className="table-responsive rounded-3 border bg-white shadow-sm">
      <table className="table table-hover align-middle mb-0" style={{ fontSize: '0.85rem' }}>
        <thead className="table-light">
          <tr>
            <th style={{ width: '120px' }}>Status</th>
            <th>Invoice #</th>
            <th>Customer / Client</th>
            <th>Coordinator</th>
            <th className="text-center">Devices Needed</th>
            <th>Order Date</th>
            <th>ETA</th>
            <th className="text-end" style={{ width: '140px' }}>Action</th>
          </tr>
        </thead>
        <tbody>
          {assignments.map(assignment => (
            <tr key={assignment.id} className={assignment.category === 'Overdue' ? 'table-danger-subtle' : ''}>
              <td>
                <span className={`badge bg-${assignment.urgencyBadge.color} text-white px-2 py-0.5 rounded-pill fw-bold`} style={{ fontSize: '0.7rem' }}>
                  {assignment.urgencyBadge.label}
                </span>
              </td>
              <td className="fw-bold text-dark">{assignment.invoice_number}</td>
              <td className="fw-semibold text-dark">
                {assignment.company_name || assignment.client_name}
                {assignment.servicePending && (
                  <div className="text-muted fw-normal" style={{ fontSize: '0.75rem' }}>Service: {assignment.service_items}</div>
                )}
              </td>
              <td>
                {assignment.isUnassigned ? (
                  <span className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle rounded-pill px-2 py-0.5" style={{ fontSize: '0.75rem' }}>Unassigned</span>
                ) : (
                  <span className="fw-bold text-dark">{assignment.assigned_coordinator_name}</span>
                )}
              </td>
              <td className="text-center">
                <span className="badge bg-primary text-white fw-bold px-2.5 py-1 fs-6 rounded-pill">{assignment.pendingCount > 0 ? assignment.pendingCount : Number(assignment.service_devices) || 0}</span>
              </td>
              <td>{new Date(assignment.created_at).toLocaleDateString()}</td>
              <td>
                <div>{assignment.estimated_completion_date ? new Date(assignment.estimated_completion_date).toLocaleDateString() : <span className="text-muted fst-italic">Not Set</span>}</div>
                {assignment.daysRemaining !== null && (
                  <small className={`fw-bold text-${assignment.urgencyBadge.color} d-block`} style={{ fontSize: '0.7rem' }}>
                    {assignment.daysRemaining < 0 ? `${Math.abs(assignment.daysRemaining)}d Overdue` : (assignment.daysRemaining === 0 ? 'Due Today' : `${assignment.daysRemaining}d Left`)}
                  </small>
                )}
              </td>
              <td className="text-end">
                <div className="d-flex flex-column align-items-end gap-1">
                  {assignment.pendingCount > 0 && (
                    <Link to={assignDevicesLink(assignment)} className={`btn ${assignment.category === 'Overdue' ? 'btn-danger' : 'btn-primary'} btn-sm rounded-pill px-3 py-1 fw-bold`}>
                      <Plus size={14} className="me-1" /> Assign
                    </Link>
                  )}
                  {assignment.servicePending && (
                    <button type="button" onClick={() => openServiceAssign(assignment)} className="btn btn-outline-primary btn-sm rounded-pill px-3 py-1 fw-bold">
                      <Plus size={14} className="me-1" /> Technician
                    </button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  if (loading) {
    return (
      <SkeletonLoader type="page" cards={4} rows={6} cols={6} />
    );
  }

  return (
    <div className="container-fluid py-4">
      <div className="device-page-header d-flex flex-wrap gap-2 justify-content-between align-items-center mb-4">
        <div>
          <h2 className="fw-extrabold" style={{ letterSpacing: '-0.8px' }}>Device Assignments</h2>
          <p className="text-muted" style={{ fontSize: '0.9rem' }}>Manage device assignments for trucks, SIM cards, and subscription renewals.</p>
        </div>
        <div className="d-flex gap-2">
          {isCoordinator && (
            <button type="button" className="btn btn-primary rounded-pill px-3 fw-bold d-flex align-items-center gap-1 shadow-sm text-nowrap" onClick={openProjectModal}>
              <Plus size={16} /> Create Project
            </button>
          )}
        </div>
      </div>

      {error && <div className="alert alert-danger border-0 rounded-3 p-3 mb-4">{error}</div>}

      <div className="device-metrics row mb-3 g-2">
        <div className="col-6 col-md-3">
          <div className="glass-card p-2.5 px-3 h-100 rounded-3 border d-flex flex-column justify-content-center hover-lift bg-white" style={{ minHeight: '65px', marginBottom: 0 }}>
            <div className="d-flex justify-content-between align-items-center mb-1">
              <span className="text-muted fw-bold" style={{ fontSize: '0.8rem' }}>Total Devices</span>
              <Cpu className="text-primary" size={16} />
            </div>
            <h4 className="fw-extrabold text-dark mb-0">{metrics.total}</h4>
          </div>
        </div>
        <div className="col-6 col-md-3">
          <div className="glass-card p-2.5 px-3 h-100 rounded-3 border border-success-subtle bg-success-subtle d-flex flex-column justify-content-center hover-lift" style={{ minHeight: '65px', marginBottom: 0 }}>
            <div className="d-flex justify-content-between align-items-center mb-1">
              <span className="text-success fw-bold" style={{ fontSize: '0.8rem' }}>Active</span>
              <Signal className="text-success" size={16} />
            </div>
            <h4 className="fw-extrabold text-success mb-0">{metrics.active}</h4>
          </div>
        </div>
        <div className="col-6 col-md-3">
          <div className="glass-card p-2.5 px-3 h-100 rounded-3 border border-warning-subtle bg-warning-subtle d-flex flex-column justify-content-center hover-lift" style={{ minHeight: '65px', marginBottom: 0 }}>
            <div className="d-flex justify-content-between align-items-center mb-1">
              <span className="text-warning-emphasis fw-bold" style={{ fontSize: '0.8rem' }}>Expiring Soon</span>
              <AlertTriangle className="text-warning-emphasis" size={16} />
            </div>
            <h4 className="fw-extrabold text-warning-emphasis mb-0">{metrics.expiringSoon}</h4>
          </div>
        </div>
        <div className="col-6 col-md-3">
          <div className="glass-card p-2.5 px-3 h-100 rounded-3 border border-danger-subtle bg-danger-subtle d-flex flex-column justify-content-center hover-lift" style={{ minHeight: '65px', marginBottom: 0 }}>
            <div className="d-flex justify-content-between align-items-center mb-1">
              <span className="text-danger fw-bold" style={{ fontSize: '0.8rem' }}>Expired</span>
              <AlertCircle className="text-danger" size={16} />
            </div>
            <h4 className="fw-extrabold text-danger mb-0">{metrics.expired}</h4>
          </div>
        </div>
      </div>

      {/* Pending Assignments Section */}
      {processedPendingAssignments.totalCount > 0 && (
        <div className="mb-4 glass-card p-3 rounded-4 shadow-sm border border-primary-subtle" style={{ backgroundColor: 'var(--surface-subtle, #f8f9fa)' }}>
          <div className="d-flex flex-wrap gap-2 justify-content-between align-items-center mb-3">
            <div className="d-flex align-items-center gap-2">
              <ClipboardList className="text-primary" size={20} />
              <h5 className="fw-extrabold mb-0 text-dark">Pending Assignments</h5>
              <span className="badge bg-primary rounded-pill px-2.5 py-0.5 fs-7 shadow-sm">{processedPendingAssignments.list.length}</span>
            </div>

            {/* Pending Toolbar */}
            <div className="pending-toolbar d-flex flex-wrap gap-2 align-items-center ms-auto justify-content-end">
              {/* Grid / Table Toggle */}
              <div className="btn-group bg-white p-1 rounded-3 border shadow-sm" role="group">
                <button
                  type="button"
                  className={`btn btn-sm py-1 px-2.5 border-0 d-flex align-items-center gap-1.5 ${pendingViewMode === 'grid' ? 'btn-primary text-white shadow-sm fw-bold' : 'text-secondary'}`}
                  onClick={() => setPendingViewMode('grid')}
                  title="Compact Grid View"
                  style={{ borderRadius: '6px', fontSize: '0.8rem' }}
                >
                  <LayoutGrid size={14} /> Grid
                </button>
                <button
                  type="button"
                  className={`btn btn-sm py-1 px-2.5 border-0 d-flex align-items-center gap-1.5 ${pendingViewMode === 'list' ? 'btn-primary text-white shadow-sm fw-bold' : 'text-secondary'}`}
                  onClick={() => setPendingViewMode('list')}
                  title="Dense Table View"
                  style={{ borderRadius: '6px', fontSize: '0.8rem' }}
                >
                  <List size={14} /> Table
                </button>
              </div>

              <div className="input-group shadow-sm" style={{ maxWidth: '220px' }}>
                <span className="input-group-text bg-white border-end-0 rounded-start-3 py-1"><Search size={14} className="text-muted" /></span>
                <input
                  type="text"
                  className="form-control border-start-0 ps-0 bg-white rounded-end-3 py-1 text-sm"
                  placeholder="Search Invoice..."
                  value={pendingSearchTerm}
                  onChange={(e) => setPendingSearchTerm(e.target.value)}
                  style={{ boxShadow: 'none', fontSize: '0.85rem' }}
                />
              </div>

              <div className="pending-toolbar-filters d-flex gap-2">
                <select
                  className="form-select form-select-sm fw-semibold shadow-sm border-0"
                  value={pendingFilterBy}
                  onChange={(e) => setPendingFilterBy(e.target.value)}
                  style={{ minWidth: '130px', borderRadius: '8px', cursor: 'pointer', fontSize: '0.85rem' }}
                >
                  <option value="All">All Statuses</option>
                  <option value="Critical">Critical & Overdue</option>
                  <option value="Today">Due Today</option>
                  <option value="Tomorrow">Due Tomorrow</option>
                  <option value="Unassigned">Unassigned</option>
                  <option value="High Device Count">Large Orders (10+)</option>
                </select>

                <select
                  className="form-select form-select-sm fw-semibold shadow-sm border-0"
                  value={pendingSortBy}
                  onChange={(e) => setPendingSortBy(e.target.value)}
                  style={{ minWidth: '130px', borderRadius: '8px', cursor: 'pointer', fontSize: '0.85rem' }}
                >
                  <option value="Priority">Sort: Priority</option>
                  <option value="ETA">Sort: ETA</option>
                  <option value="Added Date">Sort: Added Date</option>
                  <option value="Pending Devices">Sort: Device Count</option>
                </select>

                <button
                  className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1.5 fw-bold shadow-sm text-nowrap"
                  onClick={() => handleExportPendingAssignments(processedPendingAssignments.list)}
                  style={{ borderRadius: '8px', fontSize: '0.85rem' }}
                  title="Export pending assignments to Excel"
                >
                  <Download size={14} /> Export Pending
                </button>
              </div>
            </div>
          </div>

          {/* Render Groups or Flat List */}
          {processedPendingAssignments.isGrouped ? (
            Object.entries(processedPendingAssignments.grouped).map(([groupName, groupAssignments]) => {
              const isExpanded = Boolean(expandedPendingGroups[groupName]);
              return (
                <div key={groupName} className="mb-3 glass-card p-2.5 px-3 rounded-3 border bg-white shadow-sm">
                  <div
                    className="d-flex align-items-center justify-content-between"
                    onClick={() => togglePendingGroup(groupName)}
                    style={{ cursor: 'pointer' }}
                  >
                    <h6 className="fw-bold mb-0 d-flex align-items-center gap-2 text-dark" style={{ fontSize: '0.95rem' }}>
                      {groupName} <span className="badge bg-light text-secondary border shadow-sm rounded-pill px-2" style={{ fontSize: '0.75rem' }}>{groupAssignments.length}</span>
                    </h6>
                    {isExpanded ? <ChevronDown size={18} className="text-muted" /> : <ChevronRight size={18} className="text-muted" />}
                  </div>
                  {isExpanded && (
                    <div className="mt-2 border-top pt-2">
                      {pendingViewMode === 'list' ? (
                        renderPendingTable(groupAssignments)
                      ) : (
                        <div className="row g-2.5">
                          {groupAssignments.map(assignment => renderPendingCard(assignment))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          ) : processedPendingAssignments.list.length === 0 ? null : (
            pendingViewMode === 'list' ? (
              renderPendingTable(processedPendingAssignments.list)
            ) : (
              <div className="row g-2.5">
                {processedPendingAssignments.list.map(assignment => renderPendingCard(assignment))}
              </div>
            )
          )}

          {processedPendingAssignments.list.length === 0 && (
            <div className="text-center py-4 text-muted glass-card border rounded-3 bg-white">
              <ClipboardList size={28} className="mb-2 text-secondary" />
              <h6 className="mb-0">No pending assignments match your filters.</h6>
            </div>
          )}
        </div>
      )}

      {/* Unified Sticky Toolbar */}
      <div className="device-toolbar position-sticky bg-white shadow-sm rounded-4 border p-3 d-flex flex-wrap gap-3 align-items-center mb-4" style={{ top: '15px', zIndex: 1020 }}>
        <h5 className="fw-bold mb-0 d-flex align-items-center gap-2 text-dark">
          <Cpu size={20} className="text-primary" />
          Assigned Devices
        </h5>
        <div className="stack-toolbar d-flex gap-3 align-items-center flex-wrap ms-auto justify-content-end">
          <div className="view-toggle d-flex bg-light border p-1 rounded-3">
            <button
              className={`btn btn-sm border-0 d-flex align-items-center justify-content-center gap-2 ${viewMode === 'list' ? 'bg-white shadow-sm text-primary fw-bold' : 'text-muted'}`}
              onClick={() => handleViewModeChange('list')}
              style={{ width: '90px', borderRadius: '6px' }}
            >
              <List size={16} /> Grid
            </button>
            <button
              className={`btn btn-sm border-0 d-flex align-items-center justify-content-center gap-2 ${viewMode === 'truck' ? 'bg-white shadow-sm text-primary fw-bold' : 'text-muted'}`}
              onClick={() => handleViewModeChange('truck')}
              style={{ width: '100px', borderRadius: '6px' }}
            >
              <Truck size={16} /> Trucks
            </button>
            <button
              className={`btn btn-sm border-0 d-flex align-items-center justify-content-center gap-2 ${viewMode === 'catalog' ? 'bg-white shadow-sm text-primary fw-bold' : 'text-muted'}`}
              onClick={() => handleViewModeChange('catalog')}
              style={{ width: '100px', borderRadius: '6px' }}
            >
              <Settings size={16} /> Catalog
            </button>
          </div>
          {viewMode !== 'catalog' && (
            <>
              <div style={{ minWidth: '180px' }}>
                <Select
                  options={truckOptions}
                  value={selectedTruck}
                  onChange={setSelectedTruck}
                  placeholder="Filter Truck..."
                  isClearable
                  styles={{
                    control: (base) => ({
                      ...base,
                      background: 'var(--bg-primary)',
                      borderColor: 'var(--border-color)',
                      minHeight: '38px',
                      borderRadius: '10px',
                      boxShadow: 'none'
                    }),
                    menu: (base) => ({
                      ...base,
                      zIndex: 1050,
                      borderRadius: '10px'
                    })
                  }}
                />
              </div>
              <div className="input-group" style={{ maxWidth: '250px' }}>
                <span className="input-group-text bg-light border-end-0 rounded-start-3"><Search size={16} className="text-muted" /></span>
                <input
                  type="text"
                  className="form-control border-start-0 ps-0 bg-light rounded-end-3"
                  placeholder="Search IMEI, Name, Invoice..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  style={{ boxShadow: 'none' }}
                />
              </div>

              <button
                className="btn btn-primary d-flex align-items-center gap-2 rounded-3 px-3 shadow-sm fw-bold"
                onClick={openExportModal}
                title="Select customers and export device details to Excel"
              >
                <Download size={16} />
                <span>Export Excel</span>
              </button>
            </>
          )}
        </div>
      </div>

      <div className="mb-4">
        {viewMode === 'list' ? (
          <div className="d-flex flex-column gap-3">
            {loading ? (
              <SkeletonLoader type="list" count={4} />
            ) : Object.values(customerGroupedDevices).length === 0 ? (
              <div className="text-center py-5 text-muted glass-card rounded-4 border">No devices found.</div>
            ) : (
              Object.values(customerGroupedDevices).map((group, gIndex) => (
                <div key={`customer-${gIndex}`} className="card border-0 shadow-sm rounded-4 modal-content-premium">
                  <div className="device-group-header card-header bg-white hover-bg-light border-bottom p-3 d-flex flex-wrap gap-3 justify-content-between align-items-center rounded-top-4" style={{ cursor: 'pointer', transition: 'background-color 0.2s' }} onClick={() => toggleCustomer(group.customer_name)}>
                    <div className="d-flex align-items-center gap-3" style={{ minWidth: 0, flex: '1 1 auto' }}>
                      <div className="d-flex align-items-center justify-content-center bg-light border rounded-circle shadow-sm flex-shrink-0" style={{ width: '36px', height: '36px' }}>
                        {expandedCustomers[group.customer_name] ? <ChevronDown size={18} className="text-primary" /> : <ChevronRight size={18} className="text-muted" />}
                      </div>
                      <span className="fw-bold fs-5 text-dark text-break" style={{ minWidth: 0 }}>{group.customer_name}</span>
                      <span className="badge bg-secondary-subtle text-secondary border border-secondary-subtle rounded-pill px-2 py-1 flex-shrink-0">{group.total} Devices</span>
                      {group.sims > 0 && <span className="badge bg-secondary-subtle text-secondary border border-secondary-subtle rounded-pill px-2 py-1 flex-shrink-0">{group.sims} {group.sims === 1 ? 'SIM' : 'SIMs'}</span>}
                    </div>
                    <div className="d-flex gap-2 flex-wrap">
                      {group.active > 0 && <span className="badge bg-success-subtle text-success border border-success-subtle px-2 py-1 rounded-pill">Active: {group.active}</span>}
                      {group.declined > 0 && <span className="badge bg-danger-subtle text-danger border border-danger-subtle px-2 py-1 rounded-pill">Declined: {group.declined}</span>}
                      {group.expiringSoon > 0 && <span className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle px-2 py-1 rounded-pill">Expiring: {group.expiringSoon}</span>}
                      {group.expired > 0 && <span className="badge bg-danger-subtle text-danger border border-danger-subtle px-2 py-1 rounded-pill">Expired: {group.expired}</span>}
                    </div>
                  </div>
                  {expandedCustomers[group.customer_name] && (
                    <div className="device-group-body card-body p-4 bg-light rounded-bottom-4 border-top">
                      <div className="row g-3">
                        {group.devices.map(d => {
                          const expiryDays = Math.ceil((new Date(d.expiry_date) - new Date()) / (1000 * 60 * 60 * 24));
                          const simDays = d.sim_expiry_date ? Math.ceil((new Date(d.sim_expiry_date) - new Date()) / (1000 * 60 * 60 * 24)) : null;
                          return (
                            <React.Fragment key={d.id}>
                            <div className="col-12 col-md-6 col-lg-4 col-xl-3">
                              <div className="card border-0 shadow-sm rounded-4 h-100 hover-lift bg-white" style={{ cursor: 'pointer' }} onClick={() => navigate(`/devices/${d.id}`)}>
                                <div className="card-body p-3 d-flex flex-column gap-2">
                                  <div className="d-flex justify-content-between align-items-start mb-2">
                                    <div>
                                      <div className="fw-bold text-dark">{d.device_name}</div>
                                      <div className="text-muted" style={{ fontSize: '0.8rem' }}>{d.imei_number}</div>
                                    </div>
                                    {getStatusBadge(d.status)}
                                  </div>

                                  <div className="d-flex justify-content-between align-items-center gap-2" style={{ fontSize: '0.85rem' }}>
                                    <span className="text-muted fw-semibold">Invoice:</span>
                                    <span className="fw-bold text-primary text-end" style={{ overflowWrap: 'anywhere' }}>{d.invoice_number || '-'}</span>
                                  </div>

                                  <div className="d-flex justify-content-between align-items-center" style={{ fontSize: '0.85rem' }}>
                                    <span className="text-muted fw-semibold">Truck:</span>
                                    <span className="fw-bold text-dark">{d.truck_number || '-'}</span>
                                  </div>

                                  <div className="d-flex justify-content-between align-items-center" style={{ fontSize: '0.85rem' }}>
                                    <span className="text-muted fw-semibold">SIM:</span>
                                    <span className="fw-bold text-dark">{d.sim_number || '-'}</span>
                                  </div>

                                  <div className="d-flex justify-content-between align-items-center mt-2 pt-2 border-top">
                                    <span className="text-muted fw-semibold" style={{ fontSize: '0.85rem' }}>Expiry:</span>
                                    <div className="text-end">
                                      <div className="fw-bold text-dark" style={{ fontSize: '0.85rem' }}>{new Date(d.expiry_date).toLocaleDateString()}</div>
                                      {expiryDays > 0 ? (
                                        <div className={`text-${expiryDays <= 30 ? 'warning-emphasis' : 'muted'}`} style={{ fontSize: '0.75rem', fontWeight: 600 }}>
                                          Expires in {expiryDays} days
                                        </div>
                                      ) : (
                                        <div className="text-danger" style={{ fontSize: '0.75rem', fontWeight: 600 }}>
                                          Expired {Math.abs(expiryDays)} days ago
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </div>
                            {/* The SIM fitted in this device, shown as its own card */}
                            {d.sim_number && (
                              <div className="col-12 col-md-6 col-lg-4 col-xl-3">
                                <div className="card border-0 shadow-sm rounded-4 h-100 hover-lift bg-white" style={{ cursor: 'pointer' }} onClick={() => navigate(`/devices/${d.id}`)}>
                                  <div className="card-body p-3 d-flex flex-column gap-2">
                                    <div className="d-flex justify-content-between align-items-start mb-2">
                                      <div>
                                        <div className="fw-bold text-dark">{d.sim_device_name || 'SIM'}</div>
                                        <div className="text-muted" style={{ fontSize: '0.8rem' }}>{d.sim_number}</div>
                                      </div>
                                      {simDays !== null && getStatusBadge(simDays <= 0 ? 'Expired' : simDays <= 30 ? 'Expiring Soon' : 'Active')}
                                    </div>

                                    <div className="d-flex justify-content-between align-items-center gap-2" style={{ fontSize: '0.85rem' }}>
                                      <span className="text-muted fw-semibold">Fitted in:</span>
                                      <span className="fw-bold text-dark text-end" style={{ overflowWrap: 'anywhere' }}>{d.device_name || '-'}</span>
                                    </div>

                                    <div className="d-flex justify-content-between align-items-center" style={{ fontSize: '0.85rem' }}>
                                      <span className="text-muted fw-semibold">Truck:</span>
                                      <span className="fw-bold text-dark">{d.truck_number || '-'}</span>
                                    </div>

                                    <div className="d-flex justify-content-between align-items-center" style={{ fontSize: '0.85rem' }}>
                                      <span className="text-muted fw-semibold">Provider:</span>
                                      <span className="fw-bold text-dark">{d.sim_provider_name || d.sim_provider || '-'}</span>
                                    </div>

                                    <div className="d-flex justify-content-between align-items-center mt-2 pt-2 border-top">
                                      <span className="text-muted fw-semibold" style={{ fontSize: '0.85rem' }}>SIM Expiry:</span>
                                      <div className="text-end">
                                        <div className="fw-bold text-dark" style={{ fontSize: '0.85rem' }}>{d.sim_expiry_date ? new Date(d.sim_expiry_date).toLocaleDateString() : '-'}</div>
                                        {simDays !== null && (simDays > 0 ? (
                                          <div className={`text-${simDays <= 30 ? 'warning-emphasis' : 'muted'}`} style={{ fontSize: '0.75rem', fontWeight: 600 }}>
                                            Expires in {simDays} days
                                          </div>
                                        ) : (
                                          <div className="text-danger" style={{ fontSize: '0.75rem', fontWeight: 600 }}>
                                            Expired {Math.abs(simDays)} days ago
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            )}
                            </React.Fragment>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        ) : viewMode === 'catalog' ? (
          <div className="glass-card p-0 overflow-hidden rounded-4 border border-light shadow-sm">
            <div className="device-catalog-header p-4 bg-white border-bottom d-flex flex-wrap justify-content-between align-items-center gap-3">
              <div>
                <h6 className="fw-bold mb-1 text-dark d-flex align-items-center gap-2">
                  <Settings size={18} className="text-primary" />
                  Available Device Models & Tax Master
                </h6>
                <div className="text-muted small">Manage catalog item models, HSN/SAC codes, and tax rates.</div>
              </div>
              <button
                className="btn btn-primary btn-premium px-4 py-2 fw-bold d-flex align-items-center gap-2 shadow-sm rounded-3"
                onClick={() => {
                  setShowNewTypeInput(false);
                  setCustomType('');
                  setAddDeviceError('');
                  setNewDeviceData(prev => ({ ...prev, type: prev.type || deviceTypes[0] || 'controller' }));
                  setShowAddDeviceModal(true);
                }}
              >
                <Plus size={16} /> Add Device Model
              </button>
            </div>
            <div className="table-responsive bg-white">
              <table className="table table-hover mb-0 align-middle">
                <thead className="table-light text-muted" style={{ fontSize: '0.85rem' }}>
                  <tr>
                    <th className="fw-semibold py-3 ps-4 border-0">DEVICE MODEL NAME</th>
                    <th className="fw-semibold py-3 border-0">TYPE</th>
                    <th className="fw-semibold py-3 border-0">CLASSIFICATION</th>
                    <th className="fw-semibold py-3 border-0">HSN / SAC CODE</th>
                    <th className="fw-semibold py-3 pe-4 border-0">GST RATE</th>
                  </tr>
                </thead>
                <tbody>
                  {catalogLoading ? (
                    Array.from({ length: 4 }).map((_, r) => (
                      <tr key={r}>
                        {Array.from({ length: 5 }).map((__, c) => (
                          <td key={c} className="py-3"><div className="skeleton-box" style={{ width: '70%', height: '14px' }}></div></td>
                        ))}
                      </tr>
                    ))
                  ) : catalog.length === 0 ? (
                    <tr>
                      <td colSpan="5" className="text-center py-5 text-muted">No device types in catalog.</td>
                    </tr>
                  ) : (
                    catalog.map(c => (
                      <tr key={c.id}>
                        <td className="ps-4 fw-bold text-dark">{c.name}</td>
                        <td>
                          <span className="badge bg-secondary-subtle text-secondary border border-secondary-subtle rounded-pill px-3 py-1 text-capitalize">
                            {c.type}
                          </span>
                        </td>
                        <td>
                          <span className={`badge ${c.tax_type === 'service' ? 'bg-info-subtle text-info-emphasis border-info-subtle' : 'bg-primary-subtle text-primary border-primary-subtle'} border rounded-pill px-2.5 py-1 text-capitalize`} style={{ fontSize: '0.75rem' }}>
                            {c.tax_type || 'Goods'}
                          </span>
                        </td>
                        <td>
                          <span className="fw-mono text-dark" style={{ fontFamily: 'monospace', fontSize: '0.88rem' }}>
                            {c.hsn_code || c.sac_code || <span className="text-muted fst-italic">Not Set</span>}
                          </span>
                        </td>
                        <td className="pe-4 fw-bold text-dark">
                          {c.gst_rate !== undefined ? `${c.gst_rate}%` : '18%'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="row g-4">
            {Object.values(trucksGrouped).length === 0 ? (
              <div className="col-12 text-center py-5 text-muted glass-card border rounded-4">No trucks found matching the criteria.</div>
            ) : (
              Object.values(trucksGrouped).map(group => (
                <div key={group.truck_id} className="col-12 col-md-6 col-xl-4">
                  <div className="card border-0 shadow-sm rounded-4 h-100 modal-content-premium">
                    <div className="device-truck-header card-header bg-white border-bottom p-4 rounded-top-4">
                      <div className="d-flex justify-content-between align-items-start gap-2">
                        <div>
                          <h5 className="fw-black mb-1 text-dark d-flex align-items-center gap-2">
                            <Truck size={20} className="text-primary" />
                            {group.truck_number || 'Unassigned'}
                          </h5>
                          <div className="text-muted small fw-semibold">{group.customer_name || 'No Customer Assigned'}</div>
                        </div>
                        <span className="badge bg-primary-subtle text-primary border border-primary-subtle rounded-pill px-3 py-2 fw-bold shadow-sm">{group.devices.length} Devices</span>
                      </div>
                    </div>
                    <div className="card-body p-3 bg-light">
                      <div className="d-flex flex-column gap-3" style={{ maxHeight: '280px', overflowY: 'auto', paddingRight: '5px' }}>
                        {group.devices.map(d => {
                          const expiryDays = Math.ceil((new Date(d.expiry_date) - new Date()) / (1000 * 60 * 60 * 24));
                          return (
                            <div key={d.id} className="device-truck-row d-flex justify-content-between align-items-center gap-2 bg-white p-3 rounded-4 shadow-sm border border-light hover-lift" style={{ cursor: 'pointer' }} onClick={() => navigate(`/devices/${d.id}`)}>
                              <div>
                                <div className="fw-bold text-dark mb-1">{d.device_name}</div>
                                <div className="text-muted d-flex align-items-center gap-2" style={{ fontSize: '0.8rem' }}>
                                  {getStatusBadge(d.status)}
                                  <span>{d.imei_number}</span>
                                </div>
                              </div>
                              <div className="text-end">
                                <div className="text-muted mb-1" style={{ fontSize: '0.75rem', fontWeight: 600 }}>Expires</div>
                                <div style={{ fontSize: '0.75rem', fontWeight: 700 }} className={`text-${expiryDays <= 0 ? 'danger' : (expiryDays <= 30 ? 'warning-emphasis' : 'dark')}`}>
                                  {expiryDays > 0 ? `${expiryDays} days` : `Expired`}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* CREATE PROJECT MODAL (Project Coordinator) */}
      {showProjectModal && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}>
          <div className="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable">
            <form className="modal-content border-0 rounded-4 shadow-lg modal-content-premium" onSubmit={handleCreateProject}>
              <div className="modal-header border-bottom p-4">
                <h5 className="modal-title fw-extrabold">Create Project</h5>
                <button type="button" className="btn-close" onClick={() => guardProjectModal(closeProjectModal)}></button>
              </div>
              <div className="modal-body p-4">
                {projectError && <div className="alert alert-danger border-0 rounded-3 py-2 px-3 mb-3">{projectError}</div>}

                <div className="mb-3">
                  <label className="form-label small fw-semibold mb-1">Customer <span className="text-danger">*</span></label>
                  <Select
                    options={projectOptions.customers.map(c => ({ value: c.id, label: c.name, customer: c }))}
                    value={projectCustomer}
                    onChange={(option) => { setProjectCustomer(option); setProjectError(''); }}
                    isClearable
                    isSearchable
                    placeholder="-- Search / Select Customer --"
                    menuPortalTarget={document.body}
                    styles={selectMenuStyles}
                  />
                  {projectCustomer && !Number(projectCustomer.customer.has_active_invoice) && (
                    <small className="text-danger fw-semibold d-block mt-1">No active invoice found for this customer</small>
                  )}
                </div>

                <fieldset className="border rounded-3 p-3 mb-3 bg-light">
                  <legend className="float-none w-auto px-2 mb-0 small fw-bold text-primary">Add Device</legend>
                  <div className="row g-3 mb-3">
                    <div className="col-md-4">
                      <label className="form-label small fw-semibold mb-1">Product Type</label>
                      <select
                        className="form-select form-select-sm rounded-3"
                        value={projectItem.type}
                        onChange={(e) => setProjectItem({ ...EMPTY_PROJECT_ITEM, type: e.target.value, validity_period: ['Device', 'Kit'].includes(e.target.value) ? '1 Year' : '' })}
                      >
                        {PROJECT_TYPE_OPTIONS.map(o => <option key={o.type} value={o.type}>{o.label}</option>)}
                      </select>
                    </div>
                    {projectItem.type === 'Kit' ? (
                    <div className="col-md-8">
                      <label className="form-label small fw-semibold mb-1">Select Kit / Package</label>
                      <Select
                        options={projectOptions.kits.map(kit => ({ value: kit.id, label: `${kit.name} (prints as "${kit.display_name}")`, kit }))}
                        value={projectItem.kit_id ? { value: projectItem.kit_id, label: projectItem.kit_label } : null}
                        onChange={(option) => {
                          if (!option) {
                            setProjectItem(prev => ({ ...EMPTY_PROJECT_ITEM, type: prev.type, validity_period: prev.validity_period }));
                            return;
                          }
                          const kit = option.kit;
                          const parts = (kit.items || []).map(p => ({ device_id: p.device_id, name: p.name, type: p.type, quantity: Number(p.quantity) || 1 }));
                          // Rate: the parts' catalog prices added up (editable below)
                          const partsTotal = (kit.items || []).reduce((sum, p) => sum + (parseFloat(p.price) || 0) * (Number(p.quantity) || 1), 0);
                          setProjectItem(prev => ({
                            ...prev,
                            kit_id: kit.id,
                            kit_label: option.label,
                            kit_parts: parts,
                            device_id: null,
                            name: kit.display_name,
                            unit_price: partsTotal,
                            hsn_sac: (kit.items || []).find(p => p.hsn_code)?.hsn_code || '',
                            unit: 'Piece'
                          }));
                        }}
                        isClearable
                        isSearchable
                        placeholder={projectOptions.kits.length ? '-- Search / Select Kit --' : 'No kits yet. Create them under Kits / Packages.'}
                        menuPortalTarget={document.body}
                        styles={selectMenuStyles}
                      />
                      {projectItem.kit_parts?.length > 0 && (
                        <small className="text-muted d-block mt-1">Items: {kitPartsLabel(projectItem.kit_parts)}</small>
                      )}
                    </div>
                    ) : (
                    <div className="col-md-8">
                      <label className="form-label small fw-semibold mb-1">Select Item from Inventory Catalog</label>
                      <Select
                        options={projectOptions.devices.filter(d => getProductType(d.type) === projectItem.type).map(d => ({ value: d.id, label: d.name, device: d }))}
                        formatOptionLabel={({ label, device }) => {
                          const stock = Number(device?.stock_count || 0);
                          return (
                            <div className="d-flex justify-content-between align-items-center w-100" style={{ fontSize: '0.88rem' }}>
                              <span className="fw-semibold text-dark me-2">{label}</span>
                              {device && (
                                <span className="d-flex align-items-center gap-2">
                                  <span className="fw-bold text-primary">{formatINR(device.price)}</span>
                                  <span className={`badge ${stock > 0 ? 'bg-success-subtle text-success' : 'bg-secondary-subtle text-secondary'}`}>{stock > 0 ? `${stock} in stock` : 'Out of stock'}</span>
                                </span>
                              )}
                            </div>
                          );
                        }}
                        value={projectItem.device_id ? { value: projectItem.device_id, label: projectItem.name, device: projectItem.device } : null}
                        onChange={(option) => setProjectItem(prev => option ? {
                          ...prev,
                          device: option.device,
                          device_id: option.device.id,
                          name: option.device.name,
                          unit_price: Number(option.device.price || 0),
                          hsn_sac: option.device.hsn_code || option.device.sac_code || '',
                          unit: option.device.default_unit || 'Piece'
                        } : { ...EMPTY_PROJECT_ITEM, type: prev.type, validity_period: prev.validity_period })}
                        isClearable
                        isSearchable
                        placeholder="-- Search / Select Item --"
                        menuPortalTarget={document.body}
                        styles={selectMenuStyles}
                      />
                    </div>
                    )}
                  </div>
                  <div className="row g-3 mb-3">
                    <div className="col-6 col-md-3">
                      <label className="form-label small fw-semibold mb-1">HSN / SAC Code</label>
                      <input type="text" className="form-control form-control-sm rounded-3" value={projectItem.hsn_sac} onChange={(e) => setProjectItem({ ...projectItem, hsn_sac: e.target.value })} />
                    </div>
                    <div className="col-6 col-md-3">
                      <label className="form-label small fw-semibold mb-1">Quantity</label>
                      <input type="number" min="1" step="1" className="form-control form-control-sm rounded-3" value={projectItem.quantity} onChange={(e) => setProjectItem({ ...projectItem, quantity: e.target.value })} />
                    </div>
                    <div className="col-6 col-md-3">
                      <label className="form-label small fw-semibold mb-1">Unit</label>
                      <select className="form-select form-select-sm rounded-3" value={projectItem.unit} onChange={(e) => setProjectItem({ ...projectItem, unit: e.target.value })}>
                        {[...new Set([...PRODUCT_UNITS, projectItem.unit])].map(u => <option key={u} value={u}>{u}</option>)}
                      </select>
                    </div>
                    <div className="col-6 col-md-3">
                      <label className="form-label small fw-semibold mb-1">Catalog Rate (₹)</label>
                      <input type="number" min="0" step="0.01" className="form-control form-control-sm rounded-3" placeholder="0.00" value={projectItem.unit_price} onChange={(e) => setProjectItem({ ...projectItem, unit_price: e.target.value })} />
                    </div>
                  </div>
                  <div className="row g-3 align-items-end">
                    <div className="col-md-5">
                      <label className="form-label small fw-semibold mb-1">Item Discount (Optional)</label>
                      <div className="input-group input-group-sm">
                        <input type="number" min="0" step="0.01" className="form-control" placeholder="0" value={projectItem.discount_value} onChange={(e) => setProjectItem({ ...projectItem, discount_value: e.target.value })} />
                        {[['percentage', '%'], ['amount', '₹ Amount']].map(([value, label]) => (
                          <button key={value} type="button" className={`btn ${projectItem.discount_type === value ? 'btn-primary' : 'btn-outline-secondary bg-white text-dark'}`} onClick={() => setProjectItem({ ...projectItem, discount_type: value })}>{label}</button>
                        ))}
                      </div>
                    </div>
                    <div className="col-md-4">
                      <label className="form-label small fw-semibold mb-1">Validity Period</label>
                      <input type="text" className="form-control form-control-sm rounded-3" value={projectItem.validity_period} onChange={(e) => setProjectItem({ ...projectItem, validity_period: e.target.value })} />
                    </div>
                    <div className="col-md-3">
                      <button type="button" className="btn btn-sm btn-outline-primary rounded-pill fw-bold w-100" onClick={handleAddProjectItem}>
                        <Plus size={14} className="me-1" /> Add Device
                      </button>
                    </div>
                  </div>
                </fieldset>

                {projectItems.length > 0 && (
                  <div className="table-responsive border rounded-3 mb-3">
                    <table className="table table-sm align-middle mb-0" style={{ fontSize: '0.82rem' }}>
                      <thead className="table-light">
                        <tr><th>Item</th><th className="text-center">Qty</th><th className="text-end">Rate</th><th className="text-end">Net</th><th></th></tr>
                      </thead>
                      <tbody>
                        {projectItems.map((item, index) => (
                          <tr key={`${item.device_id || item.kit_id}-${index}`}>
                            <td>
                              <span className="fw-semibold text-dark">{item.name}</span> <span className="badge bg-light text-secondary border">{item.type}</span>
                              {item.kit_parts?.length > 0 && <div className="text-muted small">{kitPartsLabel(item.kit_parts)}</div>}
                            </td>
                            <td className="text-center">{item.quantity} {item.unit}</td>
                            <td className="text-end">{formatINR(item.unit_price)}</td>
                            <td className="text-end fw-bold">{formatINR(getProjectLineNet(item))}</td>
                            <td className="text-end">
                              <button type="button" className="btn btn-sm btn-link text-danger p-0" title="Remove" onClick={() => setProjectItems(prev => prev.filter((_, i) => i !== index))}><X size={16} /></button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="row g-3 mb-3">
                  {[['cgst', 'CGST (%)'], ['sgst', 'SGST (%)']].map(([key, label]) => (
                    <div className="col-6 col-md-3" key={key}>
                      <label className="form-label small fw-semibold mb-1">{label}</label>
                      <input
                        type="number" min="0" max="100" step="0.01" placeholder="0"
                        className="form-control form-control-sm rounded-3"
                        value={projectGst[key]}
                        onChange={(e) => setProjectGst(prev => ({ ...prev, [key]: e.target.value }))}
                      />
                    </div>
                  ))}
                  {projectItems.length > 0 && (() => {
                    const taxable = projectItems.reduce((sum, item) => sum + getProjectLineNet(item), 0);
                    const cgst = taxable * Number(projectGst.cgst || 0) / 100;
                    const sgst = taxable * Number(projectGst.sgst || 0) / 100;
                    return (
                      <div className="col-md-6">
                        <table className="table table-sm mb-0" style={{ fontSize: '0.82rem' }}>
                          <tbody>
                            <tr><td className="text-muted">Taxable Amount</td><td className="text-end">{formatINR(taxable)}</td></tr>
                            <tr><td className="text-muted">CGST</td><td className="text-end">{formatINR(cgst)}</td></tr>
                            <tr><td className="text-muted">SGST</td><td className="text-end">{formatINR(sgst)}</td></tr>
                            <tr><td className="fw-bold">Total</td><td className="text-end fw-bold">{formatINR(taxable + cgst + sgst)}</td></tr>
                          </tbody>
                        </table>
                      </div>
                    );
                  })()}
                </div>

                <div>
                  <label className="form-label small fw-semibold mb-1">Estimated Completion Date & Time <span className="text-danger">*</span></label>
                  <input type="datetime-local" className="form-control form-control-premium" min={todayInputMin()} value={projectEta} onChange={(e) => setProjectEta(e.target.value)} />
                </div>
              </div>
              <div className="modal-footer border-top p-3">
                <button type="button" className="btn btn-outline-secondary rounded-pill px-4" onClick={() => guardProjectModal(closeProjectModal)}>Cancel</button>
                <button type="submit" className="btn btn-primary rounded-pill px-4 fw-bold" disabled={projectSaving || !projectCustomer || projectItems.length === 0}>
                  {projectSaving ? 'Creating...' : 'Create Project'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* ASSIGN TECHNICIAN FOR SERVICE MODAL */}
      {serviceAssign && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}>
          <div className="modal-dialog modal-dialog-centered">
            <form className="modal-content border-0 rounded-4 shadow-lg modal-content-premium" onSubmit={handleServiceAssign}>
              <div className="modal-header border-bottom p-4">
                <h5 className="modal-title fw-extrabold">Assign Technician – {serviceAssign.invoice_number}</h5>
                <button type="button" className="btn-close" onClick={() => setServiceAssign(null)} disabled={serviceSaving}></button>
              </div>
              <div className="modal-body p-4">
                {serviceError && <div className="alert alert-danger border-0 rounded-3 py-2 px-3 mb-3">{serviceError}</div>}

                <div className="mb-3 p-2 px-3 bg-light rounded-3" style={{ fontSize: '0.85rem' }}>
                  <div><span className="text-muted">Customer: </span><strong>{serviceAssign.company_name || serviceAssign.client_name}</strong></div>
                  <div><span className="text-muted">Service: </span><strong>{serviceAssign.service_items}</strong></div>
                </div>

                <div className="mb-3">
                  <label className="form-label small fw-semibold mb-1">Technician <span className="text-danger">*</span></label>
                  <Select
                    options={technicians.map(t => ({ value: t.id, label: t.name }))}
                    value={technicians.filter(t => t.id === serviceForm.technician_id).map(t => ({ value: t.id, label: t.name }))[0] || null}
                    onChange={(opt) => setServiceForm(prev => ({ ...prev, technician_id: opt ? opt.value : '' }))}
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
                      value={{ value: serviceForm.priority, label: serviceForm.priority }}
                      onChange={(opt) => setServiceForm(prev => ({ ...prev, priority: opt.value }))}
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
                      value={serviceForm.eta}
                      onChange={(e) => setServiceForm(prev => ({ ...prev, eta: e.target.value }))}
                    />
                  </div>
                </div>

                <div>
                  <label className="form-label small fw-semibold mb-1">Remarks / Instructions for Technician</label>
                  <textarea
                    className="form-control form-control-premium"
                    rows={3}
                    value={serviceForm.remarks}
                    onChange={(e) => setServiceForm(prev => ({ ...prev, remarks: e.target.value }))}
                  />
                </div>
              </div>
              <div className="modal-footer border-top p-3">
                <button type="button" className="btn btn-outline-secondary rounded-pill px-4" onClick={() => setServiceAssign(null)} disabled={serviceSaving}>Cancel</button>
                <button type="submit" className="btn btn-primary rounded-pill px-4 fw-bold" disabled={serviceSaving || !serviceForm.technician_id}>
                  {serviceSaving ? 'Assigning...' : 'Assign Technician'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* ADD DEVICE TYPE MODAL */}
      {showAddDeviceModal && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content border-0 rounded-4 shadow-lg modal-content-premium">
              <div className="modal-header border-bottom p-4">
                <h5 className="modal-title fw-extrabold">Add New Device Model</h5>
                <button
                  type="button"
                  className="btn-close"
                  onClick={() => guardAddDeviceModal(() => {
                    setShowAddDeviceModal(false);
                    setShowNewTypeInput(false);
                    setCustomType('');
                    setAddDeviceError('');
                  })}
                ></button>
              </div>
              <form onSubmit={handleAddDeviceType}>
                <div className="modal-body p-4">
                  {addDeviceError && <div className="alert alert-danger mb-3 py-2 px-3">{addDeviceError}</div>}
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Model Name <span className="text-danger">*</span></label>
                    <input type="text" className="form-control form-control-premium" value={newDeviceData.name || ''} onChange={(e) => setNewDeviceData({ ...newDeviceData, name: e.target.value })} required placeholder="e.g. Fuel Sensor V2" />
                  </div>
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Device Category <span className="text-danger">*</span></label>
                    {!showNewTypeInput ? (
                      <div className="d-flex gap-2">
                        <select
                          className="form-select form-control-premium"
                          value={newDeviceData.type || deviceTypes[0] || 'controller'}
                          onChange={(e) => setNewDeviceData({ ...newDeviceData, type: e.target.value })}
                          required
                        >
                          {(deviceTypes || DEFAULT_DEVICE_TYPES).map(t => {
                            const name = normalizeCategory(t);
                            if (!name) return null;
                            return (
                              <option key={name} value={name}>
                                {name.charAt(0).toUpperCase() + name.slice(1)}
                              </option>
                            );
                          })}
                        </select>
                        <button
                          type="button"
                          className="btn btn-outline-primary"
                          onClick={() => {
                            setShowNewTypeInput(true);
                            setCustomType('');
                          }}
                          title="Add New Category"
                        >
                          <Plus size={20} />
                        </button>
                      </div>
                    ) : (
                      <div className="d-flex gap-2">
                        <input
                          type="text"
                          className="form-control form-control-premium"
                          placeholder="Enter new category (e.g. sensor)..."
                          value={customType}
                          onChange={e => setCustomType(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleAddNewType();
                            } else if (e.key === 'Escape') {
                              setShowNewTypeInput(false);
                              setCustomType('');
                            }
                          }}
                          autoFocus
                        />
                        <button
                          type="button"
                          className="btn btn-primary d-flex align-items-center justify-content-center"
                          onClick={handleAddNewType}
                          disabled={addingType || !customType.trim()}
                          title="Confirm"
                        >
                          {addingType ? <span className="spinner-border spinner-border-sm" /> : <Check size={20} />}
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary d-flex align-items-center justify-content-center"
                          onClick={() => { setShowNewTypeInput(false); setCustomType(''); }}
                          disabled={addingType}
                          title="Cancel"
                        >
                          <X size={20} />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* TAX CLASSIFICATION FIELDS */}
                  <div className="border-top pt-3 mt-3">
                    <label className="form-label fw-bold text-dark small text-uppercase mb-2" style={{ letterSpacing: '0.5px' }}>Tax Classification Master</label>
                    <div className="mb-3">
                      <label className="form-label text-muted fw-semibold small">Classification</label>
                      <div className="d-flex gap-2">
                        <button
                          type="button"
                          className={`btn btn-sm flex-fill ${newDeviceData.tax_type !== 'service' ? 'btn-primary' : 'btn-outline-secondary'}`}
                          onClick={() => setNewDeviceData({ ...newDeviceData, tax_type: 'goods' })}
                        >
                          Goods (HSN)
                        </button>
                        <button
                          type="button"
                          className={`btn btn-sm flex-fill ${newDeviceData.tax_type === 'service' ? 'btn-primary' : 'btn-outline-secondary'}`}
                          onClick={() => setNewDeviceData({ ...newDeviceData, tax_type: 'service' })}
                        >
                          Service (SAC)
                        </button>
                      </div>
                    </div>

                    {newDeviceData.tax_type === 'service' ? (
                      <div className="mb-3">
                        <label className="form-label text-muted fw-semibold small">SAC Code</label>
                        <input
                          type="text"
                          className="form-control form-control-premium"
                          value={newDeviceData.sac_code || ''}
                          onChange={e => setNewDeviceData({ ...newDeviceData, sac_code: e.target.value, hsn_code: '' })}
                          placeholder="e.g. 998313"
                        />
                      </div>
                    ) : (
                      <div className="mb-3">
                        <label className="form-label text-muted fw-semibold small">HSN Code</label>
                        <input
                          type="text"
                          className="form-control form-control-premium"
                          value={newDeviceData.hsn_code || ''}
                          onChange={e => setNewDeviceData({ ...newDeviceData, hsn_code: e.target.value, sac_code: '' })}
                          placeholder="e.g. 85444999"
                        />
                      </div>
                    )}

                    <div className="mb-3">
                      <label className="form-label text-muted fw-semibold small">GST Rate (%)</label>
                      <select
                        className="form-select form-control-premium"
                        value={newDeviceData.gst_rate !== undefined ? newDeviceData.gst_rate : 18}
                        onChange={e => setNewDeviceData({ ...newDeviceData, gst_rate: Number(e.target.value) })}
                      >
                        <option value="0">0% GST</option>
                        <option value="5">5% GST</option>
                        <option value="12">12% GST</option>
                        <option value="18">18% GST (Standard)</option>
                        <option value="28">28% GST</option>
                      </select>
                    </div>
                  </div>
                </div>
                <div className="modal-footer border-top p-4">
                  <button
                    type="button"
                    className="btn btn-secondary px-4 py-2 fw-semibold"
                    onClick={() => guardAddDeviceModal(() => {
                      setShowAddDeviceModal(false);
                      setShowNewTypeInput(false);
                      setCustomType('');
                      setAddDeviceError('');
                    })}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary px-4 py-2 fw-bold">Add Device Model</button>
                </div>
              </form>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Export Selection Modal */}
      {showExportModal && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}>
          <div className="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable">
            <div className="modal-content border-0 rounded-4 shadow-lg modal-content-premium">
              <div className="modal-header border-bottom p-4">
                <div className="d-flex align-items-center gap-3">
                  <div className="p-2.5 bg-primary-subtle text-primary rounded-3 d-flex align-items-center justify-content-center" style={{ width: '42px', height: '42px' }}>
                    <FileSpreadsheet size={22} />
                  </div>
                  <div>
                    <h5 className="modal-title fw-extrabold mb-0 text-dark">Export Device Records</h5>
                    <p className="text-muted small mb-0">Select customers and filters to download complete device data into Excel.</p>
                  </div>
                </div>
                <button type="button" className="btn-close" onClick={() => setShowExportModal(false)}></button>
              </div>

              <div className="modal-body p-4">
                {/* Status & Model Filter Row */}
                <div className="row g-3 mb-4">
                  <div className="col-md-6">
                    <label className="form-label text-muted fw-semibold small">Filter by Subscription Status</label>
                    <select
                      className="form-select form-select-sm rounded-3 fw-medium"
                      value={exportStatusFilter}
                      onChange={(e) => setExportStatusFilter(e.target.value)}
                    >
                      <option value="All">All Statuses (Active, Expiring, Expired)</option>
                      <option value="Active">Active Only</option>
                      <option value="Expiring Soon">Expiring Soon Only</option>
                      <option value="Expired">Expired Only</option>
                    </select>
                  </div>

                  <div className="col-md-6">
                    <label className="form-label text-muted fw-semibold small">Filter by Device Model</label>
                    <select
                      className="form-select form-select-sm rounded-3 fw-medium"
                      value={exportDeviceTypeFilter}
                      onChange={(e) => setExportDeviceTypeFilter(e.target.value)}
                    >
                      <option value="All">All Device Models</option>
                      {Array.from(new Set(devices.map(d => d.device_name).filter(Boolean))).map(name => (
                        <option key={name} value={name}>{name}</option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Customer Multi-Select Box */}
                <div className="card border rounded-4 overflow-hidden mb-3">
                  <div className="card-header bg-light border-bottom p-3 d-flex justify-content-between align-items-center">
                    <div className="form-check mb-0 d-flex align-items-center gap-2">
                      <input
                        type="checkbox"
                        className="form-check-input"
                        id="select-all-customers"
                        checked={exportSelectedCustomers.length === Object.keys(customerGroupedDevices).length && Object.keys(customerGroupedDevices).length > 0}
                        onChange={handleSelectAllCustomers}
                        style={{ cursor: 'pointer' }}
                      />
                      <label className="form-check-label fw-bold text-dark mb-0" htmlFor="select-all-customers" style={{ cursor: 'pointer' }}>
                        Select All Customers ({Object.keys(customerGroupedDevices).length})
                      </label>
                    </div>
                    <span className="badge bg-primary-subtle text-primary border border-primary-subtle rounded-pill px-3 py-1 fw-bold">
                      {exportSelectedCustomers.length} of {Object.keys(customerGroupedDevices).length} Selected
                    </span>
                  </div>

                  <div className="card-body p-3" style={{ maxHeight: '250px', overflowY: 'auto' }}>
                    <div className="row g-2">
                      {Object.values(customerGroupedDevices).map(group => {
                        const isChecked = exportSelectedCustomers.includes(group.customer_name);
                        return (
                          <div key={group.customer_name} className="col-12 col-md-6">
                            <div
                              className={`p-2.5 px-3 rounded-3 border d-flex justify-content-between align-items-center ${isChecked ? 'bg-primary-subtle border-primary-subtle' : 'bg-white'}`}
                              style={{ cursor: 'pointer', transition: 'all 0.15s' }}
                              onClick={() => toggleExportCustomer(group.customer_name)}
                            >
                              <div className="d-flex align-items-center gap-2 text-truncate">
                                <input
                                  type="checkbox"
                                  className="form-check-input flex-shrink-0"
                                  checked={isChecked}
                                  onChange={() => { }}
                                  style={{ cursor: 'pointer' }}
                                />
                                <span className="fw-semibold text-dark text-truncate" style={{ fontSize: '0.88rem' }}>
                                  {group.customer_name}
                                </span>
                              </div>
                              <span className="badge bg-secondary-subtle text-secondary border rounded-pill px-2 py-0.5 flex-shrink-0" style={{ fontSize: '0.75rem' }}>
                                {group.total} devices
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Summary bar */}
                <div className="p-3 bg-light rounded-3 border d-flex justify-content-between align-items-center">
                  <span className="text-muted fw-semibold small">Export Preview:</span>
                  <span className="fw-extrabold text-primary fs-6">
                    {devicesToExport.length} Devices selected across {exportSelectedCustomers.length} Customers
                  </span>
                </div>
              </div>

              <div className="modal-footer border-top p-3 px-4 bg-light d-flex justify-content-between align-items-center">
                <button type="button" className="btn btn-outline-secondary px-4 fw-semibold rounded-3" onClick={() => setShowExportModal(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-premium px-4 py-2.5 fw-bold d-flex align-items-center gap-2 rounded-3 shadow-sm"
                  disabled={devicesToExport.length === 0}
                  onClick={() => {
                    handleExportDevices(
                      devicesToExport,
                      exportSelectedCustomers.length === 1 ? `Customer_${exportSelectedCustomers[0]}` : 'Selected_Customers'
                    );
                    setShowExportModal(false);
                  }}
                >
                  <Download size={16} />
                  <span>Download Excel File ({devicesToExport.length})</span>
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
