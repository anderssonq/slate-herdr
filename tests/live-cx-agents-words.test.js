// Live-cx tests of the words of the Agents module, the rail and the pane header: the state of the main agent, the working count, the copy of
// its result, controls without color, and the name "Agents". Criteria: AC-AG-25, 26, 30, 32, 40 (the live part). Every text is invented.
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import { fixture, deps, stage, pane, mountMod, mountRail, mountSubagents, toolUse, textBlock, toolResult, SIX } from "./support/subagents-kit.js";
import { writeMain, mainPath, human, reply, result, agentCall, aiTitle } from "./support/agents-kit.js";

const CWD = "/fakehome/work/app";
const SECTIONS = "slate-herdr.sections.subagents";
// Just after a minute begins: the timeline is built again in a new minute, and the quiet cycles of a test must stay in one.
const START = Math.floor(Date.now() / 60_000) * 60_000 + 2000;
const ago = (s) => START - s * 1000;
const hundred = (n) => Array.from({ length: n }, (_, i) => `result line ${i + 1}`).join("\n");

let current = null;
const test = (name, fn) => nodeTest(name, async (t) => {
  current = null;
  await fn(t);
  if (current) assert.deepEqual(current.errors.map((e) => String(e?.message ?? e)), [], "no error thrown inside a cx task or a handler");
});

const simple = () => [
  aiTitle({ text: "Invented session title" }),
  human({ text: "ask[1] invented question", at: ago(900) }),
  reply({ at: ago(890), text: "earlier invented words" }),
  reply({ at: ago(880), content: [toolUse("s1", "Bash", { command: "npm test" })] }),
  result({ toolUseId: "s1", at: ago(879), error: true }),
  reply({ at: ago(870), content: [textBlock("first block of the last message"), textBlock(hundred(40))] }),
];

// state: working | finished | stopped | interrupted. `s`: seconds before START of its last activity.
function subagent(fx, sess, id, { state = "finished", s, lines = [] } = {}) {
  const at = ago(s ?? { working: 5, finished: 200, stopped: 200, interrupted: 3700 }[state]);
  const flags = { finished: { finished: true }, stopped: { stoppedByUser: true, finished: true } }[state] ?? {};
  return fx.subagent(sess, id, { meta: { description: `Job[${id}]`, ...flags }, lines, metaMs: at, logMs: at });
}

async function scene(t, { lines = simple(), subs = [], status = "done", active = "subagents", modules, wide = false, shared } = {}) {
  const fx = fixture(), d = deps(fx);
  d.terminal("T1", { pid: 4242, cwd: CWD });
  const sess = fx.session({ pid: 4242, sessionId: "sess-T1", cwd: CWD, startedAt: ago(3600) });
  writeMain(fx, sess, lines);
  for (const [id, opts] of subs) subagent(fx, sess, id, opts);
  const w = await stage({ fx, deps: d, active, modules, start: START });
  t.after(() => { w.close(); fx.remove(); });
  w.setPanes([{ ...pane({ pane: "p-T1", terminal: "T1", cwd: CWD }), status }]);
  w.setFocus("T1");
  if (shared) Object.assign(w.state.shared, shared);
  const setWide = (on) => { w.state.layout.children.find((c) => c.id === "work").hidden = on; };
  setWide(wide);
  current = w;
  const setStatus = (value) => { w.world.panes = w.world.panes.map((p) => ({ ...p, status: value })); };
  const tick = async (ms = 5000) => { w.clock.advance(ms); await w.pass(w.waiting.length, { advance: false }); };
  return { w, d, fx, sess, setStatus, setWide, tick };
}

async function open(w) {
  const m = await mountSubagents(w);
  m.draw();
  await w.idle();
  m.draw();
  return m;
}
const until = async (m, done, what) => assert.ok(await m.until(done, 3000), `never drawn: ${what}`);
const summary = (m) => until(m, () => m.byId("ag-summary") !== null, "the summary (ag-summary)");
const timeline = (m) => until(m, () => m.list("ag-timeline") !== null, "the timeline (ag-timeline)");
async function click(w, m, id) {
  assert.ok(m.byId(id), `the element ${id} is drawn`);
  m.click(m.byId(id));
  await w.idle();
  m.draw();
}

const tipOf = (node) => node?.calls.find(([name]) => name === "tooltip")?.[1][0];
const shapes = (w, node) => w.k.walk(node).filter((n) => n.kind === "svg").map((n) => String(n.arg).split("/").pop());
const markdownIn = (node) => (node && typeof node === "object" && "kids" in node
  ? [...(node.kind === "text-view" ? [node.arg.markdown] : []), ...node.kids.flatMap(markdownIn)] : []);
// The parts of the summary, whether they are one text with "·" or several.
const parts = (m) => m.texts(m.byId("ag-summary")).flatMap((s) => s.split("·")).map((s) => s.trim());

// ---- AC-AG-25 ----

const STATES = [
  ["working", "Working", ["working.svg", "turning.svg"]],
  ["blocked", "Needs you", ["blocked.svg"]],
  ["done", "Done", ["check.svg"]],
  ["idle", "Idle", ["idle.svg"]],
  [null, null, []],
];

test("AC-AG-25 (live): each pane status has its word and shape in the summary, and the word changes in the next draw", async (t) => {
  const v = await scene(t, { status: "done" });
  const m = await open(v.w);
  await summary(m);
  for (const [status, word, shape] of STATES) {
    v.setStatus(status);
    m.draw();
    const said = STATES.map(([, x]) => x).filter((x) => x && parts(m).includes(x));
    assert.deepEqual(said, word ? [word] : [], `status ${status}: ${parts(m).join(" | ")}`);
    if (word) assert.ok(shapes(v.w, m.byId("ag-summary")).some((s) => shape.includes(s)), `status ${status}: ${shape[0]}`);
  }
});

// R221: the head of the main detail never falls back to the words of a subagent state.
test("AC-AG-25 (live, R221): the head of the main agent's detail says the word of its state, never Interrupted", async (t) => {
  for (const [status, word] of STATES) {
    const v = await scene(t, { status });
    const m = await open(v.w);
    await summary(m);
    await click(v.w, m, "ag-summary");
    const detail = m.byId("sub-detail-@main");
    assert.ok(detail, `status ${status}: the detail of the main agent (sub-detail-@main)`);
    const head = m.texts(detail.kids[0]).flatMap((s) => s.split("·")).map((s) => s.trim());
    assert.deepEqual(STATES.map(([, x]) => x).filter((x) => x && head.includes(x)), word ? [word] : [], `status ${status}: ${head.join(" | ")}`);
    assert.ok(!head.some((s) => s.includes("Interrupted")), `status ${status}: ${head.join(" | ")}`);
    v.w.close();
  }
});

// ---- AC-AG-26 ----

test("AC-AG-26 (live): n subagents working equals the rail badge, and the main agent is never in it", async (t) => {
  const v = await scene(t, {
    status: "working",
    subs: [["w1", { state: "working" }], ["w2", { state: "working" }], ["q1", { state: "working", s: 12 * 60 }], ["f1", {}]],
  });
  const r = await mountRail(v.w);
  r.draw();
  const m = await open(v.w);
  await summary(m);
  const badge = () => r.texts(r.byId("rail-subagents"));
  await until(m, () => parts(m).includes("2 subagents working"), "2 subagents working");
  assert.ok(await r.until(() => JSON.stringify(badge()) === '["2"]', 3000), `the badge: ${JSON.stringify(badge())}`);
  subagent(v.fx, v.sess, "w2", {});
  await v.tick();
  await v.tick();
  await until(m, () => parts(m).includes("1 subagent working"), "1 subagent working");
  assert.ok(await r.until(() => JSON.stringify(badge()) === '["1"]', 3000));
  subagent(v.fx, v.sess, "w1", {});
  await v.tick();
  await v.tick();
  await until(m, () => !parts(m).some((s) => /subagents? working/.test(s)), "no count at 0");
  assert.ok(parts(m).includes("Working"), "the main agent still works");
  assert.ok(await r.until(() => JSON.stringify(badge()) === "[]", 3000), "and the badge is empty");
});

// ---- AC-AG-30 ----

test("AC-AG-30 (live): while the main agent works or waits there is no result and Copy result is dimmed with that reason", async (t) => {
  for (const status of ["working", "blocked"]) {
    const v = await scene(t, { status });
    const m = await open(v.w);
    await summary(m);
    await click(v.w, m, "ag-summary");
    await click(v.w, m, "sub-tab-result");
    assert.ok(m.texts().includes("No result yet"), status);
    assert.equal(m.byId("sub-result"), null);
    const button = m.byId("sub-copy");
    assert.ok(tipOf(button)?.includes("No result yet"), `${status}: ${tipOf(button)}`);
    assert.ok(button.calls.some(([name, [x]]) => name === "opacity" && x < 1), "dimmed");
    await click(v.w, m, "sub-copy");
    assert.deepEqual(v.w.clipboard, []);
    v.w.close();
  }
});

test("AC-AG-30 (live): else Result is the whole last text block and Copy result copies exactly that", async (t) => {
  const v = await scene(t, { status: "done" });
  const m = await open(v.w);
  await summary(m);
  await click(v.w, m, "ag-summary");
  await until(m, () => m.byId("sub-result") !== null, "the result of the main agent");
  const shown = markdownIn(m.byId("sub-result")).join("\n").split("\n").map((l) => l.trimEnd());
  assert.deepEqual(shown, hundred(40).split("\n"));
  await click(v.w, m, "sub-copy");
  assert.deepEqual(v.w.clipboard, [hundred(40)]);
});

test("AC-AG-30 (live): a main agent that left no text says so", async (t) => {
  const v = await scene(t, { lines: [human({ text: "ask[1]", at: ago(900) }), reply({ at: ago(890), content: [toolUse("s1", "Bash", { command: "ls" })] })] });
  const m = await open(v.w);
  await summary(m);
  await click(v.w, m, "ag-summary");
  await click(v.w, m, "sub-tab-result");
  assert.ok(m.texts().includes("No result: the agent left no text"));
});

// ---- AC-AG-32 ----

const fourStates = {
  lines: [...simple(), ...["w1", "f1", "s1", "i1"].map((id, i) => agentCall(`toolu_${id}`, { at: ago(800 - i), description: `Job[${id}]` }))],
  subs: [["w1", { state: "working" }], ["f1", { lines: [reply({ at: ago(799), content: [toolUse("i1", "Bash", { command: "x" })] }), toolResult({ toolUseId: "i1", at: ago(798), error: true })] }],
    ["s1", { state: "stopped" }], ["i1", { state: "interrupted" }]],
  status: "working",
};

test("AC-AG-32 (live): every control has words or a tooltip, every state is a shape and a word, and no status color is used", async (t) => {
  for (const wide of [false, true]) {
    const v = await scene(t, { ...fourStates, wide });
    const m = await open(v.w);
    await timeline(m);
    const inks = [];
    const check = (where) => {
      for (const node of v.w.k.walk(m.tree)) {
        inks.push(...node.calls.filter(([name]) => ["text_color", "bg", "border_color"].includes(name)).map(([, [x]]) => x).filter((x) => typeof x === "string"));
        if (!node.onClick && !node.calls.some(([name]) => name === "on_item_click" || name === "on_mouse_down")) continue;
        const words = v.w.k.texts(node).join("").trim();
        const tip = node.calls.some(([name, [x]]) => (name === "tooltip" || name === "accessibility_label") && typeof x === "string" && x.trim());
        assert.ok(words || tip, `${where}: a control with no label and no tooltip: ${node.nodeId ?? node.kind}`);
      }
    };
    check("timeline");
    for (const [id, word, shape] of [["w1", "Working", ["working.svg", "turning.svg"]], ["f1", "Finished", ["check.svg"]], ["s1", "Stopped", ["close.svg"]], ["i1", "Interrupted", ["blocked.svg"]]]) {
      const key = m.keys("ag-timeline").find((k) => m.texts(m.row("ag-timeline", k)).join("").includes(`Job[${id}]`));
      assert.ok(key, `the card of ${id}`);
      assert.ok(m.texts(m.row("ag-timeline", key)).join("").includes(`${word} · `), `${id}: the word ${word}`);
      assert.ok(shapes(v.w, m.row("ag-timeline", key)).some((s) => shape.includes(s)), `${id}: ${shape[0]}`);
    }
    await click(v.w, m, "ag-summary");
    for (const tab of ["sub-tab-result", "sub-tab-steps", "sub-tab-prompt"]) {
      await click(v.w, m, tab);
      check(tab);
    }
    if (!wide) await click(v.w, m, "sub-back");
    await click(v.w, m, "ag-view-subagents");
    check("subagents");
    assert.ok(inks.length > 0, "colors come from the theme");
    assert.ok(inks.every((x) => !/(^|[:_])(success|danger|error|warning|green|red|yellow|orange|blue|info|positive|negative|working|blocked|done|idle|unknown)($|_)/i.test(x)),
      `a status color is used: ${[...new Set(inks)].join(", ")}`);
    v.w.close();
  }
});

// ---- AC-AG-40 ----

test("AC-AG-40: the header says Agents, and its Full width icon is in the mod's own folder", async (t) => {
  const v = await scene(t);
  const m = await open(v.w);
  await until(m, () => m.texts().includes("Agents"), "the name Agents");
  assert.ok(!m.texts().includes("Subagents"), "the module is not named Subagents");
  assert.deepEqual(shapes(v.w, m.byId("full-width")), ["expand.svg"]);
  const paths = () => v.w.k.walk(m.byId("full-width")).filter((n) => n.kind === "svg").map((n) => n.arg);
  assert.deepEqual(paths(), ["mods/sh-subagents/expand.svg"]);
  v.setWide(true);
  m.draw();
  assert.deepEqual(paths(), ["mods/sh-subagents/restore.svg"]);
  assert.ok(m.byId("subagents"), "the id of the card does not change");
});

test("AC-AG-40: the rail button says Agents, with the same id, icon and stored order", async (t) => {
  const stored = ["subagents", "vault", "git", "changes", "search", "files"];
  const v = await scene(t, { active: "files", modules: SIX, shared: { "slate-herdr.rail-order": stored } });
  const r = await mountRail(v.w);
  r.draw();
  await v.w.idle();
  r.draw();
  const button = r.byId("rail-subagents");
  for (const want of ["tooltip", "accessibility_label"]) assert.deepEqual(button.calls.find(([n]) => n === want)?.[1], ["Agents"], want);
  assert.ok(v.w.k.walk(button).some((n) => n.kind === "svg" && n.arg === "mods/sh-rail/subagents.svg"));
  assert.deepEqual(v.w.k.walk(r.tree).map((n) => n.nodeId).filter((id) => /^rail-/.test(id ?? "") && id !== "rail-toggle").map((id) => id.slice(5)), stored);
});

test("AC-AG-40: the pane header button says Show Agents and still counts subagents", async (t) => {
  const v = await scene(t, { active: "files", status: "working", subs: [["w1", { state: "working" }]] });
  // The header reads only a pane whose tab is on screen.
  v.w.world.spaces = [{ ...v.w.world.spaces[0], tabs: [{ id: "tab1", active: true }] }];
  const p = await mountMod(v.w, "mods/sh-pane/main.js", { props: { pane: "p-T1", terminal: "T1" } });
  p.view.width = 900;
  p.draw();
  for (let i = 0; i < 2; i++) {
    await v.w.idle();
    await v.w.pass(v.w.waiting.length, { advance: false });
  }
  p.draw();
  assert.equal(tipOf(p.byId("ph-subagents-p-T1")), "1 subagent working. Show Agents");
});

test("AC-AG-40: a space on another machine says Agents reads this Mac only", async (t) => {
  const v = await scene(t);
  v.w.remoteSpace("s1");
  const m = await open(v.w);
  await until(m, () => m.texts().includes("Agents reads this Mac only"), "the words for another machine");
  assert.equal(m.byId("ag-summary"), null, "no summary in a words state");
  assert.equal(v.d.calls.exec.filter((e) => e.command === "/bin/sh" && e.args?.[3] === mainPath(v.sess)).length, 0);
});

test("AC-AG-40: the stored sections record still applies in the Subagents view", async (t) => {
  const record = { v: 1, sizes: { working: 180, finished: 260 }, collapsed: [], hidden: [], max: null, before: null, epoch: 3 };
  const v = await scene(t, { subs: [["f1", {}]], shared: { [SECTIONS]: record } });
  const m = await open(v.w);
  await summary(m);
  await click(v.w, m, "ag-view-subagents");
  await until(m, () => m.list("sub-finished") !== null, "Finished open, as stored");
  assert.ok(m.texts().includes("Finished · 1"));
  assert.deepEqual(v.w.sets, [], "nothing is rewritten");
});
