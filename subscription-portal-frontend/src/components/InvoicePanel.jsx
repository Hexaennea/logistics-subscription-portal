import { useCallback, useEffect, useRef, useState } from 'react';
import { Offcanvas } from 'react-bootstrap';
import axios from 'axios';
import { ArrowLeft, UserPlus } from 'lucide-react';
import { API_URL } from '../config';
import DeviceForm from '../pages/DeviceForm';
import { errorMessage } from '../pages/technician/jobHelpers';
import { TYPES } from '../utils/tickets';
import { showToast } from '../utils/alerts';
import ServiceAssignModal from './ServiceAssignModal';
import { CustomerSection, Detail, InvoiceSection } from './TicketPanel';
import TicketStatusBadge from './TicketStatusBadge';
import '../tickets.css';

function InvoiceBody({ row, canAssign, guardRef, onClose, onAssigned }) {
  const { invoice } = row;
  const [adding, setAdding] = useState(false);
  const [items, setItems] = useState(null); // null while loading
  const [error, setError] = useState('');

  const loadItems = useCallback(async () => {
    setError('');
    try {
      const res = await axios.get(`${API_URL}/invoices/${invoice.id}/items`, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });
      setItems(res.data || []);
    } catch (err) {
      setError(errorMessage(err, 'Failed to load the invoice items'));
    }
  }, [invoice.id]);
  useEffect(() => { loadItems(); }, [loadItems]);

  if (adding) {
    const back = () => { guardRef.current = null; setAdding(false); };
    return (
      <div className="tp-body">
        <button type="button" className="btn btn-link btn-sm p-0 align-self-start d-inline-flex align-items-center gap-1" onClick={() => (guardRef.current ? guardRef.current(back) : back())}><ArrowLeft size={15} /> Back to details</button>
        {row.type === 'service'
          ? <ServiceAssignModal embedded invoice={invoice} onAssigned={onAssigned} />
          : <DeviceForm
              invoice={{ id: invoice.id, number: invoice.invoice_number, customerId: invoice.customer_id, customerName: row.customer || invoice.invoice_number }}
              guardRef={guardRef}
              onAssigned={() => { showToast('Technician assigned', `${invoice.invoice_number} is now a ticket`, 'success'); onAssigned(); }}
            />}
      </div>
    );
  }

  const job = {
    assignment_id: invoice.invoice_number, customer_name: invoice.client_name || row.customer,
    customer_phone: invoice.customer_phone, customer_email: invoice.customer_email, customer_address: invoice.customer_address,
    invoice: { ...invoice, items: items || [] }
  };
  const confirmed = row.status !== 'unconfirmed';
  return (
    <>
      <div className="tp-body">
        <div className="d-flex flex-wrap align-items-center gap-2">
          <strong>{row.customer || invoice.invoice_number}</strong>
          <TicketStatusBadge row={row} />
        </div>
        <dl className="tp-details">
          <Detail label="Job type">{TYPES[row.type]}</Detail>
          <Detail label={row.type === 'service' ? 'Service' : 'Device model'}>{row.models.join(', ')}</Detail>
          <Detail label="Still to assign">{row.count} {row.type === 'service' ? 'service' : 'device'}{row.count === 1 ? '' : 's'}</Detail>
          <Detail label="Technician"><span className="tk-muted">Nobody yet</span></Detail>
        </dl>
        <CustomerSection job={job} />
        <InvoiceSection job={job} />
        {error ? <p className="text-danger small mb-0" role="alert">{error} <button type="button" className="btn btn-link btn-sm p-0" onClick={loadItems}>Try again</button></p>
          : items === null && <p className="tk-muted mb-0" role="status">Loading invoice items...</p>}
      </div>
      <footer className="tp-foot align-items-center">
        {!confirmed && <span className="tk-muted me-auto">The admin has to confirm this order first.</span>}
        <button type="button" className="btn btn-outline-secondary" onClick={onClose}>Close</button>
        {confirmed && canAssign && <button type="button" className="btn btn-primary d-inline-flex align-items-center gap-1" onClick={() => setAdding(true)}><UserPlus size={16} /> Add technician</button>}
      </footer>
    </>
  );
}

/**
 * An invoice that still needs a technician, in the same side panel as a ticket: its details first,
 * then "Add technician" shows the assign form in the panel. `row` is a Tickets row to raise.
 */
export default function InvoicePanel({ row, canAssign, onClose, onAssigned }) {
  const guardRef = useRef(null); // asks before losing what was typed in the form
  const close = () => { guardRef.current = null; onClose(); };
  const tryClose = () => (guardRef.current ? guardRef.current(close) : close());
  return (
    // enforceFocus off: the form's own pop-ups open outside the panel
    <Offcanvas show={Boolean(row)} onHide={tryClose} placement="end" className="tp-panel" enforceFocus={false}>
      <Offcanvas.Header closeButton className="tp-head">
        <div>
          <Offcanvas.Title as="h2">Invoice {row?.code}</Offcanvas.Title>
          <p>This invoice still needs a technician.</p>
        </div>
      </Offcanvas.Header>
      {row && <InvoiceBody key={row.key} row={row} canAssign={canAssign} guardRef={guardRef} onClose={tryClose} onAssigned={() => { guardRef.current = null; onAssigned(); }} />}
    </Offcanvas>
  );
}
