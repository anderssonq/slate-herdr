// A host call that never answers must not stop the readers of subagents. Seen live on 2026-12-24: the module opened while subagents worked
// and stayed on "Loading…" for ever, in every pane, because each cycle waited for the one before it.
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import { fixture, deps, stage, pane, mountSubagents, mountRail, mountMod, assistant, toolUse } from "./support/subagents-kit.js";
import { during } from "./support/live-cx.js";
import { CALL_MAX, WORDS, MODULE_MS, oneReader } from "../lib/subagents.js";

const REAL = Date.now;
const CWD = "/fakehome/work/app";
let current = null;
const test = (name, fn) => nodeTest(name, async (t) => {
  current = null;
  await fn(t);
  if (current) assert.deepEqual(current.errors.map((e) => String(e?.message ?? e)), [], "no error thrown inside a cx task or a handler");
});

// Two Claude panes, each with one working subagent that has one step.
async function world(t, { hidden = false } = {}) {
  const start = REAL(), fx = fixture(), d = deps(fx), panes = [], sessions = {};
  for (const [terminal, pid] of [["T1", 4242], ["T2", 4243]]) {
    panes.push(pane({ pane: `p-${terminal}`, terminal, cwd: CWD, key: "claude", name: "Claude Code", agent: true }));
    d.terminal(terminal, { pid, cwd: CWD, name: "claude" });
    const session = sessions[terminal] = fx.session({ pid, sessionId: `sess-${terminal}`, cwd: CWD, startedAt: start - 3_600_000, version: "2.1.999" });
    fx.subagent(session, `a${terminal}`, { meta: { agentType: "general-purpose", description: `Task ${terminal}` }, metaMs: start - 5000, logMs: start - 5000,
      lines: [assistant({ id: "m1", at: start - 5000, content: [toolUse("s1", "Read", { file_path: "/x" })] })] });
  }
  const w = await stage({ fx, deps: d, hidden, visible: true, start });
  t.after(() => { w.close(); fx.remove(); });
  w.setPanes(panes);
  w.setFocus("T1");
  current = w;
  return { w, d, fx, sessions };
}
const has = (m, text) => m.texts().some((s) => s === text);
// One round of every timer, `ms` later.
async function tick(w, m, ms) {
  w.clock.advance(ms);
  await w.pass(w.waiting.length, { advance: false });
  m.draw();
}
const isList = ([command, args]) => command === "/bin/sh" && args[5] === "sess-T1";
const isRead = ([command, args]) => command === "/bin/sh" && /\.jsonl$/.test(args[3]);
const CALLS = [["hc", () => true, CALL_MAX], ["read", () => true, CALL_MAX], ["exec", isList, CALL_MAX + 5000]];

for (const [kind, match, limit] of CALLS) {
  test(`the module reads again after a ${kind} call that never answers`, async (t) => {
    const { w, d } = await world(t);
    const lost = d.hold(kind, match);
    const m = await mountSubagents(w);
    m.draw();
    await w.idle();
    m.draw();
    assert.equal(lost.hits.length, 1);
    assert.ok(has(m, WORDS.LOADING));
    await tick(w, m, limit + 1);
    await tick(w, m, MODULE_MS.idle);
    assert.ok(has(m, "Task T1"), `the list is drawn: ${m.texts().join(" | ")}`);
    lost.release(); // the lost answer comes at last: it changes nothing
    await w.idle();
    await tick(w, m, MODULE_MS.busy);
    assert.ok(has(m, "Task T1"));
  });
}

test("the module says that Herdr does not answer when every call is lost, and draws the list when one answers", async (t) => {
  const { w, d } = await world(t);
  const real = d.hc;
  d.hc = () => new Promise(() => {});
  const m = await mountSubagents(w);
  m.draw();
  await w.idle();
  await tick(w, m, CALL_MAX + 1);
  assert.ok(has(m, WORDS.NO_ANSWER), m.texts().join(" | "));
  d.hc = real;
  await tick(w, m, CALL_MAX + 1);
  await tick(w, m, MODULE_MS.idle);
  assert.ok(has(m, "Task T1"));
});

test("another pane is read after the call of the first one is lost", async (t) => {
  const { w, d } = await world(t);
  const lost = d.hold("hc");
  const m = await mountSubagents(w);
  m.draw();
  await w.idle();
  w.setFocus("T2");
  m.draw();
  await tick(w, m, CALL_MAX + 1);
  await tick(w, m, MODULE_MS.idle);
  assert.ok(has(m, "Task T2") && !has(m, "Task T1"), m.texts().join(" | "));
});

test("a list that is drawn stays while a later call is lost", async (t) => {
  const { w, d } = await world(t);
  const m = await mountSubagents(w);
  m.draw();
  await w.idle();
  m.draw();
  assert.ok(has(m, "Task T1"));
  const lost = d.hold("hc");
  await tick(w, m, MODULE_MS.busy);
  assert.equal(lost.hits.length, 1);
  await tick(w, m, CALL_MAX + 1);
  assert.ok(has(m, "Task T1") && !has(m, WORDS.NO_ANSWER));
  const asked = d.calls.hc.length;
  await tick(w, m, MODULE_MS.busy);
  assert.equal(d.calls.hc.length, asked + 1, "it reads on");
});

test("a lost transcript lets the next ones through, and a later list is drawn while a transcript is read", async (t) => {
  const { w, d, fx, sessions } = await world(t);
  const add = (id, step) => fx.subagent(sessions.T1, id, { meta: { agentType: "general-purpose", description: `Task ${id}` }, metaMs: w.clock.now(), logMs: w.clock.now(),
    lines: [assistant({ id: `m-${id}`, at: w.clock.now(), content: [toolUse(step, "Read", { file_path: "/y" })] })] });
  const lost = d.hold("exec", isRead);
  const m = await mountSubagents(w);
  m.draw();
  await w.idle();
  assert.equal(lost.hits.length, 1);
  add("later", "s2");
  await tick(w, m, 20000 + CALL_MAX + 1);
  assert.equal(m.view.details.later?.steps.length, 1, "the next transcript is read");
  const slow = d.hold("exec", isRead);
  add("last", "s3");
  const notified = w.counts.cxNotify;
  await tick(w, m, MODULE_MS.busy);
  assert.equal(slow.hits.length, 1);
  assert.ok(w.counts.cxNotify > notified, "the module asked for a draw with the new row");
  assert.ok(has(m, "Task last"));
});

test("a finished transcript whose read is lost is read again, also when it does not grow", async (t) => {
  const { w, d, fx, sessions } = await world(t);
  const at = w.clock.now() - 60_000;
  fx.subagent(sessions.T1, "done", { meta: { agentType: "general-purpose", description: "Task done", finished: true }, metaMs: at, logMs: at,
    lines: [assistant({ id: "m-done", at, content: [toolUse("s9", "Read", { file_path: "/z" })] })] });
  const m = await mountSubagents(w);
  m.draw();
  await w.idle();
  m.draw();
  const lost = d.hold("exec", (a) => isRead(a) && a[1][3].endsWith("agent-done.jsonl"));
  during(w.cx, (cx) => m.view.pick("done", cx));
  await w.idle();
  assert.equal(lost.hits.length, 1);
  await tick(w, m, 20000 + CALL_MAX + 1);
  await tick(w, m, MODULE_MS.idle);
  assert.equal(m.view.details.done?.steps.length, 1);
  assert.equal(m.view.details.done.failed, false);
});

test("Open transcript that never answers stops no read", async (t) => {
  const { w, d } = await world(t);
  const m = await mountSubagents(w);
  m.draw();
  await w.idle();
  m.draw();
  m.press("sub-working", m.keys("sub-working")[0]);
  await w.idle();
  m.draw();
  const lost = d.hold("exec", ([command]) => command === "/usr/bin/open");
  m.click(m.byId("sub-open"));
  await w.idle();
  assert.equal(lost.hits.length, 1);
  w.setFocus("T2");
  m.draw();
  await w.idle();
  m.draw();
  assert.ok(has(m, "Task T2"), m.texts().join(" | "));
});

test("after a lost call, a list that cannot be read does not blame Herdr", async (t) => {
  const { w, d } = await world(t);
  d.hold("hc");
  const real = d.exec;
  d.exec = (...a) => (isList(a) ? Promise.resolve({ code: 1, stdout: "", stderr: "" }) : real(...a));
  const m = await mountSubagents(w);
  m.draw();
  await w.idle();
  await tick(w, m, CALL_MAX + 1);
  await tick(w, m, MODULE_MS.idle);
  assert.ok(has(m, WORDS.BAD_FORMAT) && !has(m, WORDS.NO_ANSWER), m.texts().join(" | "));
});

test("the list is drawn before the transcripts are read", async (t) => {
  const { w, d } = await world(t);
  const lost = d.hold("exec", isRead);
  const m = await mountSubagents(w);
  m.draw();
  await w.idle();
  assert.equal(lost.hits.length, 1, "a transcript is being read");
  assert.equal(w.counts.cxNotify, 1, "the module asked for a draw with the list alone");
  m.draw();
  assert.ok(has(m, "Task T1"), m.texts().join(" | "));
});

test("a slow read inside its limit is not dropped nor asked twice", async (t) => {
  const { w, d } = await world(t);
  const lost = d.hold("exec", isRead);
  const m = await mountSubagents(w);
  m.draw();
  await w.idle();
  const asked = d.calls.hc.length;
  for (let i = 0; i < 5; i++) await tick(w, m, MODULE_MS.busy);
  assert.equal(d.calls.hc.length, asked, "one cycle at a time");
  lost.release();
  await w.idle();
  m.draw();
  assert.ok(m.view.details.aT1.steps.length === 1, "the slow answer is used");
});

test("a loop that lost its timer starts again with the next draw, once", async (t) => {
  const { w, d } = await world(t);
  const m = await mountSubagents(w);
  m.draw();
  await w.idle();
  m.draw();
  const lost = w.waiting.splice(0), asked = d.calls.hc.length;
  w.clock.advance(3 * MODULE_MS.idle + 1);
  m.draw();
  m.draw();
  await w.idle();
  assert.equal(d.calls.hc.length, asked + 1, "it reads again");
  assert.equal(w.waiting.length, 1, "one loop");
  for (const s of lost) s.resolve(); // the old timer comes back: its loop ends
  await w.idle();
  assert.equal(w.waiting.length, 1, "still one loop");
});

test("a panel opened while subagents work draws the list", async (t) => {
  const { w } = await world(t, { hidden: true });
  const m = await mountSubagents(w);
  m.draw();
  await tick(w, m, MODULE_MS.idle);
  assert.ok(has(m, WORDS.LOADING), "nothing is read while it is hidden");
  w.setLayout({ hidden: false });
  m.draw();
  await w.idle();
  m.draw();
  assert.ok(has(m, "Task T1"));
});

test("the rail counts again after a call that never answers", async (t) => {
  const { w, d } = await world(t);
  const lost = d.hold("hc");
  const m = await mountRail(w);
  m.draw();
  await w.idle();
  assert.equal(m.view.subCount, 0);
  await tick(w, m, CALL_MAX + 1);
  await tick(w, m, CALL_MAX + 1);
  assert.equal(m.view.subCount, 1);
});

test("the pane header counts again after a call that never answers", async (t) => {
  const { w, d, fx, sessions } = await world(t);
  w.k.world.spaces = [{ ...w.k.world.spaces[0], tabs: [{ id: "tab1", active: true }] }];
  w.setPanes(w.k.world.panes.map((p) => ({ ...p, tab: "tab1", zoomed: false })));
  const lost = d.hold("hc");
  const m = await mountMod(w, "mods/sh-pane/main.js", { props: { pane: "p-T1", terminal: "T1" } });
  m.draw();
  await tick(w, m, 5000);
  assert.equal(lost.hits.length, 1);
  await tick(w, m, CALL_MAX + 1);
  await tick(w, m, CALL_MAX + 1);
  assert.equal(m.view.subagents, 1);
  // A lost answer that comes after a newer one does not change the number.
  const late = d.hold("exec", isList);
  await tick(w, m, 5000);
  assert.equal(late.hits.length, 1);
  fx.subagent(sessions.T1, "more", { meta: { agentType: "x", description: "More" }, metaMs: w.clock.now(), logMs: w.clock.now() });
  await tick(w, m, 5000 + CALL_MAX * 2 + 1);
  assert.equal(m.view.subagents, 2);
  late.release();
  await w.idle();
  assert.equal(m.view.subagents, 2);
});

test("oneReader: a second run waits for the first, a lost one is left behind and its end frees nothing", async () => {
  let now = 0;
  const gates = [];
  const r = oneReader({ hc: () => new Promise((done) => gates.push(done)), home: () => "/fakehome" }, () => now);
  const ran = [];
  const task = (name) => async () => { ran.push(name); await r.deps.hc(); };
  const first = r.once(task("a"));
  r.once(task("ignored: a runs once more"));
  assert.deepEqual(ran, ["a"]);
  now = CALL_MAX + 1;
  assert.equal(r.stuck(), true);
  r.once(task("b"));
  assert.deepEqual(ran, ["a", "b"]);
  assert.equal(r.stuck(), false);
  r.once(task("b runs once more")); // asked while b runs: the end of a does not take it
  gates[0]();
  await first;
  assert.deepEqual(ran, ["a", "b"]);
  r.once(task("c"));
  assert.deepEqual(ran, ["a", "b"], "b is still running");
  now += CALL_MAX * 2;
  assert.equal(r.stuck(), false, "after a lost call the wait is double");
  now += 1;
  assert.equal(r.stuck(), true);
  assert.equal(r.deps.home(), "/fakehome");
});
