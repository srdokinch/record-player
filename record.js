// 盤面の絵を描く。
import { sideName } from './sides.js';

export const OUTER = 238, INNER = 100; // 溝の外周と内周
export const STYLES = [['label', '黒い盤'], ['picture', 'ピクチャー盤'], ['color', 'カラー盤'], ['marble', 'マーブル盤'], ['splatter', 'スプラッター盤'], ['clear', 'クリア盤'], ['tint', '透明カラー盤'], ['smoke', 'スモーク盤']];
export const LABELS = [['jacket', 'ジャケット'], ['plain', '無地'], ['half', 'ツートン'], ['ring', '縁取り'], ['rays', '放射模様'], ['tracks', '曲名入り'], ['white', '白ラベル（手書き風）']];
const SVG = 'http://www.w3.org/2000/svg';
export const svg = (tag, attrs, text) => { const n = document.createElementNS(SVG, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); if (text) n.textContent = text; return n; };

const BLANK = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path fill="#31504f" d="M0 0h10v10H0z"/><circle cx="5" cy="5" r="3" fill="#17393a"/><circle cx="5" cy="5" r="1" fill="#f06a2a"/></svg>');
export const cover = (d) => d.image || BLANK;

// 全角を1、半角を0.6文字ぶんの幅として、n 文字に収まるように切る
function short(s, n) {
  let width = 0, out = '';
  for (const c of s) {
    width += c.charCodeAt(0) < 0x2000 ? 0.6 : 1;
    if (width > n) return out.trimEnd() + '…';
    out += c;
  }
  return out;
}

// 同じ盤なら、いつも同じ模様になる乱数
function seeded(text) {
  let s = [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function marble([a, b, c], random) {
  const id = `marble-${serial}`, filter = svg('filter', { id, x: '-20%', y: '-20%', width: '140%', height: '140%' });
  filter.append(
    svg('feTurbulence', { type: 'fractalNoise', baseFrequency: 0.007, numOctaves: 3, seed: Math.floor(random() * 900), result: 'noise' }),
    svg('feDisplacementMap', { in: 'SourceGraphic', in2: 'noise', scale: 230, xChannelSelector: 'R', yChannelSelector: 'G' }));
  const veins = svg('g', { filter: `url(#${id})` });
  veins.append(svg('rect', { x: -400, y: -400, width: 800, height: 800, fill: a }));
  for (let x = -400; x < 400;) {
    const width = 8 + random() * 34;
    veins.append(svg('rect', { x, y: -400, width, height: 800, fill: random() < 0.62 ? b : c, opacity: 0.55 + random() * 0.45 }));
    x += width + 14 + random() * 46;
  }
  return [filter, veins];
}

// 透ける素材。縁は厚みで少し濃く、光って見える
function glassBody(style, color) {
  const [fill, opacity] = { clear: ['#eaf6fa', 0.3], tint: [color, 0.6], smoke: ['#14181b', 0.6] }[style];
  const line = (r, stroke, width) => svg('circle', { r, fill: 'none', stroke, 'stroke-width': width });
  return [svg('circle', { r: 250, fill, opacity }), line(245, style === 'clear' ? '#9fb8c066' : '#0003', 8), line(240, '#ffffff80', 1.2)];
}

function splatter([a, b, c], random) {
  const drops = [svg('circle', { r: 250, fill: a })];
  for (let i = 0; i < 260; i++) {
    // 中心から外へ飛び散るので、外側ほど細長い
    const far = 70 + 185 * Math.sqrt(random()), size = 0.8 + random() ** 4 * 9, long = size * (1.2 + random() * far / 45);
    drops.push(svg('ellipse', { cx: far, rx: long, ry: size, fill: random() < 0.7 ? b : c, transform: `rotate(${random() * 360})` }));
  }
  return drops;
}

const hslToRgb = (h, s, l) => 'rgb(' + [0, 8, 4].map((n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); }).join(' ') + ')';
// 地の色に対して読みやすい文字色
const on = (color) => { const [r, g, b] = color.match(/\d+/g).map(Number); return r * 0.3 + g * 0.59 + b * 0.11 > 125 ? '#161616' : '#f6f2ea'; };

// ラベル（半径82）を描く。中央の軸の穴に文字がかからないように置く
function drawLabel(label, { disc, side, sideNo, hue, ink: [a, b] }) {
  const circle = (r, fill) => svg('circle', { r, fill });
  const ring = (r, stroke, width) => svg('circle', { r, fill: 'none', stroke, 'stroke-width': width });
  const line = (y, size, value, fill, { weight = 400, inner = 75, ...more } = {}) => {
    const reach = Math.abs(y - size * 0.35) + size * 0.5, room = 2 * Math.sqrt(Math.max(0, inner ** 2 - reach ** 2));
    return svg('text', { y, 'text-anchor': 'middle', 'font-size': size, 'font-weight': weight, fill, ...more }, short(value, Math.floor(room / size)));
  };
  const name = sideName(sideNo), foot = `SIDE ${name}　33⅓ RPM`, dark = '#161616';

  if (label === 'half') return [circle(82, b), svg('path', { d: 'M-82 0A82 82 0 0 1 82 0Z', fill: a }), svg('path', { d: 'M-82 0H82', stroke: on(a), 'stroke-width': 1.5 }),
    line(-32, 13, disc.title, on(a), { weight: 600 }), line(36, 10, disc.artist, on(b)), line(56, 8, foot, on(b))];
  if (label === 'ring') return [circle(82, '#f3ead6'), ring(77, a, 8), ring(69, b, 2.5),
    line(-30, 12, disc.title, dark, { weight: 600, inner: 64 }), line(38, 9, disc.artist, dark, { inner: 64 }), line(52, 7, '33⅓ RPM', dark, { inner: 64 }),
    line(9, 26, name, a, { x: -42, weight: 700 }), line(3, 7, 'STEREO', dark, { x: 42 })];
  if (label === 'rays') {
    const wedges = Array.from({ length: 16 }, (_, i) => svg('path', { d: `M0 0L82 0A82 82 0 0 1 ${82 * Math.cos(Math.PI / 16)} ${82 * Math.sin(Math.PI / 16)}Z`, fill: b, transform: `rotate(${i * 22.5})` }));
    return [circle(82, a), ...wedges, circle(54, '#f3ead6'), ring(54, a, 2),
      line(-20, 11, disc.title, dark, { weight: 600, inner: 51 }), line(26, 8.5, disc.artist, dark, { inner: 51 }), line(39, 7, `SIDE ${name}`, dark, { inner: 51 })];
  }
  if (label === 'tracks') {
    const ink = on(a), fits = side.tracks.length > 5 ? 4 : 5, list = side.tracks.slice(0, fits).map((t, i) => `${i + 1}. ${t.name}`);
    if (side.tracks.length > fits) list.push(`ほか ${side.tracks.length - fits} 曲`);
    return [circle(82, a), ring(78, ink, 0.8), line(-44, 11, disc.title, ink, { weight: 600 }), line(-29, 8, disc.artist, ink),
      line(4, 9, `SIDE ${name}`, ink, { x: -44, weight: 600 }), line(4, 9, '33⅓', ink, { x: 44 }), svg('path', { d: 'M-66 13H66', stroke: ink, 'stroke-width': 0.7 }),
      ...list.map((value, i) => line(24 + i * 10, 7.6, value, ink))];
  }
  if (label === 'white') {
    const pen = { 'font-family': '"Klee","Klee One","Bradley Hand",cursive', weight: 600 }, blue = '#1f3a7a';
    const rule = (y, half) => svg('path', { d: `M${-half} ${y}H${half}`, stroke: '#0004', 'stroke-width': 0.8 });
    return [circle(82, '#f7f5ef'), ring(78, '#0003', 0.8), line(-50, 7.5, 'TEST PRESSING', dark, { 'letter-spacing': 1.2 }),
      line(-24, 13, disc.title, blue, pen), rule(-19, 66), line(33, 11, disc.artist, blue, pen), rule(38, 60), line(57, 11, `${name}面`, blue, pen)];
  }
  return [circle(82, `hsl(${hue} 52% 62%)`), ring(76, '#0005', 1), line(-34, 13, disc.title, dark, { weight: 600 }), line(40, 10, disc.artist, dark), line(57, 8, foot, dark)];
}

// style は STYLES、label は LABELS のどれか。colors はジャケットから拾った3色（なければ盤ごとの色）
// ジャケット自体は、呼び出し側が .art に入れる
let serial = 0;
export function drawRecord(target, { disc, side, sideNo, style, label = 'jacket', colors }) {
  const hue = [...disc.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const ring = (r, stroke, width) => svg('circle', { r, fill: 'none', stroke, 'stroke-width': width });
  const gaps = side.starts.slice(1).map((s) => OUTER - s / side.total * (OUTER - INNER)); // 曲の区切りの半径
  const radius = style === 'picture' ? 246 : 82;
  const key = ++serial; // 同じ画面に何枚も描くので、番号で区別する
  const clip = svg('clipPath', { id: `clip-${key}` });
  clip.append(svg('circle', { r: radius }));
  const art = svg('g', { class: 'art', 'clip-path': `url(#clip-${key})`, 'data-size': radius * 2 });

  const glass = ['clear', 'tint', 'smoke'].includes(style), vinyl = glass || ['color', 'marble', 'splatter'].includes(style);
  target.classList.toggle('glass', glass); // 盤の下が透けて見えるようにする（style.css）
  const ink = colors || [hslToRgb(hue, 0.62, 0.46), hslToRgb((hue + 150) % 360, 0.55, 0.72), hslToRgb((hue + 40) % 360, 0.6, 0.3)];
  const face = label === 'jacket' ? [art] : drawLabel(label, { disc, side, sideNo, hue, ink });
  if (style === 'picture' || vinyl) {
    // 絵が主役なので溝はごく薄く。区切りは影と光の細い線にして、明るい絵でも暗い絵でも見えるようにする
    const grooves = [];
    for (let r = 104; r < 242; r += 3) grooves.push(ring(r, '#00000014', 0.8), ring(r + 1.2, '#ffffff12', 0.8));
    let under = [art], over = [ring(94, '#0002', 1)];
    if (vinyl) {
      const random = seeded(disc.id + sideNo), body = svg('g', { 'clip-path': `url(#edge-${key})` }), edge = svg('clipPath', { id: `edge-${key}` });
      edge.append(svg('circle', { r: 249 }));
      body.append(...(style === 'marble' ? marble(ink, random) : style === 'splatter' ? splatter(ink, random) : glass ? glassBody(style, ink[0]) : [svg('circle', { r: 250, fill: ink[0] })]));
      under = [edge, body];
      over = [svg('circle', { r: 85, fill: '#0004' }), ...face];
    }
    target.replaceChildren(clip, ...under, ...grooves, ...gaps.flatMap((r) => [ring(r, '#00000059', 0.9), ring(r + 1, '#ffffff59', 0.8)]), ...over, ring(style === 'picture' ? 246 : 248.5, '#0008', 3));
  } else {
    target.replaceChildren(clip, ...gaps.map((r) => ring(r, '#050606', 2.4)), svg('circle', { r: 92, fill: '#0d0e0e' }), ...face);
  }
}
