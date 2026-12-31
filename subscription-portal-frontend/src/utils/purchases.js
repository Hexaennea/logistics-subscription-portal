// Subscription purchase rules: what the status column shows and the order of the list.

const DAY = 24 * 60 * 60 * 1000;
const WARN_DAYS = 7;
const LIFETIME_DAYS = 10000; // a lifetime plan is saved with an end date far in the future
const ORDER = ['expired', 'expiring_soon', 'active', 'lifetime', 'suspended', 'cancelled', 'expired_renewed'];
const orderOf = (purchase) => (ORDER.indexOf(purchase.computedStatus) + 1) || ORDER.length + 1;

const midnight = (value) => new Date(value).setHours(0, 0, 0, 0);
const isStopped = (purchase) => purchase.status === 'cancelled' || purchase.status === 'suspended';
const customerOf = (purchase) => purchase.customer_id || purchase.customer_name || purchase.id;
const endOf = (purchase) => (purchase.expiry_date ? new Date(purchase.expiry_date).getTime() : Infinity);

const statusOf = (purchase, daysLeft, renewed) => {
  if (daysLeft === null) return purchase.status;
  if (daysLeft < 0) return renewed ? 'expired_renewed' : 'expired';
  if (daysLeft <= WARN_DAYS) return renewed ? 'active' : 'expiring_soon';
  return daysLeft > LIFETIME_DAYS ? 'lifetime' : purchase.status;
};

/** Adds computedStatus and daysLeft to every purchase; the ones that need attention come first. */
export const withStatus = (purchases) => {
  const lastEnd = {}; // customer → end of their latest plan
  purchases.filter(p => !isStopped(p)).forEach(p => { lastEnd[customerOf(p)] = Math.max(lastEnd[customerOf(p)] ?? -Infinity, endOf(p)); });
  const today = midnight(new Date());

  return purchases
    .map(p => {
      const daysLeft = !isStopped(p) && p.expiry_date ? Math.ceil((midnight(p.expiry_date) - today) / DAY) : null;
      return { ...p, daysLeft, computedStatus: statusOf(p, daysLeft, endOf(p) < lastEnd[customerOf(p)]) };
    })
    .sort((a, b) => orderOf(a) - orderOf(b) || new Date(b.date || 0) - new Date(a.date || 0));
};

export const isExpired = (purchase) => purchase.computedStatus === 'expired';
export const isExpiring = (purchase) => purchase.computedStatus === 'expiring_soon';
// A renewed plan in its last days is not counted: its customer is already counted with the new plan
export const isRunning = ({ computedStatus, daysLeft }) => computedStatus === 'lifetime' || (computedStatus === 'active' && (daysLeft === null || daysLeft > WARN_DAYS));
export const isHardware = (purchase) => Number(purchase.is_device_subscription) === 1;

const TONES = { active: 'success', lifetime: 'primary', expiring_soon: 'warning', suspended: 'warning', expired_renewed: '' };
export const statusTone = (purchase) => TONES[purchase.computedStatus] ?? 'danger';

const days = (count) => `${count} day${count === 1 ? '' : 's'}`;
export const statusText = ({ computedStatus, daysLeft }) => {
  if (computedStatus === 'expired' && daysLeft !== null) return `Expired ${days(Math.abs(daysLeft))} ago`;
  if (computedStatus === 'expired_renewed') return 'Expired (Renewed)';
  if (computedStatus === 'expiring_soon') return daysLeft === 0 ? 'Expires today' : `Expiring in ${days(daysLeft)}`;
  return String(computedStatus || 'unknown').replace(/^./, letter => letter.toUpperCase());
};

export const purchaseDate = (value) => (value ? new Date(value).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
