import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BellRing, ChevronRight, X } from 'lucide-react';
import { playJobSound, unlockSound } from '../utils/jobSound';
import { isPushOn, refreshPush } from '../utils/phoneNotifications';

// Notifications that ring. The others, like "Job Approved", are only in the bell.
const RINGING = ['New Job', 'New Service Job', 'Job Sent Back', 'Job Cancelled', 'Job Given to Another Technician'];
const SHOW_MS = 15000;

/** Rings and shows a card when a technician gets job news. `notifications`: the bell's list, null until loaded. */
export default function JobAlerts({ notifications }) {
  const navigate = useNavigate();
  const [alert, setAlert] = useState(null);
  const known = useRef(null); // ids already there; null before the first list
  const wasHidden = useRef(false);

  useEffect(() => {
    refreshPush();
    const onHide = () => { if (document.hidden) wasHidden.current = true; };
    document.addEventListener('visibilitychange', onHide);
    document.addEventListener('click', unlockSound, true);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      document.removeEventListener('click', unlockSound, true);
    };
  }, []);

  // Messages of the service worker (public/sw.js)
  useEffect(() => {
    const onMessage = ({ data }) => {
      if (data?.type === 'job-alert') window.dispatchEvent(new Event('refresh-notifications'));
      if (data?.type === 'open-page') { setAlert(null); navigate(data.page); }
    };
    navigator.serviceWorker?.addEventListener('message', onMessage);
    navigator.serviceWorker?.startMessages();
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage);
  }, [navigate]);

  useEffect(() => {
    if (!notifications) return;
    const fresh = known.current ? notifications.filter(n => !n.is_read && !known.current.has(n.id) && RINGING.includes(n.title)) : [];
    known.current = new Set([...(known.current || []), ...notifications.map(n => n.id)]);
    // With phone notifications on, the phone itself rings while the app is in the background
    const alreadyRang = (document.hidden || wasHidden.current) && isPushOn();
    wasHidden.current = document.hidden;
    if (fresh.length === 0) return;
    window.dispatchEvent(new Event('jobs-changed'));
    if (alreadyRang) return;
    setAlert({ ...fresh[0], more: fresh.length - 1 });
    playJobSound();
  }, [notifications]);

  useEffect(() => {
    if (!alert) return undefined;
    let timer;
    // The time counts from when the technician can see the card
    const start = () => { if (!document.hidden) timer ??= setTimeout(() => setAlert(null), SHOW_MS); };
    start();
    document.addEventListener('visibilitychange', start);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', start); };
  }, [alert]);

  const open = () => {
    setAlert(null);
    navigate(alert.link?.startsWith('/') ? alert.link : '/my-tickets');
  };

  return (
    <div className="job-alert-area" role="alert">
      {alert && (
        <div className="job-alert" key={alert.id}>
          <button type="button" className="job-alert-open" onClick={open}>
            <span className="tech-round"><BellRing size={20} /></span>
            <span className="tech-min">
              <strong>{alert.title}{alert.more > 0 && ` +${alert.more} more`}</strong>
              <small>{alert.message}</small>
            </span>
            <ChevronRight size={18} />
          </button>
          <button type="button" className="job-alert-close" onClick={() => setAlert(null)} aria-label="Close"><X size={18} /></button>
        </div>
      )}
    </div>
  );
}
