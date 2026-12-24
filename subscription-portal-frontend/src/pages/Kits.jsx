import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { API_URL } from '../config';
import { useAuth } from '../App';
import Select from '../components/AppSelect';
import ReusableTable from '../components/ReusableTable';
import { showAlert, showConfirm, showToast } from '../utils/alerts';

// Kits / packages: sold as one invoice line (Invoice Name, e.g. "GPS Tracker") but made of several
// catalog items (e.g. Rover + Relay + SIM). The invoice prints only the Invoice Name; "Split up" on
// the invoice shows the parts.

const authHeaders = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });

const EMPTY_FORM = { id: null, name: '', display_name: '', is_active: true, items: [{ device_id: '', quantity: 1 }] };

export default function Kits() {
  const { user, checkPermission } = useAuth();
  // Project Coordinators may also create / edit kits
  const canEdit = checkPermission('devices.create') || user?.role === 'Project Coordinator';

  const [kits, setKits] = useState([]);
  const [catalog, setCatalog] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const fetchKits = async () => {
    try {
      const res = await axios.get(`${API_URL}/kits`, authHeaders());
      setKits(res.data || []);
    } catch (err) {
      console.error('Failed to fetch kits', err);
      showAlert('Failed to load kits');
    } finally {
      setLoading(false);
    }
  };

  const fetchCatalog = async () => {
    try {
      const res = await axios.get(`${API_URL}/invoices/item-options`, authHeaders());
      setCatalog(res.data?.devices || []);
    } catch (err) {
      console.error('Failed to fetch catalog items', err);
    }
  };

  useEffect(() => {
    fetchKits();
    fetchCatalog();
  }, []);

  const catalogOptions = catalog.map(d => ({
    value: String(d.device_id || d.id),
    label: `${d.name}${d.type ? ` (${d.type})` : ''}`
  }));

  const openCreate = () => {
    setForm(EMPTY_FORM);
    setFormError('');
    setShowModal(true);
  };

  const openEdit = (kit) => {
    setForm({
      id: kit.id,
      name: kit.name || '',
      display_name: kit.display_name || '',
      is_active: Number(kit.is_active) === 1,
      // One row per unit: an item with quantity 2 shows as two rows
      items: (kit.items || []).length
        ? kit.items.flatMap(i => Array.from({ length: Math.max(1, Number(i.quantity) || 1) }, () => ({ device_id: String(i.device_id), quantity: 1 })))
        : [{ device_id: '', quantity: 1 }]
    });
    setFormError('');
    setShowModal(true);
  };

  const updateRow = (index, changes) => {
    setForm(prev => ({ ...prev, items: prev.items.map((row, i) => (i === index ? { ...row, ...changes } : row)) }));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!form.name.trim()) return setFormError('Enter the kit name.');
    if (!form.display_name.trim()) return setFormError('Enter the name to print on the invoice.');
    if (form.items.some(row => !row.device_id)) return setFormError('Select an item for every row.');
    // The same item on several rows becomes one part with that quantity (no quantity field)
    const counts = new Map();
    form.items.forEach(row => counts.set(String(row.device_id), (counts.get(String(row.device_id)) || 0) + 1));

    const payload = {
      name: form.name.trim(),
      display_name: form.display_name.trim(),
      // HSN and price come from the items on each invoice; the kit keeps none
      hsn_code: '',
      default_price: null,
      is_active: form.is_active,
      items: [...counts].map(([device_id, quantity]) => ({ device_id, quantity }))
    };

    setSaving(true);
    try {
      if (form.id) {
        await axios.put(`${API_URL}/kits/${form.id}`, payload, authHeaders());
        showToast('Kit updated', '', 'success');
      } else {
        await axios.post(`${API_URL}/kits`, payload, authHeaders());
        showToast('Kit created', '', 'success');
      }
      setShowModal(false);
      fetchKits();
    } catch (err) {
      setFormError(err.response?.data?.message || 'Failed to save kit');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (kit) => {
    const result = await showConfirm(`Delete kit "${kit.name}"? Invoices already made with it are not changed.`);
    if (!result.isConfirmed) return;
    try {
      await axios.delete(`${API_URL}/kits/${kit.id}`, authHeaders());
      showToast('Kit deleted', '', 'success');
      fetchKits();
    } catch (err) {
      showAlert(err.response?.data?.message || 'Failed to delete kit');
    }
  };

  const q = search.trim().toLowerCase();
  const visibleKits = kits.filter(k => !q
    || (k.name || '').toLowerCase().includes(q)
    || (k.display_name || '').toLowerCase().includes(q)
    || (k.items || []).some(i => (i.name || '').toLowerCase().includes(q)));

  const headers = ['Kit Name', 'Invoice Name', 'Items in Kit', 'Status'];
  const columns = [
    (k) => <span className="fw-semibold">{k.name}</span>,
    'display_name',
    (k) => (k.items || []).map(i => `${i.name}${i.quantity > 1 ? ` x${i.quantity}` : ''}`).join(' + ') || '-',
    (k) => (Number(k.is_active) === 1
      ? <span className="badge bg-success-subtle text-success border border-success-subtle">Active</span>
      : <span className="badge bg-secondary-subtle text-secondary border border-secondary-subtle">Inactive</span>)
  ];

  return (
    <div className="container-fluid p-0">
      <div className="d-flex flex-column flex-md-row justify-content-between align-items-md-center gap-3 mb-4">
        <div>
          <h2 className="fw-extrabold mb-1">Kits / Packages</h2>
          <p className="text-muted mb-0">Sell several items as one invoice line. The invoice shows only the Invoice Name; the items are listed under Split up.</p>
        </div>
        {canEdit && (
          <button type="button" className="btn btn-primary fw-semibold px-4" onClick={openCreate}>
            Create Kit
          </button>
        )}
      </div>

      <div className="mb-3" style={{ maxWidth: '400px' }}>
        <input
          type="text"
          className="form-control form-control-premium"
          placeholder="Search by kit, invoice name or item..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <ReusableTable
        headers={headers}
        data={visibleKits}
        loading={loading}
        columns={columns}
        actions={canEdit ? (kit) => (
          <>
            <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => openEdit(kit)}>Edit</button>
            <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => handleDelete(kit)}>Delete</button>
          </>
        ) : undefined}
      />

      {showModal && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }} role="dialog">
          <div className="modal-dialog modal-dialog-centered modal-lg">
            <div className="modal-content border-0 rounded-4 shadow modal-content-premium">
              <div className="modal-header border-bottom">
                <h5 className="modal-title fw-extrabold">{form.id ? 'Edit Kit' : 'Create Kit'}</h5>
                <button type="button" className="btn-close" onClick={() => setShowModal(false)}></button>
              </div>
              <form onSubmit={handleSave} autoComplete="off">
                <div className="modal-body p-4" style={{ overflow: 'visible' }}>
                  {formError && <div className="alert alert-danger border-0 rounded-3 p-2 mb-3">{formError}</div>}

                  <div className="row g-3 mb-3">
                    <div className="col-md-6">
                      <label className="form-label text-muted fw-semibold">Kit Name</label>
                      <input className="form-control form-control-premium" value={form.name} placeholder="e.g. Rover Kit"
                        onChange={(e) => setForm({ ...form, name: e.target.value })} />
                      <div className="form-text">Only your team sees this name.</div>
                    </div>
                    <div className="col-md-6">
                      <label className="form-label text-muted fw-semibold">Invoice Name</label>
                      <input className="form-control form-control-premium" value={form.display_name} placeholder="e.g. GPS Tracker"
                        onChange={(e) => setForm({ ...form, display_name: e.target.value })} />
                      <div className="form-text">Printed on the invoice instead of the item names.</div>
                    </div>
                    <div className="col-12">
                      <div className="form-check">
                        <input id="kit-active" type="checkbox" className="form-check-input" checked={form.is_active}
                          onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
                        <label htmlFor="kit-active" className="form-check-label fw-semibold">Active (can be invoiced)</label>
                      </div>
                    </div>
                  </div>

                  <label className="form-label text-muted fw-semibold">Items in Kit</label>
                  <table className="table table-sm align-middle mb-2">
                    <thead>
                      <tr>
                        <th>Item</th>
                        <th style={{ width: '90px' }}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {form.items.map((row, index) => (
                        <tr key={index}>
                          <td>
                            <Select
                              options={catalogOptions}
                              value={catalogOptions.find(o => o.value === String(row.device_id)) || null}
                              onChange={(opt) => updateRow(index, { device_id: opt ? opt.value : '' })}
                              placeholder="Select item..."
                              isSearchable
                              menuPortalTarget={document.body}
                              styles={{ menuPortal: (base) => ({ ...base, zIndex: 2000 }) }}
                            />
                          </td>
                          <td className="text-end">
                            {form.items.length > 1 && (
                              <button type="button" className="btn btn-sm btn-outline-danger"
                                onClick={() => setForm(prev => ({ ...prev, items: prev.items.filter((_, i) => i !== index) }))}>
                                Remove
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <button type="button" className="btn btn-sm btn-outline-primary"
                    onClick={() => setForm(prev => ({ ...prev, items: [...prev.items, { device_id: '', quantity: 1 }] }))}>
                    Add Item
                  </button>
                </div>
                <div className="modal-footer border-top">
                  <button type="button" className="btn btn-light" onClick={() => setShowModal(false)} disabled={saving}>Cancel</button>
                  <button type="submit" className="btn btn-primary fw-semibold" disabled={saving}>
                    {saving ? 'Saving...' : (form.id ? 'Save Changes' : 'Create Kit')}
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
