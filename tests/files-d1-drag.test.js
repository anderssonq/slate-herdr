// AC-D1-MOVE-1 (target model, pure): a drag of a row takes the whole selection if the row is in it, else that row alone; a folder row, a file
// row (= its folder) or the empty area (= the root) is the target; a press that moves less than 4 px stays a click; a release outside the tree
// or where the items already are moves nothing. Contract (plan "D1.2 Contracts", mods/sh-files/files-drag-model.js, pure):
//   DRAG_PX = 4
//   press({ path, at, sel, drawn }) -> { items, at, moving: false, target: null }     at = { x, y } in window pixels
//   moved(drag, at)    -> the drag with moving: true once the pointer is 4 px or more from the press (per axis); under 4 px moving stays false
//   targetOf(row)      -> the row path for a folder, the parent path for a file ("" = the root)
//   aimed(drag, target)-> the drag with that target ("" = root, null = outside)
//   canLand(items, dir)-> false when dir is an item or below one, or when every item already is in dir
//   released(drag)     -> { drop: { items, dir } | null, wasDrag }; drop only when moving, aimed and canLand
// The Esc key of a drag is treeKey ({ type: "cancel-drag" }), in critical-files-d1-keys.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const drag = async () => load("mods/sh-files/files-drag-model.js");
const need = (m, name) => { assert.equal(typeof m[name], "function", `files-drag-model.js exports ${name}`); return m[name]; };

const ROOT = "/work/proj";
const DRAWN = ["src", "src/a.js", "b.js", "c.js"];
const make = (paths) => ({ root: ROOT, paths, anchor: null, cursor: null });
const AT = { x: 100, y: 200 };
const start = (m, path = "b.js", paths = []) => need(m, "press")({ path, at: AT, sel: make(paths), drawn: DRAWN });

test("AC-D1-MOVE-1 DRAG_PX is 4", async () => {
  assert.equal((await drag()).DRAG_PX, 4);
});

test("AC-D1-MOVE-1 press on a row of the selection takes the whole selection, in drawn order", async () => {
  const m = await drag();
  const out = start(m, "c.js", ["c.js", "src/a.js", "b.js"]);
  assert.deepEqual(out.items, ["src/a.js", "b.js", "c.js"]);
  assert.deepEqual(out.at, AT);
  assert.equal(out.moving, false);
  assert.equal(out.target, null);
});

test("AC-D1-MOVE-1 press on a row outside the selection takes that row alone", async () => {
  const m = await drag();
  assert.deepEqual(start(m, "b.js", ["c.js", "src/a.js"]).items, ["b.js"]);
  assert.deepEqual(start(m, "b.js", []).items, ["b.js"]);
});

test("AC-D1-MOVE-1 press on the only selected row takes that row", async () => {
  const m = await drag();
  assert.deepEqual(start(m, "c.js", ["c.js"]).items, ["c.js"]);
});

test("AC-D1-MOVE-1 a press that moves less than 4 px stays a click: moving is false", async () => {
  const m = await drag();
  const d = start(m);
  const snapshot = JSON.stringify(d);
  for (const [dx, dy] of [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]]) {
    assert.equal(need(m, "moved")(d, { x: AT.x + dx, y: AT.y + dy }).moving, false, `${dx},${dy}`);
  }
  assert.equal(JSON.stringify(d), snapshot, "moved does not change the drag it gets");
});

test("AC-D1-MOVE-1 a press that moves 4 px or more is a drag: moving is true, in every direction", async () => {
  const m = await drag();
  const d = start(m);
  for (const [dx, dy] of [[4, 0], [-4, 0], [0, 4], [0, -4], [30, 0], [0, -80]]) {
    const out = need(m, "moved")(d, { x: AT.x + dx, y: AT.y + dy });
    assert.equal(out.moving, true, `${dx},${dy}`);
    assert.deepEqual(out.items, ["b.js"]);
  }
});

test("AC-D1-MOVE-1 targetOf: a folder row is the target itself, a file row is its folder, a file in the root is the root", async () => {
  const targetOf = need(await drag(), "targetOf");
  assert.equal(targetOf({ path: "src", dir: true }), "src");
  assert.equal(targetOf({ path: "src/lib", dir: true }), "src/lib");
  assert.equal(targetOf({ path: "src/a.js", dir: false }), "src");
  assert.equal(targetOf({ path: "src/lib/deep.js", dir: false }), "src/lib");
  assert.equal(targetOf({ path: "b.js", dir: false }), "");
});

test("AC-D1-MOVE-1 aimed sets the target; the root is the empty string and outside is null", async () => {
  const m = await drag();
  const d = start(m);
  assert.equal(need(m, "aimed")(d, "src").target, "src");
  assert.equal(need(m, "aimed")(d, "").target, "");
  assert.equal(need(m, "aimed")(need(m, "aimed")(d, "src"), null).target, null);
  assert.deepEqual(need(m, "aimed")(d, "src").items, ["b.js"]);
});

test("AC-D1-MOVE-1 canLand: not into an item itself or below it", async () => {
  const canLand = need(await drag(), "canLand");
  assert.equal(canLand(["src"], "src"), false);
  assert.equal(canLand(["src"], "src/lib"), false);
  assert.equal(canLand(["src"], "src/lib/deep"), false);
  assert.equal(canLand(["a", "src"], "src/lib"), false);
  assert.equal(canLand(["a/b"], "a/b/c"), false);
});

test("AC-D1-MOVE-1 canLand: a folder whose name only starts like an item is not below it", async () => {
  const canLand = need(await drag(), "canLand");
  assert.equal(canLand(["src"], "src-old"), true);
  assert.equal(canLand(["a/b"], "a/bc"), true);
  assert.equal(canLand(["src-old"], "src"), true);
});

test("AC-D1-MOVE-1 canLand: false when every item already is in that folder, true when one is not", async () => {
  const canLand = need(await drag(), "canLand");
  assert.equal(canLand(["src/a.js"], "src"), false);
  assert.equal(canLand(["src/a.js", "src/b.js"], "src"), false);
  assert.equal(canLand(["src/a.js", "b.js"], "src"), true);
  assert.equal(canLand(["b.js"], ""), false);
  assert.equal(canLand(["b.js", "c.js"], ""), false);
  assert.equal(canLand(["src/a.js"], ""), true);
  assert.equal(canLand(["b.js"], "src"), true);
});

test("AC-D1-MOVE-1 canLand: an item already in the folder does not make a folder deeper in it a target of itself", async () => {
  const canLand = need(await drag(), "canLand");
  assert.equal(canLand(["src/lib"], "src"), false, "the folder already is in src");
  assert.equal(canLand(["src/lib"], ""), true);
});

const ready = (m, { items = ["b.js"], moving = true, target = "src" } = {}) => ({ ...start(m), items, moving, target });

test("AC-D1-MOVE-1 released: a drag that moved over a folder drops the items there", async () => {
  const released = need(await drag(), "released");
  const m = await drag();
  assert.deepEqual(released(ready(m)), { drop: { items: ["b.js"], dir: "src" }, wasDrag: true });
  assert.deepEqual(released(ready(m, { items: ["b.js", "c.js"], target: "src" })).drop, { items: ["b.js", "c.js"], dir: "src" });
});

test("AC-D1-MOVE-1 released: the empty area (the root) is a real target", async () => {
  const m = await drag();
  assert.deepEqual(need(m, "released")(ready(m, { items: ["src/a.js"], target: "" })).drop, { items: ["src/a.js"], dir: "" });
});

test("AC-D1-MOVE-1 released: a press that never moved drops nothing and was not a drag (the click goes on)", async () => {
  const m = await drag();
  assert.deepEqual(need(m, "released")(ready(m, { moving: false })), { drop: null, wasDrag: false });
});

test("AC-D1-MOVE-1 released: outside the tree (no target) moves nothing", async () => {
  const m = await drag();
  assert.equal(need(m, "released")(ready(m, { target: null })).drop, null);
});

test("AC-D1-MOVE-1 released where the items already are, into an item or below it moves nothing", async () => {
  const m = await drag();
  const released = need(m, "released");
  assert.equal(released(ready(m, { items: ["src/a.js"], target: "src" })).drop, null);
  assert.equal(released(ready(m, { items: ["b.js"], target: "" })).drop, null);
  assert.equal(released(ready(m, { items: ["src"], target: "src" })).drop, null);
  assert.equal(released(ready(m, { items: ["src"], target: "src/lib" })).drop, null);
});

test("AC-D1-MOVE-1 released: a release that is a drag but drops nothing is still a drag, so its click is dropped", async () => {
  const m = await drag();
  assert.equal(need(m, "released")(ready(m, { target: null })).wasDrag, true);
});

test("AC-D1-MOVE-1 released does not throw on no drag", async () => {
  const released = need(await drag(), "released");
  for (const nothing of [null, undefined]) assert.equal(released(nothing).drop, null);
});
