// Shared by Subscriptions ERP and Device App Logins: the totals and the customer filter of a list of login users.
import { UserCheck, Users, UserX } from 'lucide-react';

export const activeText = (user) => (user.is_active ? 'Active' : 'Inactive');

export const userStats = (users) => {
  const active = users.filter(u => u.is_active).length;
  return [
    { label: 'Total', more: ' Users', value: users.length, icon: Users, tone: 'primary' },
    { label: 'Active', more: ' Users', value: active, icon: UserCheck, tone: 'success' },
    { label: 'Inactive', more: ' Users', value: users.length - active, icon: UserX, tone: 'warning' }
  ];
};

/** Lists only customers that have users. idOf(user), nameOf(user): their customer */
export const customerFilter = (users, idOf, nameOf) => {
  const names = new Map(users.filter(idOf).map(u => [idOf(u), nameOf(u)]));
  const options = [...names].map(([id, name]) => ({ value: id, label: name, match: u => idOf(u) === id })).sort((a, b) => a.label.localeCompare(b.label));
  return { name: 'customer', label: 'Customer', wide: true, options: [{ value: '', label: 'All Customers' }, ...options] };
};
