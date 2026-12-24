import {
  LayoutDashboard, Package, Users, CreditCard, UserSquare2, History, Contact, Box,
  FileText, ReceiptText, Smartphone, ClipboardList, ClipboardCheck, Wrench, Code, Layers, Cpu
} from 'lucide-react';

// Roles that can open the Customer Dashboard (the backend enforces the same list)
export const CUSTOMER_DASHBOARD_ROLES = ['Super Admin', 'Support Team', 'Sales Admin', 'Sales Executive'];

// Sidebar menu, also used for the page name in the top bar.
// permission: an array means the user needs ANY one of them.
export const navigation = [
  {
    title: 'Overview',
    items: [
      { path: '/customer-dashboard', label: 'Customer Dashboard', icon: LayoutDashboard, roles: CUSTOMER_DASHBOARD_ROLES },
    ],
  },
  {
    title: 'Sales',
    items: [
      { path: '/customers', label: 'Customers', icon: Users, permission: 'customers.view' },
      { path: '/purchases', label: 'Purchases & Renewals', icon: CreditCard, permission: 'purchases.view' },
      { path: '/plans', label: 'Subscription Plans', icon: Package, permission: 'plans.view' },
      { path: '/customer-users', label: 'Subscriptions', icon: Contact, permission: 'customers.view' },
      { path: '/device-app-users', label: 'Device App Logins', icon: Smartphone, permission: 'devices.view' },
    ],
  },
  {
    title: 'Accounts',
    items: [
      { path: '/invoices', label: 'Invoices', icon: FileText, permission: 'invoices.view', hideForRoles: ['Project Coordinator'] },
      { path: '/proforma-invoices', label: 'Proforma Invoices', icon: ReceiptText, permission: 'invoices.view', hideForRoles: ['Project Coordinator'] },
    ],
  },
  {
    title: 'Operations',
    items: [
      { path: '/projects', label: 'Tickets', icon: ClipboardList, permission: 'projects.view' },
      { path: '/tickets-review', label: 'Tickets Review', icon: ClipboardCheck, permission: 'projects.view' },
      { path: '/technician-board', label: 'Technician Board', icon: Wrench, permission: 'projects.technician', hideForRoles: ['Developer'] },
      { path: '/developer-board', label: 'Developer Board', icon: Code, hideForRoles: ['Support Team', 'Technician', 'Project Coordinator'] },
    ],
  },
  {
    title: 'Stock',
    items: [
      { path: '/inventory', label: 'Inventory', icon: Box, permission: 'devices.view' },
      { path: '/kits', label: 'Kits / Packages', icon: Layers, permission: 'devices.view' },
      { path: '/devices', label: 'Device Assignments', icon: Cpu, permission: 'devices.view', hideForRoles: ['Support Team'] },
    ],
  },
  {
    title: 'Admin',
    items: [
      { path: '/users', label: 'Staff Management', icon: UserSquare2, permission: ['users.view', 'users.invite_technician'] },
      { path: '/logs', label: 'Activity Logs', icon: History, permission: 'logs.view' },
    ],
  },
];

// Name of the open page; sub-pages (/invoices/12) use their list's name
export function getPageTitle(pathname) {
  return navigation
    .flatMap(group => group.items)
    .find(item => pathname === item.path || pathname.startsWith(`${item.path}/`))?.label || '';
}
