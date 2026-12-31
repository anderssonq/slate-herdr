// AC-AG-2 and AC-AG-8, plan AG.2 and rulings R189, R194, R199: the main transcript of the session on the snapshot, the view the module
// opens in, and what a new session drops. Assumed shape: `main` is the value of the snapshot, or null when the list gave no main file.
// The main transcripts here are written with the builders of the locked kit (a user line with no `origin` is a turn by G1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { fixture, deps, stage, mountSubagents, pane, assistant, toolUse, toolResult, textBlock, userText } from "./support/subagents-kit.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const sub = () => load("lib/subagents.js");
const sum = () => load("mods/sh-subagents/agents-summary.js");

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const TARGET = { terminal: "t1", space: "s1" };
const mainPath = (sess) => `${sess.base}.jsonl`;

function writeLines(fx, sess, lines) {
  mkdirSync(dirname(mainPath(sess)), { recursive: true });
  for (const line of lines) fx.append(mainPath(sess), line);
}

// ---- the snapshot ----

test("R189 a row of the list keeps the tool use id of its launch", async () => {
  const { rowsOf } = await sub();
  const rows = rowsOf([{ id: "a", meta: { toolUseId: "toolu_a" } }, { id: "b", meta: { toolUseId: null } }, { id: "c", meta: null }], { startedAt: 1 }, NOW);
  assert.deepEqual(rows.map((r) => r.toolUseId), ["toolu_a", null, null]);
});

test("AC-AG-2 the snapshot holds the main transcript of the session of the pane, and a new session gives the new one", async () => {
  const { readSnapshot } = await sub();
  const fx = fixture();
  try {
    const d = deps(fx);
    d.terminal("t1", { pid: 4242 });
    const input = { target: TARGET, pane: pane(), remote: false };
    for (const sessionId of ["sess-1", "sess-2"]) {
      const sess = fx.session({ pid: 4242, sessionId });
      writeLines(fx, sess, [userText({ text: `Invented message of ${sessionId}`, at: NOW })]);
      const snap = await readSnapshot(input, d);
      assert.equal(snap.key, `t1|${sessionId}`);
      assert.equal(snap.main?.file, mainPath(sess), sessionId);
      assert.equal(snap.main.size, statSync(mainPath(sess)).size);
    }
  } finally { fx.remove(); }
});

test("AC-AG-8 with no main transcript the snapshot says null and the rows and their count are as today", async () => {
  const { readSnapshot, countWorking } = await sub();
  const fx = fixture();
  try {
    const d = deps(fx);
    d.terminal("t1", { pid: 4242 });
    const sess = fx.session({ pid: 4242, sessionId: "sess-1" });
    fx.subagent(sess, "aaa");
    const snap = await readSnapshot({ target: TARGET, pane: pane(), remote: false }, d);
    assert.equal(snap.kind, "ok");
    assert.equal(snap.main, null);
    assert.equal(snap.rows.length, 1);
    assert.equal(countWorking(snap.rows), 1);
  } finally { fx.remove(); }
});

// ---- the view ----

const MAIN = { file: "/fakehome/main.jsonl", bornMs: NOW, mtimeMs: NOW, size: 10 };

test("AC-AG-8 with no choice the view is the timeline when the main transcript is listed and its read did not fail", async () => {
  const { viewOf } = await sum();
  for (const chosen of [null, undefined]) {
    assert.equal(viewOf(chosen, MAIN, undefined), "timeline");
    assert.equal(viewOf(chosen, MAIN, { failed: false }), "timeline");
  }
});

const noTurns = { turns: [], title: null, model: null };
const oneTurn = { ...noTurns, turns: [{ at: 0, atMs: NOW, text: "Invented message", image: false, command: false, replies: 1 }] };

test("AC-AG-8 with no main transcript, or with a failed read of it before any turn, the module opens in Subagents", async () => {
  const { viewOf } = await sum();
  assert.equal(viewOf(null, null, undefined), "subagents");
  assert.equal(viewOf(null, undefined, undefined), "subagents");
  assert.equal(viewOf(null, MAIN, { failed: true }), "subagents");
  assert.equal(viewOf(null, MAIN, { failed: true, talk: noTurns }), "subagents");
});

test("R219 with turns already drawn a failed read keeps the timeline", async () => {
  const { viewOf } = await sum();
  assert.equal(viewOf(null, MAIN, { failed: true, talk: oneTurn }), "timeline");
});

test("R199 a chosen view wins", async () => {
  const { viewOf } = await sum();
  assert.equal(viewOf("subagents", MAIN, { failed: false }), "subagents");
  assert.equal(viewOf("timeline", null, undefined), "timeline");
  assert.equal(viewOf("timeline", MAIN, { failed: true }), "timeline");
});

// ---- live: the real module ----

async function scene(body) {
  const fx = fixture();
  const d = deps(fx);
  const w = await stage({ fx, deps: d });
  try {
    d.script((command) => command === "/usr/bin/pgrep", { code: 1, stdout: "" });
    d.terminal("t1", { pid: 4242 });
    w.setPanes([pane()]);
    w.setFocus("t1");
    return await body({ fx, d, w });
  } finally { w.close(); fx.remove(); }
}

// Draws, lets a cycle run, and draws again, until `done()` holds.
async function settle(m, w, done, rounds = 20) {
  for (let i = 0; i < rounds; i++) {
    m.draw();
    if (done()) return true;
    await w.pass(1);
  }
  m.draw();
  return done();
}

// Five turns with one command each, the launch of the subagent "aaa" in the last one. Both sessions use the same subagent id.
function session(fx, sessionId, mark, { main, subagent }) {
  const sess = fx.session({ pid: 4242, sessionId });
  const lines = [];
  for (let n = 1; n <= 5; n++) {
    const at = NOW - (20 - n) * MIN;
    lines.push(userText({ text: `Invented ${mark} message ${n}`, at }));
    lines.push(assistant({ id: `msg_${mark}_${n}`, at: at + 1000, usage: [main, 0, 0, 0], content: [toolUse(`toolu_${mark}${n}`, "Bash", { command: `echo ${mark}${n}` })] }));
    lines.push(toolResult({ toolUseId: `toolu_${mark}${n}`, at: at + 2000 }));
  }
  lines.push(assistant({ id: `msg_${mark}_5`, at: NOW - 14 * MIN, usage: [main, 0, 0, 0], content: [toolUse("toolu_aaa", "Agent", { description: "Invented task", prompt: "Invented prompt" })] }));
  writeLines(fx, sess, lines);
  fx.subagent(sess, "aaa", { meta: { finished: true }, metaMs: NOW - MIN, logMs: NOW - MIN, lines: [assistant({ id: `msg_${mark}_sub`, at: NOW - MIN, usage: [subagent, 0, 0, 0], content: [textBlock("Invented answer")] })] });
  return sess;
}

test("AC-AG-2 live: after a new session in the pane no turn, fold choice, selection or total of the old one stays", async () => {
  await scene(async ({ fx, w }) => {
    session(fx, "sess-1", "old", { main: 1000, subagent: 2000 });
    const m = await mountSubagents(w);
    const has = (key) => m.keys("ag-timeline").includes(key);
    const drawn = (text) => m.texts().includes(text);
    const first = "Main 5k · Subagents 2k · 7k tokens";
    assert.ok(await settle(m, w, () => has("c:aaa") && drawn(first)), "the first session is drawn with its totals");
    assert.ok(!has("a:toolu_old1"), "turn 1 is folded at first");

    m.press("ag-timeline", "t:1");
    m.draw();
    assert.ok(has("a:toolu_old1"), "a press opens turn 1");
    m.press("ag-timeline", "c:aaa");
    m.draw();
    assert.equal(m.list("ag-timeline"), null, "the detail takes the place of the timeline");

    session(fx, "sess-2", "new", { main: 3000, subagent: 4000 });
    assert.ok(await settle(m, w, () => has("a:toolu_new5") && drawn("Main 15k · Subagents 4k · 19k tokens")), "the new session is drawn, with no detail and with its totals");
    assert.ok(!has("a:toolu_new1"), "the fold choice of turn 1 is gone");
    assert.deepEqual(m.keys("ag-timeline").filter((k) => k.includes("toolu_old")), []);
    assert.ok(!drawn(first));
    assert.deepEqual(m.texts().filter((t) => String(t).includes("Invented old")), []);
  });
});

// The list of today, and the Timeline button says why there is no timeline.
async function opensInSubagents(m, w) {
  assert.ok(await settle(m, w, () => m.list("sub-working") !== null && m.byId("ag-view-timeline") !== null), "the Subagents view with the view buttons");
  assert.equal(m.list("ag-timeline"), null);
  assert.deepEqual(m.keys("sub-working"), ["aaa"]);
  m.click(m.byId("ag-view-timeline"));
  assert.ok(await settle(m, w, () => m.texts().includes("Can't read this session's transcript")), "the Timeline words");
  assert.equal(m.list("ag-timeline"), null);
}

const working = (fx) => {
  const sess = fx.session({ pid: 4242, sessionId: "sess-1" });
  fx.subagent(sess, "aaa", { metaMs: NOW - MIN, logMs: NOW - MIN });
  return sess;
};

test("AC-AG-8 live: a session with no main transcript opens in Subagents, and Timeline says that it cannot read it", async () => {
  await scene(async ({ fx, w }) => {
    working(fx);
    const m = await mountSubagents(w);
    await opensInSubagents(m, w);
  });
});

test("AC-AG-8 live: a main transcript that cannot be read opens in Subagents too", async () => {
  const { READ_SCRIPT } = await load("lib/subagents-claude.js");
  await scene(async ({ fx, d, w }) => {
    const sess = working(fx);
    writeLines(fx, sess, [userText({ text: "Invented message", at: NOW - MIN })]);
    d.script((command, args) => command === "/bin/sh" && args[1] === READ_SCRIPT && args[3] === mainPath(sess), { code: 66, stdout: "" });
    const m = await mountSubagents(w);
    await opensInSubagents(m, w);
  });
});
