import axios from 'axios';
import { API_URL } from '../../config';
import { statusOf } from '../../utils/tickets';

// Uploads from phones on weak networks: allow time, and retry once if the connection dropped
const UPLOAD_TIMEOUT_MS = 120000;

const config = (extra) => ({
  ...extra,
  headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
});

export const errorMessage = (err, fallback) =>
  err?.response?.data?.message || err?.response?.data?.error
  || (err?.response ? fallback : 'No connection to the server. Check your internet and try again.');

async function putWithRetry(url, data) {
  try {
    return await axios.put(url, data, config({ timeout: UPLOAD_TIMEOUT_MS }));
  } catch (err) {
    if (err.response) throw err; // the server answered; a retry won't help
    return axios.put(url, data, config({ timeout: UPLOAD_TIMEOUT_MS }));
  }
}

export const getMyJobs = async () => (await axios.get(`${API_URL}/projects`, config({ params: { include_cancelled: 1 } }))).data || [];
export const getMyDevices = async () => (await axios.get(`${API_URL}/projects/my-devices`, config())).data || [];
export const getJob = async (id) => (await axios.get(`${API_URL}/projects/${id}`, config())).data;
export const setJobStatus = (id, status, remarks = '') => axios.put(`${API_URL}/projects/${id}/status`, { status, remarks }, config());
export const declineJob = (id, reason) => axios.put(`${API_URL}/projects/${id}/decline`, { reason }, config());
export const markMessagesRead = (id) => axios.put(`${API_URL}/projects/${id}/messages/read`, {}, config());
export const sendMessage = (id, message, file) => {
  const form = new FormData();
  form.append('message', message);
  if (file) form.append('attachment', file);
  return axios.post(`${API_URL}/projects/${id}/messages`, form, config({ timeout: UPLOAD_TIMEOUT_MS }));
};
export const deleteProof = (id, fileId) => axios.delete(`${API_URL}/projects/${id}/files/${fileId}`, config());
export const uploadProofs = (id, files) => {
  const form = new FormData();
  files.forEach(file => form.append('files', file));
  return axios.post(`${API_URL}/projects/${id}/files`, form, config({ timeout: UPLOAD_TIMEOUT_MS }));
};

/** Saves one step as done. `file` is the new photo / file, if any; `calibration` the rows of a fuel step. */
export async function saveStep(jobId, step, { file, remarks, calibration }) {
  if (step.kind === 'check') {
    return axios.put(`${API_URL}/projects/${jobId}/checklist/${step.id}`, { completed: true, remarks }, config());
  }
  if (calibration) {
    await axios.post(`${API_URL}/projects/${jobId}/calibration`, { calibration }, config());
  }
  const form = new FormData();
  form.append('completed', 'true');
  if (remarks) form.append('remarks', remarks);
  if (file) form.append('file', file);
  if (step.kind === 'flow') {
    return putWithRetry(`${API_URL}/projects/${jobId}/devices/${step.device.id}/flow/${step.id}`, form);
  }
  // This request clears the SIM and inventory unit when they are left out, so send them back
  if (step.device.sim_number) form.append('sim_number', step.device.sim_number);
  if (step.device.inventory_id) form.append('inventory_id', step.device.inventory_id);
  return putWithRetry(`${API_URL}/projects/${jobId}/devices/${step.device.id}/complete`, form);
}

// ---------- Step-by-step checklist (job.step_checklist) ----------

export const getLiveData = async (id) => (await axios.get(`${API_URL}/projects/${id}/live`, config())).data.live;
export const getDeviceOptions = async (id, deviceId) => (await axios.get(`${API_URL}/projects/${id}/device-options`, config({ params: { device_id: deviceId } }))).data;
export const completeChecklistStep = (id, step, values) =>
  axios.post(`${API_URL}/projects/${id}/steps/${step.key}/complete`, { device_id: step.device_id, ...values }, config());
export const deleteStepPhoto = (id, photo) =>
  axios.delete(`${API_URL}/projects/${id}/step-photos/${photo.slot}`, config({ params: { device_id: photo.device_id } }));

/** Uploads or replaces a photo / file. The rows of a calibration file also become the vehicle's fuel calibration. */
export async function uploadStepPhoto(job, photo, file, calibration) {
  if (calibration && job.truck_id) {
    await axios.post(`${API_URL}/projects/${job.id}/calibration`, { calibration }, config());
  }
  const form = new FormData();
  form.append('device_id', photo.device_id);
  form.append('file', file);
  return putWithRetry(`${API_URL}/projects/${job.id}/step-photos/${photo.slot}`, form);
}

// Short name for the step bar, and what to do
const STEP_TEXTS = {
  VEHICLE_TYPE: ['Vehicle', 'Pick the vehicle body type and battery voltage.'],
  DEVICE_IMEI: ['IMEI', 'Type the IMEI printed on the device you are fitting.'],
  CONNECTIVITY: ['Network', 'Power the device and wait until its GPS data is received.'],
  POWER_CHECK_ONE: ['Power 1', 'Ignition ON. The device must report ignition on.'],
  POWER_CHECK_TWO: ['Power 2', 'Ignition OFF. The device must report ignition off.'],
  LOCATION: ['Location', 'The device GPS fix must match where you are standing.'],
  RELAY: ['Relay', 'Optional. Check the relay cuts and restores the engine, or skip if none is fitted.'],
  DEVICE_SCAN: ['Scan', 'Type the IMEI / serial of the device you are fitting.'],
  INSTALL_PHOTOS: ['Photos', 'Upload every required photo to complete the process.'],
  INSPECT: ['Inspect', 'Look into the reported issue and note what you find.'],
  FIX: ['Fix', 'Fix the issue and note what you did. Add the new device if you replaced one.'],
  VEHICLE: ['Vehicle', 'Do a final check and photograph the number plate.']
};

// What a finished step checked on the device's live data (the readings themselves are not saved)
const LIVE_CHECKS = {
  CONNECTIVITY: 'Device status Active, power True, GPS signal Good', POWER_CHECK_ONE: 'Ignition ON', POWER_CHECK_TWO: 'Ignition OFF',
  LOCATION: 'GPS fix near the technician\'s phone'
};
export const RELAY_SKIPPED = 'Skipped: no relay fitted';

// How each ticket status reads to the technician (same names as App_Sub)
const STATUS = {
  Assigned: { label: 'New job', tone: 'primary' },
  Accepted: { label: 'Assigned', tone: 'info' },
  'In Progress': { label: 'In progress', tone: 'warning' },
  'Changes Requested': { label: 'Rework', tone: 'danger' },
  'Waiting Approval': { label: 'Under admin review', tone: 'info' },
  Approved: { label: 'Completed', tone: 'success' },
  Completed: { label: 'Completed', tone: 'success' },
  Cancelled: { label: 'Cancelled', tone: 'neutral' }
};
export const statusInfo = (status) => STATUS[status] || { label: status, tone: 'info' };
// The job's status, or 'Cancelled' when its invoice was cancelled before the work was finished
export const jobStatus = (job) => (statusOf(job) === 'cancelled' ? 'Cancelled' : job.status);
// Why the job was sent back, until it is submitted again
export const reworkReason = (job) => {
  const last = [...(job.history || [])].reverse().find(h => ['Changes Requested', 'Waiting Approval'].includes(h.status));
  return last?.status === 'Changes Requested' ? last.remarks : null;
};
export const isFinished = (status) => status === 'Approved' || status === 'Completed';

export const vehicleName = (job) => job.truck_number || (job.is_service_project ? 'Service job' : 'No vehicle');
export const formatDate = (value) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    : '—';
};

/** The day a user was added. The database keeps India time but sends it marked as UTC, so it is shown as it is. */
export const joinedDate = (value) => (value
  ? new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
  : '—');

/**
 * Every step of the job in one list, one per screen. Jobs started with the earlier checklist: each device's own steps (set per device
 * model), then its SIMs. Service jobs have no devices, so their checklist lines are the steps.
 */
export function buildSteps(job) {
  if (job.step_checklist) {
    return job.step_checklist.steps.map(s => ({
      key: `${s.key}-${s.device_id}`, kind: 'checklist', data: s, groupKey: 'job', group: s.device_name || '',
      title: s.title, short: STEP_TEXTS[s.key]?.[0], hint: STEP_TEXTS[s.key]?.[1],
      done: s.status === 'COMPLETED', locked: s.status === 'LOCKED', completedAt: s.completed_at,
      remarks: [s.device_identifier, s.notes, s.status === 'COMPLETED' && LIVE_CHECKS[s.key], s.key === 'RELAY' && s.status === 'COMPLETED' && !s.notes && 'Tested: passed',
        s.photos.length > 0 && `${s.photos.filter(p => p.uploaded).length} of ${s.photos.length} photos and files`].filter(Boolean).join(' · '),
      photos: s.photos
    }));
  }
  const devices = job.devicesToFit || [];
  if (devices.length === 0) {
    return (job.checklist || []).map(item => ({
      key: `check-${item.id}`, kind: 'check', id: item.id, groupKey: item.id, group: 'Checklist',
      title: item.item_name, done: Number(item.completed) === 1, remarks: item.remarks || ''
    }));
  }
  const isSim = (device) => device.device_type === 'sim';
  const ordered = [...devices.filter(d => !isSim(d)), ...devices.filter(isSim)];
  const steps = ordered.flatMap(device => {
    if (!isSim(device) && device.flow_steps.length > 0) {
      return device.flow_steps.map(step => ({
        key: `flow-${device.id}-${step.id}`, kind: 'flow', id: step.id, groupKey: device.id, group: device.device_name, device,
        title: step.step_name, hint: step.file_description, done: Number(step.completed) === 1,
        isFuel: Number(step.is_fuel_calibration) === 1, needsFile: Number(step.requires_file) === 1,
        fileUrl: step.uploaded_file_url, remarks: step.remarks || '', completedAt: step.completed_at
      }));
    }
    return [{
      key: `device-${device.id}`, kind: 'device', id: device.id, groupKey: device.id, group: device.device_name, device,
      title: isSim(device) ? 'SIM configuration' : 'Fit the device', done: device.status === 'Completed',
      isSim: isSim(device), needsFile: !isSim(device), fileUrl: device.uploaded_file_url, remarks: device.remarks || ''
    }];
  });
  // Steps of one device are done in order; different devices don't wait for each other
  return steps.map((step, index) => ({
    ...step,
    locked: !step.done && steps.slice(0, index).some(s => s.groupKey === step.groupKey && !s.done)
  }));
}
