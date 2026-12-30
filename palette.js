// ジャケットから、盤に使う3色（主役・差し色・もう1色）を拾う。
const cache = new Map();
export const knownPalette = (url) => cache.get(url);

export async function palette(url) {
  if (cache.has(url)) return cache.get(url);
  let colors = null;
  try {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.src = url;
    await image.decode();
    const n = 40, ctx = Object.assign(document.createElement('canvas'), { width: n, height: n }).getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0, n, n);
    colors = pick(ctx.getImageData(0, 0, n, n).data);
  } catch { /* 読めない画像のときは、盤ごとの決まった色を使う */ }
  cache.set(url, colors);
  return colors;
}

function pick(data) {
  const bins = new Map();
  for (let i = 0; i < data.length; i += 4) {
    const rgb = [data[i], data[i + 1], data[i + 2]], key = rgb.map((v) => v >> 5).join();
    const bin = bins.get(key) || { sum: [0, 0, 0], n: 0 };
    rgb.forEach((v, k) => { bin.sum[k] += v; });
    bin.n++;
    bins.set(key, bin);
  }
  const list = [...bins.values()].map(({ sum, n }) => {
    const rgb = sum.map((v) => v / n), vivid = Math.max(...rgb) - Math.min(...rgb);
    return { rgb, score: Math.sqrt(n) * (12 + vivid) }; // 広さより、鮮やかさを重く見る
  });
  const chosen = [];
  while (chosen.length < 3) {
    const far = (c) => Math.min(150, ...chosen.map((d) => Math.hypot(...c.rgb.map((v, k) => v - d.rgb[k]))));
    chosen.push(list.reduce((a, b) => (b.score * far(b) > a.score * far(a) ? b : a)));
  }
  return chosen.map(({ rgb }) => `rgb(${rgb.map(Math.round).join(' ')})`);
}
