import { ChevronRight, LogOut } from 'lucide-react';
import DarkModeSwitch from '../../components/DarkModeSwitch';
import ProfileCard from '../../components/ProfileCard';

/** Technician settings: profile with their photo, light / dark, and sign out. */
export default function TechnicianSettings({ onSignOut }) {
  return (
    <>
      <ProfileCard />
      <DarkModeSwitch />
      <button type="button" className="tech-card tech-setting text-danger" onClick={onSignOut}>
        <LogOut size={20} /> <span>Sign out</span> <ChevronRight size={18} />
      </button>
    </>
  );
}
