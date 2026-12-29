import { useCallback, useEffect, useState } from 'react';
import { Bus, Car, Caravan, Circle, CircleCheck, Droplet, Ellipsis, LocateFixed, MapPin, RefreshCw, Shovel, Smartphone, Truck, Van } from 'lucide-react';
import useLiveData, { agoText, deviceStatus } from '../../hooks/useLiveData';
import usePhoneLocation, { distanceMetres } from '../../hooks/usePhoneLocation';
import StepPhotos from '../../components/StepPhoto';
import '../../tickets.css';
import PhotoChecklist from './PhotoChecklist';
import SimulatorCard from './SimulatorCard';
import { completeChecklistStep, errorMessage, formatDate, getDeviceOptions, RELAY_SKIPPED } from './jobHelpers';

const NEAR_METRES = 300; // how close the device must be to the phone (or the phone's accuracy, if worse)
const NEEDED_IGNITION = { POWER_CHECK_ONE: true, POWER_CHECK_TWO: false };
const LIVE_STEPS = ['CONNECTIVITY', 'POWER_CHECK_ONE', 'POWER_CHECK_TWO', 'LOCATION'];

// The simulator's switches that matter to each step (testing only)
const SIMULATED = {
  CONNECTIVITY: ['active', 'power', 'signal', 'fuel'], POWER_CHECK_ONE: ['ignition'], POWER_CHECK_TWO: ['ignition'], LOCATION: ['near'], RELAY: ['relay']
};

const VEHICLES = [
  ['Truck', Truck], ['Trailer', Caravan], ['Tipper', Shovel], ['Tanker', Droplet],
  ['Bus', Bus], ['LCV / pickup', Van], ['Car', Car], ['Other', Ellipsis]
];
const VOLTAGES = ['12V', '24V', '48V'];
// The vehicle step is saved in its notes as "Truck · 24V"
const readVehicle = (notes) => {
  const [vehicle, voltage] = (notes || '').split(' · ');
  return { vehicle: VEHICLES.some(([name]) => name === vehicle) ? vehicle : '', voltage: VOLTAGES.includes(voltage) ? voltage : '' };
};

const capitalize = (text) => (text ? text[0].toUpperCase() + text.slice(1).toLowerCase() : '');
const metresText = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);
function liveChecks(key, live, phone) {
  if (key === 'CONNECTIVITY') {
    return [
      { label: 'Device status is Active', passed: deviceStatus(live) === 'Active', result: deviceStatus(live) },
      { label: 'Power is True', passed: live?.external_power === true, result: live ? (live.external_power ? 'True' : 'False') : 'Unable to verify' },
      { label: 'GPS signal is Good', passed: live?.gps_signal?.toLowerCase() === 'good', result: live ? capitalize(live.gps_signal) || 'Not reported' : 'Unable to verify' }
    ];
  }
  if (key === 'LOCATION') {
    const metres = distanceTo(live, phone);
    return [
      { label: 'Device has a GPS fix', passed: Boolean(live && live.latitude !== null) },
      { label: `Device is within ${NEAR_METRES} m of you`, passed: metres !== null && metres <= Math.max(NEAR_METRES, phone.accuracy || 0) }
    ];
  }
  const needed = NEEDED_IGNITION[key];
  return [{ label: `Ignition is ${needed ? 'ON' : 'OFF'}`, passed: live?.ignition === needed }]; // not reported passes neither
}
const distanceTo = (live, phone) => (live && live.latitude !== null && phone?.latitude != null
  ? distanceMetres(live.latitude, live.longitude, phone.latitude, phone.longitude) : null);

function Heading({ step, number, total, children }) {
  return (
    <div className="tech-step-title">
      <small>Step {number} of {total}{step.group && ` · ${step.group}`}</small><h2>{step.title}</h2>{children}
    </div>
  );
}

function Checks({ checks, waiting }) {
  return (
    <section className="tech-card tech-card-body">
      <span className="tech-caps">To pass this check</span>
      <ul className="tech-checks" aria-live="polite">
        {checks.map(c => (
          <li key={c.label} className={c.passed ? 'passed' : ''}>
            {c.passed ? <CircleCheck size={20} /> : <Circle size={20} />}<span>{c.label}</span>
            {c.result ? <b>{c.result}</b> : <span className="visually-hidden">{c.passed ? '(passed)' : '(not yet)'}</span>}
          </li>
        ))}
      </ul>
      {waiting && <p className="text-muted small mt-3 mb-0">Updates by itself as the device reports. Save &amp; continue unlocks when every check passes.</p>}
    </section>
  );
}

function LiveState({ data, empty, children }) {
  if (data.loading) return <div className="placeholder-glow mt-2" role="status" aria-label="Loading device data"><span className="placeholder col-12 mb-2" /><span className="placeholder col-8" /></div>;
  if (data.error) return <p className="text-danger small mt-2 mb-0" role="alert">{data.error}</p>;
  return data.live ? children : <p className="text-muted small mt-2 mb-0">{empty}</p>;
}

function LiveCard({ job, data, needed }) {
  const { live } = data;
  const devices = job.devicesToFit || [];
  const sims = [...new Set(devices.map(d => d.sim_number).filter(Boolean))].join(', ');
  const imeis = job.step_checklist.steps.filter(s => s.key === 'DEVICE_IMEI' && s.device_identifier).map(s => s.device_identifier).join(', ');
  const status = deviceStatus(live);
  const checksIgnition = needed !== undefined;
  const reading = (label, value, tone = '', wide = false) => <div className={wide ? 'full' : undefined}><dt>{label}</dt><dd className={tone}>{value}</dd></div>;
  return (
    <section className="tech-card tech-card-body">
      <span className="tech-caps">Live device data</span>
      <LiveState data={data} empty="No GPS data for this vehicle yet.">
        {live && (
          <dl className="tech-readings">
            {reading('Device status', status, status === 'Active' ? 'good' : checksIgnition ? '' : 'bad')}
            {reading('Ignition', live.ignition === null ? 'Unknown' : live.ignition ? 'On' : 'Off', !checksIgnition ? '' : live.ignition === needed ? 'good' : 'bad')}
            {reading('Power', live.external_power ? 'True' : 'False', live.external_power ? 'good' : checksIgnition ? '' : 'bad')}
            {reading('Vehicle status', capitalize(live.vehicle_status) || '—')}
            {live.simulator?.switches.some(s => s.key === 'fuel') && reading('Fuel sensor', live.fuel_sensor)}
            {reading('Vehicle speed', live.speed === null ? '—' : `${live.speed} km/h`)}
            {reading('Location', live.place || '—', '', true)}
          </dl>
        )}
      </LiveState>
      <dl className="tech-readings two border-top pt-3">
        {reading('SIM number', sims || '—')}
        {reading('IMEI', imeis || live?.imei || '—')}
      </dl>
      <div className="d-flex align-items-center justify-content-between border-top pt-2 mt-3">
        <small className="text-muted">Last updated <strong>{agoText(live ? live.age : null)}</strong></small>
        <button type="button" className="btn btn-link btn-sm text-decoration-none" onClick={data.reload} disabled={data.fetching}><RefreshCw size={14} className={data.fetching ? 'tech-spin' : ''} /> Reload</button>
      </div>
    </section>
  );
}

const PHONE_PROBLEMS = {
  denied: 'Location permission is off. Allow location for this site in your browser settings, then try again.',
  insecure: 'Your browser shares the location only on a secure (https) address. Open the app with its https link.',
  unavailable: "Your phone's location isn't available. Turn on Location on your phone, then try again."
};
function LocationCards({ data, phone }) {
  const { live } = data;
  const metres = distanceTo(live, phone);
  return (
    <>
      <section className="tech-card tech-card-body tech-place">
        <MapPin size={20} />
        <div>
          <span className="tech-caps">Device location</span>
          <LiveState data={data} empty="No GPS data for this vehicle yet.">
            {live && (live.latitude === null
              ? <p className="text-muted small mb-0">No GPS fix yet. Make sure the device has a clear view of the sky, then wait a minute.</p>
              : <><strong className="d-block">{live.place || 'Location found'}</strong><small className="text-muted d-block">{live.latitude.toFixed(5)}, {live.longitude.toFixed(5)}</small></>)}
            {live && <small className="text-muted d-block">Last updated {agoText(live.age)}</small>}
          </LiveState>
        </div>
        <button type="button" className="tech-icon-btn ms-auto" onClick={data.reload} disabled={data.fetching} aria-label="Reload device location"><RefreshCw size={17} className={data.fetching ? 'tech-spin' : ''} /></button>
      </section>
      <section className="tech-card tech-card-body tech-place">
        <Smartphone size={20} />
        <div>
          <span className="tech-caps">Your phone</span>
          {phone.status === 'locating' ? <p className="text-muted small mb-0" role="status">Finding your location…</p>
            : phone.status === 'found' ? (
              <>
                <small className="d-block">{phone.latitude.toFixed(5)}, {phone.longitude.toFixed(5)} <span className="text-muted">(±{Math.round(phone.accuracy)} m)</span></small>
                {metres !== null && <small className="text-muted d-block">The device is <strong>{metresText(metres)}</strong> from you.</small>}
              </>
            ) : <><p className="small mb-2">{PHONE_PROBLEMS[phone.status]}</p><button type="button" className="btn btn-outline-secondary btn-sm" onClick={phone.retry}><LocateFixed size={14} /> Try again</button></>}
        </div>
      </section>
    </>
  );
}

function VehiclePicker({ value, onChange, disabled }) {
  const option = (name, label, icon) => {
    const field = icon ? 'vehicle' : 'voltage';
    const Icon = icon;
    return (
      <button key={name} type="button" role="radio" aria-checked={value[field] === name} className={value[field] === name ? 'active' : ''} disabled={disabled} onClick={() => onChange({ ...value, [field]: name })}>
        {Icon && <Icon size={20} strokeWidth={1.75} />}{label}
      </button>
    );
  };
  return (
    <>
      <section className="tech-card tech-card-body" role="radiogroup" aria-label="Vehicle type"><h3 className="mb-3">Vehicle type</h3><div className="tech-options tall">{VEHICLES.map(([name, icon]) => option(name, name, icon))}</div></section>
      <section className="tech-card tech-card-body" role="radiogroup" aria-label="Battery voltage"><h3 className="mb-3">Battery voltage</h3><div className="tech-options">{VOLTAGES.map(v => option(v, v.replace('V', ' V')))}</div></section>
    </>
  );
}

/** The devices attached to this job, to pick from instead of typing. */
function DeviceList({ jobId, deviceId, value, onPick, disabled }) {
  const [devices, setDevices] = useState(null); // null while loading
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError('');
    try {
      setDevices(await getDeviceOptions(jobId, deviceId));
    } catch (err) {
      setError(errorMessage(err, 'Could not load the devices'));
    }
  }, [jobId, deviceId]);
  useEffect(() => { load(); }, [load]);

  return (
    <section className="tech-card tech-card-body">
      <h3 className="mb-2">Pick from my inventory</h3>
      {error ? <p className="text-danger small mb-0" role="alert">{error} <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={load}>Retry</button></p>
        : devices === null ? <div className="placeholder-glow" role="status" aria-label="Loading devices"><span className="placeholder col-12" /></div>
        : devices.length === 0 ? <p className="text-muted small mb-0">No device with an IMEI is attached to this job. Type the IMEI above.</p> : (
          <div className="tech-options list" role="radiogroup" aria-label="Devices of this job">
            {devices.map(d => (
              <button key={d.id} type="button" role="radio" aria-checked={value === d.identifier} className={value === d.identifier ? 'active' : ''} disabled={disabled} onClick={() => onPick(d.identifier)}>
                <span className="font-monospace">{d.identifier}</span><small>{d.device_name}{d.sim_number && ` · SIM ${d.sim_number}`}</small>
              </button>
            ))}
          </div>
        )}
    </section>
  );
}

/** One step of the App_Sub style checklist: what it asks for, then "Save & continue". */
export default function ChecklistStep(props) {
  const { step, job } = props;
  if (step.done) return <DoneStep {...props} />;
  if (step.locked) {
    return (
      <div className="tech-body"><Heading {...props} /><div className="tech-card tech-card-body text-muted small">Finish the steps before this one first.</div></div>
    );
  }
  if (step.data.key === 'LOCATION') return <LocationStep {...props} />;
  if (step.data.key === 'RELAY' && step.data.relay_expected) return <RelayStep {...props} />;
  if (LIVE_STEPS.includes(step.data.key)) return <LiveStep key={job.id} {...props} />;
  return <StepForm {...props} />;
}

function LiveStep(props) {
  const data = useLiveData(props.job.id);
  const { key } = props.step.data;
  return <StepForm {...props} checks={liveChecks(key, data.live)} live={<><SimulatorCard jobId={props.job.id} data={data} only={SIMULATED[key]} /><LiveCard job={props.job} data={data} needed={NEEDED_IGNITION[key]} /></>} waiting={Boolean(data.live)} reloadLive={data.reload} />;
}
function LocationStep(props) {
  const data = useLiveData(props.job.id);
  const ownPhone = usePhoneLocation();
  const simulated = data.live?.simulator?.phone;
  const phone = simulated ? { ...ownPhone, ...simulated, status: 'found' } : ownPhone;
  return <StepForm {...props} checks={liveChecks('LOCATION', data.live, phone)} live={<><SimulatorCard jobId={props.job.id} data={data} only={SIMULATED.LOCATION} /><LocationCards data={data} phone={phone} /></>} waiting={Boolean(data.live)} reloadLive={data.reload} phone={phone} />;
}

// The relay is checked by hand; with the simulator there is a relay to cut and restore
function RelayStep(props) {
  const data = useLiveData(props.job.id);
  return <StepForm {...props} live={<SimulatorCard jobId={props.job.id} data={data} only={SIMULATED.RELAY} />} />;
}

function StepForm({ job, step, number, total, notice, reload, onBack, onNext, checks = [], live, waiting, reloadLive, phone }) {
  const { key, needs_device: needsDevice, needs_notes: needsNotes, photos } = step.data;
  const given = (job.devicesToFit || []).find(d => d.id === step.data.device_id);
  const isVehicle = key === 'VEHICLE_TYPE';
  const isRelay = key === 'RELAY';
  const relayExpected = step.data.relay_expected;
  const [notes, setNotes] = useState(step.data.notes || '');
  const [vehicle, setVehicle] = useState(() => readVehicle(step.data.notes));
  // The device given to the job is filled in already
  const [imei, setImei] = useState(step.data.device_identifier || given?.imei || given?.mac_id || '');
  const [busy, setBusy] = useState(false); // saving this step
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const checksLeft = checks.filter(c => !c.passed).length;
  const photosLeft = photos.filter(p => !p.url && !p.optional).length;

  const save = async (values) => {
    setBusy(true);
    setError('');
    try {
      await completeChecklistStep(job.id, step.data, phone ? { ...values, phone: { latitude: phone.latitude, longitude: phone.longitude, accuracy: phone.accuracy } } : values);
      await reload();
      onNext();
    } catch (err) {
      setError(errorMessage(err, 'Could not save this step'));
      setBusy(false);
      reloadLive?.(); // the server's data may be newer than this screen's
    }
  };
  const submit = () => {
    if (isVehicle) {
      if (!vehicle.vehicle) return setError('Select the vehicle type');
      if (!vehicle.voltage) return setError('Select the battery voltage');
      return save({ notes: `${vehicle.vehicle} · ${vehicle.voltage}` });
    }
    if (needsDevice === 'required' && !imei.trim()) return setError('Enter the IMEI / serial number');
    if (needsNotes && !notes.trim()) return setError('Add notes for this step');
    return save({ notes: needsNotes ? notes.trim() : '', device_identifier: needsDevice ? imei.trim() : '' });
  };
  const skip = () => save({ notes: RELAY_SKIPPED });
  const nothingToFill = !isVehicle && !isRelay && !live && !needsDevice && !needsNotes && photos.length === 0;

  return (
    <>
      <div className="tech-body">
        {notice}
        <Heading step={step} number={number} total={total}>{step.hint && <p>{step.hint}</p>}</Heading>

        {key === 'INSPECT' && job.step_checklist.service_lines.length > 0 && (
          <section className="tech-card tech-card-body"><h3>Work on this job</h3><ul className="small mb-0 ps-3">{job.step_checklist.service_lines.map((line, i) => <li key={i}>{line}</li>)}</ul></section>
        )}
        {isVehicle && <VehiclePicker value={vehicle} onChange={v => { setVehicle(v); setError(''); }} disabled={busy} />}
        {needsDevice && (
          <section className="tech-card tech-card-body">
            <label htmlFor="step-imei" className="fw-semibold small mb-2">{needsDevice === 'optional' ? 'Replacement device IMEI (if fitted)' : key === 'DEVICE_IMEI' ? 'IMEI number' : 'IMEI / serial number'}</label>
            <input id="step-imei" className="form-control form-control-lg font-monospace" value={imei} onChange={e => { setImei(e.target.value); setError(''); }} maxLength={100} autoComplete="off" disabled={busy}
              placeholder={key === 'DEVICE_IMEI' ? '15-digit IMEI' : 'IMEI or serial number'} inputMode={key === 'DEVICE_IMEI' ? 'numeric' : 'text'} />
            <small className="text-muted d-block mt-2">{needsDevice === 'required' && (given?.imei || given?.mac_id) ? 'Filled in from this job. Check it against the label on the device.' : 'Printed on the device label'}</small>
          </section>
        )}
        {needsDevice === 'required' && <DeviceList jobId={job.id} deviceId={step.data.device_id} value={imei} disabled={busy} onPick={id => { setImei(id); setError(''); }} />}
        {live}
        {checks.length > 0 && <Checks checks={checks} waiting={waiting && checksLeft > 0} />}
        {isRelay && (
          <section className="tech-card tech-card-body">
            <span className="tech-status neutral mb-2">Optional</span>
            <p className="small mb-0">{relayExpected ? 'This job includes a relay. Check that it cuts and restores the engine, then tap Save & continue. If no relay was fitted, skip this step.' : 'This job has no relay, so you can skip this step.'}</p>
          </section>
        )}
        {photos.length > 0 && <PhotoChecklist job={job} photos={photos} reload={reload} disabled={busy || uploading} onBusy={setUploading} />}
        {needsNotes && !isVehicle && (
          <section className="tech-card tech-card-body">
            <label htmlFor="step-notes" className="fw-semibold small mb-2">Notes</label>
            <textarea id="step-notes" className="form-control" rows={4} maxLength={1000} value={notes} onChange={e => { setNotes(e.target.value); setError(''); }} disabled={busy} />
          </section>
        )}
        {nothingToFill && <section className="tech-card tech-card-body text-muted small">Do this check, then tap Save &amp; continue.</section>}
        {error && <p role="alert" className="text-danger small">{error}</p>}
      </div>

      <footer className="tech-footer">
        {onBack && <button type="button" className="btn btn-outline-secondary btn-lg" onClick={onBack} disabled={busy}>Back</button>}
        {isRelay && relayExpected && <button type="button" className="btn btn-outline-secondary btn-lg" onClick={skip} disabled={busy}>Skip</button>}
        <button type="button" className="btn btn-primary btn-lg main" onClick={isRelay && !relayExpected ? skip : submit} disabled={busy || uploading || checksLeft > 0 || photosLeft > 0}>
          {busy ? 'Saving…' : isRelay && !relayExpected ? 'Skip & continue' : number === total ? 'Save & finish' : 'Save & continue'}
        </button>
      </footer>
    </>
  );
}

// A finished step: what was captured, read-only
function DoneStep({ step, number, total, onBack, onNext }) {
  const { notes, device_identifier: imei, photos } = step.data;
  const vehicle = step.data.key === 'VEHICLE_TYPE' ? readVehicle(notes) : null;
  const captured = [
    vehicle?.vehicle && ['Vehicle type', vehicle.vehicle], vehicle?.voltage && ['Battery voltage', vehicle.voltage.replace('V', ' V')],
    imei && ['Device IMEI / serial', imei], !vehicle && notes && ['Notes', notes]
  ].filter(Boolean);
  return (
    <>
      <div className="tech-body">
        <Heading step={step} number={number} total={total} />
        <div className="tech-note success" role="status"><strong><CircleCheck size={18} /> Step completed</strong><p>{step.completedAt && `Saved on ${formatDate(step.completedAt)}. `}This is what was captured. It cannot be changed here.</p></div>
        <section className="tech-card tech-card-body">
          <span className="tech-caps">What was captured</span>
          {captured.length > 0 && <dl className="tech-readings two">{captured.map(([label, value]) => <div key={label} className={label === 'Notes' || value === imei ? 'full' : undefined}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
          {photos.length > 0 && <StepPhotos photos={photos} />}
          {captured.length === 0 && photos.length === 0 && <p className="text-muted small mt-2 mb-0">This check was confirmed. Nothing else needed entering.</p>}
        </section>
      </div>
      <footer className="tech-footer">
        {onBack && <button type="button" className="btn btn-outline-secondary btn-lg" onClick={onBack}>Back</button>}
        <button type="button" className="btn btn-primary btn-lg main" onClick={onNext}>{number === total ? 'Review & submit' : 'Next step'}</button>
      </footer>
    </>
  );
}
