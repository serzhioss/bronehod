// Звук «Бронехода»: синтез эффектов в WebAudio (выстрел по калибру, броня, рикошет, взрыв, мотор),
// голос экипажа (Silero TTS + эффект ТПУ, audio/voice) и музыка (AIAudio / ACE-Step, audio/music).
const A = {
  ctx: null, master: null, sfx: null, voice: null, music: null,
  sound: true, musicOn: true, voices: {}, voiceBusy: 0, cool: {}, engine: null, track: null, tracks: {},
};
export default A;

const noiseBuf = (len) => {
  const b = A.ctx.createBuffer(1, Math.ceil(A.ctx.sampleRate * len), A.ctx.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
};
let NOISE = null;

A.unlock = function () {
  if (A.ctx) { if (A.ctx.state === 'suspended') A.ctx.resume(); return; }
  try {
    A.ctx = new (window.AudioContext || window.webkitAudioContext)();
    A.master = A.ctx.createGain(); A.master.connect(A.ctx.destination);
    const comp = A.ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4; comp.connect(A.master);
    A.sfx = A.ctx.createGain(); A.sfx.gain.value = 0.8; A.sfx.connect(comp);
    A.voice = A.ctx.createGain(); A.voice.gain.value = 1.0; A.voice.connect(A.master);
    NOISE = noiseBuf(2);
    loadVoices();
  } catch (e) { A.ctx = null; }
};

A.setSound = on => { A.sound = on; if (!on) A.engineStop(); };
A.setMusic = on => { A.musicOn = on; if (!on) A.playMusic(null); else if (A.want) A.playMusic(A.want); };

// ---------- кирпичики синтеза ----------
function out(x = 0, vol = 1) {
  const g = A.ctx.createGain(); g.gain.value = vol;
  if (A.ctx.createStereoPanner) { const p = A.ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, x)); g.connect(p).connect(A.sfx); }
  else g.connect(A.sfx);
  return g;
}
function noise(dest, t, dur, type, f0, f1, v0, q = 0.8) {
  const s = A.ctx.createBufferSource(); s.buffer = NOISE; s.loop = true;
  const f = A.ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  const g = A.ctx.createGain(); g.gain.setValueAtTime(v0, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f).connect(g).connect(dest); s.start(t, Math.random()); s.stop(t + dur + 0.05);
}
function tone(dest, t, dur, type, f0, f1, v0, attack = 0.003) {
  const o = A.ctx.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  const g = A.ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v0, t + attack); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(dest); o.start(t); o.stop(t + dur + 0.05);
}

// ---------- эффекты ----------
// cal: 0 — лёгкое орудие, 1 — тяжёлое
A.shot = function (pan, vol, cal = 0.5) {
  if (!A.ok(vol)) return;
  const t = A.ctx.currentTime, d = out(pan, vol);
  tone(d, t, 0.25 + cal * 0.25, 'sine', 150 - cal * 60, 38, 0.9);            // удар в грудь
  noise(d, t, 0.07, 'highpass', 2500, 900, 0.6);                              // хлопок
  noise(d, t, 0.5 + cal * 0.6, 'lowpass', 1400 - cal * 500, 120, 0.7);         // раскат
  noise(d, t + 0.05, 0.9 + cal * 0.5, 'bandpass', 300, 80, 0.18, 0.5);         // эхо
};
A.pen = function (pan, vol) {
  if (!A.ok(vol)) return;
  const t = A.ctx.currentTime, d = out(pan, vol);
  for (const [f, v] of [[820, 0.25], [1270, 0.18], [1930, 0.12], [2710, 0.08]]) tone(d, t, 0.35 + Math.random() * 0.2, 'triangle', f * (0.95 + Math.random() * 0.1), f * 0.92, v);
  noise(d, t, 0.25, 'lowpass', 900, 100, 0.8);
};
A.block = function (pan, vol) {
  if (!A.ok(vol)) return;
  const t = A.ctx.currentTime, d = out(pan, vol);
  tone(d, t, 0.18, 'square', 310, 260, 0.12); tone(d, t, 0.25, 'triangle', 470, 430, 0.2);
  noise(d, t, 0.12, 'bandpass', 1800, 600, 0.5, 1.2);
};
A.rico = function (pan, vol) {
  if (!A.ok(vol)) return;
  const t = A.ctx.currentTime, d = out(pan, vol);
  tone(d, t, 0.08, 'triangle', 2400, 2200, 0.25);
  const o = A.ctx.createOscillator(), lfo = A.ctx.createOscillator(), lg = A.ctx.createGain(), g = A.ctx.createGain();
  o.type = 'sine'; o.frequency.setValueAtTime(3200, t + 0.03); o.frequency.exponentialRampToValueAtTime(700, t + 0.55);
  lfo.frequency.value = 38; lg.gain.value = 90; lfo.connect(lg).connect(o.frequency);
  g.gain.setValueAtTime(0.0001, t + 0.03); g.gain.exponentialRampToValueAtTime(0.16, t + 0.06); g.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
  o.connect(g).connect(d); o.start(t + 0.03); lfo.start(t + 0.03); o.stop(t + 0.6); lfo.stop(t + 0.6);
};
A.boom = function (pan, vol) {
  if (!A.ok(vol)) return;
  const t = A.ctx.currentTime, d = out(pan, vol);
  tone(d, t, 1.2, 'sine', 90, 30, 1.0, 0.01);
  noise(d, t, 1.6, 'lowpass', 1800, 90, 1.0);
  noise(d, t + 0.08, 0.6, 'bandpass', 3000, 400, 0.25, 0.6);                 // обломки
  for (let k = 0; k < 4; k++) noise(d, t + 0.2 + Math.random() * 0.8, 0.12, 'highpass', 3000, 1500, 0.12);
};
A.dust = function (pan, vol) { if (!A.ok(vol)) return; const t = A.ctx.currentTime; noise(out(pan, vol), t, 0.3, 'lowpass', 700, 100, 0.5); };
A.ready = function () { if (!A.ok(1)) return; const t = A.ctx.currentTime, d = out(0, 0.5); noise(d, t, 0.04, 'bandpass', 2200, 1500, 0.6, 2); tone(d, t + 0.05, 0.06, 'square', 700, 650, 0.06); };
A.click = function () { if (!A.ok(1)) return; const t = A.ctx.currentTime; tone(out(0, 0.4), t, 0.05, 'triangle', 1200, 900, 0.2); };
A.ok = vol => A.ctx && A.sound && vol > 0.03;

// мотор своего танка: два пилообразных генератора через фильтр + шорох гусениц
A.engineStart = function (cal = 0.5) {
  if (!A.ctx || !A.sound || A.engine) return;
  const t = A.ctx.currentTime, g = A.ctx.createGain(), f = A.ctx.createBiquadFilter();
  f.type = 'lowpass'; f.frequency.value = 260; g.gain.value = 0.0001; f.connect(g).connect(A.sfx);
  const o1 = A.ctx.createOscillator(), o2 = A.ctx.createOscillator(); o1.type = o2.type = 'sawtooth';
  const base = 34 - cal * 10; o1.frequency.value = base; o2.frequency.value = base * 1.51;
  const g2 = A.ctx.createGain(); g2.gain.value = 0.5; o1.connect(f); o2.connect(g2).connect(f);
  const tr = A.ctx.createBufferSource(); tr.buffer = NOISE; tr.loop = true;
  const tf = A.ctx.createBiquadFilter(); tf.type = 'bandpass'; tf.frequency.value = 900; tf.Q.value = 0.7;
  const tg = A.ctx.createGain(); tg.gain.value = 0; tr.connect(tf).connect(tg).connect(A.sfx);
  o1.start(t); o2.start(t); tr.start(t);
  g.gain.exponentialRampToValueAtTime(0.14, t + 0.6);
  A.engine = { o1, o2, f, g, tg, tr, base };
};
A.engineSet = function (speed01, throttle) {
  const e = A.engine; if (!e) return;
  const t = A.ctx.currentTime, k = Math.min(1, speed01) * 0.7 + Math.abs(throttle) * 0.3;
  e.o1.frequency.setTargetAtTime(e.base * (1 + k * 0.9), t, 0.25); e.o2.frequency.setTargetAtTime(e.base * 1.51 * (1 + k * 0.9), t, 0.25);
  e.f.frequency.setTargetAtTime(220 + k * 520, t, 0.25); e.g.gain.setTargetAtTime(0.1 + k * 0.1, t, 0.2);
  e.tg.gain.setTargetAtTime(Math.min(1, speed01) * 0.06, t, 0.15);
};
A.engineStop = function () {
  const e = A.engine; if (!e) return; A.engine = null;
  const t = A.ctx.currentTime; e.g.gain.setTargetAtTime(0.0001, t, 0.2); e.tg.gain.setTargetAtTime(0, t, 0.1);
  for (const n of [e.o1, e.o2, e.tr]) n.stop(t + 0.8);
};

// ---------- голос экипажа ----------
async function loadVoices() {
  try {
    const meta = await (await fetch('audio/voice/voice.json')).json();
    for (const [k, list] of Object.entries(meta)) A.voices[k] = await Promise.all(list.map(async f => A.ctx.decodeAudioData(await (await fetch('audio/voice/' + f)).arrayBuffer())));
  } catch (e) { /* без голоса */ }
}
// key — событие, idx — конкретная реплика (иначе случайная), cd — пауза перед повтором этой реплики, prio — перебить текущую
A.say = function (key, { idx = null, cd = 3, prio = false } = {}) {
  if (!A.ctx || !A.sound) return;
  const list = A.voices[key]; if (!list || !list.length) return;
  const now = A.ctx.currentTime;
  if ((A.cool[key] || 0) > now) return;
  if (!prio && A.voiceBusy > now) return;
  const buf = list[idx ?? Math.floor(Math.random() * list.length)];
  const s = A.ctx.createBufferSource(); s.buffer = buf; s.connect(A.voice); s.start();
  if (prio && A.voiceSrc) try { A.voiceSrc.stop(); } catch (e) { /* уже закончилась */ }
  A.voiceSrc = s; A.voiceBusy = now + buf.duration; A.cool[key] = now + cd;
};

// ---------- музыка ----------
A.playMusic = function (name) {
  A.want = name || A.want;
  const target = name && A.musicOn ? name : null;
  if (A.track === target) return;
  const old = A.track ? A.tracks[A.track] : null;
  A.track = target;
  if (old) fade(old, 0, 700, () => old.pause());
  if (!target) return;
  let el = A.tracks[target];
  if (!el) { el = new Audio(`audio/music/${target}.mp3`); el.loop = true; el.volume = 0; A.tracks[target] = el; }
  el.currentTime = 0;
  el.play().then(() => fade(el, target === 'battle' ? 0.22 : 0.3, 900)).catch(() => { A.track = null; });
};
function fade(el, to, ms, done) {
  const from = el.volume, t0 = performance.now();
  clearInterval(el._f);
  el._f = setInterval(() => { const k = Math.min(1, (performance.now() - t0) / ms); el.volume = from + (to - from) * k; if (k >= 1) { clearInterval(el._f); done?.(); } }, 40);
}
