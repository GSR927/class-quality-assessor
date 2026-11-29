// Deterministic transcript signals. These are evidence for the judge; none of them scores directly.
import { fmtTime } from './vtt.js';
import { shortName } from './transcript.js';

export const PATTERNS = {
  homework: /\b(home ?works?|hws?|assignments?)\b/i,
  greeting: /\b(good (morning|afternoon|evening)|hello|hi+|hey|welcome)\b/i,
  rapport: /how (was|is) (your|the) (day|school|week|weekend|exam|holiday)|how are you|what did you (do|eat|have)|your birthday|which class are you|what is your (age|school|favourite)|did you (eat|have|go)/i,
  newJoiner: /new (student|joiner|friend|member)|introduce (yourself|yourselves)|tell (us|me|everyone) (your name|about yourself)|say hi to/i,
  checkUnderstanding: /\b(is (it|this|that|everything) clear|understood|any doubts?|any questions?|do you (all )?understand|got it|clear to everyone|makes sense)\b/i,
  recap: /what (did|have) we (learn|learnt|learned|do|done|see|seen) today|today we (learn|learnt|learned|saw|discussed)|let'?s (recap|revise)|to summari[sz]e|in today'?s class we/i,
  goodbye: /\b(bye|good ?night|see you|take care|thank you,? (all|everyone)|that'?s all for today|class is over|end the class|wind up)\b/i,
  nextClass: /\bnext class\b|\bnext week\b|\bnext session\b/i,
  tech: /can you (all )?hear me|am i (audible|visible)|(not|isn'?t|in) ?audible|can'?t hear|cannot hear|could not hear|voice is (breaking|cutting|not)|(my|your) (network|internet|connection)|network (issue|problem)|internet (issue|problem)|lagging|disconnect|be (a little )?louder|it was (just )?not clear|can you see my screen|screen (is not|isn'?t) (visible|showing)|board is (going|not)|frozen|it'?s stuck|my (camera|mic|video) (is not|isn'?t|was)/i,
  away: /\b(be right back|i('| wi)ll (be )?(come )?back|important call|i have (a|an|to take a) (call|phone call)|wait,? i('| wi)ll come)/i,
};

/** Find speech-free spans from transcript segments. */
export function transcriptGaps(segments, duration, minGap = 60) {
  const gaps = [];
  let cursor = 0;
  for (const s of segments) {
    if (s.start - cursor >= minGap) gaps.push({ start: cursor, end: s.start });
    cursor = Math.max(cursor, s.end);
  }
  if (duration && duration - cursor >= minGap) gaps.push({ start: cursor, end: duration });
  return gaps;
}

function hits(segments, re, filter = () => true) {
  return segments.filter((s) => filter(s) && re.test(s.text)).map((s) => ({ t: s.start, text: s.text.slice(0, 160), role: s.role }));
}

const CLASS_WIDE = /\b(everyone|everybody|guys|all|friends|kids|children|students)\b/i;
const TEACHER_SIDE = /can you (all )?hear me|am i (audible|visible)|my (network|internet|connection|camera|mic|video)|can you see my screen|board is (going|not)|screen (is not|isn'?t)/i;

export function techWeight(h) {
  if (h.role === 'student') return /lagging|disconnect|internet|network/i.test(h.text) && !/you|sir|ma'?am|teacher/i.test(h.text) ? 0.34 : 1;
  if (h.role === 'media') return 0;
  if (h.role === 'unknown') return 0.6;
  if (!TEACHER_SIDE.test(h.text)) return 0.34;
  const m = h.text.match(/can you (all )?hear me/i);
  if (m) {
    const before = h.text.slice(0, m.index);
    const named = /\b[A-Z][A-Za-z]{2,}\b/.test(before.replace(/\b(Hello|Hi|Hey|Okay|Ok|So|And|Now|Yes|Yeah|Can|Sir|Ma'am|Guys|Everyone|All|Good|Morning|Evening|Afternoon)\b/g, ''));
    return named && !CLASS_WIDE.test(before) ? 0.34 : 1;
  }
  return 1;
}

/** Merge hits within `win` seconds into episodes. Episode weight = strongest hit in it. */
export function episodes(list, win = 90) {
  const out = [];
  for (const h of list) {
    const last = out[out.length - 1];
    const w = h.weight ?? 1;
    if (last && h.t - last.end <= win) {
      last.end = h.t;
      last.count += 1;
      last.weight = Math.max(last.weight, w);
      last.allTeacher = last.allTeacher && h.role === 'teacher';
      if (w > last.textWeight) { last.text = h.text; last.textWeight = w; }
    } else out.push({ start: h.t, end: h.t, count: 1, text: h.text, weight: w, textWeight: w, allTeacher: h.role === 'teacher' });
  }
  return out;
}

/**
 * @param roleInfo output of assignRoles
 * @param duration recording length in seconds
 * @param quietSpans silence spans from audio (optional)
 */
export function transcriptSignals(roleInfo, duration, quietSpans = null) {
  const segs = roleInfo.segments;
  const teacherish = (s) => s.role === 'teacher' || s.role === 'unknown';
  const tSegs = segs.filter(teacherish);
  const firstSpeech = (tSegs[0] || segs[0])?.start ?? 0;
  // Class start = first teacher speech that is followed by more speech within 2 minutes (skips stray hellos).
  let classStart = firstSpeech;
  for (let i = 0; i < tSegs.length; i++) {
    const next = tSegs.slice(i + 1, i + 6);
    if (next.length >= 3 && next[2].start - tSegs[i].start < 120) { classStart = tSegs[i].start; break; }
  }
  const lastTeacher = (tSegs[tSegs.length - 1] || segs[segs.length - 1])?.end ?? duration;
  const lastSpeech = segs.length ? segs[segs.length - 1].end : duration;

  const gaps = quietSpans || transcriptGaps(segs, duration, 60);
  const quiet = gaps.map((g) => ({
    ...g,
    phase: g.end <= classStart + 5 ? 'before class' : g.start >= lastSpeech - 5 ? 'after class' : 'during class',
  }));

  // Weight each audio/technical phrase: children complaining about the teacher's audio or the teacher
  // asking the whole class counts fully; the teacher checking on one named child counts a third.
  const techHits = hits(segs, PATTERNS.tech).map((h) => ({ ...h, weight: techWeight(h) }))
    .filter((h) => !(h.weight < 1 && h.role === 'teacher' && h.t < classStart + 240));
  const techEp = episodes(techHits).map((e) => ({ ...e, early: e.start < classStart + 240 && e.allTeacher }));

  const teacherHits = (re, f) => hits(segs, re, (s) => teacherish(s) && (!f || f(s)));
  const opening = (s) => s.start <= classStart + 600;
  const closing = (s) => s.start >= Math.max(classStart, lastTeacher - 600);

  // How many children the teacher addressed by name.
  let nameCalls = null;
  if (roleInfo.hasSpeakers && roleInfo.students.length) {
    const counts = {};
    for (const st of roleInfo.students) {
      const first = shortName(st).toLowerCase();
      if (first.length < 3 || first in counts) continue; // one entry per name, whatever its capitalisation
      const re = new RegExp(`\\b${first.replace(/[^a-z]/g, '')}`, 'i');
      counts[first] = tSegs.filter((s) => re.test(s.text)).length;
    }
    const vals = Object.values(counts);
    nameCalls = {
      perChild: counts,
      addressed: vals.filter((v) => v >= 2).length,
      total: vals.length,
    };
  }

  // Children the teacher names during the opening (first 10 minutes of class).
  let greetedByName = null;
  if (roleInfo.hasSpeakers && roleInfo.students.length) {
    const openLines = tSegs.filter((s) => s.start >= classStart - 60 && s.start <= classStart + 600);
    const named = roleInfo.students.map(shortName).filter((n) => n.length >= 3);
    greetedByName = {
      named: named.filter((n) => openLines.some((s) => new RegExp(`\\b${n.replace(/[^A-Za-z]/g, '')}`, 'i').test(s.text))).length,
      total: named.length,
    };
  }

  const tStats = roleInfo.stats?.find((s) => s.name === roleInfo.teacher);
  const totalTalk = (roleInfo.stats || []).reduce((a, s) => a + s.talk, 0) || 1;
  const mediaTalk = (roleInfo.stats || []).filter((s) => /^audio shared by/i.test(s.name)).reduce((a, s) => a + s.talk, 0);
  const studentAccounts = roleInfo.students.length;

  return {
    classStart,
    firstSpeech,
    lastTeacher,
    lastSpeech,
    endedEarlyBy: Math.max(0, duration - lastSpeech),
    quiet,
    techEpisodes: techEp,
    awayHits: teacherHits(PATTERNS.away),
    homework: teacherHits(PATTERNS.homework),
    greetingOpening: teacherHits(PATTERNS.greeting, opening),
    rapportOpening: teacherHits(PATTERNS.rapport, opening),
    newJoiner: teacherHits(PATTERNS.newJoiner),
    checkUnderstanding: teacherHits(PATTERNS.checkUnderstanding),
    recapClosing: teacherHits(PATTERNS.recap, closing),
    goodbyeClosing: teacherHits(PATTERNS.goodbye, closing),
    nextClass: teacherHits(PATTERNS.nextClass, closing),
    nameCalls,
    greetedByName,
    teacherTalkShare: tStats ? tStats.talk / totalTalk : null,
    mediaMinutes: mediaTalk / 60,
    studentAccounts,
    classTypeGuess: roleInfo.hasSpeakers ? (studentAccounts <= 1 ? '1-on-1' : 'group') : 'unknown',
  };
}

/** Short human-readable summary used in prompts. */
export function summarizeSignals(sig) {
  const t = (x) => fmtTime(x);
  const list = (arr, n = 4) => arr.slice(0, n).map((h) => `${t(h.t ?? h.start)} "${(h.text || '').slice(0, 70)}"`).join('; ') || 'none';
  const lines = [
    `Class starts (first sustained teacher speech): ${t(sig.classStart)}; last speech ${t(sig.lastSpeech)}.`,
    `Greeting phrases in opening 10 min: ${list(sig.greetingOpening, 3)}`,
    `Personal/rapport questions in opening 10 min: ${list(sig.rapportOpening, 3)}`,
    `New-joiner / self-introduction phrases: ${list(sig.newJoiner, 3)}`,
    `Homework mentions by teacher: ${list(sig.homework, 4)}`,
    `Recap phrases near end: ${list(sig.recapClosing, 2)}; goodbye phrases near end: ${list(sig.goodbyeClosing, 2)}; next-class mentions: ${list(sig.nextClass, 2)}`,
    `Check-understanding phrases: ${sig.checkUnderstanding.length}`,
    `Audio/technical complaint episodes: ${sig.techEpisodes.map((e) => `${t(e.start)}${e.count > 1 ? ` (x${e.count})` : ''} "${e.text.slice(0, 50)}"`).join('; ') || 'none'}`,
    `Teacher stepping-away phrases: ${list(sig.awayHits, 3)}`,
    `Long quiet spans (>=60 s): ${sig.quiet.map((q) => `${t(q.start)}–${t(q.end)} ${q.phase}`).slice(0, 8).join('; ') || 'none'}`,
  ];
  // Name counts are matched on Zoom account names, which are often a parent's name, so they are
  // kept out of the judge's prompt; the AI notes list the names the teacher actually used.
  if (sig.mediaMinutes > 0.5) lines.push(`Shared video audio: ${sig.mediaMinutes.toFixed(1)} min.`);
  return lines.join('\n');
}
