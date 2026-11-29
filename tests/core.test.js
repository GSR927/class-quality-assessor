import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseVTT, fmtTime, parseTimeRef } from '../src/core/vtt.js';
import { assignRoles, compactLines, chunkLines, namesMatch } from '../src/core/transcript.js';
import { transcriptSignals, episodes } from '../src/core/signals.js';
import { grade, combineRuns, weightedScore } from '../src/core/scoring.js';
import { proposeF, proposeG, toSpans } from '../src/core/presence.js';
import { englishShare } from '../src/core/language.js';
import { scoreChecklist } from '../src/core/checklist.js';
import { parseSilence } from '../src/media/audio.js';

const VTT = `WEBVTT

1
00:00:22.230 --> 00:00:23.450
Teacher One: Good evening everyone, how was your day?

2
00:00:25.250 --> 00:00:26.620
Kid A’s iPhone: It was good, but I can't hear you, ma'am.

3
00:00:30.000 --> 00:00:40.000
Teacher One: Today we learn the fork. Arun, can you hear me? Arun, your turn.

4
00:00:41.000 --> 00:00:45.000
Audio shared by Teacher One: In this video we learn the fork.

5
00:10:00.000 --> 00:10:05.000
Teacher One: Your homework is two puzzles. Bye, see you next class.
`;

test('parseVTT reads Zoom speaker cues', () => {
  const s = parseVTT(VTT);
  assert.equal(s.length, 5);
  assert.equal(s[0].speaker, 'Teacher One');
  assert.equal(s[0].start, 22.23);
  assert.match(s[1].speaker, /Kid A/);
});

test('time helpers', () => {
  assert.equal(fmtTime(75), '01:15');
  assert.equal(fmtTime(3725), '1:02:05');
  assert.equal(parseTimeRef('12:30'), 750);
  assert.equal(parseTimeRef('1:02:05'), 3725);
});

test('roles: teacher is the longest speaker, shared audio is media', () => {
  const r = assignRoles(parseVTT(VTT));
  assert.equal(r.teacher, 'Teacher One');
  assert.deepEqual(r.students.length, 1);
  assert.equal(r.segments[3].role, 'media');
  assert.ok(namesMatch('Teacher One Lastname', 'teacher one'));
});

test('compact lines and chunking keep timestamps', () => {
  const r = assignRoles(parseVTT(VTT));
  const lines = compactLines(r);
  assert.equal(lines[0].label, 'T');
  const chunks = chunkLines(lines, 120);
  assert.ok(chunks.length >= 2);
  assert.match(chunks[0].text, /^\[00:22\] T: Good evening/);
});

test('signals find homework, greeting and technical phrases', () => {
  const r = assignRoles(parseVTT(VTT));
  const s = transcriptSignals(r, 700);
  assert.equal(s.homework.length, 1);
  assert.ok(s.greetingOpening.length >= 1);
  assert.equal(s.techEpisodes.length, 1);
  assert.equal(episodes([{ t: 1, text: 'a' }, { t: 50, text: 'b' }, { t: 500, text: 'c' }]).length, 2);
});

test('grading reproduces the approved hand scores', () => {
  const cases = {
    B472: [[4, 4, 3, 4, 4, 4, 4], 'Excellent', false],
    B491: [[4, 4, 4, 4, 2, 3, 3], 'Excellent', false],
    B552: [[3, 4, 2, 4, 4, 3, 4], 'Good', false],
    B435A: [[3, 4, 2, 3, 1, 4, 4], 'Good', false],
    B516: [[3, 3, 1, 1, 3, 2, 2], 'Average', false],
    B392: [[1, 3, 2, 3, 2, 1, 1], 'Average', true],
    B558: [[1, 3, 1, 2, 0, 2, 3], 'Weak', false],
    B441: [[0, 3, 1, 2, 1, 1, 1], 'Weak', true],
  };
  for (const [k, [s, level, q]] of Object.entries(cases)) {
    const scores = Object.fromEntries('ABCDEFG'.split('').map((c, i) => [c, s[i]]));
    const g = grade(scores);
    assert.equal(g.level, level, k);
    assert.equal(g.qualityIssues, q, k);
  }
});

test('Excellent gate caps a flat-toned class at Good', () => {
  const g = grade({ A: 4, B: 4, C: 2, D: 4, E: 4, F: 4, G: 4 });
  assert.equal(weightedScore({ A: 4, B: 4, C: 2, D: 4, E: 4, F: 4, G: 4 }), 90);
  assert.equal(g.level, 'Good');
  assert.equal(g.gated, true);
});

test('combineRuns: median scores and confidence from agreement', () => {
  const mk = (a) => ({ scores: Object.fromEntries('ABCDEFG'.split('').map((c, i) => [c, a[i]])) });
  const c = combineRuns([mk([3, 4, 2, 4, 4, 3, 4]), mk([3, 4, 2, 4, 4, 3, 4]), mk([2, 2, 1, 2, 2, 3, 4])]);
  assert.equal(c.level, 'Good');
  assert.equal(c.confidence, 'Medium');
  const same = combineRuns([mk([4, 4, 4, 4, 4, 4, 4]), mk([4, 4, 4, 4, 4, 4, 4])]);
  assert.equal(same.confidence, 'High');
  // Live case: Good, Average, Average with the two lower runs disagreeing in different
  // dimensions. Plain medians gave Good; the majority level must win.
  const split = combineRuns([mk([3, 4, 1, 4, 1, 2, 4]), mk([3, 3, 1, 4, 1, 2, 4]), mk([3, 4, 1, 1, 1, 2, 4])]);
  assert.deepEqual(split.runLevels, ['Good', 'Average', 'Average']);
  assert.equal(split.level, 'Average');
  assert.equal(split.confidence, 'Medium');
});

test('presence proposals: missing face and many audio problems', () => {
  const p = {
    summary: { teacherOnCameraFrames: 40, backgroundShare: 1, any8x8: true, teacher8x8Frames: 40, faceVisibleShare: 0.05, faceLuminance: 20, cameraOffInClassSec: 0, cameraOffDuringScreenShareSec: 0 },
    spans: { noBackground: [], faceNotVisible: [{ start: 100, end: 400 }], cameraOff: [] },
  };
  // Found now and then but very dark: poor lighting, not a missing face.
  assert.equal(proposeF(p).score, 2);
  // Never found at all: the face is not visible.
  assert.equal(proposeF({ ...p, summary: { ...p.summary, faceVisibleShare: 0, faceLuminance: null } }).score, 1);
  const g = proposeG({ techEpisodes: [{ start: 400, count: 2, text: 'can you hear me', early: false }, { start: 800, count: 1, text: 'can you hear me', early: false }, { start: 1200, count: 1, text: 'not audible', early: false }], awayHits: [] });
  assert.equal(g.score, 1);
  assert.deepEqual(toSpans([{ t: 0, dur: 5 }, { t: 5, dur: 5 }, { t: 30, dur: 5 }]), [{ start: 0, end: 10 }, { start: 30, end: 35 }]);
});

test('english share separates real English from captions over another language', () => {
  assert.ok(englishShare([{ text: 'okay so what is the next move, very good' }]) > 0.6);
  assert.ok(englishShare([{ text: 'enthanu ningal cheyyunnathu ivide nokku' }]) < 0.2);
});

test('silence log parsing', () => {
  const r = parseSilence(['[silencedetect] silence_start: 10.5', '[silencedetect] silence_end: 80.2 | silence_duration: 69.7', 'silence_start: 100']);
  assert.deepEqual(r.spans, [{ start: 10.5, end: 80.2 }]);
  assert.equal(r.openStart, 100);
});

test('checklist answers map to scores; weak opening and flat delivery cap A and C', () => {
  const y = (v) => ({ v });
  const warm = scoreChecklist({ a_greet: y(true), a_names: y(true), a_personal: y(true), a_recall_or_topic: y(true), b_names: y(true), b_everyone: y(true), b_manage: y(true), c_personal_warmth: y(true), c_specific_praise: y(true), c_lively: y(true), d_new_concept: y(true), d_examples: y(true), d_guided: y(true) }, 'group');
  assert.deepEqual(warm, { A: 4, B: 4, C: 4, D: 4 });
  const weak = scoreChecklist({ a_greet: y(true), a_recall_or_topic: y(true), a_straight_to_work: y(true), a_new_joiner_present: y(true), a_new_joiner_intro: y(false), b_names: y(true), c_flat: y(true), c_harsh: y(true), d_mostly_play: y(true), d_new_concept: y(true), d_examples: y(true) }, 'group');
  assert.equal(weak.A, 1);
  assert.equal(weak.C, 0);
  assert.equal(weak.D, 2);
});

test('Weak gate: A and C both at 1 or below', () => {
  const g = grade({ A: 1, B: 4, C: 1, D: 4, E: 2, F: 4, G: 4 });
  assert.equal(g.level, 'Weak');
  assert.equal(g.weakGated, true);
});
