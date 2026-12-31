// The sound of a new job. It is made here, so there is no sound file to load on a slow connection.
const STORAGE_KEY = 'technician_job_sound';
const NOTES = [[880, 0], [1175, 0.16], [1568, 0.32]]; // [frequency, start in seconds]
const ROUNDS = 2;
const ROUND_SECONDS = 0.95;
const LATE_MS = 15000; // a tap later than this doesn't ring for an old job any more

let audio = null;

export const isSoundOn = () => localStorage.getItem(STORAGE_KEY) !== 'off';
export const setSoundOn = (on) => localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off');

/** Browsers allow sound only after a tap or click on the page: call this from one. */
export function unlockSound() {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) return;
  audio ??= new AudioContext();
  if (audio.state !== 'running') audio.resume().catch(() => {});
}

function playNote(frequency, start) {
  const tone = audio.createOscillator();
  const volume = audio.createGain();
  tone.type = 'triangle';
  tone.frequency.value = frequency;
  volume.gain.setValueAtTime(0.0001, start);
  volume.gain.exponentialRampToValueAtTime(0.6, start + 0.02);
  volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.45);
  tone.connect(volume).connect(audio.destination);
  tone.start(start);
  tone.stop(start + 0.5);
}

/** Rings and vibrates, unless the technician turned the sound off. */
export async function playJobSound() {
  if (!isSoundOn()) return;
  if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.([300, 150, 300]);
  unlockSound();
  if (!audio) return;
  const asked = Date.now();
  try {
    if (audio.state !== 'running') await audio.resume(); // waits for the first tap
    if (Date.now() - asked > LATE_MS) return;
    for (let round = 0; round < ROUNDS; round += 1) {
      NOTES.forEach(([frequency, start]) => playNote(frequency, audio.currentTime + round * ROUND_SECONDS + start));
    }
  } catch (err) {
    console.warn('Job sound not played:', err.message);
  }
}
