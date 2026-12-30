import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { Phone } from 'lucide-react';
import { API_URL } from '../config';
import { SUPPORT_PHONE } from '../utils/support';

const REFRESH_MS = 60000; // a job just assigned can come from another admin

/**
 * The technician's "Call us": dials the admin who gave them their open jobs. With jobs from more than one
 * admin it asks which one; when no admin has a number saved it dials the company.
 */
export default function CallAdmin() {
  const [admins, setAdmins] = useState([]);
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const { data } = await axios.get(`${API_URL}/projects/my-admins`, {
          headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
        });
        if (active) setAdmins(Array.isArray(data) ? data : []);
      } catch (err) {
        console.error('Failed to load the admin numbers', err); // keeps the last ones, or the company number
      }
    };
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    return () => { active = false; clearInterval(timer); };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onClick = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const content = <><Phone size={16} /> <span>Call us</span></>;

  if (admins.length < 2 || !admins.some(a => a.mobile_number)) {
    const admin = admins.find(a => a.mobile_number);
    return <a className="navbar-call" href={`tel:${admin?.mobile_number || SUPPORT_PHONE}`} aria-label={admin ? `Call us: ${admin.name}` : 'Call us'}>{content}</a>;
  }

  return (
    <div className="navbar-call-wrap" ref={ref}>
      <button type="button" className="navbar-call" aria-label="Call us" aria-expanded={open} onClick={() => setOpen(v => !v)}>{content}</button>
      {open && (
        <div className="navbar-call-menu">
          <p>Who do you want to call?</p>
          {admins.map(a => {
            const text = <span><strong>{a.name}</strong><small>{a.mobile_number ? a.tickets.join(', ') : 'No number saved'}</small></span>;
            return a.mobile_number
              ? <a key={a.id} href={`tel:${a.mobile_number}`} onClick={() => setOpen(false)}><Phone size={16} /> {text}</a>
              : <div key={a.id}><Phone size={16} /> {text}</div>;
          })}
        </div>
      )}
    </div>
  );
}
