// AC-CHG-6 [critical: data]: Commit is disabled (with the reason in words) without a message or without a staged file;
// when pressed it asks first; on yes it runs `git commit` with the message as one argument and never with --amend,
// --no-verify, -a or --allow-empty. Pure builders in mods/sh-changes/commit.js; the press, the card, the re-check and the
// write in WriteGate (mods/sh-changes/commit-gate.js) on a real scratch repo (tests/support/repo-kit.js).
// Run by hand once: real-git fixtures can pass for the wrong reason (vault pitfall 2026-12-03).
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { makeRepo, wrapIo, cleanTemps } from "./support/repo-kit.js";

after(cleanTemps);

let commit, gateApi, WriteLock;
const loaded = Promise.all([import("../mods/sh-changes/commit.js"), import("../mods/sh-changes/commit-gate.js"), import("../lib/git-lock.js")]).then(
  ([c, g, l]) => { commit = c; gateApi = g; ({ WriteLock } = l); return null; }, (error) => error);
const test = (name, fn) => nodeTest(name, async (t) => { const error = await loaded; if (error) throw error; return fn(t); });

const BASE = "one\ntwo\nthree\n";
const FORBIDDEN = ["--amend", "--no-verify", "-n", "-a", "--all", "--allow-empty", "--allow-empty-message", "--reset-author", "-i", "--include", "-o", "--only", "-F", "--file"];

// ---- The pure builders ----

test("AC-CHG-6 commitDisabledReason: null with a message and a staged file", () => {
  assert.equal(commit.commitDisabledReason({ message: "fix it", staged: 1 }), null);
  assert.equal(commit.commitDisabledReason({ message: "fix it", staged: 7 }), null);
});

test("AC-CHG-6 commitDisabledReason: no message, a blank message or no staged file gives a reason in words", () => {
  const noMessage = commit.commitDisabledReason({ message: "", staged: 2 });
  const blank = commit.commitDisabledReason({ message: " \n\t ", staged: 2 });
  const noFile = commit.commitDisabledReason({ message: "fix it", staged: 0 });
  const neither = commit.commitDisabledReason({ message: "", staged: 0 });
  for (const reason of [noMessage, blank, noFile, neither]) assert.ok(typeof reason === "string" && reason.trim() !== "", String(reason));
  assert.equal(blank, noMessage, "a blank message is no message");
  assert.notEqual(noMessage, noFile, "the two reasons are told apart");
  assert.equal(commit.commitDisabledReason({ message: undefined, staged: 1 }) !== null, true);
  assert.equal(commit.commitDisabledReason({ message: "m", staged: undefined }) !== null, true);
});

test("AC-CHG-6 commitDisabledReason: another write in flight disables Commit with its reason in words", () => {
  const reason = commit.commitDisabledReason({ message: "m", staged: 1, busy: { action: "stage" } });
  assert.ok(typeof reason === "string" && reason.trim() !== "" && !reason.includes("undefined"), String(reason));
});

test("AC-CHG-6 commitCommand: git -C <root> commit -m <message>, the message one whole argument", () => {
  assert.deepEqual(commit.commitCommand("/r", "fix it"), { cmd: "git", args: ["-C", "/r", "commit", "-m", "fix it"] });
});

const ODD = ["two words", "it's \"quoted\"", "line one\n\nline three", "-m not a flag", "--amend", "--no-verify", "$(echo hi) `echo hi`; rm -rf x", "tab\there", "ünïcode ✓", "-a"];

for (const message of ODD) {
  test(`AC-CHG-6 commitCommand: the message ${JSON.stringify(message)} is one argument after -m and no flag is added`, () => {
    const { cmd, args } = commit.commitCommand("/r", message);
    assert.equal(cmd, "git");
    assert.deepEqual(args, ["-C", "/r", "commit", "-m", message]);
    for (const flag of FORBIDDEN) assert.equal(args.slice(0, -1).includes(flag), false, flag);
  });
}

test("AC-CHG-6 stageAllCommand and commitCommand never carry --amend, --no-verify, -a or --allow-empty", () => {
  for (const args of [commit.commitCommand("/r", "m").args, commit.stageAllCommand("/r").args]) {
    for (const flag of ["--amend", "--no-verify", "-a", "--allow-empty"]) assert.equal(args.includes(flag), false, flag);
  }
});

// ---- The gate on a real repo ----

// base committed; a.txt has a staged edit; b.txt an unstaged edit; u.txt is untracked.
function fixture({ commits = true } = {}) {
  const repo = makeRepo({ files: { "a.txt": BASE, "b.txt": BASE }, commit: commits });
  repo.put("a.txt", "one\nTWO\nthree\n");
  repo.git("add", "--", "a.txt");
  if (commits) repo.put("b.txt", "one\ntwo\nTHREE\n");
  repo.put("u.txt", "untracked\n");
  return repo;
}

const stagedRows = (repo) => repo.rows().filter((r) => r.xy[0] !== " " && r.xy[0] !== "?").map((r) => ({ ...r, section: "staged", mark: "M", add: 1, del: 0, conflict: false }));
const ctxOf = (repo, over = {}) => Object.freeze({
  root: repo.dir, on: null, head: repo.head(), op: null, note: null,
  latest: (path) => repo.rows().find((r) => r.path === path)?.xy ?? null,
  staged: stagedRows(repo), notStaged: [], ...over,
});
const where = (repo) => ({ cwd: repo.dir, on: null });
const count = (repo) => Number(repo.gitCode("rev-list", "--count", "HEAD").stdout.trim() || 0);
const messageOf = (repo) => repo.git("log", "-1", "--format=%B").replace(/\n+$/, "");
const filesIn = (repo) => repo.git("show", "--name-only", "--format=", "-z", "HEAD").split("\0").filter(Boolean);

test("AC-CHG-6 pressCommit with no message or a blank one is disabled: no card, no write", () => {
  const repo = fixture();
  for (const message of ["", "   ", "\n\t"]) {
    const gate = new gateApi.WriteGate(repo.io);
    assert.equal(gate.pressCommit(message, ctxOf(repo)), null, JSON.stringify(message));
    assert.equal(gate.card, null);
  }
  assert.deepEqual(repo.writes(), []);
});

test("AC-CHG-6 pressCommit with no staged file is disabled: no card, no write", () => {
  const repo = fixture();
  const gate = new gateApi.WriteGate(repo.io);
  assert.equal(gate.pressCommit("a message", ctxOf(repo, { staged: [] })), null);
  assert.equal(gate.card, null);
  assert.deepEqual(repo.writes(), []);
});

test("AC-CHG-6 pressCommit asks first: it opens a card with the message and the staged files, and runs nothing", () => {
  const repo = fixture();
  const head = repo.head(), index = repo.index();
  const gate = new gateApi.WriteGate(repo.io);
  assert.equal(gate.pressCommit("a message", ctxOf(repo)), "card");
  assert.equal(gate.card?.action, "commit");
  assert.equal(gate.card?.root, repo.dir);
  assert.equal(gate.card?.message, "a message");
  assert.deepEqual(gate.card?.paths, ["a.txt"]);
  assert.deepEqual(repo.writes(), [], "no git write before the yes");
  assert.equal(repo.head(), head);
  assert.deepEqual(repo.index(), index);
});

test("AC-CHG-6 confirm runs one git write: commit -m <message>, in the asked root, and commits only the staged file", async () => {
  const repo = fixture();
  const before = count(repo);
  const gate = new gateApi.WriteGate(repo.io);
  gate.pressCommit("fix the second line", ctxOf(repo));
  const out = await gate.confirm(where(repo), null);
  assert.equal(out?.kind, "done", JSON.stringify(out));
  assert.equal(typeof out.title, "string");
  assert.doesNotMatch(out.title, /undefined/);
  assert.equal(gate.card, null);
  assert.equal(gate.result, null, "a success stores no result");
  const writes = repo.writes();
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0][1], commit.commitCommand(repo.dir, "fix the second line").args);
  assert.equal(writes[0][2]?.on, null);
  assert.equal(count(repo), before + 1);
  assert.equal(messageOf(repo), "fix the second line");
  assert.deepEqual(filesIn(repo), ["a.txt"]);
});

test("AC-CHG-6 the unstaged edit and the untracked file stay out of the commit and stay as they were (no -a, no -A)", async () => {
  const repo = fixture();
  const gate = new gateApi.WriteGate(repo.io);
  gate.pressCommit("only the staged file", ctxOf(repo));
  await gate.confirm(where(repo), null);
  const rows = Object.fromEntries(repo.rows().map((r) => [r.path, r.xy]));
  assert.deepEqual(rows, { "b.txt": " M", "u.txt": "??" });
  assert.equal(repo.read("b.txt"), "one\ntwo\nTHREE\n");
});

for (const message of ODD.filter((m) => m.trim() !== "" && !m.endsWith(" "))) {
  test(`AC-CHG-6 the message ${JSON.stringify(message)} reaches git whole and is stored as typed`, async () => {
    const repo = fixture();
    const gate = new gateApi.WriteGate(repo.io);
    assert.equal(gate.pressCommit(message, ctxOf(repo)), "card");
    const out = await gate.confirm(where(repo), null);
    assert.equal(out?.kind, "done", JSON.stringify(out));
    assert.equal(messageOf(repo), message);
    assert.deepEqual(filesIn(repo), ["a.txt"], "a message that looks like a flag changed nothing else");
    assert.equal(repo.writes()[0][1].filter((a) => a === "-m").length, 1);
  });
}

test("AC-CHG-6 no call of the whole flow carries --amend, --no-verify, -a, --all or --allow-empty", async () => {
  const repo = fixture();
  const gate = new gateApi.WriteGate(repo.io);
  gate.pressCommit("clean flow", ctxOf(repo));
  await gate.confirm(where(repo), null);
  const commits = repo.calls.filter(([cmd, args]) => String(cmd).endsWith("git") && args.includes("commit"));
  assert.equal(commits.length, 1);
  for (const [cmd, args] of repo.writes()) {
    for (const flag of FORBIDDEN) assert.equal(args.slice(0, -1).includes(flag), false, `${cmd} ${args.join(" ")}`);
  }
});

test("AC-CHG-6 cancel closes the card; a later confirm runs nothing", async () => {
  const repo = fixture();
  const head = repo.head();
  const gate = new gateApi.WriteGate(repo.io);
  gate.pressCommit("a message", ctxOf(repo));
  gate.cancel();
  assert.equal(gate.card, null);
  assert.equal(await gate.confirm(where(repo), null), null);
  assert.deepEqual(repo.writes(), []);
  assert.equal(repo.head(), head);
});

test("AC-CHG-6 a confirm with no card (never asked) runs nothing", async () => {
  const repo = fixture();
  const gate = new gateApi.WriteGate(repo.io);
  assert.equal(await gate.confirm(where(repo), null), null);
  assert.deepEqual(repo.writes(), []);
});

test("AC-CHG-6 a double click on yes commits once: the second confirm runs nothing", async () => {
  const repo = fixture();
  const before = count(repo);
  const gate = new gateApi.WriteGate(repo.io);
  gate.pressCommit("once", ctxOf(repo));
  const [a, b] = await Promise.all([gate.confirm(where(repo), null), gate.confirm(where(repo), null)]);
  assert.deepEqual([a, b].map((o) => o?.kind ?? null).sort(), ["done", null]);
  assert.equal(count(repo), before + 1);
  assert.equal(repo.writes().length, 1);
});

test("AC-CHG-6 a second press while the card is open replaces it; one confirm commits once", async () => {
  const repo = fixture();
  const before = count(repo);
  const gate = new gateApi.WriteGate(repo.io);
  gate.pressCommit("first", ctxOf(repo));
  gate.pressCommit("second", ctxOf(repo));
  assert.equal(gate.card?.message, "second");
  assert.equal((await gate.confirm(where(repo), null))?.kind, "done");
  assert.equal(count(repo), before + 1);
  assert.equal(messageOf(repo), "second");
});

test("AC-CHG-6 the first commit of a repo with no commit works", async () => {
  const repo = fixture({ commits: false });
  assert.equal(repo.head(), null);
  const gate = new gateApi.WriteGate(repo.io);
  assert.equal(gate.pressCommit("first commit", ctxOf(repo)), "card");
  assert.equal((await gate.confirm(where(repo), null))?.kind, "done");
  assert.equal(count(repo), 1);
  assert.equal(messageOf(repo), "first commit");
  assert.deepEqual(filesIn(repo), ["a.txt"]);
});

test("AC-CHG-6 a hook that refuses the commit: the outcome is 'failed' with git's lines, nothing is committed, the lock is free", async () => {
  const repo = fixture();
  repo.hook("pre-commit", 'echo "blocked by the hook" >&2\nexit 1');
  const head = repo.head();
  const lock = new WriteLock();
  const gate = new gateApi.WriteGate(repo.io, lock);
  gate.pressCommit("a message", ctxOf(repo));
  const out = await gate.confirm(where(repo), null);
  assert.equal(out?.kind, "failed");
  assert.ok(out.lines.some((l) => l.includes("blocked by the hook")), JSON.stringify(out.lines));
  assert.equal(gate.result, out);
  assert.equal(repo.head(), head);
  assert.equal(lock.running, null);
  assert.equal(gate.card, null);
  assert.equal(repo.rows().find((r) => r.path === "a.txt").xy, "M ", "the file is still staged");
});

test("AC-CHG-6 the shared lock is held while git commits and free after; another write cannot start meanwhile", async () => {
  const repo = fixture();
  const lock = new WriteLock();
  const seen = [];
  const io = wrapIo(repo.io, (cmd, args) => { if (args.includes("commit")) seen.push(lock.running); return undefined; });
  const gate = new gateApi.WriteGate(io, lock);
  gate.pressCommit("locked", ctxOf(repo));
  const pending = gate.confirm(where(repo), null);
  assert.ok(lock.running, "the lock is taken in the turn of the confirm");
  const other = new gateApi.WriteGate(io, lock);
  assert.equal(other.pressCommit("second", ctxOf(repo)), null, "another press is refused while the lock is held");
  assert.equal((await pending)?.kind, "done");
  assert.equal(seen.length, 1);
  assert.equal(seen[0]?.root, repo.dir);
  assert.equal(lock.running, null);
});

test("AC-CHG-6 a press while another write holds the lock is refused: no card", () => {
  const repo = fixture();
  const lock = new WriteLock();
  lock.running = { action: "stage", root: repo.dir, on: null };
  const gate = new gateApi.WriteGate(repo.io, lock);
  assert.equal(gate.pressCommit("a message", ctxOf(repo)), null);
  assert.equal(gate.card, null);
  assert.deepEqual(repo.writes(), []);
});

// Assumption of the test author (drop it if the orchestrator rules otherwise): the card lists the staged files, and the
// confirm re-checks that the same files are staged, so a commit never takes a file the person did not see.
test("AC-CHG-6 a file staged between the card and the yes: the confirm refuses in words and nothing is committed", async () => {
  const repo = fixture();
  const head = repo.head();
  const gate = new gateApi.WriteGate(repo.io);
  gate.pressCommit("a message", ctxOf(repo));
  repo.git("add", "--", "b.txt");
  const out = await gate.confirm(where(repo), null);
  assert.equal(out?.kind, "not-run");
  assert.ok(out.lines.length >= 1 && out.lines.every((l) => l.trim() !== ""));
  assert.equal(repo.head(), head);
  assert.deepEqual(repo.writes(), []);
  assert.equal(gate.card, null);
});

test("AC-CHG-6 everything unstaged between the card and the yes: nothing is committed", async () => {
  const repo = fixture();
  const head = repo.head();
  const gate = new gateApi.WriteGate(repo.io);
  gate.pressCommit("a message", ctxOf(repo));
  repo.git("restore", "--staged", "--", "a.txt");
  const out = await gate.confirm(where(repo), null);
  assert.notEqual(out?.kind, "done");
  assert.equal(repo.head(), head);
  assert.deepEqual(repo.writes(), []);
});
