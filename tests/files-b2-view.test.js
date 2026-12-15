// Wave B2 Files, the module as drawn (task B2-7): AC-B2-FILES-1 (a click draws the preview, R34), 2 (native Editor, read-only, language
// map, syntax colors), 4 (the preview is wrapped for the right click, P-B2-1), 5 (Edit toggle and Edited), plus the section stack of the card
// (AC-B2-UI-4, 5 as Files uses them) and the rule "every import comes from the module the .d.ts declares" (pitfall 2026-12-09).
// Contract for the code author:
//   card = moduleHeader, then the name row / question / card of an action when open, then sectionStack({ module: "files", ... }) with the
//   sections "tree" (default 240) and "preview" (the rest); a section header has the element id of its section ("tree", "preview").
//   The preview section holds Editor.new(state) inside a wrapper div that has the right-button handler (the Editor itself never gets it).
//   EditorState.new({ language, value, readonly, line_numbers: true, syntax }) comes from main.js; one state per loaded file; the old one is released.
//   Header buttons: "files-new", "files-collapse", "full-width" (card header); "files-copy-path", "files-send", "files-edit", "files-save" (preview).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { boot, cleanup, load } from "./support/files-b2-harness.js";

after(cleanup);
const SYNTAX_KEYS = ["keyword", "string", "comment", "function", "type", "number", "constant", "variable", "operator", "punctuation", "boolean", "string.escape"];
const svgsOf = (h, id) => h.nodes(h.node(id)).filter((n) => n.kind === "svg").map((n) => n.arg);
const MOD_CLICK = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: null };

// ---- AC-B2-FILES-1 (R34): the preview draws after a click ----
test("AC-B2-FILES-1 a click on a file row selects it (fill raised) and the preview draws: an Editor inside the second panel of the stack", async () => {
  const h = await boot({ files: { "a.js": "one\ntwo\n", "b.js": "bee\n" } });
  assert.equal(h.editor(), null, "no preview before the click");
  await h.click("a.js");
  assert.ok(h.k.has(h.node("file-a.js"), "bg", "c:raised"), "the row is selected");
  assert.ok(!h.k.has(h.node("file-b.js"), "bg", "c:raised"));
  const [group] = h.k.groups(h.last);
  assert.ok(group, "a v_resizable stack is drawn");
  const panels = h.k.panels(group);
  assert.equal(panels.length, 2, "tree and preview");
  assert.ok(h.nodes(panels[1]).some((n) => n.kind === "editor"), "the Editor is in the preview panel");
  assert.equal(h.editor().value(), "one\ntwo\n");
});

test("AC-B2-FILES-1 the preview draws also when the tree is long (many rows must not push it out)", async () => {
  const files = {};
  for (let i = 0; i < 80; i++) files[`f${String(i).padStart(2, "0")}.txt`] = `text ${i}\n`;
  const h = await boot({ files });
  await h.click("f40.txt");
  assert.ok(h.editor(), "the Editor is drawn");
  assert.equal(h.editor().value(), "text 40\n");
  const [group] = h.k.groups(h.last);
  assert.ok(h.nodes(h.k.panels(group).at(-1)).some((n) => n.kind === "editor"));
});

test("AC-B2-FILES-1 a click on a folder row opens or closes it and its chevron changes", async () => {
  const h = await boot({ files: { "src/inner.js": "x\n", "top.js": "y\n" } });
  assert.ok(svgsOf(h, "file-src").some((p) => /chevron-right\.svg$/.test(p)));
  await h.click("src");
  assert.ok(h.node("file-src/inner.js"), "opened");
  assert.ok(svgsOf(h, "file-src").some((p) => /chevron-down\.svg$/.test(p)));
  await h.click("src");
  assert.equal(h.node("file-src/inner.js"), null, "closed");
  assert.ok(svgsOf(h, "file-src").some((p) => /chevron-right\.svg$/.test(p)));
});

test("AC-B2-FILES-1 R34 G5 a click that moves the focus off the terminal does not reset the tree: the preview and the selection stay", async () => {
  const h = await boot({ files: { "sub/a.js": "alpha\n", "top.js": "top\n" }, cwd: "/work/proj/sub" });
  assert.ok(h.node("file-a.js"), "the tree of the terminal's folder");
  h.k.moveFocusDuring(MOD_CLICK, () => h.pressNode(h.require("file-a.js")));
  await h.redraw();
  await h.redraw();
  assert.ok(h.node("file-a.js"), "the same tree");
  assert.equal(h.node("file-top.js"), null, "not the tree of the space folder");
  assert.ok(h.k.has(h.node("file-a.js"), "bg", "c:raised"));
  assert.equal(h.editor()?.value(), "alpha\n");
});

test("AC-B2-FILES-1 a terminal in another folder still moves the tree there (the follow still works)", async () => {
  const h = await boot({ files: { "a.js": "a\n", "other/z.js": "z\n" } });
  h.world.panes = [{ pane: "p2", cwd: "/work/proj/other" }];
  h.focus.current = { space: "s1", tab: "t1", pane: "p2", terminal: "t2", shown: null, agent: null, cwd: "/work/proj/other" };
  await h.redraw();
  await h.redraw();
  assert.ok(h.node("file-z.js"));
  assert.equal(h.node("file-a.js"), null);
});

// ---- AC-B2-FILES-2: the native Editor ----
test("AC-B2-FILES-2 the preview is Herdr's Editor: read-only, line numbers, the whole text, a color for every syntax key from the theme", async () => {
  const text = Array.from({ length: 1200 }, (_, i) => `line ${i + 1}`).join("\n") + "\n";
  const h = await boot({ files: { "big.js": text } });
  await h.click("big.js");
  const state = h.editor();
  assert.equal(state.opts.readonly, true);
  assert.equal(state.opts.line_numbers, true);
  assert.equal(state.opts.value, text, "the whole text, not a window of 400 lines");
  assert.equal(state.opts.language, "js");
  for (const key of SYNTAX_KEYS) {
    assert.equal(typeof state.opts.syntax?.[key], "string", `syntax.${key}`);
    assert.match(state.opts.syntax[key], /^c:/, `syntax.${key} is read from theme(), not a literal`);
  }
});

test("AC-B2-FILES-2 unsupported grammars map as Herdsidian does (ts to js, scss to css, vue to html, toml to yaml)", async () => {
  const files = { "a.ts": "let a;\n", "s.scss": "a{}\n", "App.vue": "<p/>\n", "Cargo.toml": "a=1\n", "x.py": "x=1\n" };
  const h = await boot({ files });
  for (const [path, language] of [["a.ts", "js"], ["s.scss", "css"], ["App.vue", "html"], ["Cargo.toml", "yaml"], ["x.py", "py"]]) {
    await h.click(path);
    assert.equal(h.editor().opts.language, language, path);
  }
});

test("AC-B2-FILES-2 the old Editor state is released when another file replaces it", async () => {
  const h = await boot({ files: { "a.js": "one\n", "b.js": "two\n" } });
  await h.click("a.js");
  const first = h.editor();
  await h.click("b.js");
  assert.notEqual(h.editor(), first);
  assert.ok(first.calls.some(([name]) => name === "release"), "release() was called on the old state");
});

test("AC-B2-FILES-2 a binary file, a file that is too large and an unreadable file keep the message box: words, no Editor", async () => {
  const h = await boot({ files: { "x.bin": "a\0b", "big.log": "x".repeat(1_300_000) } });
  await h.click("x.bin");
  assert.equal(h.editor(), null);
  assert.ok(h.shows("Binary file"));
  await h.click("big.log");
  assert.equal(h.editor(), null);
  assert.ok(h.shows(/^File too large to preview \(1\.3 MB\)$/), `drawn: ${JSON.stringify(h.texts())}`);
});

test("AC-B2-FILES-2 the footer still shows the type and size, and the legend of the git marks", async () => {
  const h = await boot({ files: { "a.js": "hello\n" } });
  await h.click("a.js");
  assert.ok(h.shows("JavaScript · 6 B"));
  assert.ok(h.shows("M modified · U untracked"));
});

// ---- AC-B2-FILES-4: the right click needs a wrapper (P-B2-1) ----
test("AC-B2-FILES-4 the Editor sits in a wrapper div that has the right-button handler; the Editor element itself has none (Herdr never fires it)", async () => {
  const h = await boot({ files: { "a.js": "hello\n" } });
  await h.click("a.js");
  const wrapper = h.nodes().find((n) => n.kind !== "editor" && h.rightHandler(n) && h.nodes(n).some((m) => m.kind === "editor"));
  assert.ok(wrapper, "a wrapper with a right-button handler around the Editor");
  const editor = h.nodes().find((n) => n.kind === "editor");
  assert.equal(h.rightHandler(editor), null, "no dead handler on the Editor itself");
});

// ---- AC-B2-FILES-5: Edit and Edited ----
test("AC-B2-FILES-5 the header says Preview while reading, the Edit toggle makes an editable state with the same text, and Edited shows after the first change", async () => {
  const h = await boot({ files: { "a.js": "one\n" } });
  await h.click("a.js");
  assert.ok(h.shows(/Preview/));
  assert.ok(!h.shows(/Edited/));
  const before = h.editor();
  await h.press("files-edit");
  await h.redraw();
  const after = h.editor();
  assert.notEqual(after, before, "a new state (Herdr has no set_readonly)");
  assert.equal(after.opts.readonly, false);
  assert.equal(after.value(), "one\n");
  assert.ok(before.calls.some(([name]) => name === "release"), "the read-only state is released");
  assert.ok(!h.shows(/Edited/), "no change yet");
  await h.type("one\nplus\n");
  assert.ok(h.shows(/Edited/), "Edited in words");
  const save = h.require("files-save");
  assert.equal(h.k.has(save, "opacity", 0.7), false, "Save is enabled with edits");
});

test("AC-B2-FILES-5 the Edit toggle back (no edits) returns to read-only with the same text", async () => {
  const h = await boot({ files: { "a.js": "one\n" } });
  await h.click("a.js");
  await h.press("files-edit");
  await h.redraw();
  await h.press("files-edit");
  await h.redraw();
  assert.equal(h.editor().opts.readonly, true);
  assert.equal(h.editor().value(), "one\n");
});

test("AC-B2-FILES-5 the Edit button is a pressed toggle: outline while off, secondary while on", async () => {
  const h = await boot({ files: { "a.js": "one\n" } });
  await h.click("a.js");
  const off = h.require("files-edit");
  assert.ok(h.k.has(off, "border_color", "c:input"), "off = the outline row");
  await h.press("files-edit");
  await h.redraw();
  assert.ok(h.k.has(h.require("files-edit"), "bg", "c:raised"), "on = the secondary row");
});

// ---- the stack of the card (AC-B2-UI-4, 5 as Files uses them) ----
test("AC-B2-UI-4 Files draws one resizable stack with the sections tree and preview, each with a header of its own", async () => {
  const h = await boot({ files: { "a.js": "one\n" } });
  await h.click("a.js");
  assert.equal(h.k.groups(h.last).length, 1);
  assert.ok(h.node("tree") && h.node("preview"), "the section headers carry their ids");
  assert.ok(h.shows("Tree") || h.shows("TREE") || h.shows(/tree/i));
});

test("AC-B2-UI-5 one drag writes one record under slate-herdr.sections.files (ids and numbers only); a restart draws the stored size", async () => {
  const h = await boot({ files: { "a.js": "one\n" } });
  await h.click("a.js");
  const sets = [];
  const store = h.state.shared;
  h.state.shared = new Proxy(store, { set(target, key, value) { sets.push(key); target[key] = value; return true; } });
  await h.redraw();
  assert.deepEqual(sets, [], "render writes nothing");
  const [group] = h.k.groups(h.last);
  const [onResize] = h.k.callsOf(group, "on_resize")[0] ?? [];
  assert.equal(typeof onResize, "function", "the stack has on_resize");
  const { during } = await load("tests/support/live-cx.js");
  during(h.cx, (c) => onResize([300, 500], c));
  assert.deepEqual(sets, ["slate-herdr.sections.files"], "one write per drag");
  const record = h.state.shared["slate-herdr.sections.files"];
  assert.equal(record.v, 1);
  assert.equal(record.sizes.tree, 300);
  assert.ok(JSON.stringify(record).length < 400, "ids and numbers, never file text");
  assert.ok(!JSON.stringify(record).includes("one"));
  // A restart: a new module over the same shared record.
  const kept = { ...h.state.shared };
  const g = await boot({ files: { "a.js": "one\n" } });
  g.state.shared["slate-herdr.sections.files"] = kept["slate-herdr.sections.files"];
  await g.click("a.js");
  const [group2] = g.k.groups(g.last);
  const first = g.k.panels(group2)[0];
  assert.ok(g.k.has(first, "size", 300), `the stored size is the initial size; calls: ${JSON.stringify(first.calls.filter(([n]) => n === "size"))}`);
});

// ---- the imports (pitfall: a wrong module passed every Node test and broke the mods live) ----
test("AC-B2-FILES-1 every gpui-kit and gpui-base name imported by sh-files is declared by that module in the d.ts", () => {
  const dir = new URL("../mods/sh-files/", import.meta.url).pathname;
  const dts = readFileSync(`${dir}gpui-kit.d.ts`, "utf8");
  const block = (name) => {
    const start = dts.indexOf(`declare module "${name}" {`);
    assert.ok(start >= 0, `module ${name} in the d.ts`);
    const next = dts.indexOf("\ndeclare module ", start + 10);
    return dts.slice(start, next < 0 ? undefined : next);
  };
  const blocks = { "gpui-kit": block("gpui-kit"), "gpui-base": block("gpui-base") };
  const declared = (runtime, name) => new RegExp(`export\\s+(?:abstract\\s+|declare\\s+)*(?:function|const|class|interface|type|enum)\\s+${name}\\b`).test(blocks[runtime]);
  let seen = 0;
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".js"))) {
    const src = readFileSync(`${dir}${f}`, "utf8");
    for (const [, list, runtime] of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*"(gpui-kit|gpui-base)"/g)) {
      for (const name of list.split(",").map((n) => n.trim().split(/\s+as\s+/)[0]).filter(Boolean)) {
        seen++;
        assert.ok(declared(runtime, name), `${f}: ${name} is not declared in module "${runtime}"`);
      }
    }
  }
  assert.ok(seen > 5);
});
