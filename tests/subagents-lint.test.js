// F4 / SUB.1 (u) / icons of the Subagents plan: lint with the new mod, and the shapes the module and the rail draw.
//   - scripts/lint.js lists sh-subagents in MODULE_MODS (L16): a row control taller than 28 px, or a round control of its own, fails there
//   - `npm run lint` is clean on the real tree with the new mod
//   - every icon the module draws (mods/sh-subagents/*.js) and the rail draws (a MODULES id of mods/sh-rail/main.js) exists in its mod
//     folder and equals lib/icons
//   - subagents.svg is 24 x 24, stroke 1.5, round caps and joins, no fill
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { MAIN, fails, passes } from "./support/lint-fixture.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const at = (rel) => `${root}${rel}`;
const text = (rel) => readFileSync(at(rel), "utf8");
const WORD = /button|pill|taller than 28/i;
const inMod = (src, file = "mods/sh-subagents/subagents-list-view.js") => ({ [file]: MAIN + src + "\n" });

// ---- L16 and the module list ----

test("F4 scripts/lint.js lists sh-subagents in MODULE_MODS", () => {
  const m = /const MODULE_MODS = \[([^\]]*)\]/.exec(text("scripts/lint.js"));
  assert.ok(m, "MODULE_MODS not found in scripts/lint.js");
  assert.match(m[1], /"sh-subagents"/);
});

test("F4 L16: a clickable control taller than 28 px in sh-subagents fails and names the file", () => {
  fails(
    inMod('export const bad = (div, go) => div().id("sub-row").h(58).px(10).on_click(go).child("Row");'),
    /mods\/sh-subagents\/subagents-list-view\.js/, WORD,
  );
});

test("F4 L16: a round control with an id in sh-subagents fails", () => {
  fails(
    inMod('export const bad = (div) => div().id("sub-copy").h(24).px(10).rounded_full().child("Copy result");', "mods/sh-subagents/subagents-steps-view.js"),
    /mods\/sh-subagents\/subagents-steps-view\.js/, WORD,
  );
});

test("F4 L16: sh-subagents may draw a Button and a list with on_item_click", () => {
  passes(inMod([
    'import { Button } from "./ui.js";',
    'export const ok = (t, go) => Button("sub-copy", t, { label: "Copy result", variant: "outline", size: "sm", onClick: go });',
    'export const list = (v_virtual_list, click) => v_virtual_list("sub-working", 0, 58, () => "", () => []).on_item_click(click);',
  ].join("\n")));
});

test("F4 the real tree lints clean with the new mod", () => {
  const r = spawnSync(process.execPath, ["scripts/lint.js"], { cwd: root, encoding: "utf8" });
  assert.equal(r.status, 0, `npm run lint said:\n${r.stderr}\n${r.stdout}`);
  assert.match(r.stdout, /lint ok/);
});

// ---- the icons the module draws ----

const modJs = () => readdirSync(at("mods/sh-subagents")).filter((f) => f.endsWith(".js"));
const drawn = () => {
  const names = new Set();
  for (const f of modJs()) {
    for (const m of text(`mods/sh-subagents/${f}`).matchAll(/mods\/sh-subagents\/([A-Za-z0-9_-]+)\.svg/g)) names.add(m[1]);
  }
  return [...names];
};

test("icons: the module draws the four state shapes (working, check, close, blocked)", () => {
  const names = drawn();
  for (const want of ["working", "check", "close", "blocked"]) assert.ok(names.includes(want), `no mods/sh-subagents/${want}.svg is drawn by the module (found: ${names.join(", ") || "none"})`);
});

test("icons: every icon the module draws exists in mods/sh-subagents and equals lib/icons", () => {
  const names = drawn();
  assert.ok(names.length > 0, "the module draws no icon yet");
  for (const name of names) {
    assert.ok(existsSync(at(`mods/sh-subagents/${name}.svg`)), `mods/sh-subagents/${name}.svg is missing`);
    assert.ok(existsSync(at(`lib/icons/${name}.svg`)), `lib/icons/${name}.svg is missing`);
    assert.equal(text(`mods/sh-subagents/${name}.svg`), text(`lib/icons/${name}.svg`), `mods/sh-subagents/${name}.svg differs from lib/icons`);
  }
});

test("icons: every svg in mods/sh-subagents is a byte copy of lib/icons", () => {
  const svgs = readdirSync(at("mods/sh-subagents")).filter((f) => f.endsWith(".svg"));
  assert.ok(svgs.length > 0);
  for (const f of svgs) assert.equal(text(`mods/sh-subagents/${f}`), text(`lib/icons/${f}`), `${f} differs from lib/icons`);
});

// ---- the icons the rail draws ----

const railModules = () => {
  const m = /const MODULES = \[([\s\S]*?)\];/.exec(text("mods/sh-rail/main.js"));
  assert.ok(m, "MODULES not found in mods/sh-rail/main.js");
  return [...m[1].matchAll(/\[\s*"([a-z-]+)"\s*,/g)].map((x) => x[1]);
};

test("icons: the rail has the Subagents button in its module list", () => {
  assert.ok(railModules().includes("subagents"), `MODULES of the rail: ${railModules().join(", ")}`);
});

test("icons: every module button of the rail has its icon in mods/sh-rail, equal to lib/icons", () => {
  for (const id of railModules()) {
    assert.ok(existsSync(at(`mods/sh-rail/${id}.svg`)), `mods/sh-rail/${id}.svg is missing`);
    assert.equal(text(`mods/sh-rail/${id}.svg`), text(`lib/icons/${id}.svg`), `mods/sh-rail/${id}.svg differs from lib/icons`);
  }
});

// ---- the form of subagents.svg ----

for (const rel of ["lib/icons/subagents.svg", "mods/sh-rail/subagents.svg"]) {
  test(`icons: ${rel} is 24 x 24, stroke 1.5, round, no fill`, () => {
    const svg = text(rel);
    assert.match(svg, /<svg [^>]*\bwidth="24"/);
    assert.match(svg, /<svg [^>]*\bheight="24"/);
    assert.match(svg, /viewBox="0 0 24 24"/);
    assert.match(svg, /\bstroke-width="1\.5"/);
    assert.match(svg, /\bstroke-linecap="round"/);
    assert.match(svg, /\bstroke-linejoin="round"/);
    assert.match(svg, /\bfill="none"/);
    assert.match(svg, /\bstroke="currentColor"/);
    assert.doesNotMatch(svg, /\bfill="(?!none")/, "no element may carry a fill");
  });
}

test("icons: the two copies of subagents.svg are the same bytes", () => {
  assert.equal(text("mods/sh-rail/subagents.svg"), text("lib/icons/subagents.svg"));
});
