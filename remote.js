// Spotify アプリ（スマホなど）を遠隔操作する再生係。音はこのページからではなく、選んだ機器から出る。
import { api } from './spotify.js';

const KEY = 'record.output';
export const isPhone = matchMedia('(hover: none) and (pointer: coarse)').matches;
// { mode: 'browser' | 'auto' | 'device', id, name }
export const output = () => { try { return JSON.parse(localStorage.getItem(KEY)) || { mode: isPhone ? 'auto' : 'browser' }; } catch { return { mode: 'auto' }; } };
export const setOutput = (v) => localStorage.setItem(KEY, JSON.stringify(v));
export const listDevices = async () => (await api('/me/player/devices')).devices.filter((d) => d.id && !d.is_restricted);

const MAX = 300; // 一度に渡す曲数の目安
const HANDHELD = ['Smartphone', 'Tablet'];

export class RemotePlayer {
  onState = () => {};
  onError = () => {};
  #device = null; #side = null; #queue = []; #start = 0; #last = 0; #state = null; #endsAt = 0;
  #turn = 0; #expect = null; #line = Promise.resolve(); #timer = 0; #ordered = false;

  constructor() {
    document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(this.#timer); else this.#next(0); });
  }

  // 外出先で家の機器を鳴らさないよう、スマホの「自動」ではスマホ以外を選ばない
  async find() {
    const want = output(), found = await listDevices();
    const pick = (list) => list.find((d) => d.is_active) || list[0];
    const device = want.mode === 'device' ? found.find((d) => d.id === want.id) || found.find((d) => d.name === want.name)
      : isPhone ? pick(found.filter((d) => HANDHELD.includes(d.type))) : pick(found);
    this.#device = device?.id || null;
    return this.#device;
  }
  forget() { this.#device = null; this.#ordered = false; }

  // rest: この面のあとに続けて流す面。画面を消していても曲が途切れないよう、先にまとめて渡す
  playAt(side, index, position, rest = []) {
    const mine = ++this.#turn, sides = [side];
    for (const s of rest) { if (sides.reduce((n, x) => n + x.tracks.length, s.tracks.length) > MAX) break; sides.push(s); }
    this.#queue = sides.flatMap((s) => s.tracks.map((track, i) => ({ side: s, index: i, track })));
    this.#side = side; this.#start = this.#last = index; this.#state = null;
    this.#expect = { at: index, until: Infinity };
    clearTimeout(this.#timer);
    return this.#run(async () => {
      if (mine !== this.#turn) return;
      const body = JSON.stringify({ uris: this.#queue.slice(index).map((q) => q.track.uri), position_ms: Math.round(position) });
      try {
        for (let again = false; ; again = true) {
          if (!this.#device && !await this.find()) throw Object.assign(new Error('音を出す Spotify が見つかりません。'), { asleep: true });
          if (mine !== this.#turn) return;
          if (!this.#ordered) { await api(`/me/player/shuffle?state=false&device_id=${this.#device}`, { method: 'PUT' }).then(() => { this.#ordered = true; }, () => {}); }
          if (mine !== this.#turn) return;
          try { await api(`/me/player/play?device_id=${this.#device}`, { method: 'PUT', body }); break; } catch (e) {
            if (e.status !== 404) throw e;
            this.#device = null;
            if (again) throw Object.assign(new Error('音を出す Spotify から返事がありません。'), { asleep: true });
            await new Promise((r) => setTimeout(r, 1000));
          }
        }
      } catch (e) {
        if (mine !== this.#turn) return;
        this.#stop();
        throw e;
      }
      if (mine !== this.#turn) return;
      this.#expect = { at: index, until: Date.now() + 5000 };
      this.#next(500);
    });
  }
  pause() {
    if (!this.#side || this.#state?.paused) return;
    const mine = ++this.#turn, s = this.#state;
    this.#expect = null;
    if (s) this.#tell(this.#last, this.#now(), true);
    this.#run(() => api('/me/player/pause' + (this.#device ? `?device_id=${this.#device}` : ''), { method: 'PUT' }))
      .catch((e) => { if (e.status !== 403 && e.status !== 404) this.onError(e.message); }) // すでに止まっている
      .then(() => { if (mine === this.#turn) this.#next(1500); });
  }
  setVolume() {}
  async move(id) { this.forget(); this.#device = id; if (this.#state && !this.#state.paused) { await api('/me/player', { method: 'PUT', body: JSON.stringify({ device_ids: [id], play: true }) }); this.#next(1500); } }

  // 開き直したとき、このレコードがもう鳴っていれば、その続きに針を合わせる
  async adopt(sides) {
    const mine = this.#turn, s = await api('/me/player');
    if (mine !== this.#turn || !s?.is_playing || !s.item) return null;
    const queue = sides.flatMap((side) => side.tracks.map((track, i) => ({ side, index: i, track })));
    const at = queue.findIndex((q) => same(q.track, s.item, true));
    if (at < 0) return null;
    this.#queue = queue; this.#start = this.#last = at; this.#device = s.device?.id || null;
    return this.#tell(at, s.progress_ms, false, true);
  }

  // 停止と再生の依頼が入れ替わらないよう、順番に送る
  #run(job) { const done = this.#line.then(job); this.#line = done.catch(() => {}); return done; }
  #stop() { clearTimeout(this.#timer); this.#side = this.#state = this.#expect = null; }
  #now() { const s = this.#state; return s.paused ? s.position : Math.min(s.position + performance.now() - s.at, this.#queue[this.#last].track.duration); }
  #tell(at, position, paused, quiet) {
    const { side, index, track } = this.#queue[at];
    this.#side = side; this.#last = at;
    this.#state = { side, index, position, paused, at: performance.now() };
    if (!paused) this.#endsAt = Date.now() + this.#queue.slice(at).reduce((n, q) => n + q.track.duration, 0) - position;
    if (!quiet) this.onState(this.#state);
    this.#next(paused ? 10000 : Math.min(5000, track.duration - position + 700));
    return this.#state;
  }
  #next(ms) { clearTimeout(this.#timer); if (this.#side && !document.hidden) this.#timer = setTimeout(() => this.#look(), Math.max(0, ms)); }

  async #look() {
    const mine = this.#turn;
    let s;
    try { s = await api('/me/player'); } catch (e) {
      if (mine === this.#turn) this.#next(e.status === 429 ? 30000 : 5000);
      return;
    }
    if (mine !== this.#turn || !this.#side) return;
    const find = (sure) => { const ahead = this.#queue.findIndex((q, i) => i >= this.#last && same(q.track, s.item, sure)); return ahead >= 0 ? ahead : this.#queue.findIndex((q) => same(q.track, s.item, sure)); };
    let at = s?.item ? find(true) : -1;
    if (at < 0 && s?.item) at = find(false);
    if (this.#expect) {
      if (Date.now() < this.#expect.until && !(at === this.#expect.at && s.is_playing)) return this.#next(700); // まだ前の曲の返事
      this.#expect = null;
    }
    const was = this.#state && !this.#state.paused, over = was && Date.now() > this.#endsAt - 4000;
    const rewound = s && !s.is_playing && !s.progress_ms && (at === this.#start || at === this.#queue.length - 1);
    if (over && (at < 0 || rewound)) {
      const late = Date.now() - this.#endsAt > 15000, { side } = this.#queue.at(-1);
      this.#stop();
      // 終わってすぐ関連曲が始まったときだけ止める。あとから自分で選んだ曲は止めない
      if (s?.is_playing && !late) this.#run(() => api('/me/player/pause', { method: 'PUT' })).catch(() => {});
      return this.onState({ ended: true, finished: true, late, side });
    }
    if (at < 0) { this.#stop(); return this.onState({ ended: true }); } // 別の曲に替えられた、またはアプリが閉じた
    if (s.shuffle_state) this.#ordered = false;
    this.#tell(at, s.progress_ms || 0, !s.is_playing);
  }
}
// 地域によって別の URI に置き換わることがあるので、確かなものがなければ曲名でも探す
const same = (track, item, sure) => sure ? track.uri === item.uri || track.uri === item.linked_from?.uri : track.name === item.name;
