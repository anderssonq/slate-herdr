// Live-cx counts of the Agents module: when the main transcript is read, what a first read in progress shows, a quiet cycle, and the size of
// one draw. Criteria: AC-AG-6, 7, 9, 23. A read of the main transcript is a /bin/sh call whose file argument is `<session>.jsonl`.
// Each "it is never read" has a control in the same test that reads it, so the counter is known to see the reads.
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import { fixture, deps, stage, pane, mountMod, mountRail, mountSubagents, toolUse } from "./support/subagents-kit.js";
import { writeMain, mainPath, human, reply, result } from "./support/agents-kit.js";

const CWD = "/fakehome/work/app";
// Just after a minute begins: the timeline is built again in a new minute, and the quiet cycles of a test must stay in one.
const START = Math.floor(Date.now() / 60_000) * 60_000 + 2000;
const ago = (s) => START - s * 1000;

let current = null;
const test = (name, fn) => nodeTest(name, async (t) => {
  current = null;
  await fn(t);
  if (current) assert.deepEqual(current.errors.map((e) => String(e?.message ?? e)), [], "no error thrown inside a cx task or a handler");
});

// ---- the elements a draw builds; a list that draws as the app does, only when asked (`lazy`) ----

const probe = { built: 0, lazy: false, rows: null };
let instrumented = false;
function instrument(w) {
  if (instrumented) return;
  instrumented = true;
  const g = globalThis.__herdsidianStubs;
  for (const [runtime, name] of [["gpui-kit", "div"], ["gpui-kit", "svg"], ["gpui-base", "h_flex"], ["gpui-base", "v_flex"]]) {
    const real = g[runtime][name];
    g[runtime][name] = (...args) => { probe.built++; return real(...args); };
  }
  const list = g["gpui-base"].v_virtual_list;
  g["gpui-base"].v_virtual_list = (id, count, sizes, keyOf, rows) => {
    if (!probe.lazy || id !== "ag-timeline") return list(id, count, sizes, keyOf, rows);
    probe.rows = rows;
    const node = w.k.el("virtual", id);
    Object.assign(node, { keys: Array.from({ length: count }, (_, i) => keyOf(i)), count, sizes });
    return node;
  };
}

const simple = () => [
  human({ text: "ask[1] invented question", at: ago(630) }),
  reply({ at: ago(620), content: [toolUse("s1", "Read", { file_path: `${CWD}/a.js` })] }),
  result({ toolUseId: "s1", at: ago(619) }),
  reply({ at: ago(618), text: "Invented closing words" }),
];

async function scene(t, { lines = simple(), status = "done", active = "subagents", hidden = false, visible = true } = {}) {
  const fx = fixture(), d = deps(fx);
  d.terminal("T1", { pid: 4242, cwd: CWD });
  const sess = fx.session({ pid: 4242, sessionId: "sess-T1", cwd: CWD, startedAt: ago(3600) });
  writeMain(fx, sess, lines);
  fx.subagent(sess, "f1", { meta: { description: "Job[f1]", finished: true }, metaMs: ago(630), logMs: ago(630),
    lines: [reply({ at: ago(630), content: [toolUse("i1", "Grep", { pattern: "needle" })] })] });
  const w = await stage({ fx, deps: d, active, hidden, visible, start: START });
  instrument(w);
  t.after(() => { probe.lazy = false; w.close(); fx.remove(); });
  w.setPanes([{ ...pane({ pane: "p-T1", terminal: "T1", cwd: CWD }), status }]);
  w.setFocus("T1");
  current = w;
  const mainReads = () => d.calls.exec.filter((e) => e.command === "/bin/sh" && e.args?.[3] === mainPath(sess)).length;
  const lists = () => d.calls.exec.filter((e) => e.command === "/bin/sh" && e.args?.[5] === "sess-T1").length;
  const status_ = (value) => { w.world.panes = w.world.panes.map((p) => ({ ...p, status: value })); };
  const tick = async (ms = 5000) => { w.clock.advance(ms); await w.pass(w.waiting.length, { advance: false }); };
  return { w, d, fx, sess, mainReads, lists, tick, status: status_ };
}

async function open(w) {
  const m = await mountSubagents(w);
  m.draw();
  await w.idle();
  m.draw();
  return m;
}
const timeline = async (m) => assert.ok(await m.until(() => m.list("ag-timeline") !== null, 3000), "never drawn: the timeline (ag-timeline)");

// ---- AC-AG-6 ----

test("AC-AG-6: a hidden module or a window that is not visible reads no main transcript", async (t) => {
  for (const [name, opts, show] of [
    ["panel hidden", { hidden: true }, (w) => w.setLayout({ hidden: false, active: "subagents" })],
    ["another module shown", { active: "files" }, (w) => w.setLayout({ active: "subagents" })],
    ["window not visible", { visible: false }, (w) => w.setVisible(true)],
  ]) {
    const v = await scene(t, opts);
    const m = await open(v.w);
    for (let i = 0; i < 3; i++) await v.tick();
    m.draw();
    assert.equal(v.mainReads(), 0, name);
    show(v.w);
    await v.tick();
    await timeline(m);
    assert.ok(v.mainReads() > 0, `${name}: shown, it reads (control)`);
    const read = v.mainReads();
    if (name === "window not visible") v.w.setVisible(false);
    else v.w.setLayout({ active: "files" });
    v.fx.append(mainPath(v.sess), reply({ at: Date.now(), text: "Invented later words" }));
    for (let i = 0; i < 3; i++) await v.tick();
    assert.equal(v.mainReads(), read, `${name}: new bytes are left while it is not shown`);
    v.w.close();
  }
});

test("AC-AG-6: the rail and the pane header alone never read the main transcript", async (t) => {
  const v = await scene(t, { active: "files", status: "working" });
  // The header reads only a pane whose tab is on screen.
  v.w.world.spaces = [{ ...v.w.world.spaces[0], tabs: [{ id: "tab1", active: true }] }];
  const r = await mountRail(v.w);
  const p =await mountMod(v.w, "mods/sh-pane/main.js", { props: { pane: "p-T1", terminal: "T1" } });
  p.view.width = 900;
  for (const x of [r, p]) x.draw();
  for (let i = 0; i < 4; i++) {
    await v.tick();
    r.draw();
    p.draw();
  }
  assert.ok(v.lists() > 0, "they did read the list");
  assert.equal(v.mainReads(), 0);
  v.w.setLayout({ active: "subagents" });
  const m = await open(v.w);
  await timeline(m);
  assert.ok(v.mainReads() > 0, "the module reads it (control)");
});

// ---- AC-AG-7 ----

test("AC-AG-7: while the first main read is in progress the Subagents list is usable and the timeline says Reading the session…", async (t) => {
  const v = await scene(t);
  const held = v.d.hold("exec", ([, args]) => args?.[3] === mainPath(v.sess));
  const m = await open(v.w);
  assert.ok(await m.until(() => m.texts().includes("Reading the session…"), 3000), "never drawn: Reading the session…");
  assert.equal(held.hits.length, 1, "the main read is held");
  assert.ok(m.byId("ag-summary") && m.texts(m.byId("ag-summary")).join("").includes("app"), "the summary shows what is known");
  m.click(m.byId("ag-view-subagents"));
  m.draw();
  m.click(m.byId("finished"));
  m.draw();
  assert.equal(m.keys("sub-finished").length, 1, "the list");
  m.press("sub-finished", m.keys("sub-finished")[0]);
  m.draw();
  assert.ok(m.byId("sub-back") && m.texts().includes("Job[f1]"), "and its detail opens");
  m.click(m.byId("sub-back"));
  m.draw();
  m.click(m.byId("ag-view-timeline"));
  m.draw();
  assert.ok(m.texts().includes("Reading the session…"));
  held.release();
  await v.w.idle();
  await timeline(m);
  assert.ok(!m.texts().includes("Reading the session…"));
});

// ---- AC-AG-9 ----

test("AC-AG-9: a cycle with no new bytes, no state change and no change in a drawn time renders nothing", async (t) => {
  const v = await scene(t);
  const m = await open(v.w);
  await timeline(m);
  for (let i = 0; i < 3; i++) await v.tick(500);
  m.draw();
  const reads = v.mainReads(), lists = v.lists(), notified = v.w.counts.cxNotify;
  await v.tick(500);
  await v.tick(500);
  assert.ok(v.lists() > lists, "the cycles ran");
  assert.equal(v.mainReads(), reads, "no read of a transcript that did not grow");
  assert.equal(v.w.counts.cxNotify, notified, "no render was asked");
  v.status("working");
  await v.tick(500);
  assert.equal(v.w.counts.cxNotify, notified + 1, "a new state asks for one render (control)");
});

// ---- AC-AG-23 ----

test("AC-AG-23: 100 turns and 2000 activity lines, all open, are one list and a draw builds no row outside it", async (t) => {
  const lines = [];
  for (let n = 0; n < 100; n++) {
    lines.push(human({ text: `ask[${n + 1}] invented question`, at: ago(3000 - n * 20) }));
    for (let i = 0; i < 20; i++) {
      const id = `s${n}-${i}`;
      // Look and Run take turns, so every step is a line of its own.
      lines.push(reply({ at: ago(3000 - n * 20), content: [i % 2 ? toolUse(id, "Bash", { command: `cmd ${id}` }) : toolUse(id, "Read", { file_path: `${CWD}/${id}.js` })] }));
    }
  }
  const v = await scene(t, { lines });
  probe.lazy = true;
  const m = await open(v.w);
  await timeline(m);
  const turns = m.keys("ag-timeline").filter((k) => k.startsWith("t:"));
  assert.equal(turns.length, 100);
  for (const key of turns.slice(0, 97)) m.press("ag-timeline", key);
  await v.w.idle();
  m.draw();
  for (const key of m.keys("ag-timeline").filter((k) => k.startsWith("s:"))) m.press("ag-timeline", key);
  await v.w.idle();
  probe.built = 0;
  m.draw();
  const built = probe.built;
  const list = m.list("ag-timeline");
  assert.ok(list.count >= 2100, `every turn and line is an item: ${list.count}`);
  assert.equal(list.sizes.length, list.count, "one height for each item");
  assert.ok(built > 0, "the counter sees the elements (control)");
  assert.ok(built < 500, `the draw built ${built} elements outside the list`);
  const window = probe.rows({ start: list.count - 100, end: list.count }, v.w.cx);
  assert.equal(window.length, 100, "the rows of the range the app asks, and no more");
});
