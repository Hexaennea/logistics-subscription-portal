// What a vehicle's GPS device last reported, and the checks a technician's step needs to pass.
// With GPS_API_URL in .env it is read from the live GPS API; without it, from the
// truck_live_location_fuel table (LIVE_DATA_DB names another database on the same server).
// GPS_SIMULATOR=on in .env uses made-up readings instead, for testing (gpsSimulator.js).

const simulator = require('./gpsSimulator');

const API_URL = (process.env.GPS_API_URL || '').trim().replace(/\/+$/, '');
const LIVE_DB = /^\w+$/.test(process.env.LIVE_DATA_DB || '') ? `\`${process.env.LIVE_DATA_DB}\`.` : '';
const TIMEOUT_MS = 10000;
const NEAR_METRES = 300;

const numberOrNull = (value) => (value === null || value === undefined || value === '' || Number.isNaN(Number(value)) ? null : Number(value));

/** A record as the checklist uses it. `Last Updated` is India time wrongly marked with "Z". */
function toLiveData(record, now = Date.now()) {
    const stamp = record['Last Updated'] instanceof Date ? record['Last Updated'].toISOString() : String(record['Last Updated'] || '');
    const updated = Date.parse(stamp.trim().replace(/Z$/i, '+05:30'));
    const latitude = numberOrNull(record.Latitude);
    const longitude = numberOrNull(record.Longitude);
    const fixed = Boolean(latitude && longitude); // a device without a fix sends 0, 0
    const ignition = numberOrNull(record['Ignition Status']);
    let relayAction = record.relay_action;
    if (typeof relayAction === 'string') {
        try { relayAction = JSON.parse(relayAction); } catch { relayAction = null; }
    }
    return {
        imei: record['Device ID'] || null,
        ignition: ignition === 1 ? true : ignition === 0 ? false : null,
        external_power: String(record.battery_type || '').trim().toLowerCase() === 'external',
        gps_signal: record.gps_signal || null,
        vehicle_status: record['Vehicle Status'] || null,
        speed: numberOrNull(record['Vehicle Speed']),
        place: record.Place || null,
        latitude: fixed ? latitude : null,
        longitude: fixed ? longitude : null,
        relay_status: record.relay_status ? String(record.relay_status).toLowerCase() : null,
        relay_command: relayAction?.action || null,
        fuel_sensor: numberOrNull(record.fuel_sensor_error) ? 'Error' : numberOrNull(record.fuel_sensor_value) === null ? 'Not paired' : 'Connected',
        age_seconds: Number.isNaN(updated) ? null : Math.round((now - updated) / 1000)
    };
}

/** The live data of the job's vehicle, or null when there is no record. Throws when it can't be read. */
async function getLiveData(db, job) {
    if (simulator.isOn()) {
        const simulated = await simulator.read(db, job.id);
        return { ...toLiveData(simulated.record), simulator: simulated.simulator };
    }
    const truckNumber = job.truck_number;
    if (!truckNumber) return null;
    if (API_URL) {
        // No login token or cookie is sent: this is another server
        const response = await fetch(`${API_URL}/api/trucks/live-location-fuel/${encodeURIComponent(truckNumber)}`, {
            headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS)
        });
        if (!response.ok) throw new Error(`Live GPS API answered ${response.status}`);
        const { data } = await response.json();
        if (!Array.isArray(data)) throw new Error('Live GPS API sent an unexpected answer');
        return data[0] ? toLiveData(data[0]) : null;
    }
    const [[row]] = await db.query(
        `SELECT * FROM ${LIVE_DB}truck_live_location_fuel WHERE \`Reg No\` = ? ORDER BY \`Last Updated\` DESC LIMIT 1`, [truckNumber]);
    return row ? toLiveData(row) : null;
}

/** By how long ago the device last sent data; a time clearly in the future can't be trusted. */
function deviceStatus(live) {
    if (!live || live.age_seconds === null || live.age_seconds <= -300) return 'Unable to verify';
    const minutes = live.age_seconds / 60;
    return minutes < 10 ? 'Active' : minutes < 30 ? 'No signal' : minutes < 1440 ? 'Offline' : 'Inactive';
}

// Metres between two points (haversine)
function distanceMetres(lat1, lon1, lat2, lon2) {
    const rad = (deg) => (deg * Math.PI) / 180;
    const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
    return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// What each live step needs; the technician's screen shows the same checks (ChecklistStep.jsx)
const CHECKS = {
    CONNECTIVITY: (live) => [
        [deviceStatus(live) === 'Active', `the device status is ${deviceStatus(live)}, not Active`],
        [live?.external_power === true, 'the device is not on external power'],
        [String(live?.gps_signal || '').trim().toLowerCase() === 'good', 'the GPS signal is not Good']
    ],
    POWER_CHECK_ONE: (live) => [[live?.ignition === true, 'the device does not report ignition ON']],
    POWER_CHECK_TWO: (live) => [[live?.ignition === false, 'the device does not report ignition OFF']],
    LOCATION: (live, phone) => {
        if (!phone) return [[false, "your phone's location is needed"]];
        if (!live || live.latitude === null) return [[false, 'the device has no GPS fix yet']];
        const metres = distanceMetres(live.latitude, live.longitude, phone.latitude, phone.longitude);
        return [[metres <= Math.max(NEAR_METRES, phone.accuracy), `the device is ${metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`} from your phone`]];
    }
};
const isLiveStep = (key) => Object.hasOwn(CHECKS, key);
/** Why a live step doesn't pass; empty when it does. */
const failedChecks = (key, live, phone) => CHECKS[key](live, phone).filter(([passed]) => !passed).map(([, reason]) => reason);

module.exports = { getLiveData, toLiveData, deviceStatus, distanceMetres, isLiveStep, failedChecks };
