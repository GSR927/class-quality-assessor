// Fixed grading code: the AI scores dimensions, this file turns them into a grade.

export const DIMENSIONS = [
  { key: 'A', name: 'Opening & rapport', weight: 20, short: 'Opening' },
  { key: 'B', name: 'Individual attention', weight: 20, short: 'Attention' },
  { key: 'C', name: 'Warmth & energy', weight: 20, short: 'Warmth' },
  { key: 'D', name: 'Teaching substance', weight: 15, short: 'Teaching' },
  { key: 'E', name: 'Closing & follow-up', weight: 10, short: 'Closing' },
  { key: 'F', name: 'Professional presence', weight: 10, short: 'Presence' },
  { key: 'G', name: 'Technical delivery', weight: 5, short: 'Technical' },
];

export const BANDS = [
  { name: 'Excellent', min: 80 },
  { name: 'Good', min: 65 },
  { name: 'Average', min: 45 },
  { name: 'Weak', min: 0 },
];

export const LEVELS = ['Weak', 'Average', 'Good', 'Excellent'];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function weightedScore(scores) {
  let total = 0;
  for (const d of DIMENSIONS) total += (d.weight * clamp(Number(scores[d.key]) || 0, 0, 4)) / 4;
  return Math.round(total * 10) / 10;
}

export function bandFor(score) {
  return BANDS.find((b) => score >= b.min).name;
}

/**
 * Grade from dimension scores (0–4 each).
 * Excellent also needs A, B and C at 3 or more, otherwise capped at Good.
 * A class with both A and C at 1 or below is Weak whatever its score.
 * Quality issues are flagged when F or G is 1 or below.
 */
export function grade(scores) {
  const score = weightedScore(scores);
  let level = bandFor(score);
  let gated = false;
  if (level === 'Excellent' && !(scores.A >= 3 && scores.B >= 3 && scores.C >= 3)) {
    level = 'Good';
    gated = true;
  }
  // Weak gate: the examiner's Weak classes fail both the opening/rapport and warmth (A and C at 1 or below).
  let weakGated = false;
  if (level !== 'Weak' && scores.A <= 1 && scores.C <= 1) {
    level = 'Weak';
    weakGated = true;
  }
  const qualityIssues = scores.F <= 1 || scores.G <= 1;
  return { score, level, gated, weakGated, qualityIssues };
}

const median = (arr) => {
  const a = [...arr].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};

/**
 * Combine several judge runs. Each run: { scores: {A..G}, ... }.
 * Final dimension score = median of runs (half points allowed when two runs split).
 */
export function combineRuns(runs) {
  const scores = {};
  for (const d of DIMENSIONS) scores[d.key] = median(runs.map((r) => r.scores[d.key]));
  const final = grade(scores);
  const perRun = runs.map((r) => grade(r.scores));
  const levels = perRun.map((g) => g.level);
  const agree = levels.filter((l) => l === final.level).length;
  let confidence = 'High';
  if (runs.length === 1) confidence = 'Medium';
  else if (agree < runs.length) confidence = agree / runs.length >= 0.66 ? 'Medium' : 'Low';
  // Near a band edge lowers confidence one step.
  const edges = [80, 65, 45];
  const nearEdge = edges.some((e) => Math.abs(final.score - e) < 2.5);
  if (nearEdge && confidence === 'High') confidence = 'Medium';
  const split = [...new Set(levels)];
  return { scores, ...final, confidence, runLevels: levels, runScores: perRun.map((g) => g.score), split, nearEdge };
}

/** Grade distance (0 = exact) for evaluation. */
export function levelDistance(a, b) {
  return Math.abs(LEVELS.indexOf(a) - LEVELS.indexOf(b));
}
