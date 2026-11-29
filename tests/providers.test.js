import { test } from 'node:test';
import assert from 'node:assert/strict';

async function call(provider, upstreamReply, extraBody = {}) {
  const seen = {};
  globalThis.fetch = async (url, init) => {
    seen.url = url; seen.headers = init.headers; seen.body = JSON.parse(init.body);
    return new Response(JSON.stringify(upstreamReply), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const { POST } = await import('../api/chat.js');
  const req = new Request('http://x/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-ai-key': 'test-key-1234567890abcdef' },
    body: JSON.stringify({ provider, messages: [{ role: 'system', content: 'SYS' }, { role: 'user', content: 'USER' }], temperature: 0.2, max_completion_tokens: 3000, response_format: { type: 'json_object' }, reasoning_effort: 'low', ...extraBody }),
  });
  const res = await POST(req);
  return { seen, res, data: await res.json() };
}

test('anthropic: system prompt moved out, reply translated to chat-completions shape', async () => {
  const { seen, data } = await call('anthropic', { content: [{ type: 'text', text: '{"ok":true}' }], usage: { input_tokens: 10, output_tokens: 5 }, stop_reason: 'end_turn' });
  assert.equal(seen.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(seen.headers['x-api-key'], 'test-key-1234567890abcdef');
  assert.equal(seen.body.system, 'SYS');
  assert.deepEqual(seen.body.messages, [{ role: 'user', content: 'USER' }]);
  assert.equal(seen.body.model, 'claude-sonnet-5-5');
  assert.equal(data.choices[0].message.content, '{"ok":true}');
  assert.equal(data.usage.total_tokens, 15);
});

test('openai: no temperature, reasoning effort kept, JSON mode kept', async () => {
  const { seen } = await call('openai', { choices: [{ message: { content: '{}' } }] });
  assert.equal(seen.url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(seen.body.temperature, undefined);
  assert.equal(seen.body.reasoning_effort, 'low');
  assert.deepEqual(seen.body.response_format, { type: 'json_object' });
  assert.equal(seen.headers.authorization, 'Bearer test-key-1234567890abcdef');
});

test('gemini: OpenAI-compatible endpoint with max_tokens', async () => {
  const { seen } = await call('gemini', { choices: [{ message: { content: '{}' } }] });
  assert.equal(seen.url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
  assert.equal(seen.body.max_tokens, 3000);
  assert.equal(seen.body.include_reasoning, undefined);
});

test('groq: model allow-list enforced', async () => {
  const { res } = await call('groq', {}, { model: 'not-a-groq-model' });
  assert.equal(res.status, 400);
});
