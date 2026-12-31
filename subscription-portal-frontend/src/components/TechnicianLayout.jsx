import { useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import Navbar from './Navbar';
import JobAlerts from './JobAlerts';
import { technicianNavigation } from '../navigation';
import '../technician.css';

/**
 * Technicians use the portal on their phones: a dark top bar, a phone-width page
 * on every screen and the menu as a tab bar at the bottom. No sidebar.
 */
export default function TechnicianLayout({ children }) {
  const { pathname } = useLocation();
  const [notifications, setNotifications] = useState(null);
  // The full ticket page (chat, proofs, timeline) needs more room on a computer
  const wide = pathname.startsWith('/projects/');

  return (
    <div className={`tech-shell ${wide ? 'is-wide' : ''}`}>
      {/* Lets the phone add the app to its home screen; an iPhone needs that for notifications */}
      <link rel="manifest" href="/manifest.json" />
      <link rel="apple-touch-icon" href="/logo/app-192.png" />
      <Navbar compact onNotifications={setNotifications} />
      <JobAlerts notifications={notifications} />
      <main className="tech-page">{children}</main>
      <nav className="tech-tabs" aria-label="Main menu">
        {technicianNavigation.map(({ path, label, icon: Icon }) => (
          <NavLink key={path} to={path} className={({ isActive }) => `tech-tab ${isActive ? 'active' : ''}`}>
            <span className="tech-tab-icon"><Icon size={20} /></span>
            {label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
