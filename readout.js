// Time ranges are half-open. A missing sample is not a low reading.
export const levels = ['calm', 'steady', 'elevated', 'high', 'peak'];
export const colors = ['#3a3a3c', '#8e8e93', '#e0a01e', '#f08a24', '#ff4d2e'];
export const label = level => level ? level[0].toUpperCase() + level.slice(1) : '—';
export const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
export function indexAt(items, t, key = 't') {
  let lo = 0, hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (items[mid][key] <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
export function windowAt(windows, t) {
  const item = windows[indexAt(windows, t, 't0')];
  return item && t < item.t1 ? item : null;
}
export function copy(value) {
  if (Array.isArray(value)) return value.map(copy).find(Boolean) || '';
  if (typeof value !== 'string' || /[%×]|\b(?:lies?|lied|lying|decept\w*|truth\w*|dishonest\w*)\b/i.test(value)) return '';
  return value.trim();
}
const sentence = value => copy(value).split(/(?<=[.!?])\s/)[0];
const at = m => m.t ?? (m.t0 + m.t1) / 2;
const relevant = e => !['experimental', 'words'].includes(e.lane) && !e.articulation_possible;

function legacyWindows(analysis, notes) {
  const events = (analysis.events || []).filter(relevant);
  // The engine emits a score every half second, centred on its timestamp.
  return (analysis.cue_meter?.series || []).map(({ t, value }) => {
    const note = notes.find(m => m.t0 <= t && t < m.t1);
    const nearby = events.filter(e => e.t0 <= t + .25 && e.t1 > t - .25);
    const level = Number.isFinite(value) ? levels[clamp(Math.floor(value * 2), 0, 4)] : null;
    return {
      t0: Math.max(0, t - .25), t1: t + .25, level,
      what: sentence(note?.observed) || [...new Set(nearby.map(e => copy(e.label)).filter(Boolean))].slice(0, 2).join(' and '),
      could_mean: sentence(note?.could_mean),
      could_also_be: sentence(note?.also_could_be),
    };
  });
}

function reading(w) {
  const level = levels.includes(w.level) ? w.level : null;
  const raised = levels.indexOf(level) >= 2;
  return {
    t0: w.t0, t1: w.t1, level, observed: !!copy(w.what) && !!copy(w.could_mean) && !!copy(w.could_also_be),
    what: copy(w.what) || (raised ? 'Several cues rise above the usual pattern.' : 'Signals stay close to the usual pattern.'),
    mean: copy(w.could_mean) || (raised ? 'Extra effort or deliberate emphasis.' : 'A familiar speaking rhythm.'),
    also: copy(w.could_also_be) || (raised ? 'The timing of a prepared line.' : 'A rehearsed passage.'),
  };
}

export function buildReadout(data, analysis, notes) {
  const authored = notes.bottom_line || {};
  const annotated = notes.moments || [];
  const windows = (data.windows ?? legacyWindows(analysis, annotated))
    .filter(w => Number.isFinite(w.t0) && w.t1 > w.t0).map(reading).sort((a, b) => a.t0 - b.t0);
  const events = new Map((analysis.events || []).filter(relevant).map(e => [e.id, e]));
  const raw = data.moments?.length ? data.moments : annotated.length ? annotated
    : analysis.moments?.length ? analysis.moments : [...events.values()].map(e => ({
      t: e.apex ?? e.t0, score: e.strength, title: e.label,
    }));
  const candidates = raw.filter(m => Number.isFinite(at(m))).map(m => {
    const t = at(m);
    const note = annotated.find(a => a.t0 <= t && t < a.t1);
    const labels = (m.events || []).map(id => copy(events.get(id)?.label)).filter(Boolean);
    const reason = copy(m.reason) || copy(note?.title) || copy(m.title) ||
      [...new Set(labels)].slice(0, 2).join(' and ') || 'A change in delivery';
    return { t, reason, thumb: m.thumb, score: m.score, level: m.level };
  });
  const selected = [];
  for (const r of authored.rewatch || []) {
    if (!Number.isFinite(r.t) || selected.some(m => m.t === r.t)) continue;
    const nearby = candidates.find(m => Math.abs(m.t - r.t) <= 1);
    selected.push({ ...nearby, t: r.t, reason: copy(r.why) || nearby?.reason || 'A change in delivery' });
  }
  if (!data.moments?.length) {
    const score = m => levels.indexOf(windowAt(windows, m.t)?.level) + (m.score || 0) / 100;
    candidates.sort((a, b) => score(b) - score(a));
  }
  for (const m of candidates) {
    if (selected.length >= 3) break;
    if (!selected.some(s => Math.abs(s.t - m.t) < 2)) selected.push(m);
  }
  const moments = selected.slice(0, 3).sort((a, b) => a.t - b.t).map(m => {
    const w = windowAt(windows, m.t);
    const note = annotated.find(a => a.t0 <= m.t && m.t < a.t1);
    const context = w?.level ? w : reading({ level: m.level, could_mean: sentence(note?.could_mean),
      could_also_be: sentence(note?.also_could_be) });
    return { ...m, level: w?.level ?? (data.moments?.length && !windows.length ? context.level : null),
      mean: context.mean, also: context.also };
  });
  const peak = windows.reduce((best, w) => Math.max(best, levels.indexOf(w.level)), -1);
  const fallback = peak < 0 ? 'No pressure reading is available for this clip.'
    : peak >= 2 ? 'Delivery shifts above the speaker’s usual range in parts of this clip.'
    : 'Delivery stays close to the speaker’s usual range where signals are available.';
  return { windows, moments, profile: data.profile || {}, profileNote: copy(authored.profile_notes),
    headline: copy(authored.headline) || copy(data.headline) || copy(data.bottom_line?.headline) || sentence(notes.summary) || fallback };
}
