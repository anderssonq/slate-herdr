// Wave D1 Files selection model (task T2), written from the spec: AC-D1-SEL-1, 2, 3 and AC-D1-KEYS-1, 3.
// Contract (plan "D1.2 Contracts", mods/sh-files/files-selection-model.js, pure):
//   sel = { root, paths, anchor, cursor }; drawn = the paths of the rows drawn now, in order.
//   emptySelection, forRoot, clickRow, toggleRow, rangeTo, ordered, menuSelection, stepCursor, treeKey({ keystroke, sel, rows, focused, card, dragging }).
//   files-model.js treeRows({ ..., picked, cursor }) rows get `picked` and `cursor` booleans; `selected` stays the open file.
// The critical parts (prune, outermost, drawn-only) are in critical-files-d1-selection.test.js; the refusals of treeKey in critical-files-d1-keys.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const sel = async () => load("mods/sh-files/files-selection-model.js");
const need = (m, name) => { assert.equal(typeof m[name], "function", `files-selection-model.js exports ${name}`); return m[name]; };

const ROOT = "/work/proj";
const DRAWN = ["src", "src/a.js", "src/b.js", "c.js", "d.js"];
const make = (paths, anchor = null, cursor = null) => ({ root: ROOT, paths, anchor, cursor });

// ---- AC-D1-SEL-1: a plain click makes that row the selection and the anchor ----
test("AC-D1-SEL-1 emptySelection has the root, no paths, no anchor and no cursor", async () => {
  const emptySelection = need(await sel(), "emptySelection");
  assert.deepEqual(emptySelection(ROOT), { root: ROOT, paths: [], anchor: null, cursor: null });
});

test("AC-D1-SEL-1 clickRow: the selection is that one row, also the anchor and the cursor; the old rows leave", async () => {
  const clickRow = need(await sel(), "clickRow");
  const before = make(["c.js", "d.js"], "c.js", "d.js");
  const snapshot = JSON.stringify(before);
  assert.deepEqual(clickRow(before, "src/a.js"), make(["src/a.js"], "src/a.js", "src/a.js"));
  assert.equal(JSON.stringify(before), snapshot, "the input is not changed");
  assert.deepEqual(clickRow(make(["c.js"], "c.js", "c.js"), "c.js"), make(["c.js"], "c.js", "c.js"));
});

test("AC-D1-SEL-1 forRoot keeps the selection of the same root (same object) and empties it for another root", async () => {
  const m = await sel();
  const forRoot = need(m, "forRoot");
  const s = make(["c.js"], "c.js", "c.js");
  assert.equal(forRoot(s, ROOT), s);
  assert.deepEqual(forRoot(s, "/work/other"), need(m, "emptySelection")("/work/other"));
});

// ---- AC-D1-SEL-2: command click toggles one row ----
test("AC-D1-SEL-2 toggleRow adds a row that is not in the selection; the anchor and the cursor become that row", async () => {
  const toggleRow = need(await sel(), "toggleRow");
  const next = toggleRow(make(["c.js"], "c.js", "c.js"), "d.js");
  assert.deepEqual([...next.paths].sort(), ["c.js", "d.js"]);
  assert.equal(next.anchor, "d.js");
  assert.equal(next.cursor, "d.js");
  assert.equal(next.root, ROOT);
});

test("AC-D1-SEL-2 toggleRow takes out a row that is in the selection; the anchor and the cursor become that row", async () => {
  const toggleRow = need(await sel(), "toggleRow");
  const next = toggleRow(make(["c.js", "d.js"], "d.js", "d.js"), "c.js");
  assert.deepEqual(next.paths, ["d.js"]);
  assert.equal(next.anchor, "c.js");
  assert.equal(next.cursor, "c.js");
});

test("AC-D1-SEL-2 toggleRow on an empty selection: the anchor row joins when it is another row", async () => {
  const toggleRow = need(await sel(), "toggleRow");
  const next = toggleRow(make([], "src/a.js", "src/a.js"), "c.js");
  assert.deepEqual([...next.paths].sort(), ["c.js", "src/a.js"]);
  assert.equal(next.anchor, "c.js");
  assert.equal(next.cursor, "c.js");
});

test("AC-D1-SEL-2 toggleRow on an empty selection with no anchor, or the anchor on the same row, gives that row alone", async () => {
  const toggleRow = need(await sel(), "toggleRow");
  assert.deepEqual(toggleRow(make([]), "c.js").paths, ["c.js"]);
  assert.deepEqual(toggleRow(make([], "c.js", "c.js"), "c.js").paths, ["c.js"]);
});

test("AC-D1-SEL-2 toggleRow on a selection that is not empty does not add the anchor", async () => {
  const toggleRow = need(await sel(), "toggleRow");
  const next = toggleRow(make(["c.js"], "d.js", "d.js"), "src/b.js");
  assert.deepEqual([...next.paths].sort(), ["c.js", "src/b.js"]);
});

// ---- AC-D1-SEL-2: shift click selects the range ----
test("AC-D1-SEL-2 rangeTo: every drawn row from the anchor down to the row, both ends included, in tree order; the anchor stays", async () => {
  const rangeTo = need(await sel(), "rangeTo");
  const next = rangeTo(make(["src/a.js"], "src/a.js", "src/a.js"), DRAWN, "d.js");
  assert.deepEqual(next.paths, ["src/a.js", "src/b.js", "c.js", "d.js"]);
  assert.equal(next.anchor, "src/a.js");
  assert.equal(next.cursor, "d.js");
});

test("AC-D1-SEL-2 rangeTo: a row above the anchor gives the range in tree order, not in click order", async () => {
  const rangeTo = need(await sel(), "rangeTo");
  const next = rangeTo(make(["c.js"], "c.js", "c.js"), DRAWN, "src/a.js");
  assert.deepEqual(next.paths, ["src/a.js", "src/b.js", "c.js"]);
  assert.equal(next.anchor, "c.js");
  assert.equal(next.cursor, "src/a.js");
});

test("AC-D1-SEL-2 rangeTo: the row on the anchor gives that row alone; rows picked before are not kept", async () => {
  const rangeTo = need(await sel(), "rangeTo");
  const next = rangeTo(make(["d.js", "c.js"], "c.js", "c.js"), DRAWN, "c.js");
  assert.deepEqual(next.paths, ["c.js"]);
});

test("AC-D1-SEL-2 rangeTo: an anchor that is not drawn, or no anchor, gives that row alone and it becomes the anchor", async () => {
  const rangeTo = need(await sel(), "rangeTo");
  for (const anchor of ["gone/x.js", null]) {
    const next = rangeTo(make(["gone/x.js"], anchor, anchor), DRAWN, "c.js");
    assert.deepEqual(next.paths, ["c.js"], `anchor ${anchor}`);
    assert.equal(next.anchor, "c.js");
    assert.equal(next.cursor, "c.js");
  }
});

// ---- AC-D1-SEL-2: right click on a row ----
test("AC-D1-SEL-2 menuSelection: a row of a selection of two or more keeps the selection and the menu is for all of them", async () => {
  const menuSelection = need(await sel(), "menuSelection");
  const s = make(["c.js", "d.js", "src/a.js"], "c.js", "src/a.js");
  const out = menuSelection(s, "d.js");
  assert.equal(out.multi, true);
  assert.deepEqual(out.sel, s);
});

test("AC-D1-SEL-2 menuSelection: a row outside the selection becomes the selection (clickRow) and the menu is single", async () => {
  const m = await sel();
  const menuSelection = need(m, "menuSelection");
  const s = make(["c.js", "d.js"], "c.js", "d.js");
  const out = menuSelection(s, "src/b.js");
  assert.equal(out.multi, false);
  assert.deepEqual(out.sel, need(m, "clickRow")(s, "src/b.js"));
  assert.deepEqual(out.sel.paths, ["src/b.js"]);
});

test("AC-D1-SEL-2 menuSelection: the one selected row is not multi, and an empty selection gives the clicked row", async () => {
  const menuSelection = need(await sel(), "menuSelection");
  const one = menuSelection(make(["c.js"], "c.js", "c.js"), "c.js");
  assert.equal(one.multi, false);
  assert.deepEqual(one.sel.paths, ["c.js"]);
  const none = menuSelection(make([]), "d.js");
  assert.equal(none.multi, false);
  assert.deepEqual(none.sel.paths, ["d.js"]);
});

// ---- AC-D1-SEL-3: the rows tell the selection and the open file apart ----
test("AC-D1-SEL-3 treeRows: picked is true only for the rows of the selection and cursor only for the keyboard row; selected stays the open file", async () => {
  const { treeRows } = await load("mods/sh-files/files-model.js");
  const entries = new Map([
    ["", [{ name: "src", dir: true }, { name: "c.js", dir: false }, { name: "d.js", dir: false }]],
    ["src", [{ name: "a.js", dir: false }]],
  ]);
  const rows = treeRows({
    root: ROOT, entries, folders: new Set(["src"]), selected: "c.js", marks: {}, picked: ["src/a.js", "d.js"], cursor: "d.js",
  });
  const by = Object.fromEntries(rows.map((r) => [r.path, r]));
  assert.deepEqual(rows.map((r) => r.path), ["src", "src/a.js", "c.js", "d.js"]);
  assert.deepEqual(rows.map((r) => r.picked), [false, true, false, true]);
  assert.deepEqual(rows.map((r) => r.cursor), [false, false, false, true]);
  assert.deepEqual(rows.map((r) => r.selected), [false, false, true, false]);
  assert.equal(by["c.js"].picked, false, "the open file is not picked");
});

test("AC-D1-SEL-3 treeRows: with no picked and no cursor input every row is not picked and has no cursor", async () => {
  const { treeRows } = await load("mods/sh-files/files-model.js");
  const entries = new Map([["", [{ name: "a.js", dir: false }, { name: "b.js", dir: false }]]]);
  const rows = treeRows({ root: ROOT, entries, folders: new Set(), selected: null, marks: {} });
  assert.deepEqual(rows.map((r) => [r.picked, r.cursor]), [[false, false], [false, false]]);
});

// ---- AC-D1-KEYS-1: the keys of the tree (the refusals are in critical-files-d1-keys) ----
const ROWS = [
  { path: "src", name: "src", dir: true, depth: 0, open: false },
  { path: "a.js", name: "a.js", dir: false, depth: 0, open: false },
  { path: "b.js", name: "b.js", dir: false, depth: 0, open: false },
];
const OPEN_ROWS = ROWS.map((r) => (r.path === "src" ? { ...r, open: true } : r));
const key = (m, keystroke, s, extra = {}) => need(m, "treeKey")({ keystroke, sel: s, rows: ROWS, focused: true, card: false, dragging: false, ...extra });

test("AC-D1-KEYS-1 down moves the cursor to the next drawn row and selects it alone; nothing is opened", async () => {
  const m = await sel();
  const s = need(m, "clickRow")(need(m, "emptySelection")(ROOT), "a.js");
  assert.deepEqual(key(m, "down", s), { type: "select", sel: make(["b.js"], "b.js", "b.js") });
});

test("AC-D1-KEYS-1 up moves the cursor to the row above", async () => {
  const m = await sel();
  const s = need(m, "clickRow")(need(m, "emptySelection")(ROOT), "a.js");
  assert.deepEqual(key(m, "up", s), { type: "select", sel: make(["src"], "src", "src") });
});

test("AC-D1-KEYS-1 at the ends the cursor stays: up on the first row and down on the last row", async () => {
  const m = await sel();
  const click = (p) => need(m, "clickRow")(need(m, "emptySelection")(ROOT), p);
  assert.deepEqual(key(m, "up", click("src")), { type: "select", sel: make(["src"], "src", "src") });
  assert.deepEqual(key(m, "down", click("b.js")), { type: "select", sel: make(["b.js"], "b.js", "b.js") });
});

test("AC-D1-KEYS-1 shift-down extends from the anchor and shift-up shrinks back to it", async () => {
  const m = await sel();
  const s = need(m, "clickRow")(need(m, "emptySelection")(ROOT), "a.js");
  const down = key(m, "shift-down", s);
  assert.equal(down.type, "select");
  assert.deepEqual(down.sel, make(["a.js", "b.js"], "a.js", "b.js"));
  const back = key(m, "shift-up", down.sel);
  assert.deepEqual(back.sel, make(["a.js"], "a.js", "a.js"));
  const above = key(m, "shift-up", back.sel);
  assert.deepEqual(above.sel, make(["src", "a.js"], "a.js", "src"));
});

test("AC-D1-KEYS-1 shift at the ends stays: shift-down on the last row keeps the range", async () => {
  const m = await sel();
  const s = make(["a.js", "b.js"], "a.js", "b.js");
  assert.deepEqual(key(m, "shift-down", s).sel, make(["a.js", "b.js"], "a.js", "b.js"));
});

test("AC-D1-KEYS-1 enter activates the cursor row, as a plain click does: a file and a folder", async () => {
  const m = await sel();
  const click = (p) => need(m, "clickRow")(need(m, "emptySelection")(ROOT), p);
  assert.deepEqual(key(m, "enter", click("a.js")), { type: "activate", path: "a.js", dir: false });
  assert.deepEqual(key(m, "enter", click("src")), { type: "activate", path: "src", dir: true });
});

test("AC-D1-KEYS-1 right opens a closed folder and left closes an open one", async () => {
  const m = await sel();
  const onSrc = need(m, "clickRow")(need(m, "emptySelection")(ROOT), "src");
  assert.deepEqual(key(m, "right", onSrc), { type: "open", path: "src" });
  assert.deepEqual(key(m, "left", onSrc, { rows: OPEN_ROWS }), { type: "close", path: "src" });
});

test("AC-D1-KEYS-1 right does not open a file or an open folder, left does not close a file or a closed folder", async () => {
  const m = await sel();
  const click = (p) => need(m, "clickRow")(need(m, "emptySelection")(ROOT), p);
  assert.notEqual(key(m, "right", click("a.js")).type, "open");
  assert.notEqual(key(m, "right", click("src"), { rows: OPEN_ROWS }).type, "open");
  assert.notEqual(key(m, "left", click("a.js")).type, "close");
  assert.notEqual(key(m, "left", click("src")).type, "close");
});

test("AC-D1-KEYS-1 escape ends the selection and keeps the cursor row", async () => {
  const m = await sel();
  const s = make(["a.js", "b.js"], "a.js", "b.js");
  const out = key(m, "escape", s);
  assert.equal(out.type, "select");
  assert.deepEqual(out.sel.paths, []);
  assert.equal(out.sel.cursor, "b.js");
  assert.equal(out.sel.root, ROOT);
});

test("AC-D1-KEYS-1 cmd-z asks for the undo; the keys that are not tree keys do nothing, cmd-backspace too", async () => {
  const m = await sel();
  const s = need(m, "clickRow")(need(m, "emptySelection")(ROOT), "a.js");
  assert.deepEqual(key(m, "cmd-z", s), { type: "undo" });
  for (const other of ["cmd-backspace", "backspace", "delete", "cmd-s", "cmd-a", "a", "tab", "space", "cmd-shift-z"]) {
    assert.deepEqual(key(m, other, s), { type: "none" }, other);
  }
});

// ---- AC-D1-KEYS-3: keys.json ----
const keys = () => JSON.parse(readFileSync(new URL("keys.json", root), "utf8"));

test("AC-D1-KEYS-3 every sh-files action sits in mod:sh-files; no other section binds a Files command", () => {
  for (const [section, chords] of Object.entries(keys())) {
    if (section === "mod:sh-files") continue;
    for (const [chord, action] of Object.entries(chords)) assert.doesNotMatch(String(action), /^sh-files\./, `${section} ${chord}`);
  }
});

test("AC-D1-KEYS-3 mod:sh-files binds only cmd-s (save); no arrow, enter, escape, cmd-z or cmd-backspace chord is bound", () => {
  const section = keys()["mod:sh-files"];
  assert.deepEqual(section, { "cmd-s": "sh-files.save" });
});

test("AC-D1-KEYS-3 cmd-backspace is bound in no section, so it still clears the terminal line", () => {
  for (const [section, chords] of Object.entries(keys())) {
    for (const chord of Object.keys(chords)) assert.notEqual(chord, "cmd-backspace", section);
  }
});
