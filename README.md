# Class Quality Assessor

A web app that grades a recorded online class **Excellent, Good, Average or Weak**, marks **Quality issues detected** when presentation or technical problems are serious, and explains every judgement with timestamps that jump the video to the moment.

It was built for the 8x8 class-quality challenge and calibrated on ten examiner-graded recordings plus two demo sessions. Results are below, including where it still falls short.

## What the tester sees

1. **Submit**: drop a recording (or paste a direct/Dropbox link) and, optionally, the Zoom transcript (`.vtt`) and the teacher's name.
2. **Live progress**: an 8×8 board fills with frames from the class as the video is scanned, colour-coded (teacher on camera, camera off, face not visible, screen share), while transcription, AI reading and scoring progress beside it.
3. **Report**:
   - the grade, a 0–100 score on the band ladder, the confidence level, and the quality-issues mark with its reasons;
   - examiner-style feedback ("kept 8x8 background, asks questions individually, should give HWs…");
   - a radar of the seven rubric items, each expanding into its reasoning and clickable timestamped evidence;
   - a class timeline (speech, activities, teacher video state, quiet spans, key moments) synced with the local video player;
   - a searchable transcript, a class profile, and export to JSON, PDF (named after the recording and grade) or a Markdown summary;
   - a "Check the inputs" warning when the transcript seems to belong to another recording (it runs past the end of the video, or no on-screen name matches a speaker).

Reports are kept in the browser (IndexedDB), so a refresh does not reprocess a recording. The video itself is never stored: to watch along in a reopened report, open the same file again. Deleting a report asks for confirmation. Keys, the access code and model choices are remembered in the browser, and **Forget saved settings** clears them.

## How it works

```
Browser (tester's computer)                            Vercel function           Groq (free tier)
───────────────────────────────────────────────        ───────────────           ────────────────
video ──► keyframe sampler ──► 8x8 logo detector
                         ├──► camera-off tile + OCR
                         └──► face detector (tiny model)
      └─► ffmpeg.wasm ──► 16 kHz Opus chunks (<4 MB) ─► /api/transcribe ─────► Whisper large-v3
.vtt (optional) ──► speakers, roles, phrases
transcript ──► ~3k-token parts ───────────────────────► /api/chat ───────────► gpt-oss-20b / qwen3.8-27b (notes)
notes + measurements ─────────────────────────────────► /api/chat ───────────► gpt-oss-120b (judge checklist, up to 3 runs)
checklist answers ──► fixed scoring + grading code ──► report
```

- **The video never leaves the computer.** Frames are read from a local object URL. Only transcript text, and compressed audio when no transcript is given, are sent to the AI service through the serverless proxy, which holds the key and stores nothing.
- **Measurements are evidence, not the score.** Code measures what it can (camera off, face visibility and light, 8x8 background, homework/greeting/recap phrases, audio-complaint episodes, quiet spans). An AI judge answers a yes/no checklist about the class (with a timestamp and a few words of evidence for each answer) from that evidence plus timestamped notes. Fixed code turns the scores into the grade, so the same scores always give the same grade (see [docs/RUBRIC.md](docs/RUBRIC.md)).
- **Choice of AI provider.** Groq (free), Anthropic Claude, OpenAI or Google Gemini, chosen under Settings with the tester's own key (kept in their browser) or the host's key. Model names can be changed there too. Speech-to-text, needed only without a Zoom transcript, uses Groq Whisper.
- **Free-tier aware.** Requests are paced per model to stay under Groq's free limits (8K tokens/minute), retried on rate limits, and fall back to another model when a daily limit is reached.
- **Non-English classes.** If an uploaded transcript looks like English captions over another language (as Zoom produces for Malayalam), the app transcribes the audio itself, translates it to English with Whisper, and keeps the transcript's speaker timing.

## Evaluation results

Final code, Groq free tier (gpt-oss-120b judge), Zoom transcripts, leave-one-out calibration (a recording's own example is hidden from the judge), up to 3 judge runs, majority level wins (every final level in this table already matched the majority of its runs, so the results are the same under that rule):

| Recording | Examiner | App | Score | A B C D E F G |
|---|---|---|---|---|
| Excellent 1 | Excellent | Excellent ✓ | 84.4 | 3 4 4 4 1 3 3.5 |
| Excellent 2 | Excellent | Excellent ✓ | 92.5 | 3 4 4 4 3 4 4 |
| Good 1 | Good | Good ✓ | 76.3 | 3 4 1 4 4 3 3 |
| Good 2 | Good | Good ✓ | 68.8 | 3 3.5 1 4 1 3.5 4 |
| Average 1 | Average | Good ✗ | 77.5 | 3 4 2 4 3 2.5 3 |
| Average 2 | Average | Average ✓ + quality issues | 57.5 | 3 3.5 0 4 1 1 4 |
| Weak 1 | Weak | Good ✗ | 80.0 | 2 4 4 4 0 4 4 |
| Weak 2 | Weak | Good ✗ | 68.8 | 2.5 3 2.5 4 0.5 4 2 |
| Quality issue 1 | quality issues | Good + quality issues ✓ | 73.8 | 3 4 4 4 1 0 1 |
| Quality issue 2 | quality issues | Average + quality issues ✓ | 48.8 | 3 3 0 4 0 1 1 |
| Demo (English, 1-on-1) | — | Good | 65.0 | 2 4 1 4 0 4 4 |
| Demo (Malayalam, transcribed and translated) | — | Good | 68.8 | 1 4 3 4 2 2 3 |

| Target (from the approved plan) | Result |
|---|---|
| ≥ 6 of 8 graded recordings exact, all within one level | 5 of 8 exact, 6 of 8 within one ✗ |
| Both quality-issue recordings flagged, no flag on Excellent/Good | 2 of 2, no false flags ✓ |
| ≥ 80% of the examiner's remarks reflected in the rubric scores | 36 of 43 (84%) ✓ |
| Demos handled (1-on-1 detected, Malayalam transcribed) | ✓ |
| Under 10 minutes per 60-minute class | 1.5–5 minutes ✓ |

What the misses show: the four Excellent and Good classes were right in every run of the final configuration. The two Weak classes and one Average class depend on how the free model reads the transcript: on a second reading of the same recordings one Weak and the Average class were graded correctly. Stronger models (Claude, OpenAI, Gemini; selectable under Settings) are the most likely fix. Average 2 was flagged for quality because the face detector found the teacher's face in only 4% of frames. The examiner asked only for better light ("sit where there is light") and raised no quality issue. After this run, a lighting rule was added: a face that is found now and then but is very dark scores presence 2 ("poor light") instead of 1, so this class is no longer flagged. The table shows the run before that change.

## Run locally

Requirements: Node.js 20+ and Chrome or Edge.

```bash
npm install                 # also copies the WASM/model assets into public/vendor
cp .env.example .env        # then add a key: GROQ_API_KEY (free) or ANTHROPIC / OPENAI / GEMINI
npm run dev                 # http://localhost:8787
```

`MOCK_AI=1 npm run dev` runs the whole interface with a stand-in AI (no key needed; grades are not meaningful).

`npm test` runs the unit tests (parsing, signals, grading rules, detectors).

## Evaluate against the examiner's labels

Put the recordings and their `.vtt` files in one folder, create `eval/labels.local.json` from `eval/labels.example.json` (expected level, quality flag, and the examiner's remarks as score checks), then:

```bash
npm run eval -- --dir "/path/to/recordings"
npm run eval -- --dir "/path/to/recordings" --asr      # ignore .vtt: test the app's own transcription
npm run eval -- --dir "/path/to/recordings" --repeat 3 # consistency
npm run eval -- --rejudge <results-folder>               # re-run only the judge on saved notes (cheap prompt tuning)
npm run eval -- --dir "/path/to/recordings" --provider anthropic   # use another provider (key in .env)
```

Each recording is graded with its own calibration example removed from the judge's prompt (leave-one-out). The runner drives the real app in headless Chrome and writes `eval/results/<time>/summary.md`: grade accuracy, ranking, quality-flag detection, how many examiner remarks the rubric scores reflect, and timings.

## Deploy

See [docs/HOSTING.md](docs/HOSTING.md): GitHub + Vercel Hobby + a free Groq key, about 15 minutes, no card.

## Project layout

```
api/            Vercel functions: chat proxy (Groq, Anthropic, OpenAI, Gemini), transcription proxy, health check
server/         local server (same handlers) and the offline mock AI
src/core/       VTT parsing, roles, signals, presence rules, checklist scoring, prompts, grading code, AI providers
src/media/      frame sampler, MP4 keyframe index, pixel classifiers, face/OCR loaders, ffmpeg audio
src/ai/         API client with free-tier pacing and fallbacks
src/ui/         charts (radar, timeline), storage, DOM helpers
src/pipeline.js orchestrates one assessment
eval/           evaluation runner and label template
docs/           rubric, hosting guide, AI interaction log
```

## Privacy and data

No recordings, transcripts or student names are in this repository. API keys live only in the host's environment variables. Third-party code and models (ffmpeg.wasm, face-api tiny face detector, Tesseract) are self-hosted from `node_modules`, so the page loads nothing from other CDNs.

## Known limits

- Groq's free tier allows roughly 5–8 full assessments per day per key (about 8K tokens/minute and 200K tokens/day per model; one class with 3 judge runs uses about 30–45K). When every model's daily limit is reached, the run stops with a message to add a fresh key or choose another provider; a paid provider removes that limit.
- The free models read the same transcript differently from run to run, so borderline classes can change level between runs; confidence shows how far the runs agreed.
- Speaker names come from the Zoom transcript; without it, the judge infers who is speaking from context and the teacher's name (optional field) helps find their video tile.
- Face visibility relies on a small face detector. A very dark face is treated as poor lighting (presence 2) rather than a missing face; a face that is never found counts as not visible.
- Background "clarity" glitches are not measured directly.
- Links work only when the host allows cross-site downloads (direct files, Dropbox). Google Drive links usually need to be downloaded first.
