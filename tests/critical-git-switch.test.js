// AC-D4-BR-2 [critical: data]: a press on a branch of the list shows the confirm card and writes nothing; only its yes ("Switch") runs
// `git switch` (after `git branch --track` for a remote branch), with the arguments of lib `switchCommand` / `trackCommand`, on the shared
// lock and after the checks of GitGate. When HEAD, the target commit or the changed files moved meanwhile nothing runs and the card says
// "The repo changed since you asked. Check again." Git refusing to overwrite a changed file leaves branch and files as they were and shows
// git's words. Real scratch repos (tests/support/repo-kit.js, a real bare remote); EVERY exec of the module is recorded; the module is
// driven through mods/sh-git/main.js with a cx that dies when the call returns (tests/support/live-cx.js), never through lib alone.
// Contract fixed here for the code author (the spec names no ids):
//   - the branch name in the header is the button #git-branch; its press opens the list #git-branches (a press on it again, or Escape in
//     #git-branches, closes it). A row is #git-branch-row-<full ref> (refs/heads/x, refs/remotes/origin/x). A row that can be picked has a
//     press handler; a row that cannot has none, is dimmed (opacity) and draws its reason in words. A press runs
//     gate.press("switch", snap, { full, sha }) of the row as drawn; the card is the module's gate card; the list closes when the card opens.
//   - the card is #git-confirm with the yes button #git-confirm-yes labelled "Switch" and #git-confirm-no "Cancel"; the outcome is #git-result.
//   - the lock is the shared lock of lib/lock-shared.js; a stale press handler kept from an older render must do nothing.
//   - R134: the card compares with what was DRAWN when the row was pressed (the snapshot in use at the press), never with a later poll; a
//     change between the draw and the press, or between the press and the yes, with the same count, is STALE. After the re-check (its
//     status read) the gate asks for the top level of the root and for <root>/.git, then runs the switch. The switch and the track step
//     keep the 120 s timeout and the `on` of the card.
//   - the git of the tests answers in English whatever the locale of the machine (LC_ALL=C below); the arguments under test are untouched.
import "./support/repo-kit.js";
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, renameSync } from "node:fs";
import { join } from "node:path";
import { makeRepo, cleanTemps, scratchDir } from "./support/repo-kit.js";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";

// Git's words ("would be overwritten", "not a git repository") are translated by the locale: pin them for every git of this file.
process.env.LC_ALL = "C";
delete process.env.LANGUAGE;

after(cleanTemps);

const root = new URL("../", import.meta.url);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const STALE = "The repo changed since you asked. Check again.";
const BASE = "one\ntwo\nthree\n";
const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });

// ---- the git calls: what is a write ----
const base = (cmd) => String(cmd).split("/").pop();
function subOf(args) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "-C" || args[i] === "-c") { i++; continue; }
    if (args[i].startsWith("-")) continue;
    return args[i];
  }
  return null;
}
const gitArgs = (cmd, args) => (base(cmd) === "git" ? args : base(cmd) === "env" && args.includes("git") ? args.slice(args.indexOf("git") + 1) : null);
const WRITE_SUBS = new Set(["fetch", "pull", "push", "switch", "checkout", "branch", "merge", "rebase", "reset", "commit", "add", "restore", "rm", "clean",
  "tag", "cherry-pick", "revert", "apply", "am", "update-index", "gc", "prune", "update-ref", "worktree", "stash", "config"]);
const isWrite = (args) => {
  const sub = subOf(args);
  if (sub === "stash") return args[args.indexOf("stash") + 1] !== "list";
  if (sub === "config") return !args.some((a) => ["--get", "--get-all", "--list"].includes(a));
  if (sub === "worktree") return args.includes("add") || args.includes("remove");
  return WRITE_SUBS.has(sub);
};

let patched = false;
const world = { agents: [] };
function patch(k) {
  if (patched) return;
  patched = true;
  const s = globalThis.__herdsidianStubs;
  s["gpui-kit"].image = (arg) => k.el("image", arg);
  s["gpui-base"].v_virtual_list = (id, count, _size, keyOf, rows) => {
    const node = k.el("virtual", id).children(rows({ start: 0, end: count }));
    node.keys = Array.from({ length: count }, (_, i) => keyOf(i));
    return node;
  };
  s.herdr.agents = () => world.agents;
}

const layoutOf = () => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [
      { id: "side-body", type: "stack", active: "git", children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});
// A seeded record: the detail and Refs are closed, so the module reads the repo and the history only.
const CLOSED = { v: 1, sizes: {}, collapsed: ["detail", "refs"], hidden: [], max: null, before: null, epoch: 0 };

// main (current, upstream origin/main); feature: b.txt changed; origin/topic: the same commit as feature, with no local branch.
function fixture(repo) {
  repo.git("checkout", "-q", "-b", "feature");
  repo.put("b.txt", "one\nTWO\nthree\n");
  repo.git("commit", "-q", "-am", "feature work");
  repo.git("checkout", "-q", "main");
  const bare = join(repo.base, "origin.git");
  repo.git("init", "-q", "--bare", "-b", "main", bare);
  repo.git("remote", "add", "origin", bare);
  repo.git("push", "-q", "-u", "origin", "main");
  repo.git("push", "-q", "origin", "feature:refs/heads/topic");
  repo.git("fetch", "-q", "origin");
}

async function mount({ setup, files = { "a.txt": BASE, "b.txt": BASE } } = {}) {
  errors.length = 0;
  const k = await b2kit();
  patch(k);
  world.agents = [];
  const repo = makeRepo({ files, commit: true });
  fixture(repo);
  setup?.(repo);
  const m = { k, repo, log: [], hooks: [], world };
  // Every exec is recorded; a hook answers for a command (late, never, an error, a made-up result) or lets it run for real.
  k.state.exec = (cmd, args = [], opts = {}) => {
    const entry = { cmd, args, opts, git: gitArgs(cmd, args), n: m.log.length };
    m.log.push(entry);
    const real = () => repo.io.exec(cmd, args, opts);
    const hook = m.hooks.find((h) => !h.spent && h.match(cmd, args));
    if (!hook) return real();
    if (hook.once) hook.spent = true;
    hook.hits.push(entry);
    return hook.act(real);
  };
  k.state.readTextFile = repo.io.readTextFile;
  k.state.layout = layoutOf();
  k.state.shared["slate-herdr.sections.git"] = structuredClone(CLOSED);
  k.world.spaces = [{ id: "s1", active: true, folder: repo.dir }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: repo.dir };
  const { default: Module } = await import(new URL("mods/sh-git/main.js", root));
  const cx = k.cx();
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  // The lock is shared by the process: a test that left it held (a git that never answered) must not reach the next one.
  view.lock.running = null;
  view.lock.checking = null;
  Object.assign(m, { cx, view, tree: null });
  m.draw = () => (m.tree = during(cx, (c) => view.render(c)));
  m.until = async (done, ms = 5000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      m.draw();
      if (done(m.tree)) return true;
      if (Date.now() > deadline) return false;
      await sleep(30);
    }
  };
  m.byId = (id, tree = m.tree) => k.walk(tree).find((n) => n.nodeId === id) ?? null;
  m.click = (node, event = { click_count: 1 }) => { assert.ok(node?.onClick, "the element to press is drawn and can be pressed"); return during(cx, (c) => node.onClick(event, c)); };
  m.texts = (id) => k.texts(id ? m.byId(id) : m.tree);
  m.mark = () => m.log.length;
  m.writes = (from = 0) => m.log.slice(from).filter((e) => e.git && isWrite(e.git));
  m.when = (match, act, { once = false } = {}) => { const hook = { match, act, once, hits: [], spent: false }; m.hooks.push(hook); return hook; };
  // An answer that comes when the test lets it: git runs when released (late), so it sees the repo as it is then.
  m.hold = (match, opts) => {
    let go; const gate = new Promise((resolve) => { go = resolve; });
    const hook = m.when(match, (real) => gate.then(real), opts);
    hook.release = () => go();
    return hook;
  };
  m.never = (match, opts) => m.when(match, () => new Promise(() => {}), opts);
  m.answer = (match, result, opts) => m.when(match, async () => result, opts);
  m.reject = (match, error, opts) => m.when(match, async () => { throw new Error(error); }, opts);
  m.state = () => [repo.snapshot(), repo.head(), repo.git("for-each-ref"), repo.git("branch", "--show-current")];
  await m.until((t) => view.read?.state === "ready" && m.byId("git-pill-fetch", t));
  await sleep(100);
  m.draw();
  return m;
}

const isSwitch = (cmd, args) => base(cmd) === "git" && args.includes("switch");
const isTrack = (cmd, args) => base(cmd) === "git" && args.includes("branch") && args.includes("--track");
const isStatus = (cmd, args) => base(cmd) === "git" && args.includes("status");
const optsOf = (entry) => entry.opts ?? {};
const isRootCheck = (e, dir) => base(e.cmd) === "git" && e.args.includes("--show-toplevel") && !e.args.includes("--absolute-git-dir") && e.args.includes(dir);
const isGitCheck = (e, dir) => e.args.some((a) => a === `${dir}/.git`);
const full = (name) => `refs/heads/${name}`;
const remote = (name) => `refs/remotes/origin/${name}`;
const rowId = (f) => `git-branch-row-${f}`;

// Opens the list and presses the row of `f`; the card must be open after it.
async function ask(m, f, event = { click_count: 1 }) {
  if (!m.byId("git-branches")) { assert.ok(m.byId("git-branch"), "the header has the branch button #git-branch"); m.click(m.byId("git-branch")); m.draw(); }
  const row = m.byId(rowId(f));
  assert.ok(row, `the row ${f} is drawn`);
  assert.ok(row.onClick, `the row ${f} can be pressed`);
  m.click(row, event);
  m.draw();
  return m;
}
const yes = (m) => m.byId("git-confirm-yes");
const lib = () => import(new URL("lib/git-actions.js", root));
const goal = async (m, name) => (await lib()).switchCommand(m.repo.dir, { local: name }).args;
const trackGoal = async (m, name, from) => (await lib()).trackCommand(m.repo.dir, { local: name, full: from }).args;
const test = (name, fn) => nodeTest(name, async (t) => { await fn(t); assert.deepEqual(errors.map((e) => String(e?.stack ?? e)), [], "no unhandled error, of any kind"); });

// ---- nothing is written before yes ----

test("AC-D4-BR-2 the press on a local branch shows the card and writes nothing, now or later; the list gives way to the card", async () => {
  const m = await mount();
  const before = m.state(), mark = m.mark();
  await ask(m, full("feature"));
  assert.equal(m.view.gate.card?.action, "switch");
  assert.equal(m.view.gate.card.target.full, full("feature"));
  assert.ok(m.byId("git-confirm"), "the card is drawn");
  assert.ok(!m.byId("git-branches"), "the list is closed: the list and a card are never open together");
  assert.ok(m.texts("git-confirm").includes("Switch to feature?"), m.texts("git-confirm").join(" | "));
  assert.equal(m.k.texts(yes(m)).join(""), "Switch", "the yes is Switch");
  await sleep(250);
  m.draw();
  assert.deepEqual(m.writes(mark), []);
  assert.deepEqual(m.state(), before);
  assert.equal(m.view.lock.busy, null, "a card holds no lock");
  assert.equal(m.view.gate.result, null);
});

test("AC-D4-BR-2 the press on a remote branch shows its card (it makes the local branch only after yes) and writes nothing", async () => {
  const m = await mount();
  const before = m.state(), mark = m.mark();
  await ask(m, remote("topic"));
  assert.equal(m.view.gate.card?.action, "switch");
  assert.ok(m.texts("git-confirm").some((s) => s.startsWith("Create topic from origin/topic and switch to it?")), m.texts("git-confirm").join(" | "));
  await sleep(250);
  assert.deepEqual(m.writes(mark), []);
  assert.deepEqual(m.state(), before);
  assert.equal(m.repo.gitCode("rev-parse", "--verify", "-q", "refs/heads/topic").code, 1, "no local branch yet");
});

test("AC-D4-BR-2 opening the list, typing in its filter and closing it write nothing", async () => {
  const m = await mount();
  const before = m.state(), mark = m.mark();
  m.click(m.byId("git-branch"));
  m.draw();
  assert.ok(m.byId("git-branches"));
  m.click(m.byId("git-branch"));
  m.draw();
  assert.ok(!m.byId("git-branches"));
  m.click(m.byId("git-branch"));
  m.draw();
  const escape = m.byId("git-branches").calls.find(([n]) => n === "on_key_down")[1][0];
  during(m.cx, (c) => escape({ keystroke: "escape" }, c));
  m.draw();
  assert.ok(!m.byId("git-branches"));
  await sleep(150);
  assert.deepEqual(m.writes(mark), []);
  assert.deepEqual(m.state(), before);
});

// ---- the yes ----

test("AC-D4-BR-2 yes on a local branch: one write, with the arguments of switchCommand, after the checks of GitGate", async () => {
  const m = await mount();
  await ask(m, full("feature"));
  const mark = m.mark();
  m.click(yes(m));
  assert.ok(await m.until(() => m.writes(mark).length > 0 && m.view.gate.result), "the switch ran and has an outcome");
  const writes = m.writes(mark);
  assert.equal(writes.length, 1, JSON.stringify(writes.map((w) => w.git)));
  assert.equal(base(writes[0].cmd), "git");
  assert.deepEqual(writes[0].git, await goal(m, "feature"));
  assert.equal(m.repo.git("branch", "--show-current").trim(), "feature");
  const before = m.log.slice(mark, writes[0].n);
  const readAt = before.map((e) => isStatus(e.cmd, e.args)).lastIndexOf(true);
  assert.ok(readAt >= 0, "the repo was read again before the write");
  // The checks of GitGate come AFTER the status read of the re-check (the re-check has a --show-toplevel of its own, before it).
  const after = before.slice(readAt + 1);
  assert.ok(after.some((e) => isRootCheck(e, m.repo.dir)), "the top level of the root was asked for after the re-check and before the write");
  assert.ok(after.some((e) => isGitCheck(e, m.repo.dir)), "<root>/.git was checked after the re-check and before the write");
  assert.equal(optsOf(writes[0]).timeout, 120000, "the switch keeps its 120 s timeout");
  assert.ok("on" in optsOf(writes[0]), "the switch is given the machine (on) of the card");
  assert.equal(optsOf(writes[0]).on, m.view.read.snap.on ?? null);
  assert.ok(await m.until((t) => m.texts("git-result").some((s) => /Switch done/.test(s))), m.texts().join(" | "));
  assert.ok(await m.until(() => m.view.read.snap.branch === "feature"), "the header follows");
});

test("AC-D4-BR-2 yes on a remote branch: git branch --track, then git switch, in this order, nothing else", async () => {
  const m = await mount();
  await ask(m, remote("topic"));
  const mark = m.mark();
  m.click(yes(m));
  assert.ok(await m.until(() => m.view.gate.result));
  const writes = m.writes(mark);
  assert.deepEqual(writes.map((w) => w.git), [await trackGoal(m, "topic", remote("topic")), await goal(m, "topic")]);
  for (const w of writes) {
    assert.equal(optsOf(w).timeout, 120000, `${w.git.join(" ")} keeps its 120 s timeout`);
    assert.ok("on" in optsOf(w), `${w.git.join(" ")} is given the machine (on) of the card`);
    assert.equal(optsOf(w).on, m.view.read.snap.on ?? null);
  }
  assert.equal(m.repo.git("branch", "--show-current").trim(), "topic");
  assert.equal(m.repo.git("rev-parse", "--abbrev-ref", "topic@{upstream}").trim(), "origin/topic", "it tracks the remote branch");
});

test("AC-D4-BR-2 the switch from a detached HEAD says so on the card and runs once", async () => {
  const m = await mount({ setup: (repo) => repo.git("checkout", "-q", "--detach") });
  await ask(m, full("feature"));
  assert.ok(m.texts("git-confirm").some((s) => /HEAD is detached at [0-9a-f]{7}/.test(s)), m.texts("git-confirm").join(" | "));
  const mark = m.mark();
  m.click(yes(m));
  assert.ok(await m.until(() => m.view.gate.result));
  assert.deepEqual(m.writes(mark).map((w) => w.git), [await goal(m, "feature")]);
  assert.equal(m.repo.git("branch", "--show-current").trim(), "feature");
});

test("AC-D4-BR-2 changed files that git can carry come along: one write, files kept", async () => {
  const m = await mount({ setup: (repo) => repo.put("a.txt", "one\nDIRTY\nthree\n") });
  await ask(m, full("feature"));
  assert.ok(m.texts("git-confirm").some((s) => /Your changed file comes along/.test(s)), m.texts("git-confirm").join(" | "));
  const mark = m.mark();
  m.click(yes(m));
  assert.ok(await m.until(() => m.view.gate.result));
  assert.equal(m.writes(mark).length, 1);
  assert.equal(m.repo.read("a.txt"), "one\nDIRTY\nthree\n");
  assert.equal(m.repo.git("branch", "--show-current").trim(), "feature");
});

// A modified file, a staged one, an untracked one and an ignored one together: a switch that stashes first for two or more files
// (or cleans, or resets) would run a second write and move them.
const crowd = (extra = () => {}) => (repo) => {
  repo.put(".git/info/exclude", "ignored.log\n");
  repo.put("a.txt", "one\nDIRTY\nthree\n");
  repo.put("c.txt", "staged\n");
  repo.git("add", "c.txt");
  repo.put("u.txt", "untracked\n");
  repo.put("ignored.log", "ignored\n");
  extra(repo);
};
const KEPT = { "a.txt": "one\nDIRTY\nthree\n", "c.txt": "staged\n", "u.txt": "untracked\n", "ignored.log": "ignored\n" };
const cachedNames = (repo) => repo.git("diff", "--cached", "--name-only");

test("AC-D4-BR-2 a modified, a staged, an untracked and an ignored file together come along: one write, nothing stashed, all kept", async () => {
  const m = await mount({ setup: crowd() });
  assert.equal(m.repo.rows().length, 3, "the fixture: three changed files (the ignored one is not one)");
  await ask(m, full("feature"));
  assert.ok(m.texts("git-confirm").some((s) => /3 changed files come along/.test(s)), m.texts("git-confirm").join(" | "));
  const rows = m.repo.rows(), staged = cachedNames(m.repo), cInIndex = m.repo.git("ls-files", "-s", "c.txt"), mark = m.mark();
  m.click(yes(m));
  assert.ok(await m.until(() => m.view.gate.result));
  assert.deepEqual(m.writes(mark).map((w) => w.git), [await goal(m, "feature")], "the switch is the one write: no stash, no clean, no reset");
  assert.equal(m.repo.git("branch", "--show-current").trim(), "feature");
  for (const [path, text] of Object.entries(KEPT)) assert.equal(m.repo.read(path), text, `${path} kept`);
  assert.deepEqual(m.repo.rows(), rows, "the same files are changed in the same way");
  assert.equal(cachedNames(m.repo), staged, "the staged file is still staged");
  assert.equal(m.repo.git("ls-files", "-s", "c.txt"), cInIndex, "its index entry is the same");
  assert.equal(m.repo.git("stash", "list"), "", "nothing was stashed");
  assert.equal(m.repo.git("status", "--porcelain", "--ignored").split("\n").filter((l) => l.startsWith("!!")).join(""), "!! ignored.log", "the ignored file is still there and still ignored");
});

test("AC-D4-BR-2 the same crowd of files and a switch that git refuses: one write, contents, index and stash exactly as they were", async () => {
  const m = await mount({ setup: crowd((repo) => repo.put("b.txt", "one\ntwo\nLOCAL\n")) });
  await ask(m, full("feature"));
  const before = m.state(), rows = m.repo.rows(), staged = cachedNames(m.repo), indexBytes = m.repo.indexBytes(), mark = m.mark();
  m.click(yes(m));
  assert.ok(await m.until(() => m.view.gate.result));
  assert.deepEqual(m.writes(mark).map((w) => w.git), [await goal(m, "feature")], "only the switch that git refused");
  assert.match(m.texts("git-result").join("\n"), /would be overwritten/);
  assert.ok(m.repo.indexBytes().equals(indexBytes), "the index file is byte for byte the same");
  assert.deepEqual(m.state(), before, "files, index, HEAD, refs and branch are as they were");
  for (const [path, text] of Object.entries({ ...KEPT, "b.txt": "one\ntwo\nLOCAL\n" })) assert.equal(m.repo.read(path), text, `${path} kept`);
  assert.deepEqual(m.repo.rows(), rows);
  assert.equal(cachedNames(m.repo), staged);
  assert.equal(m.repo.git("stash", "list"), "", "nothing was stashed");
});

// ---- the repo moved after the press: nothing runs ----

const MOVES = {
  "HEAD moved (a new commit)": (repo) => { repo.put("a.txt", "one\nmoved\nthree\n"); repo.git("commit", "-q", "-am", "moved on"); },
  "HEAD left its branch (detached)": (repo) => repo.git("checkout", "-q", "--detach"),
  "the branch was reset to another commit": (repo) => { repo.git("commit", "-q", "--allow-empty", "-m", "one more"); repo.git("reset", "-q", "--hard", "HEAD~1"); repo.git("commit", "-q", "--allow-empty", "-m", "another"); },
  "the target commit moved": (repo) => repo.git("update-ref", "refs/heads/feature", repo.head()),
  "the target was deleted": (repo) => repo.git("branch", "-q", "-D", "feature"),
  "a file changed (0 to 1)": (repo) => repo.put("a.txt", "one\nlate edit\nthree\n"),
  "an untracked file appeared": (repo) => repo.put("new.txt", "new\n"),
};
for (const [name, move] of Object.entries(MOVES)) {
  test(`AC-D4-BR-2 ${name} after the press: yes runs nothing and the card says the repo changed`, async () => {
    const m = await mount();
    await ask(m, full("feature"));
    move(m.repo);
    const before = m.state(), mark = m.mark();
    m.click(yes(m));
    assert.ok(await m.until((t) => m.texts("git-result").includes(STALE) || m.texts().includes(STALE)), m.texts().join(" | "));
    await sleep(150);
    assert.deepEqual(m.writes(mark), [], "no write");
    assert.deepEqual(m.state(), before, "branch, files and refs are as the move left them");
    assert.equal(m.view.lock.busy, null, "the lock is free again");
  });
}

test("AC-D4-BR-2 the remote target moved after the press: yes runs nothing", async () => {
  const m = await mount();
  await ask(m, remote("topic"));
  m.repo.git("update-ref", remote("topic"), m.repo.head());
  const before = m.state(), mark = m.mark();
  m.click(yes(m));
  assert.ok(await m.until(() => m.texts().includes(STALE)), m.texts().join(" | "));
  assert.deepEqual(m.writes(mark), []);
  assert.deepEqual(m.state(), before);
});

test("AC-D4-BR-2 a local branch of the remote's name appeared after the press: yes runs nothing (the track would collide)", async () => {
  const m = await mount();
  await ask(m, remote("topic"));
  m.repo.git("branch", "topic", "main");
  const before = m.state(), mark = m.mark();
  m.click(yes(m));
  assert.ok(await m.until(() => m.texts().includes(STALE)), m.texts().join(" | "));
  assert.deepEqual(m.writes(mark), []);
  assert.deepEqual(m.state(), before);
});

test("AC-D4-BR-2 the changed files moved with the same count (one file reverted, another edited): yes runs nothing", async () => {
  const m = await mount({ setup: (repo) => repo.put("a.txt", "one\nDIRTY\nthree\n") });
  await ask(m, full("feature"));
  await sleep(150);
  m.repo.put("a.txt", BASE);
  m.repo.put("b.txt", "one\ntwo\nELSEWHERE\n");
  assert.equal(m.repo.rows().length, 1, "still one changed file");
  const before = m.state(), mark = m.mark();
  m.click(yes(m));
  assert.ok(await m.until(() => m.texts().includes(STALE)), m.texts().join(" | "));
  assert.deepEqual(m.writes(mark), []);
  assert.deepEqual(m.state(), before);
});

// R134: the card compares with what was DRAWN at the press. The swap keeps the count: a.txt is reverted, c.txt appears (still one file).
const dirtyA = (repo) => repo.put("a.txt", "one\nDIRTY\nthree\n");
const swap = (repo) => { repo.put("a.txt", BASE); repo.put("c.txt", "new\n"); assert.equal(repo.rows().length, 1, "still one changed file"); };

test("AC-D4-BR-2 the files swap (same count) after the press and a poll lands: yes compares with the snapshot of the press, not the newest poll", async () => {
  const m = await mount({ setup: dirtyA });
  await ask(m, full("feature"));
  const card = m.view.gate.card;
  swap(m.repo);
  await m.view.refresh(m.cx);
  m.draw();
  assert.equal(m.view.read.snap.changed, 1, "the poll has seen the swapped repo");
  assert.equal(m.view.gate.card, card, "the card is still the one of the press");
  const before = m.state(), mark = m.mark();
  m.click(yes(m));
  assert.ok(await m.until(() => m.texts().includes(STALE)), m.texts().join(" | "));
  await sleep(150);
  assert.deepEqual(m.writes(mark), [], "no write");
  assert.deepEqual(m.state(), before);
  assert.equal(m.view.lock.busy, null);
});

test("AC-D4-BR-2 the files swap (same count) after the last draw and before the press: yes compares with what was drawn, so it is stale", async () => {
  const m = await mount({ setup: dirtyA });
  m.click(m.byId("git-branch"));
  m.draw();
  const row = m.byId(rowId(full("feature")));
  assert.ok(row?.onClick, "the row is drawn and can be pressed");
  swap(m.repo);
  m.click(row);
  m.draw();
  assert.equal(m.view.gate.card?.action, "switch", "the press opens the card");
  const before = m.state(), mark = m.mark();
  m.click(yes(m));
  assert.ok(await m.until(() => m.texts().includes(STALE)), m.texts().join(" | "));
  await sleep(150);
  assert.deepEqual(m.writes(mark), [], "no write");
  assert.deepEqual(m.state(), before);
  assert.equal(m.view.lock.busy, null);
});

test("AC-D4-BR-2 <root>/.git gone right after the re-check: the switch is refused in words, nothing runs, the lock is free", async () => {
  const m = await mount();
  await ask(m, full("feature"));
  const dir = m.repo.dir, mark = m.mark();
  // The first top-level question that comes after the status read of the re-check is the one of GitGate; git answers it truly, then
  // <root>/.git goes: only the check that <root>/.git exists can refuse.
  const gone = m.when((cmd, args) => base(cmd) === "git" && args.includes("--show-toplevel") && !args.includes("--absolute-git-dir")
    && m.log.slice(mark).some((e) => isStatus(e.cmd, e.args)), async (real) => {
    const answer = await real();
    renameSync(join(dir, ".git"), join(dir, ".git-gone"));
    return answer;
  }, { once: true });
  m.click(yes(m));
  assert.ok(await m.until(() => m.view.gate.result), "the switch has an outcome");
  const moved = existsSync(join(dir, ".git-gone"));
  if (moved) renameSync(join(dir, ".git-gone"), join(dir, ".git"));
  assert.equal(gone.hits.length, 1, "the root check of GitGate ran after the re-check");
  assert.equal(moved, true, "the fixture: .git was moved after the root check");
  assert.deepEqual(m.writes(mark), [], "no write");
  assert.equal(m.view.gate.result.kind, "not-run");
  // In words (the outcome itself: a poll that lands while .git is away may change what is drawn, never what was decided).
  const { title, lines } = m.view.gate.result;
  assert.match(title, /did not run/);
  assert.ok(lines.length >= 1 && lines.every((l) => typeof l === "string" && l.trim() !== ""), JSON.stringify(lines));
  assert.equal(m.repo.git("branch", "--show-current").trim(), "main");
  assert.equal(m.view.lock.busy, null);
});

// ---- git refuses ----

test("AC-D4-BR-2 a changed file that the switch would overwrite: git refuses, branch and file are as they were, git's words show", async () => {
  const m = await mount({ setup: (repo) => repo.put("b.txt", "one\ntwo\nLOCAL\n") });
  await ask(m, full("feature"));
  const before = m.state(), head = m.repo.head(), mark = m.mark();
  m.click(yes(m));
  assert.ok(await m.until(() => m.view.gate.result));
  assert.equal(m.writes(mark).length, 1, "the one switch that git refused");
  assert.deepEqual(m.state(), before, "branch, files, index and refs are as they were");
  assert.equal(m.repo.read("b.txt"), "one\ntwo\nLOCAL\n");
  assert.equal(m.repo.head(), head);
  const words = m.texts("git-result").join("\n");
  assert.match(words, /Switch failed/);
  assert.match(words, /would be overwritten/, "git's own words");
  assert.ok(await m.until(() => m.view.read.snap.branch === "main"));
});

test("AC-D4-BR-2 a remote branch whose switch git refuses: the branch it made is said, the files and the old branch are as they were", async () => {
  const m = await mount({ setup: (repo) => repo.put("b.txt", "one\ntwo\nLOCAL\n") });
  await ask(m, remote("topic"));
  const filesBefore = m.repo.snapshot(), mark = m.mark();
  m.click(yes(m));
  assert.ok(await m.until(() => m.view.gate.result));
  assert.equal(m.writes(mark).length, 2, "track, then the refused switch");
  assert.equal(m.repo.git("branch", "--show-current").trim(), "main");
  assert.deepEqual(m.repo.snapshot(), filesBefore);
  const words = m.texts("git-result").join("\n");
  assert.match(words, /would be overwritten/);
  assert.match(words, /Branch topic was created; you are still on main\./);
});

test("AC-D4-BR-2 git failing with 128 on the switch: a failed card with git's words, nothing changed, the lock free", async () => {
  const m = await mount();
  await ask(m, full("feature"));
  m.answer(isSwitch, { code: 128, stdout: "", stderr: "fatal: cannot lock ref 'HEAD': Unable to create '.git/HEAD.lock': File exists.\n" }, { once: true });
  const before = m.state();
  m.click(yes(m));
  assert.ok(await m.until(() => m.view.gate.result));
  assert.match(m.texts("git-result").join("\n"), /Switch failed[^]*fatal: cannot lock ref/);
  assert.deepEqual(m.state(), before);
  assert.equal(m.view.lock.busy, null);
});

test("AC-D4-BR-2 the track step failing (128): the switch never runs", async () => {
  const m = await mount();
  await ask(m, remote("topic"));
  m.answer(isTrack, { code: 128, stdout: "", stderr: "fatal: a branch named 'topic' already exists\n" }, { once: true });
  const mark = m.mark(), before = m.state();
  m.click(yes(m));
  assert.ok(await m.until(() => m.view.gate.result));
  assert.equal(m.writes(mark).length, 1, "only the track was asked");
  assert.ok(!m.writes(mark).some((w) => w.git.includes("switch")));
  assert.deepEqual(m.state(), before);
});

test("AC-D4-BR-2 a switch that never answers in time (the exec rejects) is said in words, not as a success", async () => {
  const m = await mount();
  await ask(m, full("feature"));
  m.reject(isSwitch, "timed out", { once: true });
  m.click(yes(m));
  assert.ok(await m.until(() => m.view.gate.result));
  assert.match(m.texts("git-result").join("\n"), /did not answer/i);
  assert.doesNotMatch(m.texts("git-result").join("\n"), /Switch done/);
  assert.equal(m.view.lock.busy, null);
});

// ---- git that answers late or never ----

test("AC-D4-BR-2 a re-check that answers late and sees a moved repo: nothing runs when it lands", async () => {
  const m = await mount();
  await ask(m, full("feature"));
  const slow = m.hold(isStatus, { once: true });
  const mark = m.mark();
  m.click(yes(m));
  await sleep(100);
  assert.ok(m.view.lock.busy, "the lock is held while git is slow");
  m.repo.put("a.txt", "one\nlate\nthree\n");
  m.repo.git("commit", "-q", "-am", "while git was slow");
  slow.release();
  assert.ok(await m.until(() => m.texts().includes(STALE)), m.texts().join(" | "));
  assert.deepEqual(m.writes(mark), []);
  assert.equal(m.view.lock.busy, null);
});

test("AC-D4-BR-2 a re-check that never answers: nothing is written, however many times yes is pressed", async () => {
  const m = await mount();
  await ask(m, full("feature"));
  m.never(isStatus, { once: true });
  const mark = m.mark(), before = m.state();
  const button = yes(m);
  for (let i = 0; i < 3; i++) { m.click(button); await sleep(40); m.draw(); }
  await sleep(200);
  assert.deepEqual(m.writes(mark), []);
  assert.deepEqual(m.state(), before);
});

test("AC-D4-BR-2 a re-check that fails with 128: the card says the repo changed and nothing runs", async () => {
  const m = await mount();
  await ask(m, full("feature"));
  m.answer(isStatus, { code: 128, stdout: "", stderr: "fatal: not a git repository\n" }, { once: true });
  const mark = m.mark(), before = m.state();
  m.click(yes(m));
  assert.ok(await m.until(() => m.texts().includes(STALE)), m.texts().join(" | "));
  assert.deepEqual(m.writes(mark), []);
  assert.deepEqual(m.state(), before);
});

test("AC-D4-BR-2 Cancel while the re-check is still running: nothing runs when it lands", async () => {
  const m = await mount();
  await ask(m, full("feature"));
  const slow = m.hold(isStatus, { once: true });
  const mark = m.mark();
  m.click(yes(m));
  await sleep(60);
  m.draw();
  const no = m.byId("git-confirm-no");
  assert.ok(no, "Cancel is still drawn while git is slow");
  m.click(no);
  m.draw();
  assert.equal(m.view.gate.card, null);
  slow.release();
  await sleep(250);
  assert.deepEqual(m.writes(mark), []);
  assert.equal(m.repo.git("branch", "--show-current").trim(), "main");
});

test("AC-D4-BR-2 a switch that is slow holds the lock: a second yes, another press and Fetch run nothing; its outcome lands once", async () => {
  const m = await mount();
  await ask(m, full("feature"));
  const slow = m.hold(isSwitch, { once: true });
  const mark = m.mark();
  const button = yes(m);
  m.click(button);
  assert.ok(await m.until(() => slow.hits.length === 1));
  m.click(button);
  m.draw();
  m.click(m.byId("git-pill-fetch"));
  m.draw();
  m.click(m.byId("git-branch"));
  m.draw();
  const row = m.byId(rowId(full("topic")));
  if (row?.onClick) m.click(row);
  await sleep(150);
  assert.equal(m.writes(mark).length, 1, "one write, still waiting");
  assert.equal(m.view.gate.card, null, "nothing opened a card");
  slow.release();
  assert.ok(await m.until(() => m.view.gate.result));
  assert.equal(m.writes(mark).length, 1);
  assert.equal(m.repo.git("branch", "--show-current").trim(), "feature");
});

// ---- the lock ----

test("AC-D4-BR-2 the lock held by Changes at the press: the rows say it and a press opens no card", async () => {
  const m = await mount();
  m.view.lock.running = { action: "stage", root: m.repo.dir, on: null };
  m.draw();
  m.click(m.byId("git-branch"));
  m.draw();
  const mark = m.mark();
  const row = m.byId(rowId(full("feature")));
  if (row) {
    assert.ok(!row.onClick, "a row cannot be pressed while git is busy");
    assert.ok(m.k.texts(m.byId("git-branches")).some((s) => /running/i.test(s)), "the reason is in words");
  }
  assert.equal(m.view.gate.card, null);
  assert.deepEqual(m.writes(mark), []);
});

test("AC-D4-BR-2 the lock taken by Changes after the card: yes writes nothing and the card stays; when it is free, yes runs once", async () => {
  const m = await mount();
  await ask(m, full("feature"));
  m.view.lock.running = { action: "stage", root: m.repo.dir, on: null };
  const mark = m.mark();
  m.click(yes(m));
  during(m.cx, (c) => m.view.confirm(c));
  await sleep(150);
  m.draw();
  assert.deepEqual(m.writes(mark), []);
  assert.equal(m.view.gate.card?.action, "switch", "the card stays for a later yes");
  assert.ok(m.byId("git-confirm"));
  m.view.lock.running = null;
  m.draw();
  m.click(yes(m));
  assert.ok(await m.until(() => m.view.gate.result));
  assert.equal(m.writes(mark).length, 1);
});

test("AC-D4-BR-2 a Changes re-check that holds the lock (checking) blocks the press the same way", async () => {
  const m = await mount();
  m.view.lock.checking = { action: "discard", root: m.repo.dir, on: null };
  m.draw();
  m.click(m.byId("git-branch"));
  m.draw();
  const row = m.byId(rowId(full("feature")));
  if (row?.onClick) m.click(row);
  assert.equal(m.view.gate.card, null);
  m.view.lock.checking = null;
});

// ---- two yeses, cancel, drop ----

test("AC-D4-BR-2 two quick yeses (same tick, a later one, a double click, and the module's own confirm) run one switch", async () => {
  const m = await mount();
  await ask(m, full("feature"));
  const mark = m.mark();
  const button = yes(m);
  during(m.cx, (c) => { button.onClick({ click_count: 1 }, c); button.onClick({ click_count: 1 }, c); m.view.confirm(c); });
  await sleep(40);
  m.click(button);
  assert.ok(await m.until(() => m.view.gate.result));
  m.click(button);
  during(m.cx, (c) => m.view.confirm(c));
  await sleep(250);
  assert.equal(m.writes(mark).length, 1, JSON.stringify(m.writes(mark).map((w) => w.git)));
});

test("AC-D4-BR-2 two quick yeses on a remote branch run its two steps once, not four", async () => {
  const m = await mount();
  await ask(m, remote("topic"));
  const mark = m.mark();
  const button = yes(m);
  during(m.cx, (c) => { button.onClick({ click_count: 1 }, c); button.onClick({ click_count: 1 }, c); });
  assert.ok(await m.until(() => m.view.gate.result));
  await sleep(150);
  assert.equal(m.writes(mark).length, 2);
});

test("AC-D4-BR-2 the second click of a double click on the yes never confirms", async () => {
  const m = await mount();
  await ask(m, full("feature"));
  const mark = m.mark();
  m.click(yes(m), { click_count: 2 });
  await sleep(200);
  assert.deepEqual(m.writes(mark), []);
  assert.equal(m.view.gate.card?.action, "switch");
});

test("AC-D4-BR-2 a double click on the row opens the card and the second click of it confirms nothing", async () => {
  const m = await mount();
  const mark = m.mark();
  await ask(m, full("feature"), { click_count: 2 });
  await sleep(150);
  assert.deepEqual(m.writes(mark), []);
});

test("AC-D4-BR-2 Cancel closes the card; a yes kept from before it runs nothing, now or later", async () => {
  const m = await mount();
  await ask(m, full("feature"));
  const kept = yes(m), mark = m.mark(), before = m.state();
  m.click(m.byId("git-confirm-no"));
  m.draw();
  assert.equal(m.view.gate.card, null);
  assert.ok(!m.byId("git-confirm"));
  m.click(kept);
  during(m.cx, (c) => m.view.confirm(c));
  await sleep(250);
  assert.deepEqual(m.writes(mark), []);
  assert.deepEqual(m.state(), before);
});

test("AC-D4-BR-2 another repo in focus drops the card when it is read, before any yes", async () => {
  const m = await mount();
  const other = makeRepo({ files: { "o.txt": "x\n" }, commit: true });
  other.git("branch", "feature");
  await ask(m, full("feature"));
  assert.ok(m.byId("git-confirm"));
  m.k.focus.current = { ...m.k.focus.current, cwd: other.dir };
  m.k.world.spaces = [{ id: "s1", active: true, folder: other.dir }];
  assert.ok(await m.until(() => m.view.read?.state === "ready" && m.view.read.root === other.dir));
  await sleep(100);
  m.draw();
  assert.equal(m.view.gate.card, null, "the card of the first repo is gone");
  assert.ok(!m.byId("git-confirm"), "and is not drawn over the other repo");
});

test("AC-D4-BR-2 another repo in focus: a yes kept from before runs nothing in either repo", async () => {
  const m = await mount();
  const other = makeRepo({ files: { "o.txt": "x\n" }, commit: true });
  other.git("branch", "feature");
  await ask(m, full("feature"));
  const kept = yes(m);
  const before = m.state(), otherBefore = [other.snapshot(), other.head(), other.git("branch", "--show-current")];
  m.k.focus.current = { ...m.k.focus.current, cwd: other.dir };
  m.k.world.spaces = [{ id: "s1", active: true, folder: other.dir }];
  const mark = m.mark();
  // The yes lands at once, before the new repo has been read: the gate checks the folder in focus now.
  m.click(kept);
  during(m.cx, (c) => m.view.confirm(c));
  assert.ok(await m.until(() => m.view.read?.state === "ready" && m.view.read.root === other.dir));
  m.click(kept);
  await sleep(250);
  m.draw();
  assert.deepEqual(m.writes(mark), [], "no write in any repo");
  assert.deepEqual(m.state(), before);
  assert.deepEqual([other.snapshot(), other.head(), other.git("branch", "--show-current")], otherBefore);
  assert.equal(m.view.gate.card, null, "the card did not follow the focus");
  assert.ok(!m.byId("git-confirm"));
});

test("AC-D4-BR-2 the folder in focus leaves git (not a repository): the card is gone and a kept yes writes nothing", async () => {
  const m = await mount();
  await ask(m, full("feature"));
  const kept = yes(m);
  const plain = scratchDir("sh-kit-plain-");
  m.k.focus.current = { ...m.k.focus.current, cwd: plain };
  m.k.world.spaces = [{ id: "s1", active: true, folder: plain }];
  assert.ok(await m.until(() => m.view.read?.state === "norepo"));
  const mark = m.mark(), before = m.state();
  assert.equal(m.view.gate.card, null);
  m.click(kept);
  during(m.cx, (c) => m.view.confirm(c));
  await sleep(200);
  assert.deepEqual(m.writes(mark), []);
  assert.deepEqual(m.state(), before);
});

// ---- the poll replaces the snapshot ----

test("AC-D4-BR-2 a poll that lands while the card is open leaves the card and its yes works once", async () => {
  const m = await mount();
  await ask(m, full("feature"));
  const card = m.view.gate.card;
  await m.view.refresh(m.cx);
  await m.view.refresh(m.cx);
  m.draw();
  assert.equal(m.view.gate.card, card, "the same card");
  assert.ok(m.byId("git-confirm"));
  const mark = m.mark();
  m.click(yes(m));
  assert.ok(await m.until(() => m.view.gate.result));
  assert.equal(m.writes(mark).length, 1);
});

test("AC-D4-BR-2 a poll that deletes the target while the list is open: its row goes and a press kept from before opens no card", async () => {
  const m = await mount();
  m.click(m.byId("git-branch"));
  m.draw();
  const kept = m.byId(rowId(full("feature")));
  assert.ok(kept?.onClick);
  m.repo.git("branch", "-q", "-D", "feature");
  await m.view.refresh(m.cx);
  m.draw();
  assert.ok(m.byId("git-branches"), "the list stays open through the poll");
  assert.ok(!m.byId(rowId(full("feature"))), "the row is gone");
  const mark = m.mark();
  m.click(kept);
  m.draw();
  assert.equal(m.view.gate.card, null);
  assert.deepEqual(m.writes(mark), []);
});

test("AC-D4-BR-2 a poll that moves the target while the list is open: a press kept from before opens no card", async () => {
  const m = await mount();
  m.click(m.byId("git-branch"));
  m.draw();
  const kept = m.byId(rowId(full("feature")));
  m.repo.git("update-ref", full("feature"), m.repo.head());
  await m.view.refresh(m.cx);
  m.draw();
  const mark = m.mark();
  m.click(kept);
  m.draw();
  assert.equal(m.view.gate.card, null, "the row as it was drawn named another commit");
  assert.deepEqual(m.writes(mark), []);
});

// ---- names that look like flags ----

test("AC-D4-BR-2 a branch or remote branch whose name looks like a flag cannot be picked and nothing reaches git", async () => {
  const m = await mount({ setup: (repo) => {
    const sha = repo.head();
    for (const name of ["-x", "--detach", "-c", "--orphan"]) repo.git("update-ref", full(name), sha);
    for (const name of ["-y", "--orphan", "--force"]) repo.git("update-ref", remote(name), sha);
  } });
  m.click(m.byId("git-branch"));
  m.draw();
  const mark = m.mark();
  for (const f of ["-x", "--detach", "-c", "--orphan"].map(full).concat(["-y", "--orphan", "--force"].map(remote))) {
    const row = m.byId(rowId(f));
    if (!row) continue;
    assert.ok(!row.onClick, `${f} has no press`);
    assert.ok(m.k.texts(row).some((s) => /terminal/i.test(s)), `${f} says why`);
  }
  assert.equal(m.view.gate.card, null);
  assert.deepEqual(m.writes(mark), []);
  assert.ok(m.byId(rowId(full("feature")))?.onClick, "a normal branch next to them still works");
});

test("AC-D4-BR-2 a branch name with quotes, shell words and unicode reaches git as one argument", async () => {
  const names = ["a\"b'c", "$(id)", "x;touch;pwned", "é-日本", "`z`", "with%s"];
  const m = await mount({ setup: (repo) => { for (const n of names) repo.git("update-ref", full(n), repo.git("rev-parse", "feature").trim()); } });
  m.click(m.byId("git-branch"));
  m.draw();
  for (const n of names) {
    await ask(m, full(n));
    assert.equal(m.view.gate.card?.target.full, full(n));
    const mark = m.mark();
    m.click(yes(m));
    assert.ok(await m.until(() => m.view.gate.result), n);
    assert.deepEqual(m.writes(mark).map((w) => w.git), [await goal(m, n)], n);
    assert.equal(m.repo.git("branch", "--show-current").trim(), n);
    assert.equal(m.repo.exists("pwned"), false);
    m.view.gate.dismiss();
    m.repo.git("checkout", "-q", "main");
    await m.view.refresh(m.cx);
    m.draw();
  }
});
