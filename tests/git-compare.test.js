// D4b (AC-D4-CMP-1, AC-D4-CMP-2, AC-D4-READ-2, R136): the pure compare layer lib/git-compare.js and its byte copy mods/sh-git/git-compare.js.
// The spec names: orderPair, baseOf, ancestorArgs, mergeBaseArgs, defaultBranchArgs, countArgs "and their parsers". Shapes FIXED HERE:
//   - every builder gives [...QUIET, "-C", root, ...] (QUIET of lib/changes.js, "--no-optional-locks" first; root is ONE element) and takes
//     FULL hashes only (40 or 64 hex digits); any other value (a flag, "HEAD", a short hash, a name, a hash with a newline) gives null, so
//     nothing that looks like a flag or a pathspec reaches git. Parsers never throw and give null for anything they do not understand.
//   - ancestorArgs(root, a, b): "is a an ancestor of b" (git merge-base --is-ancestor); parseAncestor({ code }) -> true (exit 0), false
//     (exit 1), null (any other exit, no result, an exec that threw: git does not know one of the commits, e.g. beyond a shallow cut).
//   - mergeBaseArgs(root, a, b) (git merge-base a b); parseMergeBase(stdout) -> the hash (one line) or null (no output: no common commit, also
//     in a shallow clone).
//   - countArgs(root, from, to) (git rev-list --count from..to): the commits `to` has and `from` has not; parseCount(stdout) -> a whole number
//     >= 0 or null. For a chain c1..c5, from c1 to c4 it is 3.
//   - defaultBranchArgs(root) (git symbolic-ref refs/remotes/origin/HEAD): reads what origin/HEAD points to; parseDefaultBranch(stdout) -> the FULL ref ("refs/remotes/origin/main") or
//     null (no output, a ref that is not below refs/remotes/origin/, more than one line).
//   - orderPair(a, b, { aInB, bInA }): a and b are { hash, at (ms | null) }; aInB: a is an ancestor of b; bInA: the other way (true, false
//     or null for "not known", which counts as false). -> { from, to, separate } with HASHES, or null when a and b are the same commit.
//     An ancestor is `from`; with neither, the older by date is `from` and separate is true; equal or missing dates keep the order given.
//   - baseOf({ refs, head }): refs = the snapshot's refs ({ full, name, kind, sha }), head = the full ref origin/HEAD points to, or null.
//     -> { name, full, sha } | null. Order (R136): head when it is one of the refs, else refs/heads/main, refs/remotes/origin/main,
//     refs/heads/master, refs/remotes/origin/master. `name` is the snapshot's name ("main", "origin/main"). Tags and other remotes never count.
import "./support/repo-kit.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { makeRepo, cleanTemps, scratchDir } from "./support/repo-kit.js";
import { load, sameCopy, chain, branchy, orphan, shallowClone } from "./support/d4b-kit.js";

after(cleanTemps);

const lib = () => load("lib/git-compare.js");
const run = (repo, args) => repo.io.exec("git", args, {});
const H = (c) => String(c).padStart(40, "0");
const freeze = (v) => { if (v && typeof v === "object" && !Object.isFrozen(v)) { Object.freeze(v); for (const k of Object.keys(v)) freeze(v[k]); } return v; };
const EXPORTS = ["orderPair", "baseOf", "ancestorArgs", "parseAncestor", "mergeBaseArgs", "parseMergeBase", "defaultBranchArgs", "parseDefaultBranch", "countArgs", "parseCount"];
const BAD = ["--upload-pack=touch x", "-n", "HEAD", "main", "abc1234", "a".repeat(39), `${"a".repeat(40)}\n`, "g".repeat(40), `${"a".repeat(40)} `, "", null, undefined, 7, {}];

// ---- the copy, purity, the exports ----

test("AC-D4-CMP-1 the copy in mods/sh-git is byte for byte lib/git-compare.js, the file is pure and has the named exports", async () => {
  assert.ok(sameCopy("git-compare.js"), "the copies differ");
  assert.doesNotMatch(readFileSync(new URL("../lib/git-compare.js", import.meta.url), "utf8"), /from\s+"(herdr|gpui-kit|gpui-base)"/);
  const a = await lib(), b = await load("mods/sh-git/git-compare.js");
  for (const name of EXPORTS) assert.equal(typeof a[name], "function", name);
  assert.deepEqual(Object.keys(b).sort(), Object.keys(a).sort());
});

test("AC-D4-CMP-1 main.js does not grow past 600 lines", () => {
  const lines = readFileSync(new URL("../mods/sh-git/main.js", import.meta.url), "utf8").trimEnd().split("\n").length;
  assert.ok(lines <= 600, `main.js has ${lines} lines`);
});

// ---- AC-D4-READ-2: arguments ----

test("AC-D4-READ-2 every builder is a read: --no-optional-locks first, then -C and the root as ONE element, whatever the root holds", async () => {
  const l = await lib(), { QUIET } = await load("lib/changes.js"), a = H(1), b = H(2);
  assert.equal(QUIET[0], "--no-optional-locks");
  for (const root of ["/r", "/with space/and\nnewline", "-x", "/q\"uote", ":(top)x", "/*glob"]) {
    for (const args of [l.ancestorArgs(root, a, b), l.mergeBaseArgs(root, a, b), l.defaultBranchArgs(root), l.countArgs(root, a, b)]) {
      assert.ok(Array.isArray(args) && args.every((x) => typeof x === "string"));
      assert.deepEqual(args.slice(0, QUIET.length + 2), [...QUIET, "-C", root], root);
      assert.equal(args.filter((x) => x === root).length, 1, "the root is named once");
    }
  }
});

test("AC-D4-READ-2 the builders take full hashes only: a flag, a name, a short hash or a hash with a newline gives null", async () => {
  const l = await lib(), ok = H(3);
  for (const bad of BAD) {
    assert.equal(l.ancestorArgs("/r", bad, ok), null, `ancestor a: ${JSON.stringify(bad)}`);
    assert.equal(l.ancestorArgs("/r", ok, bad), null);
    assert.equal(l.mergeBaseArgs("/r", bad, ok), null);
    assert.equal(l.mergeBaseArgs("/r", ok, bad), null);
    assert.equal(l.countArgs("/r", bad, ok), null);
    assert.equal(l.countArgs("/r", ok, bad), null);
  }
  assert.ok(l.ancestorArgs("/r", "f".repeat(64), "0".repeat(64)), "a 64 digit hash is fine");
  assert.equal(l.ancestorArgs("/r", "F".repeat(40), ok), null, "upper case is not a git hash");
});

test("AC-D4-READ-2 no builder changes the repo: the index and the work tree are the same after every read, a scratch repo with changes in it", async () => {
  const repo = makeRepo({ files: { "a.txt": "x\n" }, commit: true });
  const hashes = branchy(repo);
  repo.put("a.txt", "changed\n");
  repo.put("new.txt", "n\n");
  const l = await lib(), before = [repo.snapshot(), repo.indexBytes()];
  for (const args of [l.ancestorArgs(repo.dir, hashes.c1, hashes.c4), l.mergeBaseArgs(repo.dir, hashes.f2, hashes.c5), l.defaultBranchArgs(repo.dir), l.countArgs(repo.dir, hashes.c1, hashes.c5)]) {
    await run(repo, args);
  }
  assert.deepEqual([repo.snapshot(), repo.indexBytes()], before);
});

// ---- ancestry, merge base, count: on real git output ----

test("AC-D4-CMP-1 ancestry on a chain: the parent is an ancestor of the child, never the other way; a commit is an ancestor of itself", async () => {
  const l = await lib(), repo = makeRepo({ files: {}, commit: false }), h = chain(repo);
  const is = async (a, b) => l.parseAncestor(await run(repo, l.ancestorArgs(repo.dir, a, b)));
  assert.equal(await is(h.c1, h.c4), true);
  assert.equal(await is(h.c4, h.c1), false);
  assert.equal(await is(h.c3, h.c3), true);
});

test("AC-D4-CMP-1 ancestry of two lines: neither is an ancestor of the other; a merge base exists; unrelated histories have none", async () => {
  const l = await lib(), repo = makeRepo({ files: {}, commit: false }), h = branchy(repo), lone = orphan(repo);
  const is = async (a, b) => l.parseAncestor(await run(repo, l.ancestorArgs(repo.dir, a, b)));
  assert.equal(await is(h.f2, h.c5), false);
  assert.equal(await is(h.c5, h.f2), false);
  const base = async (a, b) => l.parseMergeBase((await run(repo, l.mergeBaseArgs(repo.dir, a, b))).stdout);
  assert.equal(await base(h.f2, h.c5), h.c3, "feat left main at c3");
  assert.equal(await base(h.c5, h.f2), h.c3, "the order does not matter");
  assert.equal(await base(h.c2, h.c5), h.c2, "an ancestor is its own base");
  assert.equal(await base(h.c5, lone), null, "unrelated histories");
  assert.equal(await is(lone, h.c5), false);
});

test("AC-D4-CMP-1 a hash git does not have gives null, not false: ancestry is not known", async () => {
  const l = await lib(), repo = makeRepo({ files: {}, commit: false }), h = chain(repo);
  const r = await run(repo, l.ancestorArgs(repo.dir, h.c1, "e".repeat(40)));
  assert.notEqual(r.code, 0);
  assert.equal(l.parseAncestor(r), null);
  assert.equal(l.parseMergeBase((await run(repo, l.mergeBaseArgs(repo.dir, h.c1, "e".repeat(40)))).stdout), null);
});

test("AC-D4-CMP-1 a shallow clone: a commit beyond the cut is unknown (null), the merge base of what it has may be missing; nothing throws", async () => {
  const l = await lib(), repo = makeRepo({ files: {}, commit: false }), h = branchy(repo);
  const dir = shallowClone(repo, 1);
  const clone = { dir, io: repo.io };
  assert.equal(execFileSync("git", ["-C", dir, "rev-parse", "--is-shallow-repository"], { encoding: "utf8" }).trim(), "true");
  const tip = execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  assert.equal(tip, h.c5);
  assert.equal(l.parseAncestor(await run(clone, l.ancestorArgs(dir, h.c1, tip))), null, "c1 is not in the clone");
  assert.equal(l.parseMergeBase((await run(clone, l.mergeBaseArgs(dir, h.c1, tip))).stdout), null);
  assert.equal(l.parseAncestor(await run(clone, l.ancestorArgs(dir, tip, tip))), true);
  const count = l.parseCount((await run(clone, l.countArgs(dir, tip, tip))).stdout);
  assert.equal(count, 0);
});

test("AC-D4-CMP-1 the count is from..to: the commits `to` has and `from` has not", async () => {
  const l = await lib(), repo = makeRepo({ files: {}, commit: false }), h = branchy(repo);
  const n = async (a, b) => l.parseCount((await run(repo, l.countArgs(repo.dir, a, b))).stdout);
  assert.equal(await n(h.c1, h.c4), 3);
  assert.equal(await n(h.c4, h.c4), 0);
  assert.equal(await n(h.c3, h.f2), 2, "feat adds two commits to c3");
  assert.equal(await n(h.c4, h.c1), 0, "nothing the other way");
  assert.equal(await n(h.f2, h.c5), 2, "main has c4 and c5 that feat has not; c3 is common");
});

test("AC-D4-CMP-1 the parsers give null for what they do not understand, and never throw", async () => {
  const l = await lib();
  for (const junk of [undefined, null, 5, {}, [], "", "garbage", "abc", "12 13", "-1", "1.5", "0x10", `${"a".repeat(40)}\n${"b".repeat(40)}\n`, "a".repeat(41)]) {
    assert.equal(l.parseCount(junk), null, `count ${JSON.stringify(junk)}`);
    assert.equal(l.parseMergeBase(junk), null, `base ${JSON.stringify(junk)}`);
  }
  assert.equal(l.parseCount("0\n"), 0);
  assert.equal(l.parseCount("12\n"), 12);
  assert.equal(l.parseMergeBase(`${"a".repeat(40)}\n`), "a".repeat(40));
  assert.equal(l.parseMergeBase(`${"a".repeat(64)}\n`), "a".repeat(64));
  for (const r of [undefined, null, {}, { code: "0" }, { code: 2 }, { code: 128 }, { code: -1 }, { code: undefined }, 0]) assert.equal(l.parseAncestor(r), null, JSON.stringify(r));
  assert.equal(l.parseAncestor({ code: 0, stdout: "" }), true);
  assert.equal(l.parseAncestor({ code: 1 }), false);
  for (const junk of [undefined, null, 5, {}, "", "main", "refs/heads/main\n", "refs/remotes/upstream/main\n", "refs/remotes/origin\n", "refs/remotes/origin/\n",
    "refs/remotes/origin/main\nrefs/remotes/origin/dev\n", "refs/tags/x\n", "refs/remotes/originx/main\n"]) {
    assert.equal(l.parseDefaultBranch(junk), null, `default ${JSON.stringify(junk)}`);
  }
  assert.equal(l.parseDefaultBranch("refs/remotes/origin/main\n"), "refs/remotes/origin/main");
  assert.equal(l.parseDefaultBranch("refs/remotes/origin/feature/x y\n"), "refs/remotes/origin/feature/x y", "a name with a slash or a space is data");
});

// ---- the default branch: on a real clone ----

test("AC-D4-CMP-2 origin/HEAD of a real clone is read as the full ref; a repo with no origin says nothing; a moved origin/HEAD follows", async () => {
  const l = await lib(), repo = makeRepo({ files: {}, commit: false });
  branchy(repo);
  assert.equal(l.parseDefaultBranch((await run(repo, l.defaultBranchArgs(repo.dir))).stdout), null, "no origin");
  const clone = join(scratchDir("d4b-clone-"), "clone");
  execFileSync("git", ["clone", "-q", "--no-local", `file://${repo.dir}`, clone], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const inClone = { dir: clone, io: repo.io };
  assert.equal(l.parseDefaultBranch((await run(inClone, l.defaultBranchArgs(clone))).stdout), "refs/remotes/origin/main");
  execFileSync("git", ["-C", clone, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/feat"]);
  assert.equal(l.parseDefaultBranch((await run(inClone, l.defaultBranchArgs(clone))).stdout), "refs/remotes/origin/feat");
});

// ---- orderPair ----

test("AC-D4-CMP-1 orderPair: an ancestor is `from`, in either order of the arguments; the hashes come back, never the objects", async () => {
  const { orderPair } = await lib(), old = { hash: H(1), at: 1000 }, young = { hash: H(2), at: 2000 };
  assert.deepEqual(orderPair(old, young, { aInB: true, bInA: false }), { from: H(1), to: H(2), separate: false });
  assert.deepEqual(orderPair(young, old, { aInB: false, bInA: true }), { from: H(1), to: H(2), separate: false });
  assert.deepEqual(orderPair(young, old, { aInB: true, bInA: false }), { from: H(2), to: H(1), separate: false }, "a clock that lies: the ancestry wins over the dates");
});

test("AC-D4-CMP-1 orderPair: with neither an ancestor of the other, the older by date is `from` and it is a separate line", async () => {
  const { orderPair } = await lib(), old = { hash: H(1), at: 1000 }, young = { hash: H(2), at: 2000 };
  assert.deepEqual(orderPair(old, young, { aInB: false, bInA: false }), { from: H(1), to: H(2), separate: true });
  assert.deepEqual(orderPair(young, old, { aInB: false, bInA: false }), { from: H(1), to: H(2), separate: true });
  assert.deepEqual(orderPair(young, old, { aInB: null, bInA: null }), { from: H(1), to: H(2), separate: true }, "not known counts as no");
  assert.deepEqual(orderPair(young, old, {}), { from: H(1), to: H(2), separate: true }, "no answer at all");
  assert.deepEqual(orderPair({ hash: H(1), at: 5 }, { hash: H(2), at: 5 }, { aInB: false, bInA: false }), { from: H(1), to: H(2), separate: true }, "same date: the order given");
  assert.deepEqual(orderPair({ hash: H(2), at: null }, { hash: H(1), at: 5 }, { aInB: false, bInA: false }), { from: H(2), to: H(1), separate: true }, "no date: the order given");
  assert.deepEqual(orderPair({ hash: H(2), at: 0 }, { hash: H(1), at: 5 }, { aInB: false, bInA: false }), { from: H(2), to: H(1), separate: true }, "a date of 0 is a date");
});

test("AC-D4-CMP-1 orderPair: the same commit is no pair; the input is never changed", async () => {
  const { orderPair } = await lib();
  assert.equal(orderPair({ hash: H(1), at: 1 }, { hash: H(1), at: 1 }, { aInB: true, bInA: true }), null);
  const a = freeze({ hash: H(1), at: 1 }), b = freeze({ hash: H(2), at: 2 }), rel = freeze({ aInB: true, bInA: false });
  assert.doesNotThrow(() => orderPair(a, b, rel));
});

test("AC-D4-CMP-1 orderPair on real git: the ancestry and the dates of a real repo give the pair of R136", async () => {
  const l = await lib(), repo = makeRepo({ files: {}, commit: false }), h = branchy(repo), lone = orphan(repo);
  const at = (hash) => Number(repo.git("log", "-1", "--format=%ct", hash).trim()) * 1000;
  const pair = async (x, y) => {
    const [xy, yx] = await Promise.all([run(repo, l.ancestorArgs(repo.dir, x, y)), run(repo, l.ancestorArgs(repo.dir, y, x))]);
    return l.orderPair({ hash: x, at: at(x) }, { hash: y, at: at(y) }, { aInB: l.parseAncestor(xy), bInA: l.parseAncestor(yx) });
  };
  assert.deepEqual(await pair(h.c4, h.c1), { from: h.c1, to: h.c4, separate: false });
  assert.deepEqual(await pair(h.f2, h.c5), { from: h.c5, to: h.f2, separate: true }, "c5 (2024-01-05) is older than f2 (2024-01-11)");
  assert.deepEqual(await pair(lone, h.c5), { from: h.c5, to: lone, separate: true });
});

// ---- baseOf ----

const ref = (kind, name, sha = H(9)) => ({ full: `refs/${kind === "local" ? "heads" : kind === "remote" ? "remotes" : "tags"}/${name}`, name, kind, sha, current: false });
const REFS = [ref("local", "main", H(1)), ref("remote", "origin/main", H(2)), ref("local", "master", H(3)), ref("remote", "origin/master", H(4)), ref("remote", "origin/develop", H(5)), ref("local", "feat", H(6))];

test("AC-D4-CMP-2 baseOf: the branch origin/HEAD points to wins, even over a local main", async () => {
  const { baseOf } = await lib();
  assert.deepEqual(baseOf({ refs: REFS, head: "refs/remotes/origin/develop" }), { name: "origin/develop", full: "refs/remotes/origin/develop", sha: H(5) });
});

test("AC-D4-CMP-2 baseOf: no head, or a head that is not a ref: a local main, then origin/main, then master, then origin/master", async () => {
  const { baseOf } = await lib();
  const names = (refs, head = null) => baseOf({ refs, head })?.name ?? null;
  assert.equal(names(REFS), "main");
  assert.equal(names(REFS, "refs/remotes/origin/gone"), "main", "the head names a branch that is not there");
  assert.equal(names(REFS, "--evil"), "main");
  assert.equal(names(REFS.filter((r) => r.full !== "refs/heads/main")), "origin/main");
  assert.equal(names(REFS.filter((r) => !/main$/.test(r.name))), "master");
  assert.equal(names(REFS.filter((r) => r.name === "origin/master" || r.name === "feat")), "origin/master");
  assert.deepEqual(baseOf({ refs: REFS }), { name: "main", full: "refs/heads/main", sha: H(1) });
});

test("AC-D4-CMP-2 baseOf: with none of them there is no base; a tag, another remote and a folder called main never count", async () => {
  const { baseOf } = await lib();
  assert.equal(baseOf({ refs: [ref("local", "feat"), ref("remote", "origin/dev")], head: null }), null);
  assert.equal(baseOf({ refs: [ref("tag", "main"), ref("remote", "upstream/main"), ref("local", "feature/main"), ref("local", "team/master")], head: null }), null);
  assert.equal(baseOf({ refs: [], head: "refs/remotes/origin/main" }), null);
  assert.equal(baseOf({ refs: undefined }), null);
  assert.equal(baseOf({}), null);
  assert.equal(baseOf(), null);
});

test("AC-D4-CMP-2 baseOf never changes its input", async () => {
  const { baseOf } = await lib();
  assert.doesNotThrow(() => baseOf(freeze({ refs: REFS.map((r) => ({ ...r })), head: "refs/remotes/origin/develop" })));
});
