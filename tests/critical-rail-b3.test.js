// AC-B3-RAIL-2 [critical: access] and AC-B3-RAIL-3 [critical: data]: the rail never confuses a click with a reorder, and the
// rail order lives only in setShared.
//   RAIL-2: a plain click (press and release without passing the threshold) always routes (AC-RAIL-2, 3), once; a reorder
//           (release over another module button after the threshold) never runs layout.select, layout.show or layout.hide;
//           a release in a gap, outside the rail or outside the window cancels and routes nothing.
//   RAIL-3: a reorder stores the order only with setShared("slate-herdr.rail-order", ids), once, at the release; no mod calls
//           layout.set or touches layouts/.state/*; nothing else is written (no localStorage, no file).
// CONTRACT (probe P-B3-1, ruling R47): on_mouse_down("left") on a module button stores { id, y = position.y }; on_window_mouse_move
// on the rail ROOT applies a ~4 px threshold and then reads the target from position; on_window_mouse_up("left") on the rail ROOT
// commits the reorder, or runs the click when the threshold was never passed, and always clears the state (the button gets no up).
// A module button has no on_click. Buttons have the ids "rail-<module>" and "rail-toggle". Geometry (R49) is read from the mod:
// lib/rail-order.js RAIL_GEOMETRY = { width, top, button, pitch }; events carry position (window px) and local_position (rail root),
// the gap under a button belongs to that button, and a local x outside 0..width is no target. Past the threshold, coming back and
// releasing on the same button is neither a click nor a reorder. Every handler is called through during(), so a kept cx throws.
// See live-cx-rail-b3.test.js for the same contract with more cases.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

const MODULES = ["files", "search", "changes", "git", "vault"];
const KEY = "slate-herdr.rail-order";
const HIDE = ["layout.hide", { id: "side-panel" }];
const SHOW = ["layout.show", { id: "side-panel" }];
const select = (child) => ["layout.select", { stack: "side-body", child }];
const ROUTE_NAMES = ["layout.select", "layout.show", "layout.hide"];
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

const tree = ({ hidden = false, active = "files" } = {}) => ({
  id: "root", type: "row",
  children: [
    { id: "sidebar", type: "column", children: [] },
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden, size: { px: 348 }, children: [
      { id: "side-body", type: "stack", active, children: MODULES.map((id) => ({ id, type: "block" })) },
      { id: "side-gutter", type: "row", children: [] },
    ] },
    { id: "rail", type: "block" },
  ],
});
const STATES = [{ hidden: true, active: "files" }, { hidden: false, active: "files" }, { hidden: false, active: "git" }];

let sets = [], writes = [], storeCalls = [];
async function mount(layout) {
  const stubs = await load("tests/support/mod-stubs.js");
  const { during } = await load("tests/support/live-cx.js");
  const h = globalThis.__herdsidianStubs.herdr;
  h.theme = () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : `c:${String(k)}`) });
  h.focused = () => null;
  h.appHome = () => "/fake/app-home";
  h.checking = () => false;
  h.window = () => ({ platform: "macos" });
  h.spaces = () => [];
  h.setShared = (key, value) => { sets.push([key, JSON.parse(JSON.stringify(value ?? null))]); stubs.state.shared[key] = value; };
  const { default: Rail } = await load("mods/sh-rail/main.js");
  G = (await load("lib/rail-order.js")).RAIL_GEOMETRY;
  assert.ok(G && G.pitch > G.button && G.width > 0, "lib/rail-order.js exports RAIL_GEOMETRY { width, top, button, pitch }");
  sets = []; writes = []; storeCalls = [];
  const ls = globalThis.localStorage;
  if (ls && !ls.__recording) {
    const real = ls.setItem.bind(ls);
    ls.setItem = (k, v) => { storeCalls.push([k, v]); real(k, v); };
    ls.__recording = true;
  }
  stubs.state.layout = layout; stubs.state.commands = []; stubs.state.runs = []; stubs.state.shared = {}; stubs.state.files = {};
  stubs.state.writeTextFile = async (path, text) => { writes.push(path); stubs.state.files[path] = text; };
  const settle = () => quiet(() => [stubs.state.runs, sets, writes, storeCalls, stubs.state.shared]);
  const base = stubs.fakeCx(), view = new Rail();
  during(base, (cx) => view.init({}, cx));
  await settle();
  const nodes = () => stubs.walk(during(base, (cx) => view.render(cx)));
  const byId = (id) => nodes().find((n) => n.nodeId === id);
  const handler = (node, name, button) => node?.calls.find(([n, a]) => n === name && (button === undefined || a[0] === button))?.[1].find((x) => typeof x === "function");
  const call = async (fn, event) => { during(base, (cx) => fn(event, cx)); await settle(); };
  const order = () => nodes().map((n) => n.nodeId).filter((id) => /^rail-/.test(id ?? "") && id !== "rail-toggle").map((id) => id.slice(5));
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
  const click = async (id) => { const y = centerY(order().indexOf(id)); await down(id, y); await up(y); };
  const drag = async (from, to) => {
    const y0 = centerY(order().indexOf(from)), y1 = centerY(order().indexOf(to));
    await down(from, y0);
    for (const f of [0.25, 0.5, 0.75, 1]) await move(Math.round(y0 + (y1 - y0) * f));
    await up(y1);
  };
  return { settle, state: stubs.state, nodes, byId, order, down, move, up, click, drag, base, during };
}

test("AC-B3-RAIL-2 a plain click on a module button always routes (hidden, shown on the same, shown on another)", async () => {
  const hidden = await mount(tree({ hidden: true, active: "files" }));
  await hidden.click("git");
  assert.deepEqual(hidden.state.runs, [select("git"), SHOW]);
  const same = await mount(tree({ hidden: false, active: "git" }));
  await same.click("git");
  assert.deepEqual(same.state.runs, [HIDE]);
  const other = await mount(tree({ hidden: false, active: "files" }));
  await other.click("vault");
  assert.deepEqual(other.state.runs, [select("vault")]);
});

test("AC-B3-RAIL-2 a plain click routes exactly once: the module buttons have no on_click, so the release is the only route", async () => {
  for (const state of STATES) {
    for (const m of MODULES) {
      const r = await mount(tree(state));
      assert.equal(r.byId(`rail-${m}`).onClick, null, `rail-${m} has no on_click`);
      await r.click(m);
      assert.equal(r.state.runs.length, state.hidden ? 2 : 1, `${JSON.stringify(state)} ${m}`);
    }
  }
});

test("AC-B3-RAIL-2 a plain click stores no order", async () => {
  const r = await mount(tree());
  await r.click("search");
  assert.deepEqual(sets, []);
});

test("AC-B3-RAIL-2 a 2 px jitter is still a click", async () => {
  const r = await mount(tree({ hidden: true, active: "files" }));
  await r.down("git", centerY(3));
  await r.move(centerY(3) + 2);
  await r.up(centerY(3) + 2);
  assert.deepEqual(r.state.runs, [select("git"), SHOW]);
  assert.deepEqual(sets, []);
});

test("AC-B3-RAIL-2 a reorder never runs select, show or hide: every pair, every panel state", async () => {
  for (const state of STATES) {
    for (const from of MODULES) {
      for (const to of MODULES.filter((m) => m !== from)) {
        const r = await mount(tree(state));
        await r.drag(from, to);
        const routes = r.state.runs.filter(([name]) => ROUTE_NAMES.includes(name));
        assert.deepEqual(routes, [], `${from} -> ${to} ${JSON.stringify(state)}`);
        assert.deepEqual(r.state.runs, [], `${from} -> ${to}: no command at all`);
        assert.notDeepEqual(r.order(), MODULES, `${from} -> ${to} moved`);
      }
    }
  }
});

test("AC-B3-RAIL-2 a reorder never runs a route even when the pointer crossed several buttons before the release", async () => {
  const r = await mount(tree({ hidden: true, active: "files" }));
  await r.down("files", centerY(0));
  for (const i of [1, 2, 3, 4]) await r.move(centerY(i));
  await r.up(centerY(4));
  assert.deepEqual(r.state.runs, []);
});

test("AC-B3-RAIL-2 a release outside the window cancels: only the window mouse up arrives; no route, no store, the order stays", async () => {
  const r = await mount(tree({ hidden: true, active: "files" }));
  await r.down("files", centerY(0));
  await r.move(centerY(2));
  await r.move(-56);
  await r.up(-56);
  assert.deepEqual(r.state.runs, []);
  assert.deepEqual(sets, []);
  assert.deepEqual(r.order(), MODULES);
});

test("AC-B3-RAIL-2 a release in the gap under a button counts for that button: one reorder, exactly one store, no route", async () => {
  const r = await mount(tree({ hidden: true, active: "files" }));
  await r.down("files", centerY(0));
  await r.move(gapAfter(2));
  await r.up(gapAfter(2));
  assert.deepEqual(r.state.runs, []);
  assert.deepEqual(r.order(), ["search", "changes", "files", "git", "vault"]);
  assert.deepEqual(sets, [[KEY, ["search", "changes", "files", "git", "vault"]]]);
  await r.up(centerY(0)); // a stray release with no press
  assert.deepEqual(r.state.runs, []);
  assert.equal(sets.length, 1);
});

test("AC-B3-RAIL-2 a release with x outside the rail (over the side panel) at a button's height never reorders and never routes", async () => {
  const r = await mount(tree({ hidden: false, active: "files" }));
  for (const x of [-100, G.width + 60]) {
    await r.down("files", centerY(0));
    await r.move(centerY(3), "left", x);
    await r.up(centerY(3), x);
    assert.deepEqual(r.order(), MODULES, `x=${x}`);
    assert.deepEqual(r.state.runs, [], `x=${x}`);
    assert.deepEqual(sets, [], `x=${x}`);
  }
});

test("AC-B3-RAIL-2 (R49) past the threshold, coming back and releasing on the same button is neither a click nor a reorder", async () => {
  const r = await mount(tree({ hidden: true, active: "files" }));
  await r.down("git", centerY(3));
  await r.move(centerY(3) + 6);
  await r.move(centerY(1));
  await r.move(centerY(3));
  await r.up(centerY(3));
  assert.deepEqual(r.state.runs, []);
  assert.deepEqual(r.order(), MODULES);
  assert.deepEqual(sets, []);
});

test("AC-B3-RAIL-2 a press released past the last module (toggle, empty space) does not reorder and does not toggle", async () => {
  const r = await mount(tree({ hidden: false, active: "files" }));
  await r.down("files", centerY(0));
  await r.move(centerY(5));
  await r.up(centerY(5));
  assert.deepEqual(r.order(), MODULES);
  assert.deepEqual(sets, []);
  assert.equal(r.state.runs.some(([name]) => name === "layout.toggle"), false);
  assert.deepEqual(r.state.runs, []);
});

test("AC-B3-RAIL-2 a window mouse up with no press does nothing; a move with no button held is ignored", async () => {
  const r = await mount(tree({ hidden: true, active: "files" }));
  await r.up(centerY(1));
  await r.move(centerY(4), null);
  await r.up(centerY(4));
  assert.deepEqual(r.state.runs, []);
  assert.deepEqual(sets, []);
});

test("AC-B3-RAIL-3 a reorder stores the order with setShared only, once, at the release", async () => {
  const r = await mount(tree());
  await r.down("vault", centerY(4));
  await r.move(centerY(2));
  await r.move(centerY(0));
  assert.deepEqual(sets, []);
  await r.up(centerY(0));
  assert.deepEqual(sets, [[KEY, ["vault", "files", "search", "changes", "git"]]]);
});

test("AC-B3-RAIL-3 a reorder runs no layout.set and writes no file and no localStorage entry", async () => {
  const stubs = await load("tests/support/mod-stubs.js");
  const r = await mount(tree());
  await r.drag("search", "vault");
  assert.equal(r.state.runs.some(([name]) => name === "layout.set"), false);
  assert.deepEqual(writes, [], "no file written by a reorder");
  assert.deepEqual(storeCalls, [], "no localStorage.setItem by a reorder");
  assert.equal(Object.keys(stubs.state.shared).filter((k) => k !== KEY).length, 0, "the only shared key written is the order");
});

test("AC-B3-RAIL-3 no file of mods/sh-rail calls layout.set or names layouts/.state", () => {
  const dir = join(new URL("../", import.meta.url).pathname, "mods/sh-rail");
  let names;
  try { names = readdirSync(dir).filter((n) => n.endsWith(".js")); } catch (e) { throw new Error(`cannot read mods/sh-rail: ${e.message}`); }
  assert.ok(names.includes("rail-order.js"), "mods/sh-rail holds its byte copy of lib/rail-order.js");
  for (const n of names) assert.doesNotMatch(readFileSync(join(dir, n), "utf8"), /layout\.set|layouts\/\.state/, n);
});

test("AC-B3-RAIL-3 sh-rail stores the order through setShared and the shared key, with no other store", () => {
  const dir = join(new URL("../", import.meta.url).pathname, "mods/sh-rail");
  let src;
  try { src = readFileSync(join(dir, "main.js"), "utf8"); } catch (e) { throw new Error(`cannot read mods/sh-rail/main.js: ${e.message}`); }
  assert.match(src, /import\s*\{[^}]*\bRAIL_ORDER_KEY\b[^}]*\}\s*from\s*"\.\/rail-order\.js"/);
  assert.match(src, /setShared\(\s*RAIL_ORDER_KEY\b/);
  assert.doesNotMatch(src, /slate-herdr\.rail-order/, "the key string lives only in rail-order.js");
  for (const n of readdirSync(dir).filter((f) => f.endsWith(".js"))) assert.doesNotMatch(readFileSync(join(dir, n), "utf8"), /localStorage/, `${n} uses localStorage`);
});

test("AC-B3-RAIL-3 the rail-order copy in the mod is a byte copy of lib/rail-order.js", () => {
  const base = new URL("../", import.meta.url).pathname;
  let a, b;
  try { a = readFileSync(join(base, "lib/rail-order.js"), "utf8"); b = readFileSync(join(base, "mods/sh-rail/rail-order.js"), "utf8"); } catch (e) { throw new Error(`cannot read a rail-order.js copy: ${e.message}`); }
  assert.equal(b, a);
});
