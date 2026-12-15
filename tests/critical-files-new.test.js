// AC-FILES-6 [critical: data]: New file with a name that exists, contains "/" or is ".." writes nothing and shows the
// reason in words. It never overwrites. Reason: a file lost to a typed name.
// Contract fixed here for the code author:
//   files-model.js  newFileError(name, siblings) -> reason text, or null when the name is fine.
//                   siblings = names in the target folder (files and folders). The check ignores case (APFS is case blind).
//     ""/blank -> "Name the file"; "." or ".." -> `A file name cannot be ${name}`; contains "/" -> "A file name cannot contain /";
//     taken -> `${name} already exists`
//   files-io.js     createFile({ dir, name, siblings, on }) -> Promise<{ ok: true, path } | { ok: false, reason }>
//     checks newFileError first (no write when it gives a reason); else exactly one writeTextFile(`${dir}/${name}`, "", null);
//     a refused write (the file exists on disk but not in `siblings`) -> { ok: false, reason: `${name} already exists` }, no retry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

const root = new URL("../", import.meta.url);
const rootPath = root.pathname;
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

// The host: writeTextFile records every call and keeps the shipped rule (write only while the file holds `expected`).
async function kit() {
  const stubs = await load("tests/support/mod-stubs.js");
  const writes = [];
  stubs.state.files = {};
  stubs.state.writeTextFile = async (path, text, expected) => {
    writes.push([path, text, expected]);
    const current = path in stubs.state.files ? stubs.state.files[path] : null;
    if (current !== expected) throw new Error(`stale snapshot ${path}`);
    stubs.state.files[path] = text;
  };
  const io = await load("mods/sh-files/files-io.js");
  return { ...stubs, io, writes };
}
const model = () => load("mods/sh-files/files-model.js");

// ---- the reasons, in words ----
test("AC-FILES-6 newFileError: a name that exists is refused in words", async () => {
  const { newFileError } = await model();
  assert.equal(newFileError("a.txt", ["a.txt", "b.txt"]), "a.txt already exists");
});

test("AC-FILES-6 newFileError: a folder with that name counts as taken", async () => {
  const { newFileError } = await model();
  assert.equal(newFileError("src", ["src", "a.js"]), "src already exists");
});

test("AC-FILES-6 newFileError: the case does not make a new name (README.md vs readme.md)", async () => {
  const { newFileError } = await model();
  assert.equal(newFileError("README.md", ["readme.md"]), "README.md already exists");
});

test("AC-FILES-6 newFileError: a name with / is refused in words", async () => {
  const { newFileError } = await model();
  for (const name of ["a/b.txt", "/etc/x", "sub/", "../x", "a/../b", "/"]) assert.equal(newFileError(name, []), "A file name cannot contain /", name);
});

test("AC-FILES-6 newFileError: .. (and .) is refused in words", async () => {
  const { newFileError } = await model();
  assert.equal(newFileError("..", []), "A file name cannot be ..");
  assert.equal(newFileError(".", []), "A file name cannot be .");
});

test("AC-FILES-6 newFileError: an empty or blank name is refused in words", async () => {
  const { newFileError } = await model();
  for (const name of ["", "   ", undefined, null]) assert.equal(newFileError(name, []), "Name the file", String(name));
});

test("AC-FILES-6 newFileError: a fresh name, a dotfile and a name with dots inside are fine", async () => {
  const { newFileError } = await model();
  for (const name of ["new.txt", ".env", "a..b", "...", "my file.md"]) assert.equal(newFileError(name, ["old.txt"]), null, name);
});

// ---- nothing is written ----
test("AC-FILES-6 a name that exists writes nothing and keeps the file as it was", async () => {
  const { io, state, writes } = await kit();
  state.files["/r/a.txt"] = "precious";
  const out = await io.createFile({ dir: "/r", name: "a.txt", siblings: ["a.txt"] });
  assert.equal(out.ok, false);
  assert.equal(out.reason, "a.txt already exists");
  assert.deepEqual(writes, []);
  assert.equal(state.files["/r/a.txt"], "precious");
});

test("AC-FILES-6 a name with / writes nothing, in any form (no file, no folder, no escape from the folder)", async () => {
  const { io, state, writes } = await kit();
  for (const name of ["a/b.txt", "/etc/passwd", "sub/", "../escape.txt", "x/../../y"]) {
    const out = await io.createFile({ dir: "/r", name, siblings: [] });
    assert.equal(out.ok, false, name);
    assert.equal(out.reason, "A file name cannot contain /", name);
  }
  assert.deepEqual(writes, []);
  assert.deepEqual(state.files, {});
});

test("AC-FILES-6 .. and . write nothing", async () => {
  const { io, writes } = await kit();
  const dots = await io.createFile({ dir: "/r/sub", name: "..", siblings: [] });
  assert.equal(dots.ok, false);
  assert.equal(dots.reason, "A file name cannot be ..");
  assert.equal((await io.createFile({ dir: "/r/sub", name: ".", siblings: [] })).ok, false);
  assert.deepEqual(writes, []);
});

test("AC-FILES-6 an empty name writes nothing", async () => {
  const { io, writes } = await kit();
  const out = await io.createFile({ dir: "/r", name: "  ", siblings: [] });
  assert.equal(out.ok, false);
  assert.equal(out.reason, "Name the file");
  assert.deepEqual(writes, []);
});

test("AC-FILES-6 a name that differs only by case writes nothing", async () => {
  const { io, state, writes } = await kit();
  state.files["/r/readme.md"] = "keep";
  const out = await io.createFile({ dir: "/r", name: "README.md", siblings: ["readme.md"] });
  assert.equal(out.ok, false);
  assert.deepEqual(writes, []);
  assert.equal(state.files["/r/readme.md"], "keep");
});

// ---- never overwrite ----
test("AC-FILES-6 a file that exists on disk but is missing from the list is not overwritten, and the reason is in words", async () => {
  const { io, state, writes } = await kit();
  state.files["/r/late.txt"] = "made a second ago by someone else";
  const out = await io.createFile({ dir: "/r", name: "late.txt", siblings: [] });
  assert.equal(out.ok, false);
  assert.equal(out.reason, "late.txt already exists");
  assert.equal(state.files["/r/late.txt"], "made a second ago by someone else");
  assert.equal(writes.length, 1, "one attempt, no retry with another snapshot");
  assert.deepEqual(writes[0], ["/r/late.txt", "", null], "it asked for a file that does not exist yet");
});

test("AC-FILES-6 a good name makes exactly one empty file, asked as 'must not exist yet' (expected null)", async () => {
  const { io, state, writes } = await kit();
  const out = await io.createFile({ dir: "/r/sub", name: "new.txt", siblings: ["old.txt"] });
  assert.deepEqual(out, { ok: true, path: "/r/sub/new.txt" });
  assert.deepEqual(writes, [["/r/sub/new.txt", "", null]]);
  assert.equal(state.files["/r/sub/new.txt"], "");
});

test("AC-FILES-6 a second New file with the same name is refused, so the first file is never replaced", async () => {
  const { io, state, writes } = await kit();
  await io.createFile({ dir: "/r", name: "n.txt", siblings: [] });
  state.files["/r/n.txt"] = "typed since";
  const again = await io.createFile({ dir: "/r", name: "n.txt", siblings: [] });
  assert.equal(again.ok, false);
  assert.equal(state.files["/r/n.txt"], "typed since");
  assert.ok(writes.every(([, text, expected]) => text === "" && expected === null), "every write is empty and create-only");
});

test("AC-FILES-6 a host error other than 'exists' is also a refusal in words, never a throw", async () => {
  const { io, state } = await kit();
  state.writeTextFile = async () => { throw new Error("Permission denied"); };
  const out = await io.createFile({ dir: "/r", name: "p.txt", siblings: [] });
  assert.equal(out.ok, false);
  assert.equal(typeof out.reason, "string");
  assert.ok(out.reason.length > 0);
});

// The text of a call's arguments from `from` (just after "(") to its matching ")", counting brackets; null when unclosed.
function argsAt(src, from) {
  let depth = 1;
  for (let i = from; i < src.length; i++) {
    if ("([{".includes(src[i])) depth++;
    else if (")]}".includes(src[i]) && --depth === 0) return src.slice(from, i);
  }
  return null;
}
// The last top-level argument, trimmed (a trailing comma is ignored).
function lastArg(args) {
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
}

// The icon table is data: its keys are file extensions ("cp", "dd"). It is left out only while it is the exact upstream file (R113);
// a changed copy is scanned as code.
function isIconTable(name, dir) {
  if (name !== "icon-map.js") return false;
  const want = JSON.parse(readFileSync(new URL("scripts/upstream.json", root), "utf8"))["icon-map.js"];
  return typeof want === "string" && createHash("sha256").update(readFileSync(`${dir}/${name}`)).digest("hex") === want;
}

// ---- the source: no other way to write ----
test("AC-FILES-6 every writeTextFile call in sh-files is create-only (third argument null), and nothing else writes", () => {
  const dir = `${rootPath}mods/sh-files`;
  let calls = 0;
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".js") && !isIconTable(n, dir))) {
    const src = readFileSync(`${dir}/${f}`, "utf8").replace(/\/\/[^\n]*/g, "");
    // Only the create path is checked here: the body of createFile. The compare-and-swap save (AC-B2-FILES-6) is covered by
    // critical-files-save, whose source scan allows the one save call with `loaded`.
    const start = src.search(/function\s+createFile\b/);
    const end = start < 0 ? -1 : src.indexOf("\n}", start);
    const body = start < 0 ? "" : src.slice(start, end < 0 ? undefined : end);
    for (const m of body.matchAll(/\bwriteTextFile\s*\(/g)) {
      calls++;
      const args = argsAt(body, m.index + m[0].length);
      assert.ok(args !== null, `${f}: writeTextFile call is closed`);
      assert.equal(lastArg(args), "null", `${f}: writeTextFile(${args}) is create-only`);
    }
    assert.doesNotMatch(src, /["'](touch|tee|cp|mv|truncate|dd)["']/, `${f} writes through no shell command`);
  }
  assert.ok(calls >= 1, "the create call exists in sh-files");
});
