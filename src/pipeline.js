// Orchestrates one assessment: video scan, transcript, AI notes, AI judge, fixed grading.
import { parseVTT, fmtTime, parseTimeRef } from './core/vtt.js';
import { assignRoles, compactLines, chunkLines, windowText, fromAsr, shortName, namesMatch } from './core/transcript.js';
import { transcriptSignals, summarizeSignals } from './core/signals.js';
import { analyzePresence, proposeE, proposeF, proposeG, resolveTeacherName } from './core/presence.js';
import { DIMENSIONS, combineRuns } from './core/scoring.js';
import { NOTES_SYSTEM, notesUser, judgeSystem, judgeUser } from './core/prompts.js';
import { CHECKS, CHECK_KEYS, SHORT, scoreChecklist, checklistLine, playShare } from './core/checklist.js';
import { englishShare } from './core/language.js';
import { chatJSON, transcribeChunk, models, DailyLimitError, isModelDisabled } from './ai/client.js';

export { STAGES } from './core/stages.js';

const PRACTICE = new Set(['tournament', 'puzzle_race']);
// Dimensions that start from a code-measured proposal; the judge may move them by one point.
const MEASURED = new Set(['E', 'F', 'G']);

/**
 * @param {{file: File, vttText?: string, teacherHint?: string, excludeExample?: string, judgeRuns?: number}} input
 * @param {{stage: Function, log: Function, frame: Function, partial: Function, signal?: AbortSignal}} ui
 */
export async function runAssessment(input, ui) {
  const t0 = performance.now();
  const timings = {};
  const usage = { prompt: 0, completion: 0 };
  const modelsUsed = new Set();
  const track = (r) => {
    if (r?.usage) { usage.prompt += r.usage.prompt_tokens || 0; usage.completion += r.usage.completion_tokens || 0; }
    if (r?.model) modelsUsed.add(r.model);
  };
  const { file } = input;
  const MODELS = models();
  const warnings = [];

  // ---------- Video scan (runs in parallel with the transcript work) ----------
  const scanPromise = (async () => {
    const ts = performance.now();
    ui.stage('scan', 'running', 0);
    try {
      const { scanVideo } = await import('./media/frames.js');
      const res = await scanVideo(file, {
        step: 5,
        shouldStop: () => ui.signal?.aborted,
        onFrame: (fr, st) => {
          ui.stage('scan', 'running', st.total ? st.index / st.total : st.t / st.duration, `${fmtTime(st.t)} / ${fmtTime(st.duration)}`);
          ui.frame?.(fr, st);
        },
      });
      ui.stage('scan', 'done', 1, `${res.frames.length} frames checked`);
      timings.scan = performance.now() - ts;
      return res;
    } catch (e) {
      ui.stage('scan', 'error', 1, e.message);
      ui.log(`Video scan failed: ${e.message}`);
      return null;
    }
  })();

  // ---------- Transcript ----------
  let duration = 0;
  try {
    const { probeVideo } = await import('./media/frames.js');
    const meta = await probeVideo(file);
    duration = meta.duration;
  } catch (e) {
    ui.log(`Could not read video metadata: ${e.message}`);
  }

  let segments = null;
  let transcriptSource = 'vtt';
  let language = 'english';
  let silences = null;
  let vttSegments = null;
  if (input.vttText) {
    vttSegments = parseVTT(input.vttText);
    const share = englishShare(vttSegments);
    if (vttSegments.length >= 20 && share >= 0.45) {
      segments = vttSegments;
      if (!duration) duration = vttSegments[vttSegments.length - 1].end;
      ui.stage('audio', 'skipped', 1, 'Skipped: the uploaded Zoom transcript is used instead');
      ui.stage('transcribe', 'skipped', 1, `Skipped: read ${vttSegments.length} lines from the uploaded transcript`);
    } else {
      ui.log(`The uploaded transcript looks unreliable (English word share ${(share * 100).toFixed(0)}%). Transcribing the audio instead and keeping the transcript's speaker timing.`);
    }
  }

  if (!segments) {
    const ta = performance.now();
    ui.stage('audio', 'running', 0);
    const { extractAudio } = await import('./media/audio.js');
    const audio = await extractAudio(file, { duration, onProgress: (p) => ui.stage('audio', 'running', p) });
    silences = audio.silences;
    ui.stage('audio', 'done', 1, `${audio.chunks.length} audio chunk(s), ${(audio.chunks.reduce((a, c) => a + c.blob.size, 0) / 1e6).toFixed(1)} MB`);
    timings.audio = performance.now() - ta;

    const tt = performance.now();
    ui.stage('transcribe', 'running', 0);
    const asrSegs = [];
    let task = 'transcribe';
    for (let i = 0; i < audio.chunks.length; i++) {
      const ch = audio.chunks[i];
      let res = await transcribeChunk(ch.blob, { task, name: ch.name, signal: ui.signal, onStatus: (s) => ui.stage('transcribe', 'running', i / audio.chunks.length, s) });
      if (i === 0) {
        language = (res.language || 'english').toLowerCase();
        if (!/^(english|en)$/.test(language)) {
          task = 'translate';
          ui.log(`Detected language: ${language}. Translating speech to English for the judge.`);
          res = await transcribeChunk(ch.blob, { task, name: ch.name, signal: ui.signal });
        }
      }
      for (const s of res.segments || []) {
        if (s.no_speech_prob > 0.8 && (s.avg_logprob ?? 0) < -1) continue;
        asrSegs.push({ start: s.start + ch.start, end: s.end + ch.start, text: s.text });
      }
      ui.stage('transcribe', 'running', (i + 1) / audio.chunks.length, `${i + 1} of ${audio.chunks.length} chunks`);
    }
    segments = fromAsr(asrSegs);
    transcriptSource = task === 'translate' ? 'speech (translated to English)' : 'speech';
    if (vttSegments) {
      // Keep the speaker timing from the uploaded transcript.
      for (const s of segments) {
        const mid = (s.start + s.end) / 2;
        const hit = vttSegments.find((v) => v.start - 1 <= mid && v.end + 1 >= mid && v.speaker);
        if (hit) s.speaker = hit.speaker;
      }
      transcriptSource += ' + speaker timing from the uploaded transcript';
    }
    ui.stage('transcribe', 'done', 1, `${segments.length} speech segments`);
    timings.transcribe = performance.now() - tt;
  }
  if (!duration) duration = segments.length ? segments[segments.length - 1].end : 0;
  if (vttSegments && segments === vttSegments && duration) {
    const vttEnd = vttSegments[vttSegments.length - 1].end;
    if (vttEnd > duration + 60) {
      const w = `The transcript runs to ${fmtTime(vttEnd)} but the video is only ${fmtTime(duration)} long. It may belong to a different recording.`;
      warnings.push(w);
      ui.log(w);
    }
  }

  const roleInfo = assignRoles(segments, input.teacherHint);
  const quietSpans = silences ? silences.filter((s) => s.end - s.start >= 60) : null;
  const sig = transcriptSignals(roleInfo, duration, quietSpans);
  const lines = compactLines(roleInfo);
  ui.partial?.({ kind: 'transcript', roleInfo, sig, lines, duration, transcriptSource });

  // ---------- AI notes per chunk ----------
  const tr = performance.now();
  const chunks = chunkLines(lines, 10500);
  ui.stage('read', 'running', 0, `${chunks.length} part(s)`);
  let doneChunks = 0;
  const notes = await Promise.all(chunks.map(async (ch, i) => {
    const candidates = [...new Set([MODELS.notes[i % MODELS.notes.length], ...MODELS.notes, MODELS.judge])];
    for (const model of candidates) {
      if (isModelDisabled(model)) continue;
      try {
        const r = await chatJSON({
          model,
          system: NOTES_SYSTEM,
          user: notesUser({ part: i + 1, parts: chunks.length, start: ch.start, end: ch.end, duration, classType: sig.classTypeGuess, text: ch.text }),
          maxTokens: 2000,
          temperature: 0.1,
          effort: 'low',
          signal: ui.signal,
          onStatus: (s) => ui.stage('read', 'running', doneChunks / chunks.length, s),
        });
        track(r);
        doneChunks++;
        ui.stage('read', 'running', doneChunks / chunks.length, `${doneChunks} of ${chunks.length} parts read`);
        ui.partial?.({ kind: 'notes', index: i, notes: r.json });
        return r.json;
      } catch (e) {
        if (e instanceof DailyLimitError || /unavailable/i.test(e.message)) { ui.log(`${e.message}; trying another model`); continue; }
        if (/not valid JSON|Empty model reply/i.test(e.message)) { ui.log(`Part ${i + 1}: ${e.message}; trying another model`); continue; }
        throw e;
      }
    }
    throw new Error(MODELS.provider === 'groq' ? 'All Groq models are at their free daily limit. Add a fresh key or choose another AI provider under Settings.' : 'The AI provider stopped answering (limit or quota). Check the key and account, or choose another provider under Settings.');
  }));
  ui.stage('read', 'done', 1, `${chunks.length} part(s) read`);
  timings.read = performance.now() - tr;

  const agg = aggregateNotes(notes, duration);

  // ---------- Presence from the video scan ----------
  const scan = await scanPromise;
  let presence = null;
  const practice = agg.activity.filter((a) => PRACTICE.has(a.activity));
  if (scan) {
    // Names read from the video tiles should include the transcript's teacher; if none do, the
    // transcript probably belongs to another class, so trust the video for presence.
    const seen = [...new Set(scan.frames.flatMap((f) => [f.tileName, f.label]).filter((n) => n && n.replace(/[^A-Za-z]/g, '').length >= 4))];
    let vttTeacher = roleInfo.teacher;
    if (roleInfo.hasSpeakers && vttTeacher && seen.length >= 2 && !seen.some((n) => namesMatch(n, vttTeacher))) {
      const people = [vttTeacher, ...roleInfo.students];
      if (!seen.some((n) => people.some((p) => namesMatch(n, p)))) {
        const w = `None of the names shown on the video (${seen.slice(0, 3).join(', ')}) appear among the transcript's speakers. Check that the transcript belongs to this recording.`;
        warnings.push(w);
        ui.log(w);
      }
      vttTeacher = null;
    }
    const teacherName = resolveTeacherName({ hint: input.teacherHint, vttTeacher, frames: scan.frames });
    presence = analyzePresence(scan, { teacherName, roleInfo, classStart: sig.classStart, firstSpeech: sig.firstSpeech, lastSpeech: sig.lastSpeech, practice });
  }
  const proposals = {
    F: presence ? proposeF(presence) : { score: 3, reasons: ['video could not be scanned; presence not measured'], evidence: [] },
    G: proposeG(sig),
    E: proposeE(sig),
  };
  // Quiet spans: label practice time vs dead air using the AI activity timeline.
  for (const q of sig.quiet) {
    const overlap = practice.reduce((a, p) => a + Math.max(0, Math.min(q.end, p.end) - Math.max(q.start, p.start)), 0);
    q.kind = q.phase !== 'during class' ? q.phase : overlap >= 0.5 * (q.end - q.start) ? 'practice time' : 'quiet (no practice activity detected)';
  }

  // ---------- Judge ----------
  const tj = performance.now();
  const playTime = playShare(agg.activity, sig.classStart, sig.lastSpeech);
  const ctx = buildJudgeContext({ duration, sig, roleInfo, presence, proposals, agg, lines, transcriptSource, language });
  const system = judgeSystem(input.excludeExample);
  const user = judgeUser(ctx);
  const maxRuns = input.judgeRuns || 3;
  const runs = [];
  const temps = [0.2, 0.6, 0.4];
  ui.stage('judge', 'running', 0, `Run 1 of up to ${maxRuns}`);
  for (let k = 0; k < maxRuns; k++) {
    if (k === 2) {
      const lv = runs.map((r) => r.grade.level);
      if (lv[0] === lv[1]) break;
    }
    let r = null;
    for (const model of [...new Set([MODELS.judge, ...MODELS.judgeFallback, ...MODELS.notes])]) {
      if (isModelDisabled(model)) continue;
      try {
        r = await chatJSON({ model, system, user, maxTokens: 3000, temperature: temps[k], effort: 'low', signal: ui.signal, onStatus: (s) => ui.stage('judge', 'running', k / maxRuns, s) });
        break;
      } catch (e) {
        if (e instanceof DailyLimitError || /unavailable|not valid JSON|Empty model reply/i.test(e.message)) { ui.log(`${e.message}; trying another model`); continue; }
        throw e;
      }
    }
    if (!r) throw new Error(MODELS.provider === 'groq' ? 'All Groq models are at their free daily limit. Add a fresh key or choose another AI provider under Settings.' : 'The AI provider stopped answering (limit or quota). Check the key and account, or choose another provider under Settings.');
    track(r);
    const parsed = normalizeJudge(r.json, proposals, duration, sig.classTypeGuess === '1-on-1' ? '1-on-1' : 'group', playTime);
    parsed.model = r.model;
    parsed.grade = combineRuns([parsed]);
    runs.push(parsed);
    ui.stage('judge', 'running', (k + 1) / maxRuns, `Run ${k + 1}: ${parsed.grade.level} (${parsed.grade.score})`);
    ui.partial?.({ kind: 'judge-run', run: parsed, index: k });
    if (input.judgeRuns === 1) break;
  }
  const final = combineRuns(runs);
  ui.stage('judge', 'done', 1, `${runs.length} run(s): ${final.runLevels.join(', ')}`);
  timings.judge = performance.now() - tj;
  timings.total = performance.now() - t0;

  const report = buildReport({ provider: MODELS.provider, input, duration, scan, presence, roleInfo, sig, lines, agg, proposals, runs, final, transcriptSource, language, usage, modelsUsed, timings });
  // Everything the judge saw, so the judge step can be re-run offline (npm run eval -- --rejudge).
  report.warnings = warnings;
  report.debug = { ctx, proposals, notes, duration, playShare: playTime, classStart: sig.classStart, lastSpeech: sig.lastSpeech };
  return report;
}

// ---------------------------------------------------------------------------

function aggregateNotes(notes, duration) {
  const activity = [];
  const moments = [];
  const children = new Map();
  const topics = [], homework = [], tones = [], newJoiner = [];
  for (const n of notes) {
    if (!n) continue;
    for (const s of n.segments || []) {
      const start = parseTimeRef(s.start), end = parseTimeRef(s.end);
      if (start == null || end == null || end < start || start > duration + 60) continue;
      const act = String(s.activity || 'instruction').toLowerCase().replace(/\s+/g, '_');
      const last = activity[activity.length - 1];
      if (last && last.activity === act && start - last.end < 90) last.end = Math.max(last.end, end);
      else activity.push({ start, end: Math.min(end, duration || end), activity: act, note: String(s.note || '').slice(0, 90) });
    }
    for (const m of n.moments || []) {
      const t = parseTimeRef(m.t);
      if (t == null || t > duration + 60) continue;
      const dim = String(m.dim || '').toUpperCase().slice(0, 1);
      if (!'ABCDEFG'.includes(dim) || !dim) continue;
      moments.push({ t, dim, valence: m.valence === '-' ? '-' : '+', quote: String(m.quote || '').slice(0, 140), why: String(m.why || '').slice(0, 120) });
    }
    for (const c of n.children_named || []) {
      const k = String(c).trim();
      if (k && k.length < 30) children.set(k.toLowerCase(), k);
    }
    if (n.topic) topics.push(String(n.topic).slice(0, 80));
    if (n.homework) homework.push(String(n.homework).slice(0, 120));
    if (n.tone) tones.push(String(n.tone).slice(0, 160));
    if (n.new_joiner) newJoiner.push(String(n.new_joiner).slice(0, 140));
  }
  activity.sort((a, b) => a.start - b.start);
  moments.sort((a, b) => a.t - b.t);
  return { activity, moments, children: [...children.values()], topics: [...new Set(topics)], homework, tones, newJoiner };
}

export function buildJudgeContext({ duration, sig, roleInfo, presence, proposals, agg, lines, transcriptSource, language }) {
  const childCount = roleInfo.hasSpeakers ? roleInfo.students.length : agg.children.length;
  const profile = [
    `Length ${fmtTime(duration)}. Transcript source: ${transcriptSource}${language && !/english/.test(language) ? ` (spoken language: ${language})` : ''}.`,
    `Class type guess: ${sig.classTypeGuess}${roleInfo.hasSpeakers ? `; ${childCount} child account(s) spoke` : `; ${agg.children.length} child name(s) heard`}.`,
  ].join('\n');

  const p = presence?.summary;
  const pct = (x) => (x == null ? 'n/a' : `${Math.round(x * 100)}%`);
  const presenceText = p
    ? `Video: teacher on camera in ${p.teacherOnCameraFrames} sampled frames; 8x8 background on ${pct(p.backgroundShare)} of them; face visible in ${pct(p.faceVisibleShare)} of the teacher's 8x8 frames (brightness ${p.faceLuminance ?? 'n/a'}/255); camera off before class ${Math.round(p.cameraOffBeforeClassSec)} s, during greeting/teaching ${Math.round(p.cameraOffInClassSec)} s (plus ${Math.round(p.cameraOffDuringScreenShareSec)} s while screen sharing, ${Math.round(p.cameraOffDuringPracticeSec)} s during practice).${presence.spans.cameraOff.length ? ` Camera-off spans: ${presence.spans.cameraOff.slice(0, 8).map((s) => `${fmtTime(s.start)}–${fmtTime(s.end)}`).join(', ')}.` : ''}`
    : 'Video: could not be scanned.';

  const quiet = sig.quiet.filter((q) => q.phase === 'during class').map((q) => `${fmtTime(q.start)}–${fmtTime(q.end)} ${q.kind}`).join('; ');
  const signalsText = summarizeSignals(sig) + (quiet ? `\nQuiet spans during class: ${quiet}` : '');

  const activity = agg.activity.map((a) => `${fmtTime(a.start)}–${fmtTime(a.end)} ${a.activity}${a.note ? `: ${a.note}` : ''}`).join('\n').slice(0, 1500);
  const perDim = {};
  for (const m of agg.moments) (perDim[m.dim] ||= []).push(m);
  const moments = DIMENSIONS.map((d) => {
    const list = (perDim[d.key] || []);
    // Keep a balanced sample: up to 4 negatives and 4 positives per dimension.
    const neg = list.filter((m) => m.valence === '-');
    const pos = list.filter((m) => m.valence === '+');
    // Up to 4 per dimension, balanced between strengths and concerns, spread across the class.
    const spread = (arr, n) => (arr.length <= n ? arr : Array.from({ length: n }, (_, i) => arr[Math.floor((i * arr.length) / n)]));
    const nNeg = Math.min(neg.length, Math.max(1, 3 - pos.length), 2);
    const pick = [...spread(pos, 3 - nNeg), ...spread(neg, nNeg)].sort((a, b) => a.t - b.t);
    if (!pick.length) return `${d.key}: none noted`;
    return `${d.key}: ` + pick.map((m) => `[${fmtTime(m.t)}] ${m.valence} "${m.quote.slice(0, 70)}" (${m.why.slice(0, 45)})`).join(' | ');
  }).join('\n');

  const opening = windowText(lines, Math.max(0, sig.classStart - 30), sig.classStart + 420, 2400);
  const closing = windowText(lines, Math.max(sig.classStart + 420, sig.lastSpeech - 240), sig.lastSpeech + 5, 1300);

  return {
    profile,
    signalsText,
    presenceText,
    proposals,
    activity,
    moments,
    opening,
    closing,
    children: `${agg.children.join(', ').slice(0, 300) || 'none noted'}${roleInfo.hasSpeakers ? ` (${roleInfo.students.length} child Zoom accounts spoke; account names may be a parent's)` : ''}`,
    topics: agg.topics.join('; ').slice(0, 300),
    homework: agg.homework.join('; ').slice(0, 300),
    tones: agg.tones.slice(0, 5).join(' ').slice(0, 450),
    newJoiner: agg.newJoiner.join('; ').slice(0, 300),
  };
}

export function normalizeJudge(j, proposals, duration, fallbackType = 'group', share = null) {
  const classType = j?.class_type === '1-on-1' ? '1-on-1' : j?.class_type === 'group' ? 'group' : null;
  const rawChecks = j?.checks || {};
  const checks = {};
  for (const k of CHECK_KEYS) {
    const c = rawChecks[k];
    const v = c === true || c?.v === true || /^(yes|true)$/i.test(String(c?.v ?? c ?? ''));
    const t = parseTimeRef(c?.t);
    checks[k] = { v, t: t != null && t <= duration + 30 ? t : null, e: String(c?.e || '').slice(0, 140) };
  }
  const scores = scoreChecklist(checks, classType || fallbackType, share);
  const reasons = j?.reasons || {};
  const dims = {};
  for (const d of DIMENSIONS) {
    let evidence = [];
    let reason = String(reasons[d.key] || '').slice(0, 400);
    if (MEASURED.has(d.key)) {
      const by = Math.max(-1, Math.min(1, Math.round(Number(j?.adjust?.[d.key]?.by) || 0)));
      scores[d.key] = Math.max(0, Math.min(4, proposals[d.key].score + by));
      const why = String(j?.adjust?.[d.key]?.why || '').slice(0, 200);
      if (by !== 0 && why) reason = `${reason}${reason ? ' ' : ''}(Adjusted ${by > 0 ? '+1' : '-1'} from the measured ${proposals[d.key].score}: ${why})`;
    } else {
      evidence = (CHECKS[d.key] || [])
        .filter(([k]) => checks[k].t != null && (checks[k].v || /_new_joiner_intro|_names|_greet|_personal|_everyone/.test(k)))
        .map(([k]) => ({ t: checks[k].t, text: `${checks[k].v ? '✓' : '✗'} ${SHORT[k]}${checks[k].e ? ` — ${checks[k].e}` : ''}` }));
      const line = checklistLine(checks, d.key);
      reason = `${reason}${reason && line ? ' ' : ''}${line ? `[${line}]` : ''}`;
    }
    dims[d.key] = { score: scores[d.key], reason, evidence: evidence.sort((a, b) => a.t - b.t).slice(0, 5) };
  }
  return {
    scores,
    dims,
    checks,
    classType,
    feedback: String(j?.feedback || '').slice(0, 500),
    strengths: (Array.isArray(j?.strengths) ? j.strengths : []).map(String).slice(0, 3),
    improvements: (Array.isArray(j?.improvements) ? j.improvements : []).map(String).slice(0, 3),
  };
}

function buildReport(o) {
  const { input, duration, scan, presence, roleInfo, sig, lines, agg, proposals, runs, final, transcriptSource, language, usage, modelsUsed, timings } = o;
  // Use the run whose grade matches the final grade (closest score) for the written reasoning.
  const ref = runs.reduce((best, r) => (Math.abs(r.grade.score - final.score) < Math.abs(best.grade.score - final.score) ? r : best), runs[0]);
  const dims = DIMENSIONS.map((d) => {
    const r = ref.dims[d.key];
    const extra = MEASURED.has(d.key) ? proposals[d.key] : null;
    const evidence = [...r.evidence];
    if (extra) for (const e of extra.evidence) if (!evidence.some((x) => Math.abs(x.t - e.t) < 20)) evidence.push(e);
    return {
      key: d.key, name: d.name, short: d.short, weight: d.weight,
      score: final.scores[d.key],
      runScores: runs.map((x) => x.scores[d.key]),
      reason: r.reason,
      evidence: evidence.sort((a, b) => a.t - b.t).slice(0, 6),
      measured: extra ? { proposed: extra.score, reasons: extra.reasons } : null,
    };
  });
  const qualityReasons = [];
  if (final.qualityIssues) {
    for (const k of ['F', 'G']) {
      if (final.scores[k] <= 1) {
        // Measured reasons are specific; the judge's own wording is used only when nothing was measured.
        if (proposals[k].reasons.length) qualityReasons.push(...proposals[k].reasons);
        else if (ref.dims[k].reason) qualityReasons.push(ref.dims[k].reason);
      }
    }
  }
  const classType = ref.classType || (sig.classTypeGuess !== 'unknown' ? sig.classTypeGuess : 'group');
  const speech = roleInfo.segments.map((s) => ({ start: s.start, end: s.end, role: s.role }));
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    file: { name: input.file.name, size: input.file.size, duration, width: scan?.width, height: scan?.height },
    source: { transcript: transcriptSource, language, vttUploaded: Boolean(input.vttText) },
    profile: {
      classType,
      children: roleInfo.hasSpeakers ? roleInfo.students.map(shortName) : agg.children,
      teacher: presence?.summary.teacherName || roleInfo.teacher || null,
      classStart: sig.classStart,
      lastSpeech: sig.lastSpeech,
      nameCalls: sig.nameCalls,
      topics: agg.topics,
      homework: agg.homework,
    },
    grade: final,
    dims,
    feedback: ref.feedback,
    strengths: ref.strengths,
    improvements: ref.improvements,
    qualityReasons: [...new Set(qualityReasons)],
    runs: runs.map((r) => ({ model: r.model, level: r.grade.level, score: r.grade.score, scores: r.scores, checks: r.checks })),
    timeline: {
      speech,
      activity: agg.activity,
      moments: agg.moments,
      quiet: sig.quiet,
      tech: sig.techEpisodes,
      spans: presence?.spans || null,
    },
    presence: presence?.summary || null,
    signals: {
      classStart: sig.classStart, lastSpeech: sig.lastSpeech, endedEarlyBy: sig.endedEarlyBy,
      homework: sig.homework.length, techEpisodes: sig.techEpisodes.length, teacherTalkShare: sig.teacherTalkShare,
      mediaMinutes: sig.mediaMinutes, checkUnderstanding: sig.checkUnderstanding.length,
    },
    strip: scan?.strip || [],
    transcript: lines.map((l) => ({ t: l.t, label: l.label, role: l.role, text: l.text })),
    provider: o.provider,
    models: [...modelsUsed],
    usage,
    timings,
  };
}
