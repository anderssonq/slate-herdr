// AC-MOD-6 [critical: data] for the Git writes: every git write of the Git module (Fetch, Pull, Push, Branch, Stash) runs in
// the repo of the focused space, and right before the write the top level git returns equals the asked root and <root>/.git
// exists; else it refuses in words and nothing runs. Reason: a write in the wrong repo or worktree (Herdsidian pitfalls 2026-12-03).
// Contract fixed here for the code author (mods/sh-git/git-gate.js):
//   export class GitGate: the surface of lib/git-run.js ActionGate (press, run, confirm, cancel, drop, dismiss, card, result,
//   running, confirming, lock), over `new GitGate(io, lock)`; with no lock it takes lib/lock-shared.js sharedLock().
//   Before the one write of every action (Fetch too: it has no confirm) the gate asks `-C <card.root> rev-parse --show-toplevel`
//   and checks that <card.root>/.git exists (a folder, or the file of a linked worktree). A refusal runs nothing, frees the
//   lock, and gives an outcome { kind: "not-run" (or lib's "stale"), title, lines } with at least one non-empty line in words.
// Real scratch repos with a real bare remote (tests/support/repo-kit.js). Run by hand once: real-git fixtures can pass for the wrong reason.
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeRepo, claimRoot, cleanTemps } from "./support/repo-kit.js";

after(cleanTemps);

let gateApi, readSnapshot, WriteLock;
const loaded = Promise.all([import("../mods/sh-git/git-gate.js"), import("../lib/git-run.js"), import("../lib/git-lock.js")]).then(
  ([gate, run, lock]) => { gateApi = gate; ({ readSnapshot } = run); ({ WriteLock } = lock); return null; }, (error) => error);
const test = (name, fn) => nodeTest(name, async (t) => { const error = await loaded; if (error) throw error; return fn(t); });

const KINDS = ["fetch", "pull", "push", "branch", "stash"];
const INPUT = { branch: "topic/x", stash: "saved" };
const BASE = "one\ntwo\nthree\n";
const REFUSED = ["not-run", "stale"];

const base = (cmd) => String(cmd).split("/").pop();
function subOf(args) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "-C" || args[i] === "-c") { i++; continue; }
    if (args[i].startsWith("-")) continue;
    return args[i];
  }
  return null;
}
// The git argv of a call, also behind `env VAR=1 git ...` (the network commands).
const gitArgs = (cmd, args) => (base(cmd) === "git" ? args : base(cmd) === "env" && args.includes("git") ? args.slice(args.indexOf("git") + 1) : null);
const WRITE_SUBS = new Set(["fetch", "pull", "push", "switch", "checkout", "merge", "rebase", "reset", "commit", "add", "restore", "rm", "clean",
  "tag", "cherry-pick", "revert", "apply", "am", "update-index", "gc", "prune"]);
const isWrite = (args) => {
  const sub = subOf(args);
  return WRITE_SUBS.has(sub) || (sub === "stash" && args[args.indexOf("stash") + 1] !== "list") || (sub === "branch" && args.includes("--track"));
};
const writesOf = (repo) => repo.calls.map(([cmd, args]) => gitArgs(cmd, args)).filter((a) => a && isWrite(a));
const rootOf = (args) => args[args.indexOf("-C") + 1];

// A repo with a real bare remote and a.txt edited (1 changed file). kind "pull": origin/main is 1 commit ahead (fetched) and the
// branch is not ahead, so a fast-forward pull has work; "fetch": origin has a commit that is not fetched yet; every other kind:
// the branch is 1 commit ahead of origin/main, so Push has work.
function fixture(kind) {
  const repo = makeRepo({ files: { "a.txt": BASE, "b.txt": BASE }, commit: true });
  const bare = join(repo.base, "remote.git");
  repo.git("init", "-q", "--bare", "-b", "main", bare);
  repo.git("remote", "add", "origin", bare);
  repo.git("push", "-q", "-u", "origin", "main");
  if (kind === "pull" || kind === "fetch") {
    const other = join(repo.base, "other");
    repo.git("clone", "-q", bare, other);
    writeFileSync(join(other, "c.txt"), "from the remote\n");
    execFileSync("git", ["-C", other, "add", "-A"]);
    execFileSync("git", ["-C", other, "commit", "-q", "-m", "remote work"]);
    execFileSync("git", ["-C", other, "push", "-q", "origin", "main"]);
  }
  if (kind === "pull") repo.git("fetch", "-q");
  if (kind !== "pull") {
    repo.put("b.txt", "one\ntwo\nlocal\n");
    repo.git("commit", "-q", "-am", "local work");
  }
  repo.put("a.txt", "one\nDIRTY\nthree\n");
  return { ...repo, bare };
}
const snapOf = (io, cwd) => readSnapshot(io, { cwd, on: null });
// Everything a write can change: files, index, HEAD, stashes, every ref, and the refs of the remote.
const state = (repo) => [repo.snapshot(), repo.head(), repo.git("stash", "list"), repo.git("for-each-ref"), repo.git("ls-remote", "origin")];

// Presses `kind`, runs `between()` once the write is armed (a card is open, or a Fetch is about to run), then completes it.
async function drive(kind, repo, io, { snap, where = { cwd: repo.dir, on: null }, between = () => {}, lock = new WriteLock() } = {}) {
  const gate = new gateApi.GitGate(io, lock);
  const pressed = gate.press(kind, snap ?? await snapOf(repo.io, repo.dir));
  const mark = repo.calls.length;
  between();
  let out = null;
  if (pressed === "run") out = await gate.run();
  else if (pressed === "card") out = await gate.confirm(where, INPUT[kind] ?? "");
  return { pressed, out, outcome: out ?? gate.result, mark, gate, lock };
}

// The refusal in words: not-run, at least one non-empty line, nothing ran, the lock is free.
function assertRefused(repo, res, before, what) {
  const o = res.outcome;
  assert.ok(o && typeof o === "object", `${what}: an outcome says why: ${JSON.stringify(o)}`);
  assert.ok(REFUSED.includes(o.kind), `${what}: kind ${o.kind}`);
  assert.ok(Array.isArray(o.lines) && o.lines.length >= 1 && o.lines.every((l) => typeof l === "string" && l.trim() !== ""), `${what}: words`);
  assert.equal(typeof o.title, "string");
  assert.doesNotMatch(o.title, /undefined/);
  assert.deepEqual(writesOf(repo), [], `${what}: no git write`);
  assert.deepEqual(state(repo), before, `${what}: same work tree, index, HEAD, stashes and branches`);
  assert.equal(res.gate.card, null, `${what}: no card left`);
  assert.equal(res.lock.running, null, `${what}: lock free`);
  assert.equal(res.lock.checking, null, `${what}: lock free`);
}

// ---- The write runs in the focused repo, and only there ----

for (const kind of KINDS) {
  test(`AC-MOD-6 ${kind}: the write runs in the asked repo with -C <root>; another repo with the same files is untouched`, async () => {
    const repo = fixture(kind), wrong = fixture(kind);
    const wrongBefore = state(wrong);
    const before = state(repo);
    const res = await drive(kind, repo, repo.io);
    assert.equal(res.out?.kind, "done", JSON.stringify(res.outcome));
    assert.notDeepEqual(state(repo), before, "the asked repo changed");
    assert.deepEqual(state(wrong), wrongBefore, "the other repo has the same state");
    assert.deepEqual(writesOf(wrong), []);
    const writes = writesOf(repo);
    assert.ok(writes.length >= 1, "a git write ran");
    for (const args of writes) {
      assert.equal(rootOf(args), repo.dir, `a write names the asked root: ${args.join(" ")}`);
      assert.equal(args.some((a) => a.includes(wrong.dir)), false, "no write names another repo");
    }
  });

  test(`AC-MOD-6 ${kind}: right before the write, git is asked for the top level of the asked root`, async () => {
    const repo = fixture(kind);
    const res = await drive(kind, repo, repo.io);
    assert.equal(res.out?.kind, "done", JSON.stringify(res.outcome));
    const all = repo.calls.map(([cmd, args]) => gitArgs(cmd, args));
    const first = all.findIndex((a, i) => i >= res.mark && a && isWrite(a));
    assert.ok(first > res.mark, `a write follows the press (index ${first}, mark ${res.mark})`);
    const asks = all.slice(res.mark, first).filter((a) => a && a.includes("rev-parse") && a.includes("--show-toplevel"));
    assert.ok(asks.length >= 1, "a rev-parse --show-toplevel runs between the press and the write");
    assert.equal(rootOf(asks.at(-1)), repo.dir);
  });

  // The asked root is a folder inside the repo with no .git of its own: git's top level is the parent repo.
  test(`AC-MOD-6 ${kind}: a nested folder with no .git as root is refused in words; the repo around it is not written`, async () => {
    const repo = fixture(kind);
    const nested = repo.nested("sub");
    const before = state(repo);
    const snap = { ...(await snapOf(repo.io, repo.dir)), root: nested };
    const res = await drive(kind, repo, repo.io, { snap, where: { cwd: nested, on: null } });
    assertRefused(repo, res, before, `${kind} nested`);
  });

  // git is made to say the nested folder is a top level (a stale or wrong answer): only the <root>/.git check can refuse.
  test(`AC-MOD-6 ${kind}: a nested folder that git claims as top level but has no .git is refused in words, whatever git answers`, async () => {
    const repo = fixture(kind);
    const nested = repo.nested("sub");
    const lying = claimRoot(repo.io, nested);
    const before = state(repo);
    const snap = await snapOf(lying, nested);
    assert.equal(snap.root, nested, "the fixture: git claims the folder");
    const res = await drive(kind, repo, lying, { snap, where: { cwd: nested, on: null } });
    assertRefused(repo, res, before, `${kind} claimed`);
  });

  // git still names the root, but <root>/.git is gone right before the write.
  test(`AC-MOD-6 ${kind}: <root>/.git missing right before the write is refused in words, whatever git answers`, async () => {
    const repo = fixture(kind);
    const io = claimRoot(repo.io, repo.dir);
    const snap = await snapOf(io, repo.dir);
    const before = state(repo);
    const res = await drive(kind, repo, io, { snap, between: () => renameSync(join(repo.dir, ".git"), join(repo.dir, ".git-gone")) });
    const o = res.outcome;
    assert.ok(o && typeof o === "object" && REFUSED.includes(o.kind), `refused: ${JSON.stringify(o)}`);
    assert.ok(o.lines.length >= 1 && o.lines.every((l) => typeof l === "string" && l.trim() !== ""));
    assert.deepEqual(writesOf(repo), [], "no git write ran");
    assert.equal(res.gate.card, null);
    assert.equal(res.lock.running, null);
    renameSync(join(repo.dir, ".git-gone"), join(repo.dir, ".git"));
    assert.deepEqual(state(repo), before, "the work tree, the index and the refs are the same");
  });
}

// ---- The focus moves to another repo while a card is open ----

for (const kind of ["pull", "push", "branch", "stash"]) {
  test(`AC-MOD-6 ${kind}: a card made in one repo is refused when the confirm sees another repo as focused; neither repo is written`, async () => {
    const repo = fixture(kind), moved = fixture(kind);
    const before = state(repo), movedBefore = state(moved);
    const res = await drive(kind, repo, repo.io, { where: { cwd: moved.dir, on: null } });
    assertRefused(repo, res, before, `${kind} moved`);
    assert.deepEqual(state(moved), movedBefore, "the focused repo is untouched");
    assert.deepEqual(writesOf(moved), []);
  });
}

// ---- A refusal frees the lock; a linked worktree is a repo of its own ----

test("AC-MOD-6 a refusal does not hold the lock: the same gate fetches afterwards in the right repo", async () => {
  const repo = fixture("fetch");
  const nested = repo.nested("sub");
  const lock = new WriteLock();
  const gate = new gateApi.GitGate(repo.io, lock);
  const snap = await snapOf(repo.io, repo.dir);
  assert.equal(gate.press("fetch", { ...snap, root: nested }), "run");
  assert.ok(REFUSED.includes((await gate.run())?.kind));
  assert.equal(lock.busy, null);
  assert.deepEqual(writesOf(repo), []);
  assert.equal(gate.press("fetch", snap), "run");
  assert.equal((await gate.run())?.kind, "done");
  assert.deepEqual(writesOf(repo).map(rootOf), [repo.dir]);
});

test("AC-MOD-6 a linked worktree is a repo of its own: its write lands in the worktree (its .git is a file) and not in the main repo", async () => {
  const repo = fixture("stash");
  const wt = join(repo.base, "wt");
  repo.git("worktree", "add", "-q", "-b", "side", wt);
  writeFileSync(join(wt, "a.txt"), "worktree edit\n");
  const mainBefore = repo.snapshot();
  for (const kind of ["stash", "branch"]) {
    const snap = await snapOf(repo.io, wt);
    assert.equal(snap.root, wt);
    writeFileSync(join(wt, "a.txt"), "worktree edit\n");
    const gate = new gateApi.GitGate(repo.io, new WriteLock());
    assert.equal(gate.press(kind, snap), "card");
    const out = await gate.confirm({ cwd: wt, on: null }, INPUT[kind]);
    assert.equal(out?.kind, "done", `${kind}: ${JSON.stringify(out)}`);
  }
  assert.ok(writesOf(repo).length >= 2);
  for (const args of writesOf(repo)) assert.equal(rootOf(args), wt, args.join(" "));
  assert.deepEqual(repo.snapshot(), mainBefore, "the main work tree and index are the same");
});
