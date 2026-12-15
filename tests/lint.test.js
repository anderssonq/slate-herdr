// scripts/lint.js is run as a child process on small fixture repos under the temp folder (never on the real tree).
// The fixture holds a copy of the real scripts/lint.js, so the root is the same whether lint reads its own
// location or the working folder. One seeded fault per rule; the critical rules (L8, L10, L11, L12) live in
// critical-lint-guards.test.js.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { MAIN, PANEL, TOKENS, fails, fixture, json, layoutOf, lint, passes, theme, withLayout } from "./support/lint-fixture.js";

test("AC-LINT-1 a clean fixture repo passes (exit 0)", () => passes({}));

// L1
test("AC-LINT-2 L1 a .json that does not parse fails and names the file", () => {
  fails({ "mods/sh-files/mod.json": "{ not json" }, /mods\/sh-files\/mod\.json/, /json/i);
});
test("AC-LINT-2 L1 a .js with a syntax error fails and names the file", () => {
  fails({ "mods/sh-files/main.js": "export const = ;\n" }, /mods\/sh-files\/main\.js/, /syntax/i);
});

// L2
test("AC-LINT-2 L2 a duplicate layout node id fails and names the id", () => {
  const dup = [...layoutOf().children, { id: "rail", type: "block", content: { mod: "sh-rail" } }];
  fails(withLayout({ children: dup }), /rail/, /duplicate|unique/i);
});
test("AC-LINT-2 L2 an option key that breaks the key regex fails and names the key", () => {
  const o = layoutOf().options;
  fails(withLayout({ options: { ...o, "Bad-Key": { ...o.glass } } }), /Bad-Key/);
});
test("AC-LINT-2 L2 an option with fewer than 2 choices fails", () => {
  const o = layoutOf().options;
  fails(withLayout({ options: { glass: { ...o.glass, choices: [{ value: "on", label: "On" }], set: {} } } }), /glass/, /choices/i);
});
test("AC-LINT-2 L2 an option with more than 6 choices fails", () => {
  const o = layoutOf().options;
  const choices = Array.from({ length: 7 }, (_, i) => ({ value: `v${i}`, label: `V${i}` }));
  fails(withLayout({ options: { glass: { ...o.glass, default: "v0", choices, set: {} } } }), /glass/, /choices/i);
});
test("AC-LINT-2 L2 an option default that is not a choice value fails", () => {
  const o = layoutOf().options;
  fails(withLayout({ options: { glass: { ...o.glass, default: "maybe" } } }), /glass/, /default/i);
});
test("AC-LINT-2 L2 an option set patch for an unknown node id fails and names the id", () => {
  const o = layoutOf().options;
  fails(withLayout({ options: { glass: { ...o.glass, set: { off: { "ghost-node": { background: "chrome" } } } } } }), /ghost-node/);
});

// L3
test("AC-LINT-2 L3 a block that names a mod with no folder fails and names the mod", () => {
  const children = [...layoutOf().children, { id: "extra", type: "block", content: { mod: "sh-ghost" } }];
  fails(withLayout({ children }), /sh-ghost/, /mod/i);
});
test("AC-LINT-2 L3 a pane header mod with no folder fails", () => {
  const children = layoutOf().children.map((c) => (c.id === "main" ? { ...c, content: { tab: "active", pane: { header: { content: { mod: "sh-ghost" } } } } } : c));
  fails(withLayout({ children }), /sh-ghost/);
});
test("AC-LINT-2 L3 a keys.json command of a mod with no folder fails and names the mod", () => {
  fails({ "keys.json": json({ "layout:slate-herdr": { "cmd-shift-e": "sh-ghost.files" } }) }, /sh-ghost/, /keys\.json/);
});
test("AC-LINT-1 L3 shipped mods (sheet-side, sheet-pane, menu, toast) are accepted without a folder", () => {
  const children = [...layoutOf().children, { id: "m", type: "block", content: { mod: "menu" } }, { id: "t", type: "block", content: { mod: "toast" } }];
  passes(withLayout({ children }));
});

// L4
test("AC-LINT-2 L4 a root theme name without a themes/<name>.json fails and names it", () => {
  fails(withLayout({ theme: { dark: "ghost_theme", light: "slate_herdr_light" } }), /ghost_theme/);
});
test("AC-LINT-2 L4 a theme file with an alpha hex (8 digits) fails", () => {
  fails({ "themes/slate_herdr.json": json(theme({ colors: { canvas: "#14120BBD" } })) }, /themes\/slate_herdr\.json/, /rrggbb|alpha|hex/i);
});
test("AC-LINT-2 L4 a theme file with 15 ansi colors fails", () => {
  fails({ "themes/slate_herdr.json": json(theme({ ansi: theme().ansi.slice(0, 15) })) }, /themes\/slate_herdr\.json/, /ansi/i);
});
test("AC-LINT-5 L4 a root preview path that does not exist fails and says preview", () => {
  fails({ "layouts/slate-herdr.svg": null }, /preview/i, /slate-herdr\.svg/);
});

// L5
test("AC-LINT-3 L5 a hex literal in a mod fails and names the file", () => {
  fails({ "mods/sh-files/main.js": MAIN + 'export const bad = "#3fae6a";\n' }, /mods\/sh-files\/main\.js/, /hex/i);
});
test("AC-LINT-3 L5 a short hex literal in a mod fails", () => {
  fails({ "mods/sh-files/main.js": MAIN + 'export const bad = "#fff";\n' }, /mods\/sh-files\/main\.js/, /hex/i);
});
test("AC-LINT-3 L5 alpha glued to a color string fails", () => {
  fails({ "mods/sh-files/main.js": MAIN + 'export const bad = (t) => t.muted + "26";\n' }, /mods\/sh-files\/main\.js/, /alpha/i);
});
test("AC-LINT-3 L5 the hex allow-list: a shipped literal of the clone sh-tabs passes, another hex there fails", () => {
  passes({ "mods/sh-tabs/main.js": MAIN + 'export const ink = "#000000";\n' });
  fails({ "mods/sh-tabs/main.js": MAIN + 'export const ink = "#123456";\n' }, /mods\/sh-tabs\/main\.js/, /hex/i);
});

// L6
test("AC-MOD-2 L6 a mod copy that differs from lib/ fails and names the file", () => {
  fails({ "mods/sh-files/panel.js": PANEL + "// edited\n" }, /mods\/sh-files\/panel\.js/, /lib\/panel\.js|differs/i);
});
test("AC-MOD-2 L6 a file name in two mods that is not in lib/ fails and names the file", () => {
  fails({ "mods/sh-files/extra.js": "export const x = 1;\n", "mods/sh-rail/extra.js": "export const x = 1;\n" }, /extra\.js/, /lib/i);
});
test("AC-MOD-2 L6 main.js and mod.json differ per mod and are exempt (the clean fixture already differs)", () => {
  passes({ "mods/sh-files/main.js": MAIN + "export const only = 'files';\n" });
});
test("AC-MOD-2 L6 a lib/ copy that differs from its hash in scripts/upstream.json fails (assumed shape: { \"<file>\": \"<sha256>\" })", () => {
  const text = "export const notes = 1;\n";
  const sha = (s) => createHash("sha256").update(s).digest("hex");
  passes({ "lib/notes.js": text, "scripts/upstream.json": json({ "notes.js": sha(text) }) });
  fails({ "lib/notes.js": text, "scripts/upstream.json": json({ "notes.js": sha("another text") }) }, /notes\.js/, /upstream/i);
});

// L7
test("AC-MOD-2 L7 an import with ../ that leaves the mod folder fails and names the file", () => {
  fails({ "mods/sh-files/main.js": MAIN + 'import { x } from "../sh-rail/main.js";\n' }, /mods\/sh-files\/main\.js/, /import/i);
});
test("AC-MOD-2 L7 an import path that names another mod folder fails", () => {
  fails({ "mods/sh-files/main.js": MAIN + 'import { x } from "mods/sh-rail/main.js";\n' }, /mods\/sh-files\/main\.js/, /import/i);
});
test("AC-MOD-2 L7 an import of a sibling file in the same mod folder passes", () => {
  passes({ "mods/sh-files/main.js": MAIN + 'import { routeModule } from "./panel.js";\nexport const r = routeModule;\n' });
});

// L9
test("AC-LINT-3 L9 theme names outside the closed list fail: red, green, yellow, success, danger, warning, error", () => {
  for (const name of ["red", "green", "yellow", "success", "danger", "warning", "error"]) {
    fails({ "mods/sh-files/main.js": MAIN + `export const bad = (t) => t.${name};\n` }, /mods\/sh-files\/main\.js/, new RegExp(name));
  }
});
test("AC-LINT-3 L9 t.background and ansi<N> fail in a mod (background is CLEAR under glass)", () => {
  fails({ "mods/sh-files/main.js": MAIN + "export const bad = (t) => t.background;\n" }, /mods\/sh-files\/main\.js/, /background/);
  fails({ "mods/sh-files/main.js": MAIN + "export const bad = (t) => t.ansi4;\n" }, /mods\/sh-files\/main\.js/, /ansi/);
});
test("AC-LINT-3 L9 theme().<name> outside the closed list fails too", () => {
  fails({ "mods/sh-files/main.js": 'import { theme } from "herdr";\nexport const bad = () => theme().green;\n' }, /mods\/sh-files\/main\.js/, /green/);
});
test("AC-LINT-3 L9 link fails outside the two sh-vault files and passes in mods/sh-vault/palette.js", () => {
  fails({ "mods/sh-files/main.js": MAIN + "export const bad = (t) => t.link;\n" }, /mods\/sh-files\/main\.js/, /link/);
  passes({
    "mods/sh-vault/main.js": MAIN, "mods/sh-vault/mod.json": json({ name: "sh-vault" }),
    "mods/sh-vault/palette.js": "export const wiki = (t) => t.link;\n",
  });
});
test("AC-LINT-1 L9 every closed name (canvas, surface, raised, muted, accent_foreground, ...) is accepted", () => {
  const names = ["canvas", "chrome", "surface", "popover", "raised", "hover", "selected", "border", "input", "muted", "dim", "accent", "accent_foreground", "solid", "solid_foreground", "ring", "working", "blocked", "done", "idle", "unknown", "foreground", "selection", "cursor"];
  passes({ "mods/sh-files/main.js": MAIN + names.map((n) => `export const c_${n} = (t) => t.${n};\n`).join("") });
});

// L13
test("AC-LINT-2 L13 QuickJS globals fail: structuredClone(, Intl., localeCompare(", () => {
  for (const [src, word] of [["structuredClone(x)", /structuredClone/], ["new Intl.NumberFormat()", /Intl/], ['"a".localeCompare("b")', /localeCompare/]]) {
    fails({ "mods/sh-files/main.js": MAIN + `export const bad = () => ${src};\n` }, /mods\/sh-files\/main\.js/, word);
  }
});
test("AC-LINT-2 L13 window.paint_path fails unless it goes through globalThis", () => {
  fails({ "mods/sh-files/main.js": MAIN + "export const bad = (p) => window.paint_path(p);\n" }, /mods\/sh-files\/main\.js/, /paint_path/);
  passes({ "mods/sh-files/main.js": MAIN + "export const ok = (p) => globalThis.window.paint_path(p);\n" });
});

// L14
test("AC-LINT-2 L14 a pure file that imports herdr, gpui-kit or gpui-base fails (badge.js, *-model.js, lib/*.js)", () => {
  for (const [file, imp] of [
    ["mods/sh-rail/badge.js", 'import { exec } from "herdr";'],
    ["mods/sh-files/files-model.js", 'import { div } from "gpui-kit";'],
    ["mods/sh-files/search.js", 'import { div } from "gpui-base";'],
  ]) fails({ [file]: `${imp}\nexport const x = 1;\n` }, new RegExp(file.replace(/[./]/g, "\\$&")), /pure|import/i);
  fails({ "lib/panel.js": 'import { exec } from "herdr";\n' + PANEL, "mods/sh-rail/panel.js": 'import { exec } from "herdr";\n' + PANEL, "mods/sh-files/panel.js": 'import { exec } from "herdr";\n' + PANEL }, /panel\.js/, /pure|import/i);
});
test("AC-LINT-1 L14 main.js and ui.js may import herdr and gpui-kit", () => {
  passes({ "mods/sh-files/ui.js": 'import { div } from "gpui-kit";\nexport const x = div;\n', "mods/sh-files/main.js": MAIN + 'import { exec } from "herdr";\nexport const run = exec;\n' });
});

// L15
test("AC-LINT-2 L15 an absolute home path in .js, .json or .md fails and names the file", () => {
  const home = homedir();
  fails({ "mods/sh-files/main.js": MAIN + `export const bad = "${home}/Software/x";\n` }, /mods\/sh-files\/main\.js/, /home|absolute/i);
  fails({ "mods/sh-files/mod.json": json({ name: "sh-files", path: `${home}/x` }) }, /mods\/sh-files\/mod\.json/, /home|absolute/i);
  fails({ "README.md": `Install from ${home}/Software\n` }, /README\.md/, /home|absolute/i);
});
test("AC-LINT-1 L15 a home path under .spec/ is skipped", () => {
  passes({ ".spec/notes.md": `Notes: ${homedir()}/Software\n` });
});

// R20: the code rules (L5, L9, L10, L11, L12, L14) skip an unchanged Herdsidian copy: a mod or lib file whose
// sha256 equals its scripts/upstream.json entry. New code is never exempt, and the copy check still applies.
const COPY = "export const a = (t) => t.pasted;\nexport const b = (fs, p) => fs.unlinkSync(p);\n";
const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const copyOf = (text, upstream) => ({
  "lib/send.js": text, "mods/sh-files/send.js": text,
  "scripts/upstream.json": json(upstream),
});
test("AC-LINT-1 R20 an unchanged upstream copy (sha256 listed in upstream.json) skips the code rules and passes", () => {
  passes(copyOf(COPY, { "send.js": sha256(COPY) }));
});
test("AC-LINT-2 R20 a copy changed by one byte fails on the copy check (upstream hash) and on the code rule", () => {
  fails(copyOf(COPY + " ", { "send.js": sha256(COPY) }), /upstream/i, /send\.js/, /pasted|unlink/);
});
test("AC-LINT-2 R20 the same content in a file that is not in upstream.json fails on the code rules (new code is never exempt)", () => {
  fails(copyOf(COPY, {}), /send\.js/, /unlink/, /pasted/);
});

// R21: L12 targets delete calls and commands, not the bare word.
test("AC-CHG-7 R21 the word unlink or rm as plain data (an event type, a label) passes", () => {
  passes({ "mods/sh-files/main.js": MAIN + 'export const ev = { type: "unlink" };\nexport const kinds = ["unlink", "rename"];\nexport const label = "rm";\n' });
});
test("AC-CHG-7 R21 delete calls and commands still fail: unlink(p), fs.unlinkSync(p), rmSync(p), exec rm, [rm, -rf], a shell string", () => {
  for (const src of [
    "export const bad = (p) => unlink(p);",
    "export const bad = (fs, p) => fs.unlinkSync(p);",
    'import { rmSync } from "node:fs";\nexport const bad = (p) => rmSync(p);',
    'export const bad = (exec, p) => exec("rm", ["-rf", p]);',
    'export const bad = (p) => ["rm", "-rf", p];',
    'export const bad = "rm -rf x";',
  ]) fails({ "mods/sh-files/main.js": MAIN + src + "\n" }, /mods\/sh-files\/main\.js/, /unlink|\brm/);
});

// R24: more delete shapes that L12 must catch, with the data cases still passing.
test("AC-CHG-7 R24 an argv rm with no flag, a shell rm or unlink, find -exec rm, fs.rm(p, opts) and rm(p) fail", () => {
  for (const src of [
    'export const bad = (p) => ["rm", p];',
    "export const bad = (exec, p) => exec(\"sh\", [\"-c\", 'rm \"$1\"', \"sh\", p]);",
    "export const bad = (exec, p) => exec(\"sh\", [\"-c\", 'unlink \"$1\"', \"sh\", p]);",
    'export const bad = "find . -exec rm {} \\\\;";',
    "export const bad = (fs, p) => fs.rm(p, { recursive: true });",
    "export const bad = (rm, p) => rm(p);",
  ]) fails({ "mods/sh-files/main.js": MAIN + src + "\n" }, /mods\/sh-files\/main\.js/, /unlink|\brm|delete/i);
});
test("AC-CHG-7 R24 data and prose still pass: type unlink, [unlink, rename], label rm, the word remove", () => {
  passes({ "mods/sh-files/main.js": MAIN + [
    'export const ev = { type: "unlink" };',
    'export const kinds = ["unlink", "rename"];',
    'export const label = "rm";',
    'export const text = "Remove the file from the list, then confirm.";',
    "export const remove = (list, x) => list.filter((y) => y !== x);",
  ].join("\n") + "\n" });
});

// R36 (L17): a named import from a runtime module must be an export of that module's `declare module` block in the
// .d.ts files of HERDR_APP_HOME (default ~/.config/herdr-app). A fake home with a small .d.ts is used here.
const fakeHome = mkdtempSync(join(tmpdir(), "slate-herdr-home-"));
after(() => rmSync(fakeHome, { recursive: true, force: true }));
writeFileSync(join(fakeHome, "gpui-kit.d.ts"), [
  'declare module "gpui-kit" {', "  export function div(): unknown;", "}",
  'declare module "gpui-base" {', "  export function v_resizable(id: string): unknown;", "  export function h_resizable(id: string): unknown;", "}",
  "",
].join("\n"));
writeFileSync(join(fakeHome, "herdr.d.ts"), [
  // As the real herdr.d.ts: no `declare module "herdr"` block, the top-level exports are the module "herdr".
  "export function theme(): Record<string, string>;", "export function exec(cmd: string): unknown;", "",
].join("\n"));
const lintL17 = (src) => {
  const dir = fixture({ "mods/sh-files/main.js": MAIN + src + "\n" });
  const r = spawnSync(process.execPath, ["scripts/lint.js"], { cwd: dir, encoding: "utf8", env: { ...process.env, HERDR_APP_HOME: fakeHome } });
  return { code: r.status, out: `${r.stderr}\n${r.stdout}` };
};
test("AC-LINT-2 R36 L17 a name imported from the wrong runtime module fails and names the module that exports it", () => {
  const r = lintL17('import { v_resizable } from "gpui-kit";\nexport const x = v_resizable;');
  assert.notEqual(r.code, 0, "lint should fail on v_resizable imported from gpui-kit");
  assert.match(r.out, /mods\/sh-files\/main\.js/);
  assert.match(r.out, /v_resizable/);
  assert.match(r.out, /gpui-base/);
});
test("AC-LINT-1 R36 L17 the same name imported from the module that exports it passes", () => {
  const r = lintL17('import { v_resizable } from "gpui-base";\nimport { div } from "gpui-kit";\nexport const x = [v_resizable, div];');
  assert.equal(r.code, 0, `lint should pass, it said:\n${r.out}`);
});
test("AC-LINT-2 R36 L17 a name that no module exports fails and names it", () => {
  const r = lintL17('import { no_such_fn } from "gpui-kit";\nexport const x = no_such_fn;');
  assert.notEqual(r.code, 0, "lint should fail on an unknown import name");
  assert.match(r.out, /mods\/sh-files\/main\.js/);
  assert.match(r.out, /no_such_fn/);
});
test("AC-LINT-2 R36 L17 an unknown name from herdr fails, and an aliased known name (exec as run) passes", () => {
  const bad = lintL17('import { nope } from "herdr";\nexport const x = nope;');
  assert.notEqual(bad.code, 0, "lint should fail on an unknown herdr import");
  assert.match(bad.out, /nope/);
  const ok = lintL17('import { exec as run } from "herdr";\nexport const x = run;');
  assert.equal(ok.code, 0, `lint should pass, it said:\n${ok.out}`);
});

// R43 (L18): every icon path mods/<mod>/<name>.svg that a mod or lib file draws must exist in that mod folder.
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>\n';
test("AC-LINT-2 R43 L18 a literal icon path whose file is missing fails and names the mod and the file", () => {
  const src = 'export const icon = "mods/sh-files/folder.svg";\n';
  fails({ "mods/sh-files/main.js": MAIN + src }, /sh-files/, /folder\.svg/);
  passes({ "mods/sh-files/main.js": MAIN + src, "mods/sh-files/folder.svg": SVG });
});
test("AC-LINT-2 R43 L18 a template icon path in a mod file is checked too", () => {
  const src = "export const icon = (name) => `mods/sh-files/${name}.svg`;\nexport const one = `mods/sh-files/file.svg`;\n";
  fails({ "mods/sh-files/main.js": MAIN + src }, /sh-files/, /file\.svg/);
});
const SECTION = [
  "export const sectionHeader = (module, open) => open",
  "  ? `mods/sh-${module}/chevron-down.svg`",
  "  : `mods/sh-${module}/chevron-right.svg`;",
  "",
].join("\n");
const CALLS = 'import { sectionHeader } from "./ui.js";\nexport const h = sectionHeader("files", true);\n';
const sectionFiles = (extra = {}) => ({
  "lib/ui.js": SECTION, "mods/sh-files/ui.js": SECTION, "mods/sh-rail/ui.js": SECTION,
  "mods/sh-files/main.js": MAIN + CALLS, ...extra,
});
test("AC-LINT-2 R43 L18 the sectionHeader chevrons are resolved per mod that calls it: a missing chevron fails naming mod and file", () => {
  fails(sectionFiles({ "mods/sh-files/chevron-down.svg": SVG }), /sh-files/, /chevron-right\.svg/);
  fails(sectionFiles({ "mods/sh-files/chevron-right.svg": SVG }), /sh-files/, /chevron-down\.svg/);
});
test("AC-LINT-1 R43 L18 with both chevrons in the calling mod lint passes, and a mod that never calls sectionHeader needs none", () => {
  passes(sectionFiles({ "mods/sh-files/chevron-down.svg": SVG, "mods/sh-files/chevron-right.svg": SVG }));
});

// L11 judges force flags only in a git push argv or in shell text with git ... push.
test("AC-GIT-5 L11 a -f that is not a git push (stat -f, ls -f) passes", () => {
  passes({ "mods/sh-files/main.js": MAIN + [
    "export const a = \"stat -f '%m' x\";",
    'export const b = (p) => ["stat", "-f", "%m", p];',
    'export const c = "ls -f";',
  ].join("\n") + "\n" });
});
test("AC-GIT-5 L11 a force flag in a git push argv or shell text still fails", () => {
  for (const src of [
    'export const bad = ["push", "-f"];',
    'export const bad = "git push -f origin";',
    'export const bad = (r) => ["-C", r, "push", "--force"];',
    'export const bad = (r) => ["-C", r, "push", "--force-with-lease"];',
  ]) fails({ "mods/sh-files/main.js": MAIN + src + "\n" }, /mods\/sh-files\/main\.js/, /force|-f|\+|push/i);
});

// R52 (L19): a fork (lib/note-actions.js, note-fs.js, note-prompt.js) equals its upstream file (actions.js, vault-io.js,
// note-name.js) except the lines that import or re-export from a module. lib/notes-io.js is a selection of io.js,
// not a whole-file copy with changed imports, so it is not a fork pair and is not tested here.
const FORKS = [["note-actions.js", "actions.js"], ["note-fs.js", "vault-io.js"], ["note-prompt.js", "note-name.js"]];
const upstreamText = (dep) => `import { a } from "${dep}";\nexport { a } from "${dep}";\nexport const x = 1;\nexport const y = 2;\n`;
test("AC-LINT-1 R52 L19 a fork that differs from its upstream only in import and re-export lines passes", () => {
  for (const [fork, up] of FORKS) passes({ [`lib/${up}`]: upstreamText("./context.js"), [`lib/${fork}`]: upstreamText("./agent-send.js") });
});
test("AC-LINT-2 R52 L19 a fork with any other changed line fails and names the fork and its upstream", () => {
  for (const [fork, up] of FORKS) {
    fails({ [`lib/${up}`]: upstreamText("./context.js"), [`lib/${fork}`]: upstreamText("./agent-send.js").replace("x = 1", "x = 3") },
      new RegExp(`lib/${fork.replace(".", "\\.")}`), new RegExp(`${up.replace(".", "\\.")}`));
  }
});
test("AC-LINT-2 R52 L19 a fork whose upstream file is missing fails and names both", () => {
  for (const [fork, up] of FORKS) {
    fails({ [`lib/${fork}`]: upstreamText("./agent-send.js") }, new RegExp(`lib/${fork.replace(".", "\\.")}`), new RegExp(up.replace(".", "\\.")), /missing|upstream/i);
  }
});

// AC-B4-THEME L9: the diff_* theme names are allowed only in the two diff views.
test("AC-B4-THEME-4 L9 diff_add, diff_del, diff_add_bg, diff_del_bg pass in the two diff views and fail in any other mod file", () => {
  const names = ["diff_add", "diff_del", "diff_add_bg", "diff_del_bg"];
  const use = names.map((n) => `export const c_${n} = (t) => t.${n};`).join("\n") + "\n";
  passes({
    "mods/sh-changes/main.js": MAIN, "mods/sh-changes/mod.json": json({ name: "sh-changes" }),
    "mods/sh-changes/changes-diff-view.js": use,
    "mods/sh-git/main.js": MAIN, "mods/sh-git/mod.json": json({ name: "sh-git" }),
    "mods/sh-git/git-detail-view.js": use,
  });
  for (const n of names) {
    fails({ "mods/sh-files/main.js": MAIN + `export const bad = (t) => t.${n};\n` }, /mods\/sh-files\/main\.js/, new RegExp(n));
    fails({ "mods/sh-changes/main.js": MAIN + `export const bad = (t) => t.${n};\n`, "mods/sh-changes/mod.json": json({ name: "sh-changes" }) }, /mods\/sh-changes\/main\.js/, new RegExp(n));
  }
});
test("AC-LINT-3 the status-color ban still holds in the two diff views", () => {
  for (const [file, mod] of [["mods/sh-changes/changes-diff-view.js", "sh-changes"], ["mods/sh-git/git-detail-view.js", "sh-git"]]) {
    for (const name of ["red", "green", "success", "background"]) {
      fails({ [`mods/${mod}/main.js`]: MAIN, [`mods/${mod}/mod.json`]: json({ name: mod }), [file]: `export const bad = (t) => t.${name};\n` },
        new RegExp(file.replace(/[./]/g, "\\$&")), new RegExp(name));
    }
  }
});

// R22: a copy mismatch must not invite the author to edit the manifest.
test("AC-LINT-2 R22 the upstream mismatch text names the file and does not tell the author to update upstream.json", () => {
  const text = "export const notes = 1;\n";
  const r = lint({ "lib/notes.js": text, "scripts/upstream.json": json({ "notes.js": "0".repeat(64) }) });
  assert.notEqual(r.code, 0, "lint should fail on a hash mismatch");
  assert.match(r.out, /notes\.js/);
  assert.match(r.out, /upstream/i);
  assert.doesNotMatch(r.out, /\b(update|edit|change|fix|regenerate|rewrite)\b[^\n]*upstream\.json/i, `the text invites a manifest edit:\n${r.out}`);
  assert.doesNotMatch(r.out, /upstream\.json[^\n]*\b(update|edit|regenerate)\b/i, `the text invites a manifest edit:\n${r.out}`);
});
