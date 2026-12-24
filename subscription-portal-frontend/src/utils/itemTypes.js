// Shared catalog item-type rules so Inventory and Invoices group items the same way.

// Catalog types that count as non-serialized accessories
export const ACCESSORY_TYPES = ['attachment', 'accessory', 'wire', 'cable', 'battery', 'relay', 'fuse', 'connector', 'mounting_kit', 'antenna'];

// Catalog types that count as devices
export const DEVICE_TYPES = ['tracker', 'camera', 'sensor', 'controller'];

// "Product Type" dropdown options (Create Project and the invoice item panel)
// subType = matchesItemType key, type = item type saved on the line
export const PRODUCT_TYPE_OPTIONS = [
  { subType: 'device', type: 'Device', label: 'Device / Tracker' },
  { subType: 'attachment', type: 'Attachment', label: 'Attachment / Accessory' },
  { subType: 'sim', type: 'SIM', label: 'SIM Card' }
];

// Does a catalog item (from the Item Master) belong to the chosen item type?
export const matchesItemType = (catalogItem, itemType) => {
  const type = (catalogItem.type || '').toLowerCase();
  if (itemType === 'device') return DEVICE_TYPES.includes(type);
  if (itemType === 'sim') return type.includes('sim');
  if (itemType === 'attachment') return ACCESSORY_TYPES.includes(type);
  if (itemType === 'other') return type === 'other';
  return true;
};

// Display names for catalog categories (devices.type). Kit split-ups show these instead of model names.
// Keep in step with services/itemCategories.js in the backend.
export const CATEGORY_LABELS = {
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

export const categoryLabel = (type) => {
  const key = String(type || '').trim().toLowerCase();
  if (!key) return 'Item';
  if (CATEGORY_LABELS[key]) return CATEGORY_LABELS[key];
  if (key.includes('sim')) return 'SIM';
  return key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
};
