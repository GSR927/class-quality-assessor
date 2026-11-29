// Radar of the seven rubric dimensions and the interactive class timeline (SVG).
import { svg, h, clear } from './dom.js';
import { fmtTime } from '../core/vtt.js';

export function radar(dims, size = 300) {
  const cx = size / 2, cy = size / 2 + 6, R = size * 0.36;
  const n = dims.length;
  const pt = (i, r) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  };
  const pad = 64;
  const root = svg('svg', { viewBox: `${-pad} 0 ${size + 2 * pad} ${size}`, role: 'img', 'aria-label': 'Rubric scores: ' + dims.map((d) => `${d.name} ${d.score} of 4`).join(', ') });
  for (let lvl = 1; lvl <= 4; lvl++) {
    const pts = dims.map((_, i) => pt(i, (R * lvl) / 4).join(',')).join(' ');
    root.append(svg('polygon', { points: pts, fill: lvl === 4 ? '#ffffff' : 'none', stroke: '#d5dbe5', 'stroke-width': lvl === 4 ? 1.2 : 0.8 }));
  }
  dims.forEach((_, i) => {
    const [x, y] = pt(i, R);
    root.append(svg('line', { x1: cx, y1: cy, x2: x, y2: y, stroke: '#e1e6ee' }));
  });
  const poly = dims.map((d, i) => pt(i, (R * d.score) / 4).join(',')).join(' ');
  root.append(svg('polygon', { points: poly, fill: 'rgba(22,32,58,0.16)', stroke: '#16203a', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
  dims.forEach((d, i) => {
    const [x, y] = pt(i, (R * d.score) / 4);
    root.append(svg('circle', { cx: x, cy: y, r: 3.5, fill: d.score <= 1 ? '#b03a3a' : '#16203a' }));
    const [lx, ly] = pt(i, R + 26);
    const anchor = Math.abs(lx - cx) < 8 ? 'middle' : lx > cx ? 'start' : 'end';
    const t = svg('text', { x: lx, y: ly, 'text-anchor': anchor, 'font-size': 13, fill: '#4a5672', 'font-family': 'inherit' });
    t.append(svg('tspan', { 'font-weight': 800, fill: '#16203a' }, `${d.key} `), `${d.short} ${d.score % 1 ? d.score.toFixed(1) : d.score}`);
    root.append(t);
  });
  return h('div', { class: 'radar' }, root);
}

const ACT_COLORS = {
  waiting: '#c3cddb', greeting: '#1f7a55', rapport: '#1f7a55', recap: '#2f62a8', instruction: '#2f62a8',
  video: '#8a6bbf', guided_practice: '#3d8f9a', puzzle_race: '#d39a3a', tournament: '#d39a3a', homework: '#155c40',
  admin: '#9aa5b8', tech_issue: '#b03a3a', closing: '#1f7a55', off_topic: '#9aa5b8',
};
const DIM_COLORS = { A: '#1f7a55', B: '#2f62a8', C: '#c2571a', D: '#5b4bb0', E: '#155c40', F: '#b03a3a', G: '#7b869d' };

/**
 * Interactive timeline.
 * @param report the assessment report
 * @param {{onSeek:(t:number)=>void}} opts
 * @returns {{el:HTMLElement, setTime:(t:number)=>void}}
 */
export function timeline(report, opts) {
  const dur = report.file.duration || 1;
  const tl = report.timeline;
  const wrap = h('div', { class: 'tl-body' });
  const tip = h('div', { class: 'tl-tip', role: 'tooltip' });
  document.body.append(tip);
  let playhead = null, W = 800, LEFT = 104;
  const lanes = [
    { id: 'speech', label: 'Speech' },
    { id: 'activity', label: 'Activity' },
    { id: 'camera', label: 'Teacher video' },
    { id: 'quiet', label: 'Quiet' },
    { id: 'moments', label: 'Moments' },
  ];
  const LH = 24, GAP = 8, TOP = 18;
  const H = TOP + lanes.length * (LH + GAP) + 6;
  let items = [];

  const x = (t) => LEFT + (Math.max(0, Math.min(dur, t)) / dur) * (W - LEFT - 8);
  const tAt = (px) => ((px - LEFT) / (W - LEFT - 8)) * dur;
  const laneY = (i) => TOP + i * (LH + GAP);

  function draw() {
    W = Math.max(480, wrap.clientWidth || 800);
    items = [];
    const root = svg('svg', { class: 'tl-svg', viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': 'Class timeline. Click to jump the video.' });
    // axis ticks every 5 or 10 minutes
    const stepMin = dur > 3600 ? 10 : 5;
    for (let m = 0; m * 60 <= dur; m += stepMin) {
      root.append(svg('line', { x1: x(m * 60), x2: x(m * 60), y1: TOP - 4, y2: H - 4, stroke: '#e6ebf2' }));
      root.append(svg('text', { x: x(m * 60), y: 11, 'text-anchor': 'middle', class: 'axis' }, `${m}m`));
    }
    lanes.forEach((ln, i) => {
      root.append(svg('text', { x: 0, y: laneY(i) + LH / 2 + 4, class: 'lane-label' }, ln.label));
      root.append(svg('rect', { x: LEFT, y: laneY(i), width: W - LEFT - 8, height: LH, fill: '#f6f8fb', rx: 2 }));
    });
    const bar = (lane, start, end, color, label, sub = 0, rows = 1, opacity = 1) => {
      const y = laneY(lane) + (sub * LH) / rows;
      const w = Math.max(1.5, x(end) - x(start));
      root.append(svg('rect', { x: x(start), y, width: w, height: LH / rows - (rows > 1 ? 1 : 0), fill: color, opacity }));
      items.push({ lane, start, end, label });
    };
    // Speech: teacher top half, children/video bottom half
    const merged = [];
    for (const s of tl.speech) {
      const last = merged[merged.length - 1];
      if (last && last.role === s.role && s.start - last.end < 2) last.end = s.end;
      else merged.push({ ...s });
    }
    for (const s of merged) {
      const color = s.role === 'teacher' || s.role === 'unknown' ? '#2f62a8' : s.role === 'media' ? '#8a6bbf' : '#1f7a55';
      const sub = s.role === 'teacher' || s.role === 'unknown' ? 0 : 1;
      bar(0, s.start, s.end, color, s.role === 'media' ? 'Shared video audio' : s.role === 'student' ? 'Children speaking' : 'Teacher speaking', sub, 2);
    }
    for (const a of tl.activity) bar(1, a.start, a.end, ACT_COLORS[a.activity] || '#9aa5b8', `${a.activity.replace(/_/g, ' ')}${a.note ? ': ' + a.note : ''}`, 0, 1, 0.9);
    // activity labels when wide enough
    for (const a of tl.activity) {
      const w = x(a.end) - x(a.start);
      if (w > 70) root.append(svg('text', { x: x(a.start) + 5, y: laneY(1) + 16, fill: '#fff', style: 'fill:#fff;font-weight:600;pointer-events:none' }, a.activity.replace(/_/g, ' ').slice(0, Math.floor(w / 7))));
    }
    const sp = tl.spans;
    if (sp) {
      for (const s of sp.screenShare || []) bar(2, s.start, s.end, '#dbe5f3', 'Screen shared (teacher in thumbnail)', 0, 1);
      for (const s of sp.noBackground || []) bar(2, s.start, s.end, '#7a2626', 'Teacher on camera without the 8x8 background', 0, 1);
      for (const s of sp.faceNotVisible || []) bar(2, s.start, s.end, '#d39a3a', 'Background visible, face not visible', 0, 1);
      for (const s of sp.cameraOff || []) bar(2, s.start, s.end, '#b03a3a', 'Teacher camera off', 0, 1);
    }
    for (const q of tl.quiet) {
      const dead = /no practice/.test(q.kind || '');
      bar(3, q.start, q.end, dead ? '#b87410' : '#c3cddb', `${Math.round(q.end - q.start)} s quiet: ${q.kind || q.phase}`, 0, 1);
    }
    for (const e of tl.tech || []) {
      root.append(svg('path', { d: `M${x(e.start)},${laneY(3) + 2} l5,9 l-10,0 z`, fill: '#b03a3a' }));
      items.push({ lane: 3, start: e.start - dur / 300, end: e.start + dur / 300, label: `Audio/technical: "${e.text.slice(0, 60)}"` });
    }
    for (const m of tl.moments) {
      const cx0 = x(m.t);
      const y = laneY(4) + (m.valence === '+' ? 7 : 17);
      root.append(svg('circle', { cx: cx0, cy: y, r: 4, fill: m.valence === '+' ? DIM_COLORS[m.dim] : '#fff', stroke: DIM_COLORS[m.dim], 'stroke-width': 2 }));
      items.push({ lane: 4, start: m.t - dur / 250, end: m.t + dur / 250, label: `${m.dim}${m.valence} "${m.quote}" (${m.why})` });
    }
    playhead = svg('line', { class: 'playhead', x1: LEFT, x2: LEFT, y1: TOP - 4, y2: H - 2, visibility: 'hidden' });
    root.append(playhead);

    root.addEventListener('mousemove', (ev) => {
      const r = root.getBoundingClientRect();
      const px = ((ev.clientX - r.left) / r.width) * W;
      const py = ((ev.clientY - r.top) / r.height) * H;
      if (px < LEFT) { tip.style.display = 'none'; return; }
      const t = tAt(px);
      const lane = Math.floor((py - TOP) / (LH + GAP));
      const hits = items.filter((it) => it.lane === lane && t >= it.start - 1 && t <= it.end + 1).slice(0, 3);
      tip.textContent = '';
      tip.append(h('strong', null, fmtTime(t)), ...hits.map((it) => h('div', null, it.label)));
      tip.style.display = 'block';
      tip.style.left = Math.min(window.innerWidth - 310, ev.clientX + 12) + 'px';
      tip.style.top = ev.clientY + 14 + 'px';
    });
    root.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
    root.addEventListener('click', (ev) => {
      const r = root.getBoundingClientRect();
      const px = ((ev.clientX - r.left) / r.width) * W;
      if (px >= LEFT) opts.onSeek(Math.max(0, tAt(px)));
    });
    clear(wrap).append(root);
  }

  const legend = h('div', { class: 'board-legend' },
    ...[['#2f62a8', 'Teacher'], ['#1f7a55', 'Children'], ['#8a6bbf', 'Shared video'], ['#b03a3a', 'Camera off'], ['#d39a3a', 'Face not visible'], ['#b87410', 'Quiet, no activity'], ['#c3cddb', 'Quiet, practice or waiting']]
      .map(([c, l]) => h('span', null, h('i', { style: { background: c } }), l)));
  const stripEl = report.strip?.length
    ? h('div', { class: 'strip', 'aria-hidden': 'true' }, ...report.strip.filter((_, i, a) => i % Math.max(1, Math.ceil(a.length / 40)) === 0).map((s) => h('img', { src: s.src, alt: '', loading: 'lazy' })))
    : null;
  const el = h('div', null, wrap, stripEl, legend);
  const ro = new ResizeObserver(() => draw());
  ro.observe(wrap);
  queueMicrotask(draw);
  return {
    el,
    setTime(t) {
      if (!playhead) return;
      playhead.setAttribute('visibility', 'visible');
      playhead.setAttribute('x1', x(t));
      playhead.setAttribute('x2', x(t));
    },
    destroy() { ro.disconnect(); tip.remove(); },
  };
}
