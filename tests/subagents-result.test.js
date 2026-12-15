// AC-SUB-11 / C9 / R167 / S5: the result of a subagent.
//   - resultOf(row, detail): for a Finished one, the last SubagentHandback message, else the last text block; for any other state no
//     text and a reason in words ("No result yet", "No result: this subagent was stopped", "No result: this subagent was interrupted")
//   - resultView(text, all): 12 lines, then "Show all" (`more`)
// Details are built through the real applyChunk of lib/subagents-claude.js, from records as parseChunk gives them (plan SUB.2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyDetail, applyChunk } from "../lib/subagents-claude.js";
import { resultOf, resultView } from "../mods/sh-subagents/subagents-model.js";

const T0 = 1_800_000_000_000;
const stamp = (ms) => new Date(ms).toISOString();
const row = (state, over = {}) => ({
  id: "a1", type: "general-purpose", description: "Invented task a1", model: "claude-test-model", depth: 1, parent: null,
  state, startedMs: T0, activityMs: T0, size: 100, known: true, ...over,
});

let n = 0;
// One assistant record with the given content items (`c`, the shape of the read script's projection).
const assistantRec = (c) => ({ k: "a", e: (n += 100), t: stamp(T0 + n), id: `msg_${n}`, u: null, c });
const handbackItem = (message) => ({ s: `toolu_h${++n}`, n: "SubagentHandback", x: "", h: message });
const textItem = (t) => ({ t });
const detailOf = (...recs) => applyChunk(emptyDetail(), { complete: true, consumed: n, lines: recs.length, records: recs });

const NO_YET = "No result yet";
const NO_STOPPED = "No result: this subagent was stopped";
const NO_INTERRUPTED = "No result: this subagent was interrupted";

test("AC-SUB-11 a Finished subagent shows its handback message", () => {
  const d = detailOf(assistantRec([handbackItem("Invented answer: all three checks pass.")]));
  assert.deepEqual(resultOf(row("finished"), d), { text: "Invented answer: all three checks pass." });
});

test("AC-SUB-11 / S5 with several handbacks the last one is the result", () => {
  const d = detailOf(
    assistantRec([handbackItem("first partial answer")]),
    assistantRec([textItem("some thinking aloud")]),
    assistantRec([handbackItem("second partial answer")]),
    assistantRec([handbackItem("the last and final answer")]),
  );
  assert.equal(resultOf(row("finished"), d).text, "the last and final answer");
});

test("AC-SUB-11 / S5 the handback wins over a text block that comes after it", () => {
  const d = detailOf(assistantRec([handbackItem("the handback")]), assistantRec([textItem("a closing remark")]));
  assert.equal(resultOf(row("finished"), d).text, "the handback");
});

test("AC-SUB-11 / S5 with no handback the last text block is the result", () => {
  const d = detailOf(assistantRec([textItem("first text")]), assistantRec([{ s: "toolu_x", n: "Bash", x: "run" }]), assistantRec([textItem("the final text block")]));
  assert.equal(resultOf(row("finished"), d).text, "the final text block");
});

test("AC-SUB-11 a Working subagent with an earlier handback shows no result", () => {
  const d = detailOf(assistantRec([handbackItem("an earlier handback")]));
  const r = resultOf(row("working"), d);
  assert.equal(r.text, null);
  assert.equal(r.reason, NO_YET);
});

test("AC-SUB-11 a Working subagent with a text block only shows no result either", () => {
  const d = detailOf(assistantRec([textItem("a note")]));
  assert.equal(resultOf(row("working"), d).text, null);
});

test("C9 / R167 a Stopped subagent says why there is no result, even with a handback", () => {
  const d = detailOf(assistantRec([handbackItem("a handback before the stop")]));
  assert.deepEqual(resultOf(row("stopped"), d), { text: null, reason: NO_STOPPED });
});

test("C9 / R167 an Interrupted subagent says why there is no result, even with a handback", () => {
  const d = detailOf(assistantRec([handbackItem("a handback before the interrupt")]));
  assert.deepEqual(resultOf(row("interrupted"), d), { text: null, reason: NO_INTERRUPTED });
});

const LOADING = "Loading…";
const CANT_READ = "Can't read this transcript";

test("AC-SUB-11 / R173 a Finished subagent read to its size that said nothing has no text and the no-text reason", () => {
  const r = resultOf(row("finished", { size: 0 }), emptyDetail());
  assert.equal(r.text, null);
  assert.equal(typeof r.reason, "string");
  assert.equal(r.reason, "No result: this subagent left no text");
});

test("AC-SUB-11 a detail that was never read (undefined) gives no text and no throw", () => {
  const r = resultOf(row("finished"), undefined);
  assert.equal(r.text, null);
});

// ---- R177 (m1): never say "left no text" before the transcript was read to its listed size ----

test("R177 m1 a Finished row with no detail says Loading…, not that it left no text", () => {
  assert.deepEqual(resultOf(row("finished", { size: 500 }), undefined), { text: null, reason: LOADING });
});

test("R177 m1 a Finished row whose detail is read only part way (offset < size) says Loading…", () => {
  const d = { ...emptyDetail(), offset: 200 };
  assert.deepEqual(resultOf(row("finished", { size: 500 }), d), { text: null, reason: LOADING });
});

test("R177 m1 a Finished row whose read failed says Can't read this transcript", () => {
  const d = { ...emptyDetail(), offset: 0, failed: true };
  assert.deepEqual(resultOf(row("finished", { size: 500 }), d), { text: null, reason: CANT_READ });
});

test("R178 a stuck read (offset < size and stuckAt equal to size) says Can't read this transcript; with another stuckAt it is still Loading…", () => {
  const stuck = { ...emptyDetail(), offset: 200, stuckAt: 500 };
  assert.deepEqual(resultOf(row("finished", { size: 500 }), stuck), { text: null, reason: CANT_READ });
  assert.deepEqual(resultOf(row("finished", { size: 600 }), stuck), { text: null, reason: LOADING });
});

test("R177 m1 a Finished row read to its size with no text keeps the no-text reason", () => {
  const d = { ...emptyDetail(), offset: 500 };
  assert.deepEqual(resultOf(row("finished", { size: 500 }), d), { text: null, reason: "No result: this subagent left no text" });
});

test("R177 m1 a result that was read is shown even when the rest is not read yet", () => {
  const d = { ...detailOf(assistantRec([handbackItem("the answer")])), offset: 10 };
  assert.equal(resultOf(row("finished", { size: 500 }), d).text, "the answer");
});

// ---- 12 lines, then "Show all" ----

const lines = (count) => Array.from({ length: count }, (_, i) => `line ${i + 1}`);

test("AC-SUB-11 a result of 40 lines shows 12 and offers Show all", () => {
  const text = lines(40).join("\n");
  const v = resultView(text, false);
  assert.deepEqual(v.lines, lines(12));
  assert.equal(v.more, true);
});

test("AC-SUB-11 Show all gives the whole text and nothing more to show", () => {
  const v = resultView(lines(40).join("\n"), true);
  assert.deepEqual(v.lines, lines(40));
  assert.equal(v.more, false);
});

test("AC-SUB-11 exactly 12 lines are shown in full with no Show all; 13 lines cut at 12", () => {
  const twelve = resultView(lines(12).join("\n"), false);
  assert.deepEqual([twelve.lines.length, twelve.more], [12, false]);
  const thirteen = resultView(lines(13).join("\n"), false);
  assert.deepEqual([thirteen.lines.length, thirteen.more], [12, true]);
});

test("AC-SUB-11 a short result is shown whole", () => {
  const v = resultView("one line", false);
  assert.deepEqual(v.lines, ["one line"]);
  assert.equal(v.more, false);
});
