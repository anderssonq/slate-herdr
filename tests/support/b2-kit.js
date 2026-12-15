// Wave B2 fakes (task B2-2). They mimic Herdr's limits (pitfall "fakes mimic Herdr"), on top of tests/support/mod-stubs.js:
//   - v_resizable / resizable_panel: a panel appended to anything that is not a v_resizable group throws; `dragEnd` reports on_resize
//   - TextView.markdown: an element that records selectable() and on_link_click(); `linkClick` plays a click
//   - EditorState: no set_readonly (Herdr has none), records its options, `fire` plays an event
//   - openOverlay / closeOverlay: recorded in state.overlays / state.closed (mod-stubs)
//   - focused(): answers `focus.current`; `focus.moveOnClick(next, fn)` changes it inside a click, as the app could
//   - readTextFile: null for a missing file and at most 1 MiB of a bigger one (Herdr cuts it, so a save could lose the tail)
//   - writeTextFile: compare-and-swap, every call recorded in `counts.writes`
//   - exec, watchFolder, timers, spawn and sleep are counted in `counts`
// Call `b2kit()` once per test: it loads the stubs (first call only), resets every counter and returns the helpers.
import { registerHooks } from "node:module";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const RUNTIMES = ["herdr", "gpui-kit", "gpui-base"];
const PREFIX = "b2-stub:";
const here = new URL("../../", import.meta.url).pathname;

export const MIB = 1048576;
// `pending` = execs started and not yet answered (a test that uses a real exec counts them: a look waits for 0).
export const counts = { pending: 0, exec: 0, execCalls: [], watch: 0, timers: 0, spawns: 0, sleeps: 0, reads: [], writes: [] };
export const focus = { current: null };
export const files = {};
// What spaces() and panes() answer: a test that needs a Files root puts its space here and moves `focus.current`.
export const world = { spaces: [], panes: [] };

let loaded = null;

// Every name a mod or a lib file imports from a runtime, read from the sources (lib/ too, which mod-stubs does not scan).
function importedNames() {
  const names = new Map(RUNTIMES.map((r) => [r, new Set()]));
  const pattern = /import\s*\{([^}]*)\}\s*from\s*"(herdr|gpui-kit|gpui-base)"/g;
  const dirs = [join(here, "lib"), ...readdirSync(join(here, "mods")).map((m) => join(here, "mods", m))];
  for (const dir of dirs) {
    try { if (!statSync(dir).isDirectory()) continue; } catch { continue; }
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".js"))) {
      for (const [, list, runtime] of readFileSync(join(dir, file), "utf8").matchAll(pattern)) {
        for (const name of list.split(",").map((n) => n.trim().split(/\s+as\s+/)[0]).filter(Boolean)) names.get(runtime).add(name);
      }
    }
  }
  const extra = {
    "gpui-kit": ["View", "div", "svg"],
    "gpui-base": ["v_resizable", "resizable_panel", "h_flex", "v_flex", "Button", "InputState", "EditorState", "Input", "Editor", "TextView"],
    herdr: ["theme", "shared", "setShared", "openOverlay", "closeOverlay", "props", "settings", "window"],
  };
  for (const [r, list] of Object.entries(extra)) for (const n of list) names.get(r).add(n);
  return names;
}

// An element as in mod-stubs (every builder call recorded, `child` / `children` fill `kids`), plus the group rule of resizable panels.
export function el(kind, arg) {
  const node = { kind, arg, nodeId: null, onClick: null, kids: [], calls: [] };
  const self = new Proxy(node, {
    get(target, key) {
      if (key in target) return target[key];
      if (typeof key === "symbol" || key === "then") return undefined;
      return (...args) => {
        target.calls.push([key, args]);
        if (key === "id") target.nodeId = args[0];
        else if (key === "on_click") target.onClick = args[0];
        else if (key === "child" || key === "children") {
          const added = key === "child" ? [args[0]] : args[0];
          for (const kid of added) {
            if (kid?.kind === "resizable_panel" && target.kind !== "v_resizable") throw new Error("resizable_panel outside a v_resizable group");
          }
          target.kids.push(...added);
        } else if (key === "when" && args[0]) return args[1](self);
        return self;
      };
    },
  });
  return self;
}

// A pretend EditorState: Herdr has no set_readonly, no line API and no scroll-to-line.
function editorState(opts = {}) {
  let value = opts.value ?? "";
  const handlers = new Map();
  const calls = [];
  const state = {
    opts, calls,
    value: () => value,
    set_value: (next) => { value = next; calls.push(["set_value", next]); },
    on: (name, fn) => { handlers.set(name, fn); },
    fire: (name, event, cx) => handlers.get(name)?.(event, cx),
    type: (next, cx) => { value = next; handlers.get("change")?.({}, cx); },
    focus: () => { calls.push(["focus"]); },
    set_selected_range: (range) => { calls.push(["set_selected_range", range]); },
    release: () => { calls.push(["release"]); },
  };
  editorState.made.push(state);
  return state;
}
editorState.made = [];

// Herdr's readTextFile: null when the file is missing, and at most 1 MiB of a bigger file (the cut can split a character).
const cappedRead = async (path) => {
  counts.reads.push(path);
  if (!(path in files)) return null;
  const bytes = Buffer.from(String(files[path]), "utf8");
  return bytes.length <= MIB ? String(files[path]) : bytes.subarray(0, MIB).toString("utf8");
};
// Compare-and-swap: written only while the file still holds `expected` (null: it does not exist yet).
const casWrite = async (path, text, expected) => {
  counts.writes.push([path, text, expected]);
  const current = path in files ? files[path] : null;
  if (current !== expected) throw new Error(`stale snapshot ${path}`);
  files[path] = text;
};

export async function b2kit() {
  if (!loaded) {
    const stubs = await import(new URL("mod-stubs.js", import.meta.url));
    const g = globalThis.__herdsidianStubs;
    const names = importedNames();
    g["gpui-kit"].div = () => el("div");
    g["gpui-kit"].svg = (path) => el("svg", path);
    g["gpui-base"].v_resizable = (id) => el("v_resizable", id);
    g["gpui-base"].resizable_panel = () => el("resizable_panel");
    g["gpui-base"].h_flex = () => el("div");
    g["gpui-base"].v_flex = () => el("div");
    g["gpui-base"].Button = { new: (id) => el("button", id) };
    g["gpui-base"].EditorState = { new: (opts) => editorState(opts) };
    g["gpui-base"].Editor = { new: (model) => el("editor", model) };
    g["gpui-base"].TextView = { markdown: (id, text) => el("text-view", { id, markdown: text }) };
    g.herdr.theme = () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : `c:${String(k)}`) });
    g.herdr.focused = () => focus.current;
    g.herdr.spaces = () => world.spaces;
    g.herdr.panes = () => world.panes;
    g.herdr.watchFolder = () => { counts.watch++; return Object.assign(new Promise(() => {}), { cancel() {} }); };
    g.herdr.settings = () => ({ zoom: 1 });
    g.herdr.checking = () => false; // `check` mode of Herdr: off
    g.herdr.window = () => ({ platform: "macos", titlebar: "none", fullscreen: false, visible: true });
    g.herdr.home = () => "/nowhere";
    g.herdr.appHome = () => "/nowhere/app";
    g.herdr.pickFolder = async () => null;
    // Our own runtime modules: the same names as mod-stubs, plus every name lib/ asks for.
    registerHooks({
      resolve(specifier, context, next) {
        return RUNTIMES.includes(specifier) ? { url: PREFIX + specifier, shortCircuit: true } : next(specifier, context);
      },
      load(url, context, next) {
        if (!url.startsWith(PREFIX)) return next(url, context);
        const runtime = url.slice(PREFIX.length);
        const lines = [...names.get(runtime)].map((n) => {
          const local = `stub_${n}`;
          return `const ${local} = globalThis.__herdsidianStubs[${JSON.stringify(runtime)}][${JSON.stringify(n)}] ?? globalThis.__herdsidianAnything();\nexport { ${local} as ${n} };`;
        });
        return { format: "module", source: lines.join("\n"), shortCircuit: true };
      },
    });
    loaded = { stubs, g };
  }
  const { stubs } = loaded;
  const { state } = stubs;
  counts.exec = counts.watch = counts.timers = counts.spawns = counts.sleeps = 0;
  counts.reads = [];
  counts.writes = [];
  for (const k of Object.keys(files)) delete files[k];
  editorState.made.length = 0;
  focus.current = null;
  world.spaces = [];
  world.panes = [];
  state.shared = {}; state.props = {}; state.overlays = []; state.closed = []; state.runs = []; state.toasts = []; state.viewport = null;
  state.layout = { id: "root", children: [] };
  counts.execCalls = [];
  counts.pending = 0;
  state.exec = async (cmd, args) => { counts.exec++; counts.execCalls.push([cmd, args]); return { stdout: "", stderr: "", code: 0 }; };
  state.readTextFile = cappedRead;
  state.writeTextFile = casWrite;

  const t = loaded.g.herdr.theme();
  const never = () => new Promise(() => {});

  // A cx that counts: spawn runs its task; timers never fire; sleep never ends. The clipboard and stop_propagation are recorded.
  const cx = () => {
    const c = {
      clipboard: [], stopped: 0, notifies: 0,
      notify() { c.notifies++; },
      stop_propagation() { c.stopped++; },
      write_to_clipboard(text) { c.clipboard.push(text); },
      focus_handle: () => globalThis.__herdsidianAnything(),
      timer: { after() { counts.timers++; }, every() { counts.timers++; } },
      // A short wait (a debounce, sleep(0)) really waits on a timer that does not hold the process; a poll-size wait never ends.
      sleep(ms) { counts.sleeps++; return ms >= 1000 ? never() : new Promise((resolve) => { setTimeout(resolve, ms).unref(); }); },
      spawn(task) { counts.spawns++; return Promise.resolve().then(() => task(c)).catch(() => {}); },
    };
    return c;
  };

  const callsOf = (node, name) => node.calls.filter(([n]) => n === name).map(([, a]) => a);
  const has = (node, name, ...args) => callsOf(node, name).some((a) => JSON.stringify(a) === JSON.stringify(args));
  const texts = (tree) => stubs.walk(tree).flatMap((n) => n.kids.filter((c) => typeof c === "string"));
  // The handler a mouse press would run: on_click, or the left on_mouse_down.
  const handlerOf = (node) => node.onClick ?? callsOf(node, "on_mouse_down").find((a) => a[0] === "left")?.[1] ?? null;
  const press = (node, event = {}, c = cx()) => { const h = handlerOf(node); if (!h) throw new Error("no press handler on this element"); return h(event, c); };
  // The node whose subtree shows `label` and that can be pressed.
  const rowOf = (tree, label) => stubs.walk(tree).find((n) => handlerOf(n) && stubs.walk(n).some((m) => m.kids.includes(label))) ?? null;
  const groups = (tree) => stubs.walk(tree).filter((n) => n.kind === "v_resizable");
  const panels = (group) => group.kids.filter((k) => k.kind === "resizable_panel");
  // The end of a drag: Herdr calls on_resize once with the sizes of the drawn panels, in panel order.
  const dragEnd = (group, sizes, c = cx()) => {
    const [handler] = callsOf(group, "on_resize")[0] ?? [];
    if (!handler) throw new Error("the group has no on_resize handler");
    return handler(sizes, c);
  };
  // A link click in a rendered TextView.
  const linkClick = (node, url, c = cx()) => { const [handler] = callsOf(node, "on_link_click")[0] ?? []; if (!handler) throw new Error("no on_link_click"); return handler(url, c); };
  // Runs `fn` while the fake focus moves to `next` (a click in a mod pane could move it).
  const moveFocusDuring = (next, fn) => { focus.current = next; return fn(); };

  return {
    ...stubs, t, counts, focus, world, files, MIB, el, editorState, cx, callsOf, has, texts, handlerOf, press, rowOf, groups, panels, dragEnd, linkClick, moveFocusDuring,
  };
}

// The module under test as the app builds it: init, then render, each with a fresh cx.
export async function mountMod(rel, k, { props = {} } = {}) {
  k.state.props = props;
  const { default: Module } = await import(new URL(rel, new URL("../../", import.meta.url)));
  const view = new Module();
  const cx = k.cx();
  view.init({}, cx);
  return { view, cx, render: () => view.render(cx) };
}
