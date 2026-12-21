/* Kinesis Studio viewer (v3). Plain HTML/CSS/JS, no build step. */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const CSS = getComputedStyle(document.documentElement);
const col = (name) => CSS.getPropertyValue(`--${name}`).trim();

const FAMILY_COLOR = {
  face: "var(--ch-face)",
  eyes: "var(--ch-face)",
  voice: "var(--ch-voice)",
  words: "var(--ch-voice)",
  body: "var(--ch-body)",
  hands: "var(--ch-body)",
  congruence: "var(--accent)",
  physio: "var(--ch-phys)",
  experimental: "var(--cue-neutral)",
  deception_cue: "var(--cue-neutral)",
};

const SPK_COLORS = ["#5cc8ff", "#f0b35a", "#5cd39a", "#a893f8", "#e6827c"];
const ARC_PALETTE = ["#3b6e8c", "#5b548a", "#7a5c3e", "#396f5d", "#4f627d"];
const WORD_CUES = new Set(["filler", "hedge", "certainty"]);

const BS_NAMES = {
  browDownLeft: "Brow lower L", browDownRight: "Brow lower R", browInnerUp: "Inner brow lift",
  browOuterUpLeft: "Outer brow lift L", browOuterUpRight: "Outer brow lift R",
  cheekSquintLeft: "Cheek raise L", cheekSquintRight: "Cheek raise R",
  eyeBlinkLeft: "Eye close L", eyeBlinkRight: "Eye close R",
  eyeSquintLeft: "Eye squint L", eyeSquintRight: "Eye squint R",
  eyeWideLeft: "Eye widen L", eyeWideRight: "Eye widen R",
  jawOpen: "Jaw open", mouthPressLeft: "Lip press L", mouthPressRight: "Lip press R",
  mouthRollLower: "Lower lip tuck", mouthRollUpper: "Upper lip tuck",
  mouthSmileLeft: "Smile corner L", mouthSmileRight: "Smile corner R",
  mouthFrownLeft: "Lip corner down L", mouthFrownRight: "Lip corner down R",
  noseSneerLeft: "Nose wrinkle L", noseSneerRight: "Nose wrinkle R",
  mouthPucker: "Lip pucker", mouthFunnel: "Lip funnel",
  mouthShrugLower: "Chin raise", mouthShrugUpper: "Upper lip lift",
  mouthStretchLeft: "Lip stretch L", mouthStretchRight: "Lip stretch R",
  mouthDimpleLeft: "Dimple L", mouthDimpleRight: "Dimple R",
  mouthLowerDownLeft: "Lower lip dep. L", mouthLowerDownRight: "Lower lip dep. R",
  mouthUpperUpLeft: "Upper lip up L", mouthUpperUpRight: "Upper lip up R",
  mouthLeft: "Mouth shift L", mouthRight: "Mouth shift R", mouthClose: "Lips closed",
  jawForward: "Jaw thrust", jawLeft: "Jaw shift L", jawRight: "Jaw shift R",
  cheekPuff: "Cheek puff",
};
const SKIP_BS = /^eyeLook/;

const S = {
  clips: [],
  clip: null,
  tracks: null,
  sig: null,
  ev: null,
  tr: null,
  notes: {},
  noteKey: null,
  preset: "smart",
  layers: new Set(["eyes", "chips"]),
  base: {},
  bsBase: {},
  momentSource: "curated", // "curated" | "engine" | "flashes"
  followMoments: true,
  tracksOpen: false,
  transcriptOpen: false,
  speakerFilter: "all",
  fullSummaryOpen: false,
  loop: null, // { t0, t1, label, prevRate }
};

const video = $("#video"), canvas = $("#overlay"), ctx = canvas.getContext("2d");

const clamp = (v, lo = -1, hi = 1) => Math.max(lo, Math.min(hi, v));
const fmt = (t) => {
  const s = Math.max(0, Number(t) || 0);
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
};
const fmtShort = (t) => {
  const s = Math.max(0, Math.round(Number(t) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const getJSON = (u) => fetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null);

let staticSite = false;
async function listClips() {
  const clips = await getJSON("api/clips");
  if (clips) { staticSite = false; return clips; }
  const manifest = await getJSON("clips.json");
  staticSite = !!manifest;
  return manifest;
}

function median(arr) {
  if (!Array.isArray(arr)) return 0;
  const x = arr.filter((v) => v != null && Number.isFinite(v)).sort((p, q) => p - q);
  return x.length ? x[Math.floor(x.length / 2)] : 0;
}

function eventFamilyColor(e) {
  if (e.type === "micro_expression") return FAMILY_COLOR.face;
  if (e.family === "deception_cue" || e.type === "cue" || e.type === "cue_density") return FAMILY_COLOR.experimental;
  return FAMILY_COLOR[e.family] || FAMILY_COLOR[e.lane] || "var(--accent)";
}

const DEFAULT_CUE_ACCURACY_NOTE = "Non-diagnostic. No reliable single cue. Humans ≈54% accurate. Published ML examples ≈56–67% (DOLOS ≈56–58% across datasets, ≈67% within). These figures do not validate this meter.";
const DEFAULT_CUE_WEIGHTS_NOTE = "6 s windows vs personal median/MAD. Heuristic weights: planning 30%, distancing 25%, word/face contrast 20%, pitch 15%, facial tension 10%. Gaze, fidgeting, jitter and shimmer 0%. Missing channels contribute nothing. Scripts, emphasis and timing errors can all shift the score.";
const getCueAccuracyNote = (cm) => cm?.accuracy_note || DEFAULT_CUE_ACCURACY_NOTE;
const getCueWeightsNote = (cm) => cm?.weights_note || DEFAULT_CUE_WEIGHTS_NOTE;

/* ------------------------------------------------------------------ Library & Routing */
function setDrawer(open) {
  $("#libraryDrawer").hidden = !open;
  $("#drawerBackdrop").hidden = !open;
  $("#clipPickerBtn").setAttribute("aria-expanded", String(open));
}
$("#clipPickerBtn").addEventListener("click", () => setDrawer($("#libraryDrawer").hidden));
$("#drawerCloseBtn").addEventListener("click", () => setDrawer(false));
$("#drawerBackdrop").addEventListener("click", () => setDrawer(false));

$("#disclaimerBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  const pop = $("#disclaimerPop"), open = pop.hidden;
  pop.hidden = !open;
  $("#disclaimerBtn").setAttribute("aria-expanded", String(open));
});
$("#layersMenuBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  const pop = $("#layersPop"), open = pop.hidden;
  pop.hidden = !open;
  $("#layersMenuBtn").setAttribute("aria-expanded", String(open));
});
document.addEventListener("click", (e) => {
  if (!$("#disclaimerPop").hidden && !e.target.closest(".disclaimer-wrap")) {
    $("#disclaimerPop").hidden = true;
    $("#disclaimerBtn").setAttribute("aria-expanded", "false");
  }
  if (!$("#layersPop").hidden && !e.target.closest(".layers-menu-wrap")) {
    $("#layersPop").hidden = true;
    $("#layersMenuBtn").setAttribute("aria-expanded", "false");
  }
});

async function loadLibrary(fresh, restore) {
  S.clips = fresh || (await listClips()) || [];
  $("#drawerHelp").hidden = staticSite;
  $("#clipCount").textContent = S.clips.length ? `· ${S.clips.length}` : "";
  $("#clipCountBadge").textContent = S.clips.length > 1 ? `${S.clips.length}` : "";
  $("#clipCountBadge").hidden = S.clips.length <= 1;

  $("#clipList").innerHTML = S.clips.map((c) => `
    <a class="clip" href="#${esc(c.id)}" data-id="${esc(c.id)}">
      <img src="library/${esc(c.id)}/thumb.jpg" alt="" onerror="this.style.visibility='hidden'">
      <div>
        <div class="t">${esc(c.title)}</div>
        <div class="m">
          ${c.status === "ready"
            ? `<span>${fmtShort(c.duration)} · ${c.moment_count ?? 0} moments</span>`
            : `<span class="badge busy">${esc(c.status)}</span>`}
          ${c.has_notes?.length ? '<span class="badge read">Read</span>' : ""}
        </div>
      </div>
    </a>`).join("") || '<p class="none" style="padding:10px">No analysed clips yet.</p>';

  if (!S.clips.length) {
    $("#clipTitle").textContent = "No clips";
  }
  route(restore);
}

$("#clipList").addEventListener("click", (e) => {
  if (e.target.closest(".clip")) setDrawer(false);
});

let clipLoadSeq = 0;
let pendingClipId = null;
let liveDirty = true;
let lastChipsHtml = null;

function route(restore) {
  const [rawId, at] = decodeURIComponent(location.hash.slice(1)).split("@");
  const id = rawId || restore?.id || S.clips.find((c) => c.status === "ready")?.id;
  $$(".clip").forEach((a) => a.classList.toggle("on", a.dataset.id === id));
  const activeTargetId = pendingClipId || S.clip?.id;
  if (id && (id !== activeTargetId || restore)) {
    loadClip(id, restore?.id === id ? restore.time : at, restore);
  } else if (at != null && S.clip && !pendingClipId) {
    seek(+at);
  }
}
window.addEventListener("hashchange", () => route());

function computeBlendshapeBaselines(frames) {
  const nonZero = {};
  let faceFrames = 0;
  const step = Math.max(1, Math.floor((frames?.length || 1) / 600));
  for (let i = 0; i < (frames?.length || 0); i += step) {
    const fr = frames[i];
    if (!fr?.f) continue;
    faceFrames++;
    if (!fr.bs) continue;
    for (const [k, v] of Object.entries(fr.bs)) {
      if (SKIP_BS.test(k)) continue;
      (nonZero[k] || (nonZero[k] = [])).push(v);
    }
  }
  const base = {};
  if (!faceFrames) return base;
  const mid = Math.floor(faceFrames / 2);
  for (const [k, arr] of Object.entries(nonZero)) {
    const zeros = faceFrames - arr.length;
    if (mid < zeros) base[k] = 0;
    else {
      arr.sort((a, b) => a - b);
      base[k] = arr[mid - zeros] || 0;
    }
  }
  return base;
}

async function loadClip(id, start, restore) {
  const reqId = ++clipLoadSeq;
  const listMeta = S.clips.find((c) => c.id === id);
  if (!listMeta || listMeta.status !== "ready") {
    if (reqId === clipLoadSeq) pendingClipId = null;
    return;
  }
  pendingClipId = id;
  const base = `library/${encodeURIComponent(id)}/`;
  const [fileMeta, tracks, sig, ev, tr] = await Promise.all(
    ["meta", "tracks", "signals", "events", "transcript"].map((n) => getJSON(base + n + ".json"))
  );
  if (reqId !== clipLoadSeq) return;
  if (!tracks || !sig || !ev) {
    pendingClipId = null;
    return;
  }

  const nextClip = {
    ...(fileMeta || {}),
    ...listMeta,
    speakers: fileMeta?.speakers ?? listMeta.speakers,
    gait: fileMeta?.gait ?? listMeta.gait,
  };
  const noteNames = nextClip.has_notes || [];
  const noteEntries = await Promise.all(
    noteNames.map(async (n) => [n, await getJSON(base + n + ".json")])
  );
  if (reqId !== clipLoadSeq) return;

  const nextNotes = {};
  for (const [n, data] of noteEntries) {
    if (data) nextNotes[n] = data;
  }

  const prevId = S.clip?.id;
  const prevNoteKey = S.noteKey;
  const order = ["notes-astra", "notes"];
  const nextNoteKey = (restore && prevId === id && prevNoteKey && nextNotes[prevNoteKey])
    ? prevNoteKey
    : (order.find((k) => nextNotes[k])
      || Object.keys(nextNotes).find((k) => k !== "notes-local")
      || Object.keys(nextNotes)[0]
      || null);

  const nextBase = {};
  for (const k of ["gaze_x", "gaze_y", "yaw", "pitch", "roll", "hr_bpm", "motion_energy"]) {
    if (Array.isArray(sig[k])) nextBase[k] = median(sig[k]);
  }
  const nextBsBase = computeBlendshapeBaselines(tracks.frames);

  // Commit loaded clip state atomically
  pendingClipId = null;
  const sameRestore = Boolean(restore && prevId === id);
  if (!sameRestore) exitSlowMo(true);

  S.clip = nextClip;
  S.tracks = tracks;
  S.sig = sig;
  S.ev = ev;
  S.tr = tr;
  S.notes = nextNotes;
  S.noteKey = nextNoteKey;
  S.base = nextBase;
  S.bsBase = nextBsBase;

  if (!sameRestore) {
    S.speakerFilter = "all";
    S.fullSummaryOpen = false;
    S.momentSource = currentNotes()?.moments?.length ? "curated" : "engine";
  }

  $$(".clip").forEach((a) => a.classList.toggle("on", a.dataset.id === S.clip.id));
  $("#empty").hidden = true;
  $("#player").hidden = false;
  $("#panel").hidden = false;
  $("#clipTitle").textContent = S.clip.title;
  document.title = `${S.clip.title} · Kinesis Studio`;

  const nextSrc = base + "video.mp4";
  const sameSrc = video.getAttribute("src") === nextSrc;
  const targetStart = start != null && start !== "" && Number.isFinite(+start) ? +start : null;
  video.onloadedmetadata = () => {
    if (reqId !== clipLoadSeq) return;
    if (targetStart != null) seek(targetStart);
    else tick(true);
  };
  if (!sameSrc) {
    video.pause();
    video.src = nextSrc;
    video.load();
  } else if (video.readyState >= 1 && targetStart != null) {
    seek(targetStart);
  }

  lastWord = -1;
  lastI = -1;
  lastChipsHtml = null;
  liveDirty = true;
  renderSpeakers();
  populateSignalPicker(sameRestore);
  renderTimeline();
  renderTranscript();
  renderSummary();
  renderMoments();
  renderBaseline();

  if (!restore) {
    $$(".pane, #stage, #transcript").forEach((p) => (p.scrollTop = 0));
    window.scrollTo?.(0, 0);
  }
  tick(true);
  if (targetStart != null) syncMomentScroll(targetStart, true);
}

function currentNotes() { return S.noteKey ? S.notes[S.noteKey] : null; }

/* ------------------------------------------------------------------ Speaker Filter (v3) */
const SPEAKER_ACOUSTIC_KEYS = [
  "f0_hz", "loudness_dbfs", "words_sec", "hnr_db", "jitter_pct", "shimmer_pct", "voiced_pct",
];

function getSpeakers() {
  if (Array.isArray(S.clip?.speakers) && S.clip.speakers.length >= 2) {
    return S.clip.speakers.map((sp, i) => ({
      id: String(sp.id),
      label: sp.label || `Speaker ${sp.id}`,
      color: SPK_COLORS[i % SPK_COLORS.length],
    }));
  }
  const wordIds = [...new Set((S.tr?.words || []).map((w) => w.spk).filter((x) => x != null && x !== ""))];
  const baseIds = Object.keys(S.ev?.baseline?.by_speaker || {});
  const ids = wordIds.length >= 2 ? wordIds : (baseIds.length >= 2 ? baseIds : []);
  if (ids.length >= 2) {
    return ids.map((id, i) => ({
      id: String(id),
      label: `Speaker ${id}`,
      color: SPK_COLORS[i % SPK_COLORS.length],
    }));
  }
  return [];
}

function activeSpeakerLabel() {
  if (S.speakerFilter === "all") return null;
  return getSpeakers().find((s) => s.id === S.speakerFilter)?.label || `Speaker ${S.speakerFilter}`;
}

function activeBaseline() {
  const clipBase = S.ev?.baseline || {};
  if (S.speakerFilter !== "all") {
    const bySpk = clipBase.by_speaker;
    if (bySpk && typeof bySpk === "object") {
      const spkBase = bySpk[S.speakerFilter] || {};
      const merged = { ...clipBase };
      for (const k of SPEAKER_ACOUSTIC_KEYS) delete merged[k];
      return { ...merged, ...spkBase };
    }
  }
  return clipBase;
}

function scopedCueSeries() {
  const series = S.ev?.cue_meter?.series;
  if (!Array.isArray(series)) return [];
  if (S.speakerFilter === "all") return series;
  return series.filter((p) => String(p?.spk ?? "") === S.speakerFilter);
}

function eventMatchesSpeaker(e) {
  return S.speakerFilter === "all" || e?.spk == null || String(e.spk) === S.speakerFilter;
}

function syncHeaderHeightVar() {
  if (matchMedia("(max-width: 1040px)").matches) {
    const h = $("#topBar")?.offsetHeight || 50;
    document.documentElement.style.setProperty("--header-h", `${h}px`);
  } else {
    document.documentElement.style.setProperty("--header-h", "48px");
  }
}

function renderSpeakers() {
  const bar = $("#speakerBar"), spks = getSpeakers();
  if (spks.length < 2) {
    bar.hidden = true;
    bar.innerHTML = "";
    $("#spkVideoBadge").hidden = true;
    requestAnimationFrame(syncHeaderHeightVar);
    return;
  }
  bar.hidden = false;
  bar.innerHTML = [
    `<button type="button" class="spk-pill ${S.speakerFilter === "all" ? "on" : ""}" data-spk="all">All speakers</button>`,
    ...spks.map((sp) => `
      <button type="button" class="spk-pill ${S.speakerFilter === sp.id ? "on" : ""}" data-spk="${esc(sp.id)}">
        <i style="background:${sp.color}"></i>${esc(sp.label)}
      </button>`),
  ].join("");
  requestAnimationFrame(syncHeaderHeightVar);
}

$("#speakerBar").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-spk]");
  if (!btn || btn.dataset.spk === S.speakerFilter) return;
  S.speakerFilter = btn.dataset.spk;
  liveDirty = true;
  lastChipsHtml = null;
  renderSpeakers();
  applySpeakerFilter();
  renderSummary();
  renderBaseline();
  renderTimeline();
  tick(true);
});

function applySpeakerFilter() {
  const f = S.speakerFilter;
  $$(".spk-turn", $("#transcript")).forEach((el) => {
    el.classList.toggle("dim-spk", f !== "all" && el.dataset.spk !== f);
  });
  $$("span.w[data-spk]", $("#transcript")).forEach((el) => {
    el.classList.toggle("dim-spk", f !== "all" && el.dataset.spk !== f);
  });
}

/* ------------------------------------------------------------------ Frame Lookup & Video Overlay */
function frameIndex(t) {
  const f = S.tracks.frames;
  let lo = 0, hi = f.length - 1;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (f[m].t <= t) lo = m; else hi = m - 1;
  }
  if (lo + 1 < f.length && Math.abs(f[lo + 1].t - t) < Math.abs(f[lo].t - t)) lo++;
  return lo;
}

function videoRect() {
  const wrap = $("#videoWrap"), W = wrap.clientWidth, H = wrap.clientHeight;
  const vw = video.videoWidth || S.clip.width || 1280;
  const vh = video.videoHeight || S.clip.height || 720;
  const s = Math.min(W / vw, H / vh);
  return { x: (W - vw * s) / 2, y: (H - vh * s) / 2, w: vw * s, h: vh * s, W, H };
}

function setOverlayPreset(preset) {
  S.preset = preset;
  if (preset === "clean") S.layers = new Set();
  else if (preset === "smart") S.layers = new Set(["eyes", "chips"]);
  else if (preset === "full") S.layers = new Set(["face", "eyes", "body", "hands", "chips"]);
  syncOverlayButtons();
  tick(true);
}

function syncOverlayButtons() {
  $$("button[data-preset]").forEach((b) => b.classList.toggle("on", b.dataset.preset === S.preset));
  $$("#layersPop button[data-layer]").forEach((b) => b.classList.toggle("on", S.layers.has(b.dataset.layer)));
  const lbl = $("#layersBtnLabel");
  if (lbl) {
    const names = { clean: "Clean", smart: "Smart", full: "Full", custom: "Custom" };
    lbl.textContent = matchMedia("(max-width: 720px)").matches ? (names[S.preset] || "Layers") : "Layers";
  }
}

$$("button[data-preset]").forEach((b) => b.addEventListener("click", () => setOverlayPreset(b.dataset.preset)));
$$("#layersPop button[data-layer]").forEach((b) => b.addEventListener("click", () => {
  const layer = b.dataset.layer;
  if (S.layers.has(layer)) S.layers.delete(layer); else S.layers.add(layer);
  S.preset = "custom";
  syncOverlayButtons();
  tick(true);
}));
function toggleDim() {
  const on = $("#videoWrap").classList.toggle("dim");
  $("#dimBtn").classList.toggle("on", on);
  $("#dimMobileBtn")?.classList.toggle("on", on);
}
$("#dimBtn").addEventListener("click", toggleDim);
$("#dimMobileBtn")?.addEventListener("click", toggleDim);

const oddVals = (f) => f.filter((_, k) => k % 2);

function drawOverlay(i, t) {
  const dpr = devicePixelRatio || 1, r = videoRect();
  if (!r.W || !r.H) return;
  if (canvas.width !== Math.round(r.W * dpr) || canvas.height !== Math.round(r.H * dpr)) {
    canvas.width = Math.round(r.W * dpr);
    canvas.height = Math.round(r.H * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, r.W, r.H);

  const rec = S.tracks.frames[i];
  if (!rec) return;
  $("#noface").hidden = !!rec.f || S.preset === "clean";
  if ($("#videoDock").classList.contains("docked")) return;

  const P = (x, y) => [r.x + (x / 1000) * r.w, r.y + (y / 1000) * r.h];
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const act = activeEvents(t);
  const isSmart = S.preset === "smart";
  const activeHand = isSmart && act.some((e) => e.lane === "hands");
  const activeFace = isSmart && act.some((e) => e.lane === "face" || e.type === "micro_expression");
  const activeBody = isSmart && act.some((e) => e.lane === "body");

  if (rec.p && (S.layers.has("body") || activeBody)) {
    const p = rec.p, pt = (k) => P(p[k * 3], p[k * 3 + 1]), vis = (k) => p[k * 3 + 2] >= 5;
    ctx.strokeStyle = col("ch-body");
    ctx.lineWidth = isSmart ? 1.8 : 2.5;
    ctx.globalAlpha = isSmart ? 0.55 : 0.82;
    for (const [a, b] of S.tracks.pose_conn) {
      if (a < 11 || b < 11 || !vis(a) || !vis(b)) continue;
      const [x1, y1] = pt(a), [x2, y2] = pt(b);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }
    if (!isSmart) {
      ctx.fillStyle = col("ch-body");
      for (let k = 11; k < 33; k++) {
        if (vis(k)) { const [x, y] = pt(k); ctx.beginPath(); ctx.arc(x, y, 3, 0, 7); ctx.fill(); }
      }
    }
    ctx.globalAlpha = 1;
  }

  if (rec.f) {
    const f = rec.f, pt = (k) => P(f[k * 2], f[k * 2 + 1]);
    const parts = S.tracks.face_parts;

    if (S.layers.has("face") || activeFace) {
      ctx.strokeStyle = col("ch-face");
      ctx.lineWidth = isSmart ? 1.3 : 1.35;
      ctx.globalAlpha = isSmart ? 0.72 : 0.85;
      const partList = isSmart
        ? ["lbrow", "rbrow", "lips"]
        : ["oval", "lips", "lbrow", "rbrow", "nose", "leye", "reye"];
      for (const name of partList) {
        if (!parts[name]) continue;
        if ((name === "leye" || name === "reye") && S.layers.has("eyes")) continue;
        ctx.beginPath();
        for (const [a, b] of parts[name]) {
          const [x1, y1] = pt(a), [x2, y2] = pt(b);
          ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    if (S.layers.has("eyes")) {
      ctx.strokeStyle = col("accent");
      ctx.lineWidth = isSmart ? 1.15 : 1.35;
      ctx.globalAlpha = isSmart ? 0.55 : 0.9;
      ctx.beginPath();
      const eyeParts = isSmart ? ["liris", "riris"] : ["leye", "reye", "liris", "riris"];
      for (const name of eyeParts) {
        for (const [a, b] of parts[name] || []) {
          const [x1, y1] = pt(a), [x2, y2] = pt(b);
          ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
        }
      }
      ctx.stroke();
      ctx.globalAlpha = 1;

      const gx = S.sig.gaze_x?.[i], gy = S.sig.gaze_y?.[i];
      if (gx != null && (S.sig.blink?.[i] ?? 0) < 0.45) {
        const faceH = ((Math.max(...oddVals(f)) - Math.min(...oddVals(f))) / 1000) * r.h;
        const dx = clamp(gx - S.base.gaze_x, -0.6, 0.6) * faceH * 0.48;
        const dy = -clamp(gy - S.base.gaze_y, -0.6, 0.6) * faceH * 0.48;
        const minLen = isSmart ? 5.5 : 3;
        if (Math.hypot(dx, dy) >= minLen) {
          ctx.globalAlpha = isSmart ? 0.78 : 0.95;
          for (const name of ["liris", "riris"]) {
            const ids = [...new Set((parts[name] || []).flat())];
            if (!ids.length) continue;
            const cx = ids.reduce((s, k) => s + pt(k)[0], 0) / ids.length;
            const cy = ids.reduce((s, k) => s + pt(k)[1], 0) / ids.length;
            arrow(cx, cy, cx + dx, cy + dy, col("accent"));
          }
          ctx.globalAlpha = 1;
        }
      }
    }
  }

  if (rec.h && (S.layers.has("hands") || activeHand)) {
    ctx.strokeStyle = col("ch-body");
    ctx.fillStyle = col("ch-body");
    ctx.lineWidth = isSmart ? 1.6 : 2;
    ctx.globalAlpha = isSmart ? 0.72 : 0.9;
    for (const h of rec.h) {
      const pt = (k) => P(h.pts[k * 2], h.pts[k * 2 + 1]);
      ctx.beginPath();
      for (const [a, b] of S.tracks.hand_conn) {
        const [x1, y1] = pt(a), [x2, y2] = pt(b);
        ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
      }
      ctx.stroke();
      for (const k of [4, 8, 12, 16, 20]) {
        const [x, y] = pt(k);
        ctx.beginPath(); ctx.arc(x, y, 2.6, 0, 7); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }
}

function arrow(x1, y1, x2, y2, c) {
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (len < 3) return;
  const a = Math.atan2(y2 - y1, x2 - x1);
  ctx.strokeStyle = c; ctx.fillStyle = c; ctx.lineWidth = 1.8;
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - 6.5 * Math.cos(a - 0.45), y2 - 6.5 * Math.sin(a - 0.45));
  ctx.lineTo(x2 - 6.5 * Math.cos(a + 0.45), y2 - 6.5 * Math.sin(a + 0.45));
  ctx.closePath();
  ctx.fill();
}

/* ------------------------------------------------------------------ Data-Driven v3 Signal Lanes & Timeline */
const RAW_SUB_SIGNALS = new Set([
  "blink", "gaze_x", "gaze_y", "yaw", "pitch", "roll", "brow_raise", "brow_furrow",
  "lip_press", "smile", "smile_asym", "cheek", "frown", "sneer", "jaw_open", "face_size",
  "head_motion", "f0_hz", "loudness_dbfs", "voiced", "hnr_db", "jitter_pct", "shimmer_pct",
  "words_sec", "f0_tremor_hz", "f0_tremor_pct", "amplitude_tremor_hz", "amplitude_tremor_pct",
  "shoulder_tilt", "shoulder_gap", "body_x", "hand_face", "hand_mouth", "hand_neck",
  "hands_visible", "hand_speed", "slump_deg", "openness", "pulse_sqi",
]);

function getAllSignalLanes() {
  const explicit = Array.isArray(S.sig?.lanes) ? S.sig.lanes : [];
  const byKey = new Map();
  for (const l of explicit) {
    if (l && l.key && Array.isArray(S.sig?.[l.key]) && S.sig[l.key].some((v) => v != null)) {
      byKey.set(l.key, {
        key: l.key,
        label: l.label || l.key,
        family: l.family || "physio",
        unit: l.unit || "",
      });
    }
  }
  if (Array.isArray(S.sig?.hr_bpm) && S.sig.hr_bpm.some((v) => v != null) && !byKey.has("hr_bpm")) {
    byKey.set("hr_bpm", { key: "hr_bpm", label: "Heart rate", family: "physio", unit: "bpm" });
  }
  if (Array.isArray(S.sig?.motion_energy) && S.sig.motion_energy.some((v) => v != null) && !byKey.has("motion_energy")) {
    byKey.set("motion_energy", { key: "motion_energy", label: "Motion energy", family: "body", unit: "" });
  }
  return [...byKey.values()];
}

function getFeaturedExtraLanes() {
  return getAllSignalLanes().filter((l) =>
    l.key === "hr_bpm" ||
    l.key === "motion_energy" ||
    ((l.family === "physio" || l.family === "experimental") && l.key !== "pulse_sqi") ||
    !RAW_SUB_SIGNALS.has(l.key)
  );
}

function populateSignalPicker(keepPrev) {
  const pick = $("#signalPick");
  const prev = keepPrev ? pick.value : "";
  const s = S.sig;
  const hasVoice = Array.isArray(s.f0_hz) && s.f0_hz.some((v) => v != null);
  const opts = [];

  if (hasVoice) opts.push({ value: "voice_mix", label: "Voice", family: "voice" });
  opts.push({ value: "look", label: "Gaze", family: "face" });
  if (hasVoice) opts.push({ value: "f0_hz", label: "Pitch · Hz", family: "voice" });
  if (Array.isArray(s.loudness_dbfs)) opts.push({ value: "loudness_dbfs", label: "Level · dB", family: "voice" });
  if (Array.isArray(s.words_sec)) opts.push({ value: "words_sec", label: "Pace · w/s", family: "voice" });

  // Featured v3 tracks right near top of dropdown
  for (const dl of getFeaturedExtraLanes()) {
    if (!opts.some((o) => o.value === dl.key)) {
      opts.push({
        value: dl.key,
        label: dl.unit && dl.unit !== "0–1" && !dl.unit.includes("frame") ? `${dl.label} · ${dl.unit}` : dl.label,
        family: dl.family,
      });
    }
  }
  if (S.ev?.cue_meter?.series?.length) {
    opts.push({ value: "__cue_meter", label: "Cue density", family: "experimental" });
  }

  // Remaining data-driven lanes from signals.lanes or legacy fallback
  for (const dl of getAllSignalLanes()) {
    if (!opts.some((o) => o.value === dl.key)) {
      opts.push({ value: dl.key, label: dl.label, family: dl.family });
    }
  }

  const std = [
    ["brow_raise", "Brow lift", "face"],
    ["brow_furrow", "Brow lower", "face"],
    ["blink", "Blinks", "face"],
    ["lip_press", "Lip press", "face"],
    ["smile", "Smile", "face"],
    ["hand_speed", "Hand speed", "body"],
    ["head_motion", "Head motion", "body"],
    ["shoulder_gap", "Shoulders", "body"],
  ];
  for (const [k, lbl, fam] of std) {
    if (Array.isArray(s[k]) && !opts.some((o) => o.value === k)) {
      opts.push({ value: k, label: lbl, family: fam });
    }
  }

  pick.innerHTML = opts.map((o) => `<option value="${esc(o.value)}" data-family="${esc(o.family)}">${esc(o.label)}</option>`).join("");
  if (prev && opts.some((o) => o.value === prev)) pick.value = prev;
  else pick.value = hasVoice ? "voice_mix" : "look";
}

function pctNum(t) {
  if (!S.clip?.duration) return 0;
  return (Math.max(0, Math.min(t, S.clip.duration)) / S.clip.duration) * 100;
}
function pct(t) { return `${pctNum(t)}%`; }

function arcPhases() {
  return (currentNotes()?.report?.emotional_arc || [])
    .filter((a) => Number.isFinite(a.t0) && Number.isFinite(a.t1))
    .map((a) => ({ ...a, t0: Math.max(0, a.t0), t1: Math.min(a.t1, S.clip.duration) }))
    .filter((a) => a.t1 > a.t0);
}

function renderTimeRuler() {
  const dur = S.clip?.duration || 0, ruler = $("#timeRuler");
  if (!dur) { ruler.innerHTML = ""; return; }
  const maxTicks = matchMedia("(max-width: 720px)").matches ? 4.5 : 7;
  const steps = [5, 10, 15, 30, 60, 120, 300];
  const step = steps.find((s) => dur / s <= maxTicks) || 300;
  const ticks = [];
  for (let t = 0; t <= dur; t += step) {
    if (dur - t < step * 0.42 && t > 0) break;
    ticks.push(`<span class="ruler-tick" style="left:${pct(t)}">${fmtShort(t)}</span>`);
  }
  ticks.push(`<span class="ruler-tick end" style="left:100%">${fmtShort(dur)}</span>`);
  ruler.innerHTML = ticks.join("");
}

function getRawFlashes() {
  return [...(S.ev?.events || [])]
    .filter((e) => e.type === "micro_expression")
    .sort((a, b) => a.t0 - b.t0);
}

function flashDisplayTitle(f) {
  const base = f.label || "Micro-expression flash";
  return f.articulation_possible ? `${base} · speech movement (possible)` : base;
}

function getTimelineMoments() {
  const notes = currentNotes();
  if (S.momentSource === "flashes") {
    return getRawFlashes().map((f, idx) => ({
      kind: "flash",
      t0: f.t0,
      t1: f.t1 ?? (f.t0 + 0.25),
      title: flashDisplayTitle(f),
      detail: f.articulation_possible
        ? `speech movement (possible)${f.detail ? ` · ${f.detail}` : ""}`
        : (f.detail || "Brief facial flash (<0.5 s)"),
      level: f.articulation_possible ? "low" : "flash",
      articulationPossible: Boolean(f.articulation_possible),
      peak: f.peak,
      id: f.id || `fl${idx}`,
    }));
  }
  if (S.momentSource === "curated" && notes?.moments?.length) {
    return notes.moments.map((n, idx) => ({
      t0: +n.t0,
      t1: +(n.t1 ?? (+n.t0 + 2.5)),
      title: n.title,
      detail: n.observed,
      level: n.confidence || "medium",
      id: `n${idx}`,
    }));
  }
  return (S.ev?.moments || []).map((m) => ({
    t0: m.t0,
    t1: m.t1,
    title: `Moment ${m.id} (${m.level})`,
    detail: `Channels: ${(m.lanes || []).join(", ")}`,
    level: m.level || "medium",
    id: m.id,
  }));
}

function buildExtraTracks() {
  const events = (S.ev?.events || []).filter(eventMatchesSpeaker);
  const groups = [
    {
      id: "face_eyes",
      label: "Face & eyes",
      evs: events.filter((e) => e.lane === "face" || e.lane === "eyes" || e.type === "micro_expression"),
    },
    {
      id: "body_hands",
      label: "Body & hands",
      evs: events.filter((e) => e.lane === "body" || e.lane === "hands"),
    },
    {
      id: "voice_words",
      label: "Voice & words",
      evs: events.filter((e) => e.lane === "voice" || e.lane === "words"),
    },
    {
      id: "cues_sync",
      label: "Sync & cues",
      evs: events.filter((e) => e.lane === "congruence" || e.lane === "experimental" || e.type === "cue" || e.type === "cue_density" || e.family === "deception_cue"),
    },
  ].filter((g) => g.evs.length > 0);

  const sigLanes = getFeaturedExtraLanes();
  const hasCueMeter = !!S.ev?.cue_meter?.series?.length;
  return { groups, sigLanes, hasCueMeter, total: groups.length + sigLanes.length + (hasCueMeter ? 1 : 0) };
}

function syncTimelineCueCaveat() {
  const el = $("#tlCueCaveat");
  if (!el) return;
  const hasCue = Boolean(S.ev?.cue_meter?.series?.length);
  const show = hasCue && ($("#signalPick")?.value === "__cue_meter" || S.tracksOpen);
  el.hidden = !show;
  if (show) {
    const spkLbl = activeSpeakerLabel();
    const prefix = spkLbl ? `Cue density (${spkLbl}, SD vs 0 baseline)` : "Cue density (SD vs 0 baseline)";
    el.textContent = `${prefix}: ${getCueAccuracyNote(S.ev.cue_meter)}`;
  }
}

function renderTimeline() {
  renderTimeRuler();
  $("#cutsLayer").innerHTML = "";
  $("#arcLane").innerHTML = "";
  $("#momentsLane").innerHTML = "";
  const laneLbl = $("#momentsLaneLabel");
  if (laneLbl) laneLbl.textContent = S.momentSource === "flashes" ? "Flashes" : "Moments";

  // Lane 0: Chapters (Emotional Arc)
  const phases = arcPhases();
  $("#arcLane").hidden = $("#arcLabel").hidden = !phases.length;
  phases.forEach((a, i) => {
    const d = document.createElement("div");
    d.className = "ev";
    Object.assign(d.style, {
      left: pct(a.t0),
      width: `${Math.max(0.5, pctNum(a.t1) - pctNum(a.t0))}%`,
      background: ARC_PALETTE[i % ARC_PALETTE.length],
    });
    d.dataset.t = a.t0;
    d.dataset.tip = JSON.stringify({ title: a.label, time: `${fmt(a.t0)}–${fmt(a.t1)}` });
    $("#arcLane").appendChild(d);
  });

  // Lane 1: Moments (or raw Flashes when Flashes filter is active)
  const ml = $("#momentsLane");
  const allFlashes = getRawFlashes();
  if (S.momentSource === "flashes") {
    for (const f of allFlashes) {
      const t1 = f.t1 ?? (f.t0 + 0.25);
      const mid = (f.t0 + t1) / 2;
      const d = document.createElement("div");
      d.className = `flash-tick${f.articulation_possible ? " articulation" : ""}`;
      d.style.left = pct(mid);
      d.dataset.t = f.t0;
      d.dataset.t0 = f.t0;
      d.dataset.t1 = t1;
      const pk = f.peak != null ? ` · peak ${Math.round(f.peak * 100)}%` : "";
      d.dataset.tip = JSON.stringify({
        title: `◆ ${flashDisplayTitle(f)}`,
        time: `${fmt(f.t0)} (${Math.round((t1 - f.t0) * 1000)} ms${pk})`,
        detail: f.articulation_possible
          ? `speech movement (possible)${f.detail ? ` · ${f.detail}` : ""}`
          : (f.detail || "Brief facial flash (<0.5 s)"),
      });
      ml.appendChild(d);
    }
  } else {
    for (const m of getTimelineMoments()) {
      const d = document.createElement("div");
      d.className = `mom-pill ${m.level === "high" ? "high" : m.level === "low" ? "low" : ""}`;
      d.style.left = pct(m.t0);
      d.style.width = `${Math.max(0.9, pctNum(m.t1) - pctNum(m.t0))}%`;
      d.dataset.t = m.t0;
      d.dataset.t0 = m.t0;
      d.dataset.t1 = m.t1;
      d.dataset.tip = JSON.stringify({ title: m.title, time: `${fmt(m.t0)}–${fmt(m.t1)}`, detail: m.detail });
      ml.appendChild(d);
    }
    // Automatic flash highlights exclude articulation_possible candidates
    const candidateFlashes = allFlashes.filter((f) => !f.articulation_possible);
    const flashes = candidateFlashes.length <= 14
      ? candidateFlashes
      : [...candidateFlashes]
          .sort((a, b) => (b.peak ?? b.strength ?? 0) - (a.peak ?? a.strength ?? 0))
          .slice(0, 14);
    for (const f of flashes) {
      const t1 = f.t1 ?? f.t0;
      const mid = (f.t0 + t1) / 2;
      const d = document.createElement("div");
      d.className = "flash-tick";
      d.style.left = pct(mid);
      d.dataset.t = f.t0;
      const pk = f.peak != null ? ` · peak ${Math.round(f.peak * 100)}%` : "";
      d.dataset.tip = JSON.stringify({
        title: `◆ ${f.label || "Micro-expression"}`,
        time: `${fmt(f.t0)} (${Math.round((t1 - f.t0) * 1000)} ms${pk})`,
        detail: f.detail || "Brief facial flash (<0.5 s)",
      });
      ml.appendChild(d);
    }
  }

  // Camera cut dashed lines
  for (const t of S.clip.cuts || []) {
    const d = document.createElement("div");
    d.className = "cut";
    d.style.left = pct(t);
    d.dataset.t = t;
    d.dataset.tip = JSON.stringify({ title: "Shot change", time: fmt(t), detail: "Camera framing or visibility shifts." });
    $("#cutsLayer").appendChild(d);
  }

  // Extra tracks drawer (+ Tracks)
  const extra = buildExtraTracks();
  const btn = $("#tracksToggleBtn");
  btn.hidden = extra.total === 0;
  const names = [
    ...extra.groups.map((g) => g.label.split(" ")[0]),
    ...extra.sigLanes.map((l) => l.label),
    ...(extra.hasCueMeter ? ["Cue density"] : []),
  ];
  btn.textContent = S.tracksOpen
    ? `− Hide tracks (${extra.total})`
    : `+ Tracks (${extra.total}): ${names.slice(0, 4).join(" · ")}${names.length > 4 ? "…" : ""}`;
  btn.setAttribute("aria-expanded", String(S.tracksOpen));

  const lblBox = $("#extraLaneLabels"), laneBox = $("#extraLanes");
  lblBox.hidden = laneBox.hidden = !S.tracksOpen || extra.total === 0;
  lblBox.innerHTML = "";
  laneBox.innerHTML = "";

  if (S.tracksOpen && extra.total > 0) {
    for (const g of extra.groups) {
      const ldiv = document.createElement("div");
      ldiv.textContent = g.label;
      lblBox.appendChild(ldiv);

      const track = document.createElement("div");
      track.className = "lane";
      for (const e of g.evs) {
        if (e.type === "micro_expression") {
          const tickEl = document.createElement("div");
          tickEl.className = `flash-tick${e.articulation_possible ? " articulation" : ""}`;
          tickEl.style.left = pct((e.t0 + (e.t1 ?? e.t0)) / 2);
          tickEl.dataset.t = e.t0;
          tickEl.dataset.tip = JSON.stringify({
            title: `◆ ${flashDisplayTitle(e)}`,
            time: fmt(e.t0),
            detail: e.articulation_possible
              ? `speech movement (possible)${e.detail ? ` · ${e.detail}` : ""}`
              : e.detail,
          });
          track.appendChild(tickEl);
          continue;
        }
        const d = document.createElement("div");
        d.className = `ev ${e.type === "pause" ? "pause-mark" : ""}`;
        d.style.left = pct(e.t0);
        d.style.width = `${Math.max(0.35, pctNum(e.t1) - pctNum(e.t0))}%`;
        d.style.background = eventFamilyColor(e);
        d.style.opacity = String(0.45 + 0.5 * (e.strength ?? 0.6));
        d.dataset.t = e.t0;
        d.dataset.tip = JSON.stringify({
          title: e.label,
          time: `${fmt(e.t0)}–${fmt(e.t1)}`,
          detail: e.detail,
          words: e.words,
        });
        track.appendChild(d);
      }
      laneBox.appendChild(track);
    }

    for (const sl of extra.sigLanes) {
      const ldiv = document.createElement("div");
      ldiv.className = "sig-extra-lbl";
      ldiv.textContent = sl.label;
      ldiv.title = sl.unit ? `${sl.label} (${sl.unit})` : sl.label;
      lblBox.appendChild(ldiv);

      const track = document.createElement("div");
      track.className = "lane sig-extra";
      track.innerHTML = `<canvas class="extra-sig-canvas" data-sig-key="${esc(sl.key)}" data-sig-family="${esc(sl.family)}"></canvas>`;
      laneBox.appendChild(track);
    }

    if (extra.hasCueMeter) {
      const ldiv = document.createElement("div");
      ldiv.className = "sig-extra-lbl";
      ldiv.textContent = "Cue density";
      ldiv.title = getCueAccuracyNote(S.ev?.cue_meter);
      lblBox.appendChild(ldiv);

      const track = document.createElement("div");
      track.className = "lane sig-extra";
      track.title = getCueAccuracyNote(S.ev?.cue_meter);
      track.innerHTML = `<canvas class="extra-sig-canvas" data-sig-key="__cue_meter" data-sig-family="experimental"></canvas>`;
      laneBox.appendChild(track);
    }
  }

  syncTimelineCueCaveat();
  updateTimelineActiveMarkers(video.currentTime || 0);
  requestAnimationFrame(drawAllSignals);
}

$("#tracksToggleBtn").addEventListener("click", () => {
  S.tracksOpen = !S.tracksOpen;
  renderTimeline();
});

const lanesEl = $("#lanes"), tip = $("#tip");
lanesEl.addEventListener("click", (e) => {
  const tipRaw = e.target.dataset?.tip;
  if (tipRaw) {
    try {
      const o = JSON.parse(tipRaw);
      $("#touchTip").innerHTML = `<strong>${esc(o.title)}</strong> · ${esc(o.time)}${o.detail ? ` — ${esc(o.detail)}` : ""}`;
      $("#touchTip").hidden = false;
    } catch (_) {}
  }
  const t0 = e.target.dataset?.t;
  if (t0 != null) return seek(+t0);
  const r = lanesEl.getBoundingClientRect();
  if (r.width > 0) seek(((e.clientX - r.left) / r.width) * S.clip.duration);
});

lanesEl.addEventListener("mousemove", (e) => {
  const d = e.target.dataset?.tip;
  if (!d) { tip.hidden = true; return; }
  const o = JSON.parse(d), r = lanesEl.getBoundingClientRect();
  tip.innerHTML = `<b>${esc(o.title)}</b><span class="tip-time">${esc(o.time)}</span>${o.detail ? `<div>${esc(o.detail)}</div>` : ""}${o.words ? `<div class="w">“${esc(o.words)}”</div>` : ""}`;
  tip.hidden = false;
  tip.style.left = `${Math.max(0, Math.min(e.clientX - r.left - 70, r.width - tip.offsetWidth))}px`;
});
lanesEl.addEventListener("mouseleave", () => (tip.hidden = true));

/* ------------------------------------------------------------------ Canvas Signal Drawing */
function resolveColor(family) {
  if (family === "voice" || family === "words") return col("ch-voice");
  if (family === "face" || family === "eyes") return col("ch-face");
  if (family === "body" || family === "hands") return col("ch-body");
  if (family === "physio") return col("ch-phys");
  if (family === "experimental") return col("cue-neutral");
  return col("accent");
}

function drawVoiceMix(c) {
  const dpr = devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
  if (!w || !h) return;
  c.width = Math.round(w * dpr);
  c.height = Math.round(h * dpr);
  const g = c.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);

  const s = S.sig;
  if (!s?.t?.length) return;
  const dur = S.clip.duration || 1;
  const x = (i) => (s.t[i] / dur) * w;

  // Baseline guide
  g.strokeStyle = "rgba(148, 163, 184, 0.22)";
  g.setLineDash([3, 3]);
  g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
  g.setLineDash([]);

  if (Array.isArray(s.loudness_dbfs)) {
    g.fillStyle = col("ch-voice");
    g.globalAlpha = 0.22;
    const barW = Math.max(1, w / s.t.length);
    for (let i = 0; i < s.t.length; i++) {
      const v = s.loudness_dbfs[i];
      if (v == null) continue;
      const bh = h * clamp((v + 68) / 52, 0, 1);
      g.fillRect(x(i), h - bh, barW, bh);
    }
    g.globalAlpha = 1;
  }

  if (Array.isArray(s.f0_hz)) {
    const center = activeBaseline()?.f0_hz || S.ev?.baseline?.f0_hz || median(s.f0_hz) || 130;
    g.strokeStyle = col("ch-voice");
    g.lineWidth = 1.45;
    g.beginPath();
    let prev = false, prevT = null;
    for (let i = 0; i < s.t.length; i++) {
      const v = s.f0_hz[i];
      if (v == null || !Number.isFinite(v) || v <= 0) { prev = false; continue; }
      if (prev && prevT != null && s.t[i] - prevT > 0.5) prev = false;
      const y = h / 2 - clamp(Math.log2(v / center) / 0.72, -1, 1) * (h / 2 - 3);
      if (prev) g.lineTo(x(i), y);
      else { g.moveTo(x(i), y); g.lineTo(x(i) + 0.6, y); }
      prev = true;
      prevT = s.t[i];
    }
    g.stroke();
  }
}

function cueStepParams(series) {
  const dts = [];
  for (let i = 1; i < series.length; i++) {
    const dt = series[i].t - series[i - 1].t;
    if (dt > 0 && dt <= 2.5) dts.push(dt);
  }
  const step = dts.length ? median(dts) : 0.5;
  return { step, maxStep: Math.max(1.05, step * 2.1), edgePad: step * 0.5 };
}

function drawSeriesCanvas(c, key, family) {
  if (key === "voice_mix") return drawVoiceMix(c);
  const dpr = devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight;
  if (!W || !H || !S.clip) return;
  c.width = Math.round(W * dpr);
  c.height = Math.round(H * dpr);
  const g = c.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);

  let times = S.sig.t, vals = null, spks = null, baseVal = null, maxGap = 0.5;
  if (key === "__cue_meter") {
    const cm = S.ev?.cue_meter;
    const series = scopedCueSeries();
    if (!series.length) {
      g.strokeStyle = "rgba(148, 163, 184, 0.25)";
      g.setLineDash([3, 3]);
      g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke();
      g.setLineDash([]);
      return;
    }
    times = series.map((p) => p.t);
    vals = series.map((p) => p.value);
    spks = series.map((p) => p.spk ?? "");
    baseVal = Number.isFinite(cm?.baseline) ? cm.baseline : 0;
    maxGap = cueStepParams(series).maxStep;
  } else if (key === "look") {
    const s = S.sig;
    vals = s.t.map((_, i) => s.yaw?.[i] == null ? null : Math.hypot(
      ((s.gaze_x?.[i] ?? 0) - S.base.gaze_x) * 40 + (s.yaw[i] - S.base.yaw),
      ((s.gaze_y?.[i] ?? 0) - S.base.gaze_y) * 30 - ((s.pitch?.[i] ?? 0) - S.base.pitch)
    ));
  } else {
    vals = S.sig[key];
  }

  if (!Array.isArray(vals) || !vals.length) return;
  const clean = vals.filter((x) => x != null && Number.isFinite(x));
  if (!clean.length) return;

  let lo = Math.min(...clean), hi = Math.max(...clean);
  if (baseVal != null) {
    lo = Math.min(lo, baseVal - (key === "__cue_meter" ? 1.0 : 0));
    hi = Math.max(hi, baseVal + (key === "__cue_meter" ? 1.5 : 0));
  }
  if (hi - lo < 1e-6) hi = lo + 1;
  const med = baseVal != null ? baseVal : median(vals);
  const y = (v) => H - 3 - ((v - lo) / (hi - lo)) * (H - 6);
  const dur = S.clip.duration || 1;

  // Personal baseline dashed line
  g.strokeStyle = "rgba(148, 163, 184, 0.25)";
  g.setLineDash([3, 3]);
  g.beginPath(); g.moveTo(0, y(med)); g.lineTo(W, y(med)); g.stroke();
  g.setLineDash([]);

  const stroke = resolveColor(family);
  g.strokeStyle = stroke;
  g.lineWidth = 1.4;
  g.beginPath();
  let pen = false, prevIdx = -1;
  for (let i = 0; i < vals.length; i++) {
    if (vals[i] == null || !Number.isFinite(vals[i])) { pen = false; continue; }
    if (pen && prevIdx >= 0) {
      const dt = times[i] - times[prevIdx];
      const spkChanged = spks && spks[i] !== spks[prevIdx];
      if (dt > maxGap || spkChanged) pen = false;
    }
    const x = (times[i] / dur) * W;
    const py = y(vals[i]);
    if (pen) g.lineTo(x, py);
    else { g.moveTo(x, py); g.lineTo(x + 0.8, py); }
    pen = true;
    prevIdx = i;
  }
  g.stroke();
}

function drawAllSignals() {
  if (!S.clip || !S.sig) return;
  const pick = $("#signalPick");
  const opt = pick.selectedOptions[0];
  drawSeriesCanvas($("#sigCanvas"), pick.value, opt?.dataset?.family || "accent");

  $$(".extra-sig-canvas", $("#extraLanes")).forEach((cv) => {
    drawSeriesCanvas(cv, cv.dataset.sigKey, cv.dataset.sigFamily);
  });
  const cueSpark = $("#cueSparkCanvas");
  if (cueSpark) drawCueSparkline(cueSpark);
}

$("#signalPick").addEventListener("change", () => {
  syncTimelineCueCaveat();
  drawAllSignals();
});
window.addEventListener("resize", () => {
  syncHeaderHeightVar();
  syncOverlayButtons();
  if (!S.clip) return;
  lastWord = -1;
  renderTimeRuler();
  drawAllSignals();
  updateDockState();
  tick(true);
});

/* ------------------------------------------------------------------ Transcript & Rolling Caption */
function renderTranscript() {
  const words = S.tr?.words || [];
  const box = $("#transcript"), cap = $("#liveCaption");
  if (!words.length) {
    const msg = S.tr ? "No speech detected in this clip." : "Transcript unavailable.";
    box.innerHTML = `<span class="none">${msg}</span>`;
    cap.innerHTML = `<span class="muted">${msg}</span>`;
    return;
  }

  const spks = getSpeakers();
  const spkMap = Object.fromEntries(spks.map((s) => [s.id, s]));
  const renderWord = (w, k) => {
    const tags = (w.tags || []).filter((t) => WORD_CUES.has(t));
    const cls = ["w"];
    if (tags.length) cls.push("cue-word");
    if (w.p != null && w.p < 0.5) cls.push("low");
    const spkAttr = w.spk != null ? ` data-spk="${esc(w.spk)}"` : "";
    const title = (w.tags || []).length ? ` title="${esc(w.tags.join(", ").replaceAll("_", " "))}"` : "";
    return `<span data-k="${k}" data-t="${w.t0}"${spkAttr}${title} class="${cls.join(" ")}">${esc(w.w)}</span>`;
  };

  if (spks.length >= 2 && words.some((w) => w.spk != null)) {
    const turns = [];
    for (let k = 0; k < words.length; k++) {
      const spkId = String(words[k].spk ?? "");
      if (!turns.length || turns[turns.length - 1].spkId !== spkId) {
        turns.push({ spkId, items: [] });
      }
      turns[turns.length - 1].items.push(renderWord(words[k], k));
    }
    box.innerHTML = turns.map((turn) => {
      const sp = spkMap[turn.spkId];
      const colStyle = sp ? ` style="--spk-col:${sp.color}"` : "";
      const lbl = sp ? `<span class="spk-label">${esc(sp.label)}</span>` : "";
      return `<div class="spk-turn" data-spk="${esc(turn.spkId)}"${colStyle}>${lbl}${turn.items.join(" ")}</div>`;
    }).join("");
  } else {
    box.innerHTML = words.map((w, k) => renderWord(w, k)).join(" ");
  }

  applySpeakerFilter();
  updateTranscript(video.currentTime || 0, true);
}

$("#transcript").addEventListener("click", (e) => {
  const w = e.target.closest("span[data-t]");
  if (w) seek(+w.dataset.t);
});
$("#liveCaption").addEventListener("click", () => toggleTranscript(true));
$("#transcriptToggleBtn").addEventListener("click", () => toggleTranscript(!S.transcriptOpen));

function toggleTranscript(open) {
  S.transcriptOpen = open;
  $("#transcriptWrap").classList.toggle("expanded", open);
  const btn = $("#transcriptToggleBtn");
  btn.textContent = open ? "Compact text ▴" : "Full text ▾";
  btn.setAttribute("aria-expanded", String(open));
  lastWord = -1;
  updateTranscript(video.currentTime || 0, true);
}

let lastWord = -1;
function updateTranscript(t, force) {
  const words = S.tr?.words || [];
  if (!words.length) return;
  let k = -1;
  for (let lo = 0, hi = words.length - 1; lo <= hi;) {
    const m = (lo + hi) >> 1;
    if (words[m].t0 <= t) { k = m; lo = m + 1; } else hi = m - 1;
  }
  if (k === lastWord && !force) return;

  const box = $("#transcript");
  $$(".cur", box).forEach((x) => x.classList.remove("cur"));
  $$("span.w[data-k]", box).forEach((x) => x.classList.toggle("past", +x.dataset.k < k));
  const el = k >= 0 ? box.querySelector(`span.w[data-k="${k}"]`) : null;
  if (el) {
    el.classList.add("cur");
    if (box.clientHeight > 0) {
      const top = el.offsetTop - box.offsetTop;
      if (top < box.scrollTop || top > box.scrollTop + box.clientHeight - 28) {
        box.scrollTop = Math.max(0, top - 26);
      }
    }
  }

  // Rolling 1-line caption for phone & sticky mini-player
  const idx = Math.max(0, k);
  const lo = Math.max(0, idx - 4), hi = Math.min(words.length, idx + 7);
  const snippet = words.slice(lo, hi).map((w, j) => {
    const realIdx = lo + j;
    return realIdx === k ? `<strong>${esc(w.w)}</strong>` : esc(w.w);
  }).join(" ");
  $("#liveCaption").innerHTML = snippet || '<span class="muted">…</span>';
  $("#miniCaption").textContent = words.slice(Math.max(0, idx - 2), Math.min(words.length, idx + 5)).map((w) => w.w).join(" ") || S.clip?.title || "";

  // Speaker badge on video when multi-speaker clip is playing
  const spks = getSpeakers();
  const badge = $("#spkVideoBadge");
  if (spks.length >= 2 && k >= 0 && words[k].spk != null && S.preset !== "clean") {
    const sp = spks.find((s) => s.id === String(words[k].spk));
    if (sp) {
      badge.hidden = false;
      badge.style.borderColor = sp.color;
      badge.textContent = sp.label;
    } else badge.hidden = true;
  } else {
    badge.hidden = true;
  }

  lastWord = k;
}

/* ------------------------------------------------------------------ Summary Tab (At-a-Glance + v3 Slots + Accordions) */
function parseTimestampFromText(text) {
  if (!text) return null;
  const colon = text.match(/\b(\d{1,2}):(\d{2}(?:\.\d+)?)\b/);
  if (colon) return (+colon[1]) * 60 + (+colon[2]);
  const sec = text.match(/\b(?:at|around|near)\s+(\d+(?:\.\d+)?)\s*(?:[–-]\s*\d+(?:\.\d+)?)?\s*s(?:ec(?:ond)?s?)?\b/i)
    || text.match(/\b(\d+(?:\.\d+)?)\s*(?:[–-]\s*\d+(?:\.\d+)?)?\s*s(?:ec(?:ond)?s?)?\b/i);
  if (sec) return +sec[1];
  return null;
}

function firstSentencePair(text) {
  const clean = String(text || "").trim();
  if (!clean) return { head: "", rest: "" };
  const m = clean.match(/^(.+?[.!?]+["”’')]*(?=\s|$))\s*(.*)$/);
  if (!m) return { head: clean, rest: "" };
  return { head: m[1].trim(), rest: m[2].trim() };
}

function splitHeadline(summaryText) {
  return firstSentencePair(summaryText);
}

function buildTopFindings() {
  const notes = currentNotes(), r = notes?.report || {};
  // 1. From notes.report.key_takeaways
  if (Array.isArray(r.key_takeaways) && r.key_takeaways.length) {
    return r.key_takeaways.slice(0, 4).map((raw, idx) => {
      const parsedT = parseTimestampFromText(raw);
      const fallbackT = notes?.moments?.[idx]?.t0 ?? S.ev?.moments?.[idx]?.t0 ?? 0;
      const t = parsedT != null ? Math.min(parsedT, S.clip.duration) : fallbackT;
      const pair = firstSentencePair(raw);
      return {
        t,
        title: pair.head,
        sub: pair.rest,
      };
    });
  }
  // 2. From authored notes.moments (legacy clips without report)
  if (Array.isArray(notes?.moments) && notes.moments.length) {
    const rank = { high: 0, medium: 1, low: 2 };
    const picked = [...notes.moments]
      .sort((a, b) => (rank[a.confidence] ?? 1) - (rank[b.confidence] ?? 1) || a.t0 - b.t0)
      .slice(0, 4)
      .sort((a, b) => a.t0 - b.t0);
    return picked.map((m) => ({
      t: +m.t0,
      title: m.title,
      sub: firstSentencePair(m.observed).head,
    }));
  }
  // 3. Fallback to measured engine moments
  const byId = Object.fromEntries((S.ev?.events || []).map((e) => [e.id, e]));
  const eng = [...(S.ev?.moments || [])]
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .slice(0, 4)
    .sort((a, b) => a.t0 - b.t0);
  return eng.map((m) => {
    const evs = (m.events || []).map((id) => byId[id]).filter(Boolean);
    const labels = [...new Set(evs.map((e) => e.label))].slice(0, 3).join(" · ");
    const said = evs.map((e) => e.words || "").sort((a, b) => b.length - a.length)[0];
    return {
      t: m.t0,
      title: labels || `Multi-channel cluster (${m.lanes.join(", ")})`,
      sub: said ? `“${said}”` : `${m.lanes.length} active channels`,
    };
  });
}

function buildProfilePills() {
  const b = activeBaseline();
  const pills = [];
  if (b.f0_hz) {
    pills.push({ color: "var(--ch-voice)", label: "Pitch", val: `${Math.round(b.f0_hz)} Hz median` });
  }
  if (b.words_sec) {
    pills.push({ color: "var(--ch-voice)", label: "Active pace", val: `${b.words_sec} w/s` });
  }
  if (b.blink_rate_per_min != null) {
    pills.push({ color: "var(--ch-face)", label: "Blinks", val: `${b.blink_rate_per_min}/min` });
  }
  if (S.base.hr_bpm) {
    pills.push({ color: "var(--ch-phys)", label: "Est. pulse", val: `${Math.round(S.base.hr_bpm)} bpm` });
  } else if (b.hands_visible_pct != null) {
    const cuts = S.clip.cuts?.length ? ` · ${S.clip.cuts.length} cuts` : "";
    pills.push({ color: "var(--ch-body)", label: "Hands vis", val: `${b.hands_visible_pct}%${cuts}` });
  }
  if (!pills.length) {
    pills.push({ color: "var(--ch-face)", label: "Face tracked", val: `${S.clip.face_found_pct ?? 0}%` });
  }
  return pills.slice(0, 4);
}

function shortAuthorName(key) {
  const a = S.notes[key]?.author || key;
  if (/astra/i.test(a)) return "Astra";
  if (/opus|claude/i.test(a)) return "Opus";
  if (/local|qwen/i.test(a)) return "Local";
  return a.split(/\s+via\s+/i)[0].slice(0, 16);
}

function formatCueScore(val, cm, verbose) {
  if (val == null || !Number.isFinite(val)) return "unavailable";
  const base = Number.isFinite(cm?.baseline) ? cm.baseline : 0;
  const sd = val - base;
  const s = `${sd >= 0 ? "+" : ""}${sd.toFixed(1)} SD`;
  return verbose ? `${s} vs 0 baseline` : s;
}

function drawCueSparkline(c) {
  const cm = S.ev?.cue_meter;
  const series = scopedCueSeries();
  if (!cm || !series.length) return;
  const dpr = devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight;
  if (!W || !H) return;
  c.width = Math.round(W * dpr);
  c.height = Math.round(H * dpr);
  const g = c.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);

  const vals = series.map((p) => p.value).filter((v) => v != null && Number.isFinite(v));
  const base = Number.isFinite(cm.baseline) ? cm.baseline : 0;
  if (!vals.length) {
    g.strokeStyle = "rgba(148, 163, 184, 0.4)";
    g.setLineDash([3, 3]);
    g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke();
    g.setLineDash([]);
    return;
  }
  const lo = Math.min(...vals, base - 1.0);
  const hi = Math.max(base + 1.5, ...vals, lo + 0.5);
  const y = (v) => H - 4 - ((v - lo) / (hi - lo)) * (H - 8);
  const baseY = y(base);
  const dur = S.clip.duration || 1;
  const { maxStep } = cueStepParams(series);

  // Split series into contiguous valid segments (breaking across nulls, gaps, or speaker turns)
  const segments = [];
  let curSeg = [], prevPt = null;
  for (const p of series) {
    if (p.value == null || !Number.isFinite(p.value)) {
      if (curSeg.length) { segments.push(curSeg); curSeg = []; }
      prevPt = null;
      continue;
    }
    const gapBreak = prevPt && (p.t - prevPt.t > maxStep || (p.spk ?? "") !== (prevPt.spk ?? ""));
    if (gapBreak && curSeg.length) {
      segments.push(curSeg);
      curSeg = [];
    }
    curSeg.push({ px: (p.t / dur) * W, py: y(p.value) });
    prevPt = p;
  }
  if (curSeg.length) segments.push(curSeg);

  // Fill each contiguous segment against 0 SD baseline (no fill across gaps)
  g.fillStyle = "rgba(126, 178, 214, 0.16)";
  for (const seg of segments) {
    if (seg.length < 2) continue;
    g.beginPath();
    g.moveTo(seg[0].px, baseY);
    for (const pt of seg) g.lineTo(pt.px, pt.py);
    g.lineTo(seg[seg.length - 1].px, baseY);
    g.closePath();
    g.fill();
  }

  // Baseline 0 SD dashed line
  g.strokeStyle = "rgba(148, 163, 184, 0.4)";
  g.setLineDash([3, 3]);
  g.beginPath(); g.moveTo(0, baseY); g.lineTo(W, baseY); g.stroke();
  g.setLineDash([]);

  // Stroke contiguous segments only
  g.strokeStyle = col("cue-neutral");
  g.lineWidth = 1.5;
  g.beginPath();
  for (const seg of segments) {
    if (seg.length === 1) {
      g.moveTo(seg[0].px - 0.8, seg[0].py);
      g.lineTo(seg[0].px + 0.8, seg[0].py);
    } else {
      g.moveTo(seg[0].px, seg[0].py);
      for (let k = 1; k < seg.length; k++) g.lineTo(seg[k].px, seg[k].py);
    }
  }
  g.stroke();
}

function renderCueMeterCard() {
  const cm = S.ev?.cue_meter;
  if (!cm || !Array.isArray(cm.series) || !cm.series.length) return "";
  const series = scopedCueSeries();
  const base = Number.isFinite(cm.baseline) ? cm.baseline : 0;
  const minPeak = base + 1.0;
  const sorted = [...series].filter((p) => p.value != null && Number.isFinite(p.value)).sort((a, b) => b.value - a.value);
  const peaks = [];
  for (const p of sorted) {
    if (p.value <= minPeak) break;
    if (peaks.every((q) => Math.abs(q.t - p.t) > 6)) peaks.push(p);
    if (peaks.length >= 3) break;
  }
  peaks.sort((a, b) => a.t - b.t);
  const accNote = getCueAccuracyNote(cm);
  const weightsNote = getCueWeightsNote(cm);
  const spkLbl = activeSpeakerLabel();
  const titleSuffix = spkLbl ? ` (${spkLbl})` : "";

  return `
    <div class="sum-block">
      <div class="cue-card">
        <div class="cue-head">
          <span class="cue-title">Cue density vs. 0 SD baseline${esc(titleSuffix)}</span>
          <span class="exp-badge">EXPERIMENTAL</span>
        </div>
        ${sorted.length ? `
        <div class="cue-spark-wrap" id="cueSparkWrap" title="Click to jump along cue density curve">
          <canvas id="cueSparkCanvas"></canvas>
        </div>` : `<div class="cue-empty">No qualifying 6 s cue windows for ${esc(spkLbl || "this selection")}.</div>`}
        ${peaks.length ? `<div class="cue-peaks">
          ${peaks.map((p) => `<button type="button" class="cue-peak-btn" data-t="${+p.t}">${fmt(p.t)} · ${esc(formatCueScore(p.value, cm, true))}</button>`).join("")}
        </div>` : ""}
        <p class="cue-caveat">${esc(accNote)}</p>
        <p class="cue-weights">${esc(weightsNote)}</p>
      </div>
    </div>`;
}

function renderGaitAccordion() {
  const g = S.clip?.gait;
  if (!g || (g.visible_pct != null && g.visible_pct <= 0)) return "";
  const stats = [];
  if (g.visible_pct != null) stats.push(["Body visible", `${g.visible_pct}%`]);
  if (g.cadence_spm != null) stats.push(["Cadence", `${g.cadence_spm} spm`]);
  if (g.symmetry != null) stats.push(["Symmetry", typeof g.symmetry === "number" ? `${Math.round(g.symmetry * 100)}%` : String(g.symmetry)]);
  if (g.arm_swing != null) stats.push(["Arm swing", String(g.arm_swing)]);
  const metaSummary = [
    g.cadence_spm != null ? `${g.cadence_spm} spm` : null,
    g.visible_pct != null ? `${g.visible_pct}% vis` : null,
  ].filter(Boolean).join(" · ");

  return `
    <details class="acc" open>
      <summary>
        <span class="acc-dot" style="background:var(--ch-body)"></span>
        <span class="acc-title">Body &amp; gait</span>
        <span class="acc-meta">${esc(metaSummary)}</span>
      </summary>
      <div class="acc-body">
        ${stats.length ? `<div class="gait-grid">${stats.slice(0, 4).map(([k, v]) => `<div class="gait-stat"><span>${esc(k)}</span><strong>${esc(v)}</strong></div>`).join("")}</div>` : ""}
        ${g.notes ? `<p>${esc(g.notes)}</p>` : ""}
      </div>
    </details>`;
}

function sortedReadKeys() {
  const rank = (k) => (k === "notes-astra" ? 0 : k === "notes" ? 1 : k === "notes-local" ? 3 : 2);
  return Object.keys(S.notes).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

function hasReportContent(val) {
  if (!val) return false;
  if (typeof val === "string") return val.trim().length > 0;
  if (Array.isArray(val)) return val.some((x) => hasReportContent(x));
  if (typeof val === "object") return Object.values(val).some((x) => hasReportContent(x));
  return false;
}

function renderReportFieldBody(val) {
  if (!hasReportContent(val)) return "";
  if (typeof val === "string") {
    return val.trim().split(/\n{2,}/).map((p) => `<p>${esc(p.trim())}</p>`).join("");
  }
  if (Array.isArray(val)) {
    return val.filter((x) => hasReportContent(x)).map((x) => `<p>${esc(String(x).trim())}</p>`).join("");
  }
  if (typeof val === "object") {
    const groups = [
      ["Observations", val.observations ?? val.observed ?? val.summary],
      ["Innocent alternatives", val.alternatives ?? val.innocent_alternatives ?? val.also_could_be],
      ["Limits", val.limits ?? val.coverage_limits ?? val.caveats],
    ];
    const usedKeys = new Set([
      "observations", "observed", "summary",
      "alternatives", "innocent_alternatives", "also_could_be",
      "limits", "coverage_limits", "caveats",
    ]);
    const parts = [];
    for (const [lbl, item] of groups) {
      if (!hasReportContent(item)) continue;
      const text = Array.isArray(item) ? item.join(" ") : String(item).trim();
      parts.push(`<p><strong>${esc(lbl)}:</strong> ${esc(text)}</p>`);
    }
    for (const [k, item] of Object.entries(val)) {
      if (usedKeys.has(k) || !hasReportContent(item)) continue;
      const text = Array.isArray(item) ? item.join(" ") : String(item).trim();
      parts.push(`<p><strong>${esc(k.replaceAll("_", " "))}:</strong> ${esc(text)}</p>`);
    }
    return parts.join("");
  }
  return "";
}

function renderAuthoredV3ReportSections(r) {
  if (!r || typeof r !== "object") return "";
  const cm = S.ev?.cue_meter;
  const hasCueCard = Boolean(cm?.series?.length);
  const candidateFlashes = getRawFlashes().filter((f) => !f.articulation_possible);
  const blocks = [];

  if (hasReportContent(r.cue_meter_read)) {
    blocks.push(`
      <details class="acc">
        <summary>
          <span class="acc-dot" style="background:var(--cue-neutral)"></span>
          <span class="acc-title">Cue density read</span>
          <span class="acc-meta">Experimental · caveats</span>
        </summary>
        <div class="acc-body">
          ${renderReportFieldBody(r.cue_meter_read)}
          <p class="cue-caveat">${esc(getCueAccuracyNote(cm))}</p>
          ${!hasCueCard ? `<p class="cue-weights">${esc(getCueWeightsNote(cm))}</p>` : ""}
        </div>
      </details>`);
  }

  if (hasReportContent(r.micro_expressions)) {
    const meta = candidateFlashes.length ? `${candidateFlashes.length} candidates` : "Observations & limits";
    blocks.push(`
      <details class="acc">
        <summary>
          <span class="acc-dot" style="background:var(--ch-face)"></span>
          <span class="acc-title">Micro-expressions &amp; brief flashes</span>
          <span class="acc-meta">${esc(meta)}</span>
        </summary>
        <div class="acc-body">${renderReportFieldBody(r.micro_expressions)}</div>
      </details>`);
  }

  if (hasReportContent(r.movement)) {
    const lb = S.clip?.lower_body_visible_pct;
    const meta = lb != null ? `${Math.round(lb)}% lower body` : "Observations & limits";
    blocks.push(`
      <details class="acc">
        <summary>
          <span class="acc-dot" style="background:var(--ch-body)"></span>
          <span class="acc-title">Movement, posture &amp; gait</span>
          <span class="acc-meta">${esc(meta)}</span>
        </summary>
        <div class="acc-body">${renderReportFieldBody(r.movement)}</div>
      </details>`);
  }

  if (hasReportContent(r.physiology)) {
    const meta = S.base.hr_bpm ? `${Math.round(S.base.hr_bpm)} bpm est.` : "Observations & limits";
    blocks.push(`
      <details class="acc">
        <summary>
          <span class="acc-dot" style="background:var(--ch-phys)"></span>
          <span class="acc-title">Physiology &amp; vocal modulation</span>
          <span class="acc-meta">${esc(meta)}</span>
        </summary>
        <div class="acc-body">${renderReportFieldBody(r.physiology)}</div>
      </details>`);
  }

  return blocks.join("");
}

function renderSummary() {
  const notes = currentNotes(), r = notes?.report || {}, b = activeBaseline();
  const spkLbl = activeSpeakerLabel();
  const keys = sortedReadKeys();
  const events = S.ev?.events || [];
  const count = (type) => events.filter((e) => e.type === type && eventMatchesSpeaker(e)).length;
  const lex = S.tr?.lexical, counts = lex?.counts;
  const phases = arcPhases();
  const links = events.filter((e) => e.lane === "congruence");

  const defaultHeadline = notes?.summary
    ? splitHeadline(notes.summary)
    : {
        head: `${fmtShort(S.clip.duration)} measured clip · ${S.ev?.moments?.length || 0} high-activity moments tracked across face, posture, and speech.`,
        rest: "",
      };

  const findings = buildTopFindings();
  const pills = buildProfilePills();

  // Channel accordion definitions (preserving every report field & measured fallback)
  const voiceText = r.voice || (b.f0_hz
    ? `${count("pitch_rise")} pitch rises, ${count("pitch_drop")} drops, ${count("flat_pitch")} steady stretches, and ${count("pause")} notable pauses against a ${b.f0_hz} Hz median (${b.loudness_dbfs} dBFS voiced level).`
    : "");
  const voiceMeta = b.f0_hz ? `${Math.round(b.f0_hz)} Hz · ${b.loudness_dbfs} dB` : (count("pause") ? `${count("pause")} pauses` : "");

  const wordsParts = [
    r.words || (counts
      ? `${counts.first_plural} plural first-person (“we/us/our”), ${counts.first_singular} singular (“I/me/my”), ${counts.negation} negations, and ${counts.repeat} restarts.`
      : ""),
    r.communication_style || "",
  ].filter(Boolean);
  const wordsCount = lex?.word_count ?? S.tr?.words?.length;
  const wordsMeta = wordsCount ? `${wordsCount} words` : "";

  const faceText = r.face || `Face tracked in ${S.clip.face_found_pct}% of frames. ${b.blink_rate_per_min ?? "—"} blinks/min, with ${count("blink_burst")} blink bursts and ${count("brow_raise")} brow lifts.`;
  const faceMeta = `${b.blink_rate_per_min ?? "—"}/m · ${S.clip.face_found_pct}%`;

  const bodyText = r.body || `Hands visible in ${b.hands_visible_pct ?? 0}% of frames. ${count("nod")} nods and ${count("shake")} head turn/shake sequences tracked.`;
  const bodyMeta = `${b.hands_visible_pct ?? 0}% hands`;

  const congText = r.congruence || (lex && !links.length ? "No close cross-channel matches passed timing and visibility checks." : "");
  const hasCongSection = Boolean(congText || links.length || phases.length);
  const congMeta = phases.length ? `${phases.length} chapters` : (links.length ? `${links.length} matches` : "");

  const caveatsText = notes?.caveats
    || "Word timings are approximate. Editing, camera framing, and audio compression shape the signals. Coinciding cues never establish intent or honesty.";

  $("#summaryPane").innerHTML = `
    <div class="sum-top">
      <div class="eyebrow-row">
        <span class="eyebrow">${notes ? esc(notes.author || "AI Read") : "Measured Overview · No AI Read Yet"}</span>
        ${keys.length > 1 ? `<div class="read-switcher" role="group" aria-label="Switch interpretation source">
          ${keys.map((k) => `<button type="button" data-read-key="${esc(k)}" class="${k === S.noteKey ? "on" : ""}" title="${esc(S.notes[k]?.author || k)}">${esc(shortAuthorName(k))}</button>`).join("")}
        </div>` : ""}
      </div>
      <p class="hero-headline">${esc(defaultHeadline.head)}${defaultHeadline.rest ? `<button type="button" class="inline-link" id="heroMoreBtn">${S.fullSummaryOpen ? "Less ▴" : "More ▾"}</button>` : ""}</p>
      ${defaultHeadline.rest ? `<div class="hero-more" id="heroMore" ${S.fullSummaryOpen ? "" : "hidden"}>${esc(defaultHeadline.rest)}</div>` : ""}
    </div>

    ${findings.length ? `
    <div class="sum-block">
      <div class="block-label">
        <span>Top findings</span>
        <span>Tap to watch</span>
      </div>
      <div class="findings-list">
        ${findings.map((f) => `
          <button type="button" class="finding-card" data-t="${+f.t}">
            <span class="ts-pill">${fmt(f.t)}</span>
            <span class="finding-body">
              <span class="finding-title">${esc(f.title)}</span>
              ${f.sub ? `<span class="finding-sub">${esc(f.sub)}</span>` : ""}
            </span>
          </button>`).join("")}
      </div>
    </div>` : ""}

    <div class="sum-block">
      <div class="block-label">
        <span>Delivery profile</span>
        <span>${esc(spkLbl ? `${spkLbl} baseline` : "Clip baseline")}</span>
      </div>
      <div class="profile-strip">
        ${pills.map((p) => `<span class="prof-pill"><i style="background:${p.color}"></i>${esc(p.label)} <strong>${esc(p.val)}</strong></span>`).join("")}
      </div>
    </div>

    ${renderCueMeterCard()}
    ${renderGaitAccordion()}
    ${renderAuthoredV3ReportSections(r)}

    ${voiceText ? `
    <details class="acc">
      <summary>
        <span class="acc-dot" style="background:var(--ch-voice)"></span>
        <span class="acc-title">Voice &amp; delivery</span>
        <span class="acc-meta">${esc(voiceMeta)}</span>
      </summary>
      <div class="acc-body"><p>${esc(voiceText)}</p></div>
    </details>` : ""}

    ${(wordsParts.length || lex) ? `
    <details class="acc">
      <summary>
        <span class="acc-dot" style="background:var(--ch-voice)"></span>
        <span class="acc-title">Words &amp; phrasing</span>
        <span class="acc-meta">${esc(wordsMeta)}</span>
      </summary>
      <div class="acc-body">
        ${wordsParts.map((p) => `<p>${esc(p)}</p>`).join("")}
        ${lex ? `<div class="lexical-chips">
          ${["filler", "hedge", "certainty", "first_plural", "first_singular", "negation"].filter((k) => counts?.[k] != null).map((k) =>
            `<span class="lex-chip" title="${esc(lex.per_min?.[k] ?? 0)} per min">${esc(k.replace("_", " "))} <strong>${esc(counts[k])}</strong></span>`
          ).join("")}
        </div>` : ""}
      </div>
    </details>` : ""}

    <details class="acc">
      <summary>
        <span class="acc-dot" style="background:var(--ch-face)"></span>
        <span class="acc-title">Face &amp; gaze</span>
        <span class="acc-meta">${esc(faceMeta)}</span>
      </summary>
      <div class="acc-body"><p>${esc(faceText)}</p></div>
    </details>

    <details class="acc">
      <summary>
        <span class="acc-dot" style="background:var(--ch-body)"></span>
        <span class="acc-title">Body &amp; hands</span>
        <span class="acc-meta">${esc(bodyMeta)}</span>
      </summary>
      <div class="acc-body">
        <p>${esc(bodyText)}</p>
        ${S.clip.cuts?.length ? `<div class="cut-links">${S.clip.cuts.map((t) => `<button type="button" class="cut-pill" data-t="${+t}">Cut ${fmt(t)}</button>`).join("")}</div>` : ""}
      </div>
    </details>

    ${hasCongSection ? `
    <details class="acc">
      <summary>
        <span class="acc-dot" style="background:var(--accent)"></span>
        <span class="acc-title">Channel alignment &amp; chapters</span>
        <span class="acc-meta">${esc(congMeta)}</span>
      </summary>
      <div class="acc-body">
        ${congText ? `<p>${esc(congText)}</p>` : ""}
        ${links.length ? `<div class="arc-jumps">${links.map((e) => `<button type="button" class="jump-row" data-t="${+e.t0}"><time>${fmt(e.t0)}</time><span>${esc(e.detail || e.label)}</span></button>`).join("")}</div>` : ""}
        ${phases.length ? `<div class="arc-jumps">${phases.map((a) => `<button type="button" class="jump-row" data-t="${+a.t0}"><time>${fmt(a.t0)}</time><span>${esc(a.label)}</span></button>`).join("")}</div>` : ""}
      </div>
    </details>` : ""}

    <details class="acc">
      <summary>
        <span class="acc-dot" style="background:var(--neutral-mark)"></span>
        <span class="acc-title">Baseline &amp; reading limits</span>
        <span class="acc-meta">${notes?.created ? esc(notes.created.slice(0, 10)) : "Caveats"}</span>
      </summary>
      <div class="acc-body">
        ${notes?.baseline ? `<p><strong>Baseline:</strong> ${esc(notes.baseline)}</p>` : ""}
        <p><strong>Limits:</strong> ${esc(caveatsText)}</p>
        ${!notes ? `<p class="hint">${staticSite ? "No authored AI read was included for this clip." : `In T3, ask to read clip ${esc(S.clip.id)} to add an authored interpretation.`}</p>` : ""}
        ${notes && !notes.report ? '<p class="hint">Legacy read format: measurements supplement channel breakdowns.</p>' : ""}
      </div>
    </details>`;

  const cueCanvas = $("#cueSparkCanvas");
  if (cueCanvas) requestAnimationFrame(() => drawCueSparkline(cueCanvas));
}

$("#summaryPane").addEventListener("click", (e) => {
  const readBtn = e.target.closest("button[data-read-key]");
  if (readBtn) {
    S.noteKey = readBtn.dataset.readKey;
    S.fullSummaryOpen = false;
    if (S.momentSource === "curated" && !currentNotes()?.moments?.length) S.momentSource = "engine";
    renderSummary();
    renderMoments();
    renderTimeline();
    tick(true);
    return;
  }
  if (e.target.id === "heroMoreBtn") {
    S.fullSummaryOpen = !S.fullSummaryOpen;
    const more = $("#heroMore");
    if (more) more.hidden = !S.fullSummaryOpen;
    e.target.textContent = S.fullSummaryOpen ? "Less ▴" : "More ▾";
    return;
  }
  const spark = e.target.closest("#cueSparkWrap");
  if (spark) {
    const r = spark.getBoundingClientRect();
    if (r.width > 0) seek(((e.clientX - r.left) / r.width) * S.clip.duration);
    return;
  }
  const jump = e.target.closest("button[data-t]");
  if (jump) {
    seek(+jump.dataset.t);
    video.play().catch(() => {});
  }
});

/* ------------------------------------------------------------------ Moments Tab & 0.25x Micro-Replay */
function buildUnifiedMoments() {
  const notes = currentNotes();
  const allFlashes = getRawFlashes();
  const highlightFlashes = allFlashes.filter((e) => !e.articulation_possible);
  const byId = Object.fromEntries((S.ev?.events || []).map((e) => [e.id, e]));

  if (S.momentSource === "flashes") {
    return allFlashes.map((f, idx) => {
      const artic = Boolean(f.articulation_possible);
      const peakStr = f.peak != null ? ` · peak intensity ${Math.round(f.peak * 100)}%` : "";
      return {
        kind: "flash",
        key: `fl-${idx}`,
        t0: f.t0,
        t1: f.t1 ?? (f.t0 + 0.25),
        title: f.label || "Micro-expression flash",
        observed: `${artic ? "Speech movement (possible) — " : ""}${f.detail || "Brief facial movement (<0.5 s)"}${peakStr}.`,
        channels: ["face"],
        confidence: artic ? "articulation" : "flash",
        articulationPossible: artic,
        flash: artic ? null : f,
      };
    });
  }

  if (S.momentSource === "curated" && notes?.moments?.length) {
    return notes.moments.map((n, idx) => {
      const t0 = +n.t0, t1 = +(n.t1 ?? (+n.t0 + 3));
      const overlapFlash = highlightFlashes.find((f) => f.t0 >= t0 - 0.5 && f.t0 <= t1 + 0.5);
      return {
        kind: "curated",
        key: `cu-${idx}`,
        t0,
        t1,
        title: n.title,
        observed: n.observed || "",
        channels: Array.isArray(n.channels) ? n.channels : (n.channels ? [n.channels] : []),
        could_mean: n.could_mean || [],
        also_could_be: n.also_could_be || [],
        confidence: n.confidence || "medium",
        research: n.research || "",
        flash: overlapFlash || null,
      };
    }).sort((a, b) => a.t0 - b.t0);
  }

  // Engine moments
  return (S.ev?.moments || []).map((m) => {
    const evs = (m.events || []).map((id) => byId[id]).filter(Boolean);
    const said = evs.map((e) => e.words || "").sort((a, b) => b.length - a.length)[0] || "";
    const labels = [...new Set(evs.map((e) => e.label))];
    const overlapFlash = highlightFlashes.find((f) => f.t0 >= m.t0 - 0.5 && f.t0 <= m.t1 + 0.5);
    return {
      kind: "engine",
      key: `en-${m.id}`,
      t0: m.t0,
      t1: m.t1,
      title: labels.slice(0, 2).join(" + ") || `Moment ${m.id}`,
      observed: said ? `“${said}”` : `${labels.join(" · ")}`,
      channels: m.lanes || [],
      could_mean: labels.length > 2 ? [`Detected signals: ${labels.join(", ")}`] : [],
      also_could_be: ["Measured coincidence cluster; check framing and speech cadence."],
      confidence: m.level || "medium",
      research: "",
      flash: overlapFlash || null,
    };
  }).sort((a, b) => a.t0 - b.t0);
}

function renderMoments() {
  const notes = currentNotes();
  const curatedLen = notes?.moments?.length || 0;
  const engineLen = S.ev?.moments?.length || 0;
  const flashLen = (S.ev?.events || []).filter((e) => e.type === "micro_expression").length;

  if (S.momentSource === "curated" && !curatedLen) S.momentSource = "engine";
  if (S.momentSource === "flashes" && !flashLen) S.momentSource = curatedLen ? "curated" : "engine";

  const cards = buildUnifiedMoments();
  $("#momentsCount").textContent = String(cards.length);

  $("#momentsBar").innerHTML = `
    <div class="filter-pills" role="group" aria-label="Moments source">
      ${curatedLen ? `<button type="button" class="f-pill ${S.momentSource === "curated" ? "on" : ""}" data-msrc="curated">Curated · ${curatedLen}</button>` : ""}
      <button type="button" class="f-pill ${S.momentSource === "engine" ? "on" : ""}" data-msrc="engine">Engine · ${engineLen}</button>
      ${flashLen ? `<button type="button" class="f-pill ${S.momentSource === "flashes" ? "on" : ""}" data-msrc="flashes">◆ Flashes · ${flashLen}</button>` : ""}
    </div>
    <button type="button" class="follow-btn ${S.followMoments ? "on" : ""}" id="followBtn" title="Auto-scroll Moments to playhead">Follow</button>`;

  if (!cards.length) {
    $("#momentList").innerHTML = '<p class="none" style="padding:8px">No moments detected in this clip.</p>';
    return;
  }

  $("#momentList").innerHTML = cards.map((c) => {
    const hasDetails = Boolean(c.could_mean?.length || c.also_could_be?.length || c.research);
    const replayTarget = c.flash ? { t0: c.flash.t0, t1: c.flash.t1 ?? (c.flash.t0 + 0.25), label: c.flash.label || c.title } : null;
    const dots = [...new Set((c.channels || []).map((ch) => FAMILY_COLOR[ch] || "var(--neutral-mark)"))]
      .slice(0, 4)
      .map((colStr) => `<i style="background:${colStr}"></i>`).join("");
    const confLabel = c.confidence === "articulation"
      ? "speech movement (possible)"
      : (c.confidence === "flash" ? "◆ <0.5s" : c.confidence);
    const confCls = c.confidence === "high"
      ? "high"
      : (c.confidence === "flash" ? "flash" : (c.confidence === "articulation" ? "articulation" : ""));
    const cardCls = c.kind === "flash" ? (c.articulationPossible ? "is-articulation" : "is-flash") : "";
    const detId = `m-det-${esc(c.key)}`;
    const ctrlAttr = hasDetails ? ` aria-controls="${detId}"` : "";

    return `
      <article class="m-card ${cardCls}" data-t0="${c.t0}" data-t1="${c.t1}">
        <button type="button" class="m-head" data-seek="${c.t0}">
          <span class="ts-pill">${fmt(c.t0)}</span>
          <span class="m-title">${esc(c.title)}</span>
          <span class="m-dots">${dots}</span>
          <span class="conf-tag ${confCls}">${esc(confLabel)}</span>
        </button>
        ${c.observed ? `<button type="button" class="m-obs" data-toggle-card aria-expanded="false"${ctrlAttr}><span class="m-obs-text">${esc(c.observed)}</span></button>` : ""}
        ${(replayTarget || hasDetails) ? `<div class="m-actions">
          ${replayTarget ? `<button type="button" class="replay-btn" data-replay-t0="${replayTarget.t0}" data-replay-t1="${replayTarget.t1}" data-replay-label="${esc(replayTarget.label)}">↺ Replay at 0.25×</button>` : ""}
          ${hasDetails ? `<button type="button" class="m-expand-btn" data-toggle-card aria-expanded="false" aria-controls="${detId}">Details ▾</button>` : ""}
        </div>` : ""}
        ${hasDetails ? `
          <div class="m-details" id="${detId}">
            ${c.could_mean?.length ? `<div class="m-sub"><strong>Could mean</strong><ul>${c.could_mean.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
            ${c.also_could_be?.length ? `<div class="m-sub"><strong>Innocent alternatives</strong><ul>${c.also_could_be.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
            ${!replayTarget ? `<button type="button" class="replay-btn" style="margin-top:4px" data-replay-t0="${c.t0}" data-replay-t1="${Math.min(c.t1, c.t0 + 2.5)}" data-replay-label="${esc(c.title)}">↺ Replay at 0.25×</button>` : ""}
            ${c.research ? `<details class="research-note"><summary>Research note</summary><p>${esc(c.research)}</p></details>` : ""}
          </div>` : ""}
      </article>`;
  }).join("");
}

$("#momentsPane").addEventListener("click", (e) => {
  const srcBtn = e.target.closest("button[data-msrc]");
  if (srcBtn) {
    S.momentSource = srcBtn.dataset.msrc;
    renderMoments();
    renderTimeline();
    syncMomentScroll(video.currentTime, true);
    return;
  }
  if (e.target.id === "followBtn") {
    S.followMoments = !S.followMoments;
    e.target.classList.toggle("on", S.followMoments);
    if (S.followMoments) syncMomentScroll(video.currentTime, true);
    return;
  }
  const rep = e.target.closest("button[data-replay-t0]");
  if (rep) {
    e.stopPropagation();
    startSlowMo(+rep.dataset.replayT0, +rep.dataset.replayT1, rep.dataset.replayLabel);
    return;
  }
  if (e.target.closest("details.research-note")) return;
  const tog = e.target.closest("[data-toggle-card]");
  if (tog) {
    const card = tog.closest(".m-card");
    if (card) {
      const open = card.classList.toggle("open");
      $$("[data-toggle-card]", card).forEach((el) => el.setAttribute("aria-expanded", String(open)));
      const btn = $(".m-expand-btn", card);
      if (btn) btn.textContent = open ? "Hide details ▴" : "Details ▾";
    }
    return;
  }
  const seekEl = e.target.closest("[data-seek]");
  if (seekEl) {
    seek(+seekEl.dataset.seek);
  }
});

function startSlowMo(t0, t1, label) {
  if (!S.clip) return;
  const start = Math.max(0, t0 - 0.3);
  const end = Math.min(S.clip.duration - 0.03, Math.max(t1, t0 + 0.12) + 0.3);
  const prevRate = S.loop ? S.loop.prevRate : (video.playbackRate || 1);
  S.loop = { t0: start, t1: end, label: label || "Micro-expression", prevRate };
  video.playbackRate = 0.25;
  $("#rate").value = "0.25";
  $("#slowMoLabel").textContent = `${S.loop.label} (${fmt(start)}–${fmt(end)})`;
  $("#slowMoBar").hidden = false;
  video.currentTime = start;
  tick(true);
  video.play().catch(() => {});
}

function exitSlowMo(silent) {
  if (!S.loop) return;
  const restoreRate = S.loop.prevRate && S.loop.prevRate !== 0.25 ? S.loop.prevRate : 1;
  S.loop = null;
  $("#slowMoBar").hidden = true;
  if (!silent) {
    video.playbackRate = restoreRate;
    $("#rate").value = String(restoreRate);
  }
}

$("#exitSlowMoBtn").addEventListener("click", () => exitSlowMo(false));
$("#stepBackBtn").addEventListener("click", () => { video.pause(); seek(video.currentTime - 1 / (S.clip?.fps || 30), true); });
$("#stepFwdBtn").addEventListener("click", () => { video.pause(); seek(video.currentTime + 1 / (S.clip?.fps || 30), true); });

function updateTimelineActiveMarkers(t) {
  $$(".mom-pill, .flash-tick[data-t0]", $("#momentsLane")).forEach((p) => {
    p.classList.toggle("cur", t >= +p.dataset.t0 - 0.15 && t <= +p.dataset.t1 + 0.15);
  });
}

let lastScrolledMomentKey = "";
function syncMomentScroll(t, force) {
  updateTimelineActiveMarkers(t);
  const cards = $$(".m-card", $("#momentList"));
  if (!cards.length) return;
  let active = null, nearest = null, bestDist = Infinity;
  for (const c of cards) {
    const t0 = +c.dataset.t0, t1 = +c.dataset.t1;
    const inside = t >= t0 - 0.15 && t <= t1 + 0.15;
    c.classList.toggle("cur", inside);
    if (inside && !active) active = c;
    const dist = t < t0 ? t0 - t : t > t1 ? t - t1 : 0;
    if (dist < bestDist) { bestDist = dist; nearest = c; }
  }

  const target = active || (force ? nearest : null);
  if (!target || (!S.followMoments && !force)) return;
  const key = `${target.dataset.t0}-${target.dataset.t1}`;
  if (key === lastScrolledMomentKey && !force) return;
  lastScrolledMomentKey = key;

  const pane = $("#momentsPane");
  if (pane.classList.contains("on") && pane.clientHeight > 0 && pane.scrollHeight > pane.clientHeight) {
    const top = target.offsetTop - 56;
    pane.scrollTo({ top: Math.max(0, top), behavior: force ? "auto" : "smooth" });
  }
}

/* ------------------------------------------------------------------ Live Tab (Deltas vs Baseline + v3 Slots) */
function renderBaseline() {
  const b = activeBaseline();
  const spkLbl = activeSpeakerLabel();
  const metaEl = $("#baselineMeta");
  if (metaEl) metaEl.textContent = spkLbl ? `${spkLbl} medians` : "Clip medians";
  const label = {
    f0_hz: "Pitch median · Hz",
    loudness_dbfs: "Voiced level · dBFS",
    words_sec: "Active pace · words/s",
    hnr_db: "Harmonicity · dB",
    jitter_pct: "Jitter",
    shimmer_pct: "Shimmer",
    blink_rate_per_min: "Blink rate / min",
    yaw_center: "Head turn centre",
    pitch_center: "Head tilt centre",
    brow_furrow: "Brow lower (resting)",
    brow_raise: "Brow lift (resting)",
    lip_press: "Lip press (resting)",
    hands_visible_pct: "Hands in frame",
    shoulder_gap: "Shoulder gap",
  };
  const rows = Object.entries(b)
    .filter(([k, v]) => label[k] && v != null)
    .map(([k, v]) => `<dt>${esc(label[k])}</dt><dd>${esc(k.endsWith("pct") ? `${v}%` : k.endsWith("center") ? `${v}°` : v)}</dd>`);
  if (S.base.hr_bpm) rows.push(`<dt>Heart rate median</dt><dd>${Math.round(S.base.hr_bpm)} bpm</dd>`);
  rows.push(`<dt>Face tracked</dt><dd>${esc(S.clip.face_found_pct)}% of frames</dd>`);
  $("#baseline").innerHTML = rows.join("");
}

const activeEvents = (t) => (S.ev?.events || []).filter(
  (e) => t >= e.t0 - 0.1 && t <= (e.t1 ?? e.t0) + 0.35 && e.type !== "nod" && eventMatchesSpeaker(e)
);

function updateVideoChips(t) {
  const show = S.layers.has("chips") && S.preset !== "clean";
  let html = "";
  if (show) {
    const visualChips = activeEvents(t).filter(
      (e) =>
        e.lane !== "words" &&
        e.lane !== "experimental" &&
        e.family !== "deception_cue" &&
        e.type !== "cue_density" &&
        !(e.type === "micro_expression" && e.articulation_possible)
    );
    html = visualChips.slice(0, 3).map((e) => {
      const c = eventFamilyColor(e);
      const isFlash = e.type === "micro_expression";
      return `<div class="chip" style="border-color:color-mix(in srgb, ${c} 55%, var(--border))"><i class="${isFlash ? "diamond" : ""}" style="background:${c}"></i>${esc(e.label)}</div>`;
    }).join("");
  }
  if (html !== lastChipsHtml) {
    $("#chips").innerHTML = html;
    lastChipsHtml = html;
  }
}

function interpCueMeter(t) {
  const s = scopedCueSeries();
  if (!Array.isArray(s) || !s.length) return null;
  const { maxStep, edgePad } = cueStepParams(s);

  if (t < s[0].t) {
    return (s[0].t - t <= edgePad && s[0].value != null && Number.isFinite(s[0].value)) ? s[0].value : null;
  }
  const last = s[s.length - 1];
  if (t >= last.t) {
    return (t - last.t <= edgePad && last.value != null && Number.isFinite(last.value)) ? last.value : null;
  }

  let lo = 0, hi = s.length - 2;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (s[m].t <= t) lo = m; else hi = m - 1;
  }
  const a = s[lo], b = s[lo + 1];
  const aOk = a?.value != null && Number.isFinite(a.value);
  const bOk = b?.value != null && Number.isFinite(b.value);
  const dt = b.t - a.t;
  const sameSpk = (a?.spk ?? "") === (b?.spk ?? "");

  if (aOk && bOk && sameSpk && dt <= maxStep) {
    return dt > 1e-6 ? a.value + ((t - a.t) / dt) * (b.value - a.value) : a.value;
  }
  if (aOk && t - a.t <= edgePad) return a.value;
  if (bOk && b.t - t <= edgePad) return b.value;
  return null;
}

function updateLive(i, t) {
  $("#liveTimeBadge").textContent = fmt(t);
  const s = S.sig, b = activeBaseline(), rec = S.tracks.frames[i] || {};
  const spkLbl = activeSpeakerLabel();
  const voiceTitle = $("#voiceCardTitle");
  if (voiceTitle) voiceTitle.textContent = spkLbl ? `Voice vs. ${spkLbl} baseline` : "Voice vs. baseline";

  // 1. Active events in Live
  const act = activeEvents(t);
  $("#activeEvents").innerHTML = act.length
    ? act.map((e) => {
        const lbl = e.type === "micro_expression" && e.articulation_possible
          ? `${e.label || "Micro-expression"} · speech movement (possible)`
          : e.label;
        const extra = e.type === "micro_expression" && e.peak != null
          ? `Peak ${Math.round(e.peak * 100)}% · ${Math.round(((e.t1 ?? e.t0) - e.t0) * 1000)} ms`
          : e.detail;
        return `<div class="active-item"><i style="background:${eventFamilyColor(e)}"></i><div><strong>${esc(lbl)}</strong>${extra ? `<small>${esc(extra)}</small>` : ""}</div></div>`;
      }).join("")
    : '<p class="none">Steady · close to personal baseline.</p>';

  // 2. Voice deltas vs baseline
  const hasVoice = Array.isArray(s.voiced);
  $("#voiceCard").hidden = !hasVoice;
  if (hasVoice) {
    const f0 = s.voiced[i] ? s.f0_hz?.[i] : null;
    const f0Base = b.f0_hz || (S.speakerFilter === "all" ? S.base.f0_hz : 0) || 0;
    let f0Delta = f0Base > 0 ? `vs ${Math.round(f0Base)} Hz` : "no spk ref", f0Cls = "";
    if (f0 != null && f0Base > 0) {
      const pctDiff = Math.round(((f0 - f0Base) / f0Base) * 100);
      f0Delta = `${pctDiff >= 0 ? "+" : ""}${pctDiff}% vs ${Math.round(f0Base)}`;
      f0Cls = Math.abs(pctDiff) >= 12 ? (pctDiff > 0 ? "up" : "down") : "";
    }

    const lvl = s.loudness_dbfs?.[i], lvlBase = b.loudness_dbfs;
    let lvlDelta = lvlBase != null ? `vs ${lvlBase} dB` : "no spk ref", lvlCls = "";
    if (lvl != null && lvlBase != null) {
      const d = lvl - lvlBase;
      lvlDelta = `${d >= 0 ? "+" : ""}${d.toFixed(1)} dB vs med`;
      lvlCls = Math.abs(d) >= 5 ? (d > 0 ? "up" : "down") : "";
    }

    const pace = s.words_sec?.[i], paceBase = b.words_sec;
    let paceDelta = paceBase != null ? `vs ${paceBase} w/s` : "no spk ref", paceCls = "";
    if (pace != null && paceBase != null) {
      const d = pace - paceBase;
      paceDelta = `${d >= 0 ? "+" : ""}${d.toFixed(1)} vs ${paceBase}`;
      paceCls = Math.abs(d) >= 0.8 ? (d > 0 ? "up" : "down") : "";
    }

    $("#voiceNow").innerHTML = `
      <div class="d-box"><span class="d-lbl">Pitch</span><span class="d-val">${f0 != null ? `${Math.round(f0)} Hz` : "Unvoiced"}</span><span class="d-delta ${f0Cls}">${esc(f0 != null ? f0Delta : "silent / consonant")}</span></div>
      <div class="d-box"><span class="d-lbl">Level</span><span class="d-val">${lvl != null ? `${lvl.toFixed(1)} dB` : "—"}</span><span class="d-delta ${lvlCls}">${esc(lvlDelta)}</span></div>
      <div class="d-box"><span class="d-lbl">Pace</span><span class="d-val">${pace != null ? `${pace.toFixed(1)} w/s` : "—"}</span><span class="d-delta ${paceCls}">${esc(paceDelta)}</span></div>`;
  }

  // 3. v3 Physiology & Motion deltas (auto-hidden when absent)
  const hasHr = Array.isArray(s.hr_bpm) && s.hr_bpm.some((v) => v != null);
  const hasMotion = Array.isArray(s.motion_energy) && s.motion_energy.some((v) => v != null);
  const hasCue = Boolean(S.ev?.cue_meter?.series?.length);
  const cueCav = $("#liveCueCaveat");
  $("#physioCard").hidden = !(hasHr || hasMotion || hasCue);
  if (cueCav) {
    cueCav.hidden = !hasCue;
    if (hasCue) cueCav.textContent = getCueAccuracyNote(S.ev?.cue_meter);
  }
  if (hasHr || hasMotion || hasCue) {
    const boxes = [];
    if (hasHr) {
      const hr = s.hr_bpm[i], hb = S.base.hr_bpm;
      const d = hr != null && hb ? Math.round(hr - hb) : null;
      boxes.push(`<div class="d-box"><span class="d-lbl">Pulse (rPPG)</span><span class="d-val">${hr != null ? `${Math.round(hr)} bpm` : "Low conf"}</span><span class="d-delta ${d && Math.abs(d) >= 5 ? "up" : ""}">${hr != null && d != null ? `${d >= 0 ? "+" : ""}${d} vs ${Math.round(hb)} bpm` : "head motion / light"}</span></div>`);
    }
    if (hasMotion) {
      const me = s.motion_energy[i], mb = S.base.motion_energy || 0.01;
      const ratio = me != null && mb > 0 ? me / mb : null;
      boxes.push(`<div class="d-box"><span class="d-lbl">Motion</span><span class="d-val">${me != null ? me.toFixed(2) : "—"}</span><span class="d-delta ${ratio && ratio >= 1.5 ? "up" : ""}">${ratio != null ? `${ratio.toFixed(1)}× baseline` : "—"}</span></div>`);
    }
    if (hasCue) {
      const cv = interpCueMeter(t);
      const valTxt = cv == null ? "unavailable" : formatCueScore(cv, S.ev.cue_meter, false);
      const subTxt = cv == null ? "outside valid window" : "vs 0 SD · experimental";
      boxes.push(`<div class="d-box"><span class="d-lbl">Cue density</span><span class="d-val ${cv == null ? "na" : ""}">${esc(valTxt)}</span><span class="d-delta">${esc(subTxt)}</span></div>`);
    }
    $("#physioNow").innerHTML = boxes.join("");
  }

  // 4. Head & Gaze vs Personal Centre
  const yaw = s.yaw?.[i], pitch = s.pitch?.[i], roll = s.roll?.[i];
  if (yaw != null) {
    const dy = yaw - S.base.yaw, dp = pitch - S.base.pitch, dr = (roll ?? 0) - S.base.roll;
    const hx = clamp(dy / 25) * 40, hy = clamp(dp / 20) * 40;
    const gx = clamp((((s.gaze_x?.[i] ?? 0) - S.base.gaze_x) * 40 + dy) / 40) * 44;
    const gy = clamp((-((s.gaze_y?.[i] ?? 0) - S.base.gaze_y) * 30 + dp) / 30) * 44;
    $("#headDot").setAttribute("cx", String(hx));
    $("#headDot").setAttribute("cy", String(hy));
    $("#gazeDot").setAttribute("cx", String(gx));
    $("#gazeDot").setAttribute("cy", String(gy));
    const side = (v, pos, neg) => (Math.abs(v) < 3.5 ? "at centre" : `${Math.abs(v).toFixed(0)}° ${v > 0 ? pos : neg}`);
    $("#headKv").innerHTML = `
      <dt>Turn Δ</dt><dd>${side(dy, "their left", "their right")}</dd>
      <dt>Tilt Δ</dt><dd>${side(dp, "down", "up")}</dd>
      <dt>Lean Δ</dt><dd>${side(dr, "left", "right")}</dd>
      <dt>Eyes</dt><dd>${(s.blink?.[i] ?? 0) > 0.45 ? "blink / closed" : "open"}</dd>`;
  } else {
    $("#headKv").innerHTML = '<dt>Face</dt><dd class="muted">Out of view in this frame</dd>';
  }

  // 5. Face Blendshapes sorted by positive shift above resting baseline
  const bsEntries = Object.entries(rec.bs || {})
    .filter(([k]) => !SKIP_BS.test(k))
    .map(([k, v]) => {
      const rest = S.bsBase[k] || 0;
      return { k, v, rest, delta: v - rest };
    })
    .sort((a, b) => b.delta - a.delta || b.v - a.v)
    .slice(0, 5);

  $("#bsBars").innerHTML = bsEntries.length
    ? bsEntries.map(({ k, v, rest, delta }) => {
        const dPct = Math.round(delta * 100);
        const dStr = `${dPct >= 0 ? "+" : ""}${dPct}`;
        return `<div class="b">
          <span class="b-name" title="Resting median: ${Math.round(rest * 100)}">${esc(BS_NAMES[k] || k)}</span>
          <div class="track">
            <div class="fill" style="width:${Math.round(v * 100)}%"></div>
            ${rest > 0.02 ? `<div class="base-tick" style="left:${Math.round(rest * 100)}%" title="Resting: ${Math.round(rest * 100)}"></div>` : ""}
          </div>
          <span class="n">${Math.round(v * 100)} <em>(${dStr})</em></span>
        </div>`;
      }).join("")
    : '<p class="none">Neutral / resting expression.</p>';

  // 6. v3 Gait & Posture live slot (only when meta.gait exists)
  const g = S.clip?.gait;
  const hasGait = Boolean(g && (g.visible_pct == null || g.visible_pct > 0));
  $("#gaitLiveCard").hidden = !hasGait;
  if (hasGait) {
    const sg = s.shoulder_gap?.[i], sgBase = b.shoulder_gap;
    const sgDelta = sg != null && sgBase != null ? `${((sg - sgBase) * 100).toFixed(1)}% vs rest` : "—";
    $("#gaitLiveKv").innerHTML = `
      ${g.cadence_spm != null ? `<dt>Cadence</dt><dd>${esc(g.cadence_spm)} steps/min</dd>` : ""}
      ${g.symmetry != null ? `<dt>Symmetry</dt><dd>${esc(typeof g.symmetry === "number" ? `${Math.round(g.symmetry * 100)}%` : g.symmetry)}</dd>` : ""}
      ${g.arm_swing != null ? `<dt>Arm swing</dt><dd>${esc(g.arm_swing)}</dd>` : ""}
      <dt>Shoulders Δ</dt><dd>${esc(sgDelta)}</dd>`;
  }
}

/* ------------------------------------------------------------------ Tabs & Sticky Phone Mini-Player */
$$("#panelTabs button[data-tab]").forEach((b) => b.addEventListener("click", () => {
  $$("#panelTabs button[data-tab]").forEach((x) => {
    const on = x === b;
    x.classList.toggle("on", on);
    x.setAttribute("aria-selected", String(on));
  });
  $$(".pane").forEach((p) => p.classList.toggle("on", p.dataset.pane === b.dataset.tab));
  if (b.dataset.tab === "moments") syncMomentScroll(video.currentTime || 0, true);
  if (b.dataset.tab === "live" && S.clip && S.tracks && S.sig) {
    const t = video.currentTime || 0;
    updateLive(frameIndex(t), t);
    liveDirty = false;
  }
  if (b.dataset.tab === "summary") {
    const cueCanvas = $("#cueSparkCanvas");
    if (cueCanvas) requestAnimationFrame(() => drawCueSparkline(cueCanvas));
  }
}));

let isDocked = false;
function updateDockState() {
  const sentinel = $("#videoSentinel"), dock = $("#videoDock");
  if (!S.clip || $("#player").hidden) return;
  syncHeaderHeightVar();
  syncOverlayButtons();
  const mobile = matchMedia("(max-width: 720px)").matches;
  if (!mobile) {
    if (isDocked) {
      isDocked = false;
      dock.classList.remove("docked");
      sentinel.style.height = "";
      document.documentElement.style.setProperty("--dock-h", "0px");
      tick(true);
    }
    return;
  }
  const headerH = $("#topBar").offsetHeight || 50;
  const rect = sentinel.getBoundingClientRect();
  // Hysteresis prevents any boundary oscillation while preserving fixed layout height on sentinel
  const shouldDock = isDocked ? rect.bottom < headerH + 36 : rect.bottom < headerH + 12;
  if (shouldDock !== isDocked) {
    if (shouldDock) {
      sentinel.style.height = `${sentinel.offsetHeight}px`;
      isDocked = true;
      dock.classList.add("docked");
      document.documentElement.style.setProperty("--dock-h", "64px");
    } else {
      isDocked = false;
      dock.classList.remove("docked");
      sentinel.style.height = "";
      document.documentElement.style.setProperty("--dock-h", "0px");
    }
    requestAnimationFrame(() => tick(true));
  }
}
window.addEventListener("scroll", updateDockState, { passive: true });

$("#miniScrollTop").addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
$("#videoWrap").addEventListener("click", (e) => {
  if (isDocked && !e.target.closest("button")) {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
});
$("#miniProgress").addEventListener("click", (e) => {
  if (!S.clip) return;
  const r = e.currentTarget.getBoundingClientRect();
  if (r.width > 0) seek(((e.clientX - r.left) / r.width) * S.clip.duration);
});

/* ------------------------------------------------------------------ Playback & Shortcuts */
function seek(t, keepLoop) {
  if (!S.clip) return;
  const clamped = Math.max(0, Math.min(t, S.clip.duration - 0.04));
  if (S.loop && !keepLoop && (clamped < S.loop.t0 - 0.15 || clamped > S.loop.t1 + 0.15)) {
    exitSlowMo(false);
  }
  video.currentTime = clamped;
  tick(true);
}

let lastI = -1;
function tick(force) {
  if (!S.clip || !S.tracks || !S.sig) return;
  let t = video.currentTime || 0;
  if (S.loop && t >= S.loop.t1) {
    video.currentTime = S.loop.t0;
    t = S.loop.t0;
  }
  const i = frameIndex(t);
  const p = pct(t);
  $("#playhead").style.left = p;
  $("#miniProgressFill").style.width = p;
  const timeStr = `${fmt(t)} / ${fmt(S.clip.duration)}`;
  $("#timeLabel").textContent = timeStr;
  $("#miniTimeLabel").textContent = timeStr;

  const liveVisible = $("#livePane").classList.contains("on");
  const momentsVisible = $("#momentsPane").classList.contains("on");
  if (i !== lastI || force) {
    drawOverlay(i, t);
    updateVideoChips(t);
    updateTimelineActiveMarkers(t);
    if (liveVisible) {
      updateLive(i, t);
      liveDirty = false;
    } else {
      liveDirty = true;
    }
    if (momentsVisible) {
      syncMomentScroll(t, false);
    }
    lastI = i;
  } else if (liveVisible && liveDirty) {
    updateLive(i, t);
    liveDirty = false;
  }
  updateTranscript(t, force);
}

(function loop() {
  if (!video.paused) tick(false);
  requestAnimationFrame(loop);
})();

function syncPlayIcons() {
  const d = video.paused ? "M7 5v14l12-7z" : "M6 5h4v14H6zM14 5h4v14h-4z";
  $$(".play-path").forEach((el) => el.setAttribute("d", d));
}
video.addEventListener("seeked", () => tick(true));
video.addEventListener("loadedmetadata", () => tick(true));
video.addEventListener("play", syncPlayIcons);
video.addEventListener("pause", syncPlayIcons);

const togglePlay = () => (video.paused ? video.play() : video.pause());
$("#playBtn").addEventListener("click", togglePlay);
$("#miniPlayBtn").addEventListener("click", togglePlay);

$("#rate").addEventListener("change", (e) => {
  const r = +e.target.value;
  if (S.loop && r !== 0.25) exitSlowMo(true);
  video.playbackRate = r;
});

function jumpMoment(dir) {
  if (!S.clip) return;
  const t = video.currentTime;
  const ms = getTimelineMoments().map((m) => m.t0).sort((a, b) => a - b);
  if (!ms.length) return;
  const eps = S.momentSource === "flashes" ? 0.06 : 0.25;
  const target = dir > 0
    ? ms.find((x) => x > t + eps)
    : [...ms].reverse().find((x) => x < t - eps);
  if (target != null) {
    seek(target);
    syncMomentScroll(target, true);
  }
}
$("#nextMoment").addEventListener("click", () => jumpMoment(1));
$("#prevMoment").addEventListener("click", () => jumpMoment(-1));
$("#miniNextBtn").addEventListener("click", () => jumpMoment(1));
$("#miniPrevBtn").addEventListener("click", () => jumpMoment(-1));

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    setDrawer(false);
    $("#disclaimerPop").hidden = true;
    $("#layersPop").hidden = true;
    if (S.loop) exitSlowMo(false);
    return;
  }
  if (!S.clip || e.target.closest("select,button,input,textarea,summary")) return;
  const k = e.key;
  if (k === " ") { e.preventDefault(); togglePlay(); }
  else if (k === "ArrowRight") seek(video.currentTime + 2);
  else if (k === "ArrowLeft") seek(video.currentTime - 2);
  else if (k === ".") { video.pause(); seek(video.currentTime + 1 / (S.clip.fps || 30), true); }
  else if (k === ",") { video.pause(); seek(video.currentTime - 1 / (S.clip.fps || 30), true); }
  else if (k === "]") jumpMoment(1);
  else if (k === "[") jumpMoment(-1);
});

loadLibrary();
setInterval(async () => {
  if (staticSite || pendingClipId) return;
  const seqBefore = clipLoadSeq;
  const fresh = await listClips();
  if (!fresh || pendingClipId || clipLoadSeq !== seqBefore) return;
  const sig = (l) => l.map((c) => c.id + c.status + (c.has_notes || []).join() + c.mtime).join("|");
  if (sig(fresh) !== sig(S.clips)) {
    await loadLibrary(fresh, S.clip && { id: S.clip.id, time: video.currentTime });
  }
}, 4000);
