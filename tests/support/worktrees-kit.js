// The kit of tests/critical-worktrees-*.test.js: the real mods (sh-changes, sh-git, sh-files, sh-side) over real git, with a main checkout
// and up to two linked worktrees, one with a space in its path. No product logic here, and nothing of lib/worktrees.js: the stored pin is
// written with the shape of .spec/worktrees-spec.md. Import it before any mod: a mod binds each runtime export once, at load.
//
// What a test gets:
//   open(t, { count, nested, locked, pane, sub, mods })  the repos, the mods drawn, and the focused pane in the worktree `pane`.
//   Time is the kit's: Date.now() stands still, and cx.sleep and cx.timer fire only in app.advance(ms). So a wait is never a race: every
//   command that was started ends (quiet), then the check is made.
//   snapshot(app)   the files, the raw index bytes and HEAD of each worktree, and every ref. app.calls is the log of the commands.
import { makeRepo, scratchDir, cleanTemps } from "./repo-kit.js";
import { realHost } from "./real-host.js";
import { element, fakeCx, findById, state, walk } from "./mod-stubs.js";
import { during } from "./live-cx.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export { state, findById, walk, cleanTemps };

export const PIN_KEY = "slate-herdr.worktree-pin";
export const LIST_KEY = "slate-herdr.worktrees";

// ---- The runtime ----

const world = {};
const { herdr, "gpui-base": base } = globalThis.__herdsidianStubs;
const never = () => new Promise(() => {});
// A shared value is stored as text in Herdr: nobody keeps a reference to it.
const copy = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
Object.assign(herdr, {
  // No hex: the rail writes no glass color to a layout.
  theme: () => new Proxy({}, { get: (_t, key) => (key === "then" ? undefined : `c:${String(key)}`) }),
  shared: (key) => copy(state.shared[key]),
  setShared: (key, value) => { world.stored.push([key, copy(value)]); state.shared[key] = copy(value); },
  window: () => ({ platform: "macos", titlebar: "none", buttons: false, maximized: false, fullscreen: false, active: true, visible: true }),
  focused: () => world.focused,
  panes: () => world.panes,
  terminals: () => world.panes.map((p) => ({ address: p.terminal, space: p.space, pane: p.pane })),
  spaces: () => world.spaces,
  agents: () => [],
  keys: () => [],
  checking: () => world.checking,
  nextCommand: never,
  hc: async () => { throw new Error("the kit has no hc"); },
  home: () => "/nowhere",
  appHome: () => "/nowhere/app",
  pickFolder: async () => null,
  watchFolder: () => Object.assign(never(), { cancel() {} }),
});
base.v_resizable = (id) => element("resizable", id);
base.resizable_panel = () => element("resizable-panel");
// The rows are drawn when a test asks for them (hunkButton).
base.v_virtual_list = (id, count, _size, keyOf, rows) => element("virtual", { count, keyOf, rows });
const scroll = () => ({ scroll_to_item() {}, offset: () => ({ x: 0, y: 0 }), release: () => true });
base.ScrollHandle = { new: scroll };
base.VirtualListScrollHandle = { new: scroll };

// ---- The clock ----

const clock = { now: Date.now(), due: [] };
Date.now = () => clock.now;
const tick = () => new Promise((resolve) => { setImmediate(resolve); });

function plan(ms, fn, every = null) {
  const item = { at: clock.now + Math.max(0, Number(ms) || 0), fn, every };
  clock.due.push(item);
  const stop = () => { item.every = null; clock.due = clock.due.filter((d) => d !== item); };
  return { cancel: stop, clear: stop, stop };
}

// The cx of one view. What a started task throws is kept: it is in the words of a failed wait.
function makeCx(errors) {
  const cx = fakeCx();
  cx.sleep = (ms = 0) => new Promise((resolve) => { plan(ms, resolve); });
  cx.timer = {
    after: (ms, fn) => plan(ms, () => fn(cx)),
    every: (ms, fn) => plan(ms, () => fn(cx), Math.max(16, ms)),
  };
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  return cx;
}

// ---- The repos ----

export const EDITED = "edited.txt";
export const STAGED = "staged.txt";
export const DEEP = "src/deep.txt";
export const ONLY = (tag) => `only-${tag}.txt`;
// The worktree of { nested: true }, as main names it.
export const NESTED = "trees/x";
const BRANCH = { main: "main", linked: "feature", third: "third", other: "elsewhere", inner: "inner" };

const lines = (tag, over = {}) => `${Array.from({ length: 30 }, (_v, i) => over[i + 1] ?? `${tag} line ${i + 1}`).join("\n")}\n`;
const FIRST = { 3: "first edit" }, BOTH = { ...FIRST, 25: "second edit" };
// What HEAD holds in the worktree `tag`. Every path is in every worktree, with other bytes: a command in the wrong one changes something.
const headFiles = (tag) => ({ "start.txt": `${tag} start\n`, [DEEP]: `${tag} deep\n`, "docs/page.txt": `${tag} page\n`, [EDITED]: lines(tag), [STAGED]: `${tag} base\n` });

const put = (dir, path, text) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); };
export const read = (dir, path) => { try { return readFileSync(join(dir, path)); } catch { return null; } };
export const textIn = (dir, path) => read(dir, path)?.toString("utf8") ?? null;

// One commit, one staged edit, one edit that is not staged (two hunks) and one untracked file that names the worktree.
function fill(git, dir, tag) {
  for (const [path, text] of Object.entries(headFiles(tag))) put(dir, path, text);
  git("-C", dir, "add", "-A");
  git("-C", dir, "commit", "-q", "-m", `${tag} base`);
  put(dir, STAGED, `${tag} staged\n`);
  git("-C", dir, "add", "--", STAGED);
  put(dir, EDITED, lines(tag, BOTH));
  put(dir, ONLY(tag), `${tag} only\n`);
  // The same bytes with another time: a git read that refreshes the index would write it.
  utimesSync(join(dir, "start.txt"), 1e9, 1e9);
}

// The folders of the worktrees under the scratch folder `root`.
const placesIn = (root, { count, nested }) => Object.fromEntries([
  ["main", join(root, "repo")], ["linked", nested ? join(root, "repo", NESTED) : join(root, "linked tree")], ["third", join(root, "third")],
].slice(0, count));

// The repos of one shape are made by git once for each test file; a test gets a copy of them.
const models = new Map();
function modelOf(shape) {
  const key = JSON.stringify(shape);
  if (!models.has(key)) {
    const repo = makeRepo(), trees = placesIn(repo.base, shape);
    // main is filled first: its `add -A` must not see a nested worktree.
    for (const [tag, dir] of Object.entries(trees)) {
      if (tag !== "main") repo.git("worktree", "add", "-q", "-b", BRANCH[tag], dir);
      fill(repo.git, dir, tag);
    }
    if (shape.locked) repo.git("worktree", "lock", trees.linked);
    models.set(key, repo.base);
  }
  return models.get(key);
}

// A scratch folder of its own with the worktrees in it. A linked worktree and its git dir name each other by absolute path.
function makeTrees(shape) {
  const root = scratchDir("sh-kit-trees-"), trees = placesIn(root, shape), gitDirs = { main: join(trees.main, ".git") };
  cpSync(modelOf(shape), root, { recursive: true, preserveTimestamps: true });
  for (const [tag, dir] of Object.entries(trees)) {
    if (tag === "main") continue;
    gitDirs[tag] = join(gitDirs.main, "worktrees", basename(readFileSync(join(dir, ".git"), "utf8").trim()));
    writeFileSync(join(dir, ".git"), `gitdir: ${gitDirs[tag]}\n`);
    writeFileSync(join(gitDirs[tag], "gitdir"), `${join(dir, ".git")}\n`);
  }
  const git = (...args) => execFileSync("git", ["-C", trees.main, ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return { root, trees, gitDirs, git, host: realHost({ root }) };
}

// Another repo with one worktree. "other" is a folder beside main whose path starts with main's; "inner" is inside main.
export function addRepo(app, tag) {
  const dir = tag === "inner" ? join(app.trees.main, "vendor/lib") : `${app.trees.main}-old`;
  mkdirSync(dir, { recursive: true });
  app.git("init", "-q", "-b", BRANCH[tag], dir);
  fill(app.git, dir, tag);
  app.trees[tag] = dir;
  app.gitDirs[tag] = join(dir, ".git");
  return dir;
}

// ---- Snapshots ----

const inside = (path, root) => path === root || path.startsWith(`${root}/`);

// The files below `dir` that are its own: no .git, and not the ones of another worktree or repo inside it.
function filesOf(dir, others) {
  const out = {};
  const visit = (rel) => {
    let found;
    try { found = readdirSync(join(dir, rel), { withFileTypes: true }); } catch { return; }
    for (const e of found) {
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (e.name === ".git" || others.includes(join(dir, path))) continue;
      if (e.isDirectory()) visit(path);
      else out[path] = readFileSync(join(dir, path));
    }
  };
  visit("");
  return out;
}

const gitIn = (gitDir, ...args) => execFileSync("git", ["--no-optional-locks", `--git-dir=${gitDir}`, ...args], { cwd: gitDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
// { path: blob id } of the index or of a tree.
const entriesOf = (text, at) => Object.fromEntries(text.split("\0").filter(Boolean).map((line) => [line.slice(line.indexOf("\t") + 1), line.split(/[ \t]/)[at]]));

// `index` is the raw bytes of the index file: not even a refresh of it passes.
export function treeState(app, tag) {
  const dir = app.trees[tag], gitDir = app.gitDirs[tag];
  const others = Object.values(app.trees).filter((root) => root !== dir && inside(root, dir));
  const head = textIn(gitDir, "HEAD");
  return {
    files: filesOf(dir, others), index: read(gitDir, "index"), head,
    entries: head === null ? null : entriesOf(gitIn(gitDir, "ls-files", "-s", "-z"), 1),
    commit: head === null ? null : gitIn(gitDir, "rev-parse", "HEAD").trim(),
  };
}

// Every worktree and repo of the test, and the refs (branches, the stash) of each repo.
export function snapshot(app) {
  const refs = (tag) => (app.gitDirs[tag] ? gitIn(app.gitDirs[tag], "for-each-ref") : null);
  return { refs: [refs("main"), refs("other"), refs("inner")], trees: Object.fromEntries(Object.keys(app.trees).map((tag) => [tag, treeState(app, tag)])) };
}

// ---- The log ----

const nameOf = (cmd) => String(cmd).split("/").pop();
// The git arguments of a call, through `env` too; null for another command.
export const gitArgs = (cmd, args) => {
  if (nameOf(cmd) === "git") return args;
  const at = nameOf(cmd) === "env" ? args.findIndex((a) => nameOf(a) === "git") : -1;
  return at < 0 ? null : args.slice(at + 1);
};
const WITH_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace"]);
// The sub-command and what follows it.
function subOf(args) {
  for (let i = 0; i < args.length; i++) {
    if (WITH_VALUE.has(args[i])) { i++; continue; }
    if (!args[i].startsWith("-")) return [args[i], args.slice(i + 1)];
  }
  return [null, []];
}
const READS = new Set(["rev-parse", "status", "diff", "diff-tree", "diff-index", "diff-files", "ls-files", "ls-tree", "log", "show", "cat-file", "rev-list",
  "for-each-ref", "show-ref", "merge-base", "name-rev", "describe", "version", "check-ref-format", "check-ignore"]);
// A command this file does not know is a write.
export function isGitRead(cmd, args) {
  const own = gitArgs(cmd, args);
  if (!own) return false;
  const [sub, rest] = subOf(own);
  if (READS.has(sub)) return true;
  if (sub === "hash-object") return !rest.includes("-w");
  if (sub === "stash" || sub === "worktree") return rest[0] === "list";
  if (sub === "remote") return rest.length === 0 || ["-v", "get-url"].includes(rest[0]);
  if (sub === "config") return rest.some((a) => ["--get", "--get-all", "--get-regexp", "--list", "-l", "get", "list"].includes(a));
  if (sub === "symbolic-ref") return !rest.some((a) => ["-d", "--delete", "-m"].includes(a)) && rest.filter((a) => !a.startsWith("-")).length === 1;
  if (sub === "branch") return rest.some((a) => ["--show-current", "--list", "-l"].includes(a));
  return false;
}
const isHunkWrite = (cmd, args) => nameOf(cmd) === "sh" && args[2] === "changes-apply";
const isWrite = (cmd, args) => nameOf(cmd) === "trash" || isHunkWrite(cmd, args) || (gitArgs(cmd, args) !== null && !isGitRead(cmd, args));
// The folder a call names.
const rootOf = ({ cmd, args, opts }) => (isHunkWrite(cmd, args) ? args[3] : args.includes("-C") ? args[args.indexOf("-C") + 1] : opts?.cwd ?? null);

export const isGit = (cmd, args) => gitArgs(cmd, args) !== null;
export const isList = (cmd, args) => {
  const own = gitArgs(cmd, args), [sub, rest] = own ? subOf(own) : [null, []];
  return sub === "worktree" && rest[0] === "list";
};
// Every git call in the worktree `root`, by -C or by cwd.
export const callsIn = (root) => (cmd, args, opts) => isGit(cmd, args) && rootOf({ cmd, args, opts }) === root;

// ---- The app ----

const layoutOf = (active) => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [
      { id: "side-body", type: "stack", active, children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});

// The focused pane `pane`, in the folder `cwd`. Nothing is told to the mods, as in Herdr.
export function focus(cwd, { pane = "p1" } = {}) {
  const entry = { space: "s1", tab: "t1", pane, terminal: `term-${pane}`, cwd };
  world.panes = [...world.panes.filter((p) => p.pane !== pane), entry];
  world.focused = { ...entry, shown: null, agent: null };
}
// A focus with no pane and no terminal, in `folder`: one shape a click in a mod may give. Not confirmed with the real app.
export function focusModule(folder) {
  world.spaces = world.spaces.map((s) => ({ ...s, folder }));
  world.focused = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: folder };
}

// `pane`: the worktree of the focused pane; `sub`: its folder in it. `count`: main and count - 1 linked worktrees. `nested`: the linked one
// is main's trees/x. `mods`: the ones that are drawn. `seed`: shared values that are there before the mods start.
export async function open(t, { pane = "main", sub = "", count = 3, nested = false, locked = false, mods = ["changes", "git"], seed = () => ({}), checking = false } = {}) {
  const { root, trees, gitDirs, git, host } = makeTrees({ count, nested, locked }), calls = [], holds = [], fails = [], saves = [], errors = [];
  let active = 0;
  clock.due = [];
  Object.assign(state, { shared: {}, runs: [], toasts: [], overlays: [], closed: [], commands: [], props: {}, layout: layoutOf(mods.includes("changes") ? "changes" : mods[0]) });
  Object.assign(world, { stored: [], panes: [], checking, spaces: [{ id: "s1", name: "alpha", active: true, folder: trees.main, machine: null, tabs: [] }] });

  // Git is real, and /usr/bin/trash is the fake of real-host.js. Nothing else of the machine runs.
  const run = (cmd, args, opts) => {
    if (opts.on) throw new Error("the kit has no other machine");
    if (!isGit(cmd, args) && !["sh", "trash"].includes(nameOf(cmd))) return { stdout: "", stderr: "not in the kit", code: 127 };
    const env = Object.entries(opts.env ?? {}).map(([key, value]) => `${key}=${value}`);
    return env.length ? host.exec("env", [...env, cmd, ...args], { cwd: opts.cwd ?? root }) : host.exec(cmd, args, { cwd: opts.cwd ?? root });
  };
  state.exec = async (cmd, args = [], opts = {}) => {
    const call = { cmd, args, opts: opts ?? {}, code: null };
    calls.push(call);
    const held = holds.find((h) => h.match(cmd, args, call.opts));
    if (held) { held.started++; await held.gate; }
    active++;
    try {
      const fail = fails.find((f) => f.match(cmd, args, call.opts));
      if (fail?.how === "reject") throw new Error("the command did not run");
      const result = fail ? { stdout: "", stderr: "fatal: no answer", code: 128 } : await run(cmd, args, call.opts);
      call.code = result.code;
      return result;
    } finally { active--; }
  };
  state.readTextFile = async (path) => (typeof path === "string" && inside(path, root) ? host.readTextFile(path) : null);
  state.writeTextFile = async (path, text, expected) => { saves.push(path); return host.writeTextFile(path, text, expected); };

  const app = { base: root, git, trees, gitDirs, calls, saves, errors, views: {} };
  Object.assign(app, {
    // The writes since `from`: what was started, also when git refused it.
    writes: (from = 0) => calls.slice(from).filter(({ cmd, args }) => isWrite(cmd, args)),
    // What was stored under the pin key by a mod, in order.
    pinsStored: () => world.stored.filter(([key]) => key === PIN_KEY).map(([, value]) => value ?? null),
    pin: () => copy(state.shared[PIN_KEY]) ?? null,
    render: (name) => during(app.views[name].cx, (c) => app.views[name].view.render(c)),
    // Holds the calls that match until release(); they run for real then.
    hold: (match) => {
      let free;
      const h = { match, started: 0, gate: new Promise((resolve) => { free = resolve; }), release: () => { if (holds.includes(h)) holds.splice(holds.indexOf(h), 1); free(); } };
      holds.push(h);
      return h;
    },
    // The calls that match reject (how: "reject") or exit 128, until the function returned is called.
    fail: (match, how) => {
      const f = { match, how };
      fails.push(f);
      return () => fails.splice(fails.indexOf(f), 1);
    },
    // Every command that was started ended, and nothing started another one. A held one does not count.
    quiet: async () => { for (let still = 0; still < 4;) { still = active === 0 ? still + 1 : 0; await tick(); } },
    // Time goes on by `ms`: what is due runs in order, and the commands it starts end before the next one.
    advance: async (ms) => {
      const end = clock.now + ms;
      for (;;) {
        const next = clock.due.filter((d) => d.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        clock.now = Math.max(clock.now, next.at);
        clock.due = clock.due.filter((d) => d !== next);
        next.fn();
        await app.quiet();
        // An interval is measured from the end of its handler.
        if (next.every) { next.at = clock.now + next.every; clock.due.push(next); }
      }
      clock.now = end;
      await app.quiet();
    },
    mount: async (name) => {
      const { default: Module } = await import(new URL(`../../mods/sh-${name}/main.js`, import.meta.url));
      const view = new Module(), cx = makeCx(errors);
      app.views[name] = { view, cx };
      during(cx, (c) => view.init({}, c));
      return view;
    },
  });
  // The stubs are shared by the whole file: no read of this test may reach the next one.
  t.after(async () => {
    for (const h of [...holds]) h.release();
    await app.quiet();
    for (const { view } of Object.values(app.views)) await view.close?.();
    await app.quiet();
    clock.due = [];
  });

  focus(join(trees[pane], sub));
  Object.assign(state.shared, copy(seed(app)));
  for (const name of mods) await app.mount(name);
  if (mods.some((name) => name in BRANCH_OF)) await shows(app, pane);
  return app;
}

// What a check needs: it is made after each draw, once every command ended, for a few seconds of the kit's clock.
export async function until(app, check, what) {
  for (let i = 0; i < 25; i++) {
    const value = check();
    if (value) return value;
    await app.advance(100);
  }
  const failed = app.errors.map((e) => String(e?.message ?? e));
  return assert.fail(`never came: ${what}${failed.length ? ` (a started task failed: ${failed.join(" | ")})` : ""}`);
}

// ---- The stored pin ----

// The pick, as a press in the bar stores it. `tag` null: no pick.
export function pin(app, tag, { not = [] } = {}) {
  const roots = Object.entries(app.trees).filter(([name]) => name !== "other" && name !== "inner").map(([, dir]) => dir);
  state.shared[PIN_KEY] = tag === null ? null : { path: app.trees[tag], roots, not };
}

// ---- What is drawn ----

export const texts = (node) => walk(node).flatMap((n) => n.kids.filter((kid) => typeof kid === "string" || typeof kid === "number").map(String));
const BRANCH_OF = {
  changes: (tree) => rowsIn(tree).map((id) => /:only-(\w+)\.txt$/.exec(id)?.[1]).find(Boolean) ?? null,
  git: (tree) => Object.keys(BRANCH).find((tag) => BRANCH[tag] === texts(findById(tree, "git-branch")).join("")) ?? null,
  files: (tree) => walk(tree).map((n) => /^file-only-(\w+)\.txt$/.exec(String(n.nodeId ?? ""))?.[1]).find(Boolean) ?? null,
};
const rowsIn = (tree) => walk(tree).map((n) => String(n.nodeId ?? "")).filter((id) => id.startsWith("change-")).map((id) => id.slice("change-".length));
// The rows of Changes, as "<list>:<path>".
export const rowsShown = (app) => rowsIn(app.render("changes"));
export const branchShown = (app) => texts(findById(app.render("git"), "git-branch")).join("");
// The worktree each mod shows in one draw of it, null for none: { changes: "main", git: null }.
export const shownNow = (app) => Object.fromEntries(Object.keys(app.views).filter((name) => name in BRANCH_OF).map((name) => [name, BRANCH_OF[name](app.render(name))]));
const all = (app, tag) => Object.fromEntries(Object.keys(app.views).filter((name) => name in BRANCH_OF).map((name) => [name, tag]));

export async function shows(app, tag) {
  let last;
  try {
    await until(app, () => { last = shownNow(app); return Object.values(last).every((shown) => shown === tag); }, `${tag} in every mod`);
  } catch (error) {
    assert.deepEqual(last, all(app, tag), "the worktree each mod shows");
    throw error;
  }
  await app.quiet();
}

// Drawn many times while the reads run or are held: no draw shows another worktree than `tag`. `always`: each one shows `tag`.
export async function neverLeaves(app, tag, { always = false } = {}) {
  for (let i = 0; i < 6; i++) {
    for (const [name, shown] of Object.entries(shownNow(app))) assert.ok(shown === tag || (shown === null && !always), `draw ${i}: ${name} shows ${shown}, not ${tag}`);
    await app.quiet();
  }
}

export const find = (app, name, id) => findById(app.render(name), id);
export const press = (app, name, node) => during(app.views[name].cx, (c) => node.onClick({ click_count: 1 }, c));
// A press of a node kept from a draw that is not on screen any more: its handler may find nothing to act on and throw, as long as it
// writes nothing.
export function pressOld(app, name, node) {
  try { press(app, name, node); } catch (error) { app.errors.push(error); }
}
export const button = (app, name, id) => until(app, () => { const n = find(app, name, id); return typeof n?.onClick === "function" && n; }, `${id} in ${name}`);
const fieldIn = (tree) => walk(tree).find((n) => n.kind === "input")?.arg;

// A poll of Changes and one of Git: each reads the repo it shows again.
export async function reread(app) {
  for (const name of ["changes", "git"].filter((n) => app.views[n])) {
    state.layout = layoutOf(name);
    const from = app.calls.length;
    await app.advance(5100);
    assert.ok(app.calls.length > from, `${name} read again`);
  }
  state.layout = layoutOf("changes");
}

// ---- The writes, by their drawn nodes ----

// Each runs on its one press; each card asks first.
export const ICONS = ["stage", "unstage", "stage hunk"];
export const CARDS = ["discard", "stage all", "commit", "stash", "branch"];
export const ACTIONS = [...ICONS, ...CARDS];
export const modOf = (action) => (["stash", "branch"].includes(action) ? "git" : "changes");
const ROW = { stage: `not-staged:${EDITED}`, discard: `not-staged:${EDITED}`, unstage: `staged:${STAGED}` };
const MESSAGE = (tag) => `a commit of ${tag}`;
const TOPIC = (tag) => `topic-${tag}`;

// The icon or pill of `action` on its row, hovered first; null when the row is not drawn.
export function rowButton(app, action) {
  const key = ROW[action], row = find(app, "changes", `change-${key}`);
  if (!row) return null;
  const [, [onHover]] = row.calls.find(([name]) => name === "on_hover");
  during(app.views.changes.cx, (c) => onHover(true, c));
  return find(app, "changes", `${action === "discard" ? "discard" : "pill"}-${key}`);
}

// The first hunk of the edited file picked in the diff; returns the pill that stages it, or null when nothing is drawn.
async function hunkButton(app) {
  const row = find(app, "changes", `change-${ROW.stage}`);
  if (!row) return null;
  press(app, "changes", row);
  const titleOf = () => {
    const list = find(app, "changes", "diff-lines");
    if (!list) return null;
    const { count, keyOf, rows } = list.arg, drawn = rows({ start: 0, end: count }), at = drawn.findIndex((r) => /^Line \d+/.test(texts(r).join("")));
    return at >= 0 && { key: keyOf(at), onItem: list.calls.find(([name]) => name === "on_item_click")[1][0] };
  };
  const title = await until(app, titleOf, "the diff of the edited file");
  during(app.views.changes.cx, (c) => title.onItem(title.key, c));
  return find(app, "changes", "diff-hunk-pill");
}

// The button that opens the card of `action`; null when it is not drawn. The Commit message is typed first.
function cardButton(app, action, tag) {
  if (action === "discard") return rowButton(app, action);
  if (modOf(action) === "git") return find(app, "git", `git-pill-${action}`);
  if (action === "commit") fieldIn(findById(app.render("changes"), "changes-commit"))?.set_value(MESSAGE(tag));
  return find(app, "changes", action === "commit" ? "commit-button" : "stage-all-button");
}

export const yesId = (action) => `${modOf(action)}-confirm-yes`;
export const cardDrawn = (app) => ["changes", "git"].filter((name) => app.views[name] && find(app, name, `${name}-confirm`));

// The yes of the card that is drawn now, or null. The Branch field is typed.
function yesNow(app, action, tag) {
  const tree = app.render(modOf(action)), node = findById(tree, yesId(action));
  if (node && action === "branch") fieldIn(findById(tree, "git-confirm"))?.set_value(TOPIC(tag));
  return node;
}

// The last node a person presses for `action` on the worktree shown, `tag`: the pill, or the yes of its card.
export async function lastNode(app, action, tag) {
  if (action === "stage hunk") return (await hunkButton(app)) ?? assert.fail("the pill of the hunk is drawn");
  if (ICONS.includes(action)) return until(app, () => rowButton(app, action), `${action} on its row`);
  const opener = cardButton(app, action, tag) ?? assert.fail(`${action} is drawn`);
  press(app, modOf(action), opener);
  const yes = await until(app, () => yesNow(app, action, tag), `the ${action} card`);
  await app.quiet();
  return yes;
}

// What a person can still press for `action` on what is drawn now, to the end. Nothing drawn is nothing pressed.
export async function pressDrawn(app, action, tag) {
  const name = modOf(action), node = action === "stage hunk" ? await hunkButton(app) : ICONS.includes(action) ? rowButton(app, action) : cardButton(app, action, tag);
  if (!node) return;
  press(app, name, node);
  await app.quiet();
  const yes = ICONS.includes(action) ? null : yesNow(app, action, tag);
  if (yes) press(app, name, yes);
  await app.quiet();
}

// ---- What a write leaves ----

const blobOf = (bytes) => createHash("sha1").update(`blob ${Buffer.from(bytes).length}\0`).update(bytes).digest("hex");
const headEntries = (tag) => Object.fromEntries(Object.entries(headFiles(tag)).map(([path, text]) => [path, blobOf(text)]));
const bytesOf = (files) => Object.fromEntries(Object.entries(files).map(([path, text]) => [path, Buffer.from(text)]));

// The whole state one action leaves in its worktree `tag`, from the state before it. `now`: only for what git makes up (a commit id).
const EFFECT = {
  stage: (tag, was) => ({ ...was, entries: { ...was.entries, [EDITED]: blobOf(was.files[EDITED]) } }),
  unstage: (tag, was) => ({ ...was, entries: { ...was.entries, [STAGED]: blobOf(headFiles(tag)[STAGED]) } }),
  "stage hunk": (tag, was) => ({ ...was, entries: { ...was.entries, [EDITED]: blobOf(lines(tag, FIRST)) } }),
  discard: (tag, was) => ({ ...was, files: { ...was.files, [EDITED]: Buffer.from(lines(tag)) } }),
  "stage all": (tag, was) => ({ ...was, entries: Object.fromEntries(Object.entries(was.files).map(([path, bytes]) => [path, blobOf(bytes)])) }),
  commit: (tag, was, now) => ({ ...was, commit: now.commit }),
  stash: (tag, was) => ({ ...was, files: bytesOf(headFiles(tag)), entries: headEntries(tag) }),
  branch: (tag, was) => ({ ...was, head: `ref: refs/heads/${TOPIC(tag)}\n` }),
};
const settledPart = ({ files, entries, head, commit }) => ({ files, entries: Object.fromEntries(Object.entries(entries).sort()), head, commit });

// `action` did its work in the worktree `tag`, and no byte of another worktree changed.
export function assertOnly(app, action, tag, before, from) {
  const now = snapshot(app), was = before.trees[tag], is = now.trees[tag], dir = app.trees[tag];
  for (const other of Object.keys(app.trees)) if (other !== tag) assert.deepEqual(now.trees[other], before.trees[other], `${action} on ${tag} changes nothing in ${other}`);
  assert.deepEqual(settledPart(is), settledPart(EFFECT[action](tag, was, is)), `${action} on ${tag} did its work and no more`);
  if (action === "commit") {
    const [parent, subject] = gitIn(app.gitDirs[tag], "log", "-1", "--format=%P%n%s").trim().split("\n");
    assert.deepEqual([parent, subject], [was.commit, MESSAGE(tag)], "one commit on top of the HEAD of before");
    assert.deepEqual(entriesOf(gitIn(app.gitDirs[tag], "ls-tree", "-r", "-z", "HEAD"), 2), was.entries, "it holds what was staged");
  } else if (action === "stash") {
    assert.equal(gitIn(app.gitDirs[tag], "rev-parse", "stash@{0}^1").trim(), was.commit, "the stash is of this worktree");
  }
  const writes = app.writes(from);
  assert.ok(writes.length > 0, "the log has the write");
  for (const call of writes) assert.equal(rootOf(call), dir, `${call.cmd} ${call.args.join(" ")} runs in ${tag}`);
}

// No write command since `from`, and no byte, index, HEAD or ref changed. `refused`: a write that git itself refused is allowed, for a
// worktree that is gone.
export async function assertNothing(app, before, from, why, { refused = false } = {}) {
  await app.quiet();
  const ran = app.writes(from).filter(({ code }) => !refused || code === 0);
  assert.deepEqual(ran.map(({ args }) => args), [], `${why}: no write command`);
  assert.deepEqual(snapshot(app), before, `${why}: no byte changed`);
}

// One whole action on the worktree shown, `tag`: nothing is written before the last press, then only that worktree changes.
export async function writesOnly(app, action, tag) {
  const before = snapshot(app), from = app.calls.length, last = await lastNode(app, action, tag);
  assert.deepEqual(app.writes(from), [], "no write before the last press");
  press(app, modOf(action), last);
  await app.quiet();
  assertOnly(app, action, tag, before, from);
}

// ---- The worktree goes away ----

export const unlink = (app, tag) => rmSync(join(app.trees[tag], ".git"), { force: true });
export const removeFolder = (app, tag) => rmSync(app.trees[tag], { recursive: true, force: true });
export const isThere = (app, tag) => existsSync(join(app.trees[tag], ".git"));
