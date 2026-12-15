// B4 fix loop (R56b, R56c, R56d) plus the AC-B4-THEME-2 canvas gap. Written from the spec, before the code.
//   R56b: with a theme that has no diff_* keys, the Changes diff view and the Git detail inline diff do not throw, set no fill on
//         added and removed rows, draw the sign in foreground, and never call bg or text_color with undefined (AC-B4-THEME-1 fallback).
//   R56c: lint L9 flags a quoted "diff_add" or t["diff_del_bg"] outside the two diff views, and lets them pass in those two files.
//   R56d: ensureOpen(state, id) of lib/sections.js; the four modules call it and keep no copy of the sequence.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { b2kit } from "./support/b2-kit.js";
import { MAIN, fails, json, passes } from "./support/lint-fixture.js";
import { THEME_NAMES, themeFile, themeOf } from "./support/themes.js";

const root = new URL("../", import.meta.url);
const last = (node, name) => node.calls.filter(([n]) => n === name).map(([, a]) => a[0]).at(-1);

// ---- R56b: the fallback when the theme has no diff_* keys ----
// The diff keys and the keys of D2 (the changed word, the colors of code): a theme that has none of them.
const BARE_KEYS = ["diff_add", "diff_del", "diff_add_bg", "diff_del_bg", "diff_add_word", "diff_del_word", "code_comment", "code_string", "code_number", "code_keyword"];
const bare = () => {
  const t = themeOf(THEME_NAMES.dark);
  for (const key of BARE_KEYS) delete t[key];
  assert.ok(BARE_KEYS.every((key) => !(key in t)) && typeof t.foreground === "string", "a plain theme object with no diff and code keys");
  return t;
};

const PATCH = [
  "diff --git a/f b/f", "index 1111111..2222222 100644", "--- a/f", "+++ b/f",
  "@@ -1,4 +1,4 @@ section", " one", "-two", "+TWO", "\\ No newline at end of file", " three", "",
].join("\n");

const body = { hunks: [{ oldStart: 3, oldCount: 3, newStart: 3, newCount: 3, section: "fn", lines: [
  { kind: "context", old: 3, new: 3, text: "keep" }, { kind: "del", old: 4, new: null, text: "old" },
  { kind: "add", old: null, new: 4, text: "new" }, { kind: "note", text: "\\ No newline at end of file" }, { kind: "context", old: 5, new: 5, text: "tail" }] }] };

// The Changes diff drawn from bodyRows (R120), in the mode `mode`; the file has no known language, so code has no syntax colors.
const changesTree = (mode) => async (t) => {
  const k = await b2kit();
  globalThis.__herdsidianStubs["gpui-base"].v_virtual_list = (id, count, _s, _k, rows) => k.el("virtual", id).children(rows({ start: 0, end: count }));
  const { parseHunks } = await import(new URL("lib/changes.js", root));
  const { bodyRows } = await import(new URL("mods/sh-changes/changes-diff-model.js", root));
  const { diffView } = await import(new URL("mods/sh-changes/changes-diff-view.js", root));
  const prefs = { v: 1, mode, wrap: false, files: true };
  const { rows, note } = bodyRows({ hunks: parseHunks(PATCH), prefs, width: 900 });
  assert.equal(rows.some((r) => r.type === "pair"), mode === "split", `control: the rows are ${mode}`);
  return { k, tree: diffView(t, false, { file: { path: "f" }, pill: null, prefs, wide: true, note, viewed: false, rows, notice: null, more: 0 }, {}), add: "TWO", del: "two" };
};

async function gitTree(t) {
  const k = await b2kit();
  const model = await import(new URL("mods/sh-git/git-view-model.js", root));
  const { detailView } = await import(new URL("mods/sh-git/git-detail-view.js", root));
  const detail = model.detailModel({
    commit: { hash: "a".repeat(40), subject: "x", author: "A", at: null, parents: [] },
    files: [{ path: "f.txt", from: null, status: "modified", add: 1, del: 1 }], count: 1, now: Date.now(), open: { path: "f.txt", body },
  });
  const tree = detailView(t, false, { detail, notice: null, chosen: "f.txt", commit: { title: "x", meta: "aaaaaaa" }, openReason: null, sendReason: null },
    { file() {}, open() {}, copy() {}, sendHash() {} });
  return { k, tree, add: "new", del: "old" };
}

// The code text, the line row around it (the nearest element with a sign cell: a unified row, or one side of a split row), and the sign
// cell. The text of the Changes diff sits deeper than the row (the pieces of the line are in an element of their own).
function rowOf(k, tree, text) {
  const nodes = k.walk(tree);
  const code = nodes.find((n) => n.kids.some((c) => c === text));
  assert.ok(code, `the row "${text}" is drawn`);
  let row = code;
  const hasSign = (n) => n.kids.some((c) => typeof c === "object" && c.kids.some((x) => x === "+" || x === "−"));
  while (row && !hasSign(row)) row = nodes.find((n) => n.kids.includes(row));
  assert.ok(row, "the line row element");
  const sign = row.kids.find((c) => typeof c === "object" && c.kids.some((x) => x === "+" || x === "−"));
  assert.ok(sign, "a sign cell");
  const between = [];
  for (let n = code; n && n !== row; n = nodes.find((m) => m.kids.includes(n))) between.push(n);
  return { row, code, sign, between };
}

const CASES = [["Changes diff view (unified)", changesTree("unified")], ["Changes diff view (split)", changesTree("split")], ["Git detail inline diff", gitTree]];
for (const [name, draw] of CASES) {
  test(`AC-B4-THEME-1 R56b ${name} with no diff_* or code keys: no throw, no fill on add and del rows, sign in foreground`, async () => {
    const t = bare();
    const { k, tree, add, del } = await draw(t);
    for (const text of [add, del]) {
      const { row, code, sign, between } = rowOf(k, tree, text);
      for (const n of [row, code, ...between]) assert.equal(n.calls.some(([c]) => c === "bg"), false, `${text}: no bg call`);
      assert.equal(last(sign, "text_color"), t.foreground, `${text}: the sign is exactly foreground`);
    }
  });

  test(`AC-B4-THEME-1 R56b ${name} with no diff_* or code keys: no bg or text_color call receives undefined`, async () => {
    const { k, tree } = await draw(bare());
    for (const n of k.walk(tree)) {
      for (const [call, args] of n.calls) {
        if (call === "bg" || call === "text_color") assert.notEqual(args[0], undefined, `${n.nodeId ?? n.kind}.${call}(undefined)`);
      }
    }
  });
}

// ---- R56c: lint L9 and the quoted names ----
const DIFF_FILES = [["mods/sh-changes/changes-diff-view.js", "sh-changes"], ["mods/sh-git/git-detail-view.js", "sh-git"]];
const QUOTED = [
  'export const NAMES = { add: "diff_add", bg: "diff_add_bg" };\n',
  'export const pick = (t) => t["diff_del_bg"];\n',
  "export const pick = (t) => t['diff_del'];\n",
];

test("AC-B4-THEME-3 R56c a quoted diff_* name or t[\"diff_*\"] in a non-diff mod file fails L9 and names the file", () => {
  for (const src of QUOTED) {
    fails({ "mods/sh-files/main.js": MAIN + src }, /mods\/sh-files\/main\.js/, /diff_(add|del)/);
    fails({ "mods/sh-changes/main.js": MAIN + src, "mods/sh-changes/mod.json": json({ name: "sh-changes" }) }, /mods\/sh-changes\/main\.js/, /diff_(add|del)/);
  }
});

test("AC-B4-THEME-3 R56c the same quoted names pass in changes-diff-view.js and git-detail-view.js", () => {
  for (const src of QUOTED) {
    for (const [file, mod] of DIFF_FILES) {
      passes({ [`mods/${mod}/main.js`]: MAIN, [`mods/${mod}/mod.json`]: json({ name: mod }), [file]: src });
    }
  }
});

// ---- R56d: ensureOpen ----
const SPEC = [{ id: "lists", title: "Lists", size: 220, shown: true }, { id: "diff", title: "Diff", size: null, shown: true }];
const record = (over) => ({ v: 1, sizes: { lists: 220 }, collapsed: [], hidden: [], max: null, before: null, epoch: 3, ...over });
const ensureOpen = async () => (await import(new URL("lib/sections.js", root))).ensureOpen;

test("AC-B4-CHG-1 R56d ensureOpen is exported by lib/sections.js", async () => {
  assert.equal(typeof (await ensureOpen()), "function");
});

test("AC-B4-CHG-1 R56d ensureOpen: collapsed -> open, one new epoch, nothing else changes", async () => {
  const open = await ensureOpen();
  const from = record({ collapsed: ["diff"] });
  const next = open(from, "diff");
  assert.deepEqual(next.collapsed, []);
  assert.equal(next.epoch, from.epoch + 1);
  assert.deepEqual({ ...next, collapsed: [], epoch: 0 }, { ...from, collapsed: [], epoch: 0 });
  assert.deepEqual(from.collapsed, ["diff"], "the input is not mutated");
});

test("AC-B4-CHG-1 R56d ensureOpen: hidden -> shown", async () => {
  const open = await ensureOpen();
  const from = record({ hidden: ["diff"] });
  const next = open(from, "diff");
  assert.deepEqual(next.hidden, []);
  assert.equal(next.epoch, from.epoch + 1);
});

test("AC-B4-CHG-1 R56d ensureOpen: another section maximized -> the maximize ends and the sizes from before come back", async () => {
  const open = await ensureOpen();
  const from = record({ sizes: { lists: 400 }, collapsed: ["diff"], max: "lists", before: { sizes: { lists: 150 }, collapsed: [] } });
  const next = open(from, "diff");
  assert.equal(next.max, null);
  assert.equal(next.before, null);
  assert.equal(next.sizes.lists, 150);
  assert.deepEqual(next.collapsed, []);
  assert.equal(next.epoch, from.epoch + 1);
});

test("AC-B4-CHG-1 R56d ensureOpen: a maximize plus a hidden section ends the maximize and shows the section", async () => {
  const open = await ensureOpen();
  const from = record({ sizes: { lists: 400 }, collapsed: [], hidden: ["diff"], max: "lists", before: { sizes: { lists: 150 }, collapsed: [] } });
  const next = open(from, "diff");
  assert.equal(next.max, null);
  assert.equal(next.sizes.lists, 150);
  assert.deepEqual(next.hidden, []);
});

test("AC-B4-CHG-3 R56d ensureOpen: an already open section returns the same object", async () => {
  const open = await ensureOpen();
  const from = record({ collapsed: ["lists"] });
  assert.equal(open(from, "diff"), from);
  const maximized = record({ max: "diff", collapsed: ["lists"], before: { sizes: {}, collapsed: [] } });
  assert.equal(open(maximized, "diff"), maximized, "the section itself maximized is open");
});

// The four modules call ensureOpen and keep no copy of the sequence.
const REVEAL = [["mods/sh-files/main.js", "ensurePreview"], ["mods/sh-changes/main.js", "openDiff"], ["mods/sh-git/main.js", "openDetail"], ["mods/sh-vault/main.js", "ensureNote"]];
function method(src, name) {
  const lines = src.split("\n");
  const from = lines.findIndex((l) => new RegExp(`^  ${name}\\(`).test(l));
  assert.ok(from >= 0, `method ${name} exists`);
  const to = lines.findIndex((l, i) => i > from && l === "  }");
  return lines.slice(from, to + 1).join("\n");
}
for (const [file, name] of REVEAL) {
  test(`AC-B4-CHG-1 R56d ${file} ${name} calls ensureOpen and holds no own toggleMax plus toggleCollapsed sequence`, () => {
    const src = readFileSync(new URL(file, root), "utf8");
    assert.match(src, /import \{[^}]*\bensureOpen\b[^}]*\} from "\.\/sections\.js"/, "imports ensureOpen from ./sections.js");
    const body = method(src, name);
    assert.match(body, /\bensureOpen\(/, `${name} calls ensureOpen`);
    assert.ok(!(/\btoggleMax\b/.test(body) && /\btoggleCollapsed\b/.test(body)), `${name} keeps its own copy of the sequence`);
  });
}

// ---- AC-B4-THEME-2 gap: the diff colors on the inset (canvas), both themes ----
const lum = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
for (const [mode, name] of Object.entries(THEME_NAMES)) {
  test(`AC-B4-THEME-2 ${name}.json diff_add and diff_del read at 4.5:1 or more on canvas (${mode})`, () => {
    const c = themeFile(name).colors;
    assert.ok(c.canvas && c.diff_add && c.diff_del, "canvas, diff_add and diff_del are in the file");
    for (const k of ["diff_add", "diff_del"]) assert.ok(contrast(c[k], c.canvas) >= 4.5, `${k} on canvas is ${contrast(c[k], c.canvas).toFixed(2)}:1, needs 4.5:1`);
  });
}
