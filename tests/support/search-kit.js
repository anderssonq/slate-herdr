// Wave C test kit for Search (task C1a). It mimics Herdr as the C0p probes showed (.spec/probes.md "C0p probes (2026-12-11)"), on top of
// tests/support/b2-kit.js, so a fake is never kinder than the host (R-C-8):
//   exec            a program that is not installed REJECTS with Herdr's text (P-C-2 c); a nonzero exit RESOLVES with stderr; output is cut
//                   SILENTLY at 8388608 characters with code 0 (P-C-2 a); a handler that answers { timeout: true } REJECTS with
//                   "took longer than N s and was stopped" (N = opts.timeout / 1000, default 30; P-C-2 b); the options of every call are kept.
//   readTextFile    null for a missing file, at most 1 MiB (b2-kit); `/usr/bin/wc -c <abs>` answers the byte size of `files[abs]`.
//   Input           InputState fake: the Find field. `type()` fires "change". Enter, cmd-enter, up, down and escape BUBBLE to the card's
//                   on_key_down (enter and cmd-enter also fire `submit`, with `secondary`); tab reaches only a `mod:` binding, else the
//                   focus moves (the field blurs); a bound key goes to the command loop ONLY (and `submit` for enter); a click on a row
//                   blurs the field first, so it stays blurred unless the click handler calls field.focus() (P-C-1 a to e).
//   nextCommand     a queue: `k.command("expand")` resolves the loop of the newest mounted view.
//   agents()        `k.room.agents`.
// Contract of the view that the mounted tests rely on (ids the code author draws):
//   card "search" (track_focus + on_key_down); the Find field is the ONE Input; toggles "toggle-case", "toggle-word", "toggle-regex";
//   scope pills "scope-files", "scope-vault", "scope-commits"; the Results section header "results" and its Maximize button "max-results";
//   a hit row "hit-<hitKey>" (hitKey of search-model.js), a group header "group-<scope>:<path>" ("group-commits:" for Commits);
//   the footer shows footerText(). Keys are read ONCE each in the card on_key_down with e.keystroke (enter, cmd-enter, up, down, escape, tab).
// Engine contract (R68): the engine (rg or git grep) is detected PER VIEW in init (exec rg --version) and kept on the view, never at module level,
//   so a second mount asks again. The keyboard starts with no focus; `m.type` focuses the field; command waiters carry a mount generation.
// Call `await searchKit()` once per test: it resets every counter and returns the b2-kit helpers plus the Search ones.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { b2kit } from "./b2-kit.js";
import { during } from "./live-cx.js";

const repo = new URL("../../", import.meta.url);
export const EXEC_CAP = 8388608;
export const MISSING = (program) => `\`herdr.exec\`: cannot run ${program}: No such file or directory (os error 2)`;
export const TIMED_OUT = (program, ms = 30000) => `\`herdr.exec\`: ${program} took longer than ${ms / 1000} s and was stopped`;

// State shared by the stubs that are bound at the first import of a mod.
const room = { agents: [], fields: [] };
// Command waiters carry the mount generation that asked: a loop of an older mount never gets a command.
const hooks = { queue: [], waiting: [], gen: 0 };
const deliver = (name) => { hooks.waiting = hooks.waiting.filter((w) => w.gen === hooks.gen); const w = hooks.waiting.pop(); if (w) w.resolve(name); else hooks.queue.push(name); };
let patched = false;

// The Find field: an InputState that tracks the focus and plays events.
function fieldState(opts = {}) {
  let value = opts.value ?? "";
  const handlers = new Map();
  const s = {
    opts, calls: [], focused: false,
    value: () => value,
    set_value(next) { value = next; s.calls.push(["set_value", next]); },
    on(name, fn) { handlers.set(name, fn); return true; },
    fire(name, event = {}, cx = globalThis.__herdsidianAnything()) { return handlers.get(name)?.(event, cx); },
    type(next, cx) { value = next; return s.fire("change", {}, cx); },
    focus() { s.calls.push(["focus"]); if (!s.focused) { s.focused = true; s.fire("focus"); } },
    blur() { s.calls.push(["blur"]); if (s.focused) { s.focused = false; s.fire("blur"); } },
    release() { s.calls.push(["release"]); },
  };
  const own = new Proxy(s, {
    get: (t, key) => (key in t ? t[key] : typeof key === "symbol" || key === "then" ? undefined : (...args) => { t.calls.push([key, ...args]); }),
  });
  room.fields.push(own);
  return own;
}

function patch(g) {
  if (patched) return;
  patched = true;
  g.herdr.nextCommand = () => (hooks.queue.length ? Promise.resolve(hooks.queue.shift()) : new Promise((resolve) => { hooks.waiting.push({ resolve, gen: hooks.gen }); }));
  g.herdr.agents = () => room.agents;
  g["gpui-base"].InputState = { new: (opts) => fieldState(opts) };
}

// ---- builders of what the engines print (the real formats, probes and H2) ----

const bytes = (text) => Buffer.byteLength(text, "utf8");
const occurrences = (text, part) => {
  const out = [];
  for (let at = text.indexOf(part); at >= 0 && part; at = text.indexOf(part, at + part.length)) out.push(at);
  return out;
};

// `rg --json` for hits [{ path, line, text, match }]: begin / match / end per file, then a summary. `match` is a string or a list of
// strings; start and end are UTF-8 BYTE offsets in the line (H2). Paths print with the "./" the engine gives for the path ".".
export function rgJson(hits) {
  const out = [];
  const files = [...new Set(hits.map((h) => h.path))];
  for (const path of files) {
    out.push(JSON.stringify({ type: "begin", data: { path: { text: `./${path}` } } }));
    for (const h of hits.filter((x) => x.path === path)) {
      const submatches = [].concat(h.match ?? []).flatMap((m) => occurrences(h.text, m).map((at) => ({ match: { text: m }, start: bytes(h.text.slice(0, at)), end: bytes(h.text.slice(0, at)) + bytes(m) })));
      out.push(JSON.stringify({ type: "match", data: { path: { text: `./${path}` }, lines: { text: `${h.text}\n` }, line_number: h.line, absolute_offset: 0, submatches } }));
    }
    out.push(JSON.stringify({ type: "end", data: { path: { text: `./${path}` }, binary_offset: null, stats: {} } }));
  }
  out.push(JSON.stringify({ type: "summary", data: { stats: { matches: hits.length } } }));
  return `${out.join("\n")}\n`;
}

// `git grep -n --column --null` for hits [{ path, line, text, match }]: path NUL line NUL column NUL text, column in BYTES from 1.
export const gitGrepOut = (hits) => hits.map((h) => `${h.path}\0${h.line}\0${bytes(h.text.slice(0, Math.max(0, h.text.indexOf(h.match)))) + 1}\0${h.text}\n`).join("");

// `git log --format=%H%x00%s%x00%an%x00%ar%x1e` for [{ hash, subject, author, age }]: git ends each entry with a newline.
export const commitsOut = (list) => list.map((c) => `${c.hash}\0${c.subject}\0${c.author ?? "Ander"}\0${c.age ?? "2 days ago"}\x1e\n`).join("");

// A 40-hex hash made of a number.
export const hashOf = (n) => n.toString(16).padStart(40, "0");

// A hit as search-model.js takes it.
export const hit = (scope, path, line, text = "x", marks = []) => ({ scope, path, line, text, marks });
export const commitHit = (n, subject = "Fix the thing") => ({ scope: "commits", hash: hashOf(n), text: subject, author: "Ander", age: "2 days ago", marks: [] });

// The git subcommand of an argv: leading global options are skipped (-C <dir>, -c <k=v>, --no-optional-locks and other --flags).
export function gitSub(args) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "-C" || args[i] === "-c") { i++; continue; }
    if (args[i].startsWith("-")) continue;
    return args[i];
  }
  return null;
}

// ---- the fake host ----

function makeHost(k) {
  const programs = new Map();
  const calls = [];
  const host = {
    calls,
    install(program, handler) { programs.set(program, handler); return host; },
    remove(program) { programs.delete(program); return host; },
    // A promise the test opens later: a handler returns `gate.promise`, and `gate.open(result)` answers the call.
    gate() { let open; const promise = new Promise((resolve) => { open = resolve; }); return { promise, open }; },
    of: (program) => calls.filter((c) => c.program === program),
    programs: () => [...new Set(calls.map((c) => c.program))],
    // The git subcommand of a call: the item after `-C <root>`.
    gitSub: (c) => gitSub(c.args),
    gitRoot: (c) => { const i = c.args.indexOf("-C"); return i >= 0 ? c.args[i + 1] : null; },
    async exec(program, args = [], opts = {}) {
      calls.push({ program, args, opts });
      k.counts.exec++; k.counts.execCalls.push([program, args]);
      const handler = programs.get(program);
      if (!handler) throw new Error(MISSING(program));
      const answer = (await handler(args, opts)) ?? {};
      if (answer.timeout) throw new Error(TIMED_OUT(program, opts.timeout ?? 30000));
      if (answer.reject) throw new Error(answer.reject);
      const stdout = String(answer.stdout ?? "");
      return { code: answer.code ?? 0, stdout: stdout.length > EXEC_CAP ? stdout.slice(0, EXEC_CAP) : stdout, stderr: answer.stderr ?? "" };
    },
  };
  // /usr/bin/wc -c <abs>: the byte size of a file of `files`; a missing file is code 1 with the message on stderr (a resolve, P-C-2 c).
  host.install("/usr/bin/wc", (args) => {
    if (args.length !== 2 || args[0] !== "-c") return { code: 1, stderr: "usage: wc [-Lclmw] [file ...]\n" };
    const path = args[1];
    if (!(path in k.files)) return { code: 1, stderr: `wc: ${path}: open: No such file or directory\n` };
    return { stdout: `${String(Buffer.byteLength(String(k.files[path]), "utf8")).padStart(8)} ${path}\n` };
  });
  k.state.exec = (program, args, opts) => host.exec(program, args, opts);
  return host;
}

// ---- keys and clicks (P-C-1) ----

// `bindings`: the `mod:sh-search` section of keys.json as R64 fixes it: only tab. Value "sh-search.expand" gives the command "expand".
export function keyboard(k, { bindings = { tab: "sh-search.expand" } } = {}) {
  const kb = { holder: "none", seen: [] };
  const field = () => room.fields[0];
  kb.where = () => (field()?.focused ? "field" : kb.holder);
  kb.focusField = () => { field().focus(); };
  kb.focusCard = () => { if (field()?.focused) field().blur(); kb.holder = "card"; };
  const cardOf = (tree) => k.walk(tree).find((n) => k.callsOf(n, "on_key_down").length);
  // Presses one key (a gpui keystroke name: "enter", "cmd-enter", "up", "down", "escape", "tab", "shift-tab", "a"). -> the list of paths
  // that got it: "card", "submit", "command:<name>", "focus-next".
  kb.press = (tree, keystroke, cx = k.cx()) => {
    const seen = [];
    const key = keystroke.replace(/^(?:cmd|shift|ctrl|alt)-/, "");
    const inField = kb.where() === "field";
    const bound = bindings[keystroke];
    const toCard = () => { const [handler] = k.callsOf(cardOf(tree) ?? { calls: [] }, "on_key_down")[0] ?? []; if (handler) { seen.push("card"); during(cx, (c) => handler({ keystroke, key }, c)); } };
    const submit = () => { seen.push("submit"); during(cx, (c) => field().fire("submit", { secondary: keystroke === "cmd-enter" }, c)); };
    if (bound) {
      const command = bound.split(".").slice(1).join(".");
      seen.push(`command:${command}`);
      if (inField && (keystroke === "enter" || keystroke === "cmd-enter")) submit();
      kb.command(command);
    } else if (inField && keystroke === "tab") {
      seen.push("focus-next");
      field().blur();
      kb.holder = "other";
    } else if (inField && (keystroke === "enter" || keystroke === "cmd-enter")) {
      toCard();
      submit();
    } else if (inField && keystroke.length === 1) {
      // A letter is the field's own: the Input takes it as text.
    } else if (inField || kb.where() === "card") {
      toCard();
    }
    kb.seen.push([keystroke, seen]);
    return seen;
  };
  // A mouse press on a row: the field loses the focus at mouse down; the handler may take it back (field.focus()).
  kb.clickRow = (node, event = {}, cx = k.cx(), tree = null) => {
    if (field()?.focused) field().blur();
    // The card has track_focus: it takes the focus a row press frees (probe e); without it the focus goes nowhere.
    kb.holder = tree && k.walk(tree).some((n) => k.callsOf(n, "track_focus").length) ? "card" : "none";
    return during(cx, (c) => k.press(node, event, c));
  };
  kb.command = deliver;
  return kb;
}

// A clock a test moves: sleep(ms) waits until tick() has moved it that far. `cx` is a b2-kit cx whose sleep is this one.
export function fakeClock() {
  let now = 0;
  const waits = [];
  const clock = {
    now: () => now,
    pending: () => waits.length,
    sleep: (ms) => new Promise((resolve) => { waits.push({ at: now + ms, resolve }); }),
    async tick(ms) {
      now += ms;
      for (const w of waits.filter((x) => x.at <= now)) { waits.splice(waits.indexOf(w), 1); w.resolve(); }
      await new Promise((resolve) => { setImmediate(resolve); });
    },
    cx(k) { const c = k.cx(); c.sleep = clock.sleep; return c; },
  };
  return clock;
}

// ---- the world ----

// A space with a folder and a focused terminal there. `on`: the machine of a remote space.
export function place(k, { cwd = "/work/proj", on = null, space = "s1" } = {}) {
  k.world.spaces = [{ id: space, name: "api", active: true, folder: cwd, ...(on ? { machine: on } : {}) }];
  k.world.panes = [{ pane: "p1", cwd }];
  k.focus.current = { space, tab: "t1", pane: "p1", terminal: "t1", shown: null, agent: null, cwd };
}

// The panel state of lib/panel.js `panelState` for a layout where Search is shown.
export const panelOf = ({ active = "search", modules = ["files", "search", "changes", "git", "vault"], hidden = false } = {}) => ({ hidden, active, modules, full: false, gutter: false, px: 348 });

// An agent as herdr.agents() gives it; the focused one is the target of Send.
export const agentOf = (key = "claude", address = "t1") => ({ address, focused: true, program: { key, name: key }, app: key });

// Records every write to shared(): `writes` = [[key, value]]. Seed shared() before or after; use `writes.to(key)`.
export function recordShared(k) {
  const writes = [];
  Object.defineProperty(writes, "to", { value: (key) => writes.filter(([name]) => name === key), enumerable: false });
  const seed = k.state.shared;
  k.state.shared = new Proxy(seed, { set(target, key, value) { writes.push([key, JSON.parse(JSON.stringify(value ?? null))]); target[key] = value; return true; } });
  return writes;
}

// The icon table is data: its keys are file extensions ("sh", "rm"). It is left out only while it is the exact upstream file (R107);
// a changed copy is scanned as code.
function isIconTable(name, dir) {
  if (name !== "icon-map.js") return false;
  const want = JSON.parse(readFileSync(new URL("scripts/upstream.json", repo), "utf8"))["icon-map.js"];
  return typeof want === "string" && createHash("sha256").update(readFileSync(new URL(name, dir))).digest("hex") === want;
}

// The code of mods/sh-search without comments, as [file, lineNumber, code]. The byte copies of lib/ files are scanned too.
export function searchSources() {
  const dir = new URL("mods/sh-search/", repo);
  const names = readdirSync(dir).filter((n) => n.endsWith(".js") && !isIconTable(n, dir));
  return names.flatMap((n) => readFileSync(new URL(n, dir), "utf8").split("\n")
    .map((l, i) => [n, i + 1, l.replace(/\/\*.*?\*\//g, "").replace(/^\s*(\/\/|\*|\/\*).*$/, "").replace(/\s\/\/.*$/, "")]));
}

export async function searchKit() {
  const k = await b2kit();
  patch(globalThis.__herdsidianStubs);
  room.agents = []; room.fields.length = 0;
  hooks.queue.length = 0; hooks.waiting.length = 0; hooks.gen++;
  k.room = room;
  k.host = makeHost(k);
  k.host.install("rg", () => ({ stdout: "", code: 1 }));
  k.host.install("git", () => ({ stdout: "", code: 1 }));
  k.command = deliver;
  k.kb = keyboard(k);
  place(k);
  return k;
}

// The module as the app builds it, drawn through during() (the render cx dies after the call, R26 and R40).
export async function mountSearch(k, { props = {} } = {}) {
  k.state.props = props;
  hooks.gen++;
  const { default: Module } = await import(new URL("mods/sh-search/main.js", repo));
  const view = new Module();
  const cx = k.cx();
  if (typeof view.init !== "function") throw new Error("mods/sh-search/main.js has no init(): it is still the stub (the card builds its state in init, as the other modules)");
  during(cx, (c) => view.init({}, c));
  const m = { k, view, cx, tree: null };
  m.draw = () => (m.tree = during(cx, (c) => view.render(c)));
  m.settle = async (done, ms = 2000) => {
    const end = Date.now() + ms;
    for (;;) {
      m.draw();
      if (done(m)) return true;
      if (Date.now() > end) return false;
      await new Promise((resolve) => { setTimeout(resolve, 20); });
    }
  };
  m.node = (id) => k.walk(m.tree).find((n) => n.nodeId === id) ?? null;
  m.words = () => k.texts(m.tree);
  m.field = () => room.fields[0];
  m.press = (node, event = {}) => during(cx, (c) => k.press(node, event, c));
  m.type = (text) => { m.field().focus(); return during(cx, (c) => m.field().type(text, c)); };
  m.click = (node, event = {}) => k.kb.clickRow(node, event, cx, m.tree);
  m.key = (keystroke) => k.kb.press(m.tree, keystroke, cx);
  return m;
}
