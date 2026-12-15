// AC-FND-4: glass sheet tint kept in step with the appearance (plan 2.7, lib/glass.js, pure).
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

const lower = (s) => String(s).toLowerCase();
const DARK = "#14120BBD", LIGHT = "#F1F1F1D6";

// The layout file shape: the four tinted nodes at the root, other nodes with their own backgrounds.
const layout = (color = DARK) => ({
  id: "root", type: "row", background: "#00000000",
  children: [
    { id: "sidebar", type: "column", background: color, children: [{ id: "spaces", type: "block", background: "chrome" }] },
    { id: "work", type: "column", background: color, children: [
      { id: "tabs", type: "block" },
      { id: "sheet", type: "row", background: "surface", children: [{ id: "main", type: "block", background: "surface" }] },
    ] },
    { id: "side-panel", type: "row", background: color, children: [{ id: "side-body", type: "stack", children: [] }] },
    { id: "rail", type: "block", background: color },
  ],
});
const find = (n, id) => (n.id === id ? n : (n.children ?? []).map((c) => find(c, id)).find(Boolean));

test("AC-FND-4 GLASS_IDS names the four tinted nodes in order", async () => {
  const { GLASS_IDS } = await load("lib/glass.js");
  assert.deepEqual(GLASS_IDS, ["sidebar", "work", "side-panel", "rail"]);
});

test("AC-FND-4 sheetOf: canvas at 74 % (dark, bd) or 84 % (light, d6)", async () => {
  const { sheetOf } = await load("lib/glass.js");
  assert.equal(lower(sheetOf({ canvas: "#14120B" }, true)), lower(DARK));
  assert.equal(lower(sheetOf({ canvas: "#F1F1F1" }, false)), lower(LIGHT));
});

test("AC-FND-4 sheetOf with the two theme files gives the spec values", async () => {
  const { sheetOf } = await load("lib/glass.js");
  const { readFileSync } = await import("node:fs");
  const colorsOf = (name) => JSON.parse(readFileSync(new URL(`themes/${name}.json`, root), "utf8")).colors;
  assert.equal(lower(sheetOf(colorsOf("slate_herdr"), true)), "#14120bbd");
  assert.equal(lower(sheetOf(colorsOf("slate_herdr_light"), false)), "#f1f1f1d6");
});

test("AC-FND-4 withSheet sets background on the four ids and changes nothing else", async () => {
  const { withSheet, GLASS_IDS } = await load("lib/glass.js");
  const before = layout(DARK);
  const after = withSheet(before, LIGHT);
  for (const id of GLASS_IDS) assert.equal(find(after, id).background, LIGHT, id);
  const expected = layout(LIGHT);
  assert.deepEqual(after, expected);
  assert.equal(find(after, "spaces").background, "chrome");
  assert.equal(find(after, "sheet").background, "surface");
  assert.equal(find(after, "root").background, "#00000000");
});

test("AC-FND-4 withSheet returns a copy and leaves the input alone", async () => {
  const { withSheet } = await load("lib/glass.js");
  const before = layout(DARK), snapshot = JSON.stringify(before);
  const after = withSheet(before, LIGHT);
  assert.notEqual(after, before);
  assert.equal(JSON.stringify(before), snapshot);
});

// A fake layout file: read and write record their calls. The write is compare-and-swap in the host, so the
// third argument is the text read before.
function files(treeIn) {
  const original = typeof treeIn === "string" ? treeIn : JSON.stringify(treeIn, null, 2);
  const log = { reads: [], writes: [] };
  return {
    original, log,
    read: (path) => { log.reads.push(path); return original; },
    write: (path, text, expected) => { log.writes.push([path, text, expected]); },
  };
}

test("AC-FND-4 syncSheet rewrites the four backgrounds with a compare-and-swap write and returns true", async () => {
  const { syncSheet, withSheet } = await load("lib/glass.js");
  const f = files(layout(DARK));
  const done = await syncSheet({ path: "/x/slate-herdr.json", color: LIGHT, read: f.read, write: f.write });
  assert.equal(done, true);
  assert.equal(f.log.writes.length, 1);
  const [path, text, expected] = f.log.writes[0];
  assert.equal(path, "/x/slate-herdr.json");
  assert.equal(expected, f.original);
  assert.deepEqual(JSON.parse(text), withSheet(layout(DARK), LIGHT));
});

test("AC-FND-4 syncSheet writes nothing and returns false when all four already match", async () => {
  const { syncSheet } = await load("lib/glass.js");
  const f = files(layout(LIGHT));
  assert.equal(await syncSheet({ path: "/x.json", color: LIGHT, read: f.read, write: f.write }), false);
  assert.deepEqual(f.log.writes, []);
});

test("AC-FND-4 syncSheet fixes a file where only one of the four differs", async () => {
  const { syncSheet } = await load("lib/glass.js");
  const t = layout(LIGHT);
  find(t, "rail").background = DARK;
  const f = files(t);
  assert.equal(await syncSheet({ path: "/x.json", color: LIGHT, read: f.read, write: f.write }), true);
  assert.equal(find(JSON.parse(f.log.writes[0][1]), "rail").background, LIGHT);
});

test("AC-FND-4 syncSheet leaves a layout that is not this one alone (no rail and no side-panel)", async () => {
  const { syncSheet } = await load("lib/glass.js");
  const other = { id: "root", type: "row", children: [{ id: "sidebar", type: "column", background: DARK, children: [] }, { id: "work", type: "column", background: DARK, children: [] }] };
  const f = files(other);
  assert.equal(await syncSheet({ path: "/x.json", color: LIGHT, read: f.read, write: f.write }), false);
  assert.deepEqual(f.log.writes, []);
});

test("AC-FND-4 syncSheet never throws: bad json, a throwing read, a throwing write (stale snapshot)", async () => {
  const { syncSheet } = await load("lib/glass.js");
  const bad = files("{ not json");
  assert.equal(await syncSheet({ path: "/x.json", color: LIGHT, read: bad.read, write: bad.write }), false);
  assert.deepEqual(bad.log.writes, []);
  const reads = async () => { throw new Error("no file"); };
  assert.equal(await syncSheet({ path: "/x.json", color: LIGHT, read: reads, write: () => {} }), false);
  const f = files(layout(DARK));
  const stale = () => { throw new Error("stale snapshot"); };
  assert.equal(await syncSheet({ path: "/x.json", color: LIGHT, read: f.read, write: stale }), false);
});

test("AC-FND-4 syncSheet twice with the same color writes once (no loop)", async () => {
  const { syncSheet } = await load("lib/glass.js");
  let current = JSON.stringify(layout(DARK), null, 2);
  const writes = [];
  const read = () => current;
  const write = (_p, text, expected) => { if (expected !== current) throw new Error("stale"); writes.push(text); current = text; };
  assert.equal(await syncSheet({ path: "/x.json", color: LIGHT, read, write }), true);
  assert.equal(await syncSheet({ path: "/x.json", color: LIGHT, read, write }), false);
  assert.equal(writes.length, 1);
});

test("AC-FND-4 lib/glass.js is pure: no herdr or gpui import and no layout.set", async () => {
  const { readFileSync } = await import("node:fs");
  let src;
  try { src = readFileSync(new URL("lib/glass.js", root), "utf8"); } catch (e) { throw new Error(`cannot load lib/glass.js: ${e.message}`); }
  assert.doesNotMatch(src, /from\s+"(herdr|gpui-kit|gpui-base)"/);
  assert.doesNotMatch(src, /layout\.set|layouts\/\.state/);
});

// ---- Opus review of Wave A ----

test("AC-FND-4 sheetOf with an 8-digit canvas applies the alpha to the 6-digit base, never 10 digits", async () => {
  const { sheetOf } = await load("lib/glass.js");
  for (const [dark, alphaHex] of [[true, "bd"], [false, "d6"]]) {
    const out = sheetOf({ canvas: "#14120BCC" }, dark);
    assert.match(out, /^#[0-9a-f]{8}$/i, `valid 8 digits (dark=${dark}): ${out}`);
    assert.equal(lower(out), lower(`#14120B${alphaHex}`));
  }
});

test("AC-FND-4 borderOf with an 8-digit foreground gives a valid 8-digit color", async () => {
  const { borderOf } = await load("lib/glass.js");
  for (const dark of [true, false]) assert.match(borderOf({ foreground: "#EDECECFF" }, dark), /^#[0-9a-f]{8}$/i);
});
