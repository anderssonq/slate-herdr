// AC-B2-FILES-6 [critical: data]: a file changed on disk since it was opened is never overwritten by a save. The write is a
// compare-and-swap: writeTextFile(abs, text, loaded) and nothing else. Reason: an outside edit lost to a save.
// Contract fixed here for the code author:
//   files-model.js  OUTSIDE_MESSAGE = "Changed outside Herdr since you opened it."
//                   saveFile({ abs, text, loaded, guard, deps }) -> Promise<result>, deps = { writeTextFile }, guard = editGuard(...) result
//     !guard.ok            -> { ok: false, reason: guard.reason }, no write call
//     text === loaded      -> { ok: true, wrote: false }, no write call
//     else exactly ONE call deps.writeTextFile(abs, text, loaded); no read before it, no retry after it
//     a rejected write     -> { ok: false, message: <words> }; for an outside change { ok: false, conflict: true, message: OUTSIDE_MESSAGE }
//     a good write         -> { ok: true, wrote: true }
//   module (main.js): Save = button "files-save" or the command "save" (keys.json mod:sh-files cmd-s). A conflict shows the exact message
//     and the buttons "files-reload" (reads the disk again, drops the edits) and "files-keep" (closes the banner, stays edited).
//     There is no Overwrite. The module never calls writeTextFile except createFile (expected null) and saveFile (expected loaded).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { realHost } from "./support/real-host.js";
import { boot, cleanup, load } from "./support/files-b2-harness.js";

after(cleanup);
const MESSAGE = "Changed outside Herdr since you opened it.";
const temps = [];
after(() => { for (const t of temps) rmSync(t, { recursive: true, force: true }); });

// A temp folder with a.js on disk and a host whose writes are recorded.
function setup(text = "opened text") {
  const temp = mkdtempSync(join(tmpdir(), "slate-herdr-fsave-"));
  temps.push(temp);
  const file = join(temp, "a.js");
  writeFileSync(file, text);
  const host = realHost({ root: temp });
  const writes = [];
  const deps = {
    readTextFile: host.readTextFile,
    writeTextFile: async (path, body, previous) => { writes.push([path, body, previous]); return host.writeTextFile(path, body, previous); },
  };
  return { file, deps, writes };
}
const read = (file) => readFileSync(file, "utf8");
const model = () => load("mods/sh-files/files-model.js");
const OK = { ok: true };

test("AC-B2-FILES-6 OUTSIDE_MESSAGE is the words of the spec", async () => {
  const { OUTSIDE_MESSAGE } = await model();
  assert.equal(OUTSIDE_MESSAGE, MESSAGE);
});

test("AC-B2-FILES-6 a file changed outside since it was opened: nothing is written and the message shows", async () => {
  const { saveFile } = await model();
  const s = setup();
  writeFileSync(s.file, "changed by another program");
  const r = await saveFile({ abs: s.file, text: "my edit", loaded: "opened text", guard: OK, deps: s.deps });
  assert.equal(read(s.file), "changed by another program");
  assert.equal(r.ok, false);
  assert.equal(r.conflict, true);
  assert.equal(r.message, MESSAGE);
});

test("AC-B2-FILES-6 the only write is writeTextFile(abs, text, loaded): the baseline is the text as it was loaded, never null, never the outside text", async () => {
  const { saveFile } = await model();
  const s = setup();
  writeFileSync(s.file, "changed by another program");
  await saveFile({ abs: s.file, text: "my edit", loaded: "opened text", guard: OK, deps: s.deps });
  assert.deepEqual(s.writes, [[s.file, "my edit", "opened text"]]);
});

test("AC-B2-FILES-6 a rejected write is not tried again with another snapshot", async () => {
  const { saveFile } = await model();
  const s = setup();
  writeFileSync(s.file, "changed by another program");
  await saveFile({ abs: s.file, text: "my edit", loaded: "opened text", guard: OK, deps: s.deps });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(s.writes.length, 1, "one attempt, no retry");
  assert.equal(read(s.file), "changed by another program");
});

test("AC-B2-FILES-6 a change that only touches whitespace or the end of the file still counts as outside", async () => {
  const { saveFile } = await model();
  for (const outside of ["opened text\n", " opened text", "opened  text"]) {
    const s = setup();
    writeFileSync(s.file, outside);
    const r = await saveFile({ abs: s.file, text: "my edit", loaded: "opened text", guard: OK, deps: s.deps });
    assert.equal(r.ok, false, JSON.stringify(outside));
    assert.equal(r.conflict, true);
    assert.equal(read(s.file), outside);
  }
});

test("AC-B2-FILES-6 an unchanged file saves, and a second save from the new baseline works", async () => {
  const { saveFile } = await model();
  const s = setup();
  const r = await saveFile({ abs: s.file, text: "first edit", loaded: "opened text", guard: OK, deps: s.deps });
  assert.equal(r.ok, true);
  assert.equal(read(s.file), "first edit");
  const again = await saveFile({ abs: s.file, text: "second edit", loaded: "first edit", guard: OK, deps: s.deps });
  assert.equal(again.ok, true);
  assert.equal(read(s.file), "second edit");
});

test("AC-B2-FILES-6 after our own save, a save from the old baseline is a conflict and keeps our text", async () => {
  const { saveFile } = await model();
  const s = setup();
  await saveFile({ abs: s.file, text: "first edit", loaded: "opened text", guard: OK, deps: s.deps });
  const stale = await saveFile({ abs: s.file, text: "late edit", loaded: "opened text", guard: OK, deps: s.deps });
  assert.equal(stale.conflict, true);
  assert.equal(read(s.file), "first edit");
});

test("AC-B2-FILES-6 text equal to the loaded text writes nothing (no call at all)", async () => {
  const { saveFile } = await model();
  const s = setup();
  const r = await saveFile({ abs: s.file, text: "opened text", loaded: "opened text", guard: OK, deps: s.deps });
  assert.equal(r.ok, true);
  assert.deepEqual(s.writes, []);
});

test("AC-B2-FILES-6 a file deleted outside is not made again by a save", async () => {
  const { saveFile } = await model();
  const s = setup();
  rmSync(s.file);
  const r = await saveFile({ abs: s.file, text: "my edit", loaded: "opened text", guard: OK, deps: s.deps });
  assert.equal(r.ok, false);
  assert.throws(() => read(s.file), /ENOENT/);
});

test("AC-B2-FILES-6 a write that fails for another reason is a refusal with words, the file is unchanged and nothing is tried again", async () => {
  const { saveFile } = await model();
  const s = setup();
  let calls = 0;
  const deps = { writeTextFile: async () => { calls++; throw new Error("disk full"); } };
  const r = await saveFile({ abs: s.file, text: "my edit", loaded: "opened text", guard: OK, deps });
  assert.equal(r.ok, false);
  assert.equal(typeof (r.message ?? r.error), "string");
  assert.equal(calls, 1);
  assert.equal(read(s.file), "opened text");
});

test("AC-B2-FILES-6 a guard that says no writes nothing, whatever the text", async () => {
  const { saveFile } = await model();
  const s = setup();
  const r = await saveFile({ abs: s.file, text: "my edit", loaded: "opened text", guard: { ok: false, reason: "Binary files cannot be edited" }, deps: s.deps });
  assert.equal(r.ok, false);
  assert.deepEqual(s.writes, []);
  assert.equal(read(s.file), "opened text");
});

// ---- the module: Save, the banner, Reload and Keep my edits ----
async function editing() {
  const h = await boot({ files: { "a.js": "one\ntwo\n" } });
  await h.click("a.js");
  await h.press("files-edit");
  await h.redraw();
  await h.type("changed\n");
  return h;
}
const A = "/work/proj/a.js";

test("AC-B2-FILES-6 the Save button writes once, with the text as loaded as the baseline, and the file holds the new text", async () => {
  const h = await editing();
  await h.press("files-save");
  await h.redraw();
  assert.deepEqual(h.writes(), [[A, "changed\n", "one\ntwo\n"]]);
  assert.equal(h.files[A], "changed\n");
  assert.ok(!h.shows("Edited"), "saved: no longer Edited");
});

test("AC-B2-FILES-6 the command save (the key cmd-s) does the same as the button", async () => {
  const h = await editing();
  await h.command("save");
  assert.deepEqual(h.writes(), [[A, "changed\n", "one\ntwo\n"]]);
  assert.equal(h.files[A], "changed\n");
});

test("AC-B2-FILES-6 a file changed outside: Save writes nothing over it, shows the exact message with Reload and Keep my edits, and no Overwrite", async () => {
  const h = await editing();
  h.files[A] = "outside edit\n";
  await h.press("files-save");
  await h.redraw();
  assert.equal(h.files[A], "outside edit\n", "the outside edit is untouched");
  assert.ok(h.shows(MESSAGE), `the message shows; drawn: ${JSON.stringify(h.texts())}`);
  assert.ok(h.node("files-reload") && h.node("files-keep"), "Reload and Keep my edits");
  assert.ok(h.shows("Reload") && h.shows("Keep my edits"));
  assert.ok(!h.nodes().some((n) => /overwrite/i.test(n.nodeId ?? "")) && !h.texts().some((s) => /overwrite/i.test(s)), "there is no Overwrite in Files");
  assert.ok(h.writes().every(([, , expected]) => expected === "one\ntwo\n"), "every attempt carried the loaded text");
  assert.equal(h.writes().length, 1, "one attempt only");
  assert.equal(h.editor().value(), "changed\n", "my edits are still in the editor");
});

test("AC-B2-FILES-6 Keep my edits closes the banner, keeps the edits and the Edited mark, and writes nothing", async () => {
  const h = await editing();
  h.files[A] = "outside edit\n";
  await h.press("files-save");
  await h.redraw();
  await h.press("files-keep");
  await h.redraw();
  assert.ok(!h.shows(MESSAGE), "banner closed");
  assert.ok(h.shows("Edited"));
  assert.equal(h.editor().value(), "changed\n");
  assert.equal(h.writes().length, 1, "no new write");
  assert.equal(h.files[A], "outside edit\n");
});

test("AC-B2-FILES-6 after Keep my edits a second Save is still a compare-and-swap against the old baseline, so it cannot overwrite either", async () => {
  const h = await editing();
  h.files[A] = "outside edit\n";
  await h.press("files-save");
  await h.redraw();
  await h.press("files-keep");
  await h.redraw();
  await h.press("files-save");
  await h.redraw();
  assert.equal(h.files[A], "outside edit\n");
  assert.ok(h.writes().every(([, , expected]) => expected === "one\ntwo\n"));
  assert.ok(h.shows(MESSAGE), "the banner comes back");
});

test("AC-B2-FILES-6 Reload reads the disk again: the editor shows the outside text, the edits are dropped, nothing is written", async () => {
  const h = await editing();
  h.files[A] = "outside edit\n";
  await h.press("files-save");
  await h.redraw();
  await h.press("files-reload");
  await h.redraw();
  assert.ok(!h.shows(MESSAGE));
  assert.ok(!h.shows("Edited"));
  assert.equal(h.editor().value(), "outside edit\n");
  assert.equal(h.files[A], "outside edit\n");
  assert.equal(h.writes().length, 1, "only the refused attempt");
});

const WORDS = /outside|changed|deleted|gone|no longer|too large|1 MB|cannot save/i;

test("AC-B2-FILES-6 a file deleted outside is not made again by Save: nothing is recreated and the person is told in words", async () => {
  const h = await editing();
  delete h.files[A];
  await h.press("files-save");
  await h.redraw();
  assert.equal(A in h.files, false, "the file was not recreated");
  assert.ok(h.writes().every(([, , expected]) => expected === "one\ntwo\n"), "any attempt was a compare-and-swap on the loaded text");
  assert.ok(h.texts().some((s) => WORDS.test(s)), `words explain it; drawn: ${JSON.stringify(h.texts())}`);
  assert.equal(h.editor().value(), "changed\n", "the edits stay in the editor");
});

test("AC-B2-FILES-6 a file that grew past 1 MiB outside is never overwritten by a truncating write; the person is told in words", async () => {
  const h = await editing();
  const big = "y".repeat(1_100_000);
  h.files[A] = big;
  await h.press("files-save");
  await h.redraw();
  assert.equal(h.files[A], big, "the big file is untouched");
  assert.ok(h.writes().every(([, , expected]) => expected === "one\ntwo\n"));
  assert.ok(h.texts().some((s) => WORDS.test(s)), `words explain it; drawn: ${JSON.stringify(h.texts())}`);
  assert.equal(h.editor().value(), "changed\n");
});

// ---- the source: no other way to write ----
const argsAt = (src, from) => {
  let depth = 1;
  for (let i = from; i < src.length; i++) {
    if ("([{".includes(src[i])) depth++;
    else if (")]}".includes(src[i]) && --depth === 0) return src.slice(from, i);
  }
  return null;
};
const lastArg = (args) => {
  let depth = 0, start = 0, last = "";
  for (let i = 0; i <= args.length; i++) {
    const c = args[i];
    if (c !== undefined && "([{".includes(c)) depth++;
    else if (c !== undefined && ")]}".includes(c)) depth--;
    else if ((c === "," && depth === 0) || c === undefined) {
      const part = args.slice(start, i).trim();
      if (part) last = part;
      start = i + 1;
    }
  }
  return last;
};

test("AC-B2-FILES-6 every writeTextFile call in sh-files is create-only (null) or the one compare-and-swap of saveFile (loaded); nothing else writes", async () => {
  await model();
  const dir = new URL("mods/sh-files/", new URL("../", import.meta.url)).pathname;
  const kinds = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".js"))) {
    const src = readFileSync(`${dir}${f}`, "utf8").replace(/\/\/[^\n]*/g, "");
    for (const m of src.matchAll(/\bwriteTextFile\s*\(/g)) {
      const args = argsAt(src, m.index + m[0].length);
      assert.ok(args !== null, `${f}: the call is closed`);
      kinds.push(`${f}:${lastArg(args)}`);
    }
    // Real overwrite paths: a force flag, an expected that is read just before the write, or a write whose expected is not loaded / null.
    assert.doesNotMatch(src, /\bforce\b\s*[:=?]|\bforce\s*\)/i, `${f}: no force flag`);
    assert.doesNotMatch(src, /\bwriteTextFile\s*\([^)]*(await|readTextFile)/, `${f}: the baseline is never read just before the write`);
  }
  for (const k of kinds) assert.match(k, /:(null|loaded)$/, `${k}: the third argument is null (create) or loaded (save)`);
  assert.equal(kinds.filter((k) => k.endsWith(":loaded")).length, 1, `one save call; found ${JSON.stringify(kinds)}`);
});
