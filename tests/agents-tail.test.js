// R226: the tail of a subagent. One that was read while it worked and then wrote its last lines and finished has bytes that no read took. It is
// read to its end also when it is Finished and its section is closed; until then it counts as not read ("+", "n of m subagents read").
//   unread: the listed size is not the offset that was read, and the last read did not stop at that size (`stuckAt`)
import { test } from "node:test";
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { fixture, deps, stage, pane, mountSubagents, assistant, toolUse, toolResult, textBlock, filler } from "./support/subagents-kit.js";
import { during } from "./support/live-cx.js";
import { writeMain, human, reply, agentCall } from "./support/agents-kit.js";
import { emptyDetail } from "../lib/subagents-claude.js";
import { MODULE_MS } from "../lib/subagents.js";
import { queueOf } from "../mods/sh-subagents/subagents-model.js";
import { summaryOf, totalsOf, totalsQueue } from "../mods/sh-subagents/agents-summary.js";

const NOW = 1_800_000_000_000;
const row = (id, over = {}) => ({ id, type: "general-purpose", description: `Invented task ${id}`, model: null, depth: 1, parent: null, state: "finished", quiet: false,
  startedMs: NOW - 9000, activityMs: NOW - 5000, size: 300, known: true, toolUseId: null, ...over });
// A detail that was read up to `offset`.
const upTo = (offset, over = {}) => ({ ...emptyDetail(), offset, stuckAt: null, usage: { m1: [1000, 0, 0, 0] }, ...over });

// ---- the rule ----

test("R226 a Finished subagent that grew after its last read is queued; one read to its end is not", () => {
  const rows = [row("grown"), row("whole")];
  const details = { grown: upTo(100), whole: upTo(300) };
  assert.deepEqual(queueOf({ rows, details, selected: null, finishedOpen: false }), [], "control: the queue of the lists does not take it");
  assert.deepEqual(totalsQueue({ rows, details, taken: [] }), ["grown"]);
});

test("R226 one that the queue of the lists took is not queued twice", () => {
  assert.deepEqual(totalsQueue({ rows: [row("grown")], details: { grown: upTo(100) }, taken: ["grown"] }), []);
});

test("R226 a transcript that got smaller is queued too", () => {
  assert.deepEqual(totalsQueue({ rows: [row("small")], details: { small: upTo(500) }, taken: [] }), ["small"]);
});

test("R226 one whose last read stopped at this size waits until it grows", () => {
  const details = { half: upTo(280, { stuckAt: 300 }) };
  assert.deepEqual(totalsQueue({ rows: [row("half")], details, taken: [] }), []);
  assert.deepEqual(totalsQueue({ rows: [row("half", { size: 320 })], details, taken: [] }), ["half"]);
});

test("R226 the ones that grew and the ones never read are all read within a few cycles, none twice", () => {
  const rows = [...Array.from({ length: 8 }, (_, i) => row(`new${i}`)), row("grown1"), row("grown2")];
  const details = { grown1: upTo(100), grown2: upTo(200) };
  const seen = [];
  for (let cycle = 0; cycle < 3; cycle++) for (const id of totalsQueue({ rows, details, taken: [] })) { seen.push(id); details[id] = upTo(300); }
  assert.deepEqual(seen.sort(), rows.map((r) => r.id).sort());
});

test("R226 totalsOf counts one that grew as not read, and one that stopped at this size as read", () => {
  const rows = [row("grown"), row("whole"), row("half")];
  const totals = totalsOf(rows, { grown: upTo(100), whole: upTo(300), half: upTo(280, { stuckAt: 300 }) });
  assert.deepEqual([totals.read, totals.of, totals.plus], [2, 3, true]);
  const after = totalsOf(rows, { grown: upTo(300), whole: upTo(300), half: upTo(280, { stuckAt: 300 }) });
  assert.deepEqual([after.read, after.of, after.plus], [3, 3, false]);
});

test("R226 the summary shows + on the tokens and on the failed count while the tail is not read", () => {
  const failed = { id: "s1", tool: "Bash", text: "", atMs: NOW, doneMs: NOW, done: true, failed: true };
  const at = (offset) => summaryOf({ snap: { rows: [row("grown")], session: { cwd: "/fakehome/app" } }, pane: { status: "idle" }, details: { "@main": upTo(100), grown: upTo(offset, { steps: [failed] }) }, now: NOW });
  const part = at(100);
  assert.equal(part.tokens, "Main 1k · Subagents 1k+ · 2k+ tokens");
  assert.ok(part.tip.includes("0 of 1 subagents read"), part.tip);
  assert.deepEqual([part.failed, part.plus], [1, true]);
  assert.deepEqual([at(300).tokens, at(300).plus], ["Main 1k · Subagents 1k · 2k tokens", false]);
});

test("R226 one whose last read failed is not read: it keeps the + and is queued again, also at the same size", () => {
  for (const offset of [0, 100]) {
    const rows = [row("lost")], details = { lost: upTo(offset, { failed: true, stuckAt: 300 }) };
    const totals = totalsOf(rows, details);
    assert.deepEqual([totals.read, totals.of, totals.plus], [0, 1, true], `offset ${offset}`);
    assert.deepEqual(totalsQueue({ rows, details, taken: [] }), ["lost"], `offset ${offset}`);
  }
});

test("R226 a Working one that was read once and writes on gives no +; with the same numbers a Finished one does", () => {
  const plus = (state, detail) => totalsOf([row("a", { state })], { a: detail }).plus;
  assert.equal(plus("working", upTo(100)), false);
  assert.equal(plus("finished", upTo(100)), true);
  assert.equal(plus("working", undefined), true, "never read");
  assert.equal(plus("working", upTo(100, { failed: true, stuckAt: 300 })), true, "its last read failed");
});

// ---- the module ----

test("R226 a Working subagent that writes its last lines and finishes is read to its end with Finished closed", async (t) => {
  const start = Date.now(), fx = fixture(), d = deps(fx);
  d.terminal("T1", { pid: 4242, cwd: "/fakehome/work/app", name: "claude" });
  const sess = fx.session({ pid: 4242, sessionId: "sess-T1", startedAt: start - 3_600_000 });
  writeMain(fx, sess, [human({ text: "Invented question", at: start - 9000 }), reply({ at: start - 9000, usage: [412_000, 0, 0, 0] }), agentCall("toolu_sub", { description: "Invented task", at: start - 8000 })]);
  const meta = { description: "Invented subagent" };
  const sub = fx.subagent(sess, "sub", { meta, metaMs: start - 5000, logMs: start - 5000, lines: [assistant({ id: "m1", at: start - 5000, usage: [1000, 0, 0, 0], content: [toolUse("s1", "Bash", { command: "false" })] })] });
  const w = await stage({ fx, deps: d, start });
  t.after(() => { w.close(); fx.remove(); });
  w.setPanes([pane({ pane: "p-T1", terminal: "T1" })]);
  w.setFocus("T1");
  const m = await mountSubagents(w);
  const says = (text) => m.texts().some((s) => s.includes(text));
  const tick = async () => { await w.pass(w.waiting.length); m.draw(); };
  const isSub = ([command, args]) => command === "/bin/sh" && args[3] === sub.logFile;
  const reads = () => d.calls.exec.filter((e) => isSub([e.command, e.args])).length;
  m.draw();
  await w.idle();
  m.draw();
  assert.ok(says("Main 412k · Subagents 1k · 413k tokens"), `control: read while it works: ${m.texts().join(" | ")}`);
  assert.equal(m.view.snap.rows[0].state, "working");
  assert.equal(m.byId("ag-failed"), null, "control: no failed step yet");

  // Between two cycles: the failed result, a large last message, and the end.
  const at = w.clock.now();
  fx.append(sub.logFile, toolResult({ toolUseId: "s1", at, error: true }));
  fx.append(sub.logFile, assistant({ id: "m2", at, usage: [200_000, 0, 0, 0], content: [textBlock(filler(300_000))] }));
  fx.touch(sub.logFile, at);
  fx.subagent(sess, "sub", { meta: { ...meta, finished: true }, metaMs: at, noLog: true });
  const held = d.hold("exec", isSub);
  await tick();
  assert.equal(m.view.snap.rows[0].state, "finished", "control: it finished");
  assert.ok(m.view.model(w.clock.now(), m.view.sections()).finished === null, "control: its section is not drawn");
  assert.ok(says("Main 412k · Subagents 1k+ · 413k+ tokens"), `the old number has a + while the end is not read: ${m.texts().join(" | ")}`);
  assert.equal(held.hits.length, 1, "its end is asked for");
  held.release();
  await w.idle();
  m.draw();
  assert.equal(m.view.details.sub.offset, statSync(sub.logFile).size);
  assert.ok(says("Main 412k · Subagents 201k · 613k tokens"), m.texts().join(" | "));
  assert.ok(says("201k tokens") && !says("1k+"), "no old number stays");
  assert.ok(says("Only failed · 1") && !says("Only failed · 1+"), m.texts().join(" | "));

  const asked = reads();
  await tick();
  w.clock.advance(MODULE_MS.idle);
  await tick();
  assert.equal(reads(), asked, "read to its end, it is not read again");
  assert.deepEqual(w.errors, []);
});

// A session whose subagents are all Finished, with their section closed. `main`: the lines of the main transcript, or null for none.
async function finished(t, { main = null, subagents }) {
  const start = Date.now(), fx = fixture(), d = deps(fx);
  d.terminal("T1", { pid: 4242, cwd: "/fakehome/work/app", name: "claude" });
  const sess = fx.session({ pid: 4242, sessionId: "sess-T1", startedAt: start - 3_600_000 });
  if (main) writeMain(fx, sess, main(start));
  const files = {};
  for (const [id, { meta, lines }] of Object.entries(subagents(start))) files[id] = fx.subagent(sess, id, { meta: { finished: true, ...meta }, lines, metaMs: start - 5000, logMs: start - 5000 }).logFile;
  const w = await stage({ fx, deps: d, start });
  t.after(() => { w.close(); fx.remove(); });
  w.setPanes([pane({ pane: "p-T1", terminal: "T1" })]);
  w.setFocus("T1");
  const m = await mountSubagents(w);
  const says = (text) => m.texts().some((s) => s.includes(text));
  const settle = async () => { await w.idle(); m.draw(); };
  const tick = async () => { await w.pass(w.waiting.length); m.draw(); };
  const isRead = (id) => ([command, args]) => command === "/bin/sh" && args[3] === files[id];
  const reads = (id) => d.calls.exec.filter((e) => isRead(id)([e.command, e.args])).length;
  return { w, d, m, says, settle, tick, isRead, reads };
}

test("R226 one failed read of a Finished subagent keeps the + until a later cycle reads it, and then it is not read again", async (t) => {
  const { w, d, m, says, settle, tick, isRead, reads } = await finished(t, {
    main: (start) => [human({ text: "Invented question", at: start - 9000 }), reply({ at: start - 9000, usage: [412_000, 0, 0, 0] })],
    subagents: (start) => Object.fromEntries([["good", 1000], ["bad", 200_000]].map(([id, tokens]) => [id, { lines: [assistant({ id: `m-${id}`, at: start - 5000, usage: [tokens, 0, 0, 0], content: [textBlock("Invented words")] })] }])),
  });
  let failures = 0;
  d.script((command, args) => isRead("bad")([command, args]) && ++failures === 1, { code: 1, stderr: "invented failure" });
  m.draw();
  await settle();
  assert.equal(failures, 1, "control: its first read failed");
  assert.ok(says("Main 412k · Subagents 1k+ · 413k+ tokens"), m.texts().join(" | "));
  for (let i = 0; i < 2; i++) await tick();
  assert.ok(says("Main 412k · Subagents 201k · 613k tokens"), `a later cycle reads it: ${m.texts().join(" | ")}`);
  const asked = reads("bad");
  await tick();
  assert.equal(reads("bad"), asked);
  assert.deepEqual(w.errors, []);
});

test("R227 with no main transcript, the Prompt tab of a nested subagent makes its Finished parent be read, and shows the prompt", async (t) => {
  const { w, m, says, settle, tick, reads } = await finished(t, {
    subagents: (start) => ({
      boss: { lines: [assistant({ id: "m1", at: start - 6000, content: [toolUse("toolu_child", "Agent", { description: "Invented child", prompt: "Invented nested order" })] })] },
      child: { meta: { parentAgentId: "boss", spawnDepth: 2, toolUseId: "toolu_child" }, lines: [assistant({ id: "m2", at: start - 5000, content: [textBlock("Invented result")] })] },
    }),
  });
  const prompt = () => { const box = m.byId("sub-prompt"); return box && w.k.walk(box).find((n) => n.kind === "text-view")?.arg.markdown; };
  m.draw();
  await settle();
  during(w.cx, (cx) => m.view.pick("child", cx));
  await settle();
  await tick();
  assert.deepEqual([reads("child"), reads("boss")], [1, 0], "control: the Result tab reads the picked one only");
  m.click(m.byId("sub-tab-prompt"));
  m.draw();
  assert.ok(says("Loading…"), m.texts().join(" | "));
  for (let i = 0; i < 2; i++) await tick();
  assert.equal(reads("boss"), 1, "its parent is read, once");
  assert.equal(prompt(), "Invented nested order", m.texts().join(" | "));
  assert.deepEqual(w.errors, []);
});
