import { useState, useEffect, useRef } from 'react';
import { roleLabel } from '../utils/roles';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Bell,
  Sun,
  Moon,
  Menu,
  Phone,
  Info,
  X,
  CheckCircle2,
  UserCheck,
  FileText,
  AlertTriangle
} from 'lucide-react';
import { useAuth, useTheme } from '../App';
import axios from 'axios';
import { API_URL } from '../config';
import { SUPPORT_PHONE } from '../utils/support';
import { getPageTitle } from '../navigation';
import OnlineSwitch from './OnlineSwitch';

// Icon and colour tone of a notification, by its type
const NOTIFICATION_STYLES = {
  activation: { Icon: CheckCircle2, tone: 'success' },
  assignment: { Icon: UserCheck, tone: 'primary' },
  invoice: { Icon: FileText, tone: 'info' },
  warning: { Icon: AlertTriangle, tone: 'warning' },
  alert: { Icon: AlertTriangle, tone: 'danger' }
};
const DEFAULT_NOTIFICATION_STYLE = { Icon: Bell, tone: 'primary' };

// Time only for today's notifications, otherwise date and time
function formatNotificationTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (date.toDateString() === new Date().toDateString()) return time;
  return `${date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}, ${time}`;
}

// The page a notification opens, if any. An assignment saved without a link names its invoice.
function notificationLink(n) {
  if (n.link?.startsWith('/')) return n.link;
  const invoice = ['New Ticket', 'New Project Assignment'].includes(n.title) && n.message.match(/invoice (\S+) for /i);
  return invoice ? `/projects?invoice=${encodeURIComponent(invoice[1])}` : null;
}

// compact: the technicians' dark bar with the logo, notifications and "Call us"; the theme,
// profile and sign out are on their Settings tab
export default function Navbar({ sidebarCollapsed, setMobileOpen, onSignOut, compact = false }) {
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const [notifications, setNotifications] = useState([]);
  const [showNotificationDrawer, setShowNotificationDrawer] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [clearingAll, setClearingAll] = useState(false);
  const [dismissingId, setDismissingId] = useState(null);
  const notificationRef = useRef(null);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const profileRef = useRef(null);

  // Close the profile popup on outside click or Escape
  useEffect(() => {
    if (!showProfileMenu) return;
    const handleClickOutside = (e) => {
      if (profileRef.current && !profileRef.current.contains(e.target)) {
        setShowProfileMenu(false);
      }
    };
    const handleEscape = (e) => {
      if (e.key === 'Escape') setShowProfileMenu(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [showProfileMenu]);

  useEffect(() => {
    fetchNotifications();
    const interval = setInterval(() => {
      if (!document.hidden) fetchNotifications();
    }, 30000); // refresh every 30s while the tab is visible
    return () => clearInterval(interval);
  }, []);

  // Close the notifications dropdown on outside click or Escape
  useEffect(() => {
    if (!showNotificationDrawer) return;
    const handleClickOutside = (e) => {
      if (notificationRef.current && !notificationRef.current.contains(e.target)) {
        setShowNotificationDrawer(false);
      }
    };
    const handleEscape = (e) => {
      if (e.key === 'Escape') setShowNotificationDrawer(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [showNotificationDrawer]);

  const fetchNotifications = async () => {
    try {
      const token = localStorage.getItem('portal_token');
      if (!token) return;

      const res = await axios.get(`${API_URL}/notifications`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setNotifications(res.data);
      setUnreadCount(res.data.filter(n => !n.is_read).length);
    } catch (err) {
      console.warn("Failed to load notifications in navbar:", err.message);
    }
  };

  const markAllAsRead = async () => {
    try {
      const token = localStorage.getItem('portal_token');
      await axios.put(`${API_URL}/notifications/read-all`, {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      fetchNotifications();
    } catch (err) {
      console.error(err);
    }
  };

  const openNotification = (n, link) => {
    setShowNotificationDrawer(false);
    navigate(link);
    if (n.is_read) return;
    axios.put(`${API_URL}/notifications/${n.id}/read`, {}, {
      headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
    }).then(fetchNotifications).catch(err => console.error(err));
  };

  const clearAllNotifications = async () => {
    setClearingAll(true);
    try {
      const token = localStorage.getItem('portal_token');
      await axios.post(`${API_URL}/notifications/clear-all`, {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setNotifications([]);
      setUnreadCount(0);
    } catch (err) {
      console.error(err);
    } finally {
      setClearingAll(false);
    }
  };

  const dismissNotification = async (id) => {
    setDismissingId(id);
    try {
      const token = localStorage.getItem('portal_token');
      await axios.post(`${API_URL}/notifications/${id}/dismiss`, {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const remaining = notifications.filter(n => n.id !== id);
      setNotifications(remaining);
      setUnreadCount(remaining.filter(n => !n.is_read).length);
    } catch (err) {
      console.error(err);
    } finally {
      setDismissingId(null);
    }
  };

  return (
    <header
      className={`navbar-container ${sidebarCollapsed ? 'is-collapsed' : ''}`}
    >
      {compact ? <img className="navbar-logo" src="/logo/hexigo-logo.svg" alt="Hexigo" /> : (
      <div className="d-flex align-items-center gap-3" style={{ minWidth: 0 }}>
        <button
          type="button"
          className="btn btn-link text-decoration-none p-0 text-secondary d-md-none"
          onClick={() => setMobileOpen(true)}
          aria-label="Open menu"
        >
          <Menu size={24} />
        </button>
        <p className="navbar-title">{getPageTitle(pathname, user?.role)}</p>
      </div>
      )}

      {/* Utilities */}
      <div className="d-flex align-items-center gap-2 gap-md-3">
        {/* Theme Switcher */}
        {compact && <OnlineSwitch />}
        {!compact && <button
          type="button"
          className="navbar-icon-btn"
          aria-label="Switch theme"
          onClick={toggleTheme}
          title={theme === 'light' ? 'Dark Mode' : 'Light Mode'}
        >
          {theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}
        </button>}

        {/* Notifications Icon with Count */}
        <div className="position-relative" ref={notificationRef}>
          <button
            type="button"
            className="navbar-icon-btn position-relative"
            aria-label="Notifications"
            onClick={() => { setShowProfileMenu(false); setShowNotificationDrawer(!showNotificationDrawer); }}
          >
            <Bell size={18} />
            {unreadCount > 0 && (
              <span
                className="position-absolute translate-middle badge rounded-circle bg-danger"
                style={{
                  top: '10px',
                  right: '-2px',
                  width: '18px',
                  height: '18px',
                  padding: 0,
                  fontSize: '0.65rem',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'white'
                }}
              >
                {unreadCount}
              </span>
            )}
          </button>

          {/* Notifications Drawer Dropdown */}
          {showNotificationDrawer && (
            <div className="notification-dropdown position-absolute end-0 mt-2 rounded-4 border shadow-lg">
              <div className="notification-header">
                <div className="d-flex align-items-center gap-2">
                  <span className="fw-bold">Notifications</span>
                  {unreadCount > 0 && <span className="notification-count">{unreadCount} new</span>}
                </div>
                <button
                  className="notification-icon-btn"
                  onClick={() => setShowNotificationDrawer(false)}
                  title="Close"
                  aria-label="Close notifications"
                >
                  <X size={16} />
                </button>
              </div>

              {notifications.length > 0 && (
                <div className="notification-toolbar">
                  {unreadCount > 0 ? (
                    <button className="notification-text-btn" onClick={markAllAsRead}>Mark all read</button>
                  ) : <span />}
                  <button
                    className="notification-text-btn notification-text-btn-danger"
                    onClick={clearAllNotifications}
                    disabled={clearingAll}
                  >
                    {clearingAll && <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true" style={{ width: '0.75rem', height: '0.75rem' }}></span>}
                    {clearingAll ? 'Clearing...' : 'Clear all'}
                  </button>
                </div>
              )}

              <div className="notification-list">
                {notifications.length === 0 ? (
                  <div className="notification-empty">
                    <span className="notification-empty-icon"><Info size={22} /></span>
                    <div className="fw-semibold">You're all caught up</div>
                    <div className="small text-muted">No new alerts</div>
                  </div>
                ) : (
                  notifications.map((n) => {
                    const { Icon, tone } = NOTIFICATION_STYLES[n.type] || DEFAULT_NOTIFICATION_STYLE;
                    const link = notificationLink(n);
                    return (
                      <div key={n.id} className={`notification-item ${!n.is_read ? 'is-unread' : ''}`}>
                        <span className={`notification-item-icon tone-${tone}`}><Icon size={16} /></span>
                        <div className="notification-item-body">
                          <div className="notification-item-title">{link
                            ? <button type="button" className="notification-open" onClick={() => openNotification(n, link)}>{n.title}</button>
                            : n.title}</div>
                          <div className="notification-item-message">{n.message}</div>
                          <div className="notification-item-time">{formatNotificationTime(n.created_at)}</div>
                        </div>
                        <button
                          className="notification-icon-btn notification-dismiss"
                          onClick={() => dismissNotification(n.id)}
                          disabled={clearingAll || dismissingId === n.id}
                          title="Clear"
                          aria-label="Clear notification"
                        >
                          {dismissingId === n.id
                            ? <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true" style={{ width: '0.75rem', height: '0.75rem' }}></span>
                            : <X size={14} />}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        {/* Profile Dropdown */}
        {compact ? (
          <a className="navbar-call" href={`tel:${SUPPORT_PHONE}`} aria-label="Call us"><Phone size={16} /> <span>Call us</span></a>
        ) : (
        <div className="d-flex align-items-center gap-2 border-start ps-2 ps-md-3">
          <div className="position-relative" ref={profileRef}>
            <button
              type="button"
              className="btn btn-link text-decoration-none p-0 d-flex align-items-center gap-2 text-reset"
              onClick={() => { setShowNotificationDrawer(false); setShowProfileMenu(!showProfileMenu); }}
              title="Profile"
              aria-haspopup="true"
              aria-expanded={showProfileMenu}
            >
              {/* Avatar with the user's name and role beside it (all screen sizes) */}
              <span className="user-avatar">{user?.name?.charAt(0).toUpperCase()}</span>
              <span className="d-block text-start navbar-user-text" style={{ lineHeight: 1.2 }}>
                <span className="d-block fw-bold text-truncate navbar-user-name" style={{ fontSize: '0.85rem', maxWidth: '100px' }}>{user?.name}</span>
                <span className="d-block text-muted text-capitalize" style={{ fontSize: '0.7rem' }}>{roleLabel(user?.role)}</span>
              </span>
            </button>

            {/* Profile popup: shows who is logged in (needed on small screens where name/role are hidden) */}
            {showProfileMenu && (
              <div
                className="profile-dropdown position-absolute end-0 mt-2 rounded-3 border shadow-lg"
                style={{
                  width: '260px',
                  zIndex: 1040,
                  backgroundColor: 'var(--bg-secondary)',
                  color: 'var(--text-primary)',
                  borderColor: 'var(--border-color)'
                }}
              >
                <div className="px-3 py-3 border-bottom">
                  <div className="fw-bold text-capitalize text-break" style={{ fontSize: '0.95rem' }}>{user?.name}</div>
                  {user?.email && (
                    <div className="text-muted text-break" style={{ fontSize: '0.8rem' }}>{user.email}</div>
                  )}
                </div>
                <div className="px-3 py-2 border-bottom d-flex justify-content-between align-items-center" style={{ fontSize: '0.85rem' }}>
                  <span className="text-muted">Role</span>
                  <span className="fw-semibold text-capitalize">{roleLabel(user?.role)}</span>
                </div>
                <div className="px-3 py-2">
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-danger w-100"
                    onClick={() => { setShowProfileMenu(false); onSignOut(); }}
                  >
                    Sign out
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
        )}
      </div>

    </header>
  );
}
