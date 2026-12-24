import { NavLink } from 'react-router-dom';
import { ChevronsLeft, ChevronsRight, LogOut, X } from 'lucide-react';
import { useAuth } from '../App';
import { navigation } from '../navigation';

export default function Sidebar({ collapsed: collapsedProp, setCollapsed, mobileOpen, setMobileOpen, onSignOut }) {
  // The mobile drawer always shows the full menu with labels, even if the desktop sidebar was collapsed.
  const collapsed = collapsedProp && !mobileOpen;
  const { checkPermission, user } = useAuth();

  const isVisible = (item) => {
    if (item.hideForRoles?.includes(user?.role)) return false;
    if (item.roles && !item.roles.includes(user?.role)) return false;
    return !item.permission || [].concat(item.permission).some(perm => checkPermission(perm));
  };
  const groups = navigation
    .map(group => ({ ...group, items: group.items.filter(isVisible) }))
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
            {group.items.map(({ path, label, icon: Icon }) => (
              <NavLink
                key={path}
                to={path}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}
                title={collapsed ? label : undefined}
                aria-label={label}
              >
                <Icon size={20} />
                {!collapsed && <span className="text-truncate">{label}</span>}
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
