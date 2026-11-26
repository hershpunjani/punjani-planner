// Records the microphone and turns it into a small 16 kHz mono WAV file,
// which every speech service understands (phones record in different formats).

let stream = null;
let recorder = null;
let chunks = [];
let meterCtx = null;
let analyser = null;
let meterData = null;

export function canRecord() {
  return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
}

function pickType() {
  const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  return types.find((t) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
}

export async function startRecording() {
  stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
  const mimeType = pickType();
  recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  chunks = [];
  recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  recorder.start(250);
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    meterCtx = new Ctx();
    analyser = meterCtx.createAnalyser();
    analyser.fftSize = 512;
    meterData = new Uint8Array(analyser.fftSize);
    meterCtx.createMediaStreamSource(stream).connect(analyser);
  } catch { analyser = null; }
}

/** How loud the microphone is right now, from 0 (silent) to about 1. */
export function micLevel() {
  if (!analyser) return 0;
  analyser.getByteTimeDomainData(meterData);
  let sum = 0;
  for (let i = 0; i < meterData.length; i++) { const x = (meterData[i] - 128) / 128; sum += x * x; }
  return Math.sqrt(sum / meterData.length);
}

function release() {
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  if (meterCtx) meterCtx.close().catch(() => {});
  meterCtx = null;
  analyser = null;
}

export function cancelRecording() {
  try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch { /* already stopped */ }
  recorder = null;
  chunks = [];
  release();
}

/** Stop and return a WAV Blob (16 kHz, mono). */
export async function stopRecording() {
  const rec = recorder;
  if (!rec) throw new Error('Not recording');
  const done = new Promise((resolve) => { rec.onstop = resolve; });
  if (rec.state !== 'inactive') rec.stop();
  await done;
  release();
  const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
  recorder = null;
  chunks = [];
  return toWav(blob);
}

async function toWav(blob) {
  const raw = await blob.arrayBuffer();
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx();
  let decoded;
  try {
    decoded = await ctx.decodeAudioData(raw.slice(0));
  } finally {
    ctx.close();
  }
  const rate = 16000;
  const length = Math.max(1, Math.ceil(decoded.duration * rate));
  const offline = new OfflineAudioContext(1, length, rate);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start();
  const rendered = await offline.startRendering();
  return encodeWav(rendered.getChannelData(0), rate);
}

function encodeWav(samples, rate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buffer);
  const write = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  write(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); write(8, 'WAVE');
  write(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  write(36, 'data'); v.setUint32(40, samples.length * 2, true);
  let o = 44;
  for (let i = 0; i < samples.length; i++, o += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

// ---------- reading aloud ----------
export function speak(text, lang) {
  if (!('speechSynthesis' in window)) return false;
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const voices = synth.getVoices();
  const want = lang === 'gu' ? 'gu' : 'en';
  const voice = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith(want === 'gu' ? 'gu' : 'en-gb'))
    || voices.find((v) => v.lang && v.lang.toLowerCase().startsWith(want));
  if (voice) u.voice = voice;
  u.lang = want === 'gu' ? 'gu-IN' : 'en-GB';
  u.rate = 0.92;
  synth.speak(u);
  return true;
}

export function hasGujaratiVoice() {
  return 'speechSynthesis' in window && window.speechSynthesis.getVoices().some((v) => v.lang && v.lang.toLowerCase().startsWith('gu'));
}
