import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import axios from 'axios';
import * as XLSX from 'xlsx';
import { API_URL } from '../config';
import { technicianLabel } from '../utils/technicians';
import { showAlert } from '../utils/alerts';
import useUnsavedChanges from '../hooks/useUnsavedChanges';
import { parseCalibrationFile, CALIBRATION_FILE_ACCEPT } from '../utils/parseCalibrationFile';
import { isValidSimNumber, SIM_NUMBER_HINT, cleanSimNumberInput, showSimNumberError } from '../utils/validation';

// Typed SIM numbers are checked; Hexigo SIMs come from inventory (read-only here)
const isHexigoSource = source => String(source || '').toLowerCase() === 'hexigo';

import { ArrowLeft, Edit, Smartphone, RefreshCw, Cpu, Signal, AlertTriangle, Calendar, CheckCircle2, Package, Clock, Shield, Trash2, Ban, CheckCircle, Activity, CalendarDays, Save, X, Plus, Camera, Download, Info, FileSpreadsheet, Table, Check } from 'lucide-react';
import { useAuth } from '../App';
import { createPortal } from 'react-dom';
import Select from '../components/AppSelect';
import SkeletonLoader from '../components/SkeletonLoader';

// A step is done only when its progress is flagged completed; completed_at alone is not reliable
const isStepDone = (step) => Number(step.step_completed) === 1;

export default function DeviceDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { checkPermission, user } = useAuth();

  const [device, setDevice] = useState(null);
  const [renewals, setRenewals] = useState([]);
  const [installationProject, setInstallationProject] = useState(null);
  const [installationSteps, setInstallationSteps] = useState([]);
  const [existingCalibration, setExistingCalibration] = useState(null);
  const [lightboxImage, setLightboxImage] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Step update modal state
  const [showStepModal, setShowStepModal] = useState(false);
  const [selectedStep, setSelectedStep] = useState(null);
  const [stepForm, setStepForm] = useState({ completed: true, remarks: '', file: null, previewUrl: '' });
  const [stepSaving, setStepSaving] = useState(false);

  // Fuel Calibration State
  const [calibrationData, setCalibrationData] = useState([]);
  const [calibrationError, setCalibrationError] = useState('');
  const [showCalibrationPreview, setShowCalibrationPreview] = useState(false);
  const [calibrationSaving, setCalibrationSaving] = useState(false);
  const [odometer, setOdometer] = useState('');

  const handleDownloadCalibrationTemplate = () => {
    const data = [];
    for (let i = 0; i <= 500; i += 10) {
      data.push({ liters: i, sensor: '' });
    }
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Fuel Calibration");
    XLSX.writeFile(wb, "Fuel_Calibration_Template.xlsx");
  };

  const handleDownloadExistingCalibration = () => {
    if (!existingCalibration || !existingCalibration.calibration) return;
    const data = existingCalibration.calibration.map(item => ({
      liters: item.liters,
      sensor: item.sensor
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Fuel Calibration");
    const filename = `Fuel_Calibration_${device?.truck_number || 'Truck'}.xlsx`;
    XLSX.writeFile(wb, filename);
  };

  const handleUploadCalibrationExcel = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    setCalibrationError('');
    parseCalibrationFile(file)
      .then(data => {
        setCalibrationData(data);
        setShowCalibrationPreview(true);
      })
      .catch(err => setCalibrationError(err.message));
    e.target.value = null;
  };

  const submitCalibrationToDB = async () => {
    if (calibrationData.length === 0) return;
    setCalibrationSaving(true);
    try {
      const token = localStorage.getItem('portal_token');
      await axios.post(`${API_URL}/devices/${id}/calibration`, {
        calibration: calibrationData,
        odometer,
        customer_id: device?.customer_id || device?.Customer_ID
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });

      // Update step form remarks & completion
      setStepForm(prev => ({
        ...prev,
        completed: true,
        remarks: prev.remarks ? `${prev.remarks} (Fuel Calibration: ${calibrationData.length} points updated)` : `Fuel Calibration uploaded (${calibrationData.length} points)`
      }));

      setShowCalibrationPreview(false);
      showAlert('Fuel calibration saved successfully to database!', 'success');
    } catch (err) {
      console.error(err);
      showAlert(err.response?.data?.error || err.response?.data?.message || 'Failed to save calibration data', 'error');
    } finally {
      setCalibrationSaving(false);
    }
  };

  const openUpdateStepModal = (step) => {
    setSelectedStep(step);
    const isDone = isStepDone(step);
    setStepForm({
      completed: isDone,
      remarks: step.step_remarks || '',
      file: null,
      previewUrl: step.step_file_url || ''
    });
    setCalibrationData([]);
    setCalibrationError('');
    setShowCalibrationPreview(false);
    setShowStepModal(true);
  };

  const handleStepSubmit = async (e) => {
    e.preventDefault();
    if (!selectedStep) return;
    setStepSaving(true);

    try {
      const token = localStorage.getItem('portal_token');
      const formData = new FormData();
      formData.append('completed', stepForm.completed ? '1' : '0');
      formData.append('remarks', stepForm.remarks);
      if (stepForm.file) {
        formData.append('file', stepForm.file);
      }

      await axios.put(`${API_URL}/devices/${id}/flow-steps/${selectedStep.flow_step_id}`, formData, {
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'multipart/form-data'
        }
      });

      setShowStepModal(false);
      await fetchDeviceDetails();
      showAlert('Step status updated successfully!', 'success');
    } catch (err) {
      console.error('Update step error:', err);
      showAlert(err.response?.data?.message || 'Failed to update step progress', 'error');
    } finally {
      setStepSaving(false);
    }
  };

  const [showRenewModal, setShowRenewModal] = useState(false);
  const [renewLoading, setRenewLoading] = useState(false);
  const [renewData, setRenewData] = useState({ duration: 12, duration_type: 'months', price: '' });
  const [calculatedExpiry, setCalculatedExpiry] = useState('');

  const [showEditModal, setShowEditModal] = useState(false);
  const [editLoading, setEditLoading] = useState(false);
  const [editData, setEditData] = useState({});
  const [editSimTouched, setEditSimTouched] = useState(false); // SIM field left at least once in Edit Device
  const [customers, setCustomers] = useState([]);
  const [trucks, setTrucks] = useState([]);
  const [simProviders, setSimProviders] = useState([]);
  const [simSources, setSimSources] = useState([]);
  const [simInventoryItems, setSimInventoryItems] = useState([]);

  const [showSimModal, setShowSimModal] = useState(false);
  const [simModalType, setSimModalType] = useState('provider');
  const [newSimValue, setNewSimValue] = useState('');
  const [simModalLoading, setSimModalLoading] = useState(false);
  const [simModalError, setSimModalError] = useState('');

  const [showSimRenewModal, setShowSimRenewModal] = useState(false);
  const [simRenewLoading, setSimRenewLoading] = useState(false);
  const [simRenewData, setSimRenewData] = useState({ duration: 12, duration_type: 'months', price: '' });
  const [calculatedSimExpiry, setCalculatedSimExpiry] = useState('');

  const [showToggleModal, setShowToggleModal] = useState(false);
  const [toggleLoading, setToggleLoading] = useState(false);
  const [deactivateForm, setDeactivateForm] = useState({ reason: '', remarks: '' });
  const [quotaInfo, setQuotaInfo] = useState(null);

  // Reassign technician (allowed only while the project is still 'Assigned', i.e. not yet accepted)
  const [showReassignModal, setShowReassignModal] = useState(false);
  const [technicians, setTechnicians] = useState([]);
  const [reassignForm, setReassignForm] = useState({ technician_id: '', remarks: '' });
  const [reassignLoading, setReassignLoading] = useState(false);

  // Replace defective parts (the device and/or its SIM) with in-stock ones; old parts go to defective_devices.
  // One row per part, so a device with a SIM allows two items and a device without one allows one.
  const [showReplaceModal, setShowReplaceModal] = useState(false);
  const [replaceItems, setReplaceItems] = useState([]); // [{ part: 'device' | 'sim', inventory_id, hsn_code }]
  const [replaceStock, setReplaceStock] = useState({ device: [], sim: [] });
  const [replaceReason, setReplaceReason] = useState('');
  const [replaceLoading, setReplaceLoading] = useState(false);

  const { guard: guardRenew } = useUnsavedChanges(renewData, showRenewModal);
  const { guard: guardReplace } = useUnsavedChanges([replaceItems, replaceReason], showReplaceModal);
  const { guard: guardSimRenew } = useUnsavedChanges(simRenewData, showSimRenewModal);
  const { guard: guardEdit } = useUnsavedChanges(editData, showEditModal);
  const { guard: guardSimOption } = useUnsavedChanges(newSimValue, showSimModal);
  const { guard: guardReassign } = useUnsavedChanges(reassignForm, showReassignModal);

  const getSimQuota = () => {
    if (!quotaInfo) return null;
    const availableMap = quotaInfo.availableQuota || {};
    const totalMap = quotaInfo.totalQuota || {};
    const usedMap = quotaInfo.usedQuota || {};

    let totalSimInvoiced = 0;
    let totalSimUsed = 0;
    let totalSimAvailable = 0;

    Object.keys(totalMap).forEach(key => {
      if (key.toLowerCase().includes('sim') || quotaInfo.deviceTypeMap?.[key] === 'sim') {
        totalSimInvoiced += Number(totalMap[key] || 0);
        totalSimUsed += Number(usedMap[key] || 0);
        totalSimAvailable += Number(availableMap[key] || 0);
      }
    });

    return { available: totalSimAvailable, total: totalSimInvoiced, used: totalSimUsed };
  };

  useEffect(() => {
    fetchDeviceDetails();
  }, [id]);

  useEffect(() => {
    if (showRenewModal && device) {
      let baseDate = new Date(device.expiry_date);
      const now = new Date();
      if (baseDate < now) baseDate = now;

      const d = new Date(baseDate);
      const val = parseInt(renewData.duration, 10);
      if (!isNaN(val)) {
        if (renewData.duration_type === 'days') d.setDate(d.getDate() + val);
        else if (renewData.duration_type === 'months') d.setMonth(d.getMonth() + val);
        else if (renewData.duration_type === 'years') d.setFullYear(d.getFullYear() + val);

        setCalculatedExpiry(d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }));
      }
    }
  }, [renewData, showRenewModal, device]);

  useEffect(() => {
    if (showSimRenewModal && device) {
      let baseDate = new Date(device.sim_expiry_date || new Date());
      const now = new Date();
      if (baseDate < now) baseDate = now;

      const d = new Date(baseDate);
      const val = parseInt(simRenewData.duration, 10);
      if (!isNaN(val)) {
        if (simRenewData.duration_type === 'days') d.setDate(d.getDate() + val);
        else if (simRenewData.duration_type === 'months') d.setMonth(d.getMonth() + val);
        else if (simRenewData.duration_type === 'years') d.setFullYear(d.getFullYear() + val);

        setCalculatedSimExpiry(d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }));
      }
    }
  }, [simRenewData, showSimRenewModal, device]);

  const fetchDeviceDetails = async () => {
    try {
      setLoading(true);
      const res = await axios.get(`${API_URL}/devices/${id}`, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });
      setDevice(res.data.device);
      setRenewals(res.data.renewals || []);
      setInstallationProject(res.data.installation_project || null);
      setInstallationSteps(res.data.installation_steps || []);
      setExistingCalibration(res.data.existing_calibration || null);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to fetch device details');
    } finally {
      setLoading(false);
    }
  };

  const handleRenew = async (e) => {
    e.preventDefault();
    setRenewLoading(true);
    try {
      await axios.post(`${API_URL}/devices/${id}/renew`, renewData, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });
      setShowRenewModal(false);
      fetchDeviceDetails(); // Refresh
    } catch (err) {
      showAlert(err.response?.data?.message || 'Failed to renew device');
    } finally {
      setRenewLoading(false);
    }
  };

  const handleSimRenew = async (e) => {
    e.preventDefault();
    setSimRenewLoading(true);
    try {
      await axios.post(`${API_URL}/devices/${id}/renew-sim`, simRenewData, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });
      setShowSimRenewModal(false);
      fetchDeviceDetails(); // Refresh
    } catch (err) {
      showAlert(err.response?.data?.message || 'Failed to renew SIM');
    } finally {
      setSimRenewLoading(false);
    }
  };

  const openToggleModal = () => {
    // Deactivate only returns the unit to stock (defective units go through Replace)
    setDeactivateForm({ reason: 'Returned', remarks: '' });
    setShowToggleModal(true);
  };

  const handleToggleStatus = async () => {
    // Deactivating returns the unit to stock and needs remarks
    const isDeactivating = device.is_active !== 0;
    if (isDeactivating && !deactivateForm.remarks.trim()) return showAlert('Enter remarks for deactivating this device');
    setToggleLoading(true);
    try {
      const payload = isDeactivating ? { reason: deactivateForm.reason, remarks: deactivateForm.remarks.trim() } : {};
      await axios.put(`${API_URL}/devices/${id}/toggle-status`, payload, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });
      setShowToggleModal(false);
      fetchDeviceDetails();
    } catch (err) {
      showAlert(err.response?.data?.message || 'Failed to toggle status');
    } finally {
      setToggleLoading(false);
    }
  };

  // Parts this device has, and the in-stock items each one may be replaced with (same model only;
  // customer-owned stock only for this customer)
  const replaceParts = device ? [
    ...(device.inventory_id ? [{ part: 'device', label: `Device / Tracker — ${device.device_name || 'Device'}` }] : []),
    ...(device.sim_number ? [{ part: 'sim', label: 'SIM Card' }] : [])
  ] : [];
  const replaceOptionsFor = (part) => {
    const forCustomer = (i) => i.ownership_type !== 'Customer Own Device' || String(i.customer_id) === String(device.customer_id);
    if (part === 'sim') {
      return replaceStock.sim
        .filter(s => forCustomer(s) && (!device.sim_model_id || String(s.device_id) === String(device.sim_model_id)))
        .map(s => ({ value: s.id, label: `${s.device_name || 'SIM'} — ${s.sim_number}${s.sim_provider ? ` (${s.sim_provider})` : ''}`, hsn: s.hsn_code || '' }));
    }
    return replaceStock.device
      .filter(i => forCustomer(i) && String(i.device_id) === String(device.device_id) && String(i.id) !== String(device.inventory_id))
      .map(i => ({ value: i.id, label: `${i.device_name} — ${i.imei_number || 'No IMEI'}${i.mac_id ? ` (MAC: ${i.mac_id})` : ''}${i.status === 'Refurbished' ? ' (Refurbished)' : ''}`, hsn: i.hsn_code || '' }));
  };
  const updateReplaceItem = (index, changes) => setReplaceItems(prev => prev.map((r, i) => (i === index ? { ...r, ...changes } : r)));
  const addReplaceItem = () => {
    const next = replaceParts.find(p => !replaceItems.some(r => r.part === p.part));
    if (next) setReplaceItems(prev => [...prev, { part: next.part, inventory_id: '', hsn_code: '' }]);
  };

  const openReplaceModal = async () => {
    setReplaceItems([]);
    setReplaceReason('');
    setShowReplaceModal(true);
    const headers = { Authorization: `Bearer ${localStorage.getItem('portal_token')}` };
    const [devRes, simRes] = await Promise.all([
      axios.get(`${API_URL}/inventory/available`, { headers }).catch(() => ({ data: [] })),
      device?.sim_number ? axios.get(`${API_URL}/inventory/available-sims`, { headers }).catch(() => ({ data: [] })) : Promise.resolve({ data: [] })
    ]);
    setReplaceStock({ device: devRes.data || [], sim: simRes.data || [] });
  };

  const closeReplaceModal = () => guardReplace(() => setShowReplaceModal(false));

  const handleReplaceDevice = async (e) => {
    e.preventDefault();
    if (!replaceReason.trim()) return showAlert('Enter the reason for the replacement');
    if (replaceItems.length === 0 || replaceItems.some(r => !r.inventory_id)) return showAlert('Select the replacement item for each added row');
    const deviceRow = replaceItems.find(r => r.part === 'device');
    const simRow = replaceItems.find(r => r.part === 'sim');
    setReplaceLoading(true);
    try {
      await axios.post(`${API_URL}/devices/${id}/replace`, {
        inventory_id: deviceRow?.inventory_id || null,
        hsn_code: deviceRow?.hsn_code.trim() || '',
        sim_inventory_id: simRow?.inventory_id || null,
        sim_hsn_code: simRow?.hsn_code.trim() || '',
        reason: replaceReason.trim()
      }, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
      });
      setShowReplaceModal(false);
      showAlert('Replaced. The old item is marked Defective.', 'success');
      fetchDeviceDetails();
    } catch (err) {
      showAlert(err.response?.data?.message || 'Failed to replace device');
    } finally {
      setReplaceLoading(false);
    }
  };

  const openReassignModal = async () => {
    setReassignForm({ technician_id: '', remarks: '' });
    setShowReassignModal(true);
    if (technicians.length > 0) return;
    try {
      const res = await axios.get(`${API_URL}/auth/users/assignable`, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });
      setTechnicians((res.data || []).filter(u => u.role === 'Technician'));
    } catch (err) {
      showAlert(err.response?.data?.message || 'Failed to load technicians');
    }
  };

  const handleReassign = async (e) => {
    e.preventDefault();
    if (!reassignForm.technician_id) return showAlert('Select a technician');
    setReassignLoading(true);
    try {
      await axios.put(`${API_URL}/projects/${installationProject.id}/reassign-technician`, { technician_id: reassignForm.technician_id, remarks: reassignForm.remarks.trim() }, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });
      setShowReassignModal(false);
      fetchDeviceDetails();
    } catch (err) {
      showAlert(err.response?.data?.message || 'Failed to reassign technician');
    } finally {
      setReassignLoading(false);
    }
  };


  const handleEditClick = async () => {
    setEditSimTouched(false);
    setEditData({
      customer_id: device.Customer_ID || '',
      truck_id: device.truck_id || '',
      sim_number: device.sim_number || '',
      sim_provider_id: device.sim_provider_name || '',
      sim_source_id: device.sim_source_name || '',
      sim_expiry_date: device.sim_expiry_date ? device.sim_expiry_date.split('T')[0] : '',
      bought_price: device.bought_price || '',
      sim_inventory_id: (device.sim_number && device.sim_source_name?.toLowerCase() === 'hexigo') ? 'current_sim' : ''
    });
    setShowEditModal(true);
    if (customers.length === 0) fetchEditOptions();
  };

  const fetchEditOptions = async () => {
    try {
      const token = localStorage.getItem('portal_token');
      const [custRes, simRes, simInvRes] = await Promise.all([
        axios.get(`${API_URL}/customers`, { headers: { Authorization: `Bearer ${token}` } }),
        axios.get(`${API_URL}/devices/sim-options`, { headers: { Authorization: `Bearer ${token}` } }),
        axios.get(`${API_URL}/inventory/available-sims`, { headers: { Authorization: `Bearer ${token}` } })
      ]);
      setCustomers(custRes.data?.data || custRes.data || []);
      setSimProviders(simRes.data.providers.map(p => ({ value: p, label: p })));
      setSimSources(simRes.data.sources.map(s => ({ value: s, label: s })));
      setSimInventoryItems(simInvRes.data || []);
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    if (editData.customer_id && showEditModal) {
      const token = localStorage.getItem('portal_token');
      axios.get(`${API_URL}/devices/trucks/${editData.customer_id}`, { headers: { Authorization: `Bearer ${token}` } })
        .then(res => setTrucks(res.data || []))
        .catch(err => console.error(err));

      const invParam = device?.portal_invoice_id ? `?invoiceId=${device.portal_invoice_id}` : '';
      axios.get(`${API_URL}/devices/available-quota/${editData.customer_id}${invParam}`, { headers: { Authorization: `Bearer ${token}` } })
        .then(res => setQuotaInfo(res.data))
        .catch(err => console.error('Failed to fetch quota:', err));
    } else {
      setTrucks([]);
      setQuotaInfo(null);
    }
  }, [editData.customer_id, showEditModal, device?.portal_invoice_id]);

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (editData.sim_number && !isHexigoSource(editData.sim_source_id) && !isValidSimNumber(editData.sim_number)) {
      setEditSimTouched(true); // show the message under the field too
      showAlert(`Invalid SIM Number. ${SIM_NUMBER_HINT}`);
      return;
    }
    setEditLoading(true);
    try {
      await axios.put(`${API_URL}/devices/${id}`, editData, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });
      setShowEditModal(false);
      fetchDeviceDetails(); // Refresh
    } catch (err) {
      showAlert(err.response?.data?.message || 'Failed to update device');
    } finally {
      setEditLoading(false);
    }
  };

  const handleAddSimOption = async (e) => {
    e.preventDefault();
    setSimModalLoading(true);
    setSimModalError('');
    try {
      await axios.post(`${API_URL}/devices/sim-options`, { field: simModalType, newValue: newSimValue }, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });

      const newOption = { value: newSimValue, label: newSimValue };
      if (simModalType === 'provider') {
        setSimProviders(prev => [...prev, newOption]);
        setEditData(prev => ({ ...prev, sim_provider_id: newSimValue }));
      } else {
        setSimSources(prev => [...prev, newOption]);
        setEditData(prev => ({ ...prev, sim_source_id: newSimValue }));
      }

      setShowSimModal(false);
      setNewSimValue('');
    } catch (err) {
      setSimModalError(err.response?.data?.message || 'Failed to add SIM option');
    } finally {
      setSimModalLoading(false);
    }
  };

  if (loading) {
    return (
      <SkeletonLoader type="detail" />
    );
  }

  if (error || !device) {
    return <div className="alert alert-danger m-4">{error || 'Device not found'}</div>;
  }

  const canReassign = installationProject?.status === 'Assigned' && (
    user?.role === 'Project Coordinator' || ['Admin', 'Super Admin'].includes(user?.role) || String(user?.id) === String(installationProject?.coordinator_id)
  );

  const expiryDate = new Date(device.expiry_date);
  const now = new Date();
  const expiryDays = Math.ceil((expiryDate - now) / (1000 * 60 * 60 * 24));

  // Deactivated, returned to stock and since assigned to another project: can't be reactivated
  const reassignedElsewhere = device.is_active === 0 && Number(device.inventory_in_use_elsewhere) === 1;

  const invStatus = String(device.invoice_status || '').toLowerCase();
  const isDeclined = invStatus === 'declined' || invStatus === 'rejected' || device.status === 'Declined';

  let status = 'Active';
  let badgeClass = 'bg-success text-white';
  if (isDeclined) {
    status = 'Declined';
    badgeClass = 'bg-danger text-white';
  } else if (device.is_active === 0) {
    status = 'Inactive';
    badgeClass = 'bg-secondary text-white';
  } else if (expiryDate < now) {
    status = 'Expired';
    badgeClass = 'bg-danger text-white';
  } else if (expiryDays <= 30) {
    status = 'Expiring Soon';
    badgeClass = 'bg-warning text-dark';
  }

  return (
    <div className="container-fluid py-4 max-w-5xl">
      <button className="btn btn-link text-decoration-none text-muted p-0 mb-4 d-flex align-items-center gap-2" onClick={() => navigate('/devices')}>
        <ArrowLeft size={16} /> Back to Devices
      </button>

      <div className="d-flex justify-content-between align-items-start mb-4">
        <div>
          <div className="d-flex align-items-center gap-3 mb-1">
            <h2 className="fw-extrabold mb-0">{device.device_name}</h2>
            <span className={`badge ${badgeClass} px-3 py-2 rounded-pill`} style={{ fontSize: '0.85rem' }}>{status}</span>
          </div>
          <p className="text-muted mb-0">IMEI: <span className="fw-semibold text-dark">{device.imei_number}</span></p>
          {reassignedElsewhere && (
            <small className="text-danger fw-semibold d-block mt-1">This unit has been assigned to another project, so this device can't be activated again.</small>
          )}
        </div>

        <div className="d-flex gap-2">
          {checkPermission('devices.edit') && device.is_active !== 0 && (device.inventory_id || device.sim_number) && (
            <button className="btn btn-outline-warning d-flex align-items-center gap-2" onClick={openReplaceModal}>
              <RefreshCw size={18} />
              <span className="d-none d-md-inline">Replace</span>
            </button>
          )}
          {checkPermission('devices.edit') && !reassignedElsewhere && (
            <button className={`btn btn-outline-${device.is_active === 0 ? 'success' : 'secondary'} d-flex align-items-center gap-2`} onClick={openToggleModal}>
              {device.is_active === 0 ? <CheckCircle size={18} /> : <Ban size={18} />}
              <span className="d-none d-md-inline">{device.is_active === 0 ? 'Activate' : 'Deactivate'}</span>
            </button>
          )}
          {device.is_active !== 0 && checkPermission('devices.edit') && (
            <button className="btn btn-outline-primary d-flex align-items-center gap-2" onClick={handleEditClick}>
              <Edit size={18} />
              <span className="d-none d-md-inline">Edit Device</span>
            </button>
          )}
        </div>
      </div>

      <div className="row g-4 mb-4">
        <div className="col-12 col-md-4">
          <div className="glass-card rounded-4 border p-4 h-100">
            <div className="d-flex align-items-center gap-2 mb-3 text-primary">
              <Cpu size={20} />
              <h6 className="fw-bold mb-0">Device Information</h6>
            </div>
            <ul className="list-unstyled mb-0 d-flex flex-column gap-3">
              <div><small className="text-muted d-block">Device Type</small><span className="fw-semibold">{device.device_type_name || '-'}</span></div>
              <div><small className="text-muted d-block">Assigned Customer</small><span className="fw-semibold">{device.customer_name || 'Unassigned'}</span></div>
              <div><small className="text-muted d-block">Truck Number</small><span className="fw-semibold">{device.truck_number || '-'}</span></div>
              <div><small className="text-muted d-block">Bought Price</small><span className="fw-semibold">{device.bought_price ? `₹${device.bought_price}` : '-'}</span></div>
            </ul>
          </div>
        </div>

        <div className="col-12 col-md-4">
          <div className="glass-card rounded-4 border p-4 h-100">
            <div className="d-flex align-items-center gap-2 mb-3 text-info">
              <Smartphone size={20} />
              <h6 className="fw-bold mb-0">SIM Information</h6>
            </div>
            <ul className="list-unstyled mb-0 d-flex flex-column gap-3">
              <div><small className="text-muted d-block">SIM Number</small><span className="fw-semibold">{device.sim_number || '-'}</span></div>
              <div><small className="text-muted d-block">Provider</small><span className="fw-semibold">{device.sim_provider_name || '-'}</span></div>
              <div><small className="text-muted d-block">Source</small><span className="fw-semibold">{device.sim_source_name || '-'}</span></div>
              <div><small className="text-muted d-block">SIM Expiry Date</small><span className="fw-semibold">{device.sim_expiry_date ? new Date(device.sim_expiry_date).toLocaleDateString() : '-'}</span></div>
            </ul>
          </div>
        </div>

        <div className="col-12 col-md-4">
          <div className="glass-card rounded-4 border p-4 h-100">
            <div className="d-flex align-items-center gap-2 mb-3 text-success">
              <Calendar size={20} />
              <h6 className="fw-bold mb-0">Subscription Information</h6>
            </div>
            <ul className="list-unstyled mb-0 d-flex flex-column gap-3">
              <div><small className="text-muted d-block">Purchase Date</small><span className="fw-semibold">{new Date(device.purchase_date).toLocaleDateString()}</span></div>
              <div>
                <small className="text-muted d-block">Expiry Date</small>
                <span className={`fw-bold ${expiryDate < now ? 'text-danger' : ''}`}>
                  {new Date(device.expiry_date).toLocaleDateString()}
                </span>
              </div>
              {device.is_active !== 0 && (
                <div>
                  <small className="text-muted d-block">Status</small>
                  {expiryDays > 0 ? (
                    <span className={`fw-semibold ${expiryDays <= 30 ? 'text-warning' : 'text-success'}`}>
                      Expires in {expiryDays} days
                    </span>
                  ) : (
                    <span className="fw-bold text-danger">
                      Expired {Math.abs(expiryDays)} days ago
                    </span>
                  )}
                </div>
              )}
            </ul>
          </div>
        </div>
      </div>

      {/* Installation Workflow & Steps Section */}
      <div className="glass-card rounded-4 border p-3 p-sm-4 mb-4">
        <div className="d-flex align-items-center justify-content-between mb-3 mb-sm-4 flex-wrap gap-2">
          <div className="d-flex align-items-center gap-2 text-primary" style={{ minWidth: 0 }}>
            <CheckCircle2 size={20} className="flex-shrink-0" />
            <h5 className="fw-bold mb-0">Installation Workflow Steps</h5>
          </div>
          {installationProject && (
            <div className="d-flex align-items-center flex-wrap gap-2" style={{ minWidth: 0, maxWidth: '100%' }}>
              <span className="badge bg-primary-subtle text-primary border border-primary-subtle px-2.5 py-1 rounded-pill text-wrap text-start" style={{ fontSize: '0.75rem', overflowWrap: 'anywhere' }}>
                Vehicle: {installationProject.truck_number || 'Assigned Truck'}
              </span>
              {installationProject.technician_name && (
                <span className="badge bg-secondary-subtle text-secondary border border-secondary-subtle px-2.5 py-1 rounded-pill text-wrap text-start" style={{ fontSize: '0.75rem', overflowWrap: 'anywhere' }}>
                  Technician: {installationProject.technician_name}
                </span>
              )}
              {canReassign && (
                <button type="button" className="btn btn-sm btn-outline-primary rounded-pill d-flex align-items-center gap-1 py-0.5 px-2.5 fw-semibold text-nowrap" style={{ fontSize: '0.75rem', minHeight: 0 }} onClick={openReassignModal}>
                  <RefreshCw size={12} /> Reassign
                </button>
              )}
            </div>
          )}
        </div>

        {installationSteps && installationSteps.length > 0 ? (
          <div className="d-flex flex-column gap-3">
            {installationSteps.map((step, idx) => {
              const isDone = isStepDone(step);

              return (
                <div
                  key={step.flow_step_id || idx}
                  className={`p-3.5 rounded-3 border transition-all ${isDone ? 'bg-success-subtle border-success-subtle' : 'bg-white border-light-subtle'
                    }`}
                  style={{
                    backgroundColor: isDone ? '#f0fdf4' : '#ffffff',
                    borderColor: isDone ? '#bbf7d0' : '#eaecf0'
                  }}
                >
                  <div className="d-flex align-items-start justify-content-between gap-3 flex-wrap">
                    <div className="d-flex align-items-start gap-3">
                      {/* Step Index Badge */}
                      <div
                        className={`rounded-circle d-flex align-items-center justify-content-center fw-bold flex-shrink-0 mt-0.5 ${isDone ? 'bg-success text-white' : 'bg-secondary-subtle text-secondary'
                          }`}
                        style={{ width: '28px', height: '28px', fontSize: '0.8rem' }}
                      >
                        {isDone ? <CheckCircle2 size={16} /> : idx + 1}
                      </div>

                      <div>
                        <div className="d-flex align-items-center gap-2">
                          <h6 className="fw-bold text-dark mb-0" style={{ fontSize: '0.9rem' }}>
                            {step.step_name}
                          </h6>
                          {step.is_fuel_calibration ? (
                            <span className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle px-2 py-0.5 rounded-pill" style={{ fontSize: '0.68rem' }}>
                              Fuel Calibration
                            </span>
                          ) : null}
                        </div>

                        {step.file_description && (
                          <small className="text-muted d-block mt-0.5" style={{ fontSize: '0.78rem' }}>
                            {step.file_description}
                          </small>
                        )}

                        {step.step_remarks && (
                          <div className="text-dark small mt-1.5 p-2 rounded-2 bg-white border" style={{ fontSize: '0.78rem', borderColor: '#e2e8f0' }}>
                            <strong>Technician Remarks:</strong> {step.step_remarks}
                          </div>
                        )}

                        {isDone && step.step_completed_at && (
                          <small className="text-muted d-block mt-1" style={{ fontSize: '0.72rem' }}>
                            <Clock size={12} className="me-1" />
                            Completed on: {new Date(step.step_completed_at).toLocaleString()}
                          </small>
                        )}
                      </div>
                    </div>

                    {/* Status Badge, Proof Photo & Update Button */}
                    <div className="d-flex align-items-center gap-2 flex-wrap flex-shrink-0 ms-auto">
                      <span className={`badge px-2.5 py-1.5 rounded-pill fw-semibold ${isDone ? 'bg-success text-white' : 'bg-secondary-subtle text-secondary'
                        }`} style={{ fontSize: '0.75rem' }}>
                        {isDone ? 'Completed' : 'Pending'}
                      </span>

                      {step.step_file_url && (
                        <button
                          className="btn btn-sm btn-outline-primary rounded-pill px-3 py-1.5 fw-semibold d-inline-flex align-items-center gap-1.5"
                          style={{ fontSize: '0.75rem', whiteSpace: 'nowrap' }}
                          onClick={() => setLightboxImage({
                            url: step.step_file_url,
                            title: step.step_name,
                            remarks: step.step_remarks,
                            technician: installationProject?.technician_name
                          })}
                        >
                          <Camera size={13} /> View Photo
                        </button>
                      )}
                      <button
                        className="btn btn-sm btn-primary rounded-pill px-3 py-1.5 fw-semibold d-inline-flex align-items-center gap-1.5 shadow-xs"
                        style={{ fontSize: '0.75rem', whiteSpace: 'nowrap' }}
                        onClick={() => openUpdateStepModal(step)}
                      >
                        <Edit size={13} /> Update Step
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="text-center py-4 px-3 text-muted bg-light rounded-3 border border-dashed">
            <Info size={24} className="opacity-50 mb-1" />
            <p className="small mb-0">No specific installation steps recorded for this device.</p>
          </div>
        )}
      </div>

      <div className="glass-card rounded-4 border p-4">
        <div className="d-flex align-items-center gap-2 mb-4">
          <Activity size={20} className="text-secondary" />
          <h5 className="fw-bold mb-0">Device Timeline</h5>
        </div>

        <div className="timeline position-relative ms-3 border-start border-2 border-primary-subtle pb-2">

          <div className="position-relative ps-4 py-2 mb-3">
            <div className="position-absolute bg-primary rounded-circle" style={{ width: '12px', height: '12px', left: '-7px', top: '16px' }}></div>
            <div className="text-muted" style={{ fontSize: '0.8rem' }}><Clock size={12} className="me-1" />{device.purchase_date ? new Date(device.purchase_date).toLocaleString() : '-'}</div>
            <div className="fw-bold text-dark mt-1">Device Registered</div>
            <div className="text-muted" style={{ fontSize: '0.85rem' }}>Initial Subscription</div>
          </div>

          {[...renewals].reverse().map(r => {
            const isSim = r.renewal_type === 'sim';
            return (
              <div key={r.id} className="position-relative ps-4 py-2 mb-3">
                <div className={`position-absolute ${isSim ? 'bg-info' : 'bg-success'} rounded-circle`} style={{ width: '12px', height: '12px', left: '-7px', top: '16px' }}></div>
                <div className="text-muted" style={{ fontSize: '0.8rem' }}><Clock size={12} className="me-1" />{new Date(r.renewal_date).toLocaleString()}</div>
                <div className="fw-bold text-dark mt-1">{isSim ? 'SIM Renewed' : 'Subscription Renewed'}</div>
                <div className="text-muted" style={{ fontSize: '0.85rem' }}>Extended by {r.duration} {r.duration_type}. New Expiry: {new Date(r.new_expiry_date).toLocaleDateString()}</div>
              </div>
            );
          })}

        </div>
      </div>

      {/* RENEW MODAL */}
      {showRenewModal && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content border-0 rounded-4 shadow-lg modal-content-premium">
              <div className="modal-header border-bottom">
                <h5 className="modal-title fw-extrabold">Renew Device Subscription</h5>
                <button type="button" className="btn-close" onClick={() => guardRenew(() => setShowRenewModal(false))}></button>
              </div>
              <form onSubmit={handleRenew}>
                <div className="modal-body p-4">

                  <div className="alert alert-info rounded-3 border-0 mb-4 d-flex gap-3 align-items-start">
                    <CalendarDays className="text-info mt-1" size={20} />
                    <div>
                      <div className="fw-bold mb-1">Current Expiry: {new Date(device.expiry_date).toLocaleDateString()}</div>
                      <small>The new duration will be added to {expiryDate < now ? "today's date (since it is already expired)" : "the current expiry date"}.</small>
                    </div>
                  </div>

                  <div className="row g-3 mb-4">
                    <div className="col-4">
                      <label className="form-label text-muted fw-semibold">Add Duration <span className="text-danger">*</span></label>
                      <input type="number" className="form-control form-control-premium" value={renewData.duration} onChange={(e) => setRenewData({ ...renewData, duration: e.target.value })} required min="1" />
                    </div>
                    <div className="col-4">
                      <label className="form-label text-muted fw-semibold">Type <span className="text-danger">*</span></label>
                      <select className="form-select form-control-premium" value={renewData.duration_type} onChange={(e) => setRenewData({ ...renewData, duration_type: e.target.value })} required>
                        <option value="days">Days</option>
                        <option value="months">Months</option>
                        <option value="years">Years</option>
                      </select>
                    </div>
                    <div className="col-4">
                      <label className="form-label text-muted fw-semibold">Price</label>
                      <input type="number" className="form-control form-control-premium" value={renewData.price} onChange={(e) => setRenewData({ ...renewData, price: e.target.value })} placeholder="₹" />
                    </div>
                  </div>

                  <div className="bg-success-subtle p-3 rounded-3 border border-success text-center">
                    <div className="text-success fw-semibold mb-1" style={{ fontSize: '0.85rem' }}>Calculated New Expiry Date</div>
                    <div className="fw-black text-success fs-4">{calculatedExpiry ? new Date(calculatedExpiry).toLocaleDateString() : '---'}</div>
                  </div>

                </div>
                <div className="modal-footer border-top">
                  <button type="button" className="btn btn-secondary px-4" onClick={() => guardRenew(() => setShowRenewModal(false))}>Cancel</button>
                  <button type="submit" className="btn btn-success px-4 d-flex align-items-center gap-2" disabled={renewLoading}>
                    {renewLoading ? <span className="spinner-border spinner-border-sm" /> : <RefreshCw size={16} />}
                    <span>Confirm Renewal</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* SIM RENEW MODAL */}
      {showSimRenewModal && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content border-0 rounded-4 shadow-lg modal-content-premium">
              <div className="modal-header border-bottom">
                <h5 className="modal-title fw-extrabold">Renew SIM</h5>
                <button type="button" className="btn-close" onClick={() => guardSimRenew(() => setShowSimRenewModal(false))}></button>
              </div>
              <form onSubmit={handleSimRenew}>
                <div className="modal-body p-4">

                  <div className="alert alert-info rounded-3 border-0 mb-4 d-flex gap-3 align-items-start">
                    <CalendarDays className="text-info mt-1" size={20} />
                    <div>
                      <div className="fw-bold mb-1">Current SIM Expiry: {device.sim_expiry_date ? new Date(device.sim_expiry_date).toLocaleDateString() : 'None'}</div>
                      <small>The new duration will be added to the current expiry date.</small>
                    </div>
                  </div>

                  <div className="row g-3 mb-4">
                    <div className="col-4">
                      <label className="form-label text-muted fw-semibold">Add Duration <span className="text-danger">*</span></label>
                      <input type="number" className="form-control form-control-premium" value={simRenewData.duration} onChange={(e) => setSimRenewData({ ...simRenewData, duration: e.target.value })} required min="1" />
                    </div>
                    <div className="col-4">
                      <label className="form-label text-muted fw-semibold">Type <span className="text-danger">*</span></label>
                      <select className="form-select form-control-premium" value={simRenewData.duration_type} onChange={(e) => setSimRenewData({ ...simRenewData, duration_type: e.target.value })} required>
                        <option value="days">Days</option>
                        <option value="months">Months</option>
                        <option value="years">Years</option>
                      </select>
                    </div>
                    <div className="col-4">
                      <label className="form-label text-muted fw-semibold">Price</label>
                      <input type="number" className="form-control form-control-premium" value={simRenewData.price} onChange={(e) => setSimRenewData({ ...simRenewData, price: e.target.value })} placeholder="₹" />
                    </div>
                  </div>

                  <div className="bg-info-subtle p-3 rounded-3 border border-info text-center">
                    <div className="text-info fw-semibold mb-1" style={{ fontSize: '0.85rem' }}>Calculated New Expiry Date</div>
                    <div className="fw-black text-info fs-4">{calculatedSimExpiry ? new Date(calculatedSimExpiry).toLocaleDateString() : '---'}</div>
                  </div>

                </div>
                <div className="modal-footer border-top">
                  <button type="button" className="btn btn-secondary px-4" onClick={() => guardSimRenew(() => setShowSimRenewModal(false))}>Cancel</button>
                  <button type="submit" className="btn btn-info text-white px-4 d-flex align-items-center gap-2" disabled={simRenewLoading}>
                    {simRenewLoading ? <span className="spinner-border spinner-border-sm" /> : <Smartphone size={16} />}
                    <span>Confirm SIM Renewal</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* EDIT MODAL */}
      {showEditModal && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}>
          <div className="modal-dialog modal-dialog-centered modal-lg">
            <div className="modal-content border-0 rounded-4 shadow-lg modal-content-premium">
              <div className="modal-header border-bottom">
                <h5 className="modal-title fw-extrabold">Edit Device Information – {device.device_name}</h5>
                <button type="button" className="btn-close" onClick={() => guardEdit(() => setShowEditModal(false))}></button>
              </div>
              <form onSubmit={handleEditSubmit}>
                <div className="modal-body p-4">
                  {/* Which device is being edited */}
                  <div className="d-flex flex-wrap gap-4 p-3 mb-4 bg-light rounded-3 border" style={{ fontSize: '0.85rem' }}>
                    <div><small className="text-muted d-block">Device</small><span className="fw-bold">{device.device_name || '-'}</span></div>
                    <div><small className="text-muted d-block">IMEI</small><span className="fw-bold">{device.imei_number || '-'}</span></div>
                    <div><small className="text-muted d-block">Device Type</small><span className="fw-bold">{device.device_type_name || '-'}</span></div>
                    {device.sim_number && (
                      <div><small className="text-muted d-block">SIM Number</small><span className="fw-bold">{device.sim_number}</span></div>
                    )}
                  </div>
                  <div className="row g-3">
                    <div className="col-md-6">
                      <label className="form-label text-muted fw-semibold">Customer Assignee</label>
                      <Select
                        options={customers.map(c => ({ value: c.id, label: c.Name }))}
                        value={customers.map(c => ({ value: c.id, label: c.Name })).find(o => o.value == editData.customer_id)
                          // /customers is paginated, so the device's customer may not be in the loaded page
                          || (editData.customer_id ? { value: editData.customer_id, label: device.customer_name || editData.customer_id } : null)}
                        onChange={(option) => setEditData({ ...editData, customer_id: option ? option.value : '', truck_id: '' })}
                        placeholder="Unassigned"
                        isDisabled={true}
                        menuPortalTarget={document.body}
                        styles={{ menuPortal: base => ({ ...base, zIndex: 9999 }) }}
                      />
                    </div>
                    <div className="col-md-6">
                      <label className="form-label text-muted fw-semibold">Assigned Truck</label>
                      <Select
                        options={trucks.map(t => ({ value: t.id, label: t.truck_number || t['Truck Number'] }))}
                        value={trucks.map(t => ({ value: t.id, label: t.truck_number || t['Truck Number'] })).find(o => o.value == editData.truck_id) || null}
                        onChange={(option) => setEditData({ ...editData, truck_id: option ? option.value : '' })}
                        placeholder={editData.customer_id ? 'Select Truck...' : 'Select a customer first'}
                        isDisabled={!editData.customer_id}
                        isClearable
                        menuPortalTarget={document.body}
                        styles={{ menuPortal: base => ({ ...base, zIndex: 9999 }) }}
                      />
                    </div>
                    <div className="col-md-6">
                      <label className="form-label text-muted fw-semibold">SIM Source</label>
                      <Select
                        options={simSources}
                        value={simSources.find(o => o.value === editData.sim_source_id) || null}
                        onChange={(option) => {
                          const val = option ? option.value : '';
                          setEditData({
                            ...editData,
                            sim_source_id: val,
                            sim_inventory_id: (val?.toLowerCase() === 'hexigo' && device.sim_source_name?.toLowerCase() === 'hexigo') ? 'current_sim' : ''
                          });
                        }}
                        placeholder="Select Source..."
                        isClearable
                        menuPortalTarget={document.body}
                        styles={{ menuPortal: base => ({ ...base, zIndex: 9999 }) }}
                      />
                      {editData.sim_source_id?.toLowerCase() === 'hexigo' && (() => {
                        const simQuota = getSimQuota();
                        if (!simQuota) return null;
                        const isCurrentHexigo = device.sim_source_name?.toLowerCase() === 'hexigo';
                        const available = isCurrentHexigo ? simQuota.available + 1 : simQuota.available;
                        return (
                          <div className="mt-1">
                            <span className="text-muted small">Hexigo SIM Quota: </span>
                            <span className={`fw-bold small ${available > 0 ? 'text-success' : 'text-danger'}`}>
                              {available} Available (Invoiced: {simQuota.total}, Assigned: {simQuota.used})
                            </span>
                            {available <= 0 && (
                              <div className="text-danger small mt-0.5 fw-semibold">
                                ⚠️ Customer has reached their invoiced Hexigo SIM quota limit.
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                    {editData.sim_source_id?.toLowerCase() === 'hexigo' && (() => {
                      const currentSimOption = (device.sim_number && device.sim_source_name?.toLowerCase() === 'hexigo') ? {
                        value: 'current_sim',
                        label: `${device.sim_number} (${device.sim_provider_name || 'Current'})`
                      } : null;
                      const availableSimOptions = simInventoryItems.map(i => ({ value: i.id, label: `${i.sim_number} (${i.sim_provider})` }));
                      const allSimOptions = currentSimOption ? [currentSimOption, ...availableSimOptions] : availableSimOptions;

                      return (
                        <div className="col-md-6">
                          <label className="form-label text-muted fw-semibold">Select SIM from Inventory</label>
                          <Select
                            options={allSimOptions}
                            value={allSimOptions.find(o => o.value === editData.sim_inventory_id) || null}
                            onChange={(option) => {
                              const isCurrent = option?.value === 'current_sim';
                              const selectedSim = isCurrent ? null : simInventoryItems.find(i => i.id === option?.value);
                              setEditData({
                                ...editData,
                                sim_inventory_id: option ? option.value : '',
                                sim_number: isCurrent ? device.sim_number : (selectedSim ? selectedSim.sim_number : editData.sim_number),
                                sim_provider_id: isCurrent ? device.sim_provider_name : (selectedSim ? selectedSim.sim_provider : editData.sim_provider_id)
                              });
                            }}
                            placeholder="Search available SIMs..."
                            isClearable
                            menuPortalTarget={document.body}
                            styles={{ menuPortal: base => ({ ...base, zIndex: 9999 }) }}
                          />
                        </div>
                      );
                    })()}
                    <div className="col-md-6">
                      <label className="form-label text-muted fw-semibold">SIM Number</label>
                      {(() => {
                        const hexigo = isHexigoSource(editData.sim_source_id);
                        const simInvalid = !hexigo && showSimNumberError(editData.sim_number, editSimTouched);
                        return (
                          <>
                            <input
                              type="tel"
                              inputMode="tel"
                              maxLength={14}
                              className={`form-control form-control-premium ${hexigo ? 'bg-light' : ''} ${simInvalid ? 'is-invalid' : ''}`}
                              value={editData.sim_number}
                              onChange={(e) => setEditData({ ...editData, sim_number: cleanSimNumberInput(e.target.value).replace(/,/g, '') })}
                              onBlur={() => setEditSimTouched(true)}
                              placeholder="Enter number"
                              readOnly={hexigo}
                              aria-invalid={simInvalid}
                            />
                            {simInvalid && <div className="invalid-feedback">{SIM_NUMBER_HINT}</div>}
                          </>
                        );
                      })()}
                    </div>
                    <div className="col-md-6">
                      <div className="d-flex justify-content-between align-items-center mb-1">
                        <label className="form-label text-muted fw-semibold mb-0">SIM Provider</label>
                        {editData.sim_source_id?.toLowerCase() !== 'hexigo' && (
                          <button type="button" className="btn btn-sm btn-link p-0 text-decoration-none d-flex align-items-center gap-1" onClick={() => { setSimModalType('provider'); setSimModalError(''); setShowSimModal(true); }}>
                            <Plus size={14} /> Add New
                          </button>
                        )}
                      </div>
                      <Select
                        options={simProviders}
                        value={simProviders.find(o => o.value === editData.sim_provider_id) || null}
                        onChange={(option) => setEditData({ ...editData, sim_provider_id: option ? option.value : '' })}
                        placeholder="Select Provider..."
                        isClearable={editData.sim_source_id?.toLowerCase() !== 'hexigo'}
                        isDisabled={editData.sim_source_id?.toLowerCase() === 'hexigo'}
                        menuPortalTarget={document.body}
                        styles={{ menuPortal: base => ({ ...base, zIndex: 9999 }) }}
                      />
                    </div>
                    <div className="col-md-6">
                      <label className="form-label text-muted fw-semibold">SIM Expiry Date</label>
                      <input type="date" className="form-control form-control-premium" value={editData.sim_expiry_date} onChange={(e) => setEditData({ ...editData, sim_expiry_date: e.target.value })} />
                    </div>
                    <div className="col-md-6">
                      <label className="form-label text-muted fw-semibold">Bought Price (₹)</label>
                      {/* Project Coordinators can see the bought price but not change it */}
                      <input type="number" className="form-control form-control-premium" value={editData.bought_price} onChange={(e) => setEditData({ ...editData, bought_price: e.target.value })} placeholder="Price" disabled={user?.role === 'Project Coordinator'} />
                    </div>
                  </div>
                </div>
                <div className="modal-footer border-top">
                  <button type="button" className="btn btn-secondary px-4" onClick={() => guardEdit(() => setShowEditModal(false))}>Cancel</button>
                  <button type="submit" className="btn btn-primary px-4 d-flex align-items-center gap-2" disabled={editLoading}>
                    {editLoading ? <span className="spinner-border spinner-border-sm" /> : <Save size={16} />}
                    <span>Save Changes</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* REPLACE DEVICE MODAL */}
      {showReplaceModal && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}>
          <div className="modal-dialog modal-dialog-centered">
            <form className="modal-content border-0 rounded-4 shadow-lg modal-content-premium" onSubmit={handleReplaceDevice}>
              <div className="modal-header border-bottom p-4">
                <h5 className="modal-title fw-extrabold d-flex align-items-center gap-2">
                  <RefreshCw size={20} className="text-warning" /> Replace Device
                </h5>
                <button type="button" className="btn-close" onClick={closeReplaceModal}></button>
              </div>
              <div className="modal-body p-4">
                <p className="text-muted mb-3">
                  Replace <strong>{device.device_name}</strong>{device.imei_number ? ` (IMEI ${device.imei_number})` : ''} {device.sim_number ? ' or its SIM' : ''} with an in-stock replacement of the same model. The replacement takes over this device's truck, customer and subscription.
                </p>
                <label className="form-label small fw-semibold mb-2">Reason</label>
                <div className="p-3 rounded-3 border border-danger bg-danger bg-opacity-10 mb-3">
                  <div className="fw-bold text-danger">Defective</div>
                  <small className="text-muted">The old unit is marked Defective and listed under Inventory → Defective</small>
                </div>
                <div className="mb-3">
                  <label className="form-label small fw-semibold mb-1">Reason <span className="text-danger">*</span></label>
                  <textarea
                    className="form-control form-control-premium"
                    rows="2"
                    placeholder="e.g. Device not powering on, GPS not locking..."
                    value={replaceReason}
                    onChange={e => setReplaceReason(e.target.value)}
                    required
                  />
                </div>

                {replaceItems.map((row, index) => {
                  const options = replaceOptionsFor(row.part);
                  // A row can switch to its own part or one no other row has taken
                  const partChoices = replaceParts.filter(p => p.part === row.part || !replaceItems.some(r => r.part === p.part));
                  return (
                    <div key={row.part} className="border rounded-3 p-3 bg-light mb-3 position-relative">
                      <button type="button" className="btn-close position-absolute top-0 end-0 m-2" style={{ fontSize: '0.6rem' }} onClick={() => setReplaceItems(prev => prev.filter((_, i) => i !== index))} disabled={replaceLoading}></button>
                      <div className="mb-3">
                        <label className="form-label small fw-semibold mb-1">Product Type</label>
                        <select
                          className="form-select form-control-premium"
                          value={row.part}
                          onChange={e => updateReplaceItem(index, { part: e.target.value, inventory_id: '', hsn_code: '' })}
                        >
                          {partChoices.map(p => <option key={p.part} value={p.part}>{p.label}</option>)}
                        </select>
                      </div>
                      <div className="mb-3">
                        <label className="form-label small fw-semibold mb-1">Select Item from Inventory Catalog <span className="text-danger">*</span></label>
                        <Select
                          options={options}
                          value={options.find(o => o.value === row.inventory_id) || null}
                          onChange={opt => updateReplaceItem(index, { inventory_id: opt ? opt.value : '', hsn_code: opt ? opt.hsn : '' })}
                          placeholder="Search in-stock items..."
                          noOptionsMessage={() => (row.part === 'sim' ? 'No in-stock SIMs of this model' : `No in-stock ${device.device_name || 'units'} available`)}
                          isClearable
                          menuPortalTarget={document.body}
                          styles={{ menuPortal: base => ({ ...base, zIndex: 9999 }) }}
                        />
                      </div>
                      <div>
                        <label className="form-label small fw-semibold mb-1">HSN / SAC Code</label>
                        <input
                          type="text"
                          className="form-control form-control-premium"
                          placeholder="Enter HSN / SAC code"
                          value={row.hsn_code}
                          onChange={e => updateReplaceItem(index, { hsn_code: e.target.value })}
                        />
                      </div>
                    </div>
                  );
                })}

                {replaceItems.length < replaceParts.length && (
                  <button type="button" className="btn btn-outline-primary w-100 d-flex align-items-center justify-content-center gap-2 fw-semibold mb-3" onClick={addReplaceItem} disabled={replaceLoading}>
                    <Plus size={16} /> Add New Item
                  </button>
                )}

                {replaceItems.length > 0 && (
                  <div className="d-flex justify-content-end gap-2">
                    <button type="button" className="btn btn-secondary px-3 fw-semibold" onClick={() => setReplaceItems([])} disabled={replaceLoading}>Cancel</button>
                    <button type="submit" className="btn btn-primary px-3 fw-bold d-flex align-items-center gap-2" disabled={replaceLoading || !replaceReason.trim() || replaceItems.some(r => !r.inventory_id)}>
                      {replaceLoading && <span className="spinner-border spinner-border-sm"></span>}
                      <span>Create Item</span>
                    </button>
                  </div>
                )}
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* TOGGLE STATUS MODAL */}
      {showToggleModal && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content border-0 rounded-4 shadow-lg modal-content-premium">
              <div className="modal-header border-bottom p-4">
                <h5 className="modal-title fw-extrabold d-flex align-items-center gap-2">
                  {device.is_active === 0 ? <CheckCircle size={20} className="text-success" /> : <Ban size={20} className="text-secondary" />}
                  {device.is_active === 0 ? 'Activate Device' : 'Deactivate Device'}
                </h5>
                <button type="button" className="btn-close" onClick={() => setShowToggleModal(false)}></button>
              </div>
              <div className="modal-body p-4">
                <p className={`text-muted ${device.is_active === 0 ? 'mb-0' : 'mb-3'}`}>
                  Are you sure you want to {device.is_active === 0 ? 'activate' : 'deactivate'} <strong>{device.device_name}</strong>?
                  {device.is_active !== 0 && " This will hide it from active device counts."}
                </p>
                {device.is_active !== 0 && (
                  <>
                    <label className="form-label small fw-semibold mb-2">Reason</label>
                    <div className="p-3 rounded-3 border border-success bg-success bg-opacity-10 mb-3">
                      <div className="fw-bold text-success">Returned</div>
                      <small className="text-muted">Inventory status → In Stock. For a defective unit, use Replace instead.</small>
                    </div>
                    <label className="form-label small fw-semibold mb-1">Remarks <span className="text-danger">*</span></label>
                    <textarea
                      className="form-control form-control-premium"
                      rows="2"
                      placeholder="Add any notes about this device..."
                      value={deactivateForm.remarks}
                      onChange={e => setDeactivateForm(prev => ({ ...prev, remarks: e.target.value }))}
                      required
                    />
                  </>
                )}
              </div>
              <div className="modal-footer border-top p-4 bg-light rounded-bottom-4">
                <button type="button" className="btn btn-secondary px-4 fw-semibold" onClick={() => setShowToggleModal(false)} disabled={toggleLoading}>Cancel</button>
                <button type="button" className={`btn btn-${device.is_active === 0 ? 'success' : 'secondary'} px-4 fw-bold d-flex align-items-center gap-2`} onClick={handleToggleStatus} disabled={toggleLoading || (device.is_active !== 0 && !deactivateForm.remarks.trim())}>
                  {toggleLoading && <span className="spinner-border spinner-border-sm"></span>}
                  <span>Yes, {device.is_active === 0 ? 'Activate' : 'Deactivate'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* REASSIGN TECHNICIAN MODAL */}
      {showReassignModal && installationProject && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}>
          <div className="modal-dialog modal-dialog-centered">
            <form className="modal-content border-0 rounded-4 shadow-lg modal-content-premium" onSubmit={handleReassign}>
              <div className="modal-header border-bottom p-4">
                <h5 className="modal-title fw-extrabold d-flex align-items-center gap-2">
                  <RefreshCw size={20} className="text-primary" /> Reassign Technician
                </h5>
                <button type="button" className="btn-close" onClick={() => guardReassign(() => setShowReassignModal(false))}></button>
              </div>
              <div className="modal-body p-4">
                <p className="text-muted small mb-3">
                  Current technician: <strong className="text-dark">{installationProject.technician_name || 'Unassigned'}</strong>. The project can be reassigned until the technician accepts it.
                </p>
                <label className="form-label small fw-semibold mb-1">New Technician <span className="text-danger">*</span></label>
                <Select
                  options={technicians.filter(t => String(t.id) !== String(installationProject.technician_id)).map(t => ({ value: t.id, label: technicianLabel(t) }))}
                  value={reassignForm.technician_id ? { value: reassignForm.technician_id, label: technicians.find(t => t.id === reassignForm.technician_id)?.name } : null}
                  onChange={opt => setReassignForm(prev => ({ ...prev, technician_id: opt ? opt.value : '' }))}
                  placeholder="Select Technician..."
                  isClearable
                  menuPortalTarget={document.body}
                  styles={{ menuPortal: base => ({ ...base, zIndex: 9999 }) }}
                />
                <label className="form-label small fw-semibold mb-1 mt-3">Remarks <span className="text-muted fw-normal">(optional)</span></label>
                <textarea
                  className="form-control form-control-premium"
                  rows="2"
                  placeholder="Reason for reassignment..."
                  value={reassignForm.remarks}
                  onChange={e => setReassignForm(prev => ({ ...prev, remarks: e.target.value }))}
                />
              </div>
              <div className="modal-footer border-top p-4 bg-light rounded-bottom-4">
                <button type="button" className="btn btn-secondary px-4 fw-semibold" onClick={() => guardReassign(() => setShowReassignModal(false))} disabled={reassignLoading}>Cancel</button>
                <button type="submit" className="btn btn-primary px-4 fw-bold d-flex align-items-center gap-2" disabled={reassignLoading || !reassignForm.technician_id}>
                  {reassignLoading && <span className="spinner-border spinner-border-sm"></span>}
                  <span>Reassign</span>
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* SIM OPTION MODAL */}
      {showSimModal && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1060 }}>
          <div className="modal-dialog modal-dialog-centered modal-sm">
            <div className="modal-content border-0 rounded-4 shadow-lg modal-content-premium">
              <div className="modal-header border-bottom p-4">
                <h5 className="modal-title fw-extrabold">Add {simModalType === 'provider' ? 'Provider' : 'Source'}</h5>
                <button type="button" className="btn-close" onClick={() => guardSimOption(() => setShowSimModal(false))}></button>
              </div>
              <form onSubmit={handleAddSimOption}>
                <div className="modal-body p-4">
                  {simModalError && <div className="alert alert-danger mb-3 py-2 px-3">{simModalError}</div>}
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Option Name <span className="text-danger">*</span></label>
                    <input type="text" className="form-control form-control-premium" value={newSimValue} onChange={(e) => setNewSimValue(e.target.value)} required placeholder="e.g. BSNL" />
                  </div>
                </div>
                <div className="modal-footer border-top p-4">
                  <button type="button" className="btn btn-secondary px-3" onClick={() => guardSimOption(() => setShowSimModal(false))}>Cancel</button>
                  <button type="submit" className="btn btn-primary px-3 d-flex align-items-center gap-2" disabled={simModalLoading}>
                    {simModalLoading && <span className="spinner-border spinner-border-sm" />}
                    <span>Add</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Lightbox Photo Preview Modal */}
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
                {lightboxImage.technician && <small className="text-muted">Technician: {lightboxImage.technician}</small>}
              </div>
              <button type="button" className="btn-close" onClick={() => setLightboxImage(null)} />
            </div>
            <div className="p-3 text-center bg-dark d-flex align-items-center justify-content-center" style={{ minHeight: '350px', maxHeight: '60vh' }}>
              <img src={lightboxImage.url} alt="Proof" className="img-fluid rounded" style={{ maxHeight: '55vh', objectFit: 'contain' }} />
            </div>
            <div className="p-3 bg-light border-top d-flex align-items-center justify-content-between">
              <div>
                {lightboxImage.remarks && <small className="text-dark d-block"><strong>Remarks:</strong> {lightboxImage.remarks}</small>}
              </div>
              <a href={lightboxImage.url} download target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-primary rounded-pill px-3.5 d-flex align-items-center gap-1.5">
                <Download size={14} /> Download Image
              </a>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* UPDATE INSTALLATION STEP MODAL */}
      {showStepModal && selectedStep && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(15, 23, 42, 0.65)', zIndex: 1060, backdropFilter: 'blur(3px)' }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content border-0 rounded-4 shadow-lg overflow-hidden">
              <div className="modal-header border-bottom p-4 bg-light">
                <div>
                  <span className="text-uppercase fw-bold text-muted d-block" style={{ fontSize: '0.68rem', letterSpacing: '0.5px' }}>
                    UPDATE INSTALLATION STEP
                  </span>
                  <h5 className="modal-title fw-extrabold text-dark mb-0">{selectedStep.step_name}</h5>
                </div>
                <button type="button" className="btn-close" onClick={() => setShowStepModal(false)} />
              </div>

              <form onSubmit={handleStepSubmit}>
                <div className="modal-body p-4">
                  {selectedStep.file_description && (
                    <div className="alert alert-secondary border-0 rounded-3 mb-3 p-3" style={{ fontSize: '0.82rem' }}>
                      <Info size={16} className="me-1.5 text-primary" />
                      {selectedStep.file_description}
                    </div>
                  )}

                  {/* Fuel Calibration Card if applicable */}
                  {(selectedStep.is_fuel_calibration || selectedStep.step_name.toLowerCase().includes('calibration') || selectedStep.step_name.toLowerCase().includes('fuel')) && (
                    <div className="p-3 mb-4 rounded-3 border bg-light-subtle" style={{ backgroundColor: '#f8fafc', borderColor: '#e2e8f0' }}>

                      {/* Active Existing Calibration Banner */}
                      {existingCalibration && existingCalibration.calibration && existingCalibration.calibration.length > 0 && (
                        <div className="p-3 rounded-3 border border-success-subtle bg-success-subtle text-success-emphasis mb-3">
                          <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-2">
                            <div className="d-flex align-items-center gap-2">
                              <CheckCircle2 size={18} className="text-success" />
                              <strong style={{ fontSize: '0.85rem' }}>Active Fuel Calibration File Found</strong>
                            </div>
                            <span className="badge bg-success text-white rounded-pill px-2.5 py-1" style={{ fontSize: '0.72rem' }}>
                              {existingCalibration.calibration.length} Points Saved
                            </span>
                          </div>
                          <p className="small mb-2 text-secondary" style={{ fontSize: '0.76rem' }}>
                            Calibration file is active for vehicle <strong>{device?.truck_number || 'Truck'}</strong>. You can view the saved calibration values or download the existing Excel file.
                          </p>
                          <div className="d-flex align-items-center gap-2 flex-wrap">
                            <button
                              type="button"
                              className="btn btn-sm btn-success rounded-pill px-3 py-1.5 fw-semibold d-flex align-items-center gap-1.5 shadow-xs"
                              style={{ fontSize: '0.75rem' }}
                              onClick={() => {
                                setCalibrationData(existingCalibration.calibration);
                                setOdometer(existingCalibration.odometer || '');
                                setShowCalibrationPreview(true);
                              }}
                            >
                              <Table size={13} /> View Saved Calibration Table
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-success rounded-pill px-3 py-1.5 fw-semibold d-flex align-items-center gap-1.5"
                              style={{ fontSize: '0.75rem' }}
                              onClick={handleDownloadExistingCalibration}
                            >
                              <Download size={13} /> Download Saved Excel (.xlsx)
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="d-flex align-items-center justify-content-between mb-2 flex-wrap gap-2">
                        <span className="fw-bold text-dark d-flex align-items-center gap-1.5" style={{ fontSize: '0.85rem' }}>
                          <FileSpreadsheet size={16} className="text-primary" /> {existingCalibration ? 'Replace / Upload New Excel File' : 'Fuel Tank Calibration Excel File'}
                        </span>
                        <button
                          type="button"
                          className="btn btn-sm btn-link text-decoration-none p-0 fw-semibold text-primary d-flex align-items-center gap-1"
                          style={{ fontSize: '0.78rem' }}
                          onClick={handleDownloadCalibrationTemplate}
                        >
                          <Download size={13} /> Download Blank Template (.xlsx)
                        </button>
                      </div>
                      <p className="text-muted mb-2" style={{ fontSize: '0.75rem' }}>
                        Download the template Excel file, fill the Liters vs Sensor values (mV/Hz), and upload it to save calibration values for vehicle <strong>{device?.truck_number || 'Truck'}</strong> into the database.
                      </p>

                      {calibrationError && (
                        <div className="alert alert-danger p-2 mb-2 rounded-2" style={{ fontSize: '0.78rem' }}>
                          {calibrationError}
                        </div>
                      )}

                      <div className="d-flex align-items-center gap-2">
                        <label className="btn btn-sm btn-outline-primary rounded-pill px-3 py-1.5 fw-semibold cursor-pointer d-inline-flex align-items-center gap-1.5 mb-0" style={{ fontSize: '0.78rem' }}>
                          <FileSpreadsheet size={14} /> Upload New Excel File
                          <input type="file" accept={CALIBRATION_FILE_ACCEPT} hidden onChange={handleUploadCalibrationExcel} />
                        </label>
                        {calibrationData.length > 0 && (
                          <span className="badge bg-success-subtle text-success border border-success-subtle px-2.5 py-1 rounded-pill cursor-pointer" style={{ fontSize: '0.75rem' }} onClick={() => setShowCalibrationPreview(true)}>
                            ✓ {calibrationData.length} new points parsed (View)
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Status Selection */}
                  <div className="mb-4">
                    <label className="form-label text-muted fw-bold d-block" style={{ fontSize: '0.75rem', letterSpacing: '0.5px' }}>
                      STEP STATUS <span className="text-danger">*</span>
                    </label>
                    <div className="d-flex gap-3">
                      <label className={`flex-grow-1 p-3 rounded-3 border cursor-pointer d-flex align-items-center gap-2 transition-all ${stepForm.completed ? 'bg-success-subtle border-success text-success fw-bold' : 'bg-white text-muted'
                        }`}>
                        <input
                          type="radio"
                          name="stepStatus"
                          checked={stepForm.completed === true}
                          onChange={() => setStepForm({ ...stepForm, completed: true })}
                          className="form-check-input mt-0"
                        />
                        <CheckCircle2 size={18} />
                        <span>Completed</span>
                      </label>

                      <label className={`flex-grow-1 p-3 rounded-3 border cursor-pointer d-flex align-items-center gap-2 transition-all ${!stepForm.completed ? 'bg-warning-subtle border-warning text-warning-emphasis fw-bold' : 'bg-white text-muted'
                        }`}>
                        <input
                          type="radio"
                          name="stepStatus"
                          checked={stepForm.completed === false}
                          onChange={() => setStepForm({ ...stepForm, completed: false })}
                          className="form-check-input mt-0"
                        />
                        <Clock size={18} />
                        <span>Pending</span>
                      </label>
                    </div>
                  </div>

                  {/* Technician Remarks */}
                  <div className="mb-4">
                    <label className="form-label text-muted fw-bold d-block" style={{ fontSize: '0.75rem', letterSpacing: '0.5px' }}>
                      TECHNICIAN REMARKS & NOTES
                    </label>
                    <textarea
                      className="form-control rounded-3 p-3"
                      rows="3"
                      placeholder="Add notes (e.g. verified tank calibration, sensor dip reading, relay connection)..."
                      value={stepForm.remarks}
                      onChange={(e) => setStepForm({ ...stepForm, remarks: e.target.value })}
                      style={{ fontSize: '0.85rem' }}
                    />
                  </div>

                  {/* File / Proof Photo Upload */}
                  <div>
                    <label className="form-label text-muted fw-bold d-block mb-1" style={{ fontSize: '0.75rem', letterSpacing: '0.5px' }}>
                      UPLOAD PROOF PHOTO / FILE {selectedStep.requires_file ? <span className="text-danger">*</span> : null}
                    </label>

                    {stepForm.previewUrl && !stepForm.file && (
                      <div className="mb-2 d-flex align-items-center gap-2 p-2 border rounded-3 bg-light">
                        <img src={stepForm.previewUrl} alt="Current proof" style={{ width: '45px', height: '45px', objectFit: 'cover' }} className="rounded-2" />
                        <div>
                          <small className="fw-semibold text-dark d-block">Current Proof Photo</small>
                          <small className="text-muted" style={{ fontSize: '0.7rem' }}>Select a new file below to replace it</small>
                        </div>
                      </div>
                    )}

                    <input
                      type="file"
                      accept="image/*"
                      className="form-control rounded-3"
                      onChange={(e) => {
                        if (e.target.files && e.target.files[0]) {
                          setStepForm({ ...stepForm, file: e.target.files[0] });
                        }
                      }}
                    />
                    <small className="text-muted d-block mt-1" style={{ fontSize: '0.72rem' }}>
                      Allowed files: PNG, JPG, JPEG, WebP
                    </small>
                  </div>
                </div>

                <div className="modal-footer border-top p-3 bg-light">
                  <button type="button" className="btn btn-light border px-4 rounded-pill fw-semibold" onClick={() => setShowStepModal(false)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary rounded-pill px-4 fw-semibold d-flex align-items-center gap-2" disabled={stepSaving}>
                    {stepSaving && <span className="spinner-border spinner-border-sm" />}
                    <span>Save Step Update</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* FUEL CALIBRATION VALUE PREVIEW & CONFIRMATION MODAL */}
      {showCalibrationPreview && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(15, 23, 42, 0.75)', zIndex: 1070, backdropFilter: 'blur(4px)' }}>
          <div className="modal-dialog modal-dialog-centered modal-lg">
            <div className="modal-content border-0 rounded-4 shadow-lg overflow-hidden">
              <div className="modal-header border-bottom p-4 bg-light">
                <div>
                  <span className="badge bg-primary text-white px-2.5 py-1 rounded-pill mb-1" style={{ fontSize: '0.72rem' }}>
                    Truck: {device?.truck_number || 'Vehicle'}
                  </span>
                  <h5 className="modal-title fw-extrabold text-dark">Fuel Tank Calibration Table Preview</h5>
                  <small className="text-muted">Parsed {calibrationData.length} liters/sensor calibration points from uploaded file</small>
                </div>
                <button type="button" className="btn-close" onClick={() => setShowCalibrationPreview(false)} />
              </div>

              <div className="modal-body p-4" style={{ maxHeight: '60vh', overflowY: 'auto' }}>
                <div className="mb-3">
                  <label className="form-label text-muted fw-semibold small mb-1">Odometer Reading (Optional)</label>
                  <input
                    type="text"
                    className="form-control form-control-sm rounded-2"
                    placeholder="e.g. 12450 km"
                    value={odometer}
                    onChange={(e) => setOdometer(e.target.value)}
                    style={{ maxWidth: '250px' }}
                  />
                </div>

                <div className="table-responsive border rounded-3 overflow-hidden">
                  <table className="table table-hover align-middle mb-0" style={{ fontSize: '0.82rem' }}>
                    <thead className="table-light">
                      <tr>
                        <th style={{ width: '80px' }}>#</th>
                        <th>Liters (L)</th>
                        <th>Sensor Value (mV / Hz)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {calibrationData.map((row, idx) => (
                        <tr key={idx}>
                          <td className="text-muted">{idx + 1}</td>
                          <td className="fw-bold text-dark">{row.liters} L</td>
                          <td className="fw-semibold text-primary">{row.sensor}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="modal-footer border-top p-3 bg-light d-flex justify-content-between align-items-center">
                <span className="text-muted small">Target Database Table: <strong>fuel_calibration</strong></span>
                <div className="d-flex gap-2">
                  <button type="button" className="btn btn-secondary px-3 rounded-pill" onClick={() => setShowCalibrationPreview(false)}>
                    Cancel
                  </button>
                  <button type="button" className="btn btn-success px-4 rounded-pill fw-semibold d-flex align-items-center gap-2 shadow-sm" onClick={submitCalibrationToDB} disabled={calibrationSaving}>
                    {calibrationSaving && <span className="spinner-border spinner-border-sm" />}
                    <Check size={16} /> Save Calibration to Database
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
