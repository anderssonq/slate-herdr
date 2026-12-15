// AC-GIT-6 [critical: data]: only one git write runs at a time across Changes and Git, on one lock (lib/lock-shared.js
// sharedLock()); a confirm re-checks the repo and says "The repo changed since you asked. Check again." when it changed.
// Every order of press, confirm, run and drop is tested, on a real scratch repo with a real bare remote.
// Contract fixed here for the code author:
//   mods/sh-git/git-gate.js     `new GitGate(io, lock)` as in critical-git-root.test.js; with no lock: lib sharedLock().
//   mods/sh-changes/commit-gate.js (B3, read only here)  `new WriteGate(io, lock)`: press("stage", row, ctx) -> "run" | null; run().
//   While a gate holds the lock (lock.running during the write, lock.checking during the re-check), every other press on the same
//   lock answers null (no card, no pending run), and every run() or confirm() of another gate answers null with no exec.
//   The lock is free (busy === null) after every outcome: done, failed, no-answer, stale, a refusal, a dropped card.
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeRepo, cleanTemps } from "./support/repo-kit.js";

after(cleanTemps);

let gateApi, readSnapshot, WriteLock, sharedLock;
const loaded = Promise.all([import("../mods/sh-git/git-gate.js"), import("../lib/git-run.js"), import("../lib/git-lock.js"), import("../lib/lock-shared.js")]).then(
  ([gate, run, lock, shared]) => { gateApi = gate; ({ readSnapshot } = run); ({ WriteLock } = lock); ({ sharedLock } = shared); return null; }, (error) => error);
const test = (name, a, b) => nodeTest(name, b ? a : {}, async (t) => { const error = await loaded; if (error) throw error; return (b ?? a)(t); });
// The Changes gate is B3's: loaded only by the tests that need it, so a Git-only test does not depend on it.
const changesGate = () => import("../mods/sh-changes/commit-gate.js").catch((e) => { throw new Error(`cannot load mods/sh-changes/commit-gate.js: ${e.message}`); });

const STALE = "The repo changed since you asked. Check again.";
const GIT_KINDS = ["fetch", "pull", "push", "branch", "stash"];
const ALL_KINDS = [...GIT_KINDS, "stage"];
const CARD_KINDS = ["pull", "push", "branch", "stash"];
const INPUT = { branch: "topic/x", stash: "saved" };
const BASE = "one\ntwo\nthree\n";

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
const WRITE_SUBS = new Set(["fetch", "pull", "push", "switch", "checkout", "merge", "rebase", "reset", "commit", "add", "restore", "rm", "clean",
  "tag", "cherry-pick", "revert", "apply", "am", "update-index", "gc", "prune"]);
const isWrite = (args) => {
  const sub = subOf(args);
  return WRITE_SUBS.has(sub) || (sub === "stash" && args[args.indexOf("stash") + 1] !== "list") || (sub === "branch" && args.includes("--track"));
};
const writesOf = (repo) => repo.calls.map(([cmd, args]) => gitArgs(cmd, args)).filter((a) => a && isWrite(a));
const g = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

// On main, 1 commit ahead of origin/main, a.txt and c.txt edited/new (so Stash, Push, Pull, Branch, Fetch and Stage all have work).
function fixture() {
  const repo = makeRepo({ files: { "a.txt": BASE, "b.txt": BASE }, commit: true });
  const bare = join(repo.base, "remote.git");
  repo.git("init", "-q", "--bare", "-b", "main", bare);
  repo.git("remote", "add", "origin", bare);
  repo.git("push", "-q", "-u", "origin", "main");
  repo.put("b.txt", "one\ntwo\nlocal\n");
  repo.git("commit", "-q", "-am", "local work");
  repo.put("a.txt", "one\nDIRTY\nthree\n");
  return { ...repo, bare };
}
const here = (repo) => ({ cwd: repo.dir, on: null });
const snapOf = (repo, io = repo.io) => readSnapshot(io, here(repo));
const state = (repo) => [repo.snapshot(), repo.head(), repo.git("stash", "list"), repo.git("for-each-ref"), repo.git("ls-remote", "origin")];

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

// An io over the repo's that counts the writes in flight (`most`), records each write started, and can hold the next write,
// or the next re-check read, until the test lets it go; or make the next write reject.
function track(repo) {
  const t = { inflight: 0, most: 0, started: [], hold: null, readHold: null, rejectNext: false };
  t.io = { ...repo.io, exec: async (cmd, args, opts) => {
    const a = gitArgs(cmd, args);
    if (a && a.includes("rev-parse") && a.includes("--show-toplevel") && t.readHold) {
      const h = t.readHold;
      t.readHold = null;
      h.reached.resolve();
      await h.release.promise;
    }
    // Every top-level read in turn (the re-check's and the root check's before the write): parked until the test steps it on.
    if (a && a.includes("rev-parse") && a.includes("--show-toplevel") && t.step && t.started.length === 0) {
      const h = deferred();
      t.step.queue.push(h);
      t.step.wake?.();
      await h.promise;
    }
    if (!a || !isWrite(a)) return repo.io.exec(cmd, args, opts);
    t.inflight++;
    t.most = Math.max(t.most, t.inflight);
    t.started.push(a);
    try {
      if (t.hold) {
        const h = t.hold;
        t.hold = null;
        h.reached.resolve();
        await h.release.promise;
      }
      if (t.rejectNext) { t.rejectNext = false; throw new Error("exec died"); }
      return await repo.io.exec(cmd, args, opts);
    } finally {
      t.inflight--;
    }
  } };
  const holder = (field) => () => {
    const h = { reached: deferred(), release: deferred() };
    t[field] = h;
    return { reached: h.reached.promise, release: h.release.resolve };
  };
  t.holdWrite = holder("hold");
  t.holdRead = holder("readHold");
  // Parks each `rev-parse --show-toplevel` until stepThrough lets it go.
  t.step = null;
  t.stepReads = () => { t.step = { queue: [], wake: null }; };
  return t;
}

// Runs `onHold(n)` at every parked top-level read until `done` settles; the write is never reached while a read is parked.
async function stepThrough(t, done, onHold) {
  let finished = false, held = 0;
  const wake = () => t.step.wake?.();
  done.then(() => { finished = true; wake(); }, () => { finished = true; wake(); });
  for (;;) {
    if (t.step.queue.length) {
      const h = t.step.queue.shift();
      // Only reads before the write matter: after it a gate may read again (it parks no more).
      if (t.started.length === 0) await onHold(++held);
      h.resolve();
      continue;
    }
    if (finished) break;
    await new Promise((r) => { t.step.wake = r; });
  }
  t.step = null;
  return held;
}

// ---- Changes side (B3's WriteGate), by hand like critical-changes-root.test.js ----
const rowOf = (repo, path) => {
  const r = repo.rows().find((x) => x.path === path);
  const staged = r.xy[0] !== " " && r.xy[0] !== "?";
  return { ...r, section: staged ? "staged" : "not-staged", mark: "M", add: 1, del: 1, conflict: false };
};
const ctxOf = (repo) => Object.freeze({
  root: repo.dir, on: null, head: repo.head(), op: null, note: null,
  latest: (path) => repo.rows().find((r) => r.path === path)?.xy ?? null,
  staged: repo.rows().filter((r) => r.xy[0] !== " " && r.xy[0] !== "?").map((r) => rowOf(repo, r.path)),
  notStaged: repo.rows().filter((r) => r.xy[1] !== " ").map((r) => rowOf(repo, r.path)),
});

// A gate of `kind` over (io, lock): { press(), complete(), refused(), cancel() }.
async function gateFor(kind, repo, io, lock) {
  if (kind === "stage") {
    const { WriteGate } = await changesGate();
    const gate = new WriteGate(io, lock);
    const press = () => gate.press("stage", rowOf(repo, "a.txt"), ctxOf(repo));
    return { gate, press, complete: async () => ((press() === "run") ? gate.run() : null), pressOnly: press, cancel: () => {} };
  }
  const gate = new gateApi.GitGate(io, lock);
  const snap = await snapOf(repo);
  const press = () => gate.press(kind, snap);
  const complete = async () => {
    const pressed = press();
    if (pressed === "run") return gate.run();
    if (pressed === "card") return gate.confirm(here(repo), INPUT[kind] ?? "");
    return null;
  };
  return { gate, press, complete, pressOnly: press, cancel: () => gate.cancel() };
}

// Starts a write of `kind` and returns once git is running it (held): { done, release, gate }.
async function startHeld(kind, repo, t, lock) {
  const a = await gateFor(kind, repo, t.io, lock);
  const hold = t.holdWrite();
  const done = a.complete();
  await hold.reached;
  return { ...a, done, release: hold.release };
}

function assertFree(lock, what) {
  assert.equal(lock.running, null, `${what}: nothing runs`);
  assert.equal(lock.checking, null, `${what}: nothing re-checks`);
  assert.equal(lock.busy, null, `${what}: lock free`);
}

// ---- One lock for Changes and Git ----

test("AC-GIT-6 sharedLock() is one WriteLock for every caller, kept on globalThis under Symbol.for('slate-herdr.git-lock')", () => {
  const a = sharedLock();
  assert.equal(sharedLock(), a);
  assert.equal(globalThis[Symbol.for("slate-herdr.git-lock")], a);
  assert.equal(typeof a, "object");
  assert.ok("running" in a && "checking" in a, "a lock has running and checking");
  assert.deepEqual([a.running, a.checking, a.busy], [null, null, null]);
});

test("AC-GIT-6 a GitGate with no lock handed in uses sharedLock(); one with a lock uses that lock", async () => {
  const repo = fixture();
  assert.equal(new gateApi.GitGate(repo.io).lock, sharedLock());
  const own = new WriteLock();
  assert.equal(new gateApi.GitGate(repo.io, own).lock, own);
});

test("AC-GIT-6 a Changes write and a Git write on sharedLock() block each other", async () => {
  const repo = fixture(), t = track(repo), lock = sharedLock();
  try {
    const git = await startHeld("stash", repo, t, lock);
    assert.equal(lock.running?.action, "stash");
    assert.equal(lock.running?.root, repo.dir);
    const { WriteGate } = await changesGate();
    const changes = new WriteGate(t.io, sharedLock());
    assert.equal(changes.press("stage", rowOf(repo, "a.txt"), ctxOf(repo)), null, "Changes cannot start while Git writes");
    git.release();
    assert.equal((await git.done)?.kind, "done");
    assertFree(lock, "after the stash");
    assert.equal(t.most, 1);
  } finally {
    lock.running = null;
    lock.checking = null;
  }
});

// ---- Two writes at once: every pair, the first one held while it writes ----

for (const first of ALL_KINDS) {
  for (const second of ALL_KINDS) {
    test(`AC-GIT-6 while ${first} writes, a press of ${second} is refused: no card, no run, one write in flight`, async () => {
      const repo = fixture(), t = track(repo), lock = new WriteLock();
      const control = await gateFor(second, repo, repo.io, new WriteLock());
      assert.notEqual(control.pressOnly(), null, `the fixture: ${second} can be pressed on a free lock`);
      control.cancel();
      const a = await startHeld(first, repo, t, lock);
      assert.ok(lock.running, "the lock is held while git writes");
      if (first !== "stage") assert.equal(lock.running.action, first);
      const b = await gateFor(second, repo, t.io, lock);
      assert.equal(b.pressOnly(), null, "the press is refused");
      if (second !== "stage") {
        assert.equal(b.gate.card, null);
        assert.equal(await b.gate.run(), null);
        assert.equal(await b.gate.confirm(here(repo), INPUT[second] ?? ""), null);
      }
      assert.equal(t.started.length, 1, `only the first write started: ${t.started.map((x) => x.join(" ")).join(" | ")}`);
      assert.equal(t.inflight, 1);
      a.release();
      const out = await a.done;
      assert.equal(out?.kind, "done", JSON.stringify(out));
      assert.equal(t.most, 1, "never two writes at once");
      assert.equal(t.started.length, 1);
      assertFree(lock, `after ${first}`);
    });
  }
}

// ---- The re-check window ----

for (const first of CARD_KINDS) {
  test(`AC-GIT-6 while the confirm of ${first} re-checks, every other press, run and confirm is refused; then it writes once`, async () => {
    const repo = fixture(), t = track(repo), lock = new WriteLock();
    const a = await gateFor(first, repo, t.io, lock);
    assert.equal(a.pressOnly(), "card");
    const hold = t.holdRead();
    const done = a.gate.confirm(here(repo), INPUT[first]);
    await hold.reached;
    assert.ok(lock.checking, "the re-check holds the lock");
    assert.equal(lock.checking.action, first);
    assert.deepEqual(t.started, [], "no write yet");
    for (const kind of GIT_KINDS) {
      const b = await gateFor(kind, repo, t.io, lock);
      assert.equal(b.pressOnly(), null, `${kind}: press refused during the re-check`);
      assert.equal(b.gate.card, null);
      assert.equal(await b.gate.run(), null);
    }
    assert.equal(await a.gate.confirm(here(repo), INPUT[first]), null, "a second yes while it re-checks does nothing");
    const { WriteGate } = await changesGate();
    assert.equal(new WriteGate(t.io, lock).press("stage", rowOf(repo, "a.txt"), ctxOf(repo)), null, "Changes is refused too");
    hold.release();
    assert.equal((await done)?.kind, "done");
    assert.equal(t.started.length, 1);
    assert.equal(t.most, 1);
    assertFree(lock, first);
  });
}

// ---- Every order of press, confirm, run and drop, on two Git gates over one lock ----

test("AC-GIT-6 order press1 press2 confirm1 confirm2: the second card finds the repo changed and says so; one write", async () => {
  const repo = fixture(), t = track(repo), lock = new WriteLock();
  const one = await gateFor("stash", repo, t.io, lock), two = await gateFor("stash", repo, t.io, lock);
  assert.equal(one.pressOnly(), "card");
  assert.equal(two.pressOnly(), "card", "a card needs no lock");
  assert.equal((await one.gate.confirm(here(repo), "one"))?.kind, "done");
  const out = await two.gate.confirm(here(repo), "two");
  assert.equal(out?.kind, "stale");
  assert.deepEqual(out.lines, [STALE]);
  assert.equal(t.started.length, 1);
  assert.equal(repo.git("stash", "list").trim().split("\n").length, 1);
  assertFree(lock, "end");
});

test("AC-GIT-6 order press1 press2 confirm2 confirm1: the first card finds the repo changed and says so; one write", async () => {
  const repo = fixture(), t = track(repo), lock = new WriteLock();
  const one = await gateFor("stash", repo, t.io, lock), two = await gateFor("stash", repo, t.io, lock);
  assert.equal(one.pressOnly(), "card");
  assert.equal(two.pressOnly(), "card");
  assert.equal((await two.gate.confirm(here(repo), "two"))?.kind, "done");
  const out = await one.gate.confirm(here(repo), "one");
  assert.equal(out?.kind, "stale");
  assert.deepEqual(out.lines, [STALE]);
  assert.equal(t.started.length, 1);
  assertFree(lock, "end");
});

test("AC-GIT-6 order press1 press2 confirm1 confirm2 with two actions that do not clash: both run, one after the other", async () => {
  const repo = fixture(), t = track(repo), lock = new WriteLock();
  const one = await gateFor("pull", repo, t.io, lock), two = await gateFor("stash", repo, t.io, lock);
  assert.equal(one.pressOnly(), "card");
  assert.equal(two.pressOnly(), "card");
  const first = one.gate.confirm(here(repo), "");
  const second = two.gate.confirm(here(repo), "saved");
  assert.equal(await second, null, "the second yes came while the first re-checked: refused, its card stays");
  assert.equal(two.gate.card?.action, "stash");
  assert.equal((await first)?.kind, "done");
  assert.equal((await two.gate.confirm(here(repo), "saved"))?.kind, "done", "after the first one, the second yes works");
  assert.deepEqual(t.started.map((a) => subOf(a)), ["pull", "stash"]);
  assert.equal(t.most, 1);
  assertFree(lock, "end");
});

test("AC-GIT-6 order press1 confirm1 (writing) press2 run2 confirm2: all refused; after the write the second gate works again", async () => {
  const repo = fixture(), t = track(repo), lock = new WriteLock();
  const a = await startHeld("push", repo, t, lock);
  const two = await gateFor("fetch", repo, t.io, lock);
  assert.equal(two.pressOnly(), null);
  assert.equal(await two.gate.run(), null);
  a.release();
  assert.equal((await a.done)?.kind, "done");
  const later = new gateApi.GitGate(t.io, lock);
  assert.equal(later.press("fetch", await snapOf(repo)), "run");
  assert.equal((await later.run())?.kind, "done");
  assert.deepEqual(t.started.map((x) => subOf(x)), ["push", "fetch"]);
  assert.equal(t.most, 1);
});

test("AC-GIT-6 order press1 drop1 confirm1: the dropped card cannot run; the lock was never held", async () => {
  const repo = fixture(), t = track(repo), lock = new WriteLock();
  const a = await gateFor("stash", repo, t.io, lock);
  assert.equal(a.pressOnly(), "card");
  a.gate.drop(repo.dir, null);
  assert.equal(a.gate.card, null);
  assertFree(lock, "after the drop");
  assert.equal(await a.gate.confirm(here(repo), "x"), null);
  assert.deepEqual(t.started, []);
  const b = await gateFor("stash", repo, t.io, lock);
  assert.equal((await b.complete())?.kind, "done", "another gate writes at once");
});

test("AC-GIT-6 order press1 confirm1 (writing) drop1: the drop does not stop the write or free the lock; the write finishes, then the lock is free", async () => {
  const repo = fixture(), t = track(repo), lock = new WriteLock();
  const a = await startHeld("stash", repo, t, lock);
  a.gate.drop(repo.dir, null);
  a.gate.drop();
  assert.ok(lock.running, "still held");
  const b = await gateFor("pull", repo, t.io, lock);
  assert.equal(b.pressOnly(), null, "another press is still refused");
  assert.equal(t.inflight, 1);
  a.release();
  assert.equal((await a.done)?.kind, "done");
  assertFree(lock, "end");
  assert.equal(t.most, 1);
  assert.equal(t.started.length, 1);
});

test("AC-GIT-6 order press1 confirm1 (re-checking) drop1: the write never runs and the lock is freed", async () => {
  const repo = fixture(), t = track(repo), lock = new WriteLock();
  const a = await gateFor("stash", repo, t.io, lock);
  assert.equal(a.pressOnly(), "card");
  const hold = t.holdRead();
  const done = a.gate.confirm(here(repo), "x");
  await hold.reached;
  a.gate.drop(repo.dir, null);
  hold.release();
  assert.equal(await done, null);
  assert.deepEqual(t.started, [], "no write after a drop during the re-check");
  assertFree(lock, "end");
  assert.equal(a.gate.card, null);
  assert.deepEqual(writesOf(repo), []);
});

test("AC-GIT-6 order press1 confirm1 (re-checking) cancel1: the write never runs and the lock is freed", async () => {
  const repo = fixture(), t = track(repo), lock = new WriteLock();
  const a = await gateFor("branch", repo, t.io, lock);
  assert.equal(a.pressOnly(), "card");
  const hold = t.holdRead();
  const done = a.gate.confirm(here(repo), "topic/y");
  await hold.reached;
  a.gate.cancel();
  hold.release();
  assert.equal(await done, null);
  assert.deepEqual(t.started, []);
  assertFree(lock, "end");
});

test("AC-GIT-6 order press1 (Fetch) press2 (card) run1: the card replaced the Fetch, run1 does nothing", async () => {
  const repo = fixture(), t = track(repo), lock = new WriteLock();
  const gate = new gateApi.GitGate(t.io, lock);
  const snap = await snapOf(repo);
  assert.equal(gate.press("fetch", snap), "run");
  assert.equal(gate.press("stash", snap), "card");
  assert.equal(await gate.run(), null);
  assert.deepEqual(t.started, []);
  assert.equal(gate.card?.action, "stash");
});

test("AC-GIT-6 order press1 (Fetch) press2 (Fetch on another gate) run1 run2: two Fetches in turn, never together", async () => {
  const repo = fixture(), t = track(repo), lock = new WriteLock();
  const one = new gateApi.GitGate(t.io, lock), two = new gateApi.GitGate(t.io, lock);
  const snap = await snapOf(repo);
  assert.equal(one.press("fetch", snap), "run");
  assert.equal(two.press("fetch", snap), "run");
  const hold = t.holdWrite();
  const first = one.run();
  await hold.reached;
  assert.equal(await two.run(), null, "the second Fetch finds the lock held: nothing runs");
  hold.release();
  assert.equal((await first)?.kind, "done");
  assert.equal(t.started.length, 1);
  assert.equal(t.most, 1);
  assertFree(lock, "end");
});

test("AC-GIT-6 order press1 confirm1 (re-checking) run2 (Fetch): R14, a Fetch never runs while another action re-checks", async () => {
  const repo = fixture(), t = track(repo), lock = new WriteLock();
  const a = await gateFor("stash", repo, t.io, lock);
  const fetchGate = new gateApi.GitGate(t.io, lock);
  const snap = await snapOf(repo);
  assert.equal(fetchGate.press("fetch", snap), "run");
  assert.equal(a.pressOnly(), "card");
  const hold = t.holdRead();
  const done = a.gate.confirm(here(repo), "x");
  await hold.reached;
  assert.equal(await fetchGate.run(), null);
  assert.deepEqual(t.started, []);
  hold.release();
  assert.equal((await done)?.kind, "done");
  assert.deepEqual(t.started.map((x) => subOf(x)), ["stash"]);
  assert.equal(t.most, 1);
});

test("AC-GIT-6 a write that rejects (a timeout) frees the lock and says it did not answer; the next press works", async () => {
  const repo = fixture(), t = track(repo), lock = new WriteLock();
  const a = await gateFor("pull", repo, t.io, lock);
  assert.equal(a.pressOnly(), "card");
  t.rejectNext = true;
  const out = await a.gate.confirm(here(repo), "");
  assert.equal(out?.kind, "no-answer", JSON.stringify(out));
  assert.ok(out.lines.length >= 1);
  assertFree(lock, "after the rejection");
  const b = await gateFor("stash", repo, t.io, lock);
  assert.equal((await b.complete())?.kind, "done");
  assert.equal(t.most, 1);
});

test("AC-GIT-6 a write that fails (git refuses the push) frees the lock and reports failed", async () => {
  const repo = fixture(), t = track(repo), lock = new WriteLock();
  const other = join(repo.base, "other");
  repo.git("clone", "-q", repo.bare, other);
  writeFileSync(join(other, "r.txt"), "remote\n");
  g(other, "add", "-A");
  g(other, "commit", "-q", "-m", "remote work");
  g(other, "push", "-q", "origin", "main");
  const a = await gateFor("push", repo, t.io, lock);
  const out = await a.complete();
  assert.equal(out?.kind, "failed", JSON.stringify(out));
  assertFree(lock, "after the failure");
  const b = await gateFor("stash", repo, t.io, lock);
  assert.equal((await b.complete())?.kind, "done");
  assert.equal(t.most, 1);
});

// ---- The re-check: the repo changed since the card ----

const CHANGES = {
  "the branch was switched": { kinds: CARD_KINDS, run: (repo) => repo.git("switch", "-q", "-c", "elsewhere") },
  "a merge is in progress": { kinds: CARD_KINDS, run: (repo) => repo.put(".git/MERGE_HEAD", `${repo.head()}\n`) },
  "the upstream was removed": { kinds: CARD_KINDS, run: (repo) => repo.git("branch", "--unset-upstream") },
  "HEAD moved to a new commit": { kinds: ["branch"], run: (repo) => { repo.put("n.txt", "new\n"); repo.git("add", "n.txt"); repo.git("commit", "-q", "-m", "moved"); } },
  "another file changed": { kinds: ["stash"], run: (repo) => repo.put("b.txt", "edited elsewhere\n") },
  "the commits were pushed from a terminal (nothing left to push)": { kinds: ["push"], run: (repo) => repo.git("push", "-q") },
  "the repo cannot be read": { kinds: CARD_KINDS, blind: true, run: (repo) => repo.put(".git/index", "garbage") },
};

for (const [what, change] of Object.entries(CHANGES)) {
  for (const kind of change.kinds) {
    test(`AC-GIT-6 ${kind}: ${what} between the card and the yes -> 'The repo changed since you asked. Check again.', nothing runs`, async () => {
      const repo = fixture(), t = track(repo), lock = new WriteLock();
      const a = await gateFor(kind, repo, t.io, lock);
      assert.equal(a.pressOnly(), "card");
      change.run(repo);
      // A corrupt index cannot be read by the kit either.
      const before = change.blind ? null : state(repo);
      const out = await a.gate.confirm(here(repo), INPUT[kind] ?? "");
      assert.equal(out?.kind, "stale", JSON.stringify(out));
      assert.deepEqual(out.lines, [STALE]);
      assert.match(out.title, /did not run/);
      assert.equal(a.gate.result, out, "the result panel shows it");
      assert.deepEqual(t.started, [], "no write");
      assert.equal(a.gate.card, null);
      if (before) assert.deepEqual(state(repo), before, "the repo is as the change left it");
      assertFree(lock, what);
    });
  }
}

test("AC-GIT-6 the focus moved to another repo between the card and the yes: the answer is the same words; neither repo is written", async () => {
  const repo = fixture(), moved = fixture(), t = track(repo), lock = new WriteLock();
  const a = await gateFor("pull", repo, t.io, lock);
  assert.equal(a.pressOnly(), "card");
  const movedBefore = state(moved);
  const out = await a.gate.confirm(here(moved), "");
  assert.equal(out?.kind, "stale");
  assert.deepEqual(out.lines, [STALE]);
  assert.deepEqual(t.started, []);
  assert.deepEqual(writesOf(moved), []);
  assert.deepEqual(state(moved), movedBefore);
  assertFree(lock, "end");
});

test("AC-GIT-6 a confirm whose repo did not change runs (the re-check is not a false alarm): the status is read before the one write", async () => {
  const repo = fixture(), t = track(repo), lock = new WriteLock();
  const a = await gateFor("stash", repo, t.io, lock);
  assert.equal(a.pressOnly(), "card");
  const mark = repo.calls.length;
  const out = await a.gate.confirm(here(repo), "saved");
  assert.equal(out?.kind, "done");
  const kinds = repo.calls.slice(mark).map(([cmd, args]) => gitArgs(cmd, args)).filter(Boolean);
  const firstWrite = kinds.findIndex((x) => isWrite(x));
  assert.ok(firstWrite > 0, "reads come before the write");
  assert.ok(kinds.slice(0, firstWrite).some((x) => x.includes("status")), "the re-check read the status");
  assert.equal(kinds.filter((x) => isWrite(x)).length, 1);
});

test("AC-GIT-6 a Changes write between the card and the yes does not block the card; the repo it finds decides the answer", async () => {
  const repo = fixture(), t = track(repo), lock = new WriteLock();
  const git = await gateFor("stash", repo, t.io, lock);
  assert.equal(git.pressOnly(), "card");
  const changes = await gateFor("stage", repo, t.io, lock);
  assert.equal((await changes.complete())?.kind, "done", "Stage runs: the Git card holds no lock");
  repo.put("b.txt", "edited after the stage\n");
  const out = await git.gate.confirm(here(repo), "saved");
  assert.equal(out?.kind, "stale", JSON.stringify(out));
  assert.deepEqual(out.lines, [STALE]);
  assert.equal(t.started.length, 1, "only the Stage wrote");
  assert.equal(t.most, 1);
  assertFree(lock, "end");
});

// ---- The root-check window: every top-level read before the write, held in turn ----

// Other gates, made before the first gate starts: one of each Git action, and a Changes gate.
async function others(repo, t, lock) {
  const git = [];
  for (const kind of GIT_KINDS) git.push({ kind, ...(await gateFor(kind, repo, t.io, lock)) });
  const { WriteGate } = await changesGate();
  return { git, changes: new WriteGate(t.io, lock) };
}

async function assertBusyAndRefusing(repo, lock, crowd, what) {
  assert.notEqual(lock.busy, null, `${what}: the lock is held`);
  for (const b of crowd.git) {
    assert.equal(b.pressOnly(), null, `${what}: ${b.kind} press refused`);
    assert.equal(b.gate.card, null, `${what}: ${b.kind} no card`);
    assert.equal(await b.gate.run(), null, `${what}: ${b.kind} run refused`);
    assert.equal(await b.gate.confirm(here(repo), INPUT[b.kind] ?? ""), null, `${what}: ${b.kind} confirm refused`);
  }
  assert.equal(crowd.changes.press("stage", rowOf(repo, "a.txt"), ctxOf(repo)), null, `${what}: Stage refused`);
}

test("AC-GIT-6 Fetch run(): while its root-check read is held the lock is busy and every other press, run and confirm is refused; one write in all", { timeout: 20000 }, async () => {
  const repo = fixture(), t = track(repo), lock = new WriteLock();
  const crowd = await others(repo, t, lock);
  const a = new gateApi.GitGate(t.io, lock);
  assert.equal(a.press("fetch", await snapOf(repo)), "run");
  t.stepReads();
  const done = a.run();
  const held = await stepThrough(t, done, () => assertBusyAndRefusing(repo, lock, crowd, "fetch root check"));
  assert.ok(held >= 1, "Fetch has no re-check: the root check is a top-level read before the write");
  assert.equal((await done)?.kind, "done");
  assert.equal(t.started.length, 1);
  assert.equal(t.most, 1);
  assertFree(lock, "end");
});

for (const kind of CARD_KINDS) {
  test(`AC-GIT-6 ${kind}: at each top-level read between the yes and the write (re-check, root check) the lock is busy and every other press, run and confirm is refused`, { timeout: 20000 }, async () => {
    const repo = fixture(), t = track(repo), lock = new WriteLock();
    const crowd = await others(repo, t, lock);
    const a = new gateApi.GitGate(t.io, lock);
    assert.equal(a.press(kind, await snapOf(repo)), "card");
    t.stepReads();
    const done = a.confirm(here(repo), INPUT[kind]);
    const held = await stepThrough(t, done, (n) => assertBusyAndRefusing(repo, lock, crowd, `${kind} read ${n}`));
    assert.ok(held >= 2, `a re-check read and a root-check read before the write (saw ${held})`);
    assert.equal((await done)?.kind, "done");
    assert.equal(t.started.length, 1);
    assert.equal(t.most, 1);
    assertFree(lock, "end");
  });
}

// ---- The mods take the shared lock ----

for (const mod of ["sh-changes", "sh-git"]) {
  test(`AC-GIT-6 mods/${mod}/main.js gets its lock from sharedLock() and never builds its own WriteLock`, () => {
    const src = readFileSync(new URL(`../mods/${mod}/main.js`, import.meta.url), "utf8").replace(/\/\/[^\n]*/g, "");
    assert.match(src, /sharedLock\s*\(/, "main.js calls sharedLock()");
    assert.doesNotMatch(src, /new\s+WriteLock\s*\(/, "main.js never builds a private lock");
  });
}
