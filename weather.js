// 今いる場所の気温と湿度から、部屋の空気を見積もる。天気は Open-Meteo（https://open-meteo.com/）。
const KEY = 'record.weather', HOUR = 3600_000;
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
export const lastWeather = () => { const s = read(); return s.outside ? s : null; };

// 外の空気を、暖房や冷房のある室内に直す。水分の量は外とほぼ同じなので、冬は暖めるほど乾く
const full = (t) => 6.112 * Math.exp(17.62 * t / (243.12 + t)); // 飽和水蒸気圧(hPa)
export function indoors({ t, h }) {
  const inside = t < 18 ? 19 + Math.max(0, t) / 9 : Math.min(27, Math.max(21, t));
  const vapor = full(t) * h / 100 + 1.5; // 人の息や料理の分を少し足す
  return { t: Math.round(inside), h: Math.round(Math.min(t > 27 ? 62 : 85, Math.max(15, vapor / full(inside) * 100))) };
}

const locate = () => new Promise((resolve, reject) => {
  if (!navigator.geolocation) return reject(new Error('このブラウザでは位置情報を使えません。'));
  navigator.geolocation.getCurrentPosition(
    // 天気には十分なので、約10km単位に丸めてから使う
    ({ coords }) => resolve({ lat: Math.round(coords.latitude * 10) / 10, lon: Math.round(coords.longitude * 10) / 10 }),
    (e) => reject(new Error(e.code === 1 ? '位置情報が許可されていません。季節に合わせたノイズにします。' : '今いる場所が分かりませんでした。季節に合わせたノイズにします。')),
    { maximumAge: HOUR, timeout: 15000 });
});
// ask: 許可を求める画面を出してよいか。開いただけのときは出さず、前回の場所を使う
export async function todayAir(ask) {
  const old = read(), allowed = await navigator.permissions?.query({ name: 'geolocation' }).then((p) => p.state === 'granted', () => false);
  let place = old.place;
  if (ask || allowed) { try { place = await locate(); } catch (e) { if (ask || !place) throw e; } }
  if (!place) throw new Error('設定の「部屋の空気」で「今日の天気」を選び直してください。');
  const moved = place.lat !== old.place?.lat || place.lon !== old.place?.lon;
  if (!moved && old.outside && Date.now() - old.when < HOUR) return old;
  const res = await fetch('https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({ latitude: place.lat, longitude: place.lon, current: 'temperature_2m,relative_humidity_2m' })).catch(() => null);
  const now = res?.ok && (await res.json().catch(() => ({}))).current;
  if (!Number.isFinite(now?.temperature_2m) || !Number.isFinite(now?.relative_humidity_2m)) throw new Error('天気を取得できませんでした。季節に合わせたノイズにします。');
  const outside = { t: now.temperature_2m, h: now.relative_humidity_2m }, fresh = { place, outside, inside: indoors(outside), when: Date.now() };
  localStorage.setItem(KEY, JSON.stringify(fresh));
  return fresh;
}
