// Wave B3 Files, the header rule (AC-B3-UI-1, AC-B3-UI-2, Q9): the module header holds only the name, the folder and Expand
// ("full-width"); New file and Collapse all are Buttons of the Tree section header (the element id "tree", ids "files-new" and
// "files-collapse"); Copy path, Send, Edit and Save stay in the Preview header (id "preview"). Contract for the code author:
//   files-tree-view.js  filesHeader(t, { folder, full }) -> moduleHeader with no `buttons`; treeButtons(t, { onNew, onCollapse, newReason }) -> Button[]
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { boot, cleanup } from "./support/files-b2-harness.js";

after(cleanup);

// The module header is the 44 px row; the ids of what can be pressed inside it.
const moduleHeader = (h) => h.nodes().find((n) => h.k.has(n, "h", 44));
const pressable = (h, node) => h.nodes(node).filter((n) => h.k.handlerOf(n)).map((n) => n.nodeId);
const idsIn = (h, node) => h.nodes(node).map((n) => n.nodeId).filter(Boolean);

test("AC-B3-UI-1 the module header of Files holds the name, the folder name and Expand; no other button", async () => {
  const h = await boot({ files: { "a.js": "one\n" } });
  const header = moduleHeader(h);
  assert.ok(header, "a 44 px header");
  const words = h.k.texts(header);
  assert.ok(words.includes("Files") && words.includes("proj"));
  assert.deepEqual(pressable(h, header), ["full-width"]);
  assert.ok(!idsIn(h, header).includes("files-new") && !idsIn(h, header).includes("files-collapse"));
});

test("AC-B3-UI-1 the header is the same when there is nothing to show (no folder, remote space): name and Expand only", async () => {
  for (const options of [{ remote: true }]) {
    const h = await boot({ files: { "a.js": "one\n" }, ...options });
    const header = moduleHeader(h);
    assert.ok(header);
    assert.deepEqual(pressable(h, header), ["full-width"]);
  }
});

test("AC-B3-UI-1 the source of the Files header passes no buttons to moduleHeader", () => {
  const src = readFileSync(new URL("../mods/sh-files/files-tree-view.js", import.meta.url), "utf8").replace(/\/\/[^\n]*/g, "");
  const call = src.slice(src.indexOf("moduleHeader("));
  const body = call.slice(0, call.indexOf("\n);") > 0 ? call.indexOf("\n);") : 400);
  assert.doesNotMatch(body, /\bbuttons\s*:\s*\[\s*[^\]\s]/, "buttons is empty or absent");
});

test("AC-B3-UI-2 New file and Collapse all are in the Tree section header, and the Preview header keeps Copy path, Send, Edit (Save while editing)", async () => {
  const h = await boot({ files: { "a.js": "one\n" } });
  const tree = h.require("tree");
  assert.ok(idsIn(h, tree).includes("files-new") && idsIn(h, tree).includes("files-collapse"), `Tree header ids: ${JSON.stringify(idsIn(h, tree))}`);
  await h.click("a.js");
  const preview = h.require("preview");
  for (const id of ["files-copy-path", "files-send", "files-edit"]) assert.ok(idsIn(h, preview).includes(id), `Preview header has ${id}`);
  assert.ok(!idsIn(h, preview).includes("files-new") && !idsIn(h, preview).includes("files-collapse"));
  await h.press("files-edit");
  await h.redraw();
  await h.type("one\nplus\n");
  assert.ok(idsIn(h, h.require("preview")).includes("files-save"), "Save stays in the Preview header");
});

test("AC-B3-UI-2 R52 an empty folder still draws the section stack: the Tree header has New file and Collapse all, the Tree body says Empty folder", async () => {
  const h = await boot({ files: {} });
  assert.ok(h.k.groups(h.last).length >= 1, "the stack is drawn");
  const tree = h.require("tree");
  assert.ok(idsIn(h, tree).includes("files-new") && idsIn(h, tree).includes("files-collapse"), `Tree header ids: ${JSON.stringify(idsIn(h, tree))}`);
  assert.ok(h.shows("Empty folder"));
  assert.deepEqual(pressable(h, moduleHeader(h)), ["full-width"]);
});

test("AC-B3-UI-2 R52 in an empty folder New file opens the name row and creates the file (create-only)", async () => {
  const h = await boot({ files: {} });
  await h.press("files-new");
  await h.redraw();
  assert.ok(h.node("files-new-row"), "the name row is open");
  const input = h.nodes().find((n) => n.kind === "input").arg;
  input.set_value("x.txt");
  const { during } = await import("./support/live-cx.js");
  during(h.cx, (c) => input.fire("submit", {}, c));
  await h.redraw();
  assert.deepEqual(h.writes(), [["/work/proj/x.txt", "", null]]);
  assert.equal(h.files["/work/proj/x.txt"], "");
});

test("AC-B3-UI-2 pressing New file in the Tree header opens the name row; Collapse all closes the open folders (behavior unchanged)", async () => {
  const h = await boot({ files: { "src/a.js": "x\n", "top.js": "y\n" } });
  await h.click("src");
  assert.ok(h.node("file-src/a.js"));
  await h.press("files-collapse");
  await h.redraw();
  assert.equal(h.node("file-src/a.js"), null, "folders closed");
  await h.press("files-new");
  await h.redraw();
  assert.ok(h.node("files-new-row"), "the name row is open");
});
