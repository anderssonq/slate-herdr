// Harness of the Wave B2 Files tests (task B2-7): boots mods/sh-files/main.js the way the app does, on top of tests/support/b2-kit.js.
// Every call into the module runs through `during` (tests/support/live-cx.js): the render cx and each handler cx die when the call returns.
// Two worlds:
//   fake  (default) files are the `files` map (abs path -> text) of b2-kit: readTextFile cuts at 1 MiB, writeTextFile is compare-and-swap.
//                   The listing script, `wc -c` and git answer from that map.
//   real  `real: true`: a real temp folder `proj` under a temp root, the real-host harness (real exec, real files, a FakeTrash instead of
//                   /usr/bin/trash). Item paths are the REAL ones; the temp folder is a symlinked path on macOS (/var -> /private/var).
// Contract of the module under test (ids the tests use; the code author draws these):
//   tree row "file-<path>"; header buttons "files-copy-path", "files-send", "files-edit", "files-save"; the preview is an Editor in a wrapper div
//   with a right-button handler; conflict banner buttons "files-reload", "files-keep"; unsaved question "files-ask" with "files-ask-save",
//   "files-ask-discard", "files-ask-cancel"; delete card "files-confirm" with "files-confirm-ok", "files-confirm-cancel" and the backdrop
//   "files-confirm-backdrop"; rename prompt "files-rename" with an input, "files-rename-ok", "files-rename-cancel".
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { b2kit } from "./b2-kit.js";
import { during } from "./live-cx.js";
import { realHost } from "./real-host.js";

const repo = new URL("../../", import.meta.url);
export const load = async (rel) => {
  try { return await import(new URL(rel, repo)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
};

export const ROOT = "/work/proj";
const temps = [];
export const cleanup = () => { for (const t of temps.splice(0)) rmSync(t, { recursive: true, force: true }); };

const hooks = { watch: null, next: null };
let installed = false;

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
// Lets started tasks finish: no exec pending, and a few quiet turns.
export async function idle(k, turns = 4) {
  for (let i = 0; i < turns; i++) {
    while (k.counts.pending > 0) await wait(8);
    await wait(8);
  }
}

// "d\0name\0f\0name\0" of the entries right below `folder`, from the files map and the empty folders.
function listing(files, dirs, folder) {
  const seen = new Map();
  for (const [path, isDir] of [...Object.keys(files).map((p) => [p, false]), ...dirs.map((p) => [p, true])]) {
    if (!path.startsWith(`${folder}/`)) continue;
    const rest = path.slice(folder.length + 1).split("/");
    if (!rest[0]) continue;
    seen.set(rest[0], rest.length > 1 || isDir);
  }
  return [...seen].map(([name, dir]) => `${dir ? "d" : "f"}\0${name}\0`).join("");
}

// Boots the module. Options: files (relative path -> text), dirs (relative empty folders), real, trash ("ok", "fail", "stuck"), remote,
// shown (side panel visible with Files active), cwd (the focused terminal's folder, default the project folder).
export async function boot({ files = {}, dirs = [], real = false, trash = "ok", remote = false, shown = true, cwd = null, fileWindow = null } = {}) {
  const k = await b2kit();
  const g = globalThis.__herdsidianStubs;
  if (!installed) {
    // Set before the first import of a mod: the runtime stub binds the function it finds then.
    g.herdr.watchFolder = (folder) => hooks.watch(folder);
    g.herdr.nextCommand = () => hooks.next();
    installed = true;
  }
  const watches = [], sleeps = [], ticks = [], queue = [], waiting = [];
  hooks.watch = (folder) => {
    k.counts.watch++;
    return Object.assign(new Promise((resolve) => { watches.push({ root: folder, resolve, done: false }); }), { cancel() {} });
  };
  hooks.next = () => (queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve) => { waiting.push(resolve); }));

  const execLog = [];
  let proj = ROOT, host = null, temp = null;
  if (real) {
    temp = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-files-b2-")));
    temps.push(temp);
    proj = join(temp, "proj");
    mkdirSync(proj);
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(proj, rel)), { recursive: true });
      writeFileSync(join(proj, rel), text);
    }
    for (const rel of dirs) mkdirSync(join(proj, rel), { recursive: true });
    host = realHost({ root: temp, trash });
    k.state.exec = async (cmd, args, opts) => {
      execLog.push([cmd, args]);
      k.counts.pending++;
      try { return await host.exec(cmd, args, opts); } finally { k.counts.pending--; }
    };
    k.state.readTextFile = (path) => { k.counts.reads.push(path); return host.readTextFile(path); };
    k.state.writeTextFile = async (path, text, expected) => { k.counts.writes.push([path, text, expected]); return host.writeTextFile(path, text, expected); };
  } else {
    for (const [rel, text] of Object.entries(files)) k.files[`${proj}/${rel}`] = text;
    const dirList = dirs.map((rel) => `${proj}/${rel}`);
    k.state.exec = async (cmd, args) => {
      execLog.push([cmd, args]);
      k.counts.exec++;
      if (cmd === "git") return { code: 128, stdout: "", stderr: "fatal: not a git repository" };
      if (cmd === "sh" && args[2] === "files") {
        const folder = args[args.length - 1];
        if (String(args[1]).includes("wc -c")) return { code: 0, stdout: `${Buffer.byteLength(String(k.files[folder] ?? ""), "utf8")}\n`, stderr: "" };
        return { code: 0, stdout: listing(k.files, dirList, folder), stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    };
  }

  const where = cwd ?? proj;
  k.world.spaces = [{ id: "s1", active: true, folder: proj, ...(remote ? { machine: "devbox" } : {}) }];
  k.world.panes = [{ pane: "p1", cwd: where }];
  k.focus.current = { space: "s1", tab: "t1", pane: "p1", terminal: "t1", shown: null, agent: null, cwd: where };
  k.state.layout = {
    id: "root", type: "row", children: [
      { id: "work", type: "column", children: [] },
      { id: "side-panel", type: "row", hidden: !shown, children: [
        { id: "side-body", type: "stack", active: "files", children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id, type: "block" })) },
      ] },
      { id: "rail", type: "block" },
    ],
  };

  const { default: Module } = await load("mods/sh-files/main.js");
  const cx = k.cx();
  cx.sleep = (ms) => new Promise((resolve) => { sleeps.push({ ms, resolve }); });
  cx.timer.every = (_ms, fn) => { ticks.push(fn); };
  const view = new Module();
  if (fileWindow) k.state.props = { fileWindow: { root: proj, file: `${proj}/${fileWindow}` }, overlay: "test-file-window" };
  during(cx, (c) => view.init({}, c));
  await idle(k);

  const h = {
    k, view, cx, host, temp, proj, execLog, real, files: k.files, world: k.world, focus: k.focus, state: k.state, last: null,
    abs: (rel) => (rel ? `${proj}/${rel}` : proj),
    hook: { watches, sleeps, ticks, queue, waiting },
  };
  h.draw = () => { h.last = during(cx, (c) => view.render(c)); return h.last; };
  // Render, let the started tasks finish, render again (twice: a task started by the second render lands in the third).
  h.redraw = async () => { h.draw(); await idle(k); h.draw(); await idle(k); return h.draw(); };
  h.nodes = (tree = h.last) => k.walk(tree);
  h.node = (id, tree = h.last) => h.nodes(tree).find((n) => n.nodeId === id) ?? null;
  h.require = (id, tree = h.last) => {
    const n = h.node(id, tree);
    if (!n) throw new Error(`no element "${id}" drawn; ids: ${JSON.stringify(h.nodes(tree).map((m) => m.nodeId).filter(Boolean))}`);
    return n;
  };
  h.texts = (tree = h.last) => k.texts(tree);
  h.shows = (text, tree = h.last) => h.texts(tree).some((s) => (text instanceof RegExp ? text.test(s) : s === text));
  h.pressNode = (node, event = {}) => during(cx, (c) => {
    const handler = k.handlerOf(node);
    if (!handler) throw new Error("no press handler on this element");
    return handler(event, c);
  });
  h.press = async (id, event = {}) => { const out = h.pressNode(h.require(id), event); await idle(k); return out; };
  h.click = async (path) => { h.pressNode(h.require(`file-${path}`)); await idle(k); return h.redraw(); };
  h.rightHandler = (node) => k.callsOf(node, "on_mouse_down").find((a) => a[0] === "right")?.[1] ?? null;
  h.rightClick = (node, event = { position: { x: 40, y: 60 } }) => {
    const handler = h.rightHandler(node);
    if (!handler) throw new Error("no right-button handler on this element");
    return during(cx, (c) => handler(event, c));
  };
  h.editor = (tree = h.last) => h.nodes(tree).find((n) => n.kind === "editor")?.arg ?? null;
  // The pointer stays on the same state: type() plays what typing does (the value changes, then the change event).
  h.type = async (text) => { const s = h.editor(); during(cx, (c) => s.type(text, c)); await idle(k); return h.redraw(); };
  h.emit = async (batch, folder = proj) => {
    const w = watches.find((x) => x.root === folder && !x.done);
    if (w) { w.done = true; w.resolve(batch); }
    await idle(k);
  };
  h.fireDebounce = async () => { for (const s of sleeps.splice(0).filter((x) => x.ms <= 2500)) s.resolve(); await idle(k); };
  h.poll = async () => { for (const fn of ticks) during(cx, (c) => fn(c)); for (const s of sleeps.splice(0).filter((x) => x.ms >= 5000)) s.resolve(); await idle(k); };
  h.command = async (name) => {
    if (waiting.length) waiting.shift()(name); else queue.push(name);
    await idle(k);
    return h.redraw();
  };
  // A right click on the tree row `path`, a press on the popup row `item`, and the render that consumes the request.
  h.menu = async (path, item, event = { click_count: 1 }) => {
    h.rightClick(h.require(`file-${path}`));
    const pop = await h.popup();
    h.pressNode(pop.require(`menu-${item}`), event);
    await idle(k);
    return h.redraw();
  };
  // Draws the last opened popup with the real MenuPopup of the mod.
  h.popup = async () => {
    const overlay = k.state.overlays.at(-1);
    if (!overlay) throw new Error("no popup was opened");
    const { MenuPopup } = await load("mods/sh-files/menu-view.js");
    const props = { ...overlay.spec.props, overlay: overlay.id };
    const tree = during(cx, (c) => MenuPopup.render(k.t, true, props, c));
    return {
      overlay, tree, spec: overlay.spec, items: props.menu.items,
      ids: k.walk(tree).map((n) => n.nodeId).filter(Boolean),
      node: (id) => k.walk(tree).find((n) => n.nodeId === id) ?? null,
      require: (id) => { const n = k.walk(tree).find((m) => m.nodeId === id); if (!n) throw new Error(`no popup row "${id}"`); return n; },
    };
  };
  h.trashCalls = () => execLog.filter(([cmd]) => /(^|\/)trash$/i.test(cmd));
  h.moveCalls = () => execLog.filter(([cmd, args]) => /(^|\/)mv$/.test(cmd) || (cmd === "sh" && /\bmv\b/.test((args ?? []).join(" "))));
  h.writes = () => k.counts.writes;
  await h.redraw();
  return h;
}

// A search hit request as Search writes it (plan 2.6).
export const openRequest = (path, line, now = Date.now()) => ({ id: `r${now}-${Math.random().toString(36).slice(2, 7)}`, at: now, module: "files", path, line });
