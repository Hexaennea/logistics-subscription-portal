import { useRef } from 'react';
import { createPortal } from 'react-dom';

// The document title becomes the default file name in the browser's "Save as PDF"
const withTitle = (html, title) => {
  const titleTag = `<title>${String(title).replace(/[<>&]/g, '')}</title>`;
  if (/<title>[\s\S]*?<\/title>/i.test(html)) return html.replace(/<title>[\s\S]*?<\/title>/i, titleTag);
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, match => `${match}${titleTag}`);
  return `${titleTag}${html}`;
};

// "Customer Name - INV-001", without characters a file name cannot hold
const buildFileName = (customerName, title) =>
  [customerName, title].filter(Boolean).join(' - ').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Invoice';

// Shows the invoice with Print and Download. Both open the browser's print dialog;
// Download is saved from there with "Save as PDF". While `loading`, it opens with a spinner.
export default function InvoiceViewer({ html, loading = false, title, customerName, onClose }) {
  const frameRef = useRef(null);
  if (!html && !loading) return null;

  const fileName = buildFileName(customerName, title);

  // The browser names the saved PDF after the page title, so it is switched for the print and put back after
  const print = () => {
    const win = frameRef.current?.contentWindow;
    if (!win) return;
    const pageTitle = document.title;
    const restore = () => { document.title = pageTitle; };
    document.title = fileName;
    win.document.title = fileName;
    win.addEventListener('afterprint', restore, { once: true });
    win.print();
    setTimeout(restore, 2000); // in case afterprint never fires
  };

  return createPortal(
    <>
      <div className="modal-backdrop fade show" style={{ zIndex: 1040, backgroundColor: 'rgba(0,0,0,0.5)' }}></div>
      <div className="modal fade show d-block" tabIndex="-1" style={{ zIndex: 1050 }} onClick={e => e.target === e.currentTarget && onClose()}>
        <div className="modal-dialog modal-xl modal-dialog-centered modal-fullscreen-sm-down" style={{ maxWidth: '1000px' }}>
          <div className="modal-content overflow-hidden border-0 shadow-lg rounded-3">
            <div className="modal-header py-2 px-3">
              <h5 className="modal-title fs-6 fw-semibold m-0">{title}</h5>
              <div className="ms-auto d-flex align-items-center gap-2">
                <button type="button" className="btn btn-sm btn-outline-secondary px-3" onClick={print} disabled={loading}>Print</button>
                <button type="button" className="btn btn-sm btn-primary px-3" onClick={print} disabled={loading} title='Choose "Save as PDF" in the print dialog'>Download</button>
                <button type="button" className="btn-close ms-2" onClick={onClose} aria-label="Close"></button>
              </div>
            </div>
            <div className="modal-body p-0" style={{ height: '80vh', backgroundColor: '#e5e7eb' }}>
              {loading ? (
                <div className="h-100 d-flex flex-column align-items-center justify-content-center text-muted">
                  <div className="spinner-border text-primary mb-3" role="status"></div>
                  <span className="small fw-semibold">Loading invoice...</span>
                </div>
              ) : (
                <iframe ref={frameRef} srcDoc={withTitle(html, fileName)} style={{ width: '100%', height: '100%', border: 'none', backgroundColor: '#fff' }} title={title} />
              )}
            </div>
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}
