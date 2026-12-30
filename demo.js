// Spotify につながなくても動きを確かめられる、架空のレコード。
const art = (bg, body) => 'data:image/svg+xml,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300"><rect width="300" height="300" fill="${bg}"/>${body}</svg>`);
const rings = (c) => [130, 100, 70, 40].map((r) => `<circle cx="150" cy="190" r="${r}" fill="none" stroke="${c}" stroke-width="13"/>`).join('');
const bars = (c) => Array.from({ length: 9 }, (_, i) => `<rect x="${24 + i * 29}" y="${40 + ((i * 53) % 130)}" width="17" height="260" fill="${c}"/>`).join('');

const make = (id, title, artist, image, names) => {
  const tracks = names.map((name, i) => ({ uri: `demo:${id}:${i}`, name, duration: (150 + ((i * 47 + id * 31) % 130)) * 1000 }));
  return { id: `demo${id}`, uri: `demo:${id}`, kind: 'album', year: String(1968 + id * 9), title, artist, image, tracks };
};

export const demoAlbums = [
  make(1, '夜の環状線', '架空カルテット', art('#1d2a5c', rings('#f2b84b')), ['始発', '外回り', '車窓', '乗り換え', '終点の灯り']),
  make(2, 'Tide Table', 'Harbor Nine', art('#e8e1cf', '<path d="M0 170q75-60 150 0t150 0v130H0z" fill="#1f6f78"/><circle cx="210" cy="86" r="42" fill="#d9482b"/>'), ['Low Water', 'Salt Line', 'Breakwater', 'Flood', 'Slack', 'Undertow']),
  make(3, '団地', '四畳半レコーズ', art('#d9482b', bars('#f6d9b8')), ['給水塔', '回覧板', '三号棟', '夕方の放送', '自転車置き場']),
  make(4, 'Glass Orchard', 'Mina Voss', art('#244a35', '<circle cx="105" cy="120" r="62" fill="#e9b7c4"/><circle cx="190" cy="180" r="62" fill="#f1e3a0" opacity=".85"/>'), ['Seedling', 'Clear Fruit', 'Frost Warning', 'Ladder', 'Windfall']),
  make(5, '遠雷', '北浦トリオ', art('#2c2c33', '<path d="M178 20 82 168h62l-24 112 100-152h-64z" fill="#efe9d8"/>'), ['気圧', '遠雷', '雨宿り', '土の匂い']),
  make(6, 'Paper Moonbase', 'The Orbit Clerks', art('#f0c33c', '<path d="M0 220 300 160v140H0z" fill="#33295c"/><circle cx="92" cy="96" r="56" fill="#fff6dd"/>'), ['Form 27-B', 'Airlock', 'Crater Lake', 'Overtime', 'Return Window', 'Dust', 'Lights Out']),
];

export class DemoPlayer {
  onState = () => {};
  #s = null; #timer = 0;
  playAt(side, index, position) { this.#set({ side, index, position, paused: false }); }
  pause() { if (this.#s) this.#set({ ...this.#s, position: this.#now(), paused: true }); }
  resume() { if (this.#s) this.#set({ ...this.#s, paused: false }); }
  setVolume() {}
  #now() { return this.#s.paused ? this.#s.position : this.#s.position + performance.now() - this.#s.at; }
  #set(s) {
    clearTimeout(this.#timer);
    this.#s = { ...s, at: performance.now() };
    if (!s.paused) this.#timer = setTimeout(() => {
      if (s.index + 1 < s.side.tracks.length) this.#set({ ...s, index: s.index + 1, position: 0 });
      else { this.#s = null; this.onState({ ended: true, finished: true }); }
    }, s.side.tracks[s.index].duration - s.position);
    this.onState(this.#s);
  }
}
