// Fakes for the sh-usage mod (task U2e). They mimic Herdr's limits, not the mod's code (pitfall "fakes mimic Herdr").
// A new file because tests/support/mod-stubs.js and b2-kit.js are locked and do not know HoverCard, PathBuilder, Background,
// image, knownAgents, home or updates (an unknown name there becomes an "anything" proxy, so a pill inside a HoverCard would
// be invisible). Own hooks, own registry: nothing here is shared with the other kits.
//
// What it does, in the order of the plan (usage-plan.md 2.6, 2.9, 12 amendments A1-A4):
//   - Every runtime name is served from the module the .d.ts declares (mods/sh-rail/gpui-kit.d.ts, the copy of Herdr's own):
//     `HoverCard`, `h_flex`, `v_flex`, `Button`, `v_resizable` ... from "gpui-base"; `PathBuilder`, `Background`,
//     `svg`, `div`, `View` ... from "gpui-kit". A mod that imports a name from the wrong module fails to link, as in Herdr.
//   - Elements record every builder call. `HoverCard` has a `trigger` and a `content` slot (a slot element is also walked, and
//     adding it as a child as well throws, as in Herdr).
//   - `PathBuilder` throws on a coordinate that is not a finite number or "<finite>%". `window.paint_path` records the paint.
//   - `div().bg(Background)` throws a TypeError (A3), as Herdr does.
//   - Timers and `cx.sleep` are driven by the test: `kit.advance(ms)` moves the clock (Date.now too) and fires what is due.
//   - `knownAgents` can reject or hang; `exec` is a hook. `readTextFile` is as the locked b2-kit models Herdr (B10): null for a
//     missing file and at most 1 MiB of a bigger one (a cut). `writeTextFile` is compare-and-swap with Herdr one error, and
//     creates missing folders when `expected` is null (A1).
//   - `openOverlay` returns ids and records specs; `closeOverlay` records ids.
//   - Per copy (B3, B4, B9): props(), cx and the nextCommand queue live in an AsyncLocalStorage store that init, render, handlers,
//     tasks and timers run in; `sendCommand` feeds every mounted copy that is not closed; after `copy.close()` its cx is dead and
//     its tasks and timers stop. cx.spawn answers a Task { cancel, is_done } (a cancelled task stops at its next sleep); timer
//     handlers get the copy async cx; cx.notify() during render throws; init gets null. The "herdr" names come from the
//     `declare module "herdr"` block of the .d.ts. `checking()` and `window().visible` are switches; window() is null while checking.
//   - The clock is fixed at 2026-12-10T08:00:00Z in reset(); TZ is UTC.
process.env.TZ = "UTC";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { AsyncLocalStorage, AsyncResource } from "node:async_hooks";
import { during } from "./live-cx.js";

const root = new URL("../../", import.meta.url);
const PREFIX = "usage-kit:";
const RUNTIMES = ["herdr", "gpui-kit", "gpui-base"];
const MIB = 1048576;
// A6: the open dialog copy sets globalThis[DIALOG_MARK] = { id: props().overlay } in init and clears it in close(cx).
export const DIALOG_MARK = Symbol.for("sh-usage.dialog");
const CAS_ERROR = "`herdr.writeTextFile`: The file changed outside Herdr. Reload before saving; your draft is still here.";
const BG_ERROR = "unsupported argument type; expected null, boolean, number, string or function";

// ---- the names each runtime module declares (read from the .d.ts, so a name in the wrong module fails to link) ----
function declaredNames() {
  const text = readFileSync(new URL("mods/sh-rail/gpui-kit.d.ts", root), "utf8");
  const lines = text.split("\n");
  const names = new Map();
  let current = null;
  for (const line of lines) {
    const head = /^declare module "([^"]+)" \{/.exec(line);
    if (head) { current = head[1]; names.set(current, new Set()); continue; }
    const exp = current && /^ {2}export (?:abstract )?(?:function|const|class) ([A-Za-z_$][\w$]*)/.exec(line);
    if (exp) names.get(current).add(exp[1]);
  }
  return names;
}

// ---- an object that accepts any property read or call, for runtime parts a test does not look at ----
const anything = () => {
  const value = new Proxy(function () {}, {
    get: (_t, key) => (key === Symbol.toPrimitive ? () => "" : key === "then" ? undefined : value),
    apply: () => value,
  });
  return value;
};

// ---- elements ----
const SLOTS = new Set(["trigger", "content"]);
const isEl = (x) => x && typeof x === "object" && "kids" in x;

// A recorded element. Every builder call is kept in `calls` as [name, args]. `child`, `children`, `id`, `on_click` and `when`
// work as in mod-stubs. Added: `bg` takes a Color, not a Background (A3); `trigger` and `content` fill a slot.
export function el(kind, arg) {
  const node = { kind, arg, nodeId: null, onClick: null, kids: [], slots: {}, calls: [] };
  const self = new Proxy(node, {
    get(target, key) {
      if (key in target) return target[key];
      if (typeof key === "symbol" || key === "then") return undefined;
      return (...args) => {
        if (key === "bg" && args[0] !== null && args[0] !== undefined && typeof args[0] === "object") throw new TypeError(BG_ERROR);
        target.calls.push([key, args]);
        if (key === "id") target.nodeId = args[0];
        else if (key === "on_click") target.onClick = args[0];
        else if (key === "child" || key === "children") {
          const added = key === "child" ? [args[0]] : [...args[0]];
          for (const kid of added) {
            if (Object.values(target.slots).includes(kid)) throw new Error(`a slot element cannot also be a child (${target.kind})`);
          }
          target.kids.push(...added);
        } else if (SLOTS.has(key)) {
          if (target.kids.includes(args[0])) throw new Error(`a child element cannot also fill the ${key} slot (${target.kind})`);
          target.slots[key] = args[0];
          target.kids.push(args[0]);
        } else if (key === "when" && args[0]) return args[1](self);
        return self;
      };
    },
  });
  return self;
}

export const walk = (node, seen = []) => {
  if (!node || typeof node !== "object" || !("kids" in node)) return seen;
  seen.push(node);
  for (const child of node.kids) walk(child, seen);
  return seen;
};
export const findById = (tree, id) => walk(tree).find((n) => n.nodeId === id) ?? null;
export const texts = (tree) => walk(tree).flatMap((n) => n.kids.filter((c) => typeof c === "string" || typeof c === "number").map(String));
export const callsOf = (node, name) => node.calls.filter(([n]) => n === name).map(([, a]) => a);
export const has = (node, name, ...args) => callsOf(node, name).some((a) => JSON.stringify(a) === JSON.stringify(args));
export const svgPaths = (tree) => walk(tree).filter((n) => n.kind === "svg").map((n) => n.arg);
export const paints = (tree) => walk(tree).filter((n) => n.kind === "paint_path").map((n) => n.arg);

// ---- PathBuilder, Background, paint_path ----
const PERCENT = /^-?(?:\d+(?:\.\d+)?|\.\d+)%$/;
function coordinate(v, where) {
  const ok = (typeof v === "number" && Number.isFinite(v)) || (typeof v === "string" && PERCENT.test(v) && Number.isFinite(Number.parseFloat(v)));
  if (!ok) throw new TypeError(`PathBuilder.${where}: a coordinate must be a finite number or "<finite>%", got ${JSON.stringify(v)} (${typeof v})`);
  return v;
}
const finiteNumber = (v, where) => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new TypeError(`${where}: expected a finite number, got ${String(v)}`);
  return v;
};

function pathBuilder(mode, width) {
  const path = { __path: true, mode, width, ops: [], dash: null, closed: false };
  const self = {
    move_to: (x, y) => { path.ops.push(["move_to", coordinate(x, "move_to"), coordinate(y, "move_to")]); return self; },
    line_to: (x, y) => { path.ops.push(["line_to", coordinate(x, "line_to"), coordinate(y, "line_to")]); return self; },
    curve_to: (...a) => { path.ops.push(["curve_to", ...a.map((v) => coordinate(v, "curve_to"))]); return self; },
    cubic_bezier_to: (...a) => { path.ops.push(["cubic_bezier_to", ...a.map((v) => coordinate(v, "cubic_bezier_to"))]); return self; },
    arc_to: (rx, ry, rot, large, sweep, x, y) => {
      path.ops.push(["arc_to", coordinate(rx, "arc_to"), coordinate(ry, "arc_to"), finiteNumber(rot, "arc_to"), large, sweep, coordinate(x, "arc_to"), coordinate(y, "arc_to")]);
      return self;
    },
    add_polygon: (points, closed) => {
      for (const p of points) { coordinate(p[0], "add_polygon"); coordinate(p[1], "add_polygon"); }
      path.ops.push(["add_polygon", points.map((p) => [...p]), closed === true]);
      return self;
    },
    close: () => { path.closed = true; path.ops.push(["close"]); return self; },
    dash_array: (values) => {
      if (!Array.isArray(values) || values.length === 0) throw new TypeError("dash_array: expected a non-empty array of numbers");
      path.dash = values.map((v) => finiteNumber(v, "dash_array"));
      return self;
    },
    build: () => ({ ...path, ops: path.ops.map((o) => [...o]) }),
  };
  return self;
}
const PathBuilder = {
  fill: () => pathBuilder("fill", null),
  stroke: (width) => { finiteNumber(width, "PathBuilder.stroke"); return pathBuilder("stroke", width); },
};

const colorString = (c, where) => {
  if (typeof c !== "string") throw new TypeError(`${where}: expected a color string, got ${typeof c}`);
  return c;
};
const background = (type, props) => ({ __background: true, type, ...props, opacity() { return this; }, color_space() { return this; } });
const Background = {
  solid: (color) => background("solid", { color: colorString(color, "Background.solid") }),
  stop: (color, percentage) => ({ __stop: true, color: colorString(color, "Background.stop"), percentage: finiteNumber(percentage, "Background.stop") }),
  linear_gradient: (angle, from, to) => background("linear_gradient", { angle: finiteNumber(angle, "linear_gradient"), from, to }),
  pattern_slash: (color, width, interval) => background("pattern_slash", {
    color: colorString(color, "Background.pattern_slash"), width: finiteNumber(width, "pattern_slash"), interval: finiteNumber(interval, "pattern_slash"),
  }),
  checkerboard: (color, size) => background("checkerboard", { color: colorString(color, "Background.checkerboard"), size: finiteNumber(size, "checkerboard") }),
};

// A plain-object dark theme in which every color has its own hex, so a test can tell `raised` from `hover` and `foreground`
// from `accent` (the shipped theme repeats some). Not a Proxy: a mod reads real strings (alpha() slices them).
function distinctTheme() {
  const names = ["foreground", "muted", "dim", "canvas", "chrome", "surface", "popover", "raised", "hover", "selected", "border", "input",
    "accent", "accent_foreground", "solid", "solid_foreground", "ring", "working", "blocked", "done", "idle", "unknown", "link",
    "mark_1", "mark_2", "mark_3", "mark_4", "background", "selection"];
  const t = {};
  names.forEach((name, i) => {
    const part = (k) => (0x20 + ((i * 7 + k * 53) % 0x90)).toString(16).padStart(2, "0");
    t[name] = `#${part(0)}${part(1)}${part(2)}`;
  });
  t.canvas = "#101418"; // dark: isDark() reads it
  return t;
}

// ---- the kit ----
let loaded = null;

export async function usageKit() {
  if (!loaded) loaded = build();
  const kit = loaded;
  kit.reset();
  return kit;
}

// The fixed clock of every test (the V1 vector of the pace plan: Thursday 2026-12-10 08:00 UTC).
const NOW = Date.parse("2026-12-10T08:00:00Z");

function build() {
  const declared = declaredNames();
  const anyHost = anything();
  const registry = { herdr: {}, "gpui-kit": {}, "gpui-base": {} };
  globalThis.__usageKitStubs = registry;
  globalThis.__usageKitAnything = anything;

  const kit = { hooks: {}, counts: {}, errors: [], copies: [] };
  const clock = { now: NOW, queue: [], seq: 0 };
  Date.now = () => clock.now;
  // B3: what a copy owns (props, cx, command queue) travels with its async work.
  const als = new AsyncLocalStorage();
  const current = () => als.getStore() ?? null;

  const tick = () => new Promise((resolve) => { setImmediate(resolve); });
  // An entry belongs to a copy and, for a sleep, to a task: a closed copy or a cancelled task never fires it (B2, B9).
  const schedule = (due, fire, { every = null, copy = null, task = null } = {}) => {
    const entry = { due, fire, every, copy, task, seq: clock.seq++, cancelled: false };
    clock.queue.push(entry);
    return entry;
  };
  const dead = (e) => e.cancelled || e.copy?.closed || e.task?.cancelled;
  kit.advance = async (ms = 0) => {
    const target = clock.now + ms;
    let guard = 0;
    await tick();
    for (;;) {
      clock.queue = clock.queue.filter((e) => !dead(e));
      const due = clock.queue.filter((e) => e.due <= target).sort((a, b) => a.due - b.due || a.seq - b.seq)[0];
      if (!due) break;
      if (++guard > 200000) throw new Error("kit.advance: more than 200000 timers fired (a loop with no wait?)");
      clock.now = Math.max(clock.now, due.due);
      if (due.every) { due.due += due.every; due.seq = clock.seq++; } else clock.queue.splice(clock.queue.indexOf(due), 1);
      due.fire();
      await tick();
    }
    clock.now = target;
    await tick();
  };
  // Lets started work finish: what is due now fires, and the promise queue drains a few times.
  kit.settle = async () => { await kit.advance(0); for (let i = 0; i < 5; i++) await tick(); };
  kit.now = () => clock.now;

  // ---- cx: one per copy (the call cx) and one per task or timer (the async cx, which outlives the call) ----
  // Counters of every copy together; it is also a bare cx for the pure view tests, which call a handler directly.
  kit.cx = { notifies: 0, stopped: 0, stop_propagation() { kit.cx.stopped++; }, notify() {} };
  kit.rendering = 0;
  const stale = (copy, what) => { if (copy.closed) throw new Error(`stale context: cx.${what} used after its copy was closed`); };
  function makeCx(copy, task) {
    const cx = {
      notify() {
        stale(copy, "notify");
        if (kit.rendering) throw new Error("cx.notify() is not allowed during render");
        copy.notifies++; kit.cx.notifies++;
      },
      stop_propagation() { kit.cx.stopped++; },
      focus_handle: () => anything(),
      timer: {
        after(ms, fn) { return timer(copy, ms, fn, null); },
        every(ms, fn) { return timer(copy, ms, fn, ms); },
      },
      sleep(ms) {
        stale(copy, "sleep");
        if (task?.cancelled) return new Promise(() => {}); // a cancelled task stops at its next sleep
        return new Promise((resolve) => { schedule(clock.now + ms, AsyncResource.bind(resolve), { copy, task }); });
      },
      spawn(fn) { stale(copy, "spawn"); return spawn(copy, fn, task); },
    };
    return cx;
  }
  function spawn(copy, fn, parent) {
    const t = { cancelled: false, finished: false, children: [] };
    parent?.children.push(t);
    const handle = {
      cancel() { t.cancelled = true; for (const c of t.children) c.cancelled = true; },
      is_done() { return t.cancelled || t.finished; },
    };
    const taskCx = makeCx(copy, t);
    als.run(copy, () => {
      Promise.resolve().then(() => fn(taskCx)).catch((e) => { kit.errors.push(e); }).finally(() => { t.finished = true; });
    });
    return handle;
  }
  function timer(copy, ms, fn, every) {
    stale(copy, "timer");
    const t = { cancelled: false, children: [] };
    const taskCx = makeCx(copy, t);
    const bound = AsyncResource.bind(() => { als.run(copy, () => { try { fn(taskCx); } catch (e) { kit.errors.push(e); } }); });
    const entry = schedule(clock.now + ms, bound, { every, copy, task: t });
    return {
      cancel() { t.cancelled = true; entry.cancelled = true; },
      is_done() { return t.cancelled || (!every && !clock.queue.includes(entry)); },
    };
  }

  // ---- files ----
  kit.files = new Map();
  kit.dirs = new Set();
  // B10: as the locked b2-kit: null for a missing file, and at most 1 MiB of a bigger one (the cut can split a character).
  const read = async (path) => {
    kit.counts.reads.push(path);
    if (!kit.files.has(path)) return null;
    const bytes = Buffer.from(kit.files.get(path), "utf8");
    return bytes.length <= MIB ? kit.files.get(path) : bytes.subarray(0, MIB).toString("utf8");
  };
  const write = async (path, text, expected) => {
    kit.counts.writes.push([path, text, expected]);
    const exists = kit.files.has(path);
    const stale = exists ? kit.files.get(path) !== expected : expected !== null;
    if (stale) throw new Error(CAS_ERROR);
    if (!exists) {
      // A1: a new file creates its missing folders.
      const parts = path.split("/").slice(0, -1);
      for (let i = 2; i <= parts.length; i++) kit.dirs.add(parts.slice(0, i).join("/"));
    }
    kit.files.set(path, text);
    return null;
  };

  // ---- herdr (every declared name is served; the ones a test drives are real, the rest answer "anything") ----
  const herdr = {
    theme: () => kit.theme,
    run: (name, args) => { kit.runs.push([name, args]); return null; },
    // B4: one queue per copy; sendCommand feeds every copy that is mounted and not closed.
    nextCommand: () => {
      const copy = current();
      if (!copy) throw new Error("nextCommand() called outside a copy");
      return copy.commands.length ? Promise.resolve(copy.commands.shift()) : new Promise((resolve) => { copy.waiters.push(resolve); });
    },
    readTextFile: (path, options) => kit.hooks.readTextFile(path, options),
    writeTextFile: (path, text, expected) => kit.hooks.writeTextFile(path, text, expected),
    exec: (command, args = [], options = {}) => {
      kit.counts.exec++;
      kit.counts.execCalls.push([command, args, options]);
      return kit.hooks.exec(command, args, options);
    },
    knownAgents: (options) => { kit.counts.knownAgents++; return kit.hooks.knownAgents(options); },
    openOverlay: (spec) => { const id = `overlay-${kit.overlays.length + 1}`; kit.overlays.push({ id, spec }); return id; },
    closeOverlay: (id) => { kit.closed.push(id); return null; },
    watchFolder: () => Object.assign(new Promise(() => {}), { cancel() {} }),
    spaces: () => kit.spaces,
    panes: () => kit.panes,
    agents: () => [],
    keys: () => ({}),
    focused: () => kit.focus,
    props: () => current()?.props ?? {},
    // `herdr-app check` has no window: window() is null while checking().
    window: () => (kit.checking ? null : {
      platform: "macos", titlebar: "none", buttons: false, maximized: false, fullscreen: false, active: true, visible: kit.visible,
    }),
    settings: () => ({ zoom: 1, font_family: kit.mono }),
    checking: () => kit.checking,
    home: () => "/fakehome/tester",
    appHome: () => "/fakehome/tester/.config/herdr-app",
    updates: () => kit.updates,
  };
  registry.herdr = herdr;

  // ---- gpui-kit and gpui-base ----
  const componentOf = (kind) => ({ new: (id) => el(kind, id) });
  registry["gpui-kit"] = {
    View: class {},
    div: () => el("div"),
    svg: (path) => el("svg", path),
    PathBuilder,
    Background,
  };
  registry["gpui-base"] = {
    h_flex: () => el("div"),
    v_flex: () => el("div"),
    v_resizable: (id) => el("v_resizable", id),
    resizable_panel: () => el("resizable_panel"),
    HoverCard: componentOf("hover_card"),
    Button: componentOf("button"),
  };

  // gpui's global: paint_path checks its arguments and answers an element the tests read back with paints().
  const paintPath = (path, background) => {
    if (!path || path.__path !== true) throw new TypeError("paint_path: expected a built Path");
    if (!(typeof background === "string" || (background && background.__background === true))) throw new TypeError("paint_path: expected a Background or a Color");
    return el("paint_path", { path, background });
  };
  globalThis.window = new Proxy(anyHost, {
    get: (_t, key) => (key === "paint_path" ? paintPath : anyHost[key]),
  });

  // ---- module hooks: a name outside the module the .d.ts declares does not link ----
  registerHooks({
    resolve(specifier, context, next) {
      return RUNTIMES.includes(specifier) ? { url: PREFIX + specifier, shortCircuit: true } : next(specifier, context);
    },
    load(url, context, next) {
      if (!url.startsWith(PREFIX)) return next(url, context);
      const runtime = url.slice(PREFIX.length);
      const lines = [...(declared.get(runtime) ?? [])].map((n) => {
        const local = `stub_${n}`;
        return `const ${local} = globalThis.__usageKitStubs[${JSON.stringify(runtime)}][${JSON.stringify(n)}] ?? globalThis.__usageKitAnything();\nexport { ${local} as ${n} };`;
      });
      return { format: "module", source: lines.join("\n"), shortCircuit: true };
    },
  });

  // ---- errors anywhere: unhandled rejections and console errors ----
  process.on("unhandledRejection", (e) => { kit.errors.push(e); });
  console.error = (...args) => { kit.errors.push(new Error(`console.error: ${args.map(String).join(" ")}`)); };

  // ---- per-test reset ----
  kit.reset = () => {
    delete globalThis[DIALOG_MARK]; // A6: the marker an open dialog copy leaves on the shared global
    for (const c of kit.copies) c.closed = true;
    kit.copies = [];
    kit.counts = { exec: 0, execCalls: [], knownAgents: 0, reads: [], writes: [] };
    kit.errors.length = 0;
    kit.files.clear();
    kit.dirs.clear();
    clock.queue = [];
    clock.now = NOW; // B7
    kit.cx.notifies = kit.cx.stopped = 0;
    kit.rendering = 0;
    kit.runs = [];
    kit.overlays = [];
    kit.closed = [];
    kit.spaces = [];
    kit.panes = [];
    kit.focus = null;
    kit.checking = false;
    kit.visible = true;
    kit.mono = "Fixture Mono";
    kit.theme = distinctTheme();
    kit.updates = {
      app: { version: "0.1.21", available: null, ready: null, updates: true, downloading: false, error: null },
      notes: [], core: { version: "0.1.21", managed: null, ready: null, updating: false, error: null },
      mode: "auto", off_because: null, checked: null, check_failed: false, checks: true, checking: false,
    };
    kit.agents = [{ key: "claude", name: "Claude", installed: true, run: ["claude"] }];
    kit.hooks.exec = async () => ({ stdout: "", stderr: "", code: 0 });
    kit.hooks.readTextFile = read;
    kit.hooks.writeTextFile = write;
    kit.hooks.knownAgents = async () => kit.agents;
  };

  // ---- switches a test uses ----
  // knownAgents: a list, a rejection, or a promise that never ends.
  kit.setAgents = (list) => { kit.agents = list; kit.hooks.knownAgents = async () => kit.agents; };
  kit.rejectAgents = (message = "cannot list agents") => { kit.hooks.knownAgents = async () => { throw new Error(message); }; };
  kit.hangAgents = () => { kit.hooks.knownAgents = () => new Promise(() => {}); };
  // A key command as Herdr delivers it: the bare name, to every copy that is mounted and not closed.
  kit.sendCommand = (name) => {
    for (const copy of kit.copies) {
      if (copy.closed) continue;
      const waiter = copy.waiters.shift();
      if (waiter) waiter(name); else copy.commands.push(name);
    }
  };
  // exec answers the Claude OAuth script with a usage body (the script prints the body, a newline, then the HTTP status).
  // The defaults are the V1 vector (reading 42% of the week at the fixed clock heads for 98%).
  kit.answerClaude = ({ five = 30, seven = 42, fiveResets = 2 * 3600000, sevenResets = Date.parse("2026-12-14T00:00:00Z") - NOW } = {}) => {
    kit.hooks.exec = async (command, args) => {
      const script = [command, ...args].join(" ");
      if (script.includes("api.anthropic.com")) {
        const body = JSON.stringify({
          five_hour: { utilization: five, resets_at: new Date(clock.now + fiveResets).toISOString() },
          seven_day: { utilization: seven, resets_at: new Date(clock.now + sevenResets).toISOString() },
        });
        return { stdout: `${body}\n200`, stderr: "", code: 0 };
      }
      return { stdout: "", stderr: "", code: 0 };
    };
  };
  // Every exec answers after `ms` of the kit clock (a slow `curl` or `codex` call): the answer waits for kit.advance.
  kit.delayExec = (ms) => {
    const inner = kit.hooks.exec;
    kit.hooks.exec = async (...args) => {
      await new Promise((resolve) => { schedule(clock.now + ms, AsyncResource.bind(resolve)); });
      return inner(...args);
    };
  };
  kit.errorTexts = () => kit.errors.map((e) => String(e?.message ?? e));

  // ---- driving a module as the app does ----
  // Loads mods/sh-usage/<file> as a View, runs init (first argument null, as Herdr passes it) and every render and handler
  // through `during()` (a cx that dies when the call returns) inside the copy's own context (its props, its command queue).
  // A Herdr repaint only happens after cx.notify(): `sync()` draws again only then. cx.notify() inside render throws.
  kit.mount = async (rel, { props = {} } = {}) => {
    let Module;
    try { ({ default: Module } = await import(new URL(rel, root))); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
    const view = new Module();
    const ctx = { props, commands: [], waiters: [], closed: false, notifies: 0 };
    kit.copies.push(ctx);
    const callCx = makeCx(ctx, null);
    const copy = { view, props, tree: null, seen: -1, ctx };
    const run = (fn) => als.run(ctx, () => during(callCx, fn));
    copy.draw = () => {
      copy.seen = ctx.notifies;
      kit.rendering++;
      try { copy.tree = run((c) => view.render(c)); } finally { kit.rendering--; }
      return copy.tree;
    };
    copy.sync = () => (ctx.notifies !== copy.seen ? copy.draw() : copy.tree);
    copy.settle = async (ms = 0) => { await (ms ? kit.advance(ms) : kit.settle()); return copy.sync(); };
    copy.find = (id) => findById(copy.tree, id);
    copy.need = (id) => {
      const node = copy.find(id);
      if (!node) throw new Error(`no element "${id}" is drawn; ids: ${JSON.stringify(walk(copy.tree).map((n) => n.nodeId).filter(Boolean))}`);
      return node;
    };
    copy.ids = () => walk(copy.tree).map((n) => n.nodeId).filter(Boolean);
    copy.texts = () => texts(copy.tree);
    const handlerOf = (node, name, button) => {
      const hit = node.calls.find(([n, a]) => n === name && (button === undefined || a[0] === button));
      return hit ? hit[1].find((x) => typeof x === "function") : null;
    };
    copy.press = (id) => { const node = copy.need(id); if (!node.onClick) throw new Error(`"${id}" has no on_click`); return run((c) => node.onClick({}, c)); };
    copy.hover = (id, on) => {
      const handler = handlerOf(copy.need(id), "on_hover");
      if (!handler) throw new Error(`"${id}" has no on_hover`);
      return run((c) => handler(on, c));
    };
    copy.mouseDown = (id, event = {}) => {
      const handler = handlerOf(copy.need(id), "on_mouse_down", "left");
      if (!handler) throw new Error(`"${id}" has no left on_mouse_down`);
      return run((c) => handler(event, c));
    };
    // The root reports its size (Herdr: on_size_change on the root element, after layout).
    copy.resize = (width, height = 32) => {
      const node = walk(copy.tree).find((n) => callsOf(n, "on_size_change").length);
      if (!node) throw new Error("no element has on_size_change");
      const handler = handlerOf(node, "on_size_change");
      return run((c) => handler({ width, height }, c));
    };
    // Herdr's lifecycle when the overlay goes away (Esc, the close button, closeOverlay): an async close(cx) with a live cx.
    // B9: afterwards the copy's cx is dead and its tasks and timers stop.
    copy.close = async () => {
      await als.run(ctx, async () => { await view.close?.(makeCx(ctx, null)); });
      ctx.closed = true;
    };
    run((c) => view.init(null, c)); // B8
    copy.draw();
    return copy;
  };

  // Everything the host would have shown as a failure: errors, "stale context" text, unhandled rejections.
  kit.cleanProblems = (copy) => [
    ...kit.errorTexts(),
    ...(copy?.tree ? texts(copy.tree).filter((s) => /stale context/i.test(s)) : []),
  ];

  return kit;
}
