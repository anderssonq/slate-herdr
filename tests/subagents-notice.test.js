// AC-SUB-16 and AC-SUB-17, plan SUB.1 (n): noticeStep(prev, snap) in lib/subagents.js -> { next, notice }.
//   prev = { key, working: [ids] } or nothing; snap = a readSnapshot answer; notice = null or { title, body } (body only for one).
// A notice is possible only for a subagent this reader saw Working, in the same pane and session (same key). Stopped and Interrupted post
// none. A snap that is not kind "ok" keeps prev. The rail adds level and action; this file tests the pure step only.
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const step = async () => (await load("lib/subagents.js")).noticeStep;

const KEY = "t1|sess-a";
const row = (id, state, extra = {}) => ({ id, type: "reviewer", description: `Invented task ${id}`, model: null, depth: 1, parent: null, state, startedMs: 1, activityMs: 2, size: 0, known: true, ...extra });
const ok = (rows, key = KEY) => ({ kind: "ok", key, provider: { key: "claude" }, session: {}, dir: "/fakehome/x/subagents", rows });
const ids = (next) => [...next.working].sort();
const freeze = (v) => { if (v && typeof v === "object") { Object.freeze(v); for (const x of Object.values(v)) freeze(x); } return v; };

test("AC-SUB-17 the first read of a pane posts no notice, even for finished subagents, and the baseline is what is Working now", async () => {
  const f = await step();
  for (const prev of [undefined, null]) {
    const r = f(prev, ok([row("a", "working"), row("b", "finished"), row("c", "stopped"), row("d", "interrupted"), row("e", "working")]));
    assert.equal(r.notice, null);
    assert.equal(r.next.key, KEY);
    assert.deepEqual(ids(r.next), ["a", "e"]);
  }
});

test("AC-SUB-16 one subagent that goes from Working to Finished makes one notice: '<type> finished' with its description", async () => {
  const f = await step();
  const r = f({ key: KEY, working: ["a", "b"] }, ok([row("a", "finished", { type: "code-reviewer", description: "Check the invented plan" }), row("b", "working")]));
  assert.deepEqual(r.notice, { title: "code-reviewer finished", body: "Check the invented plan" });
  assert.deepEqual(ids(r.next), ["b"]);
  assert.equal(r.next.key, KEY);
});

test("AC-SUB-16 several that finish in one cycle make one notice, '3 subagents finished', with no body", async () => {
  const f = await step();
  const r = f({ key: KEY, working: ["a", "b", "c", "d"] }, ok([row("a", "finished"), row("b", "finished"), row("c", "finished"), row("d", "working")]));
  assert.equal(r.notice.title, "3 subagents finished");
  assert.equal(r.notice.body, undefined);
  assert.deepEqual(ids(r.next), ["d"]);
  const two = f({ key: KEY, working: ["a", "b"] }, ok([row("a", "finished"), row("b", "finished")]));
  assert.equal(two.notice.title, "2 subagents finished");
});

test("AC-SUB-17 Stopped and Interrupted post no notice", async () => {
  const f = await step();
  const r = f({ key: KEY, working: ["a", "b"] }, ok([row("a", "stopped"), row("b", "interrupted")]));
  assert.equal(r.notice, null);
  assert.deepEqual(ids(r.next), []);
});

test("AC-SUB-16 only the finished ones count: a finished one and a stopped one make the notice of the finished one", async () => {
  const f = await step();
  const r = f({ key: KEY, working: ["a", "b", "c"] }, ok([row("a", "finished", { type: "explorer", description: "Look at the invented tree" }), row("b", "stopped"), row("c", "interrupted")]));
  assert.deepEqual(r.notice, { title: "explorer finished", body: "Look at the invented tree" });
});

test("AC-SUB-16 a subagent that is still Working, or that keeps its state, makes no notice", async () => {
  const f = await step();
  const r = f({ key: KEY, working: ["a"] }, ok([row("a", "working"), row("b", "finished"), row("c", "stopped")]));
  assert.equal(r.notice, null);
  assert.deepEqual(ids(r.next), ["a"]);
});

test("AC-SUB-17 a subagent that was already finished at the first read never posts, in this or a later cycle", async () => {
  const f = await step();
  const first = f(null, ok([row("old", "finished"), row("run", "working")]));
  assert.equal(first.notice, null);
  const second = f(first.next, ok([row("old", "finished"), row("run", "working")]));
  assert.equal(second.notice, null);
  const third = f(second.next, ok([row("old", "finished"), row("run", "finished")]));
  assert.deepEqual(third.notice, { title: "reviewer finished", body: "Invented task run" });
});

test("AC-SUB-16 a notice is posted once: the next cycle with the same state posts nothing", async () => {
  const f = await step();
  const a = f({ key: KEY, working: ["a"] }, ok([row("a", "finished")]));
  assert.ok(a.notice);
  const b = f(a.next, ok([row("a", "finished")]));
  assert.equal(b.notice, null);
  assert.deepEqual(ids(b.next), []);
});

test("AC-SUB-17 a new subagent that shows up already finished, or one that left the list, posts no notice", async () => {
  const f = await step();
  const r = f({ key: KEY, working: ["gone", "a"] }, ok([row("fresh", "finished"), row("a", "working")]));
  assert.equal(r.notice, null);
  assert.deepEqual(ids(r.next), ["a"]);
});

test("AC-SUB-17 a change of focus or session (another key) posts no notice and starts a new baseline", async () => {
  const f = await step();
  const prev = { key: "t1|sess-a", working: ["a", "b"] };
  for (const key of ["t2|sess-a", "t1|sess-b", "t2|sess-b"]) {
    const r = f(prev, ok([row("a", "finished"), row("b", "finished"), row("c", "working")], key));
    assert.equal(r.notice, null, key);
    assert.equal(r.next.key, key);
    assert.deepEqual(ids(r.next), ["c"], key);
  }
});

test("AC-SUB-17 a cycle that could not read keeps the baseline, so a finish that happened meanwhile is posted next time", async () => {
  const f = await step();
  const prev = { key: KEY, working: ["a"] };
  for (const snap of [{ kind: "failed" }, { kind: "words", words: "This pane has no agent", key: null }, null, undefined, {}]) {
    const r = f(prev, snap);
    assert.equal(r.notice, null);
    assert.deepEqual(r.next, prev);
  }
  const after = f(f(prev, { kind: "failed" }).next, ok([row("a", "finished")]));
  assert.deepEqual(after.notice, { title: "reviewer finished", body: "Invented task a" });
});

test("AC-SUB-17 a failed cycle with no baseline stays without one (nothing is posted for what finished before)", async () => {
  const f = await step();
  const r = f(null, { kind: "failed" });
  assert.equal(r.notice, null);
  assert.ok(r.next == null || r.next.working === undefined || [...r.next.working].length === 0);
  const next = f(r.next, ok([row("old", "finished"), row("x", "working")]));
  assert.equal(next.notice, null);
});

test("AC-SUB-16 a revived subagent (Working again after it finished) can post again when it finishes again", async () => {
  const f = await step();
  const one = f({ key: KEY, working: ["a"] }, ok([row("a", "finished")]));
  assert.ok(one.notice);
  const revived = f(one.next, ok([row("a", "working")]));
  assert.equal(revived.notice, null);
  assert.deepEqual(ids(revived.next), ["a"]);
  const two = f(revived.next, ok([row("a", "finished")]));
  assert.ok(two.notice);
  assert.equal(two.notice.title, "reviewer finished");
});

test("AC-SUB-16 the notice carries only the type and the description, in one clean line each", async () => {
  const f = await step();
  const r = f({ key: KEY, working: ["a"] }, ok([row("a", "finished", { type: "explorer", description: "Read the invented notes" })]));
  assert.deepEqual(Object.keys(r.notice).sort(), ["body", "title"]);
  assert.doesNotMatch(r.notice.title + r.notice.body, /[\n\r\u001b]/);
});

test("AC-SUB-16 noticeStep changes neither argument and always gives a new baseline object", async () => {
  const f = await step();
  const prev = freeze({ key: KEY, working: ["a", "b"] });
  const snap = freeze(ok([row("a", "finished"), row("b", "working")]));
  const r = f(prev, snap);
  assert.notEqual(r.next, prev);
  assert.deepEqual(prev, { key: KEY, working: ["a", "b"] });
});

test("AC-SUB-16 an empty list or a list with no working row gives an empty baseline and no notice", async () => {
  const f = await step();
  const r = f({ key: KEY, working: [] }, ok([]));
  assert.equal(r.notice, null);
  assert.deepEqual(ids(r.next), []);
  assert.equal(r.next.key, KEY);
});
