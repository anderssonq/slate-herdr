// AC-D1-UNDO-1 to 4 [critical: data]: one level of undo for a move, a rename or a Trash that worked. Reason: an undo that moves the wrong
// item, overwrites one, makes a folder, restores from a guessed Trash place, or comes back from a batch that is gone.
// Three layers, all on real temp folders (tests/support/d1-host.js; /usr/bin/trash is the FakeTrash, the clock is the mocked Date):
//   1. files-undo-model.js (pure; plan D1.2): UNDO_MS = 300000, recordOf, blockedBy, undoPlan, restorable.
//   2. files-ops-io.js (host; deps = { exec }): moveItem, moveBack, restoreItem, identityOf; files-io.js trashItem; files-ops-model.js parseTrashed.
//   3. the view: a drop or a Delete, then ⌘Z ("cmd-z" on `files-tree-area`, with the tree focus: `view.treeFocus.focus()`, plan D1.1 (d)).
// Words (plan D1.2 "Words"): `Nothing to undo`, `<Duplicate, Paste, New file or New folder> cannot be undone`,
//   `The last change was in <folder name>: show that folder to undo it`, `<name> is no longer where it was moved to`,
//   `<name> was replaced by another item`, `The folder <dir> no longer exists`, `<old name> already exists in <dir>`,
//   `Restore <name> from the Trash in Finder`, `<name>: <reason>` per failed item, `<Verb> <done> of <total> items`,
//   ` · ⌘Z restores <n> of <total>` after a Trash. `<dir>` is read as the folder, with or without its parent path (the plan does not say which).
// Not fixed by the plan, so not asserted: the input shape of recordOf, the verb of an undo report, the success words of an undo.
import { test, after, mock } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { d1Host, tempRoot, cleanup as cleanupHost, CLOCK_START, FAKE_TRASH } from "./support/d1-host.js";
import { installD1, d1boot, load, pointerEvent } from "./support/d1-kit.js";
import { cleanup as cleanupFiles } from "./support/files-b2-harness.js";

await installD1();
after(() => { mock.timers.reset(); cleanupHost(); cleanupFiles(); });

const NOTHING = "Nothing to undo";
const MAC_ONLY = "Works on this Mac only";
const UNDO_MS = 300000;
const CMD = pointerEvent(0, 0, { platform: true });

const undoModel = () => load("mods/sh-files/files-undo-model.js");
const opsModel = () => load("mods/sh-files/files-ops-model.js");
const opsIo = () => load("mods/sh-files/files-ops-io.js");
const filesIo = () => load("mods/sh-files/files-io.js");

const isMove = (cmd, args) => cmd === "/bin/mv" || (cmd === "sh" && /\bmv\b/.test(String(args?.[1] ?? "")));
const isTrash = (cmd) => /(^|\/)trash$/i.test(cmd);
const moves = (host) => host.calls.filter(([cmd, args]) => isMove(cmd, args));
const snap = (dir) => readdirSync(dir, { recursive: true }).sort();

// ======================================================================================================
// 1. the pure model
// ======================================================================================================
const ROOT = "/fakehome/proj";
const step = (name) => ({ from: `${ROOT}/${name}`, to: `${ROOT}/d/${name}`, id: `1:${name.length}:Regular File` });
const record = (over = {}) => ({ kind: "move", root: ROOT, at: 1000, steps: [step("a"), step("bb"), step("ccc")], ...over });

test("AC-D1-UNDO-1 UNDO_MS is 5 minutes", async () => {
  assert.equal((await undoModel()).UNDO_MS, UNDO_MS);
});

test("AC-D1-UNDO-1 recordOf with no done item is null (the caller keeps the old record), for every kind", async () => {
  const { recordOf } = await undoModel();
  for (const kind of ["move", "rename", "trash"]) assert.equal(recordOf({ kind, root: ROOT, at: 1000, done: [] }), null, kind);
});

test("AC-D1-UNDO-1 no record, or an old one: 'Nothing to undo'; 4:59 and 5:00 are told apart", async () => {
  const { undoPlan } = await undoModel();
  const none = undoPlan(null, { root: ROOT, now: 5000 });
  assert.equal(none.ok, false);
  assert.equal(none.reason, NOTHING);
  const young = undoPlan(record(), { root: ROOT, now: 1000 + UNDO_MS - 1 });
  assert.equal(young.ok, true, "299999 ms after the batch it still works");
  const edge = undoPlan(record(), { root: ROOT, now: 1000 + UNDO_MS });
  assert.equal(edge.ok, false, "exactly 5 minutes: no");
  assert.equal(edge.reason, NOTHING);
  assert.equal(edge.keep, false, "an old record is dropped");
  const old = undoPlan(record(), { root: ROOT, now: 1000 + UNDO_MS + 1 });
  assert.deepEqual([old.ok, old.reason, old.keep], [false, NOTHING, false]);
  assert.equal(undoPlan(record(), { root: ROOT, now: 1000 }).ok, true);
});

test("AC-D1-UNDO-1 the plan holds the steps last first and leaves the record alone", async () => {
  const { undoPlan } = await undoModel();
  const rec = record();
  const copy = structuredClone(rec);
  const plan = undoPlan(rec, { root: ROOT, now: 2000 });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.steps, [step("ccc"), step("bb"), step("a")]);
  assert.deepEqual(rec, copy);
});

test("AC-D1-UNDO-2 blockedBy marks the record; the plan refuses in words and keeps the mark, whatever the time and the folder", async () => {
  const { blockedBy, undoPlan } = await undoModel();
  for (const label of ["Duplicate", "Paste", "New file", "New folder"]) {
    const rec = blockedBy(label);
    assert.deepEqual(rec, { blocked: label });
    const plan = undoPlan(rec, { root: ROOT, now: 2000 });
    assert.equal(plan.ok, false);
    assert.equal(plan.reason, `${label} cannot be undone`);
    assert.equal(plan.keep, true, "it never skips back to the older move");
  }
});

test("AC-D1-UNDO-2 another folder: refused in words with the batch's folder name, the record stays", async () => {
  const { undoPlan } = await undoModel();
  const plan = undoPlan(record(), { root: "/fakehome/other", now: 2000 });
  assert.equal(plan.ok, false);
  assert.equal(plan.reason, "The last change was in proj: show that folder to undo it");
  assert.equal(plan.keep, true);
  assert.equal(undoPlan(record(), { root: ROOT, now: 2000 }).ok, true, "back on that folder in time it works");
});

test("AC-D1-UNDO-4 restorable counts the Trash steps whose place is known", async () => {
  const { restorable } = await undoModel();
  const rec = { kind: "trash", root: ROOT, at: 1, steps: [
    { from: `${ROOT}/a`, trashed: "/fakehome/t/a", id: "1:1:f" }, { from: `${ROOT}/b`, trashed: null, id: "1:2:f" }, { from: `${ROOT}/c`, trashed: "/fakehome/t/c", id: "1:3:f" },
  ] };
  assert.equal(restorable(rec), 2);
  assert.equal(restorable({ ...rec, steps: [rec.steps[1]] }), 0);
});

// ======================================================================================================
// 2a. parseTrashed (R101)
// ======================================================================================================
test("AC-D1-UNDO-4 parseTrashed strips the exact prefix for this item and the final quote and newline", async () => {
  const { parseTrashed } = await opsModel();
  assert.equal(parseTrashed('# Moved "/w/proj/a.txt" to "/w/.Trash/a.txt"\n', "/w/proj/a.txt"), "/w/.Trash/a.txt");
  assert.equal(parseTrashed('# Moved "/w/proj/q"t.txt" to "/w/.Trash/q"t.txt"\n', '/w/proj/q"t.txt'), '/w/.Trash/q"t.txt', "quotes in the name");
  assert.equal(parseTrashed('# Moved "/w/proj/n\nl.txt" to "/w/.Trash/n\nl.txt"\n', "/w/proj/n\nl.txt"), "/w/.Trash/n\nl.txt", "a newline in the name");
  assert.equal(parseTrashed('# Moved "/w/proj/x" to "y.txt" to "/w/.Trash/x" to "y.txt"\n', '/w/proj/x" to "y.txt'), '/w/.Trash/x" to "y.txt', "' to ' in the name: not split at the last one");
  assert.equal(parseTrashed('# Moved "/w/proj/$(x) \'y\'.txt" to "/w/.Trash/$(x) \'y\'.txt"\n', "/w/proj/$(x) 'y'.txt"), "/w/.Trash/$(x) 'y'.txt");
});

test("AC-D1-UNDO-4 parseTrashed gives null for anything else: another item, a place that is not absolute, no quote, empty, not text", async () => {
  const { parseTrashed } = await opsModel();
  const abs = "/w/proj/a.txt";
  assert.equal(parseTrashed('# Moved "/w/proj/other.txt" to "/w/.Trash/other.txt"\n', abs), null, "the line is for another item");
  assert.equal(parseTrashed('# Moved "/w/proj/a.txt" to "a.txt"\n', abs), null, "relative place");
  assert.equal(parseTrashed('# Moved "/w/proj/a.txt" to ""\n', abs), null, "empty place");
  assert.equal(parseTrashed('# Moved "/w/proj/a.txt" to "/w/.Trash/a.txt\n', abs), null, "no closing quote");
  assert.equal(parseTrashed("Moved /w/proj/a.txt", abs), null);
  assert.equal(parseTrashed("", abs), null);
  assert.equal(parseTrashed(undefined, abs), null);
  assert.equal(parseTrashed(null, abs), null);
});

// ======================================================================================================
// 2b. moveBack, restoreItem, identityOf, trashItem on real temp folders
// ======================================================================================================
function ioWorld({ trash = "ok" } = {}) {
  const host = d1Host({ root: tempRoot(), trash });
  const root = host.makeDir("proj");
  return {
    host, root, deps: { exec: host.exec },
    abs: (...p) => join(root, ...p),
    put: (rel, text = "x") => host.make(`proj/${rel}`, text),
    dir: (rel) => host.makeDir(`proj/${rel}`),
  };
}
async function moved(w, from, toDir) {
  const { moveItem } = await opsIo();
  const r = await moveItem({ root: w.root, from, toDir, remote: false, deps: w.deps });
  assert.equal(r.ok, true, `moveItem: ${JSON.stringify(r)}`);
  return r;
}
async function back(w, m, to) {
  const { moveBack } = await opsIo();
  return moveBack({ root: w.root, from: m.path, to, id: m.id, remote: false, deps: w.deps });
}

test("AC-D1-UNDO-3 identityOf is '<device>:<inode>:<type>' of the item itself, null when it is not there, and it follows the item, not the name", async () => {
  const { identityOf } = await opsIo();
  const w = ioWorld();
  const a = w.put("a.txt", "A");
  const id = await identityOf(a, w.deps);
  assert.ok(id.startsWith(`${w.host.inode(a)}:`) && /^\d+:\d+:.+/.test(id), id);
  assert.equal(await identityOf(w.abs("nope.txt"), w.deps), null);
  assert.notEqual(await identityOf(w.put("b.txt", "B"), w.deps), id);
  const m = await moved(w, a, w.dir("d"));
  assert.equal(m.id, id, "moveItem returns the identity of the item");
  assert.equal(await identityOf(m.path, w.deps), id, "the same item at its new place");
  symlinkSync(w.abs("b.txt"), w.abs("lnk"));
  assert.notEqual(await identityOf(w.abs("lnk"), w.deps), await identityOf(w.abs("b.txt"), w.deps), "a link is itself, not what it points to");
});

test("AC-D1-UNDO-3 moveBack puts the same item back at its old path, with its content", async () => {
  const w = ioWorld();
  const a = w.put("a.txt", "A");
  const inode = w.host.inode(a);
  const m = await moved(w, a, w.dir("d"));
  const r = await back(w, m, a);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(w.host.text(a), "A");
  assert.equal(w.host.inode(a), inode);
  assert.equal(existsSync(m.path), false);
});

test("AC-D1-UNDO-3 text edited and saved inside a moved folder goes back with it", async () => {
  const w = ioWorld();
  w.put("src/in.txt", "one");
  const src = w.abs("src");
  const m = await moved(w, src, w.dir("d"));
  writeFileSync(join(m.path, "in.txt"), "two");
  writeFileSync(join(m.path, "added.txt"), "new");
  const r = await back(w, m, src);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(w.host.text(join(src, "in.txt")), "two");
  assert.equal(w.host.text(join(src, "added.txt")), "new");
});

test("AC-D1-UNDO-3 a link goes back as a link; its target is not touched", async () => {
  const w = ioWorld();
  w.put("real.txt", "R");
  symlinkSync(w.abs("real.txt"), w.abs("lnk"));
  const m = await moved(w, w.abs("lnk"), w.dir("d"));
  assert.equal((await back(w, m, w.abs("lnk"))).ok, true);
  assert.equal(lstatSync(w.abs("lnk")).isSymbolicLink(), true);
  assert.equal(w.host.text(w.abs("real.txt")), "R");
});

test("AC-D1-UNDO-3 another item with that name at the new place: refused, nothing moves, both stay as they are", async () => {
  const w = ioWorld();
  const a = w.put("a.txt", "A");
  const m = await moved(w, a, w.dir("d"));
  rmSync(m.path);
  writeFileSync(m.path, "OTHER");
  const before = snap(w.root);
  const calls = moves(w.host).length;
  const r = await back(w, m, a);
  assert.deepEqual(r, { ok: false, reason: "a.txt was replaced by another item" });
  assert.equal(moves(w.host).length, calls, "no move was tried");
  assert.equal(w.host.text(m.path), "OTHER");
  assert.deepEqual(snap(w.root), before);
});

test("AC-D1-UNDO-3 a file that another program replaced (a new inode) is refused too (C2)", async () => {
  const w = ioWorld();
  const a = w.put("a.txt", "A");
  const m = await moved(w, a, w.dir("d"));
  await w.host.writeTextFile(m.path, "other program", "A");
  assert.equal(w.host.text(m.path), "other program");
  const r = await back(w, m, a);
  assert.deepEqual(r, { ok: false, reason: "a.txt was replaced by another item" });
  assert.equal(existsSync(a), false);
  assert.equal(w.host.text(m.path), "other program");
});

test("AC-D1-UNDO-3 a link replaced by another link is refused", async () => {
  const w = ioWorld();
  w.put("one.txt", "1");
  w.put("two.txt", "2");
  symlinkSync(w.abs("one.txt"), w.abs("lnk"));
  const m = await moved(w, w.abs("lnk"), w.dir("d"));
  rmSync(m.path);
  symlinkSync(w.abs("two.txt"), m.path);
  const r = await back(w, m, w.abs("lnk"));
  assert.deepEqual(r, { ok: false, reason: "lnk was replaced by another item" });
  assert.equal(lstatSync(w.abs("lnk"), { throwIfNoEntry: false }), undefined, "nothing was put at the old path");
});

test("AC-D1-UNDO-3 the item is gone from where it was moved to: refused in words", async () => {
  const w = ioWorld();
  const a = w.put("a.txt", "A");
  const m = await moved(w, a, w.dir("d"));
  rmSync(m.path);
  const r = await back(w, m, a);
  assert.deepEqual(r, { ok: false, reason: "a.txt is no longer where it was moved to" });
  assert.equal(existsSync(a), false);
});

test("AC-D1-UNDO-3 the old folder is gone: refused in words, no folder is made", async () => {
  const w = ioWorld();
  const a = w.put("src/a.txt", "A");
  const m = await moved(w, a, w.dir("d"));
  rmSync(w.abs("src"), { recursive: true });
  const before = snap(w.root);
  const r = await back(w, m, a);
  assert.equal(r.ok, false);
  assert.match(r.reason, /^The folder (.*\/)?src no longer exists$/);
  assert.equal(existsSync(w.abs("src")), false, "no folder was made");
  assert.deepEqual(snap(w.root), before);
  assert.equal(w.host.text(m.path), "A");
});

test("AC-D1-UNDO-3 the old name is taken, also by letter case: refused, both items stay byte for byte", async () => {
  for (const taker of ["a.txt", "A.TXT"]) {
    const w = ioWorld();
    const a = w.put("src/a.txt", "A");
    const m = await moved(w, a, w.dir("d"));
    w.put(`src/${taker}`, "TAKER");
    const calls = moves(w.host).length;
    const r = await back(w, m, a);
    assert.equal(r.ok, false, taker);
    assert.match(r.reason, /^a\.txt already exists in (.*\/)?src$/, taker);
    assert.equal(moves(w.host).length, calls, `no move was tried (${taker})`);
    assert.equal(w.host.text(m.path), "A");
    assert.equal(w.host.text(w.abs("src", taker)), "TAKER");
  }
});

test("AC-D1-UNDO-3 an item that appears at the old path between the check and the move is not overwritten", async () => {
  const w = ioWorld();
  const a = w.put("a.txt", "A");
  const m = await moved(w, a, w.dir("d"));
  w.host.before((cmd, args) => isMove(cmd, args), () => { w.host.make("proj/a.txt", "RACE"); });
  const r = await back(w, m, a);
  assert.equal(r.ok, false);
  assert.match(r.reason, /^a\.txt already exists/);
  assert.equal(w.host.text(a), "RACE");
  assert.equal(w.host.text(m.path), "A");
});

test("AC-D1-UNDO-3 the undo of a rename: the old name is taken by a new file", async () => {
  const { renameItem } = await filesIo();
  const { identityOf, moveBack } = await opsIo();
  const w = ioWorld();
  const a = w.put("src/a.txt", "A");
  const r = await renameItem({ root: w.root, abs: a, name: "z.txt", remote: false, deps: w.deps });
  assert.equal(r.ok, true);
  const id = await identityOf(r.path, w.deps);
  w.put("src/a.txt", "NEW");
  const out = await moveBack({ root: w.root, from: r.path, to: a, id, remote: false, deps: w.deps });
  assert.equal(out.ok, false);
  assert.match(out.reason, /^a\.txt already exists in (.*\/)?src$/);
  assert.equal(w.host.text(a), "NEW");
  assert.equal(w.host.text(w.abs("src", "z.txt")), "A");
});

test("AC-D1-UNDO-3 the old folder became a link to a folder outside the root: refused, nothing is written there", async () => {
  const w = ioWorld();
  const a = w.put("src/a.txt", "A");
  const m = await moved(w, a, w.dir("d"));
  rmSync(w.abs("src"), { recursive: true });
  const outside = w.host.makeDir("outside");
  symlinkSync(outside, w.abs("src"));
  const r = await back(w, m, a);
  assert.equal(r.ok, false);
  assert.deepEqual(readdirSync(outside), [], "nothing was put outside the root");
  assert.equal(w.host.text(m.path), "A");
});

test("AC-D1-UNDO-3 a remote place: refused before any host call", async () => {
  const { moveBack, restoreItem } = await opsIo();
  const w = ioWorld();
  const a = w.put("a.txt", "A");
  const calls = w.host.calls.length;
  const r1 = await moveBack({ root: w.root, from: a, to: w.abs("b.txt"), id: "1:1:f", remote: true, deps: w.deps });
  const r2 = await restoreItem({ root: w.root, trashed: a, to: w.abs("b.txt"), id: "1:1:f", remote: true, deps: w.deps });
  assert.deepEqual(r1, { ok: false, reason: MAC_ONLY });
  assert.deepEqual(r2, { ok: false, reason: MAC_ONLY });
  assert.equal(w.host.calls.length, calls);
});

// ---- the Trash: place, identity, hostile names ----
test("AC-D1-UNDO-4 trashItem runs /usr/bin/trash -s -v <abs> and returns the checked Trash place and the identity of the item", async () => {
  const { trashItem } = await filesIo();
  const { identityOf } = await opsIo();
  const w = ioWorld();
  const a = w.put("a.txt", "A");
  const id = await identityOf(a, w.deps);
  const r = await trashItem({ root: w.root, abs: a, remote: false, deps: w.deps });
  assert.deepEqual(r, { ok: true, trashed: w.host.path(FAKE_TRASH, "a.txt"), id });
  const calls = w.host.calls.filter(([cmd]) => isTrash(cmd));
  assert.deepEqual(calls, [["/usr/bin/trash", ["-s", "-v", a]]]);
  assert.equal(existsSync(a), false);
  assert.equal(w.host.text(r.trashed), "A");
});

test("AC-D1-UNDO-4 an item whose Trash place is not printed or does not exist has trashed null, and is still trashed", async () => {
  const { trashItem } = await filesIo();
  for (const trash of ["silent", "missing"]) {
    const w = ioWorld({ trash });
    const a = w.put("a.txt", "A");
    const r = await trashItem({ root: w.root, abs: a, remote: false, deps: w.deps });
    assert.equal(r.ok, true, trash);
    assert.equal(r.trashed, null, trash);
    assert.equal(existsSync(a), false, trash);
  }
});

test("AC-D1-UNDO-4 restoreItem moves the item out of the Trash to its old path, create-only, with its content (names with quotes, newline, ' to ', $(x), a leading dash)", async () => {
  const { trashItem } = await filesIo();
  const { restoreItem } = await opsIo();
  const names = ['q"t.txt', "n\nl.txt", 'x" to "y.txt', "$(x) 'y'.txt", "-dash.txt", "ñ é 😀.txt"];
  const w = ioWorld();
  for (const name of names) {
    const abs = w.put(name, `content of ${name}`);
    const inode = w.host.inode(abs);
    const r = await trashItem({ root: w.root, abs, remote: false, deps: w.deps });
    assert.equal(r.ok, true, JSON.stringify(name));
    assert.equal(r.trashed, w.host.path(FAKE_TRASH, name), `the exact Trash place of ${JSON.stringify(name)}`);
    const out = await restoreItem({ root: w.root, trashed: r.trashed, to: abs, id: r.id, remote: false, deps: w.deps });
    assert.equal(out.ok, true, `${JSON.stringify(name)}: ${JSON.stringify(out)}`);
    assert.equal(w.host.text(abs), `content of ${name}`);
    assert.equal(w.host.inode(abs), inode);
    assert.equal(existsSync(r.trashed), false);
  }
});

test("AC-D1-UNDO-4 a folder comes back from the Trash with what it holds", async () => {
  const { trashItem } = await filesIo();
  const { restoreItem } = await opsIo();
  const w = ioWorld();
  w.put("src/in/deep.txt", "deep");
  const r = await trashItem({ root: w.root, abs: w.abs("src"), remote: false, deps: w.deps });
  const out = await restoreItem({ root: w.root, trashed: r.trashed, to: w.abs("src"), id: r.id, remote: false, deps: w.deps });
  assert.equal(out.ok, true);
  assert.equal(w.host.text(w.abs("src", "in", "deep.txt")), "deep");
});

test("AC-D1-UNDO-4 the Trash place is not known: 'Restore <name> from the Trash in Finder', nothing is guessed or searched", async () => {
  const { trashItem } = await filesIo();
  const { restoreItem } = await opsIo();
  const w = ioWorld({ trash: "silent" });
  const a = w.put("a.txt", "A");
  const r = await trashItem({ root: w.root, abs: a, remote: false, deps: w.deps });
  const calls = w.host.calls.length;
  const out = await restoreItem({ root: w.root, trashed: r.trashed, to: a, id: r.id, remote: false, deps: w.deps });
  assert.deepEqual(out, { ok: false, reason: "Restore a.txt from the Trash in Finder" });
  assert.equal(existsSync(a), false);
  assert.equal(w.host.calls.slice(calls).some(([cmd]) => cmd === "find"), false, "no search by name");
  assert.equal(w.host.text(w.host.path(FAKE_TRASH, "a.txt")), "A", "the item stays in the Trash");
});

test("AC-D1-UNDO-4 the Trash was emptied: 'Restore <name> from the Trash in Finder', nothing is made at the old path", async () => {
  const { trashItem } = await filesIo();
  const { restoreItem } = await opsIo();
  const w = ioWorld();
  const a = w.put("a.txt", "A");
  const r = await trashItem({ root: w.root, abs: a, remote: false, deps: w.deps });
  rmSync(w.host.trashDir, { recursive: true, force: true });
  const out = await restoreItem({ root: w.root, trashed: r.trashed, to: a, id: r.id, remote: false, deps: w.deps });
  assert.deepEqual(out, { ok: false, reason: "Restore a.txt from the Trash in Finder" });
  assert.equal(existsSync(a), false);
});

test("AC-D1-UNDO-4 another item at the Trash place (not the one that was trashed): refused, nothing moves", async () => {
  const { trashItem } = await filesIo();
  const { restoreItem } = await opsIo();
  const w = ioWorld();
  const a = w.put("a.txt", "A");
  const r = await trashItem({ root: w.root, abs: a, remote: false, deps: w.deps });
  rmSync(r.trashed);
  writeFileSync(r.trashed, "OTHER");
  const out = await restoreItem({ root: w.root, trashed: r.trashed, to: a, id: r.id, remote: false, deps: w.deps });
  assert.equal(out.ok, false);
  assert.ok(["Restore a.txt from the Trash in Finder", "a.txt was replaced by another item"].includes(out.reason), out.reason);
  assert.equal(existsSync(a), false);
  assert.equal(w.host.text(r.trashed), "OTHER");
});

test("AC-D1-UNDO-4 restore: the old name is taken (also by case), the old folder is gone, or an item appears in the race: refused, create-only", async () => {
  const { trashItem } = await filesIo();
  const { restoreItem } = await opsIo();
  for (const taker of ["a.txt", "A.TXT"]) {
    const w = ioWorld();
    const a = w.put("src/a.txt", "A");
    const r = await trashItem({ root: w.root, abs: a, remote: false, deps: w.deps });
    w.put(`src/${taker}`, "TAKER");
    const out = await restoreItem({ root: w.root, trashed: r.trashed, to: a, id: r.id, remote: false, deps: w.deps });
    assert.equal(out.ok, false, taker);
    assert.match(out.reason, /^a\.txt already exists in (.*\/)?src$/, taker);
    assert.equal(w.host.text(w.abs("src", taker)), "TAKER");
    assert.equal(w.host.text(r.trashed), "A", "the item stays in the Trash");
  }
  const w = ioWorld();
  const a = w.put("src/a.txt", "A");
  const r = await trashItem({ root: w.root, abs: a, remote: false, deps: w.deps });
  rmSync(w.abs("src"), { recursive: true });
  const gone = await restoreItem({ root: w.root, trashed: r.trashed, to: a, id: r.id, remote: false, deps: w.deps });
  assert.equal(gone.ok, false);
  assert.match(gone.reason, /^The folder (.*\/)?src no longer exists$/);
  assert.equal(existsSync(w.abs("src")), false, "no folder was made");
  const v = ioWorld();
  const b = v.put("b.txt", "B");
  const t = await trashItem({ root: v.root, abs: b, remote: false, deps: v.deps });
  v.host.before((cmd, args) => isMove(cmd, args), () => { v.host.make("proj/b.txt", "RACE"); });
  const race = await restoreItem({ root: v.root, trashed: t.trashed, to: b, id: t.id, remote: false, deps: v.deps });
  assert.equal(race.ok, false);
  assert.equal(v.host.text(b), "RACE");
  assert.equal(v.host.text(t.trashed), "B");
});

// ======================================================================================================
// 3. the view: a drop, a rename or a Delete, then ⌘Z
// ======================================================================================================
async function world(files, { dirs = [], trash = "ok" } = {}) {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now: CLOCK_START });
  const h = await d1boot({ files, dirs, real: true });
  const host = d1Host({ root: h.temp, trash });
  const { k } = h;
  k.state.exec = async (cmd, args, opts) => {
    k.counts.pending++;
    try { return await host.exec(cmd, args, opts); } finally { k.counts.pending--; }
  };
  k.state.readTextFile = (path) => host.readTextFile(path);
  k.state.writeTextFile = async (path, text, expected) => { k.counts.writes.push([path, text, expected]); return host.writeTextFile(path, text, expected); };
  const v = h.d1;
  await v.redraw();
  return { h, v, host };
}
const lines = (v) => v.texts().flatMap((s) => String(s).split("\n"));
const toastLines = (h) => h.state.toasts.flatMap((t) => [t.title, t.body, t.message].filter((s) => typeof s === "string").flatMap((s) => s.split("\n")));
const said = (h, v) => [...lines(v), ...toastLines(h)];
const editorOf = (v) => v.nodes().find((n) => n.kind === "editor")?.arg ?? null;

const pick = async (v, ...paths) => { for (const p of paths) v.click(v.require(`file-${p}`), CMD); await v.redraw(); };
async function openFile(v, path) { v.pressNode(v.require(`file-${path}`)); await v.settle(); return v.redraw(); }
async function dragInto(v, from, into) {
  const targetId = into === "" ? "files-tree-rest" : `file-${into}`;
  v.down(v.require(`file-${from}`), pointerEvent(20, 40));
  v.draw();
  v.windowMove(v.require("files-tree-area"), pointerEvent(20, 120));
  v.draw();
  v.move(v.require(targetId), pointerEvent(20, 120));
  v.draw();
  v.windowUp(v.require("files-tree-area"), pointerEvent(20, 120));
  await v.settle();
  return v.redraw();
}
async function undo(v) {
  assert.ok(v.view.treeFocus && typeof v.view.treeFocus.focus === "function", "the view has a treeFocus handle (plan D1.1 (d))");
  v.view.treeFocus.focus();
  v.key(v.require("files-tree-area"), "cmd-z");
  await v.settle();
  return v.redraw();
}
async function menu(h, v, path, item) {
  h.rightClick(v.require(`file-${path}`));
  const pop = await h.popup();
  v.pressNode(pop.require(`menu-${item}`), { click_count: 1 });
  await v.settle();
  return v.redraw();
}
const submitName = async (v, name) => {
  const input = v.nodes().find((n) => n.kind === "input")?.arg;
  assert.ok(input, "the name field is drawn");
  input.set_value(name);
  v.run((c) => input.fire("submit", {}, c));
  await v.settle();
  return v.redraw();
};
async function renameTo(h, v, path, name) {
  await menu(h, v, path, "rename");
  v.nodes().find((n) => n.kind === "input").arg.set_value(name);
  await v.press("files-rename-ok");
  return v.redraw();
}
function buttonIn(v, cardId, label) {
  const hits = v.nodes(v.require(cardId)).filter((n) => v.nodes(n).some((m) => m.kids.includes(label)));
  const pressable = hits.filter((n) => n.onClick || n.calls.some(([name]) => name === "on_mouse_down"));
  assert.ok(pressable.length, `a "${label}" button inside ${cardId}`);
  return pressable.at(-1);
}
async function trashMany(h, v, rows) {
  await pick(v, ...rows);
  await menu(h, v, rows.at(-1), "delete");
  assert.ok(v.node("files-confirm-many"), `the card of several items shows; ids: ${JSON.stringify(v.nodes().map((n) => n.nodeId).filter(Boolean))}`);
  v.pressNode(buttonIn(v, "files-confirm-many", "Move to Trash"));
  await v.settle();
  return v.redraw();
}
async function trashOne(h, v, path) {
  await menu(h, v, path, "delete");
  assert.ok(v.node("files-confirm"), "the card of one item shows");
  await v.press("files-confirm-ok");
  return v.redraw();
}

const THREE = { "a.txt": "A\n", "b.txt": "B\n", "c.txt": "C\n", "d/x.txt": "X\n" };
const whichOf = (call, candidates) => candidates.find((p) => call[1].includes(p));

test("AC-D1-UNDO-1 one press takes back the last batch, whole and last first; a second press says 'Nothing to undo' and moves nothing (no redo, an undo is not undoable)", async () => {
  const { h, v, host } = await world(THREE);
  await pick(v, "a.txt", "b.txt", "c.txt");
  await dragInto(v, "a.txt", "d");
  const names = ["a.txt", "b.txt", "c.txt"];
  for (const n of names) assert.ok(existsSync(h.abs(`d/${n}`)), n);
  const before = moves(host).length;
  await undo(v);
  for (const n of names) assert.equal(readFileSync(h.abs(n), "utf8"), `${n[0].toUpperCase()}\n`, n);
  for (const n of names) assert.equal(existsSync(h.abs(`d/${n}`)), false, n);
  const order = moves(host).slice(before).map((call) => whichOf(call, names.map((n) => h.abs(`d/${n}`))));
  assert.deepEqual(order, [h.abs("d/c.txt"), h.abs("d/b.txt"), h.abs("d/a.txt")], "last first");
  const after = moves(host).length;
  await undo(v);
  assert.ok(said(h, v).includes(NOTHING), `said: ${JSON.stringify(said(h, v))}`);
  assert.equal(moves(host).length, after, "nothing moved again");
  for (const n of names) assert.equal(existsSync(h.abs(`d/${n}`)), false, "no redo");
});

test("AC-D1-UNDO-1 one level: after two batches ⌘Z takes back the last one only; the next press says 'Nothing to undo'", async () => {
  const { h, v } = await world(THREE);
  await dragInto(v, "a.txt", "d");
  await dragInto(v, "b.txt", "d");
  await undo(v);
  assert.ok(existsSync(h.abs("b.txt")), "the last batch is back");
  assert.ok(existsSync(h.abs("d/a.txt")), "the older one stays where it went");
  await undo(v);
  assert.ok(said(h, v).includes(NOTHING));
  assert.ok(existsSync(h.abs("d/a.txt")) && existsSync(h.abs("b.txt")));
  assert.equal(existsSync(h.abs("a.txt")), false);
});

test("AC-D1-UNDO-1 only the items that were done go back: an item that failed in the batch is not touched by the undo", async () => {
  const { h, v, host } = await world(THREE);
  const bad = h.abs("b.txt");
  host.failOn((cmd, args) => isMove(cmd, args) && args.includes(bad), { code: 1, stderr: "boom" });
  await pick(v, "a.txt", "b.txt", "c.txt");
  await dragInto(v, "a.txt", "d");
  assert.ok(said(h, v).some((s) => /Moved 2 of 3 items/.test(s)), `said: ${JSON.stringify(said(h, v))}`);
  assert.ok(existsSync(bad));
  host.clearFailures();
  const before = moves(host).length;
  await undo(v);
  assert.ok(existsSync(h.abs("a.txt")) && existsSync(h.abs("c.txt")));
  assert.equal(moves(host).slice(before).length, 2, "two items go back, not three");
  assert.equal(moves(host).slice(before).some(([, args]) => args.includes(bad)), false, "b.txt was never part of the undo");
  assert.equal(readFileSync(bad, "utf8"), "B\n");
});

test("AC-D1-UNDO-1 4:59.999 after the batch ⌘Z still works", async () => {
  const { h, v } = await world(THREE);
  await dragInto(v, "a.txt", "d");
  mock.timers.setTime(CLOCK_START + UNDO_MS - 1);
  await undo(v);
  assert.ok(existsSync(h.abs("a.txt")));
  assert.equal(existsSync(h.abs("d/a.txt")), false);
});

test("AC-D1-UNDO-1 5:00 after the batch ⌘Z changes nothing and says 'Nothing to undo'; the record is gone for good", async () => {
  const { h, v, host } = await world(THREE);
  await dragInto(v, "a.txt", "d");
  const before = moves(host).length;
  mock.timers.setTime(CLOCK_START + UNDO_MS);
  await undo(v);
  assert.ok(said(h, v).includes(NOTHING), `said: ${JSON.stringify(said(h, v))}`);
  assert.ok(existsSync(h.abs("d/a.txt")));
  assert.equal(moves(host).length, before);
  mock.timers.setTime(CLOCK_START + 1000);
  await undo(v);
  assert.ok(existsSync(h.abs("d/a.txt")), "an old record does not come back");
  assert.equal(moves(host).length, before);
});

test("AC-D1-UNDO-1 the record is memory only: nothing about the batch is written to the shared values that Herdr keeps", async () => {
  const { h, v } = await world(THREE);
  await dragInto(v, "a.txt", "d");
  const kept = JSON.stringify(h.state.shared);
  assert.equal(kept.includes("d/a.txt"), false, kept);
  assert.equal(kept.includes(h.abs("a.txt")), false, kept);
});

// ---- AC-D1-UNDO-2 ----
const BLOCKS = [
  ["Duplicate", async (h, v) => { await menu(h, v, "b.txt", "duplicate"); assert.ok(existsSync(h.abs("b copy.txt")), "the copy was made"); }],
  ["Paste", async (h, v) => { await menu(h, v, "b.txt", "copy"); await menu(h, v, "d", "paste"); assert.ok(existsSync(h.abs("d/b.txt")), "the paste was made"); }],
  ["New file", async (h, v) => { await menu(h, v, "d", "new-file"); await submitName(v, "n.txt"); assert.ok(existsSync(h.abs("d/n.txt")), "the file was made"); }],
  ["New folder", async (h, v) => { await menu(h, v, "d", "new-folder"); await submitName(v, "nf"); assert.ok(existsSync(h.abs("d/nf")), "the folder was made"); }],
];
for (const [label, act] of BLOCKS) {
  test(`AC-D1-UNDO-2 ${label} after a move: ⌘Z changes nothing and says '${label} cannot be undone'; it never skips back to the older move`, async () => {
    const { h, v, host } = await world(THREE);
    await dragInto(v, "a.txt", "d");
    await act(h, v);
    const before = moves(host).length;
    await undo(v);
    assert.ok(said(h, v).includes(`${label} cannot be undone`), `said: ${JSON.stringify(said(h, v))}`);
    assert.ok(existsSync(h.abs("d/a.txt")), "the older move was not undone");
    assert.equal(existsSync(h.abs("a.txt")), false);
    assert.equal(moves(host).length, before);
    await undo(v);
    assert.ok(existsSync(h.abs("d/a.txt")), "still not undone on the second press");
    assert.equal(moves(host).length, before);
    await dragInto(v, "c.txt", "d");
    await undo(v);
    assert.ok(existsSync(h.abs("c.txt")), "a later batch can be undone");
    assert.ok(existsSync(h.abs("d/a.txt")));
  });
}

test("AC-D1-UNDO-2 Files shows another folder: ⌘Z changes nothing and names the folder of the batch; back on that folder in time it works", async () => {
  const { h, v, host } = await world(THREE);
  const other = join(h.temp, "other");
  mkdirSync(other);
  writeFileSync(join(other, "z.txt"), "Z\n");
  await dragInto(v, "a.txt", "d");
  const home = { spaces: h.world.spaces, panes: h.world.panes, focus: { ...h.focus.current } };
  h.world.spaces = [{ id: "s2", active: true, folder: other }];
  h.world.panes = [{ pane: "p2", cwd: other }];
  h.focus.current = { space: "s2", tab: "t1", pane: "p2", terminal: "t2", shown: null, agent: null, cwd: other };
  await v.redraw();
  assert.ok(v.node("file-z.txt"), "Files shows the other folder");
  const before = moves(host).length;
  await undo(v);
  assert.ok(said(h, v).includes("The last change was in proj: show that folder to undo it"), `said: ${JSON.stringify(said(h, v))}`);
  assert.equal(moves(host).length, before);
  assert.ok(existsSync(h.abs("d/a.txt")));
  await undo(v);
  assert.equal(moves(host).length, before, "the record stays: the second press is refused the same way");
  h.world.spaces = home.spaces;
  h.world.panes = home.panes;
  h.focus.current = home.focus;
  await v.redraw();
  assert.ok(v.node("file-d"), "Files is back on the folder of the batch");
  await undo(v);
  assert.ok(existsSync(h.abs("a.txt")), "back on that folder the record works");
  assert.equal(existsSync(h.abs("d/a.txt")), false);
});

// ---- AC-D1-UNDO-3 ----
test("AC-D1-UNDO-3 an item replaced by another one with that name stays; the others go back; the report names it; the record is gone after the run", async () => {
  const { h, v } = await world(THREE);
  await pick(v, "a.txt", "b.txt", "c.txt");
  await dragInto(v, "a.txt", "d");
  rmSync(h.abs("d/b.txt"));
  writeFileSync(h.abs("d/b.txt"), "OTHER\n");
  await h.poll();
  await undo(v);
  assert.ok(existsSync(h.abs("a.txt")) && existsSync(h.abs("c.txt")), "the others went back");
  assert.equal(readFileSync(h.abs("d/b.txt"), "utf8"), "OTHER\n");
  assert.equal(existsSync(h.abs("b.txt")), false);
  const all = said(h, v);
  assert.ok(all.includes("b.txt: b.txt was replaced by another item"), `said: ${JSON.stringify(all)}`);
  assert.ok(all.some((s) => /\b2 of 3 items\b/.test(s)), "a partial undo is never reported as a full success");
  assert.equal(all.some((s) => /^(a|c)\.txt: /.test(s)), false);
  await undo(v);
  assert.ok(said(h, v).includes(NOTHING), "after a run the record is gone, whatever failed");
  assert.equal(readFileSync(h.abs("d/b.txt"), "utf8"), "OTHER\n");
});

test("AC-D1-UNDO-3 the old name is taken by a new file, also by letter case: that item stays, nothing is overwritten, the others go back", async () => {
  const { h, v } = await world({ "src/a.txt": "A\n", "src/b.txt": "B\n", "d/x.txt": "X\n" });
  await openFile(v, "src");
  await pick(v, "src/a.txt", "src", "src/b.txt");
  await dragInto(v, "src/a.txt", "d");
  assert.ok(existsSync(h.abs("d/a.txt")) && existsSync(h.abs("d/b.txt")));
  writeFileSync(h.abs("src/A.TXT"), "CASE\n");
  await h.poll();
  await undo(v);
  assert.equal(readFileSync(h.abs("d/a.txt"), "utf8"), "A\n", "the item whose name is taken stays where it is");
  assert.equal(readFileSync(h.abs("src/A.TXT"), "utf8"), "CASE\n", "the new file is untouched");
  assert.ok(existsSync(h.abs("src/b.txt")), "the other item went back");
  const all = said(h, v);
  assert.ok(all.some((s) => /^a\.txt: a\.txt already exists in (.*\/)?src$/.test(s)), `said: ${JSON.stringify(all)}`);
});

test("AC-D1-UNDO-3 the old folder is gone: the items stay, no folder is made, each failure is named", async () => {
  const { h, v } = await world({ "src/a.txt": "A\n", "src/b.txt": "B\n", "d/x.txt": "X\n" });
  await openFile(v, "src");
  await pick(v, "src/a.txt", "src", "src/b.txt");
  await dragInto(v, "src/a.txt", "d");
  rmSync(h.abs("src"), { recursive: true });
  await h.poll();
  await undo(v);
  assert.equal(existsSync(h.abs("src")), false, "no folder was made");
  assert.ok(existsSync(h.abs("d/a.txt")) && existsSync(h.abs("d/b.txt")));
  const all = said(h, v);
  for (const n of ["a.txt", "b.txt"]) assert.ok(all.some((s) => new RegExp(`^${n.replace(".", "\\.")}: The folder (.*/)?src no longer exists$`).test(s)), `${n}; said: ${JSON.stringify(all)}`);
});

test("AC-D1-UNDO-3 Files' own Save inside a moved file keeps the undo: the saved text goes back with the file (C2)", async () => {
  const { h, v } = await world(THREE);
  await openFile(v, "a.txt");
  await v.press("files-edit");
  await v.redraw();
  await dragInto(v, "a.txt", "d");
  v.run((c) => editorOf(v).type("mine\n", c));
  await v.settle();
  await v.redraw();
  await v.press("files-save");
  await v.redraw();
  assert.equal(readFileSync(h.abs("d/a.txt"), "utf8"), "mine\n");
  await undo(v);
  assert.equal(readFileSync(h.abs("a.txt"), "utf8"), "mine\n", "the item went back with its saved text");
  assert.equal(existsSync(h.abs("d/a.txt")), false);
});

test("AC-D1-UNDO-3 a file that another program replaced after the move is refused, never overwritten (C2)", async () => {
  const { h, v, host } = await world(THREE);
  await dragInto(v, "a.txt", "d");
  await host.writeTextFile(h.abs("d/a.txt"), "other program\n", "A\n");
  await undo(v);
  assert.equal(readFileSync(h.abs("d/a.txt"), "utf8"), "other program\n");
  assert.equal(existsSync(h.abs("a.txt")), false);
  assert.ok(said(h, v).includes("a.txt: a.txt was replaced by another item"), `said: ${JSON.stringify(said(h, v))}`);
});

test("AC-D1-UNDO-1 a rename is taken back by ⌘Z; one whose old name was taken by a new file stays, in words", async () => {
  const { h, v } = await world({ "a.txt": "A\n", "src/p.txt": "P\n", "z.txt": "Z\n" });
  await renameTo(h, v, "a.txt", "r.txt");
  assert.ok(existsSync(h.abs("r.txt")) && !existsSync(h.abs("a.txt")));
  await undo(v);
  assert.equal(readFileSync(h.abs("a.txt"), "utf8"), "A\n");
  assert.equal(existsSync(h.abs("r.txt")), false);
  await openFile(v, "src");
  await renameTo(h, v, "src/p.txt", "q.txt");
  writeFileSync(h.abs("src/p.txt"), "NEW\n");
  await h.poll();
  await undo(v);
  assert.equal(readFileSync(h.abs("src/p.txt"), "utf8"), "NEW\n", "nothing was overwritten");
  assert.equal(readFileSync(h.abs("src/q.txt"), "utf8"), "P\n");
  assert.ok(said(h, v).some((s) => /^q\.txt: p\.txt already exists in (.*\/)?src$/.test(s)), `said: ${JSON.stringify(said(h, v))}`);
});

// ---- AC-D1-UNDO-4: the Trash ----
test("AC-D1-UNDO-4 a Trash of several items names ⌘Z and how many it can restore; ⌘Z puts them back with their content; a second press says 'Nothing to undo'", async () => {
  const { h, v, host } = await world(THREE);
  const inodes = Object.fromEntries(["a.txt", "b.txt"].map((n) => [n, host.inode(h.abs(n))]));
  await trashMany(h, v, ["a.txt", "b.txt"]);
  assert.equal(existsSync(h.abs("a.txt")), false);
  assert.ok(said(h, v).includes("Moved 2 items to the Trash · ⌘Z restores 2 of 2"), `said: ${JSON.stringify(said(h, v))}`);
  await undo(v);
  for (const n of ["a.txt", "b.txt"]) {
    assert.equal(readFileSync(h.abs(n), "utf8"), `${n[0].toUpperCase()}\n`, n);
    assert.equal(host.inode(h.abs(n)), inodes[n], `${n} is the same item`);
  }
  assert.deepEqual(readdirSync(host.trashDir), [], "the Trash holds nothing of it any more");
  await undo(v);
  assert.ok(said(h, v).includes(NOTHING));
});

test("AC-D1-UNDO-4 a single Delete is undone too, and its message says how many it can restore", async () => {
  const { h, v } = await world(THREE);
  await trashOne(h, v, "a.txt");
  assert.equal(existsSync(h.abs("a.txt")), false);
  assert.ok(said(h, v).some((s) => s.includes("⌘Z restores 1 of 1")), `said: ${JSON.stringify(said(h, v))}`);
  await undo(v);
  assert.equal(readFileSync(h.abs("a.txt"), "utf8"), "A\n");
});

test("AC-D1-UNDO-4 a Trash place that is not known: the message does not offer ⌘Z; ⌘Z says 'Restore <name> from the Trash in Finder' and moves nothing", async () => {
  const { h, v, host } = await world(THREE, { trash: "silent" });
  await trashMany(h, v, ["a.txt", "b.txt"]);
  assert.equal(said(h, v).some((s) => s.includes("⌘Z")), false, `said: ${JSON.stringify(said(h, v))}`);
  const before = moves(host).length;
  await undo(v);
  const all = said(h, v);
  for (const n of ["a.txt", "b.txt"]) assert.ok(all.some((s) => s === `${n}: Restore ${n} from the Trash in Finder` || s.endsWith(`Restore ${n} from the Trash in Finder`)), `${n}; said: ${JSON.stringify(all)}`);
  assert.equal(existsSync(h.abs("a.txt")), false);
  assert.equal(moves(host).length, before);
  assert.deepEqual(readdirSync(host.trashDir).sort(), ["a.txt", "b.txt"], "nothing was guessed");
});

test("AC-D1-UNDO-4 when only some places are known the message says 'restores 1 of 2' and ⌘Z restores only that one", async () => {
  const { h, v, host } = await world(THREE);
  const second = h.abs("b.txt");
  host.before((cmd, args) => isTrash(cmd) && args.at(-1) === second, () => host.setTrash("silent"));
  await trashMany(h, v, ["a.txt", "b.txt"]);
  assert.ok(said(h, v).some((s) => s.includes("⌘Z restores 1 of 2")), `said: ${JSON.stringify(said(h, v))}`);
  await undo(v);
  assert.equal(readFileSync(h.abs("a.txt"), "utf8"), "A\n");
  assert.equal(existsSync(second), false);
  assert.ok(said(h, v).some((s) => s.endsWith("Restore b.txt from the Trash in Finder")), `said: ${JSON.stringify(said(h, v))}`);
});

test("AC-D1-UNDO-4 the Trash was emptied: nothing comes back, nothing is made, the words say 'Restore <name> from the Trash in Finder'", async () => {
  const { h, v, host } = await world(THREE);
  await trashMany(h, v, ["a.txt", "b.txt"]);
  rmSync(host.trashDir, { recursive: true, force: true });
  await undo(v);
  assert.equal(existsSync(h.abs("a.txt")) || existsSync(h.abs("b.txt")), false);
  const all = said(h, v);
  for (const n of ["a.txt", "b.txt"]) assert.ok(all.some((s) => s.endsWith(`Restore ${n} from the Trash in Finder`)), `${n}; said: ${JSON.stringify(all)}`);
});

test("AC-D1-UNDO-4 another item at the Trash place is not restored in its stead", async () => {
  const { h, v, host } = await world(THREE);
  await trashMany(h, v, ["a.txt", "b.txt"]);
  const place = host.path(FAKE_TRASH, "a.txt");
  rmSync(place);
  writeFileSync(place, "OTHER\n");
  await undo(v);
  assert.equal(existsSync(h.abs("a.txt")), false, "the other item was not taken for a.txt");
  assert.equal(readFileSync(place, "utf8"), "OTHER\n");
  assert.equal(readFileSync(h.abs("b.txt"), "utf8"), "B\n", "the other item of the batch came back");
});

test("AC-D1-UNDO-4 names with quotes, a newline and ' to ' come back from the Trash", async () => {
  const names = ['q"t.txt', "n\nl.txt", 'x" to "y.txt'];
  const files = { "keep.txt": "K\n", "d/x.txt": "X\n" };
  for (const n of names) files[n] = `content of ${JSON.stringify(n)}\n`;
  const { h, v } = await world(files);
  await trashMany(h, v, names);
  for (const n of names) assert.equal(existsSync(h.abs(n)), false, JSON.stringify(n));
  assert.ok(said(h, v).some((s) => s.includes("⌘Z restores 3 of 3")), `said: ${JSON.stringify(said(h, v))}`);
  await undo(v);
  for (const n of names) assert.equal(readFileSync(h.abs(n), "utf8"), `content of ${JSON.stringify(n)}\n`, JSON.stringify(n));
});

test("AC-D1-UNDO-4 a batch where one Trash call failed: ⌘Z restores the ones that went and does not touch the other", async () => {
  const { h, v, host } = await world(THREE);
  const bad = h.abs("b.txt");
  host.failOn((cmd, args) => isTrash(cmd) && args.at(-1) === bad, { code: 1, stderr: "boom" });
  await trashMany(h, v, ["a.txt", "b.txt", "c.txt"]);
  assert.ok(existsSync(bad));
  assert.ok(said(h, v).some((s) => s.includes("⌘Z restores 2 of 3")), `said: ${JSON.stringify(said(h, v))}`);
  host.clearFailures();
  await undo(v);
  assert.ok(existsSync(h.abs("a.txt")) && existsSync(h.abs("c.txt")));
  assert.equal(readFileSync(bad, "utf8"), "B\n");
});
