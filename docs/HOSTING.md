# Hosting on your own GitHub + Vercel (free)

Everything below uses free plans and needs no payment card. Allow about 15 minutes.

## 1. Get a free Groq API key

1. Go to <https://console.groq.com> and sign up (Google or email).
2. Open **API Keys** → **Create API Key**. Name it, for example, `class-assessor`.
3. Copy the key (it starts with `gsk_`). You will paste it into Vercel in step 4. Do not put it in any file that goes to GitHub.

## 2. Put the code on GitHub

1. Sign in to GitHub with the account you want to use and click **New repository**.
2. Name it, for example, `class-quality-assessor`. Public or private both work. Do not add a README (the project has one). Click **Create repository**.
3. On your computer, open a terminal in the project folder (the folder that contains `package.json`) and run:

```bash
git init
git add .
git commit -m "Class quality assessor"
git branch -M main
git remote add origin https://github.com/<your-account>/class-quality-assessor.git
git push -u origin main
```

`.gitignore` already keeps out `node_modules`, `.env`, recordings, transcripts and `eval/labels.local.json`. Before pushing, `git status` should list no `.mp4`, `.vtt` or `.env` files.

## 3. Import the repository into Vercel

1. Go to <https://vercel.com/signup> and choose **Continue with GitHub** (use the same GitHub account). The Hobby plan is free.
2. Click **Add New… → Project**, find `class-quality-assessor` and click **Import**. If it is not listed, click **Adjust GitHub App Permissions** and give Vercel access to that repository.
3. Vercel detects **Vite**. Leave the build settings as they are (they come from `vercel.json`: build `npm run build`, output `dist`).

## 4. Add the key as an environment variable

Still on the import screen, open **Environment Variables** and add:

| Name | Value |
|---|---|
| `GROQ_API_KEY` | the `gsk_…` key from step 1 |
| `ACCESS_CODE` (optional) | any word; testers then enter it under **Settings** in the app. Leave it out to keep the app open. |

Click **Deploy**. The first build takes 1–2 minutes. When it finishes, Vercel shows the address, for example `https://class-quality-assessor.vercel.app`.

## 5. Check it

1. Open the address. The top-right corner should say **Groq (free tier) · connected**.
2. Drop a short recording (and its `.vtt` if you have one) and click **Assess class**.

If it says **Add a Groq (free tier) key under Settings**, the server has no key: open the project in Vercel → **Settings → Environment Variables**, check `GROQ_API_KEY`, then **Deployments → … → Redeploy**.

## Choosing the AI provider, and testers using their own key

Under **AI provider, keys and settings** a tester picks Groq (free), Anthropic Claude, OpenAI or Google Gemini and pastes their own key. The key is kept in their browser only, sent to your Vercel function with each request and passed straight to the provider; it is never stored. A tester's key is always used instead of yours, so their testing does not use your quota. Model names can be changed in the same panel if a provider renames them.

On Vercel you can add any of `GROQ_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, and `AI_PROVIDER` to choose the default. If you add none, the app asks each tester for a key. Speech-to-text (only needed when no Zoom transcript is uploaded) always uses Groq Whisper, with the host's `GROQ_API_KEY` or, if there is none, a free Groq key the tester enters in Settings.

## Updating

Every `git push` to `main` redeploys automatically.

## Limits to know

- Groq free tier: about 8,000 tokens per minute and 200,000 per day per model, and about 8 hours of audio transcription per day. One class uses roughly 30–45k tokens, so plan on about 5–8 full assessments per day per key. When a daily limit is reached the app says so; it resets within 24 hours.
- Vercel Hobby: functions run up to 60 s here (each AI call is one short request), and request bodies are limited to 4.5 MB; the app sends audio in chunks under 4 MB, so this is never hit.
- The video never leaves the tester's computer; large files are fine.
