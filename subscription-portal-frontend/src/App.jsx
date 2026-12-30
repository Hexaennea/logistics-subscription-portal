import React, { createContext, useState, useEffect, useContext } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import axios from 'axios';
import { API_URL } from './config';
import { roleName } from './utils/roles';

// Services & Components
import Sidebar from './components/Sidebar';
import Navbar from './components/Navbar';
import LogoutDialog from './components/LogoutDialog';
import TechnicianLayout from './components/TechnicianLayout';
import { CUSTOMER_DASHBOARD_ROLES, TECHNICIAN_ROLE } from './navigation';

// Lazy load pages
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Plans from './pages/Plans';
import Customers from './pages/Customers';
import Purchases from './pages/Purchases';
import CustomerUsers from './pages/CustomerUsers';
import UserManagement from './pages/UserManagement';
import ActivityLogs from './pages/ActivityLogs';
import Devices from './pages/Devices';
import DeviceForm from './pages/DeviceForm';
import Inventory from './pages/Inventory';
import Kits from './pages/Kits';
import DeviceDetails from './pages/DeviceDetails';
import Invoices from './pages/Invoices';
import InvoiceRequests from './pages/InvoiceRequests';
import DeviceAppLogins from './pages/DeviceAppLogins';
import Tickets from './pages/Tickets';
import ProjectManagement from './pages/ProjectManagement';
import ReviewTicket from './pages/ReviewTicket';
import TechnicianBoard from './pages/TechnicianBoard';
import ProjectDetails from './pages/ProjectDetails';
import DeveloperBoard from './pages/DeveloperBoard';
import CustomerDashboard from './pages/CustomerDashboard';
import Technicians from './pages/Technicians';
import StaffList from './pages/StaffList';
import MyTickets from './pages/technician/MyTickets';
import MyInventory from './pages/technician/MyInventory';
import TechnicianSettings from './pages/technician/TechnicianSettings';
import { MyProfile, MySettings } from './pages/MyAccount';

// Auth Context
export const AuthContext = createContext(null);
export const ThemeContext = createContext(null);

export const useAuth = () => useContext(AuthContext);
export const useTheme = () => useContext(ThemeContext);

// Each page opens at the top: the window is the scroll container, and React Router keeps
// the previous page's scroll position when you move to another page (e.g. Purchases → Subscription Users)
const ScrollToTop = () => {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
};

// Route protector based on session and permissions
// Roles that never see the Invoices pages (menu, home redirect and direct URL)
const INVOICE_BLOCKED_ROLES = ['Admin'];
// Coordinators raise their jobs from Tickets, so they have no Device Assignments page
const DEVICE_LIST_BLOCKED_ROLES = ['Admin'];
// Subscriptions and Device App Logins are the Super Admin's work, not the Admin's
const APP_USERS_BLOCKED_ROLES = ['Admin'];

// Tickets page: an Admin's own tickets, a Super Admin's from every Admin. Other roles have Installation Projects.
const TICKET_ROLES = ['Super Admin', 'Admin'];

const ProtectedRoute = ({ children, permission, roles, blockedRoles }) => {
  const { user, permissions, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="d-flex justify-content-center align-items-center vh-100" style={{ backgroundColor: 'var(--bg-primary)' }}>
        <div className="spinner-border text-primary" role="status">
          <span className="visually-hidden">Loading...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (roles && !roles.includes(user.role)) {
    return <Navigate to="/" replace />;
  }

  if (blockedRoles && blockedRoles.includes(user.role)) {
    return <Navigate to="/" replace />;
  }

  // Permission matching checks
  // `permission` may be an array: access is allowed when the user has ANY of them
  if (permission && permissions) {
    const required = Array.isArray(permission) ? permission : [permission];
    const allowed = required.some(perm => {
      const mainModule = perm.split('.')[0];
      return permissions.includes('*') || permissions.includes(perm) || permissions.includes(`${mainModule}.*`);
    });

    if (!allowed) {
      return <Navigate to="/" replace />;
    }
  }

  return children;
};

function AppContent() {
  const { user, permissions, logout } = useAuth();
  // Start collapsed on tablet widths so pages get room; phones use the slide-in drawer instead
  const isTabletWidth = () => window.innerWidth > 768 && window.innerWidth < 1200;
  const [sidebarCollapsed, setSidebarCollapsed] = useState(isTabletWidth);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [signOutOpen, setSignOutOpen] = useState(false);

  useEffect(() => {
    let lastTablet = isTabletWidth();
    const handleResize = () => {
      const tablet = isTabletWidth();
      if (tablet !== lastTablet) {
        setSidebarCollapsed(tablet);
        lastTablet = tablet;
      }
      if (window.innerWidth > 768) setMobileMenuOpen(false);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const checkPermission = (permission) => {
    if (!permissions) return false;
    const hasWildcard = permissions.includes('*');
    const hasExact = permissions.includes(permission);
    const mainModule = permission.split('.')[0];
    const hasModuleWildcard = permissions.includes(`${mainModule}.*`);
    return hasWildcard || hasExact || hasModuleWildcard;
  };

  useEffect(() => {
    const interceptor = axios.interceptors.response.use(
      (response) => response,
      (error) => {
        if (error.response && error.response.status === 401) {
          // Automatic logout disabled per user request
          // logout();
          console.warn("401 Unauthorized encountered. Automatic logout disabled.");
        }
        return Promise.reject(error);
      }
    );
    return () => {
      axios.interceptors.response.eject(interceptor);
    };
  }, [logout]);

  const isTechnicianUser = user?.role === TECHNICIAN_ROLE;

  const routes = (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <Login />} />

      <Route path="/" element={
        <ProtectedRoute>
          {isTechnicianUser ? <Navigate to="/my-tickets" replace /> : user?.role === 'Admin' ? <Navigate to="/projects" replace /> : checkPermission('invoices.view') && !INVOICE_BLOCKED_ROLES.includes(user?.role)
            ? <Navigate to="/invoices" replace />
            : (checkPermission('devices.view') ? <Navigate to="/devices" replace /> 
              : (checkPermission('plans.view') ? <Navigate to="/plans" replace />
                : (checkPermission('projects.technician') ? <Navigate to="/technician-board" replace />
                  : <Navigate to="/developer-board" replace />)))
          }
        </ProtectedRoute>
      } />

      <Route path="/plans" element={
        <ProtectedRoute permission="plans.view">
          <Plans />
        </ProtectedRoute>
      } />


      <Route path="/customers" element={
        <ProtectedRoute permission="customers.view">
          <Customers />
        </ProtectedRoute>
      } />

      <Route path="/customer-users" element={
        <ProtectedRoute permission="customers.view" blockedRoles={APP_USERS_BLOCKED_ROLES}>
          <CustomerUsers />
        </ProtectedRoute>
      } />

      <Route path="/purchases" element={
        <ProtectedRoute permission="purchases.view">
          <Purchases />
        </ProtectedRoute>
      } />

      <Route path="/devices" element={
        <ProtectedRoute permission="devices.view" blockedRoles={DEVICE_LIST_BLOCKED_ROLES}>
          <Devices />
        </ProtectedRoute>
      } />

      <Route path="/device-app-users" element={
        <ProtectedRoute permission="devices.view" blockedRoles={APP_USERS_BLOCKED_ROLES}>
          <DeviceAppLogins />
        </ProtectedRoute>
      } />

      <Route path="/invoice-requests" element={
        <ProtectedRoute roles={['Super Admin']}>
          <InvoiceRequests />
        </ProtectedRoute>
      } />

      <Route path="/projects" element={
        <ProtectedRoute permission="projects.view">
          {TICKET_ROLES.includes(user?.role) ? <Tickets /> : <ProjectManagement key="tickets" />}
        </ProtectedRoute>
      } />

      <Route path="/tickets-review" element={
        <ProtectedRoute permission="projects.view">
          <ProjectManagement key="review" reviewOnly reviewPage={['Super Admin', 'Admin'].includes(user?.role)} withOngoing={user?.role === 'Admin'} />
        </ProtectedRoute>
      } />

      <Route path="/tickets-review/:id" element={
        <ProtectedRoute permission="projects.view">
          <ReviewTicket />
        </ProtectedRoute>
      } />

      <Route path="/projects/:id" element={
        <ProtectedRoute>
          {TICKET_ROLES.includes(user?.role) ? <Tickets /> : <ProjectDetails />}
        </ProtectedRoute>
      } />

      <Route path="/technician-board" element={
        <ProtectedRoute permission="projects.technician">
          {isTechnicianUser ? <Navigate to="/my-tickets" replace /> : <TechnicianBoard />}
        </ProtectedRoute>
      } />

      <Route path="/my-tickets" element={
        <ProtectedRoute roles={[TECHNICIAN_ROLE]}>
          <MyTickets />
        </ProtectedRoute>
      } />
      <Route path="/my-inventory" element={
        <ProtectedRoute roles={[TECHNICIAN_ROLE]}>
          <MyInventory />
        </ProtectedRoute>
      } />
      <Route path="/settings" element={
        <ProtectedRoute>
          {isTechnicianUser ? <TechnicianSettings onSignOut={() => setSignOutOpen(true)} /> : <MySettings onSignOut={() => setSignOutOpen(true)} />}
        </ProtectedRoute>
      } />
      <Route path="/my-profile" element={
        <ProtectedRoute>
          {isTechnicianUser ? <Navigate to="/settings" replace /> : <MyProfile />}
        </ProtectedRoute>
      } />

      {['sales', 'admin'].map(kind => (
        <Route key={kind} path={`/staff/${kind}`} element={
          <ProtectedRoute roles={['Super Admin']}>
            <StaffList key={kind} kind={kind} />
          </ProtectedRoute>
        } />
      ))}

      <Route path="/technicians" element={
        <ProtectedRoute permission="users.view">
          <Technicians />
        </ProtectedRoute>
      } />

      <Route path="/developer-board" element={
        <ProtectedRoute>
          <DeveloperBoard />
        </ProtectedRoute>
      } />

      <Route path="/inventory" element={
        <ProtectedRoute permission="devices.view">
          <Inventory />
        </ProtectedRoute>
      } />
      <Route path="/kits" element={
        <ProtectedRoute permission="devices.view">
          <Kits />
        </ProtectedRoute>
      } />
      <Route path="/invoices" element={
        <ProtectedRoute permission="invoices.view" blockedRoles={INVOICE_BLOCKED_ROLES}>
          <Invoices />
        </ProtectedRoute>
      } />
      <Route path="/invoices/:id" element={
        <ProtectedRoute permission="invoices.view" blockedRoles={INVOICE_BLOCKED_ROLES}>
          <Invoices />
        </ProtectedRoute>
      } />
      <Route path="/proforma-invoices" element={
        <ProtectedRoute permission="invoices.view" blockedRoles={INVOICE_BLOCKED_ROLES}>
          <Invoices />
        </ProtectedRoute>
      } />
      <Route path="/proforma-invoices/:id" element={
        <ProtectedRoute permission="invoices.view" blockedRoles={INVOICE_BLOCKED_ROLES}>
          <Invoices />
        </ProtectedRoute>
      } />
      <Route path="/customer-dashboard" element={
        <ProtectedRoute roles={CUSTOMER_DASHBOARD_ROLES}>
          <CustomerDashboard />
        </ProtectedRoute>
      } />
      <Route path="/devices/new" element={
        <ProtectedRoute permission="devices.create">
          <DeviceForm />
        </ProtectedRoute>
      } />
      <Route path="/devices/:id" element={
        <ProtectedRoute permission="devices.view">
          <DeviceDetails />
        </ProtectedRoute>
      } />


      <Route path="/users" element={
        <ProtectedRoute permission={['users.view', 'users.invite_technician']}>
          <UserManagement />
        </ProtectedRoute>
      } />

      <Route path="/logs" element={
        <ProtectedRoute permission="logs.view">
          <ActivityLogs />
        </ProtectedRoute>
      } />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );

  // Technicians work on their phones: a phone-width layout with a bottom tab bar, no sidebar
  if (isTechnicianUser) {
    return (
      <TechnicianLayout onSignOut={() => setSignOutOpen(true)}>
        {routes}
        {signOutOpen && <LogoutDialog onClose={() => setSignOutOpen(false)} />}
      </TechnicianLayout>
    );
  }

  return (
    <div className="app-container">
      {user && mobileMenuOpen && (
        <div
          className="mobile-backdrop fade-in"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}
      {user && (
        <Sidebar
          collapsed={sidebarCollapsed}
          setCollapsed={setSidebarCollapsed}
          mobileOpen={mobileMenuOpen}
          setMobileOpen={setMobileMenuOpen}
          onSignOut={() => { setMobileMenuOpen(false); setSignOutOpen(true); }}
        />
      )}
      {user && signOutOpen && <LogoutDialog onClose={() => setSignOutOpen(false)} />}
      <div className={`main-content ${sidebarCollapsed ? 'collapsed' : ''} ${!user ? 'm-0 p-0 full-width' : ''}`}>
        {user && (
          <Navbar
            sidebarCollapsed={sidebarCollapsed}
            setMobileOpen={setMobileMenuOpen}
            onSignOut={() => setSignOutOpen(true)}
          />
        )}
        <div className={user ? "container-fluid px-4 pt-3 pb-4 pt-md-4 fade-in" : ""}>
          {routes}
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState(null);
  const [permissions, setPermissions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [theme, setTheme] = useState(localStorage.getItem('theme') || 'light'); // Default theme light for premium look

  useEffect(() => {
    const savedUser = localStorage.getItem('portal_user');
    const savedToken = localStorage.getItem('portal_token');
    const savedPerms = localStorage.getItem('portal_permissions');

    if (savedUser && savedToken && savedPerms && savedUser !== 'undefined' && savedPerms !== 'undefined') {
      try {
        const saved = JSON.parse(savedUser);
        setUser({ ...saved, role: roleName(saved.role) });
        setPermissions(JSON.parse(savedPerms));

        // Async fetch latest permissions to keep UI in sync
        axios.get(`${API_URL}/auth/me`, {
          headers: { Authorization: `Bearer ${savedToken}` }
        }).then(res => {
          setPermissions(res.data.permissions);
          localStorage.setItem('portal_permissions', JSON.stringify(res.data.permissions));
        }).catch(err => console.error('Failed to sync permissions:', err));
      } catch (parseError) {
        console.error('Session parse error:', parseError);
        // Clear corrupted session
        localStorage.removeItem('portal_user');
        localStorage.removeItem('portal_token');
        localStorage.removeItem('portal_permissions');
      }
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('theme', theme);
  }, [theme]);

  const toggleTheme = () => {
    setTheme(prev => prev === 'light' ? 'dark' : 'light');
  };

  const login = (userData, token, userPermissions) => {
    setUser(userData);
    setPermissions(userPermissions);
    localStorage.setItem('portal_user', JSON.stringify(userData));
    localStorage.setItem('portal_token', token);
    localStorage.setItem('portal_permissions', JSON.stringify(userPermissions));
  };

  const logout = () => {
    setUser(null);
    setPermissions([]);
    localStorage.removeItem('portal_user');
    localStorage.removeItem('portal_token');
    localStorage.removeItem('portal_permissions');
  };

  const checkPermission = (perm) => {
    if (permissions.includes('*')) return true;
    if (permissions.includes(perm)) return true;
    const parts = perm.split('.');
    if (parts.length > 0 && permissions.includes(`${parts[0]}.*`)) return true;
    return false;
  };

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme }}>
      <AuthContext.Provider value={{ user, permissions, loading, login, logout, checkPermission }}>
        <Router>
          <ScrollToTop />
          <AppContent />
        </Router>
      </AuthContext.Provider>
    </ThemeContext.Provider>
  );
}
