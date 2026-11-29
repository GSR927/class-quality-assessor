// AI providers the tester can choose. Shared by the page, the serverless proxy and the evaluation runner.
// Model names change often: each one can be overridden in the app's Settings.

export const PROVIDERS = {
  groq: {
    label: 'Groq (free tier)',
    judge: 'openai/gpt-oss-120b',
    judgeFallback: ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b'],
    notes: ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b'],
    tpm: 7400, // free tier: 8K tokens per minute per model
    maxOut: 4096,
    keyHint: 'gsk_…',
    keyUrl: 'https://console.groq.com/keys',
    env: 'GROQ_API_KEY',
  },
  anthropic: {
    label: 'Anthropic Claude',
    judge: 'claude-sonnet-5-5',
    judgeFallback: [],
    notes: ['claude-haiku-5-5'],
    tpm: 0,
    maxOut: 8000,
    keyHint: 'sk-ant-…',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    env: 'ANTHROPIC_API_KEY',
  },
  openai: {
    label: 'OpenAI',
    judge: 'gpt-6.2-sol',
    judgeFallback: [],
    notes: ['gpt-6-luna'],
    tpm: 0,
    maxOut: 12000,
    keyHint: 'sk-…',
    keyUrl: 'https://platform.openai.com/api-keys',
    env: 'OPENAI_API_KEY',
  },
  gemini: {
    label: 'Google Gemini',
    judge: 'gemini-3.8-flash',
    judgeFallback: [],
    notes: ['gemini-3.8-flash'],
    tpm: 0,
    maxOut: 12000,
    keyHint: 'AIza…',
    keyUrl: 'https://aistudio.google.com/apikey',
    env: 'GEMINI_API_KEY',
  },
};

export const PROVIDER_IDS = Object.keys(PROVIDERS);

/** Extra request fields per provider (reasoning effort etc.). */
export function modelParams(provider, model, effort = 'low') {
  if (provider === 'groq') {
    if (model.startsWith('openai/gpt-oss')) return { reasoning_effort: effort, include_reasoning: false };
    if (model.startsWith('qwen/')) return { reasoning_format: 'hidden' };
    return {};
  }
  if (provider === 'openai' || provider === 'gemini') return { reasoning_effort: effort };
  return {};
}

export const validModelName = (m) => typeof m === 'string' && /^[\w.:/@-]{2,100}$/.test(m);
