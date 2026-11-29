// Shared helpers for the serverless proxy. Keys stay on the server or come from the tester's own
// browser for each request; nothing is stored.
import { PROVIDERS } from '../src/core/providers.js';

export const GROQ_BASE = 'https://api.groq.com/openai/v1';

export const GROQ_CHAT_MODELS = new Set(['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b']);
export const AUDIO_MODELS = new Set(['whisper-large-v3', 'whisper-large-v3-turbo']);

const PASS_HEADERS = [
  'retry-after',
  'x-ratelimit-limit-requests',
  'x-ratelimit-limit-tokens',
  'x-ratelimit-remaining-requests',
  'x-ratelimit-remaining-tokens',
  'x-ratelimit-reset-requests',
  'x-ratelimit-reset-tokens',
];

export function json(status, body, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra },
  });
}

/** Provider used when the page does not choose one (AI_PROVIDER, else the first with a server key, else Groq). */
export function defaultProvider() {
  const p = process.env.AI_PROVIDER;
  if (p && PROVIDERS[p]) return p;
  return Object.keys(PROVIDERS).find((id) => process.env[PROVIDERS[id].env]) || 'groq';
}

const looksLikeKey = (k) => typeof k === 'string' && k.length >= 16 && k.length <= 400 && /^[\w.\-:]+$/.test(k);

/** The tester's own key for the chosen provider (header x-ai-key) takes priority over the host's key. */
export function providerKey(request, provider) {
  const own = request?.headers?.get?.('x-ai-key') || '';
  if (looksLikeKey(own)) return own;
  return process.env[PROVIDERS[provider]?.env] || '';
}

/** Key for Groq Whisper transcription: x-groq-key header, else the host's GROQ_API_KEY. */
export function groqKey(request) {
  const own = request?.headers?.get?.('x-groq-key') || '';
  if (looksLikeKey(own)) return own;
  return process.env.GROQ_API_KEY || '';
}

/** Optional shared access code (ACCESS_CODE) so strangers cannot use the host's keys. */
export function checkAccess(request) {
  const code = process.env.ACCESS_CODE;
  if (!code) return null;
  if (looksLikeKey(request.headers.get('x-ai-key') || '') || looksLikeKey(request.headers.get('x-groq-key') || '')) return null;
  if (request.headers.get('x-access-code') === code) return null;
  return json(401, { error: { message: 'Access code required or incorrect.', code: 'access_code' } });
}

export async function forward(upstream) {
  const headers = { 'cache-control': 'no-store', 'content-type': upstream.headers.get('content-type') || 'application/json' };
  for (const h of PASS_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) headers[h] = v;
  }
  const body = await upstream.text();
  return new Response(body, { status: upstream.status, headers });
}
