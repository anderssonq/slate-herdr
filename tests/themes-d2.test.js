// AC-D2-DIFF-5: the six new theme keys of D2a in both theme files, and their contrast. Written from the spec before the files change.
// Values are the ones of tasks.md "D2a" Colors (dark / light). The sign column keeps diff_add / diff_del (themes.test.js, AC-B4-THEME-1..3).
import { test } from "node:test";
import assert from "node:assert/strict";
import { THEME_NAMES, themeFile, themeOf } from "./support/themes.js";

const NEW = {
  dark: {
    code_comment: "#B5B4AE", code_string: "#E3B878", code_number: "#8FBFF0", code_keyword: "#D7A5E8", diff_add_word: "#2A4A35", diff_del_word: "#5A2B24",
  },
  light: {
    code_comment: "#565656", code_string: "#7A4700", code_number: "#1F5490", code_keyword: "#7A2E9C", diff_add_word: "#BFE0C2", diff_del_word: "#F2C4C4",
  },
};
const CODE = ["code_comment", "code_string", "code_number", "code_keyword"];
const GROUNDS = ["canvas", "surface", "diff_add_bg", "diff_del_bg", "diff_add_word", "diff_del_word"];
const lower = (s) => String(s).toLowerCase();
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

  test(`AC-D2-DIFF-5 ${name}.json holds colors.code_comment, code_string, code_number, code_keyword, diff_add_word, diff_del_word with the approved values`, () => {
    const colors = themeFile(name).colors;
    for (const [k, v] of Object.entries(NEW[mode])) {
      assert.ok(k in colors, `${name}.json colors.${k} is missing`);
      assert.equal(lower(colors[k]), lower(v), `${name}.json colors.${k}`);
    }
  });

  test(`AC-D2-DIFF-5 ${name}.json: the new keys are plain #rrggbb (Herdr refuses alpha in a theme file) and theme() gives them`, () => {
    const colors = themeFile(name).colors;
    const t = themeOf(name);
    for (const k of Object.keys(NEW[mode])) {
      assert.match(String(colors[k]), /^#[0-9a-fA-F]{6}$/, `${name}.json colors.${k}`);
      assert.equal(lower(t[k]), lower(NEW[mode][k]), `theme().${k}`);
    }
  });

  test(`AC-D2-DIFF-5 ${name}.json: foreground and each code color read at 4.5:1 or more on canvas, surface, both diff fills and both word fills`, () => {
    const file = themeFile(name);
    const c = { ...file.colors };
    for (const k of [...CODE, "diff_add_word", "diff_del_word", "diff_add_bg", "diff_del_bg"]) assert.ok(k in c, `${name}.json colors.${k} is missing`);
    const inks = { foreground: c.foreground ?? file.foreground, ...Object.fromEntries(CODE.map((k) => [k, c[k]])) };
    for (const [inkName, ink] of Object.entries(inks)) {
      for (const ground of GROUNDS) {
        const ratio = contrast(ink, c[ground]);
        assert.ok(ratio >= 4.5, `${name}.json ${inkName} on ${ground} is ${ratio.toFixed(2)}:1, needs 4.5:1`);
      }
    }
  });

  test(`AC-D2-DIFF-5 ${name}.json: the word fill is not the line fill (a changed word can be told apart) and the old diff keys stay`, () => {
    const c = themeFile(name).colors;
    assert.ok("diff_add_word" in c && "diff_del_word" in c, "the word fills exist");
    assert.notEqual(lower(c.diff_add_word), lower(c.diff_add_bg));
    assert.notEqual(lower(c.diff_del_word), lower(c.diff_del_bg));
    for (const k of ["diff_add", "diff_del", "diff_add_bg", "diff_del_bg"]) assert.ok(k in c, `${name}.json still has colors.${k}`);
  });
}

test("AC-D2-DIFF-5 the two theme files carry the same new keys, and the two looks differ where they should", () => {
  const dark = themeFile(THEME_NAMES.dark).colors;
  const light = themeFile(THEME_NAMES.light).colors;
  for (const k of Object.keys(NEW.dark)) {
    assert.ok(k in dark && k in light, `${k} is in both files`);
    assert.notEqual(lower(dark[k]), lower(light[k]), `${k}: dark and light are not the same color`);
  }
});
