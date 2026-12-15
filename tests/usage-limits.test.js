// AC-USG-1 support: dryAt, perDay, firstDay, danger, worst and forecast of lib/usage-limits.js (plan 2.3).
// Same window as critical-usage-pace.test.js: Mon 2026-12-07 00:00Z to Mon 2026-12-14 00:00Z, time zone UTC.
process.env.TZ = "UTC";

import { test } from "node:test";
import assert from "node:assert/strict";

const { limitBlock, dryAt, perDay, firstDay, danger, worst, forecast } = await import("../lib/usage-limits.js");

const MIN = 60_000;
const H = 3_600_000;
const HALF = 30 * MIN;
const WEEK = 7 * 86_400_000;
const RESETS = Date.UTC(2026, 11, 14, 0, 0);
const THU_8 = Date.UTC(2026, 11, 10, 8, 0);
const MON_10 = Date.UTC(2026, 11, 7, 10, 0);
const FRI_9 = Date.UTC(2026, 11, 11, 9, 0); // 65 usable hours gone

const near = (actual, expected, eps = 1e-9) => assert.ok(Math.abs(actual - expected) < eps, `${actual} is not near ${expected}`);
const week = (pct, now = THU_8) => limitBlock(pct, RESETS, WEEK, now);

// ---- dryAt ----

test("dryAt: rounded to the half hour", () => {
  const at = (h, m, s = 0, ms = 0) => Date.UTC(2026, 11, 12, h, m, s, ms);
  assert.equal(dryAt(at(10, 0)), at(10, 0));
  assert.equal(dryAt(at(10, 14, 59, 999)), at(10, 0));
  assert.equal(dryAt(at(10, 16)), at(10, 30));
  assert.equal(dryAt(at(10, 29)), at(10, 30));
  assert.equal(dryAt(at(10, 44)), at(10, 30));
  assert.equal(dryAt(at(10, 46)), at(11, 0));
  assert.equal(dryAt(at(23, 50)), Date.UTC(2026, 11, 13, 0, 0));
  assert.equal(dryAt(Date.UTC(2026, 11, 11, 12, 34, 17)), Date.UTC(2026, 11, 11, 12, 30)); // Fri ~12:30
});

test("dryAt: the half-way point rounds up, and the result is always a multiple of 30 minutes", () => {
  assert.equal(dryAt(Date.UTC(2026, 11, 12, 10, 15)), Date.UTC(2026, 11, 12, 10, 30));
  for (let i = 0; i < 100; i++) assert.equal(dryAt(Date.UTC(2026, 11, 11, 3, i * 7, i)) % HALF, 0);
});

// ---- perDay, firstDay (week only) ----

test("perDay: the week's average per usable day, with a floor of one usable day", () => {
  near(perDay(42, RESETS, THU_8, WEEK), 14); // 42% in 48 usable hours
  near(perDay(60, RESETS, THU_8, WEEK), 20);
  near(perDay(5, RESETS, MON_10, WEEK), 5); // 2 usable hours, floored to 16
  near(perDay(70, RESETS, THU_8, WEEK), 70 / 3);
  assert.equal(perDay(0, RESETS, THU_8, WEEK), 0);
});

test("firstDay: true while less than one usable day has gone by", () => {
  assert.equal(firstDay(RESETS, MON_10, WEEK), true); // 2 h
  assert.equal(firstDay(RESETS, Date.UTC(2026, 11, 7, 0, 0), WEEK), true);
  assert.equal(firstDay(RESETS, Date.UTC(2026, 11, 7, 23, 59), WEEK), true); // 15 h 59 m
  assert.equal(firstDay(RESETS, Date.UTC(2026, 11, 8, 0, 0), WEEK), false); // 16 h
  assert.equal(firstDay(RESETS, THU_8, WEEK), false);
});

// ---- danger, worst ----

test("danger: [rank, projected] with out 3, over 2, tight 1, ok 0", () => {
  const ok = week(5, MON_10); // projected 35
  const tight = week(42); // 98
  const over = week(60); // 140
  const out = week(100);
  assert.deepEqual(danger(ok), [0, 35]);
  assert.equal(danger(tight)[0], 1);
  near(danger(tight)[1], 98);
  assert.equal(danger(over)[0], 2);
  near(danger(over)[1], 140);
  assert.equal(danger(out)[0], 3);
});

test("danger: a short window ranks the same way", () => {
  const now = Date.UTC(2026, 11, 10, 9, 0);
  const ok = limitBlock(30, now + 2 * H, 5 * H, now);
  assert.equal(danger(ok)[0], 0);
  near(danger(ok)[1], 50);
  assert.equal(danger(limitBlock(90, now + 2 * H, 5 * H, now))[0], 2); // 3 h in: projected 150
  assert.equal(danger(limitBlock(100, now + 2 * H, 5 * H, now))[0], 3);
});

test("worst: the block with the highest danger", () => {
  const ok = week(5, MON_10);
  const tight = week(42);
  const over = week(60);
  const out = week(100);
  assert.equal(worst([ok, tight, over, out]), out);
  assert.equal(worst([ok, over, tight]), over);
  assert.equal(worst([over, ok, tight]), over);
  assert.equal(worst([ok, tight]), tight);
  assert.equal(worst([ok]), ok);
});

test("worst: inside one rank the higher projection wins", () => {
  const low = week(60);
  const high = week(80); // both over: 140 and 186.7
  assert.equal(worst([low, high]), high);
  assert.equal(worst([high, low]), high);
});

test("worst: the first of equals wins", () => {
  const a = week(42);
  const b = week(42);
  assert.notEqual(a, b);
  assert.equal(worst([a, b]), a);
  assert.equal(worst([b, a]), b);
});

// ---- forecast ----

test("forecast: heading (V1, tight): projected, per day, budget, not first day, not ok", () => {
  assert.deepEqual(forecast(week(42), THU_8), {
    kind: "heading",
    projected: 98,
    perDay: 14,
    budgetPerDay: 14.5,
    firstDay: false,
    ok: false,
  });
});

test("forecast: heading rounds the projection", () => {
  const f = forecast(week(41), THU_8); // 95.67
  assert.equal(f.kind, "heading");
  assert.equal(f.projected, 96);
});

test("forecast: heading, ok, with the week's first day (V3)", () => {
  const f = forecast(week(5, MON_10), MON_10);
  assert.equal(f.kind, "heading");
  assert.equal(f.projected, 35);
  assert.equal(f.firstDay, true);
  assert.equal(f.ok, true);
  near(f.perDay, 5);
  near(f.budgetPerDay, 95 * 16 / 110);
});

test("forecast: runsOut (V2): the half-hour time, the time before reset, the facts of the pace", () => {
  assert.deepEqual(forecast(week(60), THU_8), {
    kind: "runsOut",
    at: Date.UTC(2026, 11, 12, 0, 0),
    beforeResetMs: 48 * H,
    perDay: 20,
    budgetPerDay: 10,
    firstDay: false,
  });
});

test("forecast: runsOut says `at` to the half hour and counts the time before the reset from it", () => {
  const b = week(70); // runs out Fri 12:34:17
  const f = forecast(b, THU_8);
  assert.equal(f.kind, "runsOut");
  assert.equal(f.at, Date.UTC(2026, 11, 11, 12, 30));
  assert.equal(f.at, dryAt(b.pace.runsOutAt));
  assert.equal(f.beforeResetMs, RESETS - f.at);
  near(f.perDay, 70 / 3);
  near(f.budgetPerDay, 7.5);
  assert.equal(f.firstDay, false);
});

test("forecast: dry when the limit is out", () => {
  assert.deepEqual(forecast(week(100), THU_8), { kind: "dry", resets: RESETS });
});

test("forecast: a window under a day has no per-day facts (heading)", () => {
  const now = Date.UTC(2026, 11, 10, 9, 0);
  const b = limitBlock(30, now + 2 * H, 5 * H, now);
  assert.deepEqual(forecast(b, now), {
    kind: "heading",
    projected: 50,
    perDay: null,
    budgetPerDay: null,
    firstDay: null,
    ok: true,
  });
});

test("forecast: a window under a day has no per-day facts (runsOut)", () => {
  const now = Date.UTC(2026, 11, 10, 10, 0);
  const b = limitBlock(90, now + H, 5 * H, now); // runs out 10:26:40
  assert.deepEqual(forecast(b, now), {
    kind: "runsOut",
    at: Date.UTC(2026, 11, 10, 10, 30),
    beforeResetMs: 30 * MIN,
    perDay: null,
    budgetPerDay: null,
    firstDay: null,
  });
});

test("forecast: a short window that is out is dry", () => {
  const now = Date.UTC(2026, 11, 10, 9, 0);
  assert.deepEqual(forecast(limitBlock(100, now + 2 * H, 5 * H, now), now), { kind: "dry", resets: now + 2 * H });
});

test("forecast: the kind follows the block's level", () => {
  assert.equal(forecast(week(36), THU_8).ok, true); // ok
  assert.equal(forecast(week(37), THU_8).ok, false); // tight
  assert.equal(forecast(week(37), THU_8).kind, "heading");
  assert.equal(forecast(week(60), THU_8).kind, "runsOut"); // over
  assert.equal(forecast(week(99, FRI_9), FRI_9).kind, "runsOut");
});
