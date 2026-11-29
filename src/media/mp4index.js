// Minimal MP4 reader: finds the video track's keyframe times from the moov box without reading
// the media data. Seeking straight to keyframes makes frame sampling fast (Zoom inserts a
// keyframe on every layout/speaker change and at least every ~30 s).

async function readBytes(file, start, len) {
  return new DataView(await file.slice(start, start + len).arrayBuffer());
}

async function findTopBox(file, type) {
  let pos = 0;
  while (pos + 8 <= file.size) {
    const h = await readBytes(file, pos, 16);
    let size = h.getUint32(0);
    const t = String.fromCharCode(h.getUint8(4), h.getUint8(5), h.getUint8(6), h.getUint8(7));
    let header = 8;
    if (size === 1) { size = Number(h.getBigUint64(8)); header = 16; }
    else if (size === 0) size = file.size - pos;
    if (size < header) return null;
    if (t === type) return { start: pos, size, header };
    pos += size;
  }
  return null;
}

function children(view, start, end) {
  const out = [];
  let p = start;
  while (p + 8 <= end) {
    let size = view.getUint32(p);
    const type = String.fromCharCode(view.getUint8(p + 4), view.getUint8(p + 5), view.getUint8(p + 6), view.getUint8(p + 7));
    let header = 8;
    if (size === 1) { size = Number(view.getBigUint64(p + 8)); header = 16; }
    else if (size === 0) size = end - p;
    if (size < header || p + size > end) break;
    out.push({ type, start: p + header, end: p + size });
    p += size;
  }
  return out;
}
const child = (view, box, type) => children(view, box.start, box.end).find((c) => c.type === type);

/** Returns sorted keyframe times (seconds) of the first video track, or null if unavailable. */
export async function keyframeTimes(file) {
  try {
    const moovBox = await findTopBox(file, 'moov');
    if (!moovBox || moovBox.size > 200 * 1024 * 1024) return null;
    const view = await readBytes(file, moovBox.start, moovBox.size);
    const moov = { start: moovBox.header, end: moovBox.size };
    for (const trak of children(view, moov.start, moov.end).filter((c) => c.type === 'trak')) {
      const mdia = child(view, trak, 'mdia');
      if (!mdia) continue;
      const hdlr = child(view, mdia, 'hdlr');
      if (!hdlr) continue;
      const handler = String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(hdlr.start + 8 + i)));
      if (handler !== 'vide') continue;
      const mdhd = child(view, mdia, 'mdhd');
      const version = view.getUint8(mdhd.start);
      const timescale = view.getUint32(mdhd.start + (version === 1 ? 20 : 12));
      const minf = child(view, mdia, 'minf');
      const stbl = minf && child(view, minf, 'stbl');
      if (!stbl) return null;
      const stts = child(view, stbl, 'stts');
      const stss = child(view, stbl, 'stss');
      if (!stts) return null;
      // Decode times per sample number via stts runs.
      const runs = [];
      const n = view.getUint32(stts.start + 4);
      for (let i = 0; i < n; i++) runs.push([view.getUint32(stts.start + 8 + i * 8), view.getUint32(stts.start + 12 + i * 8)]);
      if (!stss) return null; // every frame is a keyframe: caller falls back to uniform sampling
      const k = view.getUint32(stss.start + 4);
      const times = [];
      // Walk runs incrementally (stss is sorted) for O(n).
      let runIdx = 0, runStartSample = 1, runStartTime = 0;
      for (let i = 0; i < k; i++) {
        const s = view.getUint32(stss.start + 8 + i * 4);
        while (runIdx < runs.length && s >= runStartSample + runs[runIdx][0]) {
          runStartTime += runs[runIdx][0] * runs[runIdx][1];
          runStartSample += runs[runIdx][0];
          runIdx++;
        }
        const delta = runIdx < runs.length ? runs[runIdx][1] : 0;
        times.push((runStartTime + (s - runStartSample) * delta) / timescale);
      }
      return times;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Choose sample times: keyframes at least `minGap` apart, plus fillers so no gap exceeds `maxGap`.
 * Each sample gets a weight `dur` = time it represents.
 */
export function planSamples(keyTimes, duration, { minGap = 4, maxGap = 30, step = 5 } = {}) {
  let times = [];
  if (keyTimes && keyTimes.length > 3) {
    let last = -1e9;
    for (const t of keyTimes) {
      if (t >= duration) break;
      if (t - last >= minGap) { times.push({ t, key: true }); last = t; }
    }
    // Fill long gaps with non-key samples (slower to decode, so used sparingly).
    const filled = [];
    for (let i = 0; i < times.length; i++) {
      filled.push(times[i]);
      const next = i + 1 < times.length ? times[i + 1].t : duration;
      for (let t = times[i].t + maxGap; t < next - 5; t += maxGap) filled.push({ t, key: false });
    }
    times = filled;
  } else {
    for (let t = step / 2; t < duration; t += step) times.push({ t, key: false });
  }
  return times.map((s, i) => ({ ...s, dur: (i + 1 < times.length ? times[i + 1].t : duration) - s.t }));
}
