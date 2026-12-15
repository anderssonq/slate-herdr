// R26 live cx for Wave B3 Files: a file click (and a Search request) opens a collapsed or hidden Preview. Every click, press and render
// runs through `during` (tests/support/live-cx.js via the harness): the cx dies when the call returns.
//   AC-B3-FILES-1  a file click opens the Preview (collapsed, hidden, or collapsed by Maximize on Tree); a Tree maximize ends and the sizes
//                  from before come back; also a click on the file that is already selected (Q10); the open state is stored (AC-B2-UI-5)
//   AC-B3-FILES-2  a folder click leaves the Preview as it is
//   AC-B3-FILES-3  a Search open request opens the Preview at the hit line
// AC-B3-FILES-4 (unsaved edits, [critical: data]) is in tests/critical-files-b3.test.js.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { boot, cleanup, openRequest } from "./support/files-b2-harness.js";

after(cleanup);
const KEY = "slate-herdr.sections.files";
const record = (over = {}) => ({ v: 1, sizes: { tree: 240 }, collapsed: [], hidden: [], max: null, before: null, epoch: 0, ...over });
const FILES = { "a.js": "one\n", "b.js": "bee\n", "src/c.js": "sea\n" };
const stored = (h) => h.state.shared[KEY];
const previewOpen = (h) => !stored(h)?.collapsed?.includes("preview") && !stored(h)?.hidden?.includes("preview") && h.editor() !== null;

test("AC-B3-FILES-1 a file click while the Preview is collapsed opens it and shows the file; the open state is stored", async () => {
  const h = await boot({ files: FILES });
  h.state.shared[KEY] = record({ collapsed: ["preview"] });
  await h.redraw();
  assert.equal(h.editor(), null, "collapsed: no Editor drawn");
  await h.click("a.js");
  assert.deepEqual(stored(h).collapsed, [], "the Preview is open in the stored record");
  assert.equal(stored(h).epoch, 1, "the group id changed so the sizes apply");
  assert.equal(h.editor()?.value(), "one\n");
  assert.ok(h.k.has(h.node("file-a.js"), "bg", "c:raised"));
});

test("AC-B3-FILES-1 a file click while the Preview is hidden shows it again", async () => {
  const h = await boot({ files: FILES });
  h.state.shared[KEY] = record({ hidden: ["preview"] });
  await h.redraw();
  await h.click("a.js");
  assert.ok(!stored(h).hidden.includes("preview"));
  assert.equal(h.editor()?.value(), "one\n");
});

test("AC-B3-FILES-1 Maximize on Tree collapsed the Preview: a file click ends the maximize and brings the sizes from before back", async () => {
  const h = await boot({ files: FILES });
  h.state.shared[KEY] = record({ sizes: { tree: 260 } });
  await h.redraw();
  await h.press("tree", { click_count: 2 });
  await h.redraw();
  assert.equal(stored(h).max, "tree");
  assert.deepEqual(stored(h).collapsed, ["preview"]);
  await h.click("a.js");
  assert.equal(stored(h).max, null, "the maximize ended");
  assert.deepEqual(stored(h).collapsed, [], "the Preview is open");
  assert.equal(stored(h).sizes.tree, 260, "the sizes from before");
  assert.equal(h.editor()?.value(), "one\n");
});

test("AC-B3-FILES-1 Q10 a click on the file that is already selected opens a collapsed Preview too", async () => {
  const h = await boot({ files: FILES });
  await h.click("a.js");
  assert.ok(previewOpen(h));
  await h.press("preview");
  await h.redraw();
  assert.ok(stored(h).collapsed.includes("preview"), "collapsed by its header");
  assert.equal(h.editor(), null);
  await h.click("a.js");
  assert.deepEqual(stored(h).collapsed, []);
  assert.equal(h.editor()?.value(), "one\n");
});

test("AC-B3-FILES-1 a file click while the Preview is open changes nothing in the stored record (no write, no new group id)", async () => {
  const h = await boot({ files: FILES });
  await h.click("a.js");
  const sets = [];
  const store = h.state.shared;
  h.state.shared = new Proxy(store, { set(target, key, value) { sets.push(key); target[key] = value; return true; } });
  await h.click("b.js");
  assert.ok(!sets.includes(KEY), "no sections write for a click on an open Preview");
  assert.equal(h.editor()?.value(), "bee\n");
});

test("AC-B3-FILES-2 a folder click while the Preview is collapsed only opens or closes the folder; the Preview stays collapsed and nothing is stored", async () => {
  const h = await boot({ files: FILES });
  h.state.shared[KEY] = record({ collapsed: ["preview"] });
  await h.redraw();
  const sets = [];
  const store = h.state.shared;
  h.state.shared = new Proxy(store, { set(target, key, value) { sets.push(key); target[key] = value; return true; } });
  await h.click("src");
  assert.ok(h.node("file-src/c.js"), "the folder opened");
  await h.click("src");
  assert.equal(h.node("file-src/c.js"), null, "and closed");
  assert.deepEqual(stored(h).collapsed, ["preview"]);
  assert.equal(h.editor(), null);
  assert.deepEqual(sets, [], "no write at all");
});

test("AC-B3-FILES-3 a Search request opens a collapsed Preview at the hit line", async () => {
  const h = await boot({ files: { "src/a.js": "l1\nl2\nl3\n", "z.js": "z\n" } });
  h.state.shared[KEY] = record({ collapsed: ["preview"] });
  await h.redraw();
  h.state.shared["slate-herdr.open"] = openRequest("src/a.js", 2);
  await h.redraw();
  await h.redraw();
  assert.deepEqual(stored(h).collapsed, [], "the Preview opened");
  assert.equal(h.editor()?.value(), "l1\nl2\nl3\n");
  const selected = h.editor().calls.some(([name, range]) => name === "set_selected_range" && range?.start === 3 && range?.end === 5);
  assert.ok(selected || h.texts().some((s) => /^Line 2\b/.test(s)), "the hit line shows");
});
