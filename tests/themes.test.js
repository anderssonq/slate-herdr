import { test } from "node:test";
import assert from "node:assert/strict";
import { THEME_NAMES, installedTheme, themeFile, themeOf } from "./support/themes.js";

// The table of SIDEBAR-SPEC.md section 4, written as in the spec (plan 2.2). Hex is compared without case.
const EXPECTED = {
  dark: {
    background: "#1B1913", foreground: "#EDECEC", selection: "#2D2B26", cursor: "#EDECEC",
    colors: {
      canvas: "#14120B", chrome: "#14120B", surface: "#1B1913", popover: "#1B1913",
      raised: "#2D2B26", hover: "#2D2B26", selected: "#2D2B26", border: "#2E2C26", input: "#6A6854",
      muted: "#969592", dim: "#969592", accent: "#EDECEC", solid: "#EDECEC", ring: "#EDECEC",
      accent_foreground: "#14120B", solid_foreground: "#14120B",
      working: "#EDECEC", blocked: "#EDECEC", done: "#EDECEC", idle: "#969592", unknown: "#969592",
    },
    extras: { link: "#EB5600" },
  },
  light: {
    background: "#FBFBFB", foreground: "#121212", selection: "#E9E9E9", cursor: "#121212",
    colors: {
      canvas: "#F1F1F1", chrome: "#F1F1F1", surface: "#FBFBFB", popover: "#FBFBFB",
      raised: "#E9E9E9", hover: "#E9E9E9", selected: "#E9E9E9", border: "#D8D8D8", input: "#767676",
      muted: "#666666", dim: "#666666", accent: "#26251E", solid: "#26251E", ring: "#26251E",
      accent_foreground: "#F7F7F4", solid_foreground: "#F7F7F4",
      working: "#121212", blocked: "#121212", done: "#121212", idle: "#666666", unknown: "#666666",
    },
    extras: { link: "#B83F00" },
  },
};
const MARKS = ["#F54E00", "#C08532", "#3A6A9F", "#238636"];
const SHIPPED = { dark: "hs_carbon", light: "hs_carbon_light" };
const lower = (s) => String(s).toLowerCase();

for (const mode of ["dark", "light"]) {
  const name = THEME_NAMES[mode];
  const want = EXPECTED[mode];

  test(`AC-FND-1 ${name}.json has the terminal keys of the section 4 table`, () => {
    const file = themeFile(name);
    for (const k of ["background", "foreground", "selection", "cursor"]) {
      assert.equal(lower(file[k]), lower(want[k]), `${name}.json ${k}`);
    }
  });

  test(`AC-FND-1 ${name}.json has every colors key of the section 4 table with its value`, () => {
    const file = themeFile(name);
    assert.ok(file.colors && typeof file.colors === "object", `${name}.json has no colors object`);
    for (const [k, v] of Object.entries(want.colors)) {
      assert.ok(k in file.colors, `${name}.json colors.${k} is missing`);
      assert.equal(lower(file.colors[k]), lower(v), `${name}.json colors.${k}`);
    }
  });

  test(`AC-FND-1 ${name}.json colors.foreground is the section 4 ink (theme().foreground is the UI ink, not the terminal key)`, () => {
    const file = themeFile(name);
    assert.ok(file.colors && "foreground" in file.colors, `${name}.json colors.foreground is missing (Herdr falls back to its own ink)`);
    assert.equal(lower(file.colors.foreground), lower(want.foreground), `${name}.json colors.foreground`);
  });

  test(`AC-FND-1 ${name}.json gives every UI key that herdr.d.ts lists for theme() its section 4 value`, () => {
    const file = themeFile(name);
    const ui = ["surface", "canvas", "chrome", "popover", "raised", "hover", "selected", "border", "input", "foreground",
      "muted", "dim", "accent", "accent_foreground", "solid", "solid_foreground", "selection", "working", "blocked", "done", "idle", "unknown"];
    const wanted = { ...want.colors, foreground: want.foreground, selection: want.selection };
    const got = { ...file, ...file.colors }; // selection may be mapped at the top level
    for (const k of ui) {
      assert.ok(k in got && typeof got[k] === "string", `${name}.json has no value for theme().${k}`);
      assert.equal(lower(got[k]), lower(wanted[k]), `${name}.json ${k}`);
    }
    for (const k of ui.filter((k) => k !== "selection")) assert.ok(k in file.colors, `${name}.json colors.${k} is missing`);
  });

  test(`AC-FND-1 ${name}.json holds plain #rrggbb only (Herdr refuses alpha in a theme file)`, () => {
    const file = themeFile(name);
    const values = [file.background, file.foreground, file.selection, file.cursor, ...file.ansi, ...Object.values(file.colors)];
    for (const v of values) assert.match(v, /^#[0-9a-fA-F]{6}$/, `${name}.json has ${v}`);
  });

  test(`AC-FND-1 ${name}.json extra colors (link, mark_1 to mark_4), when present, hold the spec values`, () => {
    const colors = themeFile(name).colors;
    assert.ok(colors, `${name}.json has no colors object`);
    if ("link" in colors) assert.equal(lower(colors.link), lower(want.extras.link), "colors.link");
    MARKS.forEach((hex, i) => {
      if (`mark_${i + 1}` in colors) assert.equal(lower(colors[`mark_${i + 1}`]), lower(hex), `colors.mark_${i + 1}`);
    });
  });

  test(`AC-FND-1 themeOf("${name}") gives the flat theme() shape: colors, terminal keys, ansi0 to ansi15`, () => {
    const t = themeOf(name);
    assert.equal(lower(t.surface), lower(want.colors.surface));
    assert.equal(lower(t.canvas), lower(want.colors.canvas));
    assert.equal(lower(t.foreground), lower(want.foreground));
    for (let i = 0; i < 16; i++) assert.match(t[`ansi${i}`], /^#[0-9a-fA-F]{6}$/, `ansi${i}`);
  });

  test(`AC-FND-2 ${name}.json ansi equals the 16 values of ${SHIPPED[mode]}`, () => {
    const file = themeFile(name);
    const shipped = installedTheme(SHIPPED[mode]);
    assert.equal(file.ansi?.length, 16, `${name}.json ansi must have 16 values`);
    assert.deepEqual(file.ansi.map(lower), shipped.ansi.map(lower));
  });
}

// AC-B4-THEME: diff colors (Wave B4 feedback 3). Used only by the two diff views (lint L9 allows the names there).
const DIFF = {
  dark: { diff_add: "#3FBF8F", diff_del: "#F65F5F", diff_add_bg: "#1F2D22", diff_del_bg: "#351F1A" },
  light: { diff_add: "#0F760F", diff_del: "#B92C2C", diff_add_bg: "#DFECDF", diff_del_bg: "#F5E3E3" },
};
const lum = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

for (const mode of ["dark", "light"]) {
  const name = THEME_NAMES[mode];
  test(`AC-B4-THEME-1 ${name}.json holds colors.diff_add, diff_del, diff_add_bg, diff_del_bg with the approved values`, () => {
    const colors = themeFile(name).colors;
    for (const [k, v] of Object.entries(DIFF[mode])) {
      assert.ok(k in colors, `${name}.json colors.${k} is missing`);
      assert.equal(lower(colors[k]), lower(v), `${name}.json colors.${k}`);
    }
  });

  test(`AC-B4-THEME-2 ${name}.json diff_add and diff_del read at 4.5:1 or more on their fills and on surface`, () => {
    const c = themeFile(name).colors;
    for (const k of ["diff_add", "diff_del", "diff_add_bg", "diff_del_bg"]) assert.ok(k in c, `${name}.json colors.${k} is missing`);
    const pairs = [
      ["diff_add", c.diff_add, "diff_add_bg", c.diff_add_bg], ["diff_add", c.diff_add, "surface", c.surface],
      ["diff_del", c.diff_del, "diff_del_bg", c.diff_del_bg], ["diff_del", c.diff_del, "surface", c.surface],
    ];
    for (const [fn, f, bn, b] of pairs) assert.ok(contrast(f, b) >= 4.5, `${name}.json ${fn} on ${bn} is ${contrast(f, b).toFixed(2)}:1, needs 4.5:1`);
  });

  test(`AC-B4-THEME-3 ${name}.json foreground and muted read at 4.5:1 or more on both diff fills`, () => {
    const file = themeFile(name);
    const c = file.colors;
    for (const k of ["diff_add_bg", "diff_del_bg"]) assert.ok(k in c, `${name}.json colors.${k} is missing`);
    for (const [fn, f] of [["foreground", c.foreground ?? file.foreground], ["muted", c.muted]]) {
      for (const bn of ["diff_add_bg", "diff_del_bg"]) assert.ok(contrast(f, c[bn]) >= 4.5, `${name}.json ${fn} on ${bn} is ${contrast(f, c[bn]).toFixed(2)}:1, needs 4.5:1`);
    }
  });
}

test("AC-FND-1 the two looks differ where the table differs (dark surface is not the light surface)", () => {
  const dark = themeFile(THEME_NAMES.dark);
  const light = themeFile(THEME_NAMES.light);
  assert.notEqual(lower(dark.colors.surface), lower(light.colors.surface));
  assert.notEqual(lower(dark.colors.canvas), lower(light.colors.canvas));
});
