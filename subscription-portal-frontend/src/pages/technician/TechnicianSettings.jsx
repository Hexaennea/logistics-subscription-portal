import { IdCard, LogOut, Mail, Moon, Sun } from 'lucide-react';
import { useAuth, useTheme } from '../../App';

/** Technician settings: profile, light / dark, and sign out. */
export default function TechnicianSettings({ onSignOut }) {
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const dark = theme === 'dark';

  return (
    <>
      <section className="tech-card tech-card-body">
        <div className="d-flex align-items-center gap-3 mb-3">
          <span className="tech-avatar">{user?.name?.charAt(0).toUpperCase()}</span>
          <div className="tech-min">
            <h2 className="tech-heading mb-0 text-break">{user?.name}</h2>
            <span className="text-muted small">{user?.role}</span>
          </div>
        </div>
        <dl className="tech-rows">
          <div><dt><Mail size={15} /> Email</dt><dd className="text-break">{user?.email || '—'}</dd></div>
          <div><dt><IdCard size={15} /> Role</dt><dd>{user?.role}</dd></div>
        </dl>
        <p className="text-muted small mt-3 mb-0">To change your name, email or password, ask the admin.</p>
      </section>
      <button type="button" className="tech-card tech-setting" onClick={toggleTheme}>
        {dark ? <Sun size={18} /> : <Moon size={18} />} {dark ? 'Use light mode' : 'Use dark mode'}
      </button>
      <button type="button" className="tech-card tech-setting text-danger" onClick={onSignOut}>
        <LogOut size={18} /> Sign out
      </button>
    </>
  );
}
