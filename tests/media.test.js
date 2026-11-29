import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectTile, detectLogo, contentBox } from '../src/media/vision.js';
import { planSamples } from '../src/media/mp4index.js';

function img(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b] = fn(x, y);
    const p = (y * w + x) * 4;
    data[p] = r; data[p + 1] = g; data[p + 2] = b; data[p + 3] = 255;
  }
  return { data, width: w, height: h };
}

test('camera-off tile: flat grey with centred name', () => {
  const tile = img(160, 90, (x, y) => (y > 42 && y < 48 && x > 60 && x < 100 && x % 3 === 0 ? [240, 240, 240] : [28, 28, 28]));
  assert.equal(detectTile(tile).isTile, true);
  const noisy = img(160, 90, (x, y) => [(x * 7 + y * 13) % 255, (x * 3) % 255, (y * 5) % 255]);
  assert.equal(detectTile(noisy).isTile, false);
});

test('logo detector rejects plain and noisy frames', () => {
  assert.equal(detectLogo(img(160, 90, () => [20, 20, 20])).is8x8, false);
  assert.equal(detectLogo(img(160, 90, (x, y) => [(x * 7 + y * 13) % 255, (x * 3) % 255, (y * 5) % 255])).is8x8, false);
});

test('content box removes pillarbox bars', () => {
  const b = contentBox(img(160, 90, (x) => (x < 10 || x >= 150 ? [0, 0, 0] : [60, 60, 60])));
  assert.ok(Math.abs(b.x - 10 / 160) < 0.01 && Math.abs(b.w - 140 / 160) < 0.01);
});

test('sample plan uses keyframes and fills long gaps', () => {
  const plan = planSamples([0, 2, 30, 31, 90], 120, { minGap: 4, maxGap: 20 });
  const times = plan.map((p) => p.t);
  assert.deepEqual(times.slice(0, 3), [0, 20, 30]);
  assert.ok(plan.every((p) => p.dur > 0));
  const uniform = planSamples(null, 20, { step: 5 });
  assert.deepEqual(uniform.map((p) => p.t), [2.5, 7.5, 12.5, 17.5]);
});
