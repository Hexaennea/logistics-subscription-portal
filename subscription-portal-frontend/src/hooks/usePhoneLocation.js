import { useCallback, useEffect, useState } from 'react';

const START = { status: 'locating', latitude: null, longitude: null, accuracy: null };

/**
 * Where the phone is, followed while the page is open; `retry` starts again.
 * status: locating, found, denied, unavailable, or insecure (browsers share it only on https / localhost).
 */
export default function usePhoneLocation() {
  const [location, setLocation] = useState(START);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!window.isSecureContext || !navigator.geolocation) {
      setLocation({ ...START, status: window.isSecureContext ? 'unavailable' : 'insecure' });
      return;
    }
    let cancelled = false;
    let found = false;
    let askedNetwork = false;

    const onFound = ({ coords }) => {
      if (cancelled) return;
      found = true;
      setLocation({ status: 'found', latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy });
    };
    const fail = (error) => {
      if (cancelled) return;
      if (error.code === error.PERMISSION_DENIED) setLocation({ ...START, status: 'denied' });
      else if (!found) setLocation({ ...START, status: 'unavailable' }); // a missed update keeps the last location
    };
    const watchId = navigator.geolocation.watchPosition(onFound, (error) => {
      if (error.code === error.PERMISSION_DENIED) return fail(error);
      if (cancelled || found || askedNetwork) return;
      askedNetwork = true; // no satellite fix, e.g. indoors: use the quicker network location
      navigator.geolocation.getCurrentPosition(p => !found && onFound(p), fail, { enableHighAccuracy: false, timeout: 15000, maximumAge: 30000 });
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 });
    return () => {
      cancelled = true;
      navigator.geolocation.clearWatch(watchId);
    };
  }, [attempt]);

  const retry = useCallback(() => { setLocation(START); setAttempt(n => n + 1); }, []);
  return { ...location, retry };
}

// Distance in metres between two points (haversine)
export function distanceMetres(lat1, lon1, lat2, lon2) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
