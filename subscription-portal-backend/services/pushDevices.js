// Phone notifications (web push): they arrive while the technician's app is closed.
// The table is added by hand (sql/push_devices.sql) and the keys are in .env, so everything here
// also works without them: nothing is sent then.
const crypto = require('crypto');
const webpush = require('web-push');
const pool = require('../config/db');

const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
const MISSING_TABLE = 'ER_NO_SUCH_TABLE';
const SEND_OPTIONS = { TTL: 24 * 60 * 60, urgency: 'high', timeout: 5000 };
// The server only sends to the push services of the browsers, never to another address
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.apple\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];

const ready = setUp();
function setUp() {
    if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY || !VAPID_SUBJECT) return false;
    try {
        webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
        return true;
    } catch (err) {
        console.error('Phone notifications are off, check the VAPID values in .env:', err.message);
        return false;
    }
}

const deviceId = (endpoint) => crypto.createHash('sha256').update(endpoint).digest('hex');

function isPushDevice(device) {
    const { endpoint, keys } = device || {};
    if (![endpoint, keys?.p256dh, keys?.auth].every(v => typeof v === 'string' && v)) return false;
    if (endpoint.length > 2000 || keys.p256dh.length > 255 || keys.auth.length > 255 || !URL.canParse(endpoint)) return false;
    const url = new URL(endpoint);
    return url.protocol === 'https:' && !url.port && PUSH_HOSTS.some(host => host.test(url.hostname));
}

/** The key a phone needs to turn notifications on; null while the server isn't set up for them */
async function publicKey() {
    if (!ready) return null;
    try {
        await pool.query('SELECT id FROM `portal_push_devices` LIMIT 0');
        return VAPID_PUBLIC_KEY;
    } catch (err) {
        if (err.code !== MISSING_TABLE) throw err;
        return null;
    }
}

/** A phone belongs to the user who signed in on it last */
async function saveDevice(userId, { endpoint, keys }) {
    await pool.query(
        `INSERT INTO \`portal_push_devices\` (id, user_id, endpoint, p256dh, auth) VALUES (?, ?, ?, ?, ?) AS phone
         ON DUPLICATE KEY UPDATE user_id = phone.user_id, p256dh = phone.p256dh, auth = phone.auth`,
        [deviceId(endpoint), userId, endpoint, keys.p256dh, keys.auth]
    );
}

async function removeDevice(userId, endpoint) {
    await pool.query('DELETE FROM `portal_push_devices` WHERE id = ? AND user_id = ?', [deviceId(endpoint), userId]);
}

async function sendTo(device, payload) {
    try {
        await webpush.sendNotification({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, payload, SEND_OPTIONS);
    } catch (err) {
        // The phone turned notifications off or removed the app
        if ([404, 410].includes(err.statusCode)) await pool.query('DELETE FROM `portal_push_devices` WHERE id = ?', [device.id]);
        else console.error('Phone notification not sent:', err.statusCode || '', err.message);
    }
}

/** Sends to every phone of an active user. Never throws: the job is saved already. */
async function pushToUser(userId, { title, message, link }) {
    if (!ready || !userId) return;
    try {
        const [[user]] = await pool.query('SELECT id FROM `portal_users` WHERE id = ? AND is_active = 1', [userId]);
        if (!user) return;
        const [devices] = await pool.query('SELECT id, endpoint, p256dh, auth FROM `portal_push_devices` WHERE user_id = ?', [userId]);
        const payload = JSON.stringify({ title, message: message.slice(0, 500), link }); // a push has room for 4 KB
        await Promise.all(devices.map(device => sendTo(device, payload)));
    } catch (err) {
        if (err.code !== MISSING_TABLE) console.error('Phone notifications failed:', err.message);
    }
}

module.exports = { isPushDevice, publicKey, saveDevice, removeDevice, pushToUser };
