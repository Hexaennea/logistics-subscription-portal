import axios from 'axios';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../App';
import { API_URL } from '../config';
import { forgetPhone } from '../utils/phoneNotifications';

// "Are you sure?" before signing out; opened from the sidebar and the profile menu
export default function LogoutDialog({ onClose }) {
  const { logout } = useAuth();
  const navigate = useNavigate();

  const executeLogout = async () => {
    await forgetPhone().catch(err => console.warn('Phone notifications not turned off:', err.message));
    try {
      const token = localStorage.getItem('portal_token');
      await axios.post(`${API_URL}/auth/logout`, {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
    } catch (err) {
      console.warn('Logout request failed:', err.message);
    }
    onClose();
    logout();
    navigate('/login');
  };

  return (
    <div
      className="d-flex align-items-center justify-content-center"
      style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.4)', zIndex: 1060 }}
      onClick={onClose}
    >
      <div
        className="glass-card p-4 mb-0"
        role="dialog"
        aria-modal="true"
        aria-labelledby="logout-title"
        style={{ width: 'min(360px, calc(100vw - 2rem))' }}
        onClick={(e) => e.stopPropagation()}
      >
        <h5 id="logout-title" className="mb-2">Sign out?</h5>
        <p className="mb-4 text-secondary">Are you sure you want to sign out?</p>
        <div className="d-flex justify-content-end gap-2">
          <button type="button" className="btn btn-light border" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-danger" onClick={executeLogout}>Sign out</button>
        </div>
      </div>
    </div>
  );
}
