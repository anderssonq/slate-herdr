// Live-cx tests of the folded activity lines of the Agents timeline (plan AG.14; rulings R230 to R236) and of the summary without its token
// bar (R237), through the mounted module mods/sh-subagents/main.js. Every text is invented.
//
// CONTRACT these tests rely on (plan AG.14.2): the list "ag-timeline" draws one item of key s:<n> for a turn with 2 or more activity lines
// (keys a:<step id>); a press on it is the list's on_item_click. A key is read from the drawn list; only the kind prefix and the turn number
// are assumed.
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import { fixture, deps, stage, pane, mountSubagents, toolUse } from "./support/subagents-kit.js";
import { writeMain, mainPath, human, reply, agentCall, result } from "./support/agents-kit.js";

const CWD = "/fakehome/work/app";
// Just after a minute begins: the timeline is built again in a new minute, and the quiet cycles of a test must stay in one.
const START = Math.floor(Date.now() / 60_000) * 60_000 + 2000;

let current = null;
const test = (name, fn) => nodeTest(name, async (t) => {
  current = null;
  await fn(t);
  if (current) assert.deepEqual(current.errors.map((e) => String(e?.message ?? e)), [], "no error thrown inside a cx task or a handler");
});

// Seconds before START.
const ago = (s) => START - s * 1000;
const turn = (n, s) => human({ text: `ask[${n}] invented question`, at: ago(s) });
// One assistant step, and its result `took` ms later (`took` null: no result).
const step = (id, name, input, s, { error, took = 100 } = {}) => [
  reply({ at: ago(s), content: [toolUse(id, name, input)] }),
  ...(took === null ? [] : [result({ toolUseId: id, at: ago(s) + took, error })]),
];
const bash = (id, command, s, opts) => step(id, "Bash", { command }, s, opts);
const read = (id, file, s, opts) => step(id, "Read", { file_path: `${CWD}/${file}` }, s, opts);
const launch = (id, s) => agentCall(`toolu_${id}`, { at: ago(s), description: `Job[${id}]` });

// Turn 1 has two lines (a read and a command), turn 2 has one.
const twoAndOne = () => [
  turn(1, 900), read("s1", "a.js", 890), bash("s2", "cmd one-b", 870, { took: 5000 }),
  turn(2, 800), bash("s3", "cmd alone", 790),
];

function subagent(fx, sess, id) {
  return fx.subagent(sess, id, { meta: { description: `Job[${id}]`, finished: true }, lines: [], metaMs: ago(200), logMs: ago(200) });
}

async function scene(t, { lines, subs = [], status = "done" } = {}) {
  const fx = fixture(), d = deps(fx);
  d.terminal("T1", { pid: 4242, cwd: CWD });
  const sess = fx.session({ pid: 4242, sessionId: "sess-T1", cwd: CWD, startedAt: ago(3600) });
  writeMain(fx, sess, lines.flat());
  for (const id of subs) subagent(fx, sess, id);
  const w = await stage({ fx, deps: d, start: START });
  t.after(() => { w.close(); fx.remove(); });
  w.setPanes([{ ...pane({ pane: "p1", terminal: "T1", cwd: CWD }), status }]);
  w.setFocus("T1");
  current = w;
  const m = await mountSubagents(w);
  const settle = async () => { m.draw(); await w.idle(); m.draw(); };
  const tick = async (ms = 2000) => { w.clock.advance(ms); await w.pass(w.waiting.length, { advance: false }); m.draw(); };
  // Draws, and lets cycles go by, until `done` holds.
  const cycles = async (done, what, n = 20) => {
    for (let i = 0; i < n; i++) { await settle(); if (done()) return; await tick(); }
    assert.fail(`never drawn: ${what} (${drawn()})`);
  };
  const setStatus = (value) => { w.world.panes = w.world.panes.map((p) => ({ ...p, status: value })); };
  const keys = () => m.keys("ag-timeline");
  const rowText = (key) => m.texts(m.row("ag-timeline", key)).join("");
  const drawn = () => keys().map((k) => `${k} ${rowText(k)}`).join(" / ");
  // The activity lines drawn, as their texts.
  const lineTexts = () => keys().filter((k) => k.startsWith("a:")).map(rowText);
  const kinds = () => keys().map((k) => k.slice(0, 2));
  const press = async (key) => {
    assert.ok(keys().includes(key), `the item ${key} is drawn (${drawn()})`);
    m.press("ag-timeline", key);
    await settle();
  };
  const click = async (id) => { assert.ok(m.byId(id), `the element ${id} is drawn`); m.click(m.byId(id)); await settle(); };
  await cycles(() => m.list("ag-timeline") !== null && keys().length > 0, "the timeline");
  // The reads for the totals go on for some cycles.
  for (let i = 0; i < 3; i++) { await tick(); await settle(); }
  return { w, d, fx, sess, m, settle, tick, cycles, setStatus, keys, rowText, drawn, lineTexts, kinds, press, click };
}

const tipsOf = (v, node) => v.w.k.walk(node).flatMap((n) => n.calls.filter(([name]) => name === "tooltip").map(([, [x]]) => x));
const shapesOf = (v, node) => v.w.k.walk(node).filter((n) => n.kind === "svg").map((n) => String(n.arg).split("/").pop());

// ---- R230: what is folded ----

test("R230: a turn with 2 or more activity lines draws one summary item after its header, and no line", async (t) => {
  const v = await scene(t, { lines: [turn(1, 900), read("s1", "a.js", 890), bash("s2", "cmd one-b", 870), read("s4", "b.js", 860)] });
  assert.deepEqual(v.kinds(), ["t:", "s:"], v.drawn());
  assert.equal(v.keys()[1], "s:1");
  assert.ok(v.rowText("s:1").includes("3 steps"), v.rowText("s:1"));
});

test("R230: a turn with one line draws that line, with no summary item", async (t) => {
  const v = await scene(t, { lines: [turn(1, 900), bash("s3", "cmd alone", 890), bash("s5", "cmd alone", 880)] });
  assert.deepEqual(v.kinds(), ["t:", "a:"], v.drawn());
  assert.deepEqual(v.lineTexts().map((s) => s.includes("Ran cmd alone twice")), [true]);
});

test("R230: each turn folds by its own count of lines", async (t) => {
  const v = await scene(t, { lines: twoAndOne() });
  assert.deepEqual(v.keys().filter((k) => !k.startsWith("a:")), ["t:1", "s:1", "t:2"], v.drawn());
  assert.equal(v.lineTexts().length, 1, v.drawn());
  assert.ok(v.lineTexts()[0].includes("Ran cmd alone"), v.drawn());
});

// ---- R231: the summary item ----

test("R231: the summary has the counts and the time of the turn, a chevron and a tooltip that follow its state", async (t) => {
  const v = await scene(t, { lines: twoAndOne() });
  assert.ok(v.keys().includes("s:1"), v.drawn());
  const sum = () => v.m.row("ag-timeline", "s:1");
  assert.ok(v.rowText("s:1").includes("2 steps"), v.rowText("s:1"));
  assert.ok(v.rowText("s:1").includes("25 s"), `from the first step to the last result: ${v.rowText("s:1")}`);
  assert.deepEqual(shapesOf(v, sum()), ["chevron-right.svg"]);
  assert.deepEqual(tipsOf(v, sum()), ["Show the steps"]);
  await v.press("s:1");
  assert.deepEqual(shapesOf(v, sum()), ["chevron-down.svg"]);
  assert.deepEqual(tipsOf(v, sum()), ["Hide the steps"]);
});

test("R231 / R234: a summary with a failed step says how many and draws the failed shape", async (t) => {
  const v = await scene(t, { lines: [turn(1, 900), read("s1", "a.js", 890), bash("s2", "cmd broken", 880, { error: true })] });
  assert.ok(v.keys().includes("s:1"), v.drawn());
  assert.ok(v.rowText("s:1").includes("2 steps · 1 failed"), v.rowText("s:1"));
  assert.deepEqual(shapesOf(v, v.m.row("ag-timeline", "s:1")), ["close.svg"]);
});

// ---- R232: the press ----

test("R232: a press on the summary shows the lines in their place between the cards, a second press hides them; no write", async (t) => {
  const v = await scene(t, { lines: [turn(1, 900), read("s1", "a.js", 890), launch("p1", 880), bash("s2", "cmd after", 870)], subs: ["p1"] });
  assert.deepEqual(v.keys(), ["t:1", "s:1", "c:p1"], v.drawn());
  assert.ok(v.rowText("s:1").includes("1 subagent"), v.rowText("s:1"));
  await v.press("s:1");
  assert.deepEqual(v.kinds(), ["t:", "s:", "a:", "c:", "a:"], v.drawn());
  assert.ok(v.lineTexts()[0].includes("Read 1 file") && v.lineTexts()[1].includes("Ran cmd after"), v.drawn());
  assert.ok(v.w.k.walk(v.m.list("ag-timeline")).slice(1).every((n) => n.nodeId === null), "no row has an id");
  await v.press("s:1");
  assert.deepEqual(v.keys(), ["t:1", "s:1", "c:p1"], v.drawn());
  assert.deepEqual(v.w.sets, [], "nothing is stored");
  assert.equal(v.w.writes.length, 0);
});

test("R232: the shown state survives a poll, a header fold of the turn, and a detail with Back", async (t) => {
  const v = await scene(t, { lines: twoAndOne() });
  await v.press("s:1");
  assert.equal(v.lineTexts().length, 3, v.drawn());
  // A read is another group, so turn 2 now has 2 lines.
  v.fx.append(mainPath(v.sess), read("s9", "c.js", 700).join(""));
  await v.cycles(() => v.keys().includes("s:2"), "the new step folds turn 2");
  assert.equal(v.lineTexts().length, 2, `turn 1 still shown, turn 2 folded: ${v.drawn()}`);
  await v.press("t:1");
  assert.deepEqual(v.keys().filter((k) => !k.startsWith("t:")), ["s:2"], `a folded turn has no summary and no line: ${v.drawn()}`);
  await v.press("t:1");
  assert.equal(v.lineTexts().length, 2, `the lines of turn 1 are still shown: ${v.drawn()}`);
  await v.press(v.keys().find((k) => k.startsWith("a:")));
  assert.equal(v.m.list("ag-timeline"), null, "the detail");
  await v.click("sub-back");
  assert.equal(v.lineTexts().length, 2, `after Back: ${v.drawn()}`);
});

test("R232: a new session drops the shown state", async (t) => {
  const v = await scene(t, { lines: twoAndOne() });
  await v.press("s:1");
  assert.equal(v.lineTexts().length, 3, v.drawn());
  const next = v.fx.session({ pid: 4242, sessionId: "sess-T1-next", cwd: CWD, startedAt: ago(100) });
  writeMain(v.fx, next, [turn(1, 90), read("n1", "d.js", 80), bash("n2", "cmd next", 70)].flat());
  await v.cycles(() => v.keys().includes("s:1") && !v.keys().includes("t:2"), "the new session");
  assert.deepEqual(v.kinds(), ["t:", "s:"], v.drawn());
});

test("R232: a quiet poll after a press notifies nothing", async (t) => {
  const v = await scene(t, { lines: twoAndOne() });
  await v.press("s:1");
  await v.tick();
  await v.settle();
  const before = v.w.counts.cxNotify;
  for (let i = 0; i < 3; i++) await v.tick();
  assert.equal(v.w.counts.cxNotify, before);
  assert.equal(v.lineTexts().length, 3, v.drawn());
});

// ---- R235: the live line ----

test("R235: while the main agent works, the newest folded turn draws its last line, and it goes when the agent is idle", async (t) => {
  const v = await scene(t, {
    status: "working",
    lines: [turn(1, 900), read("s1", "a.js", 890), bash("s2", "cmd old", 880), turn(2, 800), read("s3", "b.js", 790), bash("s4", "cmd now", 780, { took: null })],
  });
  assert.deepEqual(v.keys().filter((k) => k !== "a:s4"), ["t:1", "s:1", "t:2", "s:2"], v.drawn());
  assert.equal(v.keys().at(-1), "a:s4", v.drawn());
  v.setStatus("idle");
  await v.cycles(() => v.lineTexts().length === 0, "no live line once idle");
  assert.deepEqual(v.keys(), ["t:1", "s:1", "t:2", "s:2"]);
});

test("R235: when the last part of the newest turn is a card, no line is added", async (t) => {
  const v = await scene(t, {
    status: "working", subs: ["p1"],
    lines: [turn(1, 900), read("s1", "a.js", 890), bash("s2", "cmd before", 880), launch("p1", 870)],
  });
  assert.deepEqual(v.keys(), ["t:1", "s:1", "c:p1"], v.drawn());
});

// ---- R237: the summary with no token bar ----

test("R237: the summary draws the tokens text with its tooltip and no bar element", async (t) => {
  const v = await scene(t, {
    lines: [turn(1, 900), reply({ at: ago(895), text: "invented words", usage: [1600, 0, 0, 0] }), read("s1", "a.js", 890)],
  });
  const text = v.w.k.walk(v.m.tree).find((n) => n.kids?.some((k) => k === "Main 1k · 1k tokens"));
  assert.ok(text, `the tokens text: ${v.m.texts().join(" | ")}`);
  assert.ok(tipsOf(v, text).length === 1 && tipsOf(v, text)[0] !== "", "its tooltip");
  assert.equal(v.w.k.walk(v.m.tree).filter((n) => n.calls.some(([name]) => name === "flex_grow")).length, 0, "no bar element");
});
