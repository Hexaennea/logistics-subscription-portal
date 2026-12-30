import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import axios from 'axios';
import { ChevronsLeft, ChevronsRight, LogOut, X } from 'lucide-react';
import { useAuth } from '../App';
import { labelFor, navigation } from '../navigation';
import { API_URL } from '../config';

const COUNTS_REFRESH_MS = 60000;

export default function Sidebar({ collapsed: collapsedProp, setCollapsed, mobileOpen, setMobileOpen, onSignOut }) {
  // The mobile drawer always shows the full menu with labels, even if the desktop sidebar was collapsed.
  const collapsed = collapsedProp && !mobileOpen;
  const { checkPermission, user } = useAuth();

  // Ticket numbers beside Tickets / Tickets Review: read on every page change and once a minute
  const { pathname } = useLocation();
  const canSeeTickets = checkPermission('projects.view');
  const [counts, setCounts] = useState({});
  useEffect(() => {
    if (!canSeeTickets) return undefined;
    const load = async () => {
      if (document.hidden) return;
      try {
        const res = await axios.get(`${API_URL}/projects/counts`, {
          headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
        });
        setCounts(res.data || {});
      } catch (err) {
        console.warn('Failed to load ticket counts:', err.message); // the menu works without them
      }
    };
    load();
    const timer = setInterval(load, COUNTS_REFRESH_MS);
    window.addEventListener('tickets-changed', load); // sent by the Tickets page
    return () => { clearInterval(timer); window.removeEventListener('tickets-changed', load); };
  }, [pathname, canSeeTickets]);

  const isVisible = (item) => {
    if (item.hideForRoles?.includes(user?.role)) return false;
    if (item.roles && !item.roles.includes(user?.role)) return false;
    return !item.permission || [].concat(item.permission).some(perm => checkPermission(perm));
  };
  const groups = navigation
    .map(group => ({ ...group, items: group.items.filter(isVisible).map(item => ({ ...item, label: labelFor(item, user?.role) })) }))
    .filter(group => group.items.length > 0);

  const toggleLabel = mobileOpen ? 'Close menu' : collapsed ? 'Expand menu' : 'Collapse menu';
  const ToggleIcon = mobileOpen ? X : collapsed ? ChevronsRight : ChevronsLeft;

  return (
    <aside className={`sidebar-container ${collapsed ? 'is-collapsed' : ''} ${mobileOpen ? 'mobile-open' : ''}`}>
      <div className="sidebar-brand">
        {!collapsed && (
          <div>
            <img src="/logo/hexigo-logo.svg" alt="Hexigo" />
            <p>SUPPORT PORTAL</p>
          </div>
        )}
        <button
          type="button"
          className="sidebar-toggle"
          onClick={() => (mobileOpen ? setMobileOpen(false) : setCollapsed(!collapsed))}
          aria-label={toggleLabel}
          title={toggleLabel}
        >
          <ToggleIcon size={16} strokeWidth={3} />
        </button>
      </div>

      <nav className="sidebar-menu" aria-label="Main menu">
        {groups.map((group, index) => (
          <div key={group.title} className="sidebar-group">
            {collapsed
              ? index > 0 && <div className="sidebar-divider" />
              : <p className="sidebar-group-title">{group.title}</p>}
            {group.items.map(({ path, label, icon: Icon, badge }) => (
              <NavLink
                key={path}
                to={path}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}
                title={collapsed ? label : undefined}
                aria-label={counts[badge] > 0 ? `${label}, ${counts[badge]}` : label}
              >
                <Icon size={20} />
                {!collapsed && <span className="text-truncate">{label}</span>}
                {counts[badge] > 0 && <span className={`sidebar-badge ${collapsed ? 'is-dot' : ''}`} aria-hidden="true">{collapsed ? '' : counts[badge]}</span>}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>

      <div className="sidebar-footer">
        <button type="button" className="sidebar-signout" onClick={onSignOut} aria-label="Sign out" title={collapsed ? 'Sign out' : undefined}>
          <LogOut size={20} className="flex-shrink-0" />
          {!collapsed && <span>Sign out</span>}
        </button>
      </div>
    </aside>
  );
}
