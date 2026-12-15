// D2a fix round (R119, Opus review): the pure, view and real-repo parts. The live parts are in live-cx-changes-d2-review.test.js.
// Points: (3) readSignatures with ONE sh call, (4) colors per whole line, no color over 10000 characters, only the visible columns with
// Wrap off, (5) hunk rows keep no fill, (7) the Viewed tooltip, (8) the Split toggle disabled with its reason, (9) the drawn rows,
// (10) the scroll anchor. Written before the code; red until the fix.
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, symlinkSync, rmSync } from "node:fs";
import { join } from "node:path";
import { makeRepo, cleanTemps } from "./support/repo-kit.js";
import { b2kit } from "./support/b2-kit.js";

after(cleanTemps);
const root = new URL("../", import.meta.url);
const base = (cmd) => String(cmd).split("/").pop();

// ================= (3) readSignatures: one sh call for the work tree =================

let read;
const loaded = import("../mods/sh-changes/changes-read.js").then((m) => { read = m; return null; }, (error) => error);
const test = (name, fn) => nodeTest(name, async (t) => { const error = await loaded; if (error) throw error; return fn(t); });

const rowsOf = async (repo) => {
  const out = await read.readChanges(repo.io, { cwd: repo.dir, on: null });
  assert.equal(out.state, "ready", JSON.stringify(out));
  return [...out.staged, ...out.notStaged];
};
const sigs = (repo, rows) => read.readSignatures(repo.io, { root: repo.dir, on: null }, rows);
const keyOf = (r) => `${r.section}:${r.path}`;
const pick = (rows, section, path) => {
  const hit = rows.find((r) => r.section === section && r.path === path);
  assert.ok(hit, `a ${section} row for ${JSON.stringify(path)}; rows: ${JSON.stringify(rows.map(keyOf))}`);
  return hit;
};
const mark = (n) => `a file that has a signature next to the odd one (${n})`;

test("AC-D2-VIEW-2 R119.3 a link to a folder, a dangling link and a submodule folder hide no other signature", async () => {
  const repo = makeRepo({ files: { "a.txt": "a1\n", "b.txt": "b1\n", "dir/in.txt": "in\n" }, commit: true });
  repo.put("a.txt", "a2\n");
  repo.put("b.txt", "b2\n");
  symlinkSync("dir", join(repo.dir, "linkdir"));
  symlinkSync("nowhere", join(repo.dir, "dangling"));
  // A submodule: a folder with its own repo, committed as a gitlink, then moved on.
  mkdirSync(join(repo.dir, "sub"));
  execFileSync("git", ["-C", join(repo.dir, "sub"), "init", "-q", "-b", "main"]);
  execFileSync("git", ["-C", join(repo.dir, "sub"), "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "s1"]);
  repo.git("add", "sub");
  repo.git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "add sub");
  execFileSync("git", ["-C", join(repo.dir, "sub"), "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "s2"]);
  const rows = await rowsOf(repo);
  for (const path of ["a.txt", "b.txt", "linkdir", "dangling", "sub"]) pick(rows, "not-staged", path);
  const out = await sigs(repo, rows);
  for (const path of ["a.txt", "b.txt"]) assert.equal(typeof out.get(`not-staged:${path}`), "string", mark(path));
  for (const path of ["linkdir", "dangling"]) assert.equal(typeof out.get(`not-staged:${path}`), "string", `a link has a signature: ${path}`);
  assert.equal(out.has("not-staged:sub"), false, "a submodule folder has none: Viewed is off for it");
});

test("AC-D2-VIEW-2 R119.3 a link is its target text: the same link keeps its signature, and a link that becomes a file with the same content changes it", async () => {
  const repo = makeRepo({ files: { "a.txt": "same\n" }, commit: true });
  symlinkSync("a.txt", join(repo.dir, "ln"));
  const first = (await sigs(repo, await rowsOf(repo))).get("not-staged:ln");
  assert.equal(typeof first, "string");
  assert.equal((await sigs(repo, await rowsOf(repo))).get("not-staged:ln"), first, "a second read gives the same");
  rmSync(join(repo.dir, "ln"));
  repo.put("ln", "same\n");
  const second = (await sigs(repo, await rowsOf(repo))).get("not-staged:ln");
  assert.equal(typeof second, "string");
  assert.notEqual(second, first, "a file with the content of the target is not the link");
});

function conflictRepo() {
  const repo = makeRepo({ files: { "uu.txt": "base\n", "ud.txt": "base\n" }, commit: true });
  repo.git("checkout", "-q", "-b", "other");
  repo.put("uu.txt", "from other\n");
  repo.git("rm", "-q", "ud.txt");
  repo.git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-am", "other");
  repo.git("checkout", "-q", "main");
  repo.put("uu.txt", "from main\n");
  repo.put("ud.txt", "ours\n");
  repo.git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-am", "main");
  repo.gitCode("merge", "other");
  return repo;
}

test("AC-D2-VIEW-2 R119.3 a conflict row with its file on disk is hashed, and a conflict file that was removed still has a signature", async () => {
  const repo = conflictRepo();
  let rows = await rowsOf(repo);
  assert.equal(pick(rows, "not-staged", "ud.txt").xy, "UD", "control: the row is UD");
  assert.equal(pick(rows, "not-staged", "uu.txt").xy, "UU", "control: the row is UU");
  const before = await sigs(repo, rows);
  repo.put("ud.txt", "ours, edited\n");
  const after2 = await sigs(repo, rows);
  assert.notEqual(after2.get("not-staged:ud.txt"), before.get("not-staged:ud.txt"), "UD: an edit of the file on disk changes the signature");
  repo.rm("uu.txt");
  rows = await rowsOf(repo);
  const gone = await sigs(repo, rows);
  assert.equal(typeof gone.get("not-staged:uu.txt"), "string", "UU removed: it has a signature");
  assert.equal(typeof gone.get("not-staged:ud.txt"), "string");
});

test("AC-D2-VIEW-2 R119.3 the work tree part is ONE sh call with the paths as arguments and no path in its text; at most 3 host calls in all", async () => {
  const names = ["a b.txt", "new\nline.txt", "-dash.txt", "--flag", "star*.txt", "q\"uote.txt", "it's.txt", "$(x).txt"];
  const repo = makeRepo({ files: Object.fromEntries(names.map((n) => [n, `old ${n}\n`])), commit: true });
  for (const n of names) repo.put(n, `edited ${n}\n`);
  const rows = await rowsOf(repo);
  const before = repo.calls.length;
  const out = await sigs(repo, rows);
  const calls = repo.calls.slice(before);
  assert.ok(calls.length >= 1 && calls.length <= 3, `${calls.length} host calls`);
  const shell = calls.filter(([cmd]) => base(cmd) === "sh");
  assert.equal(shell.length, 1, "one sh call");
  const [, args] = shell[0];
  assert.equal(args[0], "-c");
  for (const n of names) {
    assert.ok(args.slice(3).includes(n), `${JSON.stringify(n)} is an argument`);
    assert.ok(!args[1].includes(n), `${JSON.stringify(n)} is not in the script text`);
  }
  assert.ok(!calls.some(([, a]) => a.includes("-w")) && !args[1].includes(" -w"), "no -w");
  assert.equal(repo.writes().length, 0);
  assert.equal(new Set(names.map((n) => out.get(`not-staged:${n}`))).size, names.length, "every file has its own signature");
});

test("AC-D2-VIEW-2 R119.3 300 paths are still at most 3 host calls and every one has its signature", async () => {
  const repo = makeRepo({ files: { "base.txt": "b\n" }, commit: true });
  for (let i = 0; i < 300; i++) repo.put(`many/n${i}.txt`, `n${i}\n`);
  const rows = (await rowsOf(repo)).filter((r) => r.path.startsWith("many/"));
  assert.equal(rows.length, 300);
  const before = repo.calls.length;
  const out = await sigs(repo, rows);
  assert.ok(repo.calls.length - before <= 3, `${repo.calls.length - before} host calls`);
  assert.equal(out.size, 300);
  assert.equal(new Set(out.values()).size, 300, "300 different signatures");
});

// ================= the view =================

const L = (kind, old, nu, text) => ({ kind, old, new: nu, text });
const one = (text) => [{ oldStart: 1, oldCount: 1, newStart: 1, newCount: 1, section: "", lines: [L("context", 1, 1, text)] }];
const theme = () => new Proxy({}, { get: (_t, key) => (key === "then" ? undefined : `c:${String(key)}`) });

async function draw({ hunks, mode = "unified", width = 400, wrap = true, wide = false, path = "a.js", extra = {}, on = {} }) {
  const k = await b2kit();
  globalThis.__herdsidianStubs["gpui-base"].v_virtual_list = (id, count, _s, _k, rows) => k.el("virtual", id).children(rows({ start: 0, end: count }));
  const model = await import(new URL("mods/sh-changes/changes-diff-model.js", root));
  const { diffView } = await import(new URL("mods/sh-changes/changes-diff-view.js", root));
  const prefs = { v: 1, mode, wrap, files: true };
  const { rows, note } = model.bodyRows({ hunks, prefs, width });
  const tree = diffView(theme(), true, { file: { path }, pill: null, prefs, wide, note, viewed: false, rows, notice: null, more: 0, cols: Infinity, ...extra }, on);
  return { k, tree, node: (id) => k.walk(tree).find((n) => n.nodeId === id) };
}

// Counts the reads of the words of a grammar: spans() reads them once for each word of the text it scans.
async function counting(path, fn) {
  const { language } = await import(new URL("mods/sh-changes/syntax.js", root));
  const grammar = language(path);
  const words = grammar.words;
  const box = { reads: 0 };
  Object.defineProperty(grammar, "words", { configurable: true, get() { box.reads += 1; return words; } });
  try { return await fn(box); } finally { Object.defineProperty(grammar, "words", { configurable: true, writable: true, value: words }); }
}

test("AC-D2-DIFF-4 R119.4 a line that is cut into many rows is scanned for colors once, not once for each piece", async () => {
  const text = `a${" ".repeat(3000)}`;
  await counting("a.js", async (box) => {
    const { k, tree } = await draw({ hunks: one(text), width: 400 });
    const pieces = k.walk(tree).filter((n) => n.kind === "virtual")[0].kids.length;
    assert.ok(pieces >= 30, `control: the line is cut into ${pieces} rows`);
    assert.equal(box.reads, 1, "the whole line was scanned once");
  });
});

test("AC-D2-DIFF-4 R119.4 a line of more than 10000 characters has no colors and is not scanned; 10000 still has", async () => {
  await counting("a.js", async (box) => {
    const exact = `${"const ".repeat(1666)}cons`;
    assert.equal(exact.length, 10000);
    let { k, tree } = await draw({ hunks: one(exact), wrap: false });
    assert.ok(box.reads > 0, "control: 10000 characters are scanned");
    assert.ok(k.walk(tree).some((n) => k.callsOf(n, "text_color").some((a) => a[0] === "c:code_keyword")), "control: with colors");
    box.reads = 0;
    ({ k, tree } = await draw({ hunks: one(`${exact}x`), wrap: false }));
    assert.equal(box.reads, 0, "10001: not scanned");
    assert.ok(!k.walk(tree).some((n) => k.callsOf(n, "text_color").some((a) => /code_/.test(String(a[0])))), "and no code color");
    assert.ok(k.texts(tree).join("").includes(`${exact}x`), "the text is all there");
  });
});

test("AC-D2-DIFF-3 R119.4 with Wrap off only the pieces that start in the visible columns are built", async () => {
  const text = "'x',".repeat(2500);
  const mid = { cols: 60 };
  const { k, tree } = await draw({ hunks: one(text), wrap: false, width: 700, extra: mid });
  const leaves = k.walk(tree).filter((n) => n.kids.some((c) => typeof c === "string" && /^'?x'?,?$/.test(c)));
  assert.ok(leaves.length > 0 && leaves.length <= 80, `${leaves.length} pieces built for 5000 possible`);
  const all = await draw({ hunks: one(text), wrap: false, width: 700 });
  const everything = all.k.walk(all.tree).filter((n) => n.kids.some((c) => typeof c === "string" && /^'?x'?,?$/.test(c)));
  assert.ok(everything.length > 1000, "control: with no limit every piece is built");
});

test("AC-B4-DIFF-2 R119.5 a hunk row has no fill", async () => {
  const { k, tree } = await draw({ hunks: one("x") });
  const hunk = k.walk(tree).find((n) => n.kids.includes("Line 1"));
  assert.ok(hunk, "the hunk row is drawn");
  assert.equal(k.callsOf(hunk, "bg").length, 0);
});

test("AC-D2-VIEW-1 R119.7 the Viewed tooltip says what a press does", async () => {
  const off = await draw({ hunks: one("x"), extra: { viewed: false } });
  const on = await draw({ hunks: one("x"), extra: { viewed: true } });
  const tip = (d) => d.k.callsOf(d.node("diff-viewed"), "tooltip").map((a) => String(a[0])).join("|");
  assert.match(tip(off), /^Mark the file as viewed/);
  assert.match(tip(on), /^Take the viewed mark off/);
});

test("AC-D2-VIEW-3 R119.3 Viewed is disabled with its reason on a row that has none, and a press does nothing", async () => {
  const calls = [];
  const { k, node } = await draw({ hunks: one("x"), extra: { viewReason: "A folder has no content to compare" }, on: { viewed: () => calls.push("viewed") } });
  const button = node("diff-viewed");
  assert.ok(k.callsOf(button, "tooltip").some((a) => String(a[0]).includes("A folder has no content to compare")));
  k.handlerOf(button)({}, k.cx());
  assert.deepEqual(calls, []);
});

test("AC-D2-DIFF-1 R119.8 the Split toggle is disabled with its reason where Split has no room or there is nothing to show, and a press does nothing", async () => {
  for (const reason of ["Split needs a wider panel", "Nothing to show in columns"]) {
    const calls = [];
    const { k, node } = await draw({ hunks: one("x"), mode: "split", width: 340, extra: { splitReason: reason }, on: { mode: () => calls.push("mode") } });
    const button = node("diff-mode");
    assert.ok(k.callsOf(button, "tooltip").some((a) => String(a[0]).includes(reason)), reason);
    k.handlerOf(button)({}, k.cx());
    assert.deepEqual(calls, [], reason);
  }
  const calls = [];
  const { k, node } = await draw({ hunks: one("x"), mode: "split", width: 900, extra: { splitReason: null }, on: { mode: () => calls.push("mode") } });
  k.handlerOf(node("diff-mode"))({}, k.cx());
  assert.deepEqual(calls, ["mode"], "control: with room it works");
});

// ================= the pure parts: drawn rows, the scroll anchor =================

test("AC-D2-KEYS-1 R119.9 drawnRows is the rows the lists draw: the first 500 of each list", async () => {
  const model = await import(new URL("mods/sh-changes/changes-diff-model.js", root));
  const mk = (section, n) => Array.from({ length: n }, (_, i) => ({ section, path: `${section}${i}` }));
  const staged = mk("staged", 3), not = mk("not-staged", 520);
  const rows = model.drawnRows(staged, not);
  assert.equal(rows.length, 503);
  assert.equal(rows.at(-1).path, "not-staged499");
  assert.equal(model.listChild(staged, not, staged[1]), 2, "child 0 is the Staged title, the rows follow");
  assert.equal(model.listChild(staged, not, not[0]), 1 + 3 + 1, "the Not staged title comes after the staged rows");
  assert.equal(model.listChild(staged, not, not[510]), null, "a row that is not drawn has no place");
});

test("AC-D2-DIFF-6 R119.10 anchorIndex finds the line at the top again, else gives the top", async () => {
  const model = await import(new URL("mods/sh-changes/changes-diff-model.js", root));
  const line = (n, text) => ({ type: "line", kind: "add", old: null, new: n, text });
  const oldRows = [{ type: "hunk", title: "Line 1" }, line(1, "a"), line(2, "b"), line(3, "c"), line(4, "d")];
  const grown = [{ type: "hunk", title: "Line 1" }, line(1, "new"), line(2, "new2"), line(1, "a"), line(2, "b"), line(3, "c"), line(4, "d")];
  assert.equal(model.anchorIndex(oldRows, grown, 3), 5, "the line c moved down by two");
  assert.equal(model.anchorIndex(oldRows, oldRows, 0), 0);
  assert.equal(model.anchorIndex(oldRows, [{ type: "hunk", title: "Line 9" }, line(9, "z")], 3), 0, "the line is gone: the top");
  assert.equal(model.anchorIndex(oldRows, grown, 99), 0, "a place past the old rows: the top");
  assert.notEqual(model.rowId(line(1, "a")), model.rowId(line(1, "b")));
  assert.equal(model.rowId(line(1, "a")), model.rowId({ ...line(1, "a") }));
});

// ================= second review (R122) =================

test("AC-D2-DIFF-6 R122 a line added above does not lose the place: the old number and the text name a line, the new number does not", async () => {
  const { anchorIndex, bodyRows } = await import(new URL("mods/sh-changes/changes-diff-model.js", root));
  const hunk = (lines) => [{ oldStart: 1, oldCount: 60, newStart: 1, newCount: 60 + lines.length - 60, section: "", lines }];
  const ctx = (n, shift) => ({ kind: "context", old: n, new: n + shift, text: `line ${n}` });
  const before = hunk(Array.from({ length: 60 }, (_, i) => ctx(i + 1, 0)));
  const after = hunk([{ kind: "add", old: null, new: 1, text: "added above" }, ...Array.from({ length: 60 }, (_, i) => ctx(i + 1, 1))]);
  for (const mode of ["unified", "split"]) {
    const rows = (hunks) => bodyRows({ hunks, prefs: { v: 1, mode, wrap: false, files: true }, width: 900 }).rows;
    assert.equal(anchorIndex(rows(before), rows(after), 50), 51, mode);
  }
});

test("AC-D2-DIFF-3 R122 a width that shows more columns, or gives Split its room back, is another look", async () => {
  const { sameLayout } = await import(new URL("mods/sh-changes/changes-diff-model.js", root));
  const look = { wide: true, mode: "unified", note: false, rows: [], cols: 80, splitReason: null };
  assert.equal(sameLayout(look, { ...look }), true);
  assert.equal(sameLayout(look, { ...look, cols: 90 }), false);
  assert.equal(sameLayout(look, { ...look, splitReason: "Split needs a wider panel" }), false);
});

test("AC-D2-VIEW-2 R122 a file that cannot be read hides no other signature", async () => {
  const repo = makeRepo({ files: { "a.txt": "a1\n", "b.txt": "b1\n" }, commit: true });
  repo.put("a.txt", "a2\n");
  repo.put("b.txt", "b2\n");
  const rows = await rowsOf(repo);
  chmodSync(join(repo.dir, "b.txt"), 0o000);
  try {
    const out = await sigs(repo, rows);
    assert.equal(out.has("not-staged:b.txt"), false);
    assert.equal(typeof out.get("not-staged:a.txt"), "string");
  } finally { chmodSync(join(repo.dir, "b.txt"), 0o644); }
});
