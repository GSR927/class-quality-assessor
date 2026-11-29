# AI interaction log

This project was built with an AI assistant (Claude) working as a pair engineer. The log below records the working session in order. Prompts are condensed and lightly edited for clarity; personal details and credentials are omitted. Recordings and transcripts were shared with the assistant for analysis only and are not part of the repository.

---

## 1. Understanding the challenge

**Prompt.** Here is the challenge brief (PDF). We need a hosted app that grades a class recording at four levels with specific, timestamped reasoning, plus a README, the AI interaction log and a short write-up. The results view should be a rich, interactive interface. Plan first; no code until the plan is approved. I will share sample recordings, their Zoom transcripts and the examiner's feedback in batches.

**AI.** Summarised the brief and scoring (assessment quality 35%, problem solving and AI use 30%), and proposed studying the examples before designing anything: what the examiner rewards, which signals can be measured from video, audio and transcript, and how to keep grades consistent.

**Prompt.** Clarifications: the demo sessions are trial classes, not a quality level. Any AI service can be used. Recordings come one per level with speaker names in the transcripts. The deadline is about 23 hours away. Order of sharing: demo, Excellent, Good, Average, Weak, quality issues, then the feedback PDF.

## 2. Studying the recordings against the examiner's feedback

For each batch, the assistant built small analysis tools and checked every finding against the feedback PDF:

- a VTT parser with per-speaker talk time, longest gaps and phrase hits (homework, rapport, recap, audio complaints);
- contact sheets (one frame per minute), freeze and silence detection with ffmpeg;
- a camera-off detector (Zoom's flat grey name tile plus OCR of the name);
- a face visibility and brightness check;
- a prosody probe (pitch range, speaking pace).

**Prompt (after the Good recordings).** Check these against the feedback PDF.

**AI.** Found that the two Good teachers ran complete routines but lacked warmth or homework, and that an 11-minute silent tournament was not penalised by the examiner, so silence must be read together with what is on screen.

**Prompt (after the Average recordings).** Your voice-energy measure ranks the Average teachers as high as the Excellent ones, but testers will judge exactly as the feedback PDF does.

**AI.** Agreed and dropped pitch range as a signal. Made the feedback PDF the single source of truth: a measurement stays only if it agrees with the examiner's remarks. Praise counts and talk ratio were dropped for the same reason; face visibility stayed because it singled out the "sit where there is light" recording.

**Weak and quality-issue recordings.** The assistant confirmed the examiner's remarks in the recordings (no greeting, camera off while teaching, no new-joiner introduction, non-8x8 background, repeated "can you hear me", 8x8 logo with no person in it) and noted engineering consequences: Zoom shows whoever is speaking, so the teacher's own tile must be identified; Zoom's English captions are unusable on a Malayalam class.

## 3. Rubric and evaluation plan (approved before coding)

The assistant wrote a plan document with:

- a seven-part rubric (opening & rapport 20%, individual attention 20%, warmth & energy 20%, teaching 15%, closing 10%, professional presence 10%, technical delivery 5%), each traced to the examiner's words;
- fixed grading code: weighted score, bands (Excellent 85+, Good 65–84, Average 45–64, Weak below 45), an Excellent gate on A, B and C, and a quality flag when presence or technical delivery is 1 or below;
- hand scores for the ten graded recordings (7 of 8 exact, one a level low, both quality-issue recordings flagged);
- evaluation targets (accuracy, ranking, remark recall, quality detection, consistency, transcript independence, speed).

**Prompt (decisions).** Keep four levels (Excellent, Good, Average, Weak) and show "Quality issues detected" beside the grade when applicable. Use only free services. Any free hosting is fine. Rubric weights and evaluation targets are approved.

**AI.** Compared free options with sources: Anthropic has no ongoing free tier; Gemini's free tier uses data to improve products, which is not suitable for recordings of children; Groq's free tier offers Whisper large-v3 and open models without a card. Free container hosts are too small to decode an hour of video, so the plan moved video analysis into the tester's browser and used Vercel Hobby for one small proxy function that holds the key.

**Prompt.** Groq and Vercel approved. I will run the evaluation on my machine, since the assistant's sandbox cannot reach the AI API.

## 4. Build

The assistant then implemented the approved plan:

- **Frame sampling that is fast in a browser.** Seeking an H.264 file to arbitrary times decoded up to 30 seconds of video per sample. A small MP4 parser now reads the keyframe index from the `moov` box and the sampler seeks straight to keyframes (Zoom adds one at every layout or speaker change), which cut seek time per sample from about 0.5 s to about 0.03 s.
- **8x8 background detector.** A fixed template failed when the logo was scaled differently or a head covered its centre, so the detector searches scales and positions with an integral image and also scores the two "8" glyphs alone, plus a check that the surroundings are dark. Tuned on frames from several teachers and negatives (lichess boards, a space background, camera-off tiles).
- **Teacher attribution.** Frames with the 8x8 background are the teacher's; camera-off tiles are attributed by OCR of the name; other camera frames by the name label or by who is speaking in the transcript.
- **Rule-based proposals** for presence and technical delivery from those measurements; the AI judge can move them by one point at most.
- **Two AI stages.** The transcript is split into ~3k-token parts; a smaller model extracts timestamped notes (activities, moments per rubric item, children named, homework, tone). The large model judges from the notes, the measurements and verbatim opening and closing excerpts, with paraphrased calibration examples from the graded recordings (no names). It runs up to three times and the per-item medians are graded by code.
- **Free-tier pacing**: a per-model token budget, retry on rate limits, and fallback to another model at the daily limit.
- **Interface**: an 8×8 progress board that fills with frames, a verdict with the band ladder and radar, expandable rubric items with clickable evidence, a timeline synced to the local video, searchable transcript, saved reports and exports.

## 5. Quality assurance

- Unit tests for parsing, signals, grading (the approved hand scores reproduce exactly), the Excellent gate, presence rules and pixel classifiers.
- The real browser pipeline was run headless on all twelve recordings with a stand-in AI to check the measurements against what the examiner wrote, for example: face visible in 3% of the teacher's frames for the "sit where there is light" recording; the camera-off spells the examiner named; the 8x8 logo with no face in one quality-issue recording.
- Problems found this way and fixed (all scans re-run after each fix):
  - Camera-off tiles with short names were missed because the name text vanished at the detector's working resolution; the text threshold was lowered.
  - A teacher who screen-shared the whole class appeared only in a small thumbnail with his head covering the logo, so his background was not recognised and his face counted as "not visible". When a face is present, a weaker logo match is now accepted.
  - "Can you hear me?" fired on teachers calling one quiet child, which would have marked good classes as technically poor. Phrases are now weighted by who says them: children complaining about the teacher's audio, or the teacher asking the whole class, count fully; the teacher checking on one named child counts a third; start-of-class checks are ignored.
  - "Give me one minute" was read as the teacher stepping away; the pattern now needs explicit phrases such as "I'll be back" or "important call".
  - Teacher names read by OCR can be misspelt, so name matching now tolerates small spelling differences.
- The production build was tested end to end in headless Chrome (video scan, ffmpeg.wasm audio extraction and chunking, OCR, face detection, report, exports) with the stand-in AI.
- An evaluation runner (`npm run eval`) drives the real app in headless Chrome against the examiner's labels and writes a results table. It is run locally with the free key because the assistant's environment cannot reach the AI API.

## 6. Evaluation against the examiner's labels

The evaluation command was run on the developer's machine with a free Groq key; each run's output was shared with the assistant, which diagnosed the misses and changed the code. Every change was delivered as a small update and re-tested.

| Round | Change | Graded exact | Remarks reflected |
|---|---|---|---|
| 1 | First real run (2 recordings) | 1 of 2 | — |
| 2 | Per-dimension score anchors; children's names taken from what the teacher said (Zoom accounts often carry a parent's name) | 3 of 8 | 72% |
| 3 | Closing score measured by code (homework, recap, goodbye phrases); stricter warmth anchor | 4 of 8 | 69% |
| 4 | Judge answers a yes/no checklist; code turns answers into scores; Weak gate | 4 of 8 | 58% |
| 5 | Scoring rules corrected after inspecting the saved checklist answers | 5 of 8 | 92% |
| 6 | Excellent threshold recalibrated to 80; final runs | 5 of 8 | 86% |

**Prompt (after round 2).** Here are the round-2 results. Analyse the misses against the examiner's remarks and propose the next change.

**AI.** Found that the judge compressed every class into the same 2–3 range when asked to rate 0–4, and that its stated reasons often contradicted its own scores. Replaced rating with a yes/no checklist (greets children by name? personal chat? flat delivery? harsh moments? new concept with guided practice?) scored by fixed code, so that the model only reports what it sees.

**Prompt (after round 4).** Here are the round-4 results and the saved run files.

**AI.** Simulated rule changes on the judge's saved answers. This showed the checklist answers were mostly right and two scoring rules were wrong (a new-joiner cap that marked down both Excellent teachers, and an attention penalty far harsher than the examiner). Kept rules that follow the examiner's feedback and stopped short of rules that would only fit individual recordings.

**Prompt (after round 6).** Add options for other AI providers (Claude, OpenAI, Gemini) and let the tester choose. Also explain what limits runs on the free tier.

**AI.** Explained the two causes: the free tier's daily quota is smaller than one full evaluation needs, and the free open models read the same transcript differently between runs, so borderline classes flip. Added a provider choice (Groq, Anthropic Claude, OpenAI, Google Gemini) with the tester's own key, translated per provider in the serverless function, with model names editable in Settings. Speech-to-text stays on Groq Whisper.

## 7. Results

Final code with the free Groq models: 5 of 8 graded recordings exact and 6 of 8 within one level (target 6 of 8 exact); both quality-issue recordings flagged with no false flags; 36 of 43 examiner remarks reflected (84%); 1.5–5 minutes per class. The Excellent and Good recordings were right in every final run; the misses are the two Weak classes and one Average class, which change with the model's reading of the transcript. Details are in the README and write-up.

## Live testing on the hosted app

- A recording paired with the wrong transcript produced a plausible but wrong report. The app now warns when the transcript runs past the end of the video or when no on-screen name matches a transcript speaker.
- Usability fixes from live use: confirm before deleting a report, PDF named after the recording and grade, colours kept when printing, a new assessment starts with an empty form, a Remove button for the transcript, an option to forget saved keys and settings, and skipped steps shown as "Not needed" when a transcript is uploaded.
- A dimly lit teacher was flagged for quality because the face detector rarely found the face. A face that is found occasionally but is very dark now scores presence 2 ("poor light") instead of 1, matching the examiner's "sit where there is light" remark without a quality flag. A face never found still scores 1.
- A live run gave judge levels Good, Average, Average but a final grade of Good, because per-dimension medians mixed the two Average runs' different weak spots. The grade is now the level most runs gave, scored with the medians of the runs that agree. Every result in the evaluation table already matched its majority, so those results are unchanged.
