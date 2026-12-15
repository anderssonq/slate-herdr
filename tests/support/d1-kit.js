// Wave D1 test kit (task D1-T0), on top of tests/support/{mod-stubs,b2-kit,files-b2-harness,live-cx}.js (imported, never edited).
//   - `image(arg)` is a recorded element (kind "image", `arg` = the path, `.size(n)` recorded): `images(tree)` lists them as { arg, size, node }.
//   - a real fake focus handle: `focus()` takes the focus (the others in the same cx lose it), `is_focused()` answers a boolean.
//   - key and pointer senders that run the handler a builder set on a node, inside a cx that dies when the call returns (live-cx).
//   - `d1boot(opts)` = the Files harness `boot` with real focus handles; `h.secondView()` = another sh-files view in the same runtime
//     (one JS runtime, as in Herdr: the module memory of files-actions.js is shared by both).
// Call `installD1()` (or `d1boot()`, which does) BEFORE the first import of a mod that imports `image`: the runtime stub binds what it finds then.
import { b2kit } from "./b2-kit.js";
import { during } from "./live-cx.js";
import { boot, idle, load } from "./files-b2-harness.js";

export { idle, load, during };

let imageInstalled = false;
// Puts the recorded `image` in the gpui-kit stub (first call only; harmless to repeat). Returns the b2 kit.
export async function installD1() {
  const k = await b2kit();
  const g = globalThis.__herdsidianStubs;
  if (!imageInstalled) {
    g["gpui-kit"].image = (arg) => k.el("image", arg);
    imageInstalled = true;
  }
  return k;
}

// Every `image` element of a tree: { arg, size, node }. `size` = the first argument of its last size() call, or null.
export function images(k, tree) {
  return k.walk(tree).filter((n) => n.kind === "image").map((node) => {
    const sizes = k.callsOf(node, "size");
    return { arg: node.arg, size: sizes.length ? sizes.at(-1)[0] : null, node };
  });
}

// A fake focus handle. `group` makes the handles of one cx share one focus: focus() on one blurs the others.
export function focusHandle(group = []) {
  const handle = {
    focused: false,
    calls: [],
    focus() { handle.calls.push("focus"); for (const h of group) h.focused = false; handle.focused = true; },
    blur() { handle.calls.push("blur"); handle.focused = false; },
    is_focused() { return handle.focused === true; },
  };
  group.push(handle);
  return handle;
}

// A cx (b2 kit) whose focus_handle() makes real fake handles; `cx.handles` lists them, in creation order.
export function withHandles(cx) {
  const group = [];
  cx.handles = group;
  cx.focus_handle = () => focusHandle(group);
  return cx;
}

// The handler a builder set on `node` for `name` (and `button` for on_mouse_down, on_mouse_up, on_window_mouse_up). Returns null when none.
export function handlerOn(k, node, name, button = null) {
  const found = k.callsOf(node, name).filter((a) => button === null || a[0] === button);
  const args = found.at(-1);
  if (!args) return null;
  return typeof args[0] === "function" ? args[0] : args[1];
}

// Events as gpui gives them. Positions are window pixels.
export const keyEvent = (keystroke, extra = {}) => ({ keystroke, key: keystroke.split("-").at(-1), ...extra });
export const pointerEvent = (x = 0, y = 0, { platform = false, shift = false, alt = false, click_count = 1, ...extra } = {}) => ({
  position: { x, y }, modifiers: { platform, shift, alt, control: false }, click_count, ...extra,
});

// Senders bound to a cx runner: `run(fn)` calls fn(cx) in a cx that dies when it returns. Each sender throws when the node has no such handler,
// unless `optional: true` (then it returns undefined).
export function senders(k, run) {
  const need = (fn, what, optional) => {
    if (fn) return fn;
    if (optional) return null;
    throw new Error(`no ${what} handler on this element`);
  };
  const out = {
    key(node, keystroke, extra = {}, { optional = false } = {}) {
      const fn = need(handlerOn(k, node, "on_key_down"), "on_key_down", optional);
      return fn ? run((c) => fn(keyEvent(keystroke, extra), c)) : undefined;
    },
    click(node, event = pointerEvent(), { optional = false } = {}) {
      const fn = need(node.onClick, "on_click", optional);
      return fn ? run((c) => fn(event, c)) : undefined;
    },
    down(node, event = pointerEvent(), button = "left") {
      const fn = need(handlerOn(k, node, "on_mouse_down", button), `on_mouse_down(${button})`);
      return run((c) => fn(event, c));
    },
    up(node, event = pointerEvent(), button = "left", { optional = false } = {}) {
      const fn = need(handlerOn(k, node, "on_mouse_up", button), `on_mouse_up(${button})`, optional);
      return fn ? run((c) => fn(event, c)) : undefined;
    },
    // Moves carry the held button, as Herdr gives them (probe P-D1-3): `pressed_button: "left"` unless the event says otherwise.
    move(node, event = pointerEvent(), name = "on_mouse_move") {
      const fn = need(handlerOn(k, node, name), name);
      return run((c) => fn({ pressed_button: "left", ...event }, c));
    },
    windowMove(node, event = pointerEvent()) { return out.move(node, event, "on_window_mouse_move"); },
    // `optional: true` returns undefined when the handler is gone (a drag that Escape ended removes it).
    windowUp(node, event = pointerEvent(), button = "left", { optional = false } = {}) {
      const fn = need(handlerOn(k, node, "on_window_mouse_up", button), `on_window_mouse_up(${button})`, optional);
      return fn ? run((c) => fn(event, c)) : undefined;
    },
    // A whole left drag: press on `from`, move over each `via` node, then release in the window; click handlers are NOT run (gpui
    // reports the click after the release, which the code must drop: call `out.click` yourself to test that).
    drag(from, { start = [0, 0], to = [0, 20], via = [], area = null } = {}) {
      out.down(from, pointerEvent(...start));
      const mover = area ?? from;
      out.windowMove(mover, pointerEvent(...to));
      for (const node of via) out.move(node, pointerEvent(...to));
      return out.windowUp(mover, pointerEvent(...to));
    },
  };
  return out;
}

// A second (or first) sh-files view with its own cx and real focus handles. `h` comes from boot()/d1boot(). The new view starts with its own
// timers: poll() ticks them and fireDebounce() ends short waits of THIS view.
export async function makeView(h) {
  const { k } = h;
  const { default: Module } = await load("mods/sh-files/main.js");
  const cx = withHandles(k.cx());
  const sleeps = [];
  const ticks = [];
  cx.sleep = (ms) => new Promise((resolve) => { sleeps.push({ ms, resolve }); });
  cx.timer.every = (_ms, fn) => { ticks.push(fn); };
  const view = new Module();
  const run = (fn) => during(cx, fn);
  run((c) => view.init({}, c));
  await idle(k);
  const v = { view, cx, run, last: null, sleeps, ticks, handles: cx.handles };
  v.draw = () => { v.last = run((c) => view.render(c)); return v.last; };
  v.redraw = async () => { v.draw(); await idle(k); v.draw(); await idle(k); return v.draw(); };
  v.nodes = (tree = v.last) => k.walk(tree);
  v.node = (id, tree = v.last) => v.nodes(tree).find((n) => n.nodeId === id) ?? null;
  v.require = (id, tree = v.last) => {
    const n = v.node(id, tree);
    if (!n) throw new Error(`no element "${id}" drawn; ids: ${JSON.stringify(v.nodes(tree).map((m) => m.nodeId).filter(Boolean))}`);
    return n;
  };
  v.texts = (tree = v.last) => k.texts(tree);
  v.shows = (text, tree = v.last) => v.texts(tree).some((s) => (text instanceof RegExp ? text.test(s) : s === text));
  v.images = (tree = v.last) => images(k, tree);
  Object.assign(v, senders(k, run));
  v.pressNode = (node, event = {}) => run((c) => {
    const handler = k.handlerOf(node);
    if (!handler) throw new Error("no press handler on this element");
    return handler(event, c);
  });
  v.press = async (id, event = {}) => { const out = v.pressNode(v.require(id), event); await idle(k); return out; };
  v.settle = () => idle(k);
  // A left drag in the order of probe P-D1-3, redrawing between the steps (the handlers of a drag in progress are set by a render):
  // press on row `from`, window move (on the tree area), row move on `over` (a row id; default: none), `between()` (an async hook, e.g. Escape),
  // then the release: window mouse_up, the row click (only when pressed and released on the same row), the row mouse_up. Handlers that are
  // gone after `between` are skipped. Rows are found by id after each redraw.
  v.dragRow = async (from, { start = [20, 40], to = [20, 120], over = null, between = null, areaId = "files-tree-area" } = {}) => {
    v.down(v.require(from), pointerEvent(...start));
    await idle(k); v.draw();
    v.windowMove(v.require(areaId), pointerEvent(...to));
    await idle(k); v.draw();
    if (over) { v.move(v.require(over), pointerEvent(...to)); await idle(k); v.draw(); }
    if (between) { await between(); await idle(k); v.draw(); }
    const area = v.node(areaId);
    if (area) v.windowUp(area, pointerEvent(...to), "left", { optional: true });
    await idle(k); v.draw();
    const target = over ?? from;
    const row = v.node(target);
    if (row && target === from) v.click(row, pointerEvent(...to), { optional: true });
    if (row) v.up(row, pointerEvent(...to), "left", { optional: true });
    await idle(k);
    return v.draw();
  };
  v.poll = async () => { for (const fn of ticks) run((c) => fn(c)); for (const s of sleeps.splice(0).filter((x) => x.ms >= 5000)) s.resolve(); await idle(k); };
  v.fireDebounce = async () => { for (const s of sleeps.splice(0).filter((x) => x.ms <= 2500)) s.resolve(); await idle(k); };
  return v;
}

// boot() of the Files harness with the recorded `image` installed and the primary view replaced by one with real focus handles. Same options as
// boot() (`real: true` gives h.host, the locked real-host; D1 tests that need d1Host swap k.state.exec/readTextFile/writeTextFile themselves).
// h.secondView() makes another view of the same module in the same runtime. h.d1 = the primary view with the senders (key, click, down, up, drag...).
// The ticks and sleeps of the replaced first view stay in h.hook; use h.poll / h.fireDebounce (the primary view's).
export async function d1boot(options = {}) {
  await installD1();
  const h = await boot(options);
  const v = await makeView(h);
  Object.assign(h, {
    view: v.view, cx: v.cx, draw: v.draw, redraw: v.redraw, pressNode: v.pressNode, poll: v.poll, fireDebounce: v.fireDebounce,
    primary: v, d1: v, handles: v.handles,
    images: v.images, secondView: () => makeView(h),
  });
  h.rightClick = (node, event = { position: { x: 40, y: 60 } }) => {
    const handler = handlerOn(h.k, node, "on_mouse_down", "right");
    if (!handler) throw new Error("no right-button handler on this element");
    return v.run((c) => handler(event, c));
  };
  h.press = async (id, event = {}) => { const out = h.pressNode(h.require(id), event); await idle(h.k); return out; };
  await h.redraw();
  return h;
}
