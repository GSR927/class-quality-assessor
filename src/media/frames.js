// Samples the recording in the browser and classifies each sampled frame.
// The video never leaves the machine: frames are read from a local object URL.
import { detectLogo, detectTile, contentBox, meanLum, textBox } from './vision.js';
import { detectFaces, ocrLine } from './detectors.js';
import { keyframeTimes, planSamples } from './mp4index.js';

const once = (el, ev) => new Promise((res, rej) => {
  const ok = () => { el.removeEventListener('error', bad); res(); };
  const bad = () => { el.removeEventListener(ev, ok); rej(new Error(`Video ${ev} failed: the browser cannot decode this file`)); };
  el.addEventListener(ev, ok, { once: true });
  el.addEventListener('error', bad, { once: true });
});

function seek(video, t) {
  return new Promise((res) => {
    const timer = setTimeout(res, 5000);
    video.addEventListener('seeked', () => { clearTimeout(timer); res(); }, { once: true });
    video.currentTime = t;
  });
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

/** Read metadata only (duration, size). */
export async function probeVideo(file) {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true; v.preload = 'metadata'; v.src = url;
  try {
    await once(v, 'loadedmetadata');
    return { duration: v.duration, width: v.videoWidth, height: v.videoHeight };
  } finally {
    v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url);
  }
}

function signature(ctx, w, h) {
  // 32x8 binary signature of bright pixels, used to cache OCR of identical name tiles.
  const d = ctx.getImageData(0, 0, w, h).data;
  let s = '';
  for (let j = 0; j < 8; j++) for (let i = 0; i < 32; i++) {
    const x = Math.floor((i + 0.5) * w / 32), y = Math.floor((j + 0.5) * h / 8);
    const p = (y * w + x) * 4;
    s += (d[p] + d[p + 1] + d[p + 2]) / 3 > 150 ? '1' : '0';
  }
  return s;
}

/**
 * Scan the video.
 * @param {File} file
 * @param {{step?:number, onFrame?:Function, shouldStop?:Function, labelEvery?:number}} opts
 * @returns {Promise<{duration:number,width:number,height:number,step:number,frames:object[],strip:object[]}>}
 */
export async function scanVideo(file, opts = {}) {
  const step = opts.step || 5;
  const labelEvery = opts.labelEvery ?? 20;
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true; video.preload = 'auto'; video.playsInline = true; video.src = url;
  await once(video, 'loadedmetadata');
  const W = video.videoWidth, H = video.videoHeight, duration = video.duration;

  const big = canvas(640, Math.round((640 * H) / W));
  const bctx = big.getContext('2d', { willReadFrequently: true });
  const small = canvas(160, 90);
  const sctx = small.getContext('2d', { willReadFrequently: true });
  const thumbC = canvas(320, 180);
  const tctx = thumbC.getContext('2d', { willReadFrequently: true });
  const faceC = canvas(480, 270);
  const fctx = faceC.getContext('2d', { willReadFrequently: true });
  const ocrC = canvas(10, 10);
  const octx = ocrC.getContext('2d', { willReadFrequently: true });
  const stripC = canvas(128, 72);
  const stctx = stripC.getContext('2d');

  const frames = [];
  const strip = [];
  let lastLabelAt = -1e9;
  let labels8x8 = 0;
  let faceMs = 0, ocrMs = 0;
  let keys = null;
  const timing = { seek: 0, analyse: 0 };
  const T = () => performance.now();

  const ocrRegion = async (sx, sy, sw, sh, scale, key) => {
    ocrC.width = Math.max(8, Math.round(sw * scale));
    ocrC.height = Math.max(8, Math.round(sh * scale));
    octx.filter = 'grayscale(1) contrast(1.6)';
    octx.drawImage(video, sx, sy, sw, sh, 0, 0, ocrC.width, ocrC.height);
    octx.filter = 'none';
    const sig = key ? null : signature(octx, ocrC.width, ocrC.height);
    const to0 = performance.now();
    try {
      return await ocrLine(ocrC, key || sig);
    } catch {
      return { text: '', conf: 0 };
    } finally { ocrMs += performance.now() - to0; }
  };

  const faceStats = async (sx, sy, sw, sh) => {
    faceC.height = Math.round((480 * sh) / sw);
    fctx.drawImage(video, sx, sy, sw, sh, 0, 0, faceC.width, faceC.height);
    let faces = [];
    const tf0 = performance.now();
    try { faces = await detectFaces(faceC); } catch { faces = []; }
    faceMs += performance.now() - tf0;
    if (!faces.length) return { n: 0, area: 0, lum: null, score: 0 };
    const f = faces.reduce((a, b) => (a.w * a.h > b.w * b.h ? a : b));
    const img = fctx.getImageData(0, 0, faceC.width, faceC.height);
    return { n: faces.length, area: f.w * f.h, lum: Math.round(meanLum(img, f)), score: +f.score.toFixed(2), box: f };
  };

  try {
    const endAt = Math.min(duration, opts.maxTime || duration);
    keys = opts.uniform ? null : await keyframeTimes(file);
    const plan = planSamples(keys, endAt, { minGap: step * 0.8, maxGap: opts.maxGap || 20, step });
    for (const sample of plan) {
      const t = sample.t;
      if (opts.shouldStop?.()) break;
      let t0 = T();
      await seek(video, sample.key ? t + 0.02 : t);
      timing.seek += T() - t0; t0 = T();
      bctx.drawImage(video, 0, 0, big.width, big.height);
      const bigImg = bctx.getImageData(0, 0, big.width, big.height);
      const cb = contentBox(bigImg);
      const cx = cb.x * W, cy = cb.y * H, cw = cb.w * W, ch = cb.h * H;

      // Main region (content box) at 160 px wide.
      small.height = Math.max(20, Math.round((160 * ch) / cw));
      sctx.drawImage(video, cx, cy, cw, ch, 0, 0, 160, small.height);
      const mainImg = sctx.getImageData(0, 0, 160, small.height);
      const mainTile = detectTile(mainImg);
      const mainLogo = mainTile.isTile ? { is8x8: false, score: -1 } : detectLogo(mainImg);

      // Top-right thumbnail region (Zoom share layout), from the full frame.
      const tw = W / 6, th = H / 6;
      tctx.drawImage(video, W - tw, 0, tw, th, 0, 0, 320, 180);
      const thumbSmall = canvas(160, 90);
      const tsctx = thumbSmall.getContext('2d', { willReadFrequently: true });
      tsctx.drawImage(thumbC, 0, 0, 160, 90);
      const thumbImg = tsctx.getImageData(0, 0, 160, 90);

      const fr = { t: +t.toFixed(1), dur: +sample.dur.toFixed(1), view: 'screen', region: null, logo: false, logoScore: +(mainLogo.score || 0).toFixed(2), tileName: null, label: null, face: null };

      if (mainTile.isTile) {
        fr.view = 'tile'; fr.region = 'full';
        const tb = textBox(mainImg);
        if (tb) {
          const r = await ocrRegion(cx + tb.x * cw, cy + tb.y * ch, tb.w * cw, tb.h * ch, Math.min(3, 60 / (tb.h * ch)));
          fr.tileName = r.text || null;
        }
      } else if (mainLogo.is8x8) {
        fr.view = 'cam'; fr.region = 'full'; fr.logo = true;
        fr.face = await faceStats(cx, cy, cw, ch);
        if (labels8x8 < 4) {
          labels8x8++;
          const r = await ocrRegion(cx, cy + ch * 0.93, cw * 0.4, ch * 0.07, 2, `lbl-${t}`);
          fr.label = r.conf > 50 ? r.text : null;
        }
      } else {
        const thumbTile = detectTile(thumbImg);
        const thumbLogo = thumbTile.isTile ? { is8x8: false, score: -1 } : detectLogo(thumbImg);
        if (thumbTile.isTile) {
          fr.view = 'tile'; fr.region = 'thumb';
          const tb = textBox(thumbImg);
          if (tb) {
            const r = await ocrRegion(W - tw + tb.x * tw, tb.y * th, tb.w * tw, tb.h * th, Math.min(4, 60 / (tb.h * th)));
            fr.tileName = r.text || null;
          }
        } else if (thumbLogo.is8x8) {
          fr.view = 'cam'; fr.region = 'thumb'; fr.logo = true; fr.logoScore = +thumbLogo.score.toFixed(2);
          fr.face = await faceStats(W - tw, 0, tw, th);
        } else {
          const ff = await faceStats(cx, cy, cw, ch);
          // A face in front of the logo hides its centre: accept a weaker logo match when a face is present.
          const weakLogo = (l) => l && l.score >= 0.6 && l.dark >= 0.75;
          if (ff.n && ff.area > 0.01 && weakLogo(mainLogo)) {
            fr.view = 'cam'; fr.region = 'full'; fr.face = ff; fr.logo = true; fr.logoWeak = true;
          } else if (ff.n && ff.area > 0.01) {
            fr.view = 'cam'; fr.region = 'full'; fr.face = ff;
            if (t - lastLabelAt >= labelEvery) {
              lastLabelAt = t;
              const r = await ocrRegion(cx, cy + ch * 0.93, cw * 0.4, ch * 0.07, 2, `lbl-${t}`);
              fr.label = r.conf > 50 ? r.text : null;
            }
          } else {
            const tf = await faceStats(W - tw, 0, tw, th);
            if (tf.n && tf.area > 0.03 && weakLogo(thumbLogo)) {
              fr.view = 'cam'; fr.region = 'thumb'; fr.face = tf; fr.logo = true; fr.logoWeak = true; fr.logoScore = +thumbLogo.score.toFixed(2);
            } else if (tf.n && tf.area > 0.03) {
              fr.view = 'screen'; fr.region = 'thumb'; fr.face = tf; fr.thumbCam = true;
            }
          }
        }
      }
      timing.analyse += T() - t0;
      frames.push(fr);

      if (strip.length === 0 || t - strip[strip.length - 1].t >= 15) {
        stctx.drawImage(video, 0, 0, stripC.width, stripC.height);
        strip.push({ t: fr.t, src: stripC.toDataURL('image/jpeg', 0.6) });
      }
      opts.onFrame?.(fr, { t, duration, frames, strip, index: frames.length, total: plan.length });
    }
  } finally {
    video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url);
  }
  return { duration, width: W, height: H, step, keyframes: keys ? keys.length : 0, frames, strip, timing: { ...timing, face: faceMs, ocr: ocrMs } };
}
