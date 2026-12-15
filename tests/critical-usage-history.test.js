// [critical: data] AC-USG-5: the week history (lib/usage-history.js, pure; io handed in). One test per rule of plan 2.5.
//   - samplesOf: only ok limits entries, known windows, at = data.at ?? entry.at, clamp 0-100 with one decimal
//   - merge: reset per window (min(3 h, windowMs / 10)), 10-minute bucket, flat stretch, drops, caps, expired series, changed flag
//   - parseHistory: damaged input gives an empty document; bad points are dropped, not the file
//   - saveSamples: no write when unchanged, expected null for a missing file,compare-and-swap retry (at most 2 writes), never throws
//   - pointsFor: same window or nothing
// The fakes mimic Herdr: readTextFile -> null when the file is missing and a refusal from 1 MiB; writeTextFile(path, text, expected)
// is compare-and-swap (rejects when the current text differs from `expected`; `null` = the file must not exist).
// Probe P-U-1 (plan 12 A1): writeTextFile creates missing parent folders when expected is null (no makeDir); every stale case
// (wrong text, null on an existing file, text on a missing file) rejects with one error; the third argument is always explicit.
process.env.TZ = "UTC";
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
const load = (rel) => import(new URL(rel, root));

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const BUCKET = 10 * MIN;
const NOW = Date.UTC(2026, 11, 10, 8, 0, 0); // aligned to a 10-minute bucket
const B = Date.UTC(2026, 11, 10, 6, 0, 0); // bucket start, 2 h before NOW
const RESETS = Date.UTC(2026, 11, 14, 0, 0, 0); // Monday, window Dec 7 -> Dec 14
const WEEK = 7 * DAY;
const DOC_CAP = 256 * 1024;
const SERIES = "claude|7 d";
const PATH = "/fakehome/u/.local/state/slate-herdr/usage/history.json";
const FOLDER = "/fakehome/u/.local/state/slate-herdr/usage";

const clone = (v) => JSON.parse(JSON.stringify(v));
const docOf = (series = {}) => ({ v: 1, series });
const seriesOf = (points, { resetsAt = RESETS, windowMs = WEEK } = {}) => ({ resetsAt, windowMs, points });
const sampleOf = (at, percent, { series = SERIES, resetsAt = RESETS, windowMs = WEEK } = {}) => ({ series, resetsAt, windowMs, at, percent });
const limits = (windows, at) => ({ state: "ok", source: "api", at, data: { kind: "limits", windows, plan: null, at: null } });

// ---------- samplesOf ----------

test("AC-USG-5 samplesOf: only an ok entry of kind limits gives samples; every other state and kind gives []", async () => {
  const { samplesOf } = await load("lib/usage-history.js");
  const windows = [{ label: "7 d", percent: 40, resetsAt: RESETS }];
  assert.equal(samplesOf("claude", limits(windows, NOW)).length, 1);
  for (const state of ["loading", "failed", "error", "empty", "none"]) {
    assert.deepEqual(samplesOf("claude", { ...limits(windows, NOW), state }), [], state);
  }
  assert.deepEqual(samplesOf("claude", undefined), []);
  assert.deepEqual(samplesOf("claude", null), []);
  for (const kind of ["month", "stats", "other"]) {
    assert.deepEqual(samplesOf("claude", { state: "ok", at: NOW, data: { kind, windows, at: null } }), [], kind);
  }
});

test("AC-USG-5 samplesOf: one sample per window with the series name key|label and exactly these fields", async () => {
  const { samplesOf } = await load("lib/usage-history.js");
  const r5 = NOW + 2 * HOUR;
  const out = samplesOf("codex", limits([
    { label: "5 h", percent: 30, resetsAt: r5 },
    { label: "7 d", percent: 12, resetsAt: RESETS },
  ], NOW));
  assert.deepEqual(out, [
    { series: "codex|5 h", resetsAt: r5, windowMs: 5 * HOUR, at: NOW, percent: 30 },
    { series: "codex|7 d", resetsAt: RESETS, windowMs: WEEK, at: NOW, percent: 12 },
  ]);
});

test("AC-USG-5 samplesOf: a window with an unknown label is skipped", async () => {
  const { samplesOf } = await load("lib/usage-history.js");
  const out = samplesOf("claude", limits([
    { label: "Month", percent: 10, resetsAt: RESETS },
    { label: "3 w", percent: 10, resetsAt: RESETS },
    { label: "7 d", percent: 10, resetsAt: RESETS },
  ], NOW));
  assert.deepEqual(out.map((s) => s.series), [SERIES]);
});

test("AC-USG-5 samplesOf: a window needs a finite resetsAt later than at", async () => {
  const { samplesOf } = await load("lib/usage-history.js");
  const out = samplesOf("claude", limits([
    { label: "5 h", percent: 10, resetsAt: NOW }, // not later than at
    { label: "7 d", percent: 10, resetsAt: null },
  ], NOW));
  assert.deepEqual(out, []);
  for (const bad of [undefined, NaN, Infinity, "2026-12-14", NOW - 1]) {
    assert.deepEqual(samplesOf("claude", limits([{ label: "7 d", percent: 10, resetsAt: bad }], NOW)), [], String(bad));
  }
});

test("AC-USG-5 samplesOf: at = data.at ?? entry.at", async () => {
  const { samplesOf } = await load("lib/usage-history.js");
  const windows = [{ label: "7 d", percent: 10, resetsAt: RESETS }];
  const own = { state: "ok", at: NOW, data: { kind: "limits", windows, plan: null, at: NOW - HOUR } };
  assert.equal(samplesOf("codex", own)[0].at, NOW - HOUR, "the data time wins");
  const none = { state: "ok", at: NOW, data: { kind: "limits", windows, plan: null, at: null } };
  assert.equal(samplesOf("claude", none)[0].at, NOW, "null falls back to the entry time");
  const missing = { state: "ok", at: NOW, data: { kind: "limits", windows, plan: null } };
  assert.equal(samplesOf("claude", missing)[0].at, NOW, "absent falls back to the entry time");
});

test("AC-USG-5 samplesOf: the percent is clamped to 0-100 with one decimal", async () => {
  const { samplesOf } = await load("lib/usage-history.js");
  const pct = (percent) => samplesOf("claude", limits([{ label: "7 d", percent, resetsAt: RESETS }], NOW))[0]?.percent;
  assert.equal(pct(150), 100);
  assert.equal(pct(-5), 0);
  assert.equal(pct(41.54), 41.5);
  assert.equal(pct(41.56), 41.6);
  assert.equal(pct(0), 0);
  assert.equal(pct(100), 100);
});

// ---------- merge ----------

test("AC-USG-5 merge: a sample opens a series with resetsAt, windowMs and one point", async () => {
  const { merge } = await load("lib/usage-history.js");
  const out = merge(docOf(), [sampleOf(B, 41.5)], NOW);
  assert.equal(out.changed, true);
  assert.deepEqual(out.doc, docOf({ [SERIES]: seriesOf([[B, 41.5]]) }));
});

test("AC-USG-5 merge: reset per window, a resetsAt just under min(3 h, windowMs / 10) away keeps the series", async () => {
  const { merge } = await load("lib/usage-history.js");
  // 7 d window: the limit is min(3 h, 16.8 h) = 3 h
  const week = merge(docOf({ [SERIES]: seriesOf([[B, 50]]) }), [sampleOf(B + 20 * MIN, 52, { resetsAt: RESETS + 3 * HOUR - 1 })], NOW);
  assert.deepEqual(week.doc.series[SERIES].points, [[B, 50], [B + 20 * MIN, 52]]);
  // 5 h window: the limit is min(3 h, 30 min) = 30 min
  const r5 = NOW + 2 * HOUR;
  const key = "claude|5 h";
  const short = merge(docOf({ [key]: seriesOf([[NOW - HOUR, 30]], { resetsAt: r5, windowMs: 5 * HOUR }) }),
    [sampleOf(NOW - 30 * MIN, 31, { series: key, resetsAt: r5 + 30 * MIN - 1, windowMs: 5 * HOUR })], NOW);
  assert.deepEqual(short.doc.series[key].points, [[NOW - HOUR, 30], [NOW - 30 * MIN, 31]]);
});

test("AC-USG-5 merge: reset per window, a resetsAt just over min(3 h, windowMs / 10) away replaces the series", async () => {
  const { merge } = await load("lib/usage-history.js");
  const newWeek = RESETS + 3 * HOUR + 1;
  const week = merge(docOf({ [SERIES]: seriesOf([[B, 50]]) }), [sampleOf(B + 20 * MIN, 3, { resetsAt: newWeek })], NOW);
  assert.equal(week.changed, true);
  assert.deepEqual(week.doc.series[SERIES], seriesOf([[B + 20 * MIN, 3]], { resetsAt: newWeek }));

  const r5 = NOW + 2 * HOUR;
  const key = "claude|5 h";
  const newShort = r5 + 30 * MIN + 1;
  const short = merge(docOf({ [key]: seriesOf([[NOW - HOUR, 30]], { resetsAt: r5, windowMs: 5 * HOUR }) }),
    [sampleOf(NOW - 30 * MIN, 4, { series: key, resetsAt: newShort, windowMs: 5 * HOUR })], NOW);
  assert.deepEqual(short.doc.series[key], seriesOf([[NOW - 30 * MIN, 4]], { resetsAt: newShort, windowMs: 5 * HOUR }));
});

test("AC-USG-5 merge: de-dup keeps one point per 10-minute bucket and the newer one wins", async () => {
  const { merge } = await load("lib/usage-history.js");
  const same = merge(docOf({ [SERIES]: seriesOf([[B + MIN, 10]]) }), [sampleOf(B + 5 * MIN, 12)], NOW);
  assert.deepEqual(same.doc.series[SERIES].points, [[B + 5 * MIN, 12]]);
  assert.equal(same.changed, true);
  const next = merge(docOf({ [SERIES]: seriesOf([[B + MIN, 10]]) }), [sampleOf(B + BUCKET, 12)], NOW);
  assert.deepEqual(next.doc.series[SERIES].points, [[B + MIN, 10], [B + BUCKET, 12]]);
});

test("AC-USG-5 merge: a flat stretch is two points, the last point's time moves", async () => {
  const { merge } = await load("lib/usage-history.js");
  // two points that already differ in time, same percent: the third one moves the last
  const flat = merge(docOf({ [SERIES]: seriesOf([[B, 20], [B + 20 * MIN, 20]]) }), [sampleOf(B + 40 * MIN, 20)], NOW);
  assert.deepEqual(flat.doc.series[SERIES].points, [[B, 20], [B + 40 * MIN, 20]]);
  assert.equal(flat.changed, true);
  // only one earlier point: the new one is simply the second
  const two = merge(docOf({ [SERIES]: seriesOf([[B, 20]]) }), [sampleOf(B + 20 * MIN, 20)], NOW);
  assert.deepEqual(two.doc.series[SERIES].points, [[B, 20], [B + 20 * MIN, 20]]);
  // a change of percent ends the stretch: all three stay
  const moved = merge(docOf({ [SERIES]: seriesOf([[B, 20], [B + 20 * MIN, 20]]) }), [sampleOf(B + 40 * MIN, 21)], NOW);
  assert.deepEqual(moved.doc.series[SERIES].points, [[B, 20], [B + 20 * MIN, 20], [B + 40 * MIN, 21]]);
});

test("AC-USG-5 merge: a sample later than now + 5 min is dropped (exactly now + 5 min is kept)", async () => {
  const { merge } = await load("lib/usage-history.js");
  const doc = docOf({ [SERIES]: seriesOf([[B, 20]]) });
  const future = merge(clone(doc), [sampleOf(NOW + 5 * MIN + 1, 30)], NOW);
  assert.equal(future.changed, false);
  assert.deepEqual(future.doc, doc);
  const edge = merge(clone(doc), [sampleOf(NOW + 5 * MIN, 30)], NOW);
  assert.deepEqual(edge.doc.series[SERIES].points, [[B, 20], [NOW + 5 * MIN, 30]]);
});

test("AC-USG-5 merge: a sample before the window start is dropped", async () => {
  const { merge } = await load("lib/usage-history.js");
  const start = RESETS - WEEK;
  const doc = docOf({ [SERIES]: seriesOf([[B, 20]]) });
  const early = merge(clone(doc), [sampleOf(start - 1, 5)], NOW);
  assert.equal(early.changed, false);
  assert.deepEqual(early.doc, doc);
  // a new series with only a sample before its window start is not created
  const fresh = merge(docOf(), [sampleOf(start - 1, 5)], NOW);
  assert.equal(fresh.changed, false);
  assert.deepEqual(fresh.doc, docOf());
  // exactly the window start is inside
  const edge = merge(docOf(), [sampleOf(start, 5)], NOW);
  assert.deepEqual(edge.doc.series[SERIES].points, [[start, 5]]);
});

test("AC-USG-5 merge: a sample older than the series' last point is dropped", async () => {
  const { merge } = await load("lib/usage-history.js");
  const doc = docOf({ [SERIES]: seriesOf([[B, 20], [B + 30 * MIN, 25]]) });
  for (const at of [B + 29 * MIN, B + 10 * MIN, B - HOUR]) {
    const out = merge(clone(doc), [sampleOf(at, 99)], NOW);
    assert.equal(out.changed, false, String(at));
    assert.deepEqual(out.doc, doc, String(at));
  }
});

test("AC-USG-5 merge: a series keeps at most 1200 points, the oldest are dropped", async () => {
  const { merge } = await load("lib/usage-history.js");
  const windowMs = 30 * DAY;
  const resetsAt = NOW + 20 * DAY;
  const first = NOW - 9 * DAY;
  const points = Array.from({ length: 1200 }, (_, i) => [first + i * BUCKET, i % 2 ? 11 : 10]);
  const doc = docOf({ [SERIES]: seriesOf(points, { resetsAt, windowMs }) });
  const at = first + 1200 * BUCKET;
  assert.ok(at < NOW);
  const out = merge(clone(doc), [sampleOf(at, 55, { resetsAt, windowMs })], NOW);
  const got = out.doc.series[SERIES].points;
  assert.equal(got.length, 1200);
  assert.deepEqual(got[0], points[1]);
  assert.deepEqual(got[1199], [at, 55]);
});

test("AC-USG-5 merge: a document over 256 KB of JSON drops the oldest half of its largest series", async () => {
  const { merge } = await load("lib/usage-history.js");
  const bigPoints = Array.from({ length: 1200 }, (_, i) => [NOW - 9 * DAY + i * BUCKET, i % 2 ? 11 : 10]);
  const series = { big: seriesOf(bigPoints, { resetsAt: NOW + 20 * DAY, windowMs: 30 * DAY }) };
  const fillerPoints = Array.from({ length: 50 }, (_, i) => [NOW - 2 * DAY + i * BUCKET, i % 2 ? 11 : 10]);
  for (let n = 0; JSON.stringify(docOf(series)).length <= DOC_CAP; n++) {
    series[`f${n}|7 d`] = seriesOf(fillerPoints, { resetsAt: NOW + DAY });
  }
  const doc = docOf(series);
  assert.ok(JSON.stringify(doc).length > DOC_CAP);
  const extra = sampleOf(NOW - 30 * MIN, 7, { series: "extra|5 h", resetsAt: NOW + 2 * HOUR, windowMs: 5 * HOUR });
  const out = merge(clone(doc), [extra], NOW);
  assert.equal(out.changed, true);
  assert.equal(out.doc.series.big.points.length, 600);
  assert.deepEqual(out.doc.series.big.points, bigPoints.slice(600), "the oldest half goes");
  assert.deepEqual(out.doc.series["f0|7 d"].points, fillerPoints, "the other series are not touched");
  assert.ok(JSON.stringify(out.doc).length <= DOC_CAP);
});

test("AC-USG-5 merge: a series whose resetsAt is not later than now is removed", async () => {
  const { merge } = await load("lib/usage-history.js");
  const doc = docOf({
    "gone|5 h": seriesOf([[NOW - 6 * HOUR, 40]], { resetsAt: NOW - 1, windowMs: 5 * HOUR }),
    "edge|5 h": seriesOf([[NOW - 5 * HOUR, 40]], { resetsAt: NOW, windowMs: 5 * HOUR }),
    [SERIES]: seriesOf([[B, 20]]),
  });
  const out = merge(clone(doc), [], NOW);
  assert.equal(out.changed, true);
  assert.deepEqual(Object.keys(out.doc.series), [SERIES]);
});

test("AC-USG-5 merge: changed is false when the document is deep-equal", async () => {
  const { merge } = await load("lib/usage-history.js");
  const doc = docOf({ [SERIES]: seriesOf([[B, 20], [B + 30 * MIN, 25]]) });
  const none = merge(clone(doc), [], NOW);
  assert.equal(none.changed, false);
  assert.deepEqual(none.doc, doc);
  // the same sample merged twice: the second changes nothing
  const once = merge(docOf(), [sampleOf(B, 41.5)], NOW);
  const twice = merge(clone(once.doc), [sampleOf(B, 41.5)], NOW);
  assert.equal(twice.changed, false);
  assert.deepEqual(twice.doc, once.doc);
});

// ---------- parseHistory ----------

test("AC-USG-5 parseHistory: null, invalid JSON, a wrong version or a wrong shape give an empty document", async () => {
  const { parseHistory } = await load("lib/usage-history.js");
  const empty = { v: 1, series: {} };
  assert.deepEqual(parseHistory(null), empty);
  assert.deepEqual(parseHistory(undefined), empty);
  assert.deepEqual(parseHistory(""), empty);
  assert.deepEqual(parseHistory("{not json"), empty);
  assert.deepEqual(parseHistory(JSON.stringify({ v: 2, series: { [SERIES]: seriesOf([[B, 1]]) } })), empty);
  assert.deepEqual(parseHistory(JSON.stringify({ series: {} })), empty);
  assert.deepEqual(parseHistory("[]"), empty);
  assert.deepEqual(parseHistory("42"), empty);
  assert.deepEqual(parseHistory('"text"'), empty);
  assert.deepEqual(parseHistory(JSON.stringify({ v: 1 })), empty);
  assert.deepEqual(parseHistory(JSON.stringify({ v: 1, series: [] })), empty);
  assert.deepEqual(parseHistory(JSON.stringify({ v: 1, series: "x" })), empty);
});

test("AC-USG-5 parseHistory: a valid document round-trips and bad points are dropped, not the file", async () => {
  const { parseHistory } = await load("lib/usage-history.js");
  const good = docOf({ [SERIES]: seriesOf([[B, 20], [B + 30 * MIN, 25.5]]) });
  assert.deepEqual(parseHistory(JSON.stringify(good)), good);
  const damaged = docOf({
    [SERIES]: { resetsAt: RESETS, windowMs: WEEK, points: [[B, 20], "x", [null, 5], [B + MIN, "a"], [B + 2 * MIN], 7, [B + 30 * MIN, 25]] },
  });
  const out = parseHistory(JSON.stringify(damaged));
  assert.deepEqual(out.series[SERIES].points, [[B, 20], [B + 30 * MIN, 25]]);
  assert.equal(out.series[SERIES].resetsAt, RESETS);
  assert.equal(out.series[SERIES].windowMs, WEEK);
});

// ---------- saveSamples ----------

const STALE = "`herdr.writeTextFile`: The file changed outside Herdr. Reload before saving; your draft is still here.";

// Fake of the Herdr file calls. `afterRead(n, store)` lets a test play a second writer between our read and our write.
function fakeHerdr({ files = {}, afterRead } = {}) {
  const store = new Map(Object.entries(files));
  const folders = new Set();
  const expectedArgs = [];
  let reads = 0;
  let writes = 0;
  const deps = {
    async readTextFile(path) {
      reads++;
      const text = store.has(path) ? store.get(path) : null;
      if (text !== null && Buffer.byteLength(text) >= 1024 * 1024) throw new Error("file is 1 MiB or more");
      afterRead?.(reads, store);
      return text;
    },
    // Probe P-U-1: the folders are created when expected is null; every stale case rejects with this one error.
    // The third argument is required (an implementation that skips compare-and-swap fails).
    async writeTextFile(...args) {
      const [path, text, expected] = args;
      writes++;
      expectedArgs.push(expected);
      if (args.length < 3 || expected === undefined) throw new Error("writeTextFile needs an explicit expected argument (null or the text read)");
      const current = store.has(path) ? store.get(path) : null;
      if (current !== expected) throw new Error(STALE);
      if (current === null) folders.add(path.slice(0, path.lastIndexOf("/")));
      store.set(path, text);
    },
  };
  return { deps, store, folders, expectedArgs, get reads() { return reads; }, get writes() { return writes; } };
}

test("AC-USG-5 saveSamples: nothing changed means no write at all", async () => {
  const { saveSamples } = await load("lib/usage-history.js");
  const text = JSON.stringify(docOf({ [SERIES]: seriesOf([[B, 20], [B + 30 * MIN, 25]]) }));
  const host = fakeHerdr({ files: { [PATH]: text } });
  const none = await saveSamples({ path: PATH, samples: [], now: NOW, deps: host.deps });
  assert.equal(none.ok, true);
  assert.equal(none.wrote, false);
  assert.equal(host.writes, 0);
  // a sample that merge drops (future) changes nothing either
  const dropped = await saveSamples({ path: PATH, samples: [sampleOf(NOW + HOUR, 90)], now: NOW, deps: host.deps });
  assert.equal(dropped.wrote, false);
  assert.equal(host.writes, 0);
  assert.equal(host.store.get(PATH), text);
});

test("AC-USG-5 saveSamples: a missing file is written once with expected null (Herdr creates the folders)", async () => {
  const { saveSamples } = await load("lib/usage-history.js");
  const host = fakeHerdr();
  const out = await saveSamples({ path: PATH, samples: [sampleOf(B, 41.5)], now: NOW, deps: host.deps });
  assert.equal(out.ok, true);
  assert.equal(out.wrote, true);
  assert.equal(host.writes, 1);
  assert.deepEqual(host.expectedArgs, [null]);
  assert.ok(host.folders.has(FOLDER), "the fake created the missing folder");
  const saved = JSON.parse(host.store.get(PATH));
  assert.deepEqual(saved, docOf({ [SERIES]: seriesOf([[B, 41.5]]) }));
  assert.deepEqual(out.doc, saved);
});

test("AC-USG-5 saveSamples: an existing file is rewritten once, with the text as read as the expected value", async () => {
  const { saveSamples } = await load("lib/usage-history.js");
  const before = JSON.stringify(docOf({ [SERIES]: seriesOf([[B, 20]]) }));
  const host = fakeHerdr({ files: { [PATH]: before } });
  const out = await saveSamples({ path: PATH, samples: [sampleOf(B + 20 * MIN, 30)], now: NOW, deps: host.deps });
  assert.equal(out.ok, true);
  assert.equal(host.writes, 1);
  assert.deepEqual(host.expectedArgs, [before]);
  assert.deepEqual(JSON.parse(host.store.get(PATH)).series[SERIES].points, [[B, 20], [B + 20 * MIN, 30]]);
});

test("AC-USG-5 saveSamples: a damaged file is treated as empty and replaced", async () => {
  const { saveSamples } = await load("lib/usage-history.js");
  const host = fakeHerdr({ files: { [PATH]: "{corrupt" } });
  const out = await saveSamples({ path: PATH, samples: [sampleOf(B, 41.5)], now: NOW, deps: host.deps });
  assert.equal(out.ok, true);
  assert.equal(host.writes, 1);
  assert.deepEqual(JSON.parse(host.store.get(PATH)), docOf({ [SERIES]: seriesOf([[B, 41.5]]) }));
});

test("AC-USG-5 saveSamples: a stale write is read and merged again, one more write, exactly 2 writes", async () => {
  const { saveSamples } = await load("lib/usage-history.js");
  const initial = JSON.stringify(docOf({ [SERIES]: seriesOf([[B, 20]]) }));
  const rival = JSON.stringify(docOf({
    [SERIES]: seriesOf([[B, 20]]),
    "codex|5 h": seriesOf([[NOW - HOUR, 9]], { resetsAt: NOW + 2 * HOUR, windowMs: 5 * HOUR }),
  }));
  const host = fakeHerdr({
    files: { [PATH]: initial },
    afterRead: (n, store) => { if (n === 1) store.set(PATH, rival); },
  });
  const out = await saveSamples({ path: PATH, samples: [sampleOf(B + 20 * MIN, 30)], now: NOW, deps: host.deps });
  assert.equal(host.writes, 2);
  assert.equal(host.reads, 2);
  assert.deepEqual(host.expectedArgs, [initial, rival]);
  assert.equal(out.ok, true);
  assert.equal(out.wrote, true);
  const saved = JSON.parse(host.store.get(PATH));
  assert.deepEqual(saved.series[SERIES].points, [[B, 20], [B + 20 * MIN, 30]]);
  assert.deepEqual(saved.series["codex|5 h"].points, [[NOW - HOUR, 9]], "the other writer's series survives");
});

test("AC-USG-5 saveSamples: a second rejection gives { ok: false }, never throws, and never writes a third time", async () => {
  const { saveSamples } = await load("lib/usage-history.js");
  const initial = JSON.stringify(docOf({ [SERIES]: seriesOf([[B, 20]]) }));
  const host = fakeHerdr({
    files: { [PATH]: initial },
    afterRead: (n, store) => store.set(PATH, JSON.stringify(docOf({ [SERIES]: seriesOf([[B, 20 + n]]) }))),
  });
  const out = await saveSamples({ path: PATH, samples: [sampleOf(B + 20 * MIN, 30)], now: NOW, deps: host.deps });
  assert.equal(out.ok, false);
  assert.equal(host.writes, 2);
});

test("AC-USG-5 saveSamples: a file that appears after the read of a missing file is a stale write: read again, 2 writes, expected null then the text read", async () => {
  const { saveSamples } = await load("lib/usage-history.js");
  const rival = JSON.stringify(docOf({ "codex|5 h": seriesOf([[NOW - HOUR, 9]], { resetsAt: NOW + 2 * HOUR, windowMs: 5 * HOUR }) }));
  const host = fakeHerdr({ afterRead: (n, store) => { if (n === 1) store.set(PATH, rival); } });
  const out = await saveSamples({ path: PATH, samples: [sampleOf(B, 41.5)], now: NOW, deps: host.deps });
  assert.equal(out.ok, true);
  assert.equal(host.writes, 2);
  assert.deepEqual(host.expectedArgs, [null, rival]);
  const saved = JSON.parse(host.store.get(PATH));
  assert.deepEqual(Object.keys(saved.series).sort(), ["claude|7 d", "codex|5 h"]);
});

test("AC-USG-5 saveSamples: a failing read gives { ok: false }, never throws and never writes", async () => {
  const { saveSamples } = await load("lib/usage-history.js");
  const reading = fakeHerdr();
  reading.deps.readTextFile = async () => { throw new Error("denied"); };
  const a = await saveSamples({ path: PATH, samples: [sampleOf(B, 41.5)], now: NOW, deps: reading.deps });
  assert.equal(a.ok, false);
  assert.equal(reading.writes, 0);
});

test("AC-USG-5 saveSamples: a file of 1 MiB or more (refused by Herdr) never throws and is never overwritten", async () => {
  const { saveSamples } = await load("lib/usage-history.js");
  const huge = "x".repeat(1024 * 1024);
  const host = fakeHerdr({ files: { [PATH]: huge } });
  const out = await saveSamples({ path: PATH, samples: [sampleOf(B, 41.5)], now: NOW, deps: host.deps });
  assert.equal(out.ok, false);
  assert.equal(host.writes, 0);
  assert.equal(host.store.get(PATH), huge);
});

// ---------- pointsFor ----------

test("AC-USG-5 pointsFor: the points of the same window, nothing for another resetsAt or a missing series", async () => {
  const { pointsFor } = await load("lib/usage-history.js");
  const points = [[B, 20], [B + 30 * MIN, 25]];
  const doc = docOf({ [SERIES]: seriesOf(points) });
  assert.deepEqual(pointsFor(doc, "claude", "7 d", RESETS), points);
  assert.deepEqual(pointsFor(doc, "claude", "7 d", RESETS + WEEK), [], "next week");
  assert.deepEqual(pointsFor(doc, "claude", "7 d", RESETS - DAY), []);
  assert.deepEqual(pointsFor(doc, "claude", "5 h", RESETS), [], "other window");
  assert.deepEqual(pointsFor(doc, "codex", "7 d", RESETS), [], "other provider");
  assert.deepEqual(pointsFor(docOf(), "claude", "7 d", RESETS), []);
});

// ---------- the file holds only times and percents ----------

test("AC-USG-5 the history text holds only times and percents: fixed keys, numeric points, nothing from the entry", async () => {
  const { samplesOf, saveSamples } = await load("lib/usage-history.js");
  const entry = {
    state: "ok",
    source: "api",
    at: B,
    token: "SECRET-TOKEN-1",
    data: {
      kind: "limits",
      plan: "SECRET-PLAN",
      at: null,
      note: "SECRET-BODY",
      windows: [{ label: "7 d", percent: 40, resetsAt: RESETS, path: "/fakehome/SECRET-PATH", token: "SECRET-TOKEN-2" }],
    },
  };
  const samples = samplesOf("claude", entry);
  assert.deepEqual(Object.keys(samples[0]).sort(), ["at", "percent", "resetsAt", "series", "windowMs"]);
  const host = fakeHerdr();
  await saveSamples({ path: PATH, samples, now: NOW, deps: host.deps });
  const text = host.store.get(PATH);
  assert.doesNotMatch(text, /SECRET/);
  const doc = JSON.parse(text);
  assert.deepEqual(Object.keys(doc).sort(), ["series", "v"]);
  for (const [name, s] of Object.entries(doc.series)) {
    assert.match(name, /^[a-z]+\|\d+ [hdm]$/);
    assert.deepEqual(Object.keys(s).sort(), ["points", "resetsAt", "windowMs"]);
    assert.ok(Number.isFinite(s.resetsAt) && Number.isFinite(s.windowMs));
    for (const p of s.points) {
      assert.equal(p.length, 2);
      assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[1] >= 0 && p[1] <= 100);
    }
  }
});
