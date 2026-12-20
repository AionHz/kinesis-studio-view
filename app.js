/* Kinesis Studio viewer. Plain JS, no build step. */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const LANE_COLOR = { eyes: "var(--eyes)", face: "var(--face)", hands: "var(--hands)", body: "var(--body)", voice: "var(--voice)", words: "var(--words)", congruence: "var(--sync)" };
const CSS = getComputedStyle(document.documentElement);
const col = (name) => CSS.getPropertyValue(`--${name}`).trim();
const BS_NAMES = {
  browDownLeft: "Brow down L", browDownRight: "Brow down R", browInnerUp: "Inner brow up", browOuterUpLeft: "Outer brow up L",
  browOuterUpRight: "Outer brow up R", cheekSquintLeft: "Cheek raise L", cheekSquintRight: "Cheek raise R", eyeBlinkLeft: "Eye closed L",
  eyeBlinkRight: "Eye closed R", eyeSquintLeft: "Eye squint L", eyeSquintRight: "Eye squint R", eyeWideLeft: "Eye wide L", eyeWideRight: "Eye wide R",
  jawOpen: "Jaw open", mouthPressLeft: "Lip press L", mouthPressRight: "Lip press R", mouthRollLower: "Lower lip tuck", mouthRollUpper: "Upper lip tuck",
  mouthSmileLeft: "Smile L", mouthSmileRight: "Smile R", mouthFrownLeft: "Corner down L", mouthFrownRight: "Corner down R", noseSneerLeft: "Nose wrinkle L",
  noseSneerRight: "Nose wrinkle R", mouthPucker: "Pucker", mouthFunnel: "Funnel", mouthShrugLower: "Chin raise", mouthShrugUpper: "Upper lip raise",
  mouthStretchLeft: "Lip stretch L", mouthStretchRight: "Lip stretch R", mouthDimpleLeft: "Dimple L", mouthDimpleRight: "Dimple R",
  mouthLowerDownLeft: "Lower lip down L", mouthLowerDownRight: "Lower lip down R", mouthUpperUpLeft: "Upper lip up L", mouthUpperUpRight: "Upper lip up R",
  mouthLeft: "Mouth to left", mouthRight: "Mouth to right", mouthClose: "Mouth close", jawForward: "Jaw forward", jawLeft: "Jaw left", jawRight: "Jaw right",
  cheekPuff: "Cheek puff", eyeLookDownLeft: "Look down L", eyeLookDownRight: "Look down R", eyeLookUpLeft: "Look up L", eyeLookUpRight: "Look up R",
  eyeLookInLeft: "Look in L", eyeLookInRight: "Look in R", eyeLookOutLeft: "Look out L", eyeLookOutRight: "Look out R",
};
const SKIP_BS = /^eyeLook/; // shown in the gaze dial instead

const S = { clips: [], clip: null, tracks: null, sig: null, ev: null, tr: null, notes: {}, noteKey: null, layers: new Set(["face", "eyes", "body", "hands", "chips"]), base: {} };
const video = $("#video"), canvas = $("#overlay"), ctx = canvas.getContext("2d");

const fmt = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const getJSON = (u) => fetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null);
let staticSite = false;
async function listClips() {
  const clips = await getJSON("api/clips");
  if (clips) return clips;
  const manifest = await getJSON("clips.json");
  staticSite = !!manifest;
  return manifest;
}

/* ---------------------------------------------------------------- library */
async function loadLibrary(fresh, restore) {
  S.clips = fresh || (await listClips()) || [];
  $("#clipCount").textContent = S.clips.length ? `· ${S.clips.length}` : "";
  $("#clipList").innerHTML = S.clips.map((c) => `
    <a class="clip" href="#${esc(c.id)}" data-id="${esc(c.id)}">
      <img src="library/${esc(c.id)}/thumb.jpg" alt="" onerror="this.style.visibility='hidden'">
      <div><div class="t">${esc(c.title)}</div>
      <div class="m">${c.status === "ready" ? `${fmt(c.duration)} · ${c.moment_count} moments` : `<span class="badge busy">${esc(c.status)}</span>`}
      ${c.has_notes?.length ? '<span class="badge read">read</span>' : ""}</div></div>
    </a>`).join("") || '<p class="none" style="padding:8px">Nothing analysed yet.</p>';
  $("#mobileClips").innerHTML = S.clips.map(c => `<option value="${esc(c.id)}" ${c.status === "ready" ? "" : "disabled"}>${esc(c.title)}</option>`).join("");
  route(restore);
}

$("#mobileClips").onchange = e => { location.hash = e.target.value; };
function route(restore) {
  // #<clip-id> or #<clip-id>@<seconds> (deep link to a moment)
  const [rawId, at] = decodeURIComponent(location.hash.slice(1)).split("@");
  const id = rawId || restore?.id || S.clips.find((c) => c.status === "ready")?.id;
  $$(".clip").forEach((a) => a.classList.toggle("on", a.dataset.id === id));
  $("#mobileClips").value = id || "";
  if (id && (id !== S.clip?.id || restore)) loadClip(id, restore?.id === id ? restore.time : at);
  else if (at && S.clip) seek(+at);
}
window.addEventListener("hashchange", () => route());

async function loadClip(id, start) {
  const meta = S.clips.find((c) => c.id === id);
  if (!meta || meta.status !== "ready") return;
  const base = `library/${encodeURIComponent(id)}/`;
  const [tracks, sig, ev, tr] = await Promise.all(["tracks", "signals", "events", "transcript"].map((n) => getJSON(base + n + ".json")));
  S.clip = meta; S.tracks = tracks; S.sig = sig; S.ev = ev; S.tr = tr; S.notes = {};
  for (const n of meta.has_notes || []) S.notes[n] = await getJSON(base + n + ".json");
  // preferred read: Astra (default brain) → other T3 reads → local
  const order = ["notes-astra", "notes"];
  S.noteKey = order.find((k) => S.notes[k]) || Object.keys(S.notes).find((k) => k !== "notes-local") || Object.keys(S.notes)[0] || null;
  S.base = {};
  for (const k of ["gaze_x", "gaze_y", "yaw", "pitch", "roll"]) S.base[k] = median(sig[k]);
  $("#empty").hidden = true; $("#player").hidden = false; $("#panel").hidden = false;
  $("#clipTitle").textContent = meta.title;
  document.title = `${meta.title} · Kinesis Studio`;
  video.src = base + "video.mp4";
  video.onloadedmetadata = start == null ? null : () => seek(+start);
  for (const o of $("#signalPick").options) o.disabled = o.value !== "look" && !sig[o.value];
  if ($("#signalPick").selectedOptions[0].disabled) $("#signalPick").value = "look";
  lastWord = -1;
  renderTimeline(); renderTranscript(); renderMoments(); renderRead(); renderReport(); renderBaseline();
  $$(".pane, #stage, #transcript").forEach(p => p.scrollTop = 0);
  tick(true);
}

function median(a) {
  const x = a.filter((v) => v != null).sort((p, q) => p - q);
  return x.length ? x[Math.floor(x.length / 2)] : 0;
}

/* ---------------------------------------------------------------- frame lookup */
function frameIndex(t) {
  const f = S.tracks.frames;
  let lo = 0, hi = f.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (f[m].t <= t) lo = m; else hi = m - 1; }
  if (lo + 1 < f.length && Math.abs(f[lo + 1].t - t) < Math.abs(f[lo].t - t)) lo++;
  return lo;
}

/* ---------------------------------------------------------------- overlay */
function videoRect() {
  const wrap = $("#videoWrap"), W = wrap.clientWidth, H = wrap.clientHeight;
  const vw = video.videoWidth || S.clip.width, vh = video.videoHeight || S.clip.height;
  const s = Math.min(W / vw, H / vh);
  return { x: (W - vw * s) / 2, y: (H - vh * s) / 2, w: vw * s, h: vh * s, W, H };
}

function drawOverlay(i) {
  const dpr = devicePixelRatio || 1, r = videoRect();
  if (canvas.width !== Math.round(r.W * dpr) || canvas.height !== Math.round(r.H * dpr)) {
    canvas.width = Math.round(r.W * dpr); canvas.height = Math.round(r.H * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, r.W, r.H);
  const rec = S.tracks.frames[i];
  const P = (x, y) => [r.x + (x / 1000) * r.w, r.y + (y / 1000) * r.h];
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  $("#noface").hidden = !!rec.f;

  if (rec.p && S.layers.has("body")) {
    const p = rec.p, pt = (k) => P(p[k * 3], p[k * 3 + 1]), vis = (k) => p[k * 3 + 2] >= 5;
    ctx.strokeStyle = col("body"); ctx.lineWidth = 3; ctx.globalAlpha = 0.85;
    for (const [a, b] of S.tracks.pose_conn) {
      if (a < 11 || b < 11 || !vis(a) || !vis(b)) continue;
      const [x1, y1] = pt(a), [x2, y2] = pt(b);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }
    ctx.fillStyle = col("body");
    for (let k = 11; k < 33; k++) if (vis(k)) { const [x, y] = pt(k); ctx.beginPath(); ctx.arc(x, y, 3.5, 0, 7); ctx.fill(); }
    ctx.globalAlpha = 1;
  }

  if (rec.f) {
    const f = rec.f, pt = (k) => P(f[k * 2], f[k * 2 + 1]);
    const parts = S.tracks.face_parts;
    if (S.layers.has("face")) {
      ctx.strokeStyle = col("face"); ctx.lineWidth = 1.4; ctx.globalAlpha = 0.9;
      for (const name of ["oval", "lips", "lbrow", "rbrow", "nose", "leye", "reye"]) {
        if ((name === "leye" || name === "reye") && S.layers.has("eyes")) continue;
        ctx.beginPath();
        for (const [a, b] of parts[name]) { const [x1, y1] = pt(a), [x2, y2] = pt(b); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    if (S.layers.has("eyes")) {
      ctx.strokeStyle = col("eyes"); ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (const name of ["leye", "reye", "liris", "riris"]) for (const [a, b] of parts[name]) { const [x1, y1] = pt(a), [x2, y2] = pt(b); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); }
      ctx.stroke();
      // gaze arrows from each iris (relative to this person's own centre)
      const gx = S.sig.gaze_x[i], gy = S.sig.gaze_y[i];
      if (gx != null && S.sig.blink[i] < 0.45) { // eyes closed → gaze is unreliable, no arrow
        const faceH = (Math.max(...oddVals(f)) - Math.min(...oddVals(f))) / 1000 * r.h;
        const cap = (v) => Math.max(-0.6, Math.min(0.6, v));
        const dx = cap(gx - S.base.gaze_x) * faceH * 0.5, dy = -cap(gy - S.base.gaze_y) * faceH * 0.5;
        for (const name of ["liris", "riris"]) {
          const ids = [...new Set(parts[name].flat())];
          const cx = ids.reduce((s, k) => s + pt(k)[0], 0) / ids.length, cy = ids.reduce((s, k) => s + pt(k)[1], 0) / ids.length;
          arrow(cx, cy, cx + dx, cy + dy, col("eyes"));
        }
      }
    }
  }

  if (rec.h && S.layers.has("hands")) {
    ctx.strokeStyle = col("hands"); ctx.fillStyle = col("hands"); ctx.lineWidth = 2;
    for (const h of rec.h) {
      const pt = (k) => P(h.pts[k * 2], h.pts[k * 2 + 1]);
      ctx.beginPath();
      for (const [a, b] of S.tracks.hand_conn) { const [x1, y1] = pt(a), [x2, y2] = pt(b); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); }
      ctx.stroke();
      for (const k of [4, 8, 12, 16, 20]) { const [x, y] = pt(k); ctx.beginPath(); ctx.arc(x, y, 3, 0, 7); ctx.fill(); }
    }
  }
}
const oddVals = (f) => f.filter((_, k) => k % 2);

function arrow(x1, y1, x2, y2, c) {
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (len < 3) return;
  const a = Math.atan2(y2 - y1, x2 - x1);
  ctx.strokeStyle = c; ctx.fillStyle = c; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - 7 * Math.cos(a - 0.45), y2 - 7 * Math.sin(a - 0.45));
  ctx.lineTo(x2 - 7 * Math.cos(a + 0.45), y2 - 7 * Math.sin(a + 0.45));
  ctx.closePath(); ctx.fill();
}

/* ---------------------------------------------------------------- timeline */
function pct(t) { return `${(Math.max(0, Math.min(t, S.clip.duration)) / S.clip.duration) * 100}%`; }

const arcColors = ["#75c6fd", "#bb9aff", "#ffb86e", "#68dfc1", "#fb91ad"];
const wordColors = { filler: "var(--filler)", hedge: "var(--hedge)", certainty: "var(--certainty)" };
function arcPhases() {
  return (currentNotes()?.report?.emotional_arc || [])
    .filter(a => Number.isFinite(a.t0) && Number.isFinite(a.t1))
    .map(a => ({ ...a, t0: Math.max(0, a.t0), t1: Math.min(a.t1, S.clip.duration) }))
    .filter(a => a.t1 > a.t0);
}
function renderTimeline() {
  $$(".cut", $("#lanes")).forEach(el => el.remove());
  $$(".lane[data-lane]").forEach((l) => (l.innerHTML = ""));
  const arc = $('.lane[data-lane="arc"]'), phases = arcPhases();
  arc.hidden = $(".arc-label").hidden = !phases.length;
  phases.forEach((a, i) => {
    const d = document.createElement("div");
    d.className = "ev";
    Object.assign(d.style, {left: pct(a.t0), width: pct(Math.min(a.t1, S.clip.duration)-a.t0), background: arcColors[i % arcColors.length]});
    d.dataset.t = a.t0;
    d.dataset.tip = JSON.stringify({title: a.label, time: fmt(a.t0) + "–" + fmt(a.t1)});
    arc.appendChild(d);
  });
  for (const t of S.clip.cuts || []) {
    const d = document.createElement("div");
    d.className = "cut"; d.style.left = pct(t); d.dataset.t = t;
    d.dataset.tip = JSON.stringify({title: "Shot change", time: fmt(t), detail: "Framing and visibility may change."});
    $("#lanes").appendChild(d);
  }
  const voice = $('.lane[data-lane="voice"]');
  voice.innerHTML = '<canvas id="voiceCanvas"></canvas>';
  for (const e of S.ev.events) {
    const lane = $(`.lane[data-lane="${e.lane}"]`);
    if (!lane) continue;
    const d = document.createElement("div");
    d.className = "ev";
    d.style.left = pct(e.t0);
    d.style.width = `calc(${pct(e.t1 - e.t0 + 0.0001)} )`;
    d.classList.toggle("pause-mark", e.type === "pause");
    d.style.background = wordColors[e.type] || (e.type === "pause" ? "var(--pause)" : LANE_COLOR[e.lane]);
    d.style.opacity = 0.45 + 0.5 * e.strength;
    d.dataset.tip = JSON.stringify({ title: e.label, time: `${fmt(e.t0)}–${fmt(e.t1)}`, detail: e.detail, words: e.words });
    d.dataset.t = e.t0;
    lane.appendChild(d);
  }
  const ml = $('.lane[data-lane="moments"]');
  for (const m of S.ev.moments) {
    const d = document.createElement("div");
    d.className = "ev"; d.style.left = pct(m.t0); d.style.width = pct(m.t1 - m.t0);
    d.style.background = `var(--${m.level})`; d.textContent = m.id;
    d.dataset.t = m.t0;
    d.dataset.tip = JSON.stringify({ title: `Moment ${m.id} · ${m.level}`, time: `${fmt(m.t0)}–${fmt(m.t1)}`, detail: `channels: ${m.lanes.join(", ")}` });
    ml.appendChild(d);
  }
  for (const n of currentNotes()?.moments || []) {
    const d = document.createElement("div");
    d.className = "ev"; d.style.left = pct(n.t0); d.style.width = pct((n.t1 ?? n.t0 + 2) - n.t0);
    Object.assign(d.style, { background: "transparent", border: "2px solid var(--voice)", top: "0", bottom: "0" });
    d.dataset.t = n.t0;
    d.dataset.tip = JSON.stringify({ title: `Read: ${n.title}`, time: fmt(n.t0), detail: n.observed });
    ml.appendChild(d);
  }
  drawSignal();
}

const lanesEl = $("#lanes"), tip = $("#tip");
lanesEl.addEventListener("click", (e) => {
  const t0 = e.target.dataset?.t;
  if (t0 != null) return seek(+t0);
  const r = lanesEl.getBoundingClientRect();
  seek(((e.clientX - r.left) / r.width) * S.clip.duration);
});
lanesEl.addEventListener("mousemove", (e) => {
  const d = e.target.dataset?.tip;
  if (!d) { tip.hidden = true; return; }
  const o = JSON.parse(d), r = lanesEl.getBoundingClientRect();
  tip.innerHTML = `<b>${esc(o.title)}</b><span class="muted">${esc(o.time)}</span>${o.detail ? `<div>${esc(o.detail)}</div>` : ""}${o.words ? `<div class="w">“${esc(o.words)}”</div>` : ""}`;
  tip.hidden = false;
  tip.style.left = `${Math.max(0, Math.min(e.clientX - r.left - 60, r.width - tip.offsetWidth))}px`;
  tip.style.top = "auto";
});
lanesEl.addEventListener("mouseleave", () => (tip.hidden = true));

function drawVoice() {
  const c = $("#voiceCanvas"), w = c.clientWidth, h = c.clientHeight, ratio = devicePixelRatio || 1;
  c.width = w * ratio; c.height = h * ratio;
  if (!S.sig.f0_hz) return;
  const g = c.getContext("2d");
  g.scale(ratio, ratio);
  const center = S.ev.baseline.f0_hz || 150;
  const x = i => w * S.sig.t[i] / S.clip.duration;
  g.fillStyle = col("level");
  g.globalAlpha = .48;
  S.sig.loudness_dbfs.forEach((v, i) => {
    if (v == null) return;
    const y = h * Math.max(0, Math.min(1, (v+70)/55));
    g.fillRect(x(i), h-y, Math.max(1, w/S.sig.t.length), y);
  });
  g.globalAlpha = 1; g.strokeStyle = col("voice"); g.lineWidth = 1.3; g.beginPath();
  let prev = false;
  S.sig.f0_hz.forEach((v, i) => {
    if (!v) { prev = false; return; }
    const y = h/2 - clamp(Math.log2(v/center)/.72) * (h/2-2);
    if (prev) g.lineTo(x(i), y);
    else { g.moveTo(x(i), y); g.lineTo(x(i)+.7, y); }
    prev = true;
  });
  g.stroke();
}

function drawSignal() {
  drawVoice();
  const c = $("#sigCanvas"), dpr = devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight;
  c.width = W * dpr; c.height = H * dpr;
  const g = c.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const key = $("#signalPick").value, s = S.sig, n = s.t.length;
  let vals;
  if (key === "look") vals = s.t.map((_, i) => s.yaw[i] == null ? null : Math.hypot((s.gaze_x[i] - S.base.gaze_x) * 40 + (s.yaw[i] - S.base.yaw), (s.gaze_y[i] - S.base.gaze_y) * 30 - (s.pitch[i] - S.base.pitch)));
  else vals = s[key];
  if (!vals) return;
  const v = vals.filter((x) => x != null);
  if (!v.length) return;
  let lo = Math.min(...v), hi = Math.max(...v);
  if (hi - lo < 1e-6) hi = lo + 1;
  const med = median(vals);
  const y = (val) => H - 4 - ((val - lo) / (hi - lo)) * (H - 8);
  g.strokeStyle = "rgba(255,255,255,.15)"; g.setLineDash([3, 3]);
  g.beginPath(); g.moveTo(0, y(med)); g.lineTo(W, y(med)); g.stroke(); g.setLineDash([]);
  g.strokeStyle = col("accent"); g.lineWidth = 1.2; g.beginPath();
  let pen = false;
  for (let i = 0; i < n; i++) {
    if (vals[i] == null) { pen = false; continue; }
    const x = (s.t[i] / S.clip.duration) * W;
    if (pen) g.lineTo(x, y(vals[i])); else g.moveTo(x, y(vals[i]));
    pen = true;
  }
  g.stroke();
}
$("#signalPick").addEventListener("change", drawSignal);
window.addEventListener("resize", () => { if (S.clip) { lastWord = -1; drawSignal(); tick(true); } });

/* ---------------------------------------------------------------- transcript */
function renderTranscript() {
  const words = S.tr?.words || [];
  const hot = (w) => S.ev.moments.some((m) => w.t1 >= m.t0 && w.t0 <= m.t1);
  $("#transcript").innerHTML = words.length
    ? words.map((w, k) => `<span data-k="${k}" data-t="${w.t0}" title="${esc((w.tags || []).join(", ").replaceAll("_", " "))}" class="${(w.tags || []).filter(tag => wordColors[tag]).join(" ")} ${hot(w) ? "hot" : ""} ${w.p < 0.5 ? "low" : ""}">${esc(w.w)}</span>`).join(" ")
    : `<span class="none">${S.tr ? "No speech found in this clip." : "Transcript unavailable."}</span>`;
}
$("#transcript").addEventListener("click", (e) => { if (e.target.dataset.t) seek(+e.target.dataset.t); });
let lastWord = -1;
function updateTranscript(t) {
  const words = S.tr?.words || [];
  let k = -1;
  for (let lo = 0, hi = words.length - 1; lo <= hi;) { const m = (lo + hi) >> 1; if (words[m].t0 <= t) { k = m; lo = m + 1; } else hi = m - 1; }
  if (k === lastWord) return;
  const box = $("#transcript");
  $$(".cur", box).forEach((x) => x.classList.remove("cur"));
  $$("span[data-k]", box).forEach((x) => x.classList.toggle("past", +x.dataset.k < k));
  const el = box.querySelector(`[data-k="${k}"]`);
  if (el) {
    el.classList.add("cur");
    const top = el.offsetTop - box.offsetTop;
    if (top < box.scrollTop || top > box.scrollTop + box.clientHeight - 30) box.scrollTop = top - 30;
  }
  lastWord = k;
}

/* ---------------------------------------------------------------- side panel */
function renderBaseline() {
  const b = S.ev.baseline, label = {
    f0_hz: "Pitch · Hz", loudness_dbfs: "Level · dBFS", words_sec: "Pace · words/s", hnr_db: "Harmonicity · dB", jitter_pct: "Jitter", shimmer_pct: "Shimmer",
    blink_rate_per_min: "Blinks / min", yaw_center: "Head turn centre", pitch_center: "Head tilt centre", brow_furrow: "Brow furrow (resting)",
    brow_raise: "Brow raise (resting)", lip_press: "Lip press (resting)", hands_visible_pct: "Hands in view", shoulder_gap: "Shoulder height",
  };
  $("#baseline").innerHTML = Object.entries(b).filter(([k]) => label[k]).map(([k, v]) =>
    `<dt>${label[k]}</dt><dd>${k.endsWith("pct") ? v + "%" : k.endsWith("center") ? v + "°" : v}</dd>`).join("")
    + `<dt>Face found</dt><dd>${S.clip.face_found_pct}% of frames</dd>`;
}

function updateNow(i, t) {
  const s = S.sig, rec = S.tracks.frames[i];
  const yaw = s.yaw[i], pitch = s.pitch[i], roll = s.roll[i];
  if (yaw != null) {
    const dy = yaw - S.base.yaw, dp = pitch - S.base.pitch;
    const hx = clamp(dy / 25) * 40, hy = clamp(dp / 20) * 40; // viewer's side: their left = viewer's right
    const gx = clamp(((s.gaze_x[i] - S.base.gaze_x) * 40 + dy) / 40) * 44, gy = clamp((-(s.gaze_y[i] - S.base.gaze_y) * 30 + dp) / 30) * 44;
    $("#headDot").setAttribute("cx", hx); $("#headDot").setAttribute("cy", hy);
    $("#gazeDot").setAttribute("cx", gx); $("#gazeDot").setAttribute("cy", gy);
    const side = (v, a, b) => (Math.abs(v) < 4 ? "centre" : `${Math.abs(v).toFixed(0)}° ${v > 0 ? a : b}`);
    $("#headKv").innerHTML = `<dt>Turn</dt><dd>${side(dy, "their left", "their right")}</dd><dt>Tilt</dt><dd>${side(dp, "down", "up")}</dd>
      <dt>Lean</dt><dd>${side(roll - S.base.roll, "to their left", "to their right")}</dd><dt>Eyes</dt><dd>${s.blink[i] > 0.45 ? "closed / blink" : "open"}</dd>`;
  } else {
    $("#headKv").innerHTML = '<dt>Face</dt><dd class="muted">not visible</dd>';
  }
  const bs = Object.entries(rec.bs || {}).filter(([k]) => !SKIP_BS.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 7);
  $("#bsBars").innerHTML = bs.length ? bs.map(([k, v]) => `<div class="b"><span>${esc(BS_NAMES[k] || k)}</span><div class="track"><div class="fill" style="width:${v * 100}%"></div></div><span class="n">${Math.round(v * 100)}</span></div>`).join("") : '<p class="none">Neutral / no face.</p>';

  $("#voiceCard").hidden = !s.voiced;
  if (s.voiced) {
    const value = (key, unit) => s[key]?.[i] == null ? "—" : s[key][i].toFixed(1) + " " + unit;
    $("#voiceNow").innerHTML = `<dt>Pitch</dt><dd>${s.voiced[i] ? value("f0_hz", "Hz") : "Unvoiced"}</dd>
      <dt>Level</dt><dd>${value("loudness_dbfs", "dBFS")}</dd><dt>Pace</dt><dd>${value("words_sec", "words/s")}</dd>`;
  }
  const act = activeEvents(t);
  $("#activeEvents").innerHTML = act.length ? act.map((e) => `<div class="a"><i style="background:${LANE_COLOR[e.lane]}"></i><div>${esc(e.label)}<small>${esc(e.detail)}</small></div></div>`).join("") : '<p class="none">Nothing unusual against their baseline.</p>';
  $("#chips").innerHTML = S.layers.has("chips") ? act.slice(0, 5).map((e) => `<div class="chip" style="border-color:${LANE_COLOR[e.lane]}"><i style="background:${LANE_COLOR[e.lane]}"></i>${esc(e.label)}</div>`).join("") : "";
  $$(".moment").forEach((m) => m.classList.toggle("cur", t >= +m.dataset.t0 && t <= +m.dataset.t1));
}
const clamp = (v) => Math.max(-1, Math.min(1, v));
const activeEvents = (t) => S.ev.events.filter((e) => t >= e.t0 - 0.1 && t <= e.t1 + 0.35 && e.type !== "nod");

function currentNotes() { return S.noteKey ? S.notes[S.noteKey] : null; }

function renderMoments() {
  const notes = currentNotes();
  const byId = Object.fromEntries(S.ev.events.map((e) => [e.id, e]));
  let html = "";
  if (notes?.moments?.length) {
    html += `<div class="sec-label">The read · ${esc(notes.author || S.noteKey)}</div>`;
    html += notes.moments.map((n) => `
      <div class="moment note" data-t0="${+n.t0}" data-t1="${+(n.t1 ?? (+n.t0 + 3))}">
        <div class="h"><b>${esc(n.title)}</b><span class="tm">${fmt(n.t0)}</span></div>
        ${row("Channels", Array.isArray(n.channels) ? n.channels.join(" · ") : n.channels)}
        ${row("Observed", n.observed)}${row("Evidence", n.research)}${rowList("Could mean", n.could_mean)}${rowList("Also could be", n.also_could_be)}
        <div class="row"><span class="conf">confidence: ${esc(n.confidence || "?")}</span></div>
      </div>`).join("");
  }
  html += `<div class="sec-label">Engine moments · ${S.ev.moments.length}</div>`;
  html += S.ev.moments.map((m) => {
    const evs = m.events.map((id) => byId[id]).filter(Boolean);
    const said = evs.map((e) => e.words).sort((a, b) => b.length - a.length)[0] || "";
    return `<div class="moment" data-t0="${m.t0}" data-t1="${m.t1}">
      <div class="h"><span class="lvl ${m.level}">${m.level}</span><b>${m.id}</b><span class="tm">${fmt(m.t0)}–${fmt(m.t1)}</span></div>
      ${said ? `<div class="said">“${esc(said)}”</div>` : ""}
      <ul>${dedupe(evs.map((e) => e.label)).map((l) => `<li>${esc(l)}</li>`).join("")}</ul>
      <div class="lanes-row">${m.lanes.map((l) => `<span style="background:${LANE_COLOR[l]}" title="${l}"></span>`).join("")}</div>
    </div>`;
  }).join("");
  $("#momentList").innerHTML = html;
}
const row = (k, v) => (v ? `<div class="row"><b>${k}</b>${esc(v)}</div>` : "");
const rowList = (k, v) => (v?.length ? `<div class="row"><b>${k}</b><ul>${v.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : "");
const dedupe = (a) => [...new Set(a)];
$("#momentList").addEventListener("click", (e) => { const m = e.target.closest(".moment"); if (m) seek(+m.dataset.t0); });

function renderReport() {
  const notes = currentNotes(), r = notes?.report || {}, b = S.ev.baseline;
  const lex = S.tr?.lexical, counts = lex?.counts, events = S.ev.events;
  const count = type => events.filter(e => e.type === type).length;
  const links = events.filter(e => e.lane === "congruence");
  const phases = arcPhases();
  const metrics = [[b.f0_hz, "Hz · median"], [b.words_sec, "words / sec"], [lex?.word_count ?? S.tr?.words?.length, "words"]];
  if (!S.sig.voiced) metrics.splice(0, 2, [S.clip.moment_count, "moments"], [S.clip.face_found_pct + "%", "face visible"]);
  const sections = [
    ["voice", "Voice", b.f0_hz ? `${count("pitch_rise")} pitch rises and ${count("pitch_drop")} drops against this clip’s median. ${count("flat_pitch")} stretches of steady pitch and ${count("pause")} long pauses. Median voiced level was ${b.loudness_dbfs} dBFS.` : ""],
    ["words", "Words", counts ? `${counts.first_plural} plural first-person references (we, us, our) and ${counts.first_singular} singular (I, me, my). ${counts.negation} negations and ${counts.repeat} possible restarts.` : ""],
    ["face", "Face & gaze", `Face visible in ${S.clip.face_found_pct}% of frames. ${b.blink_rate_per_min} blinks per visible minute, with ${count("blink_burst")} bursts and ${count("brow_raise")} brow lifts.`],
    ["body", "Body & hands", `Hands visible in ${b.hands_visible_pct}% of frames. ${count("nod")} nods and ${count("shake")} side-to-side head movement${count("shake") === 1 ? "" : "s"} detected.`],
    ["congruence", "How the channels line up", lex && !links.length ? "No close matches passed the timing and visibility checks." : ""],
    ["communication_style", "Communication style", ""],
  ];
  const jump = (t, text, color) => `<button class="jump" data-t="${+t}" style="--mark:${color}"><time>${fmt(+t)}</time><span>${esc(text)}</span></button>`;
  const summary = r.key_takeaways?.length
    ? `<h3>Key takeaways</h3><ul>${r.key_takeaways.map(v => `<li>${esc(v)}</li>`).join("")}</ul>`
    : notes?.summary ? `<h3>Summary</h3><p>${esc(notes.summary)}</p>` : "";
  $("#reportPane").innerHTML = `
    <div class="report-head">
      <div class="eyebrow">${notes ? esc(notes.author || "Clip read") : "Measured overview"}</div>
      <h2>${esc(S.clip.title)}</h2>
      <div class="stats">${metrics.map(([value, unit]) => `<div><strong>${value ?? "—"}</strong>${unit}</div>`).join("")}</div>
    </div>
    ${summary ? `<article>${summary}</article>` : ""}
    ${phases.length ? `<article><h3>Emotional arc</h3>${phases.map((a, i) => jump(a.t0, a.label, arcColors[i % arcColors.length])).join("")}</article>` : ""}
    ${sections.map(([key, title, fallback]) => {
      const text = r[key] || fallback;
      let extra = "";
      if (key === "words" && lex) extra = `<div class="lexical">${Object.keys(wordColors).map(k =>
        `<span class="${k}" title="${lex.per_min[k]} per minute">${k} · ${counts[k]}</span>`).join("")}</div>`;
      if (key === "congruence") extra = links.map(e => jump(e.t0, e.detail, "var(--sync)")).join("");
      if (!text && !extra) return "";
      const color = LANE_COLOR[key] || "var(--accent)";
      return `<article><h3 style="--mark:${color}">${title}</h3>${text ? `<p>${esc(text)}</p>` : ""}${extra}</article>`;
    }).join("")}
    ${S.clip.cuts?.length ? `<article><h3>Shot changes</h3><div class="cut-links">${S.clip.cuts.map(t => `<button data-t="${+t}">${fmt(t)}</button>`).join("")}</div></article>` : ""}
    <article><h3>Reading limits</h3><p>${esc(notes?.caveats || "Word times are estimates. Editing, framing and recording quality can change the signals. Coinciding cues alone cannot tell us someone’s intent.")}</p>
    ${!notes?.report ? '<p class="hint">An authored report can add delivery style, takeaways and an emotional arc.</p>' : ""}</article>`;
}
$("#reportPane").addEventListener("click", e => {
  const target = e.target.closest("button[data-t]");
  if (!target) return;
  seek(+target.dataset.t);
  if (matchMedia("(max-width: 1100px)").matches) $("#videoWrap").scrollIntoView({block: "center"});
});

function renderRead() {
  const keys = Object.keys(S.notes);
  const n = currentNotes();
  const pane = $("#readPane");
  if (!n) {
    pane.innerHTML = `<div class="read card"><h3>No read yet</h3>
      <p>The engine has measured everything, but no AI has interpreted this clip yet.</p>
      <p class="muted">In T3, say <code>read clip ${esc(S.clip.id)}</code> and the crew (Astra by default) will write the read here.</p></div>`;
    return;
  }
  pane.innerHTML = `<div class="read">
    ${keys.length > 1 ? `<div class="src">${keys.map((k) => `<button data-k="${esc(k)}" class="${k === S.noteKey ? "on" : ""}">${esc(S.notes[k]?.author || k)}</button>`).join("")}</div>` : ""}
    <div class="card"><h3>Summary</h3><div class="by">${esc(n.author || "")}${n.created ? " · " + esc(n.created.slice(0, 16).replace("T", " ")) : ""}</div><p>${esc(n.summary)}</p></div>
    ${n.baseline ? `<div class="card"><h3>Baseline</h3><p>${esc(n.baseline)}</p></div>` : ""}
    ${n.caveats ? `<div class="card"><h3>Limits of this read</h3><p>${esc(n.caveats)}</p></div>` : ""}
    <p class="hint">AI interpretation of measured behaviour. Hypotheses, not facts about honesty or character.</p></div>`;
  $$(".src button", pane).forEach((b) => b.addEventListener("click", () => { S.noteKey = b.dataset.k; renderRead(); renderReport(); renderMoments(); renderTimeline(); }));
}

$$(".tabs button").forEach((b) => b.addEventListener("click", () => {
  $$(".tabs button").forEach((x) => x.classList.toggle("on", x === b));
  $$(".pane").forEach((p) => p.classList.toggle("on", p.dataset.pane === b.dataset.tab));
}));

/* ---------------------------------------------------------------- playback */
function seek(t) { video.currentTime = Math.max(0, Math.min(t, S.clip.duration - 0.05)); tick(true); }
let lastI = -1;
function tick(force) {
  if (!S.clip) return;
  const t = video.currentTime, i = frameIndex(t);
  $("#playhead").style.left = pct(t);
  $("#timeLabel").textContent = `${fmt(t)} / ${fmt(S.clip.duration)}`;
  if (i !== lastI || force) { drawOverlay(i); updateNow(i, t); lastI = i; }
  updateTranscript(t);
}
(function loop() { if (!video.paused) tick(); requestAnimationFrame(loop); })();
video.addEventListener("seeked", () => tick(true));
video.addEventListener("loadedmetadata", () => tick(true));
video.addEventListener("play", () => $("#playIcon").setAttribute("d", "M6 5h4v14H6zM14 5h4v14h-4z"));
video.addEventListener("pause", () => $("#playIcon").setAttribute("d", "M7 5v14l12-7z"));
$("#playBtn").addEventListener("click", () => (video.paused ? video.play() : video.pause()));
$("#rate").addEventListener("change", (e) => (video.playbackRate = +e.target.value));
$("#dimBtn").addEventListener("click", (e) => { e.currentTarget.classList.toggle("on"); $("#videoWrap").classList.toggle("dim"); });
$$(".layers button[data-layer]").forEach((b) => b.addEventListener("click", () => {
  b.classList.toggle("on");
  S.layers[b.classList.contains("on") ? "add" : "delete"](b.dataset.layer);
  tick(true);
}));
function jumpMoment(dir) {
  const t = video.currentTime, ms = S.ev.moments.map((m) => m.t0);
  const target = dir > 0 ? ms.find((x) => x > t + 0.3) : [...ms].reverse().find((x) => x < t - 0.3);
  if (target != null) seek(target);
}
$("#nextMoment").addEventListener("click", () => jumpMoment(1));
$("#prevMoment").addEventListener("click", () => jumpMoment(-1));
document.addEventListener("keydown", (e) => {
  if (!S.clip || e.target.closest("select,button")) return;
  const k = e.key;
  if (k === " ") { e.preventDefault(); video.paused ? video.play() : video.pause(); }
  else if (k === "ArrowRight") seek(video.currentTime + 2);
  else if (k === "ArrowLeft") seek(video.currentTime - 2);
  else if (k === ".") { video.pause(); seek(video.currentTime + 1 / 15); }
  else if (k === ",") { video.pause(); seek(video.currentTime - 1 / 15); }
  else if (k === "]") jumpMoment(1);
  else if (k === "[") jumpMoment(-1);
});

loadLibrary();
setInterval(async () => { // pick up new clips / new reads written from T3
  if (staticSite) return;
  const fresh = await listClips();
  if (!fresh) return;
  const sig = (l) => l.map((c) => c.id + c.status + (c.has_notes || []).join() + c.mtime).join("|");
  if (sig(fresh) !== sig(S.clips)) {
    await loadLibrary(fresh, S.clip && { id: S.clip.id, time: video.currentTime });
  }
}, 4000);
