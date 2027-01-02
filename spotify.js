const API = 'https://api.spotify.com/v1';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
// email / private は Web Playback SDK の権限確認用。アプリ側では読み取らない。
const SCOPES = 'streaming user-read-email user-read-private user-library-read user-read-playback-state user-modify-playback-state playlist-read-private playlist-read-collaborative user-read-recently-played';
const KEY = 'record.spotify';

export const redirectUri = new URL('.', location.href).href; // サブフォルダーに置いても動くように
const load = () => JSON.parse(localStorage.getItem(KEY) || '{}');
const save = (patch) => localStorage.setItem(KEY, JSON.stringify({ ...load(), ...patch }));
export const clientId = () => load().clientId || '';
export const isConnected = () => Boolean(load().refresh);
const NEEDS = { playlists: 'playlist-read-private', recent: 'user-read-recently-played' };
export const canRead = (source) => !NEEDS[source] || (load().scope || '').split(' ').includes(NEEDS[source]);
export const disconnect = () => localStorage.setItem(KEY, JSON.stringify({ clientId: clientId() }));

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = () => b64url(crypto.getRandomValues(new Uint8Array(48)));

export async function login(id) {
  save({ clientId: id });
  const verifier = random(), state = random();
  sessionStorage.setItem('pkce', JSON.stringify({ verifier, state }));
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  location.assign('https://accounts.spotify.com/authorize?' + new URLSearchParams({
    client_id: id, response_type: 'code', redirect_uri: redirectUri, scope: SCOPES, state,
    code_challenge_method: 'S256', code_challenge: b64url(new Uint8Array(hash)),
  }));
}

async function requestToken(params) {
  const res = await fetch(TOKEN_URL, { method: 'POST', body: new URLSearchParams({ client_id: clientId(), ...params }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (body.error === 'invalid_grant') { disconnect(); throw new Error('ログインの期限が切れました。もう一度 Spotify につないでください。'); }
    throw new Error(`Spotify の認証に失敗しました（${body.error_description || res.status}）`);
  }
  save({ access: body.access_token, expires: Date.now() + body.expires_in * 1000, ...(body.scope && { scope: body.scope }), ...(body.refresh_token && { refresh: body.refresh_token }) });
  return body.access_token;
}

// Spotify のログイン画面から戻ってきたときの処理
export async function finishLogin() {
  const q = new URLSearchParams(location.search);
  if (!q.has('code') && !q.has('error')) return;
  history.replaceState(null, '', location.pathname);
  const saved = JSON.parse(sessionStorage.getItem('pkce') || 'null');
  sessionStorage.removeItem('pkce');
  if (q.has('error')) throw new Error(`Spotify へのログインを中止しました（${q.get('error')}）`);
  if (!saved || saved.state !== q.get('state')) throw new Error('ログインを確認できませんでした。もう一度お試しください。');
  await requestToken({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: redirectUri, code_verifier: saved.verifier });
}

let refreshing = null;
function token() {
  const { access, expires, refresh } = load();
  if (access && Date.now() < expires - 60_000) return Promise.resolve(access);
  if (!refresh) return Promise.reject(new Error('もう一度 Spotify につないでください。'));
  // 更新トークンは入れ替わることがあるので、同時に二重で更新しない
  return refreshing ??= requestToken({ grant_type: 'refresh_token', refresh_token: refresh }).finally(() => { refreshing = null; });
}

export async function api(path, options = {}) {
  const res = await fetch(API + path, { ...options, headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' } });
  const text = await res.text();
  if (!res.ok) {
    let detail = '';
    try { detail = JSON.parse(text).error.message; } catch {}
    const err = new Error(res.status === 429 ? 'Spotify への問い合わせが多すぎます。少し待ってからお試しください。' : `Spotify エラー ${res.status}${detail && `: ${detail}`}`);
    err.status = res.status;
    throw err;
  }
  return res.status === 204 || !text ? null : options.method ? null : JSON.parse(text);
}

const names = (artists) => (artists || []).map((x) => x.name).join(', ');
// 並び順は決まっていないので、一番大きい画像を選ぶ
const largest = (images) => (images || []).reduce((a, b) => ((b.width || 0) > (a?.width || 0) ? b : a || b), null)?.url || '';
const toTrack = (t) => ({ uri: t.uri, name: t.name, artist: names(t.artists), duration: t.duration_ms, image: largest(t.album?.images), year: (t.album?.release_date || '').slice(0, 4) });
const toAlbum = (a) => ({
  id: a.id, uri: a.uri, kind: 'album', title: a.name, artist: names(a.artists), image: largest(a.images), year: (a.release_date || '').slice(0, 4),
  tracks: a.tracks && !a.tracks.next ? a.tracks.items.map(toTrack) : null,
});
const toPlaylist = (p) => ({
  id: p.id, uri: p.uri, kind: 'playlist', title: p.name, artist: `プレイリスト・${p.owner?.display_name || ''}`.replace(/・$/, ''),
  image: largest(p.images), tracks: null, count: (p.items ?? p.tracks)?.total,
});

// 1枚のレコードにつき1曲。盤はその曲のアルバムで、その曲から始まる
const toRecent = ({ track }) => ({ ...toAlbum(track.album), tracks: null, title: track.name, artist: names(track.artists), album: track.album.name, startUri: track.uri });

// source: albums | tracks | playlists | recent | search
export async function fetchShelf(source, offset, query) {
  if (source === 'search') {
    const { albums } = await api('/search?' + new URLSearchParams({ q: query, type: 'album', limit: 10, offset })); // 個人用アプリの上限は10件
    return { discs: albums.items.filter(Boolean).map(toAlbum), next: albums.next ? offset + 10 : null };
  }
  if (source === 'recent') {
    const page = await api('/me/player/recently-played?limit=50');
    const seen = new Set();
    return { discs: page.items.filter((i) => i.track?.album?.id && !seen.has(i.track.uri) && seen.add(i.track.uri)).map(toRecent), next: null };
  }
  const page = await api(`/me/${source}?limit=50&offset=${offset}`);
  const discs = source === 'playlists' ? page.items.filter(Boolean).map(toPlaylist)
    : page.items.map((i) => (source === 'albums' ? i.album : i.track?.album)).filter((a) => a?.id).map(toAlbum);
  return { discs, next: page.next ? offset + 50 : null };
}

// 共有された URI（プレイリストかアルバム）から、レコードを1枚作る
export async function fetchDisc(uri) {
  const [, kind, id] = uri.split(':');
  const found = await api(`/${kind}s/${id}`);
  return kind === 'playlist' ? { ...toPlaylist(found), tracks: null } : toAlbum(found);
}

export async function loadTracks(disc) {
  if (disc.tracks) return;
  const tracks = [], playlist = disc.kind === 'playlist';
  for (let offset = 0, more = true; more; offset += 50) {
    let page;
    try { page = await api(playlist ? `/playlists/${disc.id}/items?limit=50&offset=${offset}` : `/albums/${disc.id}/tracks?limit=50&offset=${offset}`); } catch (e) {
      if (playlist && (e.status === 403 || e.status === 404)) throw new Error('このプレイリストは Spotify の制限で読み込めません。自分で作ったものを選んでください。');
      throw e;
    }
    // ローカルファイルとポッドキャストは、このプレーヤーでは再生できない
    const items = playlist ? page.items.map((i) => i.item ?? i.track).filter((x) => x?.type === 'track' && !x.is_local && x.is_playable !== false) : page.items;
    tracks.push(...items.map(toTrack));
    more = Boolean(page.next);
  }
  disc.tracks = tracks;
}

export class SpotifyPlayer {
  onState = () => {};
  onError = () => {};
  // 外（ATOM Lite など）から再生・停止を頼まれたとき。{ down, context }。設定しなければ、外からの再生には反応しない
  onSignal = null;
  #volume; #muted = false; #called = false; #context = null;
  #sdk; #device; #ready; #side = null; #start = 0; #last = 0; #shuffled = false; #expect = null; #wasPlaying = false; #loaded = false; #halt = false;

  constructor(volume, name = 'レコードプレーヤー') {
    this.#volume = volume;
    this.#ready = new Promise((resolve, reject) => {
      const start = () => {
        this.#sdk = new Spotify.Player({
          name, volume,
          getOAuthToken: (cb) => token().then(cb, (e) => this.onError(e.message)),
        });
        const fail = (text) => ({ message }) => { const e = new Error(`${text}（${message}）`); reject(e); this.onError(e.message); };
        this.#sdk.addListener('ready', ({ device_id }) => { this.#device = device_id; if (!this.#side) this.#mute(true); resolve(); });
        this.#sdk.addListener('initialization_error', fail('このブラウザでは Spotify を再生できません'));
        this.#sdk.addListener('authentication_error', fail('Spotify の認証に失敗しました'));
        this.#sdk.addListener('account_error', fail('Spotify Premium が必要です'));
        this.#sdk.addListener('playback_error', ({ message }) => this.onError(`再生できませんでした（${message}）`));
        this.#sdk.addListener('autoplay_failed', () => this.onError('ブラウザが再生を止めました。画面を1回クリックしてから、もう一度試してください。'));
        this.#sdk.addListener('player_state_changed', (s) => this.#receive(s));
        this.#sdk.connect();
      };
      if (window.Spotify) return start();
      window.onSpotifyWebPlaybackSDKReady = start;
      const script = document.createElement('script');
      script.src = 'https://sdk.scdn.co/spotify-player.js';
      script.onerror = () => { const e = new Error('Spotify の再生機能を読み込めませんでした。'); reject(e); this.onError(e.message); };
      document.head.append(script);
    });
    this.#ready.catch(() => {});
  }

  // クリック直後に呼ぶ。ブラウザの自動再生制限を解除する。まだ準備中なら false
  unlock() { if (!this.#device) return false; this.#sdk.activateElement(); return true; }
  ready() { return this.#ready; }

  async playAt(side, index, position) {
    const expect = { index, until: Date.now() + 4000 };
    this.#side = side;
    this.#start = this.#last = index;
    this.#expect = expect;
    this.#halt = false;
    this.#wasPlaying = false;
    await this.#ready;
    if (this.#expect !== expect) return;
    if (this.#shuffled) await this.#keepOrder();
    // 合図として鳴っている曲は、音を戻す前に止める
    if (this.#called) { this.#called = false; await this.#sdk.pause(); }
    await this.#mute(false);
    if (this.#expect !== expect) return;
    // 片面分の曲だけを渡し、面の終わりで自然に止まるようにする
    const uris = side.tracks.slice(index).map((t) => t.uri);
    const send = () => api(`/me/player/play?device_id=${this.#device}`, {
      method: 'PUT', body: JSON.stringify({ uris, position_ms: Math.round(position) }),
    });
    try { await send(); } catch (e) {
      if (e.status !== 404) throw e;
      // 接続直後は再生先がまだ登録されていないことがある
      await new Promise((r) => setTimeout(r, 1000));
      if (this.#expect === expect) await send();
    }
    // 鳴り始める前に外から止められると通知を見送ってしまうので、あとで確かめる
    setTimeout(async () => {
      if (this.#expect !== expect) return;
      const s = await this.#sdk.getCurrentState();
      if (s && this.#expect === expect) this.#receive(s);
    }, Math.max(0, expect.until - Date.now()) + 100);
  }
  pause() {
    if (this.#expect) this.#halt = true; // 再生の依頼中に止められたら、鳴り始めた時点で止める
    this.#expect = null;
    if (this.#loaded && !this.#called) this.#sdk.pause(); // 何も読み込んでいないときに呼ぶとエラーになる
  }
  resume() { return this.#sdk?.resume(); }
  #keepOrder() { return api(`/me/player/shuffle?state=false&device_id=${this.#device}`, { method: 'PUT' }).catch(() => {}); }
  setVolume(v) { this.#volume = v; if (!this.#muted) this.#sdk?.setVolume(v); }
  // レコードをかけていない間は音を消しておき、合図の曲が一瞬聞こえるのを防ぐ
  #mute(on) { if (on && !this.onSignal) return; this.#muted = on; return this.#sdk.setVolume(on ? 0 : this.#volume); }
  // 合図の曲は、針が下りるまで無音で鳴らしておく。その間に針が上がれば、停止の通知で分かる
  #signal(s) {
    if (s && !s.paused && !this.#called) {
      this.#called = true; this.#side = null; this.#wasPlaying = false;
      this.#shuffled = Boolean(s.shuffle);
      this.#mute(true);
      this.onSignal({ down: true, context: s.context?.uri || '' });
    } else if (!s || s.paused) {
      const waiting = this.#called;
      this.#called = false;
      this.onSignal({ down: false, waiting });
    }
  }

  #receive(s) {
    this.#loaded = Boolean(s);
    if (this.#halt && s) {
      if (!s.paused) { this.#halt = false; this.#sdk.pause(); }
      return;
    }
    const context = s?.context?.uri || '';
    const other = !this.#expect && s && !s.paused && /^spotify:(playlist|album):/.test(context) && context !== this.#context;
    if (this.onSignal && (this.#called ? !this.#expect : !this.#side || other)) return this.#signal(s);
    if (!this.#side) return;
    if (!s) { this.#wasPlaying = false; return this.onState({ ended: true }); } // 別の端末に再生が移った
    if (s.shuffle && !this.#shuffled) this.#keepOrder();
    this.#shuffled = Boolean(s.shuffle);

    const { tracks } = this.#side, final = tracks.length - 1;
    const current = s.track_window.current_track;
    // 地域によって別の URI に置き換わることがあるので、曲名でも探す。同じ曲が2回入っていれば先へ進んだ方とみなす
    const find = (same) => { const ahead = tracks.findIndex((t, i) => i >= this.#last && same(t)); return ahead >= 0 ? ahead : tracks.findIndex(same); };
    let index = find((t) => t.uri === current.uri);
    if (index < 0) index = find((t) => t.name === current.name);

    if (this.#expect && Date.now() < this.#expect.until && !(index === this.#expect.index && !s.paused)) return; // 前の曲の通知
    const settled = !this.#expect;
    if (!settled) this.#context = context;
    this.#expect = null;
    // 面の終わりでは、停止して頭に戻るか、関連曲の自動再生に移るか、リピートで頭から始まる
    const stopped = s.paused && s.position === 0 && this.#wasPlaying
      && (!s.track_window.next_tracks.length || current.uri === tracks[this.#start].uri);
    const looped = settled && this.#last === final && index >= 0 && index < final;
    if (index < 0 || stopped || looped) {
      const finished = stopped || this.#last === final;
      this.#side = null; this.#wasPlaying = false;
      if (!s.paused) this.#sdk.pause();
      this.#mute(true);
      return this.onState({ ended: true, finished });
    }
    this.#last = index;
    this.#wasPlaying = !s.paused;
    this.onState({ side: this.#side, index, position: s.position, paused: s.paused, at: performance.now() });
  }
}
