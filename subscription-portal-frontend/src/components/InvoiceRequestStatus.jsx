const LABELS = { pending: ['Waiting for approval', 'blue'], approved: ['Approved', 'green'], rejected: ['Rejected', 'red'] };

export default function InvoiceRequestStatus({ request }) {
  const [label, tone] = LABELS[request.status] || [request.status, ''];
  return <span className={`tk-status ${tone}`}>{label}</span>;
}
