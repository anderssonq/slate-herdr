// subagents-kit.js: what the Subagents tests share (plan SUB.2, SUB.7; risk R-SUB-8). It only builds fixtures and fakes; it asserts
// nothing about product code. The product files are imported lazily, so this file loads before they exist.
//
// FIXTURES (real Claude layout under a temp folder used as the home; every text is invented)
//   fixture()                    -> fx: { home, claude, session, subagent, mkdirIn, append, cutTo, touch, tree, remove }
//   fx.session({ pid, sessionId, cwd, startedAt, version, slug, raw, extra })
//                                -> { pid, sessionId, cwd, startedAt, file, base, dir }; writes <home>/.claude/sessions/<pid>.json
//                                   (`raw`: that text as the file), `dir` = <home>/.claude/projects/<slug>/<sessionId>/subagents,
//                                   slug = cwd with every UTF-16 unit outside [A-Za-z0-9] as "-" (so it starts with "-"; `slug`: another one)
//   fx.subagent(sess, id, { meta, metaRaw, noMeta, noLog, lines, metaMs, logMs })
//                                -> { id, metaFile, logFile }; the meta is ONE line with no final newline (`metaRaw`: that text instead;
//                                   a key set to undefined is left out); `lines` become the .jsonl (see jsonl)
//                                   Birth time cannot be set (an older mtime lowers it on macOS): a state test writes the file at its clock time.
//   fx.mkdirIn(sess, name)       a folder inside `dir` (the real folders hold `model-calls`)
//   fx.append(file, line), fx.cutTo(file, bytes), fx.touch(file, ms)     (touch sets atime and mtime)
//   fx.tree()                    every file as [relative path, size, mtimeMs, sha1] and every folder: compare before and after a run
//   fx.remove()                  deletes the temp folder (also done when the process exits)
//   line builders (pure): assistant, toolUse, textBlock, handback, toolResult, userText, blob, jsonl, stamp, filler, slugOf
//
// DEPS (the four host calls the lib reader takes, plus what a test needs)
//   deps(fx, { readCap: "refuse" | "cut", scripts })   -> d: { hc, exec, readTextFile, home } and
//     d.terminal(id, foreground | null), d.forget(id)  register a terminal for `hc get`; foreground = { pid, argv, cwd, name }
//     d.calls { hc, exec, read, open }, d.total(), d.running(), d.refused  every call is counted; `refused` holds each refusal's reason
//     d.hold(kind, test), d.script(test, answer)       hold an answer back until release(); script an exec answer (no shell)
//     d.openResult                                     what a recorded /usr/bin/open answers (an Error rejects)
//     Rules: hc answers only ["get", <terminal>, "--json"] for a registered terminal (an unknown one: code 1; JSON keys address, state,
//     foreground, status, parent; foreground null = finished) and rejects the rest; readTextFile gives
//     null for a missing file, rejects above 1 MiB (readCap "cut": cuts there) and rejects a path outside the fixture; exec runs the REAL
//     /bin/sh only for LIST_SCRIPT or READ_SCRIPT of lib/subagents-claude.js, with arguments inside the fixture, cuts stdout at 8 MiB
//     with code 0, records /usr/bin/open without running it, and rejects anything else (as Herdr does for a program it cannot run).
//   capOutput(buffer), capRead(buffer, mode), EXEC_CAP, MIB
//
// MOUNT (the mods over mod-stubs and b2-kit; call w.close() when done)
//   stage({ fx, deps, modules, active, hidden, visible, start }) -> w: { k, d, cx, clock, counts, toasts, runs, sets, clipboard, writes,
//     errors, slept, world, setLayout, setFocus, setPanes, pane, setVisible, checking, remoteSpace, pass, idle, mount, close }
//     clock.now() / set(ms) / advance(ms)      Date.now of the process while staged
//     cx.sleep(ms) waits until w.pass(n) lets n sleepers through (advancing the clock by what they asked, unless { advance: false })
//     counts { render, cxNotify, toast }       cx.notify() calls (refused inside a list row), herdr notify() calls, draws
//     w.toasts, w.runs, w.sets, w.clipboard    recorded toasts, run() calls, setShared() calls [key, value], clipboard writes
//     writeTextFile is refused and recorded in w.writes (the mods are read-only)
//   mountSubagents(w), mountRail(w), mountMod(w, rel) -> m: { view, draw, tree, byId, texts, list, keys, row, press, click, fire, command, until }
//     every handler runs through during() (live-cx.js); a virtual list draws every row, keeps keys, throws on a handler or a notify inside
//     a row, on a duplicate key and on a wrong size array.
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, truncateSync, utimesSync, readFileSync, readdirSync, statSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, isAbsolute } from "node:path";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { during } from "./live-cx.js";
import { b2kit } from "./b2-kit.js";
import { COLORS } from "../../lib/tokens.js";

export const MIB = 1048576;
export const EXEC_CAP = 8 * MIB;
const realNow = Date.now;

// ---- fixtures ----

export const slugOf = (cwd) => String(cwd).replace(/[^A-Za-z0-9]/g, "-");
export const stamp = (ms) => new Date(ms).toISOString();
// An invented text of exactly `bytes` ASCII bytes.
export const filler = (bytes) => "lorem ipsum invented words ".repeat(Math.ceil(bytes / 27)).slice(0, bytes);

export const toolUse = (id, name, input = {}) => ({ type: "tool_use", id, name, input });
export const textBlock = (text) => ({ type: "text", text });
export const handback = (id, message) => toolUse(id, "SubagentHandback", { message });

// One assistant line. `usage`: [input, cacheWrite, cacheRead, output], an object as it is, or null (no usage). Several lines may share one `id`.
export function assistant({ id, at = 0, usage = null, content = [], model = "claude-test-model", agentId = "a0" } = {}) {
  const message = { id, role: "assistant", model, content };
  if (Array.isArray(usage)) {
    const [input, write, read, output] = usage;
    message.usage = { input_tokens: input, cache_creation_input_tokens: write, cache_read_input_tokens: read, output_tokens: output,
      cache_creation: { ephemeral_5m_input_tokens: write, ephemeral_1h_input_tokens: 0 }, server_tool_use: { web_search_requests: 0 }, service_tier: "standard" };
  } else if (usage) message.usage = usage;
  return { type: "assistant", timestamp: stamp(at), agentId, message };
}

// One user line holding a tool result. `error` undefined leaves is_error out.
export function toolResult({ toolUseId, at = 0, error, output = "invented tool output", agentId = "a0" } = {}) {
  const item = { type: "tool_result", tool_use_id: toolUseId, content: output };
  if (error !== undefined) item.is_error = error;
  return { type: "user", timestamp: stamp(at), agentId, message: { role: "user", content: [item] } };
}

// A user line of plain text: message.content is a string (a prompt), not an array of blocks.
export const userText = ({ text, at = 0, agentId = "a0" } = {}) => ({ type: "user", timestamp: stamp(at), agentId, message: { role: "user", content: text } });

// An api-request-blob line: it repeats tool calls that an assistant line already holds.
export const blob = ({ sessionId = "s0", agentId = "a0", hash = "0".repeat(16), calls = [] } = {}) => ({
  type: "api-request-blob", sessionId, agentId, hash,
  message: { role: "assistant", content: calls.map((c) => toolUse(c.id, c.name, c.input)) },
});

// An object is one JSON line with its newline; a string goes in as it is (a half line, a raw line).
export const jsonl = (lines) => lines.map((l) => (typeof l === "string" ? l : `${JSON.stringify(l)}\n`)).join("");

function treeOf(root) {
  const out = [];
  const walkDir = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = join(dir, e.name);
      if (e.isDirectory()) { out.push([`${relative(root, p)}/`]); walkDir(p); continue; }
      const s = statSync(p);
      out.push([relative(root, p), s.size, s.mtimeMs, createHash("sha1").update(readFileSync(p)).digest("hex")]);
    }
  };
  walkDir(root);
  return out;
}

// One exit hook for every fixture (a listener per fixture trips the MaxListeners warning).
const homes = new Set();
process.on("exit", () => { for (const h of homes) rmSync(h, { recursive: true, force: true }); });

export function fixture() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "subagents-kit-")));
  const claude = join(home, ".claude");
  mkdirSync(join(claude, "sessions"), { recursive: true });
  const remove = () => { homes.delete(home); rmSync(home, { recursive: true, force: true }); };
  homes.add(home);
  const fx = { home, claude, remove };

  fx.session = ({ pid, sessionId, cwd = "/fakehome/work/app", startedAt = 1_700_000_000_000, version = "2.1.999", slug, raw, extra = {} }) => {
    const file = join(claude, "sessions", `${pid}.json`);
    writeFileSync(file, raw ?? JSON.stringify({ pid, sessionId, cwd, startedAt, version, ...extra }));
    const base = join(claude, "projects", slug ?? slugOf(cwd), sessionId);
    return { pid, sessionId, cwd, startedAt, file, base, dir: join(base, "subagents") };
  };

  fx.subagent = (sess, id, { meta = {}, metaRaw, noMeta = false, noLog = false, lines = [], metaMs, logMs } = {}) => {
    mkdirSync(sess.dir, { recursive: true });
    const metaFile = join(sess.dir, `agent-${id}.meta.json`);
    const logFile = join(sess.dir, `agent-${id}.jsonl`);
    const full = { agentType: "general-purpose", description: `Invented task ${id}`, model: "claude-test-model", spawnDepth: 1, toolUseId: `toolu_${id}`, ...meta };
    if (!noMeta) writeFileSync(metaFile, metaRaw ?? JSON.stringify(full));
    if (!noLog) writeFileSync(logFile, jsonl(lines));
    if (metaMs !== undefined && !noMeta) fx.touch(metaFile, metaMs);
    if (logMs !== undefined && !noLog) fx.touch(logFile, logMs);
    return { id, metaFile, logFile };
  };

  fx.mkdirIn = (sess, name) => { mkdirSync(join(sess.dir, name), { recursive: true }); };
  fx.append = (file, line) => { appendFileSync(file, jsonl([line])); };
  fx.cutTo = (file, bytes) => { truncateSync(file, bytes); };
  fx.touch = (file, ms) => { utimesSync(file, ms / 1000, ms / 1000); };
  fx.tree = () => treeOf(home);
  return fx;
}

// ---- the host calls (deps) ----

// Herdr cuts exec output at 8 MiB and still answers code 0; the cut can split a character.
export const capOutput = (buffer) => (buffer.length > EXEC_CAP ? buffer.subarray(0, EXEC_CAP) : buffer).toString("utf8");
// readTextFile: at most 1 MiB of bytes ("cut"), or a refusal ("refuse": the vault holds both readings).
export function capRead(buffer, mode = "refuse") {
  if (buffer.length <= MIB) {
    try { return new TextDecoder("utf-8", { fatal: true }).decode(buffer); } catch { throw new Error("`herdr.readTextFile`: the file is not valid UTF-8"); }
  }
  if (mode === "refuse") throw new Error("`herdr.readTextFile`: the file is larger than 1 MiB");
  return buffer.subarray(0, MIB).toString("utf8");
}

let scriptsFound = null;
async function lazyScripts() {
  if (scriptsFound) return scriptsFound;
  let mod;
  try { mod = await import(new URL("../../lib/subagents-claude.js", import.meta.url)); } catch (e) {
    throw new Error(`subagents-kit: lib/subagents-claude.js cannot be loaded (${e.message}); LIST_SCRIPT and READ_SCRIPT are missing, so exec runs no script`);
  }
  const { LIST_SCRIPT, READ_SCRIPT } = mod;
  if (typeof LIST_SCRIPT !== "string" || !LIST_SCRIPT || typeof READ_SCRIPT !== "string" || !READ_SCRIPT) {
    throw new Error("subagents-kit: lib/subagents-claude.js does not export LIST_SCRIPT and READ_SCRIPT as non-empty strings");
  }
  scriptsFound = { LIST_SCRIPT, READ_SCRIPT };
  return scriptsFound;
}

const OPEN = "/usr/bin/open";
const SH = "/bin/sh";

export function deps(fx, { readCap = "refuse", scripts = null } = {}) {
  const calls = { hc: [], exec: [], read: [], open: [] };
  const refused = [];
  const terminals = new Map();
  const holds = [];
  const scripted = [];
  let running = 0;
  const d = { calls, refused, openResult: { code: 0, stdout: "", stderr: "" } };
  const refuse = (what) => { refused.push(what); return new Error(`subagents-kit refused: ${what}`); };
  const inside = (root, p) => typeof p === "string" && isAbsolute(p) && !p.includes("\0") && !p.split("/").includes("..") && (p === root || p.startsWith(`${root}/`));
  const plain = (s) => typeof s === "string" && !s.includes("/") && !s.includes("\0");

  // The call runs at once; its answer reaches the caller when a matching hold is released (a late answer).
  async function through(kind, args, result) {
    result.catch(() => {});
    const h = holds.find((x) => !x.spent && x.kind === kind && x.test(args));
    if (h) { h.spent = true; h.hits.push(args); await h.gate; }
    return result;
  }

  d.hold = (kind, test = () => true) => {
    let open;
    const h = { kind, test, spent: false, hits: [], gate: new Promise((resolve) => { open = resolve; }), release: () => open() };
    holds.push(h);
    return h;
  };
  d.script = (test, answer) => { scripted.push({ test, answer }); };
  d.terminal = (id, foreground = {}) => {
    terminals.set(id, foreground === null ? null : { pid: 4242, argv: ["claude"], cwd: "/fakehome/work/app", name: "claude", ...foreground });
  };
  d.forget = (id) => { terminals.delete(id); };
  d.total = () => calls.hc.length + calls.exec.length + calls.read.length;
  d.running = () => running;
  d.home = () => fx.home;

  d.hc = (args) => {
    calls.hc.push(args);
    return through("hc", args, (async () => {
      if (!Array.isArray(args) || args.length !== 3 || args[0] !== "get" || typeof args[1] !== "string" || args[2] !== "--json") throw refuse(`hc answers only ["get", <terminal>, "--json"], got ${JSON.stringify(args)}`);
      if (!terminals.has(args[1])) return { code: 1, stdout: "", stderr: `no terminal ${args[1]}` };
      const foreground = terminals.get(args[1]);
      return { code: 0, stdout: JSON.stringify({ address: args[1], state: foreground === null ? "finished" : "live", status: "idle", parent: null, foreground }), stderr: "" };
    })());
  };

  d.readTextFile = (path, options) => {
    calls.read.push(path);
    return through("read", [path], (async () => {
      if (options?.on != null) throw refuse("readTextFile on another machine");
      if (!inside(fx.home, path)) throw refuse(`readTextFile outside the fixture home: ${path}`);
      let bytes;
      try { bytes = readFileSync(path); } catch (e) {
        if (e.code === "ENOENT" || e.code === "ENOTDIR") return null;
        throw e;
      }
      return capRead(bytes, readCap);
    })());
  };

  // A shell script is run for real, and only when it is one of the two constants with arguments inside the fixture.
  async function checkScript(args) {
    const { LIST_SCRIPT, READ_SCRIPT } = scripts ?? await lazyScripts();
    if (args.length !== 6 || args[0] !== "-c" || args[2] !== "sh" || args.some((a) => typeof a !== "string")) throw refuse(`/bin/sh with other arguments: ${JSON.stringify(args).slice(0, 200)}`);
    const rest = args.slice(3);
    if (args[1] === LIST_SCRIPT) {
      if (rest[0] !== join(fx.home, ".claude") || !plain(rest[1]) || !plain(rest[2])) throw refuse(`LIST_SCRIPT arguments do not point inside the fixture: ${JSON.stringify(rest)}`);
      return "list";
    }
    if (args[1] === READ_SCRIPT) {
      if (!inside(join(fx.home, ".claude", "projects"), rest[0]) || !/^\d+$/.test(rest[1]) || !/^\d+$/.test(rest[2])) throw refuse(`READ_SCRIPT arguments do not point inside the fixture: ${JSON.stringify(rest)}`);
      return "read";
    }
    throw refuse("/bin/sh with a script that is not LIST_SCRIPT or READ_SCRIPT");
  }

  function runShell(args, timeout) {
    return new Promise((resolve, reject) => {
      running++;
      const child = execFile(SH, args, { env: { ...process.env, HOME: fx.home }, timeout, maxBuffer: Infinity, encoding: "buffer" }, (err, stdout, stderr) => {
        running--;
        if (!err) return resolve({ code: 0, stdout: capOutput(stdout), stderr: stderr.toString("utf8") });
        if (err.killed) return reject(new Error(`\`herdr.exec\`: ${SH} took longer than ${timeout / 1000} s and was stopped`));
        if (typeof err.code === "number") return resolve({ code: err.code, stdout: capOutput(stdout), stderr: stderr.toString("utf8") });
        return reject(new Error(`\`herdr.exec\`: cannot run ${SH}: ${err.message}`));
      });
      child.stdin?.end();
    });
  }

  d.exec = (command, args = [], options = {}) => {
    const entry = { command, args, options, kind: "refused" };
    calls.exec.push(entry);
    return through("exec", [command, args, options], (async () => {
      const timeout = Math.min(options?.timeout ?? 30000, 600000);
      if (options?.on != null) throw refuse("exec on another machine");
      // Herdr rejects a cwd that is not an existing folder.
      if (options?.cwd != null) {
        let ok = false;
        try { ok = statSync(options.cwd).isDirectory(); } catch { ok = false; }
        if (!ok) throw new Error(`\`herdr.exec\`: cannot run ${command}: no such folder ${options.cwd}`);
      }
      const fake = scripted.find((s) => s.test(command, args, options));
      if (fake) {
        entry.kind = "scripted";
        const answer = typeof fake.answer === "function" ? await fake.answer(command, args, options) : fake.answer;
        if (answer instanceof Error) throw answer;
        return { code: answer.code ?? 0, stdout: capOutput(Buffer.from(String(answer.stdout ?? ""), "utf8")), stderr: answer.stderr ?? "" };
      }
      if (command === OPEN) {
        entry.kind = "open";
        calls.open.push(args);
        if (d.openResult instanceof Error) throw d.openResult;
        return d.openResult;
      }
      if (command !== SH || !Array.isArray(args)) throw refuse(`exec ${JSON.stringify(command)}: the mods may run only ${SH} with a constant script and ${OPEN}`);
      entry.kind = await checkScript(args);
      return runShell(args, timeout);
    })());
  };

  return d;
}

// ---- the mods over the stubs ----

const FIVE = ["files", "search", "changes", "git", "vault"];
export const SIX = [...FIVE, "subagents"];
let W = null;
let installed = false;
// theme(): a plain object with the names herdr.d.ts lists (and the ones lib/tokens.js reads), as strings that are not colors, so a rail
// glass sync stays inert. A name Herdr does not have reads undefined, as it does in the app.
const THEME_KEYS = ["background", "surface", "canvas", "chrome", "popover", "raised", "hover", "selected", "border", "input", "foreground", "muted", "dim", "accent",
  "accent_foreground", "solid", "solid_foreground", "selection", "working", "blocked", "done", "idle", "unknown", ...Array.from({ length: 16 }, (_, i) => `ansi${i}`), ...COLORS];
const THEME = Object.fromEntries([...new Set(THEME_KEYS)].map((key) => [key, `c:${key}`]));
const need = () => { if (!W) throw new Error("subagents-kit: no stage is open (the herdr stub was used after w.close())"); return W; };

// Installed once, before a mod is first imported: a mod binds the stub functions when it loads, so they read the open stage.
function install(k) {
  if (installed) return;
  installed = true;
  const g = globalThis.__herdsidianStubs;
  g.herdr.theme = () => THEME;
  g.herdr.hc = (args) => need().d.hc(args);
  g.herdr.home = () => need().d.home();
  g.herdr.checking = () => need().checking;
  g.herdr.window = () => ({ platform: "macos", titlebar: "none", buttons: false, maximized: false, fullscreen: false, active: true, visible: need().visible });
  g.herdr.terminals = () => k.world.panes.filter((p) => p.terminal).map((p) => ({ address: p.terminal, name: p.program?.name ?? null, state: "live" }));
  // A command sent after init reaches the loop that already waits (mod-stubs' nextCommand cannot be woken).
  g.herdr.nextCommand = () => (k.state.commands.length ? Promise.resolve(k.state.commands.shift()) : new Promise((resolve) => { need().cmdWaiters.push(resolve); }));
  g.herdr.notify = (toast) => { const w = need(); w.counts.toast++; w.toasts.push(toast); return `toast-${w.counts.toast}`; };
  g.herdr.setShared = (key, value) => { const w = need(); w.sets.push([key, JSON.parse(JSON.stringify(value ?? null))]); k.state.shared[key] = value; };
  // Rows of a virtual list as Herdr draws them: every row, once, with the rules the app enforces on the renderer.
  g["gpui-base"].v_virtual_list = (id, count, sizes, keyOf, rows) => {
    if (!Number.isInteger(count) || count < 0) throw new Error(`v_virtual_list ${id}: item_count must be a whole number`);
    if (!(typeof sizes === "number" || (Array.isArray(sizes) && sizes.length === count))) throw new Error(`v_virtual_list ${id}: item_sizes must be a number or an array of exactly item_count numbers`);
    const keys = Array.from({ length: count }, (_, i) => keyOf(i));
    if (keys.some((x) => typeof x !== "string") || new Set(keys).size !== keys.length) throw new Error(`v_virtual_list ${id}: get_key must give a unique string for every item`);
    const w = need();
    const rowCx = new Proxy(w.cx, { get: (t, key) => (key === "notify" || key === "focus_handle" ? () => { throw new Error(`cx.${String(key)}() inside a virtual-list renderer`); } : t[key]) });
    w.inRow = true;
    let drawn;
    // The whole range, then a partial one (the host asks for what is on screen): each must give exactly end - start rows.
    for (const range of count > 1 ? [{ start: 0, end: count }, { start: 1, end: count }] : [{ start: 0, end: count }]) {
      let got;
      try { got = rows(range, rowCx); } finally { w.inRow = false; }
      if (!Array.isArray(got) || got.length !== range.end - range.start) throw new Error(`v_virtual_list ${id}: render must return one element per item of the range (${range.start}..${range.end})`);
      for (const row of got) {
        for (const node of k.walk(row)) {
          const bad = node.calls.find(([name]) => /^on_/.test(name));
          if (bad) throw new Error(`v_virtual_list ${id}: ${bad[0]} inside a row (Herdr throws: use on_item_click on the list)`);
        }
      }
      if (range.start === 0) drawn = got;
      w.inRow = true;
    }
    w.inRow = false;
    const node = k.el("virtual", id).children(drawn);
    Object.assign(node, { keys, count, sizes });
    return node;
  };
}

export const layoutOf = ({ modules = SIX, active = "subagents", hidden = false } = {}) => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden, children: [{ id: "side-body", type: "stack", active, children: modules.map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});

// A pane as panes() reports it: a terminal running a program. `app` stays null unless given.
export const pane = ({ pane: id = "p1", terminal = "t1", tab = "tab1", cwd = "/fakehome/work/app", key = "claude", name = "Claude Code", agent = true, app = null } = {}) => ({
  pane: id, terminal, tab, title: name, name: null, cwd, branch: null, status: null, app,
  program: { key, name, icon: null, tint: false, tile: null, color: null, shell: !agent, agent },
  focused: false, zoomed: false, movable: true, scroll: null,
});

export async function stage({ fx, deps: d, modules = SIX, active = "subagents", hidden = false, visible = true, start = 1_800_000_000_000 } = {}) {
  W?.close();
  const k = await b2kit();
  install(k);
  const { state } = k;
  const clock = { t: start, now: () => clock.t, set: (ms) => { clock.t = ms; }, advance: (ms) => { clock.t += ms; } };
  Date.now = clock.now;
  const waiting = [];
  const w = {
    k, d, fx, clock, state, visible, checking: false, inRow: false,
    counts: { render: 0, cxNotify: 0, toast: 0 }, toasts: [], runs: [], sets: [], clipboard: [], writes: [], errors: [], slept: [], waiting,
    world: k.world, cmdWaiters: [],
  };
  w.runs = state.runs;
  w.cx = {
    clipboard: w.clipboard,
    notify() { if (w.inRow) throw new Error("cx.notify() inside a virtual-list renderer"); w.counts.cxNotify++; },
    stop_propagation() {},
    write_to_clipboard(text) { w.clipboard.push(text); },
    focus_handle: () => globalThis.__herdsidianAnything(),
    timer: { after() {}, every() {} },
    sleep(ms) { w.slept.push(ms); return new Promise((resolve) => { waiting.push({ ms, resolve }); }); },
    spawn(task) { return Promise.resolve().then(() => task(w.cx)).catch((e) => { w.errors.push(e); }); },
  };
  state.exec = (...a) => d.exec(...a);
  state.readTextFile = (...a) => d.readTextFile(...a);
  state.writeTextFile = async (...a) => { w.writes.push(a); throw new Error("subagents-kit refused: writeTextFile (the Subagents mods are read-only)"); };
  state.layout = layoutOf({ modules, active, hidden });
  state.shared = {};
  k.world.spaces = [{ id: "s1", index: 0, name: "work", named: true, folder: "/fakehome/work", machine: null, branch: null, active: true, status: null, tabs: [] }];
  k.world.panes = [];
  k.focus.current = null;

  w.setLayout = (over) => { state.layout = layoutOf({ modules, active, hidden, ...over }); };
  w.setPanes = (panes) => { k.world.panes = panes; };
  w.pane = pane;
  // A focus on a terminal, or (terminal null) on a mod pane or the module itself.
  // `pane`: the id of the world.panes entry of that terminal unless given.
  w.setFocus = (terminal, { space = "s1", tab = "tab1", cwd = "/fakehome/work/app", pane: paneId } = {}) => {
    const entry = terminal == null ? null : k.world.panes.find((p) => p.terminal === terminal);
    k.focus.current = { space, tab, pane: paneId ?? entry?.pane ?? null, terminal, shown: null, agent: null, cwd, selection: null };
  };
  w.setVisible = (value) => { w.visible = value; };
  w.remoteSpace = (id = "s1", machine = "other-mac") => { k.world.spaces = k.world.spaces.map((s) => (s.id === id ? { ...s, machine } : s)); };

  w.idle = async (ms = 10000) => {
    const deadline = performance.now() + ms;
    for (let calm = 0; calm < 6;) {
      await new Promise((resolve) => { setImmediate(resolve); });
      calm = d.running() === 0 ? calm + 1 : 0;
      if (performance.now() > deadline) throw new Error("subagents-kit: idle() did not settle");
    }
  };
  // Lets `n` sleepers through (the oldest first); the clock moves by what each one asked unless advance is false.
  w.pass = async (n = 1, { advance = true } = {}) => {
    for (const s of waiting.splice(0, n)) { if (advance) clock.advance(s.ms); s.resolve(); }
    await w.idle();
  };
  w.close = () => { if (W === w) { W = null; Date.now = realNow; } };
  w.mount = (rel, opts) => mountMod(w, rel, opts);
  W = w;
  return w;
}

export async function mountMod(w, rel, { props = {} } = {}) {
  const { k, cx } = w;
  k.state.props = props;
  const { default: Module } = await import(new URL(rel, new URL("../../", import.meta.url)));
  const view = new Module();
  const m = { view, tree: null };
  during(cx, (c) => view.init({}, c));
  m.draw = () => { w.counts.render++; m.tree = during(cx, (c) => view.render(c)); return m.tree; };
  m.byId = (id, tree = m.tree) => k.walk(tree).find((n) => n.nodeId === id) ?? null;
  m.texts = (node) => k.texts(node ?? m.tree);
  m.list = (id) => k.walk(m.tree).find((n) => n.kind === "virtual" && (n.nodeId === id || n.arg === id)) ?? null;
  m.keys = (id) => m.list(id)?.keys ?? [];
  m.row = (id, key) => { const list = m.list(id); const at = list?.keys.indexOf(key) ?? -1; return at < 0 ? null : list.kids[at]; };
  // A press on a row of a list, as the app reports it: the key the list drew.
  m.press = (id, key) => {
    const list = m.list(id);
    if (!list) throw new Error(`no list ${id} is drawn`);
    if (!list.keys.includes(key)) throw new Error(`list ${id} drew no row with key ${key}`);
    const [handler] = list.calls.find(([n]) => n === "on_item_click")?.[1] ?? [];
    if (!handler) throw new Error(`list ${id} has no on_item_click`);
    return during(cx, (c) => handler(key, c));
  };
  m.fire = (node, name, event = {}, button) => {
    const call = node?.calls.find(([n, a]) => n === name && (button === undefined || a[0] === button));
    const fn = call?.[1].find((x) => typeof x === "function");
    if (!fn) throw new Error(`no ${name} handler on the element`);
    return during(cx, (c) => fn(event, c));
  };
  m.click = (node, event = { click_count: 1 }) => {
    if (node?.onClick) return during(cx, (c) => node.onClick(event, c));
    return m.fire(node, "on_mouse_down", { button: "left", click_count: 1, ...event }, "left");
  };
  m.command = async (name) => {
    const waiter = w.cmdWaiters.shift();
    if (waiter) waiter(name); else k.state.commands.push(name);
    await w.idle();
  };
  // Draws until `done(tree)` holds; the limit is real time and only ends a wait that failed.
  m.until = async (done, ms = 8000) => {
    const deadline = performance.now() + ms;
    for (;;) {
      m.draw();
      if (done(m.tree)) return true;
      if (performance.now() > deadline) return false;
      await w.idle();
    }
  };
  return m;
}

export const mountSubagents = (w, opts) => mountMod(w, "mods/sh-subagents/main.js", opts);
export const mountRail = (w, opts) => mountMod(w, "mods/sh-rail/main.js", opts);
