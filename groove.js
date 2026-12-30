// 針が溝を進むときの雑音を、仕組みごとに計算して作る。音の出し方（noise.js）とは切り離してある。
//
// もとにした事実
// ・雑音の成分は、ヒス（溝のざらつき）、クリック（ほこりや傷）、低い尾を引くポップ、モーターなどの低音（ランブル）
// ・長さの目安は、チリチリ 0.3ms 未満、クリック 0.3〜1ms、ポップ 2ms 以上。小さなクリックほど多く、溶け合ってチリチリ音になる
// ・傷は隣の溝にも続くので、1回転ごと（33 1/3 回転なら 1.8 秒）に同じ場所で鳴る
// ・溝の速さは外側で約 50cm/s、内側で約 21cm/s。内側ほど同じ傷を通る時間が長く、音が鈍くなる
// ・SP 盤（1948年より前）は石の粉を混ぜたシェラック製で雑音が大きい。78 回転、モノラル
// ・乾燥すると静電気でパチパチが増え、ほこりも付きやすい。寒いと油と針の支えが硬くなる
// 個々の数値の大きさは、これらに沿うよう耳と計測で決めた目安。

// hiss: ざらつき、grain: チリチリの密度（回/秒）、size: チリチリの大きさ、scars: 傷（本/分）、dust: ほこりのクリック（回/秒）、pops: ポップ（回/分）、top: 高音の上限(Hz)
const ERAS = [
  { until: 1950, name: 'SP盤', turn: 60 / 78, hiss: 1.7, grain: 1000, size: 1.35, scars: 16, dust: 3.2, pops: 7, top: 6500, mono: 1, rumble: 2.2 },
  { until: 1958, name: 'モノラルLP', turn: 1.8, hiss: 1.45, grain: 420, size: 1.2, scars: 9, dust: 1.8, pops: 3.5, top: 9500, mono: 1, rumble: 1.7 },
  { until: 1970, name: '60年代のLP', turn: 1.8, hiss: 1.15, grain: 260, size: 1.1, scars: 7, dust: 1.4, pops: 2.6, top: 12000, mono: 0.35, rumble: 1.3 },
  { until: 1983, name: '70年代のLP', turn: 1.8, hiss: 1, grain: 200, size: 1, scars: 5.5, dust: 1.2, pops: 2, top: 14000, mono: 0.2, rumble: 1 },
  { until: 2000, name: '80〜90年代のLP', turn: 1.8, hiss: 0.8, grain: 120, size: 0.9, scars: 3.5, dust: 0.8, pops: 1.2, top: 15500, mono: 0.15, rumble: 0.8 },
  { until: Infinity, name: '最近のLP', turn: 1.8, hiss: 0.62, grain: 60, size: 0.85, scars: 1.8, dust: 0.55, pops: 0.6, top: 17000, mono: 0.1, rumble: 0.6 },
];
export const eraOf = (year) => ERAS.find((e) => (+year || 1975) < e.until);

export const AIRS = { winter: { t: 19, h: 30 }, mild: { t: 22, h: 50 }, rainy: { t: 26, h: 75 }, hot: { t: 32, h: 60 }, cold: { t: 8, h: 45 } };
// 日本の季節のおおよその室内
export const airNow = (month = new Date().getMonth() + 1) => (month >= 11 || month <= 3 ? 'winter' : month === 6 || month === 9 ? 'rainy' : month === 7 || month === 8 ? 'hot' : 'mild');
const CARES = { clean: 0.45, usual: 1, dusty: 2.3 };

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const hash = (text) => { let h = 2166136261; for (const c of String(text)) h = Math.imul(h ^ c.codePointAt(0), 16777619); return h >>> 0; };
// 同じ種からは同じ並びが出る乱数。盤ごとの傷を、いつ聴いても同じ場所に置くために使う
const seeded = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const gap = (rate, r = Math.random) => -Math.log(1 - r()) / rate; // 次に起きるまでの時間（ポアソン過程）
const heavy = (r, power, max) => Math.min(max, (1 - r()) ** (-1 / power)); // 小さいものが多く、まれに大きい

export class Groove {
  #rate; #tail; #low = [0, 0]; #lower = [0, 0]; #smooth = [0, 0]; #rough = 0; #hum = 0; #seed = 0; #uri = null;
  constructor(rate) { this.#rate = rate; this.#tail = [new Float32Array(Math.ceil(rate * 0.3)), new Float32Array(Math.ceil(rate * 0.3))]; }

  // 面の at 秒目から length 秒分を作る。total はその面の長さで、それを過ぎると、いちばん内側の輪の溝を回り続ける
  // scars: 聴き込んだ傷の増え方（1 が新品）、dust: ほこり（0〜1）
  render(length, { uri = '', year, at = 0, total = 1200, air = 'mild', care = 'usual', scars = 1, dust = 0.3 } = {}) {
    const rate = this.#rate, n = Math.round(length * rate), era = eraOf(year), { t, h } = air.h ? air : AIRS[air] || AIRS.mild, dirt = (CARES[care] ?? 1) * (0.55 + 1.5 * dust);
    if (uri !== this.#uri) { this.#uri = uri; this.#seed = hash(uri); }
    const inner = clamp(at / total, 0, 1), speed = 1 - 0.58 * inner; // 溝の速さ。外側を 1 とする
    const dry = clamp((45 - h) / 20, 0, 1), damp = clamp((h - 60) / 20, 0, 1), chill = clamp((18 - t) / 12, 0, 1), heat = clamp((t - 26) / 8, 0, 1);
    const spare = this.#tail[0].length, out = [new Float32Array(n + spare), new Float32Array(n + spare)];
    out.forEach((o, c) => o.set(this.#tail[c]));

    // 1つの傷やほこり。山のあと、反対向きにゆるく戻る。side: -1 左の壁 〜 1 右の壁
    const hard = 1 + 0.35 * chill - 0.25 * heat; // 寒いと針の支えが硬く、鋭い音になる
    const tick = (time, amp, ms, side) => {
      const from = Math.floor(time * rate), wide = Math.max(1.2, ms / 1000 / speed / hard * rate), back = wide * (2.5 + Math.random() * 3), end = Math.min(n + spare, from + Math.ceil(wide + back * 5));
      if (from < 0 || from >= n) return;
      const pan = side * (1 - era.mono), l = amp * Math.min(1, 1 - pan), r = amp * Math.min(1, 1 + pan), dip = 0.3 + Math.random() * 0.3, skew = 0.25 + Math.random() * 0.4;
      for (let i = from; i < end; i++) {
        const x = (i - from + 0.5) / wide;
        const v = x < 1 ? Math.sin(Math.PI * (x < skew ? x / skew / 2 : 0.5 + (x - skew) / (1 - skew) / 2)) - dip * x : -dip * Math.exp(-(i - from - wide) / back);
        out[0][i] += v * l; out[1][i] += v * r;
      }
    };
    // ポップ: 短い衝撃のあと、針とアームが低く揺れる
    const pop = (time, amp, side) => {
      tick(time, amp, 2 + Math.random() * 1.5, side);
      const from = Math.floor(time * rate), long = Math.floor(rate * 0.18);
      if (from < 0 || from >= n) return;
      let phase = 0;
      for (let i = 0; i < long && from + i < n + spare; i++) {
        const s = i / rate; phase += 2 * Math.PI * (45 + 130 * Math.exp(-s / 0.02)) / rate;
        const v = amp * 0.55 * Math.sin(phase) * Math.exp(-s / 0.04) * Math.min(1, i / 40); out[0][from + i] += v; out[1][from + i] += v;
      }
    };
    const any = () => Math.random() * 2 - 1, sign = (r) => (r() < 0.5 ? -1 : 1);

    // 盤に付いた傷。場所は盤ごとに決まっていて、何周か続けて同じ角度で鳴る
    const turn = era.turn, first = Math.floor(at / turn), final = Math.floor((at + length) / turn), LONG = 16;
    for (let born = Math.max(0, first - LONG); born <= final; born++) {
      const r = seeded(this.#seed + Math.imul(born, 7919));
      for (let left = era.scars * scars * turn / 60, x = r(); x < left; x += 1) {
        const angle = r(), laps = 2 + Math.floor(r() ** 1.6 * (LONG - 2)), amp = 0.095 * era.size * heavy(r, 2.4, 3.5), ms = 0.3 + r() * 0.7, slant = (r() - 0.5) * 0.012, side = r() * 2 - 1, dir = sign(r);
        for (let lap = Math.max(0, first - born); lap < laps && born + lap <= final; lap++) {
          const fade = Math.sin(Math.PI * (lap + 0.7) / (laps + 0.4)); // 端の溝ほど浅い
          if ((born + lap + angle) * turn > total) break;
          tick((born + lap + angle + slant * lap) * turn - at, dir * amp * fade * (0.8 + Math.random() * 0.4), ms, side);
        }
      }
      if (born >= first && born * turn < total && r() < era.pops * turn / 60 * 0.5) pop((born + r()) * turn - at, 0.16 * era.size * heavy(r, 3, 2) * sign(r), r() * 2 - 1);
    }

    // 終わりの溝。1周ごとに、輪のつなぎ目を「ザッ」と越える。付いた傷も毎周そのまま鳴る
    for (let lap = Math.max(0, Math.floor((at - total) / turn)); total + lap * turn < at + length; lap++) {
      const zero = total + lap * turn - at, r = seeded(this.#seed ^ 0x5bd1e995), swell = 0.9 + Math.random() * 0.2;
      for (let i = 0; i < 70; i++) { const x = (Math.random() + Math.random()) / 2; tick(zero + 0.12 + x * 0.11, 0.02 * swell * (0.3 + Math.random()) * sign(Math.random), 0.15 + Math.random() * 0.5, any() * 0.4); }
      pop(zero + 0.17, 0.085 * swell, 0);
      for (let i = 0; i < 3 + Math.round(2 * scars); i++) { const angle = 0.15 + r() * 0.83, amp = (0.02 + r() ** 2 * 0.07) * era.size * sign(r); tick(zero + angle * turn, amp * (0.85 + Math.random() * 0.3), 0.3 + r() * 0.6, r() * 2 - 1); }
    }

    // チリチリ。溝の荒れた場所に偏り、短くまとまって起きる
    const patch = (sec) => { // 盤の角度と周回で決まる荒れ具合
      const lap = sec / turn, k = Math.floor(lap), part = Math.floor((lap - k) * 24), g = (b) => seeded(this.#seed + b * 31 + part * 977)();
      const b = Math.floor(k / 6), f = k / 6 - b; return 0.35 + 1.9 * (g(b) * (1 - f) + g(b + 1) * f) ** 2.5 * 2;
    };
    const grain = era.grain * (0.55 + 0.45 * dirt) * (0.7 + 0.3 * scars) * (1 + 0.35 * damp + 0.25 * dry), peak = 4;
    for (let s = gap(grain * peak); s < length; s += gap(grain * peak)) {
      if (Math.random() * peak > patch(at + s)) continue;
      const amp = 0.0065 * era.size * heavy(Math.random, 1.55, 14) * sign(Math.random), ms = 0.04 + Math.random() ** 2 * 0.26 + damp * 0.08;
      tick(s, amp, ms, any());
      if (Math.random() < 0.12) for (let more = 1 + Math.random() * 5, u = s; more > 0; more--) { u += gap(900); tick(u, amp * Math.random(), ms, any()); }
    }
    // ほこり。針が押しのけるので、繰り返さない
    for (let rate2 = era.dust * dirt * (1 + 0.8 * dry + 0.3 * damp), s = gap(rate2); s < length; s += gap(rate2)) tick(s, 0.026 * era.size * heavy(Math.random, 2.2, 4) * sign(Math.random), 0.25 + Math.random() * 0.6 + damp * 0.4, any());
    // 静電気の放電。とても短く鋭い
    if (dry) for (let rate2 = 1.1 * dry * (era.mono === 1 && turn < 1 ? 0.2 : 1), s = gap(rate2); s < length; s += gap(rate2)) tick(s, 0.05 * heavy(Math.random, 2.2, 5) * sign(Math.random), 0.03 + Math.random() * 0.06, any() * 0.5);
    // 大きなほこりのポップ
    for (let rate2 = era.pops / 60 * 0.5 * dirt, s = gap(rate2); s < length; s += gap(rate2)) pop(s, 0.14 * era.size * heavy(Math.random, 3, 2) * sign(Math.random), any());

    // ヒスとランブル、最後に高音の上限（内側ほど低い）
    const hiss = 0.0105 * era.hiss * (1 + 0.12 * inner) * (0.85 + 0.15 * dirt), top = Math.min(era.top * (0.55 + 0.45 * speed) * (1 - 0.12 * damp), rate * 0.4);
    const cut = 1 - Math.exp(-2 * Math.PI * top / rate), body = 1 - Math.exp(-2 * Math.PI * 1100 / rate), deep = 1 - Math.exp(-2 * Math.PI * 38 / rate), rumble = 0.16 * era.rumble * (1 + 0.8 * chill);
    for (let i = 0; i < n; i++) {
      const lap = (at + i / rate) / turn, swish = 1 + 0.16 * Math.sin(2 * Math.PI * lap + this.#seed % 7) + 0.05 * Math.sin(4 * Math.PI * lap + this.#seed % 5);
      this.#rough += deep * (any() - this.#rough); this.#hum += 2 * Math.PI * 25 / rate;
      const base = rumble * (this.#rough * 0.35 + 0.004 * Math.sin(this.#hum)), both = any();
      for (let c = 0; c < 2; c++) {
        const w = both * era.mono + any() * (1 - era.mono);
        this.#low[c] += body * (w - this.#low[c]);
        // RIAA で高音を下げたあとのざらつき: 中域が厚く、高音はなだらかに落ちる
        const x = out[c][i] + hiss * swish * (this.#low[c] * 1.9 + w * 0.42);
        this.#smooth[c] += cut * (x - this.#smooth[c]);
        this.#lower[c] += cut * (this.#smooth[c] - this.#lower[c]);
        out[c][i] = this.#lower[c] + base;
      }
    }
    for (let c = 0; c < 2; c++) this.#tail[c] = out[c].slice(n);
    return out.map((o) => o.subarray(0, n));
  }
}

// 針を降ろした音。先が溝に触れる音、こすれる音、本体に伝わる低い音
export function dropSound(rate) {
  const n = Math.floor(rate * 0.35), out = new Float32Array(n);
  let phase = 0, a = 0, b = 0;
  for (let i = 0; i < n; i++) {
    const s = i / rate, w = Math.random() * 2 - 1;
    phase += 2 * Math.PI * (48 + 110 * Math.exp(-s / 0.03)) / rate; a += 0.35 * (w - a); b += 0.05 * (w - b);
    const skid = s > 0.03 && s < 0.13 ? Math.sin(Math.PI * (s - 0.03) / 0.1) : 0;
    out[i] = 0.22 * Math.sin(phase) * Math.exp(-s / 0.06) + 0.12 * a * Math.exp(-s / 0.004) + 0.1 * (a - b) * skid + 0.05 * Math.sin(2 * Math.PI * 310 * s) * Math.exp(-s / 0.012);
  }
  return out;
}
