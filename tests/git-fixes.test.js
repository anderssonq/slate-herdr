// Git review fixes (R28) on mods/sh-git, on the stubbed host of mod-stubs.js. Not critical (the critical Git files are locked).
// Each test fails on the code of the finding for the finding's own reason: it asserts the call (cancel(), exec, toast), not only the effect.
//   (1) watch    every repo or remote switch calls cancel() on the pending watchFolder handle; an event while Git is not shown runs no
//                git read; sh-git imports watchRoot from "./watch.js", a byte copy of lib/watch.js.
//   (2) Load more  a poll that replaces the list while a page is in flight: the old page is dropped (no duplicate, no gap).
//   (3) GIT_SSH_COMMAND  Fetch, Pull and Push carry the repo's core.sshCommand, else the user's GIT_SSH_COMMAND, else "ssh", plus
//                " -o BatchMode=yes" (real repo, the argv is read from the exec calls).
//   (4) confirm on a remote space (focus moved after the render) runs no read and no write.
//   (5) the lane layout is not computed again when only the selection changes: historyModel on the same commits array gives the
//                same lane objects.
//   (8) a Search open request for a commit that is not loaded shows a message in words.
// The fake host mimics Herdr: readTextFile answers null for a missing file; watchFolder gives a promise with cancel() that resolves [].
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../", import.meta.url);
const rootPath = root.pathname;
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

const ROOT = "/work/proj";
const OTHER = "/other/proj";
const world = { focus: null, spaces: [], visible: true, layout: null, calls: [], watches: [], all: [], commits: [], holdLog: null };

const layoutOf = ({ hidden = false, active = "git" } = {}) => ({
  id: "root",
  children: [{ id: "work", children: [] }, { id: "side-panel", hidden, children: [
    { id: "side-body", active, children: [{ id: "files" }, { id: "search" }, { id: "changes" }, { id: "git" }, { id: "vault" }] }] }],
});
const focusOf = (cwd) => ({ space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd });
const localSpace = { id: "s1", active: true, folder: ROOT };
const remoteSpace = { id: "s1", active: true, folder: ROOT, machine: "devbox" };
const hashOf = (i) => i.toString(16).padStart(40, "0");
// n commits in one chain, newest first: parent of commit i is commit i + 1.
const chain = (n) => Array.from({ length: n }, (_, i) => ({ hash: hashOf(i + 1), parent: i + 1 < n ? hashOf(i + 2) : "", subject: `commit ${i + 1}` }));

function reset(commits = 3) {
  Object.assign(world, { focus: focusOf(ROOT), spaces: [localSpace], visible: true, layout: layoutOf(), calls: [], watches: [], all: [],
    commits: chain(commits), holdLog: null });
}

const NUL = "\0";
const subOf = (args) => {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "-C" || args[i] === "-c") { i++; continue; }
    if (args[i].startsWith("-")) continue;
    return args[i];
  }
  return null;
};
const logLine = (c) => `${c.hash}${NUL}${c.parent}${NUL}Ander${NUL}a@example.com${NUL}1760000000${NUL}${c.subject}\n`;

let stubs;
async function kit() {
  stubs = await load("tests/support/mod-stubs.js");
  const g = globalThis.__herdsidianStubs, h = g.herdr;
  h.theme = () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : `c:${String(k)}`) });
  h.focused = () => world.focus;
  h.spaces = () => world.spaces;
  h.panes = () => [];
  h.agents = () => [];
  h.checking = () => false;
  h.window = () => ({ platform: "macos", titlebar: "none", fullscreen: false, visible: world.visible });
  h.layout = () => world.layout;
  h.watchFolder = (path) => {
    const watch = { path, cancelled: false };
    const handle = new Promise((resolve, reject) => { Object.assign(watch, { resolve, reject }); });
    handle.cancel = () => { watch.cancelled = true; watch.resolve([]); };
    world.watches.push(watch);
    world.all.push(watch);
    return handle;
  };
  g["gpui-base"].Button = { new: (id) => stubs.element("button", id) };
  stubs.state.shared = {};
  stubs.state.toasts = [];
  // As Herdr: a missing file answers null.
  stubs.state.readTextFile = async () => null;
  stubs.state.exec = async (cmd, args, opts) => {
    world.calls.push([cmd, args, opts]);
    const git = cmd === "env" ? args.slice(args.indexOf("git") + 1) : cmd === "git" ? args : null;
    if (!git) return { code: 0, stdout: "", stderr: "" };
    const cwd = git[git.indexOf("-C") + 1] ?? ROOT;
    const top = cwd.startsWith(OTHER) ? OTHER : ROOT;
    const head = world.commits[0]?.hash ?? "";
    switch (subOf(git)) {
      case "rev-parse": return { code: 0, stdout: `${top}\n${top}/.git\n`, stderr: "" };
      case "status": return { code: 0, stdout: [`# branch.oid ${head}`, "# branch.head main", "# branch.upstream origin/main", "# branch.ab +0 -0",
        `1 .M N... 100644 100644 100644 ${"a".repeat(40)} ${"b".repeat(40)} a.txt`].map((r) => r + NUL).join(""), stderr: "" };
      case "for-each-ref": return { code: 0, stderr: "", stdout: [
        ["refs/heads/main", head, "", "", "origin", "refs/heads/main", "*"].join(NUL), ["refs/remotes/origin/main", head, "", "", "", "", " "].join(NUL), ""].join("\n") };
      case "remote": return { code: 0, stdout: "origin\n", stderr: "" };
      case "stash": return { code: 0, stdout: "", stderr: "" };
      case "log": {
        const count = Number(git[git.indexOf("-n") + 1]);
        const skip = Number((git.find((a) => a.startsWith("--skip=")) ?? "--skip=0").slice(7));
        // The page is the list as it is when git runs; a held page keeps that answer (a stale page, as a slow git gives).
        const stdout = world.commits.slice(skip, skip + count).map(logLine).join("");
        if (skip > 0 && world.holdLog) await world.holdLog.promise;
        return { code: 0, stdout, stderr: "" };
      }
      default: return { code: 0, stdout: "", stderr: "" };
    }
  };
  return stubs;
}

// A module started as the host does. The poll sleep (5 s) waits for the test; the debounce sleeps (under 5 s) end at once.
async function boot({ commits = 3, spaces = [localSpace] } = {}) {
  reset(commits);
  world.spaces = spaces;
  const k = await kit();
  const { default: Module } = await load("mods/sh-git/main.js");
  const cx = k.fakeCx();
  cx.sleep = (ms) => (ms >= 5000 ? new Promise(() => {}) : Promise.resolve());
  const m = new Module();
  m.init?.({}, cx);
  m.render(cx);
  await k.settle();
  return { ...k, m, cx };
}

const gitCalls = () => world.calls.filter(([cmd, args]) => cmd === "git" || (cmd === "env" && args.includes("git")));
const statusReads = () => gitCalls().filter(([cmd, args]) => args.includes("status")).length;
const textsOf = (walk, node) => walk(node).flatMap((n) => n.kids.filter((c) => typeof c === "string"));
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };

// ---- (1) the watch ----

test("R28 (1) moving to another repo calls cancel() on every pending watch of the old repo, and the new repo is watched live", async () => {
  const b = await boot();
  const old = world.all.filter((w) => w.path === ROOT);
  assert.ok(old.length >= 1, "the first repo is watched");
  world.focus = focusOf(`${OTHER}/sub`);
  b.m.render(b.cx);
  await b.settle();
  assert.ok(old.every((w) => w.cancelled), "every watch of the old repo was cancelled");
  assert.ok(world.all.some((w) => w.path === OTHER && !w.cancelled), "the new repo is watched, live");
});

test("R28 (1) moving to a remote space calls cancel() on the pending watch and starts none", async () => {
  const b = await boot();
  const old = [...world.all];
  assert.ok(old.length >= 1);
  world.spaces = [remoteSpace];
  b.m.render(b.cx);
  await b.settle();
  assert.ok(old.every((w) => w.cancelled), "the watch was cancelled");
  assert.equal(world.all.length, old.length, "no new watch for the remote space");
});

test("R28 (1) a read that finds no repo or an error calls cancel() on the pending watch", async () => {
  const b = await boot();
  const old = [...world.all];
  assert.ok(old.length >= 1);
  const exec = stubs.state.exec;
  stubs.state.exec = async (cmd, args, opts) => (args.includes("rev-parse") ? { code: 128, stdout: "", stderr: "fatal: not a git repository" } : exec(cmd, args, opts));
  await b.m.refresh(b.cx);
  assert.ok(old.every((w) => w.cancelled), "the watch was cancelled");
});

test("R28 (1) a watch event while Git is not the shown module runs no git read; control: while it is shown it reads once", async () => {
  const b = await boot();
  world.layout = layoutOf({ active: "files" });
  world.calls.length = 0;
  for (const w of world.watches.splice(0)) w.resolve([`${ROOT}/a.txt`]);
  await b.settle();
  await b.settle();
  assert.deepEqual(gitCalls(), [], "Search or Files is shown: no read");
  const hidden = await boot();
  world.layout = layoutOf({ hidden: true });
  world.calls.length = 0;
  for (const w of world.watches.splice(0)) w.resolve([`${ROOT}/a.txt`]);
  await hidden.settle();
  await hidden.settle();
  assert.deepEqual(gitCalls(), [], "the panel is hidden: no read");
  const shown = await boot();
  world.calls.length = 0;
  for (const w of world.watches.splice(0)) w.resolve([`${ROOT}/a.txt`]);
  await shown.settle();
  await shown.settle();
  assert.equal(statusReads(), 1, "control: Git is shown, so the event reads");
});

test("R28 (1) sh-git takes watchRoot from ./watch.js, which is a byte copy of lib/watch.js", () => {
  const dir = join(rootPath, "mods/sh-git");
  const files = readdirSync(dir).filter((n) => n.endsWith(".js"));
  const importer = files.filter((f) => /import\s*\{[^}]*\bwatchRoot\b[^}]*\}\s*from\s*"\.\/watch\.js"/.test(readFileSync(join(dir, f), "utf8")));
  assert.ok(importer.length >= 1, `a file imports watchRoot from "./watch.js" (files: ${files.join(", ")})`);
  const own = files.filter((f) => /export\s+(async\s+)?function\s+watchRoot\b/.test(readFileSync(join(dir, f), "utf8")));
  assert.deepEqual(own, ["watch.js"], "watchRoot is defined only in the copy");
  assert.ok(readFileSync(join(dir, "watch.js")).equals(readFileSync(join(rootPath, "lib/watch.js"))), "mods/sh-git/watch.js equals lib/watch.js");
});

// ---- (2) Load more against a poll ----

test("R28 (2) control: Load more with nothing changed appends the next page: the whole history, in order, no duplicate", async () => {
  const b = await boot({ commits: 305 });
  assert.equal(b.m.read.commits.length, 300);
  assert.equal(b.m.read.hasMore, true);
  b.m.item("more", b.cx);
  await b.settle();
  assert.equal(b.m.read.commits.length, 305);
  assert.equal(b.m.read.hasMore, false);
  assert.deepEqual(b.m.read.commits.map((c) => c.hash), world.commits.map((c) => c.hash));
});

test("R28 (2) a poll that puts a new commit on top while Load more is in flight: the old page is dropped (no gap, no duplicate)", async () => {
  const b = await boot({ commits: 305 });
  world.holdLog = deferred();
  b.m.item("more", b.cx);
  await b.settle();
  assert.ok(gitCalls().some(([, args]) => args.some((a) => a.startsWith("--skip="))), "the page read started");
  world.commits.unshift({ hash: hashOf(1000), parent: world.commits[0].hash, subject: "new on top" });
  await b.m.refresh(b.cx);
  assert.equal(b.m.read.commits[0].hash, hashOf(1000), "the poll replaced the list");
  world.holdLog.resolve();
  await b.settle();
  await b.settle();
  const hashes = b.m.read.commits.map((c) => c.hash);
  assert.equal(new Set(hashes).size, hashes.length, "no hash twice (a duplicate key)");
  assert.deepEqual(hashes, world.commits.slice(0, hashes.length).map((c) => c.hash), "the list is a prefix of the history: no commit missing");
});

// ---- (3) GIT_SSH_COMMAND ----

async function sshWords(sshConfig, sshEnv) {
  const { makeRepo, cleanTemps } = await import("./support/repo-kit.js");
  const { execFileSync } = await import("node:child_process");
  const gateApi = await load("mods/sh-git/git-gate.js");
  const { readSnapshot } = await load("lib/git-run.js");
  const { WriteLock } = await load("lib/git-lock.js");
  const saved = process.env.GIT_SSH_COMMAND;
  try {
    if (sshEnv === undefined) delete process.env.GIT_SSH_COMMAND; else process.env.GIT_SSH_COMMAND = sshEnv;
    const repo = makeRepo({ files: { "a.txt": "one\n" }, commit: true });
    const bare = join(repo.base, "remote.git");
    repo.git("init", "-q", "--bare", "-b", "main", bare);
    repo.git("remote", "add", "origin", bare);
    repo.git("push", "-q", "-u", "origin", "main");
    repo.put("b.txt", "local\n");
    repo.git("add", "-A");
    repo.git("commit", "-q", "-m", "local work");
    if (sshConfig) execFileSync("git", ["-C", repo.dir, "config", "core.sshCommand", sshConfig]);
    const words = {};
    for (const kind of ["fetch", "pull", "push"]) {
      const gate = new gateApi.GitGate(repo.io, new WriteLock());
      const pressed = gate.press(kind, await readSnapshot(repo.io, { cwd: repo.dir, on: null }));
      const out = pressed === "run" ? await gate.run() : await gate.confirm({ cwd: repo.dir, on: null }, "");
      assert.equal(out?.kind, "done", `${kind}: ${JSON.stringify(out)}`);
      const call = repo.calls.filter(([cmd, args]) => cmd === "env" && args.includes(kind)).at(-1);
      assert.ok(call, `${kind}: an env call ran`);
      words[kind] = call[1].slice(0, call[1].indexOf("git")).filter((w) => w.startsWith("GIT_SSH_COMMAND="));
    }
    return words;
  } finally {
    if (saved === undefined) delete process.env.GIT_SSH_COMMAND; else process.env.GIT_SSH_COMMAND = saved;
    cleanTemps();
  }
}

test("R28 (3) with core.sshCommand in the repo config, every network command has that command plus ' -o BatchMode=yes'", async () => {
  const words = await sshWords("ssh -i /fake/key", undefined);
  for (const kind of ["fetch", "pull", "push"]) assert.deepEqual(words[kind], ["GIT_SSH_COMMAND=ssh -i /fake/key -o BatchMode=yes"], kind);
});

test("R28 (3) with the user's GIT_SSH_COMMAND in the process env and no config, every network command has that value plus ' -o BatchMode=yes'", async () => {
  const words = await sshWords(null, "ssh -p 2222 -F /fake/ssh_config");
  for (const kind of ["fetch", "pull", "push"]) assert.deepEqual(words[kind], ["GIT_SSH_COMMAND=ssh -p 2222 -F /fake/ssh_config -o BatchMode=yes"], kind);
});

test("R28 (3) with neither, every network command has 'ssh -o BatchMode=yes' (the case critical-git-commands locks)", async () => {
  const words = await sshWords(null, undefined);
  for (const kind of ["fetch", "pull", "push"]) assert.deepEqual(words[kind], ["GIT_SSH_COMMAND=ssh -o BatchMode=yes"], kind);
});

// ---- (4) confirm on a remote space ----

test("R28 (4) a yes after the focus moved to a remote space (no render in between) runs no read and no write", async () => {
  const b = await boot();
  b.m.press("pull", b.cx);
  await b.settle();
  assert.equal(b.m.gate.card?.action, "pull", "the fixture: a card is open");
  world.spaces = [remoteSpace];
  const mark = world.calls.length;
  b.m.confirm(b.cx);
  await b.settle();
  await b.settle();
  assert.deepEqual(world.calls.slice(mark), [], "no exec at all: neither the re-check reads nor the write");
});

// ---- (5) the lane layout is cached per read ----

test("R28 (5) historyModel on the same commits array with another selection gives the same lane objects; another array is laid out again", async () => {
  const { historyModel } = await load("mods/sh-git/git-view-model.js");
  const H = (i) => hashOf(i);
  const commits = [{ hash: H(1), parents: [H(2), H(3)], author: "a", email: "e", at: null, subject: "merge" },
    { hash: H(2), parents: [H(4)], author: "a", email: "e", at: null, subject: "main" },
    { hash: H(3), parents: [H(4)], author: "a", email: "e", at: null, subject: "feature" },
    { hash: H(4), parents: [], author: "a", email: "e", at: null, subject: "root" }];
  const snap = { head: H(1), branch: "main", refs: [] };
  const a = historyModel({ commits, snap, hasMore: false, now: 0, selected: H(1) });
  const b = historyModel({ commits, snap, hasMore: false, now: 0, selected: H(3) });
  assert.deepEqual(b.rows.map((r) => r.selected), [false, false, true, false], "the selection moved");
  a.rows.forEach((row, i) => assert.equal(b.rows[i].lane, row.lane, `row ${i} keeps its lane object: no new layout`));
  const longer = [{ hash: H(9), parents: [H(1)], author: "a", email: "e", at: null, subject: "new" }, ...commits];
  const c = historyModel({ commits: longer, snap, hasMore: false, now: 0, selected: null });
  assert.equal(c.rows.length, 5);
  assert.deepEqual(c.rows.map((r) => r.lane.col), [0, 0, 0, 1, 0], "a new array is laid out again, not served from the old one");
});

// ---- (8) a request for a commit that is not loaded ----

const request = (commit) => ({ id: `r-${commit.slice(0, 4)}`, module: "git", commit, at: Date.now() });
const messages = (b, tree) => [...stubs.state.toasts.map((t) => t.title), ...textsOf(b.walk, tree)];

test("R28 (8) a Search request for a commit that is not loaded says so in words; control: a loaded commit is selected silently", async () => {
  const b = await boot();
  stubs.state.shared["slate-herdr.open"] = request("f".repeat(40));
  const tree = b.m.render(b.cx);
  await b.settle();
  const words = messages(b, b.m.render(b.cx)).concat(messages(b, tree));
  assert.ok(words.some((w) => /commit/i.test(w) && /(not loaded|not found|not in|load more|not in the history)/i.test(w)), `a message in words: ${JSON.stringify(words.slice(0, 12))}`);
  const control = await boot();
  const wanted = world.commits[2].hash;
  stubs.state.shared["slate-herdr.open"] = request(wanted);
  control.m.render(control.cx);
  await control.settle();
  assert.equal(control.m.selected, wanted, "control: a loaded commit is selected");
  assert.equal(stubs.state.toasts.some((t) => /not loaded|not found/i.test(t.title)), false, "control: no message");
});
