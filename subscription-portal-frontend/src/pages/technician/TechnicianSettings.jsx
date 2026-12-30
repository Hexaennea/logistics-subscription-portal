import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { CalendarDays, Camera, ChevronRight, CircleAlert, CircleCheck, LogOut, Mail, Moon, ShieldCheck, Trash2, UserRound } from 'lucide-react';
import { useAuth, useTheme } from '../../App';
import { API_URL } from '../../config';
import PhotoInput from '../../components/PhotoInput';
import StaffAvatar from '../../components/StaffAvatar';
import { compressImage } from '../../utils/compressImage';
import { errorMessage, joinedDate } from './jobHelpers';

const PHOTO_URL = `${API_URL}/auth/me/photo`;
const config = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });

/** Technician settings: profile with their photo, light / dark, and sign out. */
export default function TechnicianSettings({ onSignOut }) {
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [profile, setProfile] = useState(null); // { photo, created_at, is_online }
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState(null); // { text, error }: what happened with the photo
  const buttons = useRef(null);
  const photo = profile?.photo || null;

  useEffect(() => {
    let active = true;
    axios.get(`${API_URL}/auth/me/profile`, config())
      .then(res => { if (active) setProfile(res.data); })
      .catch(err => console.error('Failed to load the profile', err));
    // The Online / Offline switch in the top bar
    const onOnline = (e) => setProfile(p => p && { ...p, is_online: e.detail });
    window.addEventListener('technician-online', onOnline);
    return () => { active = false; window.removeEventListener('technician-online', onOnline); };
  }, []);

  useEffect(() => {
    if (!note || note.error) return undefined;
    const timer = setTimeout(() => setNote(null), 5000);
    return () => clearTimeout(timer);
  }, [note]);

  const save = async (request, done, failed) => {
    setSaving(true);
    setNote(null);
    try {
      const { data } = await request();
      setProfile(p => ({ ...p, photo: data.photo }));
      setNote({ text: done });
    } catch (err) {
      setNote({ text: `${failed}. ${errorMessage(err, 'Please try again.')}`, error: true });
    } finally {
      setSaving(false);
    }
  };
  const addPhoto = (file) => save(async () => {
    const form = new FormData();
    form.append('photo', await compressImage(file, { maxDimension: 512 }));
    return axios.put(PHOTO_URL, form, config());
  }, photo ? 'Profile photo updated successfully' : 'Profile photo added successfully', 'Photo not saved');
  const removePhoto = () => save(() => axios.delete(PHOTO_URL, config()), 'Profile photo removed', 'Photo not removed');

  return (
    <>
      <section className="tech-card ts-profile">
        <div className="ts-head">
          <div className="ts-photo">
            <StaffAvatar user={{ ...user, photo }} />
            <button type="button" disabled={saving} onClick={() => buttons.current?.querySelector('label')?.click()} aria-label={photo ? 'Change photo' : 'Add photo'}><Camera size={16} /></button>
          </div>
          <div className="ts-who">
            {profile && <span className={`tech-status ${profile.is_online ? 'success' : ''}`}>{profile.is_online ? 'Online' : 'Offline'}</span>}
            <h2>{user?.name}</h2>
            <p><UserRound size={16} /> {user?.role}</p>
          </div>
        </div>
        <div role="status">
          {note && <div className={`ts-note ${note.error ? 'is-error' : ''}`}>{note.error ? <CircleAlert size={18} /> : <CircleCheck size={18} />} {note.text}</div>}
        </div>

        <h3>Profile Photo</h3>
        <div ref={buttons} className="ts-buttons">
          {saving ? <div className="d-flex align-items-center gap-2 small text-muted py-2" role="status"><span className="spinner-border spinner-border-sm" /> Saving…</div>
            : <PhotoInput facing="user" cameraLabel={photo ? 'Change Photo' : 'Take Photo'} galleryLabel="Choose from Gallery" onSelectImmediate={addPhoto} />}
        </div>
        {photo && <button type="button" className="ts-remove" disabled={saving} onClick={removePhoto}><Trash2 size={18} /> <span>Remove Photo</span></button>}

        <dl className="tech-rows">
          <div><dt><Mail size={18} /> Email</dt><dd className="text-break">{user?.email || '—'}</dd></div>
          <div><dt><ShieldCheck size={18} /> Role</dt><dd>{user?.role}</dd></div>
          <div><dt><CalendarDays size={18} /> Joined On</dt><dd>{joinedDate(profile?.created_at)}</dd></div>
        </dl>
      </section>
      <label className="tech-card tech-setting form-switch">
        <Moon size={20} /> <span>Use dark mode</span>
        <input type="checkbox" role="switch" className="form-check-input" checked={theme === 'dark'} onChange={toggleTheme} />
      </label>
      <button type="button" className="tech-card tech-setting text-danger" onClick={onSignOut}>
        <LogOut size={20} /> <span>Sign out</span> <ChevronRight size={18} />
      </button>
    </>
  );
}
