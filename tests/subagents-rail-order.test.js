// AC-SUB-20 (pure parts), plan F1 and ADR-0022: the rail order with Subagents (Browser came after it), and storedOrder(stored, present) in lib/rail-order.js.
//   storedOrder(stored, present) -> new array   the valid ids of `stored` (known, once each, in stored order), then the ids of `present`
//                                               that are not stored, in default order. Unknown and repeated ids are dropped.
// readRailOrder keeps its code: a stored order of five shows Subagents after them, and then Browser. The locked critical-rail-b3 test depends on a layout of five
// modules storing exactly five ids; the six-module cases are here and in live-cx-subagents-rail.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const FIVE = ["files", "search", "changes", "git", "vault"];
const SIX = [...FIVE, "subagents"];
const SEVEN = [...SIX, "browser"];
const order = () => load("lib/rail-order.js");
const storedOrder = async () => {
  const m = await order();
  if (typeof m.storedOrder !== "function") throw new Error("lib/rail-order.js does not export storedOrder");
  return m.storedOrder;
};

test("AC-SUB-20 the default order has Subagents after the first five, and Browser last", async () => {
  assert.deepEqual((await order()).DEFAULT_ORDER, SEVEN);
});

test("AC-SUB-20 a stored order of five keeps its order and gets Subagents and Browser after it", async () => {
  const { readRailOrder } = await order();
  assert.deepEqual(readRailOrder(["vault", "git", "changes", "search", "files"]), ["vault", "git", "changes", "search", "files", "subagents", "browser"]);
  assert.deepEqual(readRailOrder(["git", "files", "vault", "changes", "search"]), ["git", "files", "vault", "changes", "search", "subagents", "browser"]);
});

test("AC-SUB-20 a stored order of six keeps its order and gets Browser last", async () => {
  const { readRailOrder } = await order();
  assert.deepEqual(readRailOrder(["subagents", "vault", "git", "changes", "search", "files"]), ["subagents", "vault", "git", "changes", "search", "files", "browser"]);
});

test("AC-SUB-20 a layout without the sixth module (a solo home, an old layout) reads five ids", async () => {
  const { readRailOrder } = await order();
  assert.deepEqual(readRailOrder(["vault", "git", "changes", "search", "files", "subagents"], FIVE), ["vault", "git", "changes", "search", "files"]);
  assert.deepEqual(readRailOrder(null, FIVE), FIVE);
});

test("ADR-0022 storedOrder: nothing stored gives the ids of the layout in default order", async () => {
  const f = await storedOrder();
  for (const stored of [undefined, null, [], "vault", 3, {}, { 0: "git" }, () => ["git"]]) {
    assert.deepEqual(f(stored, FIVE), FIVE, String(stored));
    assert.deepEqual(f(stored, SIX), SIX, String(stored));
  }
});

test("ADR-0022 storedOrder: a stored order of five in a layout of five stays five (the locked rail test depends on it)", async () => {
  const f = await storedOrder();
  assert.deepEqual(f(["vault", "git", "changes", "search", "files"], FIVE), ["vault", "git", "changes", "search", "files"]);
  assert.deepEqual(f(["git", "files", "vault", "changes", "search"], FIVE), ["git", "files", "vault", "changes", "search"]);
});

test("ADR-0022 storedOrder: a stored order of five in a layout of six gets Subagents last", async () => {
  const f = await storedOrder();
  assert.deepEqual(f(["vault", "git", "changes", "search", "files"], SIX), ["vault", "git", "changes", "search", "files", "subagents"]);
});

test("ADR-0022 storedOrder: ids of the layout that are not stored come after the stored ones, in default order", async () => {
  const f = await storedOrder();
  assert.deepEqual(f(["git", "files"], FIVE), ["git", "files", "search", "changes", "vault"]);
  assert.deepEqual(f(["vault"], SIX), ["vault", "files", "search", "changes", "git", "subagents"]);
  assert.deepEqual(f([], ["vault", "files"]), ["files", "vault"]);
});

test("ADR-0022 storedOrder: unknown and repeated ids are dropped, known ids keep their first place", async () => {
  const f = await storedOrder();
  assert.deepEqual(f(["nope", "git", "git", 7, null, "toggle", "files", "git"], FIVE), ["git", "files", "search", "changes", "vault"]);
  assert.deepEqual(f(["FILES", "Git", ""], FIVE), FIVE);
});

test("ADR-0022 storedOrder: a stored id of a module that is not in the layout keeps its place (R52)", async () => {
  const f = await storedOrder();
  assert.deepEqual(f(["vault", "git", "subagents"], FIVE), ["vault", "git", "subagents", "files", "search", "changes"]);
});

test("ADR-0022 storedOrder: a module that is neither stored nor in the layout is not added", async () => {
  const f = await storedOrder();
  assert.ok(!f(["git"], ["git", "files"]).includes("subagents"));
  assert.deepEqual(f(["git"], ["git", "files"]), ["git", "files"]);
});

test("ADR-0022 storedOrder: a new array, and it changes neither argument", async () => {
  const f = await storedOrder();
  const stored = Object.freeze(["git", "files"]);
  const present = Object.freeze([...SIX]);
  const out = f(stored, present);
  assert.notEqual(out, stored);
  assert.notEqual(out, present);
  assert.deepEqual(stored, ["git", "files"]);
  assert.deepEqual(present, SIX);
});

test("AC-SUB-20 a reorder in a layout of five stores five ids, and in a layout of six stores six", async () => {
  const { storedOrder: f, moveRail } = await order();
  assert.equal(typeof f, "function");
  const five = moveRail(f(["files", "search", "changes", "git", "vault"], FIVE), "files", "vault");
  assert.deepEqual(five, ["search", "changes", "git", "vault", "files"]);
  const six = moveRail(f(["files", "search", "changes", "git", "vault"], SIX), "subagents", "files");
  assert.deepEqual(six, ["subagents", "files", "search", "changes", "git", "vault"]);
  const fresh = moveRail(f(null, SIX), "files", "subagents");
  assert.deepEqual(fresh, ["search", "changes", "git", "vault", "subagents", "files"]);
});

test("AC-SUB-20 what storedOrder returns reads back unchanged through readRailOrder", async () => {
  const { storedOrder: f, readRailOrder } = await order();
  for (const [stored, present] of [[["vault", "git"], SIX], [["subagents", "files"], SIX], [["git", "files"], FIVE], [null, SIX]]) {
    const out = f(stored, present);
    assert.deepEqual(readRailOrder(out, present), out, JSON.stringify([stored, present]));
  }
});
