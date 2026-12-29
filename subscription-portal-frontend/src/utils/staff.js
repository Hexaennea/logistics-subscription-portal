// Rules for a staff account's details (Staff Management, "Add technician"). Each returns the problem, or null.
import { isValidSimNumber } from './validation';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const validateName = (rawName) => {
  const name = (rawName || '').trim();
  if (!name) return 'Full name is required.';
  if (name.length < 2 || name.length > 100) return 'Full name must be between 2 and 100 characters.';
  if (!/^[A-Za-z][A-Za-z .'-]*$/.test(name)) return 'Full name can contain only letters, spaces, dot, apostrophe and hyphen.';
  return null;
};

// Optional: 10 digits, with or without +91
export const validateMobile = (rawMobile) => (!(rawMobile || '').trim() || isValidSimNumber(rawMobile) ? null : 'Enter a valid 10-digit mobile number.');

// users: the accounts already known, to catch a duplicate before saving
export const validateEmail = (rawEmail, users = []) => {
  const email = (rawEmail || '').trim();
  if (!email) return 'Email address is required.';
  if (email.length > 150) return 'Email address must not exceed 150 characters.';
  if (!EMAIL_REGEX.test(email)) return 'Enter a valid email address.';
  if (users.some(u => (u.email || '').toLowerCase() === email.toLowerCase())) return 'A portal user with this email already exists.';
  return null;
};

export const validatePassword = (password) => {
  if (!password) return 'Password is required.';
  if (/\s/.test(password)) return 'Password must not contain spaces.';
  if (password.length < 8) return 'Password must be at least 8 characters.';
  if (password.length > 64) return 'Password must not exceed 64 characters.';
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return 'Password must contain at least one letter and one number.';
  return null;
};
