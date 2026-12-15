// B4 test author: AC-B4-DIFF-1..3 in the Git detail card (the inline diff of an open file). Same contract as tests/changes-b4.test.js:
// added row bg diff_add_bg and sign "+" in diff_add; removed row bg diff_del_bg and sign "−" in diff_del; code text foreground, weight
// 400, no line_through; context / hunk / note no fill, foreground / muted / muted; the +N and −N counts of the file rows stay neutral.
import { test } from "node:test";
import assert from "node:assert/strict";
import { b2kit } from "./support/b2-kit.js";

const root = new URL("../", import.meta.url);
const HASH = "a".repeat(40);
const body = { hunks: [{ oldStart: 3, oldCount: 3, newStart: 3, newCount: 3, section: "fn", lines: [
  { kind: "context", old: 3, new: 3, text: "keep" }, { kind: "del", old: 4, new: null, text: "old" },
  { kind: "add", old: null, new: 4, text: "new" }, { kind: "note", text: "\\ No newline at end of file" }, { kind: "context", old: 5, new: 5, text: "tail" }] }] };

async function draw() {
  const k = await b2kit();
  const model = await import(new URL("mods/sh-git/git-view-model.js", root));
  const { detailView } = await import(new URL("mods/sh-git/git-detail-view.js", root));
  const detail = model.detailModel({
    commit: { hash: HASH, subject: "x", author: "A", at: null, parents: [] },
    files: [{ path: "f.txt", from: null, status: "modified", add: 1, del: 1 }], count: 1, now: Date.now(), open: { path: "f.txt", body },
  });
  const tree = detailView(k.t, false, {
    detail, notice: null, chosen: "f.txt", commit: { title: "x", meta: "aaaaaaa" }, openReason: null, sendReason: null,
  }, { file() {}, open() {}, copy() {}, sendHash() {} });
  return { k, detail, tree };
}

const last = (node, name) => node.calls.filter(([n]) => n === name).map(([, a]) => a[0]).at(-1);
function parts(k, tree, match) {
  const nodes = k.walk(tree);
  const text = nodes.find((n) => n.kids.some((c) => typeof c === "string" && match(c)));
  assert.ok(text, "the row text is drawn");
  const parent = nodes.find((n) => n.kids.includes(text));
  const chain = [text, parent].filter(Boolean);
  const pick = (name) => chain.map((n) => last(n, name)).find((v) => v !== undefined);
  const sibling = (pred) => (parent ?? text).kids.find((c) => typeof c === "object" && c.kids.some((x) => typeof x === "string" && pred(x)));
  return { text, parent, pick, sibling };
}

test("AC-B4-DIFF-1 git detail, added row: fill diff_add_bg, sign '+' in diff_add, code text foreground, weight 400", async () => {
  const { k, tree } = await draw();
  const p = parts(k, tree, (c) => c === "new");
  assert.equal(p.pick("bg"), "c:diff_add_bg");
  assert.equal(last(p.sibling((c) => c === "+"), "text_color"), "c:diff_add");
  assert.equal(p.pick("text_color"), "c:foreground");
  const w = p.pick("font_weight");
  assert.ok(w === undefined || w === 400, `weight 400 (got ${w})`);
});

test("AC-B4-DIFF-1 git detail, removed row: fill diff_del_bg, sign '−' in diff_del, foreground text, weight 400, no line-through", async () => {
  const { k, tree } = await draw();
  const p = parts(k, tree, (c) => c === "old");
  assert.equal(p.pick("bg"), "c:diff_del_bg");
  assert.equal(last(p.sibling((c) => c === "−"), "text_color"), "c:diff_del");
  assert.equal(p.pick("text_color"), "c:foreground");
  const w = p.pick("font_weight");
  assert.ok(w === undefined || w === 400, `weight 400 (got ${w})`);
  assert.ok(!k.walk(tree).some((n) => n.calls.some(([name]) => name === "line_through")), "no line_through in the detail card");
});

test("AC-B4-DIFF-2 git detail: context has no fill and foreground; hunk and note have no fill and muted", async () => {
  const { k, tree } = await draw();
  const ctx = parts(k, tree, (c) => c === "keep");
  assert.equal(ctx.pick("bg"), undefined);
  assert.equal(ctx.pick("text_color"), "c:foreground");
  for (const match of [(c) => c.startsWith("Line 3"), (c) => c.includes("No newline")]) {
    const p = parts(k, tree, match);
    assert.equal(p.pick("bg"), undefined);
    assert.equal(p.pick("text_color"), "c:muted");
  }
});

test("AC-B4-DIFF-3 git detail: the +N and −N counts of the file row, the file row and the header use no diff color", async () => {
  const { k, tree } = await draw();
  const fileRow = k.walk(tree).find((n) => n.nodeId === "git-file-f.txt");
  assert.ok(fileRow);
  for (const n of k.walk(fileRow)) assert.ok(!JSON.stringify(n.calls).includes("diff_"), "file row uses a neutral color");
  const counts = k.walk(fileRow).filter((n) => n.kids.some((c) => c === "+1" || c === "−1"));
  assert.equal(counts.length, 2, "both counts are drawn");
});

test("AC-B4-THEME-3 the detail row model carries only the line kind: no style, color, fill, weight or strike", async () => {
  const { detail } = await draw();
  const rows = detail.files.find((f) => f.open).rows;
  assert.ok(rows.some((r) => r.kind === "add") && rows.some((r) => r.kind === "del"));
  for (const r of rows) {
    for (const key of ["style", "color", "fill", "weight", "strike", "tone"]) assert.ok(!(key in r), `row ${r.type}/${r.kind} has ${key}`);
    assert.ok(!JSON.stringify(r).includes("diff_"));
  }
});
