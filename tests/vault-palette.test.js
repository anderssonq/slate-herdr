// B7: mods/sh-vault/palette.js (ruling R4, plan 2.3): extrasOf(source, dark) -> { link, marks: [4] }.
// AC-VLT-4 (wikilinks in `link`), AC-LINT-3 (the only source of link and the 4 accents). Pure: no herdr import.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { themeOf } from "./support/themes.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

test("AC-VLT-4 from the dark theme(), link and the four marks are the theme file's own keys", async () => {
  const { extrasOf } = await load("mods/sh-vault/palette.js");
  const t = themeOf("slate_herdr");
  assert.deepEqual(extrasOf(t, true), { link: t.link, marks: [t.mark_1, t.mark_2, t.mark_3, t.mark_4] });
  assert.equal(extrasOf(t, true).marks.length, 4);
});

test("AC-VLT-4 from the light theme(), link is the light value", async () => {
  const { extrasOf } = await load("mods/sh-vault/palette.js");
  const light = themeOf("slate_herdr_light"), dark = themeOf("slate_herdr");
  assert.equal(extrasOf(light, false).link, light.link);
  assert.notEqual(extrasOf(light, false).link, extrasOf(dark, true).link);
});

test("AC-VLT-4 (P1 = B) a parsed theme file { colors } gives the same values as theme()", async () => {
  const { extrasOf } = await load("mods/sh-vault/palette.js");
  const t = themeOf("slate_herdr");
  const file = { background: t.background, colors: { link: t.link, mark_1: t.mark_1, mark_2: t.mark_2, mark_3: t.mark_3, mark_4: t.mark_4 } };
  assert.deepEqual(extrasOf(file, true), extrasOf(t, true));
});

test("AC-VLT-4 (P1 = C) block props { link: [dark, light], marks: [4] } pick by the dark flag", async () => {
  const { extrasOf } = await load("mods/sh-vault/palette.js");
  const props = { link: ["#111111", "#222222"], marks: ["#a00000", "#b00000", "#c00000", "#d00000"] };
  assert.equal(extrasOf(props, true).link, "#111111");
  assert.equal(extrasOf(props, false).link, "#222222");
  assert.deepEqual(extrasOf(props, true).marks, props.marks);
});

test("AC-VLT-4 a source with no extra keys falls back: link = foreground, marks = muted", async () => {
  const { extrasOf } = await load("mods/sh-vault/palette.js");
  const bare = { foreground: "#eeeeee", muted: "#999999" };
  assert.deepEqual(extrasOf(bare, true), { link: "#eeeeee", marks: ["#999999", "#999999", "#999999", "#999999"] });
});

test("AC-VLT-4 a missing source does not throw and still gives four marks", async () => {
  const { extrasOf } = await load("mods/sh-vault/palette.js");
  for (const source of [null, undefined, {}]) {
    const r = extrasOf(source, true);
    assert.equal(r.marks.length, 4, String(source));
    assert.ok("link" in r);
  }
});

test("AC-LINT-3 palette.js is pure: it imports no herdr runtime", async () => {
  await load("mods/sh-vault/palette.js");
  const src = readFileSync(new URL("mods/sh-vault/palette.js", root), "utf8");
  assert.doesNotMatch(src, /from\s+"(herdr|gpui-kit|gpui-base)"/);
  assert.doesNotMatch(src, /#[0-9a-fA-F]{6}/);
});
