#!/usr/bin/env node
// Evaluation runner: drives the real app in headless Chrome over a folder of graded recordings
// and compares the app's grades with the examiner's labels.
//
//   npm run eval -- --dir "/path/to/recordings"            (uses eval/labels.local.json)
//   npm run eval -- --dir ... --only B491,B472 --runs 1
//   npm run eval -- --dir ... --asr          (ignore .vtt files; test the app's own transcription)
//   npm run eval -- --dir ... --repeat 3     (consistency: each recording graded 3 times)
//   npm run eval -- --dir ... --no-loo       (keep each recording's own calibration example in the prompt)
//   npm run eval -- --dir ... --url https://your-app.vercel.app
//
// Results: eval/results/<timestamp>/summary.md (+ one JSON report per recording).
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return def;
  const v = args[i + 1];
  return v && !v.startsWith('--') ? v : true;
};
const dir = opt('dir') || (opt('rejudge') ? '.' : null);
if (!dir || !existsSync(dir)) {
  console.error('Usage: npm run eval -- --dir <folder with recordings and .vtt files> [--only B491,B472] [--runs 1|3] [--asr] [--repeat N] [--no-loo] [--url URL]');
  process.exit(1);
}
const labelsPath = opt('labels', existsSync(join(root, 'eval/labels.local.json')) ? join(root, 'eval/labels.local.json') : join(root, 'eval/labels.example.json'));
const labels = JSON.parse(readFileSync(labelsPath, 'utf8'));
const only = opt('only') ? String(opt('only')).split(',').map((s) => s.trim().toUpperCase()) : null;
const runs = Number(opt('runs', 3));
const repeat = Number(opt('repeat', 1));
const useAsr = Boolean(opt('asr', false));
// Leave-one-out is the default: a recording is never graded with its own calibration example in the prompt.
const loo = !opt('no-loo', false);
const timeoutMin = Number(opt('timeout', 30));
// --rejudge <results folder>: re-run only the judge step on saved notes (no video, no transcript reading).
const rejudgeDir = opt('rejudge');
let judgeModel = opt('model');
const LEVELS = ['Weak', 'Average', 'Good', 'Excellent'];

// ---------- match recordings to labels and transcripts ----------
const files = readdirSync(dir);
const videos = files.filter((f) => /\.(mp4|mkv|webm|mov)$/i.test(f));
const vtts = files.filter((f) => /\.vtt$/i.test(f));
const cases = [];
// Spaces, underscores and hyphens are treated alike, so "B491_Beginner" matches "B491 Beginner Part - …".
// Letter case is kept: it tells the two B435 recordings apart.
const flat = (s) => String(s).replace(/[\s_-]+/g, ' ').trim();
const matches = (file, pattern) => flat(file).includes(flat(pattern));
for (const lab of labels.recordings) {
  if (only && !only.some((o) => lab.id.toUpperCase().startsWith(o))) continue;
  if (rejudgeDir) { cases.push({ ...lab }); continue; }
  const video = videos.find((v) => matches(v, lab.video_match));
  if (!video) { console.warn(`[skip] no video matching "${lab.video_match}" for ${lab.id}`); continue; }
  const vtt = useAsr ? null : vtts.find((v) => matches(v, lab.vtt_match)) || null;
  if (!useAsr && !vtt) console.warn(`[note] no transcript matching "${lab.vtt_match}" for ${lab.id}; the app will transcribe`);
  cases.push({ ...lab, video: join(dir, video), vtt: vtt ? join(dir, vtt) : null });
}
if (!cases.length) { console.error('No recordings matched the labels file.'); process.exit(1); }

// ---------- server ----------
let server = null;
let url = opt('url');
async function waitHealth(u, ms = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { const r = await fetch(`${u}/api/health`); if (r.ok) return r.json(); } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Server at ${u} did not respond`);
}
if (!url) {
  console.log('Building the app…');
  await new Promise((res, rej) => spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'warn'], { cwd: root, stdio: 'inherit' }).on('exit', (c) => (c ? rej(new Error('build failed')) : res())));
  const port = 8790 + Math.floor(Math.random() * 100);
  server = spawn(process.execPath, [join(root, 'server/local.js')], { cwd: root, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit'] });
  url = `http://localhost:${port}`;
}
const h = await waitHealth(url);
if (!h.mock && !(h.serverKeys && h.serverKeys[opt('provider') || h.defaultProvider])) {
  console.error('The server has no API key for the chosen provider. Put it in the .env file in the project folder (see README).');
  server?.kill();
  process.exit(1);
}

// ---------- smoke test: each model answers a tiny JSON request ----------
const { PROVIDERS, modelParams } = await import('../src/core/providers.js');
const provider = PROVIDERS[opt('provider')] ? opt('provider') : h.defaultProvider || 'groq';
const pcfg = PROVIDERS[provider];
console.log(`AI provider: ${pcfg.label}`);
if (!h.mock) {
  for (const model of [...new Set([pcfg.judge, ...pcfg.notes])]) {
    const body = { provider, model, messages: [{ role: 'system', content: 'Reply with JSON only.' }, { role: 'user', content: 'Return {"ok": true}' }], max_completion_tokens: provider === 'groq' ? 300 : 2000, response_format: { type: 'json_object' }, ...modelParams(provider, model, 'low') };
    try {
      const r = await fetch(`${url}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const t = await r.text();
      console.log(`smoke ${model}: ${r.status} ${r.ok ? (JSON.parse(t).choices?.[0]?.message?.content || '').slice(0, 40) : t.slice(0, 200)}`);
    } catch (e) {
      console.log(`smoke ${model}: ${e.message}`);
    }
  }
}

// ---------- browser ----------
const results = [];
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const outDir = join(root, 'eval/results', stamp + (rejudgeDir ? '-rejudge' : '') + (useAsr ? '-asr' : '') + (loo ? '' : '-no-loo'));
mkdirSync(outDir, { recursive: true });

function checkRemark(rem, rep) {
  const d = rep.dims.find((x) => x.key === rem.dim);
  if (!d) return false;
  if (rem.op === '<=') return d.score <= rem.value;
  if (rem.op === '>=') return d.score >= rem.value;
  return false;
}
function addRow(c, rep, seconds) {
  const remarks = (c.remarks || []).map((rem) => ({ ...rem, hit: checkRemark(rem, rep) }));
  const row = {
    case: c, rep, seconds,
    level: rep.grade.level, score: rep.grade.score, quality: rep.grade.qualityIssues,
    dist: c.expected ? Math.abs(LEVELS.indexOf(rep.grade.level) - LEVELS.indexOf(c.expected)) : null,
    remarks,
  };
  results.push(row);
  console.log(`   → ${row.level} ${row.score}${row.quality ? ' + Quality issues' : ''} [${rep.dims.map((d) => d.key + d.score).join(' ')}] conf ${rep.grade.confidence}, ${Math.round(seconds)}s` + (c.expected ? (row.dist === 0 ? '  ✓ exact' : `  ✗ expected ${c.expected}`) : ''));
}

if (rejudgeDir) {
  judgeModel = judgeModel || pcfg.judge;
  const { judgeSystem, judgeUser } = await import('../src/core/prompts.js');
  const { normalizeJudge } = await import('../src/pipeline.js');
  const { extractJSON } = await import('../src/ai/client.js');
  const { combineRuns, DIMENSIONS } = await import('../src/core/scoring.js');
  const src = existsSync(rejudgeDir) ? rejudgeDir : join(root, 'eval/results', rejudgeDir);
  for (const c of cases) {
    const f = join(src, `${c.id}.json`);
    if (!existsSync(f)) { console.warn(`[skip] ${c.id}: no saved report in ${src}`); continue; }
    const saved = JSON.parse(readFileSync(f, 'utf8'));
    if (!saved.debug) { console.warn(`[skip] ${c.id}: saved report has no judge data (made before rejudge support)`); continue; }
    console.log(`\n▶ ${c.id} (${c.expected}${c.quality ? ' + quality issues' : ''}) rejudge with ${judgeModel}`);
    const { ctx, proposals, duration } = saved.debug;
    const { playShare, parseActivityText } = await import('../src/core/checklist.js');
    const tref = (re) => { const m = String(ctx.signalsText || '').match(re); return m ? m[1].split(':').map(Number).reduce((a, b) => a * 60 + b, 0) : null; };
    const cStart = saved.debug.classStart ?? tref(/Class starts[^:]*:\s*(\d+:\d+(?::\d+)?)/) ?? 0;
    const cEnd = saved.debug.lastSpeech ?? tref(/last speech\s*(\d+:\d+(?::\d+)?)/) ?? duration;
    const share = saved.debug.playShare ?? playShare(parseActivityText(ctx.activity), cStart, cEnd);
    const system = judgeSystem(loo ? c.example_id : undefined);
    const user = judgeUser({ ...ctx, proposals });
    const t0 = Date.now();
    const runsOut = [];
    for (let k = 0; k < runs; k++) {
      if (k === 2 && runsOut[0].grade.level === runsOut[1].grade.level) break;
      let parsed = null;
      for (let attempt = 0; attempt < 8 && !parsed; attempt++) {
        const body = { provider, model: judgeModel, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: [0.2, 0.6, 0.4][k], max_completion_tokens: provider === 'groq' ? 3000 : 8000, response_format: { type: 'json_object' }, ...modelParams(provider, judgeModel, 'low') };
        const r = await fetch(`${url}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
        const t = await r.text();
        if (r.status === 429) { const ra = Number(r.headers.get('retry-after')) || 20; if (ra > 300) { console.log('   daily limit reached for ' + judgeModel); break; } process.stdout.write(`   rate limited, waiting ${ra}s\n`); await new Promise((x) => setTimeout(x, ra * 1000 + 500)); continue; }
        if (!r.ok) { console.log(`   error ${r.status}: ${t.slice(0, 160)}`); await new Promise((x) => setTimeout(x, 5000)); continue; }
        try { parsed = normalizeJudge(extractJSON(JSON.parse(t).choices[0].message.content), proposals, duration, /1-on-1/.test(ctx.profile) ? '1-on-1' : 'group', share); } catch (e) { console.log('   bad JSON, retrying'); }
      }
      if (!parsed) break;
      parsed.grade = combineRuns([parsed]);
      runsOut.push(parsed);
    }
    if (!runsOut.length) { results.push({ case: c, error: 'no judge result' }); continue; }
    const final = combineRuns(runsOut);
    const rep = { grade: final, dims: DIMENSIONS.map((d) => ({ key: d.key, score: final.scores[d.key], reason: runsOut[0].dims[d.key].reason })) };
    writeFileSync(join(outDir, `${c.id}.json`), JSON.stringify({ ...saved, grade: final, dims: rep.dims, rejudged: { model: judgeModel, runs: runsOut.length, playShare: share, raw: runsOut.map((r) => ({ scores: r.scores, checks: r.checks, classType: r.classType })) } }, null, 2));
    addRow(c, rep, (Date.now() - t0) / 1000);
  }
  server?.kill();
} else {
const { chromium } = await import('playwright-core');
let browser = null;
for (const channel of ['chrome', 'msedge', 'chrome-beta']) {
  try { browser = await chromium.launch({ channel, headless: true }); console.log(`Using ${channel}`); break; } catch { /* try next */ }
}
if (!browser) {
  console.error('Google Chrome (or Microsoft Edge) is needed for the evaluation: install Chrome and run again.');
  server?.kill();
  process.exit(1);
}


async function assess(c) {
  const ctx = await browser.newContext();
  await ctx.addInitScript((p) => { try { localStorage.setItem('cqa-provider', p); } catch { /* ignore */ } }, provider);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`   [page error] ${e.message}`));
  const q = new URLSearchParams({ fresh: '1' });
  if (loo && c.example_id) q.set('loo', c.example_id);
  await page.goto(`${url}/?${q}`);
  await page.locator('.drop input[type=file]').setInputFiles(c.video);
  if (c.vtt) await page.locator('.filepick input[type=file]').setInputFiles(c.vtt);
  await page.evaluate((r) => { const s = document.querySelector('#runs-select'); s.value = String(r); s.dispatchEvent(new Event('change')); }, runs);
  await page.getByRole('button', { name: 'Assess class' }).click();
  const t0 = Date.now();
  let lastStatus = '';
  for (;;) {
    const res = await page.evaluate(() => ({ report: window.__lastReport || null, error: window.__lastError || null }));
    if (res.report || res.error) { await ctx.close(); return { ...res, seconds: (Date.now() - t0) / 1000 }; }
    if (Date.now() - t0 > timeoutMin * 60000) { await ctx.close(); return { error: 'timeout', seconds: (Date.now() - t0) / 1000 }; }
    const status = await page.evaluate(() => [...document.querySelectorAll('.stage.running')].map((s) => s.querySelector('.lbl').textContent + ' ' + (s.querySelector('.detail').textContent || '')).join(' | '));
    if (status && status !== lastStatus) { process.stdout.write(`   ${Math.round((Date.now() - t0) / 1000)}s ${status.slice(0, 110)}\n`); lastStatus = status; }
    await new Promise((r) => setTimeout(r, 4000));
  }
}

for (const c of cases) {
  for (let r = 0; r < repeat; r++) {
    console.log(`\n▶ ${c.id} (${c.expected}${c.quality ? ' + quality issues' : ''})${repeat > 1 ? ` run ${r + 1}/${repeat}` : ''}: ${basename(c.video)}${c.vtt ? ' + transcript' : ' (own transcription)'}`);
    const out = await assess(c);
    if (out.error) {
      console.log(`   ✗ ${out.error}`);
      results.push({ case: c, error: out.error });
      continue;
    }
    const rep = out.report;
    writeFileSync(join(outDir, `${c.id}${repeat > 1 ? `-r${r + 1}` : ''}.json`), JSON.stringify({ ...rep, strip: undefined }, null, 2));
    addRow(c, rep, out.seconds);
  }
}
await browser.close();
server?.kill();

}

// ---------- summary ----------
const graded = results.filter((r) => !r.error && r.case.expected);
const exact = graded.filter((r) => r.dist === 0).length;
const within1 = graded.filter((r) => r.dist <= 1).length;
const qiCases = results.filter((r) => !r.error && r.case.quality);
const qiHit = qiCases.filter((r) => r.quality).length;
const falseFlags = results.filter((r) => !r.error && r.case.expected && ['Excellent', 'Good'].includes(r.case.expected) && !r.case.quality && r.quality).length;
const allRemarks = results.filter((r) => !r.error).flatMap((r) => r.remarks);
const remarkHits = allRemarks.filter((x) => x.hit).length;
const byId = {};
for (const r of graded) (byId[r.case.id] ||= []).push(r);
const consistent = Object.values(byId).filter((rs) => rs.length > 1 && rs.every((x) => x.level === rs[0].level)).length;
const multi = Object.values(byId).filter((rs) => rs.length > 1).length;
// Rank by grade level first (gates can override the score), then by score.
const ranked = [...graded].sort((a, b) => LEVELS.indexOf(b.level) - LEVELS.indexOf(a.level) || b.score - a.score);
let swaps = 0;
for (let i = 0; i < ranked.length; i++) for (let j = i + 1; j < ranked.length; j++) {
  if (LEVELS.indexOf(ranked[i].case.expected) < LEVELS.indexOf(ranked[j].case.expected)) swaps++;
}

const md = [];
md.push(`# Evaluation ${stamp}`);
md.push(`Provider: ${pcfg.label}`);
md.push(`Mode: ${rejudgeDir ? `judge re-run only (${judgeModel}) on ${rejudgeDir}; ` : ''}${useAsr ? "app's own transcription (no .vtt)" : 'with Zoom transcripts'}${loo ? ', leave-one-out (own calibration example hidden)' : ', own calibration example visible'}; judge runs: ${runs}; repeats: ${repeat}`);
md.push('');
md.push('| Recording | Examiner | App | Score | Quality flag (expected) | A B C D E F G | Confidence | Remarks caught | Time |');
md.push('|---|---|---|---|---|---|---|---|---|');
for (const r of results) {
  if (r.error) { md.push(`| ${r.case.id} | ${r.case.expected || '—'} | error: ${r.error} | | | | | | |`); continue; }
  const rc = r.remarks.length ? `${r.remarks.filter((x) => x.hit).length}/${r.remarks.length}` : '—';
  md.push(`| ${r.case.id} | ${r.case.expected || '—'}${r.case.quality ? ' + QI' : ''} | ${r.level}${r.dist === 0 ? ' ✓' : r.dist != null ? ' ✗' : ''} | ${r.score} | ${r.quality ? 'yes' : 'no'} (${r.case.quality ? 'yes' : 'no'}) | ${r.rep.dims.map((d) => d.score).join(' ')} | ${r.rep.grade.confidence} | ${rc} | ${Math.round(r.seconds / 60)}m${Math.round(r.seconds % 60)}s |`);
}
md.push('');
md.push(`- Grade accuracy: ${exact}/${graded.length} exact, ${within1}/${graded.length} within one level (target ≥ 6/8 exact, all within one)`);
md.push(`- Ranking: ${swaps} out-of-order pair(s) (target ≤ 1)`);
md.push(`- Quality-issue recordings flagged: ${qiHit}/${qiCases.length}; false flags on Excellent/Good: ${falseFlags}`);
md.push(`- Examiner remarks reflected in the rubric scores: ${remarkHits}/${allRemarks.length} (${allRemarks.length ? Math.round((100 * remarkHits) / allRemarks.length) : 0}%) (target ≥ 80%)`);
if (multi) md.push(`- Consistency: ${consistent}/${multi} recordings got the same grade on every repeat`);
const missed = results.filter((r) => !r.error).flatMap((r) => r.remarks.filter((x) => !x.hit).map((x) => `${r.case.id}: "${x.text}" (${x.dim} ${x.op} ${x.value}, got ${r.rep.dims.find((d) => d.key === x.dim)?.score})`));
if (missed.length) { md.push('', '<details><summary>Missed remarks</summary>', '', ...missed.map((m) => `- ${m}`), '', '</details>'); }
md.push('', '<details><summary>Per-dimension reasons (first sentence)</summary>', '');
for (const r of results.filter((x) => !x.error)) md.push(`- **${r.case.id}**: ${r.rep.dims.map((d) => `${d.key}${d.score} ${String(d.reason).split('. ')[0].slice(0, 90)}`).join(' / ')}`);
md.push('', '</details>');
const summary = md.join('\n');
writeFileSync(join(outDir, 'summary.md'), summary);
console.log('\n' + summary);
console.log(`\nSaved to ${outDir}`);
