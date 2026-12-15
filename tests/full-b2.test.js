// Wave B2 full width: AC-B2-FULL-1..5 (ADR-0009, rulings R32 and R34). Pure route in lib/panel.js, the layout file, the shared
// toggleFull in lib/full.js, and the Expand button of lib/ui.js moduleHeader.
// Contracts the code author must meet (the plan fixes the behavior; these names are the assumed shapes):
//   layouts/slate-herdr.json: side-panel.max >= 10000; children side-gutter-left, side-body, side-gutter; side-gutter-left is
//     { type "row", children [], size { px: 8 }, hidden: true } with no own background.
//   panelState(tree).gutter: true when the node side-gutter-left exists.
//   routeFull(state, record), gutter tree, on:  [show side-panel when hidden], show side-gutter-left, resize side-panel weight 1, hide work.
//                                         off: show work, hide side-gutter-left, resize side-panel px clamp(record.px, 280, 900).
//   A tree without the gutter node gives the old commands. No command ever names `sidebar` or `sheet-left-margin`.
//   headerInset({ full, sidebarHidden, platform, titlebar, fullscreen, lights, zoom }) -> px (16 floor).
//   lib/full.js: fullOn(), toggleFull(), fullProps() = { on, onToggle }.
//   moduleHeader(t, { ..., full: { on, onToggle } }): last element is the Expand button, element id "full-width",
//     tooltip and accessibility label "Full width" / "Restore width", icon expand.svg / restore.svg, 28 px, onClick -> onToggle(e, cx).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const source = (rel) => readFileSync(new URL(rel, root), "utf8");

const MODULES = ["files", "search", "changes", "git", "vault"];
const HIDE = ["layout.hide", { id: "side-panel" }];
const SHOW = ["layout.show", { id: "side-panel" }];
const GUTTER_ON = ["layout.show", { id: "side-gutter-left" }];
const GUTTER_OFF = ["layout.hide", { id: "side-gutter-left" }];
const WORK_ON = ["layout.show", { id: "work" }];
const WORK_OFF = ["layout.hide", { id: "work" }];
const WIDE = ["layout.resize", { id: "side-panel", weight: 1 }];
const px = (n) => ["layout.resize", { id: "side-panel", px: n }];

// A layout() tree as Herdr gives it. gutter: false is the old installed layout (no left gutter node).
const tree = ({ hidden = false, active = "files", full = false, size = 348, gutter = true, sidebarPx = 268 } = {}) => ({
  id: "root", type: "row",
  children: [
    { id: "sidebar", type: "column", size: { px: sidebarPx }, children: [] },
    { id: "work", type: "column", hidden: full, children: [] },
    { id: "side-panel", type: "row", hidden, size: { px: size }, children: [
      ...(gutter ? [{ id: "side-gutter-left", type: "row", hidden: !full, size: { px: 8 }, children: [] }] : []),
      { id: "side-body", type: "stack", active, children: MODULES.map((id) => ({ id, type: "block" })) },
      { id: "side-gutter", type: "row", children: [] },
    ] },
    { id: "rail", type: "block" },
  ],
});

const find = (n, id) => (n.id === id ? n : (n.children ?? []).map((c) => find(c, id)).find(Boolean));
// Applies layout commands to a copy of the tree, as Herdr does.
function apply(treeIn, commands) {
  const next = JSON.parse(JSON.stringify(treeIn));
  for (const [name, args] of commands) {
    const node = find(next, args.id ?? args.stack);
    if (!node) throw new Error(`command names a node that is not in the tree: ${JSON.stringify([name, args])}`);
    if (name === "layout.select") node.active = args.child;
    else if (name === "layout.show") node.hidden = false;
    else if (name === "layout.hide") node.hidden = true;
    else if (name === "layout.resize") node.size = args.px ? { px: args.px } : { weight: args.weight };
    else throw new Error(`unexpected command ${name}`);
  }
  return next;
}
const names = (commands) => JSON.stringify(commands);

// ---- AC-B2-FULL-1: the left sidebar is never part of the route ----

test("AC-B2-FULL-1 no full-width command names `sidebar` or `sheet-left-margin` (every route, every tree, shown or hidden, full or not)", async () => {
  const { panelState, routeFull, routeToggle, routeModule, moduleCommands, toggleCommands } = await load("lib/panel.js");
  for (const gutter of [true, false]) for (const hidden of [true, false]) for (const full of [true, false]) for (const sidebarPx of [268, 76]) {
    const state = panelState(tree({ gutter, hidden, full, sidebarPx, size: 500 }));
    const record = { px: 420 };
    const all = [
      routeFull(state, full ? record : null).commands,
      routeToggle(state, record),
      toggleCommands(state, record).commands,
      ...MODULES.flatMap((m) => [routeModule(state, m, record), moduleCommands(state, m, record).commands]),
    ];
    for (const commands of all) {
      assert.doesNotMatch(names(commands), /"sidebar"|sheet-left-margin/, `gutter=${gutter} hidden=${hidden} full=${full} sidebarPx=${sidebarPx}`);
    }
  }
});

test("AC-B2-FULL-1 the sidebar node is unchanged after full on and after full off, folded (76) or expanded (268)", async () => {
  const { panelState, routeFull } = await load("lib/panel.js");
  for (const sidebarPx of [268, 76]) {
    const start = tree({ sidebarPx });
    const on = apply(start, routeFull(panelState(start), null).commands);
    assert.deepEqual(find(on, "sidebar"), find(start, "sidebar"), `after on, sidebarPx=${sidebarPx}`);
    const off = apply(on, routeFull(panelState(on), { px: 348 }).commands);
    assert.deepEqual(find(off, "sidebar"), find(start, "sidebar"), `after off, sidebarPx=${sidebarPx}`);
  }
});

test("AC-B2-FULL-1 lib/panel.js and lib/full.js never write the sidebar id (a test pins what the unproven G4 cause cannot be)", () => {
  for (const file of ["lib/panel.js", "lib/full.js"]) {
    const src = source(file);
    assert.doesNotMatch(src, /["'`]sidebar["'`]/, `${file} names the sidebar`);
    assert.doesNotMatch(src, /sheet-left-margin/, `${file} names sheet-left-margin`);
  }
});

// ---- AC-B2-FULL-3: max 10000 and the left gutter node ----

const layoutFile = () => JSON.parse(source("layouts/slate-herdr.json"));
const nodes = (n, out = []) => { out.push(n); for (const c of n.children ?? []) nodes(c, out); return out; };

test("AC-B2-FULL-3 the layout file has side-panel max >= 10000 (the max clamp left a band of the clear root, G1)", () => {
  const panel = nodes(layoutFile()).find((n) => n.id === "side-panel");
  assert.ok(panel.max >= 10000, `side-panel.max is ${panel.max}`);
  assert.equal(panel.min, 280);
});

test("AC-B2-FULL-3 side-panel holds side-gutter-left (8 px row, hidden at start, no own background), then side-body, then side-gutter", () => {
  const panel = nodes(layoutFile()).find((n) => n.id === "side-panel");
  assert.deepEqual(panel.children.map((c) => c.id), ["side-gutter-left", "side-body", "side-gutter"]);
  const left = panel.children[0];
  assert.equal(left.type, "row");
  assert.deepEqual(left.children, []);
  assert.deepEqual(left.size, { px: 8 });
  assert.equal(left.hidden, true, "shown only in full width");
  assert.equal("background" in left, false, "the side-panel tint shows through, so the gutter pixels equal normal mode (AC-B2-FULL-2)");
});

test("AC-B2-FULL-3 an old layout tree without side-gutter-left is read as gutter false; the new tree as gutter true", async () => {
  const { panelState } = await load("lib/panel.js");
  assert.equal(panelState(tree({ gutter: false })).gutter, false);
  assert.equal(panelState(tree({ gutter: true })).gutter, true);
  assert.equal(panelState(tree({ gutter: true, full: true })).full, true);
});

test("AC-B2-FULL-3 routeFull on (gutter tree): show the left gutter, give the panel all the weight, hide work; record the px", async () => {
  const { panelState, routeFull } = await load("lib/panel.js");
  const out = routeFull(panelState(tree({ size: 420 })), null);
  assert.deepEqual(out.commands, [GUTTER_ON, WIDE, WORK_OFF]);
  assert.deepEqual(out.record, { px: 420 });
});

test("AC-B2-FULL-3 routeFull on with the panel hidden shows the panel first", async () => {
  const { panelState, routeFull } = await load("lib/panel.js");
  const out = routeFull(panelState(tree({ hidden: true, size: 348 })), null);
  assert.deepEqual(out.commands, [SHOW, GUTTER_ON, WIDE, WORK_OFF]);
  assert.deepEqual(out.record, { px: 348 });
});

test("AC-B2-FULL-3 routeFull off (gutter tree): work back, left gutter hidden, panel back to the recorded px, record cleared", async () => {
  const { panelState, routeFull } = await load("lib/panel.js");
  const out = routeFull(panelState(tree({ full: true, size: 1400 })), { px: 420 });
  assert.deepEqual(out.commands, [WORK_ON, GUTTER_OFF, px(420)]);
  assert.equal(out.record, null);
});

test("AC-B2-FULL-3 restoring uses the recorded px clamped to [280, new side-panel max 10000] (U-B2-2: a drag past 900 is kept); no usable record gives 348", async () => {
  const { panelState, routeFull } = await load("lib/panel.js");
  const state = panelState(tree({ full: true, size: 1400 }));
  assert.deepEqual(routeFull(state, { px: 50000 }).commands[2], px(10000));
  assert.deepEqual(routeFull(state, { px: 1100 }).commands[2], px(1100));
  assert.deepEqual(routeFull(state, { px: 901 }).commands[2], px(901));
  assert.deepEqual(routeFull(state, { px: 100 }).commands[2], px(280));
  assert.deepEqual(routeFull(state, { px: 612 }).commands[2], px(612));
  for (const record of [null, undefined, {}, { px: undefined }, { px: "400" }, { px: NaN }]) {
    assert.deepEqual(routeFull(state, record).commands[2], px(348), String(JSON.stringify(record)));
  }
});

test("AC-B2-FULL-3 the old tree without the gutter keeps the old commands (no side-gutter-left in any of them)", async () => {
  const { panelState, routeFull } = await load("lib/panel.js");
  const old = (o) => panelState(tree({ gutter: false, ...o }));
  assert.deepEqual(routeFull(old({ size: 348 }), null).commands, [WIDE, WORK_OFF]);
  assert.deepEqual(routeFull(old({ hidden: true }), null).commands, [SHOW, WIDE, WORK_OFF]);
  assert.deepEqual(routeFull(old({ full: true }), { px: 420 }).commands, [WORK_ON, px(420)]);
});

test("AC-B2-FULL-3 on then off applied to a gutter tree: the left gutter shows only while full, the panel gets its width back", async () => {
  const { panelState, routeFull } = await load("lib/panel.js");
  const start = tree({ size: 380 });
  assert.equal(find(start, "side-gutter-left").hidden, true);
  const on = apply(start, routeFull(panelState(start), null).commands);
  assert.equal(find(on, "side-gutter-left").hidden, false, "shown in full width");
  assert.equal(panelState(on).full, true);
  assert.deepEqual(find(on, "side-panel").size, { weight: 1 });
  const off = apply(on, routeFull(panelState(on), { px: 380 }).commands);
  assert.equal(find(off, "side-gutter-left").hidden, true, "hidden again");
  assert.equal(panelState(off).full, false);
  assert.deepEqual(find(off, "side-panel").size, { px: 380 });
});

test("AC-B2-FULL-3 routeToggle while full (gutter tree): leave full width first, hide the left gutter, then hide the panel", async () => {
  const { panelState, routeToggle } = await load("lib/panel.js");
  const state = panelState(tree({ full: true, size: 1400 }));
  assert.deepEqual(routeToggle(state, { px: 420 }), [WORK_ON, GUTTER_OFF, px(420), HIDE]);
});

// ---- AC-B2-FULL-5: switching module and the rail key keep the Wave A routes ----

test("AC-B2-FULL-5 in full width, another module is a select only; the left gutter and the work area are not touched", async () => {
  const { panelState, routeModule, moduleCommands } = await load("lib/panel.js");
  const state = panelState(tree({ full: true, active: "git", size: 1400 }));
  for (const m of MODULES.filter((x) => x !== "git")) {
    assert.deepEqual(routeModule(state, m, { px: 400 }), [["layout.select", { stack: "side-body", child: m }]], m);
    assert.equal(moduleCommands(state, m, { px: 400 }).clearFull, false, m);
  }
});

test("AC-B2-FULL-5 in full width, the rail key of the shown module leaves full width (work, gutter, size) and hides the panel; the record clears", async () => {
  const { panelState, routeModule, moduleCommands } = await load("lib/panel.js");
  const state = panelState(tree({ full: true, active: "git", size: 1400 }));
  const expected = [WORK_ON, GUTTER_OFF, px(400), HIDE];
  assert.deepEqual(routeModule(state, "git", { px: 400 }), expected);
  const out = moduleCommands(state, "git", { px: 400 });
  assert.deepEqual(out.commands, expected);
  assert.equal(out.clearFull, true);
});

test("AC-B2-FULL-5 not in full width, the Wave A routes are unchanged on a gutter tree (hide / select / select+show)", async () => {
  const { panelState, routeModule } = await load("lib/panel.js");
  const select = (child) => ["layout.select", { stack: "side-body", child }];
  assert.deepEqual(routeModule(panelState(tree({ active: "git" })), "git"), [HIDE]);
  assert.deepEqual(routeModule(panelState(tree({ active: "git" })), "files"), [select("files")]);
  assert.deepEqual(routeModule(panelState(tree({ hidden: true, active: "git" })), "files"), [select("files"), SHOW]);
});

// ---- headerInset (plan B2.2) ----

test("AC-B2-FULL-3 headerInset clears the window buttons only with full width, a hidden left sidebar, macOS and no title bar", async () => {
  const { headerInset } = await load("lib/panel.js");
  const base = { full: true, sidebarHidden: true, platform: "macos", titlebar: "none", fullscreen: false, lights: [16, 13], zoom: 1 };
  assert.equal(headerInset(base), 80, "(16 + 64) / 1");
  assert.equal(headerInset({ ...base, zoom: 1.25 }), 64);
  assert.equal(headerInset({ ...base, lights: [0, 0] }), 64, "max(16, 64)");
  assert.equal(headerInset({ ...base, lights: [-100, 0] }), 16, "the floor is 16");
  for (const off of [{ full: false }, { sidebarHidden: false }, { platform: "linux" }, { titlebar: "system" }, { fullscreen: true }, { lights: undefined }]) {
    assert.equal(headerInset({ ...base, ...off }), 16, JSON.stringify(off));
  }
  assert.equal(headerInset(undefined), 16);
  assert.equal(headerInset({ ...base, zoom: 0 }), 80, "an unusable zoom counts as 1");
});

// ---- lib/full.js: one path for the key and the button (ADR-0009) ----

async function fullKit() {
  const stubs = await load("tests/support/mod-stubs.js");
  stubs.state.runs = [];
  stubs.state.shared = {};
  const full = await load("lib/full.js");
  const panel = await load("lib/panel.js");
  return { ...stubs, full, panel };
}

test("AC-B2-FULL-4 fullOn() reads work.hidden from layout()", async () => {
  const k = await fullKit();
  k.state.layout = tree({ full: false });
  assert.equal(k.full.fullOn(), false);
  k.state.layout = tree({ full: true });
  assert.equal(k.full.fullOn(), true);
});

test("AC-B2-FULL-4 toggleFull() runs the routeFull commands in order in one turn and stores the record under FULL_KEY", async () => {
  const k = await fullKit();
  k.state.layout = tree({ size: 420 });
  k.full.toggleFull();
  assert.deepEqual(k.state.runs, [GUTTER_ON, WIDE, WORK_OFF]);
  assert.deepEqual(k.state.shared[k.panel.FULL_KEY], { px: 420 });
  k.state.runs = [];
  k.state.layout = apply(tree({ size: 420 }), [GUTTER_ON, WIDE, WORK_OFF]);
  k.full.toggleFull();
  assert.deepEqual(k.state.runs, [WORK_ON, GUTTER_OFF, px(420)]);
  assert.equal(k.state.shared[k.panel.FULL_KEY] ?? null, null, "the record is cleared on the second press");
});

test("AC-B2-FULL-4 toggleFull() on the old tree (no gutter) gives the old commands", async () => {
  const k = await fullKit();
  k.state.layout = tree({ gutter: false });
  k.full.toggleFull();
  assert.deepEqual(k.state.runs, [WIDE, WORK_OFF]);
});

test("AC-B2-FULL-4 fullProps() = { on, onToggle }; onToggle is toggleFull and uses no cx (a dead one is fine)", async () => {
  const k = await fullKit();
  k.state.layout = tree({ full: true, size: 1400 });
  k.state.shared[k.panel.FULL_KEY] = { px: 400 };
  const props = k.full.fullProps();
  assert.equal(props.on, true);
  assert.equal(typeof props.onToggle, "function");
  const dead = new Proxy({}, { get: (_t, key) => { throw new Error(`stale context: cx.${String(key)}`); } });
  props.onToggle({}, dead);
  assert.deepEqual(k.state.runs, [WORK_ON, GUTTER_OFF, px(400)]);
  k.state.layout = tree({ full: false });
  assert.equal(k.full.fullProps().on, false);
});

// ---- AC-B2-FULL-4: the Expand button of moduleHeader ----

async function uiKit() {
  const stubs = await load("tests/support/mod-stubs.js");
  const g = globalThis.__herdsidianStubs;
  g.herdr.theme = () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : `c:${String(k)}`) });
  g["gpui-base"].Button = { new: (id) => stubs.element("button", id) };
  const ui = await load("lib/ui.js");
  return { ...stubs, ui, t: g.herdr.theme() };
}
const callsOf = (node, name) => node.calls.filter(([n]) => n === name).map(([, a]) => a);
const sized = (node, n) => callsOf(node, "size").some(([v]) => v === n) || (callsOf(node, "h").some(([v]) => v === n) && callsOf(node, "w").some(([v]) => v === n));

test("AC-B2-FULL-4 moduleHeader with `full` ends with an Expand button: id full-width, 28 px, tip Full width, expand icon", async () => {
  const { ui, walk, t } = await uiKit();
  let pressed = 0;
  const own = ui.Button("own", t, { icon: "mods/sh-files/new.svg", tip: "Own", size: "md", variant: "ghost", onClick: () => {} });
  const header = ui.moduleHeader(t, { name: "Files", context: "x", buttons: [own], full: { on: false, onToggle: () => { pressed++; } } });
  const clickable = walk(header).filter((n) => n.onClick);
  assert.deepEqual(clickable.map((n) => n.nodeId), ["own", "full-width"], "the module's buttons first, Expand last");
  const expand = clickable[1];
  assert.ok(sized(expand, 28), "28 x 28");
  assert.deepEqual(callsOf(expand, "tooltip"), [["Full width"]]);
  assert.ok(walk(expand).some((n) => n.kind === "svg" && /expand\.svg$/.test(n.arg)), "the expand icon");
  expand.onClick({}, {});
  assert.equal(pressed, 1);
});

test("AC-B2-FULL-4 while full width is on the Expand button says Restore width and draws the restore icon", async () => {
  const { ui, walk, t } = await uiKit();
  const header = ui.moduleHeader(t, { name: "Git", context: "", buttons: [], full: { on: true, onToggle: () => {} } });
  const expand = walk(header).find((n) => n.nodeId === "full-width");
  assert.ok(expand, "the button is drawn");
  assert.deepEqual(callsOf(expand, "tooltip"), [["Restore width"]]);
  assert.ok(walk(expand).some((n) => n.kind === "svg" && /restore\.svg$/.test(n.arg)), "the restore icon");
});

test("AC-B2-FULL-4 moduleHeader without `full` has no Expand button (AC-MOD-4 rule kept for callers that pass none)", async () => {
  const { ui, walk, t } = await uiKit();
  const header = ui.moduleHeader(t, { name: "Files", context: "x", buttons: [] });
  assert.equal(walk(header).some((n) => n.nodeId === "full-width"), false);
});

test("AC-B2-FULL-4 moduleHeader takes `inset` as the left padding of the header", async () => {
  const { ui, t } = await uiKit();
  const header = ui.moduleHeader(t, { name: "Files", context: "", buttons: [], inset: 80 });
  assert.ok(callsOf(header, "pl").some(([v]) => v === 80), "pl(80)");
  const plain = ui.moduleHeader(t, { name: "Files", context: "", buttons: [] });
  assert.ok(callsOf(plain, "pl").some(([v]) => v === 16), "pl(16) by default");
});
