// R60 (ADR-0011 narrowed): lib/file-kit.js holds only what Files and Search must not let drift: the place rule `nextPlace`, the size
// limit `PREVIEW_LIMIT`, `formatSize` and the three file words (Binary / too large / gone). `mods/sh-files/files-model.js` re-exports the
// same names, so no Files test import changes.
// Contract fixed by this file (the plan names the words, not the export names):
//   BINARY_WORD            "Binary file"
//   GONE_WORD              "This file is no longer available"
//   tooLargeWord(size)     `File too large to preview (${formatSize(size)})`
// Bodies are the ones that sit in files-model.js today (moved unchanged). The file imports no runtime (pure).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const kit = () => load("lib/file-kit.js");
const filesModel = () => load("mods/sh-files/files-model.js");

test("ADR-0011 R60 lib/file-kit.js exports exactly the narrowed set: nextPlace, PREVIEW_LIMIT, formatSize and the three file words", async () => {
  const k = await kit();
  assert.deepEqual(Object.keys(k).sort(), ["BINARY_WORD", "GONE_WORD", "PREVIEW_LIMIT", "formatSize", "nextPlace", "tooLargeWord"]);
});

test("ADR-0011 lib/file-kit.js is pure: it imports no runtime (herdr, gpui-kit, gpui-base)", () => {
  const src = readFileSync(new URL("lib/file-kit.js", root), "utf8");
  assert.doesNotMatch(src, /from\s+"(herdr|gpui-kit|gpui-base)"/);
});

test("ADR-0011 R-C-5 R69 parity: files-model.js re-exports are identical (===) to the exports of its own copy mods/sh-files/file-kit.js", async () => {
  const k = await load("mods/sh-files/file-kit.js"), m = await filesModel();
  for (const name of ["nextPlace", "formatSize", "PREVIEW_LIMIT", "BINARY_WORD", "GONE_WORD", "tooLargeWord"]) {
    assert.ok(name in m, `files-model.js exports ${name}`);
    assert.equal(m[name], k[name], `${name} is the same`);
  }
});

test("ADR-0001 R69 lib/file-kit.js equals its copy mods/sh-files/file-kit.js byte for byte", () => {
  const a = readFileSync(new URL("lib/file-kit.js", root));
  const b = readFileSync(new URL("mods/sh-files/file-kit.js", root));
  assert.ok(a.equals(b));
});

test("ADR-0011 PREVIEW_LIMIT is 1 MB (1_000_000 bytes), the same limit Files used before the move", async () => {
  assert.equal((await kit()).PREVIEW_LIMIT, 1_000_000);
});

test("ADR-0011 formatSize: bytes, kB and MB with one decimal (SI), as Files draws them", async () => {
  const { formatSize } = await kit();
  assert.equal(formatSize(0), "0 B");
  assert.equal(formatSize(999), "999 B");
  assert.equal(formatSize(1000), "1.0 kB");
  assert.equal(formatSize(5400), "5.4 kB");
  assert.equal(formatSize(999_949), "999.9 kB");
  assert.equal(formatSize(999_950), "1.0 MB");
  assert.equal(formatSize(1_300_000), "1.3 MB");
});

test("AC-C-SRCH-32 the three file words are the Files words, the ones the Search expansion shows", async () => {
  const { BINARY_WORD, GONE_WORD, tooLargeWord } = await kit();
  assert.equal(BINARY_WORD, "Binary file");
  assert.equal(GONE_WORD, "This file is no longer available");
  assert.equal(tooLargeWord(1_300_000), "File too large to preview (1.3 MB)");
  assert.equal(tooLargeWord(2_500_000), "File too large to preview (2.5 MB)");
});

test("ADR-0011 the Files preview draws exactly those words (previewModel and the kit cannot drift)", async () => {
  const { BINARY_WORD, GONE_WORD, tooLargeWord } = await kit(), { previewModel } = await filesModel();
  assert.equal(previewModel({ name: "a.bin", text: "a\0b", size: 3 }).message, BINARY_WORD);
  assert.equal(previewModel({ name: "a.js", text: null, size: 3 }).message, GONE_WORD);
  assert.equal(previewModel({ name: "big.js", text: null, size: 1_300_000 }).message, tooLargeWord(1_300_000));
});

// ---- nextPlace: one rule for the root of Files and of Search (OD-C-1) ----
const place = (key, space = "s1") => ({ key, space, cwd: key });

test("ADR-0011 nextPlace: with no current place the located one is taken", async () => {
  const { nextPlace } = await kit();
  const located = place("/w/a");
  assert.equal(nextPlace(null, located, { terminal: "t1" }), located);
  assert.equal(nextPlace(undefined, located, null), located);
});

test("ADR-0011 nextPlace: the same key keeps the current place object", async () => {
  const { nextPlace } = await kit();
  const current = place("/w/a");
  assert.equal(nextPlace(current, { ...current }, { terminal: "t1" }), current);
});

test("ADR-0011 nextPlace: another space always switches, whatever has the focus", async () => {
  const { nextPlace } = await kit();
  const current = place("/w/a", "s1"), located = place("/w/b", "s2");
  assert.equal(nextPlace(current, located, null), located);
  assert.equal(nextPlace(current, located, { terminal: null }), located);
});

test("ADR-0011 nextPlace: in the same space a new folder is followed only when the focus is a terminal; a click inside a mod keeps the place", async () => {
  const { nextPlace } = await kit();
  const current = place("/w/a"), located = place("/w/a/sub");
  assert.equal(nextPlace(current, located, { terminal: "t1" }), located);
  assert.equal(nextPlace(current, located, { terminal: null }), current);
  assert.equal(nextPlace(current, located, null), current);
});
