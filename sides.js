// 曲順を保ったまま、盤の面に分ける。
const MINUTE = 60_000;
export const sideName = (i) => (i < 26 ? String.fromCharCode(65 + i) : String(i + 1));

export function splitSides(tracks, isPlaylist) {
  const ends = [];
  let total = 0;
  for (const t of tracks) ends.push(total += t.duration);
  // アルバムは必ず2面。長いプレイリストは1面25分ほどの複数枚組にする
  const wanted = isPlaylist && total > 60 * MINUTE ? Math.ceil(total / (25 * MINUTE)) : 2;
  const count = Math.min(wanted, tracks.length);
  const sides = [];
  let from = 0;
  for (let k = 1; k <= count; k++) {
    let to = tracks.length;
    if (k < count) {
      const goal = total * k / count, max = tracks.length - (count - k);
      to = from + 1;
      while (to < max && Math.abs(ends[to] - goal) < Math.abs(ends[to - 1] - goal)) to++;
    }
    const part = tracks.slice(from, to), starts = [];
    let length = 0;
    for (const t of part) { starts.push(length); length += t.duration; }
    sides.push({ tracks: part, starts, total: length });
    from = to;
  }
  return sides;
}
