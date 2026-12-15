// AC-SUB-10 / C4 / R167: 2000 steps give 2000 rows, and a cycle with no new bytes asks for nothing. Pure model only
// (mods/sh-subagents/subagents-model.js and lib/subagents-claude.js); the live count of exec reads and renders is left to live-cx-subagents.
//   - stepRows(detail, now): newest first, one row per step, unique string keys
//   - queueOf(...): an id whose listed size equals its read offset is not read (0 reads for a quiet cycle)
//   - times are drawn in minutes, so the signature of the drawn model stays equal inside one minute and changes with the minute
import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyDetail, applyChunk } from "../lib/subagents-claude.js";
import { stepRows, queueOf, delayOf, rowView, signature, sinceLabel, agoLabel } from "../mods/sh-subagents/subagents-model.js";

const T0 = 1_800_000_000_000;
const MIN = 60_000;
const stamp = (ms) => new Date(ms).toISOString();

// A parsed chunk of `n` assistant records, each with one tool call (the shape of parseChunk, plan SUB.2).
const chunkOf = (n, { from = 0, at = T0 } = {}) => {
  const records = Array.from({ length: n }, (_, i) => ({
    k: "a", e: (from + i + 1) * 100, t: stamp(at + (from + i) * 1000), id: `msg_${from + i}`, u: [1, 0, 0, 1],
    c: [{ s: `toolu_${from + i}`, n: "Bash", x: `Run invented command ${from + i}` }],
  }));
  return { complete: true, consumed: n * 100, lines: n, records };
};
const row = (id, over = {}) => ({
  id, type: "general-purpose", description: `Invented task ${id}`, model: "claude-test-model", depth: 1, parent: null,
  state: "working", startedMs: T0, activityMs: T0, size: 1000, known: true, ...over,
});
const detailAt = (offset) => ({ ...emptyDetail(), offset });

test("AC-SUB-10 2000 steps give 2000 step rows, newest first, with unique string keys", () => {
  const detail = applyChunk(emptyDetail(), chunkOf(2000));
  assert.equal(detail.steps.length, 2000);
  const rows = stepRows(detail, T0 + 3_000_000);
  assert.equal(rows.length, 2000);
  assert.equal(rows[0].text, "Run invented command 1999");
  assert.equal(rows[1999].text, "Run invented command 0");
  assert.ok(rows.every((r) => typeof r.key === "string" && r.tool === "Bash"));
  assert.equal(new Set(rows.map((r) => r.key)).size, 2000, "a virtual list needs a unique key per row");
});

test("AC-SUB-10 the same 2000 steps read again add no row", () => {
  const once = applyChunk(emptyDetail(), chunkOf(2000));
  const twice = applyChunk(once, chunkOf(2000));
  assert.equal(stepRows(twice, T0).length, 2000);
});

test("AC-SUB-10 a step with no result is pending; a failed result marks it 'failed' and not pending", () => {
  let detail = applyChunk(emptyDetail(), chunkOf(2));
  let rows = stepRows(detail, T0);
  assert.ok(rows.every((r) => r.pending === true && r.failed === false));
  detail = applyChunk(detail, { complete: true, consumed: 50, lines: 1, records: [{ k: "u", e: 250, t: stamp(T0 + 5000), r: [{ id: "toolu_1", err: true }] }] });
  rows = stepRows(detail, T0);
  const one = rows.find((r) => r.text === "Run invented command 1");
  const zero = rows.find((r) => r.text === "Run invented command 0");
  assert.deepEqual([one.failed, one.pending], [true, false]);
  assert.deepEqual([zero.failed, zero.pending], [false, true]);
});

test("AC-SUB-10 step text is one line of at most 160 characters", () => {
  const detail = applyChunk(emptyDetail(), {
    complete: true, consumed: 100, lines: 1,
    records: [{ k: "a", e: 100, t: stamp(T0), id: "m1", u: null, c: [{ s: "t1", n: "Bash", x: `first line ${"w".repeat(600)}\nsecond line` }] }],
  });
  const [r] = stepRows(detail, T0);
  assert.ok([...r.text].length <= 160, `text has ${[...r.text].length} characters`);
  assert.ok(!/[\n\r]/.test(r.text));
});

// ---- a cycle with no new bytes reads nothing ----

test("AC-SUB-10 a cycle with no new bytes queues no read (Working, selected and Finished rows all caught up)", () => {
  const rows = [row("w1", { size: 500 }), row("w2", { size: 700 }), row("f1", { state: "finished", size: 900, activityMs: T0 })];
  const details = { w1: detailAt(500), w2: detailAt(700), f1: detailAt(900) };
  assert.deepEqual(queueOf({ rows, details, selected: "w1", finishedOpen: true }), []);
});

test("AC-SUB-10 only the subagent with new bytes is queued", () => {
  const rows = [row("w1", { size: 500 }), row("w2", { size: 800 })];
  const details = { w1: detailAt(500), w2: detailAt(700) };
  assert.deepEqual(queueOf({ rows, details, selected: null, finishedOpen: false }), ["w2"]);
});

test("AC-SUB-10 a file smaller than its offset is queued again (reset), a size that is not known is not", () => {
  const rows = [row("a", { size: 100 }), row("b", { size: null })];
  const details = { a: detailAt(500), b: detailAt(0) };
  assert.deepEqual(queueOf({ rows, details, selected: null, finishedOpen: false }), ["a"]);
});

test("AC-SUB-10 a row with no detail yet and bytes to read is queued; with an empty file it is not", () => {
  const rows = [row("a", { size: 100 }), row("b", { size: 0 })];
  assert.deepEqual(queueOf({ rows, details: {}, selected: null, finishedOpen: false }), ["a"]);
});

test("AC-SUB-10 the selected subagent is read first, then the Working ones", () => {
  const rows = [row("w1", { startedMs: T0, size: 10 }), row("w2", { startedMs: T0 + 1, size: 10 }), row("w3", { startedMs: T0 + 2, size: 10 })];
  const q = queueOf({ rows, details: {}, selected: "w3", finishedOpen: false });
  assert.deepEqual(q, ["w3", "w1", "w2"]);
});

test("AC-SUB-10 Finished rows are queued only while their section is open, newest first, at most 5 first reads", () => {
  const rows = Array.from({ length: 8 }, (_, i) => row(`f${i}`, { state: "finished", size: 10, activityMs: T0 + i * 1000 }));
  assert.deepEqual(queueOf({ rows, details: {}, selected: null, finishedOpen: false }), []);
  const q = queueOf({ rows, details: {}, selected: null, finishedOpen: true });
  assert.deepEqual(q, ["f7", "f6", "f5", "f4", "f3"]);
  assert.equal(queueOf({ rows, details: {}, selected: null, finishedOpen: true, limit: 2 }).length, 2);
});

test("AC-SUB-10 the loop waits 2 s while something is Working, else 5 s", () => {
  assert.equal(delayOf([row("w"), row("f", { state: "finished" })]), 2000);
  assert.equal(delayOf([row("f", { state: "finished" }), row("s", { state: "stopped" })]), 5000);
  assert.equal(delayOf([]), 5000);
});

// R177 (m2). The memory of a read that failed or made no progress is the field `stuckAt` (the listed size at that time; the plan fixes
// no name, this is the smallest one). Such a row is not queued again until its listed size changes, and when it is it counts as a first read.
test("R177 m2 a row whose detail failed at this size is not queued again", () => {
  const rows = [row("w", { size: 500 })];
  const details = { w: { ...detailAt(0), failed: true, stuckAt: 500 } };
  assert.deepEqual(queueOf({ rows, details, selected: "w", finishedOpen: true }), []);
});

test("R177 m2 a row whose last read made no progress (offset < size) at this size is not queued again", () => {
  const rows = [row("w", { size: 500 })];
  const details = { w: { ...detailAt(200), stuckAt: 500 } };
  assert.deepEqual(queueOf({ rows, details, selected: null, finishedOpen: false }), []);
});

test("R177 m2 the stuck row is queued again once its listed size changes", () => {
  const details = { w: { ...detailAt(200), failed: true, stuckAt: 500 } };
  assert.deepEqual(queueOf({ rows: [row("w", { size: 501 })], details, selected: null, finishedOpen: false }), ["w"]);
  assert.deepEqual(queueOf({ rows: [row("w", { size: 100 })], details, selected: null, finishedOpen: false }), ["w"]);
});

test("R177 m2 a stuck row that is queued again counts against the 5 first reads", () => {
  const rows = Array.from({ length: 8 }, (_, i) => row(`f${i}`, { state: "finished", size: 600, activityMs: T0 + i * 1000 }));
  const details = Object.fromEntries(rows.map((r) => [r.id, { ...detailAt(0), failed: true, stuckAt: 500 }]));
  assert.deepEqual(queueOf({ rows, details, selected: null, finishedOpen: true }), ["f7", "f6", "f5", "f4", "f3"]);
});

test("R177 nit a tool name with a newline or ANSI comes out as one clean line", () => {
  const detail = applyChunk(emptyDetail(), {
    complete: true, consumed: 100, lines: 1,
    records: [{ k: "a", e: 100, t: stamp(T0), id: "m1", u: null, c: [{ s: "t1", n: "Ba\u001b[31mdTool\nsecond", x: "run" }] }],
  });
  const [r] = stepRows(detail, T0);
  assert.ok(!/[\u0000-\u001f\u007f]/.test(r.tool), `tool is ${JSON.stringify(r.tool)}`);
  assert.ok(!r.tool.includes("[31m"));
});

test("R177 nit a tool name is cut at 64 characters", () => {
  const detail = applyChunk(emptyDetail(), {
    complete: true, consumed: 100, lines: 1,
    records: [{ k: "a", e: 100, t: stamp(T0), id: "m1", u: null, c: [{ s: "t1", n: "T".repeat(200), x: "run" }] }],
  });
  assert.ok([...stepRows(detail, T0)[0].tool].length <= 64);
});

// ---- times in minutes (C4, R167) ----

test("R167 sinceLabel draws '<1 min', '12 min' and '2 h 5 min'", () => {
  assert.equal(sinceLabel(0), "<1 min");
  assert.equal(sinceLabel(59_999), "<1 min");
  assert.equal(sinceLabel(MIN), "1 min");
  assert.equal(sinceLabel(12 * MIN + 40_000), "12 min");
  assert.equal(sinceLabel(125 * MIN), "2 h 5 min");
  assert.equal(sinceLabel(120 * MIN), "2 h");
  assert.equal(sinceLabel(59 * MIN + 59_000), "59 min");
  assert.equal(sinceLabel(60 * MIN), "1 h");
});

test("R167 agoLabel is the same with ' ago'", () => {
  assert.equal(agoLabel(30_000), "<1 min ago");
  assert.equal(agoLabel(12 * MIN), "12 min ago");
  assert.equal(agoLabel(125 * MIN), "2 h 5 min ago");
  assert.equal(agoLabel(120 * MIN), "2 h ago");
});

// ---- what is drawn, and when it changes ----

test("AC-SUB-10 / C4 a Working row draws its elapsed minutes and its last step as '<tool>: <text>'", () => {
  const detail = applyChunk(emptyDetail(), chunkOf(3));
  const v = rowView(row("w", { startedMs: T0 }), detail, T0 + 12 * MIN + 5000);
  assert.equal(v.time, "12 min");
  assert.equal(v.last, "Bash: Run invented command 2");
  assert.equal(v.title, "Invented task w");
});

test("C9 / R167 a Finished row draws its word and how long ago, not a step", () => {
  const detail = applyChunk(emptyDetail(), chunkOf(3));
  const v = rowView(row("f", { state: "finished", activityMs: T0 }), detail, T0 + 12 * MIN + 5000);
  assert.equal(v.last, "Finished · 12 min ago");
});

test("AC-SUB-10 / C4 the drawn model keeps one signature inside a minute and gets a new one when the minute changes", () => {
  const detail = applyChunk(emptyDetail(), chunkOf(5));
  const model = (now) => ({ rows: [rowView(row("w", { startedMs: T0 }), detail, now)], steps: stepRows(detail, now) });
  const base = T0 + 12 * MIN + 5000;
  const sig = signature(model(base));
  assert.equal(typeof sig, "string");
  assert.equal(signature(model(base)), sig, "no new bytes, no new minute: no render");
  assert.equal(signature(model(base + 30_000)), sig, "30 s later is still the same drawn model");
  assert.notEqual(signature(model(base + MIN)), sig, "a minute change is a change");
});

test("AC-SUB-10 a new step changes the signature", () => {
  const a = applyChunk(emptyDetail(), chunkOf(5));
  const b = applyChunk(a, chunkOf(1, { from: 5 }));
  const model = (detail) => ({ rows: [rowView(row("w"), detail, T0 + MIN)], steps: stepRows(detail, T0 + MIN) });
  assert.notEqual(signature(model(a)), signature(model(b)));
});
