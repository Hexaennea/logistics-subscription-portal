import { useEffect, useState } from 'react';
import { Download, FileSpreadsheet, Image as ImageIcon } from 'lucide-react';
import usePrivateFile from '../hooks/usePrivateFile';
import { ImagePreviewModal } from './PhotoInput';

export const PHOTO_STATUS = {
  PENDING: { label: 'Pending', tone: 'neutral' }, UPLOADED: { label: 'Uploaded', tone: 'info' },
  APPROVED: { label: 'Approved', tone: 'success' }, REWORK: { label: 'Rework', tone: 'warning' }
};
export const sizeText = (bytes) => (!bytes ? '' : bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

// The first rows of an uploaded CSV
function CsvRows({ blob }) {
  const [rows, setRows] = useState([]);
  useEffect(() => {
    let current = true;
    blob.slice(0, 4096).text().then(text => {
      if (current) setRows(text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean).slice(0, 4));
    });
    return () => { current = false; };
  }, [blob]);
  return <pre className="sp-rows">{rows.join('\n')}</pre>;
}

/** What was uploaded for a checklist item: the photo (tap for full size), or the CSV with its first rows. */
export function StepFile({ photo }) {
  const { url, blob, error, retry } = usePrivateFile(photo.url, photo.uploaded_at);
  const [open, setOpen] = useState(false);
  if (error) return <button type="button" className="btn btn-link btn-sm text-danger" onClick={retry}>Couldn't load. Try again</button>;
  if (!url) return <span className="spinner-border spinner-border-sm text-secondary" role="status" aria-label="Loading" />;
  if (photo.kind === 'csv') {
    return (
      <div className="sp-csv">
        <CsvRows blob={blob} />
        <a href={url} download={`${photo.slot.toLowerCase()}.csv`}><Download size={13} /> Download ({sizeText(photo.size_bytes || blob.size)})</a>
      </div>
    );
  }
  return (
    <>
      <button type="button" className="sp-open" onClick={() => setOpen(true)} aria-label={`Open ${photo.label}`}><img src={url} alt={photo.label} /></button>
      {open && <ImagePreviewModal src={url} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The photos of a job's checklist by section, each with its status. */
export default function StepPhotos({ photos }) {
  const sections = [...new Set(photos.map(p => p.section))];
  return sections.map(section => (
    <div key={section || 'all'} className="sp-section">
      {section && <h4>{section}</h4>}
      <div className="tp-photos">
        {photos.filter(p => p.section === section).map(photo => (
          <figure key={`${photo.slot}-${photo.device_id}`}>
            <div className="tp-thumb">
              {photo.uploaded ? <StepFile photo={photo} />
                : <span className="tk-muted">{photo.kind === 'csv' ? <FileSpreadsheet size={22} /> : <ImageIcon size={22} />}{photo.optional ? 'Optional, not added' : 'Not uploaded'}</span>}
            </div>
            <figcaption>{photo.label}<span className={`tk-status ${{ neutral: 'neutral', info: 'blue', success: 'green', warning: 'amber' }[PHOTO_STATUS[photo.status].tone]}`}>{PHOTO_STATUS[photo.status].label}</span></figcaption>
          </figure>
        ))}
      </div>
    </div>
  ));
}
