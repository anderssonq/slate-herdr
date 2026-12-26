// The one-list view of the sidebar (option sidebar_view, mods/sh-side/unified-list.js and side-view.js), through main.js as Herdr
// drives it. Ids: strip-<address> (the strip over the list), agent-in-space-<address>, helper-<parent>-<address>, sheet-view (the button).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const stubs = await import(new URL("support/mod-stubs.js", import.meta.url));
const { during } = await import(new URL("support/live-cx.js", import.meta.url));
const { state } = stubs;
const H = globalThis.__herdsidianStubs.herdr;
const W = { spaces: [], agents: [], terminals: [], options: {}, order: null, fullscreen: false, focused: null, labels: [], writes: 0 };

H.theme = () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : `c:${String(k)}`) });
Object.assign(H, {
  spaces: () => W.spaces, panes: () => [], agents: () => W.agents, terminals: () => W.terminals, machines: () => [{ name: null, layout: "ready" }], keys: () => [], focused: () => W.focused,
  checking: () => false, layoutOptions: () => W.options, updates: () => ({ app: {}, mode: "" }), setAgentOrder: (list) => { W.order = list; }, appHome: () => "/app",
  window: () => ({ platform: "macos", titlebar: "none", fullscreen: W.fullscreen, visible: true, active: true }),
  watchFolder: () => Object.assign(new Promise(() => {}), { cancel() {} }),
  shared: (key) => state.shared[key], setShared: (key, value) => { W.writes++; state.shared[key] = value; },
  hc: async (args) => { if (args[0] === "label") W.labels.push(args); return { code: 0, stdout: JSON.stringify({ machines: [] }), stderr: "" }; },
  run: (name, args = {}) => { state.runs.push([name, args]); return null; },
});
const { withView } = await import(new URL("mods/sh-side/side-view.js", root));

const agent = (address, space, o = {}) => ({ address, pane: `p-${address}`, space, space_name: space, tab: `t-${address}`, tab_index: 1, tab_name: `task ${address}`,
  status: o.status ?? "idle", since: 1, program: { key: "claude", name: "Claude Code", icon: null, agent: true }, title: address, seq: 1, pinned: Boolean(o.pinned), focused: Boolean(o.focused) });
const helper = (address, parent, status = "working") => ({ address, parent, state: "live", status, name: address, program: null });
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };

async function mount(part = "spaces") {
  state.props = { part };
  const { default: Side } = await import(new URL("mods/sh-side/main.js", root));
  const errors = [];
  const base = { stopped: 0, notify() {}, stop_propagation() { base.stopped++; }, sleep: () => new Promise(() => {}), timer: { after() {}, every() {} },
    spawn: (task) => Promise.resolve().then(() => task(base)).catch((e) => { errors.push(e); }) };
  const view = new Side();
  during(base, (cx) => view.init({}, cx));
  const m = { view, base, errors, draw: () => during(base, (cx) => view.render(cx)) };
  m.draw();
  await settle();
  return m;
}
async function boot({ ids = ["s1", "s2"], active = "s2", agents = [], terminals = [], list = [], archived = { spaces: [], agents: [] }, px = 268, view = "unified", part, changed } = {}) {
  W.spaces = ids.map((id) => ({ id, index: 0, name: id, folder: `/work/${id}`, machine: null, active: id === active, status: null,
    tabs: agents.filter((a) => a.space === id).map((a) => ({ id: a.tab, name: a.tab_name, named: true })) }));
  Object.assign(W, { agents, terminals, options: { sidebar_view: view }, order: null, fullscreen: false, focused: null, labels: [], writes: 0 });
  Object.assign(state, { runs: [], overlays: [], closed: [], layout: { id: "root", children: [{ id: "sidebar", size: { px } }] },
    exec: async () => ({ code: 128, stdout: "", stderr: "" }),
    shared: { layout: "slate-herdr", "space.folders": { root: list, projects: {} }, "space.folders.parents": {}, "slate-herdr.archived": archived,
      "space.colors": Object.fromEntries(ids.map((id) => [id, "ansi6"])), ...(changed ? { "slate-herdr.agentsChanged": changed } : {}) } });
  for (const k of ["machines.folded", "machines.reconnecting", "helpers.folded", "agents.changed", "idle.open", "agents.pendingPins", "spaces.agentsOpen", "spaces.agentsFolded"]) localStorage.removeItem(k);
  return mount(part);
}

const find = (tree, id) => stubs.walk(tree).find((n) => n.nodeId === id) ?? null;
const need = (tree, id) => find(tree, id) ?? assert.fail(`${id} is not drawn: ${stubs.walk(tree).map((n) => n.nodeId).filter(Boolean)}`);
const idsOf = (tree) => stubs.walk(tree).map((n) => n.nodeId).filter((id) => /^(space-s|agent-in-space-|helper-(?!fold)|strip-a|strip-needs|strip-pinned)/.test(id ?? "")).map((id) => id.replace("agent-in-space-", "agent-"));
const textsOf = (node) => stubs.walk(node).flatMap((n) => n.kids.filter((c) => typeof c === "string"));
const clean = (m) => assert.deepEqual(m.errors.map(String), []);
const hover = (m, id) => during(m.base, (cx) => need(m.draw(), id).calls.find(([k]) => k === "on_hover")[1][0](true, cx));
function click(m, id) {
  during(m.base, (cx) => need(m.draw(), id).onClick({ button: "left" }, cx));
  return m.draw();
}

test("with two lists nothing of the one-list view is drawn: agents start closed, no strip, and the title is Spaces", async () => {
  const m = await boot({ view: "split", agents: [agent("a1", "s1", { status: "working" }), agent("a2", "s2", { status: "blocked" })] });
  const tree = m.draw();
  assert.deepEqual(idsOf(tree), ["space-s1", "space-s2", "agent-a2"]);
  assert.equal(find(tree, "sheet-strip"), null);
  assert.ok(!textsOf(tree).includes("Agents"));
  assert.ok(textsOf(tree).includes("Spaces"));
  assert.equal(W.order, null, "the Agents list sets the order");
  clean(m);
});

test("every space shows its agents and their helpers, and both counts are in the title", async () => {
  const m = await boot({ agents: [agent("a1", "s1", { status: "working" }), agent("a2", "s2")], terminals: [helper("h1", "a1")] });
  const tree = m.draw();
  assert.deepEqual(idsOf(tree), ["space-s1", "agent-a1", "helper-a1-h1", "space-s2", "agent-a2"]);
  assert.deepEqual(textsOf(tree).filter((x) => ["Spaces", "Agents", "2"].includes(x)), ["Spaces", "2", "Agents", "2"]);
  assert.equal(find(tree, "sheet-strip"), null);
  W.agents = [...W.agents, agent("a3", "s2")];
  assert.deepEqual(textsOf(m.draw()).filter((x) => ["Spaces", "Agents", "2", "3"].includes(x)), ["Spaces", "2", "Agents", "3"], "each count is its own");
  clean(m);
});

test("the strip has the agents that need you, then the pinned ones, over the list and not in its scroll area", async () => {
  const m = await boot({ agents: [agent("a1", "s1", { pinned: true }), agent("a2", "s2", { status: "blocked" }), agent("a3", "s2")] });
  const tree = m.draw();
  assert.deepEqual(idsOf(tree), ["strip-needs", "strip-a2", "strip-pinned", "strip-a1", "space-s1", "agent-a1", "space-s2", "agent-a2", "agent-a3"]);
  assert.equal(find(need(tree, "sheet-spaces"), "strip-a2"), null);
  assert.ok(textsOf(need(tree, "strip-a2")).includes("s2"));
  click(m, "strip-a2");
  assert.deepEqual(state.runs.filter(([n]) => n === "pane.focus"), [["pane.focus", { pane: "p-a2" }]]);
  clean(m);
});

test("the strip counts a helper that needs you, and goes away when nothing needs you", async () => {
  const m = await boot({ agents: [agent("a1", "s1", { status: "working" })], terminals: [helper("h1", "a1", "blocked")] });
  assert.ok(find(m.draw(), "strip-a1"));
  W.terminals = [helper("h1", "a1")];
  assert.equal(find(m.draw(), "sheet-strip"), null);
  clean(m);
});

test("a long strip stops growing and scrolls", async () => {
  const heightOf = async (n) => {
    const m = await boot({ agents: Array.from({ length: n }, (_, i) => agent(`a${i}`, "s1", { status: "blocked" })) });
    const el = need(m.draw(), "sheet-strip");
    return [el.calls.find(([k]) => k === "h")[1][0], el.calls.some(([k]) => k === "overflow_y_scrollbar")];
  };
  assert.deepEqual(await heightOf(2), [110, false]);
  assert.deepEqual(await heightOf(20), [236, true]);
});

test("a fold of a space is kept apart from the two lists, and an agent that needs you still shows", async () => {
  const m = await boot({ agents: [agent("a1", "s1"), agent("a2", "s1", { status: "blocked" })] });
  assert.deepEqual(idsOf(need(click(m, "agents-of-s1"), "sheet-spaces")), ["space-s1", "agent-a2", "space-s2"]);
  assert.deepEqual(JSON.parse(localStorage.getItem("spaces.agentsFolded")), ["s1"]);
  assert.equal(localStorage.getItem("spaces.agentsOpen"), null);
  assert.deepEqual(idsOf(need((await mount()).draw(), "sheet-spaces")), ["space-s1", "agent-a2", "space-s2"]);
  clean(m);
});

test("the keys for the next agent follow the drawn order: the strip, then the spaces, without the archived ones", async () => {
  const agents = [agent("a1", "s1"), agent("a2", "s2", { status: "blocked" }), agent("a3", "s2"), agent("a4", "s3"), agent("a5", "s1")];
  const m = await boot({ ids: ["s1", "s2", "s3"], list: ["s2", "s1", "s3"], agents, archived: { spaces: ["s3"], agents: ["a5"] } });
  assert.deepEqual(W.order, ["a2", "a3", "a1"]);
  // Here the strip is not the start of the spaces order, which is a2, a3, a1.
  W.agents = [agent("a1", "s1", { status: "blocked" }), agent("a2", "s2"), agent("a3", "s2", { pinned: true }), agent("a4", "s3"), agent("a5", "s1")];
  m.draw();
  assert.deepEqual(W.order, ["a1", "a3", "a2"]);
  clean(m);
});

test("ages: read from the other view at the start, kept by this one, and handed back", async () => {
  const at = Date.now() - 5 * 60000;
  const m = await boot({ agents: [agent("a1", "s1", { status: "working" })], changed: { a1: { s: "working", at } } });
  assert.ok(textsOf(need(m.draw(), "agent-in-space-a1")).includes("5m"));
  W.agents = [agent("a1", "s1", { status: "blocked" })];
  m.draw();
  const kept = state.shared["slate-herdr.agentsChanged"].a1;
  assert.equal(kept.s, "blocked");
  // The Agents list was hidden meanwhile: its own store still says working, an hour ago.
  state.shared["slate-herdr.agentsChanged"] = { a1: { s: "blocked", at } };
  localStorage.setItem("agents.changed", JSON.stringify({ a1: { s: "working", at: at - 3600000 } }));
  W.options = { sidebar_view: "split" };
  const list = await mount("agents");
  assert.ok(textsOf(need(list.draw(), "agent-a1")).includes("5m"));
  clean(m); clean(list);
});

test("a hovered agent can be archived, and restored from the one Archived section", async () => {
  const m = await boot({ agents: [agent("a1", "s1"), agent("a2", "s1")] });
  hover(m, "agent-in-space-a1");
  assert.ok(find(m.draw(), "pin-a1"));
  click(m, "agent-archive-a1");
  assert.deepEqual(state.shared["slate-herdr.archived"].agents, ["a1"]);
  assert.deepEqual(idsOf(m.draw()), ["space-s1", "agent-a2", "space-s2"]);
  assert.ok(textsOf(need(m.draw(), "spaces-archived")).includes("1"));
  click(m, "spaces-archived");
  hover(m, "agent-in-space-a1");
  assert.equal(find(m.draw(), "pin-a1"), null);
  click(m, "agent-restore-a1");
  assert.deepEqual(state.shared["slate-herdr.archived"].agents, []);
  clean(m);
});

test("an archived space keeps its agents under it, says when one needs you, and they have no Restore", async () => {
  const m = await boot({ agents: [agent("a1", "s1", { status: "blocked" })], archived: { spaces: ["s1"], agents: [] } });
  assert.ok(textsOf(need(m.draw(), "spaces-archived")).includes("Needs you"));
  assert.equal(find(m.draw(), "sheet-strip"), null);
  assert.deepEqual(idsOf(click(m, "spaces-archived")), ["space-s2", "space-s1", "agent-a1"]);
  hover(m, "agent-in-space-a1");
  assert.equal(find(m.draw(), "agent-restore-a1"), null);
  clean(m);
});

test("helpers fold with a press and open again", async () => {
  const m = await boot({ agents: [agent("a1", "s1")], terminals: [helper("h1", "a1")] });
  assert.equal(find(click(m, "helper-fold-a1"), "helper-a1-h1"), null);
  assert.ok(find(click(m, "helper-fold-a1"), "helper-a1-h1"));
  clean(m);
});

test("the row to scroll to is the active space, whatever the agents and the strip add", async () => {
  const m = await boot({ ids: ["s1", "s2", "s3"], active: "s3", agents: [agent("a1", "s1", { status: "blocked" }), agent("a2", "s2")], terminals: [helper("h1", "a1")] });
  const drawn = need(m.draw(), "sheet-spaces").kids.filter((k) => k && typeof k === "object");
  assert.equal(drawn[m.view.spaces.activeAt].nodeId, "space-s3");
  clean(m);
});

test("the narrow rail has the spaces and a way to expand, no strip and no rows", async () => {
  const m = await boot({ px: 44, agents: [agent("a1", "s1", { status: "blocked" })] });
  const tree = m.draw();
  assert.deepEqual(idsOf(tree), ["space-s1", "space-s2"]);
  assert.ok(find(tree, "sheet-agents-expand"));
  assert.deepEqual(W.order, ["a1"]);
  W.options = { sidebar_view: "split" };
  assert.equal(find(m.draw(), "sheet-agents-expand"), null, "with two lists the Agents block has it");
  clean(m);
});

// ---- the button and settings.json ----
const settingsWith = (value) => `${JSON.stringify({ zoom: 1, layouts: { main: { helpers: "show" }, "slate-herdr": { glass: "off", sidebar_view: value } } }, null, 2)}\n`;

test("the button is in the top row, in both of its forms, and only when the layout has the option", async () => {
  const m = await boot({ part: "top", view: "split" });
  assert.ok(find(m.draw(), "sheet-view"));
  W.fullscreen = true;
  assert.ok(find(m.draw(), "sheet-view"));
  W.options = {};
  assert.equal(find(m.draw(), "sheet-view"), null);
  clean(m);
});

test("a press writes the other view where Settings keeps it, and nothing else changes", async () => {
  const m = await boot({ part: "top", view: "split" });
  const writes = [];
  state.readTextFile = async () => settingsWith("split");
  state.writeTextFile = async (...args) => { writes.push(args); return null; };
  click(m, "sheet-view");
  await settle();
  assert.deepEqual(writes, [["/app/settings.json", settingsWith("unified"), settingsWith("split")]]);
  W.options = { sidebar_view: "unified" };
  state.readTextFile = async () => settingsWith("unified");
  click(m, "sheet-view");
  await settle();
  assert.equal(writes[1][1], settingsWith("split"));
  assert.deepEqual(state.runs, []);
  clean(m);
});

test("a change made meanwhile is read again; a file that cannot be written opens Settings and is not touched", async () => {
  const m = await boot({ part: "top", view: "split" });
  let reads = 0;
  const writes = [];
  state.readTextFile = async () => { reads++; return settingsWith("split"); };
  state.writeTextFile = async (...args) => { if (reads === 1) throw new Error("changed"); writes.push(args); };
  click(m, "sheet-view");
  await settle();
  assert.deepEqual([reads, writes.length, state.runs.length], [2, 1, 0]);
  for (const text of ["{ // mine\n}", "[]", '{"layouts":[]}', '{"layouts":{"slate-herdr":7}}']) {
    state.runs = [];
    state.readTextFile = async () => text;
    click(m, "sheet-view");
    await settle();
    assert.equal(writes.length, 1, text);
    assert.deepEqual(state.runs, [["app.settings", { section: "look" }]], text);
  }
  clean(m);
});

test("with no settings.json yet, the file starts with the option alone", async () => {
  const alone = { layouts: { "slate-herdr": { sidebar_view: "unified" } } };
  assert.deepEqual(JSON.parse(withView(null, "slate-herdr", "unified")), alone);
  const m = await boot({ part: "top", view: "split" });
  const writes = [];
  state.readTextFile = async () => null;
  state.writeTextFile = async (...args) => { writes.push(args); };
  click(m, "sheet-view");
  await settle();
  assert.deepEqual(writes.map(([path, text, expected]) => [path, JSON.parse(text), expected]), [["/app/settings.json", alone, null]]);
  assert.deepEqual(state.runs, []);
  clean(m);
});

test("a write that fails every time stops after three tries and opens Settings", async () => {
  const m = await boot({ part: "top", view: "split" });
  let tries = 0;
  state.readTextFile = async () => settingsWith("split");
  state.writeTextFile = async () => { tries++; throw new Error("changed"); };
  click(m, "sheet-view");
  await settle();
  assert.equal(tries, 3);
  assert.deepEqual(state.runs, [["app.settings", { section: "look" }]]);
  clean(m);
});

test("the layout starts with two lists, and only the one-list choice changes it: it hides the Agents block", () => {
  const { sidebar_view: option } = JSON.parse(readFileSync(new URL("layouts/slate-herdr.json", root), "utf8")).options;
  assert.equal(option.default, "split");
  assert.deepEqual(option.choices.map((c) => c.value), ["split", "unified"]);
  assert.deepEqual(option.set, { unified: { agents: { hidden: true } } });
});

// ---- after the review ----
test("the list keeps its place when the strip changes its height, and still follows a new size of the sidebar", async () => {
  const m = await boot({ active: "s1", agents: [agent("a1", "s2")] });
  let reveals = 0;
  m.view.revealSpace = () => { reveals++; };
  const resized = () => {
    const [, [fn]] = need(m.draw(), "sheet-spaces").calls.find(([k]) => k === "on_size_change");
    reveals = 0;
    during(m.base, (cx) => fn({ width: 268, height: 500 }, cx));
    return reveals;
  };
  assert.equal(resized(), 1, "the first size");
  W.agents = [agent("a1", "s2", { status: "blocked" })];
  assert.equal(resized(), 0, "the strip came");
  assert.equal(resized(), 1, "a real resize");
  W.agents = [agent("a1", "s2")];
  assert.equal(resized(), 0, "the strip went");
  W.agents = [agent("a1", "s2", { status: "blocked" })];
  assert.equal(resized(), 0, "the strip came again");
  W.options = { sidebar_view: "split" };
  assert.equal(resized(), 1, "the other view, which has no strip");
  clean(m);
});

test("an agent whose machine comes back in the same state keeps its age", async () => {
  const away = agent("vps/x", "s1", { status: "working" });
  const m = await boot({ agents: [away, agent("a2", "s2")], changed: { "vps/x": { s: "working", at: Date.now() - 5 * 60000 } } });
  W.agents = [agent("a2", "s2", { status: "working" })];
  m.draw();
  W.agents = [away, agent("a2", "s2", { status: "working" })];
  assert.ok(textsOf(need(m.draw(), "agent-in-space-vps/x")).includes("5m"));
  clean(m);
});

test("only one row is marked as where you are: the helper when it shows, else the space", async () => {
  const m = await boot({ active: "s1", agents: [agent("a1", "s1")], terminals: [helper("h1", "a1")] });
  W.focused = { agent: "h1" };
  const isMarked = (tree, id) => need(tree, id).calls.some(([k, a]) => k === "bg" && a[0] === "c:selected");
  const tree = m.draw();
  assert.deepEqual([isMarked(tree, "space-s1"), isMarked(tree, "helper-a1-h1")], [false, true]);
  assert.equal(isMarked(tree, "agent-in-space-a1"), false);
  assert.equal(isMarked(click(m, "helper-fold-a1"), "space-s1"), true);
  clean(m);
});

test("a helper row has the shape of its state without the word", async () => {
  const m = await boot({ agents: [agent("a1", "s1")], terminals: [helper("h1", "a1")] });
  assert.deepEqual(textsOf(need(m.draw(), "helper-a1-h1")), ["h1"]);
  const marks = () => stubs.svgPaths(need(m.draw(), "helper-a1-h1"));
  assert.deepEqual(marks(), ["mods/sh-side/working.svg"]);
  W.terminals = [helper("h1", "a1", "blocked")];
  assert.deepEqual(marks(), ["mods/sh-side/triangle.svg"]);
  clean(m);
});

test("a hidden Agents block draws nothing and leaves the order of the agent keys alone", async () => {
  const m = await boot({ part: "agents", agents: [agent("a1", "s1")] });
  W.order = null;
  assert.equal(find(m.draw(), "sheet-agents"), null);
  assert.equal(W.order, null);
  clean(m);
});

test("the pin of a row puts the agent in the strip at once, and the pin of the strip takes it out", async () => {
  const m = await boot({ agents: [agent("a1", "s1")] });
  hover(m, "agent-in-space-a1");
  assert.ok(find(click(m, "pin-a1"), "strip-a1"));
  await settle();
  W.agents = [agent("a1", "s1", { pinned: true })];
  hover(m, "strip-a1");
  assert.equal(find(click(m, "pin-strip-a1"), "sheet-strip"), null);
  await settle();
  assert.deepEqual(W.labels, [["label", "a1", "herdr.pinned=1"], ["label", "a1", "herdr.pinned="]]);
  clean(m);
});

test("a space can be dropped on a helper row: it goes after the space, with the line under the last row", async () => {
  const ids = ["s1", "s2", "s3"];
  const m = await boot({ ids, active: "s3", list: ids, agents: [agent("a1", "s2")], terminals: [helper("h1", "a1")] });
  const on = (id, name) => during(m.base, (cx) => need(m.draw(), id).calls.find(([k, a]) => k === name && (name === "on_mouse_move" || a[0] === "left"))[1].find((x) => typeof x === "function")({ pressed_button: "left" }, cx));
  on("space-s1", "on_mouse_down");
  on("helper-a1-h1", "on_mouse_move");
  const hasLine = (id) => need(m.draw(), id).kids.some((k) => k?.calls?.some(([n, a]) => n === "bg" && a[0] === "c:accent"));
  assert.deepEqual(["space-s2", "agent-in-space-a1", "helper-a1-h1"].map(hasLine), [false, false, true]);
  on("helper-a1-h1", "on_mouse_up");
  assert.deepEqual(state.shared["space.folders"].root, ["s2", "s1", "s3"]);
  clean(m);
});

test("two windows that share the ages stop writing them, and agree", async (t) => {
  const a = await boot({ agents: [agent("a1", "s1", { status: "working" })] });
  const b = await mount();
  W.agents = [agent("a1", "s1", { status: "blocked" })];
  const now = Date.now;
  let clock = now();
  t.after(() => { Date.now = now; });
  Date.now = () => (clock += 1000); // the two windows never see the same time
  for (let i = 0; i < 3; i++) { a.draw(); b.draw(); }
  assert.ok(W.writes > 0, "the new state was written");
  W.writes = 0;
  for (let i = 0; i < 3; i++) { a.draw(); b.draw(); }
  assert.equal(W.writes, 0);
  assert.equal(a.view.agents.changed.a1.at, b.view.agents.changed.a1.at);
  assert.deepEqual(state.shared["slate-herdr.agentsChanged"].a1, a.view.agents.changed.a1);
  clean(a); clean(b);
});
