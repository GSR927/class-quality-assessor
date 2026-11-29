// The judge answers yes/no checklist questions with timestamps; fixed code turns the answers into
// 0–4 scores. Yes/no questions are answered more consistently by models than "rate this 0–4".

export const CHECKS = {
  A: [
    ['a_greet', 'greets the class at the start'],
    ['a_names', 'greets or acknowledges children individually by name at the start (a roll call or "Anika has joined, yes?" counts)'],
    ['a_personal', 'personal chat: at least one real exchange about a child\'s life (day, school, holidays, family, interests); a bare "how are you?" does not count'],
    ['a_recall_or_topic', 'at the start, recalls the last class, checks homework, or introduces today\'s topic'],
    ['a_straight_to_work', 'starts straight with revision or puzzles without greeting the children (bad)'],
    ['a_new_joiner_present', 'a child who is new to the class is present'],
    ['a_new_joiner_intro', 'the new child is welcomed and given time to introduce themselves (only if one is present)'],
  ],
  B: [
    ['b_names', 'calls on children by name to answer, throughout the class'],
    ['b_everyone', 'every child gets turns (fair rotation, quiet children included)'],
    ['b_manage', 'gives each child their own chance (stops others shouting answers, "let him try")'],
    ['b_left_out', 'some children are clearly left out or ignored (bad)'],
  ],
  C: [
    ['c_personal_warmth', 'jokes, laughter, affectionate words, or real personal interest in the children'],
    ['c_specific_praise', 'enthusiastic, specific praise (names the child or what they did well), not just "good"'],
    ['c_lively', 'lively, energetic, engaging delivery most of the time'],
    ['c_flat', 'delivery is mostly flat, businesslike or formulaic ("yes, correct, next one") (bad)'],
    ['c_harsh', 'irritation, scolding, sarcasm or harsh corrections at least once (bad)'],
  ],
  D: [
    ['d_new_concept', 'a new chess concept is taught in this class'],
    ['d_examples', 'the concept is explained with examples or demonstrations'],
    ['d_guided', 'children practise it with the teacher guiding them'],
    ['d_mostly_play', 'most of the class is tournaments, games or watching videos with little teaching (bad)'],
  ],
};

export const SHORT = {"a_greet": "greets class", "a_names": "names children", "a_personal": "personal chat", "a_recall_or_topic": "recap or topic intro", "a_straight_to_work": "straight to work", "a_new_joiner_present": "new joiner present", "a_new_joiner_intro": "new joiner introduced", "b_names": "calls on children by name", "b_everyone": "everyone gets turns", "b_manage": "each child gets own chance", "b_left_out": "children left out", "c_personal_warmth": "personal warmth", "c_specific_praise": "specific praise", "c_lively": "lively delivery", "c_flat": "flat delivery", "c_harsh": "harsh moments", "d_new_concept": "new concept", "d_examples": "examples", "d_guided": "guided practice", "d_mostly_play": "mostly play or videos"};

export const CHECK_KEYS = Object.values(CHECKS).flat().map(([k]) => k);
export const CHECK_TEXT = Object.fromEntries(Object.values(CHECKS).flat());

const yes = (c, k) => c?.[k]?.v === true;
const clamp = (v) => Math.max(0, Math.min(4, v));

/** Scores for A–D from checklist answers. */
export function scoreChecklist(checks, classType, playShare = null) {
  const oneOnOne = classType === '1-on-1';
  // A Opening & rapport. (New-joiner answers are kept as evidence only: judges could not detect
  // new joiners reliably, and capping on them wrongly marked down both Excellent teachers.)
  let A = (yes(checks, 'a_greet') ? 1 : 0) + (yes(checks, 'a_names') ? 1 : 0) + (yes(checks, 'a_personal') ? 1 : 0) + (yes(checks, 'a_recall_or_topic') ? 1 : 0);
  // No individual greeting and no personal chat means no rapport building, whatever else happens.
  if (!yes(checks, 'a_names') && !yes(checks, 'a_personal')) A = Math.min(A, 1);
  // B Individual attention. The examiner credits "asks questions individually" generously, so calling
  // on children by name is worth 3; a fair rotation or giving each child their own chance makes 4.
  let B;
  if (oneOnOne) B = yes(checks, 'b_names') || yes(checks, 'b_manage') ? 4 : 3;
  else if (yes(checks, 'b_names')) B = 3 + (yes(checks, 'b_everyone') || yes(checks, 'b_manage') ? 1 : 0);
  else B = 1 + (yes(checks, 'b_everyone') ? 1 : 0);
  // C Warmth & energy. An ordinary, steady class is 2; warmth, specific praise and liveliness add;
  // flat delivery or harsh moments subtract, and flat delivery caps at 2.
  let C = 2 + (yes(checks, 'c_personal_warmth') ? 1 : 0) + (yes(checks, 'c_specific_praise') ? 1 : 0) + (yes(checks, 'c_lively') ? 1 : 0);
  if (yes(checks, 'c_flat')) C = Math.min(C, 2) - 1;
  if (yes(checks, 'c_harsh')) C -= 1;
  // D Teaching substance. playShare = measured share of class time in tournaments, races, videos,
  // waiting, admin or technical trouble (from the activity timeline); half or more caps D at 2.
  let D = 1 + (yes(checks, 'd_new_concept') ? 1 : 0) + (yes(checks, 'd_examples') ? 1 : 0) + (yes(checks, 'd_guided') ? 1 : 0);
  if (yes(checks, 'd_mostly_play') || (playShare != null && playShare >= 0.5)) D = Math.min(D, 2);
  return { A: clamp(A), B: clamp(B), C: clamp(C), D: clamp(D) };
}

/** One-line summary of a dimension's checklist, e.g. "greets ✓ · names ✓ · personal chat ✗". */
export function checklistLine(checks, dim) {
  return (CHECKS[dim] || [])
    .filter(([k]) => checks?.[k] && (k !== 'a_new_joiner_intro' || yes(checks, 'a_new_joiner_present')))
    .map(([k]) => `${SHORT[k]} ${yes(checks, k) ? '✓' : '✗'}`)
    .join(' · ');
}

// Videos are not counted: the examiner credits videos that are paused and discussed.
const NON_TEACHING = new Set(['tournament', 'puzzle_race', 'waiting', 'admin', 'tech_issue', 'off_topic']);

/** Share of class time (start to end of speech) spent on activities that are not teaching. */
export function playShare(activity, classStart, lastSpeech) {
  const total = Math.max(1, lastSpeech - classStart);
  let play = 0;
  for (const a of activity || []) {
    if (!NON_TEACHING.has(a.activity)) continue;
    play += Math.max(0, Math.min(a.end, lastSpeech) - Math.max(a.start, classStart));
  }
  return Math.min(1, play / total);
}

/** Parse the judge context's activity text ("mm:ss–mm:ss activity: note") back into spans. */
export function parseActivityText(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^(\d+:\d+(?::\d+)?)\s*[–-]\s*(\d+:\d+(?::\d+)?)\s+([a-z_]+)/);
    if (!m) continue;
    const t = (s) => s.split(':').map(Number).reduce((a, b) => a * 60 + b, 0);
    out.push({ start: t(m[1]), end: t(m[2]), activity: m[3] });
  }
  return out;
}
