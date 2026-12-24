// Display names for catalog item categories (devices.type). Kit split-ups show these instead of model names.
// Keep in step with src/utils/itemTypes.js in the frontend.
const CATEGORY_LABELS = {
    tracker: 'GPS Tracker',
    camera: 'Camera',
    sensor: 'Sensor',
    controller: 'Controller',
    sim: 'SIM',
    relay: 'Relay',
    wire: 'Wire / Cable',
    cable: 'Wire / Cable',
    battery: 'Battery',
    fuse: 'Fuse',
    connector: 'Connector',
    mounting_kit: 'Mounting Kit',
    antenna: 'Antenna',
    attachment: 'Attachment',
    accessory: 'Accessory',
    other: 'Other'
};

const categoryLabel = (type) => {
    const key = String(type || '').trim().toLowerCase();
    if (!key) return 'Item';
    if (CATEGORY_LABELS[key]) return CATEGORY_LABELS[key];
    if (key.includes('sim')) return 'SIM';
    return key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
};

module.exports = { CATEGORY_LABELS, categoryLabel };
