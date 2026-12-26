// The agents of a space in the Spaces list (mods/sh-side/space-agents.js), through main.js as Herdr drives it: every render and
// handler gets a cx that dies when the call returns (tests/support/live-cx.js).
// Ids: agents-of-<space> (the seal), agent-in-space-<address> (a row), space-<id>, folder-<id>.
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
const stubs = await import(new URL("support/mod-stubs.js", import.meta.url));
const { during } = await import(new URL("support/live-cx.js", import.meta.url));
const { state } = stubs;
const H = globalThis.__herdsidianStubs.herdr;
const W = { spaces: [], agents: [], terminals: [], machines: [] };

H.theme = () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : `c:${String(k)}`) });
Object.assign(H, {
  spaces: () => W.spaces, panes: () => [], agents: () => W.agents, terminals: () => W.terminals, machines: () => W.machines, keys: () => [], focused: () => null,
  checking: () => false, layoutOptions: () => ({}), updates: () => ({ app: {}, mode: "" }), setAgentOrder: () => null,
  window: () => ({ platform: "macos", titlebar: "none", fullscreen: false, visible: true, active: true }),
  watchFolder: () => Object.assign(new Promise(() => {}), { cancel() {} }),
  shared: (key) => state.shared[key], setShared: (key, value) => { state.shared[key] = value; },
  hc: async () => ({ code: 0, stdout: JSON.stringify({ machines: [] }), stderr: "" }),
  run: (name, args = {}) => { state.runs.push([name, args]); return null; },
});

const agent = (address, space, o = {}) => ({ address, pane: `p-${address}`, space, space_name: space, tab: `t-${address}`, tab_index: 1, tab_name: o.name ?? `task ${address}`,
  status: o.status ?? "idle", since: 1, program: { key: "claude", name: "Claude Code", icon: null, agent: true }, title: address, seq: 1, pinned: Boolean(o.pinned), focused: Boolean(o.focused) });
const helper = (address, parent, status = "working") => ({ address, parent, state: "live", status, name: address, program: null });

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
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
  return m;
}
async function boot({ ids = ["s1", "s2"], active = "s2", agents = [], terminals = [], list = [], archived = { spaces: [], agents: [] }, px = 268, stored, part }) {
  W.spaces = ids.map((id) => ({ id, index: 0, name: id, folder: `/work/${id}`, machine: null, active: id === active, status: null,
    tabs: agents.filter((a) => a.space === id).map((a) => ({ id: a.tab, name: a.tab_name, named: true })) }));
  Object.assign(W, { agents, terminals, machines: [{ name: null, layout: "ready" }] });
  Object.assign(state, { runs: [], overlays: [], closed: [], layout: { id: "root", children: [{ id: "sidebar", size: { px } }] },
    exec: async () => ({ code: 128, stdout: "", stderr: "" }),
    shared: { "space.folders": { root: list, projects: {} }, "space.folders.parents": {}, "slate-herdr.archived": archived, "space.colors": Object.fromEntries(ids.map((id) => [id, "ansi6"])) } });
  for (const k of ["machines.folded", "machines.reconnecting", "helpers.folded", "agents.changed", "idle.open", "agents.pendingPins", "spaces.agentsOpen"]) localStorage.removeItem(k);
  if (stored !== undefined) localStorage.setItem("spaces.agentsOpen", stored);
  return mount(part);
}

const find = (tree, id) => stubs.walk(tree).find((n) => n.nodeId === id) ?? null;
const need = (tree, id) => find(tree, id) ?? assert.fail(`${id} is not drawn: ${stubs.walk(tree).map((n) => n.nodeId).filter(Boolean)}`);
const rowsOf = (tree) => stubs.walk(tree).map((n) => n.nodeId).filter((id) => /^agent-in-space-/.test(id ?? "")).map((id) => id.slice(15));
const textsOf = (node) => stubs.walk(node).flatMap((n) => n.kids.filter((c) => typeof c === "string"));
const shapeOf = (node) => stubs.svgPaths(node).map((p) => p.split("/").pop().replace(".svg", ""));
const isMarked = (node) => node.calls.some(([k, a]) => k === "bg" && a[0] === "c:selected");
const runsOf = (name) => state.runs.filter(([n]) => n === name).map(([, args]) => args);

// Runs `name` (for the left button) on the node and up, until a handler stops it.
function send(m, tree, id, name) {
  const parents = new Map();
  for (const n of stubs.walk(tree)) for (const k of n.kids) if (k && typeof k === "object" && "kids" in k) parents.set(k, n);
  for (let n = need(tree, id); n; n = parents.get(n)) {
    const fn = name === "on_click" ? n.onClick : n.calls.find(([k, a]) => k === name && (name === "on_mouse_move" || a[0] === "left"))?.[1].find((x) => typeof x === "function");
    if (!fn) continue;
    const before = m.base.stopped;
    during(m.base, (cx) => fn({ button: "left", pressed_button: "left" }, cx));
    if (m.base.stopped > before) return;
  }
}
function press(m, id) {
  const tree = m.draw();
  for (const name of ["on_mouse_down", "on_mouse_up", "on_click"]) send(m, tree, id, name);
  return m.draw();
}
const clean = (m) => assert.deepEqual(m.errors.map(String), []);

test("a space with no agents has no seal; a closed one with agents has the most urgent shape and the count, and no rows", async () => {
  const m = await boot({ agents: [agent("a1", "s1"), agent("a2", "s1", { status: "working" })] });
  const tree = m.draw();
  assert.equal(find(tree, "agents-of-s2"), null);
  const seal = need(tree, "agents-of-s1");
  assert.deepEqual(shapeOf(seal), ["working"]);
  assert.deepEqual(textsOf(seal), ["2"]);
  assert.deepEqual(rowsOf(tree), []);
  clean(m);
});

test("a press on the seal opens and closes the agents, selects no space and is kept for the next start", async () => {
  const m = await boot({ agents: [agent("a1", "s1"), agent("a2", "s1"), agent("b1", "s2")] });
  const tree = press(m, "agents-of-s1");
  assert.deepEqual(rowsOf(tree), ["a1", "a2"]);
  assert.deepEqual(shapeOf(need(tree, "agents-of-s1")), ["chevron-down"]);
  assert.deepEqual(runsOf("space.select"), []);
  const again = await mount();
  assert.deepEqual(rowsOf(again.draw()), ["a1", "a2"]);
  assert.deepEqual(rowsOf(press(again, "agents-of-s1")), []);
  assert.deepEqual(rowsOf((await mount()).draw()), []);
  clean(m); clean(again);
});

test("a press on an agent goes to its pane and does not select the space; a press on the space still selects it", async () => {
  const m = await boot({ agents: [agent("a1", "s1"), agent("a2", "s1")], stored: '["s1"]' });
  press(m, "agent-in-space-a2");
  assert.deepEqual(runsOf("pane.focus"), [{ pane: "p-a2" }]);
  assert.deepEqual(runsOf("space.select"), []);
  press(m, "space-s1");
  assert.deepEqual(runsOf("space.select"), [{ id: "s1" }]);
  clean(m);
});

test("an agent that needs you shows although the space is closed, and only that one", async () => {
  const m = await boot({ agents: [agent("a1", "s1", { status: "blocked" }), agent("a2", "s1", { status: "working" })] });
  const tree = m.draw();
  assert.deepEqual(rowsOf(tree), ["a1"]);
  assert.deepEqual(shapeOf(need(tree, "agents-of-s1")), ["triangle"]);
  assert.deepEqual(textsOf(need(tree, "agents-of-s1")), ["2"]);
  clean(m);
});

test("a helper is not counted, and its state reaches its agent; an agent archived on its own is not here", async () => {
  const agents = [agent("a1", "s1"), agent("h1", "s1", { status: "blocked" }), agent("a3", "s1", { status: "working" })];
  const m = await boot({ agents, terminals: [helper("h1", "a1", "blocked")], archived: { spaces: [], agents: ["a3"] } });
  const tree = m.draw();
  assert.deepEqual(textsOf(need(tree, "agents-of-s1")), ["1"]);
  assert.deepEqual(shapeOf(need(tree, "agents-of-s1")), ["triangle"]);
  assert.deepEqual(rowsOf(tree), ["a1"]);
  clean(m);
});

test("the mark of where you are is on the agent when its row shows, else on the space", async () => {
  const m = await boot({ active: "s1", agents: [agent("a1", "s1", { focused: true })] });
  assert.equal(isMarked(need(m.draw(), "space-s1")), true);
  const tree = press(m, "agents-of-s1");
  assert.equal(isMarked(need(tree, "space-s1")), false);
  assert.equal(isMarked(need(tree, "agent-in-space-a1")), true);
  clean(m);
});

test("the row to scroll to stays right below an open space", async () => {
  const m = await boot({ agents: [agent("a1", "s1"), agent("a2", "s1")], stored: '["s1"]' });
  const list = need(m.draw(), "sheet-spaces");
  const drawn = list.kids.filter((k) => k && typeof k === "object");
  assert.equal(drawn[m.view.spaces.activeAt].nodeId, "space-s2");
  clean(m);
});

test("the seal starts no drag, and a space can be dropped on it", async () => {
  const m = await boot({ ids: ["s1", "s2", "s3"], agents: [agent("a1", "s1")], list: ["s1", "s2", "s3"] });
  send(m, m.draw(), "agents-of-s1", "on_mouse_down");
  assert.equal(m.view.spaces.pressed, null);
  send(m, m.draw(), "space-s3", "on_mouse_down");
  send(m, m.draw(), "agents-of-s1", "on_mouse_move");
  send(m, m.draw(), "agents-of-s1", "on_mouse_up");
  assert.deepEqual(state.shared["space.folders"].root, ["s3", "s1", "s2"]);
  assert.equal(m.view.spaces.pressed, null);
  clean(m);
});

test("a space can be dropped on an agent of an open space: it goes after the space, and the line is under the last agent", async () => {
  const m = await boot({ ids: ["s1", "s2", "s3"], active: "s3", agents: [agent("a1", "s2"), agent("a2", "s2")], list: ["s1", "s2", "s3"], stored: '["s2"]' });
  const hasLine = (tree, id) => need(tree, id).kids.some((k) => k?.calls?.some(([n, a]) => n === "bg" && a[0] === "c:accent"));
  send(m, m.draw(), "space-s1", "on_mouse_down");
  send(m, m.draw(), "agent-in-space-a1", "on_mouse_move");
  const tree = m.draw();
  assert.deepEqual(["space-s2", "agent-in-space-a1", "agent-in-space-a2"].map((id) => hasLine(tree, id)), [false, false, true]);
  send(m, tree, "agent-in-space-a1", "on_mouse_up");
  assert.deepEqual(state.shared["space.folders"].root, ["s2", "s1", "s3"]);
  assert.deepEqual(state.runs.filter(([n]) => n !== "space.move"), []);
  clean(m);
});

test("the Archive button of a hovered row is before the seal, so the seal does not move", async () => {
  const m = await boot({ agents: [agent("a1", "s1")] });
  during(m.base, (cx) => need(m.draw(), "space-s1").calls.find(([k]) => k === "on_hover")[1][0](true, cx));
  const ids = stubs.walk(m.draw()).map((n) => n.nodeId);
  assert.ok(ids.indexOf("space-archive-s1") > 0 && ids.indexOf("space-archive-s1") < ids.indexOf("agents-of-s1"));
  clean(m);
});

test("a folded folder shows the state it hides: at work, or needs you; an open one shows none", async () => {
  const folder = (folded) => [{ id: "f1", name: "f1", folded, on: null, spaces: ["s1"] }, "s2"];
  const shapes = async (folded, status) => shapeOf(need((await boot({ list: folder(folded), agents: [agent("a1", "s1", { status })] })).draw(), "folder-f1"));
  assert.deepEqual(await shapes(true, "working"), ["folder", "working", "chevron-right"]);
  assert.deepEqual(await shapes(true, "blocked"), ["folder", "triangle", "chevron-right"]);
  assert.deepEqual(await shapes(true, "idle"), ["folder", "chevron-right"]);
  assert.deepEqual(await shapes(false, "working"), ["folder", "chevron-down"]);
});

test("the narrow rail shows the shape on the space, with no seal and no rows", async () => {
  const m = await boot({ px: 44, agents: [agent("a1", "s1", { status: "blocked" }), agent("b1", "s2")] });
  const tree = m.draw();
  assert.deepEqual(shapeOf(need(tree, "space-s1")), ["triangle"]);
  assert.deepEqual(shapeOf(need(tree, "space-s2")), []);
  assert.equal(find(tree, "agents-of-s1"), null);
  assert.deepEqual(rowsOf(tree), []);
  clean(m);
});

test("an agent has the same name here and in the Agents list", async () => {
  const agents = [agent("a1", "s1", { name: "fix the login" }), agent("a2", "s1", { name: "2" })];
  const m = await boot({ agents, stored: '["s1"]' });
  assert.ok(textsOf(need(m.draw(), "agent-in-space-a1")).includes("fix the login"));
  assert.ok(textsOf(need(m.draw(), "agent-in-space-a2")).includes("Claude Code"));
  state.shared["agents.sort"] = "grouped";
  const list = await mount("agents");
  assert.ok(textsOf(need(list.draw(), "agent-a1")).includes("fix the login"));
  assert.ok(textsOf(need(list.draw(), "agent-a2")).includes("Claude Code"));
  clean(m); clean(list);
});

test("a stored value that is not a list opens nothing and breaks nothing", async () => {
  for (const stored of ["{", "7", "null", '{"s1":true}', "[7]", "[null]"]) {
    const m = await boot({ agents: [agent("a1", "s1")], stored });
    assert.deepEqual(rowsOf(m.draw()), [], stored);
    assert.deepEqual(rowsOf(press(m, "agents-of-s1")), ["a1"], stored);
    clean(m);
  }
});

// In Herdr localStorage belongs to one mod and its props, so the two parts share nothing there.
test("the age comes from the Agents list, and an age of an earlier state is not shown", async () => {
  const m = await boot({ agents: [agent("a1", "s1", { status: "working" })], part: "agents" });
  localStorage.removeItem("agents.changed");
  localStorage.setItem("spaces.agentsOpen", '["s1"]');
  const list = await mount();
  assert.ok(textsOf(need(list.draw(), "agent-in-space-a1")).includes("<1m"));
  W.agents = [agent("a1", "s1", { status: "blocked" })];
  assert.deepEqual(textsOf(need(list.draw(), "agent-in-space-a1")), ["task a1"]);
  m.draw();
  assert.ok(textsOf(need(list.draw(), "agent-in-space-a1")).includes("<1m"));
  clean(m); clean(list);
});

test("a folded folder does not say the state of the active space, which keeps its row", async () => {
  const m = await boot({ active: "s1", list: [{ id: "f1", name: "f1", folded: true, on: null, spaces: ["s1"] }, "s2"], agents: [agent("a1", "s1", { status: "working" })] });
  assert.deepEqual(shapeOf(need(m.draw(), "folder-f1")), ["folder", "chevron-right"]);
  assert.deepEqual(shapeOf(need(m.draw(), "agents-of-s1")), ["working"]);
  clean(m);
});

test("two windows keep the spaces that each one opened", async () => {
  const a = await boot({ agents: [agent("a1", "s1"), agent("b1", "s2")] });
  const b = await mount();
  press(a, "agents-of-s1");
  press(b, "agents-of-s2");
  assert.deepEqual(JSON.parse(localStorage.getItem("spaces.agentsOpen")), ["s1", "s2"]);
  clean(a); clean(b);
});

test("the branch gives way to the name of the space, and the counts of commits never shrink", async () => {
  const m = await boot({ agents: [agent("a1", "s1")] });
  m.view.spaces.git[JSON.stringify([null, "/work/s1"])] = { name: "api", branch: "feat/long-branch", ahead: 12, behind: 3, repo: "r", linked: false };
  const row = need(m.draw(), "space-s1");
  const holderOf = (text) => stubs.walk(row).filter((n) => n.kids.some((k) => k?.kids?.includes?.(text))).at(-1);
  const has = (node, name) => node.calls.some(([k]) => k === name);
  assert.ok(has(holderOf("api \u00b7 feat/long-branch"), "flex_1"));
  for (const text of ["\u219112", "\u21933"]) assert.ok(has(holderOf(text), "flex_none"), text);
  clean(m);
});
