import { useRef, useState } from 'react';
import { ArrowRight, Camera, Check, ChevronDown, FileSpreadsheet, Image as ImageIcon, ImageUp, RotateCcw, Trash2, Upload } from 'lucide-react';
import { PHOTO_STATUS, StepFile } from '../../components/StepPhoto';
import { showToast } from '../../utils/alerts';
import { parseCalibrationFile } from '../../utils/parseCalibrationFile';
import { compressImage } from '../../utils/compressImage';
import { deleteStepPhoto, errorMessage, uploadStepPhoto } from './jobHelpers';

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const CSV_ACCEPT = '.csv,text/csv,application/vnd.ms-excel'; // Windows often calls a CSV file Excel
const MAX_MB = 5; // the server checks its own limit too
const keyOf = (photo) => `${photo.slot}-${photo.device_id}`;
const needed = (photos) => photos.filter(p => !p.optional).length;
const added = (photos) => photos.filter(p => !p.optional && p.url).length;
const percent = (photos) => (needed(photos) ? Math.round((added(photos) / needed(photos)) * 100) : 100);

// Items are numbered per section; the items of one group share a number: 8.1, 8.2
function toSections(photos) {
  const sections = [];
  let main = 0, sub = 0, group = null;
  photos.forEach(photo => {
    let section = sections[sections.length - 1];
    if (!section || section.title !== photo.section) {
      section = { title: photo.section, items: [] };
      sections.push(section);
      main = 0;
      group = null;
    }
    const sameGroup = photo.group && photo.group === group;
    if (sameGroup) sub += 1;
    else { main += 1; sub = photo.group ? 1 : 0; }
    group = photo.group;
    section.items.push({ photo, number: sub ? `${main}.${sub}` : `${main}`, heading: photo.group && !sameGroup ? `${main}. ${photo.group}` : null });
  });
  return sections;
}

function Progress({ photos, label }) {
  const value = percent(photos);
  return (
    <div className="tech-progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
      <i className={value === 100 ? 'done' : ''} style={{ width: `${value}%` }} />
    </div>
  );
}

/** The photos, screenshots and files of a step: progress on top, then one item after the other. */
export default function PhotoChecklist({ job, photos, reload, disabled, onBusy }) {
  const [openKey, setOpenKey] = useState(() => {
    const first = photos.find(p => !p.url && !p.optional);
    return first ? keyOf(first) : null;
  });
  const sections = toSections(photos);
  const openNext = (photo) => {
    const after = photos.slice(photos.indexOf(photo) + 1);
    const next = after.find(p => !p.url) || photos.find(p => !p.url && p !== photo);
    setOpenKey(next ? keyOf(next) : null);
  };
  const stats = [['Total', photos.length], ['Completed', photos.filter(p => p.url).length], ['Pending', needed(photos) - added(photos)], ['Optional', photos.filter(p => p.optional).length]];

  return (
    <>
      <section className="tech-card tech-card-body" aria-label="Installation progress">
        <div className="d-flex justify-content-between align-items-baseline mb-2"><span className="tech-caps">Installation progress</span><strong aria-live="polite">{percent(photos)}%</strong></div>
        <Progress photos={photos} label="Installation progress" />
        <dl className="tech-stats">{stats.map(([label, value]) => <div key={label}><dd>{value}</dd><dt>{label}</dt></div>)}</dl>
        {sections.length > 1 && (
          <div className="border-top pt-3 d-grid gap-3">
            {sections.map(({ title, items }) => {
              const list = items.map(i => i.photo);
              return <div key={title}><div className="d-flex justify-content-between small mb-1"><span className="fw-medium">{title}</span><span className="text-muted">{percent(list)}%</span></div><Progress photos={list} label={title} /></div>;
            })}
          </div>
        )}
      </section>

      {sections.map(({ title, items }) => (
        <section key={title || 'photos'} aria-label={title || 'Photos'}>
          {title && <div className="d-flex justify-content-between align-items-baseline gap-2 mt-3 mb-2"><h3 className="tech-heading mb-0 small">{title}</h3><small className="text-muted flex-shrink-0">{added(items.map(i => i.photo))} of {needed(items.map(i => i.photo))} done</small></div>}
          {items.map(({ photo, number, heading }) => (
            <div key={keyOf(photo)}>
              {heading && <p className="small fw-semibold mb-2">{heading}</p>}
              <PhotoItem
                job={job} photo={photo} number={number} reload={reload} disabled={disabled} onBusy={onBusy}
                open={openKey === keyOf(photo)} onToggle={() => setOpenKey(openKey === keyOf(photo) ? null : keyOf(photo))}
                onNext={photo === photos[photos.length - 1] ? null : () => openNext(photo)}
              />
            </div>
          ))}
        </section>
      ))}
    </>
  );
}

function PhotoItem({ job, photo, number, open, disabled, onToggle, onNext, reload, onBusy }) {
  const camera = useRef(null);
  const picker = useRef(null);
  const [busy, setBusy] = useState(''); // '', 'upload' or 'delete'
  const [error, setError] = useState('');
  const [failedFile, setFailedFile] = useState(null); // a file whose upload can be tried again
  const [confirming, setConfirming] = useState(false);
  const isCsv = photo.kind === 'csv';
  const isPhoto = photo.kind === 'photo';
  const noun = isCsv ? 'file' : photo.kind;
  const status = PHOTO_STATUS[photo.status];
  const off = disabled || busy !== '';

  const run = async (name, action, fallback) => {
    setBusy(name);
    onBusy(true);
    setError('');
    try {
      await action();
      await reload();
      return true;
    } catch (err) {
      setError(errorMessage(err, fallback));
      return false;
    } finally {
      setBusy('');
      onBusy(false);
    }
  };

  const send = async (file) => {
    setFailedFile(null);
    let calibration = null;
    if (isCsv) {
      if (!/\.csv$/i.test(file.name)) return setError('Choose a .csv file');
      // Its litres and sensor columns also become the vehicle's fuel calibration
      calibration = await parseCalibrationFile(file).catch(() => null);
    } else if (!IMAGE_TYPES.includes(file.type)) {
      return setError('Choose a JPG, PNG or WEBP image');
    }
    const ready = isCsv ? file : await compressImage(file);
    if (ready.size > MAX_MB * 1024 * 1024) return setError(`The file is too large. The limit is ${MAX_MB} MB.`);
    const ok = await run('upload', () => uploadStepPhoto(job, photo, ready, calibration), `Could not upload the ${noun}`);
    if (!ok) setFailedFile(file);
    else if (isCsv && !calibration) showToast('File uploaded', 'Its litres and sensor columns could not be read, so the vehicle\'s fuel calibration was not changed.', 'warning');
  };
  const pick = (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // the same file can be picked again
    if (file) send(file);
  };
  const remove = async () => {
    setFailedFile(null);
    if (await run('delete', () => deleteStepPhoto(job.id, photo), `Could not delete the ${noun}`)) setConfirming(false);
  };

  return (
    <div className={`tech-card tech-photo ${open ? 'open' : ''}`}>
      <button type="button" className="tech-photo-head" aria-expanded={open} onClick={onToggle}>
        <span className={`tech-photo-number ${photo.url ? 'done' : ''}`}>{photo.url ? <Check size={16} strokeWidth={3} /> : number}</span>
        <span className="flex-grow-1 tech-min">
          <strong className="d-block">{photo.label}</strong>
          <span className="d-flex align-items-center gap-2 mt-1"><span className={`tech-status ${status.tone}`}>{status.label}</span><small className="text-muted">{photo.optional ? 'Optional' : 'Mandatory'}</small></span>
        </span>
        <ChevronDown size={20} className="text-muted flex-shrink-0" style={{ transform: open ? 'rotate(180deg)' : 'none' }} />
      </button>

      {open && (
        <div className="tech-photo-body">
          <p className="small mb-3">{photo.hint}</p>
          {photo.status === 'REWORK' && <p className="tech-note mb-3">The job was sent back. Check this {noun} against the reason and replace it if needed.</p>}
          <div className="tech-previews">
            <figure><figcaption className="tech-caps">Example</figcaption><Example slot={photo.slot} isCsv={isCsv} /></figure>
            <figure>
              <figcaption className="tech-caps">Your {noun}</figcaption>
              <div className="tech-frame">
                {busy === 'upload' ? <span className="text-muted small" role="status"><span className="spinner-border spinner-border-sm d-block mx-auto mb-2" />Uploading…</span>
                  : !photo.url ? <span><Camera size={22} />Not added yet</span>
                  : <StepFile key={photo.uploaded_at} photo={photo} />}
              </div>
            </figure>
          </div>

          <input ref={camera} type="file" className="d-none" accept={IMAGE_TYPES.join()} capture="environment" onChange={pick} />
          <input ref={picker} type="file" className="d-none" accept={isCsv ? CSV_ACCEPT : IMAGE_TYPES.join()} onChange={pick} aria-label={photo.label} />

          {!photo.url ? (
            <div className="d-flex gap-2">
              {isPhoto && <button type="button" className="btn btn-primary flex-fill" disabled={off} onClick={() => camera.current.click()}><Camera size={16} /> Capture photo</button>}
              <button type="button" className={`btn flex-fill ${isPhoto ? 'btn-outline-secondary' : 'btn-primary'}`} disabled={off} onClick={() => picker.current.click()}>{isCsv ? <FileSpreadsheet size={16} /> : <Upload size={16} />} Upload {isCsv ? 'CSV file' : noun}</button>
            </div>
          ) : confirming ? (
            <div className="tech-note danger mb-0">
              <strong>Delete this {noun}?</strong><p>It can't be recovered; you'll need to upload it again.</p>
              <div className="d-flex gap-2 mt-3">
                <button type="button" className="btn btn-outline-secondary flex-fill" disabled={off} onClick={() => setConfirming(false)}>Cancel</button>
                <button type="button" className="btn btn-danger flex-fill" disabled={off} onClick={remove}>{busy === 'delete' ? 'Deleting…' : 'Delete'}</button>
              </div>
            </div>
          ) : (
            <div className="d-flex flex-wrap gap-2">
              {isPhoto && <button type="button" className="btn btn-outline-secondary btn-sm" disabled={off} onClick={() => camera.current.click()}><RotateCcw size={14} /> Retake</button>}
              <button type="button" className="btn btn-outline-secondary btn-sm" disabled={off} onClick={() => picker.current.click()}><ImageUp size={14} /> Replace</button>
              <button type="button" className="btn btn-link btn-sm text-danger text-decoration-none" disabled={off} onClick={() => setConfirming(true)}><Trash2 size={14} /> Delete</button>
            </div>
          )}

          {error && (
            <p role="alert" className="text-danger small mt-3 mb-0">{error} {failedFile && <button type="button" className="btn btn-link btn-sm p-0 align-baseline" disabled={off} onClick={() => send(failedFile)}>Retry</button>}</p>
          )}
          {photo.url && onNext && !confirming && <button type="button" className="btn btn-light border w-100 mt-3" disabled={busy !== ''} onClick={onNext}>Looks good, next item <ArrowRight size={16} /></button>}
        </div>
      )}
    </div>
  );
}

// Example pictures are static files named after the item (public/checklist-reference): .jpg for the
// photos every installation has, .png for the fuel sensor's
const JPG_SLOTS = ['DEVICE_IMEI', 'POWER_IGNITION', 'EARTHING', 'DEVICE_PLACEMENT', 'REFLECTOR', 'VEHICLE_NUMBER_PLATE'];
function Example({ slot, isCsv }) {
  const [missing, setMissing] = useState(false);
  return (
    <div className="tech-frame example">
      {missing
        ? <span>{isCsv ? <FileSpreadsheet size={22} /> : <ImageIcon size={22} />}No example yet</span>
        : <><img src={`/checklist-reference/${slot.toLowerCase()}.${JPG_SLOTS.includes(slot) ? 'jpg' : 'png'}`} alt="Example of what is expected" onError={() => setMissing(true)} /><em>Example only</em></>}
    </div>
  );
}
