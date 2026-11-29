// Lazy-loaded face detector (face-api tiny model) and OCR (tesseract.js). All assets are self-hosted.

let faceApiPromise = null;
export function loadFaceApi() {
  if (!faceApiPromise) {
    faceApiPromise = (async () => {
      const faceapi = await import('@vladmandic/face-api');
      try {
        await faceapi.tf.setBackend('webgl');
      } catch {
        await faceapi.tf.setBackend('cpu');
      }
      await faceapi.tf.ready();
      await faceapi.nets.tinyFaceDetector.loadFromUri('/vendor/models');
      const opts = new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.45 });
      return { faceapi, opts };
    })();
  }
  return faceApiPromise;
}

/** Detect faces on a canvas. Returns [{x,y,w,h,score}] in fractions of the canvas. */
export async function detectFaces(canvas) {
  const { faceapi, opts } = await loadFaceApi();
  const res = await faceapi.detectAllFaces(canvas, opts);
  return res.map((d) => ({
    x: d.box.x / canvas.width,
    y: d.box.y / canvas.height,
    w: d.box.width / canvas.width,
    h: d.box.height / canvas.height,
    score: d.score,
  }));
}

let ocrPromise = null;
export function loadOcr() {
  if (!ocrPromise) {
    ocrPromise = (async () => {
      const { createWorker } = await import('tesseract.js');
      const worker = await createWorker('eng', 1, {
        workerPath: '/vendor/tesseract/worker.min.js',
        corePath: '/vendor/tesseract',
        langPath: '/vendor/tesseract/lang',
        gzip: true,
        cacheMethod: 'none',
      });
      await worker.setParameters({ tessedit_pageseg_mode: '7' });
      return worker;
    })();
  }
  return ocrPromise;
}

const ocrCache = new Map();
/** OCR a single line of text from a canvas. `key` lets identical crops reuse results. */
export async function ocrLine(canvas, key) {
  if (key && ocrCache.has(key)) return ocrCache.get(key);
  const worker = await loadOcr();
  const { data } = await worker.recognize(canvas);
  const text = (data.text || '').replace(/[^A-Za-z0-9 .'’_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const out = { text, conf: data.confidence || 0 };
  if (key) ocrCache.set(key, out);
  return out;
}

export async function disposeDetectors() {
  if (ocrPromise) {
    try { (await ocrPromise).terminate(); } catch { /* ignore */ }
    ocrPromise = null;
  }
}
