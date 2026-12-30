import { useEffect, useRef, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { Camera, ChevronDown, ChevronRight, LogOut, Settings, ShieldCheck, UserRound } from 'lucide-react';
import { useAuth } from '../App';
import useMyProfile from '../hooks/useMyProfile';
import DarkModeSwitch from './DarkModeSwitch';
import { PhotoNote, ProfileRows } from './ProfileCard';
import StaffAvatar from './StaffAvatar';

/** Office staff: who is signed in, in the top bar, and the menu with their profile and settings. */
export default function ProfileMenu({ onSignOut }) {
  const { user } = useAuth();
  const { profile, photo, saving, note, addPhoto } = useMyProfile();
  const [open, setOpen] = useState(false);
  const menu = useRef(null);
  const close = () => setOpen(false);
  const me = { ...user, photo };

  useEffect(() => {
    if (!open) return undefined;
    const onOutside = (e) => { if (!menu.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const pickPhoto = (e) => {
    const [file] = e.target.files;
    e.target.value = ''; // allow picking the same file again
    if (file) addPhoto(file);
  };

  return (
    <div className="position-relative" ref={menu}>
      <button type="button" className="pm-trigger" onClick={() => setOpen(!open)} title="Profile" aria-haspopup="true" aria-expanded={open}>
        <StaffAvatar user={me} />
        <span className="d-block text-start navbar-user-text" style={{ lineHeight: 1.2 }}>
          <span className="d-block fw-bold text-truncate navbar-user-name" style={{ fontSize: '0.85rem', maxWidth: '100px' }}>{user?.name}</span>
          <span className="d-block text-muted" style={{ fontSize: '0.7rem' }}>{user?.role}</span>
        </span>
        <ChevronDown size={16} className="pm-chevron" />
      </button>

      {open && (
        <div className="profile-dropdown pm-menu">
          <div className="pm-scroll">
            <div className="ts-head">
              <div className="ts-photo">
                <StaffAvatar user={me} />
                <label className={saving ? 'is-saving' : ''} title={photo ? 'Change photo' : 'Add photo'}>
                  {saving ? <span className="spinner-border spinner-border-sm" /> : <Camera size={15} />}
                  <input type="file" accept="image/*" className="visually-hidden" disabled={saving} onChange={pickPhoto} aria-label={photo ? 'Change photo' : 'Add photo'} />
                </label>
              </div>
              <div className="pm-who">
                <strong>{user?.name}</strong>
                <span>{user?.email}</span>
                <span className="pm-role"><ShieldCheck size={14} /> {user?.role}</span>
              </div>
            </div>
            <PhotoNote note={note} />
            <ProfileRows user={user} joined={profile?.created_at} />
            <nav className="pm-group" aria-label="My account">
              <NavLink to="/my-profile" className="pm-item" onClick={close}><UserRound size={18} /> <span>My Profile</span> <ChevronRight size={16} /></NavLink>
              <NavLink to="/settings" className="pm-item" onClick={close}><Settings size={18} /> <span>Settings</span> <ChevronRight size={16} /></NavLink>
            </nav>
            <div className="pm-group"><DarkModeSwitch className="pm-item" /></div>
            <div className="pm-group">
              <button type="button" className="pm-item text-danger" onClick={() => { close(); onSignOut(); }}><LogOut size={18} /> <span>Sign out</span></button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
