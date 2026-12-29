// The right-click menu of a pane (mods/sh-menu) as Herdr drives it: every cx dies when its call returns. The menu and its list of agents are
// two popups of one mod in one runtime.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const stubs = await import(new URL("support/mod-stubs.js", import.meta.url));
const { during } = await import(new URL("support/live-cx.js", import.meta.url));
const H = globalThis.__herdsidianStubs.herdr;
const { state } = stubs;
const agent = (key, installed = true) => ({ key, name: key.toUpperCase(), icon: `icons/${key}.svg`, tint: true, installed, run: [key] });
const W = { known: null, asked: [], machine: null, checking: false };
Object.assign(H, {
  panes: () => [{ pane: "p1", tab: "b1", terminal: "t1" }], terminals: () => [{ address: "t1" }],
  spaces: () => [{ id: "s1", machine: W.machine, tabs: [{ id: "b1" }] }],
  keys: () => [{ section: "global", keys: "cmd-d", action: "pane.split:right" }],
  knownAgents: (options) => { W.asked.push(options); return W.known(); }, checking: () => W.checking,
});
globalThis.__herdsidianStubs["gpui-kit"].image = (path) => stubs.element("image", path);
const { default: Menu } = await import(new URL("mods/sh-menu/main.js", root));
const handler = (node, name) => node.calls.find(([n]) => n === name)?.[1].find((a) => typeof a === "function");
const texts = (node) => stubs.walk(node).flatMap((n) => n.kids.filter((c) => typeof c === "string"));

// One popup of the mod. Its props are the ones of the call that runs, as in Herdr.
async function show(props) {
  const errors = [], base = stubs.fakeCx();
  let focused = 0;
  base.sleep = () => Promise.resolve();
  base.focus_handle = () => ({ focus() { focused++; } });
  base.spawn = (task) => Promise.resolve().then(() => task(base)).catch((e) => { errors.push(e); });
  const view = new Menu();
  const as = (fn) => { state.props = props; return during(base, fn); };
  as((cx) => view.init({}, cx));
  await stubs.settle();
  const m = { view, errors, focused: () => focused };
  m.draw = () => as((cx) => view.render(cx));
  m.node = (id) => stubs.findById(m.draw(), id);
  m.press = (id) => as((cx) => m.node(id).onClick({}, cx));
  m.hover = async (id, inside = true) => { const f = handler(m.node(id), "on_hover"); as((cx) => f(inside, cx)); };
  m.key = (key, modifiers = {}) => { const f = handler(m.draw(), "on_key_down"); as((cx) => f({ key, modifiers }, cx)); };
  m.move = (bounds) => { const f = handler(m.draw(), "on_mouse_move"); as((cx) => f({ bounds }, cx)); };
  return m;
}

async function menu({ known = async () => [agent("claude"), agent("codex"), agent("grok", false)], machine = null, shared = {}, checking = false } = {}) {
  Object.assign(state, { shared, runs: [], overlays: [], closed: [], viewport: { width: 1400, height: 900 } });
  Object.assign(W, { known, machine, asked: [], checking });
  const m = await show({ tab: "pane", target: { pane: "p1", terminal: "t1" }, overlay: "menu" });
  m.list = () => show({ ...state.overlays.at(-1).spec.props, overlay: state.overlays.at(-1).id });
  return m;
}

test("a plain row closes the menu and runs its command, and shows its key", async () => {
  const m = await menu();
  assert.ok(texts(m.node("pm-split-right")).includes("⌘D"));
  m.press("pm-split-right");
  assert.deepEqual(state.closed, ["menu"]);
  assert.deepEqual(state.runs, [["pane.split", { direction: "right", pane: "p1" }]]);
  assert.deepEqual(m.errors, []);
});

test("a press on the agent row opens the installed agents beside the menu; one of them starts in the split and both popups close", async () => {
  const m = await menu();
  m.move({ x: 100, y: 50, width: 290, height: 300 });
  m.press("pm-agent-down");
  const { id, spec } = state.overlays[0];
  assert.deepEqual([spec.mod, spec.kind, spec.at.x], ["sh-menu", "popup", 390]);
  assert.deepEqual(state.runs, [], "nothing runs yet");
  const l = await m.list();
  assert.deepEqual(stubs.walk(l.draw()).map((n) => n.nodeId).filter((x) => x?.startsWith("pa-")), ["pa-claude", "pa-codex"]);
  l.press("pa-codex");
  assert.deepEqual(state.closed, [id, "menu"]);
  assert.deepEqual(state.runs, [["pane.split", { direction: "down", pane: "p1", argv: ["codex"] }]]);
  assert.deepEqual([...m.errors, ...l.errors], []);
});

test("the pointer that rests on the row opens the list, once; one that only crosses it does not; another row closes it", async () => {
  const m = await menu();
  m.hover("pm-agent-right");
  m.hover("pm-agent-right", false);
  await stubs.settle();
  assert.equal(state.overlays.length, 0, "it only crossed");
  m.hover("pm-agent-right");
  await stubs.settle();
  m.hover("pm-agent-right", false);
  m.hover("pm-agent-right");
  await stubs.settle();
  assert.equal(state.overlays.length, 1);
  m.hover("pm-agent-down");
  await stubs.settle();
  assert.equal(state.overlays.length, 2);
  assert.equal(state.overlays[1].spec.props.list.direction, "down");
  assert.deepEqual(state.closed, ["overlay-1"]);
  const before = m.focused();
  m.hover("pm-zoom");
  await stubs.settle();
  assert.equal(m.focused(), before + 1, "the keyboard is back in the menu");
  assert.deepEqual(state.closed, ["overlay-1", "overlay-2"]);
  assert.deepEqual(m.errors, []);
});

test("keys: down and right open the list, left closes it and gives the keyboard back, right opens it again, a number starts an agent", async () => {
  const m = await menu();
  m.key("down"); m.key("down"); m.key("right");
  const first = await m.list(), before = m.focused();
  first.key("left");
  assert.deepEqual(state.closed, ["overlay-1"]);
  await first.view.close();
  assert.equal(m.focused(), before + 1);
  m.key("right");
  assert.equal(state.overlays.length, 2);
  const second = await m.list();
  second.key("2", { platform: true });
  assert.deepEqual(state.runs, [], "a chord is not a number");
  second.key("2");
  assert.deepEqual(state.runs, [["pane.split", { direction: "right", pane: "p1", argv: ["codex"] }]]);
  await second.view.close();
  assert.equal(m.focused(), before + 1, "a start does not take the keyboard from the new pane");
});

test("right on a row without a list does nothing, and Enter runs the selected row", async () => {
  const m = await menu();
  m.key("right");
  assert.equal(state.overlays.length, 0);
  m.key("down"); m.key("enter");
  assert.deepEqual(state.runs, [["pane.split", { direction: "right", pane: "p1" }]]);
});

test("agents are looked for on the machine of the pane, and its last answer is kept apart", async () => {
  await menu({ machine: "box", shared: { "slate-herdr.agents": { "": [agent("claude")] } } });
  assert.deepEqual(W.asked, [{ on: "box" }]);
  assert.deepEqual(Object.keys(state.shared["slate-herdr.agents"]), ["", "box"]);
});

test("the last answer is used while Herdr checks, and stays when the check fails", async () => {
  const m = await menu({ known: () => Promise.reject(new Error("offline")), shared: { "slate-herdr.agents": { "": [agent("codex")] } } });
  m.press("pm-agent-right");
  assert.deepEqual(state.overlays[0].spec.props.list.agents.map((a) => a.key), ["codex"]);
});

test("the row says why it cannot open: still checking, none installed, not checked", async () => {
  for (const [known, word] of [[() => new Promise(() => {}), "…"], [async () => [agent("grok", false)], "none installed"], [() => Promise.reject(new Error("no")), "not checked"]]) {
    const m = await menu({ known });
    assert.ok(texts(m.node("pm-agent-right")).includes(word), word);
    m.press("pm-agent-right");
    assert.equal(state.overlays.length, 0);
    assert.deepEqual(state.closed, [], "the menu stays");
  }
});

test("an agent without an icon still has its row", async () => {
  const m = await menu({ known: async () => [{ ...agent("own"), icon: null }] });
  m.press("pm-agent-right");
  const l = await m.list();
  assert.ok(texts(l.node("pa-own")).includes("OWN"));
  assert.ok(!stubs.walk(l.draw()).some((n) => ["svg", "image"].includes(n.kind)));
});

test("the same answer again is not written again", async () => {
  const kept = { "": [agent("claude")] };
  await menu({ known: async () => [agent("claude")], shared: { "slate-herdr.agents": kept } });
  assert.equal(state.shared["slate-herdr.agents"], kept);
});

test("herdr-app check asks for no agents", async () => {
  await menu({ checking: true });
  assert.deepEqual(W.asked, []);
});

test("the layout uses this menu for terminals", () => {
  assert.equal(JSON.parse(readFileSync(new URL("layouts/slate-herdr.json", root), "utf8")).terminal_menu, "sh-menu");
});
