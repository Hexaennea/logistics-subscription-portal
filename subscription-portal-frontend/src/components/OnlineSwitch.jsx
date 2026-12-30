import { useEffect, useState } from 'react';
import axios from 'axios';
import { API_URL } from '../config';

const config = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });

/** The technician's own Online / Offline switch, in the top bar. Online = can be given new jobs. */
export default function OnlineSwitch() {
  const [online, setOnline] = useState(null); // null until loaded
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState(null); // { text, type }: one short line under the top bar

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

  // Other places that show the status (Settings) follow the switch
  useEffect(() => {
    if (online !== null) window.dispatchEvent(new CustomEvent('technician-online', { detail: online }));
  }, [online]);

  useEffect(() => {
    if (!note) return undefined;
    const timer = setTimeout(() => setNote(null), note.type === 'error' ? 4000 : 2500);
    return () => clearTimeout(timer);
  }, [note]);

  if (online === null) return null;

  const change = async (value) => {
    setSaving(true);
    try {
      const res = await axios.put(`${API_URL}/auth/me/online`, { is_online: value }, config());
      setOnline(res.data.is_online);
      setNote(value ? { text: "You're online", type: 'online' } : { text: "You're offline", type: 'offline' });
    } catch (err) {
      console.error('Failed to change the online status', err);
      setNote({ text: 'Not changed. Please try again.', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <label className={`navbar-online ${online ? 'is-online' : ''}`}>
        <span className="navbar-online-dot" aria-hidden="true" />
        {online ? 'Online' : 'Offline'}
        <span className="form-check form-switch">
          <input type="checkbox" role="switch" className="form-check-input" checked={online} disabled={saving} onChange={e => change(e.target.checked)} aria-label="Available for new jobs" />
        </span>
      </label>
      <div className="navbar-note-area" role="status">
        {note && <span className={`navbar-note is-${note.type}`}>{note.text}</span>}
      </div>
    </>
  );
}
