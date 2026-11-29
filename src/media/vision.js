// Pixel-level classifiers for Zoom recordings. Pure functions over RGBA ImageData-like objects
// ({data, width, height}) so they run in the browser and in tests.

// Coarse 15x6 brightness grid of the 8x8 logo glyph ("8 ▦ 8"), aspect = width / height.
export const LOGO = {
  aspect: 2.2924,
  grid: [
    [0.519, 0.467, 0.12, 0.0, 0.0, 0.652, 1.0, 0.556, 0.0, 0.231, 1.0, 1.0, 0.045, 0.58, 0.463],
    [0.497, 0.0, 0.0, 0.0, 0.0, 0.654, 1.0, 0.556, 0.0, 0.231, 1.0, 1.0, 0.191, 0.312, 0.0],
    [0.556, 0.056, 0.01, 0.0, 0.0, 0.022, 0.036, 0.448, 0.964, 0.75, 0.036, 0.036, 0.114, 0.471, 0.041],
    [0.529, 0.395, 0.099, 0.0, 0.0, 0.0, 0.0, 0.444, 1.0, 0.769, 0.0, 0.0, 0.053, 0.568, 0.383],
    [0.499, 0.0, 0.0, 0.0, 0.0, 0.606, 0.929, 0.548, 0.071, 0.269, 0.929, 0.929, 0.192, 0.308, 0.0],
    [0.581, 0.151, 0.037, 0.0, 0.0, 0.654, 1.0, 0.556, 0.0, 0.231, 1.0, 1.0, 0.105, 0.519, 0.14],
  ],
};
const GW = 15, GH = 6;
const SIDE_COLS = [0, 1, 2, 3, 11, 12, 13, 14];

function zscore(arr) {
  const n = arr.length;
  let m = 0;
  for (const v of arr) m += v;
  m /= n;
  let s = 0;
  for (const v of arr) s += (v - m) * (v - m);
  s = Math.sqrt(s / n);
  return s < 1e-6 ? null : arr.map((v) => (v - m) / s);
}
const TV = zscore(LOGO.grid.flat());
const TS = zscore(LOGO.grid.flatMap((row) => SIDE_COLS.map((c) => row[c])));

/** Luminance + saturation planes for a region, plus bright/dark masks. */
export function planes(img) {
  const { data, width: w, height: h } = img;
  const L = new Float32Array(w * h);
  const bright = new Float32Array(w * h);
  const dark = new Float32Array(w * h);
  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    const r = data[p], g = data[p + 1], b = data[p + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    const l = (r + g + b) / 3;
    const sat = (mx - mn) / (mx + 1);
    L[i] = l;
    bright[i] = l > 140 && sat < 0.25 ? 1 : 0;
    dark[i] = l < 55 ? 1 : 0;
  }
  return { L, bright, dark, w, h };
}

function integral(m, w, h) {
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 1; y <= h; y++) {
    let row = 0;
    for (let x = 1; x <= w; x++) {
      row += m[(y - 1) * w + (x - 1)];
      I[y * (w + 1) + x] = I[(y - 1) * (w + 1) + x] + row;
    }
  }
  return I;
}
const rectSum = (I, w, x0, y0, x1, y1) => I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
function rectMean(I, w, h, x0, y0, x1, y1) {
  x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0));
  x1 = Math.min(w, Math.round(x1)); y1 = Math.min(h, Math.round(y1));
  if (x1 <= x0 || y1 <= y0) return -1;
  return rectSum(I, w, x0, y0, x1, y1) / ((x1 - x0) * (y1 - y0));
}

/**
 * Multi-scale search for the 8x8 logo. Image should be ~160 px wide.
 * Returns {score, dark, mode, box, is8x8}.
 */
export function detectLogo(img) {
  const { bright, dark, w, h } = planes(img);
  let total = 0;
  for (let i = 0; i < bright.length; i++) total += bright[i];
  const none = { score: -1, dark: 0, mode: null, box: null, is8x8: false };
  if (total / bright.length < 0.006) return none;
  const I = integral(bright, w, h);
  const D = integral(dark, w, h);
  const W1 = w + 1;
  let best = { ...none };
  const blk = new Float64Array(GW * GH);
  const nB = GW * GH, nS = GH * SIDE_COLS.length;
  const xs = new Int32Array(GW + 1), ys = new Int32Array(GH + 1);
  for (let tw = Math.floor(w * 0.25); tw < w * 0.95; tw += 2) {
    const th = tw / LOGO.aspect;
    if (th > h * 0.7) break;
    const bw = tw / GW, bh = th / GH;
    for (let y = 0; y + th <= h; y += 2) {
      for (let j = 0; j <= GH; j++) ys[j] = Math.round(y + j * bh);
      for (let x = 0; x + tw <= w; x += 2) {
        for (let i = 0; i <= GW; i++) xs[i] = Math.round(x + i * bw);
        let sum = 0, sq = 0, dot = 0;
        for (let j = 0; j < GH; j++) {
          const r0 = ys[j] * W1, r1 = ys[j + 1] * W1, hh = ys[j + 1] - ys[j];
          for (let i = 0; i < GW; i++) {
            const a = Math.max(1, (xs[i + 1] - xs[i]) * hh);
            const v = (I[r1 + xs[i + 1]] - I[r0 + xs[i + 1]] - I[r1 + xs[i]] + I[r0 + xs[i]]) / a;
            const k = j * GW + i;
            blk[k] = v; sum += v; sq += v * v; dot += v * TV[k];
          }
        }
        const m = sum / nB, sd = Math.sqrt(Math.max(0, sq / nB - m * m));
        if (sd < 1e-6) continue;
        const v = dot / (nB * sd);
        let ssum = 0, ssq = 0, sdot = 0, k2 = 0;
        for (let j = 0; j < GH; j++) for (let c = 0; c < SIDE_COLS.length; c++) {
          const b = blk[j * GW + SIDE_COLS[c]];
          ssum += b; ssq += b * b; sdot += b * TS[k2++];
        }
        const sm = ssum / nS, ssd = Math.sqrt(Math.max(0, ssq / nS - sm * sm));
        const vs = ssd < 1e-6 ? -1 : sdot / (nS * ssd);
        const sc = Math.max(v, vs * 0.95);
        if (sc > best.score) {
          best.score = sc;
          best.mode = v >= vs * 0.95 ? 'full' : 'sides';
          best.box = { x, y, tw, th };
        }
      }
    }
  }
  if (best.box) {
    const { x, y, tw, th } = best.box;
    const pad = th * 0.4;
    const parts = [
      rectMean(D, w, h, x, y - pad, x + tw, y),
      rectMean(D, w, h, x - pad, y, x, y + th),
      rectMean(D, w, h, x + tw, y, x + tw + pad, y + th),
    ].filter((p) => p >= 0);
    best.dark = parts.length ? parts.reduce((a, b) => a + b, 0) / parts.length : 0;
    best.box = { x: x / w, y: y / h, w: tw / w, h: th / h };
  }
  best.is8x8 = (best.score >= 0.85 && best.dark >= 0.6) || (best.score >= 0.72 && best.dark >= 0.8);
  return best;
}

/**
 * Zoom camera-off tile: flat dark grey with a centred name.
 * Returns {isTile, median, flat, textFrac}.
 */
export function detectTile(img) {
  const { data, width: w, height: h } = img;
  const hist = new Uint32Array(256);
  const n = w * h;
  for (let p = 0; p < n * 4; p += 4) hist[Math.round((data[p] + data[p + 1] + data[p + 2]) / 3)]++;
  let acc = 0, median = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n / 2) { median = v; break; } }
  let near = 0;
  for (let v = Math.max(0, median - 6); v <= Math.min(255, median + 6); v++) near += hist[v];
  const flat = near / n;
  // Name text sits in the centre band.
  let textPx = 0, bandPx = 0;
  for (let y = Math.floor(h * 0.3); y < h * 0.7; y++) {
    for (let x = Math.floor(w * 0.1); x < w * 0.9; x++) {
      const p = (y * w + x) * 4;
      const l = (data[p] + data[p + 1] + data[p + 2]) / 3;
      bandPx++;
      if (l > 140) textPx++;
    }
  }
  const textFrac = textPx / Math.max(1, bandPx);
  const isTile = median >= 14 && median <= 62 && flat >= 0.88 && textFrac > 0.0005 && textFrac < 0.12;
  return { isTile, median, flat, textFrac };
}

/** Bounding box of the non-black content (removes letterbox / pillarbox bars). */
export function contentBox(img, thr = 10) {
  const { data, width: w, height: h } = img;
  const colMax = new Uint8Array(w), rowMax = new Uint8Array(h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const v = Math.max(data[p], data[p + 1], data[p + 2]);
      if (v > colMax[x]) colMax[x] = v;
      if (v > rowMax[y]) rowMax[y] = v;
    }
  }
  let x0 = 0, x1 = w - 1, y0 = 0, y1 = h - 1;
  while (x0 < w - 1 && colMax[x0] <= thr) x0++;
  while (x1 > x0 && colMax[x1] <= thr) x1--;
  while (y0 < h - 1 && rowMax[y0] <= thr) y0++;
  while (y1 > y0 && rowMax[y1] <= thr) y1--;
  return { x: x0 / w, y: y0 / h, w: (x1 - x0 + 1) / w, h: (y1 - y0 + 1) / h };
}

/** Mean luminance of a rectangle (fractions of the image). */
export function meanLum(img, box) {
  const { data, width: w, height: h } = img;
  const x0 = Math.max(0, Math.floor(box.x * w)), y0 = Math.max(0, Math.floor(box.y * h));
  const x1 = Math.min(w, Math.ceil((box.x + box.w) * w)), y1 = Math.min(h, Math.ceil((box.y + box.h) * h));
  let s = 0, n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const p = (y * w + x) * 4;
    s += (data[p] + data[p + 1] + data[p + 2]) / 3;
    n++;
  }
  return n ? s / n : 0;
}

/** Bright-text bounding box in the centre of a tile (for OCR cropping). */
export function textBox(img) {
  const { data, width: w, height: h } = img;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = Math.floor(h * 0.25); y < h * 0.75; y++) {
    for (let x = Math.floor(w * 0.05); x < w * 0.95; x++) {
      const p = (y * w + x) * 4;
      if ((data[p] + data[p + 1] + data[p + 2]) / 3 > 170) {
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  const padX = 6, padY = 4;
  return { x: Math.max(0, x0 - padX) / w, y: Math.max(0, y0 - padY) / h, w: Math.min(w, x1 - x0 + 2 * padX) / w, h: Math.min(h, y1 - y0 + 2 * padY) / h };
}
