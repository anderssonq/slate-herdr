// The Changes gate (critical: data): ChangesGate and readFileState, checked against a small io of its own that answers
// the reads from a file table and records every exec as [cmd, args, opts], every file read and every Trash call.
// AC11 to AC15, AC18, AC19, AC24 and the plan's Decision 5, Decision 6, the changes-gate.js contract and the texts.
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

// The modules load lazily, so a missing one fails each test, not the file as one load error.
let WriteLock, ChangesGate, readFileState;
const loaded = Promise.all([import("../lib/git-lock.js"), import("../lib/changes-gate.js")]).then(
  ([lock, gate]) => { ({ WriteLock } = lock); ({ ChangesGate, readFileState } = gate); return null; },
  (error) => error);
const test = (name, fn) => nodeTest(name, async (t) => { const error = await loaded; if (error) throw error; return fn(t); });

const H = "1a2b3c4" + "d".repeat(33);
const H2 = "5e6f708" + "9".repeat(33);
const ROOT = "/work/repo";
const OTHER = "/work/other";
const HERE = Object.freeze({ cwd: ROOT, on: null });
const NO_NOTE = Object.freeze({ path: null, dirty: false });
const NUL = "\0";

// The plan's texts, word for word.
const NOT_RUN = "Discard did not run";
const PRESS_STALE = "The file changed. Check again.";
const CONFIRM_STALE = "The file changed since you asked. Nothing was discarded.";
const NOTE_EDITS = "Save or discard the note's edits first.";
const NO_ANSWER = "Git did not answer in 30 s. Check the repo in a terminal before you try again.";
const exists = (name) => `${name} exists on disk now. Nothing was restored.`;

// The plan's exact argument arrays.
const G = ["-C", ROOT, "--literal-pathspecs"];
const S1 = (path) => [...G, "add", "--", path];
const U1 = (path) => [...G, "restore", "--source=HEAD", "--staged", "--", path];
const U2 = (from, path) => [...G, "restore", "--source=HEAD", "--staged", "--", from, path];
const U3 = (path) => [...G, "rm", "--cached", "--", path];
const W1 = (path) => [...G, "restore", "--worktree", "--", path];

// A 40-hex object id for a token, so a test changes a blob or a file by changing its token.
const hashOf = (token) => createHash("sha1").update(String(token)).digest("hex");

const base = (cmd) => String(cmd).split("/").pop();

// The git sub-command: the first word after the leading options (-C and -c take a value).
function subOf(args) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "-C" || args[i] === "-c") { i++; continue; }
    if (args[i].startsWith("-")) continue;
    return args[i];
  }
  return null;
}

// The kind of a call: a read ("dirs" "status" "hash" "exists" "ls-files") or anything else, which counts as a write.
const READS = new Set(["dirs", "status", "hash", "exists", "ls-files"]);
function kindOf(cmd, args) {
  if (base(cmd) === "sh") return "exists";
  if (base(cmd) !== "git") return base(cmd);
  const sub = subOf(args);
  return { "rev-parse": "dirs", status: "status", "hash-object": "hash" }[sub] ?? sub ?? "git";
}

const done = (stdout = "", stderr = "", code = 0) => ({ stdout, stderr, code });
const dot = (xy) => xy.replace(/ /g, ".");

// One v2 record (two for a rename or copy) of a table entry.
function records(path, e) {
  if (e.xy === "??") return [`? ${path}`];
  const mode = e.mode ?? "100644", head = e.headMode ?? mode, work = e.worktreeMode ?? mode, sub = e.sub ?? "N...";
  const hH = hashOf(`${path}:head`), hI = hashOf(e.indexBlob ?? `${path}:index`);
  if (e.from) return [`2 ${dot(e.xy)} ${sub} ${head} ${mode} ${work} ${hH} ${hI} ${e.xy[0]}100 ${path}`, e.from];
  return [`1 ${dot(e.xy)} ${sub} ${head} ${mode} ${work} ${hH} ${hI} ${path}`];
}

// `status --porcelain=v2 --branch --show-stash -z` of the table: the entries with an `xy`, in table order.
function status2(live, table) {
  const out = [`# branch.oid ${live.head ?? "(initial)"}`, "# branch.head main"];
  for (const [path, e] of Object.entries(table)) if (e.xy) out.push(...records(path, e));
  return out.map((r) => r + NUL).join("");
}

// An io = { exec, readTextFile, trash } over a file table { [path]: { xy, from, mode, indexBlob, disk } }. An entry with
// no `xy` is a file git does not list. `disk`: "absent", "other" (exists, not a readable file), "unknown" (the existence
// check rejects), or a token: a file whose hash-object prints hashOf(token); default `<path>:disk`. A path not in the
// table is absent. spec adds: root, head (null: no commit), ops (file names in the git dir), fail (read kinds that exit
// 128), reject (kinds whose exec rejects), readReject, hold ({ kind: promise } a call waits on, "trash" too), write (a
// result or a function (cmd, args, opts) that returns one, throws or returns a promise), trash (an answer or a function).
function fakeIo(spec = {}) {
  const live = { root: ROOT, head: H, ops: [], fail: [], reject: [], readReject: false, hold: {}, write: null, trash: null, ...spec };
  const table = {};
  for (const [path, e] of Object.entries(spec.table ?? {})) table[path] = { ...e };
  const calls = [], files = [], trashed = [], order = [];
  const rel = (p) => (typeof p === "string" && p.startsWith(`${live.root}/`) ? p.slice(live.root.length + 1) : p);
  const diskOf = (p) => (table[p] ? table[p].disk ?? `${p}:disk` : "absent");
  const io = {
    calls, files, trashed, order, live, table,
    set: (patch) => { Object.assign(live, patch); },
    setFile: (patch) => {
      for (const [path, fields] of Object.entries(patch)) {
        if (fields === null) delete table[path];
        else table[path] = { ...(table[path] ?? {}), ...fields };
      }
    },
    kinds: () => calls.map(([cmd, args]) => kindOf(cmd, args)),
    writes: () => calls.filter(([cmd, args]) => !READS.has(kindOf(cmd, args))),
    clear: () => { calls.length = 0; files.length = 0; trashed.length = 0; order.length = 0; },
    exec: async (cmd, args, opts) => {
      calls.push([cmd, args, opts]);
      const kind = kindOf(cmd, args);
      order.push(kind);
      if (live.hold[kind]) await live.hold[kind];
      if (live.reject.includes(kind)) throw new Error(`fake ${kind} rejection`);
      if (!READS.has(kind)) {
        const reply = typeof live.write === "function" ? await live.write(cmd, args, opts) : live.write;
        return { stdout: "", stderr: "", code: 0, ...(reply ?? {}) };
      }
      if (live.fail.includes(kind)) return done("", `fatal: fake ${kind} failure\n`, 128);
      if (kind === "dirs") return done(`${live.root}\n${live.root}/.git\n`);
      if (kind === "status") return done(status2(live, table));
      // The twin guard's index read (ruling A): an index with no case or Unicode twin.
      if (kind === "ls-files") return done("");
      if (kind === "hash") {
        const at = args.indexOf("--");
        const path = rel(at >= 0 ? args[at + 1] : args.at(-1));
        const disk = diskOf(path);
        if (["absent", "other", "unknown"].includes(disk)) return done("", `fatal: could not open '${path}' for reading\n`, 128);
        return done(`${hashOf(disk)}\n`);
      }
      const disk = diskOf(rel(args.at(-1)));
      if (disk === "unknown") throw new Error("fake exists rejection");
      return disk === "absent" ? done("", "", 1) : done();
    },
    readTextFile: async (path, opts) => {
      files.push([path, opts]);
      if (live.readReject) throw new Error("fake read rejection");
      return live.ops.some((name) => path === `${live.root}/.git/${name}`) ? "1\n" : null;
    },
    trash: async (...args) => {
      trashed.push(args);
      order.push("trash");
      if (live.hold.trash) await live.hold.trash;
      const reply = typeof live.trash === "function" ? await live.trash(...args) : live.trash;
      if (reply) return reply;
      if (table[rel(args[0])]) table[rel(args[0])].disk = "absent";
      return { ok: true, reason: null };
    },
  };
  return io;
}

// A promise the test resolves later.
function deferred() {
  const hold = {};
  hold.promise = new Promise((resolve, reject) => { hold.resolve = resolve; hold.reject = reject; });
  return hold;
}

// Lets started tasks move until `ready()` holds (no real wait: one event-loop turn per try).
async function until(ready) {
  for (let i = 0; i < 500; i++) {
    if (ready()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error("the condition never held");
}

// A few event-loop turns and one 1 ms timer, so a task a method started could reach exec before the log is checked.
async function turns(count = 5) {
  for (let i = 0; i < count; i++) await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setTimeout(resolve, 1));
}

const row = (path, xy, from = null) => Object.freeze({ path, from, xy });

// The rows and their file tables. A renamed row's `from` is gone from disk; a copied row's `from` is a clean file.
const FIX = {
  modified: { row: row("a.txt", " M"), table: { "a.txt": { xy: " M" } } },
  staged: { row: row("a.txt", "MM"), table: { "a.txt": { xy: "MM" } } },
  deleted: { row: row("a.txt", " D"), table: { "a.txt": { xy: " D", disk: "absent" } } },
  stagedDelete: { row: row("a.txt", "D "), table: { "a.txt": { xy: "D ", disk: "absent" } } },
  added: { row: row("new.txt", "A "), table: { "new.txt": { xy: "A " } } },
  addedGone: { row: row("new.txt", "AD"), table: { "new.txt": { xy: "AD", disk: "absent" } } },
  renamed: { row: row("new.txt", "R ", "old.txt"), table: { "new.txt": { xy: "R ", from: "old.txt" } } },
  copied: { row: row("copy.txt", "C ", "orig.txt"), table: { "copy.txt": { xy: "C ", from: "orig.txt" }, "orig.txt": {} } },
  untracked: { row: row("x.txt", "??"), table: { "x.txt": { xy: "??" } } },
  folder: { row: row("dir/", "??"), table: { "dir/": { xy: "??", disk: "other" } } },
};

// What the tab hands to press: the latest list read of the io's table.
const ctxOf = (io, where = HERE, patch = {}) => Object.freeze({ root: io.live.root, on: where.on, head: io.live.head, op: null,
  latest: (path) => io.table[path]?.xy ?? null, note: NO_NOTE, ...patch });

// A gate on its own lock over a fixture; the log starts empty.
function gateOn(name, spec = {}) {
  const io = fakeIo({ table: FIX[name].table, ...spec });
  const lock = new WriteLock();
  return { io, lock, gate: new ChangesGate(io, lock), row: FIX[name].row };
}

// A gate with an open Discard card for a fixture, made by press and open through the same io; the log starts empty.
async function cardFor(name, spec = {}, where = HERE) {
  const g = gateOn(name, spec);
  assert.equal(g.gate.press("discard", g.row, ctxOf(g.io, where)), "read");
  assert.equal(await g.gate.open(), "card");
  assert.equal(g.gate.card?.path, g.row.path);
  g.io.clear();
  return g;
}

const panel = (outcome) => (outcome ? [outcome.title, ...(outcome.lines ?? [])] : []);
const gitWrites = (io) => io.writes().map(([cmd, args, opts]) => [base(cmd), args, opts]);

// Nothing was written, nothing went to the Trash, no card, the lock is free.
function assertNothingRan(io, gate, lock) {
  assert.deepEqual(io.writes(), []);
  assert.deepEqual(io.trashed, []);
  assert.equal(gate.card, null);
  assert.equal(lock.running, null);
  assert.equal(lock.checking, null);
}

// ---------- readFileState ----------

test("readFileState: a modified file gives its entry, file:<hash>, no target, and reads only", async () => {
  const io = fakeIo({ table: { "a.txt": { xy: " M", indexBlob: "blob-1", disk: "text-1", mode: "100755", headMode: "100644", worktreeMode: "100644" } } });
  const s = await readFileState(io, HERE, FIX.modified.row);
  assert.equal(s.error, undefined, JSON.stringify(s));
  assert.equal(s.root, ROOT);
  assert.equal(s.gitDir, `${ROOT}/.git`);
  assert.equal(s.on, null);
  assert.equal(s.op, null);
  assert.equal(s.entry.xy, " M");
  assert.equal(s.entry.hI, hashOf("blob-1"));
  assert.equal(s.entry.mI, "100755");
  assert.equal(s.disk, `file:${hashOf("text-1")}`);
  assert.equal(s.target, null);
  assert.deepEqual(io.writes(), []);
  assert.deepEqual(io.trashed, []);
});

for (const [name, disk, want] of [["absent", "absent", "absent"], ["not a readable file", "other", "other"], ["unknown", "unknown", "unknown"]]) {
  test(`readFileState: a work tree that is ${name} gives disk "${want}"`, async () => {
    const io = fakeIo({ table: { "a.txt": { xy: " M", disk } } });
    const s = await readFileState(io, HERE, FIX.modified.row);
    assert.equal(s.error, undefined, JSON.stringify(s));
    assert.equal(s.disk, want);
  });
}

test("readFileState: the target of a deleted row is its path, of a renamed row its from", async () => {
  const del = await readFileState(fakeIo({ table: FIX.deleted.table }), HERE, FIX.deleted.row);
  assert.equal(del.target, "absent");
  const back = await readFileState(fakeIo({ table: { "a.txt": { xy: " D", disk: "back" } } }), HERE, FIX.deleted.row);
  assert.equal(back.target, "exists");
  const ren = await readFileState(fakeIo({ table: FIX.renamed.table }), HERE, FIX.renamed.row);
  assert.equal(ren.entry.from, "old.txt");
  assert.equal(ren.target, "absent");
  const renBack = await readFileState(fakeIo({ table: { ...FIX.renamed.table, "old.txt": {} } }), HERE, FIX.renamed.row);
  assert.equal(renBack.target, "exists");
  const renUnknown = await readFileState(fakeIo({ table: { ...FIX.renamed.table, "old.txt": { disk: "unknown" } } }), HERE, FIX.renamed.row);
  assert.equal(renUnknown.target, "unknown");
});

test("readFileState: an operation file in the git dir gives op", async () => {
  const s = await readFileState(fakeIo({ table: FIX.modified.table, ops: ["MERGE_HEAD"] }), HERE, FIX.modified.row);
  assert.equal(s.op, "merge");
});

test("readFileState: a path git no longer lists gives no entry", async () => {
  const s = await readFileState(fakeIo({ table: { "a.txt": {} } }), HERE, FIX.modified.row);
  assert.equal(s.error, undefined, JSON.stringify(s));
  assert.equal(s.entry ?? null, null);
});

for (const [name, spec] of [
  ["a non-zero status", { fail: ["status"] }],
  ["a non-zero rev-parse", { fail: ["dirs"] }],
  ["a rejected rev-parse", { reject: ["dirs"] }],
  ["a rejected status", { reject: ["status"] }],
  ["a rejected file read", { readReject: true }],
]) {
  test(`readFileState gives { error } for ${name}`, async () => {
    const s = await readFileState(fakeIo({ table: FIX.modified.table, ...spec }), HERE, FIX.modified.row);
    assert.ok(s && s.error, JSON.stringify(s));
    assert.equal(s.root, undefined);
  });
}

test("readFileState passes { on } to every exec and file read and runs git with -C", async () => {
  const io = fakeIo({ table: FIX.renamed.table });
  await readFileState(io, { cwd: ROOT, on: "devbox" }, FIX.renamed.row);
  assert.ok(io.calls.length >= 4, io.kinds().join(" "));
  for (const [cmd, args, opts] of io.calls) {
    assert.equal(opts?.on, "devbox", `${cmd} ${args.join(" ")}`);
    if (base(cmd) === "git") assert.ok(args.includes("-C"), args.join(" "));
  }
  assert.ok(io.files.length > 0);
  for (const [path, opts] of io.files) assert.equal(opts?.on, "devbox", path);
  assert.deepEqual(io.writes(), []);
});

// ---------- AC11: the press reads again, and only reads ----------

test("AC11: press(discard) answers read and runs no command and reads no file", async () => {
  const { io, gate, lock, row: r } = gateOn("modified");
  assert.equal(gate.press("discard", r, ctxOf(io)), "read");
  assert.equal(gate.card, null);
  await turns();
  assert.deepEqual(io.calls, []);
  assert.deepEqual(io.files, []);
  assert.equal(lock.running, null);
  assert.equal(lock.checking, null);
});

test("AC11: open() reads the file state and writes nothing; the card holds the row", async () => {
  const { io, gate, lock, row: r } = gateOn("modified");
  assert.equal(gate.press("discard", r, ctxOf(io)), "read");
  assert.equal(await gate.open(), "card");
  await turns();
  assert.ok(io.kinds().includes("dirs") && io.kinds().includes("status"), io.kinds().join(" "));
  assert.deepEqual(io.writes(), []);
  assert.deepEqual(io.trashed, []);
  assert.equal(gate.card.action, "discard");
  assert.equal(gate.card.root, ROOT);
  assert.equal(gate.card.on, null);
  assert.equal(gate.card.path, "a.txt");
  assert.equal(gate.card.xy, " M");
  assert.equal(lock.running, null);
  assert.equal(lock.checking, null);
});

for (const c of [
  { name: "the XY differs", fix: "modified", spec: { table: { "a.txt": { xy: "MM" } } } },
  { name: "the from differs", fix: "renamed", spec: { table: { "new.txt": { xy: "R ", from: "older.txt" } } } },
  { name: "the entry is missing", fix: "modified", spec: { table: { "a.txt": {} } } },
  { name: "the status read fails", fix: "modified", spec: { fail: ["status"] } },
  { name: "the rev-parse rejects", fix: "modified", spec: { reject: ["dirs"] } },
  { name: "a file read rejects", fix: "modified", spec: { readReject: true } },
]) {
  test(`AC11: when ${c.name} at the press read, no card opens and the tab says the file changed`, async () => {
    const { io, gate, lock, row: r } = gateOn(c.fix, c.spec);
    assert.equal(gate.press("discard", r, ctxOf(io)), "read");
    const answer = await gate.open();
    await turns();
    assert.notEqual(answer, "card");
    assertNothingRan(io, gate, lock);
    assert.equal(gate.result?.title, NOT_RUN, JSON.stringify(gate.result));
    assert.ok(panel(gate.result).includes(PRESS_STALE), JSON.stringify(gate.result));
  });
}

for (const name of ["modified", "renamed"]) {
  test(`AC11 control: the same ${name} row unchanged opens a card`, async () => {
    const { io, gate, row: r } = gateOn(name);
    assert.equal(gate.press("discard", r, ctxOf(io)), "read");
    assert.equal(await gate.open(), "card");
    assert.equal(gate.card?.path, r.path);
    assert.equal(gate.result, null);
    assert.deepEqual(io.writes(), []);
  });
}

// ---------- Submodule and an operation found by the press read ----------

test("D4: a submodule found by the press read opens no card and says Submodule: use a terminal", async () => {
  const { io, gate, lock, row: r } = gateOn("modified", { table: { "a.txt": { xy: " M", mode: "160000", sub: "SC.." } } });
  assert.equal(gate.press("discard", r, ctxOf(io)), "read");
  await gate.open();
  assertNothingRan(io, gate, lock);
  assert.equal(gate.result?.title, NOT_RUN);
  assert.ok(panel(gate.result).includes("Submodule: use a terminal"), JSON.stringify(gate.result));
});

test("An operation found by the press read opens no card and says Finish the <op> first", async () => {
  const { io, gate, lock, row: r } = gateOn("modified", { ops: ["rebase-merge/head-name"] });
  assert.equal(gate.press("discard", r, ctxOf(io)), "read");
  await gate.open();
  assertNothingRan(io, gate, lock);
  assert.equal(gate.result?.title, NOT_RUN);
  assert.ok(panel(gate.result).includes("Finish the rebase first"), JSON.stringify(gate.result));
});

// ---------- AC12: the re-check at confirm ----------

const AC12 = [
  { name: "the XY", fix: "modified", file: { "a.txt": { xy: "MM" } } },
  { name: "the from", fix: "renamed", file: { "new.txt": { from: "older.txt" } } },
  { name: "the index blob", fix: "modified", file: { "a.txt": { indexBlob: "blob-2" } } },
  // Only the index mode moves: the HEAD and work-tree modes stay 100644.
  { name: "the index mode", fix: "modified", file: { "a.txt": { mode: "100755", headMode: "100644", worktreeMode: "100644" } } },
  { name: "the work-tree hash with the same XY", fix: "modified", file: { "a.txt": { disk: "agent-edit" } } },
  { name: "the work tree now absent", fix: "modified", file: { "a.txt": { disk: "absent" } } },
  { name: "the work tree unknown", fix: "modified", file: { "a.txt": { disk: "unknown" } } },
  { name: "the HEAD commit", fix: "modified", change: { head: H2 } },
  { name: "the HEAD commit, from none to a first commit", fix: "added", spec: { head: null }, change: { head: H } },
  { name: "the root", fix: "modified", change: { root: OTHER }, where: { cwd: OTHER, on: null } },
  { name: "the machine", fix: "modified", cardWhere: { cwd: ROOT, on: "devbox" }, where: { cwd: ROOT, on: "other" } },
  { name: "a failed status", fix: "modified", change: { fail: ["status"] } },
  { name: "a rejected rev-parse", fix: "modified", change: { reject: ["dirs"] } },
];
for (const c of AC12) {
  test(`AC12: ${c.name} changed before confirm runs nothing and says nothing was discarded`, async () => {
    const { io, gate, lock } = await cardFor(c.fix, c.spec ?? {}, c.cardWhere ?? HERE);
    if (c.file) io.setFile(c.file);
    if (c.change) io.set(c.change);
    const outcome = await gate.confirm(Object.freeze(c.where ?? c.cardWhere ?? HERE), NO_NOTE);
    await turns();
    assertNothingRan(io, gate, lock);
    assert.equal(gate.result?.title, NOT_RUN, JSON.stringify(gate.result));
    assert.ok(panel(gate.result).includes(CONFIRM_STALE), JSON.stringify(gate.result));
    assert.equal(outcome?.kind, "not-run");
  });
}

// The plan's Texts table: an operation found at the confirm gives its own line (see the report: the spec's AC12 says
// the stale text for this case; the plan's contract is binding).
test("AC12: an operation started before confirm runs nothing and says Finish the merge first", async () => {
  const { io, gate, lock } = await cardFor("modified");
  io.set({ ops: ["MERGE_HEAD"] });
  await gate.confirm(HERE, NO_NOTE);
  await turns();
  assertNothingRan(io, gate, lock);
  assert.equal(gate.result?.title, NOT_RUN);
  assert.ok(panel(gate.result).includes("Finish the merge first"), JSON.stringify(gate.result));
});

for (const [fix, steps] of [
  ["modified", [U1("a.txt"), W1("a.txt")]],
  ["staged", [U1("a.txt"), W1("a.txt")]],
  ["deleted", [U1("a.txt"), W1("a.txt")]],
  ["stagedDelete", [U1("a.txt"), W1("a.txt")]],
]) {
  test(`AC12 control: a ${fix} card with nothing changed runs exactly the builder's steps, in order`, async () => {
    const { io, gate, lock } = await cardFor(fix);
    const outcome = await gate.confirm(HERE, NO_NOTE);
    await turns();
    assert.deepEqual(gitWrites(io), steps.map((args) => ["git", args, { on: null }]));
    assert.deepEqual(io.trashed, []);
    assert.equal(outcome?.kind, "done");
    assert.equal(gate.card, null);
    // AC35: a success stores no result.
    assert.equal(gate.result, null);
    assert.equal(lock.running, null);
    assert.equal(lock.checking, null);
  });
}

test("AC12 control: the reads of the re-check come before the first write", async () => {
  const { io, gate } = await cardFor("modified");
  await gate.confirm(HERE, NO_NOTE);
  const kinds = io.kinds();
  const first = kinds.findIndex((k) => !READS.has(k));
  assert.ok(first > 0, kinds.join(" "));
  assert.ok(kinds.slice(0, first).includes("dirs") && kinds.slice(0, first).includes("status"), kinds.join(" "));
  assert.ok(kinds.slice(0, first).includes("hash"), kinds.join(" "));
});

// ---------- AC13: the card closes and nothing runs ----------

for (const [name, close] of [
  ["cancel()", (gate) => gate.cancel()],
  ["drop()", (gate) => gate.drop()],
  ["drop(another root, same machine)", (gate) => gate.drop(OTHER, null)],
  ["drop(same root, another machine)", (gate) => gate.drop(ROOT, "devbox")],
  ["a press of Discard on another row", (gate, io) => {
    io.setFile({ "b.txt": { xy: " M" } });
    assert.equal(gate.press("discard", row("b.txt", " M"), ctxOf(io)), "read");
  }],
  ["a press of Stage on the same row", (gate, io) => { assert.equal(gate.press("stage", FIX.modified.row, ctxOf(io)), "run"); }],
]) {
  test(`AC13: ${name} closes the card and a kept confirm then runs nothing`, async () => {
    const { io, gate, lock } = await cardFor("modified");
    const keptConfirm = gate.confirm.bind(gate);
    close(gate, io);
    assert.equal(gate.card, null);
    const before = io.calls.length;
    assert.equal(await keptConfirm(HERE, NO_NOTE), null);
    await turns();
    assert.equal(io.calls.length, before);
    assert.deepEqual(io.writes(), []);
    assert.deepEqual(io.trashed, []);
    assert.equal(lock.running, null);
  });
}

for (const [name, close] of [["drop()", (gate) => gate.drop()], ["cancel()", (gate) => gate.cancel()]]) {
  test(`AC13: a card closed by ${name} while the re-check is held runs nothing`, async () => {
    const { io, gate, lock } = await cardFor("modified");
    const hold = deferred();
    io.set({ hold: { dirs: hold.promise } });
    const pending = gate.confirm(HERE, NO_NOTE);
    await until(() => io.kinds().includes("dirs"));
    close(gate);
    hold.resolve();
    await pending;
    await turns();
    assertNothingRan(io, gate, lock);
  });
}

for (const dropped of [true, false]) {
  test(dropped ? "AC13: drop() while the press read of open() is held opens no card and runs nothing"
    : "AC13 control: with no drop while the press read of open() is held, the card opens", async () => {
    const { io, gate, lock, row: r } = gateOn("modified");
    const hold = deferred();
    io.set({ hold: { dirs: hold.promise } });
    assert.equal(gate.press("discard", r, ctxOf(io)), "read");
    const pending = gate.open();
    await until(() => io.kinds().includes("dirs"));
    if (dropped) gate.drop();
    hold.resolve();
    const answer = await pending;
    await turns();
    if (dropped) {
      assert.notEqual(answer, "card");
      assertNothingRan(io, gate, lock);
    } else {
      assert.equal(answer, "card");
      assert.equal(gate.card?.path, "a.txt");
      assert.deepEqual(io.writes(), []);
    }
  });
}

test("AC13 control: a card not closed while the re-check is held runs its steps", async () => {
  const { io, gate } = await cardFor("modified");
  const hold = deferred();
  io.set({ hold: { dirs: hold.promise } });
  const pending = gate.confirm(HERE, NO_NOTE);
  await until(() => io.kinds().includes("dirs"));
  hold.resolve();
  await pending;
  assert.equal(io.writes().length, 2);
});

// ---------- AC14: a file back on disk at the path Discard would restore ----------

for (const [fix, file, name] of [
  ["deleted", { "a.txt": { disk: "came-back" } }, "a.txt"],
  ["stagedDelete", { "a.txt": { disk: "came-back" } }, "a.txt"],
  ["renamed", { "old.txt": { disk: "came-back" } }, "old.txt"],
]) {
  test(`AC14: a ${fix} card whose ${name} exists at confirm restores nothing and says so`, async () => {
    const { io, gate, lock } = await cardFor(fix);
    io.setFile(file);
    await gate.confirm(HERE, NO_NOTE);
    await turns();
    assertNothingRan(io, gate, lock);
    assert.equal(gate.result?.title, NOT_RUN);
    assert.ok(panel(gate.result).includes(exists(name)), JSON.stringify(gate.result));
  });

  test(`AC14: a ${fix} row whose ${name} exists at the press opens no card and says so`, async () => {
    const { io, gate, lock, row: r } = gateOn(fix);
    io.setFile(file);
    assert.equal(gate.press("discard", r, ctxOf(io)), "read");
    assert.notEqual(await gate.open(), "card");
    await turns();
    assertNothingRan(io, gate, lock);
    assert.equal(gate.result?.title, NOT_RUN);
    assert.ok(panel(gate.result).includes(exists(name)), JSON.stringify(gate.result));
  });
}

for (const [fix, file] of [["deleted", { "a.txt": { disk: "unknown" } }], ["renamed", { "old.txt": { disk: "unknown" } }]]) {
  test(`AC14: an unknown answer of the existence check for a ${fix} card gives the stale text and no write`, async () => {
    const { io, gate, lock } = await cardFor(fix);
    io.setFile(file);
    await gate.confirm(HERE, NO_NOTE);
    await turns();
    assertNothingRan(io, gate, lock);
    assert.ok(panel(gate.result).includes(CONFIRM_STALE), JSON.stringify(gate.result));
  });
}

test("AC14: an unknown answer of the existence check of from at the press opens no card and says the file changed", async () => {
  const { io, gate, lock, row: r } = gateOn("renamed", { table: { ...FIX.renamed.table, "old.txt": { disk: "unknown" } } });
  assert.equal(gate.press("discard", r, ctxOf(io)), "read");
  assert.notEqual(await gate.open(), "card");
  await turns();
  assertNothingRan(io, gate, lock);
  assert.ok(panel(gate.result).includes(PRESS_STALE), JSON.stringify(gate.result));
});

test("AC14 control: a deleted card with the path still absent restores it", async () => {
  const { io, gate } = await cardFor("deleted");
  await gate.confirm(HERE, NO_NOTE);
  assert.deepEqual(gitWrites(io), [["git", U1("a.txt"), { on: null }], ["git", W1("a.txt"), { on: null }]]);
});

test("AC14 control: a renamed card with from still absent runs U2, W1 on from, then the Trash of the path", async () => {
  const { io, gate } = await cardFor("renamed");
  await gate.confirm(HERE, NO_NOTE);
  assert.deepEqual(gitWrites(io), [["git", U2("old.txt", "new.txt"), { on: null }], ["git", W1("old.txt"), { on: null }]]);
  assert.deepEqual(io.trashed.map((args) => args[0]), [`${ROOT}/new.txt`]);
});

// ---------- AC15: unsaved Notes edits of the same file ----------

test("AC15: a dirty note of the same absolute path opens no card, reads nothing and says so", async () => {
  const { io, gate, lock, row: r } = gateOn("modified");
  const note = Object.freeze({ path: `${ROOT}/a.txt`, dirty: true });
  assert.equal(gate.press("discard", r, ctxOf(io, HERE, { note })), null);
  assert.equal(await gate.open(), null);
  await turns();
  assert.deepEqual(io.calls, []);
  assert.deepEqual(io.files, []);
  assertNothingRan(io, gate, lock);
  assert.equal(gate.result?.title, NOT_RUN);
  assert.ok(panel(gate.result).includes(NOTE_EDITS), JSON.stringify(gate.result));
});

for (const fix of ["modified", "untracked"]) {
  test(`AC15: a note that got dirty between a ${fix} card and the confirm runs nothing and says so`, async () => {
    const { io, gate, lock } = await cardFor(fix);
    await gate.confirm(HERE, Object.freeze({ path: `${ROOT}/${FIX[fix].row.path}`, dirty: true }));
    await turns();
    assertNothingRan(io, gate, lock);
    assert.ok(panel(gate.result).includes(NOTE_EDITS), JSON.stringify(gate.result));
  });
}

for (const [name, note] of [
  ["a clean note of the same path", { path: `${ROOT}/a.txt`, dirty: false }],
  ["a dirty note of another path", { path: `${ROOT}/b.txt`, dirty: true }],
  ["no note", null],
]) {
  test(`AC15 control: ${name} lets the press read and the confirm run`, async () => {
    const { io, gate, row: r } = gateOn("modified");
    const frozen = note && Object.freeze(note);
    assert.equal(gate.press("discard", r, ctxOf(io, HERE, { note: frozen })), "read");
    assert.equal(await gate.open(), "card");
    io.clear();
    await gate.confirm(HERE, frozen);
    assert.equal(io.writes().length, 2);
  });
}

// ---------- AC18: the Trash comes last, and only after every git step passed ----------

for (const [fix, steps, target] of [
  ["added", [U1("new.txt")], "new.txt"],
  ["renamed", [U2("old.txt", "new.txt"), W1("old.txt")], "new.txt"],
  ["copied", [U1("copy.txt")], "copy.txt"],
  ["untracked", [], "x.txt"],
]) {
  test(`AC18: a ${fix} Discard runs its git steps, then one Trash call of exactly <root>/<path>`, async () => {
    const { io, gate, lock } = await cardFor(fix);
    await gate.confirm(HERE, NO_NOTE);
    assert.deepEqual(gitWrites(io), steps.map((args) => ["git", args, { on: null }]));
    assert.deepEqual(io.trashed.map((args) => args[0]), [`${ROOT}/${target}`]);
    const last = io.order.findLastIndex((k) => k !== "trash" && !READS.has(k));
    assert.ok(io.order.indexOf("trash") > last, io.order.join(" "));
    assert.equal(lock.running, null);
  });
}

test("AC18: a copied Discard never names from in any step", async () => {
  const { io, gate } = await cardFor("copied");
  await gate.confirm(HERE, NO_NOTE);
  for (const [, args] of io.writes()) assert.ok(!args.includes("orig.txt"), args.join(" "));
  for (const args of io.trashed) assert.ok(!String(args[0]).endsWith("orig.txt"), String(args[0]));
});

test("AC18: an added row with no commit runs U3, then the Trash", async () => {
  const { io, gate } = await cardFor("added", { head: null });
  await gate.confirm(HERE, NO_NOTE);
  assert.deepEqual(gitWrites(io), [["git", U3("new.txt"), { on: null }]]);
  assert.deepEqual(io.trashed.map((args) => args[0]), [`${ROOT}/new.txt`]);
});

test("AC18: an added row whose file is not on disk runs U1 and calls no Trash", async () => {
  const { io, gate } = await cardFor("addedGone");
  await gate.confirm(HERE, NO_NOTE);
  assert.deepEqual(gitWrites(io), [["git", U1("new.txt"), { on: null }]]);
  assert.deepEqual(io.trashed, []);
});

for (const [fix, failing, ran] of [
  ["modified", U1("a.txt"), [U1("a.txt")]],
  ["added", U1("new.txt"), [U1("new.txt")]],
  ["renamed", U2("old.txt", "new.txt"), [U2("old.txt", "new.txt")]],
  ["renamed", W1("old.txt"), [U2("old.txt", "new.txt"), W1("old.txt")]],
]) {
  test(`AC18: a ${fix} Discard whose step ${failing.slice(3).join(" ")} fails stops there: no later step, no Trash`, async () => {
    const { io, gate, lock } = await cardFor(fix);
    const stderr = "hint: try this\nfatal: fake step failure\n";
    io.set({ write: (cmd, args) => (JSON.stringify(args) === JSON.stringify(failing) ? { code: 1, stderr } : null) });
    const outcome = await gate.confirm(HERE, NO_NOTE);
    await turns();
    assert.deepEqual(gitWrites(io), ran.map((args) => ["git", args, { on: null }]));
    assert.deepEqual(io.trashed, []);
    assert.equal(outcome?.kind, "failed");
    assert.equal(outcome.title, "Discard failed");
    assert.ok(outcome.lines.includes("fatal: fake step failure"), JSON.stringify(outcome.lines));
    assert.ok(!outcome.lines.some((l) => l.startsWith("hint:")), JSON.stringify(outcome.lines));
    assert.equal(gate.result?.kind, "failed");
    assert.equal(lock.running, null);
  });
}

for (const [fix, text] of [
  ["added", "new.txt is out of the index but still on disk: Permission denied"],
  ["copied", "copy.txt is out of the index but still on disk: Permission denied"],
  ["renamed", "new.txt is out of the index but still on disk: Permission denied"],
  ["untracked", "x.txt was not moved to the Trash: Permission denied"],
]) {
  test(`AC18: a failed Trash after a ${fix} Discard says "${text}"`, async () => {
    const { io, gate, lock } = await cardFor(fix, { trash: { ok: false, reason: "Permission denied" } });
    await gate.confirm(HERE, NO_NOTE);
    assert.equal(io.trashed.length, 1);
    assert.equal(gate.result?.title, "Discard failed");
    assert.ok(panel(gate.result).includes(text), JSON.stringify(gate.result));
    assert.equal(lock.running, null);
  });
}

// ---------- AC19: a folder ----------

test("AC19: press(discard) on a folder row answers null and runs nothing", async () => {
  const { io, gate, lock, row: r } = gateOn("folder");
  assert.equal(gate.press("discard", r, ctxOf(io)), null);
  assert.equal(await gate.open(), null);
  await turns();
  assert.deepEqual(io.calls, []);
  assert.deepEqual(io.files, []);
  assertNothingRan(io, gate, lock);
});

// The hand-made cards come from a real untracked card; the folder and the second file read the same disk hash, so only
// the folder rule can stop the folder card (the control proves the copy passes the re-check).
async function handMade() {
  const g = await cardFor("untracked", { table: { "x.txt": { xy: "??", disk: "same" } } });
  g.io.setFile({ "dir/": { xy: "??", disk: "same" }, "y.txt": { xy: "??", disk: "same" } });
  return g;
}

test("AC19: confirm on a hand-made folder card runs nothing", async () => {
  const { io, gate, lock } = await handMade();
  gate.card = { ...gate.card, path: "dir/", kind: "folder" };
  await gate.confirm(HERE, NO_NOTE);
  await turns();
  assert.deepEqual(io.writes(), []);
  assert.deepEqual(io.trashed, []);
  assert.equal(lock.running, null);
});

test("AC19 control: the same hand-made card for a file moves that file to the Trash", async () => {
  const { io, gate } = await handMade();
  gate.card = { ...gate.card, path: "y.txt" };
  await gate.confirm(HERE, NO_NOTE);
  assert.deepEqual(io.trashed.map((args) => args[0]), [`${ROOT}/y.txt`]);
});

// ---------- AC24: the machine of the row ----------

const DEVBOX = Object.freeze({ cwd: ROOT, on: "devbox" });

for (const fix of ["modified", "deleted"]) {
  test(`AC24: every exec and file read of a remote ${fix} Discard passes the row's machine`, async () => {
    const { io, gate, row: r } = gateOn(fix);
    assert.equal(gate.press("discard", r, ctxOf(io, DEVBOX)), "read");
    assert.equal(await gate.open(), "card");
    await gate.confirm(DEVBOX, NO_NOTE);
    assert.equal(io.writes().length, 2);
    for (const [cmd, args, opts] of io.calls) assert.equal(opts?.on, "devbox", `${cmd} ${args.join(" ")}`);
    assert.ok(io.files.length > 0);
    for (const [path, opts] of io.files) assert.equal(opts?.on, "devbox", path);
    // A git step runs with { on } only: no timeout option.
    for (const [, , opts] of io.writes()) assert.deepEqual(opts, { on: "devbox" });
  });
}

test("AC24: Stage and Unstage on a remote repo pass the row's machine", async () => {
  for (const [action, fix, args] of [["stage", "modified", S1("a.txt")], ["unstage", "staged", U1("a.txt")]]) {
    const { io, gate, row: r } = gateOn(fix);
    assert.equal(gate.press(action, r, ctxOf(io, DEVBOX)), "run", action);
    await gate.run();
    assert.deepEqual(gitWrites(io), [["git", args, { on: "devbox" }]], action);
  }
});

for (const fix of ["untracked", "added", "copied", "renamed"]) {
  test(`AC24: press(discard) on a remote ${fix} row answers null and runs nothing`, async () => {
    const { io, gate, lock, row: r } = gateOn(fix);
    assert.equal(gate.press("discard", r, ctxOf(io, DEVBOX)), null);
    assert.equal(await gate.open(), null);
    await turns();
    assert.deepEqual(io.calls, []);
    assert.deepEqual(io.files, []);
    assertNothingRan(io, gate, lock);
  });
}

for (const fix of ["untracked", "added"]) {
  test(`AC24: a hand-made remote ${fix} card never calls the Trash and writes nothing`, async () => {
    const { io, gate } = await cardFor(fix);
    gate.card = { ...gate.card, on: "devbox" };
    await gate.confirm(DEVBOX, NO_NOTE);
    await turns();
    assert.deepEqual(io.trashed, []);
    assert.deepEqual(io.writes(), []);
  });

  test(`AC24 control: the same ${fix} card on the local machine calls the Trash`, async () => {
    const { io, gate } = await cardFor(fix);
    gate.card = { ...gate.card };
    await gate.confirm(HERE, NO_NOTE);
    assert.equal(io.trashed.length, 1);
  });
}

// ---------- Stage and Unstage run ----------

for (const [action, fix, args] of [["stage", "modified", S1("a.txt")], ["unstage", "staged", U1("a.txt")], ["stage", "untracked", S1("x.txt")]]) {
  test(`${action} on a ${fix} row answers run, runs nothing until run(), then exactly one step`, async () => {
    const { io, gate, lock, row: r } = gateOn(fix);
    assert.equal(gate.press(action, r, ctxOf(io)), "run");
    assert.equal(gate.card, null);
    await turns();
    assert.deepEqual(io.calls, []);
    const outcome = await gate.run();
    assert.deepEqual(gitWrites(io), [["git", args, { on: null }]]);
    assert.deepEqual(io.trashed, []);
    assert.equal(outcome?.kind, "done");
    assert.equal(gate.result, null);
    assert.equal(lock.running, null);
    assert.equal(lock.checking, null);
  });
}

// ---------- a rejected exec, a failed exit, and the lock after every end ----------

test("A rejected exec in a Discard step gives no-answer with the 30 s text and stops the list", async () => {
  const message = "`herdr.exec`: git took longer than it may and was stopped";
  const { io, gate, lock } = await cardFor("modified", { write: () => { throw new Error(message); } });
  const outcome = await gate.confirm(HERE, NO_NOTE);
  await turns();
  assert.deepEqual(gitWrites(io), [["git", U1("a.txt"), { on: null }]]);
  assert.equal(outcome?.kind, "no-answer");
  assert.equal(outcome.title, "Discard failed");
  assert.deepEqual(outcome.lines, [NO_ANSWER]);
  assert.ok(outcome.full.includes(message), outcome.full);
  assert.equal(gate.result?.kind, "no-answer");
  assert.equal(lock.running, null);
  assert.equal(lock.checking, null);
});

test("A rejected exec in a renamed Discard step calls no Trash", async () => {
  const { io, gate, lock } = await cardFor("renamed", { write: () => { throw new Error("no answer"); } });
  await gate.confirm(HERE, NO_NOTE);
  await turns();
  assert.equal(io.writes().length, 1);
  assert.deepEqual(io.trashed, []);
  assert.equal(lock.running, null);
});

test("A rejected Stage gives no-answer with the 30 s text and frees the lock", async () => {
  const { io, gate, lock, row: r } = gateOn("modified", { write: () => { throw new Error("no answer"); } });
  assert.equal(gate.press("stage", r, ctxOf(io)), "run");
  const outcome = await gate.run();
  assert.equal(outcome?.kind, "no-answer");
  assert.equal(outcome.title, "Stage failed");
  assert.deepEqual(outcome.lines, [NO_ANSWER]);
  assert.equal(lock.running, null);
});

test("A Stage with a non-zero exit fails with git's lines and frees the lock", async () => {
  const { io, gate, lock, row: r } = gateOn("modified", { write: { code: 128, stderr: "fatal: Unable to create index.lock\n" } });
  assert.equal(gate.press("stage", r, ctxOf(io)), "run");
  const outcome = await gate.run();
  assert.equal(outcome?.kind, "failed");
  assert.equal(outcome.title, "Stage failed");
  assert.deepEqual(outcome.lines, ["fatal: Unable to create index.lock"]);
  assert.equal(gate.result?.kind, "failed");
  assert.equal(lock.running, null);
});

test("A Trash call that throws still frees the lock", async () => {
  const { gate, lock } = await cardFor("untracked", { trash: () => { throw new Error("trash broke"); } });
  await gate.confirm(HERE, NO_NOTE).catch(() => null);
  assert.equal(lock.running, null);
  assert.equal(lock.checking, null);
});

test("While a Discard confirm runs, lock.running names it from the re-check on", async () => {
  const { io, gate, lock } = await cardFor("modified");
  const hold = deferred();
  io.set({ hold: { dirs: hold.promise } });
  const pending = gate.confirm(HERE, NO_NOTE);
  await until(() => io.kinds().includes("dirs"));
  assert.equal(lock.running?.action, "discard");
  assert.equal(lock.running.root, ROOT);
  assert.equal(lock.running.on, null);
  hold.resolve();
  await pending;
  assert.equal(lock.running, null);
});

test("While the press read runs, lock.checking names the Discard; it is free after", async () => {
  const { io, gate, lock, row: r } = gateOn("modified");
  const hold = deferred();
  io.set({ hold: { dirs: hold.promise } });
  assert.equal(gate.press("discard", r, ctxOf(io)), "read");
  const pending = gate.open();
  await until(() => io.kinds().includes("dirs"));
  assert.equal(lock.checking?.action, "discard");
  assert.equal(lock.running, null);
  hold.resolve();
  assert.equal(await pending, "card");
  assert.equal(lock.checking, null);
});
