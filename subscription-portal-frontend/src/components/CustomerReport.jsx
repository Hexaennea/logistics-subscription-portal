import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { API_URL } from '../config';
import { savedDate } from '../utils/customers';
import SkeletonLoader from './SkeletonLoader';

const TYPES = { gst: 'GST', eway: 'E-way bill' };
const count = (value) => Number(value || 0).toLocaleString('en-IN');
const savedTime = (value) => (value ? new Date(value).toLocaleString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }) : '—');

/** One customer's usage: trucks, e-way bills, GST and the latest fetches. */
export default function CustomerReport({ customer, onClose }) {
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let open = true;
    axios.get(`${API_URL}/customers/${encodeURIComponent(customer.id)}`, { headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } })
      .then(res => open && setReport(res.data))
      .catch(err => open && setError(err.response?.data?.message || 'Failed to load the report. Please try again.'));
    return () => { open = false; };
  }, [customer.id]);

  const summary = report?.summary;
  const logs = report?.usageLogs || [];
  return createPortal(
    <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }} role="dialog" aria-modal="true" aria-labelledby="customer-report-title">
      <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
        <div className="modal-content border-0 rounded-4 shadow modal-content-premium">
          <div className="modal-header border-bottom">
            <h5 id="customer-report-title" className="modal-title fw-extrabold text-break">Report: {customer.Name}</h5>
            <button type="button" className="btn-close" aria-label="Close" onClick={onClose} />
          </div>
          <div className="modal-body">
            {error ? <div className="alert alert-danger border-0 rounded-3 p-3 mb-0" role="alert">{error}</div> : !report ? <SkeletonLoader type="lines" rows={6} /> : (
              <>
                <dl className="staff-numbers mt-0 mb-4">
                  <div><dt>Plan</dt><dd>{summary.plan_name || 'No active plan'}</dd></div>
                  <div><dt>Valid until</dt><dd>{Number(summary.is_lifetime_subscription) ? 'Lifetime' : savedDate(summary.subscription_valid_to)}</dd></div>
                  <div><dt>Trucks</dt><dd>{count(summary.truck_count)}</dd></div>
                  <div><dt>E-way bills used</dt><dd>{count(summary.eway_used)} of {count(summary.eway_total_limit)}</dd></div>
                  <div><dt>GST used</dt><dd>{count(summary.gst_used)} of {count(summary.gst_total_limit)}</dd></div>
                </dl>
                <h6 className="fw-bold">Recent activity</h6>
                {logs.length === 0 ? <p className="text-muted mb-0">No e-way or GST activity yet</p> : (
                  <ul className="customer-logs">
                    {logs.map((log, i) => (
                      <li key={i}>
                        <div><strong>{TYPES[String(log.type).toLowerCase()] || log.type}</strong><small>{[log.truck_number, log.failure_reason].filter(Boolean).join(' · ')}</small></div>
                        <div className="text-end"><span className="text-capitalize">{log.status}</span><small>{savedTime(log.fetched_at)}</small></div>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
