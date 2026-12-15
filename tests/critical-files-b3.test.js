// AC-B3-FILES-4 [critical: data]: with unsaved edits and a collapsed Preview, a click on another file shows the AC-B2-FILES-7 card
// (Save, Discard, Cancel) at card level (R37) before the switch. A click never auto-opens the Preview past it and never drops the edits.
// Cancel keeps the old file and its edits. Contract: the ids of critical-files-unsaved ("files-ask", "files-ask-save", "files-ask-discard",
// "files-ask-cancel"), the section ids "tree" and "preview" and the record under "slate-herdr.sections.files". Every call runs through a dying cx.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { boot, cleanup, openRequest } from "./support/files-b2-harness.js";

after(cleanup);
const KEY = "slate-herdr.sections.files";
const FILES = { "a.js": "one\n", "b.js": "bee\n", "src/c.js": "sea\n" };
const asking = (h) => Boolean(h.node("files-ask"));
const stored = (h) => h.state.shared[KEY];

async function editedAndCollapsed() {
  const h = await boot({ files: FILES });
  await h.click("a.js");
  await h.press("files-edit");
  await h.redraw();
  await h.type("edited\n");
  await h.press("preview");
  await h.redraw();
  assert.ok(stored(h).collapsed.includes("preview"), "collapsed with edits in memory");
  return h;
}

test("AC-B3-FILES-4 with unsaved edits and a collapsed Preview a click on another file shows the card at card level and does not open the Preview past it", async () => {
  const h = await editedAndCollapsed();
  await h.click("b.js");
  assert.ok(asking(h), "the Save / Discard / Cancel card is drawn");
  for (const id of ["files-ask-save", "files-ask-discard", "files-ask-cancel"]) assert.ok(h.node(id), id);
  assert.ok(stored(h).collapsed.includes("preview"), "the Preview was not auto-opened");
  assert.deepEqual(h.writes(), []);
});

test("AC-B3-FILES-4 Cancel keeps the old file and its edits; the switch does not happen", async () => {
  const h = await editedAndCollapsed();
  await h.click("b.js");
  await h.press("files-ask-cancel");
  await h.redraw();
  assert.ok(!asking(h));
  assert.ok(h.k.has(h.node("file-a.js"), "bg", "c:raised") && !h.k.has(h.node("file-b.js"), "bg", "c:raised"));
  await h.press("preview");
  await h.redraw();
  assert.equal(h.editor().value(), "edited\n", "the edits are still there");
  assert.deepEqual(h.writes(), []);
});

test("AC-B3-FILES-4 Discard then opens the Preview with the clicked file (no write)", async () => {
  const h = await editedAndCollapsed();
  await h.click("b.js");
  await h.press("files-ask-discard");
  await h.redraw();
  assert.deepEqual(stored(h).collapsed, []);
  assert.equal(h.editor()?.value(), "bee\n");
  assert.deepEqual(h.writes(), []);
});

test("AC-B3-FILES-4 Save writes the edits first (compare-and-swap), then opens the Preview with the clicked file", async () => {
  const g = await editedAndCollapsed();
  await g.click("b.js");
  await g.press("files-ask-save");
  await g.redraw();
  assert.deepEqual(g.writes(), [["/work/proj/a.js", "edited\n", "one\n"]]);
  assert.equal(g.editor()?.value(), "bee\n");
  assert.deepEqual(stored(g).collapsed, []);
});

test("AC-B3-FILES-4 the card is drawn at card level even when both sections are collapsed (R37)", async () => {
  const h = await editedAndCollapsed();
  await h.press("tree");
  await h.redraw();
  assert.ok(stored(h).collapsed.includes("tree"));
  h.state.shared["slate-herdr.open"] = openRequest("b.js", 1);
  await h.redraw();
  assert.ok(asking(h), "the question is drawn at card level");
  assert.deepEqual(h.writes(), []);
});

test("AC-B3-FILES-4 Save on the card that fails (the file changed outside) with the Preview collapsed: b.js does not open, the edits stay, the conflict shows in words", async () => {
  const h = await editedAndCollapsed();
  h.files["/work/proj/a.js"] = "outside\n";
  await h.click("b.js");
  await h.press("files-ask-save");
  await h.redraw();
  assert.equal(h.files["/work/proj/a.js"], "outside\n", "the outside edit is untouched");
  assert.ok(h.writes().every(([, , expected]) => expected === "one\n"), "a compare-and-swap on the loaded text");
  assert.ok(stored(h).collapsed.includes("preview"), "the Preview did not open");
  assert.ok(h.k.has(h.node("file-a.js"), "bg", "c:raised") && !h.k.has(h.node("file-b.js"), "bg", "c:raised"), "still on a.js");
  assert.ok(h.shows("Changed outside Herdr since you opened it."), `the conflict shows; drawn: ${JSON.stringify(h.texts())}`);
  await h.press("preview");
  await h.redraw();
  assert.equal(h.editor().value(), "edited\n", "the edits are kept");
});

// The Preview collapsed by Maximize on the Tree, not by its own header.
async function editedAndMaximized() {
  const h = await boot({ files: FILES });
  await h.click("a.js");
  await h.press("files-edit");
  await h.redraw();
  await h.type("edited\n");
  await h.press("tree", { click_count: 2 });
  await h.redraw();
  assert.equal(stored(h).max, "tree");
  assert.ok(stored(h).collapsed.includes("preview"));
  return h;
}

test("AC-B3-FILES-4 Preview collapsed by Maximize on the Tree: a click on a file with unsaved edits asks first; the maximize and the edits stay until a press", async () => {
  const h = await editedAndMaximized();
  await h.click("b.js");
  assert.ok(asking(h));
  assert.equal(stored(h).max, "tree", "the maximize did not end");
  assert.ok(stored(h).collapsed.includes("preview"));
  assert.deepEqual(h.writes(), []);
  await h.press("files-ask-cancel");
  await h.redraw();
  assert.equal(stored(h).max, "tree");
  await h.press("tree", { click_count: 2 });
  await h.redraw();
  assert.equal(h.editor()?.value(), "edited\n", "the edits are kept");
});

test("AC-B3-FILES-4 Preview collapsed by Maximize: after Discard or Save the Preview opens with the clicked file and the maximize ends", async () => {
  const h = await editedAndMaximized();
  await h.click("b.js");
  await h.press("files-ask-discard");
  await h.redraw();
  assert.equal(stored(h).max, null, "the maximize ended");
  assert.deepEqual(stored(h).collapsed, []);
  assert.equal(h.editor()?.value(), "bee\n");
  assert.deepEqual(h.writes(), []);
  const g = await editedAndMaximized();
  await g.click("b.js");
  await g.press("files-ask-save");
  await g.redraw();
  assert.deepEqual(g.writes(), [["/work/proj/a.js", "edited\n", "one\n"]]);
  assert.equal(stored(g).max, null);
  assert.deepEqual(stored(g).collapsed, []);
  assert.equal(g.editor()?.value(), "bee\n");
});

test("AC-B3-FILES-4 a click on the file that is already selected, with unsaved edits and a collapsed Preview, never drops the edits", async () => {
  const h = await editedAndCollapsed();
  await h.click("a.js");
  assert.deepEqual(h.writes(), []);
  await h.redraw();
  const text = h.editor()?.value();
  assert.equal(text, "edited\n", "the open Preview shows the edits, not a re-read of the file");
});
