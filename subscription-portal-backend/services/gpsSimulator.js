// TESTING ONLY: a made-up GPS reading for the devices on a job, so the technician's checklist can be
// tried without a live device. On with GPS_SIMULATOR=on in .env; without it the real data is read
// (services/liveGps.js). It never runs on the deployed server. Kept in memory: a restart resets it.

const HOUR = 3600 * 1000;
const INDIA_TIME = 330 * 60 * 1000; // "Last Updated" is India time marked with "Z"
const PLACE = { latitude: 13.0827, longitude: 80.2707, name: 'Chennai (simulated)' };

// Each switch: its two answers (on, off), how it starts, and the device types that have it
const SWITCHES = {
    active: { label: 'Device', on: 'Active', off: 'Offline', start: true },
    power: { label: 'External power', on: 'On', off: 'Off', start: true },
    signal: { label: 'GPS signal', on: 'Good', off: 'Poor', start: true },
    ignition: { label: 'Ignition', on: 'On', off: 'Off', start: false },
    near: { label: 'Device location', on: 'Near you', off: '5 km away', start: true },
    fuel: { label: 'Fuel sensor', on: 'Connected', off: 'Not paired', start: true, type: 'sensor' },
    relay: { label: 'Engine relay', on: 'Cut', off: 'Restored', start: false, type: 'controller' }
};
const chosen = new Map(); // project id -> the switches changed for it

const isOn = () => /^(on|true|1)$/i.test((process.env.GPS_SIMULATOR || '').trim())
    && process.env.NODE_ENV !== 'production' && !process.env.K_SERVICE; // K_SERVICE: Google Cloud sets it

/** The reading of the job's devices, as a row of truck_live_location_fuel, with the switches to change it. */
async function read(db, projectId) {
    const [devices] = await db.query(`
        SELECT pf.device_name, pf.imei, pf.mac_id, d.type FROM project_devices_to_fit pf LEFT JOIN devices d ON d.id = pf.device_model_id
        WHERE pf.project_id = ? ORDER BY pf.id`, [projectId]);
    const available = Object.entries(SWITCHES).filter(([, s]) => !s.type || devices.some(d => d.type === s.type));
    const state = { ...Object.fromEntries(available.map(([key, s]) => [key, s.start])), ...chosen.get(String(projectId)) };
    const located = devices.filter(d => d.type === 'tracker');
    const units = located.length > 0 ? located : devices.filter(d => d.type === 'sensor');

    return {
        record: {
            'Device ID': units.map(d => d.imei || d.mac_id).find(Boolean) || null,
            'Last Updated': new Date(Date.now() + INDIA_TIME - (state.active ? 0 : 2 * HOUR)).toISOString(),
            Latitude: PLACE.latitude + (state.near ? 0 : 0.045), // 0.045 degrees is about 5 km
            Longitude: PLACE.longitude,
            Place: PLACE.name,
            'Ignition Status': state.ignition ? 1 : 0,
            'Vehicle Status': state.ignition ? 'IDLE' : 'STOPPED',
            'Vehicle Speed': 0,
            battery_type: state.power ? 'external' : 'internal',
            gps_signal: state.signal ? 'Good' : 'Poor',
            relay_status: state.relay === undefined ? null : state.relay ? 'on' : 'off',
            fuel_sensor_value: state.fuel ? 50 : null
        },
        simulator: {
            devices: units.map(d => d.device_name),
            switches: available.map(([key, { label, on, off }]) => ({ key, label, on, off, value: state[key] })),
            phone: { latitude: PLACE.latitude, longitude: PLACE.longitude, accuracy: 10 } // stands in for the technician's phone
        }
    };
}

/** Changes one switch of a job; false when there is no such switch or value. */
function change(projectId, key, value) {
    if (!Object.hasOwn(SWITCHES, String(key)) || typeof value !== 'boolean') return false;
    chosen.set(String(projectId), { ...chosen.get(String(projectId)), [key]: value });
    return true;
}

module.exports = { isOn, read, change };
