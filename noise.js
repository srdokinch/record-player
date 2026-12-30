// レコードのチリチリ音。Spotify の音には触れず、別の音として重ねる。
let ctx, gain, level = 0.35, boost = 1, on = false;

// Spotify アプリの曲を止めずに重ねる。重ねる設定がない古い iPhone では、曲を優先して雑音を出さない
export function mixWithApps() {
  boost = 9; // スマホの小さなスピーカーでも、曲に埋もれないように
  if (navigator.audioSession) { navigator.audioSession.type = 'ambient'; return true; }
  return !/iPhone|iPad|Macintosh.*Mobile/.test(navigator.userAgent);
}
// 曲もこのページから出すとき。iPhone のサイレントモードでも鳴る代わりに、ほかのアプリの音は止まる
export function playHere() {
  boost = 9;
  if (navigator.audioSession) navigator.audioSession.type = 'playback';
}
// 別のアプリから戻ると止められていることがあるので、鳴らし直す
const wakeNoise = () => { if (ctx && ctx.state !== 'running' && !document.hidden) ctx.resume().catch(() => {}); };
document.addEventListener('visibilitychange', wakeNoise);
document.addEventListener('pointerup', wakeNoise);
setInterval(() => { if (on) wakeNoise(); }, 1000); // 曲が始まるときに止められることもある

export function unlockNoise() {
  if (ctx) return ctx.resume();
  ctx = new AudioContext();
  const length = ctx.sampleRate * 7, buffer = ctx.createBuffer(1, length, ctx.sampleRate), d = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) d[i] = (Math.random() * 2 - 1) * 0.012;
  for (let n = 0; n < 110; n++) {
    const at = Math.floor(Math.random() * (length - 400)), amp = 0.08 + Math.random() ** 5 * 0.7;
    for (let i = 0; i < 400; i++) d[at + i] += (Math.random() * 2 - 1) * amp * Math.exp(-i / 35);
  }
  const src = new AudioBufferSourceNode(ctx, { buffer, loop: true });
  const tone = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 2200, Q: 0.4 });
  gain = new GainNode(ctx, { gain: 0 });
  // 大きくしても音が割れないよう、上限をなだらかに抑える
  const soft = new WaveShaperNode(ctx, { curve: Float32Array.from({ length: 2049 }, (_, i) => Math.tanh((i / 1024 - 1) * 1.5) / Math.tanh(1.5) * 0.85) });
  src.connect(tone).connect(gain).connect(soft).connect(ctx.destination);
  src.start();
  apply();
}
const apply = () => gain?.gain.setTargetAtTime(on ? level * boost : 0, ctx.currentTime, 0.08);
export const setNoise = (v) => { level = v; apply(); };
export const needle = (down) => { if (on !== down) { on = down; apply(); if (down) thump(); } };

function thump() {
  if (!ctx) return;
  const t = ctx.currentTime, osc = new OscillatorNode(ctx, { frequency: 85 }), g = new GainNode(ctx, { gain: 0 });
  g.gain.setValueAtTime(level * 0.6, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
  osc.connect(g).connect(ctx.destination);
  osc.start(t); osc.stop(t + 0.18);
}
