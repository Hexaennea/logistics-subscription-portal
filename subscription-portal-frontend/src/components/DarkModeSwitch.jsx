import { Moon } from 'lucide-react';
import { useTheme } from '../App';

/** "Use dark mode" with an on / off switch. */
export default function DarkModeSwitch({ className = 'tech-card' }) {
  const { theme, toggleTheme } = useTheme();
  return (
    <label className={`${className} tech-setting form-switch`}>
      <Moon size={20} /> <span>Use dark mode</span>
      <input type="checkbox" role="switch" className="form-check-input" checked={theme === 'dark'} onChange={toggleTheme} />
    </label>
  );
}
