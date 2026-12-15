// ADR-0010 (plan B2.2 "Menu popup"): lib/menu.js (pure) and lib/menu-view.js (the popup and openMenu). Supports AC-B2-FILES-3/4,
// AC-B2-VLT-4/5/8. Contracts the tests fix:
//   menuSize(items) -> { width: 200, height }, one 28 px row more = 28 px more height
//   placeAt(pointer, size, viewport, zoom) -> { at: {x, y} | "pointer", width, height } (the rule of Herdsidian placeMenu; size is not scaled)
//   menuRequest({ mod, op, target, now }) -> { id, at: now, mod, op, target }; two requests never share an id
//   pendingMenu(request, { mod, handled, now }) -> the request, or null
//   openMenu(event, cx, { mod, items, target, texts }): cx.stop_propagation(), then openOverlay({ mod, kind: "popup", frame: "none",
//     at, width, height, props: { menu: { mod, items, target, texts } } }); event.position is the pointer
//   MenuPopup.render(t, dark, props, cx): rows pressable; props = { overlay, menu: { mod, items, target, texts } }
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

test("ADR-0010 MENU: width 200, row 28, pad 8, margin 8; MENU_KEY is slate-herdr.menu", async () => {
  const { MENU, MENU_KEY } = await load("lib/menu.js");
  assert.deepEqual(MENU, { width: 200, row: 28, pad: 8, margin: 8 });
  assert.equal(MENU_KEY, "slate-herdr.menu");
});

test("ADR-0010 menuSize: the width is 200 and every row adds 28 px", async () => {
  const { menuSize } = await load("lib/menu.js");
  const items = (n) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, label: `Row ${i}` }));
  for (const n of [1, 2, 4, 6]) {
    const s = menuSize(items(n));
    assert.equal(s.width, 200);
    assert.ok(s.height >= n * 28, `${n} rows fit`);
    assert.equal(menuSize(items(n + 1)).height - s.height, 28);
  }
});

test("ADR-0010 placeAt: inside the window the menu opens at the pointer; near an edge it is pushed in by the margin", async () => {
  const { placeAt, menuSize } = await load("lib/menu.js");
  const size = menuSize([{ id: "a", label: "A" }, { id: "b", label: "B" }]);
  const view = { width: 1000, height: 800 };
  const free = placeAt({ x: 300, y: 200 }, size, view, 1);
  assert.deepEqual(free.at, { x: 300, y: 200 });
  assert.equal(free.width, size.width);
  assert.equal(free.height, size.height);
  const corner = placeAt({ x: 999, y: 799 }, size, view, 1);
  assert.deepEqual(corner.at, { x: 1000 - size.width - 8, y: 800 - size.height - 8 });
  const topLeft = placeAt({ x: 0, y: 0 }, size, view, 1);
  assert.deepEqual(topLeft.at, { x: 8, y: 8 });
});

test("ADR-0010 placeAt: the zoom scales the room the menu needs, not the size it reports", async () => {
  const { placeAt, menuSize } = await load("lib/menu.js");
  const size = menuSize([{ id: "a", label: "A" }]);
  const out = placeAt({ x: 990, y: 790 }, size, { width: 1000, height: 800 }, 2);
  assert.deepEqual(out.at, { x: 1000 - size.width * 2 - 8, y: 800 - size.height * 2 - 8 });
  assert.equal(out.width, size.width);
  assert.equal(out.height, size.height);
});

test("ADR-0010 placeAt: an unknown pointer or window gives \"pointer\" and the size", async () => {
  const { placeAt, menuSize } = await load("lib/menu.js");
  const size = menuSize([{ id: "a", label: "A" }]);
  for (const [pointer, view] of [[null, { width: 1, height: 1 }], [{ x: 1, y: 1 }, null], [{ x: NaN, y: 1 }, { width: 9, height: 9 }], [{ x: 1, y: 1 }, { width: "x", height: 9 }]]) {
    const out = placeAt(pointer, size, view, 1);
    assert.equal(out.at, "pointer");
    assert.equal(out.width, size.width);
  }
});

test("ADR-0010 menuRequest: id, at, mod, op, target and nothing else; two requests never share an id", async () => {
  const { menuRequest } = await load("lib/menu.js");
  const a = menuRequest({ mod: "sh-files", op: "new-file", target: { path: "src", kind: "dir" }, now: 1000 });
  assert.deepEqual(Object.keys(a).sort(), ["at", "id", "mod", "op", "target"]);
  assert.equal(a.at, 1000);
  assert.equal(a.mod, "sh-files");
  assert.equal(a.op, "new-file");
  assert.deepEqual(a.target, { path: "src", kind: "dir" });
  assert.equal(typeof a.id, "string");
  const b = menuRequest({ mod: "sh-files", op: "new-file", target: { path: "src", kind: "dir" }, now: 1000 });
  assert.notEqual(a.id, b.id, "same moment, same row: still a new request");
});

test("ADR-0010 pendingMenu: a fresh request for this mod that is not handled comes back; anything else is null", async () => {
  const { menuRequest, pendingMenu } = await load("lib/menu.js");
  const req = menuRequest({ mod: "sh-files", op: "new-file", target: { path: "a" }, now: 10000 });
  assert.equal(pendingMenu(req, { mod: "sh-files", handled: null, now: 10000 }), req);
  assert.equal(pendingMenu(req, { mod: "sh-files", handled: undefined, now: 12000 }), req);
  assert.equal(pendingMenu(req, { mod: "sh-files", handled: null, now: 14999 }), req, "still younger than 5 s");
  assert.equal(pendingMenu(req, { mod: "sh-vault", handled: null, now: 10000 }), null, "another mod");
  assert.equal(pendingMenu(req, { mod: "sh-files", handled: new Set([req.id]), now: 10000 }), null, "already handled");
  assert.equal(pendingMenu(req, { mod: "sh-files", handled: new Set(["x", req.id, "y"]), now: 10000 }), null, "handled among several ids");
  assert.equal(pendingMenu(req, { mod: "sh-files", handled: new Set(["other"]), now: 10000 }), req, "another id was handled before");
  assert.equal(pendingMenu(req, { mod: "sh-files", handled: new Set(), now: 10000 }), req, "nothing handled yet");
  assert.equal(pendingMenu(req, { mod: "sh-files", handled: null, now: 15000 }), null, "exactly 5000 ms is stale");
  assert.equal(pendingMenu(req, { mod: "sh-files", handled: null, now: 10000 - 60000 }), null, "a stamp from the future");
  assert.equal(pendingMenu(req, { mod: "sh-files", handled: null, now: 15001 }), null, "older than 5 s");
  assert.equal(pendingMenu(req, { mod: "sh-files", handled: null, now: 3600000 }), null, "a request from an hour ago");
});

test("ADR-0010 pendingMenu: a damaged request or option set is null and never throws", async () => {
  const { pendingMenu } = await load("lib/menu.js");
  const opts = { mod: "sh-files", handled: null, now: 1000 };
  for (const bad of [undefined, null, 0, "x", [], {}, { id: "1" }, { id: "1", at: "now", mod: "sh-files" }, { id: 7, at: 1000, mod: "sh-files", op: "x" }, { at: 1000, mod: "sh-files", op: "x" }]) {
    assert.doesNotThrow(() => pendingMenu(bad, opts), JSON.stringify(bad));
    assert.equal(pendingMenu(bad, opts), null, JSON.stringify(bad));
  }
  assert.doesNotThrow(() => pendingMenu({ id: "1", at: 1000, mod: "sh-files", op: "x" }, undefined));
});

// ---- the popup ----
async function kit() {
  const { b2kit } = await load("tests/support/b2-kit.js");
  const k = await b2kit();
  const view = await load("lib/menu-view.js");
  const menu = await load("lib/menu.js");
  return { ...k, ...view, ...menu };
}
const ITEMS = [
  { id: "new-file", label: "New file here" },
  { id: "copy-path", label: "Copy path", local: true },
  { id: "rename", label: "Rename", disabled: "Works on this Mac only" },
  { id: "views", label: "Graph", checked: true },
];
const props = (extra = {}) => ({ overlay: "o1", menu: { mod: "sh-files", items: ITEMS, target: { path: "src", kind: "dir" }, texts: { "copy-path": "/abs/src" } }, ...extra });

test("ADR-0010 MenuPopup: one row per item in order, 28 px rows, popover fill, 1 px border, radius 8", async () => {
  const { MenuPopup, t, has, walk, texts } = await kit();
  const tree = MenuPopup.render(t, true, props(), {});
  const words = texts(tree);
  assert.deepEqual(ITEMS.map((i) => i.label).filter((l) => words.includes(l)), ITEMS.map((i) => i.label));
  assert.ok(walk(tree).some((n) => has(n, "bg", "c:popover")), "popover fill");
  assert.ok(walk(tree).some((n) => has(n, "border", 1) && has(n, "border_color", "c:border")), "1 px border");
  assert.ok(walk(tree).some((n) => has(n, "rounded", 8)), "radius 8");
  const rowOf = (label) => walk(tree).filter((n) => walk(n).some((m) => m.kids.includes(label)) && has(n, "h", 28));
  for (const i of ITEMS) assert.ok(rowOf(i.label).length >= 1, `${i.label} sits in a 28 px row`);
});

test("ADR-0010 MenuPopup: a check mark shows on the checked rows only; a disabled row is drawn at 70 %", async () => {
  const { MenuPopup, t, has, svgPaths, rowOf } = await kit();
  const tree = MenuPopup.render(t, true, props(), {});
  assert.equal(svgPaths(tree).filter((p) => /check\.svg$/.test(p)).length, 1, "one checked item, one check mark");
  assert.ok(has(rowOf(tree, "Rename"), "opacity", 0.7), "the disabled row at 70 %");
  assert.ok(!has(rowOf(tree, "Copy path"), "opacity", 0.7));
});

test("ADR-0010 MenuPopup: a local row writes its text to the clipboard, posts no request and closes the popup", async () => {
  const { MenuPopup, t, rowOf, press, state, cx, MENU_KEY } = await kit();
  state.props = props();
  const c = cx();
  press(rowOf(MenuPopup.render(t, true, props(), c), "Copy path"), {}, c);
  assert.deepEqual(c.clipboard, ["/abs/src"]);
  assert.equal(state.shared[MENU_KEY], undefined, "nothing is posted for a copy");
  assert.deepEqual(state.closed, ["o1"]);
});

test("ADR-0010 MenuPopup: any other row posts one request for its mod (op = row id, target) and closes the popup", async () => {
  const { MenuPopup, t, rowOf, press, state, cx, MENU_KEY, pendingMenu } = await kit();
  state.props = props();
  const c = cx();
  const before = Date.now();
  press(rowOf(MenuPopup.render(t, true, props(), c), "New file here"), {}, c);
  const req = state.shared[MENU_KEY];
  assert.equal(req.mod, "sh-files");
  assert.equal(req.op, "new-file");
  assert.deepEqual(req.target, { path: "src", kind: "dir" });
  assert.ok(req.at >= before && req.at <= Date.now() + 5, "stamped with the time of the press");
  assert.deepEqual(c.clipboard, []);
  assert.deepEqual(state.closed, ["o1"]);
  assert.equal(pendingMenu(req, { mod: "sh-files", handled: null, now: Date.now() }), req, "the module that owns it can take it");
});

test("ADR-0010 MenuPopup: a disabled row does nothing: no request, no clipboard, the popup stays", async () => {
  const { MenuPopup, t, rowOf, press, state, cx, MENU_KEY } = await kit();
  state.props = props();
  const c = cx();
  const row = rowOf(MenuPopup.render(t, true, props(), c), "Rename");
  if (row) press(row, {}, c);
  assert.equal(state.shared[MENU_KEY], undefined);
  assert.deepEqual(c.clipboard, []);
  assert.deepEqual(state.closed, []);
});

test("ADR-0010 openMenu: stops the click, opens a frameless popup of the same mod at the pointer with the rows in props", async () => {
  const { openMenu, menuSize, state, cx } = await kit();
  state.viewport = { width: 1000, height: 800 };
  const c = cx();
  const target = { path: "src", kind: "dir" };
  openMenu({ position: { x: 300, y: 200 } }, c, { mod: "sh-files", items: ITEMS, target, texts: { "copy-path": "/abs/src" } });
  assert.equal(c.stopped, 1, "stop_propagation");
  assert.equal(state.overlays.length, 1);
  const spec = state.overlays[0].spec;
  assert.equal(spec.mod, "sh-files");
  assert.equal(spec.kind, "popup");
  assert.equal(spec.frame, "none");
  assert.deepEqual(spec.at, { x: 300, y: 200 });
  assert.equal(spec.width, 200);
  assert.equal(spec.height, menuSize(ITEMS).height);
  assert.deepEqual(spec.props.menu.items, ITEMS);
  assert.deepEqual(spec.props.menu.target, target);
  assert.deepEqual(spec.props.menu.texts, { "copy-path": "/abs/src" });
  assert.equal(spec.props.menu.mod, "sh-files");
});

test("ADR-0010 openMenu: near the corner the popup is pushed inside the window", async () => {
  const { openMenu, menuSize, state, cx } = await kit();
  state.viewport = { width: 1000, height: 800 };
  openMenu({ position: { x: 995, y: 795 } }, cx(), { mod: "sh-vault", items: ITEMS, target: { path: "", kind: "root" }, texts: {} });
  const size = menuSize(ITEMS);
  assert.deepEqual(state.overlays[0].spec.at, { x: 1000 - 200 - 8, y: 800 - size.height - 8 });
});

test("ADR-0010 lib/menu.js is pure: it imports nothing", async () => {
  const { readFileSync } = await import("node:fs");
  assert.doesNotMatch(readFileSync(new URL("lib/menu.js", root), "utf8"), /^\s*import\b/m);
});
