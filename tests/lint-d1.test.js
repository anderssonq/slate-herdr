// D1 finding J1 (plan "D1.0 Findings", task K0): lint rule L6 compares every mods/**/<name>.svg with lib/icons/<name>.svg at any depth, so the
// Material icon set (mods/sh-files/icons/file.svg, folder.svg, git.svg, search.svg) fails against the UI icons of the same name.
// Contract: the lib/icons rule of L6 applies to depth 3 only (mods/<mod>/<name>.svg). A deeper svg is not a copy of lib/icons.
// scripts/lint.js runs as a child process on fixture repos (tests/support/lint-fixture.js) under the temp folder.
import { test } from "node:test";
import { fails, passes } from "./support/lint-fixture.js";

const UI = "<svg xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M0 0\"/></svg>\n";
const MATERIAL = "<svg xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M1 1\"/></svg>\n";

test("AC-D1-ICON-4 J1 the clean fixture still passes, so every result below is the seeded svg", () => passes({ "lib/icons/file.svg": UI }));

test("AC-D1-ICON-4 J1 a Material icon in mods/sh-files/icons with the name of a UI icon (file.svg) and other content passes", () => {
  passes({ "lib/icons/file.svg": UI, "mods/sh-files/icons/file.svg": MATERIAL });
});

test("AC-D1-ICON-4 J1 the four names that are in both sets (file, folder, git, search) pass at depth 4", () => {
  const files = {};
  for (const name of ["file", "folder", "git", "search"]) {
    files[`lib/icons/${name}.svg`] = UI;
    files[`mods/sh-files/icons/${name}.svg`] = MATERIAL;
  }
  passes(files);
});

test("AC-D1-ICON-4 J1 a Material icon with no UI icon of that name passes", () => {
  passes({ "lib/icons/file.svg": UI, "mods/sh-files/icons/typescript.svg": MATERIAL });
});

test("AC-D1-ICON-4 J1 the depth 3 rule stays: mods/sh-files/file.svg that differs from lib/icons/file.svg fails and names the file", () => {
  fails({ "lib/icons/file.svg": UI, "mods/sh-files/file.svg": MATERIAL }, /mods\/sh-files\/file\.svg/, /differs from lib\/icons\/file\.svg/);
});

test("AC-D1-ICON-4 J1 the depth 3 rule stays: a copy equal to lib/icons/file.svg passes", () => {
  passes({ "lib/icons/file.svg": UI, "mods/sh-files/file.svg": UI });
});

test("AC-D1-ICON-4 J1 a wrong depth 3 copy still fails when the same name is also in mods/sh-files/icons", () => {
  fails({ "lib/icons/folder.svg": UI, "mods/sh-files/folder.svg": MATERIAL, "mods/sh-files/icons/folder.svg": MATERIAL },
    /mods\/sh-files\/folder\.svg/, /differs from lib\/icons\/folder\.svg/);
});
