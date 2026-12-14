// INKBOUND SURVEY — every sound is synthesised with WebAudio.
// No audio files, no network. A quiet parchment-room pad under
// pen-scratch steps, bow twangs, inkfire booms and stamp thuds.

let ctx = null;
let master = null;
let muted = false;
let padNodes = null;

export function ensureAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return ctx; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.5;
  master.connect(ctx.destination);
  startPad();
  return ctx;
}

export function setMuted(m) {
  muted = m;
  if (master) master.gain.value = m ? 0 : 0.5;
}
export function isMuted() { return muted; }

function startPad() {
  // Two detuned triangles through a slow-breathing lowpass: the
  // sound of a quiet map room at night.
  const g = ctx.createGain(); g.gain.value = 0.035;
  const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 520;
  const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
  const lfoG = ctx.createGain(); lfoG.gain.value = 180;
  lfo.connect(lfoG); lfoG.connect(f.frequency);
  const notes = [110, 164.81, 220];
  const oscs = notes.map((hz, i) => {
    const o = ctx.createOscillator();
    o.type = i === 2 ? 'sine' : 'triangle';
    o.frequency.value = hz;
    o.detune.value = i * 4 - 4;
    o.connect(f); o.start();
    return o;
  });
  f.connect(g); g.connect(master);
  lfo.start();
  padNodes = { oscs, lfo, g };
}

function tone({ type = 'sine', from = 440, to = null, dur = 0.15, vol = 0.2, delay = 0 }) {
  if (!ctx || muted) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(from, t);
  if (to !== null) o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + dur + 0.05);
}

function noise({ dur = 0.2, vol = 0.2, freq = 1200, q = 0.8, type = 'bandpass', delay = 0, sweepTo = null }) {
  if (!ctx || muted) return;
  const t = ctx.currentTime + delay;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource(); src.buffer = buf;
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
  if (sweepTo !== null) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f); f.connect(g); g.connect(master);
  src.start(t);
}

export const sfx = {
  select() { tone({ type: 'triangle', from: 660, to: 880, dur: 0.09, vol: 0.12 }); },
  cursor() { noise({ dur: 0.04, vol: 0.05, freq: 2600, q: 2 }); },
  step() { noise({ dur: 0.07, vol: 0.09, freq: 900, q: 1.2 }); },       // pen scratch
  deny() { tone({ type: 'square', from: 160, to: 110, dur: 0.14, vol: 0.08 }); },
  sword() { noise({ dur: 0.16, vol: 0.22, freq: 3400, q: 3, sweepTo: 700 }); tone({ type: 'triangle', from: 220, to: 90, dur: 0.14, vol: 0.16 }); },
  bow() { tone({ type: 'sawtooth', from: 900, to: 240, dur: 0.16, vol: 0.07 }); noise({ dur: 0.12, vol: 0.1, freq: 2000, sweepTo: 500 }); },
  magic() { tone({ type: 'sine', from: 320, to: 1180, dur: 0.32, vol: 0.16 }); tone({ type: 'triangle', from: 160, to: 590, dur: 0.32, vol: 0.1 }); },
  boom() { noise({ dur: 0.5, vol: 0.34, freq: 420, q: 0.6, type: 'lowpass', sweepTo: 60 }); tone({ type: 'sine', from: 130, to: 38, dur: 0.45, vol: 0.3 }); },
  heal() { [523, 659, 784].forEach((hz, i) => tone({ type: 'sine', from: hz, dur: 0.28, vol: 0.11, delay: i * 0.09 })); },
  rally() { [392, 523, 659].forEach((hz, i) => tone({ type: 'triangle', from: hz, dur: 0.3, vol: 0.13, delay: i * 0.08 })); },
  hurt() { tone({ type: 'square', from: 200, to: 80, dur: 0.16, vol: 0.1 }); },
  miss() { noise({ dur: 0.14, vol: 0.1, freq: 1500, sweepTo: 3200 }); },
  death() { tone({ type: 'sawtooth', from: 340, to: 45, dur: 0.55, vol: 0.13 }); noise({ dur: 0.4, vol: 0.12, freq: 600, type: 'lowpass', sweepTo: 90 }); },
  stamp() { noise({ dur: 0.22, vol: 0.3, freq: 300, type: 'lowpass' }); tone({ type: 'sine', from: 90, to: 40, dur: 0.3, vol: 0.32 }); },
  turn() { tone({ type: 'triangle', from: 440, dur: 0.16, vol: 0.12 }); tone({ type: 'triangle', from: 587, dur: 0.22, vol: 0.12, delay: 0.13 }); },
  enemyTurn() { tone({ type: 'triangle', from: 311, dur: 0.18, vol: 0.12 }); tone({ type: 'triangle', from: 233, dur: 0.26, vol: 0.12, delay: 0.14 }); },
  victory() { [523, 659, 784, 1047].forEach((hz, i) => tone({ type: 'triangle', from: hz, dur: 0.42, vol: 0.15, delay: i * 0.14 })); },
  defeat() { [392, 330, 262, 196].forEach((hz, i) => tone({ type: 'triangle', from: hz, dur: 0.5, vol: 0.14, delay: i * 0.2 })); },
};
