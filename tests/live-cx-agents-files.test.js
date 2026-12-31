// Live-cx tests of the files a turn changed in the Agents timeline (plan AG.14; rulings R238 to R241), through the mounted module
// mods/sh-subagents/main.js. The list ships without the jump to Changes: a press on a file does nothing. Every text and path is invented.
//
// CONTRACT these tests rely on (plan AG.14.2): the list "ag-timeline" draws one item of key f:<n> for a turn with a changed file, after its
// summary item s:<n>; a press on it (the list's on_item_click) shows or hides the items p:<n>:<i>, and p:<n>:more after the 20th. A key is
// read from the drawn list; only the kind prefix and the turn number are assumed.
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import { fixture, deps, stage, pane, mountSubagents, toolUse, toolResult } from "./support/subagents-kit.js";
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
const turn = (n, s, text = `ask[${n}] invented question`) => human({ text, at: ago(s) });
// One assistant step, and its result `took` ms later (`took` null: no result).
const step = (id, name, input, s, { error, output, took = 100 } = {}) => [
  reply({ at: ago(s), content: [toolUse(id, name, input)] }),
  ...(took === null ? [] : [result({ toolUseId: id, at: ago(s) + took, error, output })]),
];
// `file` is relative to the session folder, or absolute when it starts with "/".
const at = (file) => (file.startsWith("/") ? file : `${CWD}/${file}`);
const edit = (id, file, s, opts) => step(id, "Edit", { file_path: at(file), old_string: "invented old", new_string: "invented new" }, s, opts);
const write = (id, file, s, opts) => step(id, "Write", { file_path: at(file), content: "invented content" }, s, opts);
const read = (id, file, s, opts) => step(id, "Read", { file_path: at(file) }, s, opts);
const bash = (id, command, s, opts) => step(id, "Bash", { command }, s, opts);
const launch = (id, s) => agentCall(`toolu_${id}`, { at: ago(s), description: `Job[${id}]` });

// A finished subagent that edits one file.
function subagent(fx, sess, id, file) {
  const lines = [reply({ at: ago(300), content: [toolUse(`inner-${id}`, "Edit", { file_path: at(file) })] }),
    toolResult({ toolUseId: `inner-${id}`, at: ago(299) })];
  return fx.subagent(sess, id, { meta: { description: `Job[${id}]`, finished: true }, lines, metaMs: ago(200), logMs: ago(200) });
}

// Turn 1 changes two files (one of them twice) and has a second line, so it has a summary; turn 2 changes none.
const twoTurns = () => [
  turn(1, 900), edit("e1", "src/alpha.js", 890), write("w1", "docs/beta.md", 880), edit("e2", "src/alpha.js", 870), bash("b0", "cmd check", 860),
  turn(2, 800), read("r1", "src/gamma.js", 790),
];

async function scene(t, { lines, subs = [], status = "done" } = {}) {
  const fx = fixture(), d = deps(fx);
  d.terminal("T1", { pid: 4242, cwd: CWD });
  const sess = fx.session({ pid: 4242, sessionId: "sess-T1", cwd: CWD, startedAt: ago(3600) });
  writeMain(fx, sess, lines.flat());
  for (const [id, file] of subs) subagent(fx, sess, id, file);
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
  const keys = () => m.keys("ag-timeline");
  const rowText = (key) => m.texts(m.row("ag-timeline", key)).join("");
  const drawn = () => keys().map((k) => `${k} ${rowText(k)}`).join(" / ");
  const fileKeys = () => keys().filter((k) => k.startsWith("p:"));
  const fileTexts = () => fileKeys().map(rowText);
  const press = async (key) => {
    assert.ok(keys().includes(key), `the item ${key} is drawn (${drawn()})`);
    m.press("ag-timeline", key);
    await settle();
  };
  const click = async (id) => { assert.ok(m.byId(id), `the element ${id} is drawn`); m.click(m.byId(id)); await settle(); };
  await cycles(() => m.list("ag-timeline") !== null && keys().length > 0, "the timeline");
  // The reads for the totals go on for some cycles.
  for (let i = 0; i < 3; i++) { await tick(); await settle(); }
  return { w, d, fx, sess, m, settle, tick, cycles, keys, rowText, drawn, fileKeys, fileTexts, press, click };
}

const tipsOf = (v, node) => v.w.k.walk(node).flatMap((n) => n.calls.filter(([name]) => name === "tooltip").map(([, [x]]) => x));
// Everything a person can read in the module: texts and tooltips.
const readable = (v) => [...v.m.texts(), ...tipsOf(v, v.m.tree)].join("\n");
const rowReadable = (v, key) => [v.rowText(key), ...tipsOf(v, v.m.row("ag-timeline", key))].join("\n");
// What the module did to the world outside its view.
const effects = (v) => ({
  sets: v.w.sets.length, writes: v.w.writes.length, runs: v.w.runs.length, clipboard: v.w.clipboard.length, toasts: v.w.toasts.length,
  opened: v.d.calls.open.length, refused: v.d.refused.length,
});
const NO_EFFECT = { sets: 0, writes: 0, runs: 0, clipboard: 0, toasts: 0, opened: 0, refused: 0 };

// ---- R238 / R239: the item ----

test("R239: a turn with Edit and Write steps draws one files item after its summary, with each path counted once; a turn with none draws no item", async (t) => {
  const v = await scene(t, { lines: twoTurns() });
  assert.deepEqual(v.keys().filter((k) => k.startsWith("f:")), ["f:1"], v.drawn());
  assert.equal(v.keys()[v.keys().indexOf("f:1") - 1], "s:1", v.drawn());
  assert.ok(v.rowText("f:1").includes("2 files changed"), v.rowText("f:1"));
  assert.deepEqual(v.fileKeys(), [], `closed at first: ${v.drawn()}`);
});

test("R238: a failed or a pending Edit and a Read change no file; a subagent of the turn adds its file", async (t) => {
  const v = await scene(t, {
    lines: [turn(1, 900), edit("e1", "src/alpha.js", 890), edit("e2", "src/broken.js", 880, { error: true }),
      edit("e3", "src/pending.js", 870, { took: null }), read("r1", "src/only-read.js", 860), launch("p1", 850)],
    subs: [["p1", "src/from-sub.js"]],
  });
  await v.cycles(() => v.keys().includes("f:1") && v.rowText("f:1").includes("2 files changed"), "the files of the turn and of its subagent");
  await v.press("f:1");
  const texts = v.fileTexts();
  assert.equal(texts.length, 2, v.drawn());
  assert.ok(texts[0].includes("src/alpha.js") && texts[1].includes("src/from-sub.js"), `the main agent first: ${v.drawn()}`);
});

test("R239: one changed file says 1 file changed", async (t) => {
  const v = await scene(t, { lines: [turn(1, 900), edit("e1", "src/alpha.js", 890)] });
  assert.ok(v.keys().includes("f:1"), v.drawn());
  assert.ok(v.rowText("f:1").includes("1 file changed"), v.rowText("f:1"));
});

// ---- R239 / R240: the press and the texts ----

test("R239 / R240: a press shows the files in first-edit order, relative inside the project and short outside; a second press hides them", async (t) => {
  const v = await scene(t, {
    lines: [turn(1, 900), edit("e1", "src/alpha.js", 890), write("w1", "/fakehome/elsewhere/lib/deep/omega.js", 880)],
  });
  const closed = v.keys();
  await v.press("f:1");
  const files = v.fileKeys();
  assert.equal(files.length, 2, v.drawn());
  assert.ok(files.every((k) => /^p:1:\d+$/.test(k)), files.join(" "));
  const first = v.keys().indexOf("f:1") + 1;
  assert.deepEqual(v.keys().slice(first, first + 2), files, `right after the files item: ${v.drawn()}`);
  const [inside, outside] = files;
  assert.ok(v.rowText(inside).includes("src/alpha.js") && !rowReadable(v, inside).includes("/fakehome"), rowReadable(v, inside));
  assert.ok(!tipsOf(v, v.m.row("ag-timeline", inside)).includes("Outside this project"), "inside");
  assert.ok(v.rowText(outside).includes("…/deep/omega.js") && !rowReadable(v, outside).includes("elsewhere"), rowReadable(v, outside));
  assert.ok(tipsOf(v, v.m.row("ag-timeline", outside)).includes("Outside this project"), rowReadable(v, outside));
  assert.ok(v.w.k.walk(v.m.list("ag-timeline")).slice(1).every((n) => n.nodeId === null), "no row has an id");
  await v.press("f:1");
  assert.deepEqual(v.keys(), closed, v.drawn());
});

test("R239: 20 files at most, then one item that says how many more, with no press", async (t) => {
  const edits = Array.from({ length: 27 }, (_, i) => edit(`e${i}`, `src/file-${String(i).padStart(2, "0")}.js`, 890 - i));
  const v = await scene(t, { lines: [turn(1, 900), ...edits] });
  assert.ok(v.keys().includes("f:1"), v.drawn());
  assert.ok(v.rowText("f:1").includes("27 files changed"), v.rowText("f:1"));
  await v.press("f:1");
  assert.equal(v.fileKeys().length, 21, v.drawn());
  assert.equal(v.fileKeys().at(-1), "p:1:more", v.drawn());
  assert.ok(v.rowText("p:1:more").includes("and 7 more files"), v.rowText("p:1:more"));
  const before = v.drawn();
  await v.press("p:1:more");
  assert.equal(v.drawn(), before);
});

// ---- R239: the state ----

test("R239: the shown files survive a poll, and a new session drops them", async (t) => {
  const v = await scene(t, { lines: twoTurns() });
  await v.press("f:1");
  assert.equal(v.fileKeys().length, 2, v.drawn());
  v.fx.append(mainPath(v.sess), edit("e9", "src/delta.js", 700).join(""));
  await v.cycles(() => v.keys().includes("f:2"), "the new step changes a file in turn 2");
  assert.equal(v.fileKeys().length, 2, `turn 1 still shown, turn 2 closed: ${v.drawn()}`);
  const next = v.fx.session({ pid: 4242, sessionId: "sess-T1-next", cwd: CWD, startedAt: ago(100) });
  writeMain(v.fx, next, [turn(1, 90), edit("n1", "src/next.js", 80)].flat());
  await v.cycles(() => v.keys().includes("f:1") && !v.keys().includes("t:2"), "the new session");
  assert.deepEqual(v.fileKeys(), [], v.drawn());
});

test("R239: a folded turn draws no files item and no file, and unfolding it gives them back", async (t) => {
  const v = await scene(t, { lines: twoTurns() });
  await v.press("f:1");
  await v.press("t:1");
  assert.deepEqual(v.keys().filter((k) => k.startsWith("f:") || k.startsWith("p:")), [], v.drawn());
  await v.press("t:1");
  assert.ok(v.keys().includes("f:1"), v.drawn());
  assert.equal(v.fileKeys().length, 2, v.drawn());
});

test("R239: under Only failed there is no files item and no file", async (t) => {
  const v = await scene(t, {
    lines: [turn(1, 900), edit("e1", "src/alpha.js", 890), bash("b1", "cmd broken", 880, { error: true })],
  });
  await v.press("f:1");
  assert.equal(v.fileKeys().length, 1, v.drawn());
  await v.click("ag-failed");
  assert.deepEqual(v.keys().filter((k) => k.startsWith("f:") || k.startsWith("p:")), [], v.drawn());
  await v.click("ag-failed");
  assert.equal(v.fileKeys().length, 1, v.drawn());
});

// ---- no jump, no write ----

test("R239: a press on a file changes nothing and writes nothing", async (t) => {
  const v = await scene(t, { lines: [turn(1, 900), edit("e1", "src/alpha.js", 890), edit("e2", "/fakehome/elsewhere/x/omega.js", 880)] });
  await v.press("f:1");
  assert.equal(v.fileKeys().length, 2, v.drawn());
  const tree = v.fx.tree();
  const before = v.drawn();
  const notified = v.w.counts.cxNotify;
  for (const key of v.fileKeys()) {
    await v.press(key);
    assert.ok(v.m.list("ag-timeline"), "the timeline stays");
    assert.equal(v.m.byId("sub-back"), null, "no detail");
    assert.equal(v.drawn(), before);
  }
  assert.equal(v.w.counts.cxNotify, notified, "nothing changed");
  assert.deepEqual(effects(v), NO_EFFECT);
  assert.deepEqual(v.fx.tree(), tree, "no file written");
});

test("R239: a draw and a poll write nothing, and a quiet poll notifies nothing", async (t) => {
  const v = await scene(t, { lines: twoTurns() });
  await v.press("f:1");
  await v.tick();
  await v.settle();
  const tree = v.fx.tree();
  const notified = v.w.counts.cxNotify;
  for (let i = 0; i < 3; i++) { await v.tick(); await v.settle(); }
  assert.equal(v.w.counts.cxNotify, notified);
  assert.equal(v.fileKeys().length, 2, v.drawn());
  assert.deepEqual(effects(v), NO_EFFECT);
  assert.deepEqual(v.fx.tree(), tree, "no file written");
});

// ---- R241: where a path may come from ----

test("R241: a path in a tool output, a Bash text, a prompt or a file content is in no files row", async (t) => {
  const v = await scene(t, {
    lines: [
      turn(1, 900, `edit ${CWD}/MARK-AG-FILEPROMPT.js`),
      step("e1", "Edit", { file_path: at("src/alpha.js"), old_string: "invented", new_string: `${CWD}/MARK-AG-FILENEW.js` }, 890,
        { output: `updated ${CWD}/MARK-AG-FILEOUT.js` }),
      bash("b1", `touch ${CWD}/MARK-AG-FILEBASH.js`, 880, { output: `${CWD}/MARK-AG-FILEOUT2.js` }),
    ],
  });
  assert.ok(v.keys().includes("f:1"), v.drawn());
  assert.ok(v.rowText("f:1").includes("1 file changed"), v.rowText("f:1"));
  await v.press("s:1");
  await v.press("f:1");
  assert.equal(v.fileKeys().length, 1, v.drawn());
  for (const key of ["f:1", ...v.fileKeys()]) assert.ok(!rowReadable(v, key).includes("MARK-AG-FILE"), rowReadable(v, key));
  for (const marker of ["MARK-AG-FILEOUT", "MARK-AG-FILENEW"]) assert.ok(!readable(v).includes(marker), `${marker} is nowhere`);
  assert.deepEqual(effects(v), NO_EFFECT);
});
