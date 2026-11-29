// Audio extraction in the browser with ffmpeg.wasm (single-threaded core, self-hosted).
// Produces small mono Opus chunks for transcription and the silence map, without uploading the video.
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { toBlobURL } from '@ffmpeg/util';

let ffPromise = null;
async function getFFmpeg() {
  if (!ffPromise) {
    ffPromise = (async () => {
      const ff = new FFmpeg();
      // Blob URLs let the ffmpeg worker import the self-hosted core in both dev and production builds.
      const base = `${location.origin}/vendor/ffmpeg`;
      await ff.load({
        coreURL: await toBlobURL(`${base}/ffmpeg-core.js`, 'text/javascript'),
        wasmURL: await toBlobURL(`${base}/ffmpeg-core.wasm`, 'application/wasm'),
      });
      return ff;
    })();
  }
  return ffPromise;
}

export function parseSilence(logLines) {
  const spans = [];
  let start = null;
  for (const l of logLines) {
    const s = l.match(/silence_start:\s*(-?[\d.]+)/);
    if (s) start = Math.max(0, Number(s[1]));
    const e = l.match(/silence_end:\s*([\d.]+)/);
    if (e && start != null) {
      spans.push({ start, end: Number(e[1]) });
      start = null;
    }
  }
  return { spans, openStart: start };
}

/**
 * Extract audio chunks + silence spans.
 * @returns {Promise<{chunks:{index:number,start:number,blob:Blob}[], silences:{start,end}[], codec:string}>}
 */
export async function extractAudio(file, { chunkSec = 600, duration = 0, onProgress } = {}) {
  const ff = await getFFmpeg();
  const logs = [];
  const onLog = ({ message }) => {
    logs.push(message);
    const m = message.match(/time=(\d+):(\d+):([\d.]+)/);
    if (m && duration) onProgress?.(Math.min(1, (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) / duration));
  };
  ff.on('log', onLog);
  const dir = `/in${Date.now()}`;
  try {
    await ff.createDir(dir);
    await ff.mount('WORKERFS', { files: [file] }, dir);
    const input = `${dir}/${file.name}`;
    const attempt = async (codecArgs, ext) => {
      logs.length = 0;
      const code = await ff.exec([
        '-hide_banner', '-nostdin', '-i', input, '-vn', '-ac', '1', '-ar', '16000',
        '-af', 'silencedetect=noise=-38dB:d=10',
        ...codecArgs,
        '-f', 'segment', '-segment_time', String(chunkSec), '-reset_timestamps', '1',
        `/chunk%03d.${ext}`,
      ]);
      return code;
    };
    let ext = 'ogg', codec = 'opus';
    let code = await attempt(['-c:a', 'libopus', '-b:a', '24k', '-application', 'voip'], 'ogg');
    if (code !== 0) {
      ext = 'mp3'; codec = 'mp3';
      code = await attempt(['-c:a', 'libmp3lame', '-b:a', '32k'], 'mp3');
    }
    if (code !== 0) throw new Error('Audio extraction failed: ' + logs.slice(-5).join(' | '));
    const listing = await ff.listDir('/');
    const names = listing.filter((e) => !e.isDir && e.name.startsWith('chunk') && e.name.endsWith(ext)).map((e) => e.name).sort();
    const chunks = [];
    for (let i = 0; i < names.length; i++) {
      const data = await ff.readFile(`/${names[i]}`);
      chunks.push({ index: i, start: i * chunkSec, blob: new Blob([data], { type: ext === 'ogg' ? 'audio/ogg' : 'audio/mpeg' }), name: names[i] });
      await ff.deleteFile(`/${names[i]}`);
    }
    const { spans, openStart } = parseSilence(logs);
    if (openStart != null && duration) spans.push({ start: openStart, end: duration });
    onProgress?.(1);
    return { chunks, silences: spans, codec };
  } finally {
    ff.off('log', onLog);
    try { await ff.unmount(dir); await ff.deleteDir(dir); } catch { /* ignore */ }
  }
}
