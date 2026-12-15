// AC-B2-FILES-8 [critical: data]: a binary file, a file of 1 MB or more (Herdr reads at most 1 MiB, so a save would cut it), a text that
// holds U+FFFD (a lossy read) or a remote space cannot be edited: Edit is disabled with the reason in words and no write can run.
// Contract fixed here for the code author:
//   files-model.js  editGuard({ kind, size, remote, text }) -> { ok: true } | { ok: false, reason }
//     kind = the previewModel kind ("text" or "message"); size = bytes (the real size, see readFile); remote = the space is remote;
//     text = the text read (null for none). Refused: kind not "text"; text with a NUL ("Binary files cannot be edited"); size >= 1_000_000
//     ("Files of 1 MB or more cannot be edited"); remote ("Works on this Mac only"); text with U+FFFD ("This file is not valid UTF-8 text").
//   module: the Edit button has the id "files-edit". Refused: it is drawn at 70 % opacity with the reason in its tooltip and a press does
//     nothing (no editable EditorState is made); Save (button or command "save") writes nothing.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { boot, cleanup, load } from "./support/files-b2-harness.js";

after(cleanup);
const model = () => load("mods/sh-files/files-model.js");
const guardOf = async () => {
  const { editGuard } = await model();
  assert.equal(typeof editGuard, "function", "files-model.js exports editGuard");
  return editGuard;
};
const GOOD = { kind: "text", size: 100, remote: false, text: "hello\n" };

test("AC-B2-FILES-8 editGuard: a small text file on this Mac can be edited", async () => {
  const editGuard = await guardOf();
  assert.deepEqual(editGuard(GOOD), { ok: true });
  assert.deepEqual(editGuard({ ...GOOD, size: 999_999 }), { ok: true });
  assert.deepEqual(editGuard({ ...GOOD, text: "", size: 0 }), { ok: true });
});

test("AC-B2-FILES-8 editGuard: a binary file is refused with the reason in words", async () => {
  const editGuard = await guardOf();
  const r = editGuard({ ...GOOD, text: "a\0b", size: 3 });
  assert.equal(r.ok, false);
  assert.match(r.reason, /binary/i);
});

test("AC-B2-FILES-8 editGuard: a preview that is a message (binary, too large, error) is never editable", async () => {
  const editGuard = await guardOf();
  const r = editGuard({ ...GOOD, kind: "message" });
  assert.equal(r.ok, false);
  assert.equal(typeof r.reason, "string");
  assert.ok(r.reason.length > 0);
});

test("AC-B2-FILES-8 editGuard: 1 MB or more is refused with the reason in words, also at the 1 MiB read cap", async () => {
  const editGuard = await guardOf();
  for (const size of [1_000_000, 1_048_575, 1_048_576, 5_000_000]) {
    const r = editGuard({ ...GOOD, size });
    assert.equal(r.ok, false, String(size));
    assert.match(r.reason, /1 MB/, String(size));
  }
});

test("AC-B2-FILES-8 editGuard: a remote space is refused with the reason in words", async () => {
  const editGuard = await guardOf();
  const r = editGuard({ ...GOOD, remote: true });
  assert.equal(r.ok, false);
  assert.match(r.reason, /this Mac only/i);
});

test("AC-B2-FILES-8 editGuard: a text with U+FFFD is refused (a lossy read must never be written back)", async () => {
  const editGuard = await guardOf();
  const r = editGuard({ ...GOOD, text: "caf�\n" });
  assert.equal(r.ok, false);
  assert.match(r.reason, /UTF-8/);
});

test("AC-B2-FILES-8 saveFile called directly with a refusing guard writes nothing, for every refusal", async () => {
  const { saveFile } = await model();
  const editGuard = await guardOf();
  const writes = [];
  const deps = { writeTextFile: async (...args) => { writes.push(args); } };
  const refusals = [
    { ...GOOD, text: "a\0b" }, { ...GOOD, size: 1_048_576 }, { ...GOOD, remote: true }, { ...GOOD, text: "x�" }, { ...GOOD, kind: "message" },
  ];
  for (const refusal of refusals) {
    const guard = editGuard(refusal);
    assert.equal(guard.ok, false);
    const r = await saveFile({ abs: "/work/proj/a.js", text: "new text", loaded: "old text", guard, deps });
    assert.equal(r.ok, false);
  }
  assert.deepEqual(writes, []);
});

// ---- the module ----
const editReason = (h) => {
  const node = h.require("files-edit");
  return { node, tips: h.k.callsOf(node, "tooltip").map(([tip]) => String(tip)), dim: h.k.has(node, "opacity", 0.7) };
};
const nothingEditable = (h) => h.k.editorState.made.every((s) => s.opts.readonly !== false);

async function refused(files, path, reason) {
  const h = await boot({ files });
  await h.click(path);
  const { node, tips, dim } = editReason(h);
  assert.ok(dim, "70 % opacity");
  assert.ok(tips.some((tip) => reason.test(tip)), `the reason is in the tooltip; tips: ${JSON.stringify(tips)}`);
  if (h.k.handlerOf(node)) h.pressNode(node);
  await h.redraw();
  assert.ok(nothingEditable(h), "no editable state was made");
  await h.command("save");
  assert.deepEqual(h.writes(), [], "no write ran");
  return h;
}

test("AC-B2-FILES-8 a binary file: the preview says Binary file, Edit is disabled with the reason, a press and Save write nothing", async () => {
  const h = await refused({ "x.bin": "a\0b" }, "x.bin", /binary/i);
  assert.ok(h.shows("Binary file"));
});

test("AC-B2-FILES-8 a file over 1 MB (cut at the 1 MiB read cap): Edit is disabled with the reason, a press and Save write nothing", async () => {
  await refused({ "big.log": "x".repeat(1_100_000) }, "big.log", /1 MB/);
});

test("AC-B2-FILES-8 a file of exactly 1,000,000 bytes shows its text but cannot be edited", async () => {
  const h = await refused({ "edge.txt": "x".repeat(1_000_000) }, "edge.txt", /1 MB/);
  assert.ok(h.editor(), "the read-only preview is drawn");
});

test("AC-B2-FILES-8 a file just under 1 MB can be edited: Edit is enabled and makes an editable state", async () => {
  const h = await boot({ files: { "ok.txt": "x".repeat(999_999) } });
  await h.click("ok.txt");
  const { dim } = editReason(h);
  assert.equal(dim, false);
  await h.press("files-edit");
  await h.redraw();
  assert.equal(h.editor().opts.readonly, false);
});

test("AC-B2-FILES-8 a text with U+FFFD (not valid UTF-8 on disk) is shown but cannot be edited", async () => {
  await refused({ "bad.txt": "caf�\n" }, "bad.txt", /UTF-8/);
});

test("AC-B2-FILES-8 a remote space shows 'Works on this Mac only': nothing is read, no editor, and a save command writes nothing", async () => {
  const h = await boot({ files: { "a.js": "one\n" }, remote: true });
  assert.ok(h.shows("Works on this Mac only"));
  assert.equal(h.editor(), null);
  await h.command("save");
  assert.deepEqual(h.writes(), []);
  assert.deepEqual(h.k.counts.reads, [], "no local path is read");
  assert.ok(h.k.editorState.made.length === 0, "no editor state at all");
});
