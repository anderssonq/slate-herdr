// D1 (R93, J4, D1.1 h) AC-D1-ICON-6 and AC-D1-ICON-7: git-ignored rows are dimmed, and the ignored entries cost no extra git call.
// Contracts of the code author (plan "D1.2 Contracts", mods/sh-files):
//   files-model.js  parseIgnored(top, stdout, limit = 5000) -> { list: abs paths of the "!!" entries without a trailing "/", at most `limit`,
//                                                              in the order of the output; limited: true when entries were left out }
//                   isIgnored(set, abs)  set = new Set(list); true when abs or a folder above it is in the set (a name that only shares a
//                                        prefix is not "above")
//                   treeRows({ ..., ignored })  `ignored` is the Set of isIgnored (assumption: a Set, as isIgnored takes it); every row gets
//                                        `ignored` (boolean), an ignored row has `mark: null`, and each row has `icon` (iconFor)
//   files-io.js     readStatus(cwd) -> { repo, marks, ignored: string[] }: one rev-parse and ONE status call (the status call gets
//                                        --ignored=matching); a failure gives { repo: false, marks: {}, ignored: [] }; readMarks(cwd) stays
//                                        and returns the same marks
// The status call stays `--untracked-files=<all|normal>`: the R24 fallback (more than UNTRACKED_LIMIT "??" entries, then "normal" from then
// on for that root) holds, and "!!" entries do not count for it.
import "./support/repo-kit.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { makeRepo, scratchDir, cleanTemps } from "./support/repo-kit.js";
import { state } from "./support/mod-stubs.js";

after(cleanTemps);

const NUL = "\0";
const load = async (rel) => {
  try { return await import(new URL(`../${rel}`, import.meta.url)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
};
const model = () => load("mods/sh-files/files-model.js");
const io = () => load("mods/sh-files/files-io.js");
const need = (mod, name) => { assert.equal(typeof mod[name], "function", `${name} is exported`); return mod[name]; };

// A real exec for the stubbed host: runs the program, never throws on a nonzero exit.
const realExec = (cmd, args, opts = {}) => new Promise((resolve) => {
  execFile(cmd, args, { cwd: opts.cwd, maxBuffer: 1 << 26, encoding: "utf8" }, (err, stdout, stderr) => {
    resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
  });
});

// A fake git: `top` answers rev-parse, `status` is the stdout of the status call(s). Every call is kept.
function fakeGit({ top = "/r", status = () => "", code = 0 } = {}) {
  const calls = [];
  state.exec = async (cmd, args) => {
    calls.push([cmd, args]);
    if (args.includes("rev-parse")) return { code: 0, stdout: `${top}\n`, stderr: "" };
    if (args.includes("status")) return { code, stdout: status(args), stderr: code ? "fatal: boom" : "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  const statuses = () => calls.filter(([, args]) => args.includes("status")).map(([, args]) => args);
  return { calls, statuses };
}
const untrackedOf = (args) => args.find((a) => a.startsWith("--untracked-files="));

// ---- parseIgnored ----

test("AC-D1-ICON-6 parseIgnored: the !! entries become absolute paths, an ignored folder loses its trailing slash, other entries are skipped", async () => {
  const parseIgnored = need(await model(), "parseIgnored");
  const out = [" M a.js", "?? n.txt", "A  c.txt", "!! build/", "!! x.log", "!! deep/er/", ""].join(NUL);
  assert.deepEqual(parseIgnored("/r", out), { list: ["/r/build", "/r/x.log", "/r/deep/er"], limited: false });
});

test("AC-D1-ICON-6 parseIgnored: nothing ignored, empty output and noise give an empty list", async () => {
  const parseIgnored = need(await model(), "parseIgnored");
  assert.deepEqual(parseIgnored("/r", ""), { list: [], limited: false });
  assert.deepEqual(parseIgnored("/r", NUL + NUL), { list: [], limited: false });
  assert.deepEqual(parseIgnored("/r", [" M a.js", "?? b.js", ""].join(NUL)), { list: [], limited: false });
});

test("AC-D1-ICON-6 parseIgnored: a name with spaces is kept whole", async () => {
  const parseIgnored = need(await model(), "parseIgnored");
  assert.deepEqual(parseIgnored("/r", ["!! my dir/", "!! a b.log", ""].join(NUL)).list, ["/r/my dir", "/r/a b.log"]);
});

test("AC-D1-ICON-7 parseIgnored: at most 5000 entries are kept (the first ones), 5001 set `limited`", async () => {
  const parseIgnored = need(await model(), "parseIgnored");
  const make = (n) => Array.from({ length: n }, (_, i) => `!! d${i}/`).join(NUL) + NUL;
  const over = parseIgnored("/r", make(5001));
  assert.equal(over.list.length, 5000);
  assert.equal(over.limited, true);
  assert.equal(over.list[0], "/r/d0");
  assert.equal(over.list[4999], "/r/d4999");
  assert.ok(!over.list.includes("/r/d5000"));
  const exact = parseIgnored("/r", make(5000));
  assert.equal(exact.list.length, 5000);
  assert.equal(exact.limited, false);
});

test("AC-D1-ICON-7 parseIgnored: an explicit limit is the cap", async () => {
  const parseIgnored = need(await model(), "parseIgnored");
  const out = ["!! a", "!! b", "!! c", "!! d", ""].join(NUL);
  assert.deepEqual(parseIgnored("/r", out, 3), { list: ["/r/a", "/r/b", "/r/c"], limited: true });
  assert.deepEqual(parseIgnored("/r", out, 4), { list: ["/r/a", "/r/b", "/r/c", "/r/d"], limited: false });
  assert.deepEqual(parseIgnored("/r", out, 0), { list: [], limited: true });
});

test("AC-D1-ICON-7 parseIgnored: only the !! entries count for the limit, other entries do not take a place", async () => {
  const parseIgnored = need(await model(), "parseIgnored");
  const out = [...Array.from({ length: 10 }, (_, i) => ` M m${i}`), "!! a", "!! b", ""].join(NUL);
  assert.deepEqual(parseIgnored("/r", out, 2), { list: ["/r/a", "/r/b"], limited: false });
});

// ---- isIgnored ----

test("AC-D1-ICON-6 isIgnored: the item itself and everything below an ignored folder, not a name that only shares a prefix", async () => {
  const isIgnored = need(await model(), "isIgnored");
  const set = new Set(["/r/build", "/r/x.log", "/r/a/b"]);
  assert.equal(isIgnored(set, "/r/build"), true);
  assert.equal(isIgnored(set, "/r/build/out.js"), true);
  assert.equal(isIgnored(set, "/r/build/deep/er/x.js"), true);
  assert.equal(isIgnored(set, "/r/x.log"), true);
  assert.equal(isIgnored(set, "/r/a/b/c"), true);
  assert.equal(isIgnored(set, "/r/builder"), false, "build-er is not below build");
  assert.equal(isIgnored(set, "/r/build-old/x.js"), false);
  assert.equal(isIgnored(set, "/r/x.logs"), false);
  assert.equal(isIgnored(set, "/r/a"), false, "a parent of an ignored item is not ignored");
  assert.equal(isIgnored(set, "/r"), false);
  assert.equal(isIgnored(set, "/r/src/a.js"), false);
});

test("AC-D1-ICON-6 isIgnored: an empty set (outside a repo, or a failed read) dims nothing", async () => {
  const isIgnored = need(await model(), "isIgnored");
  for (const abs of ["/r", "/r/a", "/r/a/b.js", ""]) assert.equal(isIgnored(new Set(), abs), false);
});

test("AC-D1-ICON-7 past the limit the rows over it are not dimmed: the 5001st entry is out of the set", async () => {
  const { parseIgnored, isIgnored } = await model();
  const out = Array.from({ length: 5001 }, (_, i) => `!! d${i}/`).join(NUL) + NUL;
  const set = new Set(parseIgnored("/r", out).list);
  assert.equal(isIgnored(set, "/r/d0/x.js"), true);
  assert.equal(isIgnored(set, "/r/d4999"), true);
  assert.equal(isIgnored(set, "/r/d5000"), false);
  assert.equal(isIgnored(set, "/r/d5000/x.js"), false);
});

// ---- treeRows ----

const entries = () => new Map([
  ["", [{ name: "build", dir: true }, { name: "src", dir: true }, { name: "a.js", dir: false }, { name: "debug.log", dir: false }]],
  ["build", [{ name: "out.js", dir: false }, { name: "deep", dir: true }]],
  ["build/deep", [{ name: "x.js", dir: false }]],
  ["src", [{ name: "b.js", dir: false }]],
]);
const rowsOf = async (extra = {}) => {
  const { treeRows } = await model();
  return treeRows({ root: "/r", entries: entries(), folders: new Set(["build", "build/deep", "src"]), selected: null, marks: {}, dark: true, ...extra });
};
const byPath = (rows, path) => rows.find((r) => r.path === path);

test("AC-D1-ICON-6 treeRows: an ignored folder, every row inside it and an ignored file are `ignored`; the others are not", async () => {
  const rows = await rowsOf({ ignored: new Set(["/r/build", "/r/debug.log"]) });
  assert.deepEqual(rows.map((r) => [r.path, r.ignored]), [
    ["build", true], ["build/out.js", true], ["build/deep", true], ["build/deep/x.js", true], ["src", false], ["src/b.js", false], ["a.js", false], ["debug.log", true],
  ]);
});

test("AC-D1-ICON-6 treeRows: an ignored row has no M or U mark, the others keep theirs", async () => {
  const marks = { "/r/build/out.js": "M", "/r/debug.log": "U", "/r/a.js": "M", "/r/src/b.js": "U" };
  const rows = await rowsOf({ ignored: new Set(["/r/build", "/r/debug.log"]), marks });
  assert.equal(byPath(rows, "build/out.js").mark, null);
  assert.equal(byPath(rows, "debug.log").mark, null);
  assert.equal(byPath(rows, "a.js").mark, "M");
  assert.equal(byPath(rows, "src/b.js").mark, "U");
});

test("AC-D1-ICON-6 treeRows: no `ignored` input (outside a repo, a failed read) dims nothing; an empty set too", async () => {
  for (const extra of [{}, { ignored: new Set() }, { ignored: undefined }]) {
    const rows = await rowsOf(extra);
    assert.ok(rows.length > 0);
    assert.ok(rows.every((r) => r.ignored === false), JSON.stringify(Object.keys(extra)));
  }
});

test("AC-D1-ICON-6 treeRows: a tracked file that matches .gitignore is not in the ignored set, so it is not dimmed and keeps its M", async () => {
  const rows = await rowsOf({ ignored: new Set(["/r/build"]), marks: { "/r/src/b.js": "M" } });
  assert.equal(byPath(rows, "src/b.js").ignored, false);
  assert.equal(byPath(rows, "src/b.js").mark, "M");
});

test("AC-D1-ICON-5 treeRows: every row carries its icon path; an open folder has the open icon, a closed one the closed icon", async () => {
  const closed = await rowsOf({ ignored: new Set() });
  assert.equal(byPath(closed, "a.js").icon, "mods/sh-files/icons/javascript.svg");
  assert.equal(byPath(closed, "debug.log").icon, "mods/sh-files/icons/log.svg");
  assert.equal(byPath(closed, "src").icon, "mods/sh-files/icons/folder-src-open.svg", "src is open in this tree");
  assert.equal(byPath(closed, "build").icon, "mods/sh-files/icons/folder-dist-open.svg");
  const { treeRows } = await model();
  const shut = treeRows({ root: "/r", entries: entries(), folders: new Set(), selected: null, marks: {}, dark: true });
  assert.equal(byPath(shut, "src").icon, "mods/sh-files/icons/folder-src.svg");
  assert.equal(byPath(shut, "build").icon, "mods/sh-files/icons/folder-dist.svg");
});

test("AC-D1-ICON-6 treeRows: the old row fields stay (path, name, dir, depth, open, selected, mark)", async () => {
  const rows = await rowsOf({ ignored: new Set(["/r/build"]), selected: "src/b.js", marks: { "/r/a.js": "M" } });
  const a = byPath(rows, "a.js"), b = byPath(rows, "src/b.js"), src = byPath(rows, "src");
  assert.deepEqual([a.path, a.name, a.dir, a.depth, a.open, a.selected, a.mark], ["a.js", "a.js", false, 0, false, false, "M"]);
  assert.deepEqual([b.path, b.name, b.dir, b.depth, b.selected], ["src/b.js", "b.js", false, 1, true]);
  assert.deepEqual([src.dir, src.open, src.depth], [true, true, 0]);
});

// ---- readStatus: a real temp repo ----

function ignoredRepo() {
  const repo = makeRepo({ files: { ".gitignore": "*.log\nbuild/\nnode_modules/\nkept.txt\n", "src/a.js": "a\n", "README.md": "r\n" }, commit: true });
  repo.put("kept.txt", "tracked\n");
  repo.git("add", "-f", "kept.txt");
  repo.git("commit", "-q", "-m", "track kept.txt although it matches .gitignore");
  repo.put("kept.txt", "tracked and edited\n");
  repo.put("debug.log", "log\n");
  repo.put("build/out.js", "x\n");
  repo.put("build/deep/x.js", "x\n");
  repo.put("node_modules/pkg/i.js", "x\n");
  repo.put("new.txt", "untracked\n");
  repo.put("src/edited.js", "e\n");
  repo.put("README.md", "changed\n");
  state.exec = realExec;
  return repo;
}

test("AC-D1-ICON-6 readStatus on a real repo: ignored files and folders (one entry per folder), a tracked file that matches .gitignore is not ignored", async () => {
  const { readStatus } = await io();
  assert.equal(typeof readStatus, "function", "readStatus is exported");
  const repo = ignoredRepo();
  const out = await readStatus(repo.dir);
  assert.equal(out.repo, true);
  assert.deepEqual([...out.ignored].sort(), [`${repo.dir}/build`, `${repo.dir}/debug.log`, `${repo.dir}/node_modules`]);
  assert.ok(!out.ignored.includes(`${repo.dir}/kept.txt`), "kept.txt is tracked: not ignored");
});

test("AC-D1-ICON-6 readStatus on a real repo: the marks are as before (M, U), no mark for an ignored path, and kept.txt keeps its M", async () => {
  const { readStatus, readMarks } = await io();
  const repo = ignoredRepo();
  const out = await readStatus(repo.dir);
  const d = repo.dir;
  assert.equal(out.marks[`${d}/kept.txt`], "M");
  assert.equal(out.marks[`${d}/README.md`], "M");
  assert.equal(out.marks[`${d}/new.txt`], "U");
  assert.equal(out.marks[`${d}/src/edited.js`], "U");
  for (const key of Object.keys(out.marks)) assert.ok(!/build|debug\.log|node_modules/.test(key), `no mark for ${key}`);
  assert.deepEqual(await readMarks(repo.dir), out.marks, "readMarks returns the same marks");
});

test("AC-D1-ICON-6 a real repo through the tree: the rows of an ignored folder are dimmed, the tracked ignored-pattern file is not", async () => {
  const { readStatus } = await io();
  const { treeRows } = await model();
  const repo = ignoredRepo();
  const out = await readStatus(repo.dir);
  const list = new Map([
    ["", [{ name: "build", dir: true }, { name: "kept.txt", dir: false }, { name: "debug.log", dir: false }, { name: "README.md", dir: false }]],
    ["build", [{ name: "out.js", dir: false }]],
  ]);
  const rows = treeRows({ root: repo.dir, entries: list, folders: new Set(["build"]), selected: null, marks: out.marks, ignored: new Set(out.ignored), dark: true });
  assert.deepEqual(rows.map((r) => [r.path, r.ignored, r.mark]), [["build", true, null], ["build/out.js", true, null], ["kept.txt", false, "M"], ["debug.log", true, null], ["README.md", false, "M"]]);
});

test("AC-D1-ICON-6 readStatus outside a repo: { repo: false, marks: {}, ignored: [] } and nothing is dimmed", async () => {
  const { readStatus } = await io();
  state.exec = realExec;
  const plain = scratchDir("sh-plain-");
  assert.deepEqual(await readStatus(plain), { repo: false, marks: {}, ignored: [] });
});

test("AC-D1-ICON-7 readStatus: a failed rev-parse, a failed status and a throwing exec all give nothing dimmed and no marks", async () => {
  const { readStatus } = await io();
  state.exec = async (cmd, args) => (args.includes("rev-parse") ? { code: 128, stdout: "", stderr: "fatal: not a git repository" } : { code: 0, stdout: "", stderr: "" });
  assert.deepEqual(await readStatus("/r"), { repo: false, marks: {}, ignored: [] });
  fakeGit({ code: 1, status: () => "!! build/\0 M a.js\0" });
  assert.deepEqual(await readStatus("/r"), { repo: false, marks: {}, ignored: [] });
  state.exec = async () => { throw new Error("herdr.exec: cannot run git"); };
  assert.deepEqual(await readStatus("/r"), { repo: false, marks: {}, ignored: [] });
});

// ---- ICON-7: the call count and the limits ----

test("AC-D1-ICON-7 a refresh makes the same two git calls as before (one rev-parse, one status), however many entries are ignored", async () => {
  const { readStatus, readMarks } = await io();
  for (const n of [0, 1, 3000]) {
    const fake = fakeGit({ top: `/count${n}`, status: () => ["## main", " M a.js", ...Array.from({ length: n }, (_, i) => `!! d${i}/`), ""].join(NUL) });
    const out = await readStatus(`/count${n}`);
    assert.equal(fake.calls.length, 2, `${n} ignored entries: two git calls in total (${fake.calls.map(([, a]) => a.join(" ")).join(" | ")})`);
    assert.equal(fake.statuses().length, 1, `${n} ignored entries: one status call`);
    assert.equal(out.ignored.length, n);
    assert.equal(out.marks[`/count${n}/a.js`], "M");
  }
  const again = fakeGit({ top: "/count-marks", status: () => " M a.js\0!! d/\0" });
  await readMarks("/count-marks");
  assert.equal(again.calls.length, 2, "readMarks stays at two calls");
});

test("AC-D1-ICON-7 the status call asks for the ignored entries by their folder (--ignored=matching), with no extra call and no -uall change", async () => {
  const { readStatus } = await io();
  const fake = fakeGit({ top: "/flags", status: () => " M a.js\0" });
  await readStatus("/flags");
  const [args] = fake.statuses();
  assert.ok(args.includes("--ignored=matching"), `status args: ${args.join(" ")}`);
  assert.ok(args.includes("--porcelain=v1") && args.includes("-z") && args.includes("--no-renames"), "the old status flags stay");
  assert.equal(untrackedOf(args), "--untracked-files=all");
});

test("AC-D1-ICON-7 5001 ignored entries: 5000 are kept, the 5001st is not, and the marks are not affected", async () => {
  const { readStatus } = await io();
  const fake = fakeGit({ top: "/r5001", status: () => [" M a.js", "?? u.txt", ...Array.from({ length: 5001 }, (_, i) => `!! d${i}/`), ""].join(NUL) });
  const out = await readStatus("/r5001");
  assert.equal(fake.calls.length, 2);
  assert.equal(out.ignored.length, 5000);
  assert.ok(out.ignored.includes("/r5001/d4999"));
  assert.ok(!out.ignored.includes("/r5001/d5000"));
  assert.deepEqual(out.marks, { "/r5001/a.js": "M", "/r5001/u.txt": "U" });
});

test("AC-D1-ICON-7 the marks limit works as today: at most 5000 marks (TOTAL), the ignored entries after them do not change it", async () => {
  const { readStatus } = await io();
  fakeGit({ top: "/marks", status: () => [...Array.from({ length: 5100 }, (_, i) => ` M f${i}`), ...Array.from({ length: 10 }, (_, i) => `!! d${i}/`), ""].join(NUL) });
  const out = await readStatus("/marks");
  assert.equal(Object.keys(out.marks).length, 5000);
  assert.equal(out.marks["/marks/f0"], "M");
  assert.equal(out.marks["/marks/f5000"], undefined);
});

test("AC-D1-ICON-7 R24 kept: more untracked files than UNTRACKED_LIMIT read the status again with normal, then every poll is ONE call on normal", async () => {
  const { readStatus } = await io();
  const { UNTRACKED_LIMIT } = await load("lib/changes.js");
  const fake = fakeGit({
    top: "/r24d1",
    status: (args) => (untrackedOf(args) === "--untracked-files=normal"
      ? [" M a.js", "?? bigdir/", "!! build/", ""].join(NUL)
      : [...Array.from({ length: UNTRACKED_LIMIT + 1 }, (_, i) => `?? u${i}`), " M a.js", "!! build/", ""].join(NUL)),
  });
  const first = await readStatus("/r24d1");
  assert.deepEqual(fake.statuses().map(untrackedOf), ["--untracked-files=all", "--untracked-files=normal"], "the first read goes all, then normal");
  assert.ok(fake.statuses().every((a) => a.includes("--ignored=matching")), "both reads ask for the ignored entries");
  assert.deepEqual(first.ignored, ["/r24d1/build"], "the ignored entries come from the kept (normal) answer");
  assert.equal(first.marks["/r24d1/a.js"], "M");
  assert.equal(first.marks["/r24d1/u0"], undefined, "the huge answer is dropped");
  for (let poll = 0; poll < 3; poll++) {
    const from = fake.calls.length;
    const out = await readStatus("/r24d1");
    const added = fake.calls.slice(from).filter(([, args]) => args.includes("status"));
    assert.equal(added.length, 1, `poll ${poll + 1}: one status call`);
    assert.equal(untrackedOf(added[0][1]), "--untracked-files=normal");
    assert.deepEqual(out.ignored, ["/r24d1/build"]);
  }
});

test("AC-D1-ICON-7 R24 kept: exactly UNTRACKED_LIMIT untracked files keep the first read, and ignored entries do not count toward the limit", async () => {
  const { readStatus } = await io();
  const { UNTRACKED_LIMIT } = await load("lib/changes.js");
  const fake = fakeGit({ top: "/r24exact", status: () => [...Array.from({ length: UNTRACKED_LIMIT }, (_, i) => `?? u${i}`), ...Array.from({ length: 3000 }, (_, i) => `!! d${i}/`), ""].join(NUL) });
  const out = await readStatus("/r24exact");
  assert.equal(fake.statuses().length, 1, "no second status read");
  assert.equal(out.ignored.length, 3000);
});
