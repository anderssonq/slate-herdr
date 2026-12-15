// A limit reading as facts: the cache parser, the limit block and its forecast. Pure: no herdr or
// gpui imports, so Node tests import it. The words come from usage-copy.js.
//
// Ported from herdr-powertools, packages/agent-usage/mods/agent-usage/limits.js
// (commit f486492c8d7d173ed9b89b0db185f2f73cddae2c).
// Copyright 2026 Stefano Ginella. Licensed under the Apache License, Version 2.0.
// See LICENSES/Apache-2.0.txt and NOTICE.
//
// Changes from the original:
// - No Copilot month: every window is a week or shorter.
// - No Codex hold/confirm and no widget rows: only the pure parts remain.
// - No colors, no clock/day helpers, no Date formatting.
// - Returns facts (forecast), not English sentences.
// - Added windowMsOf, worst and forecast; fromCache returns { pct, resets, fiveHour } only.

import { pace, verdict as gauge, usableMsBetween, WEEK_MS, USABLE_DAY_MS } from "./pace.js";

const MIN_MS = 60_000;
const HOUR = 3_600_000;
const DAY_MS = 86_400_000;
const HALF_HOUR = 30 * MIN_MS;
const UNITS = { m: MIN_MS, h: HOUR, d: DAY_MS };

// "5 h" -> ms. The inverse of formatWindow. Anything else is null.
export function windowMsOf(label) {
  const m = typeof label === "string" ? /^(\d+) ([mhd])$/.exec(label) : null;
  return m ? Number(m[1]) * UNITS[m[2]] : null;
}

// ISO text or epoch ms -> ms, or null.
function toMs(x) {
  if (x === null || x === undefined) return null;
  const t = typeof x === "number" ? x : typeof x === "string" ? Date.parse(x) : NaN;
  return Number.isFinite(t) ? t : null;
}

// The statusline's cache as a weekly reading: the highest of the 7-day figure, the week's peak and
// its samples of the same window; the peak alone when the cache keeps each session (`week.seen`).
// -> null, or { pct, resets, fiveHour: { pct, resets } | null }
export function fromCache(text) {
  let c;
  try {
    c = JSON.parse(text);
  } catch {
    return null;
  }
  if (!c || typeof c !== "object" || typeof c.sevenDay !== "number") return null;
  const resets = toMs(c.sevenDayResets);
  const w = c.week && typeof c.week === "object" ? c.week : null;
  const same = w !== null && toMs(w.resets) === resets;
  let pct = c.sevenDay;
  if (same && typeof w.peak === "number" && w.seen && typeof w.seen === "object") pct = w.peak;
  else if (same) {
    if (typeof w.peak === "number") pct = Math.max(pct, w.peak);
    if (Array.isArray(w.samples)) for (const s of w.samples) if (Array.isArray(s) && Number.isFinite(s[1])) pct = Math.max(pct, s[1]);
  }
  const fiveHour = typeof c.fiveHour === "number" ? { pct: c.fiveHour, resets: toMs(c.fiveHourResets) } : null;
  return { pct, resets, fiveHour };
}

// One limit. Weeks count usable hours as the statusline does; a window under a day goes by the clock.
// -> null without a reading of this window.
export function limitBlock(pct, resets, windowMs, now) {
  if (pct == null || !resets || resets <= now) return null;
  const start = resets - windowMs;
  let even, p;
  if (windowMs >= DAY_MS) {
    const total = usableMsBetween(start, resets);
    even = total > 0 ? (100 * usableMsBetween(start, Math.min(now, resets))) / total : 0;
    p = pace(pct, resets, now, windowMs);
  } else {
    even = 100 * Math.max(0, Math.min(1, (now - start) / windowMs));
    const elapsed = Math.max(now - start, windowMs / 10);
    const projected = (pct * windowMs) / elapsed;
    const runsOutAt = pct < 100 && projected > 100 ? now + ((100 - pct) * elapsed) / pct : null;
    p = pct >= 100 ? { state: "out" } : { state: "ok", projected, runsOutAt: runsOutAt && runsOutAt < resets ? runsOutAt : null, budgetPerDay: null };
  }
  const level = p ? gauge(p).level : "ok";
  return { pct, resets, start, even, diff: Math.round(pct - even), level, pace: p };
}

// The week's average per usable day, with a floor of one usable day.
export function perDay(pct, resets, now, windowMs = WEEK_MS) {
  const start = resets - windowMs;
  const elapsed = Math.min(usableMsBetween(start, resets), Math.max(usableMsBetween(start, now), USABLE_DAY_MS));
  return elapsed > 0 ? (pct * USABLE_DAY_MS) / elapsed : 0;
}

// True while less than one usable day of the window has gone by.
export function firstDay(resets, now, windowMs = WEEK_MS) {
  return usableMsBetween(resets - windowMs, now) < USABLE_DAY_MS;
}

// [rank, projected]: out 3, runs out before the reset 2, tight 1, ok 0.
export function danger(b) {
  const p = b?.pace;
  if (!p) return [-1, 0];
  if (p.state === "out") return [3, 1000];
  if (p.runsOutAt) return [2, p.projected];
  return [b.level === "tight" ? 1 : 0, p.projected ?? b.pct];
}

// The block most in danger; the first wins a tie.
export function worst(blocks) {
  let best = null;
  let bestD = null;
  for (const b of blocks) {
    const d = danger(b);
    if (bestD === null || d[0] > bestD[0] || (d[0] === bestD[0] && d[1] > bestD[1])) {
      best = b;
      bestD = d;
    }
  }
  return best;
}

// A run-out time moves by many minutes between readings: it is said to the half hour.
export function dryAt(ms) {
  return Math.round(ms / HALF_HOUR) * HALF_HOUR;
}

// The facts of one block's forecast, for the copy file.
export function forecast(b, now) {
  const p = b.pace;
  if (p.state === "out") return { kind: "dry", resets: b.resets };
  const windowMs = b.resets - b.start;
  const days = windowMs >= DAY_MS;
  const day = days ? perDay(b.pct, b.resets, now, windowMs) : null;
  const first = days ? firstDay(b.resets, now, windowMs) : null;
  if (p.runsOutAt) {
    const at = dryAt(p.runsOutAt);
    return { kind: "runsOut", at, beforeResetMs: b.resets - at, perDay: day, budgetPerDay: p.budgetPerDay, firstDay: first };
  }
  return { kind: "heading", projected: Math.round(p.projected), perDay: day, budgetPerDay: p.budgetPerDay, firstDay: first, ok: b.level === "ok" };
}
