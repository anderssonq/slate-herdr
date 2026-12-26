// AC-B3-RAIL-1 and AC-B3-RAIL-4: the pure rail order model (Wave B3, feedback 2).
// Contract chosen here (the spec names the functions, not the file): lib/rail-order.js, copied byte for byte into mods/sh-rail.
//   RAIL_ORDER_KEY = "slate-herdr.rail-order"     DEFAULT_ORDER = ["files", "search", "changes", "git", "vault", "subagents", "browser"]
//   readRailOrder(stored, present = DEFAULT_ORDER) -> ids     known ids in stored order, then the missing ids in default order;
//                                                             unknown and repeated ids dropped; not an array = default;
//                                                             ids not in `present` (a solo run without that module) skipped.
//   moveRail(order, from, to) -> new array                    Herdsidian moveTab rule: remove `from`, insert at the index `to` had.
// The press-and-move events are in live-cx-rail-b3.test.js and critical-rail-b3.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const DEFAULT = ["files", "search", "changes", "git", "vault"];
const SEVEN = [...DEFAULT, "subagents", "browser"];

test("AC-B3-RAIL-4 the key is slate-herdr.rail-order and the default order is Files, Search, Changes, Git, Vault, Subagents, Browser", async () => {
  const m = await load("lib/rail-order.js");
  assert.equal(m.RAIL_ORDER_KEY, "slate-herdr.rail-order");
  assert.deepEqual(m.DEFAULT_ORDER, SEVEN);
});

test("AC-B3-RAIL-4 nothing stored gives the default order", async () => {
  const { readRailOrder } = await load("lib/rail-order.js");
  for (const stored of [undefined, null]) assert.deepEqual(readRailOrder(stored), SEVEN);
});

test("AC-B3-RAIL-4 a stored full order is used as it is", async () => {
  const { readRailOrder } = await load("lib/rail-order.js");
  assert.deepEqual(readRailOrder(["vault", "git", "changes", "search", "files", "subagents", "browser"]), ["vault", "git", "changes", "search", "files", "subagents", "browser"]);
  assert.deepEqual(readRailOrder(["git", "files", "vault", "changes", "search", "subagents", "browser"]), ["git", "files", "vault", "changes", "search", "subagents", "browser"]);
});

test("AC-B3-RAIL-4 a value that is not an array is read as the default order", async () => {
  const { readRailOrder } = await load("lib/rail-order.js");
  for (const stored of ["vault,git", 3, true, {}, { 0: "git" }, () => ["git"]]) assert.deepEqual(readRailOrder(stored), SEVEN, String(stored));
});

test("AC-B3-RAIL-4 unknown ids are dropped, known ids keep their stored order", async () => {
  const { readRailOrder } = await load("lib/rail-order.js");
  assert.deepEqual(readRailOrder(["vault", "nope", "git", "toggle", 7, null, "files"]), ["vault", "git", "files", "search", "changes", "subagents", "browser"]);
});

test("AC-B3-RAIL-4 repeated ids count once (the first place stays)", async () => {
  const { readRailOrder } = await load("lib/rail-order.js");
  assert.deepEqual(readRailOrder(["git", "git", "files", "git", "files"]), ["git", "files", "search", "changes", "vault", "subagents", "browser"]);
});

test("AC-B3-RAIL-4 missing ids come after, in the default order", async () => {
  const { readRailOrder } = await load("lib/rail-order.js");
  assert.deepEqual(readRailOrder(["vault"]), ["vault", "files", "search", "changes", "git", "subagents", "browser"]);
  assert.deepEqual(readRailOrder(["git", "files"]), ["git", "files", "search", "changes", "vault", "subagents", "browser"]);
  assert.deepEqual(readRailOrder([]), SEVEN);
});

test("AC-B3-RAIL-4 a repaired order always holds each of the seven ids exactly once", async () => {
  const { readRailOrder } = await load("lib/rail-order.js");
  for (const stored of [["x"], ["vault", "vault"], ["git", "nope", "git", "files"], [null, undefined, 4], ["FILES", "Git"]]) {
    assert.deepEqual([...readRailOrder(stored)].sort(), [...SEVEN].sort(), JSON.stringify(stored));
  }
});

test("AC-B3-RAIL-4 modules not in the layout are skipped (solo runs)", async () => {
  const { readRailOrder } = await load("lib/rail-order.js");
  assert.deepEqual(readRailOrder(["vault", "git", "files"], ["files", "git", "vault"]), ["vault", "git", "files"]);
  assert.deepEqual(readRailOrder(null, ["changes", "files"]), ["files", "changes"]);
  assert.deepEqual(readRailOrder(["search", "files"], ["files"]), ["files"]);
});

test("AC-B3-RAIL-4 readRailOrder does not change what it reads", async () => {
  const { readRailOrder } = await load("lib/rail-order.js");
  const stored = Object.freeze(["vault", "nope", "vault"]);
  assert.doesNotThrow(() => readRailOrder(stored));
  assert.deepEqual([...stored], ["vault", "nope", "vault"]);
});

test("AC-B3-RAIL-1 moveRail: the pressed button takes the place of the target (remove, insert at the target's index)", async () => {
  const { moveRail } = await load("lib/rail-order.js");
  assert.deepEqual(moveRail(DEFAULT, "vault", "files"), ["vault", "files", "search", "changes", "git"]);
  assert.deepEqual(moveRail(DEFAULT, "files", "git"), ["search", "changes", "git", "files", "vault"]);
  assert.deepEqual(moveRail(DEFAULT, "files", "vault"), ["search", "changes", "git", "vault", "files"]);
  assert.deepEqual(moveRail(DEFAULT, "git", "search"), ["files", "git", "search", "changes", "vault"]);
  assert.deepEqual(moveRail(DEFAULT, "search", "changes"), ["files", "changes", "search", "git", "vault"]);
});

test("AC-B3-RAIL-1 moveRail: same id, an unknown id or the sidebar toggle give the same order", async () => {
  const { moveRail } = await load("lib/rail-order.js");
  for (const [from, to] of [["git", "git"], ["nope", "git"], ["git", "nope"], ["toggle", "git"], ["git", "toggle"], [undefined, "git"], ["git", undefined]]) {
    assert.deepEqual(moveRail(DEFAULT, from, to), DEFAULT, `${from} -> ${to}`);
  }
});

test("AC-B3-RAIL-1 moveRail returns a new array and never changes its input", async () => {
  const { moveRail } = await load("lib/rail-order.js");
  const order = Object.freeze([...DEFAULT]);
  const out = moveRail(order, "vault", "files");
  assert.notEqual(out, order);
  assert.deepEqual([...order], DEFAULT);
  const same = moveRail(order, "git", "git");
  assert.notEqual(same, order);
});

test("AC-B3-RAIL-1 moveRail keeps the five ids, one each, for every pair", async () => {
  const { moveRail } = await load("lib/rail-order.js");
  for (const from of DEFAULT) for (const to of DEFAULT) assert.deepEqual([...moveRail(DEFAULT, from, to)].sort(), [...DEFAULT].sort(), `${from} -> ${to}`);
});

test("AC-B3-RAIL-1 two moves in a row apply to the order the first one made", async () => {
  const { moveRail } = await load("lib/rail-order.js");
  // Rule: the target's index is read BEFORE the removal; `from` is removed; `from` is inserted at that index.
  // Step 1: [files,search,changes,git,vault], vault -> files: index of files = 0; remove vault; insert at 0 = [vault,files,search,changes,git].
  // Step 2: on that order, git -> files: index of files = 1; remove git = [vault,files,search,changes]; insert at 1 = [vault,git,files,search,changes].
  assert.deepEqual(moveRail(moveRail(DEFAULT, "vault", "files"), "git", "files"), ["vault", "git", "files", "search", "changes"]);
});

test("AC-B3-RAIL-1 RAIL_GEOMETRY { width, top, button, pitch } is exported for the drag target (R49): the 40 px rail, 32 px buttons (R123), a gap between them", async () => {
  const { RAIL_GEOMETRY: g } = await load("lib/rail-order.js");
  assert.equal(g.width, 40);
  assert.equal(g.button, 32);
  assert.ok(Number.isFinite(g.top) && g.top >= 0);
  assert.ok(g.pitch > g.button && g.pitch <= g.button + 12, "the pitch is the button plus its gap");
});

test("AC-B3-RAIL-1 railTarget(local, count): the slot index under local_position (the gap under a button belongs to it); outside = -1", async () => {
  const { RAIL_GEOMETRY: g, railTarget } = await load("lib/rail-order.js");
  const mid = (i) => g.top + i * g.pitch + g.button / 2;
  for (let i = 0; i < 5; i++) assert.equal(railTarget({ x: g.width / 2, y: mid(i) }, 5), i, `center of ${i}`);
  assert.equal(railTarget({ x: g.width / 2, y: g.top + 2 * g.pitch + g.button + (g.pitch - g.button) / 2 }, 5), 2, "gap under button 2");
  assert.equal(railTarget({ x: g.width / 2, y: -56 }, 5), -1, "above the window");
  assert.equal(railTarget({ x: g.width / 2, y: mid(5) }, 5), -1, "past the last module (the toggle)");
  assert.equal(railTarget({ x: -100, y: mid(1) }, 5), -1, "left of the rail (over the side panel)");
  assert.equal(railTarget({ x: g.width + 60, y: mid(1) }, 5), -1, "right of the rail");
  assert.equal(railTarget(undefined, 5), -1);
});

test("AC-B3-RAIL-4 lib/rail-order.js is pure: no herdr or gpui import, no layout.set", async () => {
  const { readFileSync } = await import("node:fs");
  let src;
  try { src = readFileSync(new URL("lib/rail-order.js", root), "utf8"); } catch (e) { throw new Error(`cannot load lib/rail-order.js: ${e.message}`); }
  assert.doesNotMatch(src, /from\s+"(herdr|gpui-kit|gpui-base)"/);
  assert.doesNotMatch(src, /layout\.set|layouts\/\.state/);
});
