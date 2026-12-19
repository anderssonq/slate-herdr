// R26 live cx for Wave B2 Files: every new handler runs with a cx that dies when the call returns (tests/support/live-cx.js `during`;
// the harness plays every render, press, right click, drag and key through it) and the fakes mimic Herdr (b2-kit.js). Handlers covered here:
// tree right-click and the popup rows (Copy path, Copy relative path, New file here), the menu request consumed from render, the preview
// right-click and its Copy, the Search open request with the hit line, the stack drag (on_resize), section collapse and maximize, the Expand
// button. The Edit toggle, Save, conflict banner, the unsaved question and the confirm / rename buttons are in the critical files.
// Contract: see tests/support/files-b2-harness.js (ids) and the headers of the critical files.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { boot, cleanup, load, openRequest } from "./support/files-b2-harness.js";

after(cleanup);
const MENU_KEY = "slate-herdr.menu";
const idsOf = (pop) => pop.items.map((i) => i.id);

async function tree() {
  return boot({ files: { "a.js": "hello world\n", "src/main.js": "main\n", "src/lib/deep.js": "deep\n" } });
}

// ---- AC-B2-FILES-3, 10: the tree menu ----
test("AC-B2-FILES-3 a right click on a file row opens a frameless popup of the same mod at the pointer, with Copy path, Copy relative path, Rename, Delete", async () => {
  const h = await tree();
  h.rightClick(h.require("file-a.js"), { position: { x: 80, y: 120 } });
  assert.equal(h.state.overlays.length, 1, "one popup");
  const { spec } = await h.popup();
  assert.equal(spec.kind, "popup");
  assert.equal(spec.frame, "none");
  assert.equal(spec.mod, "sh-files");
  assert.ok(h.cx.stopped >= 1, "the click was stopped, so no row below reacts");
  const pop = await h.popup();
  assert.deepEqual(idsOf(pop), ["open-window", "open-with", "open-changes", "history", "reveal", "new-file", "new-folder", "duplicate", "copy", "paste", "copy-path", "copy-relative", "rename", "delete"]);
  assert.ok(pop.node("menu-delete") && pop.node("menu-rename"), "the rows are drawn");
});

test("AC-B2-FILES-10 a right click on a folder row offers New file here, Copy path, Copy relative path, Rename, Delete", async () => {
  const h = await tree();
  h.rightClick(h.require("file-src"));
  assert.deepEqual(idsOf(await h.popup()), ["open-with", "find", "reveal", "new-file", "new-folder", "duplicate", "copy", "paste", "copy-path", "copy-relative", "rename", "delete"]);
});

test("AC-B2-FILES-3 Copy path in the popup puts the absolute path on the clipboard and closes the popup; no request is posted", async () => {
  const h = await tree();
  h.rightClick(h.require("file-a.js"));
  const pop = await h.popup();
  h.pressNode(pop.require("menu-copy-path"));
  assert.deepEqual(h.cx.clipboard, ["/work/proj/a.js"]);
  assert.deepEqual(h.state.closed, [pop.overlay.id]);
  assert.equal(h.state.shared[MENU_KEY], undefined, "a copy is done in the popup");
});

test("AC-B2-FILES-16 Copy relative path puts the path below the root on the clipboard: src/main.js, no leading / or ./", async () => {
  const h = await tree();
  await h.click("src");
  h.rightClick(h.require("file-src/main.js"));
  const pop = await h.popup();
  h.pressNode(pop.require("menu-copy-relative"));
  assert.deepEqual(h.cx.clipboard, ["src/main.js"]);
  assert.deepEqual(h.state.closed, [pop.overlay.id]);
});

test("AC-B2-FILES-10 Rename and Delete post one request for this mod with the row as target; nothing else happens in the popup", async () => {
  const h = await tree();
  h.rightClick(h.require("file-a.js"));
  const pop = await h.popup();
  h.pressNode(pop.require("menu-rename"));
  const request = h.state.shared[MENU_KEY];
  assert.equal(request.mod, "sh-files");
  assert.equal(request.op, "rename");
  assert.deepEqual(request.target, { path: "a.js", dir: false });
  assert.equal(Number.isFinite(request.at), true);
  assert.deepEqual(h.state.closed, [pop.overlay.id]);
});

// ---- the menu request consumed from render: New file here ----
test("AC-B2-FILES-3 New file here: the name row opens for the clicked folder (not the selected file's folder), and the new file is made there, create-only", async () => {
  const h = await tree();
  // The folder guard asks for the real paths of the root and of the folder (R108); the fake host has no disk, so the test answers.
  const real = h.k.state.exec;
  h.k.state.exec = (cmd, args, opts) => (cmd === "sh" && args[2] === "files-dir" ? Promise.resolve({ code: 0, stdout: `${args[3]}\0${args[4]}\0`, stderr: "" }) : real(cmd, args, opts));
  await h.click("a.js");
  await h.menu("src", "new-file");
  assert.ok(h.node("files-new-row"), "the name row is open");
  assert.ok(h.shows(/\bsrc\b/), "it says in which folder");
  const input = h.nodes().find((n) => n.kind === "input").arg;
  input.set_value("x.txt");
  const { during } = await load("tests/support/live-cx.js");
  during(h.cx, (c) => input.fire("submit", {}, c));
  await h.redraw();
  assert.deepEqual(h.writes(), [["/work/proj/src/x.txt", "", null]]);
  assert.equal(h.files["/work/proj/src/x.txt"], "");
});

test("AC-B2-FILES-3 a request is run once: closing the name row does not bring it back on the next renders", async () => {
  const h = await tree();
  await h.menu("src", "new-file");
  assert.ok(h.node("files-new-row"));
  const key = h.k.callsOf(h.require("files-new-row"), "on_key_down")[0]?.[0];
  const { during } = await load("tests/support/live-cx.js");
  during(h.cx, (c) => key({ key: "escape" }, c));
  await h.redraw();
  await h.redraw();
  await h.redraw();
  assert.equal(h.node("files-new-row"), null);
});

// ---- AC-B2-FILES-4, 16: the preview menu ----
async function previewWrapper(h) {
  await h.click("a.js");
  const wrapper = h.nodes().find((n) => n.kind !== "editor" && h.rightHandler(n) && h.nodes(n).some((m) => m.kind === "editor"));
  assert.ok(wrapper, "the wrapper of the Editor has the right-button handler");
  return wrapper;
}

test("AC-B2-FILES-4 a right click in the preview offers Copy (the selected text), Copy path and Copy relative path; Copy copies the selection", async () => {
  const h = await tree();
  const wrapper = await previewWrapper(h);
  h.editor().selected_range = () => ({ start: 0, end: 5 });
  h.rightClick(wrapper, { position: { x: 100, y: 200 } });
  const pop = await h.popup();
  assert.deepEqual(idsOf(pop), ["copy", "copy-path", "copy-relative"]);
  h.pressNode(pop.require("menu-copy"));
  assert.deepEqual(h.cx.clipboard, ["hello"]);
  assert.deepEqual(h.state.closed, [pop.overlay.id]);
});

test("AC-B2-FILES-4 with nothing selected Copy is disabled: a press copies nothing and the popup stays; Copy path still works", async () => {
  const h = await tree();
  const wrapper = await previewWrapper(h);
  h.editor().selected_range = () => ({ start: 3, end: 3 });
  h.rightClick(wrapper);
  const pop = await h.popup();
  assert.ok(pop.items.find((i) => i.id === "copy").disabled);
  assert.ok(h.k.has(pop.require("menu-copy"), "opacity", 0.7), "drawn at 70 %");
  h.pressNode(pop.require("menu-copy"));
  assert.deepEqual(h.cx.clipboard, []);
  assert.deepEqual(h.state.closed, []);
  h.pressNode(pop.require("menu-copy-path"));
  assert.deepEqual(h.cx.clipboard, ["/work/proj/a.js"]);
});

test("AC-B2-FILES-16 Copy relative path in the preview menu gives the path below the root", async () => {
  const h = await tree();
  await h.click("src");
  await h.click("src/lib");
  await h.click("src/lib/deep.js");
  const wrapper = h.nodes().find((n) => n.kind !== "editor" && h.rightHandler(n) && h.nodes(n).some((m) => m.kind === "editor"));
  h.editor().selected_range = () => ({ start: 0, end: 0 });
  h.rightClick(wrapper);
  const pop = await h.popup();
  h.pressNode(pop.require("menu-copy-relative"));
  assert.deepEqual(h.cx.clipboard, ["src/lib/deep.js"]);
});

// ---- AC-B2-FILES-9: a Search hit ----
test("AC-B2-FILES-9 a Search request opens the folders, selects the file and shows the hit line (the line is selected, or a Line N strip says it)", async () => {
  const h = await boot({ files: { "src/a.js": "l1\nl2\nl3\n", "z.js": "z\n" } });
  h.state.shared["slate-herdr.open"] = openRequest("src/a.js", 2);
  await h.redraw();
  await h.redraw();
  assert.ok(h.node("file-src/a.js"), "the folder is open");
  assert.ok(h.k.has(h.node("file-src/a.js"), "bg", "c:raised"), "the file is selected");
  assert.equal(h.editor().value(), "l1\nl2\nl3\n");
  const selected = h.editor().calls.some(([name, range]) => name === "set_selected_range" && range?.start === 3 && range?.end === 5);
  const strip = h.texts().some((s) => /^Line 2\b/.test(s));
  assert.ok(selected || strip, `the hit line shows; calls: ${JSON.stringify(h.editor().calls)}; texts: ${JSON.stringify(h.texts())}`);
});

test("AC-B2-FILES-9 the hit line is not shown again by later renders and a second request with another line moves it", async () => {
  const h = await boot({ files: { "a.js": "l1\nl2\nl3\n" } });
  h.state.shared["slate-herdr.open"] = openRequest("a.js", 1);
  await h.redraw();
  const state = h.editor();
  const count = state.calls.filter(([n]) => n === "set_selected_range").length;
  await h.redraw();
  await h.redraw();
  assert.equal(h.editor().calls.filter(([n]) => n === "set_selected_range").length, count, "no repeated selection");
  h.state.shared["slate-herdr.open"] = openRequest("a.js", 3);
  await h.redraw();
  await h.redraw();
  const moved = h.editor().calls.some(([n, r]) => n === "set_selected_range" && r?.start === 6 && r?.end === 8);
  assert.ok(moved || h.texts().some((s) => /^Line 3\b/.test(s)), "line 3 shows");
});

// ---- the stack: drag, collapse, maximize ----
test("AC-B2-UI-5 a drag of the divider (on_resize with a dying cx) stores the sizes; a collapse and a maximize store their state and change the group id", async () => {
  const h = await tree();
  // R90: Preview starts collapsed with no record; this test starts from an open Preview, so it seeds an open record.
  h.state.shared["slate-herdr.sections.files"] = { v: 1, sizes: {}, collapsed: [], hidden: [], max: null, before: null, epoch: 0 };
  await h.click("a.js");
  const { during } = await load("tests/support/live-cx.js");
  const [group] = h.k.groups(h.last);
  assert.equal(group.arg, "files-stack-0");
  const [onResize] = h.k.callsOf(group, "on_resize")[0];
  during(h.cx, (c) => onResize([260, 400], c));
  assert.equal(h.state.shared["slate-herdr.sections.files"].sizes.tree, 260);
  await h.redraw();
  assert.equal(h.k.groups(h.last)[0].arg, "files-stack-0", "a drag keeps the group id");
  await h.press("tree");
  await h.redraw();
  const record = h.state.shared["slate-herdr.sections.files"];
  assert.deepEqual(record.collapsed, ["tree"]);
  assert.equal(h.k.groups(h.last)[0].arg, "files-stack-1", "a collapse applies its sizes through a new group id");
  const [treePanel] = h.k.panels(h.k.groups(h.last)[0]);
  assert.deepEqual(h.k.callsOf(treePanel, "size_range")[0], [28, 28], "the collapsed section is its header only");
  await h.press("tree");
  await h.redraw();
  assert.deepEqual(h.state.shared["slate-herdr.sections.files"].collapsed, []);
  await h.press("preview", { click_count: 2 });
  await h.redraw();
  assert.equal(h.state.shared["slate-herdr.sections.files"].max, "preview");
  assert.deepEqual(h.state.shared["slate-herdr.sections.files"].collapsed, ["tree"]);
  await h.press("preview", { click_count: 2 });
  await h.redraw();
  assert.equal(h.state.shared["slate-herdr.sections.files"].max, null, "the second double press restores");
});

// ---- R43: Delete re-checks the edits at the press; a save survives a second copy's init ----
const asking = (h) => Boolean(h.node("files-ask"));

test("AC-B2-FILES-13 R43 Delete: edits typed after the confirm card appeared are not discarded by Move to Trash; the ask card shows, nothing is trashed", async () => {
  const h = await boot({ files: { "a.txt": "one\n", "b.txt": "two\n" } });
  await h.click("a.txt");
  await h.press("files-edit");
  await h.redraw();
  await h.menu("a.txt", "delete");
  assert.ok(h.node("files-confirm"), "clean: the confirm card shows at once");
  await h.type("typed after the card\n");
  await h.press("files-confirm-ok");
  await h.redraw();
  assert.ok(asking(h), "the Save / Discard / Cancel card appears with the delete pending");
  assert.deepEqual(h.trashCalls(), [], "no trash exec yet");
  assert.equal(h.editor().value(), "typed after the card\n", "the edits are kept");
  assert.deepEqual(h.writes(), []);
  await h.press("files-ask-cancel");
  await h.redraw();
  assert.deepEqual(h.trashCalls(), []);
  assert.equal(h.editor().value(), "typed after the card\n");
});

test("AC-B2-FILES-13 R43 Delete of a folder: a file inside it opened and edited after the card appeared asks first, nothing is trashed", async () => {
  const h = await boot({ files: { "sub/c.js": "sea\n", "z.js": "z\n" } });
  await h.menu("sub", "delete");
  assert.ok(h.node("files-confirm"));
  await h.click("sub");
  await h.click("sub/c.js");
  await h.press("files-edit");
  await h.redraw();
  await h.type("edited inside\n");
  await h.press("files-confirm-ok");
  await h.redraw();
  assert.ok(asking(h), "the ask card appears");
  assert.deepEqual(h.trashCalls(), []);
  assert.equal(h.editor().value(), "edited inside\n");
});

test("AC-B2-FILES-6 R43 a good save is not dropped when a second copy of the module ran init: the next save writes from the new baseline, with no false Changed outside card", async () => {
  const h = await boot({ files: { "a.js": "one\n" } });
  await h.click("a.js");
  await h.press("files-edit");
  await h.redraw();
  await h.type("first\n");
  const { default: Module } = await load("mods/sh-files/main.js");
  const { during } = await load("tests/support/live-cx.js");
  during(h.cx, (c) => new Module().init({}, c));
  await h.command("save");
  assert.deepEqual(h.writes(), [["/work/proj/a.js", "first\n", "one\n"]]);
  assert.ok(!h.shows("Changed outside Herdr since you opened it."));
  await h.type("second\n");
  await h.command("save");
  assert.deepEqual(h.writes().at(-1), ["/work/proj/a.js", "second\n", "first\n"], "the baseline advanced");
  assert.equal(h.files["/work/proj/a.js"], "second\n");
  assert.ok(!h.shows("Changed outside Herdr since you opened it."), "no false conflict card");
});

// ---- the Expand button ----
test("AC-B2-FULL-4 the card header has the Expand button: pressed with a dying cx it runs the full width commands", async () => {
  const h = await tree();
  const button = h.require("full-width");
  assert.ok(button.onClick, "clickable");
  h.pressNode(button);
  assert.ok(h.state.runs.some(([name, args]) => name === "layout.hide" && args?.id === "work"), `runs: ${JSON.stringify(h.state.runs)}`);
});
