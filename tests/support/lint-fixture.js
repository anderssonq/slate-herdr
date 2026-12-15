// The one clean fixture repo for the lint tests. scripts/lint.js is run as a child process on a copy of it under
// the temp folder (never on the real tree). The fixture holds a copy of the real scripts/lint.js, so the root is
// the same whether lint reads its own location or the working folder.
import { after } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const realLint = fileURLToPath(new URL("../../scripts/lint.js", import.meta.url));
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

export const json = (v) => JSON.stringify(v, null, 2) + "\n";
export const theme = (over = {}) => ({
  background: "#1B1913", foreground: "#EDECEC", selection: "#2D2B26", cursor: "#EDECEC",
  ansi: Array.from({ length: 16 }, (_, i) => `#${String(i).padStart(2, "0")}1a2b`),
  colors: { canvas: "#14120B", surface: "#1B1913", border: "#2E2C26" },
  ...over,
});
export const TOKENS = 'export const CLEAR = "#00000000";\nexport const COLORS = ["canvas", "chrome", "surface", "popover", "raised", "hover", "selected", "border", "input", "muted", "dim", "accent", "accent_foreground", "solid", "solid_foreground", "ring", "working", "blocked", "done", "idle", "unknown", "foreground", "selection", "cursor"];\n';
export const PANEL = "export const routeModule = () => [];\n";
export const MAIN = 'import { theme } from "herdr";\nexport const color = () => theme().muted;\n';

export const layoutOf = (over = {}) => ({
  id: "root", type: "row", theme: { dark: "slate_herdr", light: "slate_herdr_light" }, preview: "layouts/slate-herdr.svg",
  options: {
    glass: {
      kind: "choice", label: "Window glass", description: "d", default: "on",
      choices: [{ value: "on", label: "On" }, { value: "off", label: "Off" }],
      set: { off: { rail: { background: "chrome" } } },
    },
  },
  children: [
    { id: "tabs", type: "block", content: { mod: "sh-tabs" } },
    { id: "main", type: "block", content: { tab: "active", pane: { header: { content: { mod: "sheet-pane" } } } } },
    { id: "spaces", type: "block", content: { mod: "sheet-side", props: { part: "spaces" } } },
    { id: "side-body", type: "stack", active: "files", children: [{ id: "files", type: "block", content: { mod: "sh-files" } }] },
    { id: "rail", type: "block", content: { mod: "sh-rail" } },
  ],
  ...over,
});

// A clean fixture repo: it must pass. `files` overrides or adds files (a string is written, null leaves it out).
export const BASE = () => ({
  "layouts/slate-herdr.json": json(layoutOf()),
  "layouts/slate-herdr.svg": "<svg xmlns=\"http://www.w3.org/2000/svg\"/>\n",
  "themes/slate_herdr.json": json(theme()),
  "themes/slate_herdr_light.json": json(theme({ background: "#FBFBFB" })),
  "keys.json": json({ "layout:slate-herdr": { "cmd-shift-e": "sh-rail.files" } }),
  "scripts/upstream.json": "{}\n",
  "lib/panel.js": PANEL,
  "lib/tokens.js": TOKENS,
  "mods/sh-rail/main.js": MAIN, "mods/sh-rail/mod.json": json({ name: "sh-rail" }),
  "mods/sh-rail/panel.js": PANEL, "mods/sh-rail/tokens.js": TOKENS,
  "mods/sh-files/main.js": MAIN + "export const files = 1;\n", "mods/sh-files/mod.json": json({ name: "sh-files" }),
  "mods/sh-files/panel.js": PANEL, "mods/sh-files/tokens.js": TOKENS,
  "mods/sh-tabs/main.js": MAIN, "mods/sh-tabs/mod.json": json({ name: "sh-tabs" }),
});

export function fixture(files = {}) {
  assert.ok(existsSync(realLint), "scripts/lint.js is missing (task A3 writes it)");
  const dir = mkdtempSync(join(tmpdir(), "slate-herdr-lint-"));
  dirs.push(dir);
  for (const [rel, text] of Object.entries({ ...BASE(), ...files })) {
    if (text === null) continue;
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  mkdirSync(join(dir, "scripts"), { recursive: true });
  copyFileSync(realLint, join(dir, "scripts/lint.js"));
  return dir;
}

export const lint = (files) => {
  const dir = fixture(files);
  const r = spawnSync(process.execPath, ["scripts/lint.js"], { cwd: dir, encoding: "utf8" });
  return { code: r.status, out: `${r.stderr}\n${r.stdout}` };
};
export const passes = (files) => {
  const r = lint(files);
  assert.equal(r.code, 0, `lint should pass, it said:\n${r.out}`);
};
// Lint must exit non-zero and name the fault: every pattern must show in the output.
export const fails = (files, ...patterns) => {
  const r = lint(files);
  assert.notEqual(r.code, 0, "lint should fail on the seeded fault but exited 0");
  for (const p of patterns) assert.match(r.out, p, `lint output does not name the fault (${p}):\n${r.out}`);
};
export const withLayout = (over) => ({ "layouts/slate-herdr.json": json(layoutOf(over)) });
