import { useEffect, useState } from 'react';
import axios from 'axios';
import { API_URL } from '../config';
import { showToast } from '../utils/alerts';

const config = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });

/** The technician's own Online / Offline switch, in the top bar. Online = can be given new jobs. */
export default function OnlineSwitch() {
  const [online, setOnline] = useState(null); // null until loaded
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    const load = () => axios.get(`${API_URL}/auth/me/online`, config())
      .then(res => { if (active) setOnline(res.data.is_online); })
      .catch(err => console.error('Failed to load the online status', err));
    // Also when the technician comes back to the app: it may have been changed on another device
    const onVisible = () => { if (!document.hidden) load(); };
    load();
    document.addEventListener('visibilitychange', onVisible);
    return () => { active = false; document.removeEventListener('visibilitychange', onVisible); };
  }, []);

  if (online === null) return null;

  const change = async (value) => {
    setSaving(true);
    try {
      const res = await axios.put(`${API_URL}/auth/me/online`, { is_online: value }, config());
      setOnline(res.data.is_online);
      showToast(value ? "You're online" : "You're offline", value ? 'You can be given new jobs' : 'No new jobs for now', 'success');
    } catch (err) {
      showToast('Not changed', err.response?.data?.message || 'Could not change your status. Please try again.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <label className={`navbar-online ${online ? 'is-online' : ''}`}>
      <span className="navbar-online-dot" aria-hidden="true" />
      {online ? 'Online' : 'Offline'}
      <span className="form-check form-switch">
        <input type="checkbox" role="switch" className="form-check-input" checked={online} disabled={saving} onChange={e => change(e.target.checked)} aria-label="Available for new jobs" />
      </span>
    </label>
  );
}
