// AC-B2-UI-2 / ADR-0006: scripts/lint.js rule L16 and the L14 list for the new lib files, plus a scan of the real module mods.
// scripts/lint.js is run as a child process on fixture repos (tests/support/lint-fixture.js, locked) under the temp folder.
//   L16  a module mod (sh-files, sh-search, sh-changes, sh-git, sh-vault) has no button or pill builder of its own: outside its
//        ui.js copy, a line with an id (or on_click) and rounded_full, or an id/on_click control with a literal h(N) above 28,
//        fails and names the file and the word button or pill. A shape without an id (the 20 px ref chip, the lane dot) passes.
//        The rail and the two clones (sh-rail, sh-tabs, sh-side) are outside the rule.
//   L14  lib/sections.js and lib/menu.js stay pure (no herdr, gpui-kit or gpui-base import); lib/menu-view.js and lib/full.js
//        (and their mod copies) may import the host.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { MAIN, fails, passes } from "./support/lint-fixture.js";

const root = new URL("../", import.meta.url);
const inMod = (src, file = "mods/sh-files/files-view.js") => ({ [file]: MAIN + src + "\n" });
const WORD = /button|pill/i;

test("AC-B2-UI-2 a clean fixture still passes, so every failure below is the seeded fault", () => passes({}));

test("AC-B2-UI-2 L16: a module mod with its own round control that has an id fails and names the file", () => {
  for (const file of ["mods/sh-files/files-view.js", "mods/sh-changes/changes-commit-view.js", "mods/sh-git/git-confirm-view.js", "mods/sh-vault/vault-card-view.js", "mods/sh-search/search-view.js"]) {
    fails(inMod('export const bad = (div, t) => div().id("go").h(28).flex_none().flex().items_center().px(12).rounded_full().text_size(13).child("Go");', file),
      new RegExp(file.replace(/[./]/g, "\\$&")), WORD);
  }
});

test("AC-B2-UI-2 L16: a round control with on_click and no id fails", () => {
  fails(inMod('export const bad = (div, go) => div().h(24).px(10).rounded_full().on_click(go).child("Go");'), /mods\/sh-files\/files-view\.js/, WORD);
});

test("AC-B2-UI-2 L16: a control taller than 28 px fails (the 43 px Commit button and the 40 px Send of Wave B)", () => {
  fails(inMod('export const bad = (div, go) => div().id("commit").h(43).px(21).on_click(go).child("Commit");'), /mods\/sh-files\/files-view\.js/, WORD);
  fails(inMod('export const bad = (div) => div().id("vault-send").flex_none().h(40).px(20).rounded_full().child("Send");', "mods/sh-vault/vault-card-view.js"), /mods\/sh-vault\/vault-card-view\.js/, WORD);
});

test("AC-B2-UI-2 L16: a pill or button builder named in a module mod fails", () => {
  fails(inMod('export const pill = (div, t, label) => div().id("x").h(24).px(10).rounded_full().child(label);'), /mods\/sh-files\/files-view\.js/, WORD);
});

test("AC-B2-UI-2 L16: a module mod that draws through Button passes", () => {
  passes(inMod([
    'import { Button } from "./ui.js";',
    'export const ok = (t, go) => Button("stage", t, { label: "Stage", variant: "outline", size: "sm", onClick: go });',
  ].join("\n")));
});

test("AC-B2-UI-2 L16: the ui.js copy of a mod may build the Button (round, with an id)", () => {
  passes({ "mods/sh-files/ui.js": 'export const Button = (div, id) => div().id(id).h(24).px(10).rounded_full().flex_none().cursor_pointer();\n' });
});

test("AC-B2-UI-2 L16: a round shape with no id (the 20 px ref chip, the lane dot) and a 26 px tree row pass", () => {
  passes(inMod([
    'export const chip = (div, t) => div().flex_none().h(20).max_w(120).flex().items_center().gap(4).px(8).rounded_full().border(1).border_color(t.input);',
    'export const dot = (div, t) => div().absolute().size(8).rounded_full().bg(t.muted);',
    'export const row = (div) => div().id("row-a").h(26).rounded(4).on_click(() => {});',
  ].join("\n")));
});

test("AC-B2-UI-2 L16: the rail and the clones keep their own round buttons (outside the rule)", () => {
  passes({
    "mods/sh-rail/main.js": MAIN + 'export const rail = (div) => div().id("rail-files").size(40).flex_none().rounded_full().on_click(() => {});\n',
    "mods/sh-tabs/main.js": MAIN + 'export const toggle = (div) => div().id("side-panel-toggle").size(28).flex_none().rounded_full().on_click(() => {});\n',
  });
});

test("AC-B2-UI-2 L16: a comment that names rounded_full next to an id is not code", () => {
  passes(inMod('// the old pill: div().id("x").h(24).rounded_full()\nexport const ok = 1;'));
});

// ---- L14 ----
const HOST = 'import { openOverlay } from "herdr";\nexport const open = (spec) => openOverlay(spec);\n';
const PURE_HOST = 'import { theme } from "herdr";\nexport const bad = () => theme();\n';

test("AC-B2-UI-2 L14: lib/sections.js and lib/menu.js must not import the host", () => {
  fails({ "lib/sections.js": PURE_HOST }, /lib\/sections\.js/, /pure file must not import/);
  fails({ "lib/menu.js": PURE_HOST }, /lib\/menu\.js/, /pure file must not import/);
  fails({ "lib/menu.js": 'import { div } from "gpui-kit";\nexport const bad = div;\n' }, /lib\/menu\.js/, /pure file must not import/);
});

test("AC-B2-UI-2 L14: lib/menu-view.js and lib/full.js may import the host, in lib and as a copy in a mod", () => {
  passes({ "lib/menu-view.js": HOST, "mods/sh-files/menu-view.js": HOST });
  passes({ "lib/full.js": HOST, "mods/sh-files/full.js": HOST });
});

test("AC-B2-UI-2 L14: a pure copy of sections.js in a mod is checked as well", () => {
  fails({ "lib/sections.js": "export const ok = 1;\n", "mods/sh-files/sections.js": PURE_HOST }, /mods\/sh-files\/sections\.js/);
});

// ---- the real module mods ----
const MODULES = ["sh-files", "sh-search", "sh-changes", "sh-git", "sh-vault", "sh-subagents"];
const code = (line) => line.replace(/\/\*.*?\*\//g, "").replace(/^\s*(\/\/|\*|\/\*).*$/, "").replace(/\s\/\/.*$/, "");

test("AC-B2-UI-2 lint L16 reports no own button or pill control in the real module mods", () => {
  const r = spawnSync(process.execPath, ["scripts/lint.js"], { cwd: new URL(".", root).pathname, encoding: "utf8" });
  const hits = `${r.stderr}\n${r.stdout}`.split("\n").filter((l) => /^mods\/(sh-files|sh-search|sh-changes|sh-git|sh-vault|sh-subagents)\//.test(l) && /button|pill|round control|taller than 28/i.test(l));
  assert.deepEqual(hits, [], "no module mod draws its own button");
});

test("AC-B2-UI-2 the real module mods import no iconButton and no pill and call neither (red until B2-16)", () => {
  // R32: data fields (`row.pill`), strings and comments are not builders; byte copies of lib/ files and files listed in
  // scripts/upstream.json are not the mod's own code.
  const upstream = Object.keys(JSON.parse(readFileSync(new URL("scripts/upstream.json", root), "utf8")));
  const libNames = readdirSync(new URL("lib/", root));
  const isCopy = (mod, file) => {
    if (upstream.includes(file)) return true;
    return libNames.includes(file) && readFileSync(new URL(`lib/${file}`, root), "utf8") === readFileSync(new URL(`mods/${mod}/${file}`, root), "utf8");
  };
  const noStrings = (s) => s.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""');
  const found = [];
  for (const mod of MODULES) {
    for (const file of readdirSync(new URL(`mods/${mod}/`, root)).filter((f) => f.endsWith(".js") && f !== "ui.js" && !isCopy(mod, f))) {
      const text = readFileSync(new URL(`mods/${mod}/${file}`, root), "utf8");
      if (/import\s*\{[^}]*\b(?:iconButton|pill)\b[^}]*\}\s*from\s*["']\.\/ui\.js["']/.test(text)) found.push(`mods/${mod}/${file}: imports iconButton or pill from ./ui.js`);
      text.split("\n").forEach((raw, i) => {
        const line = code(raw);
        const bare = noStrings(line);
        const at = `mods/${mod}/${file}:${i + 1}`;
        if (/(?<![.\w$])(?:iconButton|pill)\s*\(/.test(bare)) found.push(`${at}: calls iconButton or pill`);
        // R42: a function that only lays out or calls the shared Button is not an own control, so no name-based definition check.
        // An own round or tall clickable control is the job of lint L16 (the next test).
        if (/\.id\(/.test(line) && /\.rounded_full\(\)/.test(line)) found.push(`${at}: a round control outside ui.js`);
        if (/\.id\(/.test(line) && /\.on_click\(/.test(line)) {
          const h = /\.h\((\d+(?:\.\d+)?)\)/.exec(line);
          if (h && Number(h[1]) > 28) found.push(`${at}: a clickable ${h[1]} px control`);
        }
      });
    }
  }
  assert.deepEqual(found, [], "every button is drawn by Button");
});

test("AC-B2-UI-2 no module mod has a clickable control taller than 28 px by a literal height next to its id (red until B2-16)", () => {
  const tall = [];
  for (const mod of MODULES) {
    for (const file of readdirSync(new URL(`mods/${mod}/`, root)).filter((f) => f.endsWith(".js") && f !== "ui.js")) {
      readFileSync(new URL(`mods/${mod}/${file}`, root), "utf8").split("\n").forEach((raw, i) => {
        const line = code(raw);
        const h = /\.id\([^)]*\)[^\n]*?\.h\((\d+(?:\.\d+)?)\)/.exec(line);
        if (h && Number(h[1]) > 28 && /rounded_full|cursor_pointer|on_click/.test(line)) tall.push(`mods/${mod}/${file}:${i + 1}: h(${h[1]})`);
      });
    }
  }
  assert.deepEqual(tall, []);
});
