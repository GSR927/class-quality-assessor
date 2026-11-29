// POST /api/transcribe — forwards one compressed audio chunk (multipart) to Groq Whisper.
// Fields: file (audio, < 4 MB), task ("transcribe" | "translate"), language (optional ISO code).
import { GROQ_BASE, AUDIO_MODELS, json, groqKey, checkAccess, forward } from './_lib.js';

export async function POST(request) {
  const denied = checkAccess(request);
  if (denied) return denied;
  if (!groqKey(request)) return json(401, { error: { message: 'Transcription uses Groq Whisper: add a Groq key under Settings (free), set GROQ_API_KEY on the server, or upload the Zoom transcript.', code: 'no_key' } });

  let form;
  try {
    form = await request.formData();
  } catch {
    return json(400, { error: { message: 'Expected multipart form data.' } });
  }
  const file = form.get('file');
  if (!file || typeof file === 'string') return json(400, { error: { message: 'Missing audio file.' } });
  if (file.size > 4.3 * 1024 * 1024) return json(413, { error: { message: 'Audio chunk too large (max ~4 MB).' } });

  const task = form.get('task') === 'translate' ? 'translations' : 'transcriptions';
  const model = AUDIO_MODELS.has(form.get('model')) ? form.get('model') : 'whisper-large-v3';
  const out = new FormData();
  out.append('file', file, file.name || 'chunk.ogg');
  out.append('model', task === 'translations' ? 'whisper-large-v3' : model);
  out.append('response_format', 'verbose_json');
  out.append('temperature', '0');
  const language = form.get('language');
  if (task === 'transcriptions' && language && /^[a-z]{2}$/.test(language)) out.append('language', language);
  if (task === 'transcriptions') out.append('timestamp_granularities[]', 'segment');

  const upstream = await fetch(`${GROQ_BASE}/audio/${task}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${groqKey(request)}` },
    body: out,
  });
  return forward(upstream);
}

export function GET() {
  return json(405, { error: { message: 'Use POST.' } });
}
