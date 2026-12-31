import { useEffect, useState } from 'react';
import { BellRing, Volume2 } from 'lucide-react';
import { isSoundOn, playJobSound, setSoundOn, unlockSound } from '../../utils/jobSound';
import { pushState, turnOffPush, turnOnPush } from '../../utils/phoneNotifications';

const PUSH_TEXT = {
  loading: 'Checking this phone…',
  on: 'You get new jobs even when the app is closed',
  off: 'Turn on to get new jobs when the app is closed',
  blocked: 'Blocked on this phone. Allow notifications for this site in your browser settings, then open this page again.',
  unsupported: 'This browser cannot show them. Please use Chrome.',
  'add-to-home': 'On iPhone, tap Share, then "Add to Home Screen", and open the app from there.',
  'not-ready': 'Not set up on the server yet. Please tell your admin.',
  failed: 'Could not connect. Please try again.'
};
const CAN_CHANGE = ['on', 'off', 'failed'];

/** Technician settings: the sound of a new job and notifications while the app is closed. */
export default function NotificationSettings() {
  const [sound, setSound] = useState(isSoundOn);
  const [push, setPush] = useState('loading');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    pushState()
      .catch(err => { console.error('Failed to check phone notifications', err); return 'failed'; })
      .then(state => { if (active) setPush(state); });
    return () => { active = false; };
  }, []);

  const changeSound = (on) => {
    setSoundOn(on);
    setSound(on);
    if (!on) return;
    unlockSound();
    playJobSound(); // so they hear what it sounds like
  };

  const changePush = async (on) => {
    setSaving(true);
    try {
      setPush(await (on ? turnOnPush() : turnOffPush()));
    } catch (err) {
      console.error('Failed to change phone notifications', err);
      setPush('failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <label className="tech-card tech-setting form-switch">
        <Volume2 size={20} /> <span>Job sound<small>Rings when a new job comes while the app is open</small></span>
        <input type="checkbox" role="switch" className="form-check-input" checked={sound} onChange={e => changeSound(e.target.checked)} />
      </label>
      <label className="tech-card tech-setting form-switch">
        <BellRing size={20} /> <span>Phone notifications<small role="status">{saving ? 'Saving…' : PUSH_TEXT[push]}</small></span>
        <input type="checkbox" role="switch" className="form-check-input" checked={push === 'on'} disabled={saving || !CAN_CHANGE.includes(push)} onChange={e => changePush(e.target.checked)} />
      </label>
    </>
  );
}
