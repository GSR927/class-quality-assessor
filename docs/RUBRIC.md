# Rubric and grading rules

The rubric was derived from the examiner's written feedback on ten graded recordings (two each of Excellent, Good, Average and Weak, plus two with known quality issues). Every item traces back to words the examiner used.

| # | Dimension | Weight | What is checked | Main evidence |
|---|---|---|---|---|
| A | Opening & rapport | 20% | Greeting each child, personal chat, topic introduced, new joiners welcomed and given time to introduce themselves, recap of last class | Transcript (first ~10 min) |
| B | Individual attention | 20% | Children called on by name, fair rotation, nobody left out, others stopped from shouting answers, checking understanding | Transcript, per-child name counts |
| C | Warmth & energy | 20% | Pleasant, patient, encouraging tone; specific praise; no scolding or sarcasm | Transcript (AI judgement) |
| D | Teaching substance | 15% | New concept taught clearly, worked examples, guided practice, videos used actively | Transcript, activity timeline |
| E | Closing & follow-up | 10% | Recap, homework, preview of next class, proper goodbye; teacher does not leave first or end early | Transcript phrases (homework anywhere, recap and goodbye in the last ~10 min) |
| F | Professional presence | 10% | 8x8 background, face visible and lit, camera on during greeting and teaching | Video frames (logo detector, face detector, camera-off tile + OCR) |
| G | Technical delivery | 5% | Audio problems, "can you hear me" episodes, wrong screen, stepping away, dead air during instruction | Transcript phrases, silence map |

Each dimension is scored 0–4.

## How A–D are scored: a checklist, not a rating

Early evaluation runs showed the AI judge compressing every class into the same 2–3 range when asked to rate 0–4. It now answers yes/no checklist questions with a timestamp and a few words of evidence for each, and fixed code turns the answers into scores (`src/core/checklist.js`):

- **A** = greets the class + names children + personal chat + recap/topic intro (one point each). Capped at 1 when there is neither an individual greeting by name nor any personal chat (no rapport building). New-joiner answers are kept as evidence only: the judge could not detect new joiners reliably.
- **B** = 3 for calling on children by name, 4 if everyone also gets turns or each child gets their own chance; 1–2 without names. The examiner credits "asks questions individually" generously. A 1-on-1 session scores 3–4.
- **C** = 2 for an ordinary, steady class, + personal warmth + specific praise + lively delivery. Mostly flat or formulaic delivery makes it 1; harsh moments subtract 1.
- **D** = 1 + new concept + examples + guided practice. Capped at 2 if most of the class is tournaments, games or waiting, measured from the activity timeline (videos that are paused and discussed count as teaching).
- **E, F, G** start from measured proposals; the judge may move each by one point.

## From scores to a grade (fixed code, `src/core/scoring.js`)

- Weighted score = Σ weight × score / 4 → 0–100.
- Bands: **Excellent** 80+, **Good** 65–79, **Average** 45–64, **Weak** below 45. (The plan started with Excellent at 85, set from hand scores. Checklist scoring awards 4 for Opening only when all four opening items are present, so the Excellent threshold was moved to 80 once, on the graded recordings; the Excellent gate on A, B and C still applies.)
- Excellent gate: Excellent also needs A, B and C at 3 or more; otherwise the class is capped at Good.
- Weak gate: a class with both A and C at 1 or below is Weak, whatever its total. In the examiner's feedback, every Weak class lacked both rapport and a pleasant, energetic manner, while classes with other strengths but one of these gaps were Average.
- **Quality issues detected** is shown beside the grade when F or G is 1 or below.
- Confidence: the judge runs up to three times (the third only if the first two disagree). The level most runs gave is the grade, scored with the per-dimension medians of the runs that gave it (all runs when none has a majority). Agreement gives High; a split gives Medium or Low; a score within 2.5 points of a band edge lowers High to Medium.

## Fairness rules given to the judge

- 1-on-1 and demo sessions: new-joiner and rotation items do not apply; scheduling with a parent is admin.
- Silence during tournaments or puzzle races is practice time, not dead air.
- Camera-off counts only during greeting and teaching (the examiner did not penalise it during student activity).
- Missing homework lowers E only; it never blocks Excellent by itself.
- Counts (praise words, talk ratio, pitch) are not scored; they did not match the labels.
- E, F and G start from a measured proposal (homework/recap/goodbye phrases; camera, background and face; audio-complaint episodes); the judge may move each by at most one point, with evidence.
- Warmth is judged strictly: competent but businesslike teaching counts as flat, as in the examiner's feedback.

## Signals tested against the labels

| Signal | Kept? | Why |
|---|---|---|
| Camera-off tile + OCR of the name | Kept | Found the camera-off moments the examiner named |
| Face visibility and brightness in the teacher's tile | Kept | Singled out the "sit where there is light" recording |
| 8x8 logo detector (multi-scale, occlusion tolerant) | Kept | Separates the branded background from other backgrounds and from the logo with no person in it |
| Homework, greeting, recap, goodbye phrases | Kept as evidence | Matched every homework remark; never scored directly |
| Silence read with the activity on screen | Kept | Separates dead air from tournament time |
| "Can you hear me" and audio-complaint phrases | Kept | Highest in the recording flagged for repeated quality issues |
| Pitch range, praise count, talk ratio | Dropped | Did not separate the levels |
