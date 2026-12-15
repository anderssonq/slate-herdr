// AC-SUB-3, spec S2, plan SUB.1 (g), C1, rulings R166/R171 (3): the state of a subagent.
//   stateOf(meta, { startedAt, activityMs }) -> "stopped" | "finished" | "working" | "interrupted"
//     first match wins: stopped, finished, activity after the process startedAt (strictly) = working, else interrupted.
//     `meta` is the parsed meta of lib/subagents-claude.js (finished and stopped are true or false); null gives "interrupted" and never
//     "working" (no invented Working).
//   rowsOf(items, session) -> rows; startedMs = bornMs; activityMs = the newest of metaMs and logMs (C1: a subagent with a meta and no
//     transcript yet still has an activity time). R171 (3): a finished meta whose transcript is newer than the meta by MORE than 2 s is
//     Working (a revive); exactly 2 s or less is Finished (a normal end writes the meta about 0.06 s before the last line).
// Only the words of the contract are used. How a quiet Working row (R166) is drawn or counted is another file's business.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, deps, pane, assistant, toolUse } from "./support/subagents-kit.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const sub = () => load("lib/subagents.js");

const C = (...codes) => String.fromCodePoint(...codes);
const START = 1_800_000_000_000;
const meta = (over = {}) => ({ type: "general-purpose", description: "Invented task", model: "claude-test-model", depth: 1, parent: null, finished: false, stopped: false, toolUseId: "toolu_x", ...over });
const item = (over = {}) => ({ id: "abc", meta: meta(), bornMs: START + 1000, metaMs: START + 1000, logMs: START + 5000, size: 100, ...over });
const session = (over = {}) => ({ pid: 4242, sessionId: "sess-1", cwd: "/fakehome/work/app", startedAt: START, version: "2.1.999", home: "/fakehome", ...over });
const freeze = (v) => { if (v && typeof v === "object") { Object.freeze(v); for (const x of Object.values(v)) freeze(x); } return v; };

test("AC-SUB-3 stopped wins over everything: finished, newer activity", async () => {
  const { stateOf } = await sub();
  assert.equal(stateOf(meta({ stopped: true }), { startedAt: START, activityMs: START + 9000 }), "stopped");
  assert.equal(stateOf(meta({ stopped: true, finished: true }), { startedAt: START, activityMs: START + 9000 }), "stopped");
  assert.equal(stateOf(meta({ stopped: true }), { startedAt: START, activityMs: START - 9000 }), "stopped");
});

test("AC-SUB-3 finished wins over the activity time, in both directions", async () => {
  const { stateOf } = await sub();
  assert.equal(stateOf(meta({ finished: true }), { startedAt: START, activityMs: START + 9000 }), "finished");
  assert.equal(stateOf(meta({ finished: true }), { startedAt: START, activityMs: START - 9000 }), "finished");
  assert.equal(stateOf(meta({ finished: true }), { startedAt: START, activityMs: null }), "finished");
});

test("AC-SUB-3 not finished and activity after the process started is Working", async () => {
  const { stateOf } = await sub();
  assert.equal(stateOf(meta(), { startedAt: START, activityMs: START + 1 }), "working");
  assert.equal(stateOf(meta(), { startedAt: START, activityMs: START + 60000 }), "working");
});

test("AC-SUB-3 a subagent left open by a process that died is Interrupted, never Working", async () => {
  const { stateOf } = await sub();
  assert.equal(stateOf(meta(), { startedAt: START, activityMs: START - 1 }), "interrupted");
  assert.equal(stateOf(meta(), { startedAt: START, activityMs: START - 3_600_000 }), "interrupted");
});

test("AC-SUB-3 activity at the very moment the process started is not after it: Interrupted", async () => {
  const { stateOf } = await sub();
  assert.equal(stateOf(meta(), { startedAt: START, activityMs: START }), "interrupted");
});

test("AC-SUB-3 a time that is missing never gives Working", async () => {
  const { stateOf } = await sub();
  for (const activityMs of [null, undefined, NaN]) assert.equal(stateOf(meta(), { startedAt: START, activityMs }), "interrupted", String(activityMs));
});

test("AC-SUB-3 a meta that could not be read is Interrupted, and never Working", async () => {
  const { stateOf } = await sub();
  assert.equal(stateOf(null, { startedAt: START, activityMs: START - 5 }), "interrupted");
  assert.notEqual(stateOf(null, { startedAt: START, activityMs: START + 9000 }), "working");
  assert.equal(stateOf(null, { startedAt: START, activityMs: null }), "interrupted");
});

test("AC-SUB-3 stateOf is total: it never throws on missing arguments", async () => {
  const { stateOf } = await sub();
  assert.equal(stateOf(undefined, undefined), "interrupted");
  assert.equal(stateOf(meta({ finished: true }), undefined), "finished");
  assert.equal(stateOf({}, {}), "interrupted");
});

test("AC-SUB-3 every combination of stopped, finished and the activity gives the state S2 names", async () => {
  const { stateOf } = await sub();
  for (const stopped of [false, true]) {
    for (const finished of [false, true]) {
      for (const [name, activityMs] of [["after", START + 5000], ["before", START - 5000], ["none", null]]) {
        const expected = stopped ? "stopped" : finished ? "finished" : name === "after" ? "working" : "interrupted";
        assert.equal(stateOf(meta({ stopped, finished }), { startedAt: START, activityMs }), expected, `stopped ${stopped}, finished ${finished}, activity ${name}`);
      }
    }
  }
});

test("AC-SUB-3 rowsOf: the fields of a row come from the item and the session", async () => {
  const { rowsOf } = await sub();
  const [r] = rowsOf([item({ metaMs: START + 2000, logMs: START + 7000, bornMs: START + 1500, size: 321 })], session());
  assert.equal(r.id, "abc");
  assert.equal(r.type, "general-purpose");
  assert.equal(r.description, "Invented task");
  assert.equal(r.model, "claude-test-model");
  assert.equal(r.depth, 1);
  assert.equal(r.parent, null);
  assert.equal(r.state, "working");
  assert.equal(r.startedMs, START + 1500);
  assert.equal(r.activityMs, START + 7000);
  assert.equal(r.size, 321);
  assert.equal(r.known, true);
});

test("AC-SUB-3 rowsOf: activity is the newest of the meta time and the transcript time (C1)", async () => {
  const { rowsOf } = await sub();
  const [a, b] = rowsOf([item({ id: "a", metaMs: START + 9000, logMs: START + 3000 }), item({ id: "b", metaMs: START + 3000, logMs: START + 9000 })], session());
  assert.equal(a.activityMs, START + 9000);
  assert.equal(b.activityMs, START + 9000);
});

test("AC-SUB-3 rowsOf: a subagent that was just launched has a meta and no transcript yet, and is Working, not Interrupted (C1)", async () => {
  const { rowsOf } = await sub();
  const [r] = rowsOf([item({ logMs: null, size: null, metaMs: START + 4000 })], session());
  assert.equal(r.state, "working");
  assert.equal(r.activityMs, START + 4000);
  assert.equal(r.size, null);
});

test("AC-SUB-3 rowsOf: files older than the process that is alive now read as Interrupted", async () => {
  const { rowsOf } = await sub();
  const items = [item({ metaMs: START + 1000, logMs: START + 5000 })];
  assert.equal(rowsOf(items, session({ startedAt: START }))[0].state, "working");
  assert.equal(rowsOf(items, session({ startedAt: START + 6000 }))[0].state, "interrupted");
});

test("AC-SUB-3 rowsOf: stopped and finished metas give their states whatever the times say", async () => {
  const { rowsOf } = await sub();
  const rows = rowsOf([
    item({ id: "s", meta: meta({ stopped: true, finished: true }) }),
    item({ id: "f", meta: meta({ finished: true }), metaMs: START + 5000, logMs: START + 5100 }),
  ], session());
  assert.deepEqual(rows.map((r) => [r.id, r.state]), [["s", "stopped"], ["f", "finished"]]);
});

test("R171 a finished meta whose transcript is newer by more than 2 s is Working (a revive)", async () => {
  const { rowsOf } = await sub();
  const finished = meta({ finished: true });
  const at = START + 10000;
  const state = (logMs) => rowsOf([item({ meta: finished, metaMs: at, logMs })], session())[0].state;
  assert.equal(state(at + 2001), "working");
  assert.equal(state(at + 2800), "working");
  assert.equal(state(at + 60000), "working");
});

test("R171 a normal end stays Finished: the meta is written about 0.06 s before the last line, or after it; exactly 2 s is not more than 2 s", async () => {
  const { rowsOf } = await sub();
  const finished = meta({ finished: true });
  const at = START + 10000;
  const state = (logMs) => rowsOf([item({ meta: finished, metaMs: at, logMs })], session())[0].state;
  assert.equal(state(at + 60), "finished");
  assert.equal(state(at), "finished");
  assert.equal(state(at - 5000), "finished");
  assert.equal(state(at + 2000), "finished");
  assert.equal(state(null), "finished");
});

test("R171 a stopped meta stays Stopped even when the transcript is newer", async () => {
  const { rowsOf } = await sub();
  const [r] = rowsOf([item({ meta: meta({ stopped: true, finished: true }), metaMs: START + 1000, logMs: START + 90000 })], session());
  assert.equal(r.state, "stopped");
});

test("AC-SUB-3 rowsOf: an item whose meta could not be read is a row that is not known, Interrupted, with no invented text", async () => {
  const { rowsOf } = await sub();
  const [r] = rowsOf([item({ meta: null })], session());
  assert.equal(r.known, false);
  assert.equal(r.state, "interrupted");
  assert.equal(r.type, null);
  assert.equal(r.description, null);
  assert.equal(r.model, null);
});

test("AC-SUB-3 rowsOf: missing times never give Working", async () => {
  const { rowsOf } = await sub();
  const [r] = rowsOf([item({ metaMs: null, logMs: null, bornMs: null, size: null })], session());
  assert.equal(r.state, "interrupted");
});

test("AC-SUB-9 rowsOf: type, description and model pass through oneLine, and null stays null", async () => {
  const { rowsOf } = await sub();
  const [r, n] = rowsOf([
    item({ meta: meta({ type: `type${C(0x202e)}\nx`, description: `${C(0x1b)}[31mred${C(0x1b)}[0m${C(0x2028)} and "q"`, model: `m${C(0)}odel` }) }),
    item({ id: "n", meta: meta({ type: null, description: null, model: null }) }),
  ], session());
  assert.equal(r.type, "type x");
  assert.equal(r.description, "red and \"q\"");
  assert.equal(r.model, "m odel");
  assert.equal(n.type, null);
  assert.equal(n.description, null);
  assert.equal(n.model, null);
});

test("AC-SUB-3 rowsOf: one row for each item in the same order, and it changes nothing it was given", async () => {
  const { rowsOf } = await sub();
  const items = freeze([item({ id: "a" }), item({ id: "b", meta: meta({ finished: true }) }), item({ id: "c", meta: null })]);
  const s = freeze(session());
  const rows = rowsOf(items, s);
  assert.deepEqual(rows.map((r) => r.id), ["a", "b", "c"]);
  assert.deepEqual(rowsOf([], s), []);
});

test("AC-SUB-3 real files: the four states come out of a fixture with the real stat times, a dead process and a meta with no transcript", async () => {
  const { readSnapshot } = await sub();
  const fx = fixture();
  try {
    const d = deps(fx);
    const now = Date.now();
    const sess = fx.session({ pid: 4242, sessionId: "sess-1", startedAt: now - 3_600_000 });
    fx.subagent(sess, "work", { meta: { description: "Invented live one" }, lines: [assistant({ id: "m1", at: now, content: [toolUse("tu1", "Bash", { command: "echo invented" })] })] });
    fx.subagent(sess, "done", { meta: { description: "Invented ended one", finished: true } });
    fx.subagent(sess, "stop", { meta: { description: "Invented stopped one", finished: true, stoppedByUser: true } });
    fx.subagent(sess, "dead", { meta: { description: "Invented left open" }, metaMs: now - 7_200_000, logMs: now - 7_199_000 });
    fx.subagent(sess, "new", { meta: { description: "Invented just launched" }, noLog: true });
    d.terminal("t1", { pid: 4242 });
    const snap = await readSnapshot({ target: { terminal: "t1", space: "s1" }, pane: pane(), remote: false }, d);
    assert.equal(snap.kind, "ok");
    const by = Object.fromEntries(snap.rows.map((r) => [r.id, r.state]));
    assert.deepEqual(by, { work: "working", done: "finished", stop: "stopped", dead: "interrupted", new: "working" });
  } finally { fx.remove(); }
});

test("AC-SUB-3 real files: the process that is alive now decides: the same files read Working for an old process and Interrupted for a new one", async () => {
  const { readSnapshot } = await sub();
  const fx = fixture();
  try {
    const d = deps(fx);
    const now = Date.now();
    const sess = fx.session({ pid: 4242, sessionId: "sess-1", startedAt: now - 3_600_000 });
    fx.subagent(sess, "a", { meta: { description: "Invented one" } });
    d.terminal("t1", { pid: 4242 });
    const input = { target: { terminal: "t1", space: "s1" }, pane: pane(), remote: false };
    assert.equal((await readSnapshot(input, d)).rows[0].state, "working");
    // `--resume`: a new pid, the same session id, a start time after the files were last written.
    fx.session({ pid: 5555, sessionId: "sess-1", startedAt: now + 120_000 });
    d.terminal("t1", { pid: 5555 });
    const again = await readSnapshot(input, d);
    assert.equal(again.key, "t1|sess-1");
    assert.equal(again.rows[0].state, "interrupted");
  } finally { fx.remove(); }
});

// ---- R174 (1): the quiet flag; R174 (2): the revive needs a live process ----
// Assumed call shape: rowsOf(items, session, now). A Working row gets quiet = true when now - activityMs >= 600000 (QUIET_MS).

test("R174 QUIET_MS is 600000 (10 minutes)", async () => {
  assert.equal((await sub()).QUIET_MS, 600000);
});

test("R174 rowsOf: a Working row is quiet from 10 minutes without activity, not before", async () => {
  const { rowsOf } = await sub();
  const NOW = START + 10_000_000;
  const quiet = (activity) => {
    const [r] = rowsOf([item({ metaMs: activity, logMs: activity })], session(), NOW);
    assert.equal(r.state, "working");
    return r.quiet;
  };
  assert.equal(quiet(NOW - 599_999), false);
  assert.equal(quiet(NOW - 600_000), true);
  assert.equal(quiet(NOW - 3_600_000), true);
  assert.equal(quiet(NOW), false);
});

test("R174 rowsOf: the activity of quiet is the newest of the meta and the transcript", async () => {
  const { rowsOf } = await sub();
  const NOW = START + 10_000_000;
  const [r] = rowsOf([item({ metaMs: NOW - 3_600_000, logMs: NOW - 1000 })], session(), NOW);
  assert.equal(r.quiet, false);
});

test("R174 rowsOf: only a Working row can be quiet; every other state has quiet false", async () => {
  const { rowsOf } = await sub();
  const NOW = START + 10_000_000;
  const old = NOW - 3_600_000;
  const rows = rowsOf([
    item({ id: "f", meta: meta({ finished: true }), metaMs: old, logMs: old }),
    item({ id: "s", meta: meta({ stopped: true }), metaMs: old, logMs: old }),
    item({ id: "i", metaMs: START - 5000, logMs: START - 5000 }),
    item({ id: "w", metaMs: old, logMs: old }),
  ], session(), NOW);
  const by = Object.fromEntries(rows.map((r) => [r.id, [r.state, r.quiet]]));
  assert.deepEqual(by, { f: ["finished", false], s: ["stopped", false], i: ["interrupted", false], w: ["working", true] });
});

test("R174 rowsOf: a time that is missing never makes a row quiet", async () => {
  const { rowsOf } = await sub();
  const [r] = rowsOf([item({ metaMs: null, logMs: null })], session(), START + 99_000_000);
  assert.notEqual(r.quiet, true);
});

test("R174 a finished meta with a transcript newer by more than 2 s is Working only when that transcript is after the process started", async () => {
  const { rowsOf } = await sub();
  const finished = meta({ finished: true });
  const state = (startedAt, metaMs, logMs) => rowsOf([item({ meta: finished, metaMs, logMs })], session({ startedAt }))[0].state;
  assert.equal(state(START, START + 10_000, START + 13_000), "working");
  assert.equal(state(START + 20_000, START + 10_000, START + 13_000), "finished");
  assert.equal(state(START + 13_000, START + 10_000, START + 13_000), "finished");
  assert.equal(state(START + 12_999, START + 10_000, START + 13_000), "working");
});
