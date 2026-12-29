import { useState } from 'react';
import { FlaskConical } from 'lucide-react';
import { errorMessage, setSimulator } from './jobHelpers';

/** Testing only: the simulated device of this job, and switches for what it reports. Not shown with real data. */
export default function SimulatorCard({ jobId, data, only }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const simulator = data.live?.simulator;
  const switches = simulator?.switches.filter(s => only.includes(s.key)) || [];
  if (switches.length === 0) return null;

  const change = async (key, value) => {
    setBusy(true);
    setError('');
    try {
      await setSimulator(jobId, key, value);
      await data.reload();
    } catch (err) {
      setError(errorMessage(err, 'Could not change the simulator'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="tech-card tech-card-body tech-simulator" aria-label="Simulator">
      <h3><FlaskConical size={18} /> Simulator</h3>
      <p className="text-muted small">Test data, not the real device{simulator.devices.length > 0 && `: ${simulator.devices.join(', ')}`}. Change what it reports:</p>
      {switches.map(({ key, label, on, off, value }) => (
        <div key={key} className="tech-simulator-row" role="group" aria-label={label}>
          <span>{label}</span>
          <div className="btn-group btn-group-sm">
            {[[true, on], [false, off]].map(([option, text]) => (
              <button key={text} type="button" className={`btn ${value === option ? 'btn-primary' : 'btn-outline-secondary'}`} aria-pressed={value === option} disabled={busy} onClick={() => { if (value !== option) change(key, option); }}>{text}</button>
            ))}
          </div>
        </div>
      ))}
      {error && <p className="text-danger small mb-0 mt-2" role="alert">{error}</p>}
    </section>
  );
}
