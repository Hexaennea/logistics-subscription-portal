import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { Plus, X } from 'lucide-react';
import { API_URL } from '../config';
import Select from './AppSelect';
import useUnsavedChanges from '../hooks/useUnsavedChanges';
import { PRODUCT_TYPE_OPTIONS } from '../utils/itemTypes';
import { stockProblem, withStockLeft } from '../utils/itemStock';
import { etaError, todayInputMin } from '../utils/validation';

const EMPTY_LINE = { type: 'Device', device_id: null, kit_id: null, kit_parts: null, name: '', hsn_sac: '', quantity: 1, unit: 'Piece', unit_price: '', discount_type: 'percentage', discount_value: '', validity_period: '1 Year' };
const PRODUCT_UNITS = ['Piece', 'Meter', 'Set', 'Pair', 'Box', 'Pack', 'Kg', 'Litre'];
const ATTACHMENT_TYPES = ['attachment', 'accessory', 'wire', 'cable', 'battery', 'relay', 'fuse', 'connector', 'mounting_kit', 'antenna'];
const getProductType = (deviceType) => {
  const t = (deviceType || '').toLowerCase();
  if (t.includes('sim')) return 'SIM';
  return ATTACHMENT_TYPES.includes(t) ? 'Attachment' : 'Device';
};
const lineNet = (item) => {
  const gross = Number(item.quantity || 0) * Number(item.unit_price || 0);
  const disc = Number(item.discount_value || 0);
  return Math.max(0, gross - (item.discount_type === 'amount' ? disc : gross * Math.min(disc, 100) / 100));
};
// Product types: the catalog types plus Kit / Package (a kit saves as one line with its items under it)
const TYPE_OPTIONS = [...PRODUCT_TYPE_OPTIONS, { subType: 'kit', type: 'Kit', label: 'Kit / Package' }];
const kitPartsLabel = (parts) => (parts || []).map(p => `${p.name}${p.quantity > 1 ? ` x${p.quantity}` : ''}`).join(' + ');
const formatINR = (value) => `₹${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
const selectMenuStyles = {
  menuPortal: base => ({ ...base, zIndex: 9999 }),
  option: (base, state) => ({ ...base, opacity: state.isDisabled ? 0.55 : 1 })
};
const auth = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });

/** An admin's urgent invoice: sent to the Super Admin, and an invoice only once approved. */
export default function CreateInvoiceModal({ onClose, onSent }) {
  const [options, setOptions] = useState({ customers: [], devices: [], kits: [] });
  const [customer, setCustomer] = useState(null);
  const [draft, setDraft] = useState(EMPTY_LINE);
  const [lines, setLines] = useState([]);
  const [eta, setEta] = useState('');
  const [gst, setGst] = useState({ cgst: '', sgst: '' });
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const { guard } = useUnsavedChanges([customer, draft, lines, eta, gst, note]);
  const close = () => { if (!saving) guard(onClose); };

  useEffect(() => {
    Promise.all([axios.get(`${API_URL}/invoice-requests/customers`, auth()), axios.get(`${API_URL}/invoices/item-options`, auth())])
      .then(([customers, items]) => setOptions({ customers: customers.data || [], devices: items.data?.devices || [], kits: items.data?.kits || [] }))
      .catch(err => setError(err.response?.data?.message || 'Failed to load customers and devices'));
  }, []);

  const addLine = () => {
    const quantity = Number(draft.quantity);
    if (draft.type === 'Kit' ? !draft.kit_id : !draft.device_id) {
      return setError(draft.type === 'Kit' ? 'Select a kit' : 'Select an item from the inventory catalog');
    }
    if (!Number.isInteger(quantity) || quantity <= 0) return setError('Quantity must be a whole number greater than 0');
    if (Number(draft.unit_price || 0) < 0 || Number(draft.discount_value || 0) < 0) return setError('Rate and discount cannot be negative');
    const item = { ...draft, quantity };
    const noStock = stockProblem(options.devices, lines, item);
    if (noStock) return setError(noStock);
    delete item.device; // catalog row is only needed for the picker
    setLines(prev => [...prev, item]);
    setDraft(EMPTY_LINE);
    setError('');
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!eta) return setError('Select the estimated date and time');
    const dateError = etaError(eta);
    if (dateError) return setError(dateError);
    if ([gst.cgst, gst.sgst].some(v => v !== '' && !(Number(v) >= 0 && Number(v) <= 100))) {
      return setError('CGST and SGST must be between 0 and 100');
    }
    setSaving(true);
    setError('');
    try {
      await axios.post(`${API_URL}/invoice-requests`, {
        customer_id: customer.value, eta: eta, items: lines, note,
        cgst_percentage: Number(gst.cgst || 0), sgst_percentage: Number(gst.sgst || 0)
      }, auth());
      onSent(customer.label);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to send the invoice for approval');
      setSaving(false);
    }
  };

  return createPortal(
    <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }} role="dialog" aria-modal="true" aria-labelledby="create-invoice-title">
      <div className="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable">
        <form className="modal-content border-0 rounded-4 shadow-lg modal-content-premium" onSubmit={submit}>
          <div className="modal-header border-bottom p-4">
            <div>
              <h5 id="create-invoice-title" className="modal-title fw-extrabold">Create invoice</h5>
              <p className="text-muted small mb-0">For urgent work. The Super Admin approves it before it becomes an invoice.</p>
            </div>
            <button type="button" className="btn-close" aria-label="Close" onClick={close}></button>
          </div>
          <div className="modal-body p-4">
            {error && <div className="alert alert-danger border-0 rounded-3 py-2 px-3 mb-3">{error}</div>}

            <div className="mb-3">
              <label className="form-label small fw-semibold mb-1">Customer <span className="text-danger">*</span></label>
              <Select
                options={options.customers.map(c => ({ value: c.id, label: c.name }))}
                value={customer}
                onChange={(option) => { setCustomer(option); setError(''); }}
                isClearable
                isSearchable
                placeholder="-- Search / Select Customer --"
                menuPortalTarget={document.body}
                styles={selectMenuStyles}
              />
            </div>

            <fieldset className="border rounded-3 p-3 mb-3 bg-light">
              <legend className="float-none w-auto px-2 mb-0 small fw-bold text-primary">Add Device</legend>
              <div className="row g-3 mb-3">
                <div className="col-md-4">
                  <label className="form-label small fw-semibold mb-1">Product Type</label>
                  <select
                    className="form-select form-select-sm rounded-3"
                    value={draft.type}
                    onChange={(e) => setDraft({ ...EMPTY_LINE, type: e.target.value, validity_period: ['Device', 'Kit'].includes(e.target.value) ? '1 Year' : '' })}
                  >
                    {TYPE_OPTIONS.map(o => <option key={o.type} value={o.type}>{o.label}</option>)}
                  </select>
                </div>
                {draft.type === 'Kit' ? (
                <div className="col-md-8">
                  <label className="form-label small fw-semibold mb-1">Select Kit / Package</label>
                  <Select
                    options={options.kits.map(kit => ({ value: kit.id, label: `${kit.name} (prints as "${kit.display_name}")`, kit }))}
                    value={draft.kit_id ? { value: draft.kit_id, label: draft.kit_label } : null}
                    onChange={(option) => {
                      if (!option) {
                        setDraft(prev => ({ ...EMPTY_LINE, type: prev.type, validity_period: prev.validity_period }));
                        return;
                      }
                      const kit = option.kit;
                      const parts = (kit.items || []).map(p => ({ device_id: p.device_id, name: p.name, type: p.type, quantity: Number(p.quantity) || 1 }));
                      // Rate: the parts' catalog prices added up (editable below)
                      const partsTotal = (kit.items || []).reduce((sum, p) => sum + (parseFloat(p.price) || 0) * (Number(p.quantity) || 1), 0);
                      setDraft(prev => ({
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
                    placeholder={options.kits.length ? '-- Search / Select Kit --' : 'No kits yet. Create them under Kits / Packages.'}
                    menuPortalTarget={document.body}
                    styles={selectMenuStyles}
                  />
                  {draft.kit_parts?.length > 0 && (
                    <small className="text-muted d-block mt-1">Items: {kitPartsLabel(draft.kit_parts)}</small>
                  )}
                </div>
                ) : (
                <div className="col-md-8">
                  <label className="form-label small fw-semibold mb-1">Select Item from Inventory Catalog</label>
                  <Select
                    options={withStockLeft(options.devices.filter(d => getProductType(d.type) === draft.type), lines).map(d => ({ value: d.id, label: d.name, device: d }))}
                    formatOptionLabel={({ label, device }) => {
                      const stock = device?.stock_left || 0;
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
                    isOptionDisabled={({ device }) => device?.stock_left <= 0}
                    value={draft.device_id ? { value: draft.device_id, label: draft.name, device: draft.device } : null}
                    onChange={(option) => setDraft(prev => option ? {
                      ...prev,
                      device: option.device,
                      device_id: option.device.id,
                      name: option.device.name,
                      unit_price: Number(option.device.price || 0),
                      hsn_sac: option.device.hsn_code || option.device.sac_code || '',
                      unit: option.device.default_unit || 'Piece'
                    } : { ...EMPTY_LINE, type: prev.type, validity_period: prev.validity_period })}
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
                  <input type="text" className="form-control form-control-sm rounded-3" value={draft.hsn_sac} onChange={(e) => setDraft({ ...draft, hsn_sac: e.target.value })} />
                </div>
                <div className="col-6 col-md-3">
                  <label className="form-label small fw-semibold mb-1">Quantity</label>
                  <input type="number" min="1" step="1" className="form-control form-control-sm rounded-3" value={draft.quantity} onChange={(e) => setDraft({ ...draft, quantity: e.target.value })} />
                </div>
                <div className="col-6 col-md-3">
                  <label className="form-label small fw-semibold mb-1">Unit</label>
                  <select className="form-select form-select-sm rounded-3" value={draft.unit} onChange={(e) => setDraft({ ...draft, unit: e.target.value })}>
                    {[...new Set([...PRODUCT_UNITS, draft.unit])].map(u => <option key={u} value={u}>{u}</option>)}
                  </select>
                </div>
                <div className="col-6 col-md-3">
                  <label className="form-label small fw-semibold mb-1">Catalog Rate (₹)</label>
                  <input type="number" min="0" step="0.01" className="form-control form-control-sm rounded-3" placeholder="0.00" value={draft.unit_price} onChange={(e) => setDraft({ ...draft, unit_price: e.target.value })} />
                </div>
              </div>
              <div className="row g-3 align-items-end">
                <div className="col-md-5">
                  <label className="form-label small fw-semibold mb-1">Item Discount (Optional)</label>
                  <div className="input-group input-group-sm">
                    <input type="number" min="0" step="0.01" className="form-control" placeholder="0" value={draft.discount_value} onChange={(e) => setDraft({ ...draft, discount_value: e.target.value })} />
                    {[['percentage', '%'], ['amount', '₹ Amount']].map(([value, label]) => (
                      <button key={value} type="button" className={`btn ${draft.discount_type === value ? 'btn-primary' : 'btn-outline-secondary bg-white text-dark'}`} onClick={() => setDraft({ ...draft, discount_type: value })}>{label}</button>
                    ))}
                  </div>
                </div>
                <div className="col-md-4">
                  <label className="form-label small fw-semibold mb-1">Validity Period</label>
                  <input type="text" className="form-control form-control-sm rounded-3" value={draft.validity_period} onChange={(e) => setDraft({ ...draft, validity_period: e.target.value })} />
                </div>
                <div className="col-md-3">
                  <button type="button" className="btn btn-sm btn-outline-primary rounded-pill fw-bold w-100" onClick={addLine}>
                    <Plus size={14} className="me-1" /> Add Device
                  </button>
                </div>
              </div>
            </fieldset>

            {lines.length > 0 && (
              <div className="table-responsive border rounded-3 mb-3">
                <table className="table table-sm align-middle mb-0" style={{ fontSize: '0.82rem' }}>
                  <thead className="table-light">
                    <tr><th>Item</th><th className="text-center">Qty</th><th className="text-end">Rate</th><th className="text-end">Net</th><th></th></tr>
                  </thead>
                  <tbody>
                    {lines.map((item, index) => (
                      <tr key={`${item.device_id || item.kit_id}-${index}`}>
                        <td>
                          <span className="fw-semibold text-dark">{item.name}</span> <span className="badge bg-light text-secondary border">{item.type}</span>
                          {item.kit_parts?.length > 0 && <div className="text-muted small">{kitPartsLabel(item.kit_parts)}</div>}
                        </td>
                        <td className="text-center">{item.quantity} {item.unit}</td>
                        <td className="text-end">{formatINR(item.unit_price)}</td>
                        <td className="text-end fw-bold">{formatINR(lineNet(item))}</td>
                        <td className="text-end">
                          <button type="button" className="btn btn-sm btn-link text-danger p-0" title="Remove" onClick={() => setLines(prev => prev.filter((_, i) => i !== index))}><X size={16} /></button>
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
                    value={gst[key]}
                    onChange={(e) => setGst(prev => ({ ...prev, [key]: e.target.value }))}
                  />
                </div>
              ))}
              {lines.length > 0 && (() => {
                const taxable = lines.reduce((sum, item) => sum + lineNet(item), 0);
                const cgst = taxable * Number(gst.cgst || 0) / 100;
                const sgst = taxable * Number(gst.sgst || 0) / 100;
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
              <input type="datetime-local" className="form-control form-control-premium" min={todayInputMin()} value={eta} onChange={(e) => setEta(e.target.value)} />
            </div>

            <div className="mt-3">
              <label htmlFor="invoice-note" className="form-label small fw-semibold mb-1">Why is it urgent? (Optional)</label>
              <textarea id="invoice-note" className="form-control form-control-premium" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="The Super Admin sees this" />
            </div>
          </div>
          <div className="modal-footer border-top p-3">
            <button type="button" className="btn btn-outline-secondary rounded-pill px-4" onClick={close} disabled={saving}>Cancel</button>
            <button type="submit" className="btn btn-primary rounded-pill px-4 fw-bold" disabled={saving || !customer || lines.length === 0}>
              {saving ? 'Sending...' : 'Send for approval'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
