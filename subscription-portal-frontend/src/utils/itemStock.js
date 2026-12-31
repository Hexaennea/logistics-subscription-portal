// Stock rules for the invoice item pickers. The server checks the same thing when the invoice is saved.

const deviceKey = (device) => String(device.device_id || device.id);

// Units each device needs: Map(device id -> quantity). A kit needs its parts, times the number of kits.
export const unitsNeeded = (lines) => {
  const units = new Map();
  const add = (id, quantity) => id && units.set(String(id), (units.get(String(id)) || 0) + quantity);
  (lines || []).forEach(line => {
    const quantity = Number(line.quantity) || 0;
    const parts = line.kitComponents || line.kit_parts;
    if (parts?.length) parts.forEach(part => add(part.device_id, quantity * (Number(part.quantity) || 1)));
    else add(line.device_id, quantity);
  });
  return units;
};

// Catalog devices with the units left after the other lines of this invoice; in stock first, then by name
export const withStockLeft = (devices, otherLines) => {
  const used = unitsNeeded(otherLines);
  return (devices || [])
    .map(device => ({ ...device, stock_left: Math.max(0, Number(device.stock_count || 0) - (used.get(deviceKey(device)) || 0)) }))
    .sort((a, b) => (b.stock_left > 0) - (a.stock_left > 0) || String(a.name).trim().localeCompare(String(b.name).trim()));
};

// Message when `line` can't be added next to `otherLines`, else null. Devices in `skip` are left to the server.
export const stockProblem = (devices, otherLines, line, skip = new Set()) => {
  const used = unitsNeeded(otherLines);
  for (const [id, quantity] of unitsNeeded([line])) {
    const device = (devices || []).find(d => deviceKey(d) === id);
    if (!device || skip.has(id)) continue;
    const already = used.get(id) || 0;
    const stock = Number(device.stock_count || 0);
    if (quantity + already > stock) {
      return `Not enough stock: ${String(device.name).trim()} has ${stock} in stock${already ? `, and ${already} already on this invoice` : ''}. You asked for ${quantity}.`;
    }
  }
  return null;
};
