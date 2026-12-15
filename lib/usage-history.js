// The week history of the usage windows: one small JSON state file of times and percents.
// Pure: the file calls are handed in (deps.readTextFile, deps.writeTextFile), nothing here
// touches the app. No token, no body text and no path ever reaches the file.
//
// Shape: { v: 1, series: { "claude|7 d": { resetsAt, windowMs, points: [[at, percent]] } } }
//
// Herdr creates the missing folders when writeTextFile gets `expected: null`, so there is no
// makeDir. Every write passes the text it read (or null) as the third argument.

import { windowMsOf } from "./usage-limits.js";

export const HISTORY_REL = ".local/state/slate-herdr/usage/history.json";

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const BUCKET_MS = 10 * MIN;
const FUTURE_SLACK_MS = 5 * MIN;
const MAX_POINTS = 1200;
const MAX_DOC_CHARS = 256 * 1024;

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const emptyDoc = () => ({ v: 1, series: {} });
// How far two resetsAt values of one window may drift before it counts as a new window.
const resetTolerance = (windowMs) => Math.min(3 * HOUR, windowMs / 10);

// Samples of one entry: one per window that has a finite later resetsAt and a known length.
export function samplesOf(key, entry) {
  if (!entry || entry.state !== "ok" || entry.data?.kind !== "limits" || !Array.isArray(entry.data.windows)) return [];
  const at = entry.data.at ?? entry.at;
  if (!isNum(at)) return [];
  const out = [];
  for (const w of entry.data.windows) {
    if (!w || !isNum(w.resetsAt) || w.resetsAt <= at || !isNum(w.percent)) continue;
    const windowMs = windowMsOf(w.label);
    if (windowMs == null) continue;
    const percent = Math.round(Math.min(100, Math.max(0, w.percent)) * 10) / 10;
    out.push({ series: `${key}|${w.label}`, resetsAt: w.resetsAt, windowMs, at, percent });
  }
  return out;
}

function addPoint(points, at, percent) {
  const last = points[points.length - 1];
  if (last) {
    if (at < last[0]) return;
    if (Math.floor(at / BUCKET_MS) === Math.floor(last[0] / BUCKET_MS)) {
      points[points.length - 1] = [at, percent];
      return;
    }
    const prev = points[points.length - 2];
    if (prev && prev[1] === last[1] && last[1] === percent) {
      points[points.length - 1] = [at, percent];
      return;
    }
  }
  points.push([at, percent]);
  if (points.length > MAX_POINTS) points.splice(0, points.length - MAX_POINTS);
}

function shrinkToCap(doc) {
  while (JSON.stringify(doc).length > MAX_DOC_CHARS) {
    let big = null;
    for (const s of Object.values(doc.series)) if (!big || s.points.length > big.points.length) big = s;
    if (!big || big.points.length < 2) return;
    big.points = big.points.slice(Math.floor(big.points.length / 2));
  }
}

export function merge(doc, samples, now) {
  const next = JSON.parse(JSON.stringify(doc));
  const before = JSON.stringify(next);
  for (const s of samples) {
    if (!s || !isNum(s.at) || !isNum(s.resetsAt) || !isNum(s.windowMs) || !isNum(s.percent)) continue;
    if (s.at > now + FUTURE_SLACK_MS || s.at < s.resetsAt - s.windowMs) continue;
    if (s.resetsAt <= now) continue;
    let series = next.series[s.series];
    const tolerance = resetTolerance(s.windowMs);
    if (series && s.resetsAt < series.resetsAt - tolerance) continue; // a sample of an earlier window
    if (!series || s.resetsAt > series.resetsAt + tolerance) {
      series = { resetsAt: s.resetsAt, windowMs: s.windowMs, points: [] };
      next.series[s.series] = series;
    }
    addPoint(series.points, s.at, s.percent);
  }
  for (const [name, s] of Object.entries(next.series)) {
    if (!(s.resetsAt > now) || s.points.length === 0) delete next.series[name];
  }
  shrinkToCap(next);
  return { doc: next, changed: JSON.stringify(next) !== before };
}

export function parseHistory(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return emptyDoc();
  }
  if (!isObj(raw) || raw.v !== 1 || !isObj(raw.series)) return emptyDoc();
  const doc = emptyDoc();
  for (const [name, s] of Object.entries(raw.series)) {
    if (!isObj(s) || !isNum(s.resetsAt) || !isNum(s.windowMs) || !Array.isArray(s.points)) continue;
    const points = s.points
      .filter((p) => Array.isArray(p) && p.length === 2 && isNum(p[0]) && isNum(p[1]))
      .map((p) => [p[0], p[1]]);
    doc.series[name] = { resetsAt: s.resetsAt, windowMs: s.windowMs, points };
  }
  return doc;
}

// Read, merge, write only when something changed. A stale write is read and merged once more.
export async function saveSamples({ path, samples, now, deps }) {
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const text = await deps.readTextFile(path);
      const { doc, changed } = merge(parseHistory(text), samples, now);
      if (!changed) return { ok: true, wrote: false, doc };
      try {
        await deps.writeTextFile(path, JSON.stringify(doc), text ?? null);
        return { ok: true, wrote: true, doc };
      } catch {
        // stale: the loop reads and merges again; a second rejection ends it
      }
    }
  } catch {
    // a failing read lands here
  }
  return { ok: false, wrote: false, doc: null };
}

export function pointsFor(doc, key, label, resetsAt) {
  const s = doc?.series?.[`${key}|${label}`];
  if (!s || !isNum(resetsAt) || Math.abs(s.resetsAt - resetsAt) > resetTolerance(s.windowMs)) return [];
  return s.points;
}
