import { demoAlbums, DemoPlayer } from './demo.js';
import * as spotify from './spotify.js';
import { palette, knownPalette } from './palette.js';
import { drawRecord, svg, cover, STYLES, LABELS, OUTER, INNER } from './record.js';
import { splitSides, sideName } from './sides.js';
import { prepareSettings, unlockNoise, setNoise, needle } from './noise.js';

// Spotify は localhost をリダイレクト先として認めない
if (location.hostname === 'localhost') location.replace(location.href.replace('localhost', '127.0.0.1'));

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children); return n; };
const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

let messageTimer;
function say(text) {
  $('message').textContent = text; $('message').hidden = false;
  clearTimeout(messageTimer); messageTimer = setTimeout(() => { $('message').hidden = true; }, 7000);
}

// ---- 盤とアームの位置（座標は deck の 900×620 に対応）----
const CENTER = [330, 310], PIVOT = [740, 130], ARM = 465, REST = 44;
const DIST = Math.hypot(CENTER[0] - PIVOT[0], CENTER[1] - PIVOT[1]);
const TO_CENTER = Math.atan2(CENTER[1] - PIVOT[1], CENTER[0] - PIVOT[0]) * 180 / Math.PI;
const radiusToArm = (r) => Math.acos((DIST ** 2 + ARM ** 2 - r ** 2) / (2 * DIST * ARM)) * 180 / Math.PI;
const armToRadius = (a) => Math.sqrt(DIST ** 2 + ARM ** 2 - 2 * DIST * ARM * Math.cos(a * Math.PI / 180));

let player, disc = null, sides = [], sideNo = 0, side = null; // side: { tracks, starts, total }
let held = null;           // 針を降ろす予定の位置 { index, ms }
let play = null;           // { index, position, paused, at }
let mode = 'rest';         // rest | hold（続きから待機）| cue | play | drag
let spinning = false, job = 0;
let arm = REST, angle = 0, speed = 0, lift = 1, last = performance.now(), shown = '';

const position = () => play.paused ? play.position : Math.min(play.position + performance.now() - play.at, side.tracks[play.index].duration);
const wait = (ms) => new Promise((r) => setTimeout(r, still ? 0 : ms));
// 裏のタブではアニメーションが進まないので、待たずに先へ行く
const animate = (node, frames, options) => (still || document.hidden ? null
  : Promise.race([node.animate(frames, options).finished, wait(options.duration + 300)]));

function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.1); last = now;
  speed += ((spinning ? 200 : 0) - speed) * Math.min(1, dt * 2.6); // 200°/秒 = 33⅓回転
  if (!still) angle = (angle + speed * dt) % 360;
  $('disc').style.transform = `rotate(${angle}deg)`;

  if (mode !== 'drag') {
    let target = REST;
    const at = mode === 'play' && play ? { index: play.index, ms: position() } : mode === 'cue' || mode === 'hold' ? held : null;
    if (at) target = radiusToArm(OUTER - (side.starts[at.index] + at.ms) / side.total * (OUTER - INNER));
    arm += (target - arm) * (still ? 1 : Math.min(1, dt * 4));
  }
  lift += ((mode === 'play' ? 0 : 1) - lift) * Math.min(1, dt * 8);
  const turn = TO_CENTER - arm - 90;
  $('arm').setAttribute('transform', `translate(${PIVOT}) rotate(${turn}) scale(${1 + lift * 0.012})`);
  $('armShadow').setAttribute('transform', `translate(${PIVOT[0] + 4 + lift * 9} ${PIVOT[1] + 5 + lift * 11}) rotate(${turn})`);
  touch();
  showTime();
  requestAnimationFrame(frame);
}

const touch = () => needle(mode === 'play' && Boolean(play) && !play.paused);

let rows = [], lit = null; // rows[面][曲] = 曲リストのボタン
function showTime() {
  const at = play && mode === 'play' ? { index: play.index, ms: position() } : held;
  const text = at ? `${sideNo}|${at.index}|${clock(at.ms)}` : '';
  if (text === shown) return;
  shown = text;
  const row = at && rows[sideNo][at.index];
  if (lit && lit !== row) { lit.removeAttribute('aria-current'); lit.lastChild.textContent = lit.dataset.length; }
  if (row) {
    row.lastChild.textContent = `${clock(at.ms)} / ${row.dataset.length}`;
    if (lit !== row) {
      row.setAttribute('aria-current', 'true');
      showArt(at.index);
      const list = $('tracks'), top = row.parentNode.offsetTop;
      if (top < list.scrollTop || top + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top - 40;
    }
  }
  lit = row || null;
}

// ---- 再生操作 ----
function setSpin(on) { spinning = on; $('toggle').classList.toggle('on', on); $('toggle').setAttribute('aria-pressed', on); }
function park() { job++; play = held = null; mode = 'rest'; setSpin(false); touch(); }
function unlock() { unlockNoise(); player.unlock?.(); }

async function dropAt(index, ms) {
  const mine = ++job;
  if (play && !play.paused) player.pause();
  play = null;
  held = { index, ms };
  mode = 'cue';
  setSpin(true);
  await wait(1300);
  if (mine !== job) return;
  try { await player.playAt(side, index, ms); } catch (e) { if (mine === job) { park(); say(e.message); } }
}

function onState(s) {
  if (s.ended) {
    if (mode !== 'play') return;
    const at = { index: play.index, ms: position() };
    park();
    if (!s.finished) { held = at; mode = 'hold'; } // 別の端末に移っただけなら位置を残す
    if (s.finished && sideNo + 1 < sides.length) {
      if ($('auto').checked) return turnTo(sideNo + 1);
      $('flip').classList.add('ready');
    }
    return remember();
  }
  if (s.side !== side || (mode !== 'cue' && mode !== 'play')) return;
  play = s; held = null; mode = 'play'; setSpin(!s.paused); touch(); remember();
}

$('toggle').onclick = () => {
  unlock();
  if (mode === 'cue') { park(); player.pause(); }
  else if (held) dropAt(held.index, held.ms);
  else if (!play) dropAt(0, 0);
  else if (play.paused) player.resume();
  else player.pause();
};

const grip = $('armGrip');
const pointerArm = (e) => {
  const box = $('deck').getBoundingClientRect(), k = 900 / box.width;
  const a = Math.atan2((e.clientY - box.top) * k - PIVOT[1], (e.clientX - box.left) * k - PIVOT[0]) * 180 / Math.PI;
  return TO_CENTER - a;
};
let grabOffset = 0;
grip.onpointerdown = (e) => {
  if (!disc) return say('先に棚からレコードを選んでください。');
  grip.setPointerCapture(e.pointerId); grip.classList.add('held');
  unlock(); job++; player.pause(); play = held = null; mode = 'drag'; grabOffset = arm - pointerArm(e);
};
grip.onpointermove = (e) => { if (mode === 'drag') arm = Math.max(radiusToArm(INNER), Math.min(REST, pointerArm(e) + grabOffset)); };
grip.onpointerup = grip.onpointercancel = () => {
  grip.classList.remove('held');
  if (mode !== 'drag') return;
  const r = armToRadius(arm);
  if (r > 252) return park();
  const ms = Math.max(0, Math.min(1, (OUTER - r) / (OUTER - INNER))) * side.total;
  const index = side.starts.findLastIndex((s) => s <= ms);
  dropAt(index, Math.max(0, Math.min(ms - side.starts[index], side.tracks[index].duration - 1000)));
};

$('volume').oninput = (e) => { player.setVolume(+e.target.value); saveSettings(); };
$('noise').oninput = (e) => { setNoise(+e.target.value); saveSettings(); };
$('auto').onchange = () => saveSettings();

// ---- レコードを載せる ----
function pressRecord() {
  const url = cover(disc), colors = knownPalette(url);
  if (colors === undefined) palette(url).then(() => { if (disc && cover(disc) === url) pressRecord(); });
  drawRecord($('bands'), { disc, side, sideNo, style: lookOf(looks.press, disc), label: lookOf(looks.label, disc), colors });
  artUrl = '';
  showArt(play?.index ?? held?.index ?? 0);
}

// 盤のジャケットを、その曲のものに替える（アルバムは全曲同じ）
let artUrl = '';
function showArt(index) {
  const group = $('bands').querySelector('.art'), url = side.tracks[index].image || cover(disc);
  if (!group || url === artUrl) return;
  const first = !artUrl, size = +group.dataset.size;
  artUrl = url;
  const image = svg('image', { href: url, x: -size / 2, y: -size / 2, width: size, height: size, preserveAspectRatio: 'xMidYMid slice' });
  if (first) return group.append(image);
  image.addEventListener('load', async () => {
    if (url !== artUrl || !group.isConnected) return image.remove();
    await animate(image, [{ opacity: 0 }, { opacity: 1 }], { duration: 700 });
    while (image.previousSibling) image.previousSibling.remove();
  });
  image.addEventListener('error', () => image.remove());
  group.append(image);
}
// ---- 盤とラベルを選ぶ ----
// それぞれ標準が1つあり、レコードごとに別のものを選んでおける
const looks = {
  press: { name: '盤', list: STYLES, base: 'picture', own: {}, key: 'record.presses' },
  label: { name: 'ラベル', list: LABELS, base: 'jacket', own: {}, key: 'record.labels' },
};
const known = (look, value) => look.list.some(([v]) => v === value);
const lookOf = (look, d) => (known(look, look.own[d.uri]) ? look.own[d.uri] : look.base);
const lookName = (look, value) => look.list.find(([v]) => v === value)[1];
let tab = 'press';

function setLook(value) {
  const look = looks[tab];
  if (document.querySelector('[name=scope]:checked').value === 'all') { look.base = value; delete look.own[disc.uri]; } else look.own[disc.uri] = value;
  keepLooks();
}
function keepLooks() {
  localStorage.setItem(looks[tab].key, JSON.stringify(looks[tab].own));
  saveSettings(); pressRecord(); markLook();
}
function markLook() {
  const look = looks[tab], now = lookOf(look, disc), own = known(look, look.own[disc.uri]);
  document.querySelectorAll('#presses button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.style === now));
  $('pressNote').textContent = tab === 'label' && lookOf(looks.press, disc) === 'picture' ? 'このレコードはピクチャー盤なので、ラベルは見えません。「盤」でほかの盤を選ぶと見えます。'
    : own ? `このレコードは「${lookName(look, now)}」、ほかは標準の「${lookName(look, look.base)}」です。` : `標準の「${lookName(look, look.base)}」を使っています。`;
  $('pressReset').disabled = !own;
}
async function openLooks(which) {
  tab = which;
  document.querySelectorAll('#lookTabs button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.look === tab));
  const colors = await palette(cover(disc)), look = looks[tab], press = lookOf(looks.press, disc);
  $('presses').className = tab;
  $('presses').replaceChildren(...look.list.map(([value, name]) => {
    const picture = svg('svg', { viewBox: tab === 'label' ? '-100 -100 200 200' : '-250 -250 500 500', 'aria-hidden': 'true' });
    drawRecord(picture, { disc, side, sideNo, colors, style: tab === 'press' ? value : press === 'picture' ? 'label' : press, label: tab === 'label' ? value : lookOf(looks.label, disc) });
    const art = picture.querySelector('.art'), size = art && +art.dataset.size;
    art?.append(svg('image', { href: side.tracks[play?.index ?? held?.index ?? 0].image || cover(disc), x: -size / 2, y: -size / 2, width: size, height: size, preserveAspectRatio: 'xMidYMid slice' }));
    const b = el('button', { type: 'button', onclick: () => setLook(value) },
      el('div', { className: 'record' }, el('div', { className: 'disc' }, picture), ...(tab === 'press' ? [el('div', { className: 'sheen' })] : [])), name);
    b.dataset.style = value;
    return b;
  }));
  markLook();
  if (!$('pressDialog').open) $('pressDialog').showModal();
}
$('openPress').onclick = () => openLooks(tab);
document.querySelectorAll('#lookTabs button').forEach((b) => { b.onclick = () => openLooks(b.dataset.look); });
$('pressReset').onclick = () => { delete looks[tab].own[disc.uri]; keepLooks(); };
$('pressClose').onclick = () => $('pressDialog').close();
$('pressDialog').onclose = () => $('presses').replaceChildren();

function restoreLooks(settings) {
  for (const look of Object.values(looks)) look.own = read(look.key) || {};
  // 以前は「無地のラベル」が盤の1つだった
  for (const uri in looks.press.own) if (looks.press.own[uri] === 'plain') { looks.press.own[uri] = 'label'; looks.label.own[uri] = 'plain'; }
  if (settings?.press === 'plain') Object.assign(settings, { press: 'label', label: 'plain' });
  for (const [k, look] of Object.entries(looks)) if (known(look, settings?.[k])) look.base = settings[k];
}

function setSide(n) {
  sideNo = n; side = sides[n]; shown = '';
  pressRecord();
  const next = (n + 1) % sides.length;
  // 奇数番目の面の裏が次の面。それ以外は別の盤に替える
  $('flip').textContent = `${n % 2 === 0 && next || sides.length === 2 ? '裏返して' : '盤を替えて'} ${sideName(next)}面へ`;
  $('flip').classList.remove('ready');
}

function mount(next) {
  disc = next; sides = splitSides(disc.tracks, disc.kind === 'playlist');
  $('title').textContent = disc.title; $('artist').textContent = disc.artist;
  $('sleeve').replaceChildren(el('img', { src: cover(disc), alt: `${disc.title} のジャケット` }));
  $('sides').hidden = false;
  $('flip').hidden = $('autoLabel').hidden = sides.length < 2;
  lit = null;
  rows = sides.map((s, n) => s.tracks.map((t, i) => {
    const length = clock(t.duration), name = el('span', { textContent: t.name });
    if (disc.kind === 'playlist') name.append(el('small', { textContent: t.artist }));
    const b = el('button', { onclick: () => { unlock(); if (n === sideNo) dropAt(i, 0); else turnTo(n, i); } }, name, el('time', { textContent: length }));
    b.dataset.length = length;
    return b;
  }));
  $('tracks').replaceChildren(...rows.flatMap((list, n) => [
    ...(sides.length > 1 ? [el('li', { className: 'side' }, el('span', { textContent: `${sideName(n)}面` }), el('span', { textContent: clock(sides[n].total) }))] : []),
    ...list.map((b) => el('li', {}, b))]));
  $('tracks').scrollTop = 0;
  setSide(0);
  $('record').hidden = false; $('toggle').disabled = false;
  markCurrent();
}

// 盤を裏返して（または替えて）、その面を再生する
async function turnTo(n, index = 0) {
  park(); player.pause();
  const mine = job, tilt = 'perspective(900px) ';
  await wait(700); // 針が戻るのを待つ
  if (mine !== job) return;
  await animate($('record'), [{ transform: tilt + 'rotateY(0)' }, { transform: tilt + 'scale(1.06) rotateY(90deg)' }], { duration: 300, easing: 'ease-in' });
  if (mine !== job) return;
  setSide(n);
  await animate($('record'), [{ transform: tilt + 'scale(1.06) rotateY(-90deg)' }, { transform: tilt + 'rotateY(0)' }], { duration: 300, easing: 'ease-out' });
  if (mine === job) dropAt(index, 0);
}
$('flip').onclick = () => { unlock(); turnTo((sideNo + 1) % sides.length); };

async function choose(next) {
  unlock();
  park(); player.pause();
  const mine = job;
  markCurrent(next.uri);
  try { if (!next.tracks) await spotify.loadTracks(next); } catch (e) { if (mine === job) { markCurrent(); say(e.message); } return; }
  if (mine !== job) return;
  if (!next.tracks.length) { markCurrent(); return say('再生できる曲がありません。'); }
  if (disc) await animate($('record'), [{}, { transform: 'translateY(-30%)', opacity: 0 }], { duration: 260, easing: 'ease-in' });
  if (mine !== job) return;
  mount(next);
  await animate($('record'), [{ transform: 'translateY(-30%)', opacity: 0 }, {}], { duration: 420, easing: 'ease-out' });
  if (mine === job) dropAt(0, 0);
}

// ---- 続きから聴く ----
const SESSION = 'record.session', SETTINGS = 'record.settings';
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const saveSettings = () => localStorage.setItem(SETTINGS, JSON.stringify({ ...read(SETTINGS), volume: $('volume').value, noise: $('noise').value, auto: $('auto').checked, press: looks.press.base, label: looks.label.base }));

function remember() {
  if (!disc) return;
  const at = play ? { index: play.index, ms: position() } : held || { index: 0, ms: 0 };
  const { tracks, ...about } = disc;
  localStorage.setItem(SESSION, JSON.stringify({ disc: about, side: sideNo, index: at.index, ms: Math.round(at.ms), track: side.tracks[at.index].uri }));
}
setInterval(() => { if (play && !play.paused) remember(); }, 5000);
addEventListener('pagehide', () => { if (disc && spotify.isConnected() === !disc.uri.startsWith('demo:')) remember(); });

function restoreSettings() {
  prepareSettings();
  const s = read(SETTINGS);
  restoreLooks(s);
  if (!s) return;
  $('volume').value = s.volume; $('noise').value = s.noise; $('auto').checked = s.auto;
  setNoise(+s.noise);
}

async function restoreRecord() {
  const s = read(SESSION), mine = job;
  if (!s || spotify.isConnected() === s.disc.uri.startsWith('demo:')) return;
  const saved = spotify.isConnected() ? s.disc : demoAlbums.find((d) => d.uri === s.disc.uri);
  if (!saved) return;
  if (!saved.tracks) await spotify.loadTracks(saved);
  if (mine !== job || !saved.tracks.length) return;
  mount(saved);
  // プレイリストの中身が変わっていたら、同じ曲を探し直す
  let n = s.side, i = s.index;
  if (sides[n]?.tracks[i]?.uri !== s.track) {
    n = sides.findIndex((x) => x.tracks.some((t) => t.uri === s.track));
    i = n < 0 ? -1 : sides[n].tracks.findIndex((t) => t.uri === s.track);
  }
  if (n < 0) return;
  if (n) setSide(n);
  if (i || s.ms > 1000) { held = { index: i, ms: Math.min(s.ms, side.tracks[i].duration - 1000) }; mode = 'hold'; }
}

// ---- 棚 ----
function markCurrent(uri = disc?.uri) {
  document.querySelectorAll('.pick').forEach((b) => { if (b.dataset.uri === uri) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
}
const picks = (discs) => discs.map((d) => {
  const button = el('button', { className: 'pick', title: `${d.title} / ${d.artist}`, onclick: () => choose(d) },
    el('img', { src: cover(d), alt: '', loading: 'lazy' }), el('span', { textContent: d.title }), el('span', { textContent: d.artist }));
  button.dataset.uri = d.uri;
  return el('li', {}, button);
});

const EMPTY = {
  albums: '保存したアルバムがありません。検索や「お気に入り曲のアルバム」も試してください。',
  tracks: 'お気に入りの曲がありません。', playlists: 'プレイリストがありません。', search: '見つかりませんでした。',
};
let shelfJob = 0;
async function openShelf(source, query) {
  const mine = ++shelfJob, seen = new Set();
  document.querySelectorAll('#tabs button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.source === source));
  $('crate').replaceChildren(); $('crate').scrollLeft = 0;
  $('grant').hidden = spotify.canRead(source);
  if (!$('grant').hidden) { $('mode').textContent = 'プレイリストを読むには、Spotify での許可がもう1つ必要です。'; return; }
  $('mode').textContent = '読み込んでいます…';
  const more = async (offset) => {
    const page = await spotify.fetchShelf(source, offset, query);
    if (mine !== shelfJob) return;
    $('crate').append(...picks(page.discs.filter((d) => !seen.has(d.id) && seen.add(d.id))));
    markCurrent();
    if (page.next !== null) {
      const button = el('button', { className: 'more', textContent: 'もっと見る' }), li = el('li', {}, button);
      button.onclick = async () => { button.disabled = true; try { await more(page.next); li.remove(); } catch (e) { button.disabled = false; say(e.message); } };
      $('crate').append(li);
    }
    $('mode').textContent = !seen.size ? EMPTY[source] : source === 'search' ? `「${query}」の検索結果` : `${seen.size} 枚`;
  };
  try { await more(0); } catch (e) { if (mine === shelfJob) { $('mode').textContent = '読み込めませんでした'; say(e.message); } }
}
document.querySelectorAll('#tabs button').forEach((b) => { b.onclick = () => openShelf(b.dataset.source); });
$('search').onsubmit = (e) => { e.preventDefault(); const q = $('query').value.trim(); if (q) openShelf('search', q); };
$('grant').onclick = () => spotify.login(spotify.clientId());

// ---- 接続 ----
$('redirect').textContent = spotify.redirectUri;
$('connect').onclick = () => {
  if (spotify.isConnected()) { player.pause(); disc = null; spotify.disconnect(); localStorage.removeItem(SESSION); return location.reload(); }
  $('clientId').value = spotify.clientId(); $('setup').showModal();
};
$('cancel').onclick = () => $('setup').close();
$('setupForm').onsubmit = (e) => { e.preventDefault(); spotify.login($('clientId').value.trim()); };

async function boot() {
  restoreSettings();
  requestAnimationFrame(frame);
  try { await spotify.finishLogin(); } catch (e) { say(e.message); }
  if (spotify.isConnected()) {
    player = new spotify.SpotifyPlayer(+$('volume').value);
    player.onError = say;
    $('tabs').hidden = $('search').hidden = false; $('connect').textContent = '接続を解除';
    openShelf('albums');
  } else {
    player = new DemoPlayer();
    $('crate').replaceChildren(...picks(demoAlbums));
  }
  player.onState = onState;
  try { await restoreRecord(); } catch (e) { say(e.message); }
}
boot();
