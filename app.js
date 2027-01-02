import { demoAlbums, DemoPlayer } from './demo.js';
import * as spotify from './spotify.js';
import { RemotePlayer, output, setOutput, listDevices, isPhone } from './remote.js';
import { palette } from './palette.js';
import { drawRecord, svg, cover, STYLES, LABELS, OUTER, INNER } from './record.js';
import { splitSides, sideName } from './sides.js';
import { prepareSettings, unlockNoise, setNoise, needle, mixWithApps, playHere, setRoom, brush } from './noise.js';
import { eraOf, airNow } from './groove.js';
import { wearOf, listened, wipe, keepWipe, drawWear, describeWear } from './wear.js';
import { todayAir, lastWeather } from './weather.js';

if (location.hostname === 'localhost') location.replace(location.href.replace('localhost', '127.0.0.1'));

const $ = (id) => document.getElementById(id);
const all = (q) => [...document.querySelectorAll(q)];
const el = (tag, props = {}, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children); return n; };
const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mix = (a, b, t) => a + (b - a) * t;
const wait = (ms) => new Promise((r) => setTimeout(r, still ? 0 : ms));
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
let messageTimer;
function say(text) { $('message').textContent = text; $('message').hidden = false; clearTimeout(messageTimer); messageTimer = setTimeout(() => { $('message').hidden = true; }, 6000); }

// 約0.8秒で滑らかに止まるばね
class Spring {
  constructor(v = 0, stiffness = 60) { this.v = this.to = v; this.speed = 0; this.k = stiffness; }
  step(dt) {
    if (still) { this.v = this.to; return this.v; }
    for (let left = dt; left > 0; left -= 0.008) { const h = Math.min(left, 0.008); this.speed += ((this.to - this.v) * this.k - this.speed * 2 * Math.sqrt(this.k)) * h; this.v += this.speed * h; }
    if (Math.abs(this.to - this.v) < 0.0004 && Math.abs(this.speed) < 0.002) { this.v = this.to; this.speed = 0; } // 止まったら描き直さない
    return this.v;
  }
}

// ---- 状態 ----
let player, discs = [], lane = [],  source = isPhone ? 'playlists' : 'albums', view = 'diagonal';
const pos = new Spring(0, 70), nodes = new Map(); // nodes: disc -> 画面上の部品
let deck = null;      // ターンテーブルに載っているもの { disc, sides, sideNo, side }
let play = null;      // { index, position, paused, at }
let held = null;      // 針を降ろす予定の位置 { index, ms }
let shownIndex = -1, cueing = false, asked = false, job = 0, browsing = false, idle, finished = false;
let runout = null;    // 聴き終えて、終わりの溝を回っている { since, year }
let grip = null;      // 指で持っている針 { id, offset, end }
const armAngle = new Spring(44, 45), armLift = new Spring(1, 90), stand = new Spring(0, 45), turnOver = new Spring(0, 55);
const position = () => play.paused ? play.position : Math.min(play.position + performance.now() - play.at, deck.side.tracks[play.index].duration);
const playing = () => Boolean(play) && !play.paused;
const nearest = () => clamp(Math.round(pos.to), 0, Math.max(0, lane.length - 1));
// 並んでいるレコード。ターンテーブルに載せたものは抜き、空いた場所は詰める
function align() { lane = view === 'stack' || !deck ? discs : discs.filter((d) => d !== deck.disc); shownIndex = -1; }
const same = (a, b) => a && b && a.uri === b.uri && a.startUri === b.startUri;

// ---- 盤とラベルの見た目 ----
const looks = {
  press: { list: STYLES, base: 'label', own: {}, key: 'record.presses', setting: 'appPress' },
  label: { list: LABELS, base: 'jacket', own: {}, key: 'record.labels', setting: 'label' },
};
const known = (look, v) => look.list.some(([k]) => k === v);
const lookOf = (look, d) => (known(look, look.own[d.uri]) ? look.own[d.uri] : look.base);

const EMPTY = { tracks: [], starts: [], total: 1 };
async function paint(target, disc, { side = EMPTY, sideNo = 0, image, style = lookOf(looks.press, disc), label = lookOf(looks.label, disc) } = {}) {
  const put = (colors) => {
    drawRecord(target, { disc, side, sideNo, style, label, colors });
    const art = target.querySelector('.art'), size = art && +art.dataset.size;
    art?.append(svg('image', { href: image || cover(disc), x: -size / 2, y: -size / 2, width: size, height: size, preserveAspectRatio: 'xMidYMid slice' }));
  };
  const plain = ['label', 'picture', 'clear', 'smoke'].includes(style) && label === 'jacket';
  if (plain) return put(null);
  put(await palette(cover(disc)));
}
function repaint(disc) {
  const n = nodes.get(disc);
  if (!n) return;
  const on = deck && deck.disc === disc;
  paint(n.face, disc, on ? { side: deck.side, sideNo: deck.sideNo, image: deck.side.tracks[play?.index ?? held?.index ?? 0]?.image } : {});
}

function nodeFor(disc) {
  let n = nodes.get(disc);
  if (n) return n;
  const face = svg('svg', { viewBox: '-250 -250 500 500' }), spin = el('div', { className: 'disc' }, face);
  const record = el('div', { className: 'record' }, spin, el('div', { className: 'sheen' })), sleeve = el('img', { className: 'cover', src: cover(disc), alt: '', draggable: false });
  n = { disc, slot: new Spring(lane.indexOf(disc), 60), face, spin, record, sleeve, seat: new Spring(deck?.disc === disc ? 1 : 0, 42), angle: 0, speed: 0 };
  record.disc = sleeve.disc = disc;
  nodes.set(disc, n);
  $('scene').append(sleeve, record);
  repaint(disc);
  return n;
}

// ---- 画面の寸法と、レコードの置き場所 ----
const TILT = 58, DECK = { x: 330, y: 310, w: 900, h: 620 }, PIVOT = [740, 130], ARM = 465;
const DIST = Math.hypot(DECK.x - PIVOT[0], DECK.y - PIVOT[1]), TO_CENTER = Math.atan2(DECK.y - PIVOT[1], DECK.x - PIVOT[0]) * 180 / Math.PI;
const armFor = (r) => Math.acos((DIST ** 2 + ARM ** 2 - r ** 2) / (2 * DIST * ARM)) * 180 / Math.PI;
let W, H, D, cx, cy, k, deckX, deckY, small;
function measure() {
  W = innerWidth; H = innerHeight; small = W <= 820;
  D = small ? Math.min(H * 0.32, W * 0.6) : Math.min(H * (view === 'row' ? 0.44 : 0.55), W * 0.42);
  cx = W * (small || view === 'row' ? 0.5 : 0.57); cy = H * (small ? 0.485 : view === 'row' ? 0.5 : 0.41);
  k = (small ? W * 0.92 : Math.min(W * 0.5, H * 0.95)) / 900;
  $('scene').style.setProperty('--size', `${D}px`);
  deckX = W / 2 - (small ? 95 : 105) * k; deckY = H * (small ? 0.735 : 0.845);
  for (const [id, w, h] of [['deck', DECK.w * k, DECK.h * k], ['arm', DECK.w * k, DECK.h * k]]) {
    Object.assign($(id).style, { width: `${w}px`, height: `${h}px`, transformOrigin: `${DECK.x * k}px ${DECK.y * k}px` });
  }
}

// d: 中央からの枚数。負 = 過去（左下・小・遠い）、正 = 未来（右上・大）
function place(d) {
  if (view === 'row') {
    const a = Math.min(1, Math.abs(d)), side = Math.sign(d);
    return { x: cx + side * (a * W * (small ? 0.3 : 0.2) + Math.max(0, Math.abs(d) - 1) * W * (small ? 0.16 : 0.115)), y: cy, s: 1 - a * 0.2, rx: 0, ry: -side * a * 48, z: 50 - Math.round(Math.abs(d) * 4), o: clamp(6 - Math.abs(d), 0, 1) };
  }
  const t = d >= 0 ? d : -1.5 * (1 - 0.6 ** -d);
  return {
    x: cx + t * W * (d < 0 ? 0.36 : small ? 0.68 : 0.37), y: cy - t * H * (d < 0 ? 0.4 : small ? 0.2 : 0.37),
    s: d >= 0 ? 1 + d * (small ? 0.35 : 0.62) : 0.62 ** -d, rx: 0, ry: d >= 0 ? -16 * Math.min(d, 1.5) : 66 * (1 - 0.42 ** -d),
    z: 50 + Math.round(d * 4), o: clamp(6 + d, 0, 1) * clamp(2.6 - d, 0, 1),
  };
}
const flat = (d) => { // 積み重ね: 寝かせたジャケット
  const down = stand.v * H * (small ? 0.2 : 0.3);
  return { x: cx, y: cy + H * 0.06 + d * H * 0.095 + Math.sign(d) * Math.min(1, Math.abs(d)) * H * 0.03 + down, s: 0.86, rx: 66, ry: 0, z: 50 - Math.round(d * 4), o: clamp(4.4 - Math.abs(d), 0, 1) * (d < -0.5 ? 1 - stand.v : 1) };
};
const css = (node, p) => { node.style.transform = `translate3d(${p.x - D / 2}px,${p.y - D / 2}px,0) rotateX(${p.rx}deg) rotateY(${p.ry}deg) scale(${p.s})`; node.style.opacity = p.o; node.style.zIndex = Math.round(p.z); node.style.visibility = p.o < 0.01 ? 'hidden' : 'visible'; };
const blend = (a, b, t) => Object.fromEntries(Object.keys(a).map((key) => [key, mix(a[key], b[key], t)]));

let last = performance.now();
function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.25); last = now;
  pos.step(dt); stand.to = view === 'stack' && deck ? 1 : 0; stand.step(dt); turnOver.step(dt);
  const wanted = new Set(lane.filter((_, i) => i - pos.v > -6 && i - pos.v < (view === 'diagonal' ? 2.6 : 6)));
  if (deck) wanted.add(deck.disc);
  for (const disc of wanted) nodeFor(disc);

  for (const [disc, n] of nodes) {
    n.seat.to = deck?.disc === disc ? 1 : 0;
    const b = n.seat.step(dt), i = lane.indexOf(disc), away = !discs.includes(disc);
    if (i >= 0) n.slot.to = i;
    n.slot.step(dt);
    if (!wanted.has(disc) && b < 0.02) { n.record.remove(); n.sleeve.remove(); nodes.delete(disc); continue; }
    const d = away ? -1 : n.slot.v - pos.v, spinning = deck?.disc === disc && (playing() || cueing || runout || grip);
    if (!spinning && n.speed < 1) n.speed = 0;
    n.speed += ((spinning ? 200 : 0) - n.speed) * Math.min(1, dt * 2.6);
    if (!still) n.angle = (n.angle + n.speed * dt) % 360;
    if (n.speed > 0.05) n.spin.style.transform = `rotate(${n.angle}deg)`;
    if (view === 'stack') {
      const lying = flat(d), up = { x: cx - D * 0.16, y: H * (small ? 0.47 : 0.4), s: 0.82, rx: 0, ry: 0, z: 90, o: 1 };
      css(n.sleeve, { ...blend(lying, up, b), ...(away && { o: b }) });
      css(n.record, { ...up, x: up.x + D * 0.41 * clamp(b * 2 - 1, 0, 1), s: 0.79, z: 89, o: b > 0.5 ? 1 : 0 });
    } else {
      const lift = Math.sin(Math.PI * clamp(turnOver.v, 0, 1)), here = place(d);
      if (away) here.o = 0;
      const seat = { x: deckX, y: deckY - lift * H * 0.16, s: 500 * k / D, rx: TILT + turnOver.v * 360, ry: 0, z: 150, o: 1 };
      const p = blend(here, seat, b);
      p.y -= Math.sin(Math.PI * clamp(b, 0, 1)) * H * 0.03;
      if (b > 0.02) p.z = 150;
      css(n.record, p); n.sleeve.style.visibility = 'hidden';
    }
  }

  // ターンテーブルと針
  const shown = view !== 'stack', at = play ? { index: play.index, ms: position() } : held, seated = deck && (nodes.get(deck.disc)?.seat.v ?? 0) > 0.9;
  armAngle.to = at && seated && Math.abs(turnOver.v - turnOver.to) < 0.02 ? armFor(OUTER - (deck.side.starts[at.index] + at.ms) / deck.side.total * (OUTER - INNER)) : 44;
  if (runout) armAngle.to = armFor(INNER - 6 - Math.min(4, (performance.now() - runout.since) / 500));
  if (grip) { armAngle.v = armAngle.to = grip.angle; armAngle.speed = 0; }
  armLift.to = down() ? 0 : 1;
  armAngle.step(dt); armLift.step(dt);
  const base = `translate3d(${deckX - DECK.x * k}px,${deckY - DECK.y * k}px,0) rotateX(${TILT}deg)`;
  $('deck').style.transform = base; $('deck').style.zIndex = 100;
  $('arm').style.transform = `${base} translateZ(${10 + armLift.v * 26}px)`; $('arm').style.zIndex = 200;
  $('deck').style.opacity = $('arm').style.opacity = shown ? 1 : 0;
  $('armTurn').setAttribute('transform', `translate(${PIVOT}) rotate(${TO_CENTER - armAngle.v - 90})`);
  touch();
  if (nearest() !== shownIndex) { shownIndex = nearest(); ruler(); words(); }
  clockNote();
  requestAnimationFrame(frame);
}
// 曲が始まる少し前に針は降りていて、曲のない溝の音がする
const down = () => !grip && (playing() || (cueing && asked) || Boolean(runout));
const yearNow = () => { const at = play || held; return (at && deck?.side.tracks[at.index]?.year) || runout?.year || deck?.disc.year; };
function spot() {
  const at = play ? { index: play.index, ms: position() } : held;
  if (!deck || !(at || runout)) return null;
  const { scars, dust } = wearOf(deck.disc.uri), total = deck.side.total / 1000;
  return { uri: deck.disc.uri + deck.sideNo, year: yearNow(), at: at ? (deck.side.starts[at.index] + at.ms) / 1000 : total + (performance.now() - runout.since) / 1000, total, scars, dust };
}
const touch = () => needle(down(), spot);

// ---- 文字、背景色、ボタン ----
const focus = () => (deck && !browsing ? deck.disc : lane[nearest()]);
let wordsJob = 0, wordsNow = '';
function words() {
  const disc = focus(), track = deck && disc === deck.disc && (play || held) && deck.side.tracks[(play || held).index];
  buttons();
  const title = track ? track.name : disc?.title || '', artist = track ? track.artist || disc.artist : disc?.artist || '';
  const text = `${title}\n${artist}`;
  if (text !== wordsNow) {
    wordsNow = text;
    const mine = ++wordsJob;
    $('words').classList.add('swap');
    setTimeout(() => {
      if (mine !== wordsJob) return;
      $('title').textContent = title; $('artist').textContent = artist;
      $('words').classList.toggle('long', [...title].length > 16 || [...artist].length > 24);
      $('words').classList.remove('swap'); noteNow = ''; clockNote();
    }, still ? 0 : 170);
  }
  if (disc) palette(cover(disc)).then((colors) => { if (disc === focus()) $('tint').style.backgroundColor = wash(colors?.[0]); });
}
// ジャケットの色相だけを、ごく薄く背景に移す
function wash(color) {
  if (!color) return '#e9e7e2';
  const rgb = color.match(/\d+/g).map(Number), mean = (rgb[0] + rgb[1] + rgb[2]) / 3, base = [233, 231, 226];
  const spread = Math.max(...rgb.map((v) => Math.abs(v - mean))) || 1, power = Math.min(1, spread / 40) * 7;
  return `rgb(${base.map((v, i) => Math.round(v + (rgb[i] - mean) / spread * power)).join(' ')})`;
}
let noteNow = '';
function clockNote() {
  const disc = focus();
  let text = '';
  if (disc && deck?.disc === disc) {
    const at = play ? { index: play.index, ms: position() } : held, where = deck.sides.length > 1 ? `${sideName(deck.sideNo)}面` : '';
    const parent = disc.album || (disc.title !== $('title').textContent ? disc.title : '');
    text = [parent, where, at && `${clock(at.ms)} / ${clock(deck.side.tracks[at.index].duration)}`].filter(Boolean).join('　');
  } else if (disc) text = [disc.album, disc.year && `${disc.year}年`, disc.kind === 'playlist' && disc.count !== undefined && `${disc.count}曲`].filter(Boolean).join('　');
  if (text !== noteNow) { noteNow = text; $('note').textContent = text; }
}
const onDeck = () => deck && focus() === deck.disc;
function buttons() {
  $('main').disabled = !focus();
  $('main').textContent = !discs.length && !deck ? 'レコードなし' : !onDeck() ? 'かける' : runout ? '針を上げる' : playing() || cueing ? '一時停止' : '再生';
  const many = deck && deck.sides.length > 1;
  $('flip').hidden = !many || !onDeck();
  if (many) $('flip').textContent = `${sideName((deck.sideNo + 1) % deck.sides.length)}面へ裏返す`;
  $('flip').classList.toggle('call', finished);
  $('prev').setAttribute('aria-label', onDeck() ? '前の曲' : '前のレコード'); $('next').setAttribute('aria-label', onDeck() ? '次の曲' : '次のレコード');
}
function ruler() {
  const n = lane.length, count = Math.min(n, 41), now = nearest(), share = n > 1 ? now / (n - 1) : 0.5;
  $('ruler').hidden = !n;
  if ($('ticks').childElementCount !== count + 1) $('ticks').replaceChildren(...Array.from({ length: count }, (_, i) => { const t = el('i'); t.style.bottom = `${count > 1 ? i / (count - 1) * 100 : 50}%`; return t; }), el('i', { className: 'now' }));
  $('ticks').lastChild.style.bottom = `${share * 100}%`;
  const label = lane[now]?.year || `${now + 1} / ${n}`, inset = small ? 20 : 26;
  $('year').textContent = label; $('year').style.top = `calc(${inset}px + (100% - ${inset * 2}px) * ${1 - share})`;
  $('ruler').setAttribute('aria-valuemax', n); $('ruler').setAttribute('aria-valuenow', now + 1); $('ruler').setAttribute('aria-valuetext', `${lane[now]?.title} ${label}`);
}

// ---- レコードを送る ----
function browse(to, snap = true) {
  pos.to = clamp(snap ? Math.round(to) : to, snap ? 0 : -0.35, Math.max(0, lane.length - (snap ? 1 : 0.65)));
  if (!browsing && deck) { browsing = true; words(); }
  clearTimeout(idle);
  // しばらく触らなければ、再生中の曲の表示に戻る
  idle = setTimeout(() => { if (deck && !document.querySelector('dialog[open]')) { browsing = false; words(); } }, 7000);
}
let wheelTimer, wheelFrom = null;
$('scene').addEventListener('wheel', (e) => {
  e.preventDefault();
  wheelFrom ??= pos.to;
  browse(pos.to + clamp(Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY, -90, 90) / 320, false);
  clearTimeout(wheelTimer); wheelTimer = setTimeout(() => {
    // 少しだけ回したときも、必ず1枚は動かす
    const moved = pos.to - wheelFrom, from = wheelFrom; wheelFrom = null;
    browse(Math.abs(moved) > 0.1 && Math.abs(moved) < 1 ? from + Math.sign(moved) : pos.to);
  }, 130);
}, { passive: false });
let drag = null;
$('scene').onpointerdown = (e) => {
  if (e.button || grip) return;
  if (e.target.id === 'grab' && deck && view !== 'stack' && nodes.get(deck.disc)?.seat.v > 0.9) return hold(e);
  drag = { x: e.clientX, y: e.clientY, from: pos.to, moved: false, disc: e.target.closest('.record,.cover')?.disc, id: e.pointerId, delta: 0 }; };
$('scene').onpointermove = (e) => {
  if (grip) { if (e.pointerId === grip.id) swing(e); return; }
  if (!drag || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 6) return;
  if (!drag.moved) { drag.moved = true; if (deck && drag.disc === deck.disc) { drag.rub = true; drag.rx = e.clientX; drag.ry = e.clientY; } $('scene').setPointerCapture(e.pointerId); $('scene').classList.add('held'); }
  if (drag.rub) { rub(Math.hypot(e.clientX - drag.rx, e.clientY - drag.ry)); drag.rx = e.clientX; drag.ry = e.clientY; return; }
  const ax = W * (small ? 0.52 : 0.37), ay = -H * (small ? 0.24 : 0.37);
  const steps = view === 'row' ? dx / (W * (small ? 0.3 : 0.17)) : view === 'stack' ? dy / (H * 0.095) : (dx * ax + dy * ay) / (ax * ax + ay * ay) * 1.3;
  const before = pos.to;
  browse(drag.from - steps, false); drag.delta = pos.to - before;
};
$('scene').onpointerup = $('scene').onpointercancel = (e) => {
  if (grip) { if (e.pointerId === grip.id) release(e.type === 'pointercancel'); return; }
  if (!drag) return;
  const d = drag; drag = null; $('scene').classList.remove('held');
  if (d.rub) { keepWipe(); return showWear(); }
  if (d.moved) return browse(pos.to + clamp(d.delta * 5, -1.5, 1.5));
  if (e.type === 'pointerup' && d.disc) { if (deck?.disc === d.disc) { browsing = false; toggle(); } else start(d.disc); }
};
function rulerTo(e) { const b = $('ticks').getBoundingClientRect(); browse(clamp((b.bottom - e.clientY) / b.height, 0, 1) * (lane.length - 1)); }
$('ruler').onpointerdown = (e) => { $('ruler').setPointerCapture(e.pointerId); rulerTo(e); };
$('ruler').onpointermove = (e) => { if ($('ruler').hasPointerCapture(e.pointerId)) rulerTo(e); };
addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]') || e.target.matches?.('input') || e.metaKey || e.ctrlKey || e.altKey) return;
  const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
  if (step) { e.preventDefault(); browse(nearest() + step); }
  if (e.key === ' ' && !e.target.matches?.('button')) { e.preventDefault(); $('main').click(); }
});
addEventListener('resize', () => { measure(); ruler(); });

// ---- 再生 ----
let noisy = true;
const unlock = () => { if (noisy) unlockNoise(); player.unlock?.(); };
async function start(disc, byHand = true) {
  unlock(); chosen = byHand;
  const mine = ++job;
  player.pause(); play = held = runout = null; cueing = false; finished = false; touch();
  try { if (!disc.tracks) await spotify.loadTracks(disc); } catch (e) { if (mine === job) { say(e.message); words(); } return; }
  if (mine !== job) return;
  if (!disc.tracks.length) return say('再生できる曲がありません。');
  put(disc);
  let index = 0;
  if (disc.startUri) deck.sides.forEach((s, n) => { const i = s.tracks.findIndex((t) => t.uri === disc.startUri); if (i >= 0) { deck.sideNo = n; deck.side = s; index = i; } });
  browsing = false; clearTimeout(idle);
  // 載せた盤が抜けた場所へ、次の盤が寄ってくる
  const i = discs.indexOf(disc);
  if (i >= 0) pos.to = clamp(i, 0, Math.max(0, lane.length - 1));
  cue(index, 0, 950);
}
// ---- 実物のプレイヤー（ATOM Lite）からの合図 ----
let chosen = false; // この画面で選んだレコードが載っている
async function onSignal({ down: lower, context, waiting }) {
  if (!lower) {
    // 面が終わった直後の停止は、針を上げた合図ではない
    if (runout) { if (performance.now() - runout.since > 1500) liftUp(); } else if (waiting) { job++; cueing = false; touch(); words(); }
    return;
  }
  unlock(); browsing = false;
  const other = /^spotify:(playlist|album):/.test(context) && context !== deck?.disc.uri;
  if (deck && (chosen || !other)) {
    if (finished) return turn(deck.sideNo + 1);
    const at = play ? { index: play.index, ms: position() } : held || { index: 0, ms: 0 };
    return cue(at.index, at.ms);
  }
  if (!other) return say('レコードを1枚選んで、かけてください。');
  const mine = ++job;
  try {
    const disc = discs.find((d) => d.uri === context && !d.startUri) || await spotify.fetchDisc(context);
    if (!disc.tracks) await spotify.loadTracks(disc);
    if (mine !== job) return;
    if (disc.kind === 'playlist') disc.tracks = shuffle(disc.tracks);
    start(disc, false);
  } catch (e) { if (mine === job) say(e.message); }
}
const shuffle = (list) => list.map((t) => [Math.random(), t]).sort((a, b) => a[0] - b[0]).map(([, t]) => t);
// 実物だけで操作しても音が出るよう、最初に触れたときに音を出せる状態にしておく
// 準備が終わる前のクリックは効かないので、効くまで待ち受ける
async function askForClick() {
  try { await player.ready(); } catch { return; }
  const text = '準備ができました。この画面を1回クリックすると、ATOM Lite から鳴らせます。';
  clearTimeout(messageTimer); $('message').textContent = text; $('message').hidden = false;
  const done = () => {
    unlock();
    for (const type of ['click', 'keydown']) removeEventListener(type, done, true);
    if ($('message').textContent === text) say('ATOM Lite から鳴らせます。');
  };
  for (const type of ['click', 'keydown']) addEventListener(type, done, true);
}

function put(disc) {
  const old = deck?.disc;
  const sides = splitSides(disc.tracks, disc.kind === 'playlist');
  deck = { disc, sides, sideNo: 0, side: sides[0] };
  turnOver.v = turnOver.to = 0;
  const n = nodes.get(disc), i = discs.indexOf(disc);
  align();
  if (n && i >= 0) n.slot.to = i;
  if (old && old !== disc) repaint(old);
  hinted = false; showWear();
  if (wearOf(disc.uri).dust > 0.5) say('ほこりが付いています。盤を指でなでると拭き取れます。');
  else if (view !== 'stack' && !read('record.gripHint')) { localStorage.setItem('record.gripHint', 'true'); say('針は指で持って、好きな場所に落とせます。'); }
}
// ---- ほこりと傷 ----
let hinted = false, brushed = 0;
function showWear() {
  if (!deck) return;
  const n = nodeFor(deck.disc);
  if (!n.wear) { n.wear = el('canvas', { className: 'wear' }); n.spin.append(n.wear); }
  drawWear(n.wear, deck.disc.uri);
}
function rub(distance) {
  const before = wearOf(deck.disc.uri).dust, dust = wipe(deck.disc.uri, distance / (500 * k) * 0.13);
  if (performance.now() - brushed > 110) { brushed = performance.now(); if (noisy) unlockNoise(); brush(); showWear(); }
  if (before > 0.02 && dust <= 0.02 && !hinted) { hinted = true; showWear(); say('ほこりが取れて、きれいになりました。'); }
}
// ---- 針を指で持つ ----
// 画面の位置を、傾いたターンテーブルの上での針の角度に直す
function armAt(e) {
  const eye = 1700, t = TILT * Math.PI / 180, ox = W / 2, oy = H * 0.42, sy = e.clientY - oy;
  const v = (eye * (sy - (deckY - oy))) / (eye * Math.cos(t) + sy * Math.sin(t)), s = eye / (eye - v * Math.sin(t));
  const x = DECK.x + ((e.clientX - ox) / s + ox - deckX) / k, y = DECK.y + v / k;
  return TO_CENTER - Math.atan2(y - PIVOT[1], x - PIVOT[0]) * 180 / Math.PI;
}
const REST = 44, LAST = armFor(INNER - 10);
function hold(e) {
  unlock(); job++; player.pause();
  play = runout = null; cueing = false; finished = false; browsing = false;
  grip = { id: e.pointerId, offset: armAngle.v - armAt(e), angle: armAngle.v };
  $('scene').setPointerCapture(e.pointerId); $('scene').classList.add('held'); swing(e);
}
function swing(e) {
  grip.angle = clamp(armAt(e) + grip.offset, LAST, REST + 2);
  const r = Math.sqrt(DIST ** 2 + ARM ** 2 - 2 * DIST * ARM * Math.cos(grip.angle * Math.PI / 180)), share = (OUTER - r) / (OUTER - INNER), old = held?.index;
  grip.end = share > 1; grip.off = r > OUTER + 14;
  if (grip.off || grip.end) held = null;
  else {
    const ms = clamp(share, 0, 0.9999) * deck.side.total, { starts } = deck.side;
    let index = starts.length - 1; while (index && starts[index] > ms) index--;
    held = { index, ms: ms - starts[index] };
  }
  if (held?.index !== old || !held) words();
}
function release(cancelled) {
  const g = grip; grip = null; $('scene').classList.remove('held'); unlock();
  if (g.end) endGroove(deck.side.tracks.at(-1).year);
  else if (held && !cancelled) return cue(held.index, held.ms, -500);
  words(); touch();
}
async function cue(index, ms, settle = 0) {
  const mine = ++job;
  if (playing()) player.pause();
  play = runout = null; held = { index, ms }; cueing = true; asked = false; finished = false;
  repaint(deck.disc); words(); touch();
  await wait(settle + 700);
  if (mine !== job) return;
  asked = true;
  try { await player.playAt(deck.side, index, ms, $('auto').checked ? deck.sides.slice(deck.sideNo + 1) : []); } catch (e) { if (mine === job) { cueing = false; words(); if (e.asleep) wake(); else say(e.message); } }
}
// 画面を消している間に次の面へ進んでいたら、盤もその面に合わせる
function follow(side) {
  if (!side || side === deck?.side || !deck?.sides.includes(side)) return false;
  deck.side = side; deck.sideNo = deck.sides.indexOf(side);
  turnOver.v = 0; turnOver.speed = 0; turnOver.to = 1;
  return true;
}
function onState(s) {
  if (s.ended) {
    if (!play) return;
    if (follow(s.side)) { play = { ...play, index: 0 }; repaint(deck.disc); }
    const at = { index: play.index, ms: position() };
    job++; play = null; cueing = false; held = s.finished ? null : at;
    if (s.finished && deck.sideNo + 1 < deck.sides.length) finished = true;
    if (s.finished && !s.late) endGroove(deck.side.tracks[at.index]?.year);
    touch();
    words(); return remember();
  }
  const turned = play && follow(s.side);
  if (!deck || s.side !== deck.side || (!cueing && !play) || (cueing && !asked)) return; // 頼む前に届くのは、前の曲を止めた通知
  const changed = play?.index !== s.index && (play || held?.index !== s.index);
  play = s; held = null; cueing = false; touch(); words(); remember();
  if (turned || (changed && deck.disc.kind === 'playlist')) repaint(deck.disc);
}
// 面が終わっても、針を上げるまで終わりの溝を回り続ける
function endGroove(year) {
  const mine = job;
  runout = { since: performance.now(), year };
  if ($('auto').checked && deck.sideNo + 1 < deck.sides.length) setTimeout(() => { if (runout && mine === job) turn(deck.sideNo + 1); }, 3900);
  else setTimeout(() => { if (runout && mine === job) liftUp(); }, 600_000); // 忘れていても10分で上げる
}
function liftUp() { job++; runout = null; held = null; touch(); words(); }
function toggle() {
  unlock();
  if (runout) return liftUp();
  if (cueing) { job++; cueing = false; player.pause(); words(); } else if (play) { if (play.paused) { if (player instanceof RemotePlayer) cue(play.index, play.position); else player.resume(); } else player.pause(); } else if (held) cue(held.index, held.ms); else cue(0, 0);
}
async function turn(n, index = 0) {
  const mine = ++job;
  if (playing()) player.pause();
  play = held = runout = null; cueing = false; finished = false; touch(); words();
  await wait(500);
  if (mine !== job) return;
  turnOver.v = 0; turnOver.speed = 0; turnOver.to = 1;
  await wait(300);
  if (mine !== job) return;
  deck.sideNo = n; deck.side = deck.sides[n];
  held = { index, ms: 0 }; repaint(deck.disc); words();
  await wait(500);
  if (mine === job) cue(index, 0, 200);
}
function skip(step) {
  unlock();
  const index = (play || held)?.index ?? (runout ? deck.side.tracks.length + (step < 0 ? 0 : -1) : 0);
  if (step < 0 && play && position() > 3000) return cue(index, 0);
  if (deck.side.tracks[index + step]) return cue(index + step, 0);
  const n = deck.sideNo + step;
  if (deck.sides[n]) turn(n, step < 0 ? deck.sides[n].tracks.length - 1 : 0); else if (step < 0) cue(0, 0);
}
$('main').onclick = () => { if (onDeck()) toggle(); else if (focus()) start(focus()); };
$('prev').onclick = () => (onDeck() ? skip(-1) : browse(nearest() - 1));
$('next').onclick = () => (onDeck() ? skip(1) : browse(nearest() + 1));
$('flip').onclick = () => { unlock(); turn((deck.sideNo + 1) % deck.sides.length); };

// ---- 続きから、設定 ----
const SESSION = 'record.session', SETTINGS = 'record.settings';
function remember() {
  if (!deck) return;
  const at = play ? { index: play.index, ms: position() } : held || { index: 0, ms: 0 }, { tracks, ...about } = deck.disc;
  localStorage.setItem(SESSION, JSON.stringify({ disc: about, side: deck.sideNo, index: at.index, ms: Math.round(at.ms), track: deck.side.tracks[at.index].uri }));
}
setInterval(() => { if (playing()) { remember(); listened(deck.disc.uri, 5); } showWear(); }, 5000);
addEventListener('pagehide', () => { if (deck && spotify.isConnected() === !deck.disc.uri.startsWith('demo:')) remember(); });
function saveSettings() {
  localStorage.setItem(SETTINGS, JSON.stringify({ ...read(SETTINGS), volume: $('volume').value, noise: $('noise').value, air: $('air').value, care: $('care').value, auto: $('auto').checked, view, source, appPress: looks.press.base, label: looks.label.base }));
}
function restoreSettings() {
  prepareSettings();
  const s = read(SETTINGS) || {};
  for (const look of Object.values(looks)) { look.own = read(look.key) || {}; if (known(look, s[look.setting])) look.base = s[look.setting]; }
  // 「無地」は、以前は盤の種類だった
  for (const uri in looks.press.own) if (looks.press.own[uri] === 'plain') { looks.press.own[uri] = 'label'; looks.label.own[uri] = 'plain'; }
  if (s.volume) $('volume').value = s.volume;
  if (s.noise) $('noise').value = s.noise;
  $('auto').checked = s.auto ?? isPhone; // スマホでは画面を消していても続くように
  if (['diagonal', 'row', 'stack'].includes(s.view)) view = s.view;
  if (['playlists', 'albums', 'recent'].includes(s.source)) source = s.source;
  for (const id of ['air', 'care']) if ([...$(id).options].some((o) => o.value === s[id])) $(id).value = s[id];
  setNoise(+$('noise').value); setRoom({ care: $('care').value }); useAir();
}
async function restoreRecord() {
  const s = read(SESSION), mine = job;
  if (!s || spotify.isConnected() === s.disc.uri.startsWith('demo:')) return;
  const disc = discs.find((d) => same(d, s.disc)) || (spotify.isConnected() ? s.disc : null);
  if (!disc) return;
  if (!disc.tracks) await spotify.loadTracks(disc);
  if (mine !== job || !disc.tracks.length) return;
  put(disc);
  let n = s.side, i = s.index;
  if (deck.sides[n]?.tracks[i]?.uri !== s.track) { n = deck.sides.findIndex((x) => x.tracks.some((t) => t.uri === s.track)); i = n < 0 ? 0 : deck.sides[n].tracks.findIndex((t) => t.uri === s.track); }
  deck.sideNo = Math.max(0, n); deck.side = deck.sides[deck.sideNo];
  held = { index: i, ms: Math.min(s.ms, Math.max(0, deck.side.tracks[i].duration - 1000)) };
  const now = await player.adopt?.(deck.sides).catch(() => null);
  if (now && mine === job) { deck.side = now.side; deck.sideNo = deck.sides.indexOf(now.side); play = now; held = null; }
  repaint(disc); words();
}
function setView(v) {
  const now = lane[nearest()];
  view = v; align();
  if (now) pos.to = Math.max(0, lane.indexOf(now));
  document.body.dataset.view = v; measure();
  all('#views button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === v));
  $('hint').textContent = v === 'stack' ? '上下にドラッグ・矢印キーで送る' : 'ドラッグ・スクロール・矢印キーで送る';
}
all('#views button').forEach((b) => { b.onclick = () => { setView(b.dataset.view); saveSettings(); }; });
$('volume').oninput = () => { player.setVolume(+$('volume').value); saveSettings(); };
$('noise').oninput = () => { setNoise(+$('noise').value); saveSettings(); };
$('care').onchange = () => { setRoom({ care: $('care').value }); saveSettings(); };
$('air').onchange = () => { saveSettings(); useAir(true); };
// 「今日の天気」のあいだは、1時間ごとに取り直す
let airJob = 0;
async function useAir(ask) {
  const mine = ++airJob, pick = $('air').value;
  if (pick !== 'today') { setRoom({ air: pick }); return describeAir(); }
  setRoom({ air: 'auto' }); describeAir('天気を調べています…');
  try {
    const { inside } = await todayAir(ask);
    if (mine === airJob) { setRoom({ air: inside }); describeAir(); }
  } catch (e) { if (mine === airJob) describeAir(e.message); }
}
setInterval(() => { if ($('air').value === 'today' && !document.hidden) useAir(); }, 3600_000);
function describeAir(text) {
  const w = $('air').value === 'today' && lastWeather();
  $('airNote').hidden = $('air').value !== 'today';
  $('airText').textContent = text || (w ? `外は${Math.round(w.outside.t)}℃・${Math.round(w.outside.h)}%。部屋の中は${w.inside.t}℃・${w.inside.h}%くらいとみて鳴らします。` : '');
}
function describeNoise() {
  const now = { winter: '冬', mild: '春・秋', rainy: '梅雨', hot: '夏' }[airNow()];
  $('air').options[0].textContent = `季節に合わせる（いまは${now}）`;
  $('wearNote').hidden = !deck;
  if (deck) $('wearNote').textContent = `「${deck.disc.title}」は、${describeWear(deck.disc.uri)}`;
  $('eraNote').textContent = deck ? `いまの曲は${yearNow() ? `${yearNow()}年` : '年代不明'}なので、「${eraOf(yearNow()).name}」のノイズです。` : 'ノイズは曲の発売年に合わせて変わります。';
}
$('auto').onchange = saveSettings;

// ---- 音を出す機器 ----
async function fillOutputs() {
  const now = output(), option = (value, text) => el('option', { value, textContent: text });
  const base = [option('auto', isPhone ? 'このスマホの Spotify アプリ' : 'いま使っている Spotify アプリ'), option('browser', isPhone ? 'このページ（消音中もノイズあり）' : 'このブラウザ')];
  let found = [];
  try { found = await listDevices(); } catch (e) { say(e.message); }
  const chosen = now.mode === 'device' ? found.find((d) => d.id === now.id) || found.find((d) => d.name === now.name) || now : null;
  if (chosen === now) found.push(now);
  $('output').replaceChildren(...base, ...found.map((d) => option(d.id, d.name + (d === now ? '（見つかりません）' : ''))));
  $('output').value = chosen ? chosen.id : now.mode;
}
$('output').onchange = async () => {
  const pick = $('output').selectedOptions[0], before = output().mode;
  const next = ['auto', 'browser'].includes(pick.value) ? { mode: pick.value } : { mode: 'device', id: pick.value, name: pick.textContent.replace('（見つかりません）', '') };
  if ((before === 'browser') !== (next.mode === 'browser')) { player.pause(); remember(); setOutput(next); return location.reload(); }
  setOutput(next); player.forget();
  try { const id = await player.find(); if (id) await player.move(id); else wake(); } catch (e) { say(e.message); }
};
// Spotify アプリが眠っているとき。開いて戻ってきたら、自動で続きを始める
function wake() {
  const other = output().mode === 'device';
  $('wakeText').textContent = other ? `「${output().name}」の Spotify を開いてから、もう一度試してください。` : 'Spotify アプリを開いてから、このページに戻ってください。戻ると再生が始まります。';
  $('wakeOpen').hidden = other;
  $('wakeOpen').href = deck?.disc.uri.startsWith('spotify:') ? deck.disc.uri : 'spotify:';
  if ($('settings').open) $('settings').close();
  if (!$('wake').open) $('wake').showModal();
}
let waking = false;
async function retry() {
  if (waking || !$('wake').open) return;
  waking = true; $('wakeRetry').disabled = true;
  try {
    for (let n = 0; n < 5 && $('wake').open; n++) {
      if (await player.find()) { $('wake').close(); if (!playing() && !cueing && deck) cue((play || held)?.index ?? 0, play ? position() : held?.ms ?? 0); return; }
      await new Promise((r) => setTimeout(r, 1000));
    }
    if ($('wake').open) $('wakeText').textContent = 'まだ見つかりません。Spotify アプリで何か1曲を再生してから、戻ってみてください。';
  } catch (e) { say(e.message); } finally { waking = false; $('wakeRetry').disabled = false; }
}
$('wakeRetry').onclick = retry;
document.addEventListener('visibilitychange', () => { if (!document.hidden) retry(); });
$('openSettings').onclick = () => { describeNoise(); $('settings').showModal(); if (spotify.isConnected()) fillOutputs(); };
all('[data-close]').forEach((b) => { b.onclick = () => b.closest('dialog').close(); });
all('dialog').forEach((d) => { d.addEventListener('click', (e) => { if (e.target === d && d.classList.contains('sheet')) d.close(); }); });

// ---- 盤とラベルを選ぶ ----
let tab = 'press', dressing = null;
async function openLooks(which) {
  tab = which; dressing ??= focus();
  if (!dressing) return;
  const look = looks[tab], press = lookOf(looks.press, dressing), on = deck?.disc === dressing;
  all('#lookTabs button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.look === tab));
  $('lookFor').textContent = tab === 'label' && press === 'picture' ? `${dressing.title}（ピクチャー盤なので、ラベルは見えません）` : dressing.title;
  $('tiles').replaceChildren(...look.list.map(([value, name]) => {
    const face = svg('svg', { viewBox: tab === 'label' ? '-100 -100 200 200' : '-250 -250 500 500' });
    paint(face, dressing, { ...(on ? { side: deck.side, sideNo: deck.sideNo } : {}), style: tab === 'press' ? value : press === 'picture' ? 'label' : press, label: tab === 'label' ? value : undefined });
    const b = el('button', { onclick: () => dress(value) }, el('div', { className: 'record' }, el('div', { className: 'disc' }, face)), name);
    b.setAttribute('aria-pressed', lookOf(look, dressing) === value);
    b.dataset.value = value;
    return b;
  }));
  $('lookReset').disabled = !known(look, look.own[dressing.uri]);
  if (!$('looks').open) { $('settings').close(); $('looks').showModal(); }
}
function dress(value) {
  const look = looks[tab];
  if (value === null) delete look.own[dressing.uri];
  else if (document.querySelector('[name=scope]:checked').value === 'all') { look.base = value; delete look.own[dressing.uri]; } else look.own[dressing.uri] = value;
  localStorage.setItem(look.key, JSON.stringify(look.own)); saveSettings();
  for (const disc of nodes.keys()) repaint(disc);
  all('#tiles button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.value === lookOf(look, dressing)));
  $('lookReset').disabled = !known(look, look.own[dressing.uri]);
}
$('openLooks').onclick = () => openLooks('press');
all('#lookTabs button').forEach((b) => { b.onclick = () => openLooks(b.dataset.look); });
$('lookReset').onclick = () => dress(null);
$('looks').onclose = () => { dressing = null; $('tiles').replaceChildren(); };

// ---- レコードを読み込む ----
const NAMES = { playlists: 'プレイリスト', albums: 'アルバム', recent: '最近聴いた曲', tracks: 'お気に入り曲のアルバム', search: '検索結果' };
let shelfJob = 0;
async function openShelf(from, query) {
  const mine = ++shelfJob;
  if (!spotify.canRead(from)) {
    say(`「${NAMES[from]}」を読むには、Spotify での許可がもう1つ必要です。設定の「許可を追加」から進めてください。`);
    $('settings').showModal();
    return false;
  }
  let found = [];
  const seen = new Set();
  try {
    for (let offset = 0, n = 0; offset !== null && n < (from === 'search' ? 2 : 4); n++) {
      const page = await spotify.fetchShelf(from, offset, query);
      if (mine !== shelfJob) return false;
      found.push(...page.discs.filter((d) => { const id = d.startUri || d.uri; return !seen.has(id) && seen.add(id); }));
      offset = page.next;
    }
  } catch (e) { if (mine === shelfJob) { say(e.message); if (!discs.length) words(); } return false; }
  // 左下が過去、右上が未来
  if (from === 'albums' || from === 'tracks') found.sort((a, b) => (a.year || '0').localeCompare(b.year || '0'));
  if (from === 'recent') found.reverse();
  if (['playlists', 'albums', 'recent'].includes(from)) { source = from; saveSettings(); }
  if (!found.length) say(from === 'search' ? '見つかりませんでした。' : 'まだレコードがありません。');
  if (deck) found = found.map((d) => (same(d, deck.disc) ? deck.disc : d));
  shelve(found, from === 'search' || from === 'playlists' ? 0 : from === 'recent' ? found.length - 1 : found.length - 2);
  all('#sources button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.source === from));
  $('listTitle').textContent = from === 'search' ? `「${query}」` : NAMES[from];
  return true;
}
function shelve(found, at) {
  discs = found; align();
  pos.to = clamp(at, 0, Math.max(0, lane.length - 1)); pos.v = pos.to - 1.6; pos.speed = 0;
  browsing = Boolean(deck) && browsing;
  $('rows').replaceChildren(...found.map((d) => {
    const b = el('button', { onclick: () => { $('list').close(); if (lane.includes(d)) browse(lane.indexOf(d)); else { browsing = false; words(); } } }, el('b', { textContent: d.title }), el('span', { textContent: d.artist }), el('time', { textContent: d.year && d.kind === 'album' ? d.year : d.count !== undefined ? `${d.count}曲` : '' }));
    return el('li', {}, b);
  }));
  words(); ruler();
}
all('#sources button').forEach((b) => { b.onclick = async () => { if (!spotify.isConnected()) return $('settings').showModal(); if (await openShelf(b.dataset.source)) browse(pos.to); }; });
$('openList').onclick = () => { all('#rows button').forEach((b, i) => b.toggleAttribute('aria-current', discs[i] === focus())); $('list').showModal(); $('rows').children[discs.indexOf(focus())]?.scrollIntoView({ block: 'center' }); };
$('search').onsubmit = (e) => { e.preventDefault(); const q = $('query').value.trim(); if (q) openShelf('search', q); };
$('liked').onclick = () => openShelf('tracks');

// ---- 接続 ----
$('redirect').textContent = spotify.redirectUri;
$('connectForm').onsubmit = (e) => { e.preventDefault(); spotify.login($('clientId').value.trim()); };
$('disconnect').onclick = () => { player.pause(); deck = null; spotify.disconnect(); localStorage.removeItem(SESSION); location.reload(); };

async function boot() {
  restoreSettings(); setView(view); requestAnimationFrame(frame);
  try { await spotify.finishLogin(); } catch (e) { say(e.message); }
  // 長い Client ID をスマホで打たずに済むよう、「#client=…」付きのリンクからも受け取る
  const given = new URLSearchParams(location.hash.slice(1)).get('client');
  $('clientId').value = spotify.clientId() || (/^[0-9a-zA-Z]{32}$/.test(given || '') ? given : '');
  const connected = spotify.isConnected();
  if (connected) {
    const remote = output().mode !== 'browser';
    player = remote ? new RemotePlayer() : new spotify.SpotifyPlayer(+$('volume').value, isPhone ? 'レコードプレーヤー（スマホ）' : undefined); player.onError = say;
    if (!remote) player.onSignal = onSignal;
    $('outputBox').hidden = false; $('volumeRow').hidden = $('classic').hidden = remote || isPhone; // 音量は、音を出す機器の側で変える
    if (!remote && isPhone) playHere();
    if (remote && isPhone) { noisy = mixWithApps(); $('noiseRow').hidden = $('roomBox').hidden = !noisy; $('noiseNote').hidden = !navigator.audioSession; }
    $('disconnect').hidden = false; $('howto').hidden = true;
    $('connect').textContent = spotify.canRead('recent') && spotify.canRead('playlists') ? 'ログインし直す' : '許可を追加';
    if (!spotify.canRead(source)) source = 'albums';
  } else { player = new DemoPlayer(); $('search').hidden = $('liked').hidden = true; }
  player.onState = onState;
  if (connected) await openShelf(source); else { shelve([...demoAlbums], 3); $('hint').textContent = 'デモ用レコード（曲の音は出ません）'; }
  document.body.classList.add('ready');
  try { await restoreRecord(); } catch (e) { say(e.message); }
  if (player.onSignal && !isPhone) askForClick();
}
boot();
