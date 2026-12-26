const { recordInventoryHistory } = require('../config/helpers');
const { isLiveStep, failedChecks } = require('./liveGps');

// The technician's step-by-step checklist, the same flow as App_Sub. The steps come from the types of
// the job's devices (GPS, GPS + fuel sensor, dashcam, relay) or from the job being a service job; only
// what was done is stored (sql/installation_checklist_steps.sql).

// Every photo / screenshot / file a job can ask for
const PHOTO_ITEMS = {
    DEVICE_IMEI: { label: 'Device IMEI photo', hint: 'The label on the device, with the IMEI clearly readable.' },
    POWER_IGNITION: { label: 'Power and ignition connection photo', hint: 'The power and ignition wires joined to the vehicle wiring.' },
    EARTHING: { label: 'Earthing connection photo', hint: 'The earth wire fixed firmly to the vehicle body.' },
    DEVICE_PLACEMENT: { label: 'Device placement photo', hint: 'Where the device is fitted, with the area around it visible.' },
    REFLECTOR: { label: 'Hexigo reflector photo (if applicable)', hint: 'The Hexigo reflector on the vehicle. Leave it out if none was fitted.', optional: true },
    VEHICLE_NUMBER_PLATE: { label: 'Vehicle photo with number plate', hint: 'The whole vehicle, with the number plate readable.' },

    FUEL_DEVICE_IMEI: { label: 'Fuel sensor device IMEI photo', hint: 'The label on the fuel sensor device, with the IMEI clearly readable.' },
    FUEL_DEVICE_POWER_IGNITION: { label: 'Fuel sensor device power and ignition photo', hint: "The fuel sensor device's power and ignition wires joined to the vehicle wiring." },
    FUEL_DEVICE_EARTHING: { label: 'Fuel sensor device earthing photo', hint: "The fuel sensor device's earth wire fixed firmly to the vehicle body." },
    FUEL_DEVICE_PLACEMENT: { label: 'Fuel sensor device placement photo', hint: 'Where the fuel sensor device is fitted, with the area around it visible.' },

    FUEL_CAN_NUMBER_PLATE: { label: '5 litre can with vehicle number plate', hint: 'The 5 litre calibration can next to the vehicle, number plate in view.' },
    FUEL_SENSOR_IMEI: { label: 'Fuel sensor IMEI photo', hint: 'The label on the fuel sensor, with the IMEI / serial readable.' },
    TANK_HOLE: { label: 'Tank hole photo', hint: 'The hole drilled in the tank, before the sensor goes in.' },
    TANK_HEIGHT: { label: 'Tank height photo', hint: 'A measuring tape against the tank, showing its height.' },
    SENSOR_CUT_LENGTH: { label: 'Sensor cut length photo', hint: 'The sensor probe next to a tape, showing the cut length.' },
    SENSOR_END_NO_GAP: { label: 'Sensor end photo – without gap', hint: 'The end of the sensor with no gap at the bottom.' },
    SENSOR_END_WITH_GAP: { label: 'Sensor end photo – with gap', hint: 'The end of the sensor with the required gap left.' },
    CALIBRATION_EMPTY: { label: 'Empty calibration screenshot', kind: 'screenshot', group: 'Sensor calibration screenshots', hint: 'The calibration app reading with the tank empty.' },
    CALIBRATION_FULL: { label: 'Full calibration screenshot', kind: 'screenshot', group: 'Sensor calibration screenshots', hint: 'The calibration app reading with the tank full.' },
    SENSOR_INSTALLED_TANK: { label: 'Sensor installed with tank photo', hint: 'The sensor fitted in the tank, sealed, with the tank visible.' },
    CALIBRATION_FUEL_VALUE: { label: 'Calibration fuel value screenshot', kind: 'screenshot', hint: 'The fuel value shown after calibration.' },
    FILTRATION: { label: 'Filtration screenshot', kind: 'screenshot', hint: 'The filtration settings saved on the sensor.' },
    FUEL_SCREENSHOT: { label: 'Fuel screenshot', kind: 'screenshot', hint: 'The live fuel level reported by the sensor.' },
    CALIBRATION_CSV: { label: 'Calibration CSV file', kind: 'csv', hint: 'The calibration table exported from the calibration app (.csv).' },
    SENSOR_PACKING: { label: 'Sensor packing photo', hint: 'The sensor box and packing, with its label visible.' },
    VEHICLE_PHOTO: { label: 'Vehicle photo', hint: 'The whole vehicle after the installation.' }
};

const INSTALL_PHOTOS = ['DEVICE_IMEI', 'POWER_IGNITION', 'EARTHING', 'DEVICE_PLACEMENT', 'REFLECTOR', 'VEHICLE_NUMBER_PLATE'];
const VEHICLE_PHOTOS = ['REFLECTOR', 'VEHICLE_NUMBER_PLATE']; // of the vehicle, so asked once per job
const FUEL_DEVICE_PHOTOS = ['FUEL_DEVICE_IMEI', 'FUEL_DEVICE_POWER_IGNITION', 'FUEL_DEVICE_EARTHING', 'FUEL_DEVICE_PLACEMENT'];
const FUEL_SENSOR_PHOTOS = ['FUEL_CAN_NUMBER_PLATE', 'FUEL_SENSOR_IMEI', 'TANK_HOLE', 'TANK_HEIGHT', 'SENSOR_CUT_LENGTH', 'SENSOR_END_NO_GAP',
    'SENSOR_END_WITH_GAP', 'CALIBRATION_EMPTY', 'CALIBRATION_FULL', 'SENSOR_INSTALLED_TANK', 'CALIBRATION_FUEL_VALUE', 'FILTRATION',
    'FUEL_SCREENSHOT', 'CALIBRATION_CSV', 'SENSOR_PACKING', 'VEHICLE_PHOTO'];
const OTHER_PHOTOS = ['POWER_IGNITION', 'DEVICE_PLACEMENT', 'VEHICLE_NUMBER_PLATE']; // a relay or accessory on its own

const TITLES = { GPS: 'GPS installation', FUEL_SENSOR: 'Fuel sensor installation', DASHCAM: 'Dashcam installation', OTHER: 'Installation', SERVICE: 'Service' };

const VEHICLE_NOTES = /^(Truck|Trailer|Tipper|Tanker|Bus|LCV \/ pickup|Car|Other) · (12|24|48)V$/;
const RELAY_SKIPPED = 'Skipped: no relay fitted';
const IDENTIFIER = /^[A-Z0-9/-]{4,40}$/;
const CLOSED = "('Approved', 'Completed', 'Cancelled')"; // a device on any other job is taken

// An error whose message is shown to the technician
function problem(status, message) {
    return Object.assign(new Error(message), { status, isUserError: true });
}

/** The job's checklist: which flow it follows and its steps in order. No steps = no known devices. */
function defineChecklist(devices, isService) {
    const step = (key, title, extra = {}) => ({ key, device_id: '', device_name: null, title, photos: [], needs_device: null, needs_notes: false, ...extra });

    if (isService) {
        return {
            workflow: 'SERVICE',
            steps: [
                step('INSPECT', 'Inspect the issue', { needs_notes: true }),
                step('FIX', 'Fix the issue', { needs_notes: true, needs_device: 'optional' }),
                step('VEHICLE', 'Final vehicle check', { photos: [{ slot: 'VEHICLE_NUMBER_PLATE', device_id: '', section: null }] })
            ]
        };
    }

    const ofType = (type) => devices.filter(d => d.device_type === type);
    const trackers = ofType('tracker');
    const sensors = ofType('sensor');
    const cameras = ofType('camera');
    const relays = ofType('controller');
    const others = devices.filter(d => !['tracker', 'sensor', 'camera', 'sim'].includes(d.device_type));
    const steps = [];
    const onDevice = (list, device) => ({ device_id: device.id, device_name: list.length > 1 ? device.device_name : null });

    // The IMEI entered is the GPS device's; a fuel sensor added to a vehicle is entered itself
    const located = trackers.length > 0 ? trackers : sensors;
    if (located.length > 0) {
        steps.push(step('VEHICLE_TYPE', 'Select vehicle type', { needs_notes: true }));
        located.forEach(d => steps.push(step('DEVICE_IMEI', 'Enter IMEI number', { ...onDevice(located, d), needs_device: 'required' })));
        steps.push(
            step('CONNECTIVITY', 'Connectivity check'),
            step('POWER_CHECK_ONE', 'Power check 1'),
            step('POWER_CHECK_TWO', 'Power check 2'),
            step('LOCATION', 'Location check')
        );
    }
    cameras.forEach(d => steps.push(step('DEVICE_SCAN', 'Scan the dashcam', { ...onDevice(cameras, d), needs_device: 'required' })));
    if (located.length > 0 || relays.length > 0) steps.push(step('RELAY', 'Relay check', { relay_expected: relays.length > 0 }));

    // Every photo at the end, in one section per device
    const sections = [];
    const addSections = (list, title, slots) => list.forEach(d => sections.push({ title: list.length > 1 ? `${title}: ${d.device_name}` : title, device_id: d.id, slots }));
    addSections(trackers, 'GPS device installation', INSTALL_PHOTOS);
    sensors.forEach(d => {
        addSections([d], 'Fuel sensor device installation', FUEL_DEVICE_PHOTOS);
        addSections([d], 'Fuel sensor installation', FUEL_SENSOR_PHOTOS);
    });
    addSections(cameras, 'Dashcam installation', INSTALL_PHOTOS);
    if (sections.length === 0) addSections(others, 'Installation', OTHER_PHOTOS);

    let vehicleAsked = false;
    const photos = sections.flatMap(section => {
        const slots = vehicleAsked ? section.slots.filter(slot => !VEHICLE_PHOTOS.includes(slot)) : section.slots;
        vehicleAsked = vehicleAsked || slots.includes('VEHICLE_NUMBER_PLATE');
        return slots.map(slot => ({ slot, device_id: section.device_id, section: sections.length > 1 ? section.title : null }));
    });
    if (photos.length > 0) steps.push(step('INSTALL_PHOTOS', 'Installation photos', { photos }));

    const workflow = sensors.length ? 'FUEL_SENSOR' : trackers.length ? 'GPS' : cameras.length ? 'DASHCAM' : 'OTHER';
    return { workflow, steps };
}

const photoKey = (slot, deviceId) => `${slot}|${deviceId}`;

/**
 * The job's checklist with what was done, or null when the job doesn't use it: the tables are not
 * created yet, the job has no known devices, or its work was started with the earlier checklist.
 */
async function getJobChecklist(db, projectId) {
    let stepRows, photoRows;
    try {
        [stepRows] = await db.query('SELECT * FROM installation_steps WHERE project_id = ?', [projectId]);
        [photoRows] = await db.query('SELECT * FROM installation_step_photos WHERE project_id = ?', [projectId]);
    } catch (err) {
        if (err.code === 'ER_NO_SUCH_TABLE') return null;
        throw err;
    }

    const [[project]] = await db.query('SELECT status FROM installation_projects WHERE id = ?', [projectId]);
    if (!project) return null;
    const [devices] = await db.query(`
        SELECT pf.id, pf.device_name, pf.status, d.type AS device_type
        FROM project_devices_to_fit pf LEFT JOIN devices d ON d.id = pf.device_model_id
        WHERE pf.project_id = ? ORDER BY pf.id`, [projectId]);
    const [lines] = await db.query('SELECT item_name, completed FROM installation_checklist WHERE project_id = ?', [projectId]);
    const isService = lines.some(l => (l.item_name || '').startsWith('Service: '));

    if (stepRows.length === 0 && photoRows.length === 0) {
        if (!['Assigned', 'Accepted', 'In Progress'].includes(project.status)) return null;
        const [[old]] = await db.query(`
            SELECT (SELECT COUNT(*) FROM installation_files WHERE project_id = ?)
                 + (SELECT COUNT(*) FROM project_device_flow_progress fp JOIN project_devices_to_fit pf ON pf.id = fp.project_device_id
                    WHERE pf.project_id = ? AND fp.completed = 1) AS done`, [projectId, projectId]);
        if (Number(old.done) > 0 || devices.some(d => d.status === 'Completed') || lines.some(l => Number(l.completed) === 1)) return null;
    }

    const { workflow, steps } = defineChecklist(devices, isService);
    if (steps.length === 0) return null;

    const saved = new Map(stepRows.map(row => [photoKey(row.step_key, row.device_id), row]));
    const uploaded = new Map(photoRows.map(row => [photoKey(row.slot, row.device_id), row]));
    const approved = ['Approved', 'Completed'].includes(project.status);
    let open = true; // every step before this one is done
    const result = [];
    for (const definition of steps) {
        const row = saved.get(photoKey(definition.key, definition.device_id));
        const done = open && row?.status === 'COMPLETED';
        result.push({
            ...definition,
            status: done ? 'COMPLETED' : open ? 'AVAILABLE' : 'LOCKED',
            notes: row?.notes || null,
            device_identifier: row?.device_identifier || null,
            completed_at: done ? row.completed_at : null,
            photos: definition.photos.map((item) => {
                const photo = uploaded.get(photoKey(item.slot, item.device_id));
                const { label, hint, kind = 'photo', group = null, optional = false } = PHOTO_ITEMS[item.slot];
                return {
                    ...item, label, hint, kind, group, optional,
                    status: !photo ? 'PENDING' : approved ? 'APPROVED' : Number(photo.is_rework) ? 'REWORK' : 'UPLOADED',
                    uploaded: Boolean(photo),
                    // Loaded with the user's login (GET /projects/:id/step-photos/:slot); never a public link
                    url: photo ? `/projects/${projectId}/step-photos/${item.slot}?device_id=${encodeURIComponent(item.device_id)}` : null,
                    mime: photo?.mime || null,
                    size_bytes: photo ? Number(photo.size_bytes) : null,
                    uploaded_at: photo?.uploaded_at || null
                };
            })
        });
        open = done;
    }
    return { workflow, title: TITLES[workflow], service_lines: isService ? lines.map(l => l.item_name.replace(/^Service: /, '')) : [], steps: result };
}

/** Locks the job and checks that this technician may work on its checklist now. */
async function lockForWork(conn, projectId, user) {
    const [[project]] = await conn.query('SELECT * FROM installation_projects WHERE id = ? AND is_archived = 0 FOR UPDATE', [projectId]);
    if (!project) throw problem(404, 'Job not found');
    if (String(project.technician_id) !== String(user.id)) throw problem(403, 'This job is given to another technician');
    if (project.status !== 'In Progress') throw problem(409, project.status === 'Changes Requested' ? 'Start the rework first' : 'This job is not in progress, so it can\'t be changed');
    const checklist = await getJobChecklist(conn, projectId);
    if (!checklist) throw problem(409, 'This job uses the earlier checklist. Refresh the page.');
    return { project, checklist };
}

const unitNumber = (unit) => unit.imei_number || unit.mac_id;
const sameUnit = (unit, identifier) => [unit.imei_number, unit.mac_id].some(v => v && String(v).replace(/\s+/g, '').toUpperCase() === identifier);

const recordUnit = (conn, unitId, user, status, remarks, replacedBy = null) => recordInventoryHistory(conn, {
    inventory_id: unitId, created_by: user.email || user.id, status, remarks, replaced_inventory_id: replacedBy
});

/** Refuses a unit that is on another job that is still open. */
async function refuseIfTaken(conn, projectId, unit, identifier) {
    const [[other]] = await conn.query(`
        SELECT p.assignment_id FROM installation_projects p
        WHERE p.id <> ? AND p.is_archived = 0 AND p.status NOT IN ${CLOSED}
          AND (EXISTS (SELECT 1 FROM project_devices_to_fit pf WHERE pf.project_id = p.id AND pf.inventory_id = ?)
            OR EXISTS (SELECT 1 FROM installation_steps st WHERE st.project_id = p.id AND st.step_key = 'FIX' AND st.device_identifier = ?))
        LIMIT 1`, [projectId, unit.id, identifier]);
    if (other) throw problem(409, `Device ${identifier} is already on another open job${other.assignment_id ? ` (${other.assignment_id})` : ''}`);
}

/** A unit that can be fitted now: in stock, and not another customer's own device. */
function refuseIfNotInStock(unit, project, identifier) {
    if (!['In Stock', 'Refurbished'].includes(unit.status)) throw problem(409, `Device ${identifier} can't be used: it is not in stock (${unit.status})`);
    if (unit.ownership_type === 'Customer Own Device' && unit.customer_id && String(unit.customer_id) !== String(project.customer_id)) {
        throw problem(409, `Device ${identifier} belongs to another customer`);
    }
}

const findUnits = async (conn, identifier) => (await conn.query(
    "SELECT * FROM device_inventory WHERE REPLACE(imei_number, ' ', '') = ? OR REPLACE(mac_id, ' ', '') = ? FOR UPDATE", [identifier, identifier]))[0];

/** The units sold on the job's invoice for a device model, without those on another job. */
const soldUnits = async (conn, project, device) => (await conn.query(`
    SELECT di.* FROM device_purchase dp
    JOIN portal_invoices pi ON pi.id = dp.portal_invoice_id
    JOIN device_inventory di ON di.id = dp.inventory_id
    WHERE (pi.id = ? OR pi.invoice_number = ?) AND dp.device_id = ?
      AND NOT EXISTS (SELECT 1 FROM project_devices_to_fit o JOIN installation_projects op ON op.id = o.project_id
                      WHERE o.inventory_id = di.id AND o.id <> ? AND op.is_archived = 0 AND op.status <> 'Cancelled')
    ORDER BY dp.id`, [project.portal_invoice_id, project.assignment_id, device.device_model_id, device.id]))[0];

/** The devices already attached to the job for this step: the technician's "Pick from my inventory" list. */
async function deviceOptions(conn, projectId, projectDeviceId) {
    const [[project]] = await conn.query('SELECT * FROM installation_projects WHERE id = ?', [projectId]);
    const [[device]] = await conn.query('SELECT * FROM project_devices_to_fit WHERE id = ? AND project_id = ?', [projectDeviceId, projectId]);
    if (!project || !device) throw problem(404, 'This device is no longer on the job');
    const [given] = device.inventory_id ? await conn.query('SELECT * FROM device_inventory WHERE id = ?', [device.inventory_id]) : [[]];
    const units = [...given, ...(await soldUnits(conn, project, device)).filter(u => u.id !== device.inventory_id)];
    return units.filter(unitNumber).map(u => ({ id: u.id, identifier: unitNumber(u), device_name: device.device_name, sim_number: u.sim_number || device.sim_number || null }));
}

/**
 * Links the device being fitted, by the IMEI / serial on its label, to the job's device. The device
 * attached when the job was raised can be changed for another one of the same model in stock.
 */
async function linkDevice(conn, project, projectDeviceId, identifier, user) {
    const [[device]] = await conn.query('SELECT * FROM project_devices_to_fit WHERE id = ? AND project_id = ? FOR UPDATE', [projectDeviceId, project.id]);
    if (!device) throw problem(404, 'This device is no longer on the job');

    const [given] = device.inventory_id ? await conn.query('SELECT * FROM device_inventory WHERE id = ?', [device.inventory_id]) : [[]];
    const attached = given.length > 0 ? given : await soldUnits(conn, project, device);
    let unit = attached.find(u => sameUnit(u, identifier));
    let replaces = null; // the attached unit this one is fitted instead of

    if (!unit) {
        const found = await findUnits(conn, identifier);
        const blank = attached.find(u => !unitNumber(u));
        if (found.length === 0 && blank) {
            // The job's own unit was added to the inventory without its number: this is its number
            await conn.query('UPDATE device_inventory SET imei_number = ? WHERE id = ?', [identifier, blank.id]);
            unit = { ...blank, imei_number: identifier };
        } else {
            if (found.length === 0) throw problem(404, `No device with IMEI / serial ${identifier} in the inventory. Check the number, or ask your coordinator to add it.`);
            const ofModel = found.filter(u => String(u.device_id) === String(device.device_model_id));
            if (ofModel.length === 0) throw problem(400, `This device is another type. The job needs ${device.device_name}.`);
            unit = ofModel.find(u => ['In Stock', 'Refurbished'].includes(u.status)) || ofModel[0];
            replaces = attached[0] || null;
        }
    }
    await refuseIfTaken(conn, project.id, unit, identifier);
    if (!attached.some(u => u.id === unit.id)) refuseIfNotInStock(unit, project, identifier);

    if (replaces) {
        // The invoice line follows the unit really fitted; the other one goes back to stock
        await conn.query('UPDATE device_purchase SET inventory_id = ? WHERE inventory_id = ? AND portal_invoice_id = ?', [unit.id, replaces.id, project.portal_invoice_id]);
        if (replaces.status === 'Assigned') {
            await conn.query("UPDATE device_inventory SET status = 'In Stock' WHERE id = ?", [replaces.id]);
            await recordUnit(conn, replaces.id, user, 'In Stock', `Not fitted: the technician fitted ${identifier} instead`);
        }
    }

    // The job's SIM: this device's own, or the only SIM line of a job with one device
    const [others] = await conn.query(`
        SELECT pf.sim_number, d.type FROM project_devices_to_fit pf LEFT JOIN devices d ON d.id = pf.device_model_id
        WHERE pf.project_id = ? AND pf.id <> ?`, [project.id, device.id]);
    const simLines = others.filter(o => o.type === 'sim' && o.sim_number);
    const sim = device.sim_number || (simLines.length === 1 && others.every(o => ['sim', 'controller'].includes(o.type)) ? simLines[0].sim_number : null);

    await conn.query('UPDATE project_devices_to_fit SET inventory_id = ?, imei = ?, mac_id = ? WHERE id = ?',
        [unit.id, unit.imei_number || identifier, unit.mac_id || null, device.id]);
    if (sim) await conn.query('UPDATE device_inventory SET sim_number = ? WHERE id = ?', [sim, unit.id]);
    if (unit.status !== 'Assigned') {
        await conn.query("UPDATE device_inventory SET status = 'Assigned' WHERE id = ?", [unit.id]);
        await recordUnit(conn, unit.id, user, 'Assigned', `Assigned in installation project (${project.id})`);
    }
}

/** The devices of a model fitted on the service job's vehicle now. */
const fittedOnVehicle = async (conn, project, modelId) => (await conn.query(`
    SELECT dp.id, dp.inventory_id, dp.device_id, dp.customer_id, d.name AS device_name FROM device_purchase dp JOIN devices d ON d.id = dp.device_id
    WHERE dp.truck_id = ? AND dp.device_id = ? AND (dp.is_active IS NULL OR dp.is_active = 1)`, [project.truck_id, modelId]))[0];

/** A replacement noted on a service job: it must be free, and of a type the vehicle has. */
async function checkReplacement(conn, project, identifier) {
    const found = await findUnits(conn, identifier);
    if (found.length === 0) throw problem(404, `No device with IMEI / serial ${identifier} in the inventory. Check the number, or ask your coordinator to add it.`);
    const unit = found.find(u => ['In Stock', 'Refurbished'].includes(u.status)) || found[0];
    refuseIfNotInStock(unit, project, identifier);
    await refuseIfTaken(conn, project.id, unit, identifier);
    const fitted = project.truck_id ? await fittedOnVehicle(conn, project, unit.device_id) : [];
    if (project.truck_id && fitted.length === 0) throw problem(400, 'This device is another type than the ones on the vehicle');
    return { unit, fitted };
}

/**
 * On approval of a service job: the replacement takes the old device's place on the vehicle, and the
 * old one becomes Defective. Returns a note when it can't tell which device was replaced.
 */
async function applyReplacement(conn, project, checklist, user) {
    const identifier = checklist.steps.find(s => s.key === 'FIX')?.device_identifier;
    if (!identifier) return null;
    const { unit, fitted } = await checkReplacement(conn, project, identifier);
    if (fitted.length !== 1) {
        return `Replacement device ${identifier}: record it with Replace on the device page (${project.truck_id ? `the vehicle has ${fitted.length} of this model` : 'this job has no vehicle'}).`;
    }
    const [old] = fitted;
    const reason = `Replaced on service job ${project.assignment_id || project.id}`;
    await conn.query('UPDATE device_purchase SET inventory_id = ? WHERE id = ?', [unit.id, old.id]);
    if (old.inventory_id) {
        await conn.query("UPDATE device_inventory SET status = 'Defective', remarks = ? WHERE id = ?", [reason, old.inventory_id]);
        await recordUnit(conn, old.inventory_id, user, 'Defective', reason, unit.id);
        await conn.query("UPDATE subscription_allocations SET item_id = ? WHERE item_id = ? AND status = 'active'", [unit.id, old.inventory_id]);
    }
    await conn.query("UPDATE device_inventory SET status = 'Assigned' WHERE id = ?", [unit.id]);
    await recordUnit(conn, unit.id, user, 'Assigned', 'Installed as replacement unit');
    return null;
}

/** Before approval: every step, every photo it needs and, for an installation, its devices. */
async function checkApproval(conn, projectId, checklist) {
    const left = checklist.steps.filter(s => s.status !== 'COMPLETED' || s.photos.some(p => !p.optional && !p.uploaded));
    if (left.length > 0) throw problem(409, `These steps are not finished: ${left.map(s => s.title).join(', ')}`);
    for (const step of checklist.steps.filter(s => s.needs_device === 'required')) {
        const [[device]] = await conn.query('SELECT inventory_id FROM project_devices_to_fit WHERE id = ? AND project_id = ?', [step.device_id, projectId]);
        if (!device?.inventory_id) throw problem(409, `No device is linked yet: ${step.title}`);
    }
}

/** A cancelled job gives back the units the technician took from stock (not those sold on an invoice). */
async function releaseDevices(conn, projectId, user) {
    const [units] = await conn.query(`
        SELECT pf.id, pf.inventory_id FROM project_devices_to_fit pf JOIN device_inventory di ON di.id = pf.inventory_id
        WHERE pf.project_id = ? AND di.status = 'Assigned'
          AND NOT EXISTS (SELECT 1 FROM device_purchase dp WHERE dp.inventory_id = pf.inventory_id)`, [projectId]);
    for (const unit of units) {
        await conn.query('UPDATE project_devices_to_fit SET inventory_id = NULL, imei = NULL, mac_id = NULL WHERE id = ?', [unit.id]);
        await conn.query("UPDATE device_inventory SET status = 'In Stock' WHERE id = ?", [unit.inventory_id]);
        await recordUnit(conn, unit.inventory_id, user, 'In Stock', 'Its installation job was cancelled');
    }
}

const saveStep = (conn, projectId, step, values) => conn.query(`
    INSERT INTO installation_steps (project_id, device_id, step_key, status, notes, device_identifier, completed_by, completed_at)
    VALUES (?, ?, ?, 'COMPLETED', ?, ?, ?, ?) AS new
    ON DUPLICATE KEY UPDATE status = new.status, notes = new.notes, device_identifier = new.device_identifier,
        completed_by = new.completed_by, completed_at = new.completed_at`,
[projectId, step.device_id, step.key, values.notes || null, values.identifier || null, values.userId, new Date()]);

/** Completes a step, once everything it asks for is there. */
async function completeStep(conn, projectId, { stepKey, deviceId, notes, identifier: typed, live, phone }, user) {
    const identifier = typed.replace(/\s+/g, '').toUpperCase(); // spaces and case don't matter
    const { project, checklist } = await lockForWork(conn, projectId, user);
    const step = checklist.steps.find(s => s.key === stepKey && s.device_id === deviceId);
    if (!step) throw problem(404, "This step is not on the job's checklist. Refresh the page.");
    if (step.status === 'LOCKED') throw problem(409, 'Finish the previous steps first');
    if (step.status === 'COMPLETED') throw problem(409, 'This step is already completed');
    if (step.needs_notes && !notes) throw problem(400, 'Add notes for this step');
    if (step.key === 'VEHICLE_TYPE' && !VEHICLE_NOTES.test(notes)) throw problem(400, 'Select the vehicle type and the battery voltage');
    if (step.key === 'RELAY' && notes && notes !== RELAY_SKIPPED) throw problem(400, 'Unknown relay result');
    if (step.key === 'RELAY' && !notes && !step.relay_expected) throw problem(400, 'This job has no relay, so skip this step');
    if (step.needs_device === 'required' && !identifier) throw problem(400, 'Enter the IMEI / serial number');
    if (step.needs_device && identifier && !IDENTIFIER.test(identifier)) throw problem(400, 'The IMEI / serial must be 4 to 40 letters, digits, - or /');
    const missing = step.photos.filter(p => !p.optional && !p.uploaded);
    if (missing.length > 0) throw problem(400, `Upload these first: ${missing.map(p => p.label).join(', ')}`);
    if (isLiveStep(step.key)) {
        const failed = failedChecks(step.key, live, phone);
        if (failed.length > 0) throw problem(409, `Not passed: ${failed.join('; ')}`);
    }

    if (step.needs_device === 'required') await linkDevice(conn, project, step.device_id, identifier, user);
    if (step.needs_device === 'optional' && identifier) await checkReplacement(conn, project, identifier);
    await saveStep(conn, projectId, step, { notes, identifier: step.needs_device ? identifier : null, userId: user.id });
    return step;
}

/** Finds the photo item to upload or delete; its step must be open. */
async function findPhoto(conn, projectId, { slot, deviceId }, user) {
    const { checklist } = await lockForWork(conn, projectId, user);
    const step = checklist.steps.find(s => s.photos.some(p => p.slot === slot && p.device_id === deviceId));
    if (!step) throw problem(404, "This photo is not on the job's checklist. Refresh the page.");
    if (step.status === 'LOCKED') throw problem(409, 'Finish the previous steps first');
    return { step, photo: step.photos.find(p => p.slot === slot && p.device_id === deviceId) };
}

/** The stored file of a photo item, or undefined. */
async function storedPhoto(db, projectId, { slot, deviceId }) {
    const [[row]] = await db.query('SELECT file_url, mime FROM installation_step_photos WHERE project_id = ? AND device_id = ? AND slot = ?', [projectId, deviceId, slot]);
    return row;
}

/** Saves the uploaded file of a photo item. Returns the stored URL it replaces, if any. */
async function savePhoto(conn, projectId, { slot, deviceId, fileUrl, mime, size }, user) {
    await findPhoto(conn, projectId, { slot, deviceId }, user);
    const previous = await storedPhoto(conn, projectId, { slot, deviceId });
    await conn.query(`
        INSERT INTO installation_step_photos (project_id, device_id, slot, file_url, mime, size_bytes, is_rework, uploaded_by, uploaded_at)
        VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?) AS new
        ON DUPLICATE KEY UPDATE file_url = new.file_url, mime = new.mime, size_bytes = new.size_bytes, is_rework = 0, uploaded_by = new.uploaded_by, uploaded_at = new.uploaded_at`,
    [projectId, deviceId, slot, fileUrl, mime, size, user.id, new Date()]);
    return previous?.file_url || null;
}

/** Deletes a photo; its step opens again when the photo is needed. Returns the stored URL. */
async function removePhoto(conn, projectId, { slot, deviceId }, user) {
    const { step, photo } = await findPhoto(conn, projectId, { slot, deviceId }, user);
    const stored = await storedPhoto(conn, projectId, { slot, deviceId });
    if (!stored) throw problem(404, 'This photo was already deleted');
    await conn.query('DELETE FROM installation_step_photos WHERE project_id = ? AND device_id = ? AND slot = ?', [projectId, deviceId, slot]);
    if (!photo.optional) {
        await conn.query("UPDATE installation_steps SET status = 'PENDING', completed_at = NULL WHERE project_id = ? AND step_key = ? AND device_id = ?",
            [projectId, step.key, step.device_id]);
    }
    return stored.file_url;
}

/** Before a job is submitted: every step must be done. The earlier device and checklist records follow. */
async function finishChecklist(conn, projectId, checklist) {
    const left = checklist.steps.filter(s => s.status !== 'COMPLETED');
    if (left.length > 0) throw problem(409, `Finish these steps first: ${left.map(s => s.title).join(', ')}`);
    await conn.query("UPDATE project_devices_to_fit SET status = 'Completed' WHERE project_id = ?", [projectId]);
    await conn.query('UPDATE installation_checklist SET completed = 1 WHERE project_id = ?', [projectId]);
}

/** Sent back for rework: the chosen step (the last one if none) and every step after it open again. */
async function reopenChecklist(conn, projectId, checklist, from) {
    const index = from?.step_key
        ? checklist.steps.findIndex(s => s.key === from.step_key && s.device_id === (from.device_id || ''))
        : checklist.steps.length - 1;
    if (index < 0) throw problem(400, "This step is not on the job's checklist");
    for (const step of checklist.steps.slice(index)) {
        await conn.query(`
            INSERT INTO installation_steps (project_id, device_id, step_key, status) VALUES (?, ?, ?, 'PENDING')
            ON DUPLICATE KEY UPDATE status = 'PENDING', completed_at = NULL`, [projectId, step.device_id, step.key]);
    }
    await conn.query('UPDATE installation_step_photos SET is_rework = 1 WHERE project_id = ?', [projectId]);
    await conn.query("UPDATE project_devices_to_fit SET status = 'Pending' WHERE project_id = ?", [projectId]);
}

module.exports = {
    PHOTO_ITEMS, defineChecklist, getJobChecklist, completeStep, findPhoto, savePhoto, storedPhoto, removePhoto, finishChecklist,
    reopenChecklist, deviceOptions, applyReplacement, checkApproval, releaseDevices, problem
};
