// AC-C-LSB-1 and AC-MOD-1 (clone side): scripts/lint.js treats mods/sh-side as a clone of the shipped sheet-side.
//   - the B2-B4 module rules (L16 shared Button, no own round control) do not apply to it
//   - its shipped hex literals (spaces.js) pass, any other hex fails
//   - R12: a line byte-identical to a line of the shipped original is exempt from the alpha-glue rule
//   - it may hold files named like the files of other mods (the byName rule skips clones)
//   - a layout that names sh-side with no mods/sh-side folder fails (L3), so the solo home must carry it
//   - the real mods/sh-side files pass lint inside a clean fixture (red until the orchestrator clones it)
// scripts/lint.js runs as a child process on fixture repos under the temp folder (tests/support/lint-fixture.js).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { MAIN, fails, fixture, json, layoutOf, passes } from "./support/lint-fixture.js";

const repo = (rel) => new URL(`../${rel}`, import.meta.url);
const sideLayout = () => layoutOf({
  children: layoutOf().children.map((c) => (c.id === "spaces" ? { ...c, content: { mod: "sh-side", props: { part: "spaces" } } } : c)),
});
const withSide = (files = {}) => ({
  "layouts/slate-herdr.json": json(sideLayout()),
  "mods/sh-side/main.js": MAIN, "mods/sh-side/mod.json": json({ name: "sh-side" }),
  ...files,
});

const temps = [];
after(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });

// Lint on a fixture, with HERDR_APP_HOME pointed at a fake app home that holds the given shipped files.
function lintWithHome(files, shippedFiles) {
  const dir = fixture(files);
  const home = mkdtempSync(join(tmpdir(), "slate-herdr-lintc-home-"));
  temps.push(home);
  for (const [rel, text] of Object.entries(shippedFiles)) {
    mkdirSync(dirname(join(home, rel)), { recursive: true });
    writeFileSync(join(home, rel), text);
  }
  const r = spawnSync(process.execPath, ["scripts/lint.js"], { cwd: dir, encoding: "utf8", env: { ...process.env, HERDR_APP_HOME: home } });
  return { code: r.status, out: `${r.stderr}\n${r.stdout}` };
}

test("AC-C-LSB-1 a clean fixture with sh-side in the layout passes, so every failure below is the seeded fault", () => passes(withSide()));

test("AC-C-LSB-1 L16 does not apply to sh-side: its own round control with an id and a tall clickable pass", () => {
  passes(withSide({
    "mods/sh-side/main.js": MAIN + [
      'export const a = (div) => div().id("sheet-sidebar-toggle").size(26).flex_none().rounded_full().on_click(() => {});',
      'export const b = (div) => div().id("sheet-search").h(40).px(9).on_click(() => {}).cursor_pointer();',
    ].join("\n") + "\n",
  }));
});

test("AC-C-LSB-1 the same lines in a module mod still fail L16 (the exemption is for the clone only)", () => {
  fails({ "mods/sh-files/files-view.js": MAIN + 'export const a = (div) => div().id("go").h(28).px(9).rounded_full().on_click(() => {});\n' },
    /mods\/sh-files\/files-view\.js/, /button|pill/i);
});

test("AC-C-LSB-1 the shipped color marks of spaces.js pass in sh-side, a hex in main.js fails", () => {
  passes(withSide({ "mods/sh-side/spaces.js": MAIN + 'export const marks = ["#1b8a7e", "#c8653a", "#3f74d9", "#7461e0", "#2f8f55", "#c24f84", "#1b1b1b", "#ffffff"];\n' }));
  fails(withSide({ "mods/sh-side/main.js": MAIN + 'export const ink = "#123456";\n' }), /mods\/sh-side\/main\.js/, /hex/i);
  fails(withSide({ "mods/sh-side/spaces.js": MAIN + 'export const ink = "#123456";\n' }), /mods\/sh-side\/spaces\.js/, /hex/i);
});

test("AC-C-LSB-1 R12: an alpha-glue line byte-identical to the shipped sheet-side line passes, a changed one fails", () => {
  const line = 'export const tint = (t) => t.blocked + "26";';
  const shipped = { "mods/sheet-side/main.js": MAIN + line + "\n" };
  const same = lintWithHome(withSide({ "mods/sh-side/main.js": MAIN + line + "\n" }), shipped);
  assert.equal(same.code, 0, `the shipped line must be exempt, lint said:\n${same.out}`);
  const changed = lintWithHome(withSide({ "mods/sh-side/main.js": MAIN + line.replace("26", "40") + "\n" }), shipped);
  assert.notEqual(changed.code, 0, "a changed alpha-glue line must fail");
  assert.match(changed.out, /mods\/sh-side\/main\.js/);
  assert.match(changed.out, /alpha/i);
});

test("AC-C-LSB-1 sh-side may share a file name with sh-tabs (the byName rule skips the two clones)", () => {
  passes(withSide({
    "mods/sh-side/sidebar.js": MAIN + "export const side = 1;\n",
    "mods/sh-tabs/sidebar.js": MAIN + "export const tabs = 1;\n",
  }));
});

test("AC-MOD-1 a layout that names sh-side with no mods/sh-side folder fails and names the mod (the solo home must carry it)", () => {
  fails({ "layouts/slate-herdr.json": json(sideLayout()) }, /sh-side/);
});

test("AC-C-LSB-1 the real mods/sh-side files pass lint in a clean fixture", () => {
  if (!existsSync(repo("mods/sh-side"))) throw new Error("mods/sh-side does not exist yet (the orchestrator runs mod.clone sheet-side, U8)");
  const files = {};
  for (const n of readdirSync(repo("mods/sh-side"))) {
    if (n === "jsconfig.json") continue;
    files[`mods/sh-side/${n}`] = readFileSync(repo(`mods/sh-side/${n}`), "utf8");
  }
  assert.ok(files["mods/sh-side/main.js"], "mods/sh-side/main.js exists");
  passes({ "layouts/slate-herdr.json": json(sideLayout()), ...files });
});
