// WebVTT parsing for Zoom transcripts ("Name: text" cues) and generic VTT/SRT.

const TS = /(\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}/;

export function parseTimestamp(s) {
  const parts = s.trim().replace(',', '.').split(':').map(Number);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return Number(parts[0]) || 0;
}

/**
 * Parse VTT or SRT text into segments.
 * @returns {{start:number,end:number,speaker:string|null,text:string}[]}
 */
export function parseVTT(raw) {
  const text = raw.replace(/\r/g, '').replace(/^﻿/, '');
  const blocks = text.split(/\n\s*\n/);
  const out = [];
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const tIdx = lines.findIndex((l) => l.includes('-->') && TS.test(l));
    if (tIdx < 0) continue;
    const [a, b] = lines[tIdx].split('-->');
    const start = parseTimestamp(a.match(TS)[0]);
    const end = parseTimestamp(b.match(TS)[0]);
    let body = lines.slice(tIdx + 1).join(' ').replace(/<[^>]+>/g, '').trim();
    if (!body) continue;
    let speaker = null;
    const m = body.match(/^([^:]{1,60}):\s+(.*)$/);
    if (m && !/^\d+$/.test(m[1]) && !/https?$/i.test(m[1])) {
      speaker = m[1].trim();
      body = m[2].trim();
    }
    out.push({ start, end: Math.max(end, start), speaker, text: body });
  }
  out.sort((x, y) => x.start - y.start);
  return out;
}

export const isMediaSpeaker = (name) => !!name && /^audio shared by/i.test(name);

/** Talk-time per speaker (seconds), words, turns. */
export function speakerStats(segments) {
  const stats = new Map();
  for (const s of segments) {
    const k = s.speaker || '(unknown)';
    const st = stats.get(k) || { name: k, talk: 0, words: 0, turns: 0, first: s.start, last: s.end };
    st.talk += Math.max(0, s.end - s.start);
    st.words += s.text.split(/\s+/).filter(Boolean).length;
    st.turns += 1;
    st.last = Math.max(st.last, s.end);
    stats.set(k, st);
  }
  return [...stats.values()].sort((a, b) => b.talk - a.talk);
}

export function fmtTime(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const mm = String(m).padStart(h ? 2 : 2, '0');
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function parseTimeRef(str) {
  if (typeof str === 'number') return str;
  if (!str) return null;
  const m = String(str).match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  if (m[3] !== undefined) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return Number(m[1]) * 60 + Number(m[2]);
}
