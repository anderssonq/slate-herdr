// AC-USG-1 [critical: math], V7: in America/New_York a window over a clock change still counts 16 usable
// hours (08-24 local) for every day, because the days are told apart with setHours, not by adding 24 h.
// The zone is set before the first Date (and before the module under test is imported).
process.env.TZ = "America/New_York";

import { test } from "node:test";
import assert from "node:assert/strict";

const { limitBlock } = await import("../lib/usage-limits.js");
const { usableMsBetween } = await import("../lib/pace.js");

const H = 3_600_000;
const near = (actual, expected, eps = 1e-9) => assert.ok(Math.abs(actual - expected) < eps, `${actual} is not near ${expected}`);

test("the test zone really is New York with the clock changes of 2026", () => {
  assert.equal(new Date(2026, 2, 9).getTime() - new Date(2026, 2, 8).getTime(), 23 * H); // spring forward
  assert.equal(new Date(2026, 10, 2).getTime() - new Date(2026, 10, 1).getTime(), 25 * H); // fall back
});

test("V7 spring forward: the week of Sunday 2026-03-08 counts 16 h for every day", () => {
  const start = new Date(2026, 2, 2, 0, 0).getTime(); // Monday
  const resets = new Date(2026, 2, 9, 0, 0).getTime();
  assert.equal(usableMsBetween(start, resets), 7 * 16 * H);
  assert.equal(usableMsBetween(new Date(2026, 2, 8, 0, 0).getTime(), new Date(2026, 2, 9, 0, 0).getTime()), 16 * H);
  const now = new Date(2026, 2, 5, 8, 0).getTime(); // Thursday 08:00 local: 48 usable hours gone
  const b = limitBlock(42, resets, resets - start, now); // the window as the local week: 167 h
  assert.equal(b.start, start);
  near(b.even, 100 * 48 / 112);
  near(b.pace.projected, 98);
  near(b.pace.budgetPerDay, 14.5);
  assert.equal(b.level, "tight");
});

test("V7 spring forward: a reading taken after the change is counted by usable hours, not by wall hours", () => {
  const start = new Date(2026, 2, 2, 0, 0).getTime();
  const resets = new Date(2026, 2, 9, 0, 0).getTime();
  const now = new Date(2026, 2, 8, 12, 0).getTime(); // Sunday noon local, after the change: 6 days (96 h) + 4 h
  const b = limitBlock(50, resets, resets - start, now);
  near(b.even, 100 * 100 / 112);
  near(b.pace.projected, 50 * 112 / 100);
});

test("V7 fall back: the week of Sunday 2026-11-01 counts 16 h for every day", () => {
  const start = new Date(2026, 9, 26, 0, 0).getTime(); // Monday
  const resets = new Date(2026, 10, 2, 0, 0).getTime();
  assert.equal(usableMsBetween(start, resets), 7 * 16 * H);
  assert.equal(usableMsBetween(new Date(2026, 10, 1, 0, 0).getTime(), new Date(2026, 10, 2, 0, 0).getTime()), 16 * H);
  const now = new Date(2026, 9, 29, 8, 0).getTime(); // Thursday 08:00 local
  const b = limitBlock(60, resets, resets - start, now); // 169 h: the local week has a 25 h day
  assert.equal(b.start, start);
  near(b.pace.projected, 140);
  assert.equal(b.level, "over");
  assert.ok(b.pace.runsOutAt > now && b.pace.runsOutAt < resets);
});

test("V7: the run-out time of a window over the change lands on local midnight", () => {
  const resets = new Date(2026, 2, 9, 0, 0).getTime();
  const now = new Date(2026, 2, 5, 8, 0).getTime();
  const b = limitBlock(60, resets, resets - new Date(2026, 2, 2, 0, 0).getTime(), now); // same shape as V2, shifted into the change week
  assert.equal(b.pace.runsOutAt, new Date(2026, 2, 7, 0, 0).getTime());
});
