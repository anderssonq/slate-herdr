// The Git reads (mods/sh-git/git-read.js) on a real scratch repo: AC-MOD-7 (a read that polls never writes the index and
// every git read is quiet), plus what the reads give for AC-GIT-1, AC-GIT-8, AC-GIT-9 and the Git edge cases (no repo, no
// commit yet, error). io is injected, so the file imports no herdr runtime. Real git: run once by hand (vault pitfall 2026-12-03).
// Contract fixed here for the code author (mods/sh-git/git-read.js):
//   readGit(io, { cwd, on }, { count = 300 } = {}) -> { state: "nofolder" }            (no cwd: no exec at all)
//                                                   | { state: "norepo" }              (git says it is not a repository)
//                                                   | { state: "error", error }        (git's first line, or the rejection's message)
//                                                   | { state: "ready", root, snap, commits, hasMore }
//     snap = lib/git-run.js readSnapshot(...) of the same folder; commits = lib/git-log.js parseLog of one page (all branches, topo
//     order, no stash or notes commits); hasMore: true only when the history has a commit after this page (it reads count + 1).
//     A repo with no commit is ready with commits [] and snap.head null. A read never throws.
//   readHistory(io, { root, on }, { skip = 0, count = 300 } = {}) -> { commits, hasMore } | { error }
//   readCommitFiles(io, { root, on }, commit) -> { files, count, total } (lib parseCommitFiles) | { notice }  (git's first line)
//   readCommitPatch(io, { root, on }, commit, file) -> { hunks, more? } | { notice }  (lib changes.js patchBody of commitPatchArgs)
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { utimesSync } from "node:fs";
import { join } from "node:path";
import { makeRepo, scratchDir, wrapIo, cleanTemps } from "./support/repo-kit.js";

after(cleanTemps);

let read;
const loaded = import("../mods/sh-git/git-read.js").then((m) => { read = m; return null; }, (error) => error);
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
const gitArgs = (cmd, args) => (base(cmd) === "git" ? args : base(cmd) === "env" && args.includes("git") ? args.slice(args.indexOf("git") + 1) : null);
const gitCalls = (repo) => repo.calls.map(([cmd, args]) => gitArgs(cmd, args)).filter(Boolean);
const WRITE_SUBS = new Set(["fetch", "pull", "push", "switch", "checkout", "merge", "rebase", "reset", "commit", "add", "restore", "rm", "clean",
  "tag", "cherry-pick", "revert", "apply", "am", "update-index", "gc", "prune"]);
const isWrite = (args) => {
  const sub = subOf(args);
  return WRITE_SUBS.has(sub) || (sub === "stash" && args[args.indexOf("stash") + 1] !== "list") || (sub === "branch" && args.includes("--track"));
};
const where = (repo) => ({ cwd: repo.dir, on: null });
const ctx = (repo) => ({ root: repo.dir, on: null });
const hasConfig = (args, setting) => args.some((a, i) => a === "-c" && args[i + 1] === setting && i < args.indexOf(subOf(args)));
const ONE = "one\ntwo\nthree\n";

// A repo whose file a.txt has the same bytes and an old time: a plain `git status` would refresh the index and write it.
function staleRepo() {
  const repo = makeRepo({ files: { "a.txt": ONE, "b.txt": "b\n" }, commit: true });
  utimesSync(join(repo.dir, "a.txt"), new Date(2001, 1, 1), new Date(2001, 1, 1));
  repo.put("b.txt", "b edited\n");
  return repo;
}

// ---- AC-MOD-7: a poll never writes ----

test("AC-MOD-7 readGit runs no git write; every git call is quiet (--no-optional-locks) and every diff has -c diff.autoRefreshIndex=false", async () => {
  const repo = staleRepo();
  const out = await read.readGit(repo.io, where(repo));
  assert.equal(out.state, "ready");
  const calls = gitCalls(repo);
  assert.ok(calls.length >= 4, "status, refs, remotes, history and more are read");
  assert.deepEqual(calls.filter(isWrite), []);
  for (const args of calls) {
    if (subOf(args) !== "rev-parse") assert.ok(args.includes("--no-optional-locks"), args.join(" "));
    if (subOf(args) === "diff") assert.ok(hasConfig(args, "diff.autoRefreshIndex=false"), args.join(" "));
  }
});

test("AC-MOD-7 every read leaves the index file byte for byte the same, with a file whose stat is stale", async () => {
  const repo = staleRepo();
  const head = repo.head();
  const commit = { hash: head, parents: [], author: "a", email: "a", at: null, subject: "base" };
  const before = repo.indexBytes();
  await read.readGit(repo.io, where(repo));
  await read.readGit(repo.io, where(repo));
  await read.readHistory(repo.io, ctx(repo), { skip: 0, count: 10 });
  await read.readCommitFiles(repo.io, ctx(repo), commit);
  await read.readCommitPatch(repo.io, ctx(repo), commit, { path: "a.txt", from: null });
  assert.ok(repo.indexBytes().equals(before), ".git/index did not change");
  assert.deepEqual(gitCalls(repo).filter(isWrite), []);
  for (const args of gitCalls(repo).filter((a) => subOf(a) !== "rev-parse")) assert.ok(args.includes("--no-optional-locks"), args.join(" "));
});

// ---- AC-GIT-1 and AC-GIT-8: what a read gives ----

test("AC-GIT-1 readGit: state, root, snapshot (branch, HEAD, changed) and the commits of a real repo", async () => {
  const repo = makeRepo({ files: { "a.txt": ONE }, commit: true });
  repo.put("a.txt", "changed\n");
  repo.put("u.txt", "new\n");
  const out = await read.readGit(repo.io, where(repo));
  assert.equal(out.state, "ready");
  assert.equal(out.root, repo.dir);
  assert.equal(out.snap.branch, "main");
  assert.equal(out.snap.head, repo.head());
  assert.equal(out.snap.changed, 2);
  assert.deepEqual(out.commits.map((c) => [c.hash, c.subject, c.parents]), [[repo.head(), "base", []]]);
  assert.equal(out.hasMore, false);
});

test("AC-GIT-1 a read from a folder inside the repo gives the repo root", async () => {
  const repo = makeRepo({ files: { "sub/a.txt": ONE }, commit: true });
  const out = await read.readGit(repo.io, { cwd: join(repo.dir, "sub"), on: null });
  assert.equal(out.state, "ready");
  assert.equal(out.root, repo.dir);
});

test("AC-GIT-8 history: all branches in topo order with parents, so the lane graph has its input; stash commits are not history", async () => {
  const repo = makeRepo({ files: { "a.txt": ONE }, commit: true });
  repo.git("switch", "-q", "-c", "feature");
  repo.put("f.txt", "f\n");
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "feature work");
  repo.git("switch", "-q", "main");
  repo.put("m.txt", "m\n");
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "main work");
  repo.git("merge", "-q", "--no-ff", "-m", "merge feature", "feature");
  repo.put("a.txt", "dirty\n");
  repo.git("stash", "push", "-q", "-m", "wip");
  const out = await read.readGit(repo.io, where(repo));
  assert.deepEqual(out.commits.map((c) => c.subject).sort(), ["base", "feature work", "main work", "merge feature"], "no stash commit");
  assert.equal(out.commits[0].subject, "merge feature");
  assert.equal(out.commits[0].parents.length, 2);
  assert.equal(out.commits.at(-1).subject, "base");
  const seen = new Set();
  for (const c of out.commits) {
    for (const p of c.parents) assert.ok(!seen.has(p), "a parent never comes before its child (topo order)");
    seen.add(c.hash);
  }
});

test("AC-GIT-8 paging: a page of count commits says hasMore only when one more exists, also at the exact end", async () => {
  const repo = makeRepo({ files: { "a.txt": "0\n" }, commit: true });
  for (let i = 1; i <= 4; i++) { repo.put("a.txt", `${i}\n`); repo.git("commit", "-q", "-am", `c${i}`); }
  const first = await read.readGit(repo.io, where(repo), { count: 2 });
  assert.deepEqual(first.commits.map((c) => c.subject), ["c4", "c3"]);
  assert.equal(first.hasMore, true);
  const second = await read.readHistory(repo.io, ctx(repo), { skip: 2, count: 2 });
  assert.deepEqual(second.commits.map((c) => c.subject), ["c2", "c1"]);
  assert.equal(second.hasMore, true);
  const last = await read.readHistory(repo.io, ctx(repo), { skip: 4, count: 2 });
  assert.deepEqual(last.commits.map((c) => c.subject), ["base"]);
  assert.equal(last.hasMore, false);
  const exact = await read.readGit(repo.io, where(repo), { count: 5 });
  assert.equal(exact.commits.length, 5);
  assert.equal(exact.hasMore, false, "five commits in a page of five: nothing more to load");
});

// ---- Git edge cases ----

test("Git edge cases: no commits yet is ready with no commit and a null HEAD, not an error", async () => {
  const repo = makeRepo({ files: { "a.txt": ONE } });
  const out = await read.readGit(repo.io, where(repo));
  assert.equal(out.state, "ready");
  assert.deepEqual(out.commits, []);
  assert.equal(out.hasMore, false);
  assert.equal(out.snap.head, null);
  assert.equal(out.snap.branch, "main");
  assert.deepEqual(gitCalls(repo).filter(isWrite), []);
});

test("Git edge cases: a folder that is not a repo reads as norepo, no cwd as nofolder (and runs nothing)", async () => {
  const repo = makeRepo();
  const folder = scratchDir("sh-kit-plain-");
  assert.equal((await read.readGit(repo.io, { cwd: folder, on: null })).state, "norepo");
  const before = repo.calls.length;
  assert.equal((await read.readGit(repo.io, { cwd: null, on: null })).state, "nofolder");
  assert.equal(repo.calls.length, before);
});

test("Git edge cases: a git error is an error state with git's first line; a rejected exec is one too (a read never throws)", async () => {
  const repo = makeRepo({ files: { "a.txt": ONE }, commit: true });
  const failing = wrapIo(repo.io, (cmd, args) => (subOf(args) === "status" ? { code: 128, stdout: "", stderr: "fatal: index file corrupt\nsecond line\n" } : undefined));
  const out = await read.readGit(failing, where(repo));
  assert.equal(out.state, "error");
  assert.equal(out.error, "fatal: index file corrupt");
  const rejecting = wrapIo(repo.io, (cmd, args) => { if (subOf(args) === "log") throw new Error("exec died"); return undefined; });
  const out2 = await read.readGit(rejecting, where(repo));
  assert.equal(out2.state, "error");
  assert.ok(out2.error.includes("exec died"), out2.error);
});

// ---- AC-GIT-9: the files and the patch of a commit ----

const commitOf = (repo, rev = "HEAD") => {
  const [hash, ...parents] = repo.git("rev-list", "--parents", "-n", "1", rev).trim().split(" ");
  return { hash, parents, author: "a", email: "a", at: null, subject: "" };
};
const byPath = (files) => files.map((f) => [f.path, f.status, f.add, f.del, f.from]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
const lines = (body, kind) => body.hunks.flatMap((h) => h.lines).filter((l) => l.kind === kind).map((l) => l.text);

test("AC-GIT-9 readCommitFiles: modified, added, deleted and renamed files with +N −N; the total covers all", async () => {
  const repo = makeRepo({ files: { "m.txt": ONE, "gone.txt": "x\ny\n", "old.txt": "keep one\nkeep two\nkeep three\nkeep four\n" }, commit: true });
  repo.put("m.txt", "one\nTWO\nthree\nfour\n");
  repo.put("new.txt", "n1\nn2\n");
  repo.rm("gone.txt");
  repo.git("mv", "old.txt", "renamed.txt");
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "mixed");
  const out = await read.readCommitFiles(repo.io, ctx(repo), commitOf(repo));
  assert.deepEqual(byPath(out.files), [
    ["gone.txt", "deleted", 0, 2, null], ["m.txt", "modified", 2, 1, null], ["new.txt", "added", 2, 0, null], ["renamed.txt", "renamed", 0, 0, "old.txt"]]);
  assert.equal(out.count, 4);
  assert.deepEqual(out.total, { add: 4, del: 3 });
});

test("AC-GIT-9 readCommitFiles: a merge is compared with its first parent; the root commit lists its files as added; a binary file counts null", async () => {
  const repo = makeRepo({ files: { "a.txt": ONE, "bin.dat": "a\0b\n" }, commit: true });
  const root = await read.readCommitFiles(repo.io, ctx(repo), commitOf(repo));
  assert.deepEqual(byPath(root.files).map((f) => [f[0], f[1]]), [["a.txt", "added"], ["bin.dat", "added"]]);
  assert.equal(root.files.find((f) => f.path === "bin.dat").add, null);
  repo.git("switch", "-q", "-c", "feature");
  repo.put("f.txt", "f\n");
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "feature work");
  repo.git("switch", "-q", "main");
  repo.put("m.txt", "m\n");
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "main work");
  repo.git("merge", "-q", "--no-ff", "-m", "merge", "feature");
  const merge = await read.readCommitFiles(repo.io, ctx(repo), commitOf(repo));
  assert.deepEqual(merge.files.map((f) => f.path), ["f.txt"], "what the merge brought into main");
});

test("AC-GIT-9 readCommitFiles: a commit of 502 files lists the first 500 and counts all 502", async () => {
  const repo = makeRepo({ files: { "a.txt": ONE }, commit: true });
  for (let i = 0; i < 502; i++) repo.put(`many/f${String(i).padStart(3, "0")}.txt`, `${i}\n`);
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "many");
  const out = await read.readCommitFiles(repo.io, ctx(repo), commitOf(repo));
  assert.equal(out.files.length, 500);
  assert.equal(out.count, 502);
});

test("AC-GIT-9 readCommitFiles: an unknown commit gives git's first line as a notice, not a throw", async () => {
  const repo = makeRepo({ files: { "a.txt": ONE }, commit: true });
  const out = await read.readCommitFiles(repo.io, ctx(repo), { hash: "f".repeat(40), parents: [], author: "", email: "", at: null, subject: "" });
  assert.equal(typeof out.notice, "string");
  assert.ok(out.notice.length > 0);
  assert.equal(out.files, undefined);
});

test("AC-GIT-9 readCommitPatch: the unified diff of one file of the commit (lines added and removed)", async () => {
  const repo = makeRepo({ files: { "a.txt": ONE, "b.txt": "b\n" }, commit: true });
  repo.put("a.txt", "one\nTWO\nthree\n");
  repo.put("b.txt", "other\n");
  repo.git("commit", "-q", "-am", "edit");
  const body = await read.readCommitPatch(repo.io, ctx(repo), commitOf(repo), { path: "a.txt", from: null });
  assert.deepEqual(lines(body, "add"), ["TWO"]);
  assert.deepEqual(lines(body, "del"), ["two"]);
  assert.equal(lines(body, "add").includes("other"), false, "only the asked file");
});

test("AC-GIT-9 readCommitPatch: a glob in a path is read literally; a rename names the old and the new path; the root commit has a patch", async () => {
  const repo = makeRepo({ files: { "a1.txt": ONE, "a*.txt": ONE }, commit: true });
  const root = await read.readCommitPatch(repo.io, ctx(repo), commitOf(repo), { path: "a*.txt", from: null });
  assert.deepEqual(lines(root, "add"), ["one", "two", "three"]);
  repo.put("a*.txt", "star\n");
  repo.put("a1.txt", "edited\n");
  repo.git("commit", "-q", "-am", "edit");
  const star = await read.readCommitPatch(repo.io, ctx(repo), commitOf(repo), { path: "a*.txt", from: null });
  assert.deepEqual(lines(star, "add"), ["star"]);
  const long = Array.from({ length: 10 }, (_, i) => `line ${i}\n`).join("");
  repo.put("a1.txt", long);
  repo.git("commit", "-q", "-am", "long");
  repo.git("mv", "a1.txt", "moved.txt");
  repo.put("moved.txt", long.replace("line 4\n", "line FOUR\n"));
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "move and edit");
  const moved = await read.readCommitPatch(repo.io, ctx(repo), commitOf(repo), { path: "moved.txt", from: "a1.txt" });
  assert.equal(moved.notice, undefined);
  assert.deepEqual(lines(moved, "add"), ["line FOUR"]);
  assert.deepEqual(lines(moved, "del"), ["line 4"]);
});

test("AC-GIT-9 readCommitPatch: a binary file says 'Binary file, no preview'; a failing git read gives git's first line as a notice", async () => {
  const repo = makeRepo({ files: { "bin.dat": "a\0b\n" }, commit: true });
  repo.put("bin.dat", "a\0c\0\n");
  repo.git("commit", "-q", "-am", "bin");
  const bin = await read.readCommitPatch(repo.io, ctx(repo), commitOf(repo), { path: "bin.dat", from: null });
  assert.equal(bin.notice, "Binary file, no preview");
  const failing = wrapIo(repo.io, (cmd, args) => (subOf(args) === "diff-tree" ? { code: 128, stdout: "", stderr: "fatal: bad object\n" } : undefined));
  const body = await read.readCommitPatch(failing, ctx(repo), commitOf(repo), { path: "bin.dat", from: null });
  assert.equal(body.notice, "fatal: bad object");
});
