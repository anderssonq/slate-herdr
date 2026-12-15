// AC-D2-HUNK-2 to HUNK-6 [critical: data]: Stage hunk and Unstage hunk of the Changes module, driven through WriteGate
// (mods/sh-changes/commit-gate.js: pressHunk, runHunk) with the pure parts of mods/sh-changes/changes-hunk.js, on real scratch repos
// with their own config (tests/support/repo-kit.js keeps the user's global and system git config out).
// The expected bytes of the index are written by hand here (`doc`), never made by the code under test, and the work tree, the modes,
// every other index entry and the top of .git are compared before and after each case. Each refusal has a positive control.
//
// ASSUMPTIONS (the spec leaves them open; the code author reads them here):
//   - gate.pressHunk(row, at, hunks, ctx): row = a list row; `hunks` = the parsed hunks of the diff on screen (readPatch's body.hunks);
//     ctx = what main.js gives press (root, on, head, op, note, latest, staged, notStaged). It runs no command. "run" or null.
//   - gate.runHunk() after "run": the outcome; null when there is nothing pressed (as run()). `outcome.action` is "stage-hunk" or
//     "unstage-hunk"; the title begins with "Stage hunk" or "Unstage hunk"; a refusal is kind "not-run" with `lines` = [words].
//   - the apply is the only call of `sh` whose third argument is "changes-apply" (applyArgs of changes-hunk.js).
//   - the second read of the file is git with exactly hunkPatchArgs(root, row), before the apply, after the root check.
//   - the lock action of the write is "stage-hunk" / "unstage-hunk" from the first command to the end.
//   - a hunk whose patch is over 256 KB is refused as the hunk of the screen (so the 480 KB hunk below is refused before any write).
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, symlinkSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { makeRepo, wrapIo, scratchDir, cleanTemps } from "./support/repo-kit.js";

after(cleanTemps);

let gateApi, hunk, read, lockApi;
const loaded = Promise.all([
  import("../mods/sh-changes/commit-gate.js"), import("../mods/sh-changes/changes-hunk.js"), import("../mods/sh-changes/changes-read.js"), import("../lib/git-lock.js"),
]).then(([g, h, r, l]) => { gateApi = g; hunk = h; read = r; lockApi = l; return null; }, (error) => error);
const test = (name, fn) => nodeTest(name, async (t) => { const error = await loaded; if (error) throw error; return fn(t); });

const STALE = "The file changed. Check the new diff and try again.";
const base = (cmd) => String(cmd).split("/").pop();

// ---- hand-made content ----

// `n` lines "line 01", "line 02", ...; `over[i]` replaces line i (null drops it, an array gives several lines). The last line has a
// line ending only with `eof`.
const doc = (n, over = {}, { eol = "\n", eof = true } = {}) => {
  const out = [];
  for (let i = 1; i <= n; i++) {
    const v = i in over ? over[i] : `line ${String(i).padStart(2, "0")}`;
    if (v === null) continue;
    out.push(...(Array.isArray(v) ? v : [v]));
  }
  return out.join(eol) + (eof && out.length ? eol : "");
};

function put(repo, path, data) {
  mkdirSync(dirname(join(repo.dir, path)), { recursive: true });
  writeFileSync(join(repo.dir, path), data);
}

// A repo with a committed base. `config` is written before anything is added (it changes what `git add` stores).
function build({ path = "f.txt", base: baseData, work, config = {}, others = {}, attrs = null }) {
  const repo = makeRepo();
  for (const [k, v] of Object.entries(config)) repo.git("config", k, v);
  if (attrs) put(repo, ".gitattributes", attrs);
  for (const [p, data] of Object.entries({ [path]: baseData, ...others })) put(repo, p, data);
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "base");
  if (work !== undefined) put(repo, path, work);
  return repo;
}

// ---- reading the repo the way the module does ----

async function open(repo, path, section = "not-staged") {
  const r = await read.readChanges(repo.io, { cwd: repo.dir, on: null });
  assert.equal(r.state, "ready", JSON.stringify(r));
  const row = (section === "staged" ? r.staged : r.notStaged).find((x) => x.path === path);
  assert.ok(row, `a ${section} row for ${JSON.stringify(path)}: ${JSON.stringify(r.entries)}`);
  const ctx = Object.freeze({
    root: r.root, on: null, head: r.head, op: r.op, note: null,
    latest: (p) => r.entries.find((e) => e.path === p)?.xy ?? null, staged: r.staged, notStaged: r.notStaged,
  });
  const body = await read.readPatch(repo.io, { root: r.root, on: null }, row, section);
  return { row, ctx, body, hunks: body.hunks ?? [], r };
}

// Press, then (when it says run) between(), then run. -> { verdict, outcome, gate, s, calls }: `calls` are the commands after the press.
async function drive(repo, path, at, { section = "not-staged", io = repo.io, gate = new gateApi.WriteGate(io), between, hunks, ctxOver } = {}) {
  const s = await open(repo, path, section);
  const ctx = ctxOver ? Object.freeze({ ...s.ctx, ...ctxOver }) : s.ctx;
  const verdict = gate.pressHunk(s.row, at, hunks ?? s.hunks, ctx);
  const mark = repo.calls.length;
  if (verdict !== "run") return { verdict, outcome: null, gate, s, calls: repo.calls.slice(mark), mark };
  await between?.(s);
  const outcome = await gate.runHunk();
  return { verdict, outcome, gate, s, calls: repo.calls.slice(mark), mark };
}

const applyCalls = (calls) => calls.filter(([cmd, args]) => base(cmd) === "sh" && args[2] === "changes-apply");

// ---- snapshots ----

function world(repo) {
  const files = {};
  const walk = (rel) => {
    for (const e of readdirSync(join(repo.dir, rel), { withFileTypes: true })) {
      if (e.name === ".git") continue;
      const p = rel ? `${rel}/${e.name}` : e.name, abs = join(repo.dir, p), st = lstatSync(abs);
      if (e.isSymbolicLink()) files[p] = { mode: st.mode, link: readlinkSync(abs) };
      else if (e.isDirectory()) walk(p);
      else files[p] = { mode: st.mode, bytes: readFileSync(abs).toString("base64") };
    }
  };
  walk("");
  return { files, index: repo.index(), head: repo.head(), gitTop: readdirSync(join(repo.dir, ".git")).sort() };
}
const entryOf = (index, path) => index.find((e) => e.endsWith(`\t${path}`)) ?? null;
const without = (index, path) => index.filter((e) => !e.endsWith(`\t${path}`));
const modeOf = (entry) => entry.split(" ")[0];
const shaOf = (entry) => entry.split(" ")[1];
function blobOf(repo, path) {
  const entry = entryOf(repo.index(), path);
  assert.ok(entry, `an index entry for ${JSON.stringify(path)}`);
  return execFileSync("git", ["-C", repo.dir, "cat-file", "blob", shaOf(entry)], { maxBuffer: 1 << 26 });
}

// The index holds `expected` for `path` in the same mode as before and nothing else moved: work tree, HEAD, other entries, .git top.
function assertOnly(repo, before, path, expected) {
  const after = world(repo);
  assert.deepEqual(after.files, before.files, "the work tree is the same, byte for byte, with the same modes");
  assert.equal(after.head, before.head, "HEAD");
  assert.deepEqual(after.gitTop, before.gitTop, "nothing new in .git (no lock, no reject file)");
  assert.deepEqual(without(after.index, path), without(before.index, path), "no other index entry moved");
  assert.equal(modeOf(entryOf(after.index, path)), modeOf(entryOf(before.index, path)), "the mode of the entry is the same");
  assert.deepEqual(blobOf(repo, path), Buffer.from(expected), `the index blob of ${JSON.stringify(path)}`);
}

// Nothing at all moved.
function assertUntouched(repo, before) {
  assert.deepEqual(world(repo), before);
}

// ---- the cases of AC-D2-HUNK-5 ----

const LINES = [3, 20, 37];
const NEW = (line, texts) => texts[line] ?? `changed ${String(line).padStart(2, "0")}`;

// eol: line ending of the work tree; ieol: of the index (differs with core.autocrlf); baseEof / workEof: a last line ending or not;
// last: the third changed line (40 when the line ending of the last line changes).
function contentCase({ name, path = "f.txt", eol = "\n", ieol = eol, baseEof = true, workEof = baseEof, last = 37, config = {}, texts = {}, baseOver = {}, unstage = false }) {
  const lines = [3, 20, last];
  const changes = (ks) => Object.fromEntries(ks.map((k) => [lines[k], NEW(lines[k], texts)]));
  const all = changes([0, 1, 2]);
  return {
    name, path, config, unstage,
    base: doc(40, baseOver, { eol, eof: baseEof }),
    work: doc(40, { ...baseOver, ...all }, { eol, eof: workEof }),
    // The index after Stage hunk k: the base of the index with that change only. A change of the last line ending belongs to the last hunk.
    stage: (k) => doc(40, { ...baseOver, ...changes([k]) }, { eol: ieol, eof: k === 2 ? workEof : baseEof }),
    // The index after Unstage hunk k from an index that holds the whole work tree.
    unstageOf: (k) => doc(40, { ...baseOver, ...changes([0, 1, 2].filter((x) => x !== k)) }, { eol: ieol, eof: k === 2 ? baseEof : workEof }),
    whole: doc(40, { ...baseOver, ...all }, { eol: ieol, eof: workEof }),
  };
}

const CASES = [
  contentCase({ name: "plain LF text", unstage: true }),
  contentCase({ name: "CRLF lines", path: "crlf.txt", eol: "\r\n", unstage: true }),
  contentCase({ name: "CRLF in the work tree and LF in the index (core.autocrlf=true)", path: "auto.txt", eol: "\r\n", ieol: "\n", config: { "core.autocrlf": "true" }, unstage: true }),
  contentCase({ name: "CRLF in the work tree and LF in the index (core.autocrlf=input)", path: "input.txt", eol: "\r\n", ieol: "\n", config: { "core.autocrlf": "input" } }),
  contentCase({ name: "no newline at the end, added by the change", path: "nonl-add.txt", baseEof: true, workEof: false, last: 40, unstage: true }),
  contentCase({ name: "no newline at the end, removed by the change", path: "nonl-rm.txt", baseEof: false, workEof: true, last: 40, unstage: true }),
  contentCase({ name: "no newline at the end, kept (it is a context line of the last hunk)", path: "nonl-keep.txt", baseEof: false, workEof: false, unstage: true }),
  contentCase({ name: "CRLF and no newline at the end, kept", path: "crlf-nonl.txt", eol: "\r\n", baseEof: false, workEof: false }),
  contentCase({ name: "tabs, trailing spaces and an empty line", path: "ws.txt", texts: { 3: "\ttab\tindent", 20: "trailing spaces   ", 37: "" }, unstage: true }),
  contentCase({ name: "empty lines as context", path: "blank.txt", baseOver: { 4: "", 21: "", 36: "" } }),
  contentCase({ name: "non-ASCII text", path: "uni.txt", texts: { 3: "héllo wörld ✓ 日本語", 20: "emoji 😀 and ünï", 37: "ñandú" } }),
];

function fixture(c) {
  const repo = build({
    path: c.path, base: c.base, work: c.work, config: c.config,
    others: { "other.txt": doc(40), "staged.txt": doc(10) },
  });
  // Other files in other states: an unstaged file with its own hunks, a staged edit, an untracked file.
  put(repo, "other.txt", doc(40, { 5: "other 05", 30: "other 30" }));
  put(repo, "staged.txt", doc(10, { 2: "staged 02" }));
  repo.git("add", "--", "staged.txt");
  put(repo, "u.txt", "untracked\n");
  return repo;
}

for (const c of CASES) {
  for (const k of [0, 1, 2]) {
    test(`AC-D2-HUNK-5 ${c.name}: Stage hunk ${k + 1} of 3 puts exactly those bytes in the index and touches nothing else`, async () => {
      const repo = fixture(c);
      const before = world(repo);
      const r = await drive(repo, c.path, k);
      assert.equal(r.verdict, "run");
      assert.equal(r.outcome?.kind, "done", JSON.stringify(r.outcome));
      assert.equal(r.outcome.action, "stage-hunk");
      assertOnly(repo, before, c.path, c.stage(k));
      const left = await open(repo, c.path);
      assert.equal(left.hunks.length, 2, "the other two hunks are still not staged");
      const staged = await open(repo, c.path, "staged");
      assert.equal(staged.hunks.length, 1, "and one is staged");
    });
  }
  if (c.unstage) {
    for (const k of [0, 1, 2]) {
      test(`AC-D2-HUNK-5 ${c.name}: Unstage hunk ${k + 1} of 3 takes only that hunk out of the index`, async () => {
        const repo = fixture(c);
        repo.git("add", "--", c.path);
        assert.deepEqual(blobOf(repo, c.path), Buffer.from(c.whole), "control: the whole file is staged");
        const before = world(repo);
        const r = await drive(repo, c.path, k, { section: "staged" });
        assert.equal(r.verdict, "run");
        assert.equal(r.outcome?.kind, "done", JSON.stringify(r.outcome));
        assert.equal(r.outcome.action, "unstage-hunk");
        assertOnly(repo, before, c.path, c.unstageOf(k));
        assert.equal((await open(repo, c.path, "staged")).hunks.length, 2);
        assert.equal((await open(repo, c.path)).hunks.length, 1, "the hunk is not staged again, and the work tree still has it");
      });
    }
  }
}

// ---- AC-D2-HUNK-2: only that hunk; the staging of every hunk equals Stage of the file ----

test("AC-D2-HUNK-2 stage hunk 1, then 3, then 2 (the numbers shift): the index holds the base plus exactly those hunks at each step", async () => {
  const c = CASES[0];
  const repo = fixture(c);
  const before = world(repo);
  const only = (...ks) => doc(40, Object.fromEntries(ks.map((k) => [LINES[k], NEW(LINES[k], {})])));
  let r = await drive(repo, c.path, 0);
  assert.equal(r.outcome?.kind, "done");
  assertOnly(repo, before, c.path, only(0));
  r = await drive(repo, c.path, 1);
  assert.equal(r.outcome?.kind, "done", "the third hunk of the file is now the second one of the not staged diff");
  assertOnly(repo, before, c.path, only(0, 2));
  r = await drive(repo, c.path, 0);
  assert.equal(r.outcome?.kind, "done");
  assertOnly(repo, before, c.path, c.whole);
  assert.deepEqual(world(repo).files, before.files);
});

test("AC-D2-HUNK-2 staging every hunk one by one gives the index entry git add gives, for several kinds of text", async () => {
  for (const c of [CASES[0], CASES[1], CASES[2], CASES[3], CASES[4], CASES[5], CASES[6], CASES[8], CASES[10]]) {
    const repo = fixture(c), twin = fixture(c);
    twin.git("add", "--", c.path);
    for (let i = 0; i < 3; i++) {
      const r = await drive(repo, c.path, 0);
      assert.equal(r.outcome?.kind, "done", `${c.name}, step ${i + 1}: ${JSON.stringify(r.outcome)}`);
    }
    assert.equal(entryOf(repo.index(), c.path), entryOf(twin.index(), c.path), c.name);
    assert.equal((await open(repo, c.path, "not-staged").catch(() => ({ hunks: [] }))).hunks.length, 0, `${c.name}: nothing is left not staged`);
  }
});

test("AC-D2-HUNK-2 unstaging every hunk one by one gives the index entry of HEAD", async () => {
  for (const c of [CASES[0], CASES[1], CASES[2], CASES[5]]) {
    const repo = fixture(c);
    const original = entryOf(repo.index(), c.path);
    repo.git("add", "--", c.path);
    for (let i = 0; i < 3; i++) {
      const r = await drive(repo, c.path, 0, { section: "staged" });
      assert.equal(r.outcome?.kind, "done", `${c.name}, step ${i + 1}: ${JSON.stringify(r.outcome)}`);
    }
    assert.equal(entryOf(repo.index(), c.path), original, c.name);
    assert.deepEqual(readFileSync(join(repo.dir, c.path)), Buffer.from(c.work), "the work tree file was never touched");
  }
});

test("AC-D2-HUNK-2 no other file changes: another file with the same lines, a staged file and an untracked one stay as they were", async () => {
  const repo = fixture(CASES[0]);
  const before = world(repo);
  const otherBefore = repo.git("diff", "--", "other.txt");
  const r = await drive(repo, "f.txt", 1);
  assert.equal(r.outcome?.kind, "done");
  assert.equal(repo.git("diff", "--", "other.txt"), otherBefore, "other.txt is still not staged, hunk for hunk");
  assert.equal(entryOf(repo.index(), "staged.txt"), entryOf(before.index, "staged.txt"));
  assert.equal(entryOf(repo.index(), "u.txt"), null, "the untracked file is still untracked");
  assertOnly(repo, before, "f.txt", CASES[0].stage(1));
});

// ---- a mode change is never staged or unstaged with a hunk ----

test("AC-D2-HUNK-4 a mode change of the file is never staged with a hunk (and the work tree keeps its mode)", async () => {
  for (const k of [0, 1, 2]) {
    const repo = fixture(CASES[0]);
    chmodSync(join(repo.dir, "f.txt"), 0o755);
    const before = world(repo);
    assert.equal(modeOf(entryOf(before.index, "f.txt")), "100644");
    const r = await drive(repo, "f.txt", k);
    assert.equal(r.outcome?.kind, "done", JSON.stringify(r.outcome));
    assertOnly(repo, before, "f.txt", CASES[0].stage(k));
    assert.equal(modeOf(entryOf(repo.index(), "f.txt")), "100644", "the index mode did not change");
    assert.equal(lstatSync(join(repo.dir, "f.txt")).mode & 0o777, 0o755, "the work tree mode did not change");
  }
});

test("AC-D2-HUNK-4 Unstage hunk leaves a staged mode change where it is", async () => {
  const repo = fixture(CASES[0]);
  chmodSync(join(repo.dir, "f.txt"), 0o755);
  repo.git("add", "--", "f.txt");
  const before = world(repo);
  assert.equal(modeOf(entryOf(before.index, "f.txt")), "100755", "control: the mode is staged");
  const r = await drive(repo, "f.txt", 1, { section: "staged" });
  assert.equal(r.outcome?.kind, "done", JSON.stringify(r.outcome));
  assertOnly(repo, before, "f.txt", CASES[0].unstageOf(1));
  assert.equal(modeOf(entryOf(repo.index(), "f.txt")), "100755");
});

test("AC-D2-HUNK-4 a file whose only change is its mode has no hunk to stage: refused, nothing written", async () => {
  const repo = fixture(CASES[0]);
  put(repo, "f.txt", CASES[0].base);
  chmodSync(join(repo.dir, "f.txt"), 0o755);
  const before = world(repo);
  const s = await open(repo, "f.txt");
  assert.equal(typeof hunk.hunkReason(s.row, s.body, 0), "string");
  const r = await drive(repo, "f.txt", 0);
  assert.equal(r.verdict, null);
  assertUntouched(repo, before);
});

// ---- names ----

const NAMES = ["a b.txt", "q\"uote.txt", "$(touch INJECTED).txt", "`touch INJECTED`;.txt", "new\nline.txt", "-lead.txt", "--cached.txt", "ünï-é.txt",
  "dir with space/sub dir/f.txt", "tab\there.txt", "back\\slash.txt", "it's.txt", "*.txt", "[x].txt"];
for (const name of NAMES) {
  test(`AC-D2-HUNK-5 the name ${JSON.stringify(name)}: Stage hunk and Unstage hunk write only that file's hunk, and no name is run as a command`, async () => {
    const c = contentCase({ name, path: name });
    const repo = fixture(c);
    const before = world(repo);
    const r = await drive(repo, name, 1);
    assert.equal(r.outcome?.kind, "done", JSON.stringify(r.outcome));
    assertOnly(repo, before, name, c.stage(1));
    for (const where of [repo.dir, repo.base]) assert.equal(existsSync(join(where, "INJECTED")), false, `no file INJECTED in ${where}`);
    const [call] = applyCalls(r.calls);
    assert.ok(call, "the apply ran");
    assert.equal(call[1][1].includes("INJECTED"), false, "the name is not in the script");
    assert.ok(call[1][4].includes("INJECTED") || !name.includes("INJECTED"), "control: the name is in the patch argument");
    const back = await drive(repo, name, 0, { section: "staged" });
    assert.equal(back.outcome?.kind, "done", JSON.stringify(back.outcome));
    assert.deepEqual(blobOf(repo, name), Buffer.from(c.base), "unstaged again: the base");
  });
}

// ---- the user's git config changes nothing ----

function tool(name, body) {
  const file = join(scratchDir("sh-hunk-tool-"), name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
  return file;
}

// What a plain `git diff` gives with this config in this repo: the proof that the config is live, so a pass is not for the wrong reason.
const naive = (repo, path) => repo.git("diff", "--", path);

// `git apply --cached` of the plain patch on a copy of the index: what the config does to an apply that does not guard against it.
function naiveApply(repo, path) {
  const patch = execFileSync("git", ["-C", repo.dir, "diff", "--no-color", "--", path], { maxBuffer: 1 << 26 });
  const idx = join(scratchDir("sh-hunk-idx-"), "index");
  copyFileSync(join(repo.dir, ".git", "index"), idx);
  const env = { ...process.env, GIT_INDEX_FILE: idx };
  const done = spawnSync("git", ["-C", repo.dir, "apply", "--cached"], { input: patch, env });
  const entry = execFileSync("git", ["-C", repo.dir, "ls-files", "-s", "--", path], { env, encoding: "utf8" }).trim();
  const blob = execFileSync("git", ["-C", repo.dir, "cat-file", "blob", entry.split(/\s+/)[1]], { env, maxBuffer: 1 << 26 });
  return { status: done.status, blob };
}

const CONFIGS = [
  { name: "diff.noprefix=true", config: { "diff.noprefix": "true" }, live: (repo) => assert.doesNotMatch(naive(repo, "f.txt"), /^--- a\//m) },
  { name: "diff.mnemonicPrefix=true", config: { "diff.mnemonicPrefix": "true" }, live: (repo) => assert.match(naive(repo, "f.txt"), /^--- i\//m) },
  { name: "diff.external (a program that prints something else)", config: () => ({ "diff.external": tool("ext.sh", "echo EXTERNAL DIFF") }), live: (repo) => assert.match(naive(repo, "f.txt"), /EXTERNAL/) },
  { name: "a textconv diff driver", config: () => ({ "diff.up.textconv": tool("up.sh", 'tr a-z A-Z < "$1"') }), attrs: "*.txt diff=up\n", live: (repo) => assert.match(naive(repo, "f.txt"), /LINE 0/) },
  { name: "diff.context=0", config: { "diff.context": "0" }, live: (repo) => assert.doesNotMatch(naive(repo, "f.txt"), /^ line/m) },
  { name: "diff.interHunkContext=20 (git would merge the hunks)", config: { "diff.interHunkContext": "20" },
    live: (repo) => assert.ok(naive(repo, "f.txt").split("\n").filter((l) => l.startsWith("@@ ")).length < 3, "a plain diff merges hunks") },
  { name: "diff.suppressBlankEmpty=true with an empty context line", config: { "diff.suppressBlankEmpty": "true" }, baseOver: { 4: "", 21: "" },
    live: (repo) => assert.ok(naive(repo, "f.txt").trimEnd().split("\n").includes(""), "a blank context line has no leading space") },
  { name: "apply.whitespace=fix with trailing spaces in a new line", config: { "apply.whitespace": "fix" }, texts: { 20: "trailing spaces   " },
    live: (repo) => assert.notDeepEqual(naiveApply(repo, "f.txt").blob, Buffer.from(repo.read("f.txt")), "a plain apply would strip them") },
  { name: "apply.whitespace=error with trailing spaces in a new line", config: { "apply.whitespace": "error" }, texts: { 20: "trailing spaces   " },
    live: (repo) => assert.notEqual(naiveApply(repo, "f.txt").status, 0, "a plain apply would refuse") },
  { name: "color.ui=always", config: { "color.ui": "always" }, live: (repo) => assert.match(naive(repo, "f.txt"), /\u001b\[/) },
  { name: "color.diff=always and core.whitespace", config: { "color.diff": "always", "core.whitespace": "trailing-space,cr-at-eol" }, live: (repo) => assert.match(naive(repo, "f.txt"), /\u001b\[/) },
];

for (const cfg of CONFIGS) {
  for (const section of ["not-staged", "staged"]) {
    test(`AC-D2-HUNK-5 user config ${cfg.name}: ${section === "staged" ? "Unstage" : "Stage"} hunk 2 of 3 is the same as with no config`, async () => {
      const config = typeof cfg.config === "function" ? cfg.config() : cfg.config;
      const c = contentCase({ name: cfg.name, config, baseOver: cfg.baseOver ?? {}, texts: cfg.texts ?? {} });
      const repo = build({ path: c.path, base: c.base, work: c.work, config, attrs: cfg.attrs ?? null, others: { "other.txt": doc(40) } });
      cfg.live(repo);
      if (section === "staged") repo.git("-c", "apply.whitespace=nowarn", "add", "--", c.path);
      const before = world(repo);
      const r = await drive(repo, c.path, 1, { section });
      assert.equal(r.verdict, "run", `pressed: ${JSON.stringify(r.s.body).slice(0, 300)}`);
      assert.equal(r.outcome?.kind, "done", JSON.stringify(r.outcome));
      assertOnly(repo, before, c.path, section === "staged" ? c.unstageOf(1) : c.stage(1));
    });
  }
}

// ---- AC-D2-HUNK-3: the diff on disk is not the one on screen ----

const plain = () => fixture(CASES[0]);
const ALL = Object.fromEntries(LINES.map((l) => [l, NEW(l, {})]));

const MUTATIONS = [
  ["the hunk itself changed", (repo) => put(repo, "f.txt", doc(40, { ...ALL, 20: "changed again" })), "not-staged"],
  ["another hunk changed", (repo) => put(repo, "f.txt", doc(40, { ...ALL, 37: "changed again" })), "not-staged"],
  ["the first hunk changed (the one asked is the second)", (repo) => put(repo, "f.txt", doc(40, { ...ALL, 3: "changed again" })), "not-staged"],
  ["a hunk was added", (repo) => put(repo, "f.txt", doc(40, { ...ALL, 30: "a fourth change" })), "not-staged"],
  ["a hunk went away", (repo) => put(repo, "f.txt", doc(40, { 3: ALL[3], 20: ALL[20] })), "not-staged"],
  ["the file is staged whole by someone else (the index moved)", (repo) => repo.git("add", "--", "f.txt"), "not-staged"],
  ["another hunk was staged by someone else (the index moved, the work tree is the same)", (repo) => {
    put(repo, "f.txt", doc(40, { 3: ALL[3] }));
    repo.git("add", "--", "f.txt");
    put(repo, "f.txt", doc(40, ALL));
  }, "not-staged"],
  ["line 20 gained a CR", (repo) => put(repo, "f.txt", doc(40, { ...ALL, 20: "changed 20\r" })), "not-staged"],
  ["line 20 gained trailing spaces", (repo) => put(repo, "f.txt", doc(40, { ...ALL, 20: "changed 20   " })), "not-staged"],
  ["line 20 gained a tab at the end", (repo) => put(repo, "f.txt", doc(40, { ...ALL, 20: "changed 20\t" })), "not-staged"],
  ["the final newline went away", (repo) => put(repo, "f.txt", doc(40, ALL, { eof: false })), "not-staged"],
  ["lines were added above and staged: the same hunks moved down", (repo) => {
    put(repo, "f.txt", doc(40, { 1: ["above 1", "above 2", "above 3", "line 01"] }));
    repo.git("add", "--", "f.txt");
    put(repo, "f.txt", doc(40, { ...ALL, 1: ["above 1", "above 2", "above 3", "line 01"] }));
  }, "not-staged"],
  ["the file went away", (repo) => rmSync(join(repo.dir, "f.txt")), "not-staged"],
  ["the file went away and a folder with its name came", (repo) => { rmSync(join(repo.dir, "f.txt")); mkdirSync(join(repo.dir, "f.txt")); }, "not-staged"],
  ["the file is a link now", (repo) => { rmSync(join(repo.dir, "f.txt")); symlinkSync("other.txt", join(repo.dir, "f.txt")); }, "not-staged"],
  ["the whole file was staged and committed", (repo) => { repo.git("add", "--", "f.txt"); repo.git("commit", "-q", "-m", "all"); }, "not-staged"],
  ["the index lost the staged hunks (staged side)", (repo) => repo.git("reset", "-q", "--", "f.txt"), "staged"],
  ["the staged file changed in the index (staged side)", (repo) => {
    put(repo, "f.txt", doc(40, { ...ALL, 20: "changed again" }));
    repo.git("add", "--", "f.txt");
    put(repo, "f.txt", doc(40, ALL));
  }, "staged"],
  ["HEAD moved (staged side)", (repo) => repo.git("commit", "-q", "-m", "moved"), "staged"],
];

for (const [name, mutate, section] of MUTATIONS) {
  test(`AC-D2-HUNK-3 ${name}: between the press and the write nothing is applied and the words say the file changed`, async () => {
    const repo = plain();
    if (section === "staged") repo.git("add", "--", "f.txt");
    let snap = null;
    const r = await drive(repo, "f.txt", 1, { section, between: () => { mutate(repo); snap = world(repo); } });
    assert.equal(r.verdict, "run");
    assert.equal(r.outcome?.kind, "not-run", JSON.stringify(r.outcome));
    assert.deepEqual(r.outcome.lines, [STALE]);
    assert.match(r.outcome.title, section === "staged" ? /^Unstage hunk/ : /^Stage hunk/);
    assert.deepEqual(applyCalls(r.calls), [], "no apply was started");
    assertUntouched(repo, snap);
    assert.equal(r.gate.lock.busy, null, "the lock is free");
    assert.equal(r.gate.card, null);
  });
}

test("AC-D2-HUNK-3 control: a change in another file, or a change that is undone, does not stop the write", async () => {
  for (const [name, between] of [
    ["another file changed", (repo) => put(repo, "other.txt", doc(40, { 9: "other 09" }))],
    ["an untracked file came", (repo) => put(repo, "new-one.txt", "x\n")],
    ["the file changed and changed back", (repo) => { put(repo, "f.txt", "x\n"); put(repo, "f.txt", doc(40, ALL)); }],
    ["nothing changed", () => {}],
  ]) {
    const repo = plain();
    const before = world(repo);
    const r = await drive(repo, "f.txt", 1, { between: () => between(repo) });
    assert.equal(r.outcome?.kind, "done", `${name}: ${JSON.stringify(r.outcome)}`);
    assert.equal(applyCalls(r.calls).length, 1, name);
    assert.deepEqual(blobOf(repo, "f.txt"), Buffer.from(CASES[0].stage(1)), name);
    assert.equal(world(repo).head, before.head);
  }
});

test("AC-D2-HUNK-3 the patch is read again under the lock, after the root check and before the write, with the arguments of hunkPatchArgs", async () => {
  const repo = plain();
  const trace = [];
  let gate;
  const io = wrapIo(repo.io, (cmd, args) => { trace.push({ cmd: base(cmd), args, busy: gate.lock.busy?.action ?? null }); return undefined; });
  gate = new gateApi.WriteGate(io);
  const r = await drive(repo, "f.txt", 1, { io, gate });
  assert.equal(r.outcome?.kind, "done");
  const second = r.calls.findIndex(([cmd, args]) => base(cmd) === "git" && JSON.stringify(args) === JSON.stringify(hunk.hunkPatchArgs(repo.dir, r.s.row)));
  const apply = r.calls.findIndex(([cmd, args]) => base(cmd) === "sh" && args[2] === "changes-apply");
  const top = r.calls.findIndex(([cmd, args]) => base(cmd) === "git" && args.includes("rev-parse") && args.includes("--show-toplevel"));
  assert.ok(second >= 0, "the second read ran, with hunkPatchArgs");
  assert.ok(top >= 0 && top < second, "the root check comes first");
  assert.ok(apply > second, "and the write comes after the second read");
  assert.equal(r.calls.filter(([, args], i) => i > top && i < apply && base(r.calls[i][0]) === "git" && args.includes("diff")).length, 1, "one second read");
  assert.ok(trace.length >= 3 && trace.every((t) => t.busy === "stage-hunk"), `the lock is held at every command: ${JSON.stringify(trace.map((t) => [t.cmd, t.busy]))}`);
  assert.equal(gate.lock.busy, null, "and free at the end");
});

// The window between the second read and the apply: the host runs the apply a moment later, and someone else moves the index.
test("AC-D2-HUNK-3 someone stages the file after the second read: nothing is applied, the words are the HUNK-3 ones, the index is what they made", async () => {
  const repo = plain();
  let fired = false;
  const io = wrapIo(repo.io, (cmd, args) => {
    if (base(cmd) === "sh" && args[2] === "changes-apply" && !fired) { fired = true; repo.git("add", "--", "f.txt"); }
    return undefined;
  });
  const r = await drive(repo, "f.txt", 1, { io });
  assert.equal(fired, true, "control: the hook ran right before the apply");
  assert.equal(r.outcome?.kind, "not-run", JSON.stringify(r.outcome));
  assert.deepEqual(r.outcome.lines, [STALE]);
  assert.deepEqual(blobOf(repo, "f.txt"), Buffer.from(CASES[0].whole), "the index is the whole file they staged, with no hunk twice");
  assert.equal(readdirSync(repo.dir).some((n) => n.endsWith(".rej") || n.endsWith(".orig")), false, "no reject file");
  assert.equal(r.gate.lock.busy, null);
});

test("AC-D2-HUNK-3 someone edits the work tree after the second read: the index gets exactly the hunk that was read, the work tree stays theirs", async () => {
  const repo = plain();
  let fired = false;
  const io = wrapIo(repo.io, (cmd, args) => {
    if (base(cmd) === "sh" && args[2] === "changes-apply" && !fired) { fired = true; put(repo, "f.txt", "someone else was here\n"); }
    return undefined;
  });
  const r = await drive(repo, "f.txt", 1, { io });
  assert.equal(fired, true);
  assert.equal(r.outcome?.kind, "done", JSON.stringify(r.outcome));
  assert.deepEqual(blobOf(repo, "f.txt"), Buffer.from(CASES[0].stage(1)));
  assert.equal(repo.read("f.txt"), "someone else was here\n");
});

// ---- AC-D2-HUNK-4: refused before any write ----

// A control next to every refusal: a hunk of a plain file in the same repo goes to the index.
async function control(repo) {
  const before = world(repo);
  const r = await drive(repo, "ok.txt", 0);
  assert.equal(r.outcome?.kind, "done", `control: ${JSON.stringify(r.outcome)}`);
  assertOnly(repo, before, "ok.txt", doc(40, { 3: "changed 03" }));
}

const OK = { "ok.txt": doc(40) };
const withOk = (repo) => put(repo, "ok.txt", doc(40, ALL));

// `setup(repo)` makes the state; `path` and `section` name the row; the reason is required unless `noReason`.
const REFUSALS = [
  { name: "an untracked file", setup: (repo) => put(repo, "new.txt", doc(6)), path: "new.txt" },
  { name: "a file added to the index", setup: (repo) => { put(repo, "new.txt", doc(6)); repo.git("add", "--", "new.txt"); }, path: "new.txt", section: "staged" },
  { name: "a file with intent to add (git add -N)", setup: (repo) => { put(repo, "new.txt", doc(6)); repo.git("add", "-N", "--", "new.txt"); }, path: "new.txt" },
  { name: "a deleted file", setup: (repo) => rmSync(join(repo.dir, "f.txt")), path: "f.txt" },
  { name: "a deleted file, staged", setup: (repo) => repo.git("rm", "-q", "--", "f.txt"), path: "f.txt", section: "staged" },
  { name: "a renamed file, staged", setup: (repo) => repo.git("mv", "f.txt", "g.txt"), path: "g.txt", section: "staged" },
  { name: "a renamed file with edits, not staged", setup: (repo) => { repo.git("mv", "f.txt", "g.txt"); put(repo, "g.txt", doc(40, ALL)); }, path: "g.txt" },
  { name: "a type change (file to link), not staged", setup: (repo) => { rmSync(join(repo.dir, "f.txt")); symlinkSync("ok.txt", join(repo.dir, "f.txt")); }, path: "f.txt" },
  { name: "a type change (file to link), staged", setup: (repo) => { rmSync(join(repo.dir, "f.txt")); symlinkSync("ok.txt", join(repo.dir, "f.txt")); repo.git("add", "--", "f.txt"); }, path: "f.txt", section: "staged" },
  { name: "a binary file", setup: (repo) => put(repo, "f.txt", Buffer.concat([Buffer.from("bin\0ary\n"), Buffer.from(doc(40, ALL))])), path: "f.txt" },
  { name: "a file whose only change is its mode", setup: (repo) => chmodSync(join(repo.dir, "f.txt"), 0o755), path: "f.txt" },
  { name: "a file the read cannot carry: invalid UTF-8 in a changed line", setup: (repo) => put(repo, "f.txt", Buffer.from(doc(40, { 20: "café" }), "latin1")), path: "f.txt" },
  { name: "a file the read cannot carry: invalid UTF-8 in a context line of the hunk", base: Buffer.from(doc(40, { 2: "caf\u00e9" }), "latin1"),
    setup: (repo) => put(repo, "f.txt", Buffer.from(doc(40, { 2: "caf\u00e9", 3: "changed 03", 20: "changed 20" }), "latin1")), path: "f.txt" },
  { name: "a file the read cannot carry: invalid UTF-8 in another hunk of the file", base: Buffer.from(doc(40, { 37: "caf\u00e9" }), "latin1"),
    setup: (repo) => put(repo, "f.txt", Buffer.from(doc(40, { 3: "changed 03", 37: "caf\u00e9", 38: "changed 38" }), "latin1")), path: "f.txt" },
  { name: "a file the read cannot carry: a NUL in a changed line", attrs: "f.txt diff\n", setup: (repo) => put(repo, "f.txt", doc(40, { 20: "a\0b" })), path: "f.txt" },
  { name: "a hunk cut at 2000 lines", big: "cut", setup: (repo) => put(repo, "f.txt", Array.from({ length: 1100 }, (_v, i) => `new ${i}`).join("\n") + "\n"), path: "f.txt" },
  { name: "a hunk over 256 KB", big: "size", setup: (repo) => put(repo, "f.txt", Array.from({ length: 600 }, (_v, i) => `new ${i} `.padEnd(400, "n")).join("\n") + "\n"), path: "f.txt" },
];

function refusalRepo(f) {
  const baseData = f.big === "cut" ? Array.from({ length: 1100 }, (_v, i) => `old ${i}`).join("\n") + "\n"
    : f.base ? f.base : f.big === "size" ? Array.from({ length: 600 }, (_v, i) => `old ${i} `.padEnd(400, "o")).join("\n") + "\n" : doc(40);
  const repo = build({ path: "f.txt", base: baseData, others: OK, attrs: f.attrs ?? null });
  withOk(repo);
  f.setup(repo);
  return repo;
}

for (const f of REFUSALS) {
  test(`AC-D2-HUNK-4 ${f.name}: the Button has a reason, the press runs nothing and nothing is written; a plain file still stages`, async () => {
    const repo = refusalRepo(f);
    const before = world(repo);
    const s = await open(repo, f.path, f.section ?? "not-staged");
    const reason = hunk.hunkReason(s.row, s.body, 0);
    assert.equal(typeof reason, "string", "a reason in words");
    assert.ok(reason.trim().length >= 5 && !/undefined|null/.test(reason), reason);
    const mark = repo.calls.length;
    const gate = new gateApi.WriteGate(repo.io);
    assert.equal(gate.pressHunk(s.row, 0, s.hunks, s.ctx), null);
    assert.equal(repo.calls.length, mark, "the press runs no command");
    const out = await gate.runHunk();
    assert.ok(out === null || out === undefined || out.kind === "not-run", JSON.stringify(out));
    assert.deepEqual(applyCalls(repo.calls.slice(mark)), []);
    assertUntouched(repo, before);
    assert.equal(gate.lock.busy, null);
    await control(repo);
  });
}

test("AC-D2-HUNK-4 a conflict row is refused; the plain file still stages in the same merge", async () => {
  const repo = build({ path: "c.txt", base: "one\ntwo\n", others: OK });
  repo.conflict("c.txt");
  withOk(repo);
  const before = world(repo);
  const s = await open(repo, "c.txt");
  assert.equal(s.row.xy, "UU", "control: it is a conflict");
  assert.equal(typeof hunk.hunkReason(s.row, s.body, 0), "string");
  const r = await drive(repo, "c.txt", 0);
  assert.equal(r.verdict, null);
  assertUntouched(repo, before);
  await control(repo);
});

test("AC-D2-HUNK-4 a submodule row is refused: a reason for the Button, or no write at all", async () => {
  const repo = build({ path: "f.txt", base: doc(40), others: OK });
  const one = "1".repeat(40), two = "2".repeat(40);
  mkdirSync(join(repo.dir, "sub"));
  repo.git("update-index", "--add", "--cacheinfo", `160000,${one},sub`);
  repo.git("commit", "-q", "-m", "sub");
  repo.git("update-index", "--cacheinfo", `160000,${two},sub`);
  withOk(repo);
  const before = world(repo);
  const s = await open(repo, "sub", "staged");
  assert.ok(s.hunks.length >= 1 || s.body.notice, "control: git shows a diff for the submodule");
  assert.equal(typeof hunk.hunkReason(s.row, s.body, 0), "string");
  const r = await drive(repo, "sub", 0, { section: "staged" });
  assert.equal(r.verdict, null);
  assertUntouched(repo, before);
  await control(repo);
});

test("AC-D2-HUNK-4 control for the size and cut refusals: a hunk of 120 KB and one of 1900 lines are staged", async () => {
  const a = Array.from({ length: 300 }, (_v, i) => `old ${i} `.padEnd(200, "o")), b = Array.from({ length: 300 }, (_v, i) => `new ${i} `.padEnd(200, "n"));
  const repo = build({ path: "f.txt", base: a.join("\n") + "\n" });
  put(repo, "f.txt", b.join("\n") + "\n");
  let before = world(repo);
  let r = await drive(repo, "f.txt", 0);
  assert.equal(r.outcome?.kind, "done", JSON.stringify(r.outcome)?.slice(0, 300));
  assertOnly(repo, before, "f.txt", b.join("\n") + "\n");
  const c = Array.from({ length: 950 }, (_v, i) => `old ${i}`), d = Array.from({ length: 950 }, (_v, i) => `new ${i}`);
  const repo2 = build({ path: "g.txt", base: c.join("\n") + "\n" });
  put(repo2, "g.txt", d.join("\n") + "\n");
  before = world(repo2);
  r = await drive(repo2, "g.txt", 0);
  assert.equal(r.outcome?.kind, "done", JSON.stringify(r.outcome)?.slice(0, 300));
  assertOnly(repo2, before, "g.txt", d.join("\n") + "\n");
});

// ---- AC-D2-HUNK-6: the write goes through WriteGate ----

const FORBIDDEN = ["--index", "--reject", "--3way", "-3", "--unsafe-paths", "--directory", "--include", "--exclude", "--unidiff-zero",
  "--ignore-whitespace", "--ignore-space-change", "--recount", "--inaccurate-eof"];

// R125: the "@@" line of the lone hunk that reaches the apply is renumbered: Stage has its new start where the old one is, Unstage the old one
// where the new one is; a hunk that only adds or only removes lines is one more or less.
function assertRenumbered(patch, reverse) {
  const m = /^@@ -(\d+)(,\d+)? \+(\d+)(,\d+)? @@/m.exec(patch);
  assert.ok(m, "a hunk header");
  const [o, n] = [Number(m[1]), Number(m[3])], [oc, nc] = [m[2] ?? "", m[4] ?? ""];
  if (reverse) assert.equal(o, oc === ",0" ? n - 1 : nc === ",0" ? n + 1 : n, `Unstage: the old start is the new start: ${m[0]}`);
  else assert.equal(n, nc === ",0" ? o - 1 : oc === ",0" ? o + 1 : o, `Stage: the new start is the old start: ${m[0]}`);
}

test("AC-D2-HUNK-6 the write is one `git apply --cached` through sh: the patch, the root and the path are arguments, and no other git write runs", async () => {
  for (const section of ["not-staged", "staged"]) {
    const repo = plain();
    if (section === "staged") repo.git("add", "--", "f.txt");
    const r = await drive(repo, "f.txt", 1, { section });
    assert.equal(r.outcome?.kind, "done");
    const calls = applyCalls(r.calls);
    assert.equal(calls.length, 1, "one apply");
    const [cmd, args] = calls[0];
    assert.equal(base(cmd), "sh");
    assert.equal(args[0], "-c");
    assert.equal(args[3], repo.dir, "the root is an argument");
    assert.match(args[4], /^diff --git a\/f\.txt b\/f\.txt\n/, "the patch is an argument");
    assert.equal(args[4].split("\n").filter((l) => l.startsWith("@@ ")).length, 1, "one hunk");
    assert.equal(args[1].includes(repo.dir), false, "no root in the script");
    assert.equal(args[1].includes("f.txt"), false, "no path in the script");
    assert.equal(args[1].includes("changed 20"), false, "no patch text in the script");
    const rest = [args[1], ...args.slice(5)].join(" ");
    assert.match(rest, /--cached/);
    for (const flag of FORBIDDEN) assert.equal(rest.split(/\s+/).includes(flag), false, flag);
    const afterApply = rest.slice(rest.search(/\bapply\b/)).split(/\s+/).slice(1);
    assert.deepEqual(afterApply.filter((t) => /^-C\d*$/.test(t)), [], "no -C<n> of apply");
    assert.ok(args.slice(5).includes("f.txt"), "the path is an argument");
    assert.ok(args.slice(5).some((a) => /^[0-9a-f]{40,64}$/.test(a)), "and the blob id of the index side");
    assertRenumbered(args[4], section === "staged");
    assert.deepEqual(repo.writes(), [], "no git command of the module writes: only the apply");
    assert.equal(r.calls.filter(([c2]) => base(c2) === "git").every(([, a]) => !["add", "restore", "reset", "checkout", "commit", "update-index", "apply"].some((w) => a.includes(w))), true);
  }
});

test("AC-D2-HUNK-6 two presses run one write: the second press and the second run do nothing", async () => {
  const repo = plain();
  const before = world(repo);
  const gate = new gateApi.WriteGate(repo.io);
  const s = await open(repo, "f.txt");
  assert.equal(gate.pressHunk(s.row, 1, s.hunks, s.ctx), "run");
  const second = gate.pressHunk(s.row, 1, s.hunks, s.ctx);
  const mark = repo.calls.length;
  const [one, two] = await Promise.all([gate.runHunk(), gate.runHunk()]);
  assert.equal(applyCalls(repo.calls.slice(mark)).length, 1, `one apply (the second press said ${second})`);
  assert.deepEqual([one, two].filter((o) => o && o.kind === "done").length, 1, "one outcome is the work");
  assert.ok([one, two].some((o) => o === null || o === undefined), "the other run answers nothing");
  assertOnly(repo, before, "f.txt", CASES[0].stage(1));
});

test("AC-D2-HUNK-6 a press while the write runs, or while another write holds the lock, does nothing", async () => {
  const repo = plain();
  const lock = new lockApi.WriteLock();
  const release = {};
  const held = new Promise((resolve) => { release.go = resolve; });
  let atApply;
  const io = wrapIo(repo.io, async (cmd, args) => {
    if (base(cmd) === "sh" && args[2] === "changes-apply") { atApply?.(); await held; }
    return undefined;
  });
  const gate = new gateApi.WriteGate(io, lock), other = new gateApi.WriteGate(io, lock);
  const s = await open(repo, "f.txt");
  const reached = new Promise((resolve) => { atApply = resolve; });
  assert.equal(gate.pressHunk(s.row, 1, s.hunks, s.ctx), "run");
  const running = gate.runHunk();
  await reached;
  assert.equal(lock.busy?.action, "stage-hunk", "the shared lock names the write");
  assert.equal(other.pressHunk(s.row, 0, s.hunks, s.ctx), null, "another gate on the lock cannot press");
  assert.equal(gate.pressHunk(s.row, 0, s.hunks, s.ctx), null, "nor can the same gate");
  assert.equal(other.press("stage", s.row, s.ctx), null, "nor a Stage of the file");
  assert.equal(await other.runHunk(), null);
  release.go();
  const out = await running;
  assert.equal(out?.kind, "done", JSON.stringify(out));
  assert.equal(lock.busy, null);
  assert.equal(applyCalls(repo.calls).length, 1);
  assert.deepEqual(blobOf(repo, "f.txt"), Buffer.from(CASES[0].stage(1)), "only the first press wrote");
});

test("AC-D2-HUNK-6 a write that another module runs (a commit) stops the press: no command, no card", async () => {
  const repo = plain();
  const lock = new lockApi.WriteLock();
  lock.running = { action: "commit", root: repo.dir, on: null };
  const gate = new gateApi.WriteGate(repo.io, lock);
  const s = await open(repo, "f.txt");
  const mark = repo.calls.length;
  assert.equal(gate.pressHunk(s.row, 0, s.hunks, s.ctx), null);
  assert.equal(await gate.runHunk(), null);
  assert.equal(repo.calls.length, mark);
  lock.running = null;
  assert.equal(gate.pressHunk(s.row, 0, s.hunks, s.ctx), "run", "control: the lock is free");
});

// AC-MOD-6: the root check.
const isTop = (args) => args.includes("rev-parse") && args.includes("--show-toplevel");
const ROOT_CASES = [
  ["git names another repo as the top level", (repo) => wrapIo(repo.io, (cmd, args) => (base(cmd) === "git" && isTop(args) ? { code: 0, stdout: `${repo.dir}/elsewhere\n${repo.dir}/elsewhere/.git\n`, stderr: "" } : undefined)),
    "This is not the repo you asked about. Nothing was written."],
  ["git says it is not a repository", (repo) => wrapIo(repo.io, (cmd, args) => (base(cmd) === "git" && isTop(args) ? { code: 128, stdout: "", stderr: "fatal: not a git repository" } : undefined)),
    "This is not a git repository. Nothing was written."],
  ["the root has no .git right before the write", (repo) => wrapIo(repo.io, (cmd, args) => (base(cmd) === "sh" && args[3]?.endsWith("/.git") ? { code: 1, stdout: "", stderr: "" } : undefined)),
    "The repo has no .git folder now. Nothing was written."],
  ["git does not answer", (repo) => wrapIo(repo.io, (cmd, args) => { if (base(cmd) === "git" && isTop(args)) throw new Error("timed out"); return undefined; }),
    "Git did not answer. Nothing was written."],
];
for (const section of ["not-staged", "staged"]) {
  for (const [name, wrap, words] of ROOT_CASES) {
    test(`AC-D2-HUNK-6 the root check (${section}): ${name}: refused in words, nothing written`, async () => {
      const repo = plain();
      if (section === "staged") repo.git("add", "--", "f.txt");
      const before = world(repo);
      const r = await drive(repo, "f.txt", 1, { section, io: wrap(repo) });
      assert.equal(r.verdict, "run");
      assert.equal(r.outcome?.kind, "not-run", JSON.stringify(r.outcome));
      assert.deepEqual(r.outcome.lines, [words]);
      assert.deepEqual(applyCalls(r.calls), []);
      assertUntouched(repo, before);
      assert.equal(r.gate.lock.busy, null);
    });
  }
}

test("AC-D2-HUNK-6 a root that is a nested folder with no .git of its own is refused: the repo around it is not written", async () => {
  const repo = plain();
  const nested = repo.nested("sub");
  const before = world(repo);
  const r = await drive(repo, "f.txt", 1, { ctxOver: { root: nested } });
  if (r.verdict === "run") {
    assert.equal(r.outcome?.kind, "not-run", JSON.stringify(r.outcome));
  }
  assert.deepEqual(applyCalls(r.calls), []);
  assertUntouched(repo, before);
});

test("AC-D2-HUNK-6 a failure shows git's words; an answer that does not come is no-answer; the lock is free after both", async () => {
  const repo = plain();
  const before = world(repo);
  const failing = wrapIo(repo.io, (cmd, args) => (base(cmd) === "sh" && args[2] === "changes-apply"
    ? { code: 1, stdout: "", stderr: "error: patch failed: f.txt:18\nerror: f.txt: patch does not apply\n" } : undefined));
  let r = await drive(repo, "f.txt", 1, { io: failing });
  assert.equal(r.outcome?.kind, "failed");
  assert.deepEqual(r.outcome.lines.slice(0, 2), ["error: patch failed: f.txt:18", "error: f.txt: patch does not apply"], "git's lines, as git said them");
  assert.match(r.outcome.title, /^Stage hunk/);
  assert.equal(r.gate.lock.busy, null);
  assertUntouched(repo, before);
  const silent = wrapIo(repo.io, (cmd, args) => { if (base(cmd) === "sh" && args[2] === "changes-apply") throw new Error("took longer than 30 s and was stopped"); return undefined; });
  r = await drive(repo, "f.txt", 1, { io: silent });
  assert.equal(r.outcome?.kind, "no-answer", JSON.stringify(r.outcome));
  assert.ok(r.outcome.lines.length >= 1 && r.outcome.lines.every((l) => typeof l === "string" && l.trim() !== ""));
  assert.equal(r.gate.lock.busy, null);
  assertUntouched(repo, before);
  r = await drive(repo, "f.txt", 1);
  assert.equal(r.outcome?.kind, "done", "control: the same press on the real host works");
});

test("AC-D2-HUNK-3 a second read that fails or does not answer writes nothing and frees the lock", async () => {
  for (const make of [
    () => ({ code: 128, stdout: "", stderr: "fatal: bad object" }),
    () => { throw new Error("took longer than 30 s and was stopped"); },
    () => ({ code: 0, stdout: "", stderr: "" }),
  ]) {
    const repo = plain();
    const before = world(repo);
    const io = wrapIo(repo.io, (cmd, args) => (base(cmd) === "git" && JSON.stringify(args) === JSON.stringify(hunk.hunkPatchArgs(repo.dir, { path: "f.txt", section: "not-staged", xy: " M" })) ? make() : undefined));
    const r = await drive(repo, "f.txt", 1, { io });
    assert.ok(r.outcome && r.outcome.kind !== "done", JSON.stringify(r.outcome));
    assert.deepEqual(applyCalls(r.calls), []);
    assertUntouched(repo, before);
    assert.equal(r.gate.lock.busy, null);
  }
});

test("AC-D2-HUNK-6 pressHunk with an `at` that is not on screen, or a row that is not the one of the read, runs nothing", async () => {
  const repo = plain();
  const gate = new gateApi.WriteGate(repo.io);
  const s = await open(repo, "f.txt");
  const mark = repo.calls.length;
  for (const at of [-1, 3, 1.5, Number.NaN, undefined]) assert.equal(gate.pressHunk(s.row, at, s.hunks, s.ctx), null, String(at));
  assert.equal(gate.pressHunk(s.row, 1, [], s.ctx), null, "no hunks on screen");
  assert.equal(gate.pressHunk(s.row, 1, null, s.ctx), null, "no hunks on screen (null)");
  assert.equal(repo.calls.length, mark, "no command");
  assert.equal(gate.pressHunk(s.row, 1, s.hunks, s.ctx), "run", "control: the real press is accepted");
  assert.equal((await gate.runHunk())?.kind, "done");
});

test("AC-D2-HUNK-6 the press names the action: a not staged row is Stage hunk, a staged row Unstage hunk, in the outcome", async () => {
  const repo = plain();
  let r = await drive(repo, "f.txt", 0);
  assert.equal(r.outcome?.action, "stage-hunk");
  assert.equal(r.outcome?.root, repo.dir);
  r = await drive(repo, "f.txt", 0, { section: "staged" });
  assert.equal(r.outcome?.action, "unstage-hunk");
  assert.match(r.outcome.title, /^Unstage hunk/);
});

test("AC-D2-HUNK-6 a Stage hunk makes no card and the result of a success is nothing to show", async () => {
  const repo = plain();
  const r = await drive(repo, "f.txt", 1);
  assert.equal(r.outcome?.kind, "done");
  assert.equal(r.gate.card, null);
  assert.equal(r.gate.result, null, "a success stores no result panel (AC35)");
});

// ---- R125: repeated code, zero counts, the machine, the blob id, the size to the byte ----

const BLOCK = ["{", "  a", "  b", "  c", "  x = 1", "  d", "  e", "  f", "}"];
const blocks = (six = "  x = 1", pre = []) => [...pre, ...Array.from({ length: 12 }, (_v, i) => (i === 6 ? BLOCK.map((l) => (l === "  x = 1" ? six : l)) : BLOCK)).flat()].join("\n") + "\n";
const above = (n) => Array.from({ length: n }, (_v, i) => `above ${i}`);

for (const n of [1, 5, 9, 18]) {
  for (const [kind, from, to] of [["x = 1 to x = 2", "  x = 1", "  x = 2"], ["x = 2 to x = 1", "  x = 2", "  x = 1"]]) {
    test(`AC-D2-HUNK-2 twelve identical blocks, ${n} lines added on top, ${kind} in block 7: Stage hunk 2 writes the change of block 7 and nothing else`, async () => {
      const repo = build({ path: "f.txt", base: blocks(from), work: blocks(to, above(n)) });
      const before = world(repo);
      const r = await drive(repo, "f.txt", 1);
      assert.equal(r.s.hunks.length, 2, "control: the lines on top and block 7");
      assert.equal(r.outcome?.kind, "done", JSON.stringify(r.outcome));
      assertOnly(repo, before, "f.txt", blocks(to));
      assertRenumbered(applyCalls(r.calls)[0][1][4], false);
    });
    test(`AC-D2-HUNK-2 twelve identical blocks, ${n} lines added on top, ${kind} in block 7: Unstage hunk 2 takes out the change of block 7 and nothing else`, async () => {
      const repo = build({ path: "f.txt", base: blocks(from), work: blocks(to, above(n)) });
      repo.git("add", "--", "f.txt");
      const before = world(repo);
      const r = await drive(repo, "f.txt", 1, { section: "staged" });
      assert.equal(r.s.hunks.length, 2);
      assert.equal(r.outcome?.kind, "done", JSON.stringify(r.outcome));
      assertOnly(repo, before, "f.txt", blocks(from, above(n)));
      assertRenumbered(applyCalls(r.calls)[0][1][4], true);
    });
  }
}

test("AC-D2-HUNK-2 repeated blocks with changes in two of them: each hunk lands in its own block, whatever the order", async () => {
  const two = (a, b) => [...Array.from({ length: 12 }, (_v, i) => (i === 3 ? BLOCK.map((l) => (l === "  x = 1" ? a : l)) : i === 9 ? BLOCK.map((l) => (l === "  x = 1" ? b : l)) : BLOCK))].flat().join("\n") + "\n";
  for (const order of [[0, 0], [1, 0]]) {
    const repo = build({ path: "f.txt", base: two("  x = 1", "  x = 1"), work: two("  x = 2", "  x = 2") });
    const picks = [];
    for (const at of order) { const r = await drive(repo, "f.txt", at); assert.equal(r.outcome?.kind, "done"); picks.push(at); }
    assert.deepEqual(blobOf(repo, "f.txt"), Buffer.from(two("  x = 2", "  x = 2")), `staged ${picks}`);
  }
  const repo = build({ path: "f.txt", base: two("  x = 1", "  x = 1"), work: two("  x = 2", "  x = 2") });
  await drive(repo, "f.txt", 1);
  assert.deepEqual(blobOf(repo, "f.txt"), Buffer.from(two("  x = 1", "  x = 2")), "the second hunk only");
});

for (const [name, baseData, work] of [["added lines in an empty file", "", "a\nb\nc\n"], ["every line removed", "a\nb\nc\n", ""]]) {
  test(`AC-D2-HUNK-2 a hunk with a zero count (${name}): Stage and Unstage hunk write exactly it`, async () => {
    const repo = build({ path: "f.txt", base: baseData, work, others: { "keep.txt": "k\n" } });
    const before = world(repo);
    const r = await drive(repo, "f.txt", 0);
    assert.equal(r.outcome?.kind, "done", JSON.stringify(r.outcome));
    assertOnly(repo, before, "f.txt", work);
    assertRenumbered(applyCalls(r.calls)[0][1][4], false);
    const back = await drive(repo, "f.txt", 0, { section: "staged" });
    assert.equal(back.outcome?.kind, "done", JSON.stringify(back.outcome));
    assert.deepEqual(blobOf(repo, "f.txt"), Buffer.from(baseData));
    assertRenumbered(applyCalls(back.calls)[0][1][4], true);
  });
}

test("AC-D2-HUNK-6 the machine rides every call of the press: with on = 'box' each command of the write has opts.on = 'box'", async () => {
  const repo = plain();
  const r = await drive(repo, "f.txt", 1, { ctxOver: { on: "box" } });
  assert.equal(r.outcome?.kind, "done", JSON.stringify(r.outcome));
  assert.ok(r.calls.length >= 4, "root check, .git check, second read, apply");
  for (const [cmd, args, opts] of r.calls) assert.equal(opts?.on, "box", `${base(cmd)} ${JSON.stringify(args).slice(0, 60)}`);
  assert.equal(r.outcome.on, "box");
});

// The index changes after the second read, inside the apply call: the script compares the blob id of the index with the one of the read.
test("AC-D2-HUNK-3 lines are staged above between the second read and the script's own check: nothing is applied, the words are the HUNK-3 ones", async () => {
  const mk = () => build({ path: "f.txt", base: blocks("  x = 1"), work: blocks("  x = 2") });
  let repo = mk();
  let fired = false;
  const intruder = (r) => (cmd, args) => {
    if (base(cmd) === "sh" && args[2] === "changes-apply" && !fired) {
      fired = true;
      put(r, "f.txt", blocks("  x = 1", above(5)));
      r.git("add", "--", "f.txt");
      put(r, "f.txt", blocks("  x = 2", above(5)));
    }
    return undefined;
  };
  let r = await drive(repo, "f.txt", 0, { io: wrapIo(repo.io, intruder(repo)) });
  assert.equal(fired, true, "control: the hook ran");
  assert.equal(r.outcome?.kind, "not-run", JSON.stringify(r.outcome));
  assert.deepEqual(r.outcome.lines, [STALE]);
  assert.deepEqual(blobOf(repo, "f.txt"), Buffer.from(blocks("  x = 1", above(5))), "the index is what they staged: the change was not applied");
  assert.equal(repo.read("f.txt"), blocks("  x = 2", above(5)));
  assert.equal(r.gate.lock.busy, null);
  // Control: the work tree moves and the index does not: the write goes through.
  repo = mk();
  fired = false;
  r = await drive(repo, "f.txt", 0, { io: wrapIo(repo.io, (cmd, args) => {
    if (base(cmd) === "sh" && args[2] === "changes-apply" && !fired) { fired = true; put(repo, "f.txt", `${blocks("  x = 2")}more\n`); }
    return undefined;
  }) });
  assert.equal(fired, true);
  assert.equal(r.outcome?.kind, "done", JSON.stringify(r.outcome));
  assert.deepEqual(blobOf(repo, "f.txt"), Buffer.from(blocks("  x = 2")));
});

// 262144 bytes of the patch that is applied are allowed and one more is refused; a character of two bytes counts two.
test("AC-D2-HUNK-4 the patch that is applied: 262144 bytes (with two-byte characters) go to the index, 262145 are refused before any write", async () => {
  const lines = (tag, pad) => Array.from({ length: 300 }, (_v, i) => `${tag} ${i} `.padEnd(300, pad));
  const mk = (extra) => {
    const work = lines("new", "n");
    work[0] += extra;
    return build({ path: "f.txt", base: lines("old", "o").join("\n") + "\n", work: work.join("\n") + "\n" });
  };
  const sized = async (extra) => {
    const repo = mk(extra);
    let length = null;
    const io = wrapIo(repo.io, (cmd, args) => { if (base(cmd) === "sh" && args[2] === "changes-apply") length = Buffer.byteLength(args[4]); return undefined; });
    const before = world(repo);
    const r = await drive(repo, "f.txt", 0, { io });
    return { repo, r, length, before };
  };
  const probe = await sized("");
  assert.equal(probe.r.outcome?.kind, "done", "control: the small one goes through");
  const delta = 262144 - probe.length;
  assert.ok(delta > 1000, `control: room to grow (${delta})`);
  const fill = (d) => "\u00e9".repeat(d >> 1) + (d % 2 ? "x" : "");
  const exact = await sized(fill(delta));
  assert.equal(exact.length, 262144, "control: the patch is built to 262144 bytes");
  assert.equal(exact.r.outcome?.kind, "done", JSON.stringify(exact.r.outcome)?.slice(0, 300));
  assert.ok(fill(delta).length < delta, "control: the characters are fewer than the bytes");
  const over = await sized(fill(delta + 1));
  assert.ok(over.r.outcome === null || over.r.outcome.kind !== "done", JSON.stringify(over.r.outcome)?.slice(0, 300));
  assert.deepEqual(applyCalls(over.r.calls), [], "no apply for 262145 bytes");
  assertUntouched(over.repo, over.before);
});

test("AC-D2-HUNK-6 a real failure of git apply (the index is locked) is a failure in git's own words: never done", async () => {
  const repo = plain();
  const before = world(repo);
  let fired = false;
  const io = wrapIo(repo.io, (cmd, args) => {
    if (base(cmd) === "sh" && args[2] === "changes-apply" && !fired) { fired = true; writeFileSync(join(repo.dir, ".git", "index.lock"), ""); }
    return undefined;
  });
  const r = await drive(repo, "f.txt", 1, { io });
  assert.equal(fired, true);
  rmSync(join(repo.dir, ".git", "index.lock"));
  assert.equal(r.outcome?.kind, "failed", JSON.stringify(r.outcome));
  assert.match(r.outcome.lines.join("\n"), /index\.lock/, "git's words");
  assert.deepEqual(world(repo), before, "nothing changed");
  assert.equal(r.gate.lock.busy, null);
});

// ---- the second look of the review: three mutants that the rows above let through ----

test("AC-D2-HUNK-3 only the line numbers moved (lines were staged between the hunks, the hunks read the same): nothing is applied", async () => {
  const repo = plain();
  const mid = { 10: ["line 10", "mid 1", "mid 2", "mid 3"] };
  let snap;
  const r = await drive(repo, "f.txt", 1, {
    between: () => {
      put(repo, "f.txt", doc(40, mid));
      repo.git("add", "--", "f.txt");
      put(repo, "f.txt", doc(40, { ...ALL, ...mid }));
      snap = world(repo);
    },
  });
  assert.equal(r.outcome?.kind, "not-run", JSON.stringify(r.outcome));
  assert.deepEqual(r.outcome.lines, [STALE]);
  assert.deepEqual(applyCalls(r.calls), []);
  assertUntouched(repo, snap);
});

test("AC-D2-HUNK-3 only the final newline of the changed line went away: nothing is applied", async () => {
  const work = { 40: "changed 40" };
  const repo = build({ base: doc(40), work: doc(40, work) });
  let snap;
  const r = await drive(repo, "f.txt", 0, { between: () => { put(repo, "f.txt", doc(40, work, { eof: false })); snap = world(repo); } });
  assert.equal(r.outcome?.kind, "not-run", JSON.stringify(r.outcome));
  assert.deepEqual(r.outcome.lines, [STALE]);
  assert.deepEqual(applyCalls(r.calls), []);
  assertUntouched(repo, snap);
});

test("AC-D2-HUNK-3 R125 Unstage: the index blob changes between the second read and the apply (lines staged above repeated blocks): nothing is applied", async () => {
  const repo = build({ base: blocks("  x = 2"), work: blocks("  x = 1") });
  repo.git("add", "--", "f.txt");
  let fired = false;
  const io = wrapIo(repo.io, (cmd, args) => {
    if (base(cmd) === "sh" && args[2] === "changes-apply" && !fired) {
      fired = true;
      put(repo, "f.txt", blocks("  x = 1", above(9)));
      repo.git("add", "--", "f.txt");
    }
    return undefined;
  });
  const r = await drive(repo, "f.txt", 0, { section: "staged", io });
  assert.equal(fired, true, "control: the hook ran");
  assert.equal(r.outcome?.kind, "not-run", JSON.stringify(r.outcome));
  assert.deepEqual(r.outcome.lines, [STALE]);
  assert.deepEqual(blobOf(repo, "f.txt"), Buffer.from(blocks("  x = 1", above(9))), "the index is what the other writer staged");
});
