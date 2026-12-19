// D4b (AC-D4-FH-1, AC-D4-FH-2, AC-D4-READ-2, R137, R139): the pure file-history layer lib/git-file-log.js (and its byte copy in mods/sh-git) on
// REAL git output of scratch repos, and the menu rows (Files tree, Git file of the detail) that ask for it. Shapes FIXED HERE (the spec names
// only the two functions). The git commands are the ones fileLogArgs builds: `git log --follow` (named below) on real repos; no test here
// assumes another one:
//   - fileLogArgs(root, path, count, skip): [...QUIET, "--literal-pathspecs", "-C", root, "log", ..., "--", path] (QUIET of lib/changes.js
//     first). `path` is
//     RELATIVE to root and goes after "--" as ONE element, so "-rf.txt", ":(top)x", "*.txt" and a name with a newline are literal. It gives
//     null for a path that is empty, absolute, has a ".." segment or a NUL, and for a count that is not a whole number >= 1 or a skip that is
//     not a whole number >= 0 (skip may be left out: 0). git's --skip LOSES a rename that sits in the skipped part (measured: with
//     --follow, --skip=6 of a history with a rename at 5 gives nothing), so there is NO --skip: the args read the first skip + count records
//     ("-n", String(skip + count)) and THE CALLER DROPS THE FIRST `skip` of what parseFileLog gives (the tests do: `page`).
//     The log follows renames, is newest first, and a merge
//     is in it at most ONCE (a commit is never listed twice).
//   - parseFileLog(stdout) -> [{ hash, parents, author, email, at (ms | null), subject, path, from }], newest first: the commit fields as
//     parseLog gives them, `path` = the NAME THE FILE HAS IN THAT COMMIT (after it), `from` = the name it had before when that commit renamed
//     it, else null. A commit that deleted the file has the path it deleted. A merge in the list has a non-empty path too. A text that is
//     not a string, or empty, gives []; a record cut short is left out or kept, but nothing throws and the records before it are whole.
//   - Files menu (mods/sh-files/files-menu-model.js): a FILE row gets the row { id: "history", label: "History of this file", local: false }
//     right after "open-changes" and before "reveal", with every other row where it was; a folder, the root and a menu of several rows have
//     none. disabled: "Works on this Mac only" on a remote space, "Git is not in this layout" when git is not in `modules` (repo is NOT
//     looked at: Git says "not in this repo" itself), else null. historyRequest({ root, path, state, now }) is like changesRequest and gives
//     request = { id, at: now, module: "git", historyOf: <absolute path> }, commands as findRequest, or { ok: false, reason }.
//   - Git file menu (mods/sh-git/git-menu.js fileMenu, R139): the row { id: "history", label: "History of this file", disabled: null, local: false }
//     right after "open-changes" (no button on the file rows); target { path }; the request it posts is { op: "history", target }.
import "./support/repo-kit.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { makeRepo, cleanTemps } from "./support/repo-kit.js";
import { load, sameCopy, branchy, shallowClone, when, D, HOSTILE, fastImport, body } from "./support/d4b-kit.js";

after(cleanTemps);

const lib = () => load("lib/git-file-log.js");
const run = (repo, args) => repo.io.exec("git", args, {});
const hashOf = (repo) => repo.head();
const edit = (repo, path, text, iso, msg = `edit ${path}`) => { repo.put(path, text); repo.git("add", "-A"); when(iso, () => repo.git("commit", "-q", "-m", msg)); return hashOf(repo); };
// A page: the records after the first `skip` of a read that asked for skip + count.
const logOf = async (repo, path, count = 100, skip = 0) => {
  const l = await lib();
  const r = await run(repo, l.fileLogArgs(repo.dir, path, count, skip));
  assert.equal(r.code, 0, r.stderr);
  return l.parseFileLog(r.stdout).slice(skip);
};
const brief = (list) => list.map(({ hash, path, from }) => ({ hash, path, from }));
const TEN = "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n";

// ---- the copy, purity ----

test("AC-D4-FH-1 the copy in mods/sh-git is byte for byte lib/git-file-log.js, the file is pure and has the two named functions", async () => {
  assert.ok(sameCopy("git-file-log.js"));
  assert.doesNotMatch(readFileSync(new URL("../lib/git-file-log.js", import.meta.url), "utf8"), /from\s+"(herdr|gpui-kit|gpui-base)"/);
  const a = await lib(), b = await load("mods/sh-git/git-file-log.js");
  assert.equal(typeof a.fileLogArgs, "function");
  assert.equal(typeof a.parseFileLog, "function");
  assert.deepEqual(Object.keys(b).sort(), Object.keys(a).sort());
});

// ---- AC-D4-READ-2: the arguments ----

test("AC-D4-READ-2 fileLogArgs is a read: --no-optional-locks first, --literal-pathspecs, the root as ONE element after -C, the path after --", async () => {
  const { fileLogArgs } = await lib();
  for (const root of ["/r", "/with space/and\nnewline", "-x", "/q\"uote"]) {
    const args = fileLogArgs(root, "dir/a b.txt", 301, 300);
    assert.equal(args[0], "--no-optional-locks");
    assert.ok(args.includes("--literal-pathspecs"));
    assert.equal(args[args.indexOf("-C") + 1], root);
    assert.equal(args.filter((x) => x === root).length, 1);
    assert.deepEqual(args.slice(-2), ["--", "dir/a b.txt"], "the path is the last element, after --");
    assert.ok(args.every((x) => typeof x === "string"));
    assert.ok(args.includes("--follow"), "through renames");
    assert.ok(!args.some((a) => /^--(web|ext-diff|output)/.test(a)));
  }
  const count = (args) => args[args.indexOf("-n") + 1];
  assert.equal(count(fileLogArgs("/r", "a.txt", 301, 0)), "301");
  assert.equal(count(fileLogArgs("/r", "a.txt", 301, 300)), "601", "a page reads skip + count: git's --skip loses a rename in the skipped part");
  assert.ok(!fileLogArgs("/r", "a.txt", 301, 300).some((a) => String(a).startsWith("--skip")));
});

test("AC-D4-READ-2 fileLogArgs refuses what cannot be a file below the root: null for an empty, absolute or climbing path and for bad counts", async () => {
  const { fileLogArgs } = await lib();
  for (const bad of ["", "/etc/passwd", "../x", "a/../../x", "a/..", "a\0b", null, undefined, 5, {}, "."]) assert.equal(fileLogArgs("/r", bad, 10, 0), null, JSON.stringify(bad));
  for (const bad of [0, -1, 1.5, "10", NaN, null, undefined]) assert.equal(fileLogArgs("/r", "a.txt", bad, 0), null, `count ${bad}`);
  for (const bad of [-1, 1.5, "1", NaN, null]) assert.equal(fileLogArgs("/r", "a.txt", 10, bad), null, `skip ${bad}`);
  assert.ok(fileLogArgs("/r", "a.txt", 10), "the skip may be left out");
  assert.ok(fileLogArgs("/r", "-rf.txt", 10, 0), "a leading - is a name, not a refusal");
  assert.ok(fileLogArgs("/r", "..hidden/x", 10, 0), "a name that only starts with two dots is fine");
});

test("AC-D4-READ-2 a read of a file history writes nothing: the index and the work tree stay the same", async () => {
  const repo = makeRepo({ files: { "a.txt": TEN }, commit: true });
  repo.put("a.txt", `${TEN}more\n`);
  repo.put("new.txt", "n\n");
  const before = [repo.snapshot(), repo.indexBytes()];
  await logOf(repo, "a.txt");
  assert.deepEqual([repo.snapshot(), repo.indexBytes()], before);
});

// ---- the parser on real output ----

test("AC-D4-FH-1 a plain history: only the commits that touched the file, newest first, with every field of a commit", async () => {
  const repo = makeRepo({ files: {}, commit: false });
  const a = edit(repo, "f.txt", "1\n", D(1), "add f");
  edit(repo, "other.txt", "x\n", D(2), "decoy one");
  const b = edit(repo, "f.txt", "1\n2\n", D(3), "edit f");
  const decoy = edit(repo, "other.txt", "y\n", D(4), "decoy two");
  const c = edit(repo, "f.txt", "1\n2\n3\n", D(5), "edit f again");
  const list = await logOf(repo, "f.txt");
  assert.deepEqual(brief(list), [{ hash: c, path: "f.txt", from: null }, { hash: b, path: "f.txt", from: null }, { hash: a, path: "f.txt", from: null }]);
  assert.deepEqual(list[0], { hash: c, parents: [decoy], author: "Test Author", email: "author@example.com", at: Date.parse(D(5)), subject: "edit f again", path: "f.txt", from: null });
  assert.deepEqual(list[2].parents, [], "a root commit has no parent");
});

test("AC-D4-FH-1 a rename: the commits before it name the file as it was then, the rename commit names both", async () => {
  const repo = makeRepo({ files: {}, commit: false });
  const r1 = edit(repo, "old.txt", TEN, D(1), "add old");
  edit(repo, "other.txt", "x\n", D(2), "decoy");
  const r2 = edit(repo, "old.txt", `${TEN}11\n`, D(3), "edit old");
  repo.git("mv", "old.txt", "new.txt");
  when(D(4), () => repo.git("commit", "-q", "-m", "rename"));
  const r3 = hashOf(repo);
  const r4 = edit(repo, "new.txt", `${TEN}11\n12\n`, D(5), "edit new");
  assert.deepEqual(brief(await logOf(repo, "new.txt")), [
    { hash: r4, path: "new.txt", from: null }, { hash: r3, path: "new.txt", from: "old.txt" }, { hash: r2, path: "old.txt", from: null }, { hash: r1, path: "old.txt", from: null },
  ]);
});

test("AC-D4-FH-1 a rename that also edits (not a pure rename), then more edits: the chain of names holds across two renames", async () => {
  const repo = makeRepo({ files: {}, commit: false });
  const a = edit(repo, "one.txt", TEN, D(1), "add");
  repo.git("mv", "one.txt", "two.txt");
  repo.put("two.txt", TEN.replace("5\n", "five\n"));
  repo.git("add", "-A");
  when(D(2), () => repo.git("commit", "-q", "-m", "rename and edit"));
  const b = hashOf(repo);
  const c = edit(repo, "two.txt", `${TEN.replace("5\n", "five\n")}11\n`, D(3), "edit two");
  repo.git("mv", "two.txt", "three.txt");
  when(D(4), () => repo.git("commit", "-q", "-m", "rename again"));
  const d = hashOf(repo);
  assert.deepEqual(brief(await logOf(repo, "three.txt")), [
    { hash: d, path: "three.txt", from: "two.txt" }, { hash: c, path: "two.txt", from: null }, { hash: b, path: "two.txt", from: "one.txt" }, { hash: a, path: "one.txt", from: null },
  ]);
});

test("AC-D4-FH-1 pages: count and skip join to the whole history, also when a rename sits at the edge of a page", async () => {
  const repo = makeRepo({ files: {}, commit: false });
  edit(repo, "old.txt", TEN, D(1), "a");
  edit(repo, "old.txt", `${TEN}11\n`, D(2), "b");
  repo.git("mv", "old.txt", "mid.txt");
  when(D(3), () => repo.git("commit", "-q", "-m", "c rename"));
  for (let i = 4; i <= 7; i++) edit(repo, "mid.txt", `${TEN}11\n${"x\n".repeat(i)}`, D(i), `edit ${i}`);
  const whole = await logOf(repo, "mid.txt", 100, 0);
  assert.equal(whole.length, 7);
  for (const size of [1, 2, 3, 4]) {
    const joined = [];
    for (let skip = 0; skip < 7; skip += size) joined.push(...await logOf(repo, "mid.txt", size, skip));
    assert.deepEqual(joined, whole, `pages of ${size}`);
  }
  assert.deepEqual(await logOf(repo, "mid.txt", 5, 7), [], "a page past the end is empty");
  assert.deepEqual([whole[4].path, whole[4].from, whole[5].path, whole[6].path], ["mid.txt", "old.txt", "old.txt", "old.txt"], "the rename names both, the commits before it the old name");
});

test("AC-D4-FH-1 a deleted file: its history is still there, the deleting commit first, and it names the file it deleted", async () => {
  const repo = makeRepo({ files: {}, commit: false });
  const a = edit(repo, "gone.txt", "1\n", D(1), "add");
  const b = edit(repo, "gone.txt", "1\n2\n", D(2), "edit");
  repo.git("rm", "-q", "gone.txt");
  when(D(3), () => repo.git("commit", "-q", "-m", "delete"));
  const c = hashOf(repo);
  edit(repo, "after.txt", "x\n", D(4), "after");
  assert.deepEqual(brief(await logOf(repo, "gone.txt")), [{ hash: c, path: "gone.txt", from: null }, { hash: b, path: "gone.txt", from: null }, { hash: a, path: "gone.txt", from: null }]);
});

test("AC-D4-FH-1 a merge in the history of a file is listed once at most, with a path; the commits on both sides are all there, newest first", async () => {
  const repo = makeRepo({ files: {}, commit: false });
  const m0 = edit(repo, "m.txt", TEN, D(1), "m0");
  repo.git("checkout", "-q", "-b", "side");
  const s1 = edit(repo, "m.txt", TEN.replace("1\n", "one\n"), D(3), "side edit");
  repo.git("checkout", "-q", "main");
  const a1 = edit(repo, "m.txt", TEN.replace("10\n", "ten\n"), D(4), "main edit");
  when(D(5), () => repo.git("merge", "-q", "--no-ff", "-m", "merge side", "side"));
  const merge = hashOf(repo);
  const list = await logOf(repo, "m.txt");
  const hashes = list.map((r) => r.hash);
  assert.equal(new Set(hashes).size, hashes.length, "no commit twice");
  for (const h of [m0, s1, a1]) assert.ok(hashes.includes(h));
  assert.ok(list.every((r) => r.path === "m.txt"), JSON.stringify(brief(list)));
  assert.deepEqual(hashes, [...hashes].sort((x, y) => list.find((r) => r.hash === y).at - list.find((r) => r.hash === x).at), "newest first");
  assert.equal(hashes.filter((h) => h === merge).length <= 1, true);
  const pages = [...await logOf(repo, "m.txt", 2, 0), ...await logOf(repo, "m.txt", 2, 2), ...await logOf(repo, "m.txt", 2, 4)];
  assert.deepEqual(pages, list, "pages of a history with a merge join to the whole");
});

test("AC-D4-FH-1 a history that has the file only on a side branch not merged: the branch the log reaches decides, nothing is invented", async () => {
  const repo = makeRepo({ files: {}, commit: false });
  const h = branchy(repo);
  const onFeat = brief(await logOf(repo, "f.txt"));
  assert.ok(onFeat.every((r) => r.path === "f.txt"));
  assert.ok(onFeat.length === 0 || onFeat.some((r) => r.hash === h.f1), "either nothing (HEAD does not reach it) or the commit that added it");
});

// ---- hostile names ----

test("AC-D4-READ-2 hostile file names are taken literally: -rf, spaces, quotes, a newline, :(top), a glob, a tab, $( ), unicode", async () => {
  const repo = makeRepo({ files: {}, commit: false });
  repo.put("a.txt", "decoy\n"); repo.put("x.txt", "decoy\n");
  repo.git("add", "-A");
  when(D(1), () => repo.git("commit", "-q", "-m", "decoys"));
  const expected = {};
  HOSTILE.forEach((name, i) => {
    const one = edit(repo, name, body(name), D(2 + i * 3), `add ${i}`);
    edit(repo, i % 2 ? "a.txt" : "x.txt", `decoy ${i}\n`, D(3 + i * 3), `decoy ${i}`);
    const two = edit(repo, name, `${body(name)}more\n`, D(4 + i * 3), `edit ${i}`);
    expected[name] = [two, one];
  });
  for (const name of HOSTILE) {
    const list = await logOf(repo, name);
    assert.deepEqual(brief(list), [{ hash: expected[name][0], path: name, from: null }, { hash: expected[name][1], path: name, from: null }], JSON.stringify(name));
  }
});

test("AC-D4-READ-2 hostile text in a commit is data: control characters, quotes, an ANSI code and a leading dash in the subject, the author, a file in a folder", async () => {
  const repo = makeRepo({ files: {}, commit: false });
  const subject = "s \u0001 \u001b[31mred\u001b[0m \"q\" 'x' $(rm -rf /) `y` %s\t-tab";
  repo.put("dir with space/-x.txt", "1\n");
  repo.git("add", "-A");
  when(D(1), () => repo.git("commit", "-q", "-m", subject, "--author", "Q \"Quote\" <q@example.com>"));
  const hash = hashOf(repo);
  const [rec] = await logOf(repo, "dir with space/-x.txt");
  assert.equal(rec.hash, hash);
  assert.equal(rec.path, "dir with space/-x.txt");
  assert.equal(rec.subject, repo.git("log", "-1", "--format=%s").replace(/\n$/, ""));
  assert.ok(rec.subject.includes("\u001b[31m"), "the code is kept as text; drawing it is the view's business");
  assert.equal(rec.author, repo.git("log", "-1", "--format=%an").replace(/\n$/, ""), "the name as git prints it (it trims quotes at the ends)");
  assert.equal(rec.email, "q@example.com");
});

// ---- not in the history, shallow, garbage ----

test("AC-D4-FH-2 a file git does not know yet, and a path no commit ever had, give an empty list and no error", async () => {
  const repo = makeRepo({ files: { "a.txt": "1\n" }, commit: true });
  repo.put("fresh.txt", "new\n");
  assert.deepEqual(await logOf(repo, "fresh.txt"), []);
  assert.deepEqual(await logOf(repo, "never/was/here.txt"), []);
  repo.git("add", "fresh.txt");
  assert.deepEqual(await logOf(repo, "fresh.txt"), [], "staged is not committed");
});

test("AC-D4-FH-2 a file inside a nested repo is not in the history of the repo around it", async () => {
  const repo = makeRepo({ files: { "a.txt": "1\n" }, commit: true });
  const inner = repo.nested("inner");
  execFileSync("git", ["-C", inner, "init", "-q", "-b", "main"]);
  repo.put("inner/in.txt", "1\n");
  execFileSync("git", ["-C", inner, "add", "-A"]);
  when(D(1), () => execFileSync("git", ["-C", inner, "commit", "-q", "-m", "inner"]));
  assert.deepEqual(await logOf(repo, "inner/in.txt"), []);
});

test("AC-D4-FH-1 a shallow clone: the history is cut at the boundary, the boundary commit is listed with its path, nothing throws", async () => {
  const repo = makeRepo({ files: {}, commit: false });
  const h = branchy(repo);
  const dir = shallowClone(repo, 1);
  const list = await logOf({ dir, io: repo.io }, "a.txt");
  assert.deepEqual(brief(list), [{ hash: h.c5, path: "a.txt", from: null }]);
});

test("AC-D4-FH-1 many commits: 320 touches of a file page as 300 + 20 (a page and one more tells whether there is more)", async () => {
  const repo = makeRepo({ files: {}, commit: false });
  const lines = [];
  for (let i = 1; i <= 320; i++) lines.push(`commit refs/heads/main\nmark :${i}\ncommitter T <t@example.com> ${1700000000 + i} +0000\ndata ${`c${i}`.length}\nc${i}\n${i > 1 ? `from :${i - 1}\n` : ""}M 644 inline f.txt\ndata ${String(i).length}\n${i}\n`);
  fastImport(repo, `${lines.join("\n")}\n`);
  const first = await logOf(repo, "f.txt", 301, 0);
  assert.equal(first.length, 301);
  assert.equal(first[0].subject, "c320");
  const rest = await logOf(repo, "f.txt", 301, 300);
  assert.equal(rest.length, 20);
  assert.equal(rest.at(-1).subject, "c1");
  assert.equal(new Set([...first.slice(0, 300), ...rest].map((r) => r.hash)).size, 320);
});

test("AC-D4-FH-1 the parser gives [] for what is not a log and never throws; a cut text keeps the whole records before the cut", async () => {
  const { parseFileLog } = await lib();
  for (const junk of [undefined, null, 5, {}, [], "", "garbage", "\n", "\0\0\0", "\u0001", "abc\0def"]) assert.deepEqual(parseFileLog(junk), [], JSON.stringify(junk));
  const repo = makeRepo({ files: {}, commit: false });
  edit(repo, "f.txt", TEN, D(1), "one");
  edit(repo, "f.txt", `${TEN}11\n`, D(2), "two");
  repo.git("mv", "f.txt", "g.txt");
  when(D(3), () => repo.git("commit", "-q", "-m", "three"));
  edit(repo, "g.txt", `${TEN}11\n12\n`, D(4), "four");
  const l = await lib(), r = await run(repo, l.fileLogArgs(repo.dir, "g.txt", 100, 0));
  const whole = parseFileLog(r.stdout);
  assert.equal(whole.length, 4);
  for (let cut = 0; cut < r.stdout.length; cut += 7) {
    const part = parseFileLog(r.stdout.slice(0, cut));
    assert.ok(Array.isArray(part));
    assert.ok(part.every((x) => /^[0-9a-f]{40}$/.test(x.hash)), `cut ${cut}`);
    const k = Math.max(0, part.length - 1);
    assert.deepEqual(part.slice(0, k), whole.slice(0, k), `cut ${cut}: the records before the last are whole`);
  }
});

// ---- the Files tree menu: the row and the request (R137) ----

const menu = () => load("mods/sh-files/files-menu-model.js");
const ROOT = "/work/proj";
const ALL = ["files", "search", "changes", "git", "vault"];
const FILE = { path: "src/a.js", dir: false };
const build = async (row, extra = {}) => (await menu()).treeMenu({ row, root: ROOT, remote: false, picked: [], modules: ALL, repo: true, changed: true, ...extra });
const ids = (out) => out.items.map((i) => i.id);
const BEFORE = ["open-window", "open-with", "open-changes", "reveal", "new-file", "new-folder", "duplicate", "copy", "paste", "copy-path", "copy-relative", "rename", "delete"];

test("AC-D4-FH-1 the Files menu of a file has History of this file right after Open in Changes; every other row is where it was", async () => {
  const out = await build(FILE);
  assert.equal(ids(out)[ids(out).indexOf("open-changes") + 1], "history");
  assert.deepEqual(ids(out).filter((id) => id !== "history"), BEFORE);
  const row = out.items.find((i) => i.id === "history");
  assert.equal(row.label, "History of this file");
  assert.equal(row.disabled ?? null, null);
  assert.equal(Boolean(row.local), false, "it posts a request, the popup does not do it");
  assert.deepEqual(out.target, { path: "src/a.js", dir: false });
});

test("AC-D4-FH-1 a folder, the root and a menu of several rows have no History row", async () => {
  for (const row of [{ path: "src", dir: true }, { path: "", dir: true, root: true }]) assert.ok(!ids(await build(row)).includes("history"), row.path || "root");
  const picked = [{ path: "a.js", dir: false }, { path: "b.js", dir: false }];
  assert.ok(!ids(await build(picked[0], { picked })).includes("history"));
});

test("AC-D4-FH-1 the History row is dimmed with its reason: not on a remote space, not when Git is not in the layout; a missing repo does not dim it", async () => {
  const find = (out) => out.items.find((i) => i.id === "history");
  assert.equal(find(await build(FILE, { remote: true })).disabled, "Works on this Mac only");
  assert.equal(find(await build(FILE, { modules: ["files", "search", "changes", "vault"] })).disabled, "Git is not in this layout");
  assert.equal(find(await build(FILE, { repo: false, changed: false })).disabled ?? null, null);
  assert.equal(find(await build(FILE, { modules: undefined })).disabled ?? null, null, "no list of modules: nothing known to be missing");
  const out = await build(FILE, { modules: ["files", "search", "changes", "vault"] });
  assert.ok(out.items.filter((i) => i.id !== "history" && i.id !== "open-changes").every((i) => !i.disabled), "only its own row is dimmed");
});

// R139: in the Git detail the same row sits in the menu of a file (mods/sh-git/git-menu.js fileMenu, the builder D4a tests in git-d4-model).
const gitMenu = () => load("mods/sh-git/git-menu.js");

test("AC-D4-FH-1 R139 the Git file menu has the row History of this file right after Open in Changes; it posts a request and is never dimmed by the other modules", async () => {
  const { fileMenu } = await gitMenu();
  const out = fileMenu({ root: ROOT, path: "src/a.js", changed: true, modules: ALL });
  const list = ids(out);
  assert.equal(list[list.indexOf("open-changes") + 1], "history");
  assert.deepEqual(list.filter((id) => id !== "history"), ["copy-path", "open-files", "open-changes"], "every other row is where it was");
  const row = out.items.find((i) => i.id === "history");
  assert.equal(row.label, "History of this file");
  assert.equal(row.disabled ?? null, null);
  assert.equal(Boolean(row.local), false, "it posts a request, the popup does not do it");
  assert.deepEqual(out.target, { path: "src/a.js" });
  const dim = fileMenu({ root: ROOT, path: "src/a.js", changed: false, modules: ["git"] }).items.find((i) => i.id === "history");
  assert.equal(dim.disabled ?? null, null, "no changes, no Files and no Changes in the layout: Git can still show the history");
});

const STATE = (extra = {}) => ({ hidden: false, active: "files", modules: ALL, full: false, ...extra });
const NOW = 1_800_000_000_000;

test("AC-D4-FH-1 historyRequest: one request for Git with the absolute path of the file, fresh, and the route to Git", async () => {
  const m = await menu(), { routeModule } = await load("mods/sh-files/panel.js");
  const out = m.historyRequest({ root: ROOT, path: "src/a b.js", state: STATE(), now: NOW });
  assert.equal(out.ok, true);
  assert.deepEqual(Object.keys(out.request).sort(), ["at", "historyOf", "id", "module"]);
  assert.equal(out.request.module, "git");
  assert.equal(out.request.historyOf, `${ROOT}/src/a b.js`);
  assert.equal(out.request.at, NOW);
  assert.ok(typeof out.request.id === "string" && out.request.id.length > 0);
  assert.deepEqual(out.commands, routeModule(STATE(), "git", null));
  assert.ok(out.commands.length > 0);
  const again = m.historyRequest({ root: ROOT, path: "src/a b.js", state: STATE(), now: NOW });
  assert.notEqual(again.request.id, out.request.id, "every request has its own id");
  assert.deepEqual(m.historyRequest({ root: ROOT, path: "a.js", state: STATE({ active: "git" }), now: NOW }).commands, [], "Git is shown already");
});

test("AC-D4-FH-1 historyRequest refuses with a reason: Git not in the layout, a path outside the folder, no time", async () => {
  const m = await menu();
  const no = (args) => { const out = m.historyRequest({ root: ROOT, path: "a.js", state: STATE(), now: NOW, ...args }); assert.equal(out.ok, false); assert.equal(out.request, undefined); return out.reason; };
  assert.equal(no({ state: STATE({ modules: ["files", "search"] }) }), "Git is not in this layout");
  for (const path of ["/etc/passwd", "../x", "a/../../x", "a\0b", 7, null]) assert.equal(no({ path }), "That item is outside the folder shown", JSON.stringify(path));
  assert.ok(no({ now: undefined }));
});
