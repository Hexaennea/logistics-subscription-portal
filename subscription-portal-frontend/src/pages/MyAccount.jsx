import { ChevronRight, LogOut } from 'lucide-react';
import DarkModeSwitch from '../components/DarkModeSwitch';
import ProfileCard from '../components/ProfileCard';

/** Office staff: their own profile, opened from the profile menu. */
export function MyProfile() {
  return <div className="my-account"><ProfileCard /></div>;
}

/** Office staff: light / dark, and sign out. */
export function MySettings({ onSignOut }) {
  return (
    <div className="my-account">
      <DarkModeSwitch />
      <button type="button" className="tech-card tech-setting text-danger" onClick={onSignOut}>
        <LogOut size={20} /> <span>Sign out</span> <ChevronRight size={18} />
      </button>
    </div>
  );
}
