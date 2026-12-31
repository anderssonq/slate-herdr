// Live-cx tests of the Agents module (mods/sh-subagents/main.js): the timeline, its presses, the two views, the detail of the main agent and
// the Prompt tab. Criteria: AC-AG-13, 16, 19, 22, 27, 28, 29, 31, 38, 39 (the live part). Every text is invented.
//
// CONTRACT these tests rely on (plan AG.2, R197):
//   lists     v_virtual_list "ag-timeline" (keys t:<n>, a:<step id>, c:<id>, n:<id>, m:<n>; press by on_item_click), "sub-working",
//             "sub-finished", "sub-steps". A key is read from the drawn list by the text of its row; only the kind prefix is assumed.
//   ids       ag-summary, ag-view-timeline, ag-view-subagents, ag-failed, sub-back, sub-tab-result, sub-tab-steps, sub-tab-prompt,
//             sub-prompt, sub-step-text, sub-failed, full-width, and the section headers "working" and "finished".
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import { fixture, deps, stage, pane, mountSubagents, toolUse, textBlock, toolResult } from "./support/subagents-kit.js";
import { writeMain, mainPath, human, reply, agentCall, result, aiTitle } from "./support/agents-kit.js";

const CWD = "/fakehome/work/app";
const SECTIONS = "slate-herdr.sections.subagents";
// Just after a minute begins: the timeline is built again in a new minute, and the quiet cycles of a test must stay in one.
const START = Math.floor(Date.now() / 60_000) * 60_000 + 2000;

let current = null;
const test = (name, fn) => nodeTest(name, async (t) => {
  current = null;
  await fn(t);
  if (current) assert.deepEqual(current.errors.map((e) => String(e?.message ?? e)), [], "no error thrown inside a cx task or a handler");
});

// ---- the scroll handles: every new() is its own object that records each call made on it ----

const handles = [];
let instrumented = false;
function instrument() {
  if (instrumented) return;
  instrumented = true;
  globalThis.__herdsidianStubs["gpui-base"].VirtualListScrollHandle = {
    new: () => {
      const log = [];
      const handle = new Proxy({}, { get: (_t, key) => (key === "log" ? log : key === "then" || typeof key === "symbol" ? undefined
        : (...args) => { log.push([key, args]); return globalThis.__herdsidianAnything(); }) });
      handles.push(handle);
      return handle;
    },
  };
}

// ---- the world of a test ----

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
const launch = (id, s, extra = {}) => agentCall(`toolu_${id}`, { at: ago(s), description: `Job[${id}]`, ...extra });

// state: working | finished | stopped | interrupted. `s`: seconds before START of its last activity.
function subagent(fx, sess, id, { state = "finished", s, lines = [], parent, depth } = {}) {
  const at = ago(s ?? { working: 5, finished: 200, stopped: 200, interrupted: 3700 }[state]);
  const flags = { finished: { finished: true }, stopped: { stoppedByUser: true, finished: true } }[state] ?? {};
  const meta = { description: `Job[${id}]`, ...flags, ...(parent ? { parentAgentId: parent, spawnDepth: depth ?? 2 } : {}) };
  return fx.subagent(sess, id, { meta, lines, metaMs: at, logMs: at });
}

async function scene(t, { lines, subs = [], status = "done", wide = false } = {}) {
  const fx = fixture(), d = deps(fx);
  d.terminal("T1", { pid: 4242, cwd: CWD });
  const sess = fx.session({ pid: 4242, sessionId: "sess-T1", cwd: CWD, startedAt: ago(3600) });
  writeMain(fx, sess, lines.flat());
  for (const [id, opts] of subs) subagent(fx, sess, id, opts);
  const w = await stage({ fx, deps: d, start: START });
  instrument();
  t.after(() => { w.close(); fx.remove(); });
  w.setPanes([{ ...pane({ pane: "p1", terminal: "T1", cwd: CWD }), status }]);
  w.setFocus("T1");
  const setWide = (on) => { w.state.layout.children.find((c) => c.id === "work").hidden = on; };
  setWide(wide);
  current = w;
  const m = await mountSubagents(w);
  const settle = async () => { m.draw(); await w.idle(); m.draw(); };
  const tick = async (ms = 2000) => { w.clock.advance(ms); await w.pass(w.waiting.length, { advance: false }); m.draw(); };
  // Draws, and lets cycles go by, until `done` holds.
  const cycles = async (done, what, n = 20) => {
    for (let i = 0; i < n; i++) { await settle(); if (done()) return; await tick(); }
    assert.fail(`never drawn: ${what}`);
  };
  await settle();
  const click = async (id) => { assert.ok(m.byId(id), `the element ${id} is drawn`); m.click(m.byId(id)); await settle(); };
  const press = async (list, key) => { m.press(list, key); await settle(); };
  const texts = (node) => m.texts(node).join("");
  const rowText = (list, key) => texts(m.row(list, key));
  const rows = () => m.keys("ag-timeline").map((key) => ({ key, text: rowText("ag-timeline", key) }));
  const showing = (needle, list = "ag-timeline") => m.keys(list).filter((key) => rowText(list, key).includes(needle));
  const keyOf = (needle, list = "ag-timeline") => {
    const [key] = showing(needle, list);
    assert.ok(key !== undefined, `a row of ${list} shows "${needle}" (${m.keys(list).map((k) => rowText(list, k)).join(" / ")})`);
    return key;
  };
  const has = (needle) => showing(needle).length > 0;
  const timeline = () => cycles(() => m.list("ag-timeline") !== null, "the timeline (ag-timeline)");
  return { w, d, fx, sess, m, settle, tick, cycles, click, press, texts, rowText, rows, showing, keyOf, has, setWide, timeline };
}

const tipOf = (node) => node?.calls.find(([name]) => name === "tooltip")?.[1][0];
const markdownIn = (node) => (node && typeof node === "object" && "kids" in node
  ? [...(node.kind === "text-view" ? [node.arg.markdown] : []), ...node.kids.flatMap(markdownIn)] : []);
// Every string of a subtree in drawing order, Markdown included.
const flat = (node) => (typeof node === "string" ? [node] : !node || typeof node !== "object" || !("kids" in node) ? []
  : [...(node.kind === "text-view" ? [node.arg.markdown] : []), ...node.kids.flatMap(flat)]);
// All that a person can read: texts, Markdown and tooltips.
const readable = (v) => [...flat(v.m.tree), ...v.w.k.walk(v.m.tree).map(tipOf).filter(Boolean)].join("\n");
const trackOf = (list) => list.calls.find(([name]) => name === "track_scroll")?.[1][0];

// ---- AC-AG-13: folding ----

const fiveTurns = (first = []) => [
  turn(1, 900), read("t1r", "one.js", 890), first,
  turn(2, 800), bash("t2a", "cmd two-a", 790), bash("t2b", "cmd two-b", 780, { error: true }),
  turn(3, 700), bash("t3", "cmd three", 690),
  turn(4, 600), bash("t4", "cmd four", 590),
  turn(5, 500), bash("t5", "cmd five", 490),
];

test("AC-AG-13 (live): of 5 turns the newest 3 are open and the older are folded with their counts", async (t) => {
  const v = await scene(t, { lines: fiveTurns() });
  await v.timeline();
  for (const n of [1, 2, 3, 4, 5]) assert.ok(v.has(`TURN ${n} · `), `header of turn ${n}`);
  for (const command of ["three", "four", "five"]) assert.ok(v.has(`Ran cmd ${command}`), `turn with cmd ${command} is open`);
  assert.ok(!v.has("Read 1 file") && !v.has("Ran 2 commands"), "turns 1 and 2 draw no line");
  assert.ok(v.rowText("ag-timeline", v.keyOf("TURN 1 · ")).includes("1 step"));
  assert.ok(v.rowText("ag-timeline", v.keyOf("TURN 2 · ")).includes("2 steps · 1 failed"));
});

test("AC-AG-13 (live): a press changes one turn, and the next cycles keep the choice", async (t) => {
  const v = await scene(t, { lines: fiveTurns() });
  await v.timeline();
  await v.press("ag-timeline", v.keyOf("TURN 2 · "));
  assert.ok(v.has("Ran 2 commands"), "turn 2 is open");
  assert.ok(!v.has("Read 1 file"), "turn 1 stays folded");
  v.fx.append(mainPath(v.sess), bash("t5b", "cmd appended", 480).join(""));
  await v.tick();
  // Turn 5 now has two commands too; only the line of turn 2 has a failed one.
  await v.cycles(() => v.showing("Ran 2 commands").length === 2, "the new step, with turn 2 still open");
  assert.ok(v.has("Ran 2 commands · 1 failed"), "turn 2 is still open");
  await v.press("ag-timeline", v.keyOf("TURN 2 · "));
  assert.ok(!v.has("Ran 2 commands · 1 failed"), "turn 2 is folded again");
});

test("AC-AG-13 (live): a Working subagent opens its turn", async (t) => {
  const v = await scene(t, { lines: fiveTurns([launch("w1", 880)]), status: "working", subs: [["w1", { state: "working" }]] });
  await v.timeline();
  assert.ok(v.has("Job[w1]") && v.has("Read 1 file"), "turn 1 is open");
  assert.ok(!v.has("Ran 2 commands"), "turn 2 stays folded");
});

// ---- AC-AG-16: a press on an activity line ----

test("AC-AG-16: a press on an activity line opens the main agent on Steps, with its first step in view and selected", async (t) => {
  const lines = [turn(1, 900),
    read("s1", "a.js", 890), read("s2", "b.js", 880), bash("s3", "cmd alone", 870), read("s4", "c.js", 860), bash("s5", "cmd five", 850), bash("s6", "cmd six", 840)];
  const v = await scene(t, { lines });
  await v.timeline();
  await v.press("ag-timeline", "s:1");
  assert.ok(v.w.k.walk(v.m.list("ag-timeline")).slice(1).every((n) => n.nodeId === null), "no row has an id");
  for (const [line, id, text] of [["Ran cmd alone", "s3", "Bash: cmd alone"], ["Read 2 files", "s1", `Read: ${CWD}/a.js`], ["Ran 2 commands", "s5", "Bash: cmd five"]]) {
    const key = v.keyOf(line);
    assert.ok(key.startsWith("a:"), `an activity line: ${key}`);
    for (const h of handles) h.log.length = 0;
    await v.press("ag-timeline", key);
    const steps = v.m.list("sub-steps");
    assert.ok(steps, `${line}: the Steps tab of the main agent`);
    assert.equal(steps.keys.length, 6, "all its steps");
    assert.deepEqual(v.m.texts(v.m.byId("sub-step-text")), [text], `${line}: its first step is selected`);
    const at = steps.keys.indexOf(id);
    assert.ok(handles.some((h) => h.log.some(([name, args]) => name === "scroll_to_item" && args[0] === at)), `${line}: scrolled to item ${at}`);
    await v.click("sub-back");
  }
});

// ---- AC-AG-19: nested subagents ----

test("AC-AG-19 (live): a nested subagent is drawn once inside its parent's card, and a press on it opens its own detail", async (t) => {
  const v = await scene(t, {
    lines: [turn(1, 900), launch("p1", 890), read("s1", "a.js", 880)],
    subs: [["p1", {}], ["c1", { parent: "p1" }], ["g1", { parent: "c1", depth: 3 }]],
  });
  await v.timeline();
  for (const id of ["p1", "c1", "g1"]) assert.equal(v.showing(`Job[${id}]`).length, 1, `${id} is drawn once`);
  const keys = v.m.keys("ag-timeline");
  const parent = keys.indexOf(v.keyOf("Job[p1]"));
  const [child, grandchild] = [v.keyOf("Job[c1]"), v.keyOf("Job[g1]")];
  assert.ok(keys[parent].startsWith("c:"), "the parent is a card");
  assert.ok(child.startsWith("n:") && grandchild.startsWith("n:"), "the others are nested items");
  assert.deepEqual(keys.slice(parent + 1, parent + 3).sort(), [child, grandchild].sort(), "they follow the card of the parent");
  await v.press("ag-timeline", child);
  assert.ok(v.m.byId("sub-back"), "a detail");
  assert.ok(v.texts().includes("Job[c1]") && !v.texts().includes("Job[p1]"), "the detail of the child");
});

test("AC-AG-19 (live): a missing parent or a cycle never hides a subagent", async (t) => {
  const v = await scene(t, {
    lines: [turn(1, 900), read("s1", "a.js", 880)],
    subs: [["a1", { parent: "a2" }], ["a2", { parent: "a1" }], ["o1", { parent: "ghost" }], ["a3", { parent: "a3" }]],
  });
  await v.timeline();
  for (const id of ["a1", "a2", "o1", "a3"]) assert.equal(v.showing(`Job[${id}]`).length, 1, `${id} is drawn once`);
  assert.ok(v.rowText("ag-timeline", v.keyOf("Job[o1]")).includes("from another subagent"));
});

// ---- AC-AG-22: many cards ----

test("AC-AG-22 (live): 60 subagents in one turn show 20 cards with both Working ones, and Show 40 more subagents draws the rest", async (t) => {
  const ids = Array.from({ length: 58 }, (_, i) => `f${String(i).padStart(2, "0")}`);
  const working = ["w0", "w1"];
  const v = await scene(t, {
    status: "working",
    lines: [turn(1, 900), ...[...working, ...ids].map((id, i) => launch(id, 800 - i))],
    // The two Working ones are older than every finished one, so "the newest" alone would leave them out.
    subs: [...working.map((id) => [id, { state: "working", s: 300 }]), ...ids.map((id, i) => [id, { s: 200 - i }])],
  });
  await v.timeline();
  const cards = () => v.m.keys("ag-timeline").filter((k) => k.startsWith("c:"));
  assert.equal(cards().length, 20);
  for (const id of working) assert.ok(v.has(`Job[${id}]`), `${id} is shown`);
  assert.ok(v.has("Job[f57]") && !v.has("Job[f00]"), "the newest, not the oldest");
  const more = v.keyOf("Show 40 more subagents");
  assert.ok(more.startsWith("m:"), more);
  await v.press("ag-timeline", more);
  assert.equal(cards().length, 60);
  assert.ok(!v.has("Show 40 more subagents"));
});

// ---- AC-AG-27 and 28: the two views ----

test("AC-AG-27: Subagents shows Working and Finished as today, Timeline returns, the view stays in memory and nothing new is stored", async (t) => {
  const v = await scene(t, {
    status: "working", lines: [turn(1, 900), launch("w1", 890), launch("f1", 880)],
    subs: [["w1", { state: "working" }], ["f1", {}], ["c1", { parent: "f1" }]],
  });
  await v.timeline();
  assert.deepEqual(v.m.texts(v.m.byId("ag-view-timeline")), ["Timeline"]);
  assert.deepEqual(v.m.texts(v.m.byId("ag-view-subagents")), ["Subagents · 3"], "all of them, the nested one too");
  await v.click("ag-view-subagents");
  assert.equal(v.m.list("ag-timeline"), null);
  assert.equal(v.m.keys("sub-working").length, 1);
  assert.ok(v.texts().includes("Working · 1") && v.texts().includes("Finished · 2"));
  assert.equal(v.m.list("sub-finished"), null, "Finished starts collapsed");
  assert.deepEqual(v.w.sets, [], "choosing a view stores nothing");
  await v.click("finished");
  assert.equal(v.m.keys("sub-finished").length, 2);
  v.m.click(v.m.byId("working"), { click_count: 2 });
  await v.settle();
  assert.equal(v.w.sets.at(-1)[1].max, "working", "maximize as today");
  const group = v.w.k.walk(v.m.tree).find((n) => n.kind === "v_resizable");
  assert.ok(group, "the sections are resizable");
  assert.ok(v.w.sets.every(([key]) => key === SECTIONS), "only the sections record");
  const writes = v.w.sets.length;
  await v.tick();
  await v.tick();
  assert.ok(v.m.list("sub-working") && !v.m.list("ag-timeline"), "the chosen view stays over cycles");
  await v.click("ag-view-timeline");
  assert.ok(v.m.list("ag-timeline") && !v.m.list("sub-working"));
  await v.click("ag-view-subagents");
  assert.ok(v.m.list("sub-working"));
  assert.equal(v.w.sets.length, writes, "no write for a view");
  assert.equal(v.w.writes.length, 0);
});

test("AC-AG-28: with 0 subagents the timeline, the summary and the main detail work, and Subagents · 0 says there is none", async (t) => {
  const v = await scene(t, { lines: [aiTitle({ text: "Invented plain session" }), turn(1, 900), read("s1", "a.js", 890), reply({ at: ago(880), text: "Invented closing words" })] });
  await v.timeline();
  assert.ok(v.has("TURN 1 · ") && v.has("Read 1 file"));
  assert.ok(v.m.texts(v.m.byId("ag-summary")).join("").includes("Invented plain session"));
  assert.deepEqual(v.m.texts(v.m.byId("ag-view-subagents")), ["Subagents · 0"]);
  await v.click("ag-summary");
  assert.ok(markdownIn(v.m.byId("sub-result")).join("").includes("Invented closing words"));
  await v.click("sub-tab-steps");
  assert.equal(v.m.keys("sub-steps").length, 1);
  await v.click("sub-back");
  await v.click("ag-view-subagents");
  assert.ok(v.m.texts().includes("No subagents in this session yet"));
  assert.equal(v.m.list("sub-working"), null);
});

// ---- AC-AG-29: the steps of the main agent ----

test("AC-AG-29: the main detail lists all its steps newest first; Only failed filters them; an Agent step opens its subagent", async (t) => {
  const v = await scene(t, {
    lines: [turn(1, 900), read("s1", "src/a.js", 890, { took: 400 }), bash("s2", "npm test", 880, { error: true, took: 71_000 }),
      launch("f1", 700), result({ toolUseId: "toolu_f1", at: ago(699) })],
    subs: [["f1", { lines: [reply({ at: ago(699), content: [toolUse("inner", "Grep", { pattern: "needle" })] })] }]],
  });
  await v.timeline();
  await v.click("ag-summary");
  await v.click("sub-tab-steps");
  const steps = () => v.m.keys("sub-steps").map((k) => v.m.texts(v.m.row("sub-steps", k)));
  const [agent, npm, file] = steps();
  assert.equal(steps().length, 3);
  assert.deepEqual(agent.slice(0, 2), ["Agent", "Job[f1]"]);
  assert.deepEqual(npm, ["Bash", "npm test", "failed", "1 min 11 s"]);
  assert.deepEqual(file, ["Read", "src/a.js", "<1 s"]);
  assert.deepEqual(v.m.texts(v.m.byId("sub-failed")), ["Only failed · 1"]);
  await v.click("sub-failed");
  assert.deepEqual(steps().map((s) => s[0]), ["Bash"]);
  await v.click("sub-failed");
  assert.equal(steps().length, 3);
  await v.press("sub-steps", v.keyOf("Agent", "sub-steps"));
  assert.ok(v.m.texts().includes("Job[f1]"), "the detail of the subagent");
  await v.cycles(() => v.m.byId("sub-tab-steps") !== null, "its tabs");
  await v.click("sub-tab-steps");
  assert.equal(v.showing("needle", "sub-steps").length, 1, "its own step");
});

// ---- AC-AG-31: narrow and full width ----

const two = { lines: [turn(1, 900), read("s1", "a.js", 890), launch("f1", 880)], subs: [["f1", {}]] };

test("AC-AG-31: in a narrow panel a line, a card or the summary shows the detail in place of the view, and Back returns to the same view and place", async (t) => {
  const v = await scene(t, two);
  await v.timeline();
  const handle = trackOf(v.m.list("ag-timeline"));
  assert.ok(handle?.log.some(([name]) => name === "scroll_to_bottom"), "the view opens at the end");
  for (const [name, open] of [
    ["a line", () => v.press("ag-timeline", v.keyOf("Read 1 file"))],
    ["a card", () => v.press("ag-timeline", v.keyOf("Job[f1]"))],
    ["the summary", () => v.click("ag-summary")],
  ]) {
    await open();
    assert.equal(v.m.list("ag-timeline"), null, `${name}: the view is not drawn`);
    assert.equal(v.m.byId("ag-summary"), null, `${name}: nor the summary`);
    assert.equal(tipOf(v.m.byId("sub-back")), "Back to the timeline", name);
    const scrolls = handle.log.filter(([n]) => n.startsWith("scroll_to")).length;
    await v.click("sub-back");
    assert.ok(v.m.list("ag-timeline") && v.m.byId("ag-summary"), `${name}: Back returns to the timeline`);
    assert.equal(trackOf(v.m.list("ag-timeline")), handle, `${name}: the same scroll handle`);
    assert.equal(handle.log.filter(([n]) => n.startsWith("scroll_to")).length, scrolls, `${name}: the place is not moved`);
  }
  await v.click("ag-view-subagents");
  await v.click("finished");
  await v.press("sub-finished", v.keyOf("Job[f1]", "sub-finished"));
  assert.equal(tipOf(v.m.byId("sub-back")), "Back to the list");
  await v.click("sub-back");
  assert.ok(v.m.list("sub-finished") && !v.m.list("ag-timeline"), "back to the Subagents view");
});

test("AC-AG-31: at full width the detail is at the right of a 500 px column and the view stays", async (t) => {
  const v = await scene(t, { ...two, wide: true });
  await v.timeline();
  assert.ok(v.w.k.walk(v.m.tree).some((n) => n.calls.some(([name, args]) => name === "w" && args[0] === 500) && v.w.k.walk(n).includes(v.m.list("ag-timeline"))), "the 500 px column holds the timeline");
  await v.press("ag-timeline", v.keyOf("Read 1 file"));
  assert.ok(v.m.list("ag-timeline") && v.m.list("sub-steps") && v.m.byId("ag-summary"), "both");
  assert.equal(v.m.byId("sub-back"), null, "nothing to go back to");
  await v.press("ag-timeline", v.keyOf("Job[f1]"));
  assert.ok(v.m.list("ag-timeline") && v.m.byId("sub-tab-result"), "the card opens at the right");
});

// ---- AC-AG-38: the Prompt tabs ----

const SUB_PROMPT = `PROMPT-F1 invented order\nsecond invented line ![shot](https://example.invalid/a.png)\n${"long invented words ".repeat(40)}\nPROMPT-F1-END`;

test("AC-AG-38 (live): a subagent's Prompt tab shows the whole message it received; prompt text shows nowhere else", async (t) => {
  const v = await scene(t, {
    lines: [turn(1, 900), launch("f1", 890, { prompt: SUB_PROMPT })],
    subs: [["f1", { lines: [launch("c1", 850, { prompt: "PROMPT-C1 invented nested order" })] }], ["c1", { parent: "f1" }], ["o1", {}]],
  });
  await v.timeline();
  assert.ok(!readable(v).includes("PROMPT-F1"), "not in the timeline");
  await v.press("ag-timeline", v.keyOf("Job[f1]"));
  assert.deepEqual(v.m.texts(v.m.byId("sub-tab-prompt")), ["Prompt"]);
  for (const tab of ["sub-tab-result", "sub-tab-steps"]) {
    await v.click(tab);
    assert.ok(!readable(v).includes("PROMPT-F1"), `not under ${tab}`);
  }
  await v.click("sub-tab-prompt");
  await v.cycles(() => flat(v.m.byId("sub-prompt")).join("").includes("PROMPT-F1-END"), "the whole prompt");
  const shown = flat(v.m.byId("sub-prompt")).join("\n");
  assert.ok(shown.includes("PROMPT-F1 invented order") && shown.includes("second invented line"));
  assert.ok(!shown.includes("!["), "an image is not loaded");
  const view = v.w.k.walk(v.m.byId("sub-prompt")).find((n) => n.kind === "text-view");
  assert.ok(view?.calls.some(([name, args]) => name === "selectable" && args[0] === true), "selectable text");
  assert.equal(v.d.calls.open.length, 0);
  await v.click("sub-back");
  await v.press("ag-timeline", v.keyOf("Job[c1]"));
  await v.click("sub-tab-prompt");
  await v.cycles(() => flat(v.m.byId("sub-prompt")).join("").includes("PROMPT-C1 invented nested order"), "the prompt from its parent subagent");
  await v.click("sub-back");
  await v.press("ag-timeline", v.keyOf("Job[o1]"));
  await v.click("sub-tab-prompt");
  await v.cycles(() => v.texts().includes("The prompt of this subagent was not found"), "no launch call");
});

test("AC-AG-38 (live): the main agent has Prompts · n with the message of each turn, newest first", async (t) => {
  // With a title, so the head of the main detail does not repeat the text of turn 1.
  const v = await scene(t, { lines: [aiTitle({ text: "Invented titled session" }), turn(1, 900), read("s1", "a.js", 890), turn(2, 800), read("s2", "b.js", 790)] });
  await v.timeline();
  await v.click("ag-summary");
  assert.deepEqual(v.m.texts(v.m.byId("sub-tab-prompt")), ["Prompts · 2"]);
  for (const tab of ["sub-tab-result", "sub-tab-steps"]) {
    await v.click(tab);
    assert.ok(!readable(v).includes("ask["), `not under ${tab}`);
  }
  await v.click("sub-tab-prompt");
  const shown = flat(v.m.byId("sub-prompt")).join("\n");
  const places = ["TURN 2", "ask[2]", "TURN 1", "ask[1]"].map((s) => shown.indexOf(s));
  assert.ok(places.every((p) => p >= 0), shown);
  assert.deepEqual([...places].sort((a, b) => a - b), places, "newest first, each under its turn");
});

// ---- AC-AG-39: only failed ----

const failures = {
  lines: [
    turn(1, 900), read("s1", "a.js", 890), launch("f1", 880), launch("f2", 870), launch("s9", 860),
    turn(2, 800), read("s2", "b.js", 790), bash("x1", "broken-one", 780, { error: true }), bash("x2", "broken-two", 770, { error: true }), read("s3", "c.js", 760),
    turn(3, 700), read("s4", "d.js", 690),
  ],
  subs: [
    ["f1", { lines: [reply({ at: ago(879), content: [toolUse("i1", "Bash", { command: "inner broken" })] }), toolResult({ toolUseId: "i1", at: ago(878), error: true })] }],
    ["f2", { lines: [reply({ at: ago(869), content: [toolUse("i2", "Bash", { command: "inner fine" })] }), toolResult({ toolUseId: "i2", at: ago(868) })] }],
    ["s9", { state: "stopped", lines: [reply({ at: ago(859), content: [toolUse("i3", "Bash", { command: "cut off" }), textBlock("invented")] })] }],
  ],
};

test("AC-AG-39 (live): Only failed counts both, keeps the failed turns, lines and cards, and a second press shows all again", async (t) => {
  const v = await scene(t, failures);
  await v.timeline();
  await v.cycles(() => v.m.texts(v.m.byId("ag-failed")).join("") === "Only failed · 3", "Only failed · 3");
  await v.press("ag-timeline", "s:2");
  assert.ok(v.has("Ran 2 commands · 2 failed"));
  const all = v.m.keys("ag-timeline");
  await v.click("ag-failed");
  assert.deepEqual(v.m.keys("ag-timeline").filter((k) => k.startsWith("t:")), ["t:1", "t:2"], "only the turns with a failed step");
  assert.ok(v.has("Ran broken-one · 1 failed") && v.has("Ran broken-two · 1 failed"), "each failed step on its own line");
  assert.ok(!v.has("Read 1 file"), "no other line");
  assert.ok(v.has("Job[f1]") && !v.has("Job[f2]") && !v.has("Job[s9]"), "only the card with a failed step");
  await v.click("ag-view-subagents");
  await v.click("finished");
  assert.equal(v.m.keys("sub-finished").length, 1, "the list keeps the rows with a failed step");
  assert.ok(v.rowText("sub-finished", v.m.keys("sub-finished")[0]).includes("Job[f1]"));
  await v.click("ag-view-timeline");
  await v.click("ag-failed");
  assert.deepEqual(v.m.keys("ag-timeline"), all);
});

test("AC-AG-39 (live): with no failed step the button is not drawn; Stopped and Interrupted are not failed steps", async (t) => {
  const v = await scene(t, {
    lines: [turn(1, 900), launch("s1", 890), launch("i1", 880), read("r1", "a.js", 870)],
    subs: [["s1", { state: "stopped" }], ["i1", { state: "interrupted" }]],
  });
  await v.timeline();
  await v.tick();
  await v.tick();
  assert.ok(v.m.byId("ag-view-timeline"), "the buttons are drawn");
  assert.equal(v.m.byId("ag-failed"), null);
});
