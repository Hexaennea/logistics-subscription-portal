// Shared form validation helpers

const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
};

// `min` for a datetime-local input that accepts today or a later date (local time, "YYYY-MM-DDT00:00")
export const todayInputMin = () => {
  const d = startOfToday();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T00:00`;
};

// Error for an estimated completion date before today. A value equal to the saved one is
// accepted, so an older record can still be saved without changing its date.
export const etaError = (value, savedValue = '') =>
  value && value !== savedValue && new Date(value) < startOfToday()
    ? 'Estimated completion date must be today or a future date.'
    : null;

// Same rule as the backend: a login email is taken when the customer already has a login with it,
// or another customer uses it and it is not this customer's own onboarding email.
// ownerCustomerIds = customer IDs of the existing logins with this email.
export const isLoginEmailTaken = (ownerCustomerIds, customer, email) =>
  ownerCustomerIds.length > 0 && (
    ownerCustomerIds.some(id => String(id) === String(customer?.id))
    || (customer?.email_address || '').trim().toLowerCase() !== email.trim().toLowerCase()
  );

// Indian vehicle registration number, e.g. TN01AB1234, DL1C1234, 22BH1234AB (spaces and hyphens ignored)
export const normalizeTruckNumber = value => String(value || '').toUpperCase().replace(/[\s-]/g, '');
export const isValidTruckNumber = value =>
  /^([A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}|\d{2}BH\d{4}[A-Z]{1,2})$/.test(normalizeTruckNumber(value));
export const TRUCK_NUMBER_HINT = 'Enter a valid truck number, e.g. TN01AB1234';

// SIM number = Indian mobile number: 10 digits starting 6-9, optionally prefixed by +91 (with a space or hyphen)
export const SIM_NUMBER_PATTERN = /^(?:\+91[\s-]?)?[6-9]\d{9}$/;
export const isValidSimNumber = value => SIM_NUMBER_PATTERN.test(String(value || '').trim());
export const SIM_NUMBER_HINT = 'Enter a valid mobile number (optionally +91 9876543210 or 9876543210)';
// Typing filter for SIM number inputs: digits, +, space and hyphen (plus commas / new lines for lists)
export const cleanSimNumberInput = value => String(value || '').replace(/[^\d+\s,-]/g, '');
// The 10-digit mobile number without a +91 prefix: "+91 98765 43210" and "9876543210" are the same SIM
export const simNumberKey = value => String(value || '').trim().replace(/^\+91[\s-]?/, '').replace(/\D/g, '');
// Show the SIM error only once the entry can be judged: 10+ digits typed (not counting +91),
// or the user has left the field (touched). While a short number is still being typed, no error.
export const showSimNumberError = (value, touched = false) => {
  const v = String(value || '').trim();
  if (!v || isValidSimNumber(v)) return false;
  return touched || simNumberKey(v).length >= 10;
};
