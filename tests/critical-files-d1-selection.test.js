// AC-D1-SEL-4 and AC-D1-SEL-5 [critical: data]: Copy, Delete and a drag act only on rows that are drawn at that moment, and on the outermost
// items only. Contract fixed here for the code author (plan "D1.2 Contracts"; pure, no host call):
//   mods/sh-files/files-selection-model.js
//     sel = { root, paths, anchor, cursor }; drawn = the paths of the rows drawn now, in order.
//     prune(sel, drawn)   drops every path that is not drawn, and the anchor and the cursor when they are not drawn; the SAME object when nothing went.
//     ordered(sel, drawn) the selected paths in drawn order (only the drawn ones act: SEL-4).
//     outermost(paths)    the paths without those below another path of the list; `src-old` is not below `src`; the order of the list stays.
//     forRoot(sel, root)  the same selection for the same root, an empty one for another root (space or folder change).
//   mods/sh-files/files-drag-model.js  press({ path, at, sel, drawn }) -> { items, at, moving: false, target: null }:
//     items = the selected paths in drawn order when `path` is selected, else [path].
//   mods/sh-files/files-model.js treeRows(...) gives the drawn rows; the drawn paths are rows.map((r) => r.path).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { d1Host, cleanup as cleanupHost } from "./support/d1-host.js";
import { d1boot, pointerEvent } from "./support/d1-kit.js";
import { cleanup as cleanupFiles } from "./support/files-b2-harness.js";

after(() => { cleanupHost(); cleanupFiles(); });

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const sel = async () => load("mods/sh-files/files-selection-model.js");
const need = (m, name) => { assert.equal(typeof m[name], "function", `exports ${name}`); return m[name]; };

const ROOT = "/work/proj";
const make = (paths, anchor = null, cursor = null, at = ROOT) => ({ root: at, paths, anchor, cursor });

// The rows really drawn for a listing: the same function the tree uses.
async function drawnOf(entries, folders) {
  const { treeRows } = await load("mods/sh-files/files-model.js");
  return treeRows({ root: ROOT, entries: new Map(Object.entries(entries)), folders: new Set(folders), selected: null, marks: {} }).map((r) => r.path);
}
const LISTING = {
  "": [{ name: "src", dir: true }, { name: "src-old", dir: true }, { name: "a.js", dir: false }],
  src: [{ name: "lib", dir: true }, { name: "m.js", dir: false }],
  "src/lib": [{ name: "deep.js", dir: false }],
  "src-old": [{ name: "y.js", dir: false }],
};

// ---- AC-D1-SEL-4: only drawn rows act ----
test("AC-D1-SEL-4 prune drops a path that is not drawn and keeps the drawn ones in their order", async () => {
  const prune = need(await sel(), "prune");
  const out = prune(make(["a.js", "ghost.js", "src"], "a.js", "src"), ["src", "src/m.js", "a.js"]);
  assert.deepEqual(out.paths, ["a.js", "src"]);
  assert.equal(out.anchor, "a.js");
  assert.equal(out.cursor, "src");
  assert.equal(out.root, ROOT);
});

test("AC-D1-SEL-4 prune drops the anchor and the cursor when their rows are not drawn", async () => {
  const prune = need(await sel(), "prune");
  const out = prune(make(["a.js"], "gone-anchor", "gone-cursor"), ["a.js", "b.js"]);
  assert.deepEqual(out.paths, ["a.js"]);
  assert.equal(out.anchor, null);
  assert.equal(out.cursor, null);
  const anchorOnly = prune(make(["a.js"], "gone", "a.js"), ["a.js"]);
  assert.equal(anchorOnly.anchor, null);
  assert.equal(anchorOnly.cursor, "a.js");
});

test("AC-D1-SEL-4 prune gives the SAME object when every path, the anchor and the cursor are drawn", async () => {
  const prune = need(await sel(), "prune");
  const s = make(["a.js", "src"], "a.js", "src");
  assert.equal(prune(s, ["src", "a.js", "b.js"]), s);
  const empty = make([]);
  assert.equal(prune(empty, []), empty);
});

test("AC-D1-SEL-4 prune with nothing drawn empties the selection", async () => {
  const prune = need(await sel(), "prune");
  const out = prune(make(["a.js", "src"], "a.js", "src"), []);
  assert.deepEqual(out.paths, []);
  assert.equal(out.anchor, null);
  assert.equal(out.cursor, null);
});

test("AC-D1-SEL-4 prune does not change its input", async () => {
  const prune = need(await sel(), "prune");
  const s = make(["a.js", "ghost.js"], "ghost.js", "a.js");
  const snapshot = JSON.stringify(s);
  prune(s, ["a.js"]);
  assert.equal(JSON.stringify(s), snapshot);
});

test("AC-D1-SEL-4 a folder that closes takes its rows out of the selection; the folder row and the rows outside stay", async () => {
  const prune = need(await sel(), "prune");
  const open = await drawnOf(LISTING, ["src", "src/lib"]);
  const s = make(["src", "src/m.js", "src/lib/deep.js", "a.js"], "src/m.js", "src/lib/deep.js");
  assert.equal(prune(s, open), s, "all of them are drawn while the folders are open");
  const closed = await drawnOf(LISTING, []);
  const out = prune(s, closed);
  assert.deepEqual(out.paths, ["src", "a.js"]);
  assert.equal(out.anchor, null);
  assert.equal(out.cursor, null);
});

test("AC-D1-SEL-4 closing only the inner folder keeps the rows of the outer one", async () => {
  const prune = need(await sel(), "prune");
  const drawn = await drawnOf(LISTING, ["src"]);
  const out = prune(make(["src/m.js", "src/lib", "src/lib/deep.js"], "src/m.js", "src/lib/deep.js"), drawn);
  assert.deepEqual(out.paths, ["src/m.js", "src/lib"]);
  assert.equal(out.anchor, "src/m.js");
  assert.equal(out.cursor, null);
});

test("AC-D1-SEL-4 Collapse all, a refresh that removed an item, a move and a Trash each take the row out of the selection", async () => {
  const prune = need(await sel(), "prune");
  const s = make(["src/m.js", "a.js", "src-old"], "a.js", "a.js");
  // Collapse all: only the root rows are drawn.
  assert.deepEqual(prune(s, await drawnOf(LISTING, [])).paths, ["a.js", "src-old"]);
  // A refresh, a move or a Trash: the listing no longer has a.js.
  const without = { ...LISTING, "": LISTING[""].filter((e) => e.name !== "a.js") };
  const out = prune(s, await drawnOf(without, ["src"]));
  assert.deepEqual(out.paths, ["src/m.js", "src-old"]);
  assert.equal(out.anchor, null);
  assert.equal(out.cursor, null);
});

test("AC-D1-SEL-4 ordered gives the selected paths in drawn order, whatever the order they were picked in", async () => {
  const ordered = need(await sel(), "ordered");
  assert.deepEqual(ordered(make(["c.js", "a.js", "src/m.js"]), ["a.js", "src", "src/m.js", "b.js", "c.js"]), ["a.js", "src/m.js", "c.js"]);
});

test("AC-D1-SEL-4 ordered leaves out a selected path that is not drawn (it does not act)", async () => {
  const ordered = need(await sel(), "ordered");
  assert.deepEqual(ordered(make(["ghost.js", "a.js"]), ["a.js", "b.js"]), ["a.js"]);
  assert.deepEqual(ordered(make(["ghost.js"]), ["a.js"]), []);
  assert.deepEqual(ordered(make([]), ["a.js"]), []);
});

test("AC-D1-SEL-4 a drag of a selected row takes only the selected rows that are drawn, in drawn order", async () => {
  const { press } = await load("mods/sh-files/files-drag-model.js");
  assert.equal(typeof press, "function", "files-drag-model.js exports press");
  const drag = press({ path: "c.js", at: { x: 5, y: 5 }, sel: make(["c.js", "ghost.js", "a.js"], "a.js", "c.js"), drawn: ["a.js", "b.js", "c.js"] });
  assert.deepEqual(drag.items, ["a.js", "c.js"]);
});

test("AC-D1-SEL-4 a change of space or folder empties the selection; the same root keeps it", async () => {
  const m = await sel();
  const forRoot = need(m, "forRoot");
  const s = make(["a.js", "src"], "a.js", "src");
  assert.equal(forRoot(s, ROOT), s);
  for (const other of ["/work/other", `${ROOT}/src`, "/work"]) {
    const out = forRoot(s, other);
    assert.deepEqual(out.paths, [], other);
    assert.equal(out.root, other);
    assert.equal(out.anchor, null);
    assert.equal(out.cursor, null);
  }
});

// ---- AC-D1-SEL-5: a folder and an item inside it act as the folder only ----
test("AC-D1-SEL-5 outermost drops an item inside a selected folder", async () => {
  const outermost = need(await sel(), "outermost");
  assert.deepEqual(outermost(["src", "src/m.js"]), ["src"]);
  assert.deepEqual(outermost(["src/m.js", "src"]), ["src"], "the order in the list does not matter");
});

test("AC-D1-SEL-5 outermost drops items at any depth below a selected folder", async () => {
  const outermost = need(await sel(), "outermost");
  assert.deepEqual(outermost(["src/lib/deep.js", "src", "src/lib"]), ["src"]);
  assert.deepEqual(outermost(["src", "src/lib/deep.js"]), ["src"], "an item two levels down, its folder not in between");
  assert.deepEqual(outermost(["a/b/c", "a/b"]), ["a/b"]);
});

test("AC-D1-SEL-5 outermost: a name that only shares a prefix is not inside (src and src-old)", async () => {
  const outermost = need(await sel(), "outermost");
  assert.deepEqual(outermost(["src", "src-old"]), ["src", "src-old"]);
  assert.deepEqual(outermost(["src-old", "src"]), ["src-old", "src"]);
  assert.deepEqual(outermost(["src", "src-old/y.js", "src2", "srcx/z.js"]), ["src", "src-old/y.js", "src2", "srcx/z.js"]);
});

test("AC-D1-SEL-5 outermost: the prefix rule holds below a folder too (x/src and x/src-old/y.js)", async () => {
  const outermost = need(await sel(), "outermost");
  assert.deepEqual(outermost(["x/src", "x/src-old/y.js"]), ["x/src", "x/src-old/y.js"]);
  assert.deepEqual(outermost(["x/src", "x/src/y.js", "x/src-old"]), ["x/src", "x/src-old"]);
});

test("AC-D1-SEL-5 outermost keeps unrelated items and the order of the list", async () => {
  const outermost = need(await sel(), "outermost");
  assert.deepEqual(outermost(["c.js", "src", "a.js", "src/m.js", "b/z.js"]), ["c.js", "src", "a.js", "b/z.js"]);
  assert.deepEqual(outermost(["a.js"]), ["a.js"]);
  assert.deepEqual(outermost([]), []);
});

test("AC-D1-SEL-5 outermost does not change its input", async () => {
  const outermost = need(await sel(), "outermost");
  const list = ["src", "src/m.js"];
  outermost(list);
  assert.deepEqual(list, ["src", "src/m.js"]);
});

test("AC-D1-SEL-5 a folder and an item inside it are one item for the actions: outermost of the ordered selection", async () => {
  const m = await sel();
  const drawn = await drawnOf(LISTING, ["src", "src/lib", "src-old"]);
  const s = make(["src/lib/deep.js", "src-old/y.js", "src", "src-old", "src/m.js"]);
  const items = need(m, "outermost")(need(m, "ordered")(s, drawn));
  assert.deepEqual(items, ["src", "src-old"]);
});

// ---- live: the module acts on the outermost drawn items (R106: a drag, Copy and Delete use outermost(ordered(sel, drawn))) ----
const CMD = pointerEvent(0, 0, { platform: true });
async function world(files, dirs = []) {
  const h = await d1boot({ files, dirs, real: true });
  const host = d1Host({ root: h.temp });
  const { k } = h;
  k.state.exec = async (cmd, args, opts) => {
    k.counts.pending++;
    try { return await host.exec(cmd, args, opts); } finally { k.counts.pending--; }
  };
  k.state.readTextFile = (path) => host.readTextFile(path);
  k.state.writeTextFile = async (path, text, expected) => host.writeTextFile(path, text, expected);
  const v = h.d1;
  await v.redraw();
  return { h, v, host };
}
const isMove = (cmd, args) => cmd === "/bin/mv" || (cmd === "sh" && /\bmv\b/.test(String(args?.[1] ?? "")));
const moves = (host) => host.calls.filter(([cmd, args]) => isMove(cmd, args));
const click = async (v, path, event = pointerEvent()) => { v.click(v.require(`file-${path}`), event); await v.settle(); await v.redraw(); };
async function menuCopy(h, v, path) {
  h.rightClick(v.require(`file-${path}`));
  const pop = await h.popup();
  v.pressNode(pop.require("menu-copy"), { click_count: 1 });
  await v.settle();
  await v.redraw();
}
const said = (h, v) => [...v.texts(), ...h.state.toasts.flatMap((t) => [t.title, t.body, t.message].filter((x) => typeof x === "string"))].flatMap((x) => String(x).split("\n"));

test("AC-D1-SEL-5 live: a drag of a folder and an item inside it moves the folder once; the item is not moved out of it and is not counted", async () => {
  const { h, v, host } = await world({ "src/m.js": "m\n", "dst/keep.txt": "k\n" });
  await click(v, "src");
  await click(v, "src/m.js", CMD);
  assert.ok(v.shows("Tree · 2 selected"), "the folder and its item are both selected");
  await v.dragRow("file-src", { over: "file-dst" });
  await v.settle();
  await v.redraw();
  assert.equal(moves(host).length, 1, "one move");
  assert.ok(existsSync(h.abs("dst/src/m.js")), "the item went with its folder");
  assert.equal(existsSync(h.abs("src")), false);
  assert.equal(existsSync(h.abs("dst/m.js")), false, "the item was not moved out of the folder");
  const lines = said(h, v);
  assert.ok(!lines.some((l) => /2 items|of 2\b|failed|^m\.js: /i.test(l)), `no second item in the report: ${JSON.stringify(lines)}`);
});

test("AC-D1-SEL-5 live: Copy of a folder and an item inside it puts the folder path on the clipboard once", async () => {
  const { h, v, host } = await world({ "src/m.js": "m\n", "a.js": "a\n" });
  await click(v, "src");
  await click(v, "src/m.js", CMD);
  assert.ok(v.shows("Tree · 2 selected"), "the folder and its item are both selected");
  await menuCopy(h, v, "src/m.js");
  assert.deepEqual(host.clipboard.files, [h.abs("src")]);
});

test("AC-D1-SEL-4 live: a row hidden when its folder closes is not copied", async () => {
  const { h, v, host } = await world({ "a.js": "a\n", "b.js": "b\n", "d/x.txt": "x\n" });
  await click(v, "d");
  await click(v, "a.js", CMD);
  await click(v, "d", CMD);
  await click(v, "b.js", CMD);
  await click(v, "d/x.txt", CMD);
  await v.press("files-collapse");
  await v.redraw();
  assert.equal(v.node("file-d/x.txt"), null, "x.txt is hidden");
  await menuCopy(h, v, "a.js");
  assert.deepEqual(host.clipboard.files, [h.abs("a.js"), h.abs("b.js")]);
});

test("AC-D1-SEL-4 live: a row hidden when its folder closes is not moved by a drag", async () => {
  const { h, v, host } = await world({ "a.js": "a\n", "b.js": "b\n", "d/x.txt": "x\n", "dst/keep.txt": "k\n" });
  await click(v, "d");
  await click(v, "a.js", CMD);
  await click(v, "d", CMD);
  await click(v, "b.js", CMD);
  await click(v, "d/x.txt", CMD);
  await v.press("files-collapse");
  await v.redraw();
  await v.dragRow("file-a.js", { over: "file-dst" });
  await v.settle();
  await v.redraw();
  assert.ok(existsSync(h.abs("dst/a.js")) && existsSync(h.abs("dst/b.js")), "the two drawn rows moved");
  assert.ok(existsSync(h.abs("d/x.txt")), "the hidden row stayed");
  assert.equal(existsSync(h.abs("dst/x.txt")), false);
  assert.equal(moves(host).length, 2);
});
