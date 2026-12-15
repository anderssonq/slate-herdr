// AC-D2-HUNK-2..6 and AC-D2-MSG-1, the pure parts (D2b), written from the spec before the code: `hunkReason`, `hunkPatch`, `sameHunks`,
// `hunkPatchArgs`, `applyArgs` (mods/sh-changes/changes-hunk.js), the labels (commit.js) and the draft record (changes-draft.js).
// The raw patches come from real git in a scratch repo (tests/support/repo-kit.js), never from the code under test.
//
// ASSUMPTIONS (the spec leaves them open; the code author reads them here):
//   - row = a list row of changes-model.js: { path, from, xy, section: "staged" | "not-staged", conflict }.
//   - hunkReason(row, body, at): body = what readPatch gives ({ hunks, more } or { notice }); `at` counts from 0; the reason is a
//     non-empty string, or null when Stage hunk (Unstage hunk) is allowed.
//   - hunkPatch(raw, at[, reverse]): the patch of ONE file (git's header lines, then hunk `at`, nothing else), ending with the hunk's last line and
//     "\n"; mode lines (old mode / new mode) are left out; null for a hunk that is not whole or an `at` that is not there. R125: the
//     lone hunk may be renumbered (its "@@" line), so here the body lines are compared byte for byte and the "@@" line may be the
//     original or the stage renumbering; the critical file checks the "@@" line of the patch that reaches the apply.
//   - applyArgs(root, patch, { reverse, path, oid }) (R125): the path and the blob id are arguments after the patch.
//   - sameHunks(a, b): two arrays of parsed hunks (parseHunks of changes.js).
//   - parseExact(raw): the hunks of parseHunks, with `cr: true` on each line that ended in CR (R126: lib/changes.js is pinned and drops it).
//   - hunkPatchArgs(root, row): the argv for `git` (no leading "git"); the same -U3 as the diff on screen, the path one argument after "--".
//   - draftOf gives "" (or null) for a repo with no draft; a text longer than 10000 characters is cut to 10000; the oldest repo goes at 21,
//     and a repo written again counts as the newest (the rule of changes-viewed.js).
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { makeRepo, cleanTemps } from "./support/repo-kit.js";
import { parseHunks, patchBody } from "../mods/sh-changes/changes.js";

after(cleanTemps);

let hunk, draft, commit;
const loaded = Promise.all([import("../mods/sh-changes/changes-hunk.js"), import("../mods/sh-changes/changes-draft.js"), import("../mods/sh-changes/commit.js")]).then(
  ([h, d, c]) => { hunk = h; draft = d; commit = c; return null; }, (error) => error);
const test = (name, fn) => nodeTest(name, async (t) => { const error = await loaded; if (error) throw error; return fn(t); });

const doc = (n, over = {}) => Array.from({ length: n }, (_v, i) => (i + 1 in over ? over[i + 1] : `line ${String(i + 1).padStart(2, "0")}`)).join("\n") + "\n";
const THREE = { 3: "changed 03", 20: "changed 20", 37: "changed 37" };

// The raw `git diff` of f.txt with three hunks, from real git; and its pieces cut by hand (a header line never starts a hunk line).
function threeHunks() {
  const repo = makeRepo({ files: { "f.txt": doc(40) }, commit: true });
  repo.put("f.txt", doc(40, THREE));
  const raw = repo.git("diff", "-U3", "--no-color", "--", "f.txt");
  const lines = raw.split("\n");
  const starts = lines.flatMap((l, i) => (l.startsWith("@@ ") ? [i] : []));
  const header = lines.slice(0, starts[0]);
  const parts = starts.map((s, i) => lines.slice(s, starts[i + 1] ?? lines.length - 1).join("\n") + "\n");
  return { raw, header, parts, repo };
}

const row = (over = {}) => ({ path: "f.txt", from: null, xy: " M", section: "not-staged", conflict: false, ...over });
const bodyOf = (raw) => patchBody({ code: 0, stdout: raw, stderr: "" });

// ---- labels ----

test("AC-D2-HUNK-6 labelOf: the two actions are called Stage hunk and Unstage hunk", () => {
  assert.equal(commit.labelOf("stage-hunk"), "Stage hunk");
  assert.equal(commit.labelOf("unstage-hunk"), "Unstage hunk");
});

// ---- hunkPatch ----

test("AC-D2-HUNK-2 hunkPatch: hunk n of a patch with three hunks is its header and that hunk only, byte for byte", () => {
  const { raw, header, parts } = threeHunks();
  assert.equal(parts.length, 3, "control: git made three hunks");
  for (let at = 0; at < 3; at++) {
    const patch = hunk.hunkPatch(raw, at);
    assert.equal(typeof patch, "string", `hunk ${at}`);
    const [atLine, ...bodyLines] = parts[at].split("\n");
    assert.ok(patch.endsWith(`\n${bodyLines.join("\n")}`), `hunk ${at}: the body lines are byte for byte as git wrote them`);
    const patchLines = patch.split("\n");
    const mine = patchLines[patchLines.findIndex((l) => l.startsWith("@@ "))];
    assert.ok(mine === atLine || mine.replace(/^@@ -(\d+)(,\d+)? \+\d+(,\d+)? @@.*$/, (_m, o, oc, nc) => `@@ -${o}${oc ?? ""} +${o}${nc ?? ""} @@`) === mine, `the @@ line is git's or the renumbered one: ${mine}`);
    const head = patchLines.slice(0, patchLines.findIndex((l) => l.startsWith("@@ ")));
    assert.deepEqual(head, header.filter((l) => head.includes(l)), "only header lines git wrote, in git's order");
    for (const must of ["diff --git a/f.txt b/f.txt", "--- a/f.txt", "+++ b/f.txt"]) assert.ok(head.includes(must), must);
    assert.equal(patch.split("\n").filter((l) => l.startsWith("@@ ")).length, 1, "one hunk header");
    for (const other of parts.filter((_p, i) => i !== at)) assert.equal(patch.includes(other), false, "no other hunk");
  }
});

test("AC-D2-HUNK-2 hunkPatch: an at that is not a hunk gives null (the control above gives text)", () => {
  const { raw } = threeHunks();
  assert.equal(typeof hunk.hunkPatch(raw, 2), "string");
  for (const at of [-1, 3, 4, 1.5, Number.NaN, Infinity, null, undefined]) assert.equal(hunk.hunkPatch(raw, at), null, String(at));
  assert.equal(hunk.hunkPatch("", 0), null);
  assert.equal(hunk.hunkPatch("diff --git a/f.txt b/f.txt\nindex 1111111..2222222 100644\n", 0), null, "a header with no hunk");
});

test("AC-D2-HUNK-4 hunkPatch: a hunk that was cut is never returned; the whole ones before it still are", () => {
  const { raw, parts } = threeHunks();
  const cutLine = raw.slice(0, raw.lastIndexOf("\n", raw.length - 2) + 1);
  const cutMid = raw.slice(0, -5);
  const lied = raw.replace(parts[2].split("\n")[0], "@@ -34,9 +34,9 @@");
  assert.notEqual(lied, raw, "control: the header was found and changed");
  for (const [name, text] of [["last line gone", cutLine], ["cut inside the last line", cutMid], ["header counts more than the lines", lied]]) {
    assert.equal(hunk.hunkPatch(text, 2), null, name);
    assert.equal(typeof hunk.hunkPatch(text, 0), "string", `${name}: hunk 0 is whole`);
  }
});

test("AC-D2-HUNK-4 hunkPatch: the mode lines of the header are never part of a hunk patch", () => {
  const repo = makeRepo({ files: { "f.txt": doc(40) }, commit: true });
  repo.put("f.txt", doc(40, THREE));
  chmodSync(join(repo.dir, "f.txt"), 0o755);
  const raw = repo.git("diff", "-U3", "--no-color", "--", "f.txt");
  assert.match(raw, /^old mode 100644\nnew mode 100755$/m, "control: git wrote a mode change");
  for (let at = 0; at < 3; at++) {
    const patch = hunk.hunkPatch(raw, at);
    assert.equal(typeof patch, "string");
    assert.doesNotMatch(patch, /^(old|new|deleted file|new file|similarity|rename|copy) /m);
    assert.doesNotMatch(patch, /100755/);
    assert.match(patch, /^--- a\/f\.txt$/m);
    assert.match(patch, /^\+\+\+ b\/f\.txt$/m);
  }
});

test("AC-D2-HUNK-5 hunkPatch: CRLF, a missing newline at the end, tabs and trailing spaces are kept as git wrote them", () => {
  const repo = makeRepo({ files: {}, commit: false });
  repo.put("f.txt", ["one", "two", "tail"].join("\r\n"));
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "base");
  repo.put("f.txt", ["one", "\ttwo  ", "tail2"].join("\r\n"));
  const raw = repo.git("diff", "-U3", "--no-color", "--", "f.txt");
  assert.match(raw, /\\ No newline at end of file/, "control: git wrote the no-newline note");
  const patch = hunk.hunkPatch(raw, 0);
  assert.equal(typeof patch, "string");
  const rest = raw.slice(raw.indexOf("@@ ")), nl = rest.indexOf("\n");
  assert.ok(patch.endsWith(rest.slice(nl)), "the body is the whole rest, with its \\r, tab, spaces and note, byte for byte");
  assert.match(patch, /\+\ttwo {2}\r\n/);
});

// ---- hunkReason ----

test("AC-D2-HUNK-4 hunkReason: a modified row with a whole hunk is allowed (staged and not staged); the control of every refusal below", () => {
  const { raw } = threeHunks();
  const body = bodyOf(raw);
  for (let at = 0; at < 3; at++) {
    assert.equal(hunk.hunkReason(row(), body, at), null, `not staged ${at}`);
    assert.equal(hunk.hunkReason(row({ xy: "M ", section: "staged" }), body, at), null, `staged ${at}`);
    assert.equal(hunk.hunkReason(row({ xy: "MM" }), body, at), null, `MM ${at}`);
  }
});

const REFUSED = [
  ["untracked", { xy: "??" }], ["added", { xy: "A ", section: "staged" }], ["added, not staged (intent to add)", { xy: " A" }],
  ["deleted", { xy: " D" }], ["deleted, staged", { xy: "D ", section: "staged" }], ["renamed", { xy: "R ", from: "old.txt", section: "staged" }],
  ["renamed and modified", { xy: "RM", from: "old.txt" }], ["copied", { xy: "C ", from: "old.txt", section: "staged" }],
  ["type change", { xy: " T" }], ["type change, staged", { xy: "T ", section: "staged" }],
  ["conflict", { xy: "UU", conflict: true }], ["both added", { xy: "AA", conflict: true }],
];
for (const [name, over] of REFUSED) {
  test(`AC-D2-HUNK-4 hunkReason: a ${name} row is refused with a reason in words`, () => {
    const body = bodyOf(threeHunks().raw);
    const reason = hunk.hunkReason(row(over), body, 0);
    assert.equal(typeof reason, "string");
    assert.ok(reason.trim().length >= 5 && !/undefined|null/.test(reason), reason);
  });
}

test("AC-D2-HUNK-4 hunkReason: a body with no hunks (binary, no text changes, a read that failed) and an `at` that is not there are refused", () => {
  const { raw } = threeHunks();
  const body = bodyOf(raw);
  for (const none of [{ notice: "Binary file, no preview" }, { notice: "No text changes" }, { notice: "fatal: bad revision" }, { hunks: [], more: 0 }, null]) {
    const reason = hunk.hunkReason(row(), none, 0);
    assert.equal(typeof reason, "string", JSON.stringify(none));
    assert.ok(reason.trim() !== "");
  }
  for (const at of [-1, 3, 1.5, Number.NaN]) assert.equal(typeof hunk.hunkReason(row(), body, at), "string", String(at));
  assert.equal(hunk.hunkReason(row(), body, 2), null, "control: the last one is there");
});

// A patch of one hunk with `count` lines removed and as many added, each `width` characters (content `fill` in the line `at`).
const header = "diff --git a/f.txt b/f.txt\nindex 1111111..2222222 100644\n--- a/f.txt\n+++ b/f.txt\n";
function bigRaw(count, width, mark = {}) {
  const del = Array.from({ length: count }, (_v, i) => `-${(mark.del?.[i] ?? "x").padEnd(width, "x")}`);
  const add = Array.from({ length: count }, (_v, i) => `+${(mark.add?.[i] ?? "y").padEnd(width, "y")}`);
  return `${header}@@ -1,${count} +1,${count} @@\n${[...del, ...add].join("\n")}\n`;
}

test("AC-D2-HUNK-4 hunkReason: the read holds U+FFFD or NUL in the hunk: refused; the same hunk without it is allowed", () => {
  const clean = bodyOf(bigRaw(3, 20));
  assert.equal(hunk.hunkReason(row(), clean, 0), null, "control");
  for (const bad of ["\uFFFD", "a\uFFFDb", "\0", "a\0b"]) {
    const body = bodyOf(bigRaw(3, 20, { add: { 1: bad } }));
    assert.equal(body.hunks.length, 1, "control: the body shows the hunk");
    const reason = hunk.hunkReason(row(), body, 0);
    assert.equal(typeof reason, "string", JSON.stringify(bad));
    assert.ok(reason.trim() !== "");
    const inDel = hunk.hunkReason(row(), bodyOf(bigRaw(3, 20, { del: { 0: bad } })), 0);
    assert.equal(typeof inDel, "string", `${JSON.stringify(bad)} in a removed line`);
  }
});

test("AC-D2-HUNK-4 hunkReason: a hunk cut at MAX_LINES is refused; the same hunk whole is allowed", () => {
  const whole = bodyOf(bigRaw(900, 5));
  assert.equal(whole.more, 0, "control: 1800 lines are not cut");
  assert.equal(hunk.hunkReason(row(), whole, 0), null);
  const cut = bodyOf(bigRaw(1500, 5));
  assert.ok(cut.more > 0, "control: 3000 lines are cut");
  assert.equal(typeof hunk.hunkReason(row(), cut, 0), "string");
});

test("AC-D2-HUNK-4 hunkReason: a hunk that makes a patch over 256 KB is refused; 120 KB is allowed", () => {
  const small = bodyOf(bigRaw(300, 200));
  assert.equal(hunk.hunkReason(row(), small, 0), null, "control: 600 lines of 200 characters");
  const big = bodyOf(bigRaw(600, 400));
  assert.equal(big.more, 0, "control: not cut by MAX_LINES");
  const reason = hunk.hunkReason(row(), big, 0);
  assert.equal(typeof reason, "string");
});

// ---- sameHunks ----

test("AC-D2-HUNK-3 sameHunks: two parses of one patch are the same; any difference in a hunk, a line or the hunk list is not", () => {
  const { raw } = threeHunks();
  const a = parseHunks(raw), b = parseHunks(raw);
  assert.equal(hunk.sameHunks(a, b), true);
  assert.equal(hunk.sameHunks(a, a), true);
  const tweak = (fn) => { const c = structuredClone(a); fn(c); return c; };
  const swapped = [a[1], a[0], a[2]];
  const cases = {
    "a line text": tweak((c) => { c[1].lines[3].text += "x"; }),
    "a line kind": tweak((c) => { const l = c[2].lines.find((x) => x.kind === "add"); l.kind = "context"; }),
    "a line number": tweak((c) => { c[0].lines[2].old += 1; }),
    "a header start": tweak((c) => { c[1].oldStart += 1; }),
    "a header count": tweak((c) => { c[1].newCount += 1; }),
    "the section text": tweak((c) => { c[0].section = "function x"; }),
    "a missing last hunk": a.slice(0, 2),
    "an extra hunk": [...a, a[0]],
    "another order": swapped,
    "no hunks": [],
    "a line less": tweak((c) => { c[2].lines.pop(); }),
  };
  for (const [name, other] of Object.entries(cases)) {
    assert.equal(hunk.sameHunks(a, other), false, name);
    assert.equal(hunk.sameHunks(other, a), false, `${name} (swapped)`);
  }
  for (const bad of [null, undefined, "x", 1, {}]) {
    assert.equal(hunk.sameHunks(a, bad), false, String(bad));
    assert.equal(hunk.sameHunks(bad, a), false, String(bad));
  }
});

test("AC-D2-HUNK-3 sameHunks: the no-newline note is part of the hunk", () => {
  const repo = makeRepo({ files: { "f.txt": "a\nb\nc" }, commit: true });
  repo.put("f.txt", "a\nb\nc\n");
  const raw = repo.git("diff", "-U3", "--no-color", "--", "f.txt");
  const withNote = parseHunks(raw);
  assert.ok(withNote[0].lines.some((l) => l.kind === "note"), "control: the read has a note");
  assert.equal(hunk.sameHunks(withNote, parseHunks(raw)), true, "control: the same read is the same");
  const noNote = structuredClone(withNote);
  noNote[0].lines = noNote[0].lines.filter((l) => l.kind !== "note");
  assert.equal(hunk.sameHunks(withNote, noNote), false);
  assert.equal(hunk.sameHunks(noNote, withNote), false);
});

// ---- hunkPatchArgs ----

test("AC-D2-HUNK-3 hunkPatchArgs: git arguments for one file, the path one argument after `--`, the diff of the screen, nothing that writes", () => {
  const root = "/some/repo";
  const tricky = "-d \"x\" $(y) `z`;\nq.txt";
  const plain = hunk.hunkPatchArgs(root, row({ path: tricky }));
  assert.ok(Array.isArray(plain) && plain.every((a) => typeof a === "string"));
  assert.equal(plain[plain.indexOf("-C") + 1], root);
  assert.equal(plain.at(-1), tricky, "the path is the last argument");
  assert.equal(plain.at(-2), "--", "one `--` right before it");
  assert.equal(plain.filter((a) => a === tricky).length, 1, "and nowhere else");
  assert.ok(plain.includes("diff"));
  assert.equal(plain.includes("--cached"), false, "not staged: work tree against the index");
  assert.ok(plain.includes("-U3"), "the same context as the diff on screen, so the two reads can be compared");
  assert.ok(plain.includes("--literal-pathspecs"));
  assert.ok(plain.includes("--no-color"));
  assert.ok(plain.includes("--no-ext-diff"));
  assert.ok(plain.includes("--full-index"), "the blob ids of the index side are whole, for the check right before the apply");
  for (const writes of ["apply", "add", "update-index", "checkout", "restore", "reset", "commit"]) assert.equal(plain.includes(writes), false, writes);
  const staged = hunk.hunkPatchArgs(root, row({ xy: "M ", section: "staged" }));
  assert.ok(staged.includes("--cached"), "staged: the index against HEAD");
  assert.equal(staged.at(-1), "f.txt");
  assert.equal(staged.indexOf("--cached") < staged.lastIndexOf("--"), true);
});

// ---- applyArgs ----

const FORBIDDEN = ["--index", "--reject", "--3way", "-3", "--unsafe-paths", "--directory", "--include", "--exclude", "--no-add", "--unidiff-zero",
  "--ignore-whitespace", "--ignore-space-change", "--recount", "--inaccurate-eof"];

test("AC-D2-HUNK-6 applyArgs: ['-c', script, 'changes-apply', root, patch, ...] for sh; the patch and the root are arguments, never in the script", () => {
  const root = "/some/repo with space/$(x)";
  const patch = `${header}@@ -1 +1 @@\n-a "q" $(rm -rf x) \`y\`\n+b ';' \\n\n`;
  for (const reverse of [false, true]) {
    const argv = hunk.applyArgs(root, patch, { reverse, path: "dir/f \"q\".txt", oid: "a".repeat(40) });
    assert.ok(Array.isArray(argv) && argv.every((a) => typeof a === "string"));
    assert.equal(argv[0], "-c");
    assert.equal(typeof argv[1], "string");
    assert.equal(argv[2], "changes-apply");
    assert.equal(argv[3], root, "the root is one argument");
    assert.equal(argv[4], patch, "the patch is one argument, as it is");
    assert.equal(argv[1].includes(root), false, "the root is not in the script");
    assert.equal(argv[1].includes("rm -rf"), false, "the patch is not in the script");
    assert.equal(argv[1].includes("diff --git"), false);
    assert.ok(argv.slice(5).includes("dir/f \"q\".txt"), "the path is one argument after the patch");
    assert.ok(argv.slice(5).includes("a".repeat(40)), "the blob id is one argument after the patch");
    assert.equal(argv[1].includes("dir/f"), false, "the path is not in the script");
    assert.equal(argv[1].includes("aaaaaaaa"), false, "the blob id is not in the script");
    const rest = [argv[1], ...argv.slice(5)].join(" ");
    assert.match(rest, /--cached/, "the index only, never the work tree");
    assert.match(rest, /\bapply\b/);
    for (const flag of FORBIDDEN) assert.equal(rest.split(/\s+/).includes(flag), false, flag);
    const afterApply = rest.slice(rest.search(/\bapply\b/)).split(/\s+/).slice(1);
    assert.deepEqual(afterApply.filter((t) => /^-C\d*$/.test(t)), [], "no -C<n> of apply (the -C <root> of git comes before `apply`)");
    assert.match(argv[1], /ls-files/, "the script looks at the blob id in the index right before the apply");
  }
  const forward = hunk.applyArgs(root, patch, { reverse: false, path: "f", oid: "b" }), backward = hunk.applyArgs(root, patch, { reverse: true, path: "f", oid: "b" });
  assert.notDeepEqual(forward, backward, "Unstage reverses the patch: the two argv differ");
});

// ---- the draft record ----

test("AC-D2-MSG-1 changes-draft: the key and the record", () => {
  assert.equal(draft.DRAFT_KEY, "slate-herdr.changes.draft");
  const one = draft.withDraft(undefined, "/r/a", "fix the thing");
  assert.deepEqual(one, { v: 1, repos: { "/r/a": "fix the thing" } });
  assert.equal(draft.draftOf(one, "/r/a"), "fix the thing");
  const two = draft.withDraft(one, "/r/b", "other\nlines");
  assert.deepEqual(two, { v: 1, repos: { "/r/a": "fix the thing", "/r/b": "other\nlines" } });
  assert.deepEqual(one, { v: 1, repos: { "/r/a": "fix the thing" } }, "the old record is never changed");
  assert.equal(draft.draftOf(two, "/r/b"), "other\nlines");
  assert.deepEqual(draft.withDraft(two, "/r/a", "newer").repos, { "/r/b": "other\nlines", "/r/a": "newer" }, "a repo written again counts as the newest");
});

test("AC-D2-MSG-1 changes-draft: a repo with no draft has none; empty text removes the repo; spaces only are text", () => {
  const raw = draft.withDraft(draft.withDraft(null, "/r/a", "x"), "/r/b", "y");
  assert.ok(["", null].includes(draft.draftOf(raw, "/r/c")));
  assert.ok(["", null].includes(draft.draftOf(null, "/r/a")));
  assert.deepEqual(draft.withDraft(raw, "/r/a", ""), { v: 1, repos: { "/r/b": "y" } }, "empty text removes the repo");
  assert.deepEqual(draft.withDraft(draft.withDraft(null, "/r/a", "x"), "/r/a", ""), { v: 1, repos: {} });
  assert.equal(draft.draftOf(draft.withDraft(null, "/r/a", "   "), "/r/a"), "   ");
  for (const name of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
    assert.ok(["", null].includes(draft.draftOf(raw, name)), `a root called ${name} has no draft`);
    assert.ok(["", null].includes(draft.draftOf({ v: 1, repos: {} }, name)), name);
  }
  const polluted = draft.withDraft(null, "__proto__", "x");
  assert.equal({}.x, undefined, "no prototype was changed");
  assert.ok(typeof polluted === "object" && polluted.v === 1);
});

test("AC-D2-MSG-1 changes-draft: at most 20 repos (the oldest go) and 10000 characters of text", () => {
  let raw = null;
  for (let i = 0; i < 20; i++) raw = draft.withDraft(raw, `/r/${i}`, `t${i}`);
  assert.equal(Object.keys(raw.repos).length, 20);
  raw = draft.withDraft(raw, "/r/20", "t20");
  assert.deepEqual(Object.keys(raw.repos).sort(), Array.from({ length: 20 }, (_v, i) => `/r/${i + 1}`).sort(), "/r/0 went");
  assert.equal(draft.draftOf(raw, "/r/0") || "", "");
  raw = draft.withDraft(raw, "/r/1", "again");
  raw = draft.withDraft(raw, "/r/21", "t21");
  assert.equal(draft.draftOf(raw, "/r/1"), "again", "a repo written again stays");
  assert.equal(draft.draftOf(raw, "/r/2") || "", "", "the oldest one goes instead");
  const exact = "x".repeat(10000), over = "y".repeat(10001), wide = "é".repeat(10000);
  assert.equal(draft.draftOf(draft.withDraft(null, "/r/a", exact), "/r/a"), exact, "10000 characters are kept whole");
  assert.equal(draft.draftOf(draft.withDraft(null, "/r/a", wide), "/r/a"), wide, "a character is not a byte");
  const cut = draft.draftOf(draft.withDraft(null, "/r/a", over), "/r/a") ?? "";
  assert.ok(cut.length <= 10000, `${cut.length} characters`);
});

test("AC-D2-MSG-1 changes-draft: damaged data gives no draft and never throws; a new record is always whole", () => {
  const damaged = [undefined, null, "x", 7, true, [], {}, { v: 1 }, { v: 2, repos: { "/r/a": "x" } }, { v: 1, repos: null }, { v: 1, repos: [] },
    { v: 1, repos: "x" }, { repos: { "/r/a": "x" } }];
  for (const raw of damaged) {
    assert.ok(["", null].includes(draft.draftOf(raw, "/r/a")), JSON.stringify(raw));
    assert.deepEqual(draft.withDraft(raw, "/r/a", "fresh"), { v: 1, repos: { "/r/a": "fresh" } }, JSON.stringify(raw));
  }
  const mixed = { v: 1, repos: { "/r/a": "good", "/r/b": 7, "/r/c": null, "/r/d": { x: 1 }, "/r/e": ["x"] } };
  assert.equal(draft.draftOf(mixed, "/r/a"), "good");
  for (const bad of ["/r/b", "/r/c", "/r/d", "/r/e"]) assert.ok(["", null].includes(draft.draftOf(mixed, bad)), bad);
  const next = draft.withDraft(mixed, "/r/f", "new");
  assert.ok(Object.values(next.repos).every((t) => typeof t === "string" && t !== ""), "every stored draft is text");
  assert.equal(next.repos["/r/a"], "good");
  assert.equal(next.repos["/r/f"], "new");
  for (const root of [undefined, null, 7, {}]) assert.ok(["", null].includes(draft.draftOf({ v: 1, repos: { "/r/a": "x" } }, root)), String(root));
});

// ---- R125: the compare is exact ----

test("AC-D2-HUNK-3 sameHunks (with parseExact): a CR, trailing spaces, the last newline and the line numbers are part of the hunk", () => {
  const read = (text) => {
    const repo = makeRepo({ files: { "f.txt": doc(40) }, commit: true });
    repo.put("f.txt", text);
    return hunk.parseExact(repo.git("diff", "-U3", "--no-color", "--", "f.txt"));
  };
  const one = read(doc(40, { 20: "changed 20" }));
  assert.equal(hunk.sameHunks(one, read(doc(40, { 20: "changed 20" }))), true, "control: the same file, the same hunks");
  const others = {
    "a CR at the end of the line": read(doc(40, { 20: "changed 20\r" })),
    "trailing spaces": read(doc(40, { 20: "changed 20   " })),
    "a tab at the end": read(doc(40, { 20: "changed 20\t" })),
    "one more line above (the numbers move)": read(doc(40, { 1: ["extra", "line 01"], 20: "changed 20" })),
  };
  for (const [name, other] of Object.entries(others)) {
    assert.equal(hunk.sameHunks(one, other), false, name);
    assert.equal(hunk.sameHunks(other, one), false, `${name} (swapped)`);
  }
  const noEol = read(doc(40, { 20: "changed 20" }).slice(0, -1));
  assert.equal(hunk.sameHunks(read(doc(40, { 20: "changed 20", 40: "x" })), read(doc(40, { 20: "changed 20", 40: "x" }).slice(0, -1))), false, "the final newline");
  assert.equal(hunk.sameHunks(one, noEol), false, "the hunk now reaches the last line with no newline");
});

test("AC-D2-HUNK-4 hunkReason: the read is the whole patch of the file: a bad character in a context line or in another hunk refuses every hunk", () => {
  const raw = (bad) => `${header}@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n@@ -20,3 +20,3 @@\n ${bad[0] ?? "x"}\n-d\n+D\n e\n@@ -40,3 +40,3 @@\n f\n-g\n+G\n ${bad[1] ?? "h"}\n`.replace("@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n", "@@ -1,4 +1,4 @@\n a\n-b\n+B\n c\n z\n");
  assert.equal(hunk.hunkReason(row(), bodyOf(raw([])), 0), null, "control: a clean file");
  for (const bad of ["\uFFFD", "\0"]) {
    for (const at of [0, 1, 2]) {
      assert.equal(typeof hunk.hunkReason(row(), bodyOf(raw([bad, undefined])), at), "string", `${JSON.stringify(bad)} in the context of hunk 2, asked for hunk ${at + 1}`);
      assert.equal(typeof hunk.hunkReason(row(), bodyOf(raw([undefined, bad])), at), "string", `${JSON.stringify(bad)} in the context of hunk 3, asked for hunk ${at + 1}`);
    }
  }
});

// ---- the header bar at a width between the panel and a big window ----
test("AC-D2-HUNK-1 the diff header is one bar only where the name keeps room beside six buttons; else it has two", async () => {
  const { isOneBar, sameLayout } = await import("../mods/sh-changes/changes-diff-model.js");
  assert.equal(isOneBar(true, 560), true);
  assert.equal(isOneBar(true, 559), false);
  assert.equal(isOneBar(false, 900), false, "the stack keeps its two bars");
  assert.equal(isOneBar(true, undefined), false);
  const look = { wide: true, oneBar: true, mode: "unified", note: false, rows: [], cols: Infinity, splitReason: null };
  assert.equal(sameLayout(look, { ...look, oneBar: false }), false, "crossing the limit is a redraw");
});

test("AC-D2-MSG-1 R128 two copies of Changes on one repo: a commit in one does not take the newer draft of the other", async () => {
  const { DraftKeeper, draftOf } = await import("../mods/sh-changes/changes-draft.js");
  let record = null;
  const keeper = () => new DraftKeeper(() => record, (next) => { record = next; });
  const a = keeper(), b = keeper();
  a.open("/r"); b.open("/r");
  a.typed("same"); a.save();
  b.typed("same, and a lot more of B"); b.save();
  assert.equal(a.committed("/r", "same", "same"), true, "the field of A empties");
  assert.equal(draftOf(record, "/r"), "same, and a lot more of B", "the text of B stays");
  // Control: alone, the draft goes, also when the last key was not saved yet.
  const c = keeper();
  record = null;
  c.open("/r");
  c.typed("first words"); c.save();
  c.typed("first words and the rest");
  assert.equal(c.committed("/r", "first words and the rest", "first words and the rest"), true);
  assert.equal(draftOf(record, "/r"), "");
});
