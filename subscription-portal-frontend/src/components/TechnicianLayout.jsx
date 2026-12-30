import { NavLink, useLocation } from 'react-router-dom';
import Navbar from './Navbar';
import { technicianNavigation } from '../navigation';
import '../technician.css';

/**
 * Technicians use the portal on their phones: a dark top bar, a phone-width page
 * on every screen and the menu as a tab bar at the bottom. No sidebar.
 */
export default function TechnicianLayout({ children }) {
  const { pathname } = useLocation();
  // The full ticket page (chat, proofs, timeline) needs more room on a computer
  const wide = pathname.startsWith('/projects/');

  return (
    <div className={`tech-shell ${wide ? 'is-wide' : ''}`}>
      <Navbar compact />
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
