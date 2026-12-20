// Order-success chime generated with the Web Audio API (no audio file needed).
let ctx = null;
const KEY = 'wcc_sound';
const played = new Set();
export const soundOn = () => localStorage.getItem(KEY) !== 'off';
export const setSoundOn = on => localStorage.setItem(KEY, on ? 'on' : 'off');

// Browsers only allow audio after a tap; any tap in the app unlocks it.
export function unlockAudio() {
  try {
    if (!ctx) { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return; ctx = new AC(); }
    if (ctx.state === 'suspended') ctx.resume();
  } catch { /* audio is optional */ }
}
['pointerdown', 'keydown', 'touchstart'].forEach(ev => document.addEventListener(ev, unlockAudio, { passive: true }));

function note(freq, start, dur, peak) {
  const o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain();
  o.type = 'sine'; o.frequency.value = freq; o2.type = 'triangle'; o2.frequency.value = freq * 2;
  const g2 = ctx.createGain(); g2.gain.value = 0.18;
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(peak, start + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  o.connect(g); o2.connect(g2); g2.connect(g); g.connect(ctx.destination);
  o.start(start); o2.start(start); o.stop(start + dur + 0.05); o2.stop(start + dur + 0.05);
}
// Plays once per order id. Returns true if a sound was started.
export function playSuccess(orderId, { force = false } = {}) {
  if (!force) {
    if (!soundOn()) return false;
    if (orderId) { if (played.has(orderId)) return false; played.add(orderId); }
  }
  unlockAudio(); if (!ctx) return false;
  const t = ctx.currentTime + 0.02;
  note(659.25, t, 0.45, 0.14);          // E5
  note(880.0, t + 0.12, 0.5, 0.14);     // A5
  note(1318.5, t + 0.26, 0.8, 0.12);    // E6
  return true;
}
