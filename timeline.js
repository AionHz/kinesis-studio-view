import { clamp, levels, colors } from './readout.js';

export function fmt(t) {
  return Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
}

function plot(canvas, paint) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  const dpr = devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  paint(ctx, w, h);
}

function trace(canvas, times, values, duration) {
  let min = Infinity, max = -Infinity;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  plot(canvas, (ctx, w, h) => {
    ctx.strokeStyle = '#0a84ff';
    ctx.lineWidth = 1.25;
    let connected = false;
    ctx.beginPath();
    // Preserve short peaks when several signal samples occupy the same pixel.
    let last = -1, low, high;
    function flush() {
      if (last < 0) return;
      if (connected) ctx.lineTo(last, low);
      else ctx.moveTo(last, low);
      ctx.lineTo(last, high);
      connected = true;
    }
    values.forEach((v, i) => {
      if (!Number.isFinite(v)) { flush(); last = -1; connected = false; return; }
      const x = Math.round(times[i] / duration * w);
      const y = max === min ? h / 2 : h - 3 - (v - min) / (max - min) * (h - 6);
      if (x !== last) { flush(); last = x; low = high = y; }
      low = Math.min(low, y);
      high = Math.max(high, y);
    });
    flush();
    ctx.stroke();
  });
}

const definitions = [
  ['Pitch', 'f0_hz'], ['Loudness', 'loudness_dbfs'], ['Blink', 'blink'],
  ['Gaze', 'gaze_x'], ['Motion', 'motion_energy'], ['Pulse', 'hr_bpm'],
];

export function makeTimeline($, seek, pause, resume, jump) {
  const scrub = $('scrub'), lanes = $('lanes'), charts = $('charts'), tip = $('tip');
  let duration, readout, sig, dragging = false, playing = false, width, bounds, pointer;
  let graphs = [];
  function draw() {
    if (!duration) return;
    width = scrub.clientWidth;
    plot($('ribbon'), (ctx, w, h) => {
      // Smooth flame ribbon: one curve per run of covered windows, coloured by level along x.
      const runs = [];
      let run = null;
      for (const win of readout.windows) {
        const n = levels.indexOf(win.level);
        if (n < 0) { run = null; continue; }
        if (!run || win.t0 - run.at(-1).t1 > .5) runs.push(run = []);
        run.push({ t0: win.t0, t1: Math.min(duration, win.t1), n });
      }
      const X = t => t / duration * w, Y = n => h - 2 - (n + 1) * (h - 8) / 5;
      ctx.fillStyle = 'rgba(255,255,255,.05)';
      ctx.fillRect(0, h - 2, w, 2);
      for (const r of runs) {
        const pts = r.map(s => [X((s.t0 + s.t1) / 2), Y(s.n), s.n]);
        pts.unshift([X(r[0].t0), pts[0][1], r[0].n]);
        pts.push([X(r.at(-1).t1), pts.at(-1)[1], r.at(-1).n]);
        const x0 = pts[0][0], x1 = pts.at(-1)[0];
        if (x1 - x0 < 1) continue;
        const grad = ctx.createLinearGradient(x0, 0, x1, 0);
        for (const [x, , n] of pts) grad.addColorStop(clamp((x - x0) / (x1 - x0), 0, 1), colors[n]);
        ctx.beginPath();
        ctx.moveTo(x0, h);
        ctx.lineTo(x0, pts[0][1]);
        for (let k = 1; k < pts.length; k++) {
          const [px, py] = pts[k - 1], [x, y] = pts[k], mx = (px + x) / 2;
          ctx.bezierCurveTo(mx, py, mx, y, x, y);
        }
        ctx.lineTo(x1, h);
        ctx.closePath();
        ctx.globalAlpha = .28;
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.moveTo(x0, pts[0][1]);
        for (let k = 1; k < pts.length; k++) {
          const [px, py] = pts[k - 1], [x, y] = pts[k], mx = (px + x) / 2;
          ctx.bezierCurveTo(mx, py, mx, y, x, y);
        }
        ctx.lineWidth = 1.75;
        ctx.strokeStyle = grad;
        ctx.stroke();
      }
    });
    for (const { canvas, key } of graphs) trace(canvas, sig.t, sig[key], duration);
    const divisions = width > 500 ? 6 : 4;
    $('ruler').replaceChildren(...Array.from({ length: divisions + 1 }, (_, i) => {
      const time = document.createElement('time');
      time.textContent = fmt(duration * i / divisions);
      return time;
    }));
  }
  function set(model, signals, length) {
    readout = model;
    sig = signals;
    duration = length;
    graphs = [];
    scrub.setAttribute('aria-valuemax', duration);
    $('markers').replaceChildren(...model.moments.map(m => {
      const marker = document.createElement('i');
      marker.style.left = m.t / duration * 100 + '%';
      return marker;
    }));
    for (const panel of [lanes, charts]) {
      panel.replaceChildren();
      for (const [name, key] of definitions) {
        if (!sig.t || !sig[key]?.some(Number.isFinite)) continue;
        const row = document.createElement('div'), canvas = document.createElement('canvas');
        row.className = 'trace';
        const title = document.createElement('span');
        title.textContent = name;
        row.append(title, canvas);
        panel.append(row);
        graphs.push({ canvas, key });
      }
      if (!panel.childElementCount) panel.textContent = 'No signal samples available.';
    }
    draw();
  }
  function preview(e) {
    const x = clamp(e.clientX - bounds.left, 0, bounds.width);
    const t = x / bounds.width * duration;
    const moment = readout.moments.find(m => Math.abs(m.t - t) * bounds.width / duration < 12);
    tip.hidden = false;
    tip.textContent = moment ? fmt(moment.t) + ' · ' + moment.reason : fmt(t);
    tip.style.left = clamp(x, 0, bounds.width) + 'px';
    tip.style.transform = 'translateX(-' + x / bounds.width * 100 + '%)';
    return { t, moment };
  }
  scrub.onpointerenter = () => { bounds = scrub.getBoundingClientRect(); };
  scrub.onpointerdown = e => {
    if (!duration || e.button !== 0) return;
    bounds = scrub.getBoundingClientRect();
    pointer = e.clientX;
    dragging = true;
    playing = pause();
    scrub.setPointerCapture(e.pointerId);
    seek(preview(e).t);
  };
  scrub.onpointermove = e => {
    if (!duration || !bounds) return;
    const { t } = preview(e);
    if (dragging) seek(t);
  };
  scrub.onpointerleave = () => { if (!dragging) tip.hidden = true; };
  scrub.onpointerup = e => {
    if (!dragging) return;
    dragging = false;
    const { t, moment } = preview(e);
    tip.hidden = true;
    if (moment && Math.abs(e.clientX - pointer) < 5) jump(moment.t);
    else { seek(t); if (playing) resume(); }
  };
  scrub.onlostpointercapture = () => {
    if (!dragging) return;
    dragging = false;
    tip.hidden = true;
    if (playing) resume();
  };
  $('more').onclick = () => {
    lanes.hidden = !lanes.hidden;
    $('more').textContent = lanes.hidden ? '+ Signals' : '− Signals';
    $('more').setAttribute('aria-expanded', !lanes.hidden);
    draw();
  };
  new ResizeObserver(draw).observe(scrub);
  function update(t) {
    if (!duration) return;
    const fraction = clamp(t / duration, 0, 1);
    $('needle').style.transform = 'translate3d(' + fraction * width + 'px,0,0)';
    charts.style.setProperty('--position', fraction * 100 + '%');
    if (scrub.getAttribute('aria-valuenow') !== String(Math.floor(t))) {
      scrub.setAttribute('aria-valuenow', Math.floor(t));
      scrub.setAttribute('aria-valuetext', fmt(t));
    }
  }
  return { set, draw, update };
}
