import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, getLiveData } from '../pages/technician/jobHelpers';

const REFRESH_MS = 30000;

export const agoText = (seconds) => {
  if (seconds === null || seconds === undefined) return 'unknown';
  const s = Math.max(0, Math.floor(seconds));
  const [n, unit] = s < 60 ? [s, 'second'] : s < 3600 ? [Math.floor(s / 60), 'minute'] : s < 86400 ? [Math.floor(s / 3600), 'hour'] : [Math.floor(s / 86400), 'day'];
  return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
};

// By how long ago the device last sent data; a time clearly in the future can't be trusted.
// The server uses the same rules (services/liveGps.js).
export const deviceStatus = (live) => {
  if (!live || live.age === null || live.age <= -300) return 'Unable to verify';
  const minutes = live.age / 60;
  return minutes < 10 ? 'Active' : minutes < 30 ? 'No signal' : minutes < 1440 ? 'Offline' : 'Inactive';
};

/**
 * What the job's GPS device last reported: read now, every 30 seconds, when the app comes back to the
 * front, and on reload(). `live` is null without a record, and after a failed request.
 */
export default function useLiveData(jobId) {
  const [state, setState] = useState({ live: null, at: 0, loading: true, fetching: true, error: '' });
  const [now, setNow] = useState(() => Date.now());
  const running = useRef(false); // never two requests at once

  const reload = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setState(prev => ({ ...prev, fetching: true }));
    try {
      const live = await getLiveData(jobId);
      setState({ live, at: Date.now(), loading: false, fetching: false, error: '' });
    } catch (err) {
      // The previous answer isn't used, so a check can't pass on it
      setState({ live: null, at: 0, loading: false, fetching: false, error: errorMessage(err, 'Could not load the device data') });
    } finally {
      running.current = false;
      setNow(Date.now());
    }
  }, [jobId]);

  useEffect(() => {
    const whenVisible = () => { if (!document.hidden) reload(); };
    reload();
    const timer = setInterval(whenVisible, REFRESH_MS);
    const clock = setInterval(() => setNow(Date.now()), 5000);
    document.addEventListener('visibilitychange', whenVisible);
    return () => {
      clearInterval(timer);
      clearInterval(clock);
      document.removeEventListener('visibilitychange', whenVisible);
    };
  }, [reload]);

  const { live, at } = state;
  const age = live && live.age_seconds !== null ? live.age_seconds + Math.max(0, now - at) / 1000 : null;
  return { ...state, live: live && { ...live, age }, reload };
}
