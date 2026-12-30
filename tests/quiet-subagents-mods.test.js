// The rail, the pane header and the Subagents module on one terminal, as Herdr drives them: how many times the subagents are read (the list
// script with the session of that terminal), and the slower rhythm of an idle pane header.
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { fixture, deps, stage, pane, mountMod, mountRail, mountSubagents } from "./support/subagents-kit.js";
import { CALL_MAX, MODULE_MS, RAIL_MS } from "../lib/subagents.js";

const REAL = Date.now;
const CWD = "/fakehome/work/app";
let current = null;
const test = (name, fn) => nodeTest(name, async (t) => {
  current = null;
  await fn(t);
  if (current) assert.deepEqual(current.errors.map((e) => String(e?.message ?? e)), [], "no error thrown inside a cx task or a handler");
});

// Two Claude panes on screen. `working`: T1 has a subagent that works.
async function world(t, { status = "working", working = true, active = "subagents" } = {}) {
  const start = REAL(), fx = fixture(), d = deps(fx), panes = [], sessions = {};
  for (const [terminal, pid] of [["T1", 4242], ["T2", 4243]]) {
    panes.push({ ...pane({ pane: `p-${terminal}`, terminal, cwd: CWD }), status });
    d.terminal(terminal, { pid, cwd: CWD, name: "claude" });
    sessions[terminal] = fx.session({ pid, sessionId: `sess-${terminal}`, cwd: CWD, startedAt: start - 3_600_000, version: "2.1.999" });
  }
  const w = await stage({ fx, deps: d, active, start });
  t.after(() => { w.close(); fx.remove(); });
  w.world.spaces = [{ ...w.world.spaces[0], tabs: [{ id: "tab1", active: true }] }];
  w.setPanes(panes);
  w.setFocus("T1");
  w.add = (id, { terminal = "T1", ms = w.clock.now() } = {}) => fx.subagent(sessions[terminal], id, { meta: { agentType: "x", description: id }, metaMs: ms, logMs: ms });
  if (working) w.add("w1", { ms: start - 5000 });
  w.lists = (terminal = "T1") => d.calls.exec.filter((e) => e.command === "/bin/sh" && e.args?.[5] === `sess-${terminal}`).length;
  w.status = (value) => { w.world.panes = w.world.panes.map((p) => ({ ...p, status: value })); };
  // The kit has one props() for every mod: mount the header last.
  w.header = (terminal = "T1") => mountMod(w, "mods/sh-pane/main.js", { props: { pane: `p-${terminal}`, terminal } });
  // Wakes every sleeper that asked for `ms`, with the clock moved by `by`.
  w.wake = async (ms, by = 0) => {
    await w.idle(); // a sleep asked by the last draw is waiting now
    w.clock.advance(by);
    const due = w.waiting.filter((s) => s.ms === ms);
    w.waiting.splice(0, w.waiting.length, ...w.waiting.filter((s) => s.ms !== ms));
    for (const s of due) s.resolve();
    await w.idle();
  };
  current = w;
  return w;
}

test("the pane header uses what the module just read; the rail makes its own read, never an older answer", async (t) => {
  const w = await world(t);
  const [r, m, p] = [await mountRail(w), await mountSubagents(w), await w.header()];
  for (const x of [r, p, m]) x.draw();
  await w.idle();
  const before = w.lists();
  w.add("w2");
  await w.wake(MODULE_MS.busy, RAIL_MS);
  assert.equal(w.lists(), before + 1, "the module reads");
  await w.wake(RAIL_MS, 1500);
  assert.equal(w.lists(), before + 2, "one read more, of the rail: the header reads nothing");
  assert.deepEqual([r.view.subCount, p.view.subagents], [2, 2], "and both have the new number");
});

test("the rail and the header that wake together make one read each round", async (t) => {
  const w = await world(t, { active: "files" });
  const r = await mountRail(w), p = await w.header("T1");
  for (const x of [r, p]) x.draw();
  await w.wake(250);
  assert.equal(w.lists(), 1);
  for (let i = 1; i <= 3; i++) {
    await w.wake(RAIL_MS, RAIL_MS);
    assert.equal(w.lists(), 1 + i);
  }
  assert.equal(p.view.subagents, 1);
});

test("the rail and the header of another terminal read one each", async (t) => {
  const w = await world(t, { active: "files" });
  const r = await mountRail(w), p = await w.header("T2");
  for (const x of [r, p]) x.draw();
  await w.wake(250);
  await w.wake(RAIL_MS, RAIL_MS);
  assert.deepEqual([w.lists("T1"), w.lists("T2")], [2, 2]);
  assert.deepEqual([r.view.subCount, p.view.subagents], [1, 0]);
});

test("the module reads at its own rhythm whatever the others read before it", async (t) => {
  const w = await world(t);
  const r = await mountRail(w), m = await mountSubagents(w);
  for (const x of [r, m]) x.draw();
  await w.idle();
  await w.wake(RAIL_MS, RAIL_MS);
  w.add("w2");
  const before = w.lists();
  await w.wake(MODULE_MS.busy, 100);
  assert.equal(w.lists(), before + 1);
  assert.equal(m.view.snap.rows.length, 2, "it has the subagent that started 100 ms after the read of the rail");
});

test("coming back to a pane posts no notice for what finished meanwhile, also with an answer of that pane still kept", async (t) => {
  const w = await world(t, { active: "files" });
  const sa = w.add("w2");
  const r = await mountRail(w);
  r.draw();
  await w.idle();
  w.setFocus("T2");
  r.draw();
  await w.idle();
  writeFileSync(sa.metaFile, JSON.stringify({ agentType: "x", description: "w2", finished: true }));
  w.clock.advance(1000);
  w.setFocus("T1");
  r.draw();
  await w.idle();
  await w.wake(RAIL_MS, RAIL_MS);
  assert.equal(r.view.subCount, 1);
  assert.equal(w.counts.toast, 0);
});

test("a read that never answers stops neither the rail nor the header that shares it", async (t) => {
  const w = await world(t, { active: "files" });
  const lost = w.d.hold("hc");
  const r = await mountRail(w), p = await w.header();
  for (const x of [r, p]) x.draw();
  await w.wake(250);
  assert.equal(lost.hits.length, 1, "they share it");
  for (let i = 0; i < 2; i++) await w.wake(RAIL_MS, CALL_MAX + 1);
  assert.deepEqual([r.view.subCount, p.view.subagents], [1, 1]);
});

// ---- the idle pane ----

const rounds = async (w, n) => {
  const read = [];
  for (let i = 0; i < n; i++) {
    const before = w.lists();
    await w.wake(RAIL_MS, RAIL_MS);
    read.push(w.lists() - before);
  }
  return read;
};
async function header(t, opts) {
  const w = await world(t, { active: "files", ...opts });
  const p = await w.header();
  p.draw();
  await w.wake(250);
  return { w, p };
}

for (const status of ["idle", "done", "blocked"]) {
  test(`the header of a pane that is ${status} with no subagent at work reads every 15 s`, async (t) => {
    const { w } = await header(t, { status, working: false });
    assert.deepEqual(await rounds(w, 7), [1, 0, 0, 1, 0, 0, 1], "two calm answers, then every third round");
  });
}

test("the header reads every 5 s while the agent works, while a subagent works, and while the state is not known", async (t) => {
  for (const opts of [{ status: "working", working: false }, { status: "idle", working: true }, { status: null, working: false }]) {
    const { w } = await header(t, opts);
    assert.deepEqual(await rounds(w, 4), [1, 1, 1, 1], JSON.stringify(opts));
  }
});

test("an idle pane reads at its next round when its agent works again", async (t) => {
  const { w, p } = await header(t, { status: "idle", working: false });
  assert.deepEqual(await rounds(w, 2), [1, 0]);
  w.status("working");
  w.add("w1");
  assert.deepEqual(await rounds(w, 2), [1, 1]);
  assert.equal(p.view.subagents, 1);
  w.status("idle");
  assert.deepEqual(await rounds(w, 3), [1, 1, 1], "its subagent still works");
});

test("an idle pane with another terminal reads it at once", async (t) => {
  const { w, p } = await header(t, { status: "idle", working: false });
  await rounds(w, 2);
  w.world.panes = w.world.panes.map((x) => (x.pane === "p-T1" ? { ...x, terminal: "T2" } : x));
  p.draw();
  await w.idle();
  await w.wake(250);
  assert.equal(w.lists("T2"), 1);
});
