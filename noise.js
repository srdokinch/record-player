// レコードの雑音を鳴らす係。Spotify の音には触れず、別の音として重ねる。中身の計算は groove.js。
import { Groove, dropSound, airNow } from './groove.js';

const CHUNK = 1.8, AHEAD = 2.8; // 1回転分ずつ、少し先まで作っておく
const phone = matchMedia('(hover: none) and (pointer: coarse)').matches;
// パソコンでは、つまみの真ん中（0.5）がちょうどよい大きさになるようにし、上げる余裕を残す
let ctx, gain, soft, groove, level = 0.35, boost = phone ? 2.4 : 4.8, on = false;
const TOUCH = phone ? 1 : 2; // 針が落ちる音と、盤を拭く音

// パソコンの最初の大きさ。前の版で決めた位置は、同じ大きさになるよう直す
export function prepareSettings(key = 'record.settings') {
  if (phone) return;
  let s = {};
  try { s = JSON.parse(localStorage.getItem(key)) || {}; } catch {}
  if (s.noiseScale === 2) return;
  const noise = s.noise === undefined ? 0.5 : s.noise / 2;
  localStorage.setItem(key, JSON.stringify({ ...s, volume: s.volume ?? '0.1', noise: String(noise), noiseScale: 2 }));
}
let where = null, room = { air: 'auto', care: 'usual' }, sources = [], next = 0, at = 0;

// Spotify アプリの曲を止めずに重ねる。重ねる設定がない古い iPhone では、曲を優先して雑音を出さない
export function mixWithApps() {
  boost = 5; // スマホの小さなスピーカーでも、曲に埋もれないように
  if (navigator.audioSession) { navigator.audioSession.type = 'ambient'; return true; }
  return !/iPhone|iPad|Macintosh.*Mobile/.test(navigator.userAgent);
}
// 曲もこのページから出すとき。iPhone のサイレントモードでも鳴る代わりに、ほかのアプリの音は止まる
export function playHere() {
  boost = 5;
  if (navigator.audioSession) navigator.audioSession.type = 'playback';
}
// 別のアプリから戻ると止められていることがあるので、鳴らし直す
const wakeNoise = () => { if (ctx && ctx.state !== 'running' && !document.hidden) ctx.resume().catch(() => {}); };
document.addEventListener('visibilitychange', wakeNoise);
document.addEventListener('pointerup', wakeNoise);
setInterval(() => { if (on) { wakeNoise(); feed(); } }, 500); // 曲が始まるときに止められることもある

export function unlockNoise() {
  if (ctx) return ctx.resume();
  ctx = new AudioContext();
  groove = new Groove(ctx.sampleRate);
  gain = new GainNode(ctx, { gain: 0 });
  // 大きくしても音が割れないよう、上限をなだらかに抑える
  soft = new WaveShaperNode(ctx, { curve: Float32Array.from({ length: 2049 }, (_, i) => Math.tanh((i / 1024 - 1) * 1.5) / Math.tanh(1.5) * 0.85) });
  gain.connect(soft).connect(ctx.destination);
  if (on) { start(); }
  apply();
}
const apply = () => gain?.gain.setTargetAtTime(on ? level * boost : 0, ctx.currentTime, on ? 0.02 : 0.05);
export const setNoise = (v) => { level = v; apply(); };
export const setRoom = (v) => { const now = { ...room, ...v }, same = JSON.stringify(now) === JSON.stringify(room); room = now; if (on && !same) start(); };

// spot: いま針がある場所を返す関数 → { uri, year, at, total }（秒）
export const needle = (down, spot) => {
  where = spot || where;
  if (on === down) return;
  on = down; apply();
  if (down) { start(); drop(); } else stop(0.3);
};
function stop(after = 0.06) { for (const s of sources) try { s.stop(ctx.currentTime + after); } catch {} sources = []; }
function start() { if (!ctx) return; stop(); next = 0; feed(); }
function feed() {
  if (!ctx || !on || !groove) return;
  const spot = where?.() || {}, now = ctx.currentTime;
  if (sources.length && Math.abs(at - (next - now) - (spot.at ?? at)) > 1.5 && spot.at !== undefined) { stop(); next = 0; } // 曲を飛ばした
  if (next < now) { next = now + 0.03; at = spot.at ?? at; }
  while (next < now + AHEAD) {
    const sides = groove.render(CHUNK, { ...spot, at, ...room, air: room.air === 'auto' ? airNow() : room.air });
    const buffer = ctx.createBuffer(2, sides[0].length, ctx.sampleRate);
    sides.forEach((s, c) => buffer.copyToChannel(s, c));
    const source = new AudioBufferSourceNode(ctx, { buffer });
    source.connect(gain); source.start(next);
    source.onended = () => { sources = sources.filter((s) => s !== source); };
    sources.push(source); next += buffer.duration; at += buffer.duration;
  }
}
// 盤を布で拭く音
export function brush() {
  if (!ctx || !level) return;
  const n = Math.floor(ctx.sampleRate * 0.14), buffer = ctx.createBuffer(1, n, ctx.sampleRate), d = buffer.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.sin(Math.PI * i / n) ** 2;
  const source = new AudioBufferSourceNode(ctx, { buffer });
  source.connect(new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 2600 + Math.random() * 1200, Q: 0.7 })).connect(new GainNode(ctx, { gain: level * TOUCH * 0.35 })).connect(soft); source.start();
}
function drop() {
  if (!ctx || !level) return;
  const data = dropSound(ctx.sampleRate), buffer = ctx.createBuffer(1, data.length, ctx.sampleRate);
  buffer.copyToChannel(data, 0);
  const source = new AudioBufferSourceNode(ctx, { buffer });
  source.connect(new GainNode(ctx, { gain: level * TOUCH * 1.3 })).connect(soft); source.start();
}
