// Offline stand-in for Groq, used only when MOCK_AI=1 (UI development and pipeline tests without a key).
// It is deliberately simple and deterministic; it does not try to grade well.

const ok = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

function chatReply(content, tokens = 900) {
  return ok({
    choices: [{ message: { role: 'assistant', content: JSON.stringify(content) }, finish_reason: 'stop' }],
    usage: { prompt_tokens: tokens, completion_tokens: 400, total_tokens: tokens + 400 },
  });
}

const RE = {
  greet: /\b(hello|hi|good (morning|evening|afternoon)|how are you)\b/i,
  hw: /\b(home ?work|hw)\b/i,
  tech: /can you hear|audible|not clear|louder/i,
  praise: /\b(very good|excellent|well done|great|super)\b/i,
};

function notesFromTranscript(text) {
  const lines = text.split('\n').filter((l) => /^\[\d/.test(l));
  const moments = [];
  const segments = [];
  const names = new Set();
  for (const l of lines) {
    const m = l.match(/^\[(\d+:\d+(?::\d+)?)\]\s*([^:]+):\s*(.*)$/);
    if (!m) continue;
    const [, t, who, body] = m;
    if (who !== 'T' && who !== 'VIDEO') names.add(who);
    const q = body.split(/\s+/).slice(0, 12).join(' ');
    if (who === 'T' && RE.greet.test(body) && moments.length < 14) moments.push({ t, dim: 'A', valence: '+', quote: q, why: 'greets the class' });
    else if (who === 'T' && RE.hw.test(body) && moments.length < 14) moments.push({ t, dim: 'E', valence: '+', quote: q, why: 'homework mentioned' });
    else if (RE.tech.test(body) && moments.length < 14) moments.push({ t, dim: 'G', valence: '-', quote: q, why: 'audio problem' });
    else if (who === 'T' && RE.praise.test(body) && moments.length < 14) moments.push({ t, dim: 'C', valence: '+', quote: q, why: 'praise' });
  }
  if (lines.length) {
    const first = lines[0].match(/^\[([^\]]+)\]/)[1];
    const last = lines[lines.length - 1].match(/^\[([^\]]+)\]/)[1];
    segments.push({ start: first, end: last, activity: 'instruction', note: 'mock segment' });
  }
  return { segments, moments, children_named: [...names].slice(0, 10), topic: 'mock topic', homework: null, new_joiner: null, tone: 'Mock tone note.' };
}

function judgeFromContext(text) {
  const has = (re) => re.test(text);
  const greet = !has(/Greeting phrases in opening 10 min: none/);
  const yes = (v, t = '00:30', e = 'mock evidence') => ({ v, t: v ? t : null, e });
  return {
    class_type: 'group',
    checks: {
      a_greet: yes(greet), a_names: yes(greet, '01:00'), a_personal: yes(!has(/rapport questions in opening 10 min: none/)), a_recall_or_topic: yes(true, '05:00'),
      a_straight_to_work: yes(false), a_new_joiner_present: yes(false), a_new_joiner_intro: yes(false),
      b_names: yes(true, '06:00'), b_everyone: yes(true, '08:00'), b_manage: yes(false), b_left_out: yes(false),
      c_personal_warmth: yes(false), c_specific_praise: yes(true, '09:00'), c_lively: yes(false), c_flat: yes(true, '10:00'), c_harsh: yes(false),
      d_new_concept: yes(true, '12:00'), d_examples: yes(true, '13:00'), d_guided: yes(true, '15:00'), d_mostly_play: yes(false),
    },
    adjust: { E: { by: 0, why: '' }, F: { by: 0, why: '' }, G: { by: 0, why: '' } },
    reasons: { A: 'Mock reason.', B: 'Mock reason.', C: 'Mock reason.', D: 'Mock reason.', E: 'Mock: kept the measured proposal.', F: 'Mock: kept the measured proposal.', G: 'Mock: kept the measured proposal.' },
    feedback: 'mock feedback, kept background, should give HWs',
    strengths: ['Mock strength'],
    improvements: ['Mock improvement'],
  };
}

export async function mockResponse(pathname, request) {
  await new Promise((r) => setTimeout(r, 300));
  if (pathname === '/api/chat') {
    const body = await request.json();
    const sys = body.messages?.[0]?.content || '';
    const user = body.messages?.[1]?.content || '';
    console.log(`[mock] ${/extract timestamped/.test(sys) ? 'notes' : 'judge'} prompt chars=${sys.length + user.length} (~${Math.round((sys.length + user.length) / 3.8)} tokens) max=${body.max_completion_tokens}`);
    if (/extract timestamped evidence/.test(sys)) return chatReply(notesFromTranscript(user));
    return chatReply(judgeFromContext(user));
  }
  if (pathname === '/api/transcribe') {
    const form = await request.formData();
    const file = form.get('file');
    const secs = Math.max(30, Math.round((file?.size || 0) / 3000));
    const segments = [];
    for (let t = 2; t < secs; t += 20) segments.push({ start: t, end: t + 6, text: t < 60 ? 'Hello everyone, good evening, how are you?' : 'Okay, next puzzle. Very good.', no_speech_prob: 0.01, avg_logprob: -0.2 });
    return ok({ language: 'english', duration: secs, text: 'mock', segments });
  }
  return ok({ ok: true });
}
