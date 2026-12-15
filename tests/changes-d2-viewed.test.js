// readSignatures (mods/sh-changes/changes-read.js) on a real scratch repo: AC-D2-VIEW-2. Written from the spec before the code; red until it exists.
// Contract (tasks.md "D2a"): readSignatures(io, ctx, rows) -> Map<rowKey, string>, rowKey = "<section>:<path>" as rows of readChanges carry
// them. ctx = { root, on } as readPatch takes. The signature is made of the blob ids: index and work tree for a not staged row, HEAD and
// index for a staged one. A read writes nothing (hash-object without -w, the index and the objects folder stay). A failed read leaves the
// row out of the map and never throws. With no rows it runs no git call; with rows at most 3 in total.
// Assumptions (the spec does not give the string): the signature contains the blob ids it is made of, as text; a list that does not
// have a side (no index entry of an untracked file, no work tree file of a deleted one) just leaves it out.
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, statSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { makeRepo, wrapIo, cleanTemps } from "./support/repo-kit.js";

after(cleanTemps);

let read;
const loaded = import("../mods/sh-changes/changes-read.js").then((m) => { read = m; return null; }, (error) => error);
const test = (name, fn) => nodeTest(name, async (t) => { const error = await loaded; if (error) throw error; return fn(t); });

const base = (cmd) => String(cmd).split("/").pop();
const gitCalls = (repo) => repo.calls.filter(([cmd]) => base(cmd) === "git");
const where = (repo) => ({ root: repo.dir, on: null });
const keyOf = (row) => `${row.section}:${row.path}`;

// The rows of a real read, staged first, as main.js hands them to the signatures.
async function rowsOf(repo) {
  const out = await read.readChanges(repo.io, { cwd: repo.dir, on: null });
  assert.equal(out.state, "ready", JSON.stringify(out));
  return [...out.staged, ...out.notStaged];
}
const pick = (rows, section, path) => {
  const hit = rows.find((r) => r.section === section && r.path === path);
  assert.ok(hit, `a ${section} row for ${JSON.stringify(path)}; rows: ${JSON.stringify(rows.map(keyOf))}`);
  return hit;
};

// Blob ids as git says them, computed apart from the code under test.
const work = (repo, path) => repo.git("hash-object", "--no-filters", "--", path).trim();
const index = (repo, path) => {
  const out = repo.git("--literal-pathspecs", "ls-files", "-s", "-z", "--", path).split("\0").filter(Boolean);
  assert.equal(out.length, 1, `one index entry for ${JSON.stringify(path)}`);
  return out[0].split(/\s+/)[1];
};
const head = (repo, path) => repo.git("rev-parse", "--verify", `HEAD:${path}`).trim();
const sigs = (repo, rows) => read.readSignatures(repo.io, where(repo), rows);

// A repo with one file of every kind a row can be.
function kinds() {
  const repo = makeRepo({
    files: {
      "mod.txt": "m1\n", "del.txt": "d1\n", "gone.txt": "g1\n", "ren.txt": "rename me\nline2\nline3\nline4\n", "both.txt": "b1\n",
      "smod.txt": "s1\n", "keep.txt": "k1\n",
    },
    commit: true,
  });
  repo.put("mod.txt", "m1\nm2\n");
  repo.put("new.txt", "brand new\n");
  repo.rm("del.txt");
  repo.put("smod.txt", "s1\ns2\n"); repo.git("add", "smod.txt");
  repo.put("added.txt", "added\n"); repo.git("add", "added.txt");
  repo.git("rm", "-q", "gone.txt");
  repo.git("mv", "ren.txt", "moved.txt");
  repo.put("both.txt", "b1\nb2\n"); repo.git("add", "both.txt"); repo.put("both.txt", "b1\nb2\nb3\n");
  return repo;
}

test("AC-D2-VIEW-2 readSignatures: one entry per row, keyed section:path, each a non-empty string", async () => {
  const repo = kinds();
  const rows = await rowsOf(repo);
  const out = await sigs(repo, rows);
  assert.ok(out instanceof Map, "a Map");
  assert.deepEqual([...out.keys()].sort(), rows.map(keyOf).sort());
  for (const [k, v] of out) assert.ok(typeof v === "string" && v.length > 0, `${k}: ${JSON.stringify(v)}`);
  assert.ok(rows.length >= 9, `control: the repo has a row of every kind (${rows.map(keyOf).join(", ")})`);
});

test("AC-D2-VIEW-2 readSignatures: a not staged row is made of the index blob and the work tree blob", async () => {
  const repo = kinds();
  const rows = await rowsOf(repo);
  const out = await sigs(repo, rows);
  const mod = out.get("not-staged:mod.txt");
  assert.ok(mod.includes(index(repo, "mod.txt")) && mod.includes(work(repo, "mod.txt")), `modified: ${mod}`);
  assert.notEqual(index(repo, "mod.txt"), work(repo, "mod.txt"), "control: the two blobs differ");
  const both = out.get("not-staged:both.txt");
  assert.ok(both.includes(index(repo, "both.txt")) && both.includes(work(repo, "both.txt")), `in both lists, not staged: ${both}`);
});

test("AC-D2-VIEW-2 readSignatures: an untracked file is read from the work tree, a deleted one from the index", async () => {
  const repo = kinds();
  const rows = await rowsOf(repo);
  const out = await sigs(repo, rows);
  assert.ok(out.get("not-staged:new.txt").includes(work(repo, "new.txt")), "untracked");
  assert.ok(out.get("not-staged:del.txt").includes(index(repo, "del.txt")), "deleted: the index blob");
});

test("AC-D2-VIEW-2 readSignatures: a staged row is made of the HEAD blob and the index blob", async () => {
  const repo = kinds();
  const rows = await rowsOf(repo);
  const out = await sigs(repo, rows);
  const smod = out.get("staged:smod.txt");
  assert.ok(smod.includes(head(repo, "smod.txt")) && smod.includes(index(repo, "smod.txt")), `modified: ${smod}`);
  assert.notEqual(head(repo, "smod.txt"), index(repo, "smod.txt"), "control: the two differ");
  assert.ok(out.get("staged:added.txt").includes(index(repo, "added.txt")), "added: the index blob");
  assert.ok(out.get("staged:gone.txt").includes(head(repo, "gone.txt")), "deleted: the HEAD blob");
  const both = out.get("staged:both.txt");
  assert.ok(both.includes(head(repo, "both.txt")) && both.includes(index(repo, "both.txt")), `in both lists, staged: ${both}`);
});

test("AC-D2-VIEW-2 readSignatures: a staged rename is read at its new path (the row has `from`)", async () => {
  const repo = kinds();
  const rows = await rowsOf(repo);
  const row = pick(rows, "staged", "moved.txt");
  assert.equal(row.from, "ren.txt", "control: the read pairs the rename");
  const out = await sigs(repo, rows);
  assert.ok(out.get("staged:moved.txt").includes(index(repo, "moved.txt")));
  const before = out.get("staged:moved.txt");
  repo.put("moved.txt", "rename me\nline2\nline3\nline4\nplus\n"); repo.git("add", "moved.txt");
  const after2 = await sigs(repo, await rowsOf(repo));
  assert.notEqual(after2.get("staged:moved.txt"), before, "the staged content changed, so does the signature");
});

test("AC-D2-VIEW-2 readSignatures: the same content gives the same signature (a second read, and a touch that only moves the mtime)", async () => {
  const repo = kinds();
  const rows = await rowsOf(repo);
  const first = await sigs(repo, rows);
  const second = await sigs(repo, rows);
  assert.deepEqual([...second], [...first]);
  utimesSync(join(repo.dir, "mod.txt"), new Date(2001, 0, 1), new Date(2001, 0, 1));
  utimesSync(join(repo.dir, "new.txt"), new Date(2002, 0, 1), new Date(2002, 0, 1));
  const touched = await sigs(repo, rows);
  assert.deepEqual([...touched], [...first], "the mtime is not part of it");
});

test("AC-D2-VIEW-2 readSignatures: a signature changes only when the content of its own list changes", async () => {
  const repo = kinds();
  const rows = await rowsOf(repo);
  const first = await sigs(repo, rows);
  // The work tree changes: the not staged signature changes, the staged one (HEAD and index) does not.
  repo.put("both.txt", "b1\nb2\nb3\nb4\n");
  repo.put("new.txt", "brand new, edited\n");
  const second = await sigs(repo, rows);
  assert.notEqual(second.get("not-staged:both.txt"), first.get("not-staged:both.txt"), "not staged follows the work tree");
  assert.notEqual(second.get("not-staged:new.txt"), first.get("not-staged:new.txt"), "an untracked file follows its content");
  assert.equal(second.get("staged:both.txt"), first.get("staged:both.txt"), "staged does not follow the work tree");
  assert.equal(second.get("not-staged:mod.txt"), first.get("not-staged:mod.txt"), "a file that did not change keeps its signature");
  // The index changes: the staged signature changes.
  repo.git("add", "both.txt");
  const third = await sigs(repo, await rowsOf(repo));
  assert.notEqual(third.get("staged:both.txt"), first.get("staged:both.txt"), "staged follows the index");
});

test("AC-D2-VIEW-2 readSignatures: a file in both lists has two signatures, one per list", async () => {
  const repo = kinds();
  const out = await sigs(repo, await rowsOf(repo));
  assert.notEqual(out.get("staged:both.txt"), out.get("not-staged:both.txt"));
});

// ---- awkward names ----

const NAMES = ["a b.txt", 'q"uote.txt', "new\nline.txt", "-dash.txt", "--flag", "star*.txt", "[x].txt", "it's.txt", "$(x).txt", "tab\there.txt", "back\\slash.txt", "dir with space/in.txt"];

test("AC-D2-VIEW-2 readSignatures: names with spaces, quotes, a newline, a leading - and glob characters are read as the file they name", async () => {
  const repo = makeRepo({ files: Object.fromEntries(NAMES.slice(0, 6).map((n) => [n, `old ${n}\n`])), commit: true });
  for (const n of NAMES.slice(0, 6)) repo.put(n, `edited ${n}\n`);
  for (const n of NAMES.slice(6)) repo.put(n, `untracked ${n}\n`);
  const rows = await rowsOf(repo);
  for (const n of NAMES) pick(rows, "not-staged", n);
  const before = gitCalls(repo).length;
  const out = await sigs(repo, rows);
  const used = gitCalls(repo).length - before;
  assert.ok(used >= 1 && used <= 3, `${used} git calls`);
  const seen = new Set();
  for (const n of NAMES) {
    const sig = out.get(`not-staged:${n}`);
    assert.equal(typeof sig, "string", `a signature for ${JSON.stringify(n)}`);
    assert.ok(sig.includes(work(repo, n)), `${JSON.stringify(n)}: the work tree blob of that very file`);
    seen.add(sig);
  }
  for (const n of NAMES.slice(0, 6)) assert.ok(out.get(`not-staged:${n}`).includes(index(repo, n)), `${JSON.stringify(n)}: and its index blob`);
  assert.equal(seen.size, NAMES.length, "every file has its own signature");
});

test("AC-D2-VIEW-2 readSignatures: staged names with a newline, a leading - and glob characters", async () => {
  const repo = makeRepo({ files: Object.fromEntries(NAMES.slice(0, 6).map((n) => [n, `old ${n}\n`])), commit: true });
  for (const n of NAMES.slice(0, 6)) repo.put(n, `edited ${n}\n`);
  repo.git("add", "-A");
  const rows = await rowsOf(repo);
  const out = await sigs(repo, rows);
  for (const n of NAMES.slice(0, 6)) {
    const sig = out.get(`staged:${n}`);
    assert.equal(typeof sig, "string", `a signature for ${JSON.stringify(n)}`);
    assert.ok(sig.includes(head(repo, n)) && sig.includes(index(repo, n)), `${JSON.stringify(n)}: HEAD and index blobs`);
  }
});

// ---- call counts ----

test("AC-D2-VIEW-2 readSignatures: no rows runs no git call and gives an empty Map", async () => {
  const repo = kinds();
  const before = repo.calls.length;
  const out = await sigs(repo, []);
  assert.equal(out.size, 0);
  assert.equal(repo.calls.length, before, "no exec of any kind");
});

test("AC-D2-VIEW-2 readSignatures: any number of rows takes at most 3 git calls in total (and at least one: the control)", async () => {
  const repo = kinds();
  for (let i = 0; i < 60; i++) { repo.put(`many/u${i}.txt`, `u${i}\n`); }
  const rows = await rowsOf(repo);
  assert.ok(rows.length >= 65, `control: ${rows.length} rows`);
  const before = gitCalls(repo).length;
  const out = await sigs(repo, rows);
  const used = gitCalls(repo).length - before;
  assert.equal(out.size, rows.length);
  assert.ok(used >= 1, "control: the read really ran git");
  assert.ok(used <= 3, `${used} git calls for ${rows.length} rows`);
  const one = gitCalls(repo).length;
  await sigs(repo, [pick(rows, "not-staged", "mod.txt")]);
  assert.ok(gitCalls(repo).length - one <= 3, "one row: at most 3 too");
});

// ---- a read writes nothing ----

const objectsOf = (repo) => {
  const out = [];
  const walk = (rel) => {
    for (const name of readdirSync(join(repo.dir, ".git", "objects", rel))) {
      const path = rel ? `${rel}/${name}` : name;
      if (statSync(join(repo.dir, ".git", "objects", path)).isDirectory()) walk(path); else out.push(path);
    }
  };
  walk("");
  return out.sort();
};

test("AC-D2-VIEW-2 readSignatures writes nothing: the index file and the objects folder do not change, no argument is -w", async () => {
  const repo = kinds();
  repo.put("fresh.txt", "a blob that is in no object folder yet\n");
  // A file git cannot trust by its stat: a plain `git status` would refresh the index and write it.
  utimesSync(join(repo.dir, "keep.txt"), new Date(2001, 0, 1), new Date(2001, 0, 1));
  const rows = await rowsOf(repo);
  const indexBefore = repo.indexBytes();
  const mtimeBefore = statSync(join(repo.dir, ".git", "index")).mtimeMs;
  const objectsBefore = objectsOf(repo);
  const calls = gitCalls(repo).length;
  const out = await sigs(repo, rows);
  assert.ok(out.size > 0);
  assert.ok(gitCalls(repo).length > calls, "control: git ran");
  assert.ok(repo.indexBytes().equals(indexBefore), "the index file is the same bytes");
  assert.equal(statSync(join(repo.dir, ".git", "index")).mtimeMs, mtimeBefore, "and was not even rewritten");
  assert.deepEqual(objectsOf(repo), objectsBefore, "no object was written (hash-object without -w)");
  for (const [, args] of gitCalls(repo).slice(calls)) {
    assert.ok(!args.includes("-w"), `no -w in ${args.join(" ")}`);
  }
  assert.deepEqual(repo.writes().map(([, a]) => a), [], "no git write call at all");
  // Positive controls for the two detectors: a write that is allowed to happen is seen.
  repo.git("hash-object", "-w", "fresh.txt");
  assert.notDeepEqual(objectsOf(repo), objectsBefore, "control: hash-object -w adds an object");
  repo.git("status", "--porcelain");
  assert.ok(!repo.indexBytes().equals(indexBefore), "control: a plain git status does rewrite this stale index");
});

// ---- a failed read ----

// The work tree is hashed inside the one `sh` call "changes-sign" (R119.3).
const refuseHash = (repo, how) => wrapIo(repo.io, (cmd, args) => {
  if (base(cmd) === "sh" && args.includes("changes-sign")) return how === "throw" ? Promise.reject(new Error("cannot run git")) : { code: 128, stdout: "", stderr: "fatal: boom" };
  return undefined;
});

test("AC-D2-VIEW-2 readSignatures: a read that fails leaves its row out of the map and does not throw (nonzero exit and a rejected exec)", async () => {
  for (const how of ["code", "throw"]) {
    const repo = kinds();
    const rows = await rowsOf(repo);
    const control = await sigs(repo, rows);
    assert.ok(control.has("not-staged:mod.txt") && control.has("not-staged:new.txt"), "control: a healthy read has both");
    const io = refuseHash(repo, how);
    const out = await read.readSignatures(io, where(repo), rows);
    assert.ok(out instanceof Map, how);
    assert.equal(out.has("not-staged:mod.txt"), false, `${how}: the work tree of a modified file could not be read`);
    assert.equal(out.has("not-staged:new.txt"), false, `${how}: nor an untracked one`);
    for (const v of out.values()) assert.equal(typeof v, "string");
  }
});

test("AC-D2-VIEW-2 readSignatures: when every call fails the map is empty and nothing throws", async () => {
  const repo = kinds();
  const rows = await rowsOf(repo);
  for (const answer of [() => ({ code: 128, stdout: "", stderr: "fatal: not a git repository" }), () => Promise.reject(new Error("took longer than 30 s and was stopped"))]) {
    const io = wrapIo(repo.io, (cmd) => (["git", "sh"].includes(base(cmd)) ? answer() : undefined));
    const out = await read.readSignatures(io, where(repo), rows);
    assert.ok(out instanceof Map);
    assert.equal(out.size, 0);
  }
});
