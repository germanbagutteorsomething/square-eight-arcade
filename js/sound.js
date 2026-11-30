// Procedural Web Audio sound effects: no audio files.
let ctx = null;
let enabled = true;
export const setSoundEnabled = (v) => { enabled = !!v; };

function ac() {
  if (!ctx) {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    ctx = new C();
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function tone(freq, dur, { type = 'sine', gain = 0.12, slide = 0, delay = 0 } = {}) {
  const a = ac(); if (!a) return;
  const t0 = a.currentTime + delay;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t0);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(a.destination);
  o.start(t0); o.stop(t0 + dur + 0.02);
}

function noise(dur, { gain = 0.1, freq = 1800, q = 1, delay = 0 } = {}) {
  const a = ac(); if (!a) return;
  const t0 = a.currentTime + delay;
  const buf = a.createBuffer(1, Math.ceil(a.sampleRate * dur), a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  const src = a.createBufferSource(); src.buffer = buf;
  const f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  const g = a.createGain(); g.gain.value = gain;
  src.connect(f).connect(g).connect(a.destination);
  src.start(t0);
}

const SOUNDS = {
  move: () => { noise(0.06, { gain: 0.18, freq: 900, q: 2 }); tone(180, 0.07, { type: 'triangle', gain: 0.1, slide: -60 }); },
  capture: () => { noise(0.1, { gain: 0.26, freq: 1200, q: 1.2 }); tone(140, 0.12, { type: 'triangle', gain: 0.16, slide: -50 }); },
  castle: () => { SOUNDS.move(); setTimeout(SOUNDS.move, 110); },
  check: () => { tone(660, 0.12, { type: 'square', gain: 0.07 }); tone(880, 0.14, { type: 'square', gain: 0.07, delay: 0.1 }); },
  promote: () => { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.12, { type: 'triangle', gain: 0.09, delay: i * 0.07 })); },
  illegal: () => tone(110, 0.14, { type: 'sawtooth', gain: 0.07 }),
  win: () => { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.22, { type: 'triangle', gain: 0.1, delay: i * 0.12 })); },
  lose: () => { [392, 330, 262].forEach((f, i) => tone(f, 0.3, { type: 'triangle', gain: 0.1, delay: i * 0.16 })); },
  draw: () => { tone(440, 0.25, { gain: 0.08 }); tone(440, 0.25, { gain: 0.08, delay: 0.28 }); },
  correct: () => { tone(740, 0.1, { type: 'triangle', gain: 0.09 }); tone(988, 0.16, { type: 'triangle', gain: 0.09, delay: 0.09 }); },
  toast: () => tone(880, 0.12, { type: 'sine', gain: 0.06 }),
};

export function play(name) {
  if (!enabled) return;
  try { SOUNDS[name]?.(); } catch { /* audio is best-effort */ }
}
