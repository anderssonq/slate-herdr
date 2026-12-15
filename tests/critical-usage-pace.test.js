// AC-USG-1 [critical: math]: limitBlock vectors V1-V6 of the plan (section 2.3) for lib/usage-limits.js.
// Time zone UTC. Window: Mon 2026-12-07 00:00Z to Mon 2026-12-14 00:00Z (7 d = 112 usable hours, 08-24).
// V7 (a clock change) lives in critical-usage-pace-dst.test.js: its zone is set before the first Date.
// The zone is set before the module under test is imported (dynamic import), so no Date is made earlier.
process.env.TZ = "UTC";

import { test } from "node:test";
import assert from "node:assert/strict";

const { limitBlock, perDay, firstDay } = await import("../lib/usage-limits.js");

const H = 3_600_000;
const WEEK = 7 * 86_400_000;
const START = Date.UTC(2026, 11, 7, 0, 0);
const RESETS = Date.UTC(2026, 11, 14, 0, 0);
const THU_8 = Date.UTC(2026, 11, 10, 8, 0);
const MON_10 = Date.UTC(2026, 11, 7, 10, 0);

const near = (actual, expected, eps = 1e-9) => assert.ok(Math.abs(actual - expected) < eps, `${actual} is not near ${expected}`);

test("V1: Thursday 08:00, 42% -> projected 98, budget 14.5, even 42.857, diff -1, tight", () => {
  const b = limitBlock(42, RESETS, WEEK, THU_8);
  assert.equal(b.pct, 42);
  assert.equal(b.resets, RESETS);
  assert.equal(b.start, START);
  near(b.even, 100 * 48 / 112);
  assert.equal(b.diff, -1);
  assert.equal(b.level, "tight");
  assert.equal(b.pace.state, "ok");
  near(b.pace.projected, 98);
  assert.equal(b.pace.runsOutAt, null);
  near(b.pace.budgetPerDay, 14.5);
  near(perDay(42, RESETS, THU_8, WEEK), 14);
  assert.equal(firstDay(RESETS, THU_8, WEEK), false);
});

test("V2: Thursday 08:00, 60% -> projected 140, runs out Saturday 00:00Z, level over", () => {
  const b = limitBlock(60, RESETS, WEEK, THU_8);
  near(b.pace.projected, 140);
  assert.equal(b.pace.runsOutAt, Date.UTC(2026, 11, 12, 0, 0));
  assert.equal(b.level, "over");
});

test("V3: Monday 10:00, 5% -> elapsed floored to 16 h, projected 35, level ok", () => {
  const b = limitBlock(5, RESETS, WEEK, MON_10);
  near(b.pace.projected, 35);
  assert.equal(b.pace.runsOutAt, null);
  assert.equal(b.level, "ok");
  near(b.even, 100 * 2 / 112); // the even point is not floored
  assert.equal(b.diff, 3);
  assert.equal(firstDay(RESETS, MON_10, WEEK), true);
  near(perDay(5, RESETS, MON_10, WEEK), 5);
});

test("V4: a 5 h window by the clock -> even 60, projected 50, diff -30, ok, no budget per day", () => {
  const now = Date.UTC(2026, 11, 10, 9, 0);
  const b = limitBlock(30, now + 2 * H, 5 * H, now);
  near(b.even, 60);
  near(b.pace.projected, 50);
  assert.equal(b.pace.runsOutAt, null);
  assert.equal(b.pace.budgetPerDay, null);
  assert.equal(b.diff, -30);
  assert.equal(b.level, "ok");
  assert.equal(b.start, now - 3 * H);
});

test("V4 floor: a short window never takes less than windowMs / 10 as elapsed", () => {
  const now = Date.UTC(2026, 11, 10, 9, 0);
  const b = limitBlock(5, now + 4.9 * H, 5 * H, now); // 6 minutes in; floor is 30 minutes
  near(b.pace.projected, 50);
});

test("V4 short window that runs out before its reset is over, with the run-out time", () => {
  const now = Date.UTC(2026, 11, 10, 10, 0);
  const b = limitBlock(90, now + 1 * H, 5 * H, now); // 4 h in: projected 112.5
  assert.equal(b.level, "over");
  near(b.pace.projected, 112.5);
  near(b.pace.runsOutAt, now + 10 * 4 * H / 90, 1);
  assert.ok(b.pace.runsOutAt < b.resets);
});

test("V5: pct 100 is out, for the week and for a short window", () => {
  const week = limitBlock(100, RESETS, WEEK, THU_8);
  assert.equal(week.pace.state, "out");
  assert.equal(week.level, "out");
  assert.equal(limitBlock(120, RESETS, WEEK, THU_8).level, "out");
  const short = limitBlock(100, THU_8 + 2 * H, 5 * H, THU_8);
  assert.equal(short.pace.state, "out");
  assert.equal(short.level, "out");
});

test("levels: tight starts at a projection of 85", () => {
  assert.equal(limitBlock(36, RESETS, WEEK, THU_8).level, "ok"); // projected 84
  assert.equal(limitBlock(37, RESETS, WEEK, THU_8).level, "tight"); // projected 86.3
});

test("V6: no block without a reading, without a reset, or when the reset has passed", () => {
  assert.equal(limitBlock(42, THU_8, WEEK, THU_8), null); // resets === now
  assert.equal(limitBlock(42, THU_8 - 1, WEEK, THU_8), null);
  assert.equal(limitBlock(42, null, WEEK, THU_8), null);
  assert.equal(limitBlock(42, 0, WEEK, THU_8), null);
  assert.equal(limitBlock(null, RESETS, WEEK, THU_8), null);
  assert.equal(limitBlock(undefined, RESETS, WEEK, THU_8), null);
  assert.equal(limitBlock(10, THU_8 - 1, 5 * H, THU_8), null);
});
