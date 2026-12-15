// Usage copy (plan 2.8): every own string of the Usage mod, English, no Intl, no toLocale*.
// Time zone UTC, fixed clock. Written from the plan before lib/usage-copy.js exists.
process.env.TZ = "UTC";

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const { LABELS, dayShort, noteLines, paceWords, resetWords, shortWords } = await import("../lib/usage-copy.js");

const at = (iso) => Date.parse(iso);
const NOW = at("2026-12-11T10:00:00Z"); // Friday
const EARLIER = at("2026-12-09T10:00:00Z"); // Wednesday: Fri 11:30 is not today
const HOUR = 3600000;

// noteLines: the dialog's two lines for one agent (facts come from usage-limits forecast()).
test("noteLines heading: the projection line and the per-day line", () => {
  const facts = { kind: "heading", projected: 98, perDay: 14, budgetPerDay: 14.5, firstDay: false, ok: false };
  const note = noteLines("Claude", facts, NOW);
  assert.equal(note.one, "Claude is heading for 98%.");
  assert.equal(note.two, "Using 14% a day. 14% would last.");
});

test("noteLines heading when ok says 'Up to' on the budget sentence", () => {
  const facts = { kind: "heading", projected: 60, perDay: 14, budgetPerDay: 14.5, firstDay: false, ok: true };
  const note = noteLines("Claude", facts, NOW);
  assert.equal(note.one, "Claude is heading for 60%.");
  assert.ok(note.two.endsWith("Up to 14% would last."), note.two);
});

test("noteLines first day: counts the use as a whole day", () => {
  const facts = { kind: "heading", projected: 35, perDay: 5, budgetPerDay: null, firstDay: true, ok: true };
  const note = noteLines("Claude", facts, NOW);
  assert.equal(note.two, "5% so far, counted as a whole day's use.");
});

test("noteLines runs out: the dry moment, the time before reset and the daily rate", () => {
  const facts = {
    kind: "runsOut", at: at("2026-12-11T11:30:00Z"), beforeResetMs: 36 * HOUR, perDay: 20, budgetPerDay: 10, firstDay: false,
  };
  const note = noteLines("Claude", facts, EARLIER);
  assert.equal(note.one, "Claude runs dry Fri ~11:30.");
  assert.equal(note.two, "1d 12h before reset. Using 20% a day.");
});

test("noteLines runs out the same day says today", () => {
  const facts = {
    kind: "runsOut", at: at("2026-12-11T11:30:00Z"), beforeResetMs: 36 * HOUR, perDay: 20, budgetPerDay: 10, firstDay: false,
  };
  assert.equal(noteLines("Claude", facts, NOW).one, "Claude runs dry today ~11:30.");
});

test("noteLines dry: the week is dry, with the reset day and the time left", () => {
  const facts = { kind: "dry", resets: at("2026-12-13T02:00:00Z") };
  const note = noteLines("Claude", facts, at("2026-12-11T22:00:00Z"));
  assert.equal(note.one, "Claude's week is dry.");
  assert.equal(note.two, "Resets Sunday 02:00, in 1d 4h.");
});

// paceWords
test("paceWords: within 1 point is on pace", () => {
  for (const diff of [0, 1, -1, 0.4, -0.9]) assert.equal(paceWords(diff), "on pace", String(diff));
});

test("paceWords: over and under pace", () => {
  assert.equal(paceWords(12), "12 points over pace");
  assert.equal(paceWords(-8), "8 under pace");
});

// resetWords
test("resetWords: today, tomorrow and a weekday", () => {
  assert.equal(resetWords(at("2026-12-11T14:30:00Z"), NOW), "resets today 14:30");
  assert.equal(resetWords(at("2026-12-12T02:00:00Z"), NOW), "resets tomorrow 02:00");
  assert.equal(resetWords(at("2026-12-13T02:00:00Z"), NOW), "resets Sun 02:00");
});

// shortWords
const block = (level, pace, resets = at("2026-12-14T00:00:00Z")) => ({ pct: 50, resets, start: resets - 604800000, even: 50, diff: 0, level, pace });

test("shortWords: ok heading", () => {
  assert.equal(shortWords(block("ok", { state: "ok", projected: 86.4, runsOutAt: null }), NOW), "heading for 86%");
});

test("shortWords: tight heading", () => {
  assert.equal(shortWords(block("tight", { state: "ok", projected: 97, runsOutAt: null }), NOW), "tight: heading for 97%");
});

test("shortWords: runs out, rounded to the half hour", () => {
  const runsOutAt = at("2026-12-11T11:20:00Z");
  assert.equal(shortWords(block("over", { state: "ok", projected: 140, runsOutAt }), EARLIER), "dry Fri ~11:30");
  assert.equal(shortWords(block("over", { state: "ok", projected: 140, runsOutAt }), NOW), "dry today ~11:30");
});

test("shortWords: out (100%) is dry until the reset", () => {
  const resets = at("2026-12-13T06:00:00Z");
  assert.equal(shortWords(block("out", { state: "out" }, resets), NOW), "dry until Sun 06:00");
});

// LABELS: the plan locks the values, not the key names. A8: evenPace and now are gone (no legend in Phase 1); the copy file
// also owns the loading lines and the short day names.
test("LABELS holds the fixed UI strings, and no legend strings", () => {
  const values = Object.values(LABELS);
  for (const text of [
    "Usage", "No limits", "Awaiting reading", "Collecting readings: the chart fills in over the week.",
    "This computer", "Settings",
  ]) assert.ok(values.includes(text), `missing label: ${text}`);
  assert.ok(!("evenPace" in LABELS) && !("now" in LABELS), "LABELS.evenPace and LABELS.now are removed");
  assert.ok(!values.includes("even pace") && !values.includes("now"), `no legend values: ${JSON.stringify(values)}`);
});

test("LABELS owns the two loading lines", () => {
  assert.equal(LABELS.loadingAgents, "Reading the installed agents.");
  assert.equal(LABELS.loadingRow, "Reading usage.");
});

test("dayShort(ms) gives the three-letter day name of the local day", () => {
  const SUN = at("2026-12-13T12:00:00Z");
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  names.forEach((name, i) => assert.equal(dayShort(SUN + i * 24 * HOUR), name));
  assert.equal(dayShort(NOW), "Fri");
});

test("the copy file uses no Intl and no toLocale*", () => {
  const source = readFileSync(fileURLToPath(new URL("../lib/usage-copy.js", import.meta.url)), "utf8");
  assert.ok(!/\bIntl\b/.test(source), "Intl found");
  assert.ok(!/toLocale/.test(source), "toLocale* found");
});
