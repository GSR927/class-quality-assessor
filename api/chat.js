// POST /api/chat — one chat completion through the chosen provider (Groq, Anthropic, OpenAI or Gemini).
// Requests and responses use the OpenAI chat-completions shape; Anthropic is translated both ways.
import { GROQ_BASE, GROQ_CHAT_MODELS, json, providerKey, defaultProvider, checkAccess, forward } from './_lib.js';
import { PROVIDERS, validModelName } from '../src/core/providers.js';

export async function POST(request) {
  const denied = checkAccess(request);
  if (denied) return denied;

  let body;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: { message: 'Invalid JSON body.' } });
  }
  const provider = PROVIDERS[body.provider] ? body.provider : defaultProvider();
  const cfg = PROVIDERS[provider];
  const key = providerKey(request, provider);
  if (!key) return json(401, { error: { message: `No ${cfg.label} API key: add one under Settings, or set ${cfg.env} on the server.`, code: 'no_key' } });

  const model = body.model || cfg.judge;
  if (provider === 'groq' ? !GROQ_CHAT_MODELS.has(model) : !validModelName(model)) return json(400, { error: { message: `Model not allowed: ${model}` } });
  if (!Array.isArray(body.messages) || body.messages.length > 12) return json(400, { error: { message: 'Bad messages.' } });
  if (JSON.stringify(body.messages).length > 80000) return json(413, { error: { message: 'Prompt too large.' } });
  const maxOut = Math.min(cfg.maxOut, Number(body.max_completion_tokens) || 2000);
  const jsonMode = body.response_format?.type === 'json_object';

  try {
    if (provider === 'anthropic') return await anthropic(key, model, body, maxOut);

    const base = provider === 'groq' ? GROQ_BASE : provider === 'openai' ? 'https://api.openai.com/v1' : 'https://generativelanguage.googleapis.com/v1beta/openai';
    const out = { model, messages: body.messages, stream: false };
    if (provider === 'gemini') out.max_tokens = maxOut;
    else out.max_completion_tokens = maxOut;
    // OpenAI reasoning models reject custom temperatures.
    if (provider !== 'openai' && typeof body.temperature === 'number') out.temperature = body.temperature;
    if (jsonMode) out.response_format = { type: 'json_object' };
    for (const k of ['reasoning_effort', 'reasoning_format', 'include_reasoning', 'seed', 'top_p']) {
      if (body[k] === undefined) continue;
      if (provider !== 'groq' && (k === 'reasoning_format' || k === 'include_reasoning')) continue;
      out[k] = body[k];
    }
    const upstream = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(out),
    });
    return forward(upstream);
  } catch (e) {
    return json(502, { error: { message: `Upstream error: ${e.message}` } });
  }
}

async function anthropic(key, model, body, maxOut) {
  const system = body.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const messages = body.messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content) }));
  const req = { model, max_tokens: maxOut, system, messages };
  if (typeof body.temperature === 'number') req.temperature = Math.min(1, Math.max(0, body.temperature));
  const upstream = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify(req),
  });
  const text = await upstream.text();
  const headers = { 'content-type': 'application/json', 'cache-control': 'no-store' };
  const ra = upstream.headers.get('retry-after');
  if (ra) headers['retry-after'] = ra;
  if (!upstream.ok) {
    let msg = text.slice(0, 300);
    try { msg = JSON.parse(text).error?.message || msg; } catch { /* keep raw */ }
    // 529 = overloaded: report as a retryable rate limit.
    return new Response(JSON.stringify({ error: { message: msg } }), { status: upstream.status === 529 ? 429 : upstream.status, headers: { ...headers, ...(upstream.status === 529 && !ra ? { 'retry-after': '10' } : {}) } });
  }
  const data = JSON.parse(text);
  const content = (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  const usage = data.usage || {};
  return new Response(JSON.stringify({
    choices: [{ message: { role: 'assistant', content }, finish_reason: data.stop_reason === 'max_tokens' ? 'length' : 'stop' }],
    usage: { prompt_tokens: usage.input_tokens || 0, completion_tokens: usage.output_tokens || 0, total_tokens: (usage.input_tokens || 0) + (usage.output_tokens || 0) },
    model,
  }), { status: 200, headers });
}

export function GET() {
  return json(405, { error: { message: 'Use POST.' } });
}
