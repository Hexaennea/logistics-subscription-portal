// Customer list rules. "Active" means the customer has an active subscription plan.

const DAY = 24 * 60 * 60 * 1000;
const IST = 5.5 * 60 * 60 * 1000;
// The database saves India time and it arrives as "…Z", so it is compared with India's clock written the same way
const indiaNow = () => Date.now() + IST;

export const planStatus = (customer) => customer.subscription_status || 'inactive';
export const isActive = (customer) => planStatus(customer) === 'active';
export const statusLabel = (customer) => planStatus(customer).replace(/^./, letter => letter.toUpperCase());
export const planName = (customer) => customer.plan_name || 'Free Plan';
export const savedDate = (value) => (value ? new Date(value).toLocaleDateString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' }) : '—');
export const addedThisMonth = (customer) => String(customer.created_at || '').slice(0, 7) === new Date(indiaNow()).toISOString().slice(0, 7);

const expiresSoon = (customer) => {
  const left = new Date(customer.subscription_valid_to || 0) - indiaNow();
  return isActive(customer) && !Number(customer.is_lifetime_subscription) && left >= 0 && left <= 7 * DAY;
};

export const STATUS_FILTERS = [
  { value: '', label: 'All Status', match: () => true },
  { value: 'active', label: 'Active', match: isActive },
  { value: 'expiring', label: 'Expiring Soon (7d)', match: expiresSoon },
  { value: 'expired', label: 'Expired', match: c => planStatus(c) === 'expired' },
  { value: 'inactive', label: 'Inactive', match: c => !isActive(c) },
  { value: 'suspended', label: 'Suspended', match: c => planStatus(c) === 'suspended' }
];

/** Page buttons with gaps, e.g. [1, 2, 3, null, 9] */
export const pageButtons = (current, pages) => {
  const numbers = Array.from({ length: pages }, (_, i) => i + 1).filter(n => n === 1 || n === pages || Math.abs(n - current) <= 1 || (current <= 2 && n <= 3) || (current >= pages - 1 && n >= pages - 2));
  return numbers.flatMap((n, i) => (i > 0 && n - numbers[i - 1] > 1 ? [null, n] : [n]));
};
