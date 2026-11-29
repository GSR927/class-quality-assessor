// Prompts for the two AI stages. Calibration examples are paraphrased rubric notes (no names).
import { fmtTime } from './vtt.js';
import { DIMENSIONS } from './scoring.js';
import { CHECKS } from './checklist.js';

export const DIM_GUIDE = `A Opening & rapport: greeting each child by name, personal chat ("how was your day?"), topic introduced, new joiners welcomed and given time to introduce themselves, recap of last class.
B Individual attention: children called on by name, fair rotation so everyone gets turns, nobody left out, others stopped from shouting answers, checking understanding.
C Warmth & energy: pleasant, happy, patient, encouraging tone; specific (not formulaic) praise; no scolding, sarcasm or irritation; lively voice.
D Teaching substance: a new concept taught clearly, worked examples, guided practice by the children, videos used actively (paused and discussed), little time lost to logistics.
E Closing & follow-up: recap of what was learned, homework given, preview of next class, proper goodbye; teacher does not leave first or end early.
F Professional presence: 8x8 branded background on and clean, teacher's face visible and well lit, camera on during greeting and teaching.
G Technical delivery: clear audio, no repeated "can you hear me" episodes, correct screen shared, no disconnects, teacher does not step away, no dead air during instruction.`;

export const NOTES_SYSTEM = `You assist an examiner who reviews recorded online chess classes for children at 8x8 (Eight Times Eight). You read ONE PART of a class transcript and extract timestamped evidence. You do not grade.

Speaker labels: "T" = the teacher. "VIDEO" = audio of a video shared on screen. Other labels are children's Zoom accounts (a parent may share a child's account). If there are no labels, infer who is speaking from context. The transcript may be machine-generated: ignore garbled fragments and never rely on a single odd word (e.g. a swear word) as evidence.

Rubric dimensions the examiner uses:
${DIM_GUIDE}

Return JSON only, with this shape:
{
  "segments": [{"start":"mm:ss","end":"mm:ss","activity":"waiting|greeting|rapport|recap|instruction|video|guided_practice|puzzle_race|tournament|homework|admin|tech_issue|closing|off_topic","note":"<= 12 words"}],
  "moments": [{"t":"mm:ss","dim":"A|B|C|D|E|F|G","valence":"+|-","quote":"<= 15 words copied from the transcript","why":"<= 14 words"}],
  "children_named": ["first names the teacher addressed by name"],
  "topic": "chess topic taught in this part, or null",
  "homework": "homework assigned in this part, or null",
  "new_joiner": "if a child is new to the class (first class, just joined the batch), say whether the teacher welcomed them and let them introduce themselves; otherwise null",
  "tone": "one sentence on the teacher's tone and energy in this part"
}
Rules: segments cover the whole part in time order. Give 6–14 moments, the most telling ones, both positive and negative. Use timestamps that appear in the transcript. Quotes must be exact.`;

export function notesUser({ part, parts, start, end, duration, classType, text }) {
  return `Class length ${fmtTime(duration)}. Detected class type: ${classType}. This is part ${part} of ${parts} (${fmtTime(start)}–${fmtTime(end)}).

TRANSCRIPT PART:
${text}`;
}

// Paraphrased calibration notes from the examiner's graded recordings (A–G scores are the reference scores).
export const EXAMPLES = [
  { id: 'exc1', level: 'Excellent', text: 'Group of ~7 beginners. Greets each child by name and asks about their day; welcomes a new joiner and has the class say hi. Puzzle-race warm-up, a child explains the topic, then puzzles rotated so every child gets several turns ("let him try", no shouting answers). Warm, lively, specific praise. No homework; short wind-up. Camera off briefly at start and during the puzzle race.', s: [4, 4, 4, 4, 2, 3, 3] },
  { id: 'exc2', level: 'Excellent', text: 'Group of 5 intermediates. ~9 minutes of personal chat while waiting for late joiners; welcomes a late joiner. Topic video paused at decision points to quiz children by name; recall check of the last class; "everyone gets one chance". Homework given and explained. Firm at times but caring.', s: [4, 4, 3, 4, 4, 4, 4] },
  { id: 'good2', level: 'Good', text: 'Group of 6 beginners. Roll call by name, recall and homework check, new topic with many guided puzzles in an explicit turn order, recap, homework, goodbye to each child. But businesslike and flat ("Yes, correct. Next one."), no personal chat. Examiner: needs more pleasant interaction.', s: [3, 4, 2, 4, 4, 3, 4] },
  { id: 'good1', level: 'Good', text: 'Group of 6 intermediates. Greets each child; explains the topic then pauses a video to quiz; asks every child in turn ("Did I ask everyone?"); then puzzle races and an 11-minute tournament with the teacher mostly silent (practice time, not penalised). No recap, no homework.', s: [3, 4, 2, 3, 1, 4, 4] },
  { id: 'avg2', level: 'Average', text: 'Group of 6 beginners. Greets by name, recap and homework check child by child, one puzzle, no new topic. Then ~27-minute tournament including ~9 minutes of join/login trouble. Irritated tone about homework ("not my problem"). Background glitching.', s: [3, 3, 1, 1, 3, 2, 2] },
  { id: 'avg1', level: 'Average', text: 'Group of 3. Minimal greeting, short explanation, mostly a video paused to ask children by name, long waits, ends 5 minutes early without homework. Low energy. Face barely visible in dim light.', s: [2, 3, 1, 2, 1, 1, 3] },
  { id: 'weak1', level: 'Weak', text: 'Group of 7 intermediates. No greeting; first words "remember last class?", straight to puzzles. New joiner gets no self-introduction. Bare "No." / "Okay." replies. Children say they cannot hear. 28-minute tournament with long silences; teacher leaves before the end. Camera off while teaching.', s: [0, 3, 0, 2, 0, 1, 2] },
  { id: 'weak2', level: 'Weak', text: 'Group of 2–3 beginners. One-line greeting and topic, strict alternation between two children, formulaic praise ("excellent move, next"), plays a long video, no recap, homework or goodbye, no welcome for a new joiner.', s: [1, 3, 1, 2, 0, 2, 3] },
  { id: 'qi1', level: 'Average + quality issues', text: 'Group of 5. Space-themed background instead of 8x8; asks "can you hear me?" many times; shares the wrong window; steps away for a minute. Content fine with round-robin puzzles. No personal rapport.', s: [1, 3, 2, 3, 2, 1, 1] },
  { id: 'qi2', level: 'Weak + quality issues', text: 'Group of 9. 8x8 background but the face is not visible; opens with "remember last class topic?"; audio trouble at start; leaves for a phone call; harsh corrections ("No! That\'s the wrong move!"); good interactive puzzles otherwise.', s: [0, 3, 1, 2, 1, 1, 1] },
];

export function examplesText(excludeId) {
  return EXAMPLES.filter((e) => e.id !== excludeId)
    .map((e, i) => `Example ${i + 1} (${e.level}): ${e.text}`)
    .join('\n');
}

function checklistText() {
  const names = { A: 'Opening & rapport', B: 'Individual attention', C: 'Warmth & energy', D: 'Teaching substance' };
  return Object.entries(CHECKS).map(([dim, items]) => `${dim} ${names[dim]}:\n` + items.map(([k, t]) => `  ${k}: ${t}`).join('\n')).join('\n');
}

export function judgeSystem(excludeId) {
  return `You are the class-quality examiner for 8x8 (Eight Times Eight), an online chess academy for children. You review one recorded class by answering a yes/no checklist with timestamped evidence. Code turns your answers into scores and the grade, so answer each item strictly on the evidence.

CHECKLIST (answer every item):
${checklistText()}

How the examiner judges (from the graded examples):
- Rapport means more than "hello": greeting children by name and chatting with them personally. Opening with "remember last class?" and going straight to puzzles is the typical Weak opening. A new child who is not given time to introduce themselves is a serious gap.
- Warmth is judged strictly. Only clearly warm, lively teachers earn it; competent but businesslike teaching ("yes, correct, next one", "well done, next") counts as flat. A single "not my problem" or harsh "No!" counts as harsh.
- Asking children individually by name is common and does not by itself make a class good.
- In a 1-on-1 or demo session, new-joiner and rotation items do not apply.
- Silence while children play a tournament or puzzle race is practice time, not dead air.

MEASURED BY CODE: E (closing), F (presence) and G (technical) come with proposed scores. Keep each unless the transcript shows something the measurements missed; you may adjust each by -1, 0 or +1 only. Do not adjust for facts they already count.

Graded examples (for calibration; the class you review is not one of them):
${examplesText(excludeId)}

Return JSON only:
{
  "class_type": "group" | "1-on-1",
  "checks": { "<item>": {"v": true | false, "t": "mm:ss" or null, "e": "<= 12 words of evidence"}, ... every item above ... },
  "adjust": { "E": {"by": -1|0|1, "why": "..."}, "F": {"by": -1|0|1, "why": "..."}, "G": {"by": -1|0|1, "why": "..."} },
  "reasons": { "A": "one sentence", "B": "...", "C": "...", "D": "...", "E": "...", "F": "...", "G": "..." },
  "feedback": "the examiner's terse comma-separated style, e.g. 'kept 8x8 background, asks questions individually, should give HWs, need more energetic and pleasant interaction'",
  "strengths": ["<= 3 short items"],
  "improvements": ["<= 3 short, actionable items"]
}
Use timestamps that appear in the evidence; never invent them.`;
}

export function judgeUser(ctx) {
  const { profile, signalsText, presenceText, proposals, activity, moments, opening, closing, children, topics, homework, tones, newJoiner } = ctx;
  return `CLASS PROFILE
${profile}

MEASURED BY CODE
${signalsText}
${presenceText}
PROPOSED F: ${proposals.F.score} (${proposals.F.reasons.join('; ') || 'no presence problems detected'})
PROPOSED G: ${proposals.G.score} (${proposals.G.reasons.join('; ') || 'no technical problems detected'})
PROPOSED E: ${proposals.E.score} (${proposals.E.reasons.join('; ')})

ACTIVITY TIMELINE
${activity || 'not available'}

TOPICS: ${topics || 'not identified'}
HOMEWORK: ${homework || 'none found'}
NEW JOINERS: ${newJoiner || 'none found'}
CHILDREN ADDRESSED BY NAME: ${children || 'unknown'}
TONE NOTES: ${tones || 'n/a'}

KEY MOMENTS (from the transcript)
${moments || 'none'}

OPENING (verbatim)
${opening || 'n/a'}

CLOSING (verbatim)
${closing || 'n/a'}`;
}
