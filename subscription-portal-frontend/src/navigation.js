import {
  LayoutDashboard, Package, Users, CreditCard, UserSquare2, History, Contact, Box,
  FileClock, FileText, ReceiptText, Smartphone, HardHat, Settings, Boxes, ClipboardList, ClipboardCheck, Wrench, Code, Layers, Cpu, ShoppingCart, UserRoundCheck
} from 'lucide-react';

// Roles that can open the Customer Dashboard (the backend enforces the same list)
export const CUSTOMER_DASHBOARD_ROLES = ['Super Admin', 'Support Team', 'Sales Admin', 'Sales Executive'];

// Sidebar menu, also used for the page name in the top bar.
// permission: an array means the user needs ANY one of them.
// roleLabels: a different name for some roles.
// badge: a count from GET /projects/counts shown beside the name.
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
      { path: '/customer-users', label: 'Subscriptions', roleLabels: { 'Super Admin': 'Subscriptions ERP' }, icon: Contact, permission: 'customers.view', hideForRoles: ['Admin'] },
      { path: '/plans', label: 'Subscription Plans', icon: Package, permission: 'plans.view' },
      { path: '/purchases', label: 'Purchases & Renewals', icon: CreditCard, permission: 'purchases.view' },
      { path: '/device-app-users', label: 'Device App Logins', icon: Smartphone, permission: 'devices.view', badge: 'app_logins', hideForRoles: ['Admin'] },
    ],
  },
  {
    title: 'Accounts',
    items: [
      { path: '/invoices', label: 'Invoices', icon: FileText, permission: 'invoices.view', hideForRoles: ['Admin'] },
      { path: '/proforma-invoices', label: 'Proforma Invoices', icon: ReceiptText, permission: 'invoices.view', hideForRoles: ['Admin'] },
      { path: '/invoice-requests', label: 'Invoice Requests', icon: FileClock, roles: ['Super Admin'], badge: 'invoice_requests' },
    ],
  },
  {
    title: 'Operations',
    items: [
      { path: '/projects', label: 'Installation Projects', roleLabels: { 'Super Admin': 'Tickets', 'Admin': 'Tickets', Technician: 'Tickets' }, icon: ClipboardList, permission: 'projects.view', badge: 'needs_technician' },
      { path: '/tickets-review', label: 'Tickets Review', icon: ClipboardCheck, permission: 'projects.view', badge: 'in_review' },
      { path: '/technician-board', label: 'Technician Board', icon: Wrench, permission: 'projects.technician', hideForRoles: ['Developer'] },
      { path: '/developer-board', label: 'Developer Board', icon: Code, hideForRoles: ['Super Admin', 'Support Team', 'Technician', 'Admin'] },
    ],
  },
  {
    title: 'Staff',
    items: [
      { path: '/staff/sales', label: 'Sales', icon: ShoppingCart, roles: ['Super Admin'] },
      { path: '/staff/admin', label: 'Admin', icon: UserRoundCheck, roles: ['Super Admin'] },
      { path: '/technicians', label: 'Technicians', icon: HardHat, permission: 'users.view', hideForRoles: ['Technician'] },
    ],
  },
  {
    title: 'Stock',
    items: [
      { path: '/inventory', label: 'Inventory', icon: Box, permission: 'devices.view' },
      { path: '/kits', label: 'Kits / Packages', icon: Layers, permission: 'devices.view' },
      { path: '/devices', label: 'Device Assignments', icon: Cpu, permission: 'devices.view', hideForRoles: ['Support Team', 'Admin'] },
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

// Technicians get their own phone layout with these three tabs instead of the sidebar
export const TECHNICIAN_ROLE = 'Technician';
export const technicianNavigation = [
  { path: '/my-tickets', label: 'My Tickets', icon: ClipboardList },
  { path: '/my-inventory', label: 'Inventory', icon: Boxes },
  { path: '/settings', label: 'Settings', icon: Settings },
];

// Office staff open these from the profile menu, not the sidebar
const accountPages = [{ path: '/my-profile', label: 'My Profile' }];

export const labelFor = (item, role) => item?.roleLabels?.[role] || item?.label || '';

// Name of the open page; sub-pages (/invoices/12) use their list's name
export function getPageTitle(pathname, role) {
  const page = [...navigation.flatMap(group => group.items), ...technicianNavigation, ...accountPages]
    .find(item => pathname === item.path || pathname.startsWith(`${item.path}/`));
  return labelFor(page, role);
}
