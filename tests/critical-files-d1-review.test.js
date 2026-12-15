// R115 [critical: data]: regression tests for the Opus review of the D1 Files code (ruling R115 at the end of .spec/tasks.md). Points 1 to 4, 6, 7
// and 8 (5 and 9 and the two nits are in files-d1-review.test.js). Real temp folders (tests/support/d1-host.js), driven the way a person does it
// through the view (tests/support/d1-kit.js). Reason: a lost edit, a copy that nests into itself, a Save that writes to a dead path, a move that
// takes a folder that is not the item's own.
//   (1) Paths on the clipboard are NFD. Folders and names are compared in NFC; a copy keeps the name as it is on disk.
//   (2) A question that was cancelled never runs its action, also when its Save ends later.
//   (3) Two live copies of Files: the edits of the other copy ask, its running Save blocks, every copy follows a move.
//   (4) A move that keeps its name hands `mv -n` the parent folder; rename and undo compare the identity at the target.
//   (6) Duplicate tries the next number after "taken".  (7) The buttons of a card are disabled while its change runs; a cancelled Rename never runs.
//   (8) Moves use the 600000 ms timeout.
// Assumptions: the words of a folder into itself use the name as on disk (compared in NFC here); a Save held by the host is not counted by idle(), so
// the held tests use only `until`.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { d1Host, cleanup as cleanupHost } from "./support/d1-host.js";
import { d1boot, load, pointerEvent } from "./support/d1-kit.js";
import { cleanup as cleanupFiles } from "./support/files-b2-harness.js";

// A nested folder that a copy into itself made (the bug R115-1 describes) can be too deep for the clean-up; that must not hide the verdict.
after(() => {
  for (const clean of [cleanupHost, cleanupFiles]) {
    try { clean(); } catch { /* a path too long to remove: the temp folder is left to the OS */ }
  }
});

const NOTHING = "Nothing to undo";
const CONFIRM = "The move could not be confirmed";
const CMD = pointerEvent(0, 0, { platform: true });
const NFC = "NFC";
const NFD = "NFD";

// ---- the world: the Files harness on a real temp folder, with the D1 host under it (as critical-files-d1-batch.test.js) ----
async function world(files, { dirs = [] } = {}) {
  const h = await d1boot({ files, dirs, real: true });
  const host = d1Host({ root: h.temp });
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

const isMove = (cmd, args) => cmd === "/bin/mv" || (cmd === "sh" && /\bmv\b/.test(String(args?.[1] ?? "")));
const isTrash = (cmd) => /(^|\/)trash$/i.test(cmd);
const isWrite = (cmd) => cmd === "writeTextFile";
const isMake = (cmd, args) => /^\/bin\/(?:cp|mkdir|ln)$/.test(cmd) || (cmd === "sh" && /(?:^|[\s;&|({/])(?:cp|mkdir|ln)\s/.test(String(args?.[1] ?? "")));
const anyChange = (cmd, args) => isMove(cmd, args) || isTrash(cmd) || isMake(cmd, args);
const moves = (host) => host.calls.filter(([cmd, args]) => isMove(cmd, args));
const trashes = (host) => host.calls.filter(([cmd]) => isTrash(cmd));
const changers = (host) => host.calls.filter(([cmd, args]) => anyChange(cmd, args));

async function until(cond, what) {
  for (let i = 0; i < 600; i++) {
    if (cond()) return;
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
  assert.fail(`timed out waiting for ${what}`);
}

// Holds the next host call that `match` accepts (before or after it runs) until `open()`.
function gate(host, match, when = "before") {
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  const state = { reached: false, open: () => release() };
  host[when](match, async () => { state.reached = true; await wait; });
  return state;
}

// ---- reading what the view says ----
const lines = (v) => v.texts().flatMap((s) => String(s).split("\n"));
const toastLines = (h) => h.state.toasts.flatMap((t) => [t.title, t.body, t.message].filter((s) => typeof s === "string").flatMap((s) => s.split("\n")));
const said = (h, ...views) => [...views.flatMap(lines), ...toastLines(h)];
const count = (v, id) => v.nodes().filter((n) => n.nodeId === id).length;
const editorOf = (v) => v.nodes().find((n) => n.kind === "editor")?.arg ?? null;
const read = (abs) => readFileSync(abs, "utf8");
const names = (abs) => readdirSync(abs).sort();

// ---- what a person does ----
const pick = async (v, ...paths) => { for (const p of paths) v.click(v.require(`file-${p}`), CMD); await v.redraw(); };
async function openFile(v, path) { v.pressNode(v.require(`file-${path}`)); await v.settle(); return v.redraw(); }
async function dirty(v, path, text = "edited\n") {
  await openFile(v, path);
  await v.press("files-edit");
  await v.redraw();
  v.run((c) => editorOf(v).type(text, c));
  await v.settle();
  return v.redraw();
}
async function dragInto(v, from, into, settle = true) {
  const targetId = into === "" ? "files-tree-rest" : `file-${into}`;
  v.down(v.require(`file-${from}`), pointerEvent(20, 40));
  v.draw();
  v.windowMove(v.require("files-tree-area"), pointerEvent(20, 120));
  v.draw();
  v.move(v.require(targetId), pointerEvent(20, 120));
  v.draw();
  v.windowUp(v.require("files-tree-area"), pointerEvent(20, 120));
  if (settle) { await v.settle(); await v.redraw(); } else v.draw();
}
const pressUndo = (v) => {
  v.view.treeFocus.focus();
  v.key(v.require("files-tree-area"), "cmd-z");
};
async function undo(v) { pressUndo(v); await v.settle(); return v.redraw(); }
async function menu(h, v, path, item) {
  h.rightClick(v.require(`file-${path}`));
  const pop = await h.popup();
  v.pressNode(pop.require(`menu-${item}`), { click_count: 1 });
  await v.settle();
  return v.redraw();
}
async function renameTo(h, v, path, name, press = true) {
  await menu(h, v, path, "rename");
  v.nodes().find((n) => n.kind === "input").arg.set_value(name);
  if (press) { v.pressNode(v.require("files-rename-ok")); await v.settle(); await v.redraw(); }
}
const form = (text, f) => text.normalize(f);
// Everything a view started has ended: the tasks are idle and no change holds the lock (so a batch that was wrongly started has finished).
async function quiet(v) {
  const { state } = await load("mods/sh-files/files-actions.js");
  await v.settle();
  await until(() => state.busy === null, "the lock to be free");
  await v.settle();
  await v.redraw();
}

// ======================================================================================================
// (1) NFD paths from the clipboard
// ======================================================================================================
const CASES = [
  ["ASCII control, NFC clipboard", "dir", NFC],
  ["accent in the folder, NFC on disk, NFD clipboard", form("año", NFC), NFD],
  ["accent in the folder, NFD on disk, NFC clipboard", form("año", NFD), NFC],
];

for (const [label, folder, clip] of CASES) {
  test(`R115-1 paste in its own folder is a Duplicate (${label})`, async () => {
    const { h, v, host } = await world({ [`${folder}/x.txt`]: "x\n", "z.txt": "z\n" });
    host.setClipboardFiles([form(h.abs(`${folder}/x.txt`), clip)]);
    await menu(h, v, folder, "paste");
    assert.deepEqual(names(h.abs(folder)), ["x copy.txt", "x.txt"], `said: ${JSON.stringify(said(h, v))}`);
    assert.equal(read(h.abs(`${folder}/x copy.txt`)), "x\n");
    assert.equal(read(h.abs(`${folder}/x.txt`)), "x\n", "the source is not changed");
  });

  test(`R115-1 a folder pasted into itself is refused with the exact words and no nested folder is made (${label})`, async () => {
    const { h, v, host } = await world({ [`${folder}/f.txt`]: "f\n", "z.txt": "z\n" });
    host.setClipboardFiles([form(h.abs(folder), clip)]);
    await menu(h, v, folder, "paste");
    const all = said(h, v).map((s) => s.normalize(NFC));
    assert.ok(all.includes(`Cannot copy ${folder.normalize(NFC)} into itself`), `said: ${JSON.stringify(all)}`);
    assert.deepEqual(names(h.abs(folder)), ["f.txt"], "no nested folder, nothing copied");
    assert.deepEqual(names(h.proj).filter((n) => n !== "FakeTrash"), [folder, "z.txt"].sort());
    assert.deepEqual(changers(host), [], "refused before any change");
  });
}

for (const disk of [NFC, NFD]) {
  for (const clip of [NFC, NFD]) {
    test(`R115-1 a copy has the name the file has on disk, byte for byte (disk ${disk}, clipboard ${clip})`, async () => {
      const name = form("café.txt", disk);
      const { h, v, host } = await world({ [name]: "c\n" }, { dirs: ["d"] });
      host.setClipboardFiles([form(h.abs(name), clip)]);
      await menu(h, v, "d", "paste");
      assert.deepEqual(readdirSync(h.abs("d")), [name], `the pasted name is the name on disk; said: ${JSON.stringify(said(h, v))}`);
      assert.equal(read(join(h.abs("d"), name)), "c\n");
      await menu(h, v, name, "paste");
      const copy = form("café copy.txt", disk);
      assert.ok(readdirSync(h.proj).includes(copy), `paste in its own folder gives ${JSON.stringify(copy)}; found ${JSON.stringify(readdirSync(h.proj))}`);
      assert.equal(read(join(h.proj, copy)), "c\n");
    });
  }
}

test("R115-1 an accent in the root path: paste in its own folder is a Duplicate and a folder into itself is refused (NFD clipboard of the whole path)", async () => {
  const { h, v, host } = await world({ "x.txt": "x\n" });
  const root = join(h.temp, form("añejo", NFC));
  mkdirSync(join(root, "sub"), { recursive: true });
  writeFileSync(join(root, "x.txt"), "x\n");
  writeFileSync(join(root, "sub", "f.txt"), "f\n");
  h.world.spaces = [{ id: "s1", active: true, folder: root }];
  h.world.panes = [{ pane: "p1", cwd: root }];
  h.focus.current = { ...h.focus.current, cwd: root };
  await v.redraw();
  v.require("file-x.txt");
  host.setClipboardFiles([form(join(root, "x.txt"), NFD)]);
  await menu(h, v, "x.txt", "paste");
  assert.deepEqual(names(root), ["sub", "x copy.txt", "x.txt"], `said: ${JSON.stringify(said(h, v))}`);
  host.setClipboardFiles([form(join(root, "sub"), NFD)]);
  await menu(h, v, "sub", "paste");
  assert.ok(said(h, v).includes("Cannot copy sub into itself"), `said: ${JSON.stringify(said(h, v))}`);
  assert.deepEqual(names(join(root, "sub")), ["f.txt"], "no nested folder");
});

// ======================================================================================================
// (2) a cancelled question never runs its action
// ======================================================================================================
const TREE = { "a.txt": "alpha\n", "b.txt": "beta\n", "d/x.txt": "x\n" };

async function saveHeldThenCancel(v, host, cancel) {
  const g = gate(host, isWrite);
  v.pressNode(v.require("files-ask-save"));
  await until(() => g.reached, "the Save to reach the host");
  if (cancel) { v.pressNode(v.require("files-ask-cancel")); v.draw(); }
  return g;
}

for (const cancel of [false, true]) {
  const when = cancel ? "Cancel while the Save is writing: the write ends and nothing moves" : "control, no Cancel: the write ends and then the batch moves";
  test(`R115-2 drop, ${when}`, async () => {
    const { h, v, host } = await world(TREE);
    await dirty(v, "a.txt");
    await pick(v, "a.txt", "b.txt");
    await dragInto(v, "a.txt", "d");
    assert.equal(count(v, "files-ask"), 1);
    const g = await saveHeldThenCancel(v, host, cancel);
    g.open();
    await until(() => !v.view.doc?.saving && read(h.abs("a.txt")) === "edited\n", "the Save to end");
    if (!cancel) {
      await until(() => existsSync(h.abs("d/a.txt")) && existsSync(h.abs("d/b.txt")), "both moves");
      assert.equal(moves(host).length, 2);
      return;
    }
    await quiet(v);
    assert.deepEqual(moves(host), [], "no move");
    assert.deepEqual(changers(host), []);
    assert.ok(existsSync(h.abs("a.txt")) && existsSync(h.abs("b.txt")));
    assert.deepEqual(names(h.abs("d")), ["x.txt"]);
    await undo(v);
    assert.ok(said(h, v).includes(NOTHING), `no undo record was kept; said: ${JSON.stringify(said(h, v))}`);
  });

  test(`R115-2 Delete of several items, ${when}`, async () => {
    const { h, v, host } = await world(TREE);
    await dirty(v, "a.txt");
    await pick(v, "a.txt", "b.txt");
    await menu(h, v, "b.txt", "delete");
    assert.equal(count(v, "files-ask"), 1);
    const g = await saveHeldThenCancel(v, host, cancel);
    g.open();
    await until(() => !v.view.doc?.saving && read(h.abs("a.txt")) === "edited\n", "the Save to end");
    if (!cancel) {
      await until(() => { v.draw(); return v.node("files-confirm-many") !== null; }, "the Delete card");
      assert.deepEqual(trashes(host), [], "the card still waits for its button");
      return;
    }
    await quiet(v);
    assert.equal(v.node("files-confirm-many"), null, "no Delete card after Cancel");
    assert.deepEqual(trashes(host), [], "no Trash");
    assert.ok(existsSync(h.abs("a.txt")) && existsSync(h.abs("b.txt")));
  });

  test(`R115-2 undo, ${when}`, async () => {
    const { h, v, host } = await world(TREE);
    await openFile(v, "a.txt");
    await v.press("files-edit");
    await v.redraw();
    await dragInto(v, "a.txt", "d");
    assert.ok(existsSync(h.abs("d/a.txt")));
    v.run((c) => editorOf(v).type("typed after the move\n", c));
    await v.settle();
    await v.redraw();
    const before = moves(host).length;
    await undo(v);
    assert.equal(count(v, "files-ask"), 1);
    const g = await saveHeldThenCancel(v, host, cancel);
    g.open();
    await until(() => !v.view.doc?.saving && read(h.abs("d/a.txt")) === "typed after the move\n", "the Save to end");
    if (!cancel) {
      await until(() => existsSync(h.abs("a.txt")), "the item to go back");
      assert.equal(read(h.abs("a.txt")), "typed after the move\n");
      return;
    }
    await quiet(v);
    assert.equal(moves(host).length, before, "nothing moved back");
    assert.ok(existsSync(h.abs("d/a.txt")));
    assert.equal(existsSync(h.abs("a.txt")), false);
  });
}

// ======================================================================================================
// (3) two live copies of Files
// ======================================================================================================
async function twoCopies() {
  const t = await world(TREE);
  const w = await t.h.secondView();
  await w.redraw();
  await dirty(w, "a.txt");
  await t.v.redraw();
  return { ...t, w };
}

test("R115-3 edits in the other copy ask in the copy that acts; Cancel changes nothing", async () => {
  const { h, v, w, host } = await twoCopies();
  await dragInto(v, "a.txt", "d");
  assert.equal(count(v, "files-ask"), 1, "the question shows in the copy that acts");
  await w.redraw();
  assert.equal(count(w, "files-ask"), 0);
  assert.deepEqual(changers(host), [], "nothing moves before the answer");
  await v.press("files-ask-cancel");
  await v.redraw();
  await w.redraw();
  assert.equal(count(v, "files-ask"), 0);
  assert.deepEqual(changers(host), []);
  assert.deepEqual(h.k.counts.writes, []);
  assert.ok(existsSync(h.abs("a.txt")));
  assert.equal(editorOf(w).value(), "edited\n", "the edits of the other copy stay");
  assert.equal(w.view.doc.path, "a.txt");
});

test("R115-3 Save acts on the copy that holds the edits: it writes them, the item moves with them and that copy follows", async () => {
  const { h, v, w, host } = await twoCopies();
  await dragInto(v, "a.txt", "d");
  await v.press("files-ask-save");
  await until(() => moves(host).length === 1, "the move");
  await v.settle();
  await v.redraw();
  await w.redraw();
  assert.equal(count(v, "files-ask"), 0);
  assert.deepEqual(h.k.counts.writes, [[h.abs("a.txt"), "edited\n", "alpha\n"]]);
  assert.equal(read(h.abs("d/a.txt")), "edited\n");
  assert.equal(existsSync(h.abs("a.txt")), false);
  assert.equal(w.view.doc.path, "d/a.txt", "the other copy follows the move");
  assert.equal(w.view.doc.edited, false);
});

test("R115-3 Discard acts on the copy that holds the edits: it drops them, the item moves and that copy follows, still in Edit", async () => {
  const { h, v, w, host } = await twoCopies();
  await dragInto(v, "a.txt", "d");
  await v.press("files-ask-discard");
  await until(() => moves(host).length === 1, "the move");
  await v.settle();
  await v.redraw();
  await w.redraw();
  assert.equal(count(v, "files-ask"), 0);
  assert.deepEqual(h.k.counts.writes, [], "Discard writes nothing");
  assert.equal(read(h.abs("d/a.txt")), "alpha\n");
  assert.equal(w.view.doc.path, "d/a.txt");
  assert.equal(editorOf(w).value(), "alpha\n", "the edits of that copy are gone");
  assert.equal(editorOf(w).opts.readonly, false);
});

test("R115-3 a batch that does not touch the file of the other copy asks nothing and leaves its edits", async () => {
  const { h, v, w, host } = await twoCopies();
  await dragInto(v, "b.txt", "d");
  assert.equal(count(v, "files-ask"), 0);
  assert.equal(moves(host).length, 1);
  assert.ok(existsSync(h.abs("d/b.txt")));
  await w.redraw();
  assert.equal(editorOf(w).value(), "edited\n");
});

test("R115-3 while the other copy saves, a change does not run; the saved text is never lost", async () => {
  const { h, v, host } = await world(TREE);
  const w = await h.secondView();
  await w.redraw();
  await dirty(w, "a.txt");
  const g = gate(host, isWrite);
  w.pressNode(w.require("files-save"));
  await until(() => g.reached, "the Save to reach the host");
  await dragInto(v, "a.txt", "d", false);
  await v.settle();
  assert.deepEqual(changers(host), [], "no change while another copy saves");
  g.open();
  await until(() => !w.view.doc?.saving && (read(h.abs("a.txt")) === "edited\n" || (existsSync(h.abs("d/a.txt")) && read(h.abs("d/a.txt")) !== "alpha\n")), "the Save to end");
  await v.settle();
  const where = [h.abs("a.txt"), h.abs("d/a.txt")].filter((p) => existsSync(p));
  assert.equal(where.length, 1, "the file is in one place");
  assert.equal(read(where[0]), "edited\n", "the saved text is on disk");
  await dragInto(v, "b.txt", "d");
  assert.ok(existsSync(h.abs("d/b.txt")), "control: once the Save ended, a change runs");
});

test("R115-3 after a move both copies save to the new path only", async () => {
  const { h, v, host } = await world(TREE);
  const w = await h.secondView();
  await w.redraw();
  for (const x of [v, w]) { await openFile(x, "a.txt"); await x.press("files-edit"); await x.redraw(); }
  await dragInto(v, "a.txt", "d");
  assert.equal(count(v, "files-ask"), 0, "nobody has edits");
  assert.equal(moves(host).length, 1);
  assert.equal(v.view.doc.path, "d/a.txt");
  assert.equal(w.view.doc.path, "d/a.txt");
  for (const x of [w, v]) {
    await x.redraw();
    x.run((c) => editorOf(x).type("moved\n", c));
    await x.settle();
    await x.redraw();
    await x.press("files-save");
    await x.redraw();
  }
  assert.deepEqual(h.k.counts.writes.map(([path]) => path), [h.abs("d/a.txt"), h.abs("d/a.txt")], "no write went to the old path");
  assert.equal(existsSync(h.abs("a.txt")), false, "nothing came back at the old path");
});

// ======================================================================================================
// (4) a move that keeps its name hands mv the parent folder; rename and undo compare the identity at the target
// ======================================================================================================
test("R115-4 a drop: a folder that appears at the target between the check and mv does not take the item in", async () => {
  const { h, v, host } = await world({ "a.txt": "SRC\n", "d/x.txt": "x\n" });
  await dragInto(v, "a.txt", "d");
  assert.equal(read(h.abs("d/a.txt")), "SRC\n", "control: the move works");
  const [cmd, args] = host.calls.find(([c, a]) => isMove(c, a));
  if (cmd === "sh") {
    renameSync(h.abs("d/a.txt"), h.abs("a.txt"));
    // The race: right before the move word the target name becomes a folder (the check of the script is already past).
    const raced = args[1].replace(/\/bin\/mv\b|(?<![\w/-])mv\b/, (word) => `/bin/mkdir "${h.abs("d/a.txt")}"; ${word}`);
    assert.notEqual(raced, args[1], "the script has a move word to race");
    await host.exec("sh", ["-c", raced, ...args.slice(2)]);
    assert.ok(existsSync(h.abs("a.txt")), "the item stays where it was");
    assert.deepEqual(readdirSync(h.abs("d/a.txt")), [], "the folder that appeared holds nothing: the item was not moved into it");
  } else {
    assert.ok(args.includes("-n"), "no-clobber");
    assert.equal(args.at(-1).replace(/\/+$/, ""), h.abs("d"), "the target of mv -n is the parent folder");
  }
});

test("R115-4 Rename: another item at the target after the move is 'The move could not be confirmed'", async () => {
  const { h, v, host } = await world({ "a.txt": "A\n", "b.txt": "B\n" });
  await renameTo(h, v, "b.txt", "e.txt");
  assert.equal(read(h.abs("e.txt")), "B\n", "control: a rename works");
  host.after(isMove, () => {
    renameSync(h.abs("c.txt"), h.abs("aside.txt"));
    writeFileSync(h.abs("c.txt"), "other\n");
  });
  await renameTo(h, v, "a.txt", "c.txt");
  assert.ok(said(h, v).includes(CONFIRM), `said: ${JSON.stringify(said(h, v))}`);
  assert.equal(read(h.abs("c.txt")), "other\n");
});

test("R115-4 undo: another item at the old place after the move back is not reported as done", async () => {
  const { h, v, host } = await world({ "a.txt": "A\n", "d/x.txt": "x\n" });
  await dragInto(v, "a.txt", "d");
  host.after(isMove, () => {
    renameSync(h.abs("a.txt"), h.abs("aside.txt"));
    writeFileSync(h.abs("a.txt"), "other\n");
  });
  await undo(v);
  const all = said(h, v);
  assert.ok(all.some((s) => s.endsWith(CONFIRM)), `said: ${JSON.stringify(all)}`);
  assert.equal(all.some((s) => /^Moved back/.test(s)), false, "not reported as done");
});

// ======================================================================================================
// (6) Duplicate tries the next number after "taken"
// ======================================================================================================
test("R115-6 Duplicate: a copy name that is taken but not in the (cut) listing is skipped, the next number is tried", async () => {
  const files = Object.fromEntries(Array.from({ length: 510 }, (_, i) => [`f${String(i).padStart(4, "0")}.txt`, ""]));
  files["z.txt"] = "z\n";
  const { h, host } = await world(files);
  const { copyItem } = await load("mods/sh-files/files-ops-io.js");
  const got = [];
  for (let i = 0; i < 3; i++) {
    const r = await copyItem({ root: h.proj, source: h.abs("z.txt"), toDir: h.proj, mode: "duplicate", deps: { exec: host.exec } });
    got.push(r.ok ? r.name : r.reason);
  }
  assert.deepEqual(got, ["z copy.txt", "z copy 2.txt", "z copy 3.txt"]);
  for (const n of got) assert.equal(read(h.abs(n)), "z\n", n);
});

// ======================================================================================================
// (7) the buttons of a card are disabled while its change runs; a cancelled Rename never runs
// ======================================================================================================
const looksDisabled = (h, v, id) => h.k.callsOf(v.require(id), "opacity").at(-1)?.[0] === 0.7;

test("R115-7 the Delete card: while the Trash runs, Cancel and Move to Trash are disabled and the card stays", async () => {
  const { h, v, host } = await world({ "a.txt": "a\n", "b.txt": "b\n" });
  await menu(h, v, "b.txt", "delete");
  assert.ok(v.node("files-confirm"));
  assert.equal(looksDisabled(h, v, "files-confirm-cancel"), false, "control: enabled before the press");
  v.pressNode(v.require("files-confirm-cancel"));
  await v.redraw();
  assert.equal(v.node("files-confirm"), null, "control: Cancel closes an idle card");
  await menu(h, v, "b.txt", "delete");
  const g = gate(host, (cmd) => isTrash(cmd));
  v.pressNode(v.require("files-confirm-ok"));
  await until(() => g.reached, "the Trash to start");
  try {
    v.draw();
    assert.ok(v.node("files-confirm"), "the card shows while its change runs");
    assert.ok(looksDisabled(h, v, "files-confirm-cancel"), "Cancel is drawn disabled");
    assert.ok(looksDisabled(h, v, "files-confirm-ok"), "Move to Trash is drawn disabled");
    v.pressNode(v.require("files-confirm-cancel"));
    v.draw();
    assert.ok(v.node("files-confirm"), "a press on Cancel does nothing while the change runs");
  } finally { g.open(); }
  await until(() => !existsSync(h.abs("b.txt")), "the item to go");
  await v.settle();
  await v.redraw();
  assert.equal(v.node("files-confirm"), null, "the card closes when the change ends");
});

test("R115-7 the Rename prompt: while the move runs, Cancel and OK are disabled and the prompt stays", async () => {
  const { h, v, host } = await world({ "a.txt": "a\n", "b.txt": "b\n" });
  await renameTo(h, v, "a.txt", "c.txt", false);
  assert.equal(looksDisabled(h, v, "files-rename-cancel"), false, "control: enabled before the press");
  const g = gate(host, isMove);
  v.pressNode(v.require("files-rename-ok"));
  await until(() => g.reached, "the move to start");
  try {
    v.draw();
    assert.ok(v.node("files-rename"), "the prompt shows while its change runs");
    assert.ok(looksDisabled(h, v, "files-rename-cancel"), "Cancel is drawn disabled");
    assert.ok(looksDisabled(h, v, "files-rename-ok"), "OK is drawn disabled");
    v.pressNode(v.require("files-rename-cancel"));
    v.draw();
    assert.ok(v.node("files-rename"), "a press on Cancel does nothing while the change runs");
  } finally { g.open(); }
  await until(() => existsSync(h.abs("c.txt")), "the rename to finish");
  await v.settle();
  await v.redraw();
  assert.equal(v.node("files-rename"), null, "the prompt closes when the change ends");
});

for (const cancelled of [false, true]) {
  test(`R115-7 a Rename whose prompt was ${cancelled ? "cancelled while the question about its edits was open never runs" : "not cancelled runs after Discard (control)"}`, async () => {
    const { h, v, host } = await world({ "a.txt": "alpha\n", "b.txt": "b\n" });
    await openFile(v, "a.txt");
    await v.press("files-edit");
    await v.redraw();
    await menu(h, v, "a.txt", "rename");
    v.run((c) => editorOf(v).type("typed\n", c));
    await v.settle();
    await v.redraw();
    v.nodes().find((n) => n.kind === "input").arg.set_value("c.txt");
    v.pressNode(v.require("files-rename-ok"));
    await v.settle();
    await v.redraw();
    assert.equal(count(v, "files-ask"), 1, "the edits typed after the prompt opened are asked about");
    if (cancelled) { v.pressNode(v.require("files-rename-cancel")); v.draw(); }
    await v.press("files-ask-discard");
    await v.redraw();
    await v.settle();
    await v.redraw();
    if (cancelled) {
      assert.deepEqual(moves(host), [], "no move");
      assert.ok(existsSync(h.abs("a.txt")));
      assert.equal(existsSync(h.abs("c.txt")), false);
    } else {
      assert.ok(existsSync(h.abs("c.txt")), `the rename ran; said: ${JSON.stringify(said(h, v))}`);
      assert.equal(existsSync(h.abs("a.txt")), false);
    }
  });
}

// ======================================================================================================
// (8) moves use the 600000 ms timeout
// ======================================================================================================
const timeoutsOf = (host, match) => host.calls.map((call, i) => [call, host.execOptions[i]]).filter(([[cmd, args]]) => match(cmd, args)).map(([, o]) => o?.timeout);

test("R115-8 control: the fill of a copy runs with the 600000 ms timeout (the host records the options)", async () => {
  const { h, v, host } = await world({ "a.txt": "a\n" });
  await menu(h, v, "a.txt", "duplicate");
  assert.ok(existsSync(h.abs("a copy.txt")));
  assert.deepEqual(timeoutsOf(host, (cmd) => cmd === "/bin/cp"), [600000]);
});

test("R115-8 a drop runs its move with the 600000 ms timeout", async () => {
  const { v, host } = await world({ "a.txt": "a\n", "d/x.txt": "x\n" });
  await dragInto(v, "a.txt", "d");
  assert.deepEqual(timeoutsOf(host, isMove), [600000]);
});

test("R115-8 a rename runs its move with the 600000 ms timeout", async () => {
  const { h, v, host } = await world({ "a.txt": "a\n" });
  await renameTo(h, v, "a.txt", "c.txt");
  assert.ok(existsSync(h.abs("c.txt")));
  assert.deepEqual(timeoutsOf(host, isMove), [600000]);
});

test("R115-8 an undo runs its move back with the 600000 ms timeout", async () => {
  const { h, v, host } = await world({ "a.txt": "a\n", "d/x.txt": "x\n" });
  await dragInto(v, "a.txt", "d");
  await undo(v);
  assert.ok(existsSync(h.abs("a.txt")));
  assert.deepEqual(timeoutsOf(host, isMove), [600000, 600000]);
});
