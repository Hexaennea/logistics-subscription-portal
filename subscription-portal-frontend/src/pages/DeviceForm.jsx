import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { API_URL } from '../config';
import { technicianLabel } from '../utils/technicians';
import { useAuth } from '../App';
import Select from '../components/AppSelect';
import CreatableSelect from 'react-select/creatable';
import { createPortal } from 'react-dom';
import { etaError, todayInputMin, normalizeTruckNumber, isValidTruckNumber, TRUCK_NUMBER_HINT } from '../utils/validation';
import useUnsavedChanges from '../hooks/useUnsavedChanges';
import { categoryLabel } from '../utils/itemTypes';

import { Save, X, Calculator, Plus, AlertTriangle } from 'lucide-react';
import SkeletonLoader from '../components/SkeletonLoader';

// slotName: the quota item this card is for (e.g. "FMB920(Teltonika)", "Fuel Sensor"); '' = any item
// kind: 'device' (picked from stock) or 'sim' (SIM card; saved on one of the devices, see simHosts)
const emptyDevice = (slotName = '', kind = 'device') => ({
  id: `${Date.now()}-${Math.random()}`,
  slot_name: slotName,
  kind,
  device_type: '',
  inventory_id: '',
  device_id: '',
  device_name: '',
  imei_number: '',
  truck_id: '',
  sim_inventory_id: '',
  sim_number: '',
  sim_provider_id: '',
  sim_source_id: '',
  sim_expiry_date: '',
  calculatedExpiry: '',
  has_sim: kind === 'sim',
  sim_device_name: ''
});

// Trucks typed in this form get a "new_" id until saved; the same number can be created again (duplicate)
const isNewTruckId = (truckId) => String(truckId).startsWith('new_');
const inventoryLabel = (i) => `${i.device_name} - ${i.imei_number || 'No IMEI'}${i.mac_id ? ` (MAC: ${i.mac_id})` : ''}${i.ownership_type === 'Customer Own Device' ? ' (COD)' : ''}${i.status === 'Refurbished' ? ' (Refurbished)' : ''}`;
// Service / labour lines on the quota are not devices to register
const isServiceName = (name) => /service|installation|fitting|labor|labour|shipping|charge/i.test(name || '');
// Card order: tracker, its SIM, then sensors, relay, everything else
const SLOT_ORDER = ['tracker', 'sim', 'camera', 'sensor', 'controller', 'relay'];
const slotOrder = (type) => {
  const i = SLOT_ORDER.indexOf((type || '').toLowerCase());
  return i === -1 ? SLOT_ORDER.length : i;
};
const truckOption = (t) => ({ value: t.id, label: `${t.truck_number || t['Truck Number']}${isNewTruckId(t.id) ? ' (new)' : ''}` });

// invoice: { id, number, customerId, customerName } shows the form inside the ticket panel for that
// invoice (else it is the /devices/new page, which reads them from the URL). onAssigned runs after
// saving; guardRef receives the "discard changes?" check for the panel's own close buttons.
export default function DeviceForm({ invoice, onAssigned, guardRef }) {
  const embedded = Boolean(invoice);
  const navigate = useNavigate();
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const invoiceNumber = invoice?.number || searchParams.get('invoice');     // invoice number (display)
  const invoiceId = invoice?.id || searchParams.get('invoiceId');       // invoice UUID (for per-invoice quota)
  const [loading, setLoading] = useState(true);   // first load of the page data
  const [saving, setSaving] = useState(false);     // Assign Devices & Create Project in progress
  const [initialDataLoaded, setInitialDataLoaded] = useState(false);
  const [error, setError] = useState('');

  const [customers, setCustomers] = useState([]);
  const [trucks, setTrucks] = useState([]);
  const [portalUsers, setPortalUsers] = useState([]);
  const [availableQuota, setAvailableQuota] = useState(null);
  const [totalQuota, setTotalQuota] = useState({});
  const [usedQuota, setUsedQuota] = useState({});
  const [hasQuota, setHasQuota] = useState(null); // null = loading, false = no quota, true = has quota

  // Inventory Data
  const [inventoryItems, setInventoryItems] = useState([]);
  const [simInventoryItems, setSimInventoryItems] = useState([]);

  const [simProviders, setSimProviders] = useState([]);
  const [simSources, setSimSources] = useState([]);

  // SIM Option Modal State
  const [showSimModal, setShowSimModal] = useState(false);
  const [simModalType, setSimModalType] = useState('provider'); // 'provider' | 'source'
  const [newSimValue, setNewSimValue] = useState('');
  const [simLoading, setSimLoading] = useState(false);
  const [simModalError, setSimModalError] = useState('');

  const [formData, setFormData] = useState({
    customer_id: '',
    truck_id: '', // one truck for every device in this registration
    purchase_date: new Date(new Date().getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16),
  });

  const [projectData, setProjectData] = useState({
    coordinator_id: '',
    technician_id: '',
    priority: 'Medium',
    eta: '',
    remarks: ''
  });

  const [devices, setDevices] = useState(() => [emptyDevice()]);
  // Read by the quota load (which must not re-run when only the date changes) to pre-fill SIM expiry
  const purchaseDateRef = useRef(formData.purchase_date);
  useEffect(() => { purchaseDateRef.current = formData.purchase_date; }, [formData.purchase_date]);

  const [validityMap, setValidityMap] = useState({});
  const [deviceTypeMap, setDeviceTypeMap] = useState({});

  // Baseline is taken once the initial data (incl. a customer pre-filled from the URL) has loaded
  const { guard, markClean } = useUnsavedChanges([formData, projectData, devices], initialDataLoaded);
  useEffect(() => {
    if (!guardRef) return undefined;
    guardRef.current = guard;
    return () => { guardRef.current = null; };
  }, [guard, guardRef]);
  // The panel scrolls by itself, so window.scrollTo below doesn't reach the message
  const errorRef = useRef(null);
  useEffect(() => { if (embedded && error) errorRef.current?.scrollIntoView({ block: 'center' }); }, [embedded, error, saving]);
  const { guard: guardSimModal } = useUnsavedChanges(newSimValue, showSimModal);



  useEffect(() => {
    const loadAllData = async () => {
      await Promise.all([
        (async () => {
          const fetchedCustomers = await fetchCustomers();
          const cId = invoice?.customerId || searchParams.get('customerId');
          const cName = invoice?.customerName || searchParams.get('customerName');

          if (cId && cName) {
            setFormData(prev => ({ ...prev, customer_id: cId }));
            if (!fetchedCustomers.some(c => String(c.id) === String(cId))) {
              setCustomers([...fetchedCustomers, { id: cId, Name: cName }]);
            } else {
              setCustomers(fetchedCustomers);
            }
          } else {
            setCustomers(fetchedCustomers);
          }
        })(),
        (async () => {
          try {
            const res = await axios.get(`${API_URL}/auth/users/assignable`, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });
            setPortalUsers(res.data || []);
          } catch (e) {
            console.error("Failed to fetch users", e);
          }
        })(),
        fetchInventory(),
        fetchSimInventory(),
        fetchSimOptions()
      ]);
      setInitialDataLoaded(true);
    };
    loadAllData();
  }, []);

  useEffect(() => {
    if (initialDataLoaded) {
      if (formData.customer_id) {
        if (availableQuota !== null) {
          setLoading(false);
        }
      } else {
        setLoading(false);
      }
    }
  }, [initialDataLoaded, formData.customer_id, availableQuota]);

  useEffect(() => {
    // Recalculate expiry for all devices when purchase_date or validityMap changes
    if (formData.purchase_date && Object.keys(validityMap).length > 0) {
      setDevices(prev => prev.map(dev => {
        // SIM card: expiry from the SIM line's validity on the invoice
        if (dev.kind === 'sim') {
          const simExp = calculateExpiryDate(dev.slot_name, formData.purchase_date, validityMap);
          return simExp ? { ...dev, sim_expiry_date: simExp } : dev;
        }
        if (!dev.device_name) return dev;
        const exp = calculateExpiryDate(dev.device_name, formData.purchase_date, validityMap);
        return { ...dev, calculatedExpiry: exp, sim_expiry_date: exp };
      }));
    }
  }, [formData.purchase_date, validityMap]);

  const calculateExpiryDate = (devName, pDate, vMap) => {
    const validityStr = vMap[devName];
    if (!validityStr || !pDate) return '';
    const d = new Date(pDate);
    const parts = validityStr.split(' ');
    const val = parseInt(parts[0], 10);
    const type = parts[1] || 'days';
    if (isNaN(val)) return '';

    const t = type.toLowerCase();
    if (t.includes('day')) d.setDate(d.getDate() + val);
    else if (t.includes('month')) d.setMonth(d.getMonth() + val);
    else if (t.includes('year')) d.setFullYear(d.getFullYear() + val);
    return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  };

  const fetchInventory = async () => {
    try {
      const res = await axios.get(`${API_URL}/inventory/available`, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });
      setInventoryItems(res.data || []);
    } catch (err) {
      console.error(err);
    }
  };

  const fetchSimInventory = async () => {
    try {
      const res = await axios.get(`${API_URL}/inventory/available-sims`, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });
      setSimInventoryItems(res.data || []);
    } catch (err) {
      console.error(err);
    }
  };

  const fetchSimOptions = async () => {
    try {
      const res = await axios.get(`${API_URL}/devices/sim-options`, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });
      setSimProviders(res.data.providers.map(p => ({ value: p, label: p })));
      setSimSources(res.data.sources.map(s => ({ value: s, label: s })));
    } catch (err) {
      console.error(err);
    }
  };

  const fetchCustomers = async () => {
    try {
      const res = await axios.get(`${API_URL}/customers`, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });
      return res.data?.data || res.data || [];
    } catch (err) {
      console.error(err);
      return [];
    }
  };

  useEffect(() => {
    if (formData.customer_id) {
      setAvailableQuota(null); // Reset to null while fetching
      setHasQuota(null);

      // Fetch Trucks
      axios.get(`${API_URL}/devices/trucks/${formData.customer_id}`, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } })
        .then(res => setTrucks(res.data || []))
        .catch(err => console.error('Failed to fetch trucks:', err));

      // Fetch Available Quota — scoped to invoiceId if present
      const quotaUrl = invoiceId
        ? `${API_URL}/devices/available-quota/${formData.customer_id}?invoiceId=${invoiceId}`
        : `${API_URL}/devices/available-quota/${formData.customer_id}`;

      axios.get(quotaUrl, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } })
        .then(res => {
          setAvailableQuota(res.data.availableQuota || {});
          setTotalQuota(res.data.totalQuota || {});
          setUsedQuota(res.data.usedQuota || {});
          setHasQuota(res.data.hasQuota ?? Object.keys(res.data.availableQuota || {}).length > 0);
          setValidityMap(res.data.validityMap || {});
          setDeviceTypeMap(res.data.deviceTypeMap || {});
          // One card per item left on the quota (one truck): tracker, SIM, sensors, relay, others.
          const typeMap = res.data.deviceTypeMap || {};
          const slots = Object.entries(res.data.availableQuota || {})
            .filter(([name, left]) => left > 0 && !isServiceName(name)
              // A kit's parts are on the quota themselves, so the kit gets no card
              && (typeMap[name] || '').toLowerCase() !== 'kit')
            .map(([name]) => name)
            .sort((a, b) => slotOrder(typeMap[a]) - slotOrder(typeMap[b]));
          setDevices(slots.length ? slots.map(name => {
            const isSim = (typeMap[name] || '').toLowerCase() === 'sim';
            const card = emptyDevice(name, isSim ? 'sim' : 'device');
            if (isSim) card.sim_expiry_date = calculateExpiryDate(name, purchaseDateRef.current, res.data.validityMap || {});
            return card;
          }) : [emptyDevice()]);
          markClean();
        })
        .catch(err => {
          console.error('Failed to fetch available quota:', err);
          setAvailableQuota({});
          setHasQuota(false);
        });
    } else {
      setTrucks([]);
      setAvailableQuota(null);
      setHasQuota(null);
      setTotalQuota({});
      setUsedQuota({});
    }
  }, [formData.customer_id, invoiceId, markClean]);

  const handleGlobalChange = (e) => setFormData({ ...formData, [e.target.name]: e.target.value });
  const handleGlobalSelectChange = (name, opt) => {
    // Trucks belong to the customer, so a new customer clears the truck
    setFormData({ ...formData, [name]: opt ? opt.value : '', ...(name === 'customer_id' ? { truck_id: '' } : {}) });
  };

  // Typed truck number: always added as a new truck, even if the number already exists
  const handleCreateTruck = (inputValue) => {
    if (!isValidTruckNumber(inputValue)) {
      setError(`${TRUCK_NUMBER_HINT} ("${inputValue.trim()}" is not valid).`);
      return;
    }
    setError('');
    const newTruck = { id: `new_${Date.now()}`, truck_number: normalizeTruckNumber(inputValue) };
    setTrucks(prev => [...prev, newTruck]);
    setFormData(prev => ({ ...prev, truck_id: newTruck.id }));
  };

  const updateDevice = (index, field, value) => {
    const newDevices = [...devices];
    newDevices[index][field] = value;
    setDevices(newDevices);
  };

  const handleDeviceSelectChange = (index, name, selectedOption) => {
    const newDevices = [...devices];
    const dev = newDevices[index];
    dev[name] = selectedOption ? selectedOption.value : '';

    if (name === 'inventory_id') {
      if (selectedOption) {
        const item = inventoryItems.find(i => i.id === selectedOption.value);
        if (item) {
          dev.device_id = item.device_id;
          dev.device_name = item.device_name;
          dev.device_type = (item.device_type_name || deviceTypeMap[item.device_name] || '').toLowerCase();
          dev.imei_number = item.imei_number;

          const exp = calculateExpiryDate(item.device_name, formData.purchase_date, validityMap);
          dev.calculatedExpiry = exp;
          dev.sim_expiry_date = exp;
        }
      } else {
        dev.device_id = '';
        dev.device_name = '';
        dev.device_type = '';
        dev.imei_number = '';
        dev.calculatedExpiry = '';
        dev.sim_expiry_date = '';
      }
    }

    if (name === 'sim_inventory_id') {
      if (selectedOption) {
        const sim = simInventoryItems.find(i => i.id === selectedOption.value);
        if (sim) {
          dev.sim_number = sim.sim_number;
          dev.sim_provider_id = sim.sim_provider;
          dev.sim_device_name = sim.device_name;
        }
      } else {
        dev.sim_number = '';
        dev.sim_provider_id = '';
        dev.sim_device_name = '';
      }
    }

    if (name === 'sim_source_id') {
      if (selectedOption?.value?.toLowerCase() !== 'hexigo') {
        dev.sim_inventory_id = '';
        dev.sim_number = '';
        dev.sim_provider_id = '';
      }
    }
    setDevices(newDevices);
  };

  const getRemainingQuota = (devName, currentIndex) => {
    if (!availableQuota) return 0;

    if (devName === 'Sim') {
      let totalSimQuota = 0;
      Object.keys(availableQuota).forEach(key => {
        if (deviceTypeMap[key]?.toLowerCase() === 'sim') {
          totalSimQuota += availableQuota[key];
        }
      });

      let usedByOthers = 0;
      devices.forEach((d, i) => {
        if (i === currentIndex) return;
        if (d.sim_source_id?.toLowerCase() === 'hexigo' && d.sim_inventory_id) usedByOthers++;
      });
      return totalSimQuota - usedByOthers;
    }

    let usedByOthers = 0;
    devices.forEach((d, i) => {
      if (i === currentIndex) return;
      if (d.device_name === devName) usedByOthers++;
      if (d.sim_device_name === devName) usedByOthers++;
    });
    return (availableQuota[devName] || 0) - usedByOthers;
  };

  // SIM models on this invoice / customer quota (e.g. "M to M Sim"); only these show in the SIM dropdown
  const normalizeName = (name) => (name || '').toString().trim().toLowerCase();
  const quotaSimModels = new Set(
    Object.keys(availableQuota || {})
      .filter(key => deviceTypeMap[key]?.toLowerCase() === 'sim')
      .map(normalizeName)
  );

  // Customer-owned SIMs: this customer's only. Company SIMs: only the SIM models in the quota.
  const isSimAllowed = (sim, currentIndex) => (
    sim.ownership_type === 'Customer Own Device'
      ? sim.customer_id === formData.customer_id
      : quotaSimModels.has(normalizeName(sim.device_name)) && getRemainingQuota('Sim', currentIndex) > 0
  );

  // Card heading: the quota item it is for, else the picked device, else a number
  const deviceTitle = (dev, i) => dev.slot_name || dev.device_name || `Device #${i + 1}`;
  const deviceCategory = (dev) => {
    const type = dev.device_type || (deviceTypeMap[dev.slot_name] || '').toLowerCase();
    return type ? categoryLabel(type) : '';
  };
  // Stock this card may pick: in quota (or the customer's own), and of the card's quota item if it has one
  const cardOptions = (dev, index) => inventoryItems.filter(i =>
    (i.ownership_type === 'Customer Own Device' ? i.customer_id === formData.customer_id : getRemainingQuota(i.device_name, index) > 0)
    && (!dev.slot_name || i.device_name === dev.slot_name)
  );

  // Ticket panel: a SIM for an invoice without a SIM line, either the customer's own or one from our
  // stock. Switched on under Registration Details and saved on the device that uses it, like a SIM of the invoice.
  const ownSimIndex = devices.findIndex(d => d.own_sim);
  const ownSim = devices[ownSimIndex];
  const invoiceHasSim = devices.some(d => d.kind === 'sim' && !d.own_sim);
  // The devices that can hold a SIM: the GPS trackers; without one the fuel sensors (GPS + fuel devices
  // are saved as sensors), then the cameras, then any device
  const simHosts = () => {
    const cards = devices.filter(d => d.kind !== 'sim');
    const ofType = ['tracker', 'sensor', 'camera']
      .map(type => cards.filter(d => (d.device_type || (deviceTypeMap[d.slot_name] || '').toLowerCase()) === type))
      .find(list => list.length > 0);
    return ofType || cards;
  };
  const simHostName = simHosts().length === 1 ? deviceTitle(simHosts()[0], 0) : 'device';
  const toggleOwnSim = (on) => {
    setError('');
    setDevices(prev => (on
      ? [...prev, { ...emptyDevice('SIM', 'sim'), own_sim: true }]
      : prev.filter(d => !d.own_sim)));
  };

  // 'others' = the customer's own SIM, 'hexigo' = company SIM; switching clears the details of the other
  const chooseSimOwner = (source) => {
    setError('');
    setDevices(prev => prev.map(d => (d.own_sim
      ? { ...d, sim_source_id: source, sim_inventory_id: '', sim_number: '', sim_provider_id: '', sim_device_name: '' }
      : d)));
  };
  const companySims = simInventoryItems.filter(i => i.ownership_type !== 'Customer Own Device');
  const companySimOption = (i) => ({ value: i.id, label: `${i.sim_number} (${[i.device_name, i.sim_provider].filter(Boolean).join(', ')})` });

  const isItemSelected = (invId, currentIndex) => {
    return devices.some((d, i) => i !== currentIndex && d.inventory_id === invId);
  };

  const isSimSelected = (simInvId, currentIndex) => {
    return devices.some((d, i) => i !== currentIndex && d.sim_inventory_id === simInvId);
  };

  const handleAddSimOption = async (e) => {
    e.preventDefault();
    setSimLoading(true);
    setSimModalError('');
    try {
      const res = await axios.post(`${API_URL}/devices/sim-options`, { field: simModalType, newValue: newSimValue }, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });

      const newOption = { value: newSimValue, label: newSimValue };
      if (simModalType === 'provider') {
        setSimProviders(prev => [...prev, newOption]);
      } else {
        setSimSources(prev => [...prev, newOption]);
      }

      setShowSimModal(false);
      setNewSimValue('');
    } catch (err) {
      setSimModalError(err.response?.data?.message || 'Failed to add SIM option');
    } finally {
      setSimLoading(false);
    }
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

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');

    if (!formData.customer_id) {
      setError('Please select a customer.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      setSaving(false);
      return;
    }

    if (!formData.truck_id) {
      setError('Please select the truck.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      setSaving(false);
      return;
    }
    // SIM cards are saved on the devices that can hold one, one SIM each
    const simCards = devices.filter(d => d.kind === 'sim');
    const deviceCards = devices.filter(d => d.kind !== 'sim');
    const hostCards = simHosts();
    if (simCards.length > hostCards.length) {
      setError(hostCards.length === 0
        ? 'A SIM needs a device. This invoice has no device left to register.'
        : 'Each device takes one SIM. This truck has more SIMs than devices that use one.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      setSaving(false);
      return;
    }
    for (let i = 0; i < devices.length; i++) {
      const dev = devices[i];
      if (dev.kind === 'sim') {
        const hexigo = dev.sim_source_id?.toLowerCase() === 'hexigo';
        if (dev.own_sim) {
          const problem = !dev.sim_source_id ? 'Please choose Own SIM or Company SIM, or turn the SIM number off.'
            : hexigo && !dev.sim_inventory_id ? 'Please select the company SIM.'
              : !dev.sim_number ? 'Please enter the SIM Number.' : '';
          if (!problem) continue;
          setError(problem);
          window.scrollTo({ top: 0, behavior: 'smooth' });
          setSaving(false);
          return;
        }
        if (!dev.sim_source_id || !dev.sim_number || !dev.sim_provider_id || !dev.sim_expiry_date || (hexigo && !dev.sim_inventory_id)) {
          setError(`Please fill all SIM details for ${deviceTitle(dev, i)} (Bought From, SIM Number, Provider and SIM Expiry Date).`);
          window.scrollTo({ top: 0, behavior: 'smooth' });
          setSaving(false);
          return;
        }
        continue;
      }
      if (!dev.inventory_id || !dev.imei_number) {
        setError(`Please select the device for ${deviceTitle(dev, i)}.`);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        setSaving(false);
        return;
      }
      if (dev.sim_number && (!dev.sim_provider_id || !dev.sim_source_id)) {
        setError(`SIM Provider and Source are mandatory when a SIM Number is provided for ${deviceTitle(dev, i)}.`);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        setSaving(false);
        return;
      }
    }
    if (!projectData.technician_id) {
      setError('Please select a Technician for Installation.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      setSaving(false);
      return;
    }
    if (!projectData.eta) {
      setError('Please select the Expected Installation Date.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      setSaving(false);
      return;
    }
    const dateError = etaError(projectData.eta);
    if (dateError) {
      setError(dateError);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      setSaving(false);
      return;
    }

    try {
      // Every device goes on the one truck (existing id, or a new truck number + key)
      const newTruck = isNewTruckId(formData.truck_id) ? trucks.find(t => t.id === formData.truck_id) : null;
      const formattedDevices = deviceCards.map((dev) => {
        const sim = simCards[hostCards.indexOf(dev)] || null;
        const payload = {
          ...dev,
          has_sim: !!sim,
          sim_number: sim ? sim.sim_number : '',
          sim_inventory_id: sim ? sim.sim_inventory_id : '',
          sim_source_id: sim ? sim.sim_source_id : '',
          sim_provider_id: sim ? sim.sim_provider_id : '',
          sim_device_name: sim ? sim.sim_device_name : '',
          extra_sim: Boolean(sim?.own_sim), // switched on here, not on the invoice
          sim_expiry_date: sim ? sim.sim_expiry_date : dev.sim_expiry_date,
          truck_id: newTruck ? null : formData.truck_id,
          customer_id: formData.customer_id,
          purchase_date: formData.purchase_date,
          new_truck_number: newTruck ? newTruck.truck_number : '',
          new_truck_key: newTruck ? newTruck.id : '', // all devices share the one new truck
          invoice_number: invoiceNumber,
          invoice_id: invoiceId, // same invoice the quota card was loaded for
          expiry_duration: parseInt(validityMap[dev.device_name]?.split(' ')[0] || 12, 10),
          expiry_duration_type: validityMap[dev.device_name]?.split(' ')[1]?.toLowerCase() || 'months',
        };

        return payload;
      });

      // Prepare Project Data (the backend creates one project per truck)
      const projectPayload = {
        assignment_id: invoiceNumber,
        customer_id: formData.customer_id,
        technician_id: projectData.technician_id,
        coordinator_id: projectData.coordinator_id || null, // Backend will default to req.user.id if null
        priority: projectData.priority,
        eta: projectData.eta ? new Date(projectData.eta).toISOString().slice(0, 19).replace('T', ' ') : null,
        remarks: projectData.remarks
      };

      // Send single transactional request
      await axios.post(`${API_URL}/devices/bulk-assign`, {
        devices: formattedDevices,
        project: projectPayload
      }, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });

      if (embedded) return onAssigned();
      // Project Coordinators have no Invoices page; send them back to Device Assignments
      if ((invoiceId || invoiceNumber) && user?.role !== 'Project Coordinator') {
        navigate(`/invoices/${invoiceId || invoiceNumber}`);
      } else {
        navigate('/devices');
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to assign devices');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      setSaving(false);
    }
  };

  const isHexigoSim = formData.sim_source_id?.toLowerCase() === 'hexigo';



  if (loading) {
    return (
      <SkeletonLoader type="form" count={3} />
    );
  }

  // Last on the page; first in the panel, where it opens from "Add technician"
  const installationCard = (
    <div className={`glass-card rounded-4 border p-4 ${embedded ? 'mb-4' : 'mt-4'}`}>
      <h5 className="fw-bold mb-4 text-primary">Assign Installation</h5>
      <div className="row g-4">
        <div className="col-md-6">
          <label className="form-label text-muted fw-semibold">Technician *</label>
          <Select
            options={portalUsers.filter(u => u.role === 'Technician').map(u => ({ value: u.id, label: technicianLabel(u) }))}
            value={portalUsers.map(u => ({ value: u.id, label: technicianLabel(u) })).find(o => o.value === projectData.technician_id)}
            onChange={(opt) => setProjectData({ ...projectData, technician_id: opt ? opt.value : '' })}
            placeholder="Select Technician..."
            isClearable
          />
        </div>
        <div className="col-md-6">
          <label className="form-label text-muted fw-semibold">Priority</label>
          <Select
            options={['Low', 'Medium', 'High', 'Critical'].map(p => ({ value: p, label: p }))}
            value={{ value: projectData.priority, label: projectData.priority }}
            onChange={(opt) => setProjectData({ ...projectData, priority: opt.value })}
          />
        </div>
        <div className="col-md-6">
          <label className="form-label text-muted fw-semibold">Expected Installation Date *</label>
          <input
            type="datetime-local"
            className="form-control form-control-premium"
            min={todayInputMin()}
            value={projectData.eta}
            onChange={(e) => setProjectData({ ...projectData, eta: e.target.value })}
          />
        </div>
        <div className="col-md-12">
          <label className="form-label text-muted fw-semibold">Remarks / Instructions for Technician</label>
          <textarea
            className="form-control form-control-premium"
            rows="3"
            placeholder="Additional instructions for the technician..."
            value={projectData.remarks}
            onChange={(e) => setProjectData({ ...projectData, remarks: e.target.value })}
          ></textarea>
        </div>
      </div>
    </div>
  );

  return (
    <div className={embedded ? 'tp-embed' : 'container-fluid py-4 max-w-5xl'}>
      {!embedded && <div className="d-flex justify-content-between align-items-center mb-4">
        <div>
          <h2 className="fw-extrabold mb-1">Register New Device</h2>
          <p className="text-muted mb-0">Select an in-stock device and configure its subscription.</p>
        </div>
        <button className="btn btn-outline-secondary d-flex align-items-center gap-2" onClick={() => guard(() => navigate('/devices'))}>
          <X size={18} />
          <span>Cancel</span>
        </button>
      </div>}

      {error && <div ref={errorRef} role="alert" className="alert alert-danger border-0 rounded-3 p-3 mb-4">{error}</div>}

      <form onSubmit={handleSubmit}>
        <div className="row g-4">
          <div className="col-12">
            {embedded && formData.customer_id && hasQuota && installationCard}
            {/* Customer, Truck, and Date Selection - Top Priority */}
            <div className="glass-card rounded-4 border p-4 mb-4">
              <h5 className="fw-bold mb-4 text-primary">Registration Details</h5>
              <div className="row g-3">
                <div className={embedded ? 'd-none' : 'col-md-4'}>
                  <label className="form-label text-muted fw-semibold d-flex justify-content-between align-items-center">
                    <span>Select Customer <span className="text-danger">*</span></span>
                  </label>
                  <Select
                    options={customers.map(c => ({ value: c.id, label: c.Name }))}
                    value={customers.map(c => ({ value: c.id, label: c.Name })).find(o => o.value === formData.customer_id) || null}
                    onChange={(option) => handleGlobalSelectChange('customer_id', option)}
                    placeholder="Search and select customer..."
                    isClearable={!searchParams.get('customerId')}
                    isDisabled={!!searchParams.get('customerId')}
                    styles={customSelectStyles}
                    menuPortalTarget={document.body}
                  />

                  {availableQuota !== null && Object.keys(availableQuota).length === 0 && formData.customer_id && (
                    <small className="text-danger mt-2 d-block fw-semibold">
                      This customer has no device quotas. Please create a confirmed order invoice before assigning devices.
                    </small>
                  )}
                </div>

                <div className="col-md-4">
                  <label className="form-label text-muted fw-semibold">Truck Number <span className="text-danger">*</span></label>
                  <CreatableSelect
                    options={trucks.map(truckOption)}
                    value={trucks.map(truckOption).find(o => o.value === formData.truck_id) || null}
                    onChange={(option) => setFormData(prev => ({ ...prev, truck_id: option ? option.value : '' }))}
                    onCreateOption={handleCreateTruck}
                    isValidNewOption={(inputValue) => inputValue.trim().length > 0}
                    placeholder={formData.customer_id ? 'Select or type truck number...' : 'Select a customer first'}
                    isDisabled={!formData.customer_id}
                    formatCreateLabel={(inputValue) => (isValidTruckNumber(inputValue)
                      ? `Create new truck "${normalizeTruckNumber(inputValue)}"`
                      : `"${inputValue}" is not a valid truck number (e.g. TN01AB1234)`)}
                    isClearable
                    styles={customSelectStyles}
                    menuPortalTarget={document.body}
                  />
                  <small className="text-muted d-block mt-1">All devices below are fitted on this truck.</small>
                </div>

                <div className="col-md-4">
                  <label className="form-label text-muted fw-semibold">Purchase / Start Date <span className="text-danger">*</span></label>
                  <input type="datetime-local" className="form-control form-control-premium" name="purchase_date" value={formData.purchase_date} onChange={handleGlobalChange} required />
                </div>
              </div>
              {embedded && hasQuota && (
                <div className="mt-3 p-3 rounded-3 border">
                  <div className="form-check form-switch d-flex align-items-center gap-2 mb-0">
                    <input id="own-sim" type="checkbox" role="switch" className="form-check-input mt-0" checked={invoiceHasSim || Boolean(ownSim)} disabled={invoiceHasSim} onChange={e => toggleOwnSim(e.target.checked)} />
                    <label htmlFor="own-sim" className="form-check-label fw-semibold">SIM number</label>
                  </div>
                  <small className="text-muted d-block mt-1">{invoiceHasSim
                    ? 'This invoice includes a SIM. Fill in its details under Devices to Register.'
                    : `Turn on to add a SIM to the ${simHostName}.`}</small>
                  {ownSim && (
                    <div className="d-flex flex-wrap gap-4 mt-3" role="radiogroup" aria-label="Whose SIM">
                      {[
                        ['others', 'Own SIM', "Customer's own SIM", false],
                        ['hexigo', 'Company SIM', quotaSimModels.size ? 'The SIMs on this invoice are used up' : 'From Hexigo stock', quotaSimModels.size > 0]
                      ].map(([source, label, hint, disabled]) => (
                        <div key={source} className="form-check mb-0">
                          <input id={`sim-owner-${source}`} type="radio" name="sim-owner" className="form-check-input" checked={ownSim.sim_source_id === source} disabled={disabled} onChange={() => chooseSimOwner(source)} />
                          <label htmlFor={`sim-owner-${source}`} className="form-check-label fw-semibold">{label}</label>
                          <small className="text-muted d-block">{hint}</small>
                        </div>
                      ))}
                    </div>
                  )}
                  {ownSim?.sim_source_id && (
                    <div className="row g-3 mt-0">
                      <div className="col-md-6">
                        <label htmlFor="own-sim-number" className="form-label text-muted fw-semibold">SIM Number <span className="text-danger">*</span></label>
                        {ownSim.sim_source_id === 'hexigo' ? (
                          <Select
                            inputId="own-sim-number"
                            options={companySims.map(companySimOption)}
                            value={companySims.filter(i => i.id === ownSim.sim_inventory_id).map(companySimOption)[0] || null}
                            onChange={(option) => handleDeviceSelectChange(ownSimIndex, 'sim_inventory_id', option)}
                            placeholder="Search company SIMs..."
                            noOptionsMessage={() => 'No company SIM in stock'}
                            isClearable
                            styles={customSelectStyles}
                            menuPortalTarget={document.body}
                          />
                        ) : (
                        <input id="own-sim-number" type="text" className="form-control form-control-premium" maxLength={30} value={ownSim.sim_number} onChange={e => updateDevice(ownSimIndex, 'sim_number', e.target.value.replace(/\s+/g, ''))} placeholder="SIM ICCID or Phone Number" />
                        )}
                      </div>
                      <div className="col-md-6">
                        <label className="form-label text-muted fw-semibold">SIM Provider (optional)</label>
                        <Select
                          options={simProviders}
                          value={simProviders.find(o => o.value === ownSim.sim_provider_id) || null}
                          onChange={(option) => handleDeviceSelectChange(ownSimIndex, 'sim_provider_id', option)}
                          placeholder="Select Provider..."
                          aria-label="SIM Provider"
                          isClearable
                          isDisabled={ownSim.sim_source_id === 'hexigo'}
                          styles={customSelectStyles}
                          menuPortalTarget={document.body}
                        />
                      </div>
                      <div className="col-md-6">
                        <label htmlFor="own-sim-expiry" className="form-label text-muted fw-semibold">SIM Expiry Date (optional)</label>
                        <input id="own-sim-expiry" type="date" className="form-control form-control-premium" value={ownSim.sim_expiry_date} onChange={e => updateDevice(ownSimIndex, 'sim_expiry_date', e.target.value)} />
                      </div>
                    </div>
                  )}
                </div>
              )}
              {/* Quota summary bar — shown only when quota is loaded and has device types */}
              {availableQuota !== null && hasQuota && Object.keys(totalQuota).length > 0 && (
                <div className="mt-3 p-3 rounded-3 border" style={{ background: '#f0f4ff' }}>
                  <div className="fw-semibold mb-2 text-primary" style={{ fontSize: '0.82rem', letterSpacing: '0.03em', textTransform: 'uppercase' }}>
                    {invoiceId ? `Invoice Quota (${invoiceNumber || invoiceId})` : 'Customer Quota (All Invoices)'}
                  </div>
                  <div className="d-flex gap-2 flex-wrap">
                    {Object.entries(totalQuota)
                      .filter(([devName]) => {
                        const nameLower = (devName || '').toLowerCase();
                        // Kits are shown by their parts, not as a line of their own
                        if ((deviceTypeMap[devName] || '').toLowerCase() === 'kit') return false;
                        return !['service', 'installation', 'charge', 'labor', 'shipping'].includes(nameLower) &&
                          !nameLower.includes('installation') &&
                          !nameLower.includes('fitting') &&
                          !nameLower.includes('service') &&
                          !nameLower.includes('labor') &&
                          !nameLower.includes('shipping');
                      })
                      .map(([devName, total]) => {
                        const used = usedQuota[devName] || 0;
                        const remaining = availableQuota[devName] ?? Math.max(0, total - used);
                        const pct = total > 0 ? Math.round((used / total) * 100) : 0;
                        return (
                          <div key={devName} className="d-flex flex-column align-items-start" style={{ minWidth: '130px' }}>
                            <div className="d-flex justify-content-between w-100 mb-1">
                              <span className="fw-semibold" style={{ fontSize: '0.82rem' }}>{devName}</span>
                              <span className={`fw-bold ms-2 ${remaining > 0 ? 'text-success' : 'text-danger'}`} style={{ fontSize: '0.82rem' }}>
                                {remaining}/{total}
                              </span>
                            </div>
                            <div className="progress w-100" style={{ height: '6px', borderRadius: '4px' }}>
                              <div
                                className={`progress-bar ${remaining > 0 ? 'bg-success' : 'bg-danger'}`}
                                style={{ width: `${pct}%`, transition: 'width 0.4s ease' }}
                              />
                            </div>
                            <small className="text-muted mt-1" style={{ fontSize: '0.72rem' }}>{used} used · {remaining} left</small>
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}

              {/* No-quota warning when customer is selected but no confirmed invoices */}
              {availableQuota !== null && hasQuota === false && formData.customer_id && (
                <div className="mt-3 alert alert-warning border-0 rounded-3 d-flex align-items-center gap-2 mb-0" style={{ fontSize: '0.9rem' }}>
                  <AlertTriangle size={18} className="flex-shrink-0" />
                  <div>
                    <strong>No device quota available.</strong>{' '}
                    {invoiceId
                      ? 'This invoice has no confirmed device items. Please confirm the order (order confirmation) to enable device registration.'
                      : 'This customer has no confirmed invoices with device items. Create and confirm an invoice first.'}
                  </div>
                </div>
              )}
            </div>

            {/* Only show device registration section if the customer has quota */}
            {formData.customer_id && hasQuota && (
              <>
                <div className="d-flex justify-content-between align-items-center mb-3">
                  <h4 className="fw-extrabold mb-0">Devices to Register</h4>
                </div>

                {devices.map((dev, index) => {
                  if (dev.own_sim) return null; // shown under Registration Details
                  const isHexigoSim = dev.sim_source_id?.toLowerCase() === 'hexigo';
                  return (
                    <div key={dev.id} className="glass-card rounded-4 border p-3 mb-3 position-relative">
                      <h6 className="fw-bold mb-3 text-primary fs-5">
                        {deviceTitle(dev, index)}
                        {deviceCategory(dev) && <span className="text-muted fw-semibold ms-2" style={{ fontSize: '0.85rem' }}>{deviceCategory(dev)}</span>}
                      </h6>

                      {dev.kind !== 'sim' && (
                      <div className="row g-2">
                        <div className="col-md-6">
                          <label className="form-label text-muted fw-semibold">Select Device from Inventory <span className="text-danger">*</span></label>
                          <Select
                            options={cardOptions(dev, index).filter(i => !isItemSelected(i.id, index)).map(i => ({ value: i.id, label: inventoryLabel(i) }))}
                            value={inventoryItems.map(i => ({ value: i.id, label: inventoryLabel(i) })).find(o => o.value === dev.inventory_id) || null}
                            onChange={(option) => handleDeviceSelectChange(index, 'inventory_id', option)}
                            placeholder={cardOptions(dev, index).length === 0 ? (dev.slot_name ? `No ${dev.slot_name} in stock` : 'No available devices match quota') : 'Search available stock...'}
                            isDisabled={cardOptions(dev, index).length === 0}
                            isClearable
                            styles={customSelectStyles}
                            menuPortalTarget={document.body}
                          />
                        </div>
                        <div className="col-md-6">
                          <label className="form-label text-muted fw-semibold">IMEI Number</label>
                          <input type="text" className="form-control form-control-premium bg-light" value={dev.imei_number} readOnly placeholder="Auto-filled" />
                        </div>
                        <div className="col-md-6">
                          <label className="form-label text-muted fw-semibold">Auto-Calculated Expiry</label>
                          <div className="form-control form-control-premium bg-light text-primary fw-bold">
                            {dev.calculatedExpiry ? new Date(dev.calculatedExpiry).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '---'}
                          </div>
                        </div>
                      </div>
                      )}

                      {dev.kind === 'sim' && (<>
                      <small className="text-muted d-block mb-2">This SIM is fitted in the {simHostName} on this truck.</small>
                      {dev.has_sim && (
                        <div className="row g-2">
                          <div className="col-md-6">
                            <label className="form-label text-muted fw-semibold">SIM Bought From <span className="text-danger">*</span></label>
                            <Select
                              options={simSources}
                              value={simSources.find(o => o.value === dev.sim_source_id) || null}
                              onChange={(option) => handleDeviceSelectChange(index, 'sim_source_id', option)}
                              placeholder="Select Source..."
                              isClearable
                              styles={customSelectStyles}
                              menuPortalTarget={document.body}
                            />
                          </div>

                          {isHexigoSim && (
                            <div className="col-md-6">
                              <label className="form-label text-muted fw-semibold">Select SIM from Inventory <span className="text-danger">*</span></label>
                              <Select
                                options={simInventoryItems
                                  .filter(i => isSimAllowed(i, index) && !isSimSelected(i.id, index))
                                  .map(i => ({ value: i.id, label: `${i.sim_number} (${i.sim_provider})${i.ownership_type === 'Customer Own Device' ? ' (COD)' : ''}` }))}
                                value={simInventoryItems
                                  .map(i => ({ value: i.id, label: `${i.sim_number} (${i.sim_provider})${i.ownership_type === 'Customer Own Device' ? ' (COD)' : ''}` }))
                                  .find(o => o.value === dev.sim_inventory_id) || null}
                                onChange={(option) => handleDeviceSelectChange(index, 'sim_inventory_id', option)}
                                placeholder="Search available SIMs..."
                                isClearable
                                styles={customSelectStyles}
                                menuPortalTarget={document.body}
                                noOptionsMessage={() =>
                                  simInventoryItems.filter(i => isSimAllowed(i, index)).length === 0
                                    ? "No in-stock SIM matches the SIM model on this invoice"
                                    : "No SIMs available in stock"
                                }
                              />
                            </div>
                          )}

                          <div className="col-md-6">
                            <label className="form-label text-muted fw-semibold">SIM Number <span className="text-danger">*</span></label>
                            <input type="text" className={`form-control form-control-premium ${isHexigoSim ? 'bg-light' : ''}`} value={dev.sim_number} onChange={(e) => updateDevice(index, 'sim_number', e.target.value)} placeholder="SIM ICCID or Phone Number" readOnly={isHexigoSim} />
                          </div>

                          <div className="col-md-6">
                            <div className="d-flex justify-content-between align-items-center mb-1">
                              <label className="form-label text-muted fw-semibold mb-0">SIM Provider <span className="text-danger">*</span></label>
                              {!isHexigoSim && (
                                <button type="button" className="btn btn-sm btn-link p-0 text-decoration-none d-flex align-items-center gap-1" onClick={() => { setSimModalType('provider'); setSimModalError(''); setShowSimModal(true); }}>
                                  <Plus size={14} /> Add New
                                </button>
                              )}
                            </div>
                            <Select
                              options={simProviders}
                              value={simProviders.find(o => o.value === dev.sim_provider_id) || null}
                              onChange={(option) => handleDeviceSelectChange(index, 'sim_provider_id', option)}
                              placeholder="Select Provider..."
                              isClearable={!isHexigoSim}
                              isDisabled={isHexigoSim}
                              styles={customSelectStyles}
                              menuPortalTarget={document.body}
                            />
                          </div>

                          <div className="col-md-6">
                            <label className="form-label text-muted fw-semibold">SIM Expiry Date <span className="text-danger">*</span></label>
                            <input type="date" className="form-control form-control-premium" value={dev.sim_expiry_date} onChange={(e) => updateDevice(index, 'sim_expiry_date', e.target.value)} />
                            <small className="text-muted d-block mt-1">Auto-filled from the SIM validity on the invoice. Change it if needed.</small>
                          </div>
                        </div>
                      )}
                      </>)}
                    </div>
                  )
                })}



                {!embedded && installationCard}

                <div className={embedded ? 'tp-submit' : 'mt-4'}>
                  <button type="submit" className="btn btn-primary w-100 py-3 d-flex align-items-center justify-content-center gap-2 fs-5" disabled={saving || !formData.customer_id || (availableQuota && Object.values(availableQuota).reduce((a, b) => a + b, 0) === 0)}>
                    {saving ? <span className="spinner-border spinner-border-sm" /> : <Save size={20} />}
                    <span>{saving ? 'Assigning devices...' : embedded ? 'Assign technician' : 'Assign Devices & Create Project'}</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </form>

      {showSimModal && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}>
          <div className="modal-dialog modal-dialog-centered modal-sm">
            <div className="modal-content border-0 rounded-4 shadow-lg modal-content-premium">
              <div className="modal-header border-bottom p-4">
                <h5 className="modal-title fw-extrabold">Add {simModalType === 'provider' ? 'Provider' : 'Source'}</h5>
                <button type="button" className="btn-close" onClick={() => guardSimModal(() => setShowSimModal(false))}></button>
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
                  <button type="button" className="btn btn-secondary px-3" onClick={() => guardSimModal(() => setShowSimModal(false))}>Cancel</button>
                  <button type="submit" className="btn btn-primary px-3 d-flex align-items-center gap-2" disabled={simLoading}>
                    {simLoading && <span className="spinner-border spinner-border-sm" />}
                    <span>Add</span>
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
