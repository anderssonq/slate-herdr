// R26 live cx for Wave B2 full width (AC-B2-FULL-4, 5): the Expand button of every module card header, the rail key and
// the sh-tabs toggle run through tests/support/live-cx.js. Each handler gets a cx that dies when the call returns, and a
// handler must also work with a cx that is already dead (it uses none). Contract: the Expand button has the element id
// "full-width"; pressing it runs the same commands, in the same order, as the rail "full" command (the key shift-cmd-M).
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });
const realConsoleError = console.error;
console.error = (...args) => { errors.push(new Error(`console.error: ${args.map(String).join(" ")}`)); };

const MODULES = ["files", "search", "changes", "git", "vault"];
const tree = ({ hidden = false, active = "files", full = false, size = 348 } = {}) => ({
  id: "root", type: "row",
  children: [
    { id: "sidebar", type: "column", size: { px: 268 }, children: [] },
    { id: "work", type: "column", hidden: full, children: [{ id: "tabs", type: "block" }] },
    { id: "side-panel", type: "row", hidden, size: { px: size }, children: [
      { id: "side-gutter-left", type: "row", hidden: !full, size: { px: 8 }, children: [] },
      { id: "side-body", type: "stack", active, children: MODULES.map((id) => ({ id, type: "block" })) },
      { id: "side-gutter", type: "row", children: [] },
    ] },
    { id: "rail", type: "block" },
  ],
});

let stubs;
async function kit() {
  if (stubs) return stubs;
  stubs = await load("tests/support/mod-stubs.js");
  const g = globalThis.__herdsidianStubs, h = g.herdr;
  h.theme = () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : `c:${String(k)}`) });
  h.spaces = () => [];
  h.panes = () => [];
  h.agents = () => [];
  h.focused = () => null;
  h.checking = () => false;
  h.window = () => ({ platform: "macos", titlebar: "none", fullscreen: false, visible: true });
  h.home = () => "/nowhere";
  h.appHome = () => "/nowhere/app";
  h.pickFolder = async () => null;
  h.watchFolder = () => Object.assign(new Promise(() => {}), { cancel() {} });
  g["gpui-base"].Button = { new: (id) => stubs.element("button", id) };
  return stubs;
}

// Mounts a mod with a cx that dies after each call, as the app gives it.
async function mount(modulePath, layout, shared = {}) {
  const k = await kit();
  k.state.layout = layout;
  k.state.runs = [];
  k.state.shared = { ...shared };
  const { during } = await load("tests/support/live-cx.js");
  const { default: Module } = await load(modulePath);
  const cx = k.fakeCx();
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  const view = new Module();
  if (typeof view.init === "function") during(cx, (c) => view.init({}, c));
  await k.settle();
  const draw = () => during(cx, (c) => view.render(c));
  return { ...k, during, cx, view, draw };
}

const button = (m, tree, id) => {
  const node = m.walk(tree).find((n) => n.nodeId === id);
  assert.ok(node?.onClick, `a clickable "${id}" is drawn; ids: ${JSON.stringify(m.walk(tree).map((n) => n.nodeId).filter(Boolean))}`);
  return node;
};
const callsOf = (node, name) => node.calls.filter(([n]) => n === name).map(([, a]) => a);

// What the key does on a tree: the rail "full" command, run on a fresh rail.
async function keyRoute(layout, shared = {}) {
  const m = await mount("mods/sh-rail/main.js", layout, shared);
  m.view.command("full");
  return { runs: m.state.runs, shared: m.state.shared };
}

for (const mod of MODULES) {
  test(`AC-B2-FULL-4 ${mod}: the card header has an Expand button (tip Full width) that does the same as the key, with a cx that dies`, async () => {
    const want = await keyRoute(tree({ size: 420 }));
    assert.ok(want.runs.length > 0, "control: the key route runs commands");
    const m = await mount(`mods/sh-${mod}/main.js`, tree({ size: 420, active: mod }));
    const node = button(m, m.draw(), "full-width");
    assert.deepEqual(callsOf(node, "tooltip"), [["Full width"]]);
    m.during(m.cx, (c) => node.onClick({}, c));
    assert.deepEqual(m.state.runs, want.runs, "the same commands, in the same order, as the key");
    assert.deepEqual(m.state.shared["slate-herdr.full"], want.shared["slate-herdr.full"], "the same record as the key");
    assert.deepEqual(m.state.runs.map(([n]) => n), ["layout.show", "layout.resize", "layout.hide"]);
  });

  test(`AC-B2-FULL-4 ${mod}: the Expand button survives a dead cx (a handler that kept an old cx and the app threw "stale context")`, async () => {
    const m = await mount(`mods/sh-${mod}/main.js`, tree({ size: 420, active: mod }));
    const node = button(m, m.draw(), "full-width");
    errors.length = 0;
    m.during(m.cx, (c) => node.onClick({}, c));
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(m.state.runs.length, 3, "the route ran");
    assert.deepEqual(errors.map((e) => String(e?.message ?? e)).filter((s) => /stale context/i.test(s)), [], "no stale-context error after the call returned");
    assert.deepEqual(errors, [], "no unhandled rejection, console error or failed spawn");
  });

  test(`AC-B2-FULL-4 ${mod}: while full width is on the button says Restore width, and a press restores the recorded width`, async () => {
    const m = await mount(`mods/sh-${mod}/main.js`, tree({ full: true, size: 1400, active: mod }), { "slate-herdr.full": { px: 380 } });
    const node = button(m, m.draw(), "full-width");
    assert.deepEqual(callsOf(node, "tooltip"), [["Restore width"]]);
    m.during(m.cx, (c) => node.onClick({}, c));
    assert.deepEqual(m.state.runs, [["layout.show", { id: "work" }], ["layout.hide", { id: "side-gutter-left" }], ["layout.resize", { id: "side-panel", px: 380 }]]);
    assert.equal(m.state.shared["slate-herdr.full"] ?? null, null);
  });

  test(`AC-B2-FULL-1 ${mod}: the Expand button never sends a command for the left sidebar`, async () => {
    for (const full of [false, true]) {
      const m = await mount(`mods/sh-${mod}/main.js`, tree({ full, size: full ? 1400 : 420, active: mod }), { "slate-herdr.full": { px: 380 } });
      m.during(m.cx, (c) => button(m, m.draw(), "full-width").onClick({}, c));
      assert.doesNotMatch(JSON.stringify(m.state.runs), /"sidebar"|sheet-left-margin/, `full=${full}`);
    }
  });
}

test("AC-B2-FULL-4 the rail key (command full) twice on a gutter tree: on, then off with the recorded width", async () => {
  const m = await mount("mods/sh-rail/main.js", tree({ size: 400 }));
  m.view.command("full");
  assert.deepEqual(m.state.runs, [["layout.show", { id: "side-gutter-left" }], ["layout.resize", { id: "side-panel", weight: 1 }], ["layout.hide", { id: "work" }]]);
  assert.deepEqual(m.state.shared["slate-herdr.full"], { px: 400 });
  m.state.runs = [];
  m.state.layout = tree({ full: true, size: 1400 });
  m.view.command("full");
  assert.deepEqual(m.state.runs, [["layout.show", { id: "work" }], ["layout.hide", { id: "side-gutter-left" }], ["layout.resize", { id: "side-panel", px: 400 }]]);
  assert.equal(m.state.shared["slate-herdr.full"] ?? null, null);
});

test("AC-B2-FULL-5 rail buttons, handlers run with a cx that dies: another module selects only; the shown module leaves full width and hides", async () => {
  const m = await mount("mods/sh-rail/main.js", tree({ full: true, size: 1400, active: "git" }), { "slate-herdr.full": { px: 400 } });
  // R47: a module button has no on_click; a click is a press on the button and a window release without moving (R32).
  const clickRail = (id) => {
    const tree = m.draw();
    const on = (node, name) => node.calls.find(([n]) => n === name)?.[1].find((x) => typeof x === "function");
    const ev = (extra) => ({ position: { x: 24, y: 100 }, ...extra });
    const press = on(m.walk(tree).find((n) => n.nodeId === `rail-${id}`), "on_mouse_down");
    const release = on(m.walk(tree)[0], "on_window_mouse_up");
    assert.ok(press && release, `rail-${id} has a press and the rail root a window release`);
    m.during(m.cx, (c) => press(ev({ button: "left", click_count: 1, pressed_button: "left" }), c));
    m.during(m.cx, (c) => release(ev({ button: "left", click_count: 1 }), c));
  };
  clickRail("files");
  assert.deepEqual(m.state.runs, [["layout.select", { stack: "side-body", child: "files" }]]);
  assert.deepEqual(m.state.shared["slate-herdr.full"], { px: 400 }, "the record stays");
  m.state.runs = [];
  clickRail("git");
  assert.deepEqual(m.state.runs, [["layout.show", { id: "work" }], ["layout.hide", { id: "side-gutter-left" }], ["layout.resize", { id: "side-panel", px: 400 }], ["layout.hide", { id: "side-panel" }]]);
  assert.equal(m.state.shared["slate-herdr.full"] ?? null, null, "the record clears");
});

test("AC-B2-FULL-5 the sh-tabs toggle, run with a cx that dies, leaves full width (work, gutter, size) then hides the panel", async () => {
  const m = await mount("mods/sh-tabs/main.js", tree({ full: true, size: 1400 }), { "slate-herdr.full": { px: 400 } });
  m.during(m.cx, (c) => button(m, m.draw(), "side-panel-toggle").onClick({}, c));
  assert.deepEqual(m.state.runs, [["layout.show", { id: "work" }], ["layout.hide", { id: "side-gutter-left" }], ["layout.resize", { id: "side-panel", px: 400 }], ["layout.hide", { id: "side-panel" }]]);
  assert.equal(m.state.shared["slate-herdr.full"] ?? null, null);
});
