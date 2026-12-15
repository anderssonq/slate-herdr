// The Changes reads (mods/sh-changes/changes-read.js) on a real scratch repo: AC-MOD-7 (a read that polls never writes the
// index: `-c diff.autoRefreshIndex=false` on every diff, no write call, the index bytes stay), AC-CHG-1 (Refresh reads
// again, the header numbers), AC-CHG-3 (the patch of one file) and the Changes edge cases (no repo, no commit, error).
// io is injected, so the file imports no herdr runtime. Real git: run once by hand (vault pitfall 2026-12-03).
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { utimesSync } from "node:fs";
import { join } from "node:path";
import { makeRepo, scratchDir, wrapIo, cleanTemps } from "./support/repo-kit.js";

after(cleanTemps);

let read;
const loaded = import("../mods/sh-changes/changes-read.js").then((m) => { read = m; return null; }, (error) => error);
const test = (name, fn) => nodeTest(name, async (t) => { const error = await loaded; if (error) throw error; return fn(t); });

const base = (cmd) => String(cmd).split("/").pop();
function subOf(args) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "-C" || args[i] === "-c") { i++; continue; }
    if (args[i].startsWith("-")) continue;
    return args[i];
  }
  return null;
}
// Whether `-c <setting>` appears before the sub-command.
const hasConfig = (args, setting) => args.some((a, i) => a === "-c" && args[i + 1] === setting && i < args.indexOf(subOf(args)));
const gitCalls = (repo) => repo.calls.filter(([cmd]) => base(cmd) === "git");
const where = (repo) => ({ cwd: repo.dir, on: null });
const ONE = "one\ntwo\nthree\n";

// ---- AC-MOD-7: the argument arrays ----

test("AC-MOD-7 stagedArgs and unstagedArgs: diff --numstat -z with -c diff.autoRefreshIndex=false, quiet, literal root", () => {
  for (const [name, args] of [["staged", read.stagedArgs("/r")], ["unstaged", read.unstagedArgs("/r")]]) {
    assert.equal(subOf(args), "diff", name);
    assert.ok(hasConfig(args, "diff.autoRefreshIndex=false"), `${name}: ${args.join(" ")}`);
    assert.ok(args.includes("--no-optional-locks"), name);
    assert.ok(args.includes("--numstat") && args.includes("-z"), name);
    assert.equal(args[args.indexOf("-C") + 1], "/r", name);
  }
  assert.ok(read.stagedArgs("/r").includes("--cached"));
  assert.equal(read.unstagedArgs("/r").includes("--cached"), false);
});

test("AC-MOD-7 patchArgsOf: diff with -c diff.autoRefreshIndex=false, --literal-pathspecs, --no-ext-diff, the path after '--'; --cached only for Staged", () => {
  const row = { path: "a*.txt", from: null, xy: "M " };
  const staged = read.patchArgsOf("/r", row, "staged");
  const notStaged = read.patchArgsOf("/r", { ...row, xy: " M" }, "not-staged");
  for (const args of [staged, notStaged]) {
    assert.equal(subOf(args), "diff");
    assert.ok(hasConfig(args, "diff.autoRefreshIndex=false"), args.join(" "));
    assert.ok(args.includes("--literal-pathspecs") && args.includes("--no-ext-diff") && args.includes("--no-color"));
    assert.equal(args.at(-2), "--");
    assert.equal(args.at(-1), "a*.txt");
  }
  assert.ok(staged.includes("--cached"));
  assert.equal(notStaged.includes("--cached"), false);
});

test("AC-MOD-7 patchArgsOf: a staged rename names the old and the new path after '--'", () => {
  const args = read.patchArgsOf("/r", { path: "new.txt", from: "old.txt", xy: "R " }, "staged");
  assert.deepEqual(args.slice(args.indexOf("--")), ["--", "old.txt", "new.txt"]);
});

// ---- AC-MOD-7: a poll on a real repo ----

async function staleRepo() {
  const repo = makeRepo({ files: { "a.txt": ONE, "b.txt": "b\n" }, commit: true });
  // The same bytes with an old time: git diff would refresh the index and write it, unless told not to.
  utimesSync(join(repo.dir, "a.txt"), new Date(2001, 1, 1), new Date(2001, 1, 1));
  repo.put("b.txt", "b edited\n");
  return repo;
}

test("AC-MOD-7 readChanges on a real repo runs no git write and every diff it runs has -c diff.autoRefreshIndex=false", async () => {
  const repo = await staleRepo();
  const out = await read.readChanges(repo.io, where(repo));
  assert.equal(out.state, "ready");
  assert.deepEqual(repo.writes(), []);
  const diffs = gitCalls(repo).filter(([, args]) => subOf(args) === "diff");
  assert.ok(diffs.length >= 2, "a staged and a not-staged diff are read");
  for (const [, args] of diffs) assert.ok(hasConfig(args, "diff.autoRefreshIndex=false"), args.join(" "));
  for (const [, args] of gitCalls(repo).filter(([, a]) => ["status", "diff"].includes(subOf(a)))) assert.ok(args.includes("--no-optional-locks"), args.join(" "));
});

test("AC-MOD-7 two polls leave the index file byte for byte the same, with a file whose stat is stale", async () => {
  const repo = await staleRepo();
  const before = repo.indexBytes();
  await read.readChanges(repo.io, where(repo));
  await read.readChanges(repo.io, where(repo));
  assert.ok(repo.indexBytes().equals(before), ".git/index did not change");
});

test("AC-MOD-7 the patch read of a file leaves the index the same too (Staged and Not staged)", async () => {
  const repo = await staleRepo();
  const before = repo.indexBytes();
  const ctx = { root: repo.dir, on: null };
  await read.readPatch(repo.io, ctx, { path: "a.txt", from: null, xy: " M" }, "not-staged");
  await read.readPatch(repo.io, ctx, { path: "a.txt", from: null, xy: "M " }, "staged");
  assert.ok(repo.indexBytes().equals(before), ".git/index did not change");
  assert.deepEqual(repo.writes(), []);
});

// ---- AC-CHG-1: what a read gives, Refresh reads again ----

test("AC-CHG-1 readChanges: state, root, branch, HEAD, the count and both lists of a real repo", async () => {
  const repo = makeRepo({ files: { "a.txt": ONE, "b.txt": "b\n" }, commit: true });
  repo.put("a.txt", "one\nTWO\nthree\n");
  repo.put("u.txt", "new\n");
  const out = await read.readChanges(repo.io, where(repo));
  assert.equal(out.state, "ready");
  assert.equal(out.root, repo.dir);
  assert.deepEqual(out.branch, { name: "main", head: true });
  assert.equal(out.head, repo.head());
  assert.equal(out.count, 2);
  assert.deepEqual(out.staged, []);
  assert.deepEqual(out.notStaged.map((r) => r.path), ["a.txt", "u.txt"]);
});

test("AC-CHG-1 Refresh: a second read sees what changed between the two reads", async () => {
  const repo = makeRepo({ files: { "a.txt": ONE }, commit: true });
  const first = await read.readChanges(repo.io, where(repo));
  assert.equal(first.count, 0);
  repo.put("a.txt", "changed\n");
  repo.git("add", "--", "a.txt");
  const second = await read.readChanges(repo.io, where(repo));
  assert.equal(second.count, 1);
  assert.deepEqual(second.staged.map((r) => r.path), ["a.txt"]);
});

test("AC-CHG-1 a read from a folder inside the repo gives the repo root", async () => {
  const repo = makeRepo({ files: { "sub/a.txt": ONE }, commit: true });
  const out = await read.readChanges(repo.io, { cwd: join(repo.dir, "sub"), on: null });
  assert.equal(out.state, "ready");
  assert.equal(out.root, repo.dir);
});

test("AC-CHG-1 No commits yet: the work tree is compared with the index; a staged file is listed with its numbers and head is null", async () => {
  const repo = makeRepo({ files: { "a.txt": ONE, "u.txt": "u\n" } });
  repo.git("add", "--", "a.txt");
  const out = await read.readChanges(repo.io, where(repo));
  assert.equal(out.state, "ready");
  assert.equal(out.head, null);
  assert.deepEqual(out.branch, { name: "main", head: false });
  assert.deepEqual(out.staged.map((r) => [r.path, r.add, r.del]), [["a.txt", 3, 0]]);
  assert.deepEqual(out.notStaged.map((r) => r.path), ["u.txt"]);
});

test("AC-CHG-1 a folder that is not a repo reads as norepo, with no throw and no write", async () => {
  const repo = makeRepo();
  const folder = scratchDir("sh-kit-plain-");
  const out = await read.readChanges(repo.io, { cwd: folder, on: null });
  assert.equal(out.state, "norepo");
  assert.deepEqual(repo.writes(), []);
});

test("AC-CHG-1 a git error is an error state with git's first line; a rejected exec is one too (a read never throws)", async () => {
  const repo = makeRepo({ files: { "a.txt": ONE }, commit: true });
  const failing = wrapIo(repo.io, (cmd, args) => (subOf(args) === "status" ? { code: 128, stdout: "", stderr: "fatal: index file corrupt\nsecond line\n" } : undefined));
  const out = await read.readChanges(failing, where(repo));
  assert.equal(out.state, "error");
  assert.equal(out.error, "fatal: index file corrupt");
  const rejecting = wrapIo(repo.io, (cmd, args) => { if (subOf(args) === "status") throw new Error("exec died"); return undefined; });
  const out2 = await read.readChanges(rejecting, where(repo));
  assert.equal(out2.state, "error");
  assert.ok(out2.error.includes("exec died"), out2.error);
});

// ---- AC-CHG-3: the patch of one file ----

const lines = (body, kind) => body.hunks.flatMap((h) => h.lines).filter((l) => l.kind === kind).map((l) => l.text);

test("AC-CHG-3 readPatch: Not staged shows work tree against index; Staged shows index against HEAD (a partly staged file)", async () => {
  const repo = makeRepo({ files: { "a.txt": ONE }, commit: true });
  repo.put("a.txt", "one\nTWO\nthree\n");
  repo.git("add", "--", "a.txt");
  repo.put("a.txt", "one\nTWO\nthree\nfour\n");
  const ctx = { root: repo.dir, on: null };
  const staged = await read.readPatch(repo.io, ctx, { path: "a.txt", from: null, xy: "MM" }, "staged");
  const notStaged = await read.readPatch(repo.io, ctx, { path: "a.txt", from: null, xy: "MM" }, "not-staged");
  assert.deepEqual(lines(staged, "add"), ["TWO"]);
  assert.deepEqual(lines(staged, "del"), ["two"]);
  assert.deepEqual(lines(notStaged, "add"), ["four"]);
  assert.deepEqual(lines(notStaged, "del"), []);
});

test("AC-CHG-3 readPatch: an untracked file is one hunk of added lines", async () => {
  const repo = makeRepo({ files: { "a.txt": ONE }, commit: true });
  repo.put("u.txt", "x\ny\n");
  const body = await read.readPatch(repo.io, { root: repo.dir, on: null }, { path: "u.txt", from: null, xy: "??" }, "not-staged");
  assert.deepEqual(lines(body, "add"), ["x", "y"]);
  assert.deepEqual(lines(body, "del"), []);
});

test("AC-CHG-3 readPatch: a staged file in a repo with no commit shows its lines as added", async () => {
  const repo = makeRepo({ files: { "a.txt": ONE } });
  repo.git("add", "--", "a.txt");
  const body = await read.readPatch(repo.io, { root: repo.dir, on: null }, { path: "a.txt", from: null, xy: "A " }, "staged");
  assert.deepEqual(lines(body, "add"), ["one", "two", "three"]);
});

test("AC-CHG-3 readPatch: a binary file says 'Binary file, no preview' (tracked and untracked); no crash", async () => {
  const repo = makeRepo({ files: { "bin.dat": "a\0b\n" }, commit: true });
  repo.put("bin.dat", "a\0c\0\n");
  repo.put("new.dat", "q\0r\n");
  const ctx = { root: repo.dir, on: null };
  const tracked = await read.readPatch(repo.io, ctx, { path: "bin.dat", from: null, xy: " M" }, "not-staged");
  const fresh = await read.readPatch(repo.io, ctx, { path: "new.dat", from: null, xy: "??" }, "not-staged");
  assert.equal(tracked.notice, "Binary file, no preview");
  assert.equal(fresh.notice, "Binary file, no preview");
});

test("AC-CHG-3 readPatch: a path that holds a glob is read literally and only that file", async () => {
  const repo = makeRepo({ files: { "a1.txt": ONE, "a*.txt": ONE }, commit: true });
  repo.put("a*.txt", "star\n");
  repo.put("a1.txt", "one edited\n");
  const body = await read.readPatch(repo.io, { root: repo.dir, on: null }, { path: "a*.txt", from: null, xy: " M" }, "not-staged");
  assert.deepEqual(lines(body, "add"), ["star"]);
});

test("AC-CHG-3 readPatch: a failing git read gives a notice with git's first line, not a throw", async () => {
  const repo = makeRepo({ files: { "a.txt": ONE }, commit: true });
  repo.put("a.txt", "x\n");
  const failing = wrapIo(repo.io, (cmd, args) => (subOf(args) === "diff" ? { code: 128, stdout: "", stderr: "fatal: bad object\n" } : undefined));
  const body = await read.readPatch(failing, { root: repo.dir, on: null }, { path: "a.txt", from: null, xy: " M" }, "not-staged");
  assert.equal(body.notice, "fatal: bad object");
});
