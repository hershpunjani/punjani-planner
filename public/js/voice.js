// Records the microphone as raw sound (not a compressed file), then makes a small
// 16 kHz mono WAV, which every speech service understands. Collecting raw sound works
// the same on every phone; unpacking compressed recordings failed on some Androids.

const Ctx = window.AudioContext || window.webkitAudioContext;
let ctx = null;
let workletReady = false;
let stream = null;
let source = null;
let capture = null;
let silent = null;
let analyser = null;
let meterData = null;
let pcm = [];
let backup = null; // a normal recording too, only used if raw capture gives nothing
let backupChunks = [];

export function canRecord() {
  return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && Ctx);
}

/** Must run straight from the tap (phones only allow sound to start from a tap). */
function primeAudio() {
  if (!ctx) ctx = new Ctx();
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
}

export async function startRecording() {
  primeAudio();
  stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }
  });
  await ctx.resume().catch(() => {});
  pcm = [];
  source = ctx.createMediaStreamSource(stream);
  analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  meterData = new Uint8Array(analyser.fftSize);
  source.connect(analyser);
  silent = ctx.createGain();
  silent.gain.value = 0; // keeps the sound flowing without playing it out loud
  silent.connect(ctx.destination);

  try {
    if (!ctx.audioWorklet) throw new Error('no worklet');
    if (!workletReady) { await ctx.audioWorklet.addModule('/js/recorder-worklet.js'); workletReady = true; }
    capture = new AudioWorkletNode(ctx, 'pcm-capture');
    capture.port.onmessage = (e) => pcm.push(e.data);
  } catch {
    capture = ctx.createScriptProcessor(4096, 1, 1);
    capture.onaudioprocess = (e) => pcm.push(new Float32Array(e.inputBuffer.getChannelData(0)));
  }
  source.connect(capture);
  capture.connect(silent);

  backupChunks = [];
  try {
    backup = window.MediaRecorder ? new MediaRecorder(stream) : null;
    if (backup) {
      backup.ondataavailable = (e) => { if (e.data && e.data.size) backupChunks.push(e.data); };
      backup.start();
    }
  } catch { backup = null; }
}

/** How loud the microphone is right now, from 0 (silent) to about 1. */
export function micLevel() {
  if (!analyser) return 0;
  analyser.getByteTimeDomainData(meterData);
  let sum = 0;
  for (let i = 0; i < meterData.length; i++) { const x = (meterData[i] - 128) / 128; sum += x * x; }
  return Math.sqrt(sum / meterData.length);
}

function disconnect() {
  try { if (capture && capture.port) capture.port.onmessage = null; } catch { /* ignore */ }
  for (const n of [source, capture, analyser, silent]) { try { if (n) n.disconnect(); } catch { /* ignore */ } }
  if (stream) stream.getTracks().forEach((t) => t.stop());
  source = capture = analyser = silent = stream = null;
}

export function cancelRecording() {
  try { if (backup && backup.state !== 'inactive') backup.stop(); } catch { /* ignore */ }
  backup = null;
  backupChunks = [];
  pcm = [];
  disconnect();
}

/** Stop and return the recording: a WAV Blob, or the phone's own recording as a backup. */
export async function stopRecording() {
  const rate = ctx ? ctx.sampleRate : 48000;
  let backupBlob = null;
  if (backup && backup.state !== 'inactive') {
    const done = new Promise((resolve) => { backup.onstop = resolve; });
    backup.stop();
    await Promise.race([done, new Promise((r) => setTimeout(r, 1500))]);
    if (backupChunks.length) backupBlob = new Blob(backupChunks, { type: backup.mimeType || 'audio/webm' });
  }
  backup = null;
  disconnect();
  const total = pcm.reduce((n, c) => n + c.length, 0);
  const chunks = pcm;
  pcm = [];
  if (total > rate * 0.3) {
    const all = new Float32Array(total);
    let o = 0;
    for (const c of chunks) { all.set(c, o); o += c.length; }
    return encodeWav(downsample(all, rate, 16000), 16000);
  }
  if (backupBlob) return backupBlob;
  throw new Error('No sound was recorded. Hold the button while you talk.');
}

function downsample(samples, fromRate, toRate) {
  if (fromRate === toRate) return samples;
  const ratio = fromRate / toRate;
  const out = new Float32Array(Math.floor(samples.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += samples[j];
    out[i] = sum / Math.max(1, end - start);
  }
  return out;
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
    const x = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true);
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
