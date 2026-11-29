// Turns per-frame vision results + transcript roles into teacher-presence evidence,
// and proposes scores for F (professional presence) and G (technical delivery).
import { namesMatch } from './transcript.js';
import { fmtTime } from './vtt.js';

function mostCommon(arr) {
  const m = new Map();
  for (const a of arr) if (a) m.set(a, (m.get(a) || 0) + 1);
  let best = null, n = 0;
  for (const [k, v] of m) if (v > n) { best = k; n = v; }
  return best;
}

/** Merge sampled frames (each covering [t, t + dur]) into continuous spans. */
export function toSpans(frames, step = 5) {
  const spans = [];
  for (const f of frames) {
    const d = Math.min(f.dur ?? step, 30);
    const last = spans[spans.length - 1];
    if (last && f.t <= last.end + 1) last.end = Math.max(last.end, f.t + d);
    else spans.push({ start: f.t, end: f.t + d });
  }
  return spans;
}

export function resolveTeacherName({ hint, vttTeacher, frames }) {
  if (hint) return hint;
  if (vttTeacher) return vttTeacher;
  const fromLabels = mostCommon(frames.filter((f) => f.logo && f.label).map((f) => f.label));
  if (fromLabels) {
    // Tile names are large and OCR cleanly; prefer the tile spelling of the same person.
    const tile = mostCommon(frames.filter((f) => f.tileName && namesMatch(f.tileName, fromLabels)).map((f) => f.tileName));
    return tile || fromLabels;
  }
  // No 8x8 frames: the teacher is usually the most frequent name on full-screen tiles and labels
  // (Zoom shows the active speaker full screen, and the teacher speaks most).
  return mostCommon(frames.filter((f) => f.region === 'full' && (f.label || f.tileName)).map((f) => f.label || f.tileName)) || null;
}

/**
 * @param scan result of scanVideo
 * @param ctx {teacherName, roleInfo, classStart, lastSpeech}
 */
export function analyzePresence(scan, ctx) {
  const { frames, step } = scan;
  const teacher = ctx.teacherName;
  const segs = ctx.roleInfo?.hasSpeakers ? ctx.roleInfo.segments : null;

  const speakingRole = (t) => {
    if (!segs) return null;
    let teacherTalk = false, other = false;
    for (const s of segs) {
      if (s.start > t + 1.5) break;
      if (s.end < t - 4) continue;
      if (s.role === 'teacher') teacherTalk = true;
      else if (s.role === 'student') other = true;
    }
    return teacherTalk && !other ? 'teacher' : other && !teacherTalk ? 'student' : teacherTalk ? 'mixed' : null;
  };

  const isTeacherName = (name) => !!(name && teacher && namesMatch(name, teacher));
  // Weak (partly hidden) logo matches only count when the clear logo was seen somewhere in the class,
  // otherwise dark starry or plain backgrounds could pass as the 8x8 background.
  const strictLogo = frames.some((f) => f.logo && !f.logoWeak);
  const input = strictLogo ? frames : frames.map((f) => (f.logoWeak ? { ...f, logo: false, logoWeak: false, view: f.region === 'thumb' ? 'screen' : 'cam', thumbCam: f.region === 'thumb' } : f));
  const out = input.map((f) => {
    let who = null;
    if (f.view === 'cam' && f.logo) who = 'teacher';
    else if (f.view === 'tile') {
      if (isTeacherName(f.tileName)) who = 'teacher';
      else if (f.tileName && teacher) who = 'student';
      else if (f.region === 'full') who = speakingRole(f.t) === 'teacher' ? 'teacher' : null;
    } else if (f.view === 'cam') {
      if (f.label && teacher) who = isTeacherName(f.label) ? 'teacher' : 'student';
      else who = speakingRole(f.t) === 'teacher' ? 'teacher' : speakingRole(f.t) === 'student' ? 'student' : null;
    }
    return { ...f, who };
  });

  const classStart = ctx.classStart ?? 0;
  const lastSpeech = ctx.lastSpeech ?? scan.duration;
  // Camera-off counts during greeting and teaching: from a minute after the teacher first speaks to the
  // last speech, excluding practice time (tournaments, puzzle races) found in the activity timeline.
  const firstSpeech = Math.min(ctx.firstSpeech ?? classStart, classStart);
  const practice = ctx.practice || [];
  const inPractice = (t) => practice.some((p) => t >= p.start && t <= p.end);
  const inClass = (f) => f.t >= firstSpeech + 60 && f.t <= lastSpeech && !inPractice(f.t);

  const teacherLogo = out.filter((f) => f.who === 'teacher' && f.view === 'cam' && f.logo);
  const teacherCamOther = out.filter((f) => f.who === 'teacher' && f.view === 'cam' && !f.logo);
  const teacherOff = out.filter((f) => f.who === 'teacher' && f.view === 'tile');
  const offInClassFull = teacherOff.filter((f) => inClass(f) && f.region === 'full');
  const offInClassThumb = teacherOff.filter((f) => inClass(f) && f.region === 'thumb');
  const offBefore = teacherOff.filter((f) => f.t < firstSpeech + 60);
  const offPractice = teacherOff.filter((f) => f.t >= firstSpeech + 60 && inPractice(f.t));

  const faceSeen = (f) => f.face && f.face.n > 0 && f.face.area >= (f.region === 'thumb' ? 0.02 : 0.008);
  const withFace = teacherLogo.filter(faceSeen);
  const noFace = teacherLogo.filter((f) => !faceSeen(f));
  const lums = withFace.map((f) => f.face.lum).filter((x) => x != null);
  const faceLum = lums.length ? Math.round(lums.reduce((a, b) => a + b, 0) / lums.length) : null;
  const faceVisibleShare = teacherLogo.length ? withFace.length / teacherLogo.length : null;

  const camTotal = teacherLogo.length + teacherCamOther.length;
  const bgShare = camTotal ? teacherLogo.length / camTotal : null;
  const anyLogo = out.some((f) => f.logo);

  const sec = (list) => list.reduce((a, f) => a + Math.min(f.dur ?? step, 30), 0);
  const summary = {
    teacherName: teacher,
    sampledEvery: step,
    framesTotal: out.length,
    teacherOnCameraFrames: camTotal,
    teacher8x8Frames: teacherLogo.length,
    backgroundShare: bgShare,
    any8x8: anyLogo,
    faceVisibleShare,
    faceLuminance: faceLum,
    cameraOffBeforeClassSec: sec(offBefore),
    cameraOffInClassSec: sec(offInClassFull),
    cameraOffDuringScreenShareSec: sec(offInClassThumb),
    cameraOffDuringPracticeSec: sec(offPractice),
    screenFrames: out.filter((f) => f.view === 'screen').length,
  };

  const spans = {
    cameraOff: toSpans(teacherOff, step),
    faceNotVisible: toSpans(noFace, step).filter((x) => x.end - x.start >= 10),
    noBackground: toSpans(teacherCamOther, step),
    screenShare: toSpans(out.filter((f) => f.view === 'screen' || f.region === 'thumb'), step),
  };

  return { frames: out, summary, spans };
}

/** Rule-based proposal for F. The judge may move it by at most one point. */
export function proposeF(p) {
  const s = p.summary;
  let F = 4;
  const reasons = [];
  const evidence = [];
  if (s.teacherOnCameraFrames >= 6 && s.backgroundShare != null) {
    if (s.backgroundShare < 0.3) {
      F = Math.min(F, 1);
      reasons.push('8x8 background not used on the teacher camera');
      const first = p.spans.noBackground[0];
      if (first) evidence.push({ t: first.start, text: 'Teacher on camera without the 8x8 background' });
    } else if (s.backgroundShare < 0.7) {
      F -= 1;
      reasons.push('8x8 background only part of the time');
    }
  } else if (!s.any8x8) {
    F = Math.min(F, 2);
    reasons.push('8x8 background never detected (teacher camera not clearly identified)');
  }
  if (s.teacher8x8Frames >= 6 && s.faceVisibleShare != null) {
    if (s.faceVisibleShare < 0.3 && s.faceVisibleShare > 0 && s.faceLuminance != null && s.faceLuminance < 60) {
      // The face is found now and then but is very dark: the teacher is on camera in poor light,
      // which the detector misses most of the time. That is a lighting problem, not a missing face.
      F = Math.min(F, 2);
      reasons.push(`Teacher sits in poor light: face hard to see (found in ${Math.round(s.faceVisibleShare * 100)}% of frames, brightness ${s.faceLuminance} of 255)`);
      const sp = p.spans.faceNotVisible[0];
      if (sp) evidence.push({ t: sp.start, text: 'Teacher tile too dark to see the face clearly' });
    } else if (s.faceVisibleShare < 0.3) {
      F = Math.min(F, 1);
      reasons.push(`Teacher's face visible in only ${Math.round(s.faceVisibleShare * 100)}% of the teacher's frames`);
      const sp = p.spans.faceNotVisible[0];
      if (sp) evidence.push({ t: sp.start, text: 'Background visible but no face in the teacher tile' });
    } else if (s.faceVisibleShare < 0.6 || (s.faceLuminance != null && s.faceLuminance < 70)) {
      F -= 1;
      reasons.push(`Face only partly visible or poorly lit (visible ${Math.round(s.faceVisibleShare * 100)}%, brightness ${s.faceLuminance ?? 'n/a'})`);
    }
  }
  const offIn = s.cameraOffInClassSec + 0.5 * s.cameraOffDuringScreenShareSec;
  if (offIn >= 300) {
    F -= 2;
    reasons.push(`Camera off for about ${Math.round(offIn / 60)} min during class`);
  } else if (offIn >= 60) {
    F -= 1;
    reasons.push(`Camera off for about ${Math.round(offIn)} s during class`);
  }
  for (const sp of p.spans.cameraOff.slice(0, 4)) evidence.push({ t: sp.start, text: `Teacher camera off (${fmtTime(sp.start)}–${fmtTime(sp.end)})` });
  return { score: Math.max(0, F), reasons, evidence };
}

/** Rule-based proposal for G from transcript signals. */
export function proposeG(sig) {
  let G = 4;
  const reasons = [];
  const evidence = [];
  const eps = sig.techEpisodes.filter((e) => !e.early);
  const load = eps.reduce((a, e) => a + (e.weight ?? 1), 0);
  const n = eps.filter((e) => (e.weight ?? 1) >= 0.6).length;
  const what = `${eps.length} audio/technical episode(s) during class (weighted ${load.toFixed(1)})`;
  if (load >= 2.5) { G = 1; reasons.push(what); }
  else if (load >= 1.5) { G = 2; reasons.push(what); }
  else if (load >= 0.7) { G = 3; reasons.push(what); }
  void n;
  for (const e of [...eps].sort((a, b) => (b.weight ?? 1) - (a.weight ?? 1)).slice(0, 5)) evidence.push({ t: e.start, text: `"${e.text.slice(0, 80)}"${e.count > 1 ? ` (x${e.count})` : ''}` });
  if (sig.awayHits.length) {
    G -= 1;
    reasons.push('Teacher stepped away during class');
    evidence.push({ t: sig.awayHits[0].t, text: `"${sig.awayHits[0].text.slice(0, 80)}"` });
  }
  return { score: Math.max(0, G), reasons, evidence };
}

/** Rule-based proposal for E (closing & follow-up) from transcript phrases. The judge may move it by one. */
export function proposeE(sig) {
  let pts = 0;
  const reasons = [];
  const evidence = [];
  const first = (arr) => arr && arr[0];
  if (sig.homework.length) {
    pts += 2;
    reasons.push(`homework mentioned by the teacher ${sig.homework.length} time(s)`);
    evidence.push({ t: first(sig.homework).t, text: `Homework: "${first(sig.homework).text.slice(0, 70)}"` });
  } else reasons.push('no homework mentioned');
  if (sig.recapClosing.length) {
    pts += 1;
    reasons.push('recap near the end');
    evidence.push({ t: first(sig.recapClosing).t, text: `Recap: "${first(sig.recapClosing).text.slice(0, 70)}"` });
  } else reasons.push('no recap phrase near the end');
  if (sig.goodbyeClosing.length) {
    pts += 1;
    reasons.push('goodbye near the end');
    evidence.push({ t: first(sig.goodbyeClosing).t, text: `Goodbye: "${first(sig.goodbyeClosing).text.slice(0, 70)}"` });
  } else reasons.push('no goodbye phrase near the end');
  if (sig.nextClass.length) {
    pts += 0.5;
    reasons.push('next class mentioned');
  }
  return { score: Math.min(4, Math.floor(pts)), reasons, evidence };
}
