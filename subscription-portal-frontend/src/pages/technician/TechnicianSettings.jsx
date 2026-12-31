import { ChevronRight, LogOut } from 'lucide-react';
import DarkModeSwitch from '../../components/DarkModeSwitch';
import ProfileCard from '../../components/ProfileCard';
import NotificationSettings from './NotificationSettings';

/** Technician settings: profile with their photo, notifications, light / dark, and sign out. */
export default function TechnicianSettings({ onSignOut }) {
  return (
    <>
      <ProfileCard />
      <NotificationSettings />
      <DarkModeSwitch />
      <button type="button" className="tech-card tech-setting text-danger" onClick={onSignOut}>
        <LogOut size={20} /> <span>Sign out</span> <ChevronRight size={18} />
      </button>
    </>
  );
}
