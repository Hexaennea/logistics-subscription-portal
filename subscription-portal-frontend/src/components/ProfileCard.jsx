import { useRef } from 'react';
import { CalendarDays, Camera, CircleAlert, CircleCheck, Mail, ShieldCheck, Trash2, UserRound } from 'lucide-react';
import { useAuth } from '../App';
import useMyProfile from '../hooks/useMyProfile';
import { joinedDate } from '../pages/technician/jobHelpers';
import { TECHNICIAN_ROLE } from '../navigation';
import PhotoInput from './PhotoInput';
import StaffAvatar from './StaffAvatar';

/** What happened with the photo: saved, removed or failed. */
export function PhotoNote({ note }) {
  return (
    <div role="status">
      {note && <div className={`ts-note ${note.error ? 'is-error' : ''}`}>{note.error ? <CircleAlert size={18} /> : <CircleCheck size={18} />} {note.text}</div>}
    </div>
  );
}

export function ProfileRows({ user, joined }) {
  return (
    <dl className="tech-rows">
      <div><dt><Mail size={18} /> Email</dt><dd className="text-break">{user?.email || '—'}</dd></div>
      <div><dt><ShieldCheck size={18} /> Role</dt><dd>{user?.role}</dd></div>
      <div><dt><CalendarDays size={18} /> Joined On</dt><dd>{joinedDate(joined)}</dd></div>
    </dl>
  );
}

/** The signed-in user's profile, with adding, changing and removing their photo. */
export default function ProfileCard() {
  const { user } = useAuth();
  const { profile, photo, saving, note, addPhoto, removePhoto } = useMyProfile();
  const buttons = useRef(null);

  return (
    <section className="tech-card ts-profile">
      <div className="ts-head">
        <div className="ts-photo">
          <StaffAvatar user={{ ...user, photo }} />
          <button type="button" disabled={saving} onClick={() => buttons.current?.querySelector('label')?.click()} aria-label={photo ? 'Change photo' : 'Add photo'}><Camera size={16} /></button>
        </div>
        <div className="ts-who">
          {profile && user?.role === TECHNICIAN_ROLE && <span className={`tech-status ${profile.is_online ? 'success' : ''}`}>{profile.is_online ? 'Online' : 'Offline'}</span>}
          <h2>{user?.name}</h2>
          <p><UserRound size={16} /> {user?.role}</p>
        </div>
      </div>
      <PhotoNote note={note} />

      <h3>Profile Photo</h3>
      <div ref={buttons} className="ts-buttons">
        {saving ? <div className="d-flex align-items-center gap-2 small text-muted py-2" role="status"><span className="spinner-border spinner-border-sm" /> Saving…</div>
          : <PhotoInput facing="user" cameraLabel={photo ? 'Change Photo' : 'Take Photo'} galleryLabel="Choose from Gallery" onSelectImmediate={addPhoto} />}
      </div>
      {photo && <button type="button" className="ts-remove" disabled={saving} onClick={removePhoto}><Trash2 size={18} /> <span>Remove Photo</span></button>}
      <ProfileRows user={user} joined={profile?.created_at} />
    </section>
  );
}
