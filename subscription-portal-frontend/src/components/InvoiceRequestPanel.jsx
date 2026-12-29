import { useState } from 'react';
import { Offcanvas } from 'react-bootstrap';
import axios from 'axios';
import { Check, X } from 'lucide-react';
import { API_URL } from '../config';
import { showToast } from '../utils/alerts';
import { formatRupees, requestLines } from '../utils/invoiceRequests';
import RequestStatus from './InvoiceRequestStatus';
import { Detail, Section, formatTime } from './TicketPanel';
import '../tickets.css';

const plural = (count, one) => `${count} ${one}${Number(count) === 1 ? '' : 's'}`;

function RequestBody({ request, canDecide, onClose, onDecided, busy, setBusy }) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const decide = async (action, body, title) => {
    setBusy(true);
    setError('');
    try {
      const res = await axios.post(`${API_URL}/invoice-requests/${request.id}/${action}`, body, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
      });
      showToast(title, res.data?.message, 'success');
      onDecided();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save. Please try again.');
      setBusy(false);
    }
  };
  const approve = () => decide('approve', {}, 'Invoice approved');
  const reject = (e) => {
    e.preventDefault();
    if (!reason.trim()) return setError('Give the reason for rejecting');
    return decide('reject', { reason: reason.trim() }, 'Invoice rejected');
  };

  const taxable = Number(request.gross_subtotal) - Number(request.item_discounts_total);
  const tax = (rate) => Math.round(taxable * Number(rate)) / 100;
  const lines = requestLines(request);

  return (
    <form className="tp-form" onSubmit={reject}>
      <div className="tp-body">
        <div className="d-flex flex-wrap align-items-center gap-2">
          <strong>{request.customer_name || 'Customer'}</strong>
          <RequestStatus request={request} />
        </div>
        {request.status === 'rejected' && <p className="tp-note"><strong>Reason:</strong> {request.reject_reason}</p>}
        <dl className="tp-details">
          <Detail label="Created by">{request.requested_by_name}{request.requested_by_email && <small className="d-block tk-muted">{request.requested_by_email}</small>}</Detail>
          <Detail label="Created on">{formatTime(request.created_at)}</Detail>
          <Detail label="Needed by">{formatTime(request.eta)}</Detail>
          <Detail label="Customer phone">{request.customer_phone}</Detail>
          {request.reviewed_by_name && <Detail label={request.status === 'approved' ? 'Approved by' : 'Rejected by'}>{request.reviewed_by_name}</Detail>}
          {request.reviewed_at && <Detail label={request.status === 'approved' ? 'Approved on' : 'Rejected on'}>{formatTime(request.reviewed_at)}</Detail>}
          {request.invoice_number && <Detail label="Invoice">{request.invoice_number}</Detail>}
          {request.note && <Detail label="Why it is urgent" wide>{request.note}</Detail>}
        </dl>
        <Section title="Items" aside={plural(lines.length, 'item')}>
          <table className="tp-items mt-0">
            <thead><tr><th>Item</th><th>Qty</th><th className="text-end">Rate</th><th className="text-end">Amount</th></tr></thead>
            <tbody>
              {lines.map((line, index) => (
                <tr key={index}>
                  <td>
                    {line.name}
                    {line.parts.length > 0 && <small className="d-block tk-muted">{line.parts.map(p => `${p.name} × ${p.quantity}`).join(', ')}</small>}
                    {line.discountAmount > 0 && <small className="d-block tk-muted">Discount {formatRupees(line.discountAmount)}</small>}
                  </td>
                  <td>{line.quantity} {line.unit}</td>
                  <td className="text-end">{formatRupees(line.unitPrice)}</td>
                  <td className="text-end">{formatRupees(line.netAmount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="ir-totals">
            <div><dt>Taxable amount</dt><dd>{formatRupees(taxable)}</dd></div>
            <div><dt>CGST ({Number(request.cgst_percentage)}%)</dt><dd>{formatRupees(tax(request.cgst_percentage))}</dd></div>
            <div><dt>SGST ({Number(request.sgst_percentage)}%)</dt><dd>{formatRupees(tax(request.sgst_percentage))}</dd></div>
            <div className="total"><dt>Total</dt><dd>{formatRupees(request.total_amount)}</dd></div>
          </dl>
        </Section>
        {rejecting && (
          <label>
            Reason for rejecting
            <textarea className="form-control" rows={3} maxLength={500} autoFocus value={reason} onChange={e => setReason(e.target.value)} placeholder={`${request.requested_by_name || 'The admin'} sees this`} />
          </label>
        )}
        {error && <div className="alert alert-danger mb-0 py-2" role="alert">{error}</div>}
      </div>
      <footer className="tp-foot">
        {canDecide && request.status === 'pending' ? (rejecting ? (
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => { setRejecting(false); setError(''); }} disabled={busy}>Back</button>
            <button type="submit" className="btn btn-danger" disabled={busy}>{busy ? 'Rejecting...' : 'Reject invoice'}</button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-outline-danger d-inline-flex align-items-center gap-1" onClick={() => { setRejecting(true); setError(''); }} disabled={busy}><X size={16} /> Reject</button>
            <button type="button" className="btn btn-primary d-inline-flex align-items-center gap-1" onClick={approve} disabled={busy}><Check size={16} /> {busy ? 'Approving...' : 'Approve'}</button>
          </>
        )) : <button type="button" className="btn btn-outline-secondary" onClick={onClose}>Close</button>}
      </footer>
    </form>
  );
}

/** An admin's urgent invoice in a side panel. canDecide: the Super Admin approves or rejects it here. */
export default function InvoiceRequestPanel({ request, canDecide = false, onClose, onDecided }) {
  const [busy, setBusy] = useState(false);
  const close = () => { if (!busy) onClose(); };
  return (
    <Offcanvas show={Boolean(request)} onHide={close} placement="end" className="tp-panel">
      <Offcanvas.Header closeButton className="tp-head">
        <div>
          <Offcanvas.Title as="h2">Urgent invoice</Offcanvas.Title>
          <p>{request?.status === 'pending' ? 'It becomes an invoice once the Super Admin approves it.' : 'Created by an admin.'}</p>
        </div>
      </Offcanvas.Header>
      {request && <RequestBody key={request.id} request={request} canDecide={canDecide} onClose={close} busy={busy} setBusy={setBusy} onDecided={() => { setBusy(false); onDecided(); }} />}
    </Offcanvas>
  );
}
