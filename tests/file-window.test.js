import { test, after } from "node:test";
import assert from "node:assert/strict";
import { boot, cleanup } from "./support/files-b2-harness.js";
import { during } from "./support/live-cx.js";

after(cleanup);

test("Open in new Slate window opens one native dialog with the Settings backdrop and the selected file", async () => {
  const h = await boot({ files: { "src/main.js": "const answer = 42;\n" } });
  await h.click("src");
  await h.menu("src/main.js", "open-window");
  const opened = h.state.overlays.filter(({ spec }) => spec.kind === "dialog");
  assert.equal(opened.length, 1);
  assert.deepEqual(opened[0].spec, {
    mod: "sh-files", kind: "dialog", modal: true, width: 0.8, height: 0.8,
    props: { fileWindow: { root: "/work/proj", file: "/work/proj/src/main.js" } },
  });
});

test("fileWindow loads only its fixed file with native syntax highlighting, no tree, focus following or polling", async () => {
  const h = await boot({ files: { "src/main.ts": "const answer: number = 42;\n" }, fileWindow: "src/main.ts" });
  await h.redraw();
  assert.ok(h.node("files-file-window"));
  assert.equal(h.node("files-tree"), null);
  assert.equal(h.view.doc.path, "src/main.ts");
  assert.equal(h.view.context.cwd, "/work/proj");
  assert.equal(h.hook.ticks.length, 0, "no side-panel poll");
  assert.equal(h.hook.watches.length, 0, "no folder watch");
  assert.deepEqual(h.k.counts.reads, ["/work/proj/src/main.ts"]);
  const state = h.editor();
  assert.equal(state.opts.language, "js");
  assert.equal(state.opts.line_numbers, true);
  assert.equal(state.opts.soft_wrap, true);
  assert.ok(state.opts.syntax.keyword);
  h.focus.current = { ...h.focus.current, cwd: "/somewhere/else" };
  await h.redraw();
  assert.equal(h.view.doc.path, "src/main.ts");
  assert.deepEqual(h.k.counts.reads, ["/work/proj/src/main.ts"]);
});

test("fileWindow reuses Edit and compare-and-swap Save, then Close closes its own overlay", async () => {
  const h = await boot({ files: { "a.js": "before\n" }, fileWindow: "a.js" });
  await h.redraw();
  await h.press("files-edit");
  await h.redraw();
  await h.type("after\n");
  await h.press("files-save");
  assert.deepEqual(h.writes(), [["/work/proj/a.js", "after\n", "before\n"]]);
  assert.equal(h.files["/work/proj/a.js"], "after\n");
  await h.press("files-window-close");
  assert.deepEqual(h.state.closed, ["test-file-window"]);
});

test("fileWindow Save never overwrites an external change", async () => {
  const h = await boot({ files: { "a.js": "before\n" }, fileWindow: "a.js" });
  await h.redraw();
  await h.press("files-edit");
  await h.redraw();
  await h.type("draft\n");
  h.files["/work/proj/a.js"] = "outside\n";
  await h.press("files-save");
  await h.redraw();
  assert.equal(h.files["/work/proj/a.js"], "outside\n");
  assert.equal(h.view.doc.edited, true);
  assert.ok(h.view.doc.conflict);
  assert.ok(h.node("files-reload"));
});

test("fileWindow Close with unsaved edits asks first; Discard closes and Cancel keeps editing", async () => {
  const h = await boot({ files: { "a.js": "before\n" }, fileWindow: "a.js" });
  await h.redraw();
  await h.press("files-edit");
  await h.redraw();
  await h.type("draft\n");
  await h.press("files-window-close");
  await h.redraw();
  assert.equal(h.view.asking.type, "close-window");
  assert.deepEqual(h.state.closed, []);
  await h.press("files-ask-cancel");
  assert.equal(h.view.doc.edited, true);
  assert.deepEqual(h.state.closed, []);
  await h.press("files-window-close");
  await h.redraw();
  await h.press("files-ask-discard");
  assert.deepEqual(h.state.closed, ["test-file-window"]);
});

test("fileWindow Escape closes a clean window and releases its editor when Herdr destroys the copy", async () => {
  const h = await boot({ files: { "a.js": "before\n" }, fileWindow: "a.js" });
  await h.redraw();
  const state = h.editor();
  const key = h.k.callsOf(h.require("files-file-window"), "on_key_down")[0][0];
  during(h.cx, (c) => key({ key: "escape" }, c));
  assert.deepEqual(h.state.closed, ["test-file-window"]);
  await h.view.close();
  assert.ok(state.calls.some(([name]) => name === "release"));
});
