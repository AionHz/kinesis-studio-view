import { buildReadout, clamp, colors, copy, indexAt, label, levels, windowAt } from './readout.js';
import { makeTracker } from './tracking.js';
import { fmt, makeTimeline } from './timeline.js';

const $ = id => document.getElementById(id);
const video = $('video');
const timeline = makeTimeline($, seek, pause, play, jump);
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let clips = [], local = false, request = 0, active, tracker, model, frame;
let preset = 'Track', tab = 'Moments', currentWindow, currentWord, wordNodes = [];

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text != null) node.textContent = text;
  return node;
}
function message(text) {
  $('status').textContent = text;
  $('status').hidden = !text;
  document.querySelector('main').hidden = !!text;
}
async function json(path) {
  try {
    const response = await fetch(path, { cache: 'no-store' });
    return response.ok ? await response.json() : null;
  } catch { return null; }
}
async function listClips() {
  const api = await json('api/clips');
  local = Array.isArray(api);
  return local ? api : await json('clips.json') || [];
}
function showLibrary(list) {
  clips = list.filter(c => !c.status || c.status === 'ready');
  $('clips').replaceChildren(...clips.map(c => new Option(c.title || c.id, c.id)));
  if (active) $('clips').value = active.clip.id;
}
function locationClip() {
  const [id, time] = location.hash.slice(1).split('@');
  return { clip: clips.find(c => encodeURIComponent(c.id) === id || c.id === id) || clips[0], time: Number(time) || 0 };
}
function link(t) {
  if (active) history.replaceState(null, '', '#' + encodeURIComponent(active.clip.id) + '@' + +t.toFixed(2));
}
function noteFiles(clip) {
  const priority = name => name === 'notes-astra' ? 0 : name === 'notes' ? 1 : name === 'notes-local' ? 3 : 2;
  return [...(clip.has_notes || [])].filter(n => /^notes[\w-]*$/.test(n)).sort((a, b) => priority(a) - priority(b));
}
async function getNotes(clip, base) {
  const results = await Promise.all(noteFiles(clip).map(async n => [n, await json(base + n + '.json')]));
  return Object.fromEntries(results.filter(([, data]) => data));
}
async function getReadout(clip, base) {
  if (clip.has_readout === false) return null;
  // The original local server lists files but doesn't advertise optional data
  // in /api/clips. Avoid a failing request for every pre-v4 recording.
  if (local && clip.has_readout == null) {
    try {
      const dir = await fetch(base);
      if (dir.ok) {
        const listing = await dir.text();
        if (listing.includes('Directory listing for') && !listing.includes('href="readout.json"')) return null;
      }
    } catch { /* Other servers can serve files without directory listings. */ }
  }
  return json(base + 'readout.json');
}
async function openClip(clip, start = 0) {
  const ticket = ++request;
  video.pause();
  cancelAnimationFrame(frame);
  active = tracker = model = null;
  $('recap').hidden = true;
  icon('play', 'play', 'Play (Space)');
  if (!clip) {
    $('title').textContent = 'No clips';
    message('No clips are ready yet.');
    return;
  }
  $('title').textContent = clip.title || clip.id;
  $('clips').value = clip.id;
  message('Opening clip…');
  const base = 'library/' + encodeURIComponent(clip.id) + '/';
  video.src = base + 'video.mp4';
  const metadata = video.readyState >= 1 ? Promise.resolve() : new Promise(resolve => {
    const controller = new AbortController();
    const finish = () => { controller.abort(); resolve(); };
    for (const name of ['loadedmetadata', 'error', 'abort']) video.addEventListener(name, finish, { signal: controller.signal });
  });
  const [tracks, signals, events, transcript, data, notes] = await Promise.all([
    ...['tracks', 'signals', 'events', 'transcript'].map(name => json(base + name + '.json')),
    getReadout(clip, base), getNotes(clip, base), metadata,
  ]);
  if (ticket !== request) return;
  if (video.error || !tracks) {
    message(video.error ? 'This video could not be opened.' : 'Tracking data could not be opened.');
    return;
  }
  active = { clip, base, data: data || {}, notes, events: events || {}, signals: signals || {}, words: transcript?.words || [] };
  message('');
  tracker = makeTracker($('overlay'), video, tracks, active.signals, active.events.events || [], clip.cuts || []);
  tracker.resize();
  $('duration').textContent = fmt(clip.duration);
  renderTranscript();
  renderNotes();
  seek(start);
}
function renderNotes(previous) {
  const names = Object.keys(active.notes);
  $('author').replaceChildren(...names.map(n => new Option(copy(active.notes[n].author) || n, n)));
  $('author').hidden = names.length < 2;
  $('author').value = names.includes(previous) ? previous : names[0] || '';
  renderSummary();
}
function context(prefix, text) {
  const phrase = text.replace(new RegExp('^' + prefix + '[: ]+', 'i'), '')
    .replace(/^[A-Z](?=[a-z]| )/, c => c.toLowerCase());
  return prefix + ' ' + phrase + (/[.!?]$/.test(phrase) ? '' : '.');
}
function renderSummary() {
  const notes = active.notes[$('author').value] || {};
  model = buildReadout(active.data, active.events, notes);
  $('headline').textContent = $('recapTitle').textContent = model.headline;
  $('profile').replaceChildren(...['Composure', 'Energy', 'Consistency'].map(name => {
    const key = name.toLowerCase(), value = model.profile[key];
    const row = element('div', 'score', name);
    row.title = copy(model.profile.notes?.[key]);
    if (/too little|insufficient/i.test(row.title) || !Number.isInteger(value) || value < 1 || value > 5) row.append(element('span', '', '—'));
    else {
      const steps = element('div', 'steps');
      steps.setAttribute('role', 'img');
      steps.setAttribute('aria-label', name + ' ' + value + ' of 5');
      for (let i = 0; i < 5; i++) steps.append(element('i', i < value ? 'lit' : ''));
      row.append(steps);
    }
    return row;
  }));
  $('profileNote').textContent = model.profileNote;
  $('profileNote').hidden = !model.profileNote;
  $('cards').replaceChildren(...model.moments.map(m => momentCard(m, false)));
  $('recapMoments').replaceChildren(...model.moments.map(m => momentCard(m, true)));
  if (!model.moments.length) $('cards').textContent = 'No moments marked in this clip.';
  $('prev').disabled = $('next').disabled = !model.moments.length;
  timeline.set(model, active.signals, active.clip.duration);
  currentWindow = undefined;
  paint();
}
function momentCard(m, compact) {
  const button = element('button', 'moment');
  const body = element('span', 'momentBody');
  const line = element('span', 'momentLine');
  line.append(element('time', '', fmt(m.t)));
  if (m.level) {
    const tag = element('span', 'tag', label(m.level));
    tag.style.setProperty('--flame', colors[levels.indexOf(m.level)]);
    line.append(tag);
  }
  body.append(line, element('strong', '', m.reason));
  if (m.level) {
    body.append(element('span', 'alternative', context('Could mean', m.mean) + ' ' + context('Could also be', m.also)));
  }
  if (!compact && /^thumbs\/[\w.-]+\.(?:jpg|png|webp|jpeg)$/i.test(m.thumb)) {
    const img = new Image();
    img.alt = '';
    img.onerror = () => img.remove();
    img.src = active.base + m.thumb;
    button.append(img);
  }
  button.append(body);
  button.onclick = () => jump(m.t);
  return button;
}
function renderTranscript() {
  $('search').value = '';
  $('noResults').hidden = true;
  currentWord = null;
  wordNodes = [];
  const fragment = document.createDocumentFragment();
  let row, count = 0;
  for (const word of active.words) {
    if (!row || count >= 14 || (count > 5 && /[.!?]$/.test(wordNodes.at(-1).textContent))) {
      row = element('div', 'phrase');
      row.append(element('time', '', fmt(word.t0)), element('div', ''));
      fragment.append(row);
      count = 0;
    }
    const button = element('button', 'word', word.w);
    button.onclick = () => seek(word.t0);
    row.lastChild.append(button, ' ');
    wordNodes.push(button);
    count++;
  }
  $('words').replaceChildren(fragment);
  if (!wordNodes.length) $('words').textContent = 'Transcript unavailable.';
}
$('search').oninput = () => {
  const term = $('search').value.toLowerCase().trim();
  let matches = 0;
  for (const row of $('words').children) {
    row.hidden = !row.lastChild.textContent.toLowerCase().includes(term);
    if (!row.hidden) matches++;
  }
  $('noResults').hidden = !term || matches > 0;
};
function highlightWord(t) {
  const i = indexAt(active.words, t, 't0');
  const node = t < active.words[i]?.t1 ? wordNodes[i] : null;
  if (currentWord === node) return;
  currentWord?.classList.remove('current');
  currentWord = node;
  node?.classList.add('current');
  if (node && !$('search').value && !video.paused && !$('words').matches(':hover, :focus-within')) {
    const box = $('words');
    if (node.offsetTop + node.offsetHeight > box.scrollTop + box.clientHeight || node.offsetTop < box.scrollTop) {
      box.scrollTo({ top: node.offsetTop - box.clientHeight / 3, behavior: reduced.matches ? 'instant' : 'smooth' });
    }
  }
}
function updateNow(win) {
  const level = win?.level;
  const n = levels.indexOf(level);
  $('level').textContent = label(level);
  $('level').style.color = n >= 2 ? colors[n] : '';
  document.querySelectorAll('.meter i').forEach((step, i) => {
    step.style.backgroundColor = i <= n ? colors[i] : '';
    step.classList.toggle('selected', i === n);
  });
  const hasObservation = level || (win?.what && win.what !== 'No clear change to describe' && win.observed);
  $('what').textContent = hasObservation ? win.what : 'No pressure reading';
  $('mean').textContent = hasObservation ? context('Could mean', win.mean) : 'No baseline comparison is available here.';
  $('also').textContent = hasObservation ? context('Could also be', win.also) : '';
  if (!reduced.matches && level !== currentWindow?.level) $('level').animate([{ opacity: .5, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], 190);
}
function paint() {
  if (!model) return;
  const t = video.currentTime;
  tracker.draw(t, preset);
  timeline.update(t);
  const win = windowAt(model.windows, t);
  if (win !== currentWindow) {
    updateNow(win);
    currentWindow = win;
  }
  if ($('elapsed').textContent !== fmt(t)) $('elapsed').textContent = fmt(t);
  if (tab === 'Transcript') highlightWord(t);
}
function tick() {
  paint();
  if (!video.paused && !video.ended) frame = requestAnimationFrame(tick);
}
function resize() {
  tracker?.resize();
  paint();
}
new ResizeObserver(resize).observe($('overlay'));
window.addEventListener('resize', resize);
video.onloadedmetadata = resize;
video.onseeked = paint;
video.onerror = () => { if (active) message('This video could not be opened.'); };
function icon(id, name, action) {
  $(id).querySelector('use').setAttribute('href', '#' + name + 'Icon');
  $(id).setAttribute('aria-label', action);
  $(id).title = action;
}
video.onplay = () => {
  $('recap').hidden = true;
  icon('play', 'pause', 'Pause (Space)');
  cancelAnimationFrame(frame);
  tick();
};
video.onpause = () => {
  cancelAnimationFrame(frame);
  icon('play', 'play', 'Play (Space)');
  link(video.currentTime);
  paint();
};
video.onended = () => { $('recap').hidden = false; };
video.onvolumechange = () => icon('sound', video.muted ? 'mute' : 'sound', video.muted ? 'Unmute' : 'Mute');
function seek(t) {
  if (!active) return;
  $('recap').hidden = true;
  video.currentTime = clamp(t, 0, active.clip.duration);
  link(video.currentTime);
  paint();
}
function play() {
  if (!active) return;
  video.play().catch(error => { if (error.name !== 'AbortError') icon('play', 'play', 'Play (Space)'); });
}
function pause() {
  const wasPlaying = !video.paused;
  video.pause();
  return wasPlaying;
}
function jump(t) { seek(t); play(); }
function skip(direction) {
  const moments = model.moments;
  if (!moments.length) return;
  const t = video.currentTime;
  const target = direction > 0 ? moments.find(m => m.t > t + .15) || moments[0]
    : moments.findLast(m => m.t < t - .15) || moments.at(-1);
  seek(target.t);
}
$('prev').onclick = () => skip(-1);
$('next').onclick = () => skip(1);
$('play').onclick = video.onclick = () => video.paused ? play() : pause();
$('sound').onclick = () => { video.muted = !video.muted; };
$('replay').onclick = () => jump(0);
$('about').onclick = () => $('limits').showModal();
$('fullscreen').onclick = async () => {
  if (document.fullscreenElement) await document.exitFullscreen();
  else if ($('player').requestFullscreen) await $('player').requestFullscreen();
  else video.webkitEnterFullscreen?.();
};
function segmented(id, change) {
  const group = $(id);
  const buttons = [...group.children];
  function select(button) {
    buttons.forEach(b => b.setAttribute('aria-pressed', b === button));
    group.style.setProperty('--index', buttons.indexOf(button));
  }
  select(group.querySelector('[aria-pressed=true]'));
  for (const button of buttons) button.onclick = () => { select(button); change(button.textContent); };
}
segmented('presets', name => { preset = name; paint(); });
segmented('tabs', name => {
  tab = name;
  for (const panel of document.querySelectorAll('.panel')) panel.hidden = panel.id !== name.toLowerCase();
  timeline.draw();
  paint();
});
$('author').onchange = renderSummary;
$('clips').onchange = () => { location.hash = encodeURIComponent($('clips').value) + '@0'; };
window.onhashchange = () => {
  const { clip, time } = locationClip();
  if (clip && clip.id === active?.clip.id) seek(time);
  else openClip(clip, time);
};
window.addEventListener('keydown', e => {
  if (!model || e.altKey || e.ctrlKey || e.metaKey || $('limits').open || e.target.matches('input,select,textarea')) return;
  if (e.key === ' ' && e.target.matches('button:focus-visible') && !e.target.closest('.transport')) return;
  switch (e.key.toLowerCase()) {
    case ' ': $('play').click(); break;
    case 'arrowleft': seek(video.currentTime - 5); break;
    case 'arrowright': seek(video.currentTime + 5); break;
    case 'j': skip(-1); break;
    case 'k': skip(1); break;
    default: return;
  }
  e.preventDefault();
});

async function refresh() {
  if (document.hidden) return;
  const before = active;
  const ticket = request;
  const fresh = await json('api/clips');
  if (!Array.isArray(fresh) || active !== before || ticket !== request) return;
  const updated = fresh.find(c => c.id === before?.clip.id);
  if (JSON.stringify(fresh.filter(c => !c.status || c.status === 'ready')) !== JSON.stringify(clips)) showLibrary(fresh);
  if (!before) {
    if (!$('title').textContent || $('title').textContent === 'No clips') {
      const { clip, time } = locationClip();
      if (clip) openClip(clip, time);
    }
    return;
  }
  if (!updated) {
    const { clip, time } = locationClip();
    await openClip(clip, time);
    return;
  }
  if (updated.mtime === before.clip.mtime && String(updated.has_notes) === String(before.clip.has_notes)) return;
  const notes = await getNotes(updated, before.base);
  if (active !== before || Object.keys(notes).length !== noteFiles(updated).length) return;
  const selected = $('author').value;
  const keep = selected !== Object.keys(before.notes)[0];
  $('title').textContent = updated.title || updated.id;
  active.clip = updated;
  active.notes = notes;
  renderNotes(keep ? selected : null);
}

showLibrary(await listClips());
const initial = locationClip();
await openClip(initial.clip, initial.time);
if (local) setInterval(refresh, 4000);
