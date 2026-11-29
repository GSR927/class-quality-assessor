import './styles.css';
import { h, clear, fmtBytes } from './ui/dom.js';
import { radar, timeline } from './ui/charts.js';
import { saveReport, loadReport, listReports, deleteReport, reportId } from './ui/store.js';
import { DIMENSIONS } from './core/scoring.js';
import { fmtTime } from './core/vtt.js';
import { STAGES } from './core/stages.js';
import { health, settings, setServerDefaultProvider } from './ai/client.js';
import { PROVIDERS } from './core/providers.js';

const app = document.getElementById('app');
const state = { file: null, vtt: null, vttName: '', teacher: '', link: '', runs: 3, controller: null, report: null, videoUrl: null };
const params = new URLSearchParams(location.search);

// ---------------------------------------------------------------- shell
const statusEl = h('div', { class: 'status-pill' }, h('span', { class: 'dot' }), 'Checking AI service');
const topbar = h('header', { class: 'topbar' },
  h('button', { class: 'brand', onclick: () => showHome(), 'aria-label': 'Class Quality Assessor, home' },
    h('img', { class: 'brand-mark', src: '/favicon.svg', alt: '' }), 'Class Quality Assessor'),
  statusEl);
const main = h('main', { id: 'main' });
app.append(topbar, main);

let serverInfo = null;
function refreshStatus() {
  health().then((r) => {
    serverInfo = r;
    if (r.defaultProvider) setServerDefaultProvider(r.defaultProvider);
    const st = settings();
    clear(statusEl);
    const label = PROVIDERS[st.provider].label;
    if (r.ok && r.mock) statusEl.append(h('span', { class: 'dot ok' }), 'Offline demo mode');
    else if (r.ok && st.key) statusEl.append(h('span', { class: 'dot ok' }), `${label} · your key`);
    else if (r.ok && r.serverKeys?.[st.provider]) statusEl.append(h('span', { class: 'dot ok' }), `${label} · connected`);
    else if (r.ok) statusEl.append(h('span', { class: 'dot bad' }), `Add a ${label} key under Settings`);
    else statusEl.append(h('span', { class: 'dot bad' }), 'Server not reachable');
    state.accessRequired = r.accessCodeRequired;
  });
}
refreshStatus();

// Two runs that agree settle the grade; a third run is made only when they disagree.
function runSummary(levels) {
  if (levels.length < 2) return '1 judge run';
  if (new Set(levels).size > 1) return `${levels.length} judge runs: ${levels.join(', ')}`;
  return levels.length === 2 ? `2 judge runs, both ${levels[0]}` : `${levels.length} judge runs, all ${levels[0]}`;
}

// ---------------------------------------------------------------- home
async function showHome({ keep = false } = {}) {
  state.controller?.abort();
  // A new assessment starts empty; Cancel keeps the inputs so the run can be retried.
  if (!keep) Object.assign(state, { file: null, vtt: null, vttName: '', teacher: '', link: '' });
  window.scrollTo(0, 0);
  clear(main);
  const err = h('p', { class: 'form-error', role: 'alert' });
  const dropMeta = h('span', { class: 'meta' }, 'MP4 from Zoom works best. The file stays on this computer.');
  const dropTitle = h('strong', null, 'Drop the class recording here');
  const fileInput = h('input', { type: 'file', accept: 'video/*,.mp4,.mkv,.webm,.mov', 'aria-label': 'Choose class recording' });
  const drop = h('label', { class: 'drop' }, fileInput, h('div', { class: 'drop-inner' }, dropTitle, dropMeta));
  const setFile = (f) => {
    if (!f) return;
    state.file = f;
    dropTitle.textContent = f.name;
    dropMeta.textContent = `${fmtBytes(f.size)} · ready`;
    err.textContent = '';
  };
  if (state.file) setFile(state.file);
  fileInput.addEventListener('change', () => setFile(fileInput.files[0]));
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); setFile(e.dataTransfer.files[0]); });

  const link = h('input', { class: 'input', type: 'url', placeholder: 'https://… direct video link or Dropbox / Drive share link', value: state.link, oninput: (e) => { state.link = e.target.value.trim(); } });
  const vttName = h('span', { class: 'name' }, state.vttName || 'Choose .vtt file');
  const vttInput = h('input', { type: 'file', accept: '.vtt,.srt,text/vtt', 'aria-label': 'Choose Zoom transcript' });
  const vttClear = h('button', { class: 'clear-file', type: 'button', 'aria-label': 'Remove transcript', hidden: !state.vtt }, 'Remove');
  const showVtt = () => {
    vttName.textContent = state.vttName || 'Choose .vtt file';
    vttName.title = state.vttName;
    vttClear.hidden = !state.vtt;
    renderProviderFields();
  };
  vttInput.addEventListener('change', async () => {
    const f = vttInput.files[0];
    if (!f) return;
    state.vtt = await f.text();
    state.vttName = f.name;
    showVtt();
  });
  vttClear.addEventListener('click', () => {
    state.vtt = null; state.vttName = ''; vttInput.value = '';
    showVtt();
  });
  const teacher = h('input', { class: 'input', type: 'text', placeholder: 'e.g. as shown on the Zoom tile', value: state.teacher, oninput: (e) => { state.teacher = e.target.value.trim(); } });
  let code = '';
  try { code = localStorage.getItem('cqa-access-code') || ''; } catch { /* ignore */ }
  const access = h('input', { class: 'input', type: 'password', autocomplete: 'off', value: code, placeholder: 'Only if the host set one', oninput: (e) => { try { localStorage.setItem('cqa-access-code', e.target.value); } catch { /* ignore */ } } });
  const store = (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* ignore */ } };
  const read = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
  const providerFields = h('div', { class: 'inner', style: { marginTop: '0' } });
  const renderProviderFields = () => {
    const st = settings();
    const cfg = PROVIDERS[st.provider];
    const keyIn = h('input', { class: 'input', type: 'password', autocomplete: 'off', value: read(`cqa-key-${st.provider}`), placeholder: `${cfg.keyHint} (optional if the host set one)`,
      oninput: (e) => { store(`cqa-key-${st.provider}`, e.target.value.trim()); refreshStatus(); } });
    const judgeIn = h('input', { class: 'input', type: 'text', value: read(`cqa-model-judge-${st.provider}`), placeholder: cfg.judge, oninput: (e) => store(`cqa-model-judge-${st.provider}`, e.target.value.trim()) });
    const notesIn = h('input', { class: 'input', type: 'text', value: read(`cqa-model-notes-${st.provider}`), placeholder: cfg.notes[0], oninput: (e) => store(`cqa-model-notes-${st.provider}`, e.target.value.trim()) });
    const asrIn = h('input', { class: 'input', type: 'password', autocomplete: 'off', value: read('cqa-key-groq-asr'), placeholder: 'gsk_… (only needed without a .vtt)', oninput: (e) => store('cqa-key-groq-asr', e.target.value.trim()) });
    clear(providerFields).append(...[
      h('label', { class: 'field' }, h('span', null, `${cfg.label} API key`), keyIn,
        h('small', null, 'Kept only in this browser and sent only to this app’s server, which passes it to the provider. Get one at ', h('a', { href: cfg.keyUrl, target: '_blank', rel: 'noopener' }, new URL(cfg.keyUrl).host), '.')),
      h('div', { class: 'row2' },
        h('label', { class: 'field' }, h('span', null, 'Judge model'), judgeIn),
        h('label', { class: 'field' }, h('span', null, 'Notes model'), notesIn)),
      st.provider !== 'groq' && !state.vtt
        ? h('label', { class: 'field' }, h('span', null, 'Groq key for transcription'), asrIn, h('small', null, 'Speech-to-text uses Groq Whisper (free). Not needed when you upload the Zoom transcript.'))
        : null].filter(Boolean)); // native append would print "null" for an empty slot
  };
  const providerSel = h('select', { class: 'input', id: 'provider-select', onchange: (e) => { store('cqa-provider', e.target.value); renderProviderFields(); refreshStatus(); } },
    ...Object.entries(PROVIDERS).map(([id, p]) => h('option', { value: id, selected: settings().provider === id }, p.label)));
  renderProviderFields();
  const runs = h('select', { class: 'input', id: 'runs-select', onchange: (e) => { state.runs = Number(e.target.value); } },
    h('option', { value: '3', selected: state.runs === 3 }, 'Up to 3 runs (recommended)'),
    h('option', { value: '1', selected: state.runs === 1 }, '1 run (faster, uses less free quota)'));

  const go = h('button', { class: 'btn', type: 'submit' }, 'Assess class');
  const form = h('form', { class: 'panel form', onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = '';
    if (!state.file && state.link) {
      go.disabled = true;
      try {
        setFile(await fetchLink(state.link, (p) => { go.textContent = `Downloading ${Math.round(p * 100)}%`; }));
      } catch (ex) {
        err.textContent = ex.message;
        go.disabled = false; go.textContent = 'Assess class';
        return;
      }
    }
    if (!state.file) { err.textContent = 'Add a recording first: drop a file or paste a link.'; return; }
    startRun();
  } },
  h('div', { class: 'field' }, h('span', null, 'Recording'), drop),
  h('div', { class: 'or' }, 'or'),
  h('label', { class: 'field' }, h('span', null, 'Link to the recording'), link, h('small', null, 'The browser downloads it directly. Links that block cross-site downloads must be downloaded and dropped above.')),
  h('div', { class: 'row2' },
    h('div', { class: 'field' }, h('span', null, 'Zoom transcript (optional)'), h('div', { class: 'filepick-wrap' }, h('label', { class: 'filepick' }, vttInput, vttName), vttClear), h('small', null, 'Skips transcription and adds speaker names.')),
    h('label', { class: 'field' }, h('span', null, "Teacher's name (optional)"), teacher, h('small', null, 'Helps find the teacher’s video tile.'))),
  h('details', { class: 'more' }, h('summary', null, 'AI provider, keys and settings'),
    h('div', { class: 'inner' },
      h('label', { class: 'field' }, h('span', null, 'Judge runs'), runs, h('small', null, 'Agreement between runs sets the confidence.')),
      h('label', { class: 'field' }, h('span', null, 'AI provider'), providerSel, h('small', null, 'Groq is free. Claude, OpenAI and Gemini use your own paid or free-tier key and are usually more consistent judges.')),
      providerFields,
      h('label', { class: 'field' }, h('span', null, 'Access code'), access),
      h('p', { class: 'saved-note' }, 'Keys, the access code and model choices are remembered in this browser so you don’t retype them. ',
        h('button', { class: 'linkish', type: 'button', onclick: () => {
          try { Object.keys(localStorage).filter((k) => k.startsWith('cqa-')).forEach((k) => localStorage.removeItem(k)); } catch { /* ignore */ }
          refreshStatus(); showHome({ keep: true });
        } }, 'Forget saved settings')))),
  err,
  h('div', null, go));

  const dimsList = h('ul', { class: 'checklist' }, ...DIMENSIONS.map((d) => h('li', null, h('span', { class: 'k' }, d.key), h('span', null, d.name), h('span', { class: 'w' }, `${d.weight}%`))));
  main.append(h('section', { class: 'home' },
    h('div', null,
      h('h1', null, 'Grade a recorded chess class'),
      h('p', { class: 'lede' }, 'The assessor watches and listens for what the examiner checks: how the class opens, whether every child gets attention, warmth, teaching, the closing routine, the 8x8 background and camera, and technical problems. You get Excellent, Good, Average or Weak, with timestamped reasons you can click to check in the video.'),
      dimsList,
      h('p', { class: 'privacy' }, 'The video is analysed inside this browser and never uploaded. Only the transcript text and, when no transcript is given, compressed audio are sent to the AI service. Reports are saved in this browser only.')),
    form));

  const recent = await listReports();
  if (recent.length) {
    main.append(h('section', { class: 'recent' },
      h('h2', null, 'Recent reports in this browser'),
      h('div', { class: 'recent-list' }, ...recent.slice(0, 12).map((r) => h('button', { class: 'recent-item', onclick: () => showReport(r.report, null) },
        h('span', null, h('span', { class: `chip ${r.report.grade.level}` }, r.report.grade.level)),
        h('span', { class: 'name' }, r.report.file.name, r.report.grade.qualityIssues ? h('span', { class: 'chip quality', style: { marginLeft: '8px' } }, 'Quality issues') : null),
        h('span', { class: 'score muted' }, `${r.report.grade.score}`),
        h('span', { class: 'when' }, new Date(r.savedAt).toLocaleString()))))));
  }
}

async function fetchLink(url, onProgress) {
  let u = url;
  const drive = u.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?id=)([\w-]+)/);
  if (drive) u = `https://drive.usercontent.google.com/download?id=${drive[1]}&export=download&confirm=t`;
  if (/dropbox\.com/.test(u)) u = u.replace('www.dropbox.com', 'dl.dropboxusercontent.com').replace(/[?&]dl=0/, '');
  let res;
  try {
    res = await fetch(u);
  } catch {
    throw new Error('This link cannot be read from the browser (the host blocks cross-site downloads). Download the file and drop it above instead.');
  }
  if (!res.ok) throw new Error(`The link returned ${res.status}. Check that it is shared publicly, or download the file and drop it above.`);
  const type = res.headers.get('content-type') || '';
  if (/text\/html/.test(type)) throw new Error('The link opens a web page, not a video file. Download the file and drop it above.');
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    if (total) onProgress(got / total);
  }
  const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'recording.mp4').replace(/[^\w.-]+/g, '_') || 'recording.mp4';
  return new File(parts, /\.\w{2,4}$/.test(name) ? name : name + '.mp4', { type: type || 'video/mp4', lastModified: Date.now() });
}

// ---------------------------------------------------------------- running
async function startRun() {
  const file = state.file;
  const id = reportId(file, state.vtt);
  const cached = params.has('fresh') ? null : await loadReport(id);
  if (cached) { showReport(cached, file); return; }

  window.scrollTo(0, 0);
  clear(main);
  const controller = new AbortController();
  state.controller = controller;

  // 8x8 board: 64 time slots that fill with frames as the scan proceeds.
  const squares = Array.from({ length: 64 }, (_, i) => {
    const dark = (Math.floor(i / 8) + (i % 8)) % 2 === 1;
    return h('div', { class: `sq${dark ? ' dark' : ''}` }, h('img', { alt: '' }), h('span', { class: 'tag' }));
  });
  const board = h('div', { class: 'board', role: 'img', 'aria-label': 'Video scan progress: each square is one sixty-fourth of the class' }, ...squares);
  const legend = h('div', { class: 'board-legend' },
    h('span', null, h('i', { style: { background: 'var(--exc)' } }), 'Teacher on camera'),
    h('span', null, h('i', { style: { background: 'var(--off)' } }), 'Camera off'),
    h('span', null, h('i', { style: { background: 'var(--avg)' } }), 'Face not visible'),
    h('span', null, h('i', { style: { background: 'var(--teacher)' } }), 'Screen share'),
    h('span', null, h('i', { style: { background: 'var(--ink-3)' } }), 'Other'));

  const stageEls = {};
  const stageList = h('ol', { class: 'stages' }, ...STAGES.map((s) => {
    const bar = h('i');
    const detail = h('div', { class: 'detail' });
    const pct = h('span', { class: 'pct' });
    const li = h('li', { class: 'stage' }, h('span', { class: 'ico', 'aria-hidden': 'true' }), h('div', null, h('div', { class: 'lbl' }, s.label), detail, h('div', { class: 'bar' }, bar)), pct);
    stageEls[s.id] = { li, bar, detail, pct };
    return li;
  }));
  const facts = h('div', { class: 'live-facts', 'aria-live': 'polite' });
  const log = h('div', { class: 'log', 'aria-live': 'polite' });
  const errBox = h('div');
  const cancel = h('button', { class: 'btn ghost small', onclick: () => { controller.abort(); showHome({ keep: true }); } }, 'Cancel');
  main.append(h('section', { class: 'running' },
    h('div', { class: 'board-wrap' }, board, legend),
    h('div', null,
      h('h1', null, file.name),
      h('p', { class: 'sub' }, `${fmtBytes(file.size)}${state.vtt ? ' · with Zoom transcript' : ''}. A one-hour class usually takes 4–8 minutes on the free AI tier.`),
      stageList, facts, log, errBox, h('div', { style: { marginTop: '18px' } }, cancel))));

  const fact = (k, v) => facts.append(h('div', { class: 'fact' }, h('div', { class: 'v' }, v), h('div', { class: 'k' }, k)));
  const ui = {
    signal: controller.signal,
    stage(id, status, p, detail) {
      const s = stageEls[id];
      if (!s) return;
      s.li.className = `stage ${status}`;
      if (p != null) { s.bar.style.width = `${Math.round(p * 100)}%`; s.pct.textContent = status === 'running' ? `${Math.round(p * 100)}%` : status === 'skipped' ? 'Not needed' : ''; }
      if (detail) s.detail.textContent = detail;
    },
    log(msg) { log.append(h('p', null, msg)); },
    frame(fr, st) {
      const slot = Math.min(63, Math.floor((fr.t / st.duration) * 64));
      const last = st.strip[st.strip.length - 1];
      const sq = squares[slot];
      squares.forEach((q) => q.classList.remove('now'));
      sq.classList.add('now', 'filled');
      if (last && !sq.dataset.img) { sq.querySelector('img').src = last.src; sq.dataset.img = '1'; }
      const state2 = fr.view === 'tile' ? 'off' : fr.logo && fr.face && fr.face.n === 0 ? 'noface' : fr.logo ? 'teacher' : fr.view === 'screen' ? 'screen' : 'other';
      const rank = { off: 4, noface: 3, teacher: 2, screen: 1, other: 0 };
      const prev = sq.dataset.state;
      if (!prev || rank[state2] > rank[prev]) { sq.dataset.state = state2; sq.className = sq.className.replace(/ state-\w+/g, '') + ` state-${state2}`; }
    },
    partial(p) {
      if (p.kind === 'transcript') {
        fact('Class length', fmtTime(p.duration));
        fact('Class starts', fmtTime(p.sig.classStart));
        if (p.roleInfo.hasSpeakers) fact('Children who spoke', String(p.roleInfo.students.length));
        fact('Homework mentions', String(p.sig.homework.length));
        fact('Audio problem episodes', String(p.sig.techEpisodes.length));
      }
      if (p.kind === 'judge-run') ui.log(`Judge run ${p.index + 1}: ${p.run.grade.level}, ${p.run.grade.score}/100`);
    },
  };

  try {
    const { runAssessment } = await import('./pipeline.js');
    const report = await runAssessment({
      file,
      vttText: state.vtt,
      teacherHint: state.teacher,
      judgeRuns: state.runs,
      excludeExample: params.get('loo') || undefined,
    }, ui);
    report.id = id;
    await saveReport(id, report);
    window.__lastReport = report;
    showReport(report, file);
  } catch (e) {
    if (controller.signal.aborted) return;
    console.error(e);
    window.__lastError = String(e?.message || e);
    errBox.append(h('div', { class: 'err-box', role: 'alert' },
      h('strong', null, 'The assessment stopped. '), e.message || String(e),
      h('div', { style: { marginTop: '10px' } }, h('button', { class: 'btn small', onclick: () => startRun() }, 'Try again'))));
  }
}

// ---------------------------------------------------------------- report
function showReport(report, file) {
  state.report = report;
  window.__lastReport = report;
  window.scrollTo(0, 0);
  clear(main);
  const g = report.grade;
  const levels = ['Weak', 'Average', 'Good', 'Excellent'];

  // Video player (local file only)
  let video = null;
  const player = h('div', { class: 'player' });
  const attachVideo = (f) => {
    if (state.videoUrl) URL.revokeObjectURL(state.videoUrl);
    state.videoUrl = URL.createObjectURL(f);
    video = h('video', { src: state.videoUrl, controls: true, preload: 'metadata' });
    video.addEventListener('timeupdate', () => { tl.setTime(video.currentTime); highlightTranscript(video.currentTime); });
    clear(player).append(video);
  };
  if (file) attachVideo(file);
  else {
    const inp = h('input', { type: 'file', accept: 'video/*', 'aria-label': 'Open the recording to enable playback' });
    inp.addEventListener('change', () => inp.files[0] && attachVideo(inp.files[0]));
    player.append(h('div', { class: 'attach' }, h('div', null, 'The video stays on your computer and is not stored with the report. Open the same file to watch along.'), h('label', { class: 'btn small ghost', style: { color: '#fff', borderColor: '#5b6785' } }, inp, 'Open recording')));
  }
  const seek = (t) => {
    if (video) { video.currentTime = Math.max(0, t - 2); video.play().catch(() => {}); player.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
    highlightTranscript(t, true);
  };
  const ts = (t) => h('button', { class: 'ts', onclick: () => seek(t), title: 'Jump to this moment' }, fmtTime(t));

  // Verdict
  const markerLeft = `${Math.min(100, g.score)}%`;
  const ladder = h('div', { class: 'ladder', 'aria-hidden': 'true' },
    ...levels.map((l) => h('span', { class: `${l}${l === g.level ? ' on' : ''}` })),
    h('i', { class: 'marker', style: { left: markerLeft } }));
  const verdict = h('section', { class: 'verdict' },
    h('div', null,
      h('div', { class: 'file' }, report.file.name, ` · ${fmtTime(report.file.duration)} · ${report.profile.classType === '1-on-1' ? '1-on-1 session' : `group class${report.profile.children.length ? `, ${report.profile.children.length} children` : ''}`}`),
      h('div', { class: 'grade-line' },
        h('h1', { class: `grade-word ${g.level}` }, g.level),
        h('div', { class: 'score-big' }, `${g.score}`, h('small', null, ' / 100'))),
      ladder,
      h('div', { class: 'ladder-labels' }, h('span', null, 'Weak'), h('span', null, 'Average 45'), h('span', null, 'Good 65'), h('span', null, 'Excellent 80')),
      h('div', { class: 'verdict-meta' },
        g.qualityIssues ? h('span', { class: 'chip quality' }, 'Quality issues detected') : null,
        h('span', null, `Confidence: ${g.confidence}`),
        h('span', { class: 'muted' }, runSummary(g.runLevels)),
        g.gated ? h('span', { class: 'muted' }, 'Capped at Good: Excellent needs A, B and C at 3 or more') : null,
        g.weakGated ? h('span', { class: 'muted' }, 'Weak: both Opening & rapport and Warmth are 1 or below') : null),
      report.feedback ? h('p', { class: 'feedback' }, report.feedback) : null,
      report.warnings?.length ? h('div', { class: 'warn-box', role: 'alert' }, h('strong', null, 'Check the inputs'), h('ul', null, ...report.warnings.map((w) => h('li', null, w)))) : null,
      g.qualityIssues && report.qualityReasons.length ? h('div', { class: 'quality-box' }, h('strong', null, 'Quality issues detected'), h('ul', null, ...report.qualityReasons.map((r) => h('li', null, r)))) : null),
    radar(report.dims));

  // Dimensions
  const dimRows = report.dims.map((d) => {
    const pips = h('span', { class: 'pips', 'aria-label': `${d.score} of 4` }, ...[1, 2, 3, 4].map((i) => h('i', { class: d.score >= i ? 'on' : d.score >= i - 0.5 ? 'half' : '' })));
    const body = h('div', { class: 'dim-body' },
      h('p', null, d.reason || 'No reason given.'),
      d.measured ? h('div', { class: 'measured' }, `Measured by code: ${d.measured.proposed}/4${d.measured.reasons.length ? ' (' + d.measured.reasons.join('; ') + ')' : ''}`) : null,
      d.evidence.length ? h('ul', { class: 'ev' }, ...d.evidence.map((e) => h('li', null, ts(e.t), h('span', null, e.text)))) : h('p', { class: 'muted' }, 'No timestamped evidence.'),
      d.runScores.length > 1 ? h('div', { class: 'runs' }, `Scores across runs: ${d.runScores.join(', ')}`) : null);
    const row = h('div', { class: `dim${d.score <= 1 ? ' low' : ''}` });
    const head = h('button', { class: 'dim-head', 'aria-expanded': 'false', onclick: () => {
      const open = row.classList.toggle('open');
      head.setAttribute('aria-expanded', String(open));
    } }, h('span', { class: 'key' }, d.key), h('span', null, h('span', { class: 'nm' }, d.name), h('span', { class: 'wt' }, `${d.weight}%`)), pips, h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'));
    row.append(head, body);
    return row;
  });
  const expandAll = h('button', { class: 'btn ghost small', onclick: () => {
    const open = !dimRows.every((r) => r.classList.contains('open'));
    dimRows.forEach((r) => { r.classList.toggle('open', open); r.querySelector('.dim-head').setAttribute('aria-expanded', String(open)); });
    expandAll.textContent = open ? 'Collapse all' : 'Expand all';
  } }, 'Expand all');

  // Tabs: moments, transcript, profile
  const momentsPanel = h('div', null,
    report.timeline.moments.length
      ? h('ul', { class: 'moments-list' }, ...report.timeline.moments.map((m) => h('li', null, ts(m.t), h('span', { class: `vl ${m.valence === '+' ? 'pos' : 'neg'}`, title: m.valence === '+' ? 'strength' : 'concern' }, `${m.dim}${m.valence === '+' ? '+' : '−'}`), h('span', null, `“${m.quote}” `, h('span', { class: 'muted' }, m.why)))))
      : h('p', { class: 'muted' }, 'No moments recorded.'));

  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search the transcript', style: { maxWidth: '320px' } });
  const tBox = h('div', { class: 'transcript' });
  const tRows = report.transcript.map((l) => h('div', { class: `tline ${l.role}`, 'data-t': l.t }, ts(l.t), h('span', { class: 'who' }, l.label === 'T' ? 'Teacher' : l.label || '—'), h('span', { class: 'txt' }, l.text)));
  tBox.append(...tRows);
  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    for (const r of tRows) {
      const txt = r.querySelector('.txt');
      const raw = txt.textContent;
      const hit = !q || raw.toLowerCase().includes(q);
      r.style.display = hit ? '' : 'none';
      if (q && hit) {
        const i = raw.toLowerCase().indexOf(q);
        txt.replaceChildren(raw.slice(0, i), h('mark', null, raw.slice(i, i + q.length)), raw.slice(i + q.length));
      } else txt.replaceChildren(raw);
    }
  });
  let lastActive = null;
  function highlightTranscript(t, scroll = false) {
    let best = null;
    for (const r of tRows) { if (Number(r.dataset.t) <= t + 0.5) best = r; else break; }
    if (best === lastActive) return;
    lastActive?.classList.remove('active');
    best?.classList.add('active');
    lastActive = best;
    if (best && (scroll || !tBox.closest('[hidden]'))) {
      const top = best.offsetTop - tBox.offsetTop - 60;
      tBox.scrollTo({ top, behavior: scroll ? 'smooth' : 'auto' });
    }
  }
  const transcriptPanel = h('div', null, h('div', { class: 'toolbar', style: { marginBottom: '10px' } }, search, h('span', { class: 'muted' }, `Source: ${report.source.transcript}`)), tBox);

  const p = report.profile, pr = report.presence;
  const pf = (k, v) => h('div', { class: 'fact' }, h('div', { class: 'v' }, v), h('div', { class: 'k' }, k));
  const pct = (x) => (x == null ? 'n/a' : `${Math.round(x * 100)}%`);
  const profilePanel = h('div', null,
    h('div', { class: 'profile' },
      pf('Class type', p.classType),
      pf('Length', fmtTime(report.file.duration)),
      pf('Class starts', fmtTime(p.classStart)),
      pf('Children', p.children.length ? String(p.children.length) : 'n/a'),
      pf('Teacher talk', report.signals.teacherTalkShare != null ? pct(report.signals.teacherTalkShare) : 'n/a'),
      pf('Shared video', `${report.signals.mediaMinutes.toFixed(1)} min`),
      pr ? pf('8x8 background', pct(pr.backgroundShare)) : null,
      pr ? pf('Face visible', pct(pr.faceVisibleShare)) : null,
      pr ? pf('Camera off in class', `${Math.round(pr.cameraOffInClassSec)} s`) : null,
      pf('Homework mentions', String(report.signals.homework)),
      pf('Audio problem episodes', String(report.signals.techEpisodes)),
      pf('Language', report.source.language)),
    p.nameCalls ? h('p', { class: 'muted', style: { marginTop: '16px' } }, `Teacher lines mentioning each Zoom account name (accounts may carry a parent's name): ${Object.entries(p.nameCalls.perChild).map(([k, v]) => `${k} ${v}`).join(', ')}`) : null,
    p.topics.length ? h('p', { class: 'muted' }, `Topics: ${p.topics.join('; ')}`) : null,
    h('p', { class: 'muted' }, `Provider: ${PROVIDERS[report.provider]?.label || 'Groq'} · models: ${report.models.join(', ')} · ${report.usage.prompt + report.usage.completion} tokens · ${Math.round(report.timings.total / 1000)} s`));

  const panels = { moments: momentsPanel, transcript: transcriptPanel, profile: profilePanel };
  const tabBtns = {};
  const tabPanels = {};
  const tabs = h('div', { class: 'tabs', role: 'tablist' }, ...Object.keys(panels).map((k, i) => {
    const b = h('button', { class: 'tab', role: 'tab', 'aria-selected': String(i === 0), onclick: () => selectTab(k) }, { moments: 'Key moments', transcript: 'Transcript', profile: 'Class profile' }[k]);
    tabBtns[k] = b;
    return b;
  }));
  const panelWrap = h('div', null, ...Object.entries(panels).map(([k, el], i) => { tabPanels[k] = h('div', { class: 'tabpanel', role: 'tabpanel', hidden: i !== 0 }, el); return tabPanels[k]; }));
  function selectTab(k) {
    for (const key of Object.keys(panels)) { tabBtns[key].setAttribute('aria-selected', String(key === k)); tabPanels[key].hidden = key !== k; }
  }

  const tl = timeline(report, { onSeek: seek });

  const toolbar = h('div', { class: 'toolbar' },
    h('button', { class: 'btn small ghost', onclick: () => download(`${report.file.name}.assessment.json`, JSON.stringify(report, null, 2), 'application/json') }, 'Download JSON'),
    h('button', { class: 'btn small ghost', onclick: () => {
      selectTab('moments');
      dimRows.forEach((r) => r.classList.add('open'));
      // The browser names the PDF after the page title, so include the recording and the grade.
      const title = document.title;
      document.title = `${report.file.name.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]+/g, ' ').trim()} - ${g.level} assessment`;
      const restore = () => { document.title = title; window.removeEventListener('afterprint', restore); };
      window.addEventListener('afterprint', restore);
      setTimeout(() => window.print(), 50);
    } }, 'Save as PDF'),
    h('button', { class: 'btn small ghost', onclick: (e) => copyText(toMarkdown(report), e.currentTarget) }, 'Copy summary'),
    h('button', { class: 'btn small ghost', onclick: () => showHome() }, 'Assess another class'),
    !file && report.id ? deleteControl(report) : null);

  main.append(
    verdict,
    h('section', { class: 'report-grid' },
      h('div', null,
        h('div', { class: 'sticky' }, player,
          h('div', { class: 'timeline' }, h('div', { class: 'tl-head' }, h('h2', { class: 'section-h' }, 'Class timeline'), h('span', { class: 'muted', style: { fontSize: '13px' } }, 'Click anywhere to jump the video')), tl.el))),
      h('div', null,
        h('div', { class: 'tl-head' }, h('h2', { class: 'section-h' }, 'Rubric'), expandAll),
        h('div', { class: 'dims' }, ...dimRows),
        h('div', { class: 'lists2' },
          h('div', null, h('h2', { class: 'section-h' }, 'Strengths'), h('ul', null, ...(report.strengths.length ? report.strengths : ['—']).map((s) => h('li', null, s)))),
          h('div', null, h('h2', { class: 'section-h' }, 'To improve'), h('ul', null, ...(report.improvements.length ? report.improvements : ['—']).map((s) => h('li', null, s))))),
        tabs, panelWrap)),
    h('div', { style: { marginTop: '28px' } }, toolbar),
    h('p', { class: 'footnote' }, 'How the grade is made: code measures camera, background, face, homework, recap, goodbye and audio problems; an AI judge answers a yes/no checklist with timestamps; fixed code turns both into the seven rubric scores and combines them (weights shown beside each item; Excellent 80+, Good 65–79, Average 45–64, Weak below 45; Excellent also needs Opening, Attention and Warmth at 3 or more; a class with Opening and Warmth both at 1 or below is Weak). "Quality issues detected" appears when Professional presence or Technical delivery is 1 or below.'));
  dimRows.slice(0, 1).forEach((r) => { r.classList.add('open'); r.querySelector('.dim-head').setAttribute('aria-expanded', 'true'); });
}

/** Delete button that asks for confirmation in place before deleting. */
function deleteControl(report) {
  const wrap = h('span', { class: 'confirm-wrap' });
  const ask = () => {
    clear(wrap).append(
      h('span', { class: 'confirm-q', role: 'alert' }, 'Delete this report from this browser? This cannot be undone.'),
      h('button', { class: 'btn small danger', onclick: async () => { await deleteReport(report.id); showHome(); } }, 'Delete'),
      h('button', { class: 'btn small ghost', onclick: idle }, 'Cancel'));
    wrap.querySelector('.danger').focus();
  };
  function idle() { clear(wrap).append(h('button', { class: 'btn small ghost', onclick: ask }, 'Delete report')); }
  idle();
  return wrap;
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyText(text, btn) {
  try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied'; } catch { btn.textContent = 'Copy failed'; }
  setTimeout(() => { btn.textContent = 'Copy summary'; }, 1600);
}

export function toMarkdown(r) {
  const g = r.grade;
  const lines = [
    `# ${r.file.name}`,
    `**${g.level}** — ${g.score}/100${g.qualityIssues ? ' — Quality issues detected' : ''} (confidence ${g.confidence})`,
    '',
    r.feedback ? `> ${r.feedback}` : '',
    '',
    ...r.dims.map((d) => `- **${d.key} ${d.name}** (${d.weight}%): ${d.score}/4 — ${d.reason} ${d.evidence.map((e) => `[${fmtTime(e.t)}] ${e.text}`).join('; ')}`),
  ];
  if (g.qualityIssues) lines.push('', '**Quality issues:** ' + r.qualityReasons.join('; '));
  return lines.join('\n');
}

// Deep link for tests: ?report=last opens the most recent saved report.
if (params.get('report') === 'last') {
  listReports().then((l) => (l[0] ? showReport(l[0].report, null) : showHome()));
} else {
  showHome();
}
