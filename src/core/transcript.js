// Speaker roles, compact transcript lines for the AI, and chunking.
import { isMediaSpeaker, speakerStats, fmtTime } from './vtt.js';

const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

function similarity(a, b) {
  if (!a.length || !b.length) return 0;
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return 1 - d[b.length] / Math.max(a.length, b.length);
}

/** Loose name match that tolerates OCR errors and extra surnames. */
export function namesMatch(a, b) {
  const x = norm(a), y = norm(b);
  if (!x || !y) return false;
  if (x === y || x.includes(y) || y.includes(x)) return true;
  const fx = x.split(' ')[0], fy = y.split(' ')[0];
  if (fx.length >= 3 && fx === fy) return true;
  return similarity(x, y) >= 0.75 || (fx.length >= 4 && similarity(fx, fy) >= 0.8);
}

/** Short display label for a participant account name. */
export function shortName(name) {
  if (!name) return '?';
  let n = name.replace(/[’']s\s+(iphone|ipad|galaxy|phone|laptop|pc|tab).*$/i, '').trim();
  n = n.replace(/\(.*?\)/g, '').trim();
  const first = n.split(/\s+/)[0] || n;
  return first.length > 18 ? first.slice(0, 18) : first;
}

/**
 * Decide who the teacher is and tag every segment with a role.
 * @param segments parsed segments (speaker may be null for ASR)
 * @param teacherHint optional teacher name from the form
 */
export function assignRoles(segments, teacherHint) {
  const hasSpeakers = segments.some((s) => s.speaker);
  if (!hasSpeakers) {
    return {
      hasSpeakers: false,
      teacher: teacherHint || null,
      students: [],
      segments: segments.map((s) => ({ ...s, role: 'unknown' })),
      stats: [],
    };
  }
  const stats = speakerStats(segments).filter((s) => s.name !== '(unknown)');
  const people = stats.filter((s) => !isMediaSpeaker(s.name));
  let teacher = null;
  if (teacherHint) teacher = people.find((p) => namesMatch(p.name, teacherHint))?.name || null;
  if (!teacher) teacher = people[0]?.name || null;
  const students = people.filter((p) => p.name !== teacher).map((p) => p.name);
  const tagged = segments.map((s) => ({
    ...s,
    role: !s.speaker ? 'unknown' : isMediaSpeaker(s.speaker) ? 'media' : s.speaker === teacher ? 'teacher' : 'student',
  }));
  return { hasSpeakers: true, teacher, students, segments: tagged, stats };
}

/** Merge consecutive same-speaker cues into compact lines. */
export function compactLines(roleInfo, { mergeGap = 6, maxLen = 700 } = {}) {
  const lines = [];
  for (const s of roleInfo.segments) {
    const label = s.role === 'teacher' ? 'T' : s.role === 'media' ? 'VIDEO' : s.role === 'student' ? shortName(s.speaker) : '';
    const prev = lines[lines.length - 1];
    if (prev && prev.label === label && s.start - prev.end <= mergeGap && prev.text.length < maxLen) {
      prev.text += ' ' + s.text;
      prev.end = s.end;
    } else {
      lines.push({ t: s.start, end: s.end, label, role: s.role, text: s.text });
    }
  }
  for (const l of lines) {
    if (l.role === 'media' && l.text.length > 160) l.text = l.text.slice(0, 160) + ' …[video audio continues]';
    if (l.text.length > 900) l.text = l.text.slice(0, 900) + ' …';
  }
  return lines;
}

export const lineToText = (l) => `[${fmtTime(l.t)}] ${l.label ? l.label + ': ' : ''}${l.text}`;

/** Split lines into chunks of at most maxChars characters. */
export function chunkLines(lines, maxChars = 10500) {
  const chunks = [];
  let cur = [], size = 0;
  for (const l of lines) {
    const s = lineToText(l);
    if (size + s.length > maxChars && cur.length) {
      chunks.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(l);
    size += s.length + 1;
  }
  if (cur.length) {
    // Fold a small tail into the previous part instead of sending a tiny request.
    const tailSize = cur.reduce((a, l) => a + lineToText(l).length + 1, 0);
    if (chunks.length && tailSize < maxChars * 0.3) chunks[chunks.length - 1].push(...cur);
    else chunks.push(cur);
  }
  return chunks.map((c, i) => ({
    index: i,
    start: c[0].t,
    end: c[c.length - 1].end,
    text: c.map(lineToText).join('\n'),
  }));
}

/** Text of a time window (used for opening and closing excerpts). */
export function windowText(lines, t0, t1, maxChars = 2400) {
  const sel = lines.filter((l) => l.t >= t0 && l.t <= t1).map(lineToText);
  let txt = sel.join('\n');
  if (txt.length > maxChars) txt = txt.slice(0, maxChars) + '\n…';
  return txt;
}

/** Whisper segments -> transcript segments (no speakers). */
export function fromAsr(asrSegments) {
  return asrSegments
    .filter((s) => s.text && s.text.trim())
    .map((s) => ({ start: s.start, end: s.end, speaker: null, text: s.text.trim() }));
}
