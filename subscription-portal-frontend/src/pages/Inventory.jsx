import React, { useState, useEffect, useRef } from 'react';
import { Plus, Search, Box, X, Save, HardDrive, Cpu, Smartphone, Activity, ChevronRight, FileSpreadsheet, Trash2, AlertTriangle, Check, RotateCcw, RefreshCw, Edit2 } from 'lucide-react';
import axios from 'axios';
import { API_URL } from '../config';
import { matchesItemType } from '../utils/itemTypes';
import Select from '../components/AppSelect';
import CreatableSelect from 'react-select/creatable';
import { createPortal } from 'react-dom';
import * as XLSX from 'xlsx';
import Swal from 'sweetalert2';
import useUnsavedChanges from '../hooks/useUnsavedChanges';
import SkeletonLoader from '../components/SkeletonLoader';
import { isValidSimNumber, SIM_NUMBER_HINT, cleanSimNumberInput, simNumberKey, showSimNumberError } from '../utils/validation';
import { dbTime, indiaTime } from '../utils/savedTime';

const UNIT_TYPES = [
  { value: 'Piece', label: 'Piece' },
  { value: 'Meter', label: 'Meter' },
  { value: 'Set', label: 'Set' },
  { value: 'Pair', label: 'Pair' },
  { value: 'Roll', label: 'Roll' },
  { value: 'Box', label: 'Box' },
  { value: 'Pack', label: 'Pack' },
  { value: 'Kg', label: 'Kg' },
  { value: 'Litre', label: 'Litre' },
  { value: 'Other', label: 'Other' }
];

// ROVER GPS devices: IMEI / Serial Numbers always start with 0 (name match ignores case and spaces).
// The empty IMEI box shows a "0 + IMEI" placeholder, typing puts the 0 in front, and a number entered
// without it (pasted, or from Excel, which drops a leading 0 from number cells) gets the 0 added,
// so the saved IMEI includes it.
const isRoverGpsModel = (model) => String(model?.name || '').replace(/\s+/g, '').toLowerCase() === 'rovergps';
const withLeadingZero = (imei) => {
  const value = String(imei ?? '').trim();
  return !value || value.startsWith('0') ? value : `0${value}`;
};

// leadingZero: ROVER GPS behaviour described above
const DeviceIdentifierInput = ({ tags, setTags, leadingZero = false }) => {
  const [inputImei, setInputImei] = useState('');
  // Empty box shows the "0 + IMEI" placeholder; as soon as typing starts, the leading 0 is put in front
  const shownInput = inputImei;
  const hasNumber = shownInput.trim() !== '' && !(leadingZero && shownInput.trim() === '0');
  const handleInputChange = (value) => {
    setInputImei(leadingZero && value.trim() !== '' && !value.trimStart().startsWith('0') ? `0${value.trimStart()}` : value);
  };

  const addImeis = (text) => {
    const existing = new Set(tags.map(t => (typeof t === 'string' ? t : t.imei)));
    const newTags = [...new Set(String(text).split(/[\n,]+/)
      .map(t => (leadingZero ? withLeadingZero(t) : t.trim()))
      .filter(t => t && !(leadingZero && t === '0') && !existing.has(t)))];
    if (newTags.length > 0) {
      setTags([...tags, ...newTags.map(imei => ({ imei, mac_id: null }))]);
    }
    setInputImei('');
  };

  const addTag = (e) => {
    e.preventDefault();
    if (!hasNumber) return;
    addImeis(shownInput);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addTag(e);
    }
  };

  const handlePaste = (e) => {
    e.preventDefault();
    addImeis(e.clipboardData.getData('text'));
  };

  const removeTag = (indexToRemove) => {
    setTags(tags.filter((_, index) => index !== indexToRemove));
  };

  const updateMacId = (index, mac_id) => {
    const newTags = [...tags];
    const tag = newTags[index];
    newTags[index] = {
      imei: typeof tag === 'string' ? tag : tag.imei,
      mac_id: mac_id || null
    };
    setTags(newTags);
  };

  return (
    <div>
      <div className="d-flex gap-2 mb-2">
        <input
          type="text"
          className="form-control form-control-premium"
          value={shownInput}
          onChange={(e) => handleInputChange(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          inputMode={leadingZero ? 'numeric' : undefined}
          placeholder={leadingZero
            ? '0 + IMEI / Serial Number (e.g. 0860398070620775)'
            : 'IMEI / Serial Number (Type or paste multiple)'}
        />
        <button
          type="button"
          className="btn btn-primary px-4 d-flex align-items-center gap-1 fw-bold shadow-sm flex-shrink-0"
          onClick={addTag}
          disabled={!hasNumber}
        >
          <Plus size={16} /> Add
        </button>
      </div>

      {tags.length > 0 && (
        <div className="border rounded-3 overflow-hidden mt-3 shadow-sm bg-white">
          <table className="table table-hover mb-0" style={{ fontSize: '0.85rem' }}>
            <thead className="table-light">
              <tr>
                <th className="fw-semibold text-muted py-2 px-3 border-bottom-0">IMEI / Serial Number</th>
                <th className="fw-semibold text-muted py-2 px-3 border-bottom-0">Sensor MAC ID (Optional)</th>
                <th className="fw-semibold text-muted py-2 px-3 border-bottom-0 text-center" style={{ width: '60px' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {tags.map((tag, index) => {
                const imei = typeof tag === 'string' ? tag : tag.imei;
                const mac = typeof tag === 'string' ? '' : (tag.mac_id || '');
                return (
                  <tr key={index}>
                    <td className="align-middle px-3 fw-medium">{imei}</td>
                    <td className="align-middle px-3 py-2">
                      <input
                        type="text"
                        className="form-control form-control-sm border-light-subtle shadow-none"
                        value={mac}
                        onChange={(e) => updateMacId(index, e.target.value)}
                        placeholder="Enter MAC ID"
                      />
                    </td>
                    <td className="align-middle px-3 text-center">
                      <button type="button" className="btn btn-sm btn-light text-danger p-1" onClick={() => removeTag(index)}>
                        <X size={14} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

// SIM numbers with a mandatory IMEI per SIM; tags = [{ sim_number, imei }]
// Each SIM number must match SIM_NUMBER_PATTERN (10-digit mobile number, optional +91)
const SimIdentifierInput = ({ tags, setTags }) => {
  const [inputSim, setInputSim] = useState('');
  const [simError, setSimError] = useState('');
  const [inputTouched, setInputTouched] = useState(false);

  const addSims = (text) => {
    const existing = new Set(tags.map(t => simNumberKey(t.sim_number)));
    const entered = [...new Set(text.split(/[\n,]+/).map(t => t.trim()).filter(Boolean))];
    const invalid = entered.filter(t => !isValidSimNumber(t));
    const duplicates = [];
    const newSims = [];
    for (const sim of entered.filter(isValidSimNumber)) {
      const key = simNumberKey(sim);
      if (existing.has(key)) duplicates.push(sim);
      else { existing.add(key); newSims.push(sim); }
    }
    if (newSims.length > 0) {
      setTags([...tags, ...newSims.map(sim_number => ({ sim_number, imei: '' }))]);
    }
    const messages = [];
    if (invalid.length > 0) messages.push(`Invalid SIM number: ${invalid.join(', ')}. ${SIM_NUMBER_HINT}`);
    if (duplicates.length > 0) messages.push(`Already added: ${duplicates.join(', ')}`);
    setSimError(messages.join(' '));
    // Keep the rejected numbers in the field so they can be corrected instead of retyped
    setInputSim(invalid.join(', '));
    setInputTouched(false);
  };

  // Live hint while typing a single number (lists are checked when added)
  const typingSingle = !/[\n,]/.test(inputSim);
  const liveError = typingSingle && showSimNumberError(inputSim, inputTouched);

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addSims(inputSim);
    }
  };

  const handlePaste = (e) => {
    e.preventDefault();
    addSims(e.clipboardData.getData('text'));
  };

  const removeTag = (indexToRemove) => {
    setTags(tags.filter((_, index) => index !== indexToRemove));
  };

  const updateImei = (index, imei) => {
    const newTags = [...tags];
    newTags[index] = { ...newTags[index], imei };
    setTags(newTags);
  };

  return (
    <div>
      <div className="d-flex gap-2 mb-2">
        <input
          type="text"
          inputMode="tel"
          className={`form-control form-control-premium ${liveError || (simError && inputSim) ? 'is-invalid' : ''}`}
          value={inputSim}
          onChange={(e) => { setInputSim(cleanSimNumberInput(e.target.value)); if (simError) setSimError(''); }}
          onBlur={() => setInputTouched(true)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder="SIM number, e.g. 9876543210 or +91 9876543210 (type or paste, press Add)"
          aria-invalid={liveError}
        />
        <button
          type="button"
          className="btn btn-primary px-4 d-flex align-items-center gap-1 fw-bold shadow-sm flex-shrink-0"
          onClick={(e) => { e.preventDefault(); addSims(inputSim); }}
          disabled={!inputSim.trim()}
        >
          <Plus size={16} /> Add
        </button>
      </div>
      {(simError || liveError) && <div className="text-danger small mb-2">{simError || SIM_NUMBER_HINT}</div>}

      {tags.length > 0 && (
        <div className="border rounded-3 overflow-hidden mt-3 shadow-sm bg-white">
          <table className="table table-hover mb-0" style={{ fontSize: '0.85rem' }}>
            <thead className="table-light">
              <tr>
                <th className="fw-semibold text-muted py-2 px-3 border-bottom-0">SIM Number</th>
                <th className="fw-semibold text-muted py-2 px-3 border-bottom-0">IMEI Number <span className="text-danger">*</span></th>
                <th className="fw-semibold text-muted py-2 px-3 border-bottom-0 text-center" style={{ width: '60px' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {tags.map((tag, index) => (
                <tr key={tag.sim_number}>
                  <td className="align-middle px-3 fw-medium">{tag.sim_number}</td>
                  <td className="align-middle px-3 py-2">
                    <input
                      type="text"
                      className="form-control form-control-sm border-light-subtle shadow-none"
                      value={tag.imei || ''}
                      onChange={(e) => updateImei(index, e.target.value)}
                      placeholder="Enter IMEI"
                      required
                    />
                  </td>
                  <td className="align-middle px-3 text-center">
                    <button type="button" className="btn btn-sm btn-light text-danger p-1" onClick={() => removeTag(index)}>
                      <X size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default function Inventory() {
  const [inventory, setInventory] = useState([]);
  const [metrics, setMetrics] = useState({ total: 0, inStock: 0, assigned: 0, defective: 0, refurbished: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [activeTab, setActiveTab] = useState('All');
  const [viewTab, setViewTab] = useState('inventory');
  const [selectedItem, setSelectedItem] = useState(null);
  const [selectedCategory, setSelectedCategory] = useState(null);
  const [selectedBulkItems, setSelectedBulkItems] = useState([]);
  const [editModel, setEditModel] = useState(null);
  const [replacingDefectiveItem, setReplacingDefectiveItem] = useState(null);

  const [catalog, setCatalog] = useState([]);
  const [catalogSearchQuery, setCatalogSearchQuery] = useState('');
  const [simProviders, setSimProviders] = useState([]);
  const [newProvider, setNewProvider] = useState(null); // null = picker shown, string = inline "add provider" input
  const [addingProvider, setAddingProvider] = useState(false);
  const [customers, setCustomers] = useState([]);

  // Inward Modal State
  const [showModal, setShowModal] = useState(false);
  const [modalLoading, setModalLoading] = useState(false);
  const [modalError, setModalError] = useState('');
  const fileInputRef = useRef(null);

  // Catalog Add Modal State
  const [showCatalogModal, setShowCatalogModal] = useState(false);
  const getEmptyModelData = () => ({
    name: '',
    type: 'attachment',
    is_serialized: false,
    default_unit: 'Piece',
    tax_type: 'goods',
    hsn_code: '',
    sac_code: '',
    gst_rate: 18,
    is_taxable: true,
    flows: []
  });
  const [newModelData, setNewModelData] = useState(getEmptyModelData);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');

  const [formData, setFormData] = useState({
    item_type: 'device', // 'device' | 'sim' | 'attachment' | 'other'
    device_id: '',
    is_serialized: true,
    unit_type: 'Piece',
    quantity: '1',
    imei_numbers: [],
    is_sim: false,
    sim_numbers: [],
    sim_provider: '',
    bought_from: '',
    bought_price: '',
    sell_price: '',
    cgst_percentage: '9',
    sgst_percentage: '9',
    ownership_type: 'Company',
    customer_id: '',
    tax_type: 'goods',
    hsn_code: '',
    sac_code: '',
    gst_rate: '18',
    is_taxable: true,
    update_master: true
  });

  const { guard: guardInward } = useUnsavedChanges(formData, showModal);
  const { guard: guardCatalog } = useUnsavedChanges(newModelData, showCatalogModal);
  const { guard: guardEditModel } = useUnsavedChanges(editModel, !!editModel);

  useEffect(() => {
    fetchInventory();
    fetchCatalog();
    fetchSimProviders();
    fetchCustomers();
  }, []);

  const fetchInventory = async () => {
    try {
      setLoading(true);
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/inventory`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setInventory(res.data.inventory || []);
      setMetrics(res.data.metrics || { total: 0, inStock: 0, assigned: 0, defective: 0, refurbished: 0 });
      setError('');
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to fetch inventory');
    } finally {
      setLoading(false);
    }
  };

  const fetchCatalog = async () => {
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/devices/catalog`, { headers: { Authorization: `Bearer ${token}` } });
      setCatalog(res.data || []);
    } catch (err) {
      console.error('Failed to fetch catalog', err);
    }
  };

  const fetchSimProviders = async () => {
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/devices/sim-options`, { headers: { Authorization: `Bearer ${token}` } });
      const providersArray = res.data?.providers || [];
      setSimProviders(providersArray.map(p => ({ value: p, label: p })));
    } catch (err) {
      console.error('Failed to fetch sim options', err);
    }
  };

  // Saves a new SIM provider to the shared SIM options list and selects it
  const handleAddProvider = async () => {
    const value = (newProvider || '').trim();
    if (!value) return;
    const existing = simProviders.find(p => p.value.toLowerCase() === value.toLowerCase());
    if (existing) {
      setFormData(prev => ({ ...prev, sim_provider: existing.value }));
      return setNewProvider(null);
    }
    setAddingProvider(true);
    try {
      await axios.post(`${API_URL}/devices/sim-options`, { field: 'provider', newValue: value }, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });
      setSimProviders(prev => [...prev, { value, label: value }]);
      setFormData(prev => ({ ...prev, sim_provider: value }));
      setNewProvider(null);
    } catch (err) {
      setModalError(err.response?.data?.message || 'Failed to add SIM provider');
    } finally {
      setAddingProvider(false);
    }
  };

  const fetchCustomers = async () => {
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/customers?limit=1000`, { headers: { Authorization: `Bearer ${token}` } });
      setCustomers(res.data?.data || res.data || []);
    } catch (err) {
      console.error('Failed to fetch customers', err);
    }
  };

  const resetFormData = () => {
    setNewProvider(null);
    setReplacingDefectiveItem(null);
    setFormData({
      item_type: 'device',
      device_id: '',
      is_serialized: true,
      unit_type: 'Piece',
      quantity: '1',
      imei_numbers: [],
      is_sim: false,
      sim_numbers: [],
      sim_provider: '',
      bought_from: '',
      bought_price: '',
      sell_price: '',
      cgst_percentage: '',
      sgst_percentage: '',
      ownership_type: 'Company',
      customer_id: ''
    });
    setModalError('');
  };

  const handleItemTypeChange = (type) => {
    const isSim = type === 'sim';
    const isAttachment = type === 'attachment' || type === 'other';
    setFormData(prev => ({
      ...prev,
      item_type: type,
      is_sim: isSim,
      is_serialized: !isAttachment,
      device_id: '',
      unit_type: isAttachment ? (prev.unit_type || 'Piece') : 'Piece',
      quantity: isAttachment ? (prev.quantity && prev.quantity !== '1' ? prev.quantity : '1') : '1'
    }));
  };

  const handleModelSelectChange = (option) => {
    if (!option) {
      setFormData(prev => ({ ...prev, device_id: '' }));
      return;
    }
    const selectedModel = catalog.find(c => c.id === option.value);
    if (selectedModel) {
      const isSimType = (selectedModel.type || '').toLowerCase().includes('sim');
      const isAttachmentType = ['attachment', 'accessory', 'wire', 'battery', 'relay', 'fuse', 'connector', 'mounting_kit', 'antenna', 'other'].includes((selectedModel.type || '').toLowerCase());
      // Device and SIM are always serialized; other item types follow the model setting
      const forceSerialized = formData.item_type === 'device' || formData.item_type === 'sim';
      const isSerialized = forceSerialized
        ? true
        : (selectedModel.is_serialized !== undefined && selectedModel.is_serialized !== null
          ? Boolean(selectedModel.is_serialized)
          : !isAttachmentType);

      const effectiveTaxType = selectedModel.tax_type || (selectedModel.type === 'service' ? 'service' : 'goods');
      const rate = selectedModel.gst_rate !== undefined && selectedModel.gst_rate !== null ? Number(selectedModel.gst_rate) : 18;

      setFormData(prev => ({
        ...prev,
        device_id: selectedModel.id,
        is_sim: isSimType,
        is_serialized: isSerialized,
        unit_type: selectedModel.default_unit || prev.unit_type || 'Piece',
        tax_type: effectiveTaxType,
        hsn_code: selectedModel.hsn_code || '',
        sac_code: selectedModel.sac_code || '',
        gst_rate: String(rate),
        cgst_percentage: String(rate / 2),
        sgst_percentage: String(rate / 2),
        is_taxable: selectedModel.is_taxable !== undefined ? Boolean(selectedModel.is_taxable) : true
      }));
    } else {
      setFormData(prev => ({ ...prev, device_id: option.value }));
    }
  };

  const downloadTemplate = () => {
    const isSimType = formData.is_sim || formData.item_type === 'sim';
    const header = isSimType ? ['SIM Number', 'IMEI Number'] : ['IMEI Number', 'MAC ID'];
    const ws = XLSX.utils.json_to_sheet([], { header });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Template');
    XLSX.writeFile(wb, `Inventory_Bulk_Upload_Template_${isSimType ? 'SIM' : 'IMEI'}.xlsx`);
  };

  const handleSelectAll = (e, items) => {
    if (e.target.checked) {
      const inStockIds = items.filter(i => i.status === 'In Stock').map(i => i.id);
      setSelectedBulkItems(inStockIds);
    } else {
      setSelectedBulkItems([]);
    }
  };

  const handleSelectItem = (e, id) => {
    e.stopPropagation();
    if (e.target.checked) {
      setSelectedBulkItems(prev => [...prev, id]);
    } else {
      setSelectedBulkItems(prev => prev.filter(itemId => itemId !== id));
    }
  };

  const handleBulkDelete = async () => {
    if (selectedBulkItems.length === 0) return;

    const result = await Swal.fire({
      title: 'Are you sure?',
      text: `You are about to remove ${selectedBulkItems.length} item(s) from the inventory.`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#d33',
      cancelButtonColor: '#6c757d',
      confirmButtonText: 'Yes, delete them!'
    });

    if (!result.isConfirmed) return;

    try {
      const token = localStorage.getItem('portal_token');
      await axios.post(`${API_URL}/inventory/bulk-delete`, { ids: selectedBulkItems }, { headers: { Authorization: `Bearer ${token}` } });
      Swal.fire({ icon: 'success', title: 'Deleted', text: 'Items removed successfully.', timer: 2000, showConfirmButton: false });
      setSelectedBulkItems([]);
      fetchInventory();
    } catch (err) {
      Swal.fire({ icon: 'error', title: 'Failed', text: err.response?.data?.message || 'Delete failed.' });
    }
  };

  const handleUpdateModel = async (e) => {
    e.preventDefault();
    try {
      const token = localStorage.getItem('portal_token');
      await axios.put(`${API_URL}/devices/catalog/${editModel.id}`, editModel, { headers: { Authorization: `Bearer ${token}` } });
      Swal.fire({ icon: 'success', title: 'Updated', text: 'Model updated successfully', timer: 1500, showConfirmButton: false });
      setEditModel(null);
      fetchCatalog();
    } catch (err) {
      Swal.fire('Error', err.response?.data?.message || 'Update failed', 'error');
    }
  };

  const handleDeleteModel = async (id) => {
    const result = await Swal.fire({ title: 'Delete Model?', text: 'This action cannot be undone.', icon: 'warning', showCancelButton: true });
    if (!result.isConfirmed) return;
    try {
      const token = localStorage.getItem('portal_token');
      await axios.delete(`${API_URL}/devices/catalog/${id}`, { headers: { Authorization: `Bearer ${token}` } });
      Swal.fire({ icon: 'success', title: 'Deleted', text: 'Model deleted', timer: 1500, showConfirmButton: false });
      fetchCatalog();
    } catch (err) {
      Swal.fire('Error', err.response?.data?.message || 'Delete failed', 'error');
    }
  };

  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const bstr = evt.target.result;
        const wb = XLSX.read(bstr, { type: 'binary' });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data = XLSX.utils.sheet_to_json(ws, { header: 1 });

        if (data.length === 0) {
          setModalError('Uploaded file is empty.');
          return;
        }

        const headers = data[0];
        const isSimType = formData.is_sim || formData.item_type === 'sim';
        const expectedColumn = isSimType ? 'SIM Number' : 'IMEI Number';

        const colIndex = headers.findIndex(h => h && h.toString().trim().toLowerCase() === expectedColumn.toLowerCase());
        const macIndex = headers.findIndex(h => h && h.toString().trim().toLowerCase() === 'mac id');
        const simImeiIndex = isSimType ? headers.findIndex(h => h && h.toString().trim().toLowerCase() === 'imei number') : -1;

        if (colIndex === -1) {
          setModalError(`Invalid template format. Expected column name "${expectedColumn}" not found.`);
          return;
        }

        const newNumbers = [];
        for (let i = 1; i < data.length; i++) {
          const row = data[i];
          const val = row[colIndex];
          if (val && val.toString().trim() !== '') {
            if (isSimType) {
              const imeiVal = simImeiIndex !== -1 ? row[simImeiIndex] : null;
              newNumbers.push({
                sim_number: val.toString().trim(),
                imei: imeiVal ? imeiVal.toString().trim() : ''
              });
            } else {
              const macVal = macIndex !== -1 ? row[macIndex] : null;
              newNumbers.push({
                imei: val.toString().trim(),
                mac_id: macVal && macVal.toString().trim() !== '' ? macVal.toString().trim() : null
              });
            }
          }
        }

        if (isSimType) {
          const invalidSims = newNumbers.filter(x => !isValidSimNumber(x.sim_number)).map(x => x.sim_number);
          if (invalidSims.length > 0) {
            setModalError(`Invalid SIM number in the file: ${invalidSims.join(', ')}. ${SIM_NUMBER_HINT}`);
            if (fileInputRef.current) fileInputRef.current.value = '';
            return;
          }
        }

        if (newNumbers.length === 0) {
          setModalError('No valid numbers found in the uploaded file.');
          return;
        }

        setModalError('');
        if (isSimType) {
          setFormData(prev => {
            const existingSims = new Set(prev.sim_numbers.map(x => simNumberKey(x.sim_number)));
            const filteredNew = newNumbers.filter(x => !existingSims.has(simNumberKey(x.sim_number)) && existingSims.add(simNumberKey(x.sim_number)));
            return { ...prev, sim_numbers: [...prev.sim_numbers, ...filteredNew] };
          });
        } else {
          setFormData(prev => {
            const existingImeis = new Set(prev.imei_numbers.map(x => typeof x === 'string' ? x : x.imei));
            // ROVER GPS: Excel drops a leading 0 from number cells — add it back
            const roverGps = isRoverGpsModel(catalog.find(c => c.id === prev.device_id));
            const filteredNew = newNumbers
              .map(x => (roverGps ? { ...x, imei: withLeadingZero(x.imei) } : x))
              .filter(x => !existingImeis.has(x.imei) && existingImeis.add(x.imei));
            return { ...prev, imei_numbers: [...prev.imei_numbers, ...filteredNew] };
          });
        }

        Swal.fire({ icon: 'success', title: 'Upload Successful', text: `Added ${newNumbers.length} numbers.`, timer: 2000, showConfirmButton: false });

        if (fileInputRef.current) fileInputRef.current.value = '';
      } catch (err) {
        console.error(err);
        setModalError('Error parsing Excel file. Please ensure it is a valid .xlsx file.');
      }
    };
    reader.readAsBinaryString(file);
  };

  const handleSelectChange = (name, selectedOption) => {
    setFormData({ ...formData, [name]: selectedOption ? selectedOption.value : '' });
  };

  const handleInward = async (e) => {
    e.preventDefault();
    setModalLoading(true);
    setModalError('');
    try {
      const token = localStorage.getItem('portal_token');

      const isSimType = formData.is_sim || formData.item_type === 'sim';
      // Device and SIM are always serialized (IMEI / SIM number mandatory)
      const isSerialized = isSimType || formData.item_type === 'device'
        ? true
        : (formData.item_type === 'attachment' || formData.item_type === 'other' ? false : (formData.is_serialized !== false));

      const payload = {
        ...formData,
        item_type: formData.item_type,
        is_serialized: isSerialized,
        unit_type: formData.unit_type || 'Piece',
        quantity: formData.quantity || '1',
        replacing_inventory_id: replacingDefectiveItem?.id || null
      };

      if (isSerialized) {
        const identifiers = isSimType ? formData.sim_numbers : formData.imei_numbers;
        if (!identifiers || identifiers.length === 0) {
          setModalError(`Please enter at least one ${isSimType ? 'SIM' : 'IMEI/Serial'} number`);
          setModalLoading(false);
          return;
        }
        if (isSimType) {
          const invalidSims = identifiers.filter(s => !isValidSimNumber(s.sim_number)).map(s => s.sim_number);
          if (invalidSims.length > 0) {
            setModalError(`Invalid SIM number: ${invalidSims.join(', ')}. ${SIM_NUMBER_HINT}`);
            setModalLoading(false);
            return;
          }
          const missingImei = identifiers.filter(s => !(s.imei || '').trim()).map(s => s.sim_number);
          if (missingImei.length > 0) {
            setModalError(`IMEI number is required for SIM: ${missingImei.join(', ')}`);
            setModalLoading(false);
            return;
          }
        }
        // ROVER GPS IMEIs are always saved with their leading 0
        payload.identifiers = !isSimType && isRoverGpsModel(catalog.find(c => c.id === formData.device_id))
          ? identifiers.map(x => (typeof x === 'string' ? withLeadingZero(x) : { ...x, imei: withLeadingZero(x.imei) }))
          : identifiers;
      } else {
        if (!formData.quantity || Number(formData.quantity) <= 0) {
          setModalError('Quantity is required and must be greater than 0');
          setModalLoading(false);
          return;
        }
        if (!formData.unit_type) {
          setModalError('Unit Type is required');
          setModalLoading(false);
          return;
        }
      }

      const wasReplacing = !!replacingDefectiveItem;
      await axios.post(`${API_URL}/inventory`, payload, { headers: { Authorization: `Bearer ${token}` } });
      setShowModal(false);
      resetFormData();
      fetchInventory();
      Swal.fire({
        icon: 'success',
        title: wasReplacing ? 'Replaced & Inwarded' : 'Inwarded Successfully',
        text: wasReplacing ? 'Replacement item added and defective history updated.' : 'Inventory item(s) saved.',
        timer: 2000,
        showConfirmButton: false
      });
    } catch (err) {
      setModalError(err.response?.data?.message || 'Failed to inward item');
    } finally {
      setModalLoading(false);
    }
  };

  const handleDiscard = () => {
    resetFormData();
    setShowModal(false);
  };

  const addFlowStep = (isEdit = false) => {
    const newStep = { step_name: '', requires_file: false, file_description: '' };
    if (isEdit) {
      setEditModel({ ...editModel, flows: [...(editModel.flows || []), newStep] });
    } else {
      setNewModelData({ ...newModelData, flows: [...(newModelData.flows || []), newStep] });
    }
  };

  const updateFlowStep = (index, field, value, isEdit = false) => {
    const target = isEdit ? editModel : newModelData;
    const newFlows = [...(target.flows || [])];
    newFlows[index][field] = value;
    if (isEdit) {
      setEditModel({ ...editModel, flows: newFlows });
    } else {
      setNewModelData({ ...newModelData, flows: newFlows });
    }
  };

  const removeFlowStep = (index, isEdit = false) => {
    const target = isEdit ? editModel : newModelData;
    const newFlows = [...(target.flows || [])];
    newFlows.splice(index, 1);
    if (isEdit) {
      setEditModel({ ...editModel, flows: newFlows });
    } else {
      setNewModelData({ ...newModelData, flows: newFlows });
    }
  };

  const openCatalogModal = () => {
    setNewModelData(getEmptyModelData());
    setCatalogError('');
    setShowCatalogModal(true);
  };

  const closeCatalogModal = () => {
    setShowCatalogModal(false);
    setNewModelData(getEmptyModelData());
    setCatalogError('');
  };

  const handleAddCatalog = async (e) => {
    e.preventDefault();
    if (!newModelData.type) {
      setCatalogError('Please select or create an item category/type.');
      return;
    }
    setCatalogLoading(true);
    setCatalogError('');
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.post(`${API_URL}/devices/catalog`, newModelData, { headers: { Authorization: `Bearer ${token}` } });

      const newDevice = res.data;
      setCatalog(prev => [...prev, newDevice].sort((a, b) => a.name.localeCompare(b.name)));

      setFormData(prev => ({
        ...prev,
        device_id: newDevice.id,
        unit_type: newDevice.default_unit || prev.unit_type,
        is_serialized: newDevice.is_serialized !== undefined ? Boolean(newDevice.is_serialized) : prev.is_serialized
      }));
      closeCatalogModal();
    } catch (err) {
      setCatalogError(err.response?.data?.message || 'Failed to add model');
    } finally {
      setCatalogLoading(false);
    }
  };

  const handleDeleteItem = async (id) => {
    const result = await Swal.fire({
      title: 'Are you sure?',
      text: "You want to remove this item from the inventory?",
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#d33',
      cancelButtonColor: '#6c757d',
      confirmButtonText: 'Yes, remove it!'
    });

    if (!result.isConfirmed) return;

    try {
      const token = localStorage.getItem('portal_token');
      await axios.delete(`${API_URL}/inventory/${id}`, { headers: { Authorization: `Bearer ${token}` } });
      Swal.fire({ icon: 'success', title: 'Deleted', text: 'Item removed successfully.', timer: 2000, showConfirmButton: false });
      setSelectedItem(null);
      fetchInventory();
    } catch (err) {
      Swal.fire({ icon: 'error', title: 'Error', text: err.response?.data?.message || 'Failed to delete item.' });
    }
  };

  const handleEditItem = async (item) => {
    const isDevice = !item.sim_number && (item.imei_number || item.item_type === 'device');

    let html = `
        <div class="mb-3 text-start">
          <label class="form-label fw-bold small">Bought From (Supplier)</label>
          <input id="swal-input1" class="form-control" value="${item.bought_from || ''}">
        </div>
        <div class="mb-3 text-start">
          <label class="form-label fw-bold small">Bought Price (₹)</label>
          <input id="swal-input2" type="number" step="0.01" class="form-control" value="${item.bought_price || 0}">
        </div>
        <div class="mb-3 text-start">
          <label class="form-label fw-bold small">Sell Price (₹)</label>
          <input id="swal-input3" type="number" step="0.01" class="form-control" value="${item.sell_price || 0}">
        </div>
    `;

    if (isDevice) {
      html += `
        <div class="mb-3 text-start">
          <label class="form-label fw-bold small">Sensor MAC ID</label>
          <input id="swal-input4" class="form-control" value="${item.mac_id || ''}" placeholder="Enter MAC ID (Optional)">
        </div>
      `;
    }

    html += `
        <div class="mb-3 text-start">
          <label class="form-label fw-bold small">Remarks</label>
          <textarea id="swal-input5" class="form-control" rows="2" placeholder="Optional notes/remarks">${item.remarks || ''}</textarea>
        </div>
    `;

    const { value: formValues } = await Swal.fire({
      title: 'Edit Inventory Item',
      html: html,
      focusConfirm: false,
      showCancelButton: true,
      confirmButtonText: 'Save Changes',
      preConfirm: () => {
        return {
          bought_from: document.getElementById('swal-input1').value,
          bought_price: document.getElementById('swal-input2').value,
          sell_price: document.getElementById('swal-input3').value,
          mac_id: isDevice ? document.getElementById('swal-input4').value : undefined,
          remarks: document.getElementById('swal-input5').value
        };
      }
    });

    if (formValues) {
      try {
        const token = localStorage.getItem('portal_token');
        const payload = {
          bought_from: formValues.bought_from,
          bought_price: formValues.bought_price,
          sell_price: formValues.sell_price,
          remarks: formValues.remarks
        };
        if (isDevice && formValues.mac_id !== undefined) {
          payload.mac_id = formValues.mac_id || null;
        }

        await axios.put(`${API_URL}/inventory/${item.id}`, payload, { headers: { Authorization: `Bearer ${token}` } });

        Swal.fire({ icon: 'success', title: 'Updated', text: 'Item updated successfully.', timer: 2000, showConfirmButton: false });

        setSelectedItem(prev => ({
          ...prev,
          bought_from: payload.bought_from,
          bought_price: payload.bought_price,
          sell_price: payload.sell_price,
          remarks: payload.remarks,
          ...(isDevice ? { mac_id: payload.mac_id } : {})
        }));

        fetchInventory();
      } catch (err) {
        Swal.fire({ icon: 'error', title: 'Error', text: err.response?.data?.message || 'Failed to edit item.' });
      }
    }
  };

  const handleRefurbishItem = async (item) => {
    const result = await Swal.fire({
      title: 'Refurbish Item',
      text: `Mark ${item.device_name} (${item.imei_number || item.sim_number || item.id}) as Refurbished?`,
      input: 'text',
      inputPlaceholder: 'Enter refurbish remarks (optional)',
      showCancelButton: true,
      confirmButtonText: 'Yes, Mark Refurbished',
      confirmButtonColor: '#198754',
      cancelButtonText: 'Cancel'
    });

    if (!result.isConfirmed) return;

    try {
      const token = localStorage.getItem('portal_token');
      await axios.put(`${API_URL}/inventory/${item.id}/status`, {
        status: 'Refurbished',
        remarks: result.value?.trim() || 'Refurbished'
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });

      setSelectedItem(null);
      fetchInventory();
      Swal.fire({
        icon: 'success',
        title: 'Status Updated',
        text: 'Item has been marked as Refurbished.',
        timer: 1800,
        showConfirmButton: false
      });
    } catch (err) {
      Swal.fire({
        icon: 'error',
        title: 'Update Failed',
        text: err.response?.data?.message || 'Failed to update status'
      });
    }
  };

  const handleMoveToStock = async (item) => {
    try {
      const token = localStorage.getItem('portal_token');
      await axios.put(`${API_URL}/inventory/${item.id}/status`, {
        status: 'In Stock',
        remarks: 'Moved to In Stock from Refurbished'
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });

      setSelectedItem(null);
      fetchInventory();
      Swal.fire({
        icon: 'success',
        title: 'Returned to Stock',
        text: 'Item is now available In Stock.',
        timer: 1800,
        showConfirmButton: false
      });
    } catch (err) {
      Swal.fire({
        icon: 'error',
        title: 'Update Failed',
        text: err.response?.data?.message || 'Failed to update status'
      });
    }
  };

  const handleMarkDefective = async (item) => {
    const result = await Swal.fire({
      title: 'Mark as Defective',
      text: `Mark ${item.device_name} (${item.imei_number || item.sim_number || item.id}) as Defective?`,
      input: 'text',
      inputPlaceholder: 'Enter reason / defect remarks (required)',
      inputValidator: (value) => {
        if (!value || !value.trim()) return 'Reason for defect is required!';
      },
      showCancelButton: true,
      confirmButtonText: 'Yes, Mark Defective',
      confirmButtonColor: '#dc3545',
      cancelButtonText: 'Cancel'
    });

    if (!result.isConfirmed) return;

    try {
      const token = localStorage.getItem('portal_token');
      await axios.put(`${API_URL}/inventory/${item.id}/status`, {
        status: 'Defective',
        remarks: result.value.trim()
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });

      setSelectedItem(null);
      fetchInventory();
      Swal.fire({
        icon: 'success',
        title: 'Marked Defective',
        text: 'Item marked as Defective.',
        timer: 1800,
        showConfirmButton: false
      });
    } catch (err) {
      Swal.fire({
        icon: 'error',
        title: 'Update Failed',
        text: err.response?.data?.message || 'Failed to update status'
      });
    }
  };

  const handleReplaceDefectiveItem = (item) => {
    setSelectedItem(null);
    setReplacingDefectiveItem(item);

    const catalogItem = catalog.find(c => c.id === item.device_id);
    const isSimType = (item.item_type === 'sim' || item.device_type_name?.toLowerCase() === 'sim' || catalogItem?.type?.toLowerCase() === 'sim');

    setFormData(prev => ({
      ...prev,
      device_id: item.device_id || '',
      item_type: item.item_type || catalogItem?.type || (isSimType ? 'sim' : 'device'),
      is_sim: isSimType,
      is_serialized: catalogItem ? catalogItem.is_serialized !== 0 : Boolean(item.imei_number || item.sim_number),
      unit_type: item.unit_type || catalogItem?.default_unit || 'Piece',
      ownership_type: item.ownership_type || 'Company',
      customer_id: item.customer_id || '',
      bought_from: item.bought_from || '',
      bought_price: item.bought_price || '',
      sell_price: item.sell_price || '',
      cgst_percentage: item.cgst_percentage || '9',
      sgst_percentage: item.sgst_percentage || '9',
      imei_numbers: [],
      sim_numbers: [],
      quantity: '1'
    }));
    setShowModal(true);
  };

  const customSelectStyles = {
    control: (base, state) => ({
      ...base,
      padding: '0.2rem',
      borderRadius: '0.5rem',
      borderColor: state.isFocused ? '#ea580c' : '#dee2e6',
      boxShadow: state.isFocused ? '0 0 0 0.25rem rgba(234, 88, 12, 0.25)' : 'none',
      '&:hover': { borderColor: state.isFocused ? '#ea580c' : '#adb5bd' }
    }),
    menuPortal: base => ({ ...base, zIndex: 9999 })
  };

  // Per-category totals over the whole inventory, unaffected by search or the status tab
  const categoryStockStats = inventory.reduce((acc, item) => {
    const key = item.device_name || 'Unknown';
    if (!acc[key]) acc[key] = { inStock: 0, total: 0 };
    const q = Number(item.quantity_available ?? item.quantity ?? 1);
    acc[key].total += q;
    if (item.status === 'In Stock') acc[key].inStock += q;
    return acc;
  }, {});
  const filteredInventory = inventory.filter(item => {
    const search = searchTerm.toLowerCase();
    const matchesSearch = item.device_name?.toLowerCase().includes(search) ||
      item.imei_number?.toLowerCase().includes(search) ||
      item.sim_number?.toLowerCase().includes(search) ||
      item.bought_from?.toLowerCase().includes(search) ||
      item.mac_id?.toLowerCase().includes(search) ||
      item.unit_type?.toLowerCase().includes(search) ||
      item.remarks?.toLowerCase().includes(search);

    if (!matchesSearch) return false;

    if (activeTab === 'In Stock') return item.status === 'In Stock';
    if (activeTab === 'Assigned') return item.status === 'Assigned';
    if (activeTab === 'Defective') return item.status === 'Defective';
    if (activeTab === 'Refurbished') return item.status === 'Refurbished';
    if (activeTab === 'Out of Stock') {
      const key = item.device_name || 'Unknown';
      return (categoryStockStats[key]?.inStock || 0) === 0;
    }
    return true;
  });

  const getStatusDot = (status) => {
    switch (status) {
      case 'In Stock': return <><span className="d-inline-block rounded-circle bg-success me-1" style={{ width: '6px', height: '6px' }}></span><span className="text-success fw-bold" style={{ fontSize: '0.75rem' }}>In Stock</span></>;
      case 'Assigned': return <><span className="d-inline-block rounded-circle bg-primary me-1" style={{ width: '6px', height: '6px' }}></span><span className="text-primary fw-bold" style={{ fontSize: '0.75rem' }}>Assigned</span></>;
      case 'Defective': return <><span className="d-inline-block rounded-circle bg-danger me-1" style={{ width: '6px', height: '6px' }}></span><span className="text-danger fw-bold" style={{ fontSize: '0.75rem' }}>Defective</span></>;
      case 'Refurbished': return <><span className="d-inline-block rounded-circle bg-warning me-1" style={{ width: '6px', height: '6px' }}></span><span className="text-warning-emphasis fw-bold" style={{ fontSize: '0.75rem' }}>Refurbished</span></>;
      default: return <><span className="d-inline-block rounded-circle bg-secondary me-1" style={{ width: '6px', height: '6px' }}></span><span className="text-secondary fw-bold" style={{ fontSize: '0.75rem' }}>{status}</span></>;
    }
  };

  const getStatusBadge = (status) => {
    switch (status) {
      case 'In Stock': return <span className="badge bg-white text-success border border-success px-3 py-2 rounded-pill" style={{ letterSpacing: '0.5px' }}>In Stock</span>;
      case 'Assigned': return <span className="badge bg-white text-primary border border-primary px-3 py-2 rounded-pill" style={{ letterSpacing: '0.5px' }}>Assigned</span>;
      case 'Defective': return <span className="badge bg-white text-danger border border-danger px-3 py-2 rounded-pill" style={{ letterSpacing: '0.5px' }}>Defective</span>;
      case 'Refurbished': return <span className="badge bg-white text-warning-emphasis border border-warning px-3 py-2 rounded-pill" style={{ letterSpacing: '0.5px' }}>Refurbished</span>;
      default: return <span className="badge bg-white text-secondary border border-secondary px-3 py-2 rounded-pill" style={{ letterSpacing: '0.5px' }}>{status}</span>;
    }
  };

  const getDeviceIcon = (type) => {
    const t = (type || '').toLowerCase();
    if (t.includes('sim')) return <Smartphone size={20} className="text-primary" />;
    if (t.includes('tracker')) return <Activity size={20} className="text-warning" />;
    if (['attachment', 'accessory', 'wire', 'cable', 'battery', 'relay', 'fuse', 'connector', 'mounting_kit', 'antenna'].includes(t)) {
      return <Box size={20} className="text-success" />;
    }
    return <Cpu size={20} className="text-info" />;
  };

  const categoryGroups = filteredInventory.reduce((acc, item) => {
    const key = item.device_name || 'Unknown';
    if (!acc[key]) {
      acc[key] = {
        device_name: key,
        device_type_name: item.device_type_name,
        total: 0,
        inStock: 0,
        assigned: 0,
        defective: 0,
        refurbished: 0,
        items: []
      };
    }
    const q = Number(item.quantity_available ?? item.quantity ?? 1);
    acc[key].items.push(item);
    acc[key].total += q;
    if (item.status === 'In Stock') acc[key].inStock += q;
    if (item.status === 'Assigned') acc[key].assigned += q;
    if (item.status === 'Defective') acc[key].defective += q;
    if (item.status === 'Refurbished') acc[key].refurbished += q;
    return acc;
  }, {});

  const categoriesList = Object.values(categoryGroups).sort((a, b) => a.device_name.localeCompare(b.device_name));
  const categoryItems = selectedCategory && categoryGroups[selectedCategory] ? categoryGroups[selectedCategory].items : [];

  const filteredCatalogOptions = catalog
    .filter(c => matchesItemType(c, formData.item_type))
    .map(c => ({ value: c.id, label: `${c.name} (${c.type})` }));

  const totalItemCount = formData.is_serialized
    ? ((formData.is_sim || formData.item_type === 'sim') ? formData.sim_numbers.length : formData.imei_numbers.length) || 1
    : Number(formData.quantity) || 1;

  const calculatedNetPurchaseValue = (Number(formData.bought_price) || 0) * totalItemCount;
  const cgstPct = Number(formData.cgst_percentage) || 0;
  const sgstPct = Number(formData.sgst_percentage) || 0;
  const calculatedGstAmount = calculatedNetPurchaseValue * ((cgstPct + sgstPct) / 100);
  const calculatedGrandTotalValue = calculatedNetPurchaseValue + calculatedGstAmount;

  return (
    <div className="container-fluid py-3 px-2 px-md-4">
      <div className="d-flex flex-column flex-md-row justify-content-between align-items-stretch align-items-md-center mb-4 gap-2">
        <div className="mb-2 mb-md-0 d-flex flex-column gap-2">
          <div>
            <h2 className="fw-extrabold mb-0 fs-4" style={{ letterSpacing: '-0.5px' }}>Inventory Management</h2>
            <p className="text-muted mb-0" style={{ fontSize: '0.8rem' }}>Inward and track devices, SIM cards, and attachments in stock.</p>
          </div>
          <div className="btn-group shadow-sm mt-2" style={{ maxWidth: '300px' }}>
            <button
              className={`btn btn-sm ${viewTab === 'inventory' ? 'btn-primary' : 'btn-light border text-muted'}`}
              onClick={() => setViewTab('inventory')}
            >
              Inventory Items
            </button>
            <button
              className={`btn btn-sm ${viewTab === 'models' ? 'btn-primary' : 'btn-light border text-muted'}`}
              onClick={() => setViewTab('models')}
            >
              Item Models Catalog
            </button>
          </div>
        </div>
        <button className="btn btn-primary d-flex align-items-center gap-2 justify-content-center fw-bold" style={{ height: '44px', paddingLeft: '1.5rem', paddingRight: '1.5rem' }} onClick={() => setShowModal(true)}>
          <Plus size={18} />
          <span>Inward New Item</span>
        </button>
      </div>

      {error && <div className="alert alert-danger border-0 rounded-3 p-2 mb-3 fs-7">{error}</div>}

      <div className="row mb-3 g-2">
        <div className="col-6 col-md-3">
          <div className="bg-white p-3 h-100 rounded-3 border shadow-sm d-flex flex-column justify-content-center" style={{ minHeight: '85px' }}>
            <div className="d-flex justify-content-between align-items-center mb-1">
              <h6 className="text-muted fw-bold mb-0" style={{ fontSize: '0.75rem' }}>Total Item Batches</h6>
              <HardDrive className="text-primary" size={16} />
            </div>
            <div className="d-flex flex-column">
              <h3 className="fw-black mb-0 text-dark" style={{ lineHeight: '1' }}>{metrics.total}</h3>
              <span className="text-muted mt-1" style={{ fontSize: '0.65rem' }}>Batch records</span>
            </div>
          </div>
        </div>
        <div className="col-6 col-md-3">
          <div className="bg-success bg-opacity-10 p-3 h-100 rounded-3 border border-success border-opacity-25 shadow-sm d-flex flex-column justify-content-center" style={{ minHeight: '85px', cursor: 'pointer' }} onClick={() => { setViewTab('inventory'); setActiveTab('In Stock'); setSelectedCategory(null); }}>
            <div className="d-flex justify-content-between align-items-center mb-1">
              <h6 className="text-success fw-bold mb-0" style={{ fontSize: '0.75rem' }}>In Stock Quantity</h6>
              <Box className="text-success" size={16} />
            </div>
            <div className="d-flex flex-column">
              <h3 className="fw-black text-success mb-0" style={{ lineHeight: '1' }}>{metrics.inStock}</h3>
              <span className="text-success text-opacity-75 mt-1" style={{ fontSize: '0.65rem' }}>Units available</span>
            </div>
          </div>
        </div>
        <div className="col-6 col-md-3">
          <div className="bg-danger bg-opacity-10 p-3 h-100 rounded-3 border border-danger border-opacity-25 shadow-sm d-flex flex-column justify-content-center" style={{ minHeight: '85px', cursor: 'pointer' }} onClick={() => { setViewTab('inventory'); setActiveTab('Defective'); setSelectedCategory(null); }}>
            <div className="d-flex justify-content-between align-items-center mb-1">
              <h6 className="text-danger fw-bold mb-0" style={{ fontSize: '0.75rem' }}>Defective Quantity</h6>
              <AlertTriangle className="text-danger" size={16} />
            </div>
            <div className="d-flex flex-column">
              <h3 className="fw-black text-danger mb-0" style={{ lineHeight: '1' }}>{metrics.defective || 0}</h3>
              <span className="text-danger text-opacity-75 mt-1" style={{ fontSize: '0.65rem' }}>Units marked defective</span>
            </div>
          </div>
        </div>
        <div className="col-6 col-md-3">
          <div className="bg-warning bg-opacity-10 p-3 h-100 rounded-3 border border-warning border-opacity-25 shadow-sm d-flex flex-column justify-content-center" style={{ minHeight: '85px', cursor: 'pointer' }} onClick={() => { setViewTab('inventory'); setActiveTab('Refurbished'); setSelectedCategory(null); }}>
            <div className="d-flex justify-content-between align-items-center mb-1">
              <h6 className="text-warning-emphasis fw-bold mb-0" style={{ fontSize: '0.75rem' }}>Refurbished Quantity</h6>
              <RotateCcw className="text-warning" size={16} />
            </div>
            <div className="d-flex flex-column">
              <h3 className="fw-black text-warning-emphasis mb-0" style={{ lineHeight: '1' }}>{metrics.refurbished || 0}</h3>
              <span className="text-warning-emphasis text-opacity-75 mt-1" style={{ fontSize: '0.65rem' }}>Units refurbished</span>
            </div>
          </div>
        </div>
      </div>

      {viewTab === 'models' && (
        <div className="bg-white rounded-4 border shadow-sm p-4 mb-5">
          <div className="d-flex flex-column flex-md-row justify-content-between align-items-md-center mb-4 gap-3">
            <h5 className="fw-bold mb-0">Item Models Catalog</h5>
            <div className="d-flex align-items-center gap-3">
              <div className="input-group" style={{ width: '100%', maxWidth: '250px', height: '36px' }}>
                <span className="input-group-text bg-light border-end-0 px-2"><Search size={14} className="text-muted" /></span>
                <input
                  type="text"
                  className="form-control border-start-0 ps-0 bg-light"
                  style={{ fontSize: '0.85rem' }}
                  placeholder="Search models..."
                  value={catalogSearchQuery}
                  onChange={(e) => setCatalogSearchQuery(e.target.value)}
                />
              </div>
              <button className="btn btn-sm btn-primary d-flex align-items-center gap-1 flex-shrink-0" onClick={openCatalogModal}>
                <Plus size={16} /> Add Model
              </button>
            </div>
          </div>
          <div className="table-responsive border rounded-3">
            <table className="table table-hover mb-0 align-middle">
              <thead className="bg-light">
                <tr>
                  <th className="px-4 py-3 text-muted fw-semibold" style={{ fontSize: '0.8rem' }}>NAME</th>
                  <th className="px-4 py-3 text-muted fw-semibold" style={{ fontSize: '0.8rem' }}>CATEGORY / TYPE</th>
                  <th className="px-4 py-3 text-muted fw-semibold" style={{ fontSize: '0.8rem' }}>SERIALIZED</th>
                  <th className="px-4 py-3 text-muted fw-semibold text-end" style={{ fontSize: '0.8rem' }}>ACTIONS</th>
                </tr>
              </thead>
              <tbody className="border-top-0">
                {catalog.filter(m => m.name.toLowerCase().includes(catalogSearchQuery.toLowerCase()) || m.type.toLowerCase().includes(catalogSearchQuery.toLowerCase())).length === 0 ? (
                  <tr><td colSpan="4" className="text-center py-4 text-muted">No item models found.</td></tr>
                ) : (
                  catalog
                    .filter(m => m.name.toLowerCase().includes(catalogSearchQuery.toLowerCase()) || m.type.toLowerCase().includes(catalogSearchQuery.toLowerCase()))
                    .map(model => {
                      const isInUse = inventory.some(item => item.device_id === model.id);
                      return (
                        <tr key={model.id}>
                          <td className="px-4 py-3 fw-bold">{model.name}</td>
                          <td className="px-4 py-3">
                            <span className="badge bg-light text-dark border px-2 py-1">{model.type}</span>
                          </td>
                          <td className="px-4 py-3">
                            <span className={`badge ${model.is_serialized === 0 ? 'bg-info-subtle text-info border border-info' : 'bg-primary-subtle text-primary border border-primary'} px-2 py-1`}>
                              {model.is_serialized === 0 ? 'Quantity (Non-serialized)' : 'Serialized (IMEI/SIM)'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-end">
                            <button className="btn btn-sm btn-light text-primary me-2 shadow-sm" onClick={() => setEditModel(model)}>Edit</button>
                            <button
                              className={`btn btn-sm btn-light shadow-sm ${isInUse ? 'text-muted' : 'text-danger'}`}
                              onClick={() => !isInUse && handleDeleteModel(model.id)}
                              disabled={isInUse}
                              title={isInUse ? "Cannot delete model used in inventory" : "Delete model"}
                            >
                              Delete
                            </button>
                          </td>
                        </tr>
                      );
                    })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {viewTab === 'inventory' && (
        <div className="bg-white rounded-4 border shadow-sm p-0 overflow-hidden mb-5">
          <div className="p-3 border-bottom bg-white">
            <h5 className="fw-bold mb-3 fs-6">Inventory List</h5>
            <div className="d-flex gap-2">
              <div className="input-group flex-grow-1" style={{ height: '40px' }}>
                <span className="input-group-text bg-white border-end-0 px-2"><Search size={16} className="text-muted" /></span>
                <input
                  type="text"
                  className="form-control border-start-0 ps-0"
                  style={{ fontSize: '0.85rem' }}
                  placeholder="Search IMEI, SIM, Name, Unit..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>
            </div>
          </div>

          <div className="status-filter-group px-3 py-2 bg-white border-bottom">
            {['All', 'In Stock', 'Assigned', 'Defective', 'Refurbished', 'Out of Stock'].map(tab => {
              const isActive = activeTab === tab;
              let btnClass = 'bg-white border text-muted hover-bg-light';
              if (isActive) {
                if (tab === 'In Stock') btnClass = 'border border-success bg-success bg-opacity-10 text-success';
                else if (tab === 'Assigned') btnClass = 'border border-primary bg-primary bg-opacity-10 text-primary';
                else if (tab === 'Defective') btnClass = 'border border-danger bg-danger bg-opacity-10 text-danger';
                else if (tab === 'Refurbished') btnClass = 'border border-warning bg-warning bg-opacity-10 text-warning-emphasis';
                else if (tab === 'Out of Stock') btnClass = 'border border-dark bg-dark bg-opacity-10 text-dark';
                else btnClass = 'border border-primary bg-primary bg-opacity-10 text-primary';
              }
              return (
                <button
                  key={tab}
                  className={`btn btn-sm rounded-pill fw-semibold text-nowrap ${btnClass}`}
                  onClick={() => { setActiveTab(tab); setSelectedCategory(null); setSelectedBulkItems([]); }}
                >
                  {tab}
                </button>
              );
            })}
          </div>

          <div className="p-3 bg-light">
            {!selectedCategory ? (
              <>
                <div className="d-flex justify-content-between align-items-center mb-2 px-1">
                  <span className="fw-bold text-dark" style={{ fontSize: '0.75rem' }}>{categoriesList.length} Categories Found</span>
                </div>

                <div className="d-flex flex-column gap-2">
                  {loading ? (
                    <SkeletonLoader type="list" count={4} />
                  ) : categoriesList.length === 0 ? (
                    <div className="text-center py-4 text-muted bg-white rounded-3 border shadow-sm" style={{ fontSize: '0.8rem' }}>No categories found.</div>
                  ) : (
                    categoriesList.map(category => (
                      <div key={category.device_name} className="bg-white rounded-3 border shadow-sm p-2 px-3 d-flex align-items-center justify-content-between" style={{ cursor: 'pointer', minHeight: '75px' }} onClick={() => { setSelectedCategory(category.device_name); setSelectedBulkItems([]); }}>
                        <div className="d-flex align-items-center gap-3 w-100">
                          <div className="bg-light bg-opacity-50 p-2 rounded-3 border d-flex align-items-center justify-content-center flex-shrink-0" style={{ width: '36px', height: '36px' }}>
                            <span style={{ transform: 'scale(0.8)' }}>{getDeviceIcon(category.device_type_name)}</span>
                          </div>
                          <div className="w-100 d-flex flex-column justify-content-center">
                            <div className="d-flex justify-content-between align-items-center mb-1">
                              <span className="fw-bold text-dark" style={{ fontSize: '0.9rem' }}>{category.device_name}</span>
                              <ChevronRight size={16} className="text-muted" />
                            </div>
                            <div className="d-flex gap-1 flex-wrap">
                              <span className="badge bg-white text-secondary border px-1 py-0 rounded-1 fw-medium" style={{ fontSize: '0.6rem' }}>{categoryStockStats[category.device_name]?.total ?? category.total} Units Total</span>
                              {category.inStock > 0 && <span className="badge bg-white text-success border border-success px-1 py-0 rounded-1 fw-medium" style={{ fontSize: '0.6rem' }}>{category.inStock} In Stock</span>}
                              {category.assigned > 0 && <span className="badge bg-white text-primary border border-primary px-1 py-0 rounded-1 fw-medium" style={{ fontSize: '0.6rem' }}>{category.assigned} Assigned</span>}
                              {category.defective > 0 && <span className="badge bg-white text-danger border border-danger px-1 py-0 rounded-1 fw-medium" style={{ fontSize: '0.6rem' }}>{category.defective} Defective</span>}
                              {category.refurbished > 0 && <span className="badge bg-white text-warning-emphasis border border-warning px-1 py-0 rounded-1 fw-medium" style={{ fontSize: '0.6rem' }}>{category.refurbished} Refurbished</span>}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </>
            ) : (
              <>
                {/* Which category is open */}
                <div className="d-flex align-items-center gap-2 mb-2 px-1">
                  <div className="bg-white p-1 rounded-2 border d-flex align-items-center justify-content-center flex-shrink-0" style={{ width: '30px', height: '30px' }}>
                    <span style={{ transform: 'scale(0.7)' }}>{getDeviceIcon(categoryItems[0]?.device_type_name)}</span>
                  </div>
                  <h6 className="fw-bold text-dark mb-0" style={{ fontSize: '0.95rem' }}>{selectedCategory}</h6>
                  {activeTab !== 'All' && <span className="badge bg-white text-secondary border px-2 py-1 rounded-pill fw-medium" style={{ fontSize: '0.65rem' }}>{activeTab}</span>}
                </div>
                <div className="d-flex justify-content-between align-items-center mb-2 px-1">
                  <div className="d-flex align-items-center gap-3">
                    <button className="btn btn-sm btn-light border text-primary fw-bold d-flex align-items-center gap-1 shadow-sm px-2 py-1" style={{ fontSize: '0.75rem' }} onClick={() => { setSelectedCategory(null); setSelectedBulkItems([]); }}>
                      <ChevronRight size={14} className="text-primary" style={{ transform: 'rotate(180deg)' }} /> Back
                    </button>
                    <div className="form-check m-0 d-flex align-items-center">
                      <input
                        className="form-check-input mt-0"
                        type="checkbox"
                        id="selectAllCheckbox"
                        checked={categoryItems.filter(i => i.status === 'In Stock').length > 0 && selectedBulkItems.length === categoryItems.filter(i => i.status === 'In Stock').length}
                        onChange={(e) => handleSelectAll(e, categoryItems)}
                        disabled={categoryItems.filter(i => i.status === 'In Stock').length === 0}
                      />
                      <label className="form-check-label ms-2 text-muted fw-semibold" htmlFor="selectAllCheckbox" style={{ fontSize: '0.75rem' }}>Select All In Stock</label>
                    </div>
                  </div>
                  <div className="d-flex align-items-center gap-2">
                    {selectedBulkItems.length > 0 && (
                      <button className="btn btn-sm btn-danger d-flex align-items-center gap-1 shadow-sm px-2 py-1" style={{ fontSize: '0.75rem' }} onClick={handleBulkDelete}>
                        <X size={14} /> Delete Selected ({selectedBulkItems.length})
                      </button>
                    )}
                    <span className="fw-bold text-dark" style={{ fontSize: '0.75rem' }}>{categoryItems.length} Batch Records</span>
                  </div>
                </div>

                <div className="d-flex flex-column gap-2">
                  {categoryItems.length === 0 ? (
                    <div className="text-center py-4 text-muted bg-white rounded-3 border shadow-sm" style={{ fontSize: '0.8rem' }}>No items found in {selectedCategory}.</div>
                  ) : (
                    categoryItems.map(item => {
                      const isSerialized = Boolean(item.sim_number || item.imei_number);
                      const qtyDisplay = !isSerialized
                        ? `Qty: ${item.quantity_available ?? item.quantity} ${item.unit_type || 'Piece'}`
                        : (item.sim_number || item.imei_number || '—');
                      const badgeText = item.sim_number ? 'SIM' : item.imei_number ? 'IMEI' : (item.unit_type || 'Attachment');

                      return (
                        <div key={item.id} className="bg-white rounded-3 border shadow-sm p-2 px-3 d-flex align-items-center justify-content-between" style={{ cursor: 'pointer', minHeight: '75px' }} onClick={() => setSelectedItem(item)}>
                          <div className="d-flex align-items-center gap-3 w-100">
                            {item.status === 'In Stock' && (
                              <div className="form-check m-0" onClick={e => e.stopPropagation()}>
                                <input
                                  className="form-check-input"
                                  type="checkbox"
                                  checked={selectedBulkItems.includes(item.id)}
                                  onChange={(e) => handleSelectItem(e, item.id)}
                                />
                              </div>
                            )}
                            <div className="bg-light bg-opacity-50 p-2 rounded-3 border d-flex align-items-center justify-content-center flex-shrink-0" style={{ width: '36px', height: '36px' }}>
                              <span style={{ transform: 'scale(0.8)' }}>{getDeviceIcon(item.device_type_name)}</span>
                            </div>
                            <div className="w-100 d-flex flex-column justify-content-center">
                              <div className="d-flex justify-content-between align-items-center mb-1">
                                <div className="d-flex align-items-center gap-2">
                                  <span className="fw-bold text-dark" style={{ fontSize: '0.85rem' }}>
                                    {qtyDisplay}
                                    {item.mac_id ? ` (MAC: ${item.mac_id})` : ''}
                                  </span>
                                  <span className="badge bg-light text-secondary border px-1.5 py-0.5 shadow-none rounded-1" style={{ fontSize: '0.65rem' }}>{badgeText}</span>
                                  {item.ownership_type === 'Customer Own Device' && <span className="badge bg-warning text-dark border border-warning px-1 py-0 shadow-none rounded-1" style={{ fontSize: '0.55rem' }}>COD - {item.customer_name || 'Customer'}</span>}
                                </div>
                                <ChevronRight size={16} className="text-muted" />
                              </div>
                              <div className="d-flex justify-content-between align-items-center mt-1">
                                <div className="d-flex align-items-center">
                                  {getStatusDot(item.status)}
                                </div>
                                <div className="fw-bolder text-dark" style={{ fontSize: '0.85rem' }}>
                                  ₹{Number(item.sell_price || item.bought_price || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}{!isSerialized ? ` / ${item.unit_type || 'Unit'}` : ''}
                                </div>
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
          </div>
        </div>
      )}

      {/* Edit Model Modal */}
      {editModel && createPortal(
        <>
          <div className="modal-backdrop fade show" style={{ zIndex: 1050 }}></div>
          <div className="modal fade show d-block" tabIndex="-1" style={{ zIndex: 1055 }}>
            <div className="modal-dialog modal-dialog-centered modal-md">
              <div className="modal-content border-0 shadow-lg rounded-4 overflow-hidden">
                <div className="modal-header border-bottom bg-light py-3 px-4">
                  <h5 className="modal-title fw-bold fs-6">Edit Item Model</h5>
                  <button type="button" className="btn-close shadow-none" onClick={() => guardEditModel(() => setEditModel(null))}></button>
                </div>
                <div className="modal-body p-4">
                  <form onSubmit={handleUpdateModel}>
                    <div className="mb-3">
                      <label className="form-label fw-bold" style={{ fontSize: '0.85rem' }}>Model Name</label>
                      <input type="text" className="form-control" required value={editModel.name} onChange={e => setEditModel({ ...editModel, name: e.target.value })} />
                    </div>
                    <div className="mb-3">
                      <label className="form-label fw-bold" style={{ fontSize: '0.85rem' }}>Category / Type <span className="text-danger">*</span></label>
                      <CreatableSelect
                        isClearable
                        options={[...new Set(['controller', 'tracker', 'sensor', 'sim', 'camera', 'attachment', 'accessory', 'wire', 'battery', 'relay', 'fuse', 'connector', 'mounting_kit', 'antenna', ...catalog.map(c => c.type)])].filter(Boolean).map(t => ({ value: t, label: t.charAt(0).toUpperCase() + t.slice(1) }))}
                        value={editModel.type ? { value: editModel.type, label: editModel.type.charAt(0).toUpperCase() + editModel.type.slice(1) } : null}
                        onChange={(option) => setEditModel({ ...editModel, type: option ? option.value.toLowerCase() : '' })}
                        placeholder="Select category..."
                        styles={customSelectStyles}
                        menuPortalTarget={document.body}
                      />
                    </div>
                    <div className="mb-3">
                      <div className="form-check form-switch">
                        <input className="form-check-input" type="checkbox" id="editModelSerialized" checked={editModel.is_serialized !== 0} onChange={e => setEditModel({ ...editModel, is_serialized: e.target.checked ? 1 : 0 })} />
                        <label className="form-check-label fw-semibold small" htmlFor="editModelSerialized">Is Serialized Item (Requires IMEI / Serial Numbers)</label>
                      </div>
                    </div>
                    {editModel.is_serialized === 0 && (
                      <div className="mb-3">
                        <label className="form-label fw-bold" style={{ fontSize: '0.85rem' }}>Default Unit Type</label>
                        <Select
                          options={UNIT_TYPES}
                          value={UNIT_TYPES.find(u => u.value === editModel.default_unit) || { value: 'Piece', label: 'Piece' }}
                          onChange={opt => setEditModel({ ...editModel, default_unit: opt ? opt.value : 'Piece' })}
                          styles={customSelectStyles}
                          menuPortalTarget={document.body}
                        />
                      </div>
                    )}
                    <div className="mb-4">
                      <div className="d-flex justify-content-between align-items-center mb-2">
                        <label className="form-label text-muted fw-semibold mb-0">Configuration Flow (Optional)</label>
                        <button type="button" className="btn btn-sm btn-outline-primary py-0 px-2" onClick={() => addFlowStep(true)}>+ Add Step</button>
                      </div>
                      {(editModel.flows || []).map((step, idx) => (
                        <div key={idx} className="border rounded p-3 mb-2 bg-light">
                          <div className="d-flex justify-content-between mb-2">
                            <span className="fw-bold small">Step {idx + 1}</span>
                            <button type="button" className="btn btn-sm text-danger p-0 border-0 bg-transparent" onClick={() => removeFlowStep(idx, true)}><Trash2 size={14} /></button>
                          </div>
                          <input type="text" className="form-control form-control-sm mb-2" placeholder="Step Name (e.g. 1st fitting)" value={step.step_name} onChange={e => updateFlowStep(idx, 'step_name', e.target.value, true)} required />
                          <div className="form-check mb-2">
                            <input className="form-check-input" type="checkbox" id={`req-file-edit-${idx}`} checked={step.requires_file} onChange={e => updateFlowStep(idx, 'requires_file', e.target.checked, true)} />
                            <label className="form-check-label small" htmlFor={`req-file-edit-${idx}`}>Requires File Upload</label>
                          </div>
                          {step.requires_file && (
                            <input type="text" className="form-control form-control-sm mb-2" placeholder="File Description (e.g. Photo of mounting)" value={step.file_description || ''} onChange={e => updateFlowStep(idx, 'file_description', e.target.value, true)} required />
                          )}
                          <div className="form-check mb-2">
                            <input className="form-check-input" type="checkbox" id={`is-fuel-edit-${idx}`} checked={step.is_fuel_calibration || false} onChange={e => updateFlowStep(idx, 'is_fuel_calibration', e.target.checked, true)} />
                            <label className="form-check-label small" htmlFor={`is-fuel-edit-${idx}`}>Is Fuel Calibration Step</label>
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="d-flex justify-content-end gap-2">
                      <button type="button" className="btn btn-light" onClick={() => guardEditModel(() => setEditModel(null))}>Cancel</button>
                      <button type="submit" className="btn btn-primary px-4">Save Changes</button>
                    </div>
                  </form>
                </div>
              </div>
            </div>
          </div>
        </>,
        document.body
      )}

      {/* INWARD NEW ITEM MODAL — Two-Column SaaS Redesign */}
      {showModal && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.55)', zIndex: 1050 }}>
          <div className="modal-dialog modal-dialog-centered" style={{ maxWidth: '920px', width: '95vw', margin: '1.75rem auto' }}>
            <div className="modal-content border-0 rounded-4 shadow-lg overflow-hidden" style={{ maxHeight: '90vh', display: 'flex', flexDirection: 'column' }}>

              {/* HEADER — fixed */}
              <div className="modal-header border-bottom px-4 py-3 bg-white flex-shrink-0">
                <div>
                  <h5 className="modal-title fw-bold mb-0 text-dark" style={{ fontSize: '1.1rem' }}>Inward New Item</h5>
                  <p className="text-muted mb-0" style={{ fontSize: '0.8rem' }}>Add a new item to your inventory</p>
                </div>
                <button type="button" className="btn-close" onClick={() => guardInward(handleDiscard)}></button>
              </div>

              {/* BODY — scrollable */}
              <form onSubmit={handleInward} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
                <div className="inward-body">

                  {/* ── LEFT COLUMN: Item & Inventory ── */}
                  <div className="inward-main px-4 py-4">
                    {replacingDefectiveItem && (
                      <div className="alert alert-warning border border-warning d-flex align-items-center justify-content-between py-2 px-3 mb-3 rounded-3" style={{ fontSize: '0.82rem' }}>
                        <div className="d-flex align-items-center gap-2">
                          <RefreshCw size={15} className="text-warning-emphasis" />
                          <span>
                            Replacing Defective Unit: <strong>{replacingDefectiveItem.device_name}</strong> ({replacingDefectiveItem.imei_number || replacingDefectiveItem.sim_number || replacingDefectiveItem.id})
                          </span>
                        </div>
                        <button type="button" className="btn btn-sm btn-link text-decoration-none text-muted p-0 ms-2" onClick={() => setReplacingDefectiveItem(null)}>
                          Cancel Replacement Link
                        </button>
                      </div>
                    )}
                    {modalError && <div className="alert alert-danger py-2 px-3 mb-4 small rounded-3">{modalError}</div>}

                    {/* ITEM TYPE */}
                    <div className="mb-1" style={{ fontSize: '0.7rem', fontWeight: 700, color: '#888', textTransform: 'uppercase', letterSpacing: '0.6px' }}>Item Type</div>
                    <div className="d-flex gap-2 flex-wrap mb-3">
                      {[
                        { id: 'device', label: 'Device', icon: Cpu },
                        { id: 'sim', label: 'SIM Card', icon: Smartphone },
                        { id: 'attachment', label: 'Accessory', icon: HardDrive },
                        { id: 'other', label: 'Other', icon: Activity }
                      ].map(t => {
                        const Icon = t.icon;
                        const sel = formData.item_type === t.id;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => handleItemTypeChange(t.id)}
                            className={`btn btn-sm d-flex align-items-center gap-1 px-3 py-1 rounded-pill ${sel ? 'btn-primary shadow-sm' : 'btn-outline-secondary text-muted'}`}
                            style={{ fontSize: '0.82rem', fontWeight: sel ? 600 : 400 }}
                          >
                            <Icon size={13} /> {t.label}
                          </button>
                        );
                      })}
                    </div>

                    {/* Item TYPE context */}
                    <p className="text-muted mb-3" style={{ fontSize: '0.78rem' }}>
                      {formData.item_type === 'device' && 'Add a physical device such as a tracker, camera, or sensor.'}
                      {formData.item_type === 'sim' && 'Add a SIM card for cellular connectivity.'}
                      {formData.item_type === 'attachment' && 'Add a non-serialized accessory such as wire, battery, relay, or fuse.'}
                      {formData.item_type === 'other' && 'Add any other hardware or component.'}
                    </p>

                    {/* MODEL SELECTOR */}
                    <div className="mb-3">
                      <div className="d-flex justify-content-between align-items-center mb-1">
                        <label className="form-label fw-semibold mb-0" style={{ fontSize: '0.85rem' }}>
                          {formData.item_type === 'device' ? 'Device Model' : formData.item_type === 'sim' ? 'SIM Model' : 'Item / Model'} <span className="text-danger">*</span>
                        </label>
                        <button type="button" className="btn btn-link btn-sm p-0 text-primary fw-semibold text-decoration-none" style={{ fontSize: '0.8rem' }} onClick={openCatalogModal}>
                          + Add New
                        </button>
                      </div>
                      <Select
                        options={filteredCatalogOptions}
                        value={filteredCatalogOptions.find(o => o.value === formData.device_id) || null}
                        onChange={handleModelSelectChange}
                        placeholder={`Select ${formData.item_type === 'device' ? 'device' : formData.item_type === 'sim' ? 'SIM' : 'accessory'} model...`}
                        isClearable
                        styles={customSelectStyles}
                        menuPortalTarget={document.body}
                        required
                      />
                      {/* Item preview */}
                      {formData.device_id && (() => {
                        const m = catalog.find(c => c.id === formData.device_id);
                        return m ? (
                          <div className="d-flex align-items-center gap-2 mt-2 px-2 py-1 rounded-2" style={{ background: 'var(--surface-accent, #f0f6ff)', fontSize: '0.78rem' }}>
                            <Box size={13} className="text-primary flex-shrink-0" />
                            <span className="fw-semibold text-dark">{m.name}</span>
                            <span className="text-muted">·</span>
                            <span className="text-muted" style={{ textTransform: 'capitalize' }}>{m.type}</span>
                            {m.is_serialized === 0 && <span className="text-muted">· {m.default_unit || 'Piece'}</span>}
                          </div>
                        ) : null;
                      })()}
                    </div>

                    {/* OWNERSHIP (Device / SIM) */}
                    {(formData.item_type === 'device' || formData.item_type === 'sim') && (
                      <div className="row g-3 mb-3">
                        <div className={formData.ownership_type === 'Customer Own Device' ? 'col-md-6' : 'col-12'}>
                          <label className="form-label fw-semibold mb-1" style={{ fontSize: '0.85rem' }}>Ownership <span className="text-danger">*</span></label>
                          <Select
                            options={[{ value: 'Company', label: 'Company' }, { value: 'Customer Own Device', label: 'Customer Own Device' }]}
                            value={{ value: formData.ownership_type, label: formData.ownership_type === 'Company' ? 'Company' : 'Customer Own Device' }}
                            onChange={opt => setFormData({ ...formData, ownership_type: opt?.value || 'Company', customer_id: opt?.value === 'Company' ? '' : formData.customer_id })}
                            styles={customSelectStyles}
                            menuPortalTarget={document.body}
                            required
                          />
                        </div>
                        {formData.ownership_type === 'Customer Own Device' && (
                          <div className="col-md-6">
                            <label className="form-label fw-semibold mb-1" style={{ fontSize: '0.85rem' }}>Customer <span className="text-danger">*</span></label>
                            <Select
                              options={customers.map(c => ({ value: c.id, label: `${c.Name}${c.Company_short_name ? ` (${c.Company_short_name})` : ''}` }))}
                              value={customers.filter(c => c.id === formData.customer_id).map(c => ({ value: c.id, label: `${c.Name}${c.Company_short_name ? ` (${c.Company_short_name})` : ''}` }))[0] || null}
                              onChange={opt => setFormData({ ...formData, customer_id: opt?.value || '' })}
                              placeholder="Search customer..."
                              isClearable
                              styles={customSelectStyles}
                              menuPortalTarget={document.body}
                              required
                            />
                          </div>
                        )}
                      </div>
                    )}

                    {/* DEVICE — IMEI / Serial numbers (mandatory, always serialized) */}
                    {formData.item_type === 'device' && (
                      <div className="mb-3">
                        <div className="d-flex justify-content-between align-items-center mb-1">
                          <label className="form-label fw-semibold mb-0" style={{ fontSize: '0.85rem' }}>IMEI / Serial Numbers <span className="text-danger">*</span></label>
                          <div className="d-flex gap-2 align-items-center">
                            <button type="button" className="btn btn-link btn-sm p-0 text-primary fw-semibold text-decoration-none d-flex align-items-center gap-1" style={{ fontSize: '0.78rem' }} onClick={downloadTemplate}>
                              <FileSpreadsheet size={13} /> Template
                            </button>
                            <label className="btn btn-outline-secondary btn-sm excel-upload-btn d-flex align-items-center gap-1 mb-0" style={{ fontSize: '0.78rem', cursor: 'pointer' }}>
                              <input type="file" accept=".xlsx,.xls" style={{ display: 'none' }} onChange={handleFileUpload} ref={fileInputRef} />
                              <Plus size={13} /> Excel
                            </label>
                          </div>
                        </div>
                        <DeviceIdentifierInput
                          tags={formData.imei_numbers}
                          setTags={tags => setFormData({ ...formData, imei_numbers: tags })}
                          leadingZero={isRoverGpsModel(catalog.find(c => c.id === formData.device_id))}
                        />
                      </div>
                    )}

                    {/* SIM — SIM numbers input */}
                    {(formData.item_type === 'sim' || formData.is_sim) && (
                      <div className="mb-3">
                        <div className="d-flex justify-content-between align-items-center mb-1">
                          <label className="form-label fw-semibold mb-0" style={{ fontSize: '0.85rem' }}>SIM Numbers <span className="text-danger">*</span></label>
                          <div className="d-flex gap-2 align-items-center">
                            <button type="button" className="btn btn-link btn-sm p-0 text-primary fw-semibold text-decoration-none d-flex align-items-center gap-1" style={{ fontSize: '0.78rem' }} onClick={downloadTemplate}>
                              <FileSpreadsheet size={13} /> Template
                            </button>
                            <label className="btn btn-outline-secondary btn-sm excel-upload-btn d-flex align-items-center gap-1 mb-0" style={{ fontSize: '0.78rem', cursor: 'pointer' }}>
                              <input type="file" accept=".xlsx,.xls" style={{ display: 'none' }} onChange={handleFileUpload} ref={fileInputRef} />
                              <Plus size={13} /> Excel
                            </label>
                          </div>
                        </div>
                        <SimIdentifierInput tags={formData.sim_numbers} setTags={tags => setFormData({ ...formData, sim_numbers: tags })} />
                        <div className="mt-3">
                          <div className="d-flex justify-content-between align-items-center mb-1">
                            <label className="form-label fw-semibold mb-0" style={{ fontSize: '0.85rem' }}>SIM Provider</label>
                            {newProvider === null && (
                              <button type="button" className="btn btn-link btn-sm p-0 text-primary fw-semibold text-decoration-none" style={{ fontSize: '0.8rem' }} onClick={() => setNewProvider('')}>
                                + Add New
                              </button>
                            )}
                          </div>
                          {newProvider === null ? (
                            <Select
                              options={simProviders}
                              value={simProviders.find(o => o.value === formData.sim_provider) || null}
                              onChange={opt => handleSelectChange('sim_provider', opt)}
                              placeholder="Select provider..."
                              isClearable
                              styles={customSelectStyles}
                              menuPortalTarget={document.body}
                              required
                            />
                          ) : (
                            <div className="d-flex gap-2">
                              <input
                                type="text"
                                className="form-control"
                                placeholder="Enter provider name (e.g. Airtel)..."
                                value={newProvider}
                                onChange={e => setNewProvider(e.target.value)}
                                onKeyDown={e => {
                                  if (e.key === 'Enter') { e.preventDefault(); handleAddProvider(); }
                                  else if (e.key === 'Escape') setNewProvider(null);
                                }}
                                autoFocus
                              />
                              <button type="button" className="btn btn-primary d-flex align-items-center" onClick={handleAddProvider} disabled={addingProvider || !newProvider.trim()} title="Save provider">
                                {addingProvider ? <span className="spinner-border spinner-border-sm" /> : <Check size={18} />}
                              </button>
                              <button type="button" className="btn btn-light border d-flex align-items-center" onClick={() => setNewProvider(null)} disabled={addingProvider} title="Cancel">
                                <X size={18} />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* ATTACHMENT / OTHER — Quantity + Unit */}
                    {(formData.item_type === 'attachment' || formData.item_type === 'other') && (
                      <div className="row g-3 mb-3">
                        <div className="col-7">
                          <label className="form-label fw-semibold mb-1" style={{ fontSize: '0.85rem' }}>Quantity <span className="text-danger">*</span></label>
                          <input type="number" step="any" min="0.01" className="form-control" value={formData.quantity} onChange={e => setFormData({ ...formData, quantity: e.target.value })} placeholder="e.g. 500" required />
                        </div>
                        <div className="col-5">
                          <label className="form-label fw-semibold mb-1" style={{ fontSize: '0.85rem' }}>Unit <span className="text-danger">*</span></label>
                          <Select options={UNIT_TYPES} value={UNIT_TYPES.find(u => u.value === formData.unit_type) || UNIT_TYPES[0]} onChange={opt => setFormData({ ...formData, unit_type: opt?.value || 'Piece' })} styles={customSelectStyles} menuPortalTarget={document.body} required />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* ── RIGHT COLUMN: Pricing + Live Summary ── */}
                  <div className="px-4 py-4 d-flex flex-column overflow-auto" style={{ flex: '0 0 300px', background: 'var(--surface-subtle, #f8f9fb)', borderLeft: '1px solid var(--border-subtle, #e9ecef)' }}>

                    {/* SUPPLIER */}
                    <div className="mb-3">
                      <label className="form-label fw-semibold mb-1" style={{ fontSize: '0.85rem' }}>Supplier</label>
                      <input
                        type="text"
                        className="form-control"
                        value={formData.bought_from}
                        onChange={e => setFormData({ ...formData, bought_from: e.target.value })}
                        placeholder="Vendor / Supplier name"
                        style={{ background: 'var(--bg-secondary)' }}
                      />
                    </div>

                    {/* PRICES */}
                    {formData.ownership_type !== 'Customer Own Device' && (
                      <>
                        <div className="mb-3">
                          <label className="form-label fw-semibold mb-1" style={{ fontSize: '0.85rem' }}>
                            {formData.is_serialized ? 'Purchase Price' : 'Bought Price / Unit'}
                          </label>
                          <div className="input-group">
                            <span className="input-group-text bg-white" style={{ fontSize: '0.85rem' }}>₹</span>
                            <input type="number" step="0.01" min="0" className="form-control" style={{ background: 'var(--bg-secondary)' }} value={formData.bought_price} onChange={e => setFormData({ ...formData, bought_price: e.target.value })} placeholder="0.00" />
                          </div>
                        </div>
                        <div className="mb-3">
                          <label className="form-label fw-semibold mb-1" style={{ fontSize: '0.85rem' }}>
                            {formData.is_serialized ? 'Selling Price' : 'Sell Price / Unit'}
                          </label>
                          <div className="input-group">
                            <span className="input-group-text bg-white" style={{ fontSize: '0.85rem' }}>₹</span>
                            <input type="number" step="0.01" min="0" className="form-control" style={{ background: 'var(--bg-secondary)' }} value={formData.sell_price} onChange={e => setFormData({ ...formData, sell_price: e.target.value })} placeholder="0.00" />
                          </div>
                        </div>

                        {/* TAX CLASSIFICATION */}
                        <div className="border-top pt-3 mt-3 mb-3">
                          <div className="d-flex justify-content-between align-items-center mb-2">
                            <span className="fw-bold text-dark" style={{ fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                              Tax Classification
                            </span>
                            {formData.device_id && (
                              <span className="badge bg-primary-subtle text-primary border border-primary-subtle rounded-pill px-2 py-0.5" style={{ fontSize: '0.68rem' }}>
                                Master Auto-loaded
                              </span>
                            )}
                          </div>

                          <div className="mb-2">
                            <label className="form-label fw-semibold mb-1" style={{ fontSize: '0.78rem' }}>Type</label>
                            <div className="d-flex gap-2">
                              <button
                                type="button"
                                className={`btn btn-sm flex-fill ${formData.tax_type === 'goods' ? 'btn-primary' : 'btn-outline-secondary'}`}
                                onClick={() => setFormData({ ...formData, tax_type: 'goods' })}
                                style={{ fontSize: '0.78rem' }}
                              >
                                Goods (HSN)
                              </button>
                              <button
                                type="button"
                                className={`btn btn-sm flex-fill ${formData.tax_type === 'service' ? 'btn-primary' : 'btn-outline-secondary'}`}
                                onClick={() => setFormData({ ...formData, tax_type: 'service' })}
                                style={{ fontSize: '0.78rem' }}
                              >
                                Service (SAC)
                              </button>
                            </div>
                          </div>

                          {formData.tax_type === 'goods' ? (
                            <div className="mb-2">
                              <label className="form-label fw-semibold mb-1" style={{ fontSize: '0.78rem' }}>HSN Code</label>
                              <input
                                type="text"
                                className="form-control form-control-sm"
                                style={{ background: 'var(--bg-secondary)' }}
                                value={formData.hsn_code || ''}
                                onChange={e => setFormData({ ...formData, hsn_code: e.target.value })}
                                placeholder="e.g. 85444999"
                              />
                            </div>
                          ) : (
                            <div className="mb-2">
                              <label className="form-label fw-semibold mb-1" style={{ fontSize: '0.78rem' }}>SAC Code</label>
                              <input
                                type="text"
                                className="form-control form-control-sm"
                                style={{ background: 'var(--bg-secondary)' }}
                                value={formData.sac_code || ''}
                                onChange={e => setFormData({ ...formData, sac_code: e.target.value })}
                                placeholder="e.g. 998313"
                              />
                            </div>
                          )}

                          <div className="mb-2">
                            <label className="form-label fw-semibold mb-1" style={{ fontSize: '0.78rem' }}>GST Rate</label>
                            <select
                              className="form-select form-select-sm"
                              style={{ background: 'var(--bg-secondary)' }}
                              value={formData.gst_rate || '18'}
                              onChange={e => {
                                const rate = Number(e.target.value) || 0;
                                setFormData({
                                  ...formData,
                                  gst_rate: e.target.value,
                                  cgst_percentage: String(rate / 2),
                                  sgst_percentage: String(rate / 2)
                                });
                              }}
                            >
                              <option value="0">0% GST</option>
                              <option value="5">5% GST</option>
                              <option value="12">12% GST</option>
                              <option value="18">18% GST (Standard)</option>
                              <option value="28">28% GST</option>
                            </select>
                          </div>
                        </div>

                        {/* LIVE PURCHASE SUMMARY */}
                        <div className="mt-auto">
                          <div className="mb-2" style={{ fontSize: '0.7rem', fontWeight: 700, color: '#888', textTransform: 'uppercase', letterSpacing: '0.6px' }}>Purchase Summary</div>
                          {!formData.device_id || (!formData.bought_price) ? (
                            <div className="text-center py-3 px-2" style={{ color: '#aaa', fontSize: '0.8rem' }}>
                              <Box size={24} style={{ opacity: 0.3, marginBottom: '8px' }} />
                              <p className="mb-0">Complete item and pricing details to see a live purchase summary.</p>
                            </div>
                          ) : (
                            <div className="bg-white rounded-3 p-3" style={{ border: '1px solid #e3e8f0' }}>
                              {/* Item info */}
                              {(() => {
                                const m = catalog.find(c => c.id === formData.device_id);
                                return m ? (
                                  <div className="mb-3 pb-2 border-bottom">
                                    <div className="fw-bold text-dark" style={{ fontSize: '0.9rem' }}>{m.name}</div>
                                    <div className="text-muted" style={{ fontSize: '0.75rem', textTransform: 'capitalize' }}>{m.type}</div>
                                  </div>
                                ) : null;
                              })()}

                              <div className="d-flex flex-column gap-2" style={{ fontSize: '0.82rem' }}>
                                <div className="d-flex justify-content-between">
                                  <span className="text-muted">{formData.is_serialized ? 'Items' : 'Quantity'}</span>
                                  <span className="fw-semibold">{totalItemCount} {!formData.is_serialized ? formData.unit_type : ''}</span>
                                </div>
                                <div className="d-flex justify-content-between">
                                  <span className="text-muted">{formData.is_serialized ? 'Unit Price' : 'Price / Unit'}</span>
                                  <span className="fw-semibold">₹{Number(formData.bought_price || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                                </div>
                                <div className="d-flex justify-content-between">
                                  <span className="text-muted">Subtotal</span>
                                  <span className="fw-semibold">₹{calculatedNetPurchaseValue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                                </div>
                                {(cgstPct > 0 || sgstPct > 0) && (
                                  <div className="d-flex justify-content-between">
                                    <span className="text-muted">Tax ({cgstPct + sgstPct}%)</span>
                                    <span className="fw-semibold">₹{calculatedGstAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                                  </div>
                                )}
                                <div className="border-top mt-1 pt-2 d-flex justify-content-between align-items-center">
                                  <span className="fw-bold text-dark" style={{ fontSize: '0.88rem' }}>Total</span>
                                  <span className="fw-bold text-primary" style={{ fontSize: '1.05rem' }}>₹{calculatedGrandTotalValue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </div>

                {/* STICKY FOOTER */}
                <div className="modal-footer border-top px-4 py-3 bg-white flex-shrink-0 d-flex justify-content-end gap-2">
                  <button type="button" className="btn btn-outline-danger px-4 py-2 fw-semibold" onClick={() => guardInward(handleDiscard)}>Cancel</button>
                  <button type="submit" className="btn btn-primary px-4 py-2 fw-bold d-flex align-items-center gap-2" disabled={modalLoading || !formData.device_id}>
                    {modalLoading ? <span className="spinner-border spinner-border-sm" /> : <Save size={16} />}
                    <span>{modalLoading ? 'Saving...' : 'Save Item'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ADD ITEM MODEL MODAL */}
      {showCatalogModal && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1060 }}>
          <div className="modal-dialog modal-dialog-centered modal-md">
            <div className="modal-content border-0 rounded-4 shadow-lg modal-content-premium">
              <div className="modal-header border-bottom p-4">
                <h5 className="modal-title fw-extrabold">Add New Item Model</h5>
                <button type="button" className="btn-close" onClick={() => guardCatalog(closeCatalogModal)}></button>
              </div>
              <form onSubmit={handleAddCatalog}>
                <div className="modal-body p-4">
                  {catalogError && <div className="alert alert-danger mb-3 py-2 px-3">{catalogError}</div>}
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Model Name <span className="text-danger">*</span></label>
                    <input type="text" className="form-control form-control-premium" value={newModelData.name} onChange={(e) => setNewModelData({ ...newModelData, name: e.target.value })} required placeholder="e.g. 2-Core Wire or Relay" />
                  </div>
                  <div className="mb-3">
                    <label className="form-label text-muted fw-semibold">Category / Type <span className="text-danger">*</span></label>
                    <CreatableSelect
                      isClearable
                      options={[
                        { value: 'attachment', label: 'Attachment' },
                        { value: 'accessory', label: 'Accessory' },
                        { value: 'wire', label: 'Wire / Cable' },
                        { value: 'battery', label: 'Battery' },
                        { value: 'relay', label: 'Relay' },
                        { value: 'fuse', label: 'Fuse' },
                        { value: 'connector', label: 'Connector' },
                        { value: 'mounting_kit', label: 'Mounting Kit' },
                        { value: 'antenna', label: 'Antenna' },
                        { value: 'tracker', label: 'Tracker (Device)' },
                        { value: 'camera', label: 'Camera (Device)' },
                        { value: 'sensor', label: 'Sensor (Device)' },
                        { value: 'sim', label: 'SIM Card' },
                        { value: 'other', label: 'Other' }
                      ]}
                      value={newModelData.type ? { value: newModelData.type, label: newModelData.type.charAt(0).toUpperCase() + newModelData.type.slice(1) } : null}
                      onChange={(option) => setNewModelData({ ...newModelData, type: option ? option.value.toLowerCase() : null })}
                      placeholder="Select or type category..."
                      styles={customSelectStyles}
                      menuPortalTarget={document.body}
                    />
                  </div>
                  <div className="mb-3">
                    <div className="form-check form-switch">
                      <input className="form-check-input" type="checkbox" id="newModelSerialized" checked={newModelData.is_serialized} onChange={e => setNewModelData({ ...newModelData, is_serialized: e.target.checked })} />
                      <label className="form-check-label fw-semibold small" htmlFor="newModelSerialized">Serialized Item (Requires IMEI / Serial Number)</label>
                    </div>
                  </div>
                  {!newModelData.is_serialized && (
                    <div className="mb-3">
                      <label className="form-label text-muted fw-semibold">Default Unit Type</label>
                      <Select
                        options={UNIT_TYPES}
                        value={UNIT_TYPES.find(u => u.value === newModelData.default_unit) || { value: 'Piece', label: 'Piece' }}
                        onChange={opt => setNewModelData({ ...newModelData, default_unit: opt ? opt.value : 'Piece' })}
                        styles={customSelectStyles}
                        menuPortalTarget={document.body}
                      />
                    </div>
                  )}
                  <div className="mb-3">
                    <div className="d-flex justify-content-between align-items-center mb-2">
                      <label className="form-label text-muted fw-semibold mb-0">Configuration Flow (Optional)</label>
                      <button type="button" className="btn btn-sm btn-outline-primary py-0 px-2" onClick={() => addFlowStep(false)}>+ Add Step</button>
                    </div>
                    {(newModelData.flows || []).map((step, idx) => (
                      <div key={idx} className="border rounded p-3 mb-2 bg-light">
                        <div className="d-flex justify-content-between mb-2">
                          <span className="fw-bold small">Step {idx + 1}</span>
                          <button type="button" className="btn btn-sm text-danger p-0 border-0 bg-transparent" onClick={() => removeFlowStep(idx, false)}><Trash2 size={14} /></button>
                        </div>
                        <input type="text" className="form-control form-control-sm mb-2" placeholder="Step Name (e.g. 1st fitting)" value={step.step_name} onChange={e => updateFlowStep(idx, 'step_name', e.target.value, false)} required />
                        <div className="form-check mb-2">
                          <input className="form-check-input" type="checkbox" id={`req-file-${idx}`} checked={step.requires_file} onChange={e => updateFlowStep(idx, 'requires_file', e.target.checked, false)} />
                          <label className="form-check-label small" htmlFor={`req-file-${idx}`}>Requires File Upload</label>
                        </div>
                        {step.requires_file && (
                          <input type="text" className="form-control form-control-sm mb-2" placeholder="File Description (e.g. Photo of mounting)" value={step.file_description || ''} onChange={e => updateFlowStep(idx, 'file_description', e.target.value, false)} required />
                        )}
                        <div className="form-check mb-2">
                          <input className="form-check-input" type="checkbox" id={`is-fuel-${idx}`} checked={step.is_fuel_calibration || false} onChange={e => updateFlowStep(idx, 'is_fuel_calibration', e.target.checked, false)} />
                          <label className="form-check-label small" htmlFor={`is-fuel-${idx}`}>Is Fuel Calibration Step</label>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="modal-footer border-top p-4">
                  <button type="button" className="btn btn-secondary px-3" onClick={() => guardCatalog(closeCatalogModal)}>Cancel</button>
                  <button type="submit" className="btn btn-primary px-3 d-flex align-items-center gap-2" disabled={catalogLoading}>
                    {catalogLoading && <span className="spinner-border spinner-border-sm" />}
                    <span>Add Model</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* SELECTED ITEM DRAWER / DETAILS MODAL */}
      {selectedItem && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}>
          <div className="modal-dialog modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content border-0 rounded-4 shadow-lg modal-content-premium mt-auto mt-md-0" style={{ maxHeight: '90vh' }}>
              <div className="modal-header border-bottom-0 pt-4 pb-2 px-4 position-relative justify-content-center">
                <div className="position-absolute top-0 start-50 translate-middle-x mt-2 rounded-pill bg-secondary bg-opacity-25" style={{ width: '40px', height: '4px' }}></div>
                <h5 className="modal-title fw-extrabold me-auto">Item Details</h5>
                <button type="button" className="btn btn-sm btn-light rounded-circle p-2 d-flex align-items-center justify-content-center" onClick={() => setSelectedItem(null)}><X size={18} /></button>
              </div>
              <div className="modal-body p-4 pt-0">
                <div className="bg-white rounded-4 border p-3 d-flex align-items-center justify-content-between mb-4 mt-2">
                  <div className="d-flex align-items-center gap-3">
                    <div className="bg-white p-3 rounded-4 border d-flex align-items-center justify-content-center flex-shrink-0">
                      {getDeviceIcon(selectedItem.device_type_name)}
                    </div>
                    <div>
                      <div className="d-flex align-items-center gap-2 mb-1">
                        <span className="fw-bolder text-dark fs-5">
                          {selectedItem.sim_number || selectedItem.imei_number || `${selectedItem.quantity_available ?? selectedItem.quantity} ${selectedItem.unit_type || 'Piece'}`}
                        </span>
                        <span className="badge bg-light text-secondary border px-2">
                          {selectedItem.sim_number ? 'SIM' : selectedItem.imei_number ? 'IMEI' : (selectedItem.unit_type || 'Quantity Item')}
                        </span>
                      </div>
                      <div className="text-muted fw-semibold" style={{ fontSize: '0.9rem' }}>{selectedItem.device_name}</div>
                    </div>
                  </div>
                  <div>{getStatusBadge(selectedItem.status)}</div>
                </div>

                {selectedItem.status === 'Assigned' && (
                  <div className="bg-primary bg-opacity-10 rounded-4 p-3 mb-4 border border-primary border-opacity-25">
                    <h6 className="fw-bold text-primary mb-3 text-uppercase" style={{ fontSize: '0.75rem', letterSpacing: '0.5px' }}>Assignment Details</h6>
                    <div className="d-flex flex-column gap-2">
                      {selectedItem.assigned_customer_name && (
                        <div className="d-flex justify-content-between align-items-center">
                          <span className="text-muted fw-semibold" style={{ fontSize: '0.8rem' }}>Assigned To</span>
                          <span className="fw-bold text-dark" style={{ fontSize: '0.85rem' }}>{selectedItem.assigned_customer_name}</span>
                        </div>
                      )}
                      {selectedItem.assigned_truck_number && (
                        <div className="d-flex justify-content-between align-items-center">
                          <span className="text-muted fw-semibold" style={{ fontSize: '0.8rem' }}>Vehicle / Truck</span>
                          <span className="fw-bold text-dark" style={{ fontSize: '0.85rem' }}>{selectedItem.assigned_truck_number}</span>
                        </div>
                      )}
                      {selectedItem.assigned_invoice_number && (
                        <div className="d-flex justify-content-between align-items-center">
                          <span className="text-muted fw-semibold" style={{ fontSize: '0.8rem' }}>Invoice</span>
                          <span className="fw-bold text-dark" style={{ fontSize: '0.85rem' }}>{selectedItem.assigned_invoice_number}</span>
                        </div>
                      )}
                      {selectedItem.installed_at && (
                        <div className="d-flex justify-content-between align-items-center">
                          <span className="text-muted fw-semibold" style={{ fontSize: '0.8rem' }}>Installed On</span>
                          <span className="fw-bold text-dark" style={{ fontSize: '0.85rem' }}>{indiaTime(selectedItem.installed_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <div className="d-flex flex-column gap-3">
                  <div className="d-flex justify-content-between align-items-center border-bottom pb-3">
                    <span className="text-muted fw-bold" style={{ fontSize: '0.75rem', letterSpacing: '0.5px' }}>ITEM CATEGORY</span>
                    <span className="fw-semibold text-dark">{selectedItem.device_type_name}</span>
                  </div>
                  {(!selectedItem.sim_number && !selectedItem.imei_number) && (
                    <div className="d-flex justify-content-between align-items-center border-bottom pb-3">
                      <span className="text-muted fw-bold" style={{ fontSize: '0.75rem', letterSpacing: '0.5px' }}>AVAILABLE QUANTITY</span>
                      <span className="fw-bold text-success">{selectedItem.quantity_available ?? selectedItem.quantity} / {selectedItem.quantity} {selectedItem.unit_type || 'Piece'}</span>
                    </div>
                  )}
                  <div className="d-flex justify-content-between align-items-center border-bottom pb-3">
                    <span className="text-muted fw-bold" style={{ fontSize: '0.75rem', letterSpacing: '0.5px' }}>OWNERSHIP</span>
                    <span className="fw-semibold text-dark">{selectedItem.ownership_type || 'Company'} {selectedItem.customer_name ? `(${selectedItem.customer_name})` : ''}</span>
                  </div>
                  <div className="d-flex justify-content-between align-items-center border-bottom pb-3">
                    <span className="text-muted fw-bold" style={{ fontSize: '0.75rem', letterSpacing: '0.5px' }}>BOUGHT FROM</span>
                    <span className="fw-semibold text-dark">{selectedItem.bought_from || '-'}</span>
                  </div>
                  <div className="d-flex justify-content-between align-items-center border-bottom pb-3">
                    <span className="text-muted fw-bold" style={{ fontSize: '0.75rem', letterSpacing: '0.5px' }}>BOUGHT PRICE</span>
                    <span className="fw-semibold text-dark">₹{Number(selectedItem.bought_price || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })} {!selectedItem.sim_number && !selectedItem.imei_number ? `/ ${selectedItem.unit_type || 'Unit'}` : ''}</span>
                  </div>
                  <div className="d-flex justify-content-between align-items-center border-bottom pb-3">
                    <span className="text-muted fw-bold" style={{ fontSize: '0.75rem', letterSpacing: '0.5px' }}>SELL PRICE</span>
                    <span className="fw-semibold text-dark">₹{Number(selectedItem.sell_price || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })} {!selectedItem.sim_number && !selectedItem.imei_number ? `/ ${selectedItem.unit_type || 'Unit'}` : ''}</span>
                  </div>
                  <div className="d-flex justify-content-between align-items-center border-bottom pb-3">
                    <span className="text-muted fw-bold" style={{ fontSize: '0.75rem', letterSpacing: '0.5px' }}>DATE ADDED</span>
                    <span className="fw-semibold text-dark">{indiaTime(selectedItem.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
                  </div>
                  {selectedItem.last_used_at && (
                    <div className="d-flex justify-content-between align-items-center border-bottom pb-3">
                      <span className="text-muted fw-bold" style={{ fontSize: '0.75rem', letterSpacing: '0.5px' }}>LAST USED</span>
                      <span className="fw-semibold text-dark">{dbTime(selectedItem.last_used_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
                    </div>
                  )}
                  {selectedItem.remarks && (
                    <div className="d-flex justify-content-between align-items-center border-bottom pb-3">
                      <span className="text-muted fw-bold" style={{ fontSize: '0.75rem', letterSpacing: '0.5px' }}>REMARKS</span>
                      <span className="fw-semibold text-dark" style={{ whiteSpace: 'pre-wrap' }}>{selectedItem.remarks}</span>
                    </div>
                  )}
                </div>
              </div>
              <div className="modal-footer border-top-0 px-4 pb-4 pt-0 d-flex gap-2">
                {selectedItem.status === 'Defective' ? (
                  <div className="d-flex flex-wrap gap-2 w-100">
                    <button type="button" className="btn bg-white border fw-bold flex-fill text-primary py-2.5 rounded-3 d-flex align-items-center justify-content-center gap-1.5" onClick={() => handleEditItem(selectedItem)}>
                      <Edit2 size={15} /> Edit Item
                    </button>
                    <button type="button" className="btn btn-outline-danger fw-bold flex-fill py-2.5 rounded-3 d-flex align-items-center justify-content-center gap-1.5" onClick={() => handleDeleteItem(selectedItem.id)}>
                      <Trash2 size={15} /> Remove Item
                    </button>
                    <button type="button" className="btn btn-outline-success fw-bold flex-fill py-2.5 rounded-3 d-flex align-items-center justify-content-center gap-1.5" onClick={() => handleRefurbishItem(selectedItem)}>
                      <RotateCcw size={15} /> Refurbish
                    </button>
                    <button type="button" className="btn btn-primary fw-bold flex-fill py-2.5 rounded-3 d-flex align-items-center justify-content-center gap-1.5" onClick={() => handleReplaceDefectiveItem(selectedItem)}>
                      <RefreshCw size={15} /> Replace Item
                    </button>
                  </div>
                ) : selectedItem.status === 'Refurbished' ? (
                  <div className="d-flex flex-wrap gap-2 w-100">
                    <button type="button" className="btn bg-white border fw-bold flex-fill text-primary py-2.5 rounded-3 d-flex align-items-center justify-content-center gap-1.5" onClick={() => handleEditItem(selectedItem)}>
                      <Edit2 size={15} /> Edit Item
                    </button>
                    <button type="button" className="btn btn-outline-success fw-bold flex-fill py-2.5 rounded-3 d-flex align-items-center justify-content-center gap-1.5" onClick={() => handleMoveToStock(selectedItem)}>
                      <Box size={15} /> Move to In Stock
                    </button>
                    <button type="button" className="btn btn-danger text-white border-0 fw-bold flex-fill py-2.5 rounded-3 d-flex align-items-center justify-content-center gap-1.5" onClick={() => handleDeleteItem(selectedItem.id)}>
                      <Trash2 size={15} /> Remove Item
                    </button>
                  </div>
                ) : (
                  <div className="d-flex flex-wrap gap-2 w-100">
                    <button type="button" className="btn bg-white border fw-bold flex-fill text-primary py-2.5 rounded-3 d-flex align-items-center justify-content-center gap-1.5" onClick={() => handleEditItem(selectedItem)}>
                      <Edit2 size={15} /> Edit Item
                    </button>
                    {selectedItem.status === 'In Stock' && (
                      <button type="button" className="btn btn-outline-warning fw-bold flex-fill py-2.5 rounded-3 d-flex align-items-center justify-content-center gap-1.5" onClick={() => handleMarkDefective(selectedItem)}>
                        <AlertTriangle size={15} /> Mark Defective
                      </button>
                    )}
                    {selectedItem.status !== 'Assigned' && (
                      <button type="button" className="btn btn-danger text-white border-0 fw-bold flex-fill py-2.5 rounded-3 d-flex align-items-center justify-content-center gap-1.5" onClick={() => handleDeleteItem(selectedItem.id)}>
                        <Trash2 size={15} /> Remove Item
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

    </div>
  );
}
