// B4 test author: AC-B4-DIFF-1..3 for the Changes diff view (the look is read from the drawn elements, so the row model is free:
// AC-B4-THEME-3 says it carries only the line kind). Theme names come through the stub theme as "c:<key>".
// Contract: an added row has bg diff_add_bg, its sign cell reads "+" with text_color diff_add; a removed row bg diff_del_bg, sign "−"
// with text_color diff_del; code text foreground, weight 400, no line_through anywhere; context/hunk/note no bg, foreground / muted /
// muted; the line number cell muted on every row; +N/−N counts and the file lists never use a diff_* color.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { b2kit } from "./support/b2-kit.js";

const root = new URL("../", import.meta.url);
const PATCH = [
  "diff --git a/f b/f", "index 1111111..2222222 100644", "--- a/f", "+++ b/f",
  "@@ -1,4 +1,4 @@ section", " one", "-two", "+TWO", "\\ No newline at end of file", " three", "",
].join("\n");

// R120: the view is drawn from bodyRows in both modes (no wrap cut, 900 px: Split has room). The file "f" has no known language, so
// the code is in foreground. The list of rows is a virtual list: its stub draws every row.
const MODES = ["unified", "split"];
async function draw(mode) {
  const k = await b2kit();
  globalThis.__herdsidianStubs["gpui-base"].v_virtual_list = (id, count, _s, _k, rows) => k.el("virtual", id).children(rows({ start: 0, end: count }));
  const { parseHunks } = await import(new URL("lib/changes.js", root));
  const { bodyRows } = await import(new URL("mods/sh-changes/changes-diff-model.js", root));
  const { diffView } = await import(new URL("mods/sh-changes/changes-diff-view.js", root));
  const prefs = { v: 1, mode, wrap: false, files: true };
  const { rows, note } = bodyRows({ hunks: parseHunks(PATCH), prefs, width: 900 });
  const tree = diffView(k.t, false, { file: { path: "f" }, pill: null, prefs, wide: true, note, viewed: false, rows, notice: null, more: 0 }, {});
  assert.equal(note, false, "control: no note");
  assert.equal(rows.some((r) => r.type === "pair"), mode === "split", `control: the rows are ${mode}`);
  return { k, rows, tree };
}

const last = (node, name) => node.calls.filter(([n]) => n === name).map(([, a]) => a[0]).at(-1);
// The element of a text, the line row around it (the nearest one with a number cell: a unified row or one side of a split row) and
// every element from the text up to the list (the look is read on these: a fill on any of them would show).
function parts(k, tree, match) {
  const nodes = k.walk(tree);
  const text = nodes.find((n) => n.kids.some((c) => typeof c === "string" && match(c)));
  assert.ok(text, "the row text is drawn");
  const parentOf = (node) => nodes.find((n) => n.kids.includes(node));
  const chain = [];
  for (let n = text; n && n.kind !== "virtual"; n = parentOf(n)) chain.push(n);
  const row = chain.find((n) => n.kids.some((c) => typeof c === "object" && c.calls.some(([name]) => name === "w")));
  const cells = row ? row.kids.filter((c) => typeof c === "object") : [];
  const cell = (pred) => cells.find((c) => c.kids.some((x) => typeof x === "string" && pred(x)));
  return { text, row, chain, cell, sign: cells[1], filled: chain.filter((n) => n.calls.some(([name]) => name === "bg")) };
}

for (const mode of MODES) {
  test(`AC-B4-DIFF-1 an added row (${mode}): fill diff_add_bg on the row, sign '+' in diff_add, code text foreground, weight 400`, async () => {
    const { k, tree } = await draw(mode);
    const p = parts(k, tree, (c) => c === "TWO");
    assert.ok(p.row, "the line row is drawn");
    assert.equal(last(p.row, "bg"), "c:diff_add_bg");
    const sign = p.cell((c) => c === "+");
    assert.ok(sign, "a sign cell reads +");
    assert.equal(last(sign, "text_color"), "c:diff_add");
    assert.equal(last(p.text, "text_color"), "c:foreground");
    for (const n of p.chain) assert.ok([undefined, 400].includes(last(n, "font_weight")), `weight 400 on every element up to the row (got ${last(n, "font_weight")})`);
    assert.ok(p.chain.every((n) => n === p.row || last(n, "bg") === undefined), "the fill is on the row only");
  });

  test(`AC-B4-DIFF-1 a removed row (${mode}): fill diff_del_bg on the row, sign '−' in diff_del, code text foreground, weight 400, no line-through`, async () => {
    const { k, tree } = await draw(mode);
    const p = parts(k, tree, (c) => c === "two");
    assert.ok(p.row, "the line row is drawn");
    assert.equal(last(p.row, "bg"), "c:diff_del_bg");
    const sign = p.cell((c) => c === "−");
    assert.ok(sign, "a sign cell reads − (U+2212)");
    assert.equal(last(sign, "text_color"), "c:diff_del");
    assert.equal(last(p.text, "text_color"), "c:foreground");
    for (const n of p.chain) assert.ok([undefined, 400].includes(last(n, "font_weight")), `weight 400 on every element up to the row (got ${last(n, "font_weight")})`);
    assert.ok(p.chain.every((n) => n === p.row || last(n, "bg") === undefined), "the fill is on the row only");
    assert.ok(!k.walk(tree).some((n) => n.calls.some(([name]) => name === "line_through")), "no line_through anywhere in the diff");
  });

  test(`AC-B4-DIFF-1 the signs (${mode}): '+' on an added row, '−' (U+2212) on a removed row, none on a context row`, async () => {
    const { k, tree } = await draw(mode);
    const signOf = (text) => parts(k, tree, (c) => c === text).sign?.kids.join("");
    assert.equal(signOf("TWO"), "+");
    assert.equal(signOf("two"), "−");
    assert.equal(signOf("one"), "");
    assert.equal(signOf("three"), "");
  });

  test(`AC-B4-DIFF-2 (${mode}) context: no fill, foreground; hunk AND note rows: no fill, muted text`, async () => {
    const { k, tree } = await draw(mode);
    const ctx = parts(k, tree, (c) => c === "one");
    assert.deepEqual(ctx.filled, [], "context: no fill");
    assert.equal(last(ctx.text, "text_color"), "c:foreground");
    const hunk = parts(k, tree, (c) => c === "Line 1 · section");
    assert.deepEqual(hunk.filled, [], "hunk: no fill");
    assert.equal(last(hunk.text, "text_color"), "c:muted");
    const note = parts(k, tree, (c) => c.includes("No newline"));
    assert.deepEqual(note.filled, [], "note: no fill");
    assert.equal(last(note.text, "text_color"), "c:muted");
    assert.ok(!k.texts(tree).some((c) => c.includes("@@")), "no git '@@' header text");
  });

  test(`AC-B4-DIFF-2 (${mode}) the line number is muted on every line row`, async () => {
    const { k, tree } = await draw(mode);
    for (const [text, no] of [["one", "1"], ["two", "2"], ["TWO", "2"]]) {
      const p = parts(k, tree, (c) => c === text);
      const cell = p.cell((c) => c === no);
      assert.ok(cell, `${text}: a number cell reads ${no}`);
      assert.equal(last(cell, "text_color"), "c:muted");
    }
  });
}

test("AC-B4-DIFF-3 no diff color outside the diff rows: header, +N/−N counts and the file lists stay neutral", async () => {
  const k = await b2kit();
  globalThis.__herdsidianStubs["gpui-base"].v_virtual_list = (id, count, _s, _k, rows) => k.el("virtual", id).children(rows({ start: 0, end: count }));
  const { diffView } = await import(new URL("mods/sh-changes/changes-diff-view.js", root));
  const { listView } = await import(new URL("mods/sh-changes/changes-list-view.js", root));
  const prefs = { v: 1, mode: "split", wrap: true, files: true };
  const header = diffView(k.t, false, { file: { path: "f" }, pill: null, prefs, wide: true, note: false, viewed: false, rows: [], notice: null, more: 0 }, {});
  const row = (section, path) => ({ section, path, xy: "M ", mark: "M", add: 3, del: 2, from: null });
  const lists = listView(k.t, { staged: [row("staged", "a")], notStaged: [row("not-staged", "b")], selected: null, hovered: null, viewed: new Set(), ctx: { busy: null, op: null, on: null } }, {});
  assert.ok(k.texts(header).includes("Split") && k.texts(lists).includes("a"), "control: the header and the lists are drawn");
  for (const tree of [header, lists]) {
    for (const n of k.walk(tree)) assert.ok(!JSON.stringify(n.calls).includes("diff_"), `${n.nodeId ?? n.kind} uses a diff color`);
  }
});

test("AC-B4-THEME-3 the row model carries only the line kind: no color, fill, weight, strike or tone, and no diff color name", async () => {
  for (const mode of MODES) {
    const { rows } = await draw(mode);
    const items = rows.flatMap((r) => [r, r.left, r.right].filter(Boolean));
    for (const r of items) {
      for (const key of ["color", "fill", "weight", "strike", "tone"]) assert.ok(!(key in r), `${mode} row ${r.type}/${r.kind} has ${key}`);
      assert.ok(!JSON.stringify(r).includes("diff_"));
    }
    assert.ok(items.some((r) => r.kind === "add") && items.some((r) => r.kind === "del"), `${mode}: changed lines are checked`);
  }
});

// ---- source checks ----
const MOD_FILES = ["sh-changes", "sh-git"].flatMap((mod) => readdirSync(new URL(`mods/${mod}/`, root)).filter((f) => f.endsWith(".js")).map((f) => `mods/${mod}/${f}`));

test("AC-B4-DIFF-3 no line_through in any file of the Changes and Git mods", () => {
  for (const file of MOD_FILES) assert.doesNotMatch(readFileSync(new URL(file, root), "utf8").replace(/^\s*\/\/.*$/gm, ""), /line_through/, file);
});

test("AC-B4-THEME-3 the diff color names are read only in changes-diff-view.js and git-detail-view.js", () => {
  const ALLOWED = ["mods/sh-changes/changes-diff-view.js", "mods/sh-git/git-detail-view.js"];
  for (const file of MOD_FILES.filter((f) => !ALLOWED.includes(f) && !f.endsWith("tokens.js"))) {
    assert.doesNotMatch(readFileSync(new URL(file, root), "utf8").replace(/^\s*\/\/.*$/gm, ""), /diff_(add|del)/, file);
  }
  assert.match(readFileSync(new URL(ALLOWED[0], root), "utf8"), /diff_add_bg/);
  assert.match(readFileSync(new URL(ALLOWED[1], root), "utf8"), /diff_del_bg/);
});
