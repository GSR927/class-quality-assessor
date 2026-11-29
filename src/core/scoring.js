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
  const medians = (rs) => {
    const out = {};
    for (const d of DIMENSIONS) out[d.key] = median(rs.map((r) => r.scores[d.key]));
    return out;
  };
  const perRun = runs.map((r) => grade(r.scores));
  const levels = perRun.map((g) => g.level);
  // The level most runs gave wins. Its scores are the per-dimension medians of the runs that
  // gave it, so a disagreement in different dimensions cannot outvote the majority.
  const counts = {};
  for (const l of levels) counts[l] = (counts[l] || 0) + 1;
  const majority = Object.keys(counts).find((l) => counts[l] > runs.length / 2);
  let scores = medians(runs);
  let final = grade(scores);
  if (majority && final.level !== majority) {
    const agreeing = runs.filter((_, i) => levels[i] === majority);
    scores = medians(agreeing);
    final = grade(scores);
    if (final.level !== majority) {
      // Rare: gates can move the medians across a band. Use the middle agreeing run instead.
      const order = agreeing.map((r, i) => ({ r, s: grade(r.scores).score, i })).sort((x, y) => x.s - y.s);
      scores = { ...order[Math.floor((order.length - 1) / 2)].r.scores };
      final = grade(scores);
    }
  }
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
