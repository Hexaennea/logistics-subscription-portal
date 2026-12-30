import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Camera, Image as ImageIcon, X, Eye, Paperclip } from 'lucide-react';
import { compressImage } from '../utils/compressImage';
import { showAlert } from '../utils/alerts';

const IMAGE_URL_PATTERN = /\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i;
const isImageUrl = (url) => IMAGE_URL_PATTERN.test((url || '').split('?')[0]);

// Full-screen photo viewer (tap the dark area or ✕ to close)
export function ImagePreviewModal({ src, onClose }) {
  useEffect(() => {
    const handleKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [onClose]);

  return createPortal(
    <div
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 2000, backgroundColor: 'rgba(0,0,0,0.9)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px'
      }}
    >
      <button
        type="button"
        onClick={onClose}
        className="btn btn-light rounded-circle d-flex align-items-center justify-content-center"
        style={{ position: 'absolute', top: '16px', right: '16px', width: '44px', height: '44px' }}
        title="Close"
      >
        <X size={22} />
      </button>
      <img
        src={src}
        alt="Preview"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: '8px' }}
      />
    </div>,
    document.body
  );
}

// "View Uploaded File" button: photos open in the in-app viewer, other files (PDF/Excel) in a new tab
export function UploadedFileButton({ url, label = 'View Uploaded File' }) {
  const [showPreview, setShowPreview] = useState(false);
  if (!isImageUrl(url)) {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1">
        <Paperclip size={14} /> {label}
      </a>
    );
  }
  return (
    <>
      <button type="button" className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1" onClick={() => setShowPreview(true)}>
        <Eye size={14} /> View Photo
      </button>
      {showPreview && <ImagePreviewModal src={url} onClose={() => setShowPreview(false)} />}
    </>
  );
}

const hasCameraApi = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

const NO_CAMERA_MSG = 'No camera was found on this device. Please use "Gallery" to select a photo.';
const PERMISSION_MSG = 'Camera permission is blocked. Please allow camera access for this site in your browser settings, then tap "Take Photo" again.';
const CAMERA_IN_USE_MSG = 'The camera is being used by another app. Close that app and try again.';
const CAMERA_ERROR_MESSAGES = {
  NotFoundError: NO_CAMERA_MSG,
  DevicesNotFoundError: NO_CAMERA_MSG,
  OverconstrainedError: NO_CAMERA_MSG,
  NotAllowedError: PERMISSION_MSG,
  PermissionDeniedError: PERMISSION_MSG,
  SecurityError: PERMISSION_MSG,
  NotReadableError: CAMERA_IN_USE_MSG,
  TrackStartError: CAMERA_IN_USE_MSG,
};
const getCameraErrorMessage = (err) =>
  CAMERA_ERROR_MESSAGES[err?.name] || 'Unable to start the camera. Please try again or use "Gallery".';

// Live rear-camera view for an already-started stream; "Capture" hands back a JPEG File.
// The stream is stopped when the modal closes.
function CameraModal({ stream, onCapture, onClose }) {
  const videoRef = useRef(null);

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream;
    return () => stream.getTracks().forEach(t => t.stop());
  }, [stream]);

  const capture = () => {
    const video = videoRef.current;
    if (!video?.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    canvas.toBlob(blob => {
      if (blob) onCapture(new File([blob], `photo_${Date.now()}.jpg`, { type: 'image/jpeg', lastModified: Date.now() }));
    }, 'image/jpeg', 0.92);
  };

  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 2000, backgroundColor: '#000', display: 'flex', flexDirection: 'column' }}>
      <video ref={videoRef} autoPlay playsInline muted style={{ flex: 1, width: '100%', minHeight: 0, objectFit: 'contain' }} />
      <div className="d-flex justify-content-center align-items-center gap-4 p-3">
        <button type="button" className="btn btn-light rounded-circle d-flex align-items-center justify-content-center" style={{ width: '48px', height: '48px' }} onClick={onClose} title="Close">
          <X size={22} />
        </button>
        <button type="button" className="btn btn-primary rounded-circle d-flex align-items-center justify-content-center" style={{ width: '64px', height: '64px' }} onClick={capture} title="Capture">
          <Camera size={28} />
        </button>
      </div>
    </div>,
    document.body
  );
}

// Photo picker for technicians on phones: "Take Photo" opens the live rear camera,
// "Gallery" is the fallback. Selected photos are compressed before being handed to onChange.
// - value/onChange: the selected File (or null)
// - allowDocuments: gallery also accepts PDFs
// - multiple: gallery allows picking several files (each is passed to onSelectImmediate)
// - facing: the camera to open, 'environment' (rear) or 'user' (front)
// - cameraLabel / galleryLabel: the words on the two buttons
// - onSelectImmediate: if given, called with the file instead of showing a preview (e.g. "Replace Photo")
export default function PhotoInput({ value, onChange, disabled, allowDocuments = false, multiple = false, facing = 'environment', cameraLabel = 'Take Photo', galleryLabel = 'Gallery', onSelectImmediate }) {
  const [processing, setProcessing] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [cameraStream, setCameraStream] = useState(null);
  const startingCameraRef = useRef(false);
  const previewUrl = useMemo(
    () => (value && value.type?.startsWith('image/') ? URL.createObjectURL(value) : null),
    [value]
  );
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

  const handleFiles = async (files) => {
    if (!files.length) return;
    setProcessing(true);
    try {
      const prepared = await Promise.all(files.map(compressImage));
      if (onSelectImmediate) prepared.forEach(onSelectImmediate);
      else onChange(prepared[0]);
    } finally {
      setProcessing(false);
    }
  };

  const handleSelect = (e) => {
    const files = Array.from(e.target.files);
    e.target.value = ''; // allow picking the same file again
    handleFiles(files);
  };

  // Start the camera before opening the modal, so a missing camera or a denied
  // permission shows a clear message (requesting the stream triggers the browser's permission prompt).
  const openCamera = async (e) => {
    if (!hasCameraApi()) return; // let the label open the native capture input
    e.preventDefault();
    if (disabled || startingCameraRef.current) return;
    startingCameraRef.current = true;
    try {
      setCameraStream(await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing } }, audio: false }));
    } catch (err) {
      showAlert(getCameraErrorMessage(err));
    } finally {
      startingCameraRef.current = false;
    }
  };

  if (processing) {
    return (
      <div className="d-flex align-items-center gap-2 small text-muted py-2">
        <span className="spinner-border spinner-border-sm" /> Preparing photo...
      </div>
    );
  }

  if (value && !onSelectImmediate) {
    return (
      <div className="d-flex align-items-center gap-2 p-2 bg-white rounded-3 border">
        {previewUrl ? (
          <img
            src={previewUrl}
            alt="Selected"
            onClick={() => setShowPreview(true)}
            style={{ width: '56px', height: '56px', objectFit: 'cover', borderRadius: '6px', cursor: 'pointer' }}
          />
        ) : (
          <ImageIcon size={24} className="text-muted" />
        )}
        <div className="flex-grow-1 small text-truncate">
          <div className="fw-semibold text-truncate">{value.name}</div>
          <div className="text-muted">{(value.size / 1024).toFixed(0)} KB · ready to upload</div>
        </div>
        {previewUrl && (
          <button type="button" className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1" onClick={() => setShowPreview(true)} title="Preview">
            <Eye size={14} /> <span className="d-none d-sm-inline">Preview</span>
          </button>
        )}
        <button type="button" className="btn btn-sm btn-outline-danger d-flex align-items-center" onClick={() => onChange(null)} disabled={disabled} title="Remove">
          <X size={14} />
        </button>
        {showPreview && previewUrl && <ImagePreviewModal src={previewUrl} onClose={() => setShowPreview(false)} />}
      </div>
    );
  }

  const buttonClass = 'btn btn-sm d-flex align-items-center justify-content-center gap-2 mb-0 flex-grow-1';
  return (
    <div className="d-flex gap-2 flex-wrap">
      <label className={`${buttonClass} btn-primary ${disabled ? 'disabled' : ''}`} style={{ cursor: disabled ? 'not-allowed' : 'pointer', minHeight: '40px' }} onClick={openCamera}>
        <Camera size={16} />
        <span>{cameraLabel}</span>
        <input type="file" accept="image/*" capture={facing} className="d-none" disabled={disabled} onChange={handleSelect} />
      </label>
      <label className={`${buttonClass} btn-outline-secondary ${disabled ? 'disabled' : ''}`} style={{ cursor: disabled ? 'not-allowed' : 'pointer', minHeight: '40px' }}>
        <ImageIcon size={16} />
        <span>{galleryLabel}</span>
        <input type="file" multiple={multiple} accept={allowDocuments ? 'image/*,application/pdf' : 'image/*'} className="d-none" disabled={disabled} onChange={handleSelect} />
      </label>
      {cameraStream && (
        <CameraModal
          stream={cameraStream}
          onCapture={file => { setCameraStream(null); handleFiles([file]); }}
          onClose={() => setCameraStream(null)}
        />
      )}
    </div>
  );
}
