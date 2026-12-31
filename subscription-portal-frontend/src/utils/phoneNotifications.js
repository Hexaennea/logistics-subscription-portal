import axios from 'axios';
import { API_URL } from '../config';

// Notifications on the technician's phone while the app is closed (web push)
const STORAGE_KEY = 'technician_push';
const CONNECT_TIMEOUT_MS = 20000; // on a bad network the browser itself keeps waiting
const config = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });

const isIPhone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isSupported = () => window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isWanted = () => localStorage.getItem(STORAGE_KEY) === 'on';

async function currentDevice() {
  const registration = await navigator.serviceWorker.getRegistration();
  return registration ? registration.pushManager.getSubscription() : null;
}

const toBytes = (key) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const sameKey = (device, key) => {
  const used = new Uint8Array(device.options.applicationServerKey || []);
  return used.length === key.length && used.every((byte, i) => byte === key[i]);
};

const getServerKey = async () => (await axios.get(`${API_URL}/notifications/push/key`, config())).data.key;

function inTime(work) {
  let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('The phone did not answer in time')), CONNECT_TIMEOUT_MS); });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

async function connect(serverKey) {
  await navigator.serviceWorker.register('/sw.js');
  const registration = await navigator.serviceWorker.ready;
  const key = toBytes(serverKey);
  let device = await registration.pushManager.getSubscription();
  if (device && !sameKey(device, key)) { // the server got new keys
    await device.unsubscribe();
    device = null;
  }
  device ??= await inTime(registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
  await axios.post(`${API_URL}/notifications/push/devices`, device.toJSON(), config());
}

/** 'on' | 'off' | 'blocked' | 'unsupported' | 'add-to-home' (iPhone) | 'not-ready' (server) */
export async function pushState() {
  if (!isSupported()) return isIPhone() ? 'add-to-home' : 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  if (!await getServerKey()) return 'not-ready';
  return isWanted() && Notification.permission === 'granted' && await currentDevice() ? 'on' : 'off';
}

/** Whether this phone rings by itself while the app is in the background */
export const isPushOn = () => isWanted() && isSupported() && Notification.permission === 'granted';

/** Call it from a tap: the phone asks the technician for permission. */
export async function turnOnPush() {
  const permission = await Notification.requestPermission();
  if (permission === 'denied') return 'blocked';
  if (permission !== 'granted') return 'off';
  const key = await getServerKey();
  if (!key) return 'not-ready';
  await connect(key);
  localStorage.setItem(STORAGE_KEY, 'on');
  return 'on';
}

/** When the app opens: the phone may have a new address, or another technician signed in on it. */
export async function refreshPush() {
  if (!isPushOn()) return;
  try {
    const key = await getServerKey();
    if (key) await connect(key);
  } catch (err) {
    console.warn('Phone notifications not refreshed:', err.message);
  }
}

/** Before signing out: the next person on this phone must not get these jobs. */
export async function forgetPhone() {
  const device = isSupported() ? await currentDevice() : null;
  if (!device) return;
  await device.unsubscribe(); // enough by itself: the server drops a phone that no longer answers
  await axios.post(`${API_URL}/notifications/push/devices/remove`, { endpoint: device.endpoint }, config())
    .catch(err => console.warn('Phone not removed on the server:', err.message));
}

export async function turnOffPush() {
  await forgetPhone();
  localStorage.setItem(STORAGE_KEY, 'off');
  return 'off';
}
