// AC-D1-MOVE-7, MOVE-8, MOVE-9 [critical: data]: a batch (a drop, a Delete of several items, an undo) asks about unsaved edits once and
// writes nothing on Cancel; the open file follows its move; Delete of several items has one fixed card, runs once, is checked gone and
// reports every failure; one change at a time across every copy of Files. Reason: a lost edit, a Save that writes to a dead path, a
// double Trash, two changes racing on one folder.
// Real temp folders (tests/support/d1-host.js: the host swaps in for the exec and file calls of the Files harness; /usr/bin/trash is the
// FakeTrash that takes ["-s", "-v", abs]). Everything is driven the way a person does it, through the view (tests/support/d1-kit.js):
//   plan.md "D1.2 Contracts": ids `files-tree-area` (on_key_down, on_window_mouse_move/up), `files-tree-rest`, `file-<path>` (on_click,
//   on_mouse_down("left"), on_mouse_move, on_mouse_down("right")), `files-confirm-many` (the Delete card of several items; its Move to
//   Trash button is found by its text), `files-ask` and its buttons (as AC-B2-FILES-7), menu rows `menu-<id>`, `files-save`.
//   Tree keys need the tree focus: `view.treeFocus.focus()` (plan D1.1 (d)); ⌘Z is the key "cmd-z" on `files-tree-area`.
//   Words (plan D1.2 "Words"): `Files is busy: wait for the change that is running`, `Moved <name> to <folder>`, `Moved N items to the Trash`,
//   `Moved <done> of <total> items`, `<name>: <reason>` (5 at most, then `and N more`), ` · ⌘Z restores <n> of <total>` (Trash only),
//   `Move N items to the Trash?`, `The folders hold N items`, `and N more`, `Nothing to undo`.
// Waits are on conditions, never on a fixed sleep (R92). While a host call is held by a race hook, idle() would wait for it: those tests
// use only synchronous handlers and `until`.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { d1Host, cleanup as cleanupHost } from "./support/d1-host.js";
import { d1boot, load, pointerEvent } from "./support/d1-kit.js";
import { cleanup as cleanupFiles } from "./support/files-b2-harness.js";

after(() => { cleanupHost(); cleanupFiles(); });

const BUSY = "Files is busy: wait for the change that is running";
const NOTHING = "Nothing to undo";
const TRASH = "/usr/bin/trash";
const CMD = pointerEvent(0, 0, { platform: true });

// ---- the world: the Files harness on a real temp folder, with the D1 host under it ----
async function world(files, { dirs = [], trash = "ok", remote = false } = {}) {
  const h = await d1boot({ files, dirs, real: true, remote });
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

// What a call changes: a move, a Trash, a copy, a new folder. The listing, guard, count and stat calls are not in it.
const isMove = (cmd, args) => cmd === "/bin/mv" || (cmd === "sh" && /\bmv\b/.test(String(args?.[1] ?? "")));
const isTrash = (cmd) => /(^|\/)trash$/i.test(cmd);
const moves = (host) => host.calls.filter(([cmd, args]) => isMove(cmd, args));
const trashes = (host) => host.calls.filter(([cmd]) => isTrash(cmd));
// The copy or the claim can be a program call or a command word inside one sh script.
const isMake = (cmd, args) => /^\/bin\/(?:cp|mkdir|ln)$/.test(cmd) || (cmd === "sh" && /(?:^|[\s;&|({/])(?:cp|mkdir|ln)\s/.test(String(args?.[1] ?? "")));
const anyChange = (cmd, args) => isMove(cmd, args) || isTrash(cmd) || isMake(cmd, args);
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
// Press on `from`, move over `into` (a folder path, or "" for the filler under the rows = the root), release in the window.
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
  assert.ok(v.view.treeFocus && typeof v.view.treeFocus.focus === "function", "the view has a treeFocus handle (plan D1.1 (d))");
  v.view.treeFocus.focus();
  v.key(v.require("files-tree-area"), "cmd-z");
};
async function undo(v) { pressUndo(v); await v.settle(); return v.redraw(); }
const lastMenu = { texts: [] };
async function menu(h, v, path, item) {
  h.rightClick(v.require(`file-${path}`));
  const pop = await h.popup();
  lastMenu.texts = h.k.texts(pop.tree);
  v.pressNode(pop.require(`menu-${item}`), { click_count: 1 });
  await v.settle();
  return v.redraw();
}
// A button inside a card, found by its text (the id of the many-items button is not fixed by the plan).
function buttonIn(v, cardId, label) {
  const hits = v.nodes(v.require(cardId)).filter((n) => v.nodes(n).some((m) => m.kids.includes(label)));
  const pressable = hits.filter((n) => n.onClick || n.calls.some(([name]) => name === "on_mouse_down"));
  assert.ok(pressable.length, `a "${label}" button inside ${cardId}`);
  return pressable.at(-1);
}
const confirmMany = async (h, v, rows, anchor = rows.at(-1)) => {
  await pick(v, ...rows);
  await menu(h, v, anchor, "delete");
  assert.ok(v.node("files-confirm-many"), `the card of several items shows; ids: ${JSON.stringify(v.nodes().map((n) => n.nodeId).filter(Boolean))}`);
};
const okMany = (v) => buttonIn(v, "files-confirm-many", "Move to Trash");

// ======================================================================================================
// AC-D1-MOVE-7: unsaved edits
// ======================================================================================================
const TREE = { "a.txt": "alpha\n", "b.txt": "beta\n", "d/x.txt": "x\n" };

test("AC-D1-MOVE-7 a drop of several items that holds the open file with unsaved edits asks first, once; nothing is written and nothing moves while it is open", async () => {
  const { h, v, host } = await world(TREE);
  await dirty(v, "a.txt");
  await pick(v, "a.txt", "b.txt");
  await dragInto(v, "a.txt", "d");
  assert.equal(count(v, "files-ask"), 1, "one question for the whole batch");
  assert.deepEqual(changers(host), [], "no change before the answer");
  assert.deepEqual(h.k.counts.writes, []);
  assert.ok(existsSync(h.abs("a.txt")) && existsSync(h.abs("b.txt")));
});

test("AC-D1-MOVE-7 Cancel stops the whole batch: no move, no write, the edits and the open file stay", async () => {
  const { h, v, host } = await world(TREE);
  await dirty(v, "a.txt");
  await pick(v, "a.txt", "b.txt");
  await dragInto(v, "a.txt", "d");
  await v.press("files-ask-cancel");
  await v.redraw();
  await v.redraw();
  assert.equal(count(v, "files-ask"), 0, "the question closed");
  assert.deepEqual(changers(host), []);
  assert.deepEqual(h.k.counts.writes, []);
  assert.equal(readFileSync(h.abs("a.txt"), "utf8"), "alpha\n");
  assert.ok(existsSync(h.abs("b.txt")));
  assert.equal(editorOf(v).value(), "edited\n");
  assert.ok(v.shows("Edited"));
});

test("AC-D1-MOVE-7 Discard answers once for the whole batch: both items move with no second question; the file stays open under its new path, still in Edit, and the next Save writes there only", async () => {
  const { h, v, host } = await world(TREE);
  await dirty(v, "a.txt");
  await pick(v, "a.txt", "b.txt");
  await dragInto(v, "a.txt", "d");
  await v.press("files-ask-discard");
  await v.redraw();
  await v.redraw();
  assert.equal(count(v, "files-ask"), 0, "no second question");
  assert.equal(moves(host).length, 2, "both items moved");
  assert.ok(existsSync(h.abs("d/a.txt")) && existsSync(h.abs("d/b.txt")));
  assert.equal(existsSync(h.abs("a.txt")), false);
  assert.equal(editorOf(v).value(), "alpha\n", "the edits were discarded, the saved text is shown");
  assert.equal(editorOf(v).opts.readonly, false, "still in Edit");
  assert.deepEqual(h.k.counts.writes, [], "Discard writes nothing");
  v.run((c) => editorOf(v).type("again\n", c));
  await v.settle();
  await v.redraw();
  await v.press("files-save");
  await v.redraw();
  assert.deepEqual(h.k.counts.writes, [[h.abs("d/a.txt"), "again\n", "alpha\n"]], "the Save went to the new path only");
  assert.equal(readFileSync(h.abs("d/a.txt"), "utf8"), "again\n");
  assert.equal(existsSync(h.abs("a.txt")), false, "no file came back at the old path");
});

test("AC-D1-MOVE-7 Save writes the edits to the old path first, then the batch moves them with the file", async () => {
  const { h, v, host } = await world(TREE);
  await dirty(v, "a.txt");
  await pick(v, "a.txt", "b.txt");
  await dragInto(v, "a.txt", "d");
  await v.press("files-ask-save");
  await v.redraw();
  await v.redraw();
  assert.equal(count(v, "files-ask"), 0);
  assert.deepEqual(h.k.counts.writes, [[h.abs("a.txt"), "edited\n", "alpha\n"]]);
  assert.equal(moves(host).length, 2);
  assert.equal(readFileSync(h.abs("d/a.txt"), "utf8"), "edited\n");
  assert.equal(existsSync(h.abs("a.txt")), false);
});

test("AC-D1-MOVE-7 a folder that holds the open file with unsaved edits asks first; Cancel moves nothing", async () => {
  const { h, v, host } = await world({ "src/a.txt": "alpha\n", "d/x.txt": "x\n", "z.txt": "z\n" });
  await openFile(v, "src");
  await dirty(v, "src/a.txt");
  await pick(v, "src");
  await dragInto(v, "src", "d");
  assert.equal(count(v, "files-ask"), 1);
  assert.deepEqual(changers(host), []);
  await v.press("files-ask-cancel");
  await v.redraw();
  assert.deepEqual(changers(host), []);
  assert.ok(existsSync(h.abs("src/a.txt")));
  assert.equal(editorOf(v).value(), "edited\n");
  assert.deepEqual(h.k.counts.writes, []);
});

test("AC-D1-MOVE-7 a folder that holds the open file: Discard moves it and the file stays open under the new path", async () => {
  const { h, v, host } = await world({ "src/a.txt": "alpha\n", "d/x.txt": "x\n", "z.txt": "z\n" });
  await openFile(v, "src");
  await dirty(v, "src/a.txt");
  await pick(v, "src");
  await dragInto(v, "src", "d");
  await v.press("files-ask-discard");
  await v.redraw();
  await v.redraw();
  assert.equal(moves(host).length, 1);
  assert.equal(readFileSync(h.abs("d/src/a.txt"), "utf8"), "alpha\n");
  assert.equal(editorOf(v).value(), "alpha\n");
  assert.equal(editorOf(v).opts.readonly, false);
  v.run((c) => editorOf(v).type("again\n", c));
  await v.settle();
  await v.redraw();
  await v.press("files-save");
  await v.redraw();
  assert.deepEqual(h.k.counts.writes, [[h.abs("d/src/a.txt"), "again\n", "alpha\n"]]);
});

test("AC-D1-MOVE-7 a batch that does not touch the open file asks nothing and keeps its unsaved edits", async () => {
  const { h, v, host } = await world(TREE);
  await dirty(v, "a.txt");
  await dragInto(v, "b.txt", "d");
  assert.equal(count(v, "files-ask"), 0);
  assert.equal(moves(host).length, 1);
  assert.ok(existsSync(h.abs("d/b.txt")));
  assert.equal(editorOf(v).value(), "edited\n");
  assert.ok(v.shows("Edited"));
  assert.deepEqual(h.k.counts.writes, []);
});

test("AC-D1-MOVE-7 a move of the open file with no edits asks nothing; it stays open under its new path in Edit and the next Save writes to the new path only", async () => {
  const { h, v } = await world(TREE);
  await openFile(v, "a.txt");
  await v.press("files-edit");
  await v.redraw();
  assert.equal(editorOf(v).opts.readonly, false);
  await dragInto(v, "a.txt", "d");
  assert.equal(count(v, "files-ask"), 0);
  assert.ok(existsSync(h.abs("d/a.txt")));
  assert.equal(editorOf(v).value(), "alpha\n");
  assert.equal(editorOf(v).opts.readonly, false, "the same Edit state");
  v.run((c) => editorOf(v).type("moved\n", c));
  await v.settle();
  await v.redraw();
  await v.press("files-save");
  await v.redraw();
  assert.deepEqual(h.k.counts.writes, [[h.abs("d/a.txt"), "moved\n", "alpha\n"]]);
  assert.equal(existsSync(h.abs("a.txt")), false);
});

test("AC-D1-MOVE-7 Delete of several items that holds the open file with unsaved edits asks first (not the Delete card); Cancel trashes nothing", async () => {
  const { h, v, host } = await world(TREE);
  await dirty(v, "a.txt");
  await pick(v, "a.txt", "b.txt");
  await menu(h, v, "b.txt", "delete");
  assert.ok(lastMenu.texts.includes("Delete 2 items…"), `the menu is for the whole selection; rows: ${JSON.stringify(lastMenu.texts)}`);
  assert.equal(count(v, "files-ask"), 1);
  assert.equal(v.node("files-confirm-many"), null, "the Delete card waits for the answer");
  await v.press("files-ask-cancel");
  await v.redraw();
  await v.redraw();
  assert.equal(v.node("files-confirm-many"), null, "Cancel stops the whole batch");
  assert.deepEqual(changers(host), []);
  assert.deepEqual(h.k.counts.writes, []);
  assert.equal(editorOf(v).value(), "edited\n");
});

test("AC-D1-MOVE-7 Delete of several items: Discard shows the Delete card, and still nothing is trashed until its button", async () => {
  const { h, v, host } = await world(TREE);
  await dirty(v, "a.txt");
  await pick(v, "a.txt", "b.txt");
  await menu(h, v, "b.txt", "delete");
  await v.press("files-ask-discard");
  await v.redraw();
  assert.ok(v.node("files-confirm-many"));
  assert.deepEqual(changers(host), []);
});

test("AC-D1-MOVE-7 an undo that moves the open file back asks first when it has unsaved edits; Cancel moves nothing back", async () => {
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
  assert.equal(count(v, "files-ask"), 1, "the question shows before the undo");
  assert.equal(moves(host).length, before);
  await v.press("files-ask-cancel");
  await v.redraw();
  await v.redraw();
  assert.equal(moves(host).length, before, "Cancel moved nothing back");
  assert.ok(existsSync(h.abs("d/a.txt")));
  assert.equal(existsSync(h.abs("a.txt")), false);
  assert.equal(editorOf(v).value(), "typed after the move\n");
  assert.deepEqual(h.k.counts.writes, []);
});

test("AC-D1-MOVE-7 an undo: Discard answers the question and then the item goes back", async () => {
  const { h, v } = await world(TREE);
  await openFile(v, "a.txt");
  await v.press("files-edit");
  await v.redraw();
  await dragInto(v, "a.txt", "d");
  v.run((c) => editorOf(v).type("typed after the move\n", c));
  await v.settle();
  await undo(v);
  await v.press("files-ask-discard");
  await v.redraw();
  await v.redraw();
  assert.ok(existsSync(h.abs("a.txt")));
  assert.equal(existsSync(h.abs("d/a.txt")), false);
  assert.equal(readFileSync(h.abs("a.txt"), "utf8"), "alpha\n");
  assert.deepEqual(h.k.counts.writes, []);
  v.run((c) => editorOf(v).type("again\n", c));
  await v.settle();
  await v.redraw();
  await v.press("files-save");
  await v.redraw();
  assert.deepEqual(h.k.counts.writes, [[h.abs("a.txt"), "again\n", "alpha\n"]], "the next Save writes at the old path only");
  assert.equal(existsSync(h.abs("d/a.txt")), false);
});

// ======================================================================================================
// AC-D1-MOVE-8: Delete of several items
// ======================================================================================================
const SIX = { "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n", "e.txt": "e\n", "f.txt": "f\n", "dir/f1.txt": "1\n", "dir/f2.txt": "2\n", "dir/f3.txt": "3\n" };

test("AC-D1-MOVE-8 one card says how many, names up to 4 then 'and N more', and says how many items the folders hold; opening it trashes nothing", async () => {
  const { h, v, host } = await world(SIX);
  await confirmMany(h, v, ["a.txt", "b.txt", "c.txt", "dir", "e.txt", "f.txt"], "e.txt");
  const card = v.texts(v.require("files-confirm-many")).flatMap((s) => String(s).split("\n"));
  assert.ok(card.includes("Move 6 items to the Trash?"), `the title; card: ${JSON.stringify(card)}`);
  const text = card.join("\n");
  const named = ["a.txt", "b.txt", "c.txt", "e.txt", "f.txt", "dir"].filter((n) => text.includes(n));
  assert.equal(named.length, 4, `exactly 4 names are listed; card: ${JSON.stringify(card)}`);
  assert.ok(card.includes("and 2 more"), `card: ${JSON.stringify(card)}`);
  assert.ok(card.includes("The folders hold 3 items"), `card: ${JSON.stringify(card)}`);
  assert.ok(v.shows("Move to Trash") && v.shows("Cancel"));
  assert.deepEqual(changers(host), []);
  assert.ok(existsSync(h.abs("a.txt")));
});

test("AC-D1-MOVE-8 a card of files only has no 'and N more' and no folder line", async () => {
  const { h, v } = await world(SIX);
  await confirmMany(h, v, ["a.txt", "b.txt"]);
  const card = v.texts(v.require("files-confirm-many")).flatMap((s) => String(s).split("\n"));
  assert.ok(card.includes("Move 2 items to the Trash?"));
  assert.ok(card.join("\n").includes("a.txt") && card.join("\n").includes("b.txt"));
  assert.equal(card.some((s) => /^and \d+ more$/.test(s)), false);
  assert.equal(card.some((s) => /^The folders hold/.test(s)), false);
});

test("AC-D1-MOVE-8 the count is the outermost items: a folder and a file inside it are one item, trashed once", async () => {
  const { h, v, host } = await world({ "d/f1.txt": "1\n", "d/f2.txt": "2\n", "z.txt": "z\n", "y.txt": "y\n" });
  await openFile(v, "d");
  await confirmMany(h, v, ["d", "d/f1.txt", "z.txt"], "z.txt");
  const card = v.texts(v.require("files-confirm-many")).flatMap((s) => String(s).split("\n"));
  assert.ok(card.includes("Move 2 items to the Trash?"), `card: ${JSON.stringify(card)}`);
  v.pressNode(okMany(v));
  await v.settle();
  await v.redraw();
  assert.deepEqual(trashes(host).map(([, args]) => args.at(-1)).sort(), [h.abs("d"), h.abs("z.txt")].sort(), "the inner file did not go on its own");
  assert.ok(existsSync(h.abs("y.txt")));
});

test("AC-D1-MOVE-8 only its Move to Trash button runs it, once: /usr/bin/trash -s -v <abs> per item in tree order, each checked gone; a double press does not repeat", async () => {
  const { h, v, host } = await world(SIX);
  await confirmMany(h, v, ["a.txt", "b.txt", "c.txt"]);
  await v.redraw();
  await v.redraw();
  assert.deepEqual(trashes(host), [], "nothing runs by itself");
  const ok = okMany(v);
  v.pressNode(ok, { click_count: 2 });
  v.pressNode(ok, { click_count: 2 });
  await v.settle();
  await v.redraw();
  assert.deepEqual(trashes(host), [
    [TRASH, ["-s", "-v", h.abs("a.txt")]],
    [TRASH, ["-s", "-v", h.abs("b.txt")]],
    [TRASH, ["-s", "-v", h.abs("c.txt")]],
  ]);
  for (const n of ["a.txt", "b.txt", "c.txt"]) assert.equal(existsSync(h.abs(n)), false, n);
  assert.ok(existsSync(h.abs("e.txt")));
  assert.equal(v.node("files-confirm-many"), null, "the card closed");
  assert.equal(v.node("file-a.txt"), null, "the rows left the tree");
  assert.ok(said(h, v).includes("Moved 3 items to the Trash · ⌘Z restores 3 of 3"), `said: ${JSON.stringify(said(h, v))}`);
});

test("AC-D1-MOVE-8 Cancel closes the card and trashes nothing; neither a refresh nor a later look does", async () => {
  const { h, v, host } = await world(SIX);
  await confirmMany(h, v, ["a.txt", "b.txt"]);
  v.pressNode(buttonIn(v, "files-confirm-many", "Cancel"));
  await v.redraw();
  assert.equal(v.node("files-confirm-many"), null);
  await h.poll();
  await v.redraw();
  assert.deepEqual(changers(host), []);
  assert.ok(existsSync(h.abs("a.txt")) && existsSync(h.abs("b.txt")));
});

test("AC-D1-MOVE-8 the list is fixed when the card opens: a new file, a refresh and a later click do not change what is trashed", async () => {
  const { h, v, host } = await world(SIX);
  await confirmMany(h, v, ["a.txt", "b.txt"]);
  writeFileSync(h.abs("late.txt"), "late\n");
  await h.poll();
  await v.redraw();
  v.click(v.require("file-late.txt"), CMD, { optional: true });
  v.click(v.require("file-c.txt"), CMD, { optional: true });
  await v.redraw();
  v.pressNode(okMany(v));
  await v.settle();
  await v.redraw();
  assert.deepEqual(trashes(host).map(([, args]) => args.at(-1)), [h.abs("a.txt"), h.abs("b.txt")]);
  assert.ok(existsSync(h.abs("late.txt")) && existsSync(h.abs("c.txt")));
});

test("AC-D1-MOVE-8 an item that is still there after the Trash call is a failure: the report says Moved 2 of 3 items and names it", async () => {
  const { h, v, host } = await world(SIX);
  const stuck = h.abs("b.txt");
  host.failOn((cmd, args) => isTrash(cmd) && args.at(-1) === stuck, { code: 0, stdout: "", stderr: "" });
  await confirmMany(h, v, ["a.txt", "b.txt", "c.txt"]);
  v.pressNode(okMany(v));
  await v.settle();
  await v.redraw();
  assert.ok(existsSync(stuck), "b.txt is still there");
  assert.equal(existsSync(h.abs("a.txt")), false);
  assert.equal(existsSync(h.abs("c.txt")), false, "the others went on");
  const all = said(h, v);
  assert.ok(all.some((s) => /Moved 2 of 3 items/.test(s)), `said: ${JSON.stringify(all)}`);
  assert.ok(all.some((s) => /^b\.txt: ./.test(s)), "the failed item is named with its reason");
  assert.ok(all.some((s) => s.includes("⌘Z restores 2 of 3")), "undo is offered for the two that went");
  assert.equal(all.some((s) => /Moved 3 items/.test(s)), false, "a partial batch is never a full success");
});

test("AC-D1-MOVE-8 a failing call fails that item only; the report lists 5 failures at most, then 'and N more'", async () => {
  const files = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((i) => [`f${i}.txt`, `${i}\n`]));
  const { h, v, host } = await world(files);
  const bad = new Set([2, 3, 4, 5, 6, 7, 8].map((i) => h.abs(`f${i}.txt`)));
  host.failOn((cmd, args) => isTrash(cmd) && bad.has(args.at(-1)), { code: 1, stderr: "boom" });
  await confirmMany(h, v, [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `f${i}.txt`));
  v.pressNode(okMany(v));
  await v.settle();
  await v.redraw();
  assert.equal(existsSync(h.abs("f1.txt")), false, "the first one went");
  assert.equal(trashes(host).length, 8, "every item was tried");
  const all = said(h, v);
  assert.ok(all.some((s) => /Moved 1 of 8 items/.test(s)), `said: ${JSON.stringify(all)}`);
  assert.equal(new Set(all.filter((s) => /^f\d\.txt: ./.test(s))).size, 5, "5 failures at most, each line counted once");
  assert.ok(all.includes("and 2 more"), `said: ${JSON.stringify(all)}`);
});

// ======================================================================================================
// AC-D1-MOVE-9: one change at a time, across every copy of Files
// ======================================================================================================
test("AC-D1-MOVE-9 a drop from the other copy while a move runs does not start: the words say Files is busy, nothing else moves; when the first one is reported, the lock is free", async () => {
  const { h, v, host } = await world({ "a.txt": "a\n", "b.txt": "b\n", "d/x.txt": "x\n" });
  const w = await h.secondView();
  await w.redraw();
  const g = gate(host, isMove);
  await dragInto(v, "a.txt", "d", false);
  await until(() => g.reached, "the first move to start");
  const during = changers(host).length;
  try {
    await dragInto(w, "b.txt", "d", false);
    w.draw();
    v.draw();
    await until(() => { w.draw(); v.draw(); return said(h, w, v).includes(BUSY); }, "the busy words");
    assert.equal(changers(host).length, during, "the second drop made no host call that changes anything");
    assert.ok(existsSync(h.abs("b.txt")));
  } finally { g.open(); }
  await until(() => existsSync(h.abs("d/a.txt")), "the first move to finish");
  await v.settle();
  await until(() => { v.draw(); return said(h, v).includes("Moved a.txt to d"); }, "the first report");
  assert.equal(moves(host).length, 1, "the busy drop never ran later");
  assert.ok(existsSync(h.abs("b.txt")));
  await w.redraw();
  await dragInto(w, "b.txt", "d");
  assert.ok(existsSync(h.abs("d/b.txt")), "after the report the other copy can change things");
});

test("AC-D1-MOVE-9 the lock holds until the report: with the move done but not reported, an undo from the other copy is busy, not 'Nothing to undo'", async () => {
  const { h, v, host } = await world({ "a.txt": "a\n", "b.txt": "b\n", "d/x.txt": "x\n" });
  const w = await h.secondView();
  await w.redraw();
  const g = gate(host, isMove, "after");
  await dragInto(v, "a.txt", "d", false);
  await until(() => g.reached, "the move to be done");
  assert.ok(existsSync(h.abs("d/a.txt")), "the move itself is done");
  try {
    pressUndo(w);
    await until(() => { w.draw(); v.draw(); return said(h, w, v).includes(BUSY); }, "the busy words");
    const all = said(h, w, v);
    assert.equal(all.includes(NOTHING), false, "not 'Nothing to undo': a change is still running");
    assert.ok(existsSync(h.abs("d/a.txt")), "nothing moved back");
  } finally { g.open(); }
  await until(() => { v.draw(); return said(h, v).includes("Moved a.txt to d"); }, "the report");
  assert.equal(moves(host).length, 1);
  // The read after the report ends here, so it does not count in the next test.
  await v.settle();
  await w.settle();
});

test("AC-D1-MOVE-9 an undo that runs holds the lock too: a second press from either copy is busy and runs nothing twice; after it, 'Nothing to undo'", async () => {
  const { h, v, host } = await world({ "a.txt": "a\n", "b.txt": "b\n", "d/x.txt": "x\n" });
  const w = await h.secondView();
  await w.redraw();
  await pick(v, "a.txt", "b.txt");
  await dragInto(v, "a.txt", "d");
  assert.equal(moves(host).length, 2);
  const g = gate(host, isMove);
  pressUndo(v);
  await until(() => g.reached, "the undo to start");
  const during = moves(host).length;
  try {
    pressUndo(w);
    pressUndo(v);
    w.draw();
    v.draw();
    await until(() => { w.draw(); v.draw(); return said(h, w, v).includes(BUSY); }, "the busy words");
    assert.equal(moves(host).length, during, "no second undo started");
  } finally { g.open(); }
  await until(() => existsSync(h.abs("a.txt")) && existsSync(h.abs("b.txt")), "the undo to finish");
  await v.settle();
  assert.equal(moves(host).length, 4, "two moves, two moves back, nothing else");
  await undo(v);
  assert.ok(said(h, v).includes(NOTHING));
  assert.equal(moves(host).length, 4);
});

test("AC-D1-MOVE-9 the Move to Trash button pressed in both copies while the batch runs trashes each item once", async () => {
  const { h, v, host } = await world({ "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n" });
  const w = await h.secondView();
  await confirmMany(h, v, ["a.txt", "b.txt"]);
  w.draw();
  const g = gate(host, (cmd) => isTrash(cmd));
  v.pressNode(okMany(v));
  await until(() => g.reached, "the Trash to start");
  const during = trashes(host).length;
  try {
    if (w.node("files-confirm-many")) w.pressNode(okMany(w));
    v.pressNode(okMany(v));
    v.draw();
    w.draw();
    assert.equal(trashes(host).length, during, "no second Trash call while the first runs");
  } finally { g.open(); }
  await until(() => !existsSync(h.abs("a.txt")) && !existsSync(h.abs("b.txt")), "both items to go");
  await v.settle();
  assert.equal(trashes(host).length, 2, "one Trash call per item, never more");
  assert.ok(existsSync(h.abs("c.txt")));
});

test("AC-D1-MOVE-9 a Rename that runs holds the lock: a drop from the other copy is busy", async () => {
  const { h, v, host } = await world({ "a.txt": "a\n", "b.txt": "b\n", "d/x.txt": "x\n" });
  const w = await h.secondView();
  await w.redraw();
  h.rightClick(v.require("file-a.txt"));
  const pop = await h.popup();
  v.pressNode(pop.require("menu-rename"));
  await v.settle();
  await v.redraw();
  v.nodes().find((n) => n.kind === "input").arg.set_value("c.txt");
  const g = gate(host, isMove);
  v.pressNode(v.require("files-rename-ok"));
  await until(() => g.reached, "the rename to start");
  const during = changers(host).length;
  try {
    await dragInto(w, "b.txt", "d", false);
    w.draw();
    await until(() => { w.draw(); v.draw(); return said(h, w, v).includes(BUSY); }, "the busy words");
    assert.equal(changers(host).length, during);
  } finally { g.open(); }
  await until(() => existsSync(h.abs("c.txt")), "the rename to finish");
  await v.settle();
  assert.ok(existsSync(h.abs("b.txt")), "the busy drop never ran later");
});

test("AC-D1-MOVE-9 the lock is released when a batch is refused before it runs and when every item fails", async () => {
  const { h, v, host } = await world({ "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n", "d/a.txt": "taken\n", "d/x.txt": "x\n" });
  await dragInto(v, "a.txt", "d");
  assert.equal(readFileSync(h.abs("d/a.txt"), "utf8"), "taken\n", "the taken name is refused and nothing is replaced");
  assert.equal(readFileSync(h.abs("a.txt"), "utf8"), "a\n");
  assert.equal(said(h, v).includes(BUSY), false);
  await dragInto(v, "b.txt", "d");
  assert.ok(existsSync(h.abs("d/b.txt")), "the next change runs: the lock was not kept by the refusal");
  host.setTrash("fail");
  await confirmMany(h, v, ["a.txt", "c.txt"]);
  v.pressNode(okMany(v));
  await v.settle();
  await v.redraw();
  assert.ok(existsSync(h.abs("a.txt")) && existsSync(h.abs("c.txt")));
  host.setTrash("ok");
  await openFile(v, "c.txt");
  await dragInto(v, "c.txt", "d");
  assert.ok(existsSync(h.abs("d/c.txt")), "the next change runs after a batch where every item failed");
  assert.equal(said(h, v).includes(BUSY), false);
});

// ---- every kind of change holds the lock; the other copy's drop is refused, whichever change runs ----
const changes = changers;
// A menu row pressed without waiting (idle would wait for the held host call).
async function menuNow(h, v, path, item) {
  h.rightClick(v.require(`file-${path}`));
  const pop = await h.popup();
  v.pressNode(pop.require(`menu-${item}`), { click_count: 1 });
  v.draw();
}
const HOLDERS = {
  Duplicate: async (h, v) => { await menuNow(h, v, "b.txt", "duplicate"); },
  Paste: async (h, v, host) => { host.setClipboardFiles([h.abs("b.txt")]); await menuNow(h, v, "d", "paste"); },
  "single Delete": async (h, v) => { await menu(h, v, "b.txt", "delete"); v.pressNode(v.require("files-confirm-ok")); },
  "Delete of several items": async (h, v) => { await confirmMany(h, v, ["a.txt", "b.txt"]); v.pressNode(okMany(v)); },
};
for (const [label, start] of Object.entries(HOLDERS)) {
  test(`AC-D1-MOVE-9 while ${label} runs, a drop from the other copy is busy and makes no host change`, async () => {
    const { h, v, host } = await world({ "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n", "d/x.txt": "x\n" });
    const w = await h.secondView();
    await w.redraw();
    const g = gate(host, anyChange);
    try {
      await start(h, v, host);
      await until(() => { v.draw(); return g.reached; }, `${label} to start`);
      const during = changes(host).length;
      await dragInto(w, "c.txt", "d", false);
      await until(() => { w.draw(); v.draw(); return said(h, w, v).includes(BUSY); }, "the busy words");
      assert.equal(changes(host).length, during, "the drop made no host change");
      assert.ok(existsSync(h.abs("c.txt")));
    } finally { g.open(); }
    await v.settle();
    assert.ok(existsSync(h.abs("c.txt")), "the busy drop never ran later");
  });
}

// ---- the lock is shared: one undo record for both copies ----
test("AC-D1-MOVE-9 one undo record for both copies: a move in one and a move in the other, ⌘Z in the first takes back the last batch", async () => {
  const { h, v } = await world({ "a.txt": "a\n", "b.txt": "b\n", "d/x.txt": "x\n" });
  const w = await h.secondView();
  await w.redraw();
  await dragInto(v, "a.txt", "d");
  await w.redraw();
  await dragInto(w, "b.txt", "d");
  assert.ok(existsSync(h.abs("d/a.txt")) && existsSync(h.abs("d/b.txt")));
  v.view.treeFocus.focus();
  v.key(v.require("files-tree-area"), "cmd-z");
  await v.settle();
  assert.ok(existsSync(h.abs("b.txt")), "the batch of the other copy went back");
  assert.ok(existsSync(h.abs("d/a.txt")), "the older one stays");
});

test("AC-D1-MOVE-9 a copy of Files opened after the move still undoes it", async () => {
  const { h, v } = await world({ "a.txt": "a\n", "d/x.txt": "x\n" });
  await dragInto(v, "a.txt", "d");
  const w = await h.secondView();
  await w.redraw();
  w.view.treeFocus.focus();
  w.key(w.require("files-tree-area"), "cmd-z");
  await w.settle();
  assert.ok(existsSync(h.abs("a.txt")));
  assert.equal(existsSync(h.abs("d/a.txt")), false);
});

// ---- the unsaved question also guards a Delete card that was open before the edits (R43, R110) ----
test("AC-D1-MOVE-7 edits typed after the Delete card of several items opened: Move to Trash asks first and trashes nothing", async () => {
  const { h, v, host } = await world({ "a.txt": "alpha\n", "b.txt": "beta\n" });
  await openFile(v, "a.txt");
  await v.press("files-edit");
  await v.redraw();
  await confirmMany(h, v, ["a.txt", "b.txt"]);
  v.run((c) => editorOf(v).type("typed late\n", c));
  await v.settle();
  await v.redraw();
  v.pressNode(okMany(v));
  await v.settle();
  await v.redraw();
  assert.equal(count(v, "files-ask"), 1, "the question shows");
  assert.deepEqual(trashes(host), []);
  assert.ok(existsSync(h.abs("a.txt")) && existsSync(h.abs("b.txt")));
  assert.equal(editorOf(v).value(), "typed late\n");
});

// ---- the folder changes while a batch runs ----
test("AC-D1-MOVE-8 the space or folder changes while a Trash batch runs: it ends on its own root and the report starts with 'In <folder name>: '", async () => {
  const { h, v, host } = await world({ "a.txt": "a\n", "b.txt": "b\n" });
  const other = join(h.temp, "other");
  mkdirSync(other);
  writeFileSync(join(other, "z.txt"), "z\n");
  await confirmMany(h, v, ["a.txt", "b.txt"]);
  const g = gate(host, (cmd) => isTrash(cmd));
  v.pressNode(okMany(v));
  try {
    await until(() => g.reached, "the Trash to start");
    h.world.spaces = [{ id: "s2", active: true, folder: other }];
    h.world.panes = [{ pane: "p2", cwd: other }];
    h.focus.current = { space: "s2", tab: "t1", pane: "p2", terminal: "t2", shown: null, agent: null, cwd: other };
    v.draw();
  } finally { g.open(); }
  await until(() => !existsSync(h.abs("a.txt")) && !existsSync(h.abs("b.txt")), "both items to go");
  await v.settle();
  await v.redraw();
  assert.ok(existsSync(join(other, "z.txt")), "the other folder is untouched");
  assert.ok(said(h, v).some((s) => s.startsWith("In proj: ")), `said: ${JSON.stringify(said(h, v))}`);
});

// ---- AC-D1-MENU-4 at view level (R109): a remote space refuses before any host change ----
async function request(h, v, op, target) {
  const { menuRequest } = await load("mods/sh-files/menu.js");
  h.state.shared["slate-herdr.menu"] = menuRequest({ mod: "sh-files", op, target, now: Date.now() });
  await v.redraw();
  await v.redraw();
  const input = v.nodes().find((n) => n.kind === "input")?.arg;
  if (input) { input.set_value("nf"); v.run((c) => input.fire("submit", {}, c)); }
  if (v.node("files-confirm")) v.pressNode(v.require("files-confirm-ok"));
  await v.settle();
  return v.redraw();
}
const REQUESTS = [
  ["duplicate", { path: "a.txt", dir: false }],
  ["paste", { path: "d", dir: true }],
  ["new-folder", { path: "d", dir: true }],
  ["delete", { path: "a.txt", dir: false }],
];
for (const [op, target] of REQUESTS) {
  test(`AC-D1-MENU-4 a ${op} request: on this Mac it changes something; in a remote space it makes no host call at all`, async () => {
    const local = await world({ "a.txt": "a\n", "b.txt": "b\n", "d/x.txt": "x\n" });
    local.host.setClipboardFiles([local.h.abs("b.txt")]);
    await request(local.h, local.v, op, target);
    assert.ok(changes(local.host).length > 0, "positive control: the request works on this Mac");
    const { h, v, host } = await world({ "a.txt": "a\n", "b.txt": "b\n", "d/x.txt": "x\n" }, { remote: true });
    host.setClipboardFiles([h.abs("b.txt")]);
    const calls = host.calls.length;
    await request(h, v, op, target);
    assert.equal(host.calls.length, calls, "refused before any host call (no guard, no clipboard read, no change)");
    assert.deepEqual(h.k.counts.writes, []);
    assert.ok(said(h, v).includes("Works on this Mac only"), "the state line of a remote space");
    assert.ok(existsSync(h.abs("a.txt")) && existsSync(h.abs("b.txt")));
  });
}

test("AC-D1-MENU-4 a drop and ⌘Z: on this Mac they change something; in a remote space they make no host call at all", async () => {
  const local = await world({ "a.txt": "a\n", "d/x.txt": "x\n" });
  await dragInto(local.v, "a.txt", "d");
  assert.ok(existsSync(local.h.abs("d/a.txt")), "positive control: the drop works on this Mac");
  const before = moves(local.host).length;
  local.v.view.treeFocus.focus();
  local.v.key(local.v.require("files-tree-area"), "cmd-z");
  await local.v.settle();
  assert.ok(moves(local.host).length > before, "positive control: ⌘Z works on this Mac");
  const { h, v, host } = await world({ "a.txt": "a\n", "d/x.txt": "x\n" }, { remote: true });
  // A remote space draws the words in the place of the tree: with no row and no tree area there is nothing to drop and no key to press.
  // A version that does draw them must refuse both.
  const calls = host.calls.length;
  if (v.node("files-tree-area")) {
    if (v.node("file-a.txt") && v.node("file-d")) await dragInto(v, "a.txt", "d");
    assert.deepEqual(changes(host), []);
    v.view.treeFocus.focus();
    v.key(v.require("files-tree-area"), "cmd-z");
  } else assert.equal(v.nodes().some((n) => String(n.nodeId ?? "").startsWith("file-")), false, "no row is drawn without the tree area");
  await v.settle();
  await v.redraw();
  assert.equal(host.calls.length, calls, "no host call");
  assert.deepEqual(h.k.counts.writes, []);
  assert.ok(said(h, v).includes("Works on this Mac only"), "the state line of a remote space");
  assert.ok(existsSync(h.abs("a.txt")));
});
