// 聴くほど育つ盤。かけた時間で傷が増え、ほこりは日がたつほど積もって、拭くと取れる。このブラウザの中だけに覚える。
const KEY = 'record.wear', DAY = 86400_000, SIDE = 1200; // 片面の長さの目安（秒）
let book; try { book = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { book = {}; }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(book)); } catch {} };
const entry = (uri) => (book[uri] ??= { heard: 0, dust: 0.3, when: Date.now() });

export function wearOf(uri) {
  const e = book[uri] || { heard: 0, dust: 0.3, when: Date.now() };
  const plays = e.heard / SIDE;
  return { plays, dust: Math.min(1, e.dust + (Date.now() - e.when) / DAY * 0.03), scars: 1 + Math.min(1.6, 0.22 * Math.sqrt(plays)) };
}
function settle(uri) { const { dust } = wearOf(uri), e = entry(uri); e.dust = dust; e.when = Date.now(); return e; }
export function listened(uri, seconds) { const e = settle(uri); e.heard += seconds; e.dust = Math.min(1, e.dust + 0.05 * seconds / SIDE); save(); }
export function wipe(uri, amount) { const e = settle(uri); e.dust = Math.max(0, e.dust - amount); return e.dust; }
export const keepWipe = save;

// 盤に積もったほこりと、聴くうちに付いた細かい傷
export function drawWear(canvas, uri) {
  const { dust, plays } = wearOf(uri), size = canvas.width = canvas.height = 600, c = canvas.getContext('2d'), half = size / 2;
  let seed = [...uri].reduce((h, x) => Math.imul(h ^ x.codePointAt(0), 16777619), 2166136261);
  const r = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  c.lineCap = 'round';
  const at = () => { const a = r() * Math.PI * 2, d = half * (0.4 + 0.57 * Math.sqrt(r())); return [half + Math.cos(a) * d, half + Math.sin(a) * d]; };
  for (let i = 0; i < 26; i++) {
    const [x, y] = at(), a = r() * 7, long = 14 + r() * 60, bend = (r() - 0.5) * 16, light = 0.1 + r() * 0.16;
    if (i >= Math.sqrt(plays) * 4) continue;
    c.strokeStyle = `rgba(255,255,255,${light})`; c.lineWidth = 0.8;
    c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + Math.cos(a) * long / 2 + bend, y + Math.sin(a) * long / 2 + bend, x + Math.cos(a) * long, y + Math.sin(a) * long); c.stroke();
  }
  const shown = dust * 230;
  for (let i = 0; i < 230; i++) {
    const [x, y] = at(), big = r() ** 3, lint = r() < 0.09, a = r() * 7, light = 0.3 + r() * 0.45;
    if (i >= shown) continue;
    c.fillStyle = c.strokeStyle = `rgba(226,220,208,${light})`; c.lineWidth = 1.1;
    c.beginPath();
    if (lint) { c.moveTo(x, y); c.quadraticCurveTo(x + 9 * Math.cos(a), y + 9 * Math.sin(a), x + 14 * Math.cos(a + 0.9), y + 14 * Math.sin(a + 0.9)); c.stroke(); } else { c.arc(x, y, 0.7 + big * 1.7, 0, 7); c.fill(); }
  }
}
export const describeWear = (uri) => { const { plays, dust } = wearOf(uri); return `${plays < 0.1 ? 'まだほとんど聴いていない盤' : `片面を${plays < 1 ? '1回弱' : `約${Math.round(plays)}回`}聴いた盤`}。ほこりは${dust < 0.08 ? 'ありません' : dust < 0.4 ? '少しだけ' : dust < 0.75 ? 'たまってきました' : 'かなり積もっています'}。`; };
