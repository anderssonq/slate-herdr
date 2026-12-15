// AC-B2-FILES-7 [critical: data]: unsaved edits are never lost and never saved without a press. When the person selects another file,
// Search opens a file, they leave Edit, or the space or folder changes, a card asks Save, Discard or Cancel. Refresh and watch never
// replace the editor text while it is edited. (Delete and Rename ask the same card first: AC-B2-FILES-13, in critical-files-trash-rename.)
// Contract fixed here for the code author:
//   files-model.js  leavePlan({ edited, intent }) -> { ask: true, pending: intent } when edited, else { ask: false }.
//     intent = { type: "select", path } | { type: "open-request", ... } | { type: "leave-edit" } | { type: "place", ... } | { type: "reload" } ...
//   module: the question is the element "files-ask" with the buttons "files-ask-save" (Save), "files-ask-discard" (Discard) and
//     "files-ask-cancel" (Cancel). While it is open nothing else runs (a press on another row is ignored; the first pending intent stays).
//     Save = saveFile then the pending intent, not when the save failed (conflict: the card closes, the banner shows, the edits stay);
//     Discard = drop the edits, then the intent; Cancel = stay, the intent is dropped and is not asked again at once.
//     A space or folder change cannot be vetoed: while edited the module stays on the old place and asks with the new place as the pending intent.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { boot, cleanup, load, openRequest } from "./support/files-b2-harness.js";

after(cleanup);
const A = "/work/proj/a.js";
const FILES = { "a.js": "one\n", "b.js": "bee\n", "c.js": "sea\n" };
const OUTSIDE = "Changed outside Herdr since you opened it.";

async function editing(extra = {}) {
  const h = await boot({ files: { ...FILES, ...extra } });
  await h.click("a.js");
  await h.press("files-edit");
  await h.redraw();
  await h.type("edited\n");
  return h;
}
const asking = (h) => Boolean(h.node("files-ask"));
const selected = (h, path) => h.k.has(h.node(`file-${path}`), "bg", "c:raised");
const valueOf = (h) => h.editor()?.value();

// ---- the pure rule ----
test("AC-B2-FILES-7 leavePlan: no edits means no question; edits mean a question that keeps the intent", async () => {
  const { leavePlan } = await load("mods/sh-files/files-model.js");
  assert.equal(typeof leavePlan, "function", "files-model.js exports leavePlan");
  const intents = [
    { type: "select", path: "b.js" }, { type: "open-request", path: "b.js", line: 3 }, { type: "leave-edit" },
    { type: "place", key: "[\"/work/other\",null]" }, { type: "reload" },
  ];
  for (const intent of intents) {
    assert.deepEqual(leavePlan({ edited: false, intent }), { ask: false }, intent.type);
    assert.deepEqual(leavePlan({ edited: true, intent }), { ask: true, pending: intent }, intent.type);
  }
});

// ---- select another file ----
test("AC-B2-FILES-7 selecting another file with unsaved edits asks first: nothing is written, the text is kept, the card has Save, Discard and Cancel", async () => {
  const h = await editing();
  await h.click("b.js");
  assert.ok(asking(h), `the question shows; ids: ${JSON.stringify(h.nodes().map((n) => n.nodeId).filter(Boolean))}`);
  for (const id of ["files-ask-save", "files-ask-discard", "files-ask-cancel"]) assert.ok(h.node(id), id);
  for (const word of ["Save", "Discard", "Cancel"]) assert.ok(h.shows(word), word);
  assert.deepEqual(h.writes(), []);
  assert.equal(valueOf(h), "edited\n");
  assert.equal(h.files[A], "one\n");
});

test("AC-B2-FILES-7 Cancel stays on the file with the edits; the question does not come back by itself", async () => {
  const h = await editing();
  await h.click("b.js");
  await h.press("files-ask-cancel");
  await h.redraw();
  assert.ok(!asking(h));
  assert.equal(valueOf(h), "edited\n");
  assert.ok(h.shows("Edited"));
  assert.ok(selected(h, "a.js") && !selected(h, "b.js"));
  await h.redraw();
  await h.redraw();
  assert.ok(!asking(h), "still closed after more renders");
  assert.deepEqual(h.writes(), []);
});

test("AC-B2-FILES-7 Discard drops the edits without a write and opens the other file", async () => {
  const h = await editing();
  await h.click("b.js");
  await h.press("files-ask-discard");
  await h.redraw();
  assert.ok(!asking(h));
  assert.equal(valueOf(h), "bee\n");
  assert.ok(!h.shows("Edited"));
  assert.deepEqual(h.writes(), []);
  assert.equal(h.files[A], "one\n", "the file on disk is as it was");
});

test("AC-B2-FILES-7 Save writes the edits (compare-and-swap) and only then opens the other file", async () => {
  const h = await editing();
  await h.click("b.js");
  await h.press("files-ask-save");
  await h.redraw();
  assert.deepEqual(h.writes(), [[A, "edited\n", "one\n"]]);
  assert.equal(h.files[A], "edited\n");
  assert.ok(!asking(h));
  assert.equal(valueOf(h), "bee\n");
});

test("AC-B2-FILES-7 Save that fails (the file changed outside) does not run the pending intent: the edits stay and the banner shows", async () => {
  const h = await editing();
  h.files[A] = "outside\n";
  await h.click("b.js");
  await h.press("files-ask-save");
  await h.redraw();
  assert.equal(h.files[A], "outside\n", "the outside edit is untouched");
  assert.equal(valueOf(h), "edited\n", "the edits are kept");
  assert.ok(h.shows(OUTSIDE));
  assert.ok(selected(h, "a.js") && !selected(h, "b.js"), "still on a.js");
});

test("AC-B2-FILES-7 while the question is open a press on another row does nothing; the first pending intent is the one that runs", async () => {
  const h = await editing();
  await h.click("b.js");
  await h.click("c.js");
  assert.ok(asking(h));
  await h.press("files-ask-discard");
  await h.redraw();
  assert.equal(valueOf(h), "bee\n", "b.js (the first pending), not c.js");
  assert.deepEqual(h.writes(), []);
});

test("AC-B2-FILES-7 the edits are never saved without a press: time, renders and polls with a question open write nothing", async () => {
  const h = await editing();
  await h.click("b.js");
  for (let i = 0; i < 3; i++) { await h.redraw(); await h.poll(); }
  assert.deepEqual(h.writes(), []);
  assert.equal(h.files[A], "one\n");
  assert.ok(asking(h));
});

// ---- a Search hit ----
test("AC-B2-FILES-7 a Search request to open a file with unsaved edits asks first; Discard opens it, Cancel keeps the edits and the request is not asked again", async () => {
  const h = await editing();
  h.state.shared["slate-herdr.open"] = openRequest("b.js", 1);
  await h.redraw();
  assert.ok(asking(h), "the question shows");
  assert.equal(valueOf(h), "edited\n");
  await h.press("files-ask-cancel");
  await h.redraw();
  await h.redraw();
  assert.ok(!asking(h), "the same request is not asked again");
  assert.equal(valueOf(h), "edited\n");
  h.state.shared["slate-herdr.open"] = openRequest("b.js", 1);
  await h.redraw();
  assert.ok(asking(h), "a new request asks again");
  await h.press("files-ask-discard");
  await h.redraw();
  assert.equal(valueOf(h), "bee\n");
  assert.deepEqual(h.writes(), []);
});

// ---- leave Edit ----
test("AC-B2-FILES-7 leaving Edit with unsaved edits asks first; Cancel keeps editing, Discard goes back to the saved text, Save writes then leaves", async () => {
  const h = await editing();
  await h.press("files-edit");
  await h.redraw();
  assert.ok(asking(h), "the question shows");
  assert.equal(valueOf(h), "edited\n");
  await h.press("files-ask-cancel");
  await h.redraw();
  assert.equal(h.editor().opts.readonly, false, "still editing");
  assert.equal(valueOf(h), "edited\n");
  await h.press("files-edit");
  await h.redraw();
  await h.press("files-ask-discard");
  await h.redraw();
  assert.equal(h.editor().opts.readonly, true, "read-only again");
  assert.equal(valueOf(h), "one\n", "the saved text");
  assert.deepEqual(h.writes(), []);
});

test("AC-B2-FILES-7 leaving Edit with Save writes the edits, then the preview is read-only with the new text", async () => {
  const h = await editing();
  await h.press("files-edit");
  await h.redraw();
  await h.press("files-ask-save");
  await h.redraw();
  assert.deepEqual(h.writes(), [[A, "edited\n", "one\n"]]);
  assert.equal(h.editor().opts.readonly, true);
  assert.equal(valueOf(h), "edited\n");
});

test("AC-B2-FILES-7 leaving Edit with no edits asks nothing", async () => {
  const h = await boot({ files: FILES });
  await h.click("a.js");
  await h.press("files-edit");
  await h.redraw();
  await h.press("files-edit");
  await h.redraw();
  assert.ok(!asking(h));
  assert.equal(h.editor().opts.readonly, true);
});

// ---- a space or folder change ----
async function moveToOther(h) {
  h.files["/work/other/z.js"] = "zed\n";
  h.world.spaces = [{ id: "s2", active: true, folder: "/work/other" }];
  h.world.panes = [{ pane: "p2", cwd: "/work/other" }];
  h.focus.current = { space: "s2", tab: "t1", pane: "p2", terminal: "t2", shown: null, agent: null, cwd: "/work/other" };
  await h.redraw();
}

test("AC-B2-FILES-7 a space change cannot be vetoed: while edited the module stays on the old place, keeps the edits and asks", async () => {
  const h = await editing();
  await moveToOther(h);
  assert.ok(asking(h), "the question shows");
  assert.equal(valueOf(h), "edited\n");
  assert.ok(h.node("file-a.js"), "the old tree is still drawn");
  assert.equal(h.node("file-z.js"), null);
  assert.deepEqual(h.writes(), []);
});

test("AC-B2-FILES-7 a space change: Discard moves to the new place without a write", async () => {
  const h = await editing();
  await moveToOther(h);
  await h.press("files-ask-discard");
  await h.redraw();
  assert.ok(h.node("file-z.js"), "the new tree shows");
  assert.equal(h.node("file-a.js"), null);
  assert.deepEqual(h.writes(), []);
  assert.equal(h.files[A], "one\n");
});

test("AC-B2-FILES-7 a space change: Save writes the edits, then moves to the new place", async () => {
  const h = await editing();
  await moveToOther(h);
  await h.press("files-ask-save");
  await h.redraw();
  assert.deepEqual(h.writes(), [[A, "edited\n", "one\n"]]);
  assert.ok(h.node("file-z.js"));
});

test("AC-B2-FILES-7 a space change: Cancel stays on the old place with the edits, and the question does not come back at once", async () => {
  const h = await editing();
  await moveToOther(h);
  await h.press("files-ask-cancel");
  await h.redraw();
  await h.redraw();
  assert.ok(!asking(h));
  assert.ok(h.node("file-a.js"));
  assert.equal(valueOf(h), "edited\n");
  assert.deepEqual(h.writes(), []);
});

// ---- refresh, watch, poll, hide ----
test("AC-B2-FILES-7 a refresh from the folder watch never replaces the text while it is edited, even when the file changed on disk", async () => {
  const h = await editing();
  h.files[A] = "outside\n";
  await h.emit([A]);
  await h.fireDebounce();
  await h.redraw();
  assert.equal(valueOf(h), "edited\n");
  assert.ok(h.shows("Edited"));
  assert.deepEqual(h.writes(), []);
  assert.equal(h.files[A], "outside\n");
});

test("AC-B2-FILES-7 the 10 s poll never replaces the text while it is edited and never writes", async () => {
  const h = await editing();
  h.files[A] = "outside\n";
  await h.poll();
  await h.poll();
  await h.redraw();
  assert.equal(valueOf(h), "edited\n");
  assert.deepEqual(h.writes(), []);
});

test("AC-B2-FILES-7 R38 hiding the panel keeps the edits in memory and writes nothing; the card asks when the panel shows again", async () => {
  const h = await editing();
  const layout = h.state.layout;
  h.state.layout = { ...layout, children: layout.children.map((c) => (c.id === "side-panel" ? { ...c, hidden: true } : c)) };
  await h.redraw();
  await h.poll();
  assert.equal(valueOf(h), "edited\n", "the edits are kept while hidden");
  assert.deepEqual(h.writes(), []);
  h.state.layout = layout;
  await h.redraw();
  await h.redraw();
  assert.ok(asking(h), "the card asks when the panel shows again");
  assert.equal(valueOf(h), "edited\n");
  assert.deepEqual(h.writes(), [], "never saved without a press");
  await h.press("files-ask-cancel");
  await h.redraw();
  assert.equal(valueOf(h), "edited\n");
  assert.ok(h.shows("Edited"));
});

test("AC-B2-FILES-7 switching to another module keeps the edits and writes nothing", async () => {
  const h = await editing();
  const layout = h.state.layout;
  h.state.layout = { ...layout, children: layout.children.map((c) => (c.id === "side-panel" ? { ...c, children: c.children.map((b) => ({ ...b, active: "git" })) } : c)) };
  await h.redraw();
  assert.equal(valueOf(h), "edited\n");
  assert.deepEqual(h.writes(), []);
  h.state.layout = layout;
  await h.redraw();
  assert.equal(valueOf(h), "edited\n");
  assert.ok(h.shows("Edited"));
  assert.deepEqual(h.writes(), []);
});

test("AC-B2-FILES-7 typing then restoring the saved text is not an edit (no Edited mark, nothing to ask)", async () => {
  const h = await boot({ files: FILES });
  await h.click("a.js");
  await h.press("files-edit");
  await h.redraw();
  await h.type("one\n");
  assert.ok(!h.shows("Edited"));
  await h.click("b.js");
  assert.ok(!asking(h));
  assert.equal(valueOf(h), "bee\n");
});
