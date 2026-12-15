// AC-B3-RAIL-1, 4, 5 on the real rail view (Wave B3, feedback 2): press-and-move with the mouse events Herdr really sends
// (probe P-B3-1, ruling R47). Every handler is called through during(), so a cx kept after its call throws ("stale context", R26).
// CONTRACT (R47):
//   each module button is an element with the id "rail-<module>"; the sidebar toggle is "rail-toggle". A module button has
//   on_mouse_down("left") and NO on_click (the release runs the click, so a drag cannot also click).
//   press       on_mouse_down("left") on the button: stores { id, y = e.position.y }, runs nothing.
//   move        on_window_mouse_move on the rail ROOT (e.position, e.pressed_button "left"): below ~4 px from the press y
//               nothing happens; past it the target index is read from the position (window px).
//   release     on_window_mouse_up("left") on the rail ROOT (the pressed button gets no up): the threshold was never passed =
//               a click that routes once as before; passed over another module button = reorder (no route); passed over the
//               same button, in a gap, or outside the rail or the window = nothing. The state is always cleared.
// Geometry (R49): read from the mod, lib/rail-order.js RAIL_GEOMETRY = { width, top, button, pitch }, never hard-coded here. Events carry
// position (window px) and local_position (relative to the rail root); the mod uses local_position. Slot i spans
// top + i*pitch .. + pitch, so the gap under a button belongs to that button. A local y above the first slot, below the last module
// (the toggle, empty space) or a local x outside 0..width is no target. Past the threshold, coming back and releasing on the same
// button is neither a click nor a reorder (R49).
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

const MODULES = ["files", "search", "changes", "git", "vault"];
const KEY = "slate-herdr.rail-order";
// Geometry comes from the mod (lib/rail-order.js RAIL_GEOMETRY = { width, top, button, pitch }), not from numbers in the tests.
// Events carry both position (window px, offset by the title bar and the rail's x) and local_position (relative to the rail root).
let G = null;
const WIN_X = 1000, WIN_Y = 28;
const centerY = (i) => G.top + G.button / 2 + i * G.pitch;
const gapAfter = (i) => G.top + i * G.pitch + G.button + (G.pitch - G.button) / 2;
const ev = (x, y, extra = {}) => ({ position: { x: WIN_X + x, y: WIN_Y + y }, local_position: { x, y }, ...extra });
// A settle that polls: waits until commands, stores and writes stop changing for a few turns (no fixed sleep).
async function quiet(probe) {
  let last = null, same = 0;
  for (let i = 0; i < 400 && same < 4; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    const now = JSON.stringify(probe());
    same = now === last ? same + 1 : 0;
    last = now;
  }
}

const tree = ({ hidden = false, active = "files", modules = MODULES } = {}) => ({
  id: "root", type: "row",
  children: [
    { id: "sidebar", type: "column", children: [] },
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden, size: { px: 348 }, children: [
      { id: "side-body", type: "stack", active, children: modules.map((id) => ({ id, type: "block" })) },
      { id: "side-gutter", type: "row", children: [] },
    ] },
    { id: "rail", type: "block" },
  ],
});

let focusedNow = null, sets = [];
async function kit() {
  const stubs = await load("tests/support/mod-stubs.js");
  const { during } = await load("tests/support/live-cx.js");
  const h = globalThis.__herdsidianStubs.herdr;
  h.theme = () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : `c:${String(k)}`) });
  h.focused = () => focusedNow;
  h.appHome = () => "/fake/app-home";
  h.checking = () => false;
  h.window = () => ({ platform: "macos" });
  h.spaces = () => [];
  h.setShared = (key, value) => { sets.push([key, JSON.parse(JSON.stringify(value ?? null))]); stubs.state.shared[key] = value; };
  const { default: Rail } = await load("mods/sh-rail/main.js");
  G = (await load("lib/rail-order.js")).RAIL_GEOMETRY;
  assert.ok(G && G.pitch > G.button && G.width > 0, "lib/rail-order.js exports RAIL_GEOMETRY { width, top, button, pitch }");
  return { ...stubs, during, Rail };
}

async function mount({ layout = tree(), stored, focus = null, exec } = {}) {
  const k = await kit();
  focusedNow = focus; sets = [];
  k.state.layout = layout; k.state.commands = []; k.state.runs = []; k.state.shared = stored === undefined ? {} : { [KEY]: stored };
  k.state.exec = exec ?? (async () => ({ code: 0, stdout: "", stderr: "" }));
  const settle = () => quiet(() => [k.state.runs, sets, k.state.shared]);
  const base = k.fakeCx();
  const view = new k.Rail();
  k.during(base, (cx) => view.init({}, cx));
  await settle();
  const draw = () => k.during(base, (cx) => view.render(cx));
  const nodes = () => k.walk(draw());
  const byId = (id) => nodes().find((n) => n.nodeId === id);
  const order = () => nodes().map((n) => n.nodeId).filter((id) => /^rail-/.test(id ?? "") && id !== "rail-toggle").map((id) => id.slice(5));
  const handler = (node, name, button) => {
    const call = node?.calls.find(([n, a]) => n === name && (button === undefined || a[0] === button));
    return call?.[1].find((x) => typeof x === "function");
  };
  const call = async (fn, event) => { k.during(base, (cx) => fn(event, cx)); await settle(); };
  const down = async (id, y) => {
    const fn = handler(byId(`rail-${id}`), "on_mouse_down", "left");
    assert.ok(fn, `rail-${id} has on_mouse_down("left")`);
    await call(fn, ev(24, y, { button: "left", click_count: 1, pressed_button: "left" }));
  };
  const move = async (y, pressed = "left", x = 24) => {
    const fn = handler(nodes()[0], "on_window_mouse_move");
    assert.ok(fn, "the rail root has on_window_mouse_move");
    await call(fn, ev(x, y, { pressed_button: pressed }));
  };
  const up = async (y, x = 24) => {
    const fn = handler(nodes()[0], "on_window_mouse_up", "left");
    assert.ok(fn, 'the rail root has on_window_mouse_up("left")');
    await call(fn, ev(x, y, { button: "left", click_count: 1 }));
  };
  const at = (id) => centerY(order().indexOf(id));
  // A plain click: press and release at the same point.
  const click = async (id) => { const y = at(id); await down(id, y); await up(y); };
  // A drag from `from` to `to` (ids of the order as drawn now): press, move in steps, release over the target.
  const drag = async (from, to) => {
    const y0 = at(from), y1 = at(to);
    await down(from, y0);
    for (const f of [0.25, 0.5, 0.75, 1]) await move(Math.round(y0 + (y1 - y0) * f));
    await up(y1);
  };
  return { ...k, settle, view, draw, nodes, byId, order, down, move, up, click, drag, at, handler, base };
}

const words = (k, node) => k.walk(node).flatMap((n) => n.kids.filter((c) => typeof c === "string"));

test("AC-B3-RAIL-1 the rail draws the modules in the default order when nothing is stored", async () => {
  const r = await mount();
  assert.deepEqual(r.order(), MODULES);
});

test("AC-B3-RAIL-1 press on one module button, move onto another, release: the pressed button takes the target's place", async () => {
  const r = await mount();
  await r.drag("vault", "files");
  assert.deepEqual(r.order(), ["vault", "files", "search", "changes", "git"]);
  await r.drag("files", "git");
  assert.deepEqual(r.order(), ["vault", "search", "changes", "git", "files"]);
});

test("AC-B3-RAIL-1 the target comes from the pointer position: a jump straight to the target button reorders too", async () => {
  const r = await mount();
  await r.down("git", centerY(3));
  await r.move(centerY(1));
  await r.up(centerY(1));
  assert.deepEqual(r.order(), ["files", "git", "search", "changes", "vault"]);
});

test("AC-B3-RAIL-1 the sidebar toggle stays last and is not a target: a release past the last module changes nothing", async () => {
  const r = await mount();
  await r.drag("files", "git");
  const ids = r.nodes().map((n) => n.nodeId).filter((id) => /^rail-/.test(id ?? ""));
  assert.equal(ids[ids.length - 1], "rail-toggle");
  const before = r.order();
  await r.down("files", r.at("files"));
  await r.move(centerY(5));
  await r.up(centerY(5));
  assert.deepEqual(r.order(), before);
});

test("AC-B3-RAIL-1 a release on another button stores the order once, at the release, in setShared", async () => {
  const r = await mount();
  await r.down("git", centerY(3));
  await r.move(centerY(2));
  await r.move(centerY(1));
  assert.deepEqual(sets, [], "nothing is stored while the pointer moves");
  await r.up(centerY(1));
  assert.deepEqual(sets, [[KEY, ["files", "git", "search", "changes", "vault"]]]);
});

test("AC-B3-RAIL-2 a press and release at one point is a click: it routes as before", async () => {
  const hiddenOn = await mount({ layout: tree({ hidden: true, active: "files" }) });
  await hiddenOn.click("git");
  assert.deepEqual(hiddenOn.state.runs, [["layout.select", { stack: "side-body", child: "git" }], ["layout.show", { id: "side-panel" }]]);
  const shownSame = await mount({ layout: tree({ hidden: false, active: "git" }) });
  await shownSame.click("git");
  assert.deepEqual(shownSame.state.runs, [["layout.hide", { id: "side-panel" }]]);
  const shownOther = await mount({ layout: tree({ hidden: false, active: "files" }) });
  await shownOther.click("vault");
  assert.deepEqual(shownOther.state.runs, [["layout.select", { stack: "side-body", child: "vault" }]]);
  assert.deepEqual(sets, [], "a click stores no order");
});

test("AC-B3-RAIL-2 a module button has no on_click of its own (the release runs the click, so a drag cannot also click)", async () => {
  const r = await mount();
  for (const id of MODULES) assert.equal(r.byId(`rail-${id}`).onClick, null, id);
});

test("AC-B3-RAIL-2 a 2 px jitter between press and release is still a click", async () => {
  const r = await mount({ layout: tree({ hidden: true, active: "files" }) });
  await r.down("git", centerY(3));
  await r.move(centerY(3) + 2);
  await r.move(centerY(3) - 1);
  await r.up(centerY(3) + 2);
  assert.deepEqual(r.state.runs, [["layout.select", { stack: "side-body", child: "git" }], ["layout.show", { id: "side-panel" }]]);
  assert.deepEqual(r.order(), MODULES);
  assert.deepEqual(sets, []);
});

test("AC-B3-RAIL-2 a move past the threshold that stays on the same button is neither a click nor a reorder", async () => {
  const r = await mount({ layout: tree({ hidden: true, active: "files" }) });
  await r.down("git", centerY(3));
  await r.move(centerY(3) + 12);
  await r.up(centerY(3) + 12);
  assert.deepEqual(r.state.runs, []);
  assert.deepEqual(r.order(), MODULES);
  assert.deepEqual(sets, []);
});

test("AC-B3-RAIL-2 a reorder runs no route command at all", async () => {
  for (const layout of [tree({ hidden: true, active: "files" }), tree({ hidden: false, active: "files" }), tree({ hidden: false, active: "git" })]) {
    const r = await mount({ layout });
    await r.drag("files", "git");
    assert.deepEqual(r.state.runs, []);
  }
});

test("AC-B3-RAIL-2 a release outside the window cancels: only the window mouse up arrives, nothing is stored, nothing runs", async () => {
  const r = await mount({ layout: tree({ hidden: true, active: "files" }) });
  await r.down("files", centerY(0));
  await r.move(centerY(2));
  await r.move(-56);
  await r.up(-56);
  assert.deepEqual(r.order(), MODULES);
  assert.deepEqual(r.state.runs, []);
  assert.deepEqual(sets, []);
  // The state was cleared: the next plain click routes once.
  await r.click("search");
  assert.deepEqual(r.state.runs, [["layout.select", { stack: "side-body", child: "search" }], ["layout.show", { id: "side-panel" }]]);
});

test("AC-B3-RAIL-2 a release in the gap under a button counts for that button: one reorder, one store, no route, the press is cleared", async () => {
  const r = await mount({ layout: tree({ hidden: true, active: "files" }) });
  await r.down("files", centerY(0));
  await r.move(gapAfter(2));
  await r.up(gapAfter(2));
  assert.deepEqual(r.state.runs, []);
  assert.deepEqual(r.order(), ["search", "changes", "files", "git", "vault"]);
  assert.deepEqual(sets, [[KEY, ["search", "changes", "files", "git", "vault"]]]);
  // Cleared: a stray window mouse up does nothing, and a plain click now routes once.
  await r.up(centerY(0));
  assert.deepEqual(r.state.runs, []);
  assert.equal(sets.length, 1);
  await r.click("search");
  assert.deepEqual(r.state.runs, [["layout.select", { stack: "side-body", child: "search" }], ["layout.show", { id: "side-panel" }]]);
});

test("AC-B3-RAIL-2 a release with x outside the rail (over the side panel) at a button's height never reorders", async () => {
  const r = await mount({ layout: tree({ hidden: false, active: "files" }) });
  await r.down("files", centerY(0));
  await r.move(centerY(3));
  await r.move(centerY(3), "left", -100);
  await r.up(centerY(3), -100);
  assert.deepEqual(r.order(), MODULES);
  assert.deepEqual(r.state.runs, []);
  assert.deepEqual(sets, []);
  await r.down("files", centerY(0));
  await r.move(centerY(3), "left", G.width + 60);
  await r.up(centerY(3), G.width + 60);
  assert.deepEqual(r.order(), MODULES, "outside on the other side too");
  assert.deepEqual(sets, []);
});

test("AC-B3-RAIL-2 (R49) past the threshold, coming back and releasing on the same button is neither a click nor a reorder", async () => {
  const r = await mount({ layout: tree({ hidden: true, active: "files" }) });
  await r.down("git", centerY(3));
  await r.move(centerY(3) + 6);
  await r.move(centerY(1));
  await r.move(centerY(3));
  await r.up(centerY(3));
  assert.deepEqual(r.state.runs, []);
  assert.deepEqual(r.order(), MODULES);
  assert.deepEqual(sets, []);
  await r.click("git"); // the state was cleared: a plain click routes again
  assert.equal(r.state.runs.length, 2);
});

test("AC-B3-RAIL-2 a window mouse up with no press before it does nothing, and a move with no button held is ignored", async () => {
  const r = await mount({ layout: tree({ hidden: true, active: "files" }) });
  await r.up(centerY(1));
  await r.move(centerY(4), null);
  await r.up(centerY(4));
  assert.deepEqual(r.state.runs, []);
  assert.deepEqual(sets, []);
});

test("AC-B3-RAIL-4 the order survives a restart: a new rail over the stored order draws it", async () => {
  const first = await mount();
  await first.drag("vault", "files");
  const saved = first.state.shared[KEY];
  assert.deepEqual(saved, ["vault", "files", "search", "changes", "git"]);
  const second = await mount({ stored: saved });
  assert.deepEqual(second.order(), saved);
});

test("AC-B3-RAIL-4 a bad stored value is repaired in the drawn rail", async () => {
  for (const [stored, want] of [["nope", MODULES], [["vault", "vault", "zzz"], ["vault", "files", "search", "changes", "git"]], [["git"], ["git", "files", "search", "changes", "vault"]]]) {
    const r = await mount({ stored });
    assert.deepEqual(r.order(), want, JSON.stringify(stored));
  }
});

test("AC-B3-RAIL-4 after a reorder, a click routes by the module under the pointer", async () => {
  const r = await mount({ layout: tree({ hidden: true, active: "files" }), stored: ["vault", "git", "changes", "search", "files"] });
  await r.click("git"); // second button now
  assert.deepEqual(r.state.runs, [["layout.select", { stack: "side-body", child: "git" }], ["layout.show", { id: "side-panel" }]]);
});

test("AC-B3-RAIL-5 after a reorder the keys still route by module, not by place", async () => {
  const r = await mount({ layout: tree({ hidden: true, active: "files" }), stored: ["vault", "git", "changes", "search", "files"] });
  r.state.commands = ["git"];
  const view = new r.Rail();
  r.during(r.base, (cx) => view.init({}, cx));
  await r.settle();
  assert.deepEqual(r.state.runs, [["layout.select", { stack: "side-body", child: "git" }], ["layout.show", { id: "side-panel" }]]);
});

test("AC-B3-RAIL-5 the active fill stays on its own module button after a reorder", async () => {
  const r = await mount({ layout: tree({ hidden: false, active: "git" }) });
  await r.drag("git", "files");
  assert.deepEqual(r.order()[0], "git");
  for (const id of MODULES) {
    const filled = JSON.stringify(r.byId(`rail-${id}`).calls).includes("c:raised");
    assert.equal(filled, id === "git", id);
  }
});

test("AC-B3-RAIL-5 the Changes badge stays on the Changes button after a reorder", async () => {
  const r = await mount({ focus: { cwd: "/r" }, exec: async () => ({ code: 0, stdout: "?? a\0?? b\0?? c\0", stderr: "" }) });
  r.draw(); await r.settle();
  assert.ok(words(r, r.byId("rail-changes")).includes("3"), "badge before");
  await r.drag("changes", "vault");
  await r.settle();
  assert.ok(words(r, r.byId("rail-changes")).includes("3"), "badge after");
  for (const id of MODULES.filter((m) => m !== "changes")) assert.equal(words(r, r.byId(`rail-${id}`)).includes("3"), false, id);
});

test("AC-B3-RAIL-5 a reorder leaves the layout tree, so the side-body child order, as it was", async () => {
  const layout = tree();
  const before = JSON.stringify(layout);
  const r = await mount({ layout });
  await r.drag("vault", "files");
  assert.equal(JSON.stringify(r.state.layout), before);
  assert.deepEqual(r.state.runs, []);
});

// ---- R52 ----

test("AC-B3-RAIL-2 (R52) a press moved far sideways (x only, under 4 px of y) and released is no click: the threshold uses the full distance", async () => {
  for (const x of [-200, G.width + 200]) {
    const r = await mount({ layout: tree({ hidden: true, active: "files" }) });
    await r.down("files", centerY(0));
    await r.move(centerY(0) + 1, "left", x);
    await r.up(centerY(0) + 1, x);
    assert.deepEqual(r.state.runs, [], `x=${x}`);
    assert.deepEqual(sets, [], `x=${x}`);
    assert.deepEqual(r.order(), MODULES, `x=${x}`);
  }
});

test("AC-B3-RAIL-2 (R52) a release whose target is not the pressed button never clicks (x outside, or another slot)", async () => {
  const r = await mount({ layout: tree({ hidden: true, active: "files" }) });
  await r.down("search", centerY(1));
  await r.move(centerY(1), "left", -200);
  await r.up(centerY(1), -200);
  assert.deepEqual(r.state.runs, []);
  await r.down("search", centerY(1));
  await r.move(centerY(1) + 3, "left", G.width + 90);
  await r.up(centerY(1) + 3, G.width + 90);
  assert.deepEqual(r.state.runs, []);
  assert.deepEqual(sets, []);
});

test("AC-B3-RAIL-4 (R52) with only some modules in the layout, a drag moves within the full stored order: the missing module keeps its place", async () => {
  const stored = ["vault", "git", "files", "search", "changes"];
  const r = await mount({ layout: tree({ hidden: false, active: "files", modules: ["files", "vault"] }), stored });
  assert.deepEqual(r.order(), ["vault", "files"]);
  await r.drag("files", "vault");
  assert.deepEqual(r.order(), ["files", "vault"]);
  assert.deepEqual(sets, [[KEY, ["files", "vault", "git", "search", "changes"]]], "git is not dropped, and stays after vault as before");
});

test("AC-B3-RAIL-2 (R52) a window mouse move with no left button clears the drag: a later window mouse up runs nothing", async () => {
  const r = await mount({ layout: tree({ hidden: true, active: "files" }) });
  await r.down("git", centerY(3));
  await r.move(centerY(3), null); // the button was released somewhere nobody saw
  await r.up(centerY(3));
  assert.deepEqual(r.state.runs, [], "the old click does not run");
  assert.deepEqual(sets, []);
  await r.down("files", centerY(0));
  await r.move(centerY(2));
  await r.move(centerY(2), null);
  await r.up(centerY(2));
  assert.deepEqual(r.order(), MODULES, "the old drag does not reorder");
  assert.deepEqual(sets, []);
  assert.deepEqual(r.state.runs, []);
  await r.click("git"); // a new press works
  assert.equal(r.state.runs.length, 2);
});
