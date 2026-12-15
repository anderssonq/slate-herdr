// AC-D1-KEYS-2 [critical: data]: with the focus in the Editor, a name prompt, the Search field or a terminal no Files tree key acts (command-Z in the
// Editor is text undo and moves no file; arrows and Enter go to the field); with an open card (ask, confirm, prompt) or a drag the tree keys do not
// act on the tree, and Enter never confirms a Delete. Contract fixed here for the code author (plan D1.1 (d), D1.2, ADR-0019):
//   files-selection-model.js treeKey({ keystroke, sel, rows, focused, card, dragging }) -> one action, pure:
//     focused !== true (strictly the boolean true) or a card: { type: "none" }.
//     dragging: "escape" -> { type: "cancel-drag" }, every other key -> { type: "none" }.
//     otherwise: up/down/shift-up/shift-down -> select, enter -> activate, right/left -> open/close, escape -> select (empty), cmd-z -> { type: "undo" },
//     every other key (cmd-backspace too) -> { type: "none" }.
//   the module: the element "files-tree-area" has track_focus(handle) and on_key_down, and nothing else reads these keys. A handle that is not
//     focused (the focus is in the Editor, a name field or a terminal) makes every key a no-op. The words after a command-Z with no record are
//     "Nothing to undo" (AC-D1-UNDO-1): they are the visible proof that the key reached the undo.
//   tests/support/d1-kit.js: the fake focus handle (focus() takes the focus, the other handles of the cx lose it) and the key senders.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { cleanup as cleanupFiles } from "./support/files-b2-harness.js";
import { d1Host, cleanup as cleanupHost } from "./support/d1-host.js";
import { d1boot, focusHandle, pointerEvent } from "./support/d1-kit.js";

after(() => { cleanupHost(); cleanupFiles(); });

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const sel = async () => load("mods/sh-files/files-selection-model.js");
const need = (m, name) => { assert.equal(typeof m[name], "function", `files-selection-model.js exports ${name}`); return m[name]; };

const ROOT = "/work/proj";
const ROWS = [
  { path: "src", name: "src", dir: true, depth: 0, open: false },
  { path: "a.js", name: "a.js", dir: false, depth: 0, open: false },
  { path: "b.js", name: "b.js", dir: false, depth: 0, open: false },
];
const KEYS = ["up", "down", "shift-up", "shift-down", "enter", "right", "left", "escape", "cmd-z", "cmd-backspace", "backspace", "delete", "a", "cmd-s", "tab", "cmd-shift-z", "cmd-enter", "cmd-down"];
const NONE = { type: "none" };
const treeKey = async (args) => {
  const m = await sel();
  const s = need(m, "clickRow")(need(m, "emptySelection")(ROOT), "a.js");
  return need(m, "treeKey")({ sel: s, rows: ROWS, focused: true, card: false, dragging: false, ...args });
};

// ---- pure: the refusals ----
test("AC-D1-KEYS-2 treeKey: the same keys act when the tree has the focus, no card and no drag (the other side of every refusal)", async () => {
  const types = {};
  for (const keystroke of KEYS) types[keystroke] = (await treeKey({ keystroke })).type;
  assert.deepEqual(types, {
    up: "select", down: "select", "shift-up": "select", "shift-down": "select", enter: "activate", right: "none", left: "none", escape: "select",
    "cmd-z": "undo", "cmd-backspace": "none", backspace: "none", delete: "none", a: "none", "cmd-s": "none", tab: "none", "cmd-shift-z": "none", "cmd-enter": "none", "cmd-down": "none",
  });
});

test("AC-D1-KEYS-2 treeKey: a tree that does not have the focus (the Editor, a name field, Search or a terminal has it) acts on no key", async () => {
  for (const focused of [false, undefined, null, 0, 1, "true", {}, [], () => true]) {
    for (const keystroke of KEYS) assert.deepEqual(await treeKey({ keystroke, focused }), NONE, `${keystroke} with focused ${String(focused)}`);
  }
});

test("AC-D1-KEYS-2 treeKey: only the boolean true counts as focus (a truthy handle result is not enough)", async () => {
  assert.deepEqual(await treeKey({ keystroke: "cmd-z", focused: {} }), NONE);
  assert.deepEqual(await treeKey({ keystroke: "cmd-z", focused: true }), { type: "undo" });
});

test("AC-D1-KEYS-2 treeKey: an open card (ask, confirm, prompt) stops every key, Enter and command-Z included, even with the tree focused", async () => {
  for (const card of [true, "confirm", "ask", "rename", "new-file", { id: "files-confirm" }, 1]) {
    for (const keystroke of KEYS) assert.deepEqual(await treeKey({ keystroke, card }), NONE, `${keystroke} with card ${JSON.stringify(card)}`);
  }
});

test("AC-D1-KEYS-2 treeKey: a card that is not open (false, null, undefined) does not stop the keys", async () => {
  for (const card of [false, null, undefined]) {
    assert.deepEqual(await treeKey({ keystroke: "cmd-z", card }), { type: "undo" });
    assert.equal((await treeKey({ keystroke: "down", card })).type, "select");
  }
});

test("AC-D1-KEYS-2 treeKey: during a drag only Escape acts, and it cancels the drag", async () => {
  assert.deepEqual(await treeKey({ keystroke: "escape", dragging: true }), { type: "cancel-drag" });
  for (const keystroke of KEYS.filter((k) => k !== "escape")) assert.deepEqual(await treeKey({ keystroke, dragging: true }), NONE, keystroke);
});

test("AC-D1-KEYS-2 treeKey: Escape with no drag does not cancel a drag", async () => {
  for (const dragging of [false, undefined, null]) assert.notEqual((await treeKey({ keystroke: "escape", dragging })).type, "cancel-drag");
});

test("AC-D1-KEYS-2 treeKey: Enter and command-Z on a tree with the focus lost or a card open never give an action that changes files", async () => {
  for (const args of [{ focused: false }, { card: true }, { focused: false, card: true }, { dragging: true }]) {
    for (const keystroke of ["enter", "cmd-z"]) assert.deepEqual(await treeKey({ keystroke, ...args }), NONE, `${keystroke} ${JSON.stringify(args)}`);
  }
});

test("AC-D1-KEYS-2 treeKey is total: a key that is not a name and a missing selection do not throw and do nothing", async () => {
  const m = await sel();
  const key = need(m, "treeKey");
  for (const keystroke of [undefined, null, 42, "", {}]) {
    assert.deepEqual(key({ keystroke, sel: null, rows: ROWS, focused: true, card: false, dragging: false }), NONE, String(keystroke));
  }
  assert.doesNotThrow(() => key({ keystroke: "down", sel: null, rows: [], focused: true }));
  assert.doesNotThrow(() => key({}));
  assert.deepEqual(key({}), NONE);
});

// ---- live: the module, with the fake focus handle of the d1 kit, on a real temp folder ----
const FILES = { "a.js": "alpha\n", "b.js": "bravo\n", "src/m.js": "main\n", "dst/keep.txt": "k\n" };
const CMD = pointerEvent(0, 0, { platform: true });

async function boot(files = FILES) {
  const h = await d1boot({ files, real: true });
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
const area = (v) => v.require("files-tree-area");
// The handle the tree area tracks: the one a click in the tree must give the keyboard to.
function treeHandle(h, v) {
  const found = h.k.callsOf(area(v), "track_focus").at(-1)?.[0];
  assert.ok(found && typeof found.is_focused === "function", "files-tree-area has track_focus(handle)");
  return found;
}
// The focus moves to another element of the same cx (an Editor, a name field, the Search field or a terminal): the tree handle loses it.
const focusElsewhere = (v) => { const other = focusHandle(v.handles); other.focus(); return other; };
const press = async (v, keystroke) => { v.key(area(v), keystroke); await v.settle(); await v.redraw(); };
const editorValue = (v) => v.nodes().find((n) => n.kind === "editor")?.arg?.value?.() ?? null;
const NOTHING = "Nothing to undo";
// The notice line and the toasts: the spec allows either.
const said = (h, v) => [...v.texts(), ...h.state.toasts.flatMap((t) => [t.title, t.body, t.message].filter((x) => typeof x === "string"))].flatMap((x) => String(x).split("\n"));
const saidNothing = (h, v) => said(h, v).includes(NOTHING);
const isMove = (cmd, args) => cmd === "/bin/mv" || (cmd === "sh" && /\bmv\b/.test(String(args?.[1] ?? "")));
const isTrash = (cmd) => /(^|\/)trash$/i.test(cmd);
const untouched = (h, host) => {
  assert.deepEqual(h.writes(), [], "no write");
  assert.deepEqual(host.calls.filter(([cmd, args]) => isMove(cmd, args) || isTrash(cmd) || cmd === "/bin/cp" || cmd === "/bin/mkdir"), [], "no move, Trash, copy or new folder");
};

async function click(v, path, event = pointerEvent()) { v.click(v.require(`file-${path}`), event); await v.settle(); await v.redraw(); }
async function openMenu(h, v, path, item) {
  h.rightClick(v.require(`file-${path}`));
  const pop = await h.popup();
  v.pressNode(pop.require(`menu-${item}`), { click_count: 1 });
  await v.settle();
  await v.redraw();
}

// Both sides on one tree: with the focus the keys work, without it they do nothing.
test("AC-D1-KEYS-2 live: with the tree focused command-Z reaches the undo (Nothing to undo), and down then Enter opens the next file", async () => {
  const { h, v, host } = await boot();
  await click(v, "a.js");
  assert.equal(editorValue(v), "alpha\n");
  treeHandle(h, v).focus();
  await press(v, "down");
  await press(v, "enter");
  assert.equal(editorValue(v), "bravo\n", "the keys reach the tree");
  await press(v, "cmd-z");
  assert.ok(saidNothing(h, v), "command-Z reached the undo");
  untouched(h, host);
});

test("AC-D1-KEYS-2 live: with the focus in the Editor (the tree handle lost it) arrows, Enter and command-Z do nothing to the tree or the files", async () => {
  const { h, v, host } = await boot();
  await click(v, "a.js");
  assert.ok(v.nodes().some((n) => n.kind === "editor"), "the Editor is drawn");
  const handle = treeHandle(h, v);
  handle.focus();
  focusElsewhere(v);
  assert.equal(handle.is_focused(), false);
  for (const keystroke of ["down", "enter", "cmd-z", "shift-down", "up", "escape", "right", "left", "cmd-backspace"]) await press(v, keystroke);
  assert.equal(editorValue(v), "alpha\n", "no other file was opened");
  assert.ok(!saidNothing(h, v), "command-Z did not reach the undo: it stays text undo of the Editor");
  untouched(h, host);
});

test("AC-D1-KEYS-2 live: with the focus in a name field (New file) the tree keys do nothing", async () => {
  const { h, v, host } = await boot();
  await click(v, "a.js");
  const handle = treeHandle(h, v);
  await openMenu(h, v, "src", "new-file");
  assert.ok(v.node("files-new-row"), "the name row is open");
  handle.focus();
  focusElsewhere(v);
  for (const keystroke of ["enter", "down", "cmd-z", "shift-up"]) await press(v, keystroke);
  assert.equal(v.node("file-src/m.js"), null, "Enter did not open the folder under the cursor");
  assert.equal(editorValue(v), "alpha\n");
  assert.ok(!saidNothing(h, v));
  assert.ok(v.node("files-new-row"), "the name row stays open");
  untouched(h, host);
});

test("AC-D1-KEYS-2 live: with the New file prompt open AND the tree focused, Enter, command-Z and the arrows do nothing to the tree", async () => {
  const { h, v, host } = await boot();
  await click(v, "a.js");
  await openMenu(h, v, "src", "new-file");
  assert.ok(v.node("files-new-row"), "the name row is open");
  treeHandle(h, v).focus();
  for (const keystroke of ["enter", "cmd-z", "down", "up", "shift-down", "right", "left"]) await press(v, keystroke);
  assert.ok(v.node("files-new-row"), "the prompt is still open");
  assert.equal(v.node("file-src/m.js"), null, "Enter did not open the folder under the cursor");
  assert.equal(editorValue(v), "alpha\n", "no file was opened");
  assert.ok(!saidNothing(h, v));
  untouched(h, host);
});

test("AC-D1-KEYS-2 live: with the New folder prompt open AND the tree focused, the tree keys do nothing", async () => {
  const { h, v, host } = await boot();
  await click(v, "a.js");
  await openMenu(h, v, "src", "new-folder");
  assert.ok(v.node("files-newfolder-row"), "the New folder row is open");
  treeHandle(h, v).focus();
  for (const keystroke of ["enter", "cmd-z", "down", "up", "shift-down"]) await press(v, keystroke);
  assert.ok(v.node("files-newfolder-row"), "the prompt is still open");
  assert.equal(v.node("file-src/m.js"), null, "Enter did not open the folder under the cursor");
  assert.equal(editorValue(v), "alpha\n", "no file was opened");
  assert.ok(!saidNothing(h, v));
  untouched(h, host);
});

test("AC-D1-KEYS-2 live: with the focus in a terminal or the Search field (a click there blurs the tree) the tree keys do nothing", async () => {
  const { h, v, host } = await boot();
  const handle = treeHandle(h, v);
  await click(v, "src");
  assert.ok(v.node("file-src/m.js"), "src is open");
  handle.blur();
  for (const keystroke of ["left", "enter", "cmd-z", "down"]) await press(v, keystroke);
  assert.ok(v.node("file-src/m.js"), "left did not close the folder");
  assert.ok(!saidNothing(h, v));
  untouched(h, host);
});

test("AC-D1-KEYS-2 live: with the tree focused, left closes the open folder (the control of the test above)", async () => {
  const { h, v } = await boot();
  await click(v, "src");
  assert.ok(v.node("file-src/m.js"));
  treeHandle(h, v).focus();
  await press(v, "left");
  assert.equal(v.node("file-src/m.js"), null, "left closed the folder");
});

test("AC-D1-KEYS-2 live: with the Delete confirm card open, Enter does not confirm it and command-Z does nothing, even with the tree focused", async () => {
  const { h, v, host } = await boot();
  await openMenu(h, v, "a.js", "delete");
  assert.ok(v.node("files-confirm"), "the confirm card is open");
  treeHandle(h, v).focus();
  for (const keystroke of ["enter", "cmd-z", "down", "right"]) await press(v, keystroke);
  assert.ok(v.node("files-confirm"), "the card is still open");
  assert.equal(editorValue(v), null, "no file was opened");
  assert.ok(!saidNothing(h, v));
  untouched(h, host);
});

test("AC-D1-KEYS-2 live: with the Delete card of several items open, Enter does not confirm it and the tree keys do nothing", async () => {
  const { h, v, host } = await boot();
  await click(v, "a.js");
  await click(v, "b.js", CMD);
  await openMenu(h, v, "b.js", "delete");
  assert.ok(v.node("files-confirm-many"), "the card of several items is open");
  treeHandle(h, v).focus();
  for (const keystroke of ["enter", "cmd-z", "down", "up", "shift-up"]) await press(v, keystroke);
  assert.ok(v.node("files-confirm-many"), "the card is still open");
  assert.equal(editorValue(v), "alpha\n", "no file was opened");
  assert.ok(existsSync(h.abs("a.js")) && existsSync(h.abs("b.js")), "nothing was deleted");
  assert.ok(!saidNothing(h, v));
  untouched(h, host);
});

test("AC-D1-KEYS-2 live: with the Rename prompt open the tree keys do nothing", async () => {
  const { h, v, host } = await boot();
  await openMenu(h, v, "a.js", "rename");
  assert.ok(v.node("files-rename"), "the rename prompt is open");
  treeHandle(h, v).focus();
  for (const keystroke of ["enter", "cmd-z", "down", "left"]) await press(v, keystroke);
  assert.ok(v.node("files-rename"), "the prompt is still open");
  assert.equal(editorValue(v), null, "no file was opened");
  assert.ok(!saidNothing(h, v));
  untouched(h, host);
});

test("AC-D1-KEYS-2 live: with the unsaved-edits question open the tree keys do nothing and nothing is saved or discarded", async () => {
  const { h, v, host } = await boot();
  await click(v, "a.js");
  v.pressNode(v.require("files-edit"));
  await v.settle();
  await v.redraw();
  const editor = v.nodes().find((n) => n.kind === "editor").arg;
  v.run((c) => editor.type("edited\n", c));
  await v.settle();
  await v.redraw();
  await openMenu(h, v, "a.js", "delete");
  assert.ok(v.node("files-ask"), "the Save / Discard / Cancel question is open");
  treeHandle(h, v).focus();
  for (const keystroke of ["enter", "cmd-z", "down", "escape"]) await press(v, keystroke);
  assert.ok(v.node("files-ask"), "the question is still open");
  assert.equal(v.node("files-confirm"), null, "no confirm card appeared behind the question");
  assert.equal(editorValue(v), "edited\n", "the edits are still there");
  assert.ok(!saidNothing(h, v));
  untouched(h, host);
});

// A drag in the order of probe P-D1-3 (press, window move, row move, release), on a real folder.
test("AC-D1-KEYS-2 live: a drag with no Escape moves the item (the control of the Escape test)", async () => {
  const { h, v } = await boot();
  await click(v, "a.js");
  treeHandle(h, v).focus();
  await v.dragRow("file-a.js", { over: "file-src" });
  await v.settle();
  assert.ok(existsSync(h.abs("src/a.js")), "the item was dropped into src");
  assert.equal(existsSync(h.abs("a.js")), false);
});

test("AC-D1-KEYS-2 live: during a drag command-Z, Enter and the arrows do nothing, and Escape cancels the drop: the item stays where it is", async () => {
  const { h, v, host } = await boot();
  await click(v, "a.js");
  const handle = treeHandle(h, v);
  handle.focus();
  await v.dragRow("file-a.js", {
    over: "file-src",
    between: async () => {
      for (const keystroke of ["cmd-z", "enter", "down"]) await press(v, keystroke);
      assert.ok(!saidNothing(h, v), "command-Z did not reach the undo while dragging");
      assert.equal(editorValue(v), "alpha\n", "Enter opened no other file");
      await press(v, "escape");
    },
  });
  await v.settle();
  await v.redraw();
  assert.ok(existsSync(h.abs("a.js")), "the item is still in place");
  assert.equal(existsSync(h.abs("src/a.js")), false, "nothing was dropped into src");
  untouched(h, host);
});
