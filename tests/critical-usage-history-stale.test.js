// [critical: data] AC-USG-5 (plan 12 A8 M1): a late sample of an EARLIER window must never replace or disturb the current series.
//   - merge: a sample of window R1 (resetsAt R1, at just before R1) arriving in window R2 changes nothing
//   - merge: a sample whose resetsAt <= now is dropped and creates no series
//   - merge: a sample whose resetsAt is later than series.resetsAt + tolerance still replaces the series (forward reset kept)
//   - saveSamples: the stale sample causes 0 writes
// The fake mimics Herdr (probe P-U-1, plan 12 A1): readTextFile -> null when missing; writeTextFile(path, text, expected) is
// compare-and-swap with an explicit third argument, creates missing folders when expected is null, and rejects every stale case
// with one error.
process.env.TZ = "UTC";
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
const load = (rel) => import(new URL(rel, root));

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const R1 = Date.UTC(2026, 11, 7, 0, 0, 0); // end of the earlier window (Dec 0 -> Dec 7)
const R2 = R1 + WEEK; // end of the current window (Dec 7 -> Dec 14)
const NOW = R1 + 2 * DAY; // Dec 9 00:00, inside window R2
const SERIES = "claude|7 d";
const PATH = "/fakehome/u/.local/state/slate-herdr/usage/history.json";
const STALE = "`herdr.writeTextFile`: The file changed outside Herdr. Reload before saving; your draft is still here.";

const clone = (v) => JSON.parse(JSON.stringify(v));
const docOf = (series = {}) => ({ v: 1, series });
const seriesOf = (points, { resetsAt = R2, windowMs = WEEK } = {}) => ({ resetsAt, windowMs, points });
const sampleOf = (at, percent, { resetsAt = R2, windowMs = WEEK } = {}) => ({ series: SERIES, resetsAt, windowMs, at, percent });
// Three points of the current window R2, each on its own 10-minute bucket.
const currentDoc = () => docOf({ [SERIES]: seriesOf([[R1 + 6 * HOUR, 10], [R1 + 1 * DAY, 20], [R1 + 1 * DAY + 12 * HOUR, 30]]) });

function fakeHerdr({ files = {} } = {}) {
  const store = new Map(Object.entries(files));
  const folders = new Set();
  let writes = 0;
  const deps = {
    async readTextFile(path) {
      return store.has(path) ? store.get(path) : null;
    },
    async writeTextFile(...args) {
      const [path, text, expected] = args;
      writes++;
      if (args.length < 3 || expected === undefined) throw new Error("writeTextFile needs an explicit expected argument (null or the text read)");
      const current = store.has(path) ? store.get(path) : null;
      if (current !== expected) throw new Error(STALE);
      if (current === null) folders.add(path.slice(0, path.lastIndexOf("/")));
      store.set(path, text);
    },
  };
  return { deps, store, folders, get writes() { return writes; } };
}

test("AC-USG-5 stale (A8 M1): a sample of the earlier window R1 leaves the R2 series unchanged and changed is false", async () => {
  const { merge } = await load("lib/usage-history.js");
  const doc = currentDoc();
  const before = clone(doc);
  const out = merge(doc, [sampleOf(R1 - MIN, 55, { resetsAt: R1 })], NOW);
  assert.equal(out.changed, false);
  assert.deepEqual(out.doc, before);
  assert.equal(out.doc.series[SERIES].resetsAt, R2);
  assert.equal(out.doc.series[SERIES].points.length, 3);
});

test("AC-USG-5 stale (A8 M1): a future-dated sample of a window that ends before the series' window does not replace it either", async () => {
  const { merge } = await load("lib/usage-history.js");
  const doc = currentDoc();
  const before = clone(doc);
  // resetsAt is still in the future (now + 1 d) but is far earlier than the series' R2: not a forward reset
  const out = merge(doc, [sampleOf(NOW - MIN, 55, { resetsAt: NOW + DAY })], NOW);
  assert.equal(out.changed, false);
  assert.deepEqual(out.doc, before);
});

test("AC-USG-5 stale (A8 M1): a sample whose resetsAt <= now is dropped and creates no series", async () => {
  const { merge } = await load("lib/usage-history.js");
  const empty = merge(docOf(), [sampleOf(R1 - MIN, 55, { resetsAt: R1 })], NOW);
  assert.equal(empty.changed, false);
  assert.deepEqual(empty.doc, docOf());
  assert.equal(SERIES in empty.doc.series, false);
  const exactly = merge(docOf(), [sampleOf(NOW - MIN, 55, { resetsAt: NOW })], NOW);
  assert.equal(exactly.changed, false);
  assert.deepEqual(exactly.doc, docOf());
});

test("AC-USG-5 stale (A8 M1): a sample with resetsAt later than series.resetsAt + tolerance still replaces the series (forward reset kept)", async () => {
  const { merge } = await load("lib/usage-history.js");
  const doc = currentDoc();
  const R3 = R2 + WEEK;
  const at = R2 + HOUR;
  const out = merge(doc, [sampleOf(at, 7, { resetsAt: R3 })], R2 + 2 * HOUR);
  assert.equal(out.changed, true);
  const series = out.doc.series[SERIES];
  assert.equal(series.resetsAt, R3);
  assert.deepEqual(series.points, [[at, 7]]);
});

test("AC-USG-5 stale (A8 M1): saveSamples with only the stale sample makes 0 writes and keeps the file as it was", async () => {
  const { saveSamples } = await load("lib/usage-history.js");
  const text = JSON.stringify(currentDoc());
  const host = fakeHerdr({ files: { [PATH]: text } });
  const out = await saveSamples({ path: PATH, samples: [sampleOf(R1 - MIN, 55, { resetsAt: R1 })], now: NOW, deps: host.deps });
  assert.equal(out.ok, true);
  assert.equal(out.wrote, false);
  assert.equal(host.writes, 0);
  assert.equal(host.store.get(PATH), text);
});

test("AC-USG-5 stale (A8 M1): saveSamples with only the stale sample and no file makes 0 writes and creates no file", async () => {
  const { saveSamples } = await load("lib/usage-history.js");
  const host = fakeHerdr();
  const out = await saveSamples({ path: PATH, samples: [sampleOf(R1 - MIN, 55, { resetsAt: R1 })], now: NOW, deps: host.deps });
  assert.equal(out.ok, true);
  assert.equal(out.wrote, false);
  assert.equal(host.writes, 0);
  assert.equal(host.store.has(PATH), false);
  assert.equal(host.folders.size, 0);
});
