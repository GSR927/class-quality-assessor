// Browser client for the serverless proxy, with per-model pacing for Groq's free-tier limits
// (8K tokens/minute per chat model, 20 requests/minute for Whisper).

import { PROVIDERS, modelParams } from '../core/providers.js';

const ASR_MODEL = 'whisper-large-v3';
let serverDefaultProvider = 'groq';
export function setServerDefaultProvider(p) { if (PROVIDERS[p]) serverDefaultProvider = p; }

const ls = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };

/** Provider, key and models chosen in Settings (falls back to the server's default provider). */
export function settings() {
  const provider = PROVIDERS[ls('cqa-provider')] ? ls('cqa-provider') : serverDefaultProvider;
  const cfg = PROVIDERS[provider];
  const judge = ls(`cqa-model-judge-${provider}`) || cfg.judge;
  const notesOverride = ls(`cqa-model-notes-${provider}`);
  return {
    provider,
    cfg,
    key: ls(`cqa-key-${provider}`),
    groqKey: provider === 'groq' ? ls('cqa-key-groq') : ls('cqa-key-groq-asr') || ls('cqa-key-groq'),
    judge,
    judgeFallback: ls(`cqa-model-judge-${provider}`) ? [] : cfg.judgeFallback,
    notes: notesOverride ? [notesOverride] : cfg.notes,
  };
}

/** Models for this run: notes (cheaper) and judge (stronger), with fallbacks. */
export function models() {
  const s = settings();
  return { provider: s.provider, judge: s.judge, judgeFallback: s.judgeFallback, notes: s.notes };
}

export class DailyLimitError extends Error {}
export class AccessError extends Error {}

function accessHeaders() {
  const st = settings();
  const code = ls('cqa-access-code');
  return {
    ...(code ? { 'x-access-code': code } : {}),
    ...(st.key ? { 'x-ai-key': st.key } : {}),
    ...(st.groqKey ? { 'x-groq-key': st.groqKey } : {}),
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class TokenGate {
  constructor(limit) { this.limit = limit; this.log = []; this.queue = Promise.resolve(); }
  used(now) {
    this.log = this.log.filter((e) => now - e.t < 60000);
    return this.log.reduce((a, e) => a + e.tokens, 0);
  }
  /** Reserve `tokens`; resolves when the rolling minute has room. Returns an entry to correct later. */
  reserve(tokens, onWait) {
    const run = async () => {
      for (;;) {
        const now = Date.now();
        if (this.used(now) + tokens <= this.limit || this.log.length === 0) {
          const entry = { t: now, tokens };
          this.log.push(entry);
          return entry;
        }
        const oldest = this.log[0];
        const wait = Math.max(500, 60000 - (now - oldest.t) + 250);
        onWait?.(Math.ceil(wait / 1000));
        await sleep(Math.min(wait, 5000));
      }
    };
    const p = this.queue.then(run);
    this.queue = p.catch(() => {});
    return p;
  }
}
const gates = new Map();
const gate = (model, tpm) => {
  if (!gates.has(model)) gates.set(model, new TokenGate(tpm > 0 ? tpm : 1e12));
  return gates.get(model);
};
const disabledModels = new Set();
export const isModelDisabled = (m) => disabledModels.has(m);

export function extractJSON(text) {
  if (!text) throw new Error('Empty model reply');
  const cleaned = text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  try { return JSON.parse(cleaned); } catch { /* fall through */ }
  const fence = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) { try { return JSON.parse(fence[1]); } catch { /* fall through */ } }
  const s = cleaned.indexOf('{'), e = cleaned.lastIndexOf('}');
  if (s >= 0 && e > s) return JSON.parse(cleaned.slice(s, e + 1));
  throw new Error('Model reply was not JSON');
}

/**
 * Chat completion that must return JSON.
 * @param {{model:string, system:string, user:string, maxTokens?:number, temperature?:number, effort?:string, onStatus?:Function, signal?:AbortSignal}} o
 */
export async function chatJSON(o) {
  const st = settings();
  const provider = o.provider || st.provider;
  const tpm = PROVIDERS[provider].tpm;
  const promptEst = Math.ceil((o.system.length + o.user.length) / 3.3);
  // Groq counts prompt + max_completion_tokens against the per-minute limit, so keep the sum under it.
  // Paid providers get room for their reasoning tokens.
  let maxTokens = tpm > 0 ? Math.max(900, Math.min(o.maxTokens || 1500, tpm + 400 - promptEst)) : Math.max(o.maxTokens || 1500, 6000);
  const est = promptEst + maxTokens;
  let extras = modelParams(provider, o.model, o.effort);
  let jsonMode = true;
  for (let attempt = 0; attempt < 6; attempt++) {
    const entry = await gate(o.model, tpm).reserve(est, (s) => o.onStatus?.(`Pacing for the free-tier limit: ${s}s`));
    const body = {
      provider,
      model: o.model,
      messages: [{ role: 'system', content: o.system }, { role: 'user', content: o.user }],
      temperature: o.temperature ?? 0.2,
      max_completion_tokens: maxTokens,
      ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
      ...extras,
    };
    let res;
    try {
      res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...accessHeaders() },
        body: JSON.stringify(body),
        signal: o.signal,
      });
    } catch (e) {
      if (o.signal?.aborted) throw e;
      o.onStatus?.('Network error, retrying');
      await sleep(3000 * (attempt + 1));
      continue;
    }
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* non-JSON error page */ }
    if (res.ok) {
      const usage = data?.usage?.total_tokens;
      if (usage) entry.tokens = usage;
      const content = data?.choices?.[0]?.message?.content || '';
      try {
        return { json: extractJSON(content), usage: data?.usage, model: o.model };
      } catch (e) {
        if (attempt >= 2) throw e;
        o.onStatus?.('Reply was not valid JSON, retrying');
        if (data?.choices?.[0]?.finish_reason === 'length') maxTokens = Math.min(4096, Math.round(maxTokens * 1.3));
        extras = modelParams(provider, o.model, 'low');
        continue;
      }
    }
    const msg = data?.error?.message || text.slice(0, 200);
    if (res.status === 401) throw new AccessError(msg);
    if (/insufficient_quota|exceeded your current quota|credit balance|billing/i.test(msg)) throw new Error(`The ${PROVIDERS[provider].label} account has no credit or quota left: ${msg}`);
    if (res.status === 429) {
      const ra = Number(res.headers.get('retry-after')) || 20;
      if (ra > 240 || /per day|TPD|RPD/i.test(msg)) {
        disabledModels.add(o.model);
        throw new DailyLimitError(`Daily free limit reached for ${o.model}`);
      }
      entry.tokens = tpm > 0 ? tpm : 0; // treat the minute as full
      o.onStatus?.(`Rate limited, waiting ${ra}s`);
      await sleep(ra * 1000 + 500);
      continue;
    }
    if (res.status === 400 && /reasoning|include_reasoning/i.test(msg) && Object.keys(extras).length) {
      extras = {};
      continue;
    }
    if (res.status === 400 && /response_format|json_validate|json mode|Failed to generate JSON/i.test(msg)) {
      if (/json_validate|Failed to generate JSON/i.test(msg) && attempt < 2) continue;
      jsonMode = false;
      continue;
    }
    if (res.status === 404 || (res.status === 400 && /model/i.test(msg) && /not|decommission|exist/i.test(msg))) {
      disabledModels.add(o.model);
      throw new Error(`Model unavailable: ${o.model} (${msg})`);
    }
    if (res.status >= 500 || res.status === 413) {
      o.onStatus?.(`Server error ${res.status}, retrying`);
      await sleep(4000 * (attempt + 1));
      continue;
    }
    throw new Error(`AI request failed (${res.status}): ${msg}`);
  }
  throw new Error('AI request failed after retries');
}

/** Transcribe one audio chunk with Groq Whisper. */
export async function transcribeChunk(blob, { task = 'transcribe', language, name = 'chunk.ogg', onStatus, signal } = {}) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const form = new FormData();
    form.append('file', blob, name);
    form.append('task', task);
    form.append('model', ASR_MODEL);
    if (language) form.append('language', language);
    let res;
    try {
      res = await fetch('/api/transcribe', { method: 'POST', body: form, headers: accessHeaders(), signal });
    } catch (e) {
      if (signal?.aborted) throw e;
      await sleep(3000 * (attempt + 1));
      continue;
    }
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* ignore */ }
    if (res.ok && data) return data;
    const msg = data?.error?.message || text.slice(0, 200);
    if (res.status === 401) throw new AccessError(msg);
    if (res.status === 429) {
      const ra = Number(res.headers.get('retry-after')) || 30;
      if (ra > 600) throw new DailyLimitError('Daily free transcription limit reached');
      onStatus?.(`Transcription rate limit, waiting ${ra}s`);
      await sleep(ra * 1000 + 500);
      continue;
    }
    if (res.status >= 500) { await sleep(4000 * (attempt + 1)); continue; }
    throw new Error(`Transcription failed (${res.status}): ${msg}`);
  }
  throw new Error('Transcription failed after retries');
}

export async function health() {
  try {
    const r = await fetch('/api/health', { headers: accessHeaders() });
    return await r.json();
  } catch {
    return { ok: false };
  }
}
