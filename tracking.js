import { clamp, copy, indexAt } from './readout.js';

const blue = '#0a84ff', white = '#f5f5f7', tau = 2 * Math.PI;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const mix = (a, b, f) => a + (b - a) * f;
const median = values => {
  const v = (values || []).filter(Number.isFinite).sort((a, b) => a - b);
  return v[v.length >> 1] || 0;
};

// Pose and hand samples may be repeated over multiple face frames. Interpolate
// from the first occurrence of each sample to the next distinct observation.
function stream(frames, get, cuts, fps) {
  const samples = [];
  let previous, cut = 0;
  for (const frame of frames) {
    const pts = get(frame);
    while (cut < cuts.length && cuts[cut] <= frame.t) cut++;
    if (samples.length && samples.at(-1).cut === cut &&
        (pts === previous || (pts && previous && pts.every((v, k) => v === previous[k])))) continue;
    samples.push({ t: frame.t, pts, cut });
    previous = pts;
  }
  const out = new Float32Array(samples.find(s => s.pts)?.pts.length || 0);
  return (t, rect) => {
    const i = indexAt(samples, t);
    if (i < 0) return null;
    const a = samples[i], b = samples[i + 1];
    if (!a.pts || t >= cuts[a.cut]) return null;
    const interpolate = b?.pts && a.cut === b.cut && b.t - a.t < 4 / fps;
    const stride = out.length === 99 ? 3 : 2;
    const ratio = interpolate ? (t - a.t) / (b.t - a.t) : 0;
    for (let k = 0; k < out.length; k += stride) {
      const end = interpolate ? b.pts : a.pts;
      out[k] = rect.x + mix(a.pts[k], end[k], ratio) * rect.w / 1000;
      out[k + 1] = rect.y + mix(a.pts[k + 1], end[k + 1], ratio) * rect.h / 1000;
      if (stride === 3) out[k + 2] = mix(a.pts[k + 2], end[k + 2], ratio);
    }
    return out;
  };
}

function fades(frames, get) {
  const opacity = new Float32Array(frames.length);
  let edge = -Infinity;
  for (let i = 0; i < frames.length; i++) {
    if (!get(frames[i])) edge = frames[i].t;
    opacity[i] = Math.min(1, (frames[i].t - edge) / .14);
  }
  edge = Infinity;
  for (let i = frames.length - 1; i >= 0; i--) {
    if (!get(frames[i])) edge = frames[i].t;
    opacity[i] = Math.min(opacity[i], (edge - frames[i].t) / .14);
  }
  return opacity;
}

export function makeTracker(canvas, video, tracks, sig, events, cuts) {
  const ctx = canvas.getContext('2d');
  const { frames = [], face_parts: parts = {}, pose_conn = [], hand_conn = [] } = tracks;
  const mesh = ['oval', 'lbrow', 'rbrow', 'leye', 'reye', 'lips', 'nose'].flatMap(name => parts[name] || []);
  const ids = name => [...new Set((parts[name] || []).flat())];
  const eyes = [ids('liris'), ids('riris')], mouth = ids('lips'), brow = ids('lbrow'), oval = ids('oval');
  const gx = median(sig.gaze_x), gy = median(sig.gaze_y);
  const fps = tracks.sample_fps || 15;
  function layer(get) {
    return { sample: stream(frames, get, cuts, fps), fade: fades(frames, get) };
  }
  const face = layer(f => f.f), pose = layer(f => f.p);
  const hands = [...new Set(frames.flatMap(f => (f.h || []).map(h => h.side)))]
    .map(side => layer(f => f.h?.find(h => h.side === side)?.pts));
  const pulses = events.filter(e => ['face', 'eyes', 'voice', 'hands', 'body'].includes(e.lane)
    && !e.articulation_possible && copy(e.label))
    .map(e => ({ t: e.apex ?? e.t0, name: copy(e.label), lane: e.lane, key: e.channel || e.type }))
    .sort((a, b) => a.t - b.t);
  const rect = {};
  let width = 0, height = 0;
  function resize() {
    const dpr = window.devicePixelRatio || 1;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.font = '600 13px system-ui';
    const ratio = video.videoWidth / video.videoHeight || 16 / 9;
    rect.w = Math.min(width, height * ratio);
    rect.h = Math.min(width / ratio, height);
    rect.x = (width - rect.w) / 2;
    rect.y = (height - rect.h) / 2;
  }
  function line(x, y, u, v) {
    ctx.moveTo(x, y);
    ctx.lineTo(u, v);
  }
  function circle(x, y, r) {
    ctx.moveTo(x + r, y);
    ctx.arc(x, y, r, 0, tau);
  }
  function center(points, indices, axis) {
    let sum = 0;
    for (const k of indices) sum += points[k * 2 + axis];
    return sum / indices.length;
  }
  function chip(text, x, y, accent) {
    const w = ctx.measureText(text).width + 18;
    x = clamp(x, 4, width - w - 4);
    y = clamp(y, 4, height - 26);
    ctx.fillStyle = accent ? 'rgba(0,83,170,.92)' : 'rgba(11,11,13,.8)';
    ctx.beginPath();
    ctx.roundRect(x, y, w, 22, 6);
    ctx.fill();
    ctx.fillStyle = white;
    ctx.fillText(text, x + 9, y + 16);
  }
  // Joints near or past the frame edge are guesses (close-ups crop the body): hide them.
  function seen(p, k) {
    const x = p[k * 3], y = p[k * 3 + 1], m = 6;
    return x > rect.x + m && x < rect.x + rect.w - m && y > rect.y + m && y < rect.y + rect.h - m
      ? clamp((p[k * 3 + 2] - 4) / 5, 0, 1) : 0;
  }
  function skeleton(p, alpha) {
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = blue;
    for (const [a, b] of pose_conn) {
      if (a < 11 || b < 11) continue;
      const confidence = Math.min(seen(p, a), seen(p, b));
      if (!confidence) continue;
      ctx.globalAlpha = alpha * .6 * confidence;
      ctx.beginPath();
      line(p[a * 3], p[a * 3 + 1], p[b * 3], p[b * 3 + 1]);
      ctx.stroke();
    }
    ctx.strokeStyle = white;
    ctx.lineWidth = 1.2;
    for (let k = 11; k < p.length / 3; k++) {
      const confidence = seen(p, k);
      if (!confidence) continue;
      ctx.globalAlpha = alpha * .75 * confidence;
      ctx.beginPath();
      circle(p[k * 3], p[k * 3 + 1], 2.5);
      ctx.stroke();
    }
  }
  function contours(f, alpha, detail, signal) {
    ctx.strokeStyle = white;
    ctx.lineWidth = 1;
    ctx.globalAlpha = alpha * .35;
    ctx.beginPath();
    for (const [a, b] of mesh) line(f[a * 2], f[a * 2 + 1], f[b * 2], f[b * 2 + 1]);
    ctx.stroke();
    if (detail) {
      ctx.fillStyle = white;
      ctx.globalAlpha = alpha * .68;
      ctx.beginPath();
      for (let k = 0; k < f.length; k += 10) circle(f[k], f[k + 1], 1.35);
      ctx.fill();
    }
    let x = width, y = height, u = 0, v = 0;
    for (const k of oval) {
      x = Math.min(x, f[k * 2]); y = Math.min(y, f[k * 2 + 1]);
      u = Math.max(u, f[k * 2]); v = Math.max(v, f[k * 2 + 1]);
    }
    if (u <= x || v <= y) return;
    const span = v - y, pad = Math.max(6, .07 * span), arm = clamp(.12 * span, 9, 20);
    x -= pad; u += pad; y -= pad; v += pad;
    ctx.globalAlpha = alpha * .95;
    ctx.strokeStyle = blue;
    ctx.lineWidth = 2;
    ctx.shadowColor = 'rgba(10,132,255,.55)';
    ctx.shadowBlur = 8;
    ctx.beginPath();
    for (const a of [x, u]) for (const b of [y, v]) {
      ctx.moveTo(a + (a === x ? arm : -arm), b);
      ctx.lineTo(a, b);
      ctx.lineTo(a, b + (b === y ? arm : -arm));
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
    chip('FACE', x, y >= 30 ? y - 27 : v + 5, true);
    ctx.globalAlpha = alpha * .85 * clamp(1 - signal('blink') * 1.7, 0, 1);
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    for (const eye of eyes) {
      if (!eye.length) continue;
      const cx = center(f, eye, 0), cy = center(f, eye, 1);
      const r = Math.hypot(f[eye[0] * 2] - cx, f[eye[0] * 2 + 1] - cy);
      circle(cx, cy, Math.max(2, r));
      if (!detail) continue;
      const dx = clamp(signal('gaze_x', gx) - gx, -.6, .6) * span * .45;
      const dy = clamp(gy - signal('gaze_y', gy), -.6, .6) * span * .45;
      if (Math.hypot(dx, dy) > r) {
        line(cx, cy, cx + dx, cy + dy);
        circle(cx + dx, cy + dy, 1.5);
      }
    }
    ctx.stroke();
  }
  function draw(t, preset) {
    ctx.clearRect(0, 0, width, height);
    if (preset === 'Clean' || !frames.length || !width) return;
    const i = indexAt(frames, t);
    if (i < 0) return;
    const j = Math.min(i + 1, frames.length - 1);
    const ratio = i === j ? 0 : (t - frames[i].t) / (frames[j].t - frames[i].t);
    const opacity = layer => mix(layer.fade[i], layer.fade[j], ratio);
    const signal = (key, fallback = 0) => mix(sig[key]?.[i] ?? fallback, sig[key]?.[j] ?? fallback, ratio);
    const detail = preset === 'Detail';
    const p = pose.sample(t, rect), f = face.sample(t, rect);
    // In close-ups the body is cropped and pose landmarks are guesses: show the skeleton
    // only when the face takes up less than about a third of the frame height.
    let faceSpan = 0;
    if (f && oval.length) {
      let top = Infinity, bottom = -Infinity;
      for (const k of oval) { top = Math.min(top, f[k * 2 + 1]); bottom = Math.max(bottom, f[k * 2 + 1]); }
      faceSpan = (bottom - top) / rect.h;
    }
    if (p && faceSpan < .33) skeleton(p, opacity(pose) * clamp((.33 - faceSpan) / .06, 0, 1));
    let palm;
    for (const hand of hands) {
      const h = hand.sample(t, rect);
      if (!h) continue;
      palm = h;
      ctx.strokeStyle = white;
      ctx.globalAlpha = opacity(hand) * .62;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const [a, b] of hand_conn) line(h[a * 2], h[a * 2 + 1], h[b * 2], h[b * 2 + 1]);
      ctx.stroke();
    }
    if (f) contours(f, opacity(face), detail, signal);
    let count = 0;
    for (let k = indexAt(pulses, t); k >= 0 && count < 2; k--) {
      const e = pulses[k], phase = (t - e.t) / .4;
      if (phase >= 1) break;
      let x, y;
      if (e.lane === 'hands') {
        if (palm) { x = palm[18]; y = palm[19]; }
      } else if (f) {
        const region = /brow/.test(e.key) ? brow : e.lane === 'eyes' ? eyes[0] : e.lane === 'body' ? oval : mouth;
        x = center(f, region, 0); y = center(f, region, 1);
      }
      if (Number.isFinite(x) && !reduced.matches) {
        ctx.globalAlpha = .9 * (1 - phase);
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = e.lane === 'voice' || e.lane === 'hands' ? white : blue;
        ctx.beginPath();
        circle(x, y, 6 + 22 * phase);
        ctx.stroke();
      }
      ctx.globalAlpha = Math.min(1, (1 - phase) * 4);
      chip(e.name, 12, 12 + count++ * 26);
    }
    ctx.globalAlpha = 1;
  }
  return { draw, resize };
}
