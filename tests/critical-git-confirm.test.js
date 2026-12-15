// AC-GIT-3 [critical: data]: Pull, Push, Branch and Stash show a confirm card first and no write runs before yes; Fetch runs on press.
// Contract fixed here for the code author (mods/sh-git/git-gate.js): `new GitGate(io, lock)` has the surface of lib/git-run.js
// ActionGate: press(action, snap) -> "card" (a card is open in gate.card; nothing ran) | "run" (Fetch: the caller then awaits run())
// | null (refused); confirm(where, input) is the one "yes"; cancel() and drop() close the card. The card text is lib confirmText.
// A real scratch repo with a real bare remote records every exec (tests/support/repo-kit.js): "no write before yes" is read
// from the calls, not from a fake. Run by hand once.
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { makeRepo, cleanTemps } from "./support/repo-kit.js";

after(cleanTemps);

let gateApi, readSnapshot, WriteLock, confirmText;
const loaded = Promise.all([import("../mods/sh-git/git-gate.js"), import("../lib/git-run.js"), import("../lib/git-lock.js"), import("../lib/git-actions.js")]).then(
  ([gate, run, lock, actions]) => { gateApi = gate; ({ readSnapshot } = run); ({ WriteLock } = lock); ({ confirmText } = actions); return null; }, (error) => error);
const test = (name, fn) => nodeTest(name, async (t) => { const error = await loaded; if (error) throw error; return fn(t); });

const CARD_KINDS = ["pull", "push", "branch", "stash"];
const INPUT = { branch: "topic/x", stash: "saved" };
const BASE = "one\ntwo\nthree\n";
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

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
// The sub-command (and for stash the verb) of each write: ["pull"], ["stash push"], ...
const namesOf = (repo) => writesOf(repo).map((a) => (subOf(a) === "stash" ? `stash ${a[a.indexOf("stash") + 1]}` : subOf(a)));

// On main, 1 commit ahead of origin/main (Push has work), a.txt edited (Stash has work), a real upstream (Pull is enabled).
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
const snapOf = (repo) => readSnapshot(repo.io, here(repo));
const state = (repo) => [repo.snapshot(), repo.head(), repo.git("stash", "list"), repo.git("for-each-ref"), repo.git("ls-remote", "origin")];
const gateOf = (repo) => new gateApi.GitGate(repo.io, new WriteLock());

// ---- Pull, Push, Branch, Stash: a card first, no write before yes ----

for (const kind of CARD_KINDS) {
  test(`AC-GIT-3 ${kind}: the press opens a confirm card and runs no write, now or later`, async () => {
    const repo = fixture(), gate = gateOf(repo);
    const snap = await snapOf(repo);
    const before = state(repo);
    assert.equal(gate.press(kind, snap), "card");
    assert.equal(gate.card?.action, kind, "the card names the action");
    const words = confirmText(gate.card, INPUT[kind]);
    assert.equal(typeof words, "string");
    assert.ok(words.length > 20, `the card says what will happen: ${words}`);
    await settle();
    assert.deepEqual(writesOf(repo), [], "no write after the press");
    assert.equal(gate.result, null, "no outcome: nothing ran");
    assert.deepEqual(state(repo), before);
    assert.equal(gate.lock.busy, null, "a card holds no lock");
  });

  test(`AC-GIT-3 ${kind}: yes (confirm) runs exactly one write, after the card`, async () => {
    const repo = fixture(), gate = gateOf(repo);
    assert.equal(gate.press(kind, await snapOf(repo)), "card");
    const mark = repo.calls.length;
    const out = await gate.confirm(here(repo), INPUT[kind]);
    assert.equal(out?.kind, "done", JSON.stringify(out));
    assert.equal(writesOf(repo).length, repo.calls.slice(mark).map(([c, a]) => gitArgs(c, a)).filter((a) => a && isWrite(a)).length, "every write came after the press");
    assert.equal(namesOf(repo).length, 1, `one write: ${namesOf(repo).join(", ")}`);
  });

  test(`AC-GIT-3 ${kind}: no (cancel) closes the card and nothing ever runs; a later confirm does nothing`, async () => {
    const repo = fixture(), gate = gateOf(repo);
    const before = state(repo);
    assert.equal(gate.press(kind, await snapOf(repo)), "card");
    gate.cancel();
    assert.equal(gate.card, null);
    assert.equal(await gate.confirm(here(repo), INPUT[kind]), null);
    await settle();
    assert.deepEqual(writesOf(repo), []);
    assert.deepEqual(state(repo), before);
  });

  test(`AC-GIT-3 ${kind}: leaving the tab (drop) closes the card and nothing runs`, async () => {
    const repo = fixture(), gate = gateOf(repo);
    assert.equal(gate.press(kind, await snapOf(repo)), "card");
    gate.drop(repo.dir, null);
    assert.equal(gate.card, null);
    assert.equal(await gate.confirm(here(repo), INPUT[kind]), null);
    assert.deepEqual(writesOf(repo), []);
  });

  test(`AC-GIT-3 ${kind}: pressing twice, or confirming twice, still runs one write`, async () => {
    const repo = fixture(), gate = gateOf(repo);
    const snap = await snapOf(repo);
    assert.equal(gate.press(kind, snap), "card");
    assert.equal(gate.press(kind, snap), "card");
    assert.deepEqual(writesOf(repo), [], "two presses, no write");
    const first = gate.confirm(here(repo), INPUT[kind]);
    const second = gate.confirm(here(repo), INPUT[kind]);
    assert.equal(await second, null, "the second yes finds no card");
    assert.equal((await first)?.kind, "done");
    assert.equal(namesOf(repo).length, 1);
  });

  test(`AC-GIT-3 ${kind}: pressing another action replaces the card; only the card shown last can run`, async () => {
    const repo = fixture(), gate = gateOf(repo);
    const snap = await snapOf(repo);
    const other = CARD_KINDS.find((k) => k !== kind);
    assert.equal(gate.press(kind, snap), "card");
    assert.equal(gate.press(other, snap), "card");
    assert.equal(gate.card?.action, other);
    assert.deepEqual(writesOf(repo), []);
    const out = await gate.confirm(here(repo), INPUT[other]);
    assert.equal(out?.action, other);
    assert.equal(namesOf(repo).length, 1);
    assert.equal(namesOf(repo)[0].startsWith(other === "branch" ? "switch" : other === "stash" ? "stash" : other), true, namesOf(repo)[0]);
  });
}

test("AC-GIT-3 Branch: a name git cannot take is refused in words and nothing runs; the card stays for a better name", async () => {
  const repo = fixture(), gate = gateOf(repo);
  assert.equal(gate.press("branch", await snapOf(repo)), "card");
  for (const name of ["", "  ", "-x", "bad name", "a..b", "x@{1}"]) {
    assert.equal(await gate.confirm(here(repo), name), null, JSON.stringify(name));
    assert.equal(typeof gate.nameError, "string", JSON.stringify(name));
    assert.deepEqual(writesOf(repo), [], JSON.stringify(name));
  }
  assert.equal(gate.card?.action, "branch");
  assert.equal((await gate.confirm(here(repo), "good/name"))?.kind, "done");
  assert.equal(repo.git("branch", "--show-current").trim(), "good/name");
});

test("AC-GIT-3 a press that the repo state refuses (no remote) opens no card and runs nothing", async () => {
  const repo = makeRepo({ files: { "a.txt": BASE }, commit: true });
  const gate = gateOf(repo);
  const snap = await snapOf(repo);
  for (const kind of ["pull", "push"]) assert.equal(gate.press(kind, snap), null, `${kind}: no remote`);
  assert.equal(gate.card, null);
  assert.deepEqual(writesOf(repo), []);
});

// ---- Fetch runs on press ----

test("AC-GIT-3 Fetch: the press answers 'run' with no card; run() then runs one fetch and nothing else", async () => {
  const repo = fixture(), gate = gateOf(repo);
  assert.equal(gate.press("fetch", await snapOf(repo)), "run");
  assert.equal(gate.card, null, "no confirm card for Fetch");
  assert.deepEqual(writesOf(repo), [], "the press itself runs nothing: the caller awaits run()");
  const out = await gate.run();
  assert.equal(out?.kind, "done", JSON.stringify(out));
  assert.deepEqual(namesOf(repo), ["fetch"]);
});

test("AC-GIT-3 Fetch: it never opens a card, even when another card was open (the card goes, the fetch runs once)", async () => {
  const repo = fixture(), gate = gateOf(repo);
  const snap = await snapOf(repo);
  assert.equal(gate.press("pull", snap), "card");
  assert.equal(gate.press("fetch", snap), "run");
  assert.equal(gate.card, null);
  assert.equal(await gate.confirm(here(repo), ""), null, "the pull card is gone: no yes can run it");
  assert.equal((await gate.run())?.kind, "done");
  assert.deepEqual(namesOf(repo), ["fetch"]);
});

test("AC-GIT-3 a Fetch that was not run cannot be run by a later card: pressing Pull replaces it, run() then does nothing", async () => {
  const repo = fixture(), gate = gateOf(repo);
  const snap = await snapOf(repo);
  assert.equal(gate.press("fetch", snap), "run");
  assert.equal(gate.press("pull", snap), "card");
  assert.equal(await gate.run(), null);
  assert.deepEqual(writesOf(repo), []);
});

// ---- The default lock ----

test("AC-GIT-3 with no lock handed in, the gate takes the shared lock and still asks first", async () => {
  const { sharedLock } = await import("../lib/lock-shared.js");
  const repo = fixture();
  const gate = new gateApi.GitGate(repo.io);
  assert.equal(gate.lock, sharedLock());
  assert.equal(gate.press("stash", await snapOf(repo)), "card");
  assert.deepEqual(writesOf(repo), []);
  gate.cancel();
});
