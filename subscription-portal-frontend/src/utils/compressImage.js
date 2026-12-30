// Shrinks phone camera photos before upload (typically 4-12 MB -> ~200-500 KB).
// Non-images (PDF, Excel) and anything that fails to decode are returned unchanged.
const MAX_DIMENSION = 1600;
const JPEG_QUALITY = 0.8;

const loadImage = (file) => new Promise((resolve, reject) => {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
  img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
  img.src = url;
});

export async function compressImage(file, { maxDimension = MAX_DIMENSION } = {}) {
  if (!file || !file.type || !file.type.startsWith('image/') || file.type === 'image/gif') return file;

  try {
    // Browsers apply the photo's EXIF rotation when decoding, so portrait shots stay upright
    const img = await loadImage(file);
    const scale = Math.min(1, maxDimension / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.round(img.naturalWidth * scale);
    const height = Math.round(img.naturalHeight * scale);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(img, 0, 0, width, height);

    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
    if (!blob || blob.size >= file.size) return file;

    const baseName = (file.name || 'photo').replace(/\.[^.]+$/, '');
    return new File([blob], `${baseName}.jpg`, { type: 'image/jpeg', lastModified: Date.now() });
  } catch (err) {
    console.warn('Image compression skipped:', err);
    return file;
  }
}
