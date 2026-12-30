import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { FileClock } from 'lucide-react';
import { API_URL } from '../config';
import InvoiceRequestPanel from '../components/InvoiceRequestPanel';
import RequestStatus from '../components/InvoiceRequestStatus';
import SkeletonLoader from '../components/SkeletonLoader';
import { formatTime } from '../components/TicketPanel';
import { showToast } from '../utils/alerts';
import { formatRupees, requestModels } from '../utils/invoiceRequests';
import '../tickets.css';

const TABS = [['pending', 'Waiting for approval'], ['approved', 'Approved'], ['rejected', 'Rejected']];

/** Super Admin: urgent invoices the admins created. Approving one saves it as an invoice. */
export default function InvoiceRequests() {
  const navigate = useNavigate();
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('pending');
  const [open, setOpen] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await axios.get(`${API_URL}/invoice-requests`, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });
      setRequests(data || []);
      setError('');
      return data || [];
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load the invoice requests');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  // ?request=… (from a notification) opens that request
  const [params] = useSearchParams();
  const wanted = params.get('request');
  useEffect(() => {
    let active = true;
    load().then(list => {
      if (!active || !list || !wanted) return;
      const request = list.find(r => r.id === wanted);
      if (request) { setTab(request.status); setOpen(request); }
      else showToast('Request not found', 'This invoice request no longer exists.', 'info');
      navigate('/invoice-requests', { replace: true });
    });
    return () => { active = false; };
  }, [wanted, load, navigate]);

  const decided = () => {
    setOpen(null);
    load();
    window.dispatchEvent(new Event('tickets-changed')); // the count in the sidebar
  };

  const shown = requests.filter(r => r.status === tab);
  const count = (status) => requests.filter(r => r.status === status).length;

  if (loading && requests.length === 0) return <SkeletonLoader type="page" rows={6} cols={6} />;

  return (
    <div className="container-fluid py-4 ir-page">
      <h2 className="fw-extrabold text-primary mb-1 d-flex align-items-center gap-2"><FileClock size={28} /> Invoice Requests</h2>
      <p className="text-muted mb-4">Urgent invoices created by admins. Approve one to save it as an invoice.</p>

      <div className="d-flex flex-wrap gap-2 mb-3" role="group" aria-label="Status">
        {TABS.map(([key, label]) => (
          <button key={key} type="button" className={`btn btn-sm rounded-pill px-3 ${tab === key ? 'btn-primary' : 'btn-outline-secondary'}`} aria-pressed={tab === key} onClick={() => setTab(key)}>{label} ({count(key)})</button>
        ))}
      </div>

      <div className="tk-card">
        {error ? (
          <div className="tk-empty" role="alert">
            <p className="text-danger">{error}</p>
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={load} disabled={loading}>Try again</button>
          </div>
        ) : shown.length === 0 ? (
          <div className="tk-empty">{tab === 'pending' ? 'No invoices waiting for approval.' : `No ${tab} invoices.`}</div>
        ) : (
          <>
            <div className="tk-scroll">
              <table className="tk-table">
                <thead><tr><th>Created by</th><th>Customer</th><th>Items</th><th>Total</th><th>Created</th><th>Needed by</th><th>Status</th></tr></thead>
                <tbody>
                  {shown.map(r => (
                    <tr key={r.id} className="clickable" onClick={() => setOpen(r)}>
                      <td><button type="button" className="btn btn-link p-0 fw-semibold text-decoration-none">{r.requested_by_name || '—'}</button></td>
                      <td><span className="tk-clip" title={r.customer_name}>{r.customer_name || '—'}</span></td>
                      <td><span className="tk-clip" title={requestModels(r).join(', ')}>{requestModels(r).join(', ')}</span></td>
                      <td className="text-nowrap fw-semibold">{formatRupees(r.total_amount)}</td>
                      <td className="text-nowrap">{formatTime(r.created_at)}</td>
                      <td className="text-nowrap">{formatTime(r.eta)}</td>
                      <td>{r.invoice_number ? <span className="tk-status green">{r.invoice_number}</span> : <RequestStatus request={r} />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="tk-list">
              {shown.map(r => (
                <li key={r.id} onClick={() => setOpen(r)}>
                  <div className="d-flex justify-content-between gap-2"><strong>{r.customer_name || '—'}</strong><strong>{formatRupees(r.total_amount)}</strong></div>
                  <div className="tk-muted text-truncate">{requestModels(r).join(', ')}</div>
                  <RequestStatus request={r} />
                  <dl>
                    <div><dt>Created by</dt><dd>{r.requested_by_name || '—'}</dd></div>
                    <div><dt>Created</dt><dd>{formatTime(r.created_at)}</dd></div>
                    <div><dt>Needed by</dt><dd>{formatTime(r.eta)}</dd></div>
                  </dl>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      <InvoiceRequestPanel request={open} canDecide onClose={() => setOpen(null)} onDecided={decided} />
    </div>
  );
}
