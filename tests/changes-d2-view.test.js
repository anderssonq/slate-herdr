// D2a, the diff view drawn alone: the colors of a cut line (AC-D2-DIFF-3, 4) and the header (AC-D2-DIFF-1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { b2kit } from "./support/b2-kit.js";

const root = new URL("../", import.meta.url);
async function draw({ hunks, mode = "split", width = 700, wide = true, path = "a.js" }) {
  const k = await b2kit();
  globalThis.__herdsidianStubs["gpui-base"].v_virtual_list = (id, count, _s, _k, rows) => k.el("virtual", id).children(rows({ start: 0, end: count }));
  const { bodyRows } = await import(new URL("mods/sh-changes/changes-diff-model.js", root));
  const { diffView } = await import(new URL("mods/sh-changes/changes-diff-view.js", root));
  const prefs = { v: 1, mode, wrap: true, files: true };
  const { rows, note } = bodyRows({ hunks, prefs, width });
  const t = new Proxy({}, { get: (_t, key) => (key === "then" ? undefined : `c:${String(key)}`) });
  const tree = diffView(t, true, { file: { path }, pill: null, prefs, wide, note, viewed: false, rows, notice: null, more: 0 }, {});
  return { k, tree, node: (id) => k.walk(tree).find((n) => n.nodeId === id) };
}
const colorOf = (k, n) => k.callsOf(n, "text_color").at(-1)?.[0];

test("AC-D2-DIFF-4 every row of a cut comment has the comment color, also where its words are keywords", async () => {
  const text = `// ${"if it is in a comment else it is not ".repeat(8)}`;
  const hunks = [{ oldStart: 1, oldCount: 1, newStart: 1, newCount: 1, section: "", lines: [{ kind: "context", old: 1, new: 1, text }] }];
  const { k, tree } = await draw({ hunks });
  const code = k.walk(tree).filter((n) => n.kids.some((c) => typeof c === "string" && /comment|else|if it/.test(c)));
  assert.ok(code.length >= 4, "control: the comment takes several rows");
  for (const n of code) assert.equal(colorOf(k, n), "c:code_comment", JSON.stringify(n.kids));
});

test("AC-D2-DIFF-1 the Split toggle is lit only while the diff is drawn in two columns", async () => {
  const hunks = [{ oldStart: 1, oldCount: 1, newStart: 1, newCount: 1, section: "", lines: [{ kind: "context", old: 1, new: 1, text: "x" }] }];
  const { buttonStyle } = await import(new URL("mods/sh-changes/tokens.js", root));
  const t = new Proxy({}, { get: (_t, key) => `c:${String(key)}` });
  const ink = (pressed) => buttonStyle(t, { variant: "outline", size: "sm", pressed }).ink;
  assert.notEqual(ink(true), ink(false), "control: the two looks differ");
  for (const [opts, lit] of [[{ mode: "split" }, true], [{ mode: "unified" }, false], [{ mode: "split", width: 340, wide: false }, false]]) {
    const { k, node } = await draw({ hunks, ...opts });
    const button = node("diff-mode");
    assert.ok(k.texts(button).includes("Split"), JSON.stringify(opts));
    assert.equal(colorOf(k, button), ink(lit), JSON.stringify(opts));
  }
});
