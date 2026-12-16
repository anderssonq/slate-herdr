// The result box of the Subagents module: Markdown drawn by Herdr's TextView. The text can come from a web page, so it loads nothing.
import { test } from "node:test";
import assert from "node:assert/strict";

// The stubs register the fake runtimes, so the mod files load after them.
const stubs = await import("./support/mod-stubs.js");
const { resultView } = await import("../mods/sh-subagents/subagents-model.js");
const { stepsView } = await import("../mods/sh-subagents/subagents-steps-view.js");

const WJ = "⁠"; // word joiner: draws nothing, but "!" and "[" no longer touch
// Each line ends in two spaces where the next one follows at once: a hard break. `soft` takes them off to compare the rest.
const raw = (text, all = true) => resultView(text, all).markdown;
const soft = (text) => text.replace(/ {2}\n/g, "\n");
const md = (text, all = true) => soft(raw(text, all));
const T = new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : "#101010") });
const draw = (text, o = {}) => stepsView(T, true, { pick: false, id: "f1", steps: [], reason: null, all: false, note: null, ...resultView(text, true), ...o }, { copy() {}, open() {}, all() {} }, {});
const callsOf = (node, name) => node.calls.filter(([n]) => n === name).map(([, a]) => a);
const textView = (tree) => stubs.walk(tree).find((n) => n.kind === "text-view");

test("the indent of nested lists and code stays", () => {
  const text = "- one\n  - two\n\n```js\nif (a) {\n    b();\n}\n```";
  assert.equal(md(text), text);
});

test("every line of a plain result keeps its own line, and a blank line stays a blank line", () => {
  assert.equal(raw("Files: 3\nTests: pass\n\nLint: ok"), "Files: 3  \nTests: pass\n\nLint: ok");
});

test("fenced code is left as written: a shell line that ends in a backslash, a heredoc, a fence in a list", () => {
  for (const text of [
    "```sh\ncurl -s \\\n  -H x\ncat <<EOF\na\nEOF\n```",
    "~~~~\n```\na\n~~~\nb\n~~~~",
    "- ```sh\n  a \\\n  b\n  ```",
    "```sh\ncut \\\nhere",
  ]) assert.equal(raw(text), text);
  assert.equal(raw("```\na\nb\n```\none\ntwo"), "```\na\nb\n```\none  \ntwo");
  assert.equal(raw("```a``` is inline\nnext"), "```a``` is inline  \nnext");
});

test("12 lines at most before Show all, the same cut as `lines`", () => {
  const text = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n");
  assert.equal(md(text, false).split("\n").length, 12);
  assert.equal(md(text, true), text);
});

test("an image is never an image: nothing is loaded from the network", () => {
  for (const text of ["see ![a chart](https://example.com/x.png) here", "![](https://example.com/x.png)", "![ref][1]", "!![a](b)", "!​[a](b)", "!\u001b[0m[a](b)", "!\u0000[a](b)"]) {
    assert.doesNotMatch(md(text), /!\[/, JSON.stringify(text));
  }
  assert.equal(md("![a chart](https://example.com/x.png)"), `!${WJ}[a chart](https://example.com/x.png)`);
});

test("escape codes and hidden characters are dropped; a tab is four spaces", () => {
  assert.equal(md("\u001b[31mred\u001b[0m a‮b\n\tc"), "red a b\n    c");
  assert.equal(md("a\r\nb\rc"), "a\nb\nc");
});

test("the box draws one selectable Markdown text with raw HTML off", () => {
  const text = textView(stubs.findById(draw("**bold** <b>x</b>"), "sub-result"));
  assert.equal(text.arg.markdown, "**bold** <b>x</b>");
  assert.deepEqual(callsOf(text, "raw_html"), [[false]]);
  assert.deepEqual(callsOf(text, "selectable"), [[true]]);
});

test("every result has its own id, so one text never shows another's selection", () => {
  const idOf = (id) => textView(draw("x", { id })).arg.id;
  assert.notEqual(idOf("f1"), idOf("f2"));
});

test("the text keeps its height inside the box: long lines never sit on each other", () => {
  const box = stubs.findById(draw("a long line ".repeat(40)), "sub-result");
  assert.equal(callsOf(box.kids[0], "flex_none").length, 1, "the text does not shrink to fit the box");
});

test("Show all lets the box use the free height; before it the box is at most 180 px", () => {
  const short = stubs.findById(draw("x", { more: true, all: false }), "sub-result");
  assert.deepEqual(callsOf(short, "max_h"), [[180]]);
  const whole = stubs.findById(draw("x", { more: true, all: true }), "sub-result");
  assert.equal(callsOf(whole, "max_h").length, 0);
  assert.equal(callsOf(whole, "flex_1").length, 1);
});
