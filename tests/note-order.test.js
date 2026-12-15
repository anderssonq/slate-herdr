// The order of the Notes tree (note-order.js), the times behind it and the folders a watcher batch touches (io.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, utimesSync, rmSync } from "node:fs";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "./support/mod-stubs.js";

const { parseOrder, sortEntries, needsTimes } = await import("../lib/note-order.js");
const { capEntries } = await import("../lib/files-tree.js");
const { entryTimes, mergeChanged, touchedFolders } = await import("../lib/io.js");

const files = (...names) => names.map((name) => ({ name, dir: false }));
const dirs = (...names) => names.map((name) => ({ name, dir: true }));
const names = (list) => list.map((e) => e.name);
const workspace = (sortOrder) => JSON.stringify({ main: { type: "split", children: [{ type: "leaf", state: { type: "markdown", state: {} } }] },
  left: { children: [{ type: "tabs", children: [{ type: "leaf", state: { type: "file-explorer", state: { sortOrder } } }] }] } });

test("parseOrder reads the explorer's order, wherever its leaf is", () => {
  for (const order of ["alphabetical", "alphabeticalReverse", "byModifiedTime", "byModifiedTimeReverse", "byCreatedTime", "byCreatedTimeReverse"]) {
    assert.equal(parseOrder(workspace(order)), order);
  }
});

test("parseOrder tells a text that is not JSON (half written) with undefined", () => {
  for (const text of [undefined, "", "{", workspace("byCreatedTime").slice(0, -5)]) assert.equal(parseOrder(text), undefined);
});

test("parseOrder gives null for no file, no explorer and an unknown order", () => {
  for (const text of [null, "[]", "3", "{}", workspace("toString"), workspace(undefined), workspace("byMood")]) assert.equal(parseOrder(text), null);
});

test("names sort as in Obsidian: no case, no accents, numbers by value, symbols before digits before letters", () => {
  const want = ["_index.md", "00 Inbox.md", "note 2.md", "note 10.md"];
  assert.deepEqual(names(sortEntries(files(...[...want].reverse()))), want);
  assert.deepEqual(names(sortEntries(files("README.md", "Home.md", "CLAUDE.md", "Career.md", "zeta.md", "árbol.md"))),
    ["árbol.md", "Career.md", "CLAUDE.md", "Home.md", "README.md", "zeta.md"]);
});

test("a shorter name goes first, without its .md; leading zeros do not count; the result never depends on the input order", () => {
  assert.deepEqual(names(sortEntries(files("a b.md", "a.md", "a-b.md"))), ["a.md", "a b.md", "a-b.md"]);
  assert.deepEqual(names(sortEntries(files("n 010.md", "n 9.md"))), ["n 9.md", "n 010.md"]);
  assert.deepEqual(names(sortEntries(files("a.md", "A.md"))), names(sortEntries(files("A.md", "a.md"))));
});

// Obsidian 1.15.1, getSortedFolderItems: two folders compare by name whatever the order is.
test("folders come first in every order, always by name A-Z", () => {
  const list = [...files("b.md", "a.md"), ...dirs("Z", "_system", "01")];
  const times = new Map([["a.md", { created: 1, modified: 9 }], ["b.md", { created: 2, modified: 3 }]]);
  assert.deepEqual(names(sortEntries(list)), ["_system", "01", "Z", "a.md", "b.md"]);
  assert.deepEqual(names(sortEntries(list, "alphabeticalReverse")), ["_system", "01", "Z", "b.md", "a.md"]);
  assert.deepEqual(names(sortEntries(list, "byCreatedTime", times)), ["_system", "01", "Z", "b.md", "a.md"]);
  assert.deepEqual(names(sortEntries(list, "byCreatedTimeReverse", times)), ["_system", "01", "Z", "a.md", "b.md"]);
  assert.deepEqual(names(sortEntries(list, "byModifiedTime", times)), ["_system", "01", "Z", "a.md", "b.md"]);
  assert.deepEqual(names(sortEntries(list, "byModifiedTimeReverse", times)), ["_system", "01", "Z", "b.md", "a.md"]);
});

test("notes with the same time, or with none read, go by name", () => {
  const times = new Map([["b.md", { created: 5, modified: 5 }], ["a.md", { created: 5, modified: 5 }]]);
  assert.deepEqual(names(sortEntries(files("b.md", "a.md", "c.md"), "byCreatedTime", times)), ["a.md", "b.md", "c.md"]);
  assert.deepEqual(names(sortEntries(files("b.md", "a.md"), "byModifiedTime", null)), ["a.md", "b.md"]);
});

test("only the time orders need times", () => {
  assert.deepEqual(["alphabetical", "alphabeticalReverse", "byCreatedTime", "byModifiedTimeReverse", "toString"].map(needsTimes), [false, false, true, true, false]);
});

test("entryTimes reads real files in one command, names with spaces and accents too, and leaves out a missing one", async () => {
  const dir = mkdtempSync(join(tmpdir(), "herdsidian-times-"));
  try {
    writeFileSync(join(dir, "old one.md"), ""); writeFileSync(join(dir, "ñu.md"), "");
    utimesSync(join(dir, "old one.md"), 1000, 1000);
    const times = await entryTimes(dir, ["old one.md", "ñu.md", "gone.md"], { exec: (cmd, args) =>
      new Promise((resolve) => execFile(cmd, args, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }))) });
    assert.deepEqual([...times.keys()].sort(), ["old one.md", "ñu.md"].sort());
    assert.equal(times.get("old one.md").modified, 1000);
    assert.ok(times.get("ñu.md").created > 1_700_000_000);
  } finally { rmSync(dir, { recursive: true }); }
});

test("entryTimes falls back to the GNU form, uses the modified time with no birth time, and runs nothing for no notes", async () => {
  const calls = [];
  const exec = async (cmd, args) => { calls.push(args[0]); return args[0] === "-f" ? { code: 1, stdout: "  File: \"/v/a.md\"\n", stderr: "" } : { code: 0, stdout: "0 77 /v/a.md\n", stderr: "" }; };
  assert.deepEqual([...await entryTimes("/v", ["a.md"], { exec })], [["a.md", { created: 77, modified: 77 }]]);
  assert.deepEqual(calls, ["-f", "-c"]);
  assert.equal((await entryTimes("/v", [], { exec })).size, 0);
  assert.equal(calls.length, 2);
  assert.equal((await entryTimes("/v", ["a.md"], { exec: async () => { throw new Error("no stat"); } })).size, 0);
});

test("touchedFolders: the folder of a note, a folder itself and the open ones below a moved one", () => {
  const open = ["", "A", "A/B", "AB", "C"];
  assert.deepEqual(touchedFolders(["/v/A/x.md"], "/v", open), ["A"]);
  assert.deepEqual(touchedFolders(["/v/x.md"], "/v", open), [""]);
  assert.deepEqual(touchedFolders(["/v/A"], "/v", open), ["", "A", "A/B"]);
  assert.deepEqual(touchedFolders(["/v/A/"], "/v", open), ["", "A", "A/B"]);
  assert.deepEqual(touchedFolders(["/v/Closed/x.md"], "/v", open), []);
});

test("touchedFolders gives null (all) when the batch says too little", () => {
  for (const changed of [null, undefined, [], ["/v"], ["/v/"], ["/private/v/a.md"], ["/v/a.md", "/elsewhere/b.md"]]) assert.equal(touchedFolders(changed, "/v", [""]), null);
});

test("mergeChanged: everything wins", () => {
  assert.deepEqual(mergeChanged(["a"], ["b"]), ["a", "b"]);
  assert.equal(mergeChanged(null, ["b"]), null);
  assert.equal(mergeChanged(["a"], null), null);
});

test("the Files tab sorts by the same names, with the extension", () => {
  const { list } = capEntries([...files("README.md", "app.js", "a.md", "a.js", "step 10.txt", "step 2.txt"), ...dirs("src", "Docs", ".git-x")], 0);
  assert.deepEqual(names(list), [".git-x", "Docs", "src", "a.js", "a.md", "app.js", "README.md", "step 2.txt", "step 10.txt"]);
});
