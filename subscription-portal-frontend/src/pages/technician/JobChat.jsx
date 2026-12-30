import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Paperclip, Phone, Send, X } from 'lucide-react';
import { useAuth } from '../../App';
import { JobStatus } from './TechnicianUi';
import { errorMessage, formatDate, getJob, jobStatus, markMessagesRead, sendMessage, vehicleName } from './jobHelpers';
import '../../tickets.css';

const MAX_FILE_MB = 10;
const REFRESH_MS = 10000;

// The database saves India time and it arrives as "…Z", so it is shown in UTC to keep it as saved
const sentAt = (value) => new Date(value).toLocaleString('en-IN', { timeZone: 'UTC', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true });
// Files are stored as "<id>_<name>"
const fileName = (url) => {
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').pop()).replace(/^[0-9a-f-]{36}_/i, '');
  } catch {
    return 'File';
  }
};

function Attachment({ url, onLoad }) {
  const [src] = useState(url); // the link is new on every refresh; the picture is loaded once
  const name = fileName(url);
  return (
    <a href={url} target="_blank" rel="noreferrer">
      {/\.(jpe?g|png|gif|webp)$/i.test(name) ? <img src={src} alt={name} onLoad={onLoad} /> : <><Paperclip size={13} /> {name}</>}
    </a>
  );
}

/** Only the chat of a job, over the job's own screen: Back returns to the step that was open. */
export default function JobChat({ job, onClose }) {
  const { user } = useAuth();
  const [messages, setMessages] = useState(job.messages || []);
  const [text, setText] = useState('');
  const [file, setFile] = useState(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const listEnd = useRef(null);
  const isMine = (m) => String(m.sender_id) === String(user?.id);
  const unread = messages.filter(m => !isMine(m) && !m.read_at).length;

  const load = useCallback(async () => {
    try {
      setMessages((await getJob(job.id)).messages || []);
    } catch (err) {
      console.error('Failed to load the messages', err);
    }
  }, [job.id]);

  useEffect(() => {
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (unread > 0) markMessagesRead(job.id).catch(err => console.error('Failed to mark messages as read', err));
  }, [unread, job.id]);

  const toLatest = () => { listEnd.current?.scrollIntoView({ block: 'end' }); };
  useEffect(toLatest, [messages.length]);

  const pickFile = (e) => {
    const picked = e.target.files[0] || null;
    e.target.value = ''; // so the same file can be picked again
    if (!picked) return;
    if (picked.size > MAX_FILE_MB * 1024 * 1024) {
      setError(`Files can be up to ${MAX_FILE_MB} MB`);
      return;
    }
    setError('');
    setFile(picked);
  };

  const send = async (e) => {
    e.preventDefault();
    if (sending || (!text.trim() && !file)) return;
    setSending(true);
    setError('');
    try {
      await sendMessage(job.id, text.trim(), file);
      setText('');
      setFile(null);
      await load();
    } catch (err) {
      setError(errorMessage(err, 'Could not send the message'));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="tech-chat" role="dialog" aria-modal="true" aria-label="Chat">
      <header className="tech-job-header">
        <button type="button" className="tech-icon-btn" onClick={onClose} aria-label="Back"><ArrowLeft size={20} /></button>
        <h2>Chat</h2>
        {job.customer_phone && <a className="tech-icon-btn call" href={`tel:${job.customer_phone}`} aria-label={`Call ${job.customer_name}`}><Phone size={18} /></a>}
      </header>
      <section className="tech-chat-job">
        <div className="d-flex align-items-center justify-content-between gap-2">
          <strong className="text-truncate">{job.customer_name}</strong>
          <JobStatus status={jobStatus(job)} />
        </div>
        <small>{vehicleName(job)} · Due {formatDate(job.eta)}</small>
        <small>Technician: {job.technician_name || '—'}</small>
      </section>
      <div className="tech-body">
        {messages.length === 0 && <p className="text-muted text-center py-5 mb-0">No messages yet. Start the conversation!</p>}
        <ul className="tp-chat">
          {messages.map(m => (
            <li key={m.id} className={isMine(m) ? 'mine' : ''}>
              <small>{isMine(m) ? 'You' : m.sender_name} · {sentAt(m.created_at)}</small>
              {m.message && <p>{m.message}</p>}
              {m.attachment && <Attachment url={m.attachment} onLoad={toLatest} />}
            </li>
          ))}
        </ul>
        <div ref={listEnd} />
      </div>
      <form className="tech-chat-form" onSubmit={send}>
        {file && <div className="tp-file"><Paperclip size={13} /> <span className="text-truncate">{file.name}</span><button type="button" onClick={() => setFile(null)} disabled={sending} aria-label="Remove file"><X size={16} /></button></div>}
        {error && <p className="text-danger small mb-2" role="alert">{error}</p>}
        <div className="d-flex gap-2">
          <label className="btn btn-outline-secondary mb-0" title="Attach a file"><Paperclip size={18} /><input type="file" className="visually-hidden" onChange={pickFile} disabled={sending} aria-label="Attach a file" /></label>
          <input className="form-control" value={text} onChange={e => setText(e.target.value)} placeholder="Type a message" aria-label="Message" />
          <button type="submit" className="btn btn-primary" disabled={sending || (!text.trim() && !file)} aria-label="Send">{sending ? <span className="spinner-border spinner-border-sm" /> : <Send size={18} />}</button>
        </div>
      </form>
    </div>
  );
}
