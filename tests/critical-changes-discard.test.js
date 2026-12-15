// AC-CHG-7 [critical: data]: Discard on a file (a hover icon on the row) asks first with a confirm card; a double click does
// not confirm; it runs only for the file states it was designed for and refuses any other disk state; a file that is not
// in HEAD goes to the Trash. The copied Herdsidian gate tests (changes-actions-gate/-builders/-lock) pin the lib; here the
// safety cases the Herdsidian view kits carried (case and Unicode twins, a folder at a file path, real repos) are written
// again at gate level, on the mod's WriteGate (mods/sh-changes/commit-gate.js) and a real scratch repo (repo-kit.js).
// Run by hand once: real-git fixtures can pass for the wrong reason (vault pitfall 2026-12-03).
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { makeRepo, cleanTemps } from "./support/repo-kit.js";

after(cleanTemps);

let gateApi, WriteLock;
const loaded = Promise.all([import("../mods/sh-changes/commit-gate.js"), import("../lib/git-lock.js")]).then(
  ([g, l]) => { gateApi = g; ({ WriteLock } = l); return null; }, (error) => error);
const test = (name, fn) => nodeTest(name, async (t) => { const error = await loaded; if (error) throw error; return fn(t); });

const BASE = "one\ntwo\nthree\nfour\nfive\n";
const NOT_RUN = "Discard did not run";
const PRESS_STALE = "The file changed. Check again.";
const CONFIRM_STALE = "The file changed since you asked. Nothing was discarded.";
const NOTE_EDITS = "Save or discard the note's edits first.";
const twinText = (other) => `Case twin of ${other}: use a terminal`;
const show = (v) => JSON.stringify(v);

const committed = (files = {}) => makeRepo({ files: { "f.txt": BASE, "keep.txt": "keep\n", ...files }, commit: true });
const whereOf = (repo) => Object.freeze({ cwd: repo.dir, on: null });
const rowAt = (repo, path, xy) => {
  const row = repo.rows().find((r) => r.path === path && r.xy === xy);
  assert.ok(row, `fixture: ${show(path)} is listed as ${show(xy)}; the list is ${show(repo.rows())}`);
  return row;
};

// The press of the hover icon and the read that opens the card, as the tab does.
async function arm(repo, path, xy, { note = null, op = null, io = repo.io, lock } = {}) {
  const row = rowAt(repo, path, xy);
  const gate = new gateApi.WriteGate(io, lock);
  const ctx = Object.freeze({ root: repo.dir, on: null, head: repo.head(), op, note,
    latest: (p) => repo.rows().find((r) => r.path === p && r.xy === row.xy)?.xy ?? repo.rows().find((r) => r.path === p)?.xy ?? null });
  const pressed = gate.press("discard", row, ctx);
  const opened = pressed === "read" ? await gate.open() : null;
  return { gate, row, pressed, opened };
}

const discard = async (repo, path, xy) => {
  const armed = await arm(repo, path, xy);
  assert.equal(armed.pressed, "read", "press");
  assert.equal(armed.opened, "card", `a card opens: ${show(armed.gate.result)}`);
  return { ...armed, out: await armed.gate.confirm(whereOf(repo), null) };
};

function assertSays(gate, out, title, line) {
  for (const [name, o] of [["returned", out], ["gate.result", gate.result]]) {
    assert.ok(o && typeof o === "object", `${name} is an outcome: ${show(o)}`);
    assert.equal(o.kind, "not-run", `${name} kind`);
    assert.equal(o.title, title, `${name} title`);
    assert.ok(Array.isArray(o.lines) && o.lines.includes(line), `${name} lines hold ${show(line)}: ${show(o.lines)}`);
  }
}

// Nothing ran: no write, no Trash call, no card, the work tree and the index are the same.
function assertNothingRan(repo, gate, before) {
  assert.deepEqual(repo.writes(), [], "no git write");
  assert.deepEqual(repo.io.trash.calls, [], "no Trash call");
  assert.equal(gate.card, null, "no card");
  assert.deepEqual(repo.snapshot(), before, "same work tree and index");
  assert.equal(gate.lock.running, null, "lock free");
  assert.equal(gate.lock.checking, null, "lock free");
}

const likeHead = (repo, path) => {
  assert.equal(repo.git("--literal-pathspecs", "diff", "HEAD", "--name-only", "-z", "--", path), "", `${path}: git diff HEAD is empty`);
  assert.equal(repo.git("--literal-pathspecs", "diff", "--cached", "--name-only", "-z", "--", path), "", `${path}: git diff --cached is empty`);
  assert.equal(repo.read(path), repo.git("show", `HEAD:${path}`), `${path} has HEAD's bytes`);
};
const indexEntry = (repo, path) => repo.index().find((r) => r.slice(r.indexOf("\t") + 1) === path) ?? null;

// ---- It asks first; a double click does not confirm ----

test("AC-CHG-7 the press reads, then opens a confirm card; nothing is written and nothing goes to the Trash before the yes", async () => {
  const repo = committed();
  repo.put("f.txt", "edited\n");
  const before = repo.snapshot();
  const { gate, pressed, opened } = await arm(repo, "f.txt", " M");
  assert.equal(pressed, "read");
  assert.equal(opened, "card");
  assert.equal(gate.card?.action, "discard");
  assert.equal(gate.card?.path, "f.txt");
  assert.deepEqual(repo.writes(), []);
  assert.deepEqual(repo.io.trash.calls, []);
  assert.deepEqual(repo.snapshot(), before);
});

test("AC-CHG-7 a double click on the Discard icon (two presses, two reads) leaves one card and confirms nothing", async () => {
  const repo = committed();
  repo.put("f.txt", "edited\n");
  const before = repo.snapshot();
  const row = rowAt(repo, "f.txt", " M");
  const gate = new gateApi.WriteGate(repo.io);
  const ctx = Object.freeze({ root: repo.dir, on: null, head: repo.head(), op: null, note: null, latest: () => " M" });
  assert.equal(gate.press("discard", row, ctx), "read");
  assert.equal(gate.press("discard", row, ctx), "read");
  const [a, b] = await Promise.all([gate.open(), gate.open()]);
  assert.deepEqual([a, b].sort(), ["card", null]);
  assert.equal(gate.card?.path, "f.txt");
  assert.deepEqual(repo.writes(), [], "two presses did not confirm");
  assert.deepEqual(repo.io.trash.calls, []);
  assert.deepEqual(repo.snapshot(), before);
});

test("AC-CHG-7 a second press while the card is open replaces the card; still nothing is confirmed", async () => {
  const repo = committed();
  repo.put("f.txt", "edited\n");
  const { gate, row } = await arm(repo, "f.txt", " M");
  const ctx = Object.freeze({ root: repo.dir, on: null, head: repo.head(), op: null, note: null, latest: () => " M" });
  assert.equal(gate.press("discard", row, ctx), "read");
  assert.equal(await gate.open(), "card");
  assert.deepEqual(repo.writes(), []);
  assert.equal(repo.read("f.txt"), "edited\n");
});

test("AC-CHG-7 a double click on yes runs the steps once: the second confirm does nothing", async () => {
  const repo = committed();
  repo.put("f.txt", "edited\n");
  const { gate } = await arm(repo, "f.txt", " M");
  const [a, b] = await Promise.all([gate.confirm(whereOf(repo), null), gate.confirm(whereOf(repo), null)]);
  assert.deepEqual([a, b].map((o) => o?.kind ?? null).sort(), ["done", null]);
  assert.equal(repo.writes().length, 2, "the two steps of one Discard, not four");
  likeHead(repo, "f.txt");
});

test("AC-CHG-7 a double click on yes for a file not in HEAD sends it to the Trash once", async () => {
  const repo = committed();
  repo.put("n.txt", "new\n");
  const { gate } = await arm(repo, "n.txt", "??");
  const [a, b] = await Promise.all([gate.confirm(whereOf(repo), null), gate.confirm(whereOf(repo), null)]);
  assert.deepEqual([a, b].map((o) => o?.kind ?? null).sort(), ["done", null]);
  assert.deepEqual(repo.io.trash.calls, [join(repo.dir, "n.txt")]);
  assert.equal(repo.trashed().length, 1);
});

test("AC-CHG-7 cancel closes the card; a later confirm runs nothing", async () => {
  const repo = committed();
  repo.put("f.txt", "edited\n");
  const before = repo.snapshot();
  const { gate } = await arm(repo, "f.txt", " M");
  gate.cancel();
  assert.equal(gate.card, null);
  assert.equal(await gate.confirm(whereOf(repo), null), null);
  assert.deepEqual(repo.writes(), []);
  assert.deepEqual(repo.snapshot(), before);
});

test("AC-CHG-7 a press while another write holds the shared lock is refused", async () => {
  const repo = committed();
  repo.put("f.txt", "edited\n");
  const lock = new WriteLock();
  lock.running = { action: "stage", root: repo.dir, on: null };
  const row = rowAt(repo, "f.txt", " M");
  const gate = new gateApi.WriteGate(repo.io, lock);
  assert.equal(gate.press("discard", row, { root: repo.dir, on: null, head: repo.head(), op: null, note: null, latest: () => " M" }), null);
  assert.deepEqual(repo.writes(), []);
});

// ---- The designed states: tracked files go back to HEAD ----

const TRACKED = {
  " M": (r) => r.put("f.txt", "edited\n"),
  "M ": (r) => { r.put("f.txt", "staged\n"); r.git("add", "--", "f.txt"); },
  "MM": (r) => { r.put("f.txt", "staged\n"); r.git("add", "--", "f.txt"); r.put("f.txt", "staged\nunstaged\n"); },
  " D": (r) => r.rm("f.txt"),
  "D ": (r) => r.git("rm", "-q", "--", "f.txt"),
  "MD": (r) => { r.put("f.txt", "staged\n"); r.git("add", "--", "f.txt"); r.rm("f.txt"); },
};

for (const [xy, make] of Object.entries(TRACKED)) {
  test(`AC-CHG-7 ${show(xy)}: a confirmed Discard brings the file's bytes and index entry back to HEAD's and calls no Trash`, async () => {
    const repo = committed();
    make(repo);
    const keep = indexEntry(repo, "keep.txt");
    const { out } = await discard(repo, "f.txt", xy);
    assert.equal(out?.kind, "done", show(out));
    likeHead(repo, "f.txt");
    assert.deepEqual(repo.io.trash.calls, []);
    assert.equal(indexEntry(repo, "keep.txt"), keep);
  });
}

// ---- A file not in HEAD goes to the Trash, never deleted ----

const NEW = "new file\nline two\n";
const NOT_IN_HEAD = {
  "A ": (r) => { r.put("n.txt", NEW); r.git("add", "--", "n.txt"); return NEW; },
  "AM": (r) => { r.put("n.txt", NEW); r.git("add", "--", "n.txt"); r.put("n.txt", `${NEW}more\n`); return `${NEW}more\n`; },
  " A": (r) => { r.put("n.txt", NEW); r.git("add", "-N", "--", "n.txt"); return NEW; },
  "??": (r) => { r.put("n.txt", NEW); return NEW; },
};

for (const [xy, make] of Object.entries(NOT_IN_HEAD)) {
  test(`AC-CHG-7 ${show(xy)}: a file that is not in HEAD leaves the index and goes to the Trash with its last bytes`, async () => {
    const repo = committed();
    const last = make(repo);
    const { out } = await discard(repo, "n.txt", xy);
    assert.equal(out?.kind, "done", show(out));
    assert.equal(indexEntry(repo, "n.txt"), null, "no index entry");
    assert.equal(existsSync(join(repo.dir, "n.txt")), false, "left the work tree");
    assert.deepEqual(repo.io.trash.calls, [join(repo.dir, "n.txt")], "one Trash call for <root>/n.txt");
    assert.deepEqual(repo.trashed().map((t) => t.text), [last], "the Trash holds the last bytes");
    likeHead(repo, "f.txt");
  });
}

test("AC-CHG-7 an added file that is gone from disk (AD) leaves the index and calls no Trash", async () => {
  const repo = committed();
  repo.put("n.txt", NEW);
  repo.git("add", "--", "n.txt");
  repo.rm("n.txt");
  const { out } = await discard(repo, "n.txt", "AD");
  assert.equal(out?.kind, "done", show(out));
  assert.equal(indexEntry(repo, "n.txt"), null);
  assert.deepEqual(repo.io.trash.calls, []);
});

test("AC-CHG-7 a repo with no commit: an added or untracked file leaves the index and goes to the Trash", async () => {
  for (const xy of ["A ", "??"]) {
    const repo = makeRepo({ files: { "other.txt": "other\n" } });
    repo.git("add", "--", "other.txt");
    const last = NOT_IN_HEAD[xy](repo);
    const other = indexEntry(repo, "other.txt");
    const { out } = await discard(repo, "n.txt", xy);
    assert.equal(out?.kind, "done", `${xy}: ${show(out)}`);
    assert.equal(indexEntry(repo, "n.txt"), null);
    assert.deepEqual(repo.trashed().map((t) => t.text), [last]);
    assert.equal(indexEntry(repo, "other.txt"), other);
    assert.equal(repo.read("other.txt"), "other\n");
  }
});

test("AC-CHG-7 a staged rename: the old path is back from HEAD and the new path leaves the index for the Trash", async () => {
  const repo = committed({ "old.txt": BASE });
  repo.git("mv", "--", "old.txt", "new.txt");
  assert.equal(rowAt(repo, "new.txt", "R ").from, "old.txt", "fixture: a rename of old.txt");
  const { out } = await discard(repo, "new.txt", "R ");
  assert.equal(out?.kind, "done", show(out));
  likeHead(repo, "old.txt");
  assert.equal(indexEntry(repo, "new.txt"), null);
  assert.deepEqual(repo.trashed().map((t) => t.text), [BASE]);
});

test("AC-CHG-7 the Trash fails: the file stays on disk, the outcome says Discard failed with the file's name and the reason", async () => {
  const repo = makeRepo({ files: { "f.txt": BASE }, commit: true, trash: "fail" });
  repo.put("n.txt", NEW);
  const { gate, out } = await discard(repo, "n.txt", "??");
  assert.equal(out?.kind, "failed");
  assert.equal(out.title, "Discard failed");
  assert.ok(out.lines[0].startsWith("n.txt was not moved to the Trash: "), show(out.lines));
  assert.equal(gate.result, out);
  assert.equal(repo.read("n.txt"), NEW, "the file is still on disk with its bytes");
  assert.equal(gate.lock.running, null);
});

// ---- Other disk states are refused ----

test("AC-CHG-7 a conflict row: Discard is not offered to the gate (press answers null), nothing runs", async () => {
  const repo = makeRepo({ files: { "a.txt": BASE }, commit: true });
  repo.conflict("a.txt");
  const before = repo.snapshot();
  const row = rowAt(repo, "a.txt", "UU");
  const gate = new gateApi.WriteGate(repo.io);
  assert.equal(gate.press("discard", row, { root: repo.dir, on: null, head: repo.head(), op: "merge", note: null, latest: () => "UU" }), null);
  assert.equal(await gate.open(), null);
  assert.equal(await gate.confirm(whereOf(repo), null), null);
  assertNothingRan(repo, gate, before);
});

test("AC-CHG-7 a row git does not list as one of the designed pairs ('!!') is refused at the press", async () => {
  const repo = committed();
  const before = repo.snapshot();
  const gate = new gateApi.WriteGate(repo.io);
  assert.equal(gate.press("discard", { path: "f.txt", from: null, xy: "!!" }, { root: repo.dir, on: null, head: repo.head(), op: null, note: null, latest: () => "!!" }), null);
  assertNothingRan(repo, gate, before);
});

test("AC-CHG-7 a merge in progress: press answers null with no read and no card", async () => {
  const repo = committed();
  repo.put("f.txt", "edited\n");
  const before = repo.snapshot();
  const { gate, pressed } = await arm(repo, "f.txt", " M", { op: "merge" });
  assert.equal(pressed, null);
  assertNothingRan(repo, gate, before);
});

test("AC-CHG-7 a note with unsaved edits of this file: no card, the outcome says to save or discard the note first", async () => {
  const repo = committed();
  repo.put("f.txt", "edited\n");
  const before = repo.snapshot();
  const { gate, pressed } = await arm(repo, "f.txt", " M", { note: { path: join(repo.dir, "f.txt"), dirty: true } });
  assert.equal(pressed, null);
  assert.ok(gate.result?.lines.includes(NOTE_EDITS), show(gate.result));
  assertNothingRan(repo, gate, before);
});

test("AC-CHG-7 a path that leaves the root ('../outside.txt') or is absolute opens no card and touches nothing", async () => {
  const repo = committed();
  const outside = join(repo.base, "outside.txt");
  writeFileSync(outside, "outside\n");
  const before = repo.snapshot();
  for (const path of ["../outside.txt", outside]) {
    const gate = new gateApi.WriteGate(repo.io);
    const row = { path, from: null, xy: "??" };
    const pressed = gate.press("discard", row, { root: repo.dir, on: null, head: repo.head(), op: null, note: null, latest: () => "??" });
    const opened = pressed === "read" ? await gate.open() : null;
    assert.notEqual(opened, "card", path);
    assert.equal(await gate.confirm(whereOf(repo), null), null);
    assertNothingRan(repo, gate, before);
  }
  assert.equal(readFileSync(outside, "utf8"), "outside\n");
  assert.deepEqual(repo.trashed(), []);
});

// ---- A folder at a file path ----

const PRECIOUS = "precious bytes\n";
function folderAt(repo, path) {
  rmSync(join(repo.dir, path), { recursive: true, force: true });
  mkdirSync(join(repo.dir, path));
  writeFileSync(join(repo.dir, path, "precious.txt"), PRECIOUS);
}

test("AC-CHG-7 an added path (AD) that became a folder with an unlisted file: no card, nothing runs, the folder is intact", async () => {
  const repo = committed();
  repo.put("x", BASE);
  repo.git("add", "--", "x");
  folderAt(repo, "x");
  const before = repo.snapshot();
  const { gate, pressed, opened } = await arm(repo, "x", "AD");
  assert.equal(pressed, "read");
  assert.notEqual(opened, "card");
  assertSays(gate, opened, NOT_RUN, PRESS_STALE);
  assert.equal(await gate.confirm(whereOf(repo), null), null);
  assertNothingRan(repo, gate, before);
  assert.equal(readFileSync(join(repo.dir, "x", "precious.txt"), "utf8"), PRECIOUS);
});

test("AC-CHG-7 an AD card for an absent x, then x becomes a folder before the yes: nothing runs", async () => {
  const repo = committed();
  repo.put("x", BASE);
  repo.git("add", "--", "x");
  repo.rm("x");
  const { gate, pressed, opened } = await arm(repo, "x", "AD");
  assert.equal(pressed, "read");
  assert.equal(opened, "card");
  folderAt(repo, "x");
  const before = repo.snapshot();
  const out = await gate.confirm(whereOf(repo), null);
  assertSays(gate, out, NOT_RUN, CONFIRM_STALE);
  assertNothingRan(repo, gate, before);
  assert.equal(readFileSync(join(repo.dir, "x", "precious.txt"), "utf8"), PRECIOUS);
});

test("AC-CHG-7 a renamed row (RD) whose new path became a folder: no card, nothing runs", async () => {
  const repo = committed({ "old.txt": BASE });
  repo.git("mv", "--", "old.txt", "new.txt");
  folderAt(repo, "new.txt");
  const before = repo.snapshot();
  const { gate, pressed, opened } = await arm(repo, "new.txt", "RD");
  assert.equal(pressed, "read");
  assert.notEqual(opened, "card");
  assertSays(gate, opened, NOT_RUN, PRESS_STALE);
  assertNothingRan(repo, gate, before);
});

// ---- The re-check: the file changed between the card and the yes ----

test("AC-CHG-7 an agent-like write between the card and the yes (same ' M', other bytes): nothing runs and the card closes", async () => {
  const repo = committed();
  repo.put("f.txt", "edited\n");
  const { gate, opened } = await arm(repo, "f.txt", " M");
  assert.equal(opened, "card");
  repo.put("f.txt", "edited again by an agent\n");
  const before = repo.snapshot();
  const out = await gate.confirm(whereOf(repo), null);
  assertSays(gate, out, NOT_RUN, CONFIRM_STALE);
  assertNothingRan(repo, gate, before);
  assert.equal(repo.read("f.txt"), "edited again by an agent\n");
});

test("AC-CHG-7 a second git add between the card and the yes changes the index blob with the same 'MM': nothing runs", async () => {
  const repo = committed();
  TRACKED.MM(repo);
  const { gate, opened } = await arm(repo, "f.txt", "MM");
  assert.equal(opened, "card");
  const work = readFileSync(join(repo.dir, "f.txt"));
  repo.put("f.txt", "staged again by an agent\n");
  repo.git("add", "--", "f.txt");
  writeFileSync(join(repo.dir, "f.txt"), work);
  const before = repo.snapshot();
  const out = await gate.confirm(whereOf(repo), null);
  assertSays(gate, out, NOT_RUN, CONFIRM_STALE);
  assertNothingRan(repo, gate, before);
});

test("AC-CHG-7 a staged delete (D ) with a new file at the path made after the card: nothing runs, nothing is restored", async () => {
  const repo = committed();
  TRACKED["D "](repo);
  const { gate, opened } = await arm(repo, "f.txt", "D ");
  assert.equal(opened, "card");
  repo.put("f.txt", "a new file\n");
  const before = repo.snapshot();
  const out = await gate.confirm(whereOf(repo), null);
  assertSays(gate, out, NOT_RUN, "f.txt exists on disk now. Nothing was restored.");
  assertNothingRan(repo, gate, before);
  assert.equal(repo.read("f.txt"), "a new file\n");
});

test("AC-CHG-7 a staged delete (D ) with a new file at the path before the press: no card, nothing runs", async () => {
  const repo = committed();
  TRACKED["D "](repo);
  repo.put("f.txt", "a new file\n");
  const before = repo.snapshot();
  const { gate, pressed, opened } = await arm(repo, "f.txt", "D ");
  assert.equal(pressed, "read");
  assertSays(gate, opened, NOT_RUN, "f.txt exists on disk now. Nothing was restored.");
  assertNothingRan(repo, gate, before);
});

test("AC-CHG-7 a staged rename with a new file at the old path made after the card: nothing runs", async () => {
  const repo = committed({ "old.txt": BASE });
  repo.git("mv", "--", "old.txt", "new.txt");
  const { gate, opened } = await arm(repo, "new.txt", "R ");
  assert.equal(opened, "card");
  repo.put("old.txt", "old came back\n");
  const before = repo.snapshot();
  const out = await gate.confirm(whereOf(repo), null);
  assertSays(gate, out, NOT_RUN, "old.txt exists on disk now. Nothing was restored.");
  assertNothingRan(repo, gate, before);
});

test("AC-CHG-7 the row is ' M' but the file was staged before the read: no card, 'The file changed. Check again.'", async () => {
  const repo = committed();
  repo.put("f.txt", "edited\n");
  const row = rowAt(repo, "f.txt", " M");
  repo.git("add", "--", "f.txt");
  const before = repo.snapshot();
  const gate = new gateApi.WriteGate(repo.io);
  const pressed = gate.press("discard", row, { root: repo.dir, on: null, head: repo.head(), op: null, note: null, latest: () => " M" });
  assert.equal(pressed, "read");
  const opened = await gate.open();
  assertSays(gate, opened, NOT_RUN, PRESS_STALE);
  assertNothingRan(repo, gate, before);
});

test("AC-CHG-7 a merge starts between the card and the yes: the confirm refuses and nothing runs", async () => {
  const repo = committed();
  repo.put("f.txt", "edited\n");
  const { gate, opened } = await arm(repo, "f.txt", " M");
  assert.equal(opened, "card");
  writeFileSync(join(repo.dir, ".git", "MERGE_HEAD"), `${repo.head()}\n`);
  const before = repo.snapshot();
  const out = await gate.confirm(whereOf(repo), null);
  assert.equal(out?.kind, "not-run");
  assert.ok(out.lines.some((l) => l.includes("merge")), show(out.lines));
  assertNothingRan(repo, gate, before);
});

// ---- Case and Unicode twins (ruling A: refused on every volume) ----

const NFC = "ñandú.md".normalize("NFC");
const NFD = "ñandú.md".normalize("NFD");

for (const [kind, plain, odd] of [["case", "a.txt", "A.txt"], ["Unicode form", NFC, NFD]]) {
  test(`AC-CHG-7 a ${kind} twin in the index only: Discard of ${show(plain)} is refused with 'Case twin of ${odd}' and nothing runs`, async () => {
    const repo = makeRepo({ files: { [plain]: "base plain\n", "keep.txt": "keep\n" }, commit: true });
    repo.put(plain, "an edit of the plain name\n");
    repo.indexOnly(odd, "base odd\n");
    assert.notEqual(indexEntry(repo, odd), null, "fixture: the odd name is in the index");
    assert.notEqual(indexEntry(repo, plain), null, "fixture: the plain name is in the index");
    const row = rowAt(repo, plain, " M");
    const before = repo.snapshot();
    const gate = new gateApi.WriteGate(repo.io);
    const pressed = gate.press("discard", row, { root: repo.dir, on: null, head: repo.head(), op: null, note: null, latest: () => " M" });
    assert.equal(pressed, "read");
    const opened = await gate.open();
    assert.notEqual(opened, "card");
    assertSays(gate, opened, NOT_RUN, twinText(odd));
    assert.equal(await gate.confirm(whereOf(repo), null), null);
    assertNothingRan(repo, gate, before);
    assert.equal(repo.read(plain), "an edit of the plain name\n", "the edit is kept");
  });

  test(`AC-CHG-7 a ${kind} twin that shows only after the card: the confirm refuses with 'Case twin of ${odd}' and nothing runs`, async () => {
    const repo = makeRepo({ files: { [plain]: "base plain\n" }, commit: true });
    repo.put(plain, "an edit of the plain name\n");
    const { gate, opened } = await arm(repo, plain, " M");
    assert.equal(opened, "card");
    repo.indexOnly(odd, "base odd\n");
    assert.notEqual(indexEntry(repo, odd), null, "fixture: the odd name is in the index");
    const before = repo.snapshot();
    const out = await gate.confirm(whereOf(repo), null);
    assertSays(gate, out, NOT_RUN, twinText(odd));
    assertNothingRan(repo, gate, before);
  });
}

// ---- Discard touches only the paths of its row ----

const NAMES = ["a.txt", "a.txt.bak", "ab.txt", "*.txt", "a?.txt", "[ab].txt", ":(top)x", ":/x", "with space.txt", "it's \"quoted\".txt", "$(x)", "-rf", "--force"];

for (const name of NAMES) {
  test(`AC-CHG-7 a Discard of ${show(name)} changes no other path in the work tree or the index`, async () => {
    const files = Object.fromEntries(NAMES.map((n) => [n, `base ${n}\n`]));
    const repo = makeRepo({ files, commit: true });
    for (const n of NAMES) repo.put(n, `edited ${n}\n`);
    const before = repo.snapshot();
    const { out } = await discard(repo, name, " M");
    assert.equal(out?.kind, "done", show(out));
    assert.equal(repo.read(name), `base ${name}\n`, "the target is back");
    const after = repo.snapshot();
    for (const n of NAMES.filter((x) => x !== name)) {
      assert.ok(after.files[n].equals(before.files[n]), `${show(n)} has the same bytes`);
    }
    assert.deepEqual(after.index, before.index, "the index is the same (the target's entry equals HEAD's, as before)");
  });
}
