// Wave B2 Files, pure model (task B2-7): AC-B2-FILES-1 (nextPlace), 2 (language map, syntax colors), 3, 4, 10 (menus), 9 (hit range),
// 14 (rename name rules), 16 (relative path). Written from the spec; mods/sh-files/files-model.js must export (contract for the code author):
//   nextPlace(current, located, focus) -> the place to show. current/located = { key, cwd, on, space, remote }; focus = focused().
//     current null -> located. Same key -> current. A space change -> located. A new folder is followed only when the focus is a terminal
//     (focus.terminal not null); a focus that is not a terminal (a click in a mod: pane/terminal/cwd null) keeps `current` (same object).
//   syntaxOf(t, dark) -> { keyword, string, comment, function, type, number, constant, variable, operator, punctuation, boolean,
//     "string.escape" } as concrete theme colors: comment code_comment, keyword/boolean/type code_keyword, string code_string,
//     number/constant/function/variable code_number, operator code_comment; a color under 4.5:1 against cardFill(t, dark) becomes foreground.
//   treeMenu({ row, root, remote }) -> { items, texts, target }; row = { path (relative, "" = root), dir, root? }.
//     items = [{ id, label, disabled, local }]; ids: new-file, copy-path, copy-relative, rename, delete. texts = what the local rows copy.
//   previewMenu({ value, range, abs, root }) -> { items, texts }; ids: copy, copy-path, copy-relative.
//   copyRelativeText({ root, path }) -> path below the root, no leading "/" or "./" (path may be relative or absolute).
//   hitRange(text, line) -> { start, end } (UTF-16, end before the newline) or null.
//   renameError({ name, current, siblings }) -> reason in words or null. siblings = names in the folder, the item itself included.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { themeOf } from "./support/themes.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const model = () => load("mods/sh-files/files-model.js");
const need = (m, name) => { assert.equal(typeof m[name], "function", `files-model.js exports ${name}`); return m[name]; };

// ---- AC-B2-FILES-1: the folder follows a terminal, not a click in the mod (R34, G5) ----
const place = (cwd, space = "s1", on = null) => ({ cwd, on, space, remote: on != null, key: JSON.stringify([cwd, on]) });
const TERMINAL = { space: "s1", tab: "t1", pane: "p2", terminal: "t2", shown: null, agent: null, cwd: "/work/other" };
const MOD_CLICK = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: null };

test("AC-B2-FILES-1 nextPlace: the first place is the located one", async () => {
  const nextPlace = need(await model(), "nextPlace");
  const located = place("/work/proj");
  assert.equal(nextPlace(null, located, TERMINAL), located);
});

test("AC-B2-FILES-1 nextPlace: the same folder keeps the current place (the tree and the preview are not reset)", async () => {
  const nextPlace = need(await model(), "nextPlace");
  const current = place("/work/proj");
  assert.equal(nextPlace(current, place("/work/proj"), TERMINAL), current);
});

test("AC-B2-FILES-1 nextPlace: a terminal in another folder of the same space moves the tree there", async () => {
  const nextPlace = need(await model(), "nextPlace");
  const located = place("/work/other");
  assert.equal(nextPlace(place("/work/proj"), located, TERMINAL), located);
});

test("AC-B2-FILES-1 nextPlace: a focus that is not a terminal (a click inside the mod) keeps the current place, so the click does not reset the tree", async () => {
  const nextPlace = need(await model(), "nextPlace");
  const current = place("/work/proj");
  assert.equal(nextPlace(current, place("/work/other"), MOD_CLICK), current);
  assert.equal(nextPlace(current, place("/work/other"), null), current);
});

test("AC-B2-FILES-1 nextPlace: a space change switches even when the focus is not a terminal", async () => {
  const nextPlace = need(await model(), "nextPlace");
  const located = place("/work/other", "s2");
  assert.equal(nextPlace(place("/work/proj", "s1"), located, MOD_CLICK), located);
});

// ---- AC-B2-FILES-2: language map, syntax colors ----
test("AC-B2-FILES-2 languageOf maps the grammars Herdr lacks as Herdsidian does (ts to js, scss to css, vue to html, toml to yaml)", async () => {
  const { languageOf } = await load("mods/sh-files/files-tree.js");
  for (const [file, lang] of [["a.ts", "js"], ["src/b.tsx", "js"], ["s.scss", "css"], ["App.vue", "html"], ["Cargo.toml", "yaml"], ["x.js", "js"], ["x.py", "py"], ["Makefile", "txt"]]) {
    assert.equal(languageOf(file), lang, file);
  }
});

const KEYS = ["keyword", "string", "comment", "function", "type", "number", "constant", "variable", "operator", "punctuation", "boolean", "string.escape"];

const lum = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

// R32 (R41, SIDEBAR-SPEC D6): `link` is for Vault wikilinks only. Every syntax color is a color of the theme named in COLORS (never link),
// is readable on the card (4.5:1) and differs from the card fill.
for (const [name, dark] of [["slate_herdr", true], ["slate_herdr_light", false]]) {
  test(`AC-B2-FILES-2 syntaxOf (${name}): every syntax key has a readable color of the theme from COLORS, never link`, async () => {
    const syntaxOf = need(await model(), "syntaxOf");
    const { cardFill, COLORS } = await load("lib/tokens.js");
    const t = themeOf(name);
    const syntax = syntaxOf(t, dark);
    const card = cardFill(t, dark);
    const allowed = COLORS.filter((c) => c !== "link").map((c) => t[c]).filter((v) => typeof v === "string");
    for (const key of KEYS) {
      assert.ok(allowed.includes(syntax[key]), `${key} is a COLORS color other than link: ${syntax[key]}`);
      assert.notEqual(syntax[key], card, `${key} differs from the card fill`);
      assert.ok(contrast(syntax[key], card) >= 4.5, `${key} is readable on the card (4.5:1)`);
    }
  });
}

test("AC-B2-FILES-2 syntaxOf: keywords, strings, variables, functions and comments use distinct rich theme colors", async () => {
  const syntaxOf = need(await model(), "syntaxOf");
  const t = themeOf("slate_herdr");
  const syntax = syntaxOf(t, true);
  assert.equal(syntax.keyword, t.code_keyword);
  assert.equal(syntax.string, t.code_string);
  assert.equal(syntax.variable, t.code_number);
  assert.equal(syntax.function, t.code_number);
  assert.equal(syntax.comment, t.code_comment);
  assert.ok(new Set(KEYS.map((k) => syntax[k])).size >= 5);
  for (const key of ["keyword", "string", "variable", "function", "comment"]) assert.notEqual(syntax[key], t.foreground, key);
});

test("AC-B2-FILES-2 files-model.js has no hex color literal (colors come from theme() at run time, ADR-0003)", () => {
  const src = readFileSync(new URL("mods/sh-files/files-model.js", root), "utf8").replace(/\/\/[^\n]*/g, "");
  assert.doesNotMatch(src, /#[0-9a-fA-F]{6}\b/);
});

// ---- AC-B2-FILES-3, 10: the tree menu ----
const idsOf = (menu) => menu.items.map((i) => i.id);
const byId = (menu, id) => menu.items.find((i) => i.id === id);

test("AC-B2-FILES-10 treeMenu of a file: Copy path, Copy relative path, Rename, Delete (the copies are done by the popup)", async () => {
  const treeMenu = need(await model(), "treeMenu");
  const menu = treeMenu({ row: { path: "src/main.js", dir: false }, root: "/work/proj", remote: false, repo: true, changed: true });
  assert.deepEqual(idsOf(menu), ["open-window", "open-with", "open-changes", "history", "reveal", "new-file", "new-folder", "duplicate", "copy", "paste", "copy-path", "copy-relative", "rename", "delete"]);
  assert.equal(byId(menu, "copy-path").label, "Copy path");
  assert.equal(byId(menu, "copy-relative").label, "Copy relative path");
  assert.match(byId(menu, "rename").label, /^Rename/);
  assert.match(byId(menu, "delete").label, /^Delete/);
  assert.equal(Boolean(byId(menu, "copy-path").local), true);
  assert.equal(Boolean(byId(menu, "copy-relative").local), true);
  assert.equal(Boolean(byId(menu, "rename").local), false);
  assert.equal(Boolean(byId(menu, "delete").local), false);
  assert.ok(menu.items.every((i) => !i.disabled), "nothing is disabled on this Mac in a repo with a change");
  const noRepo = treeMenu({ row: { path: "src/main.js", dir: false }, root: "/work/proj", remote: false, repo: false, changed: false });
  assert.ok(noRepo.items.filter((i) => i.id !== "open-changes").every((i) => !i.disabled), "every row but open-changes stays enabled");
  assert.ok(byId(noRepo, "open-changes").disabled, "open-changes depends on repo and changed");
});

test("AC-B2-FILES-3 AC-B2-FILES-16 treeMenu: Copy path is the absolute path, Copy relative path has no leading / or ./", async () => {
  const treeMenu = need(await model(), "treeMenu");
  const menu = treeMenu({ row: { path: "src/main.js", dir: false }, root: "/work/proj", remote: false });
  assert.equal(menu.texts["copy-path"], "/work/proj/src/main.js");
  assert.equal(menu.texts["copy-relative"], "src/main.js");
});

test("AC-B2-FILES-10 treeMenu of a folder: New file here, Copy path, Copy relative path, Rename, Delete", async () => {
  const treeMenu = need(await model(), "treeMenu");
  const menu = treeMenu({ row: { path: "src", dir: true }, root: "/work/proj", remote: false });
  assert.deepEqual(idsOf(menu), ["open-with", "find", "reveal", "new-file", "new-folder", "duplicate", "copy", "paste", "copy-path", "copy-relative", "rename", "delete"]);
  assert.equal(byId(menu, "new-file").label, "New file here");
  assert.equal(Boolean(byId(menu, "new-file").local), false, "New file here asks the module (a request)");
  assert.equal(menu.texts["copy-relative"], "src");
});

test("AC-B2-FILES-10 treeMenu of the Files root row has no Rename and no Delete", async () => {
  const treeMenu = need(await model(), "treeMenu");
  const menu = treeMenu({ row: { path: "", dir: true, root: true }, root: "/work/proj", remote: false });
  const ids = idsOf(menu);
  assert.ok(ids.includes("new-file") && ids.includes("copy-path"));
  assert.ok(!ids.includes("rename") && !ids.includes("delete"), JSON.stringify(ids));
  assert.equal(menu.texts["copy-path"], "/work/proj");
});

test("AC-B2-FILES-10 treeMenu in a remote space: Rename and Delete are disabled with the reason in words, the copies stay", async () => {
  const treeMenu = need(await model(), "treeMenu");
  for (const row of [{ path: "a.js", dir: false }, { path: "src", dir: true }]) {
    const menu = treeMenu({ row, root: "/work/proj", remote: true });
    for (const id of ["rename", "delete"]) {
      assert.equal(typeof byId(menu, id).disabled, "string", `${id} disabled with a reason`);
      assert.match(byId(menu, id).disabled, /Mac/i);
    }
    assert.ok(!byId(menu, "copy-path").disabled);
  }
});

test("AC-B2-FILES-3 treeMenu names its target: the row path and whether it is a folder", async () => {
  const treeMenu = need(await model(), "treeMenu");
  assert.deepEqual(treeMenu({ row: { path: "src/main.js", dir: false }, root: "/r", remote: false }).target, { path: "src/main.js", dir: false });
  assert.deepEqual(treeMenu({ row: { path: "src", dir: true }, root: "/r", remote: false }).target, { path: "src", dir: true });
});

// ---- AC-B2-FILES-4: the preview menu ----
test("AC-B2-FILES-4 previewMenu: Copy (the selected text), Copy path, Copy relative path", async () => {
  const previewMenu = need(await model(), "previewMenu");
  const menu = previewMenu({ value: "hello world", range: { start: 0, end: 5 }, abs: "/work/proj/src/a.js", root: "/work/proj" });
  assert.deepEqual(idsOf(menu), ["copy", "copy-path", "copy-relative"]);
  assert.equal(byId(menu, "copy").label, "Copy");
  assert.ok(!byId(menu, "copy").disabled);
  assert.equal(menu.texts.copy, "hello");
  assert.equal(menu.texts["copy-path"], "/work/proj/src/a.js");
  assert.equal(menu.texts["copy-relative"], "src/a.js");
  assert.ok(menu.items.every((i) => i.local), "all three are done by the popup");
});

test("AC-B2-FILES-4 previewMenu: Copy is disabled while nothing is selected", async () => {
  const previewMenu = need(await model(), "previewMenu");
  const menu = previewMenu({ value: "hello world", range: { start: 3, end: 3 }, abs: "/work/proj/a.js", root: "/work/proj" });
  assert.ok(byId(menu, "copy").disabled, "disabled");
  assert.ok(!byId(menu, "copy-path").disabled);
});

test("AC-B2-FILES-4 previewMenu: the selection is cut by UTF-16 offsets, so an emoji is kept whole", async () => {
  const previewMenu = need(await model(), "previewMenu");
  const value = "añb😀c";
  const menu = previewMenu({ value, range: { start: 2, end: 5 }, abs: "/r/a.txt", root: "/r" });
  assert.equal(menu.texts.copy, "b😀");
});

// ---- AC-B2-FILES-16: Copy relative path ----
test("AC-B2-FILES-16 copyRelativeText: the path below the root, with no leading / or ./", async () => {
  const copyRelativeText = need(await model(), "copyRelativeText");
  for (const [args, want] of [
    [{ root: "/r", path: "src/main.js" }, "src/main.js"],
    [{ root: "/r", path: "/r/src/main.js" }, "src/main.js"],
    [{ root: "/r/", path: "/r/src/main.js" }, "src/main.js"],
    [{ root: "/r", path: "./src/main.js" }, "src/main.js"],
    [{ root: "/r", path: "top.md" }, "top.md"],
  ]) {
    const text = copyRelativeText(args);
    assert.equal(text, want, JSON.stringify(args));
    assert.ok(!text.startsWith("/") && !text.startsWith("./"));
  }
});

// ---- AC-B2-FILES-9: the hit line ----
test("AC-B2-FILES-9 hitRange: the UTF-16 range of the line, without its newline", async () => {
  const hitRange = need(await model(), "hitRange");
  const text = "one\ntwo\nthree";
  assert.deepEqual(hitRange(text, 1), { start: 0, end: 3 });
  assert.deepEqual(hitRange(text, 2), { start: 4, end: 7 });
  assert.deepEqual(hitRange(text, 3), { start: 8, end: 13 });
  assert.deepEqual(hitRange("😀\nx", 1), { start: 0, end: 2 });
  assert.deepEqual(hitRange("😀\nx", 2), { start: 3, end: 4 });
});

test("AC-B2-FILES-9 hitRange: a line that is not in the file gives null", async () => {
  const hitRange = need(await model(), "hitRange");
  for (const line of [0, -1, 9, 1.5, null, undefined, "2"]) assert.equal(hitRange("one\ntwo", line), null, String(line));
});

// ---- AC-B2-FILES-14: the name rules of Rename ----
const SIBLINGS = ["a.txt", "src", "README.md", "b.txt"];

test("AC-B2-FILES-14 renameError: an empty name, . , .. and a name with / are refused with the words of New file here", async () => {
  const m = await model();
  const renameError = need(m, "renameError");
  for (const name of ["", "   ", ".", "..", "x/y", "/", "../z", "sub/"]) {
    const want = m.newFileError(name, []);
    assert.ok(want, `newFileError refuses ${JSON.stringify(name)}`);
    assert.equal(renameError({ name, current: "a.txt", siblings: SIBLINGS }), want, JSON.stringify(name));
  }
});

test("AC-B2-FILES-14 renameError: a name that exists in the folder is refused, in any letter case, naming it", async () => {
  const renameError = need(await model(), "renameError");
  assert.equal(renameError({ name: "b.txt", current: "a.txt", siblings: SIBLINGS }), "b.txt already exists");
  assert.equal(renameError({ name: "B.TXT", current: "a.txt", siblings: SIBLINGS }), "B.TXT already exists");
  assert.equal(renameError({ name: "src", current: "a.txt", siblings: SIBLINGS }), "src already exists");
});

test("AC-B2-FILES-14 renameError: a fresh name is fine", async () => {
  const renameError = need(await model(), "renameError");
  for (const name of ["c.txt", ".env", "a..b", "my file.md"]) assert.equal(renameError({ name, current: "a.txt", siblings: SIBLINGS }), null, name);
});

test("AC-B2-FILES-14 R33 renameError: a rename that only changes the letter case is refused with the reason in words", async () => {
  const renameError = need(await model(), "renameError");
  const reason = renameError({ name: "readme.MD", current: "README.md", siblings: SIBLINGS });
  assert.equal(typeof reason, "string");
  assert.match(reason, /case/i);
});

test("AC-B2-FILES-14 renameError: the name it already has is refused (nothing to do)", async () => {
  const renameError = need(await model(), "renameError");
  assert.equal(typeof renameError({ name: "a.txt", current: "a.txt", siblings: SIBLINGS }), "string");
});
