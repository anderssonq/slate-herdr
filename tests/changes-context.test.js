// D2c, the pure side of the context between hunks (AC-D2-CTX-1, AC-D2-CTX-2, AC-D2-CTX-3, AC-D2-CTX-4): mods/sh-changes/changes-context.js
// on the output of REAL git (scratch repos, `-U3` for the hunks and a huge `-U` for the full read), never on hand-made patches.
// The shapes (gapsOf, contextRows, nextShown, matchesHunks, wholeReason) are fixed in the header of tests/support/d2c-kit.js; every
// expectation here comes from the file contents themselves (the lines of the old and the new text), not from the code under test.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { makeRepo, put, doc, indexBlob, headBlob, linesOfFile } from "./support/d2c-kit.js";
import { cleanTemps } from "./support/repo-kit.js";
import { parseExact } from "../mods/sh-changes/changes-hunk.js";
import { capLines } from "../mods/sh-changes/changes.js";

after(cleanTemps);
const ctx = await import("../mods/sh-changes/changes-context.js");

// ---- real reads ----

function diffOf(repo, path, { staged = false, u = 3, from = null } = {}) {
  const args = ["--no-optional-locks", "-c", "diff.autoRefreshIndex=false", "-c", "diff.suppressBlankEmpty=false", "--literal-pathspecs", "-C", repo.dir, "diff",
    ...(staged ? ["--cached"] : []), `-U${u}`, "--inter-hunk-context=0", "--src-prefix=a/", "--dst-prefix=b/", "--no-color", "--no-ext-diff", "--no-textconv",
    ...(from ? ["-M", "--", from, path] : ["--", path])];
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });
}
const FULL_U = 999999;

// The hunks on screen, the full read, and the two texts: new side = work tree (or the index when staged), old side = index (or HEAD).
function readBoth(repo, path, opts = {}) {
  const staged = opts.staged === true;
  const hunks = parseExact(diffOf(repo, path, opts)), full = parseExact(diffOf(repo, path, { ...opts, u: FULL_U }));
  const newText = staged ? (indexBlob(repo, path)?.toString("utf8") ?? "") : (readFileSyncOr(join(repo.dir, path)) ?? "");
  const oldText = staged ? (headBlob(repo, opts.from ?? path)?.toString("utf8") ?? "") : (indexBlob(repo, path)?.toString("utf8") ?? "");
  return { hunks, full, newLines: linesOfFile(newText), oldLines: linesOfFile(oldText) };
}
const readFileSyncOr = (p) => { try { return readFileSync(p, "utf8"); } catch { return null; } };

// What must be true of the gaps of any real diff, from the contents alone.
function checkGaps(s, label) {
  const total = s.newLines.length;
  const gaps = ctx.gapsOf(s.hunks, total);
  assert.ok(Array.isArray(gaps), label);
  let seen = 0;
  for (const gap of gaps) {
    assert.ok(gap.count > 0, `${label}: no empty gap is listed`);
    assert.ok(gap.at >= 0 && gap.at <= s.hunks.length, `${label}: at is a place among the hunks`);
    for (let i = 0; i < gap.count; i++) {
      const a = s.oldLines[gap.old - 1 + i], b = s.newLines[gap.new - 1 + i];
      assert.notEqual(b, undefined, `${label}: new line ${gap.new + i} exists`);
      assert.equal(a, b, `${label}: line ${gap.old + i} (old) is line ${gap.new + i} (new), unchanged`);
    }
    seen += gap.count;
  }
  const changedNew = s.hunks.reduce((n, h) => n + h.newCount, 0), changedOld = s.hunks.reduce((n, h) => n + h.oldCount, 0);
  assert.equal(seen + changedNew, total, `${label}: gaps and hunks cover the new text`);
  assert.equal(seen + changedOld, s.oldLines.length, `${label}: gaps and hunks cover the old text`);
  // The order: a gap sits before the hunk it names, in file order.
  assert.deepEqual(gaps.map((g) => g.at), [...gaps.map((g) => g.at)].sort((x, y) => x - y), `${label}: in order`);
  return gaps;
}

// What the lines of a gap must be, from the contents alone.
function checkRows(s, gap, shown, label) {
  const rows = ctx.contextRows(s.full, gap, shown);
  const n = Math.max(0, Math.min(shown, gap.count));
  assert.equal(rows.length, n, `${label}: ${n} rows for shown=${shown}`);
  const first = gap.at === 0 ? gap.count - n : 0;
  rows.forEach((r, i) => {
    assert.equal(r.kind, "context", label);
    assert.equal(r.old, gap.old + first + i, `${label}: old number`);
    assert.equal(r.new, gap.new + first + i, `${label}: new number`);
    assert.equal(r.text, s.newLines[gap.new - 1 + first + i], `${label}: text of line ${r.new}`);
  });
  return rows;
}

const SHOWN = (gap) => [...new Set([0, 1, 2, gap.count - 1, gap.count, gap.count + 7, 40, 41])].filter((x) => x >= 0);

function scenario(name, { files, edit, path = "f.txt", staged = false, from = null, expect, u = 3 }) {
  test(`AC-D2-CTX-1 gaps and context of real git: ${name}`, () => {
    const repo = makeRepo({ files, commit: true });
    edit(repo);
    const s = readBoth(repo, path, { staged, from, u });
    assert.ok(s.hunks.length > 0 || expect?.noHunks, "control: git gave hunks");
    const gaps = checkGaps(s, name);
    for (const gap of gaps) for (const shown of SHOWN(gap)) checkRows(s, gap, shown, `${name} gap ${gap.at} shown ${shown}`);
    if (expect?.counts) assert.deepEqual(gaps.map((g) => [g.at, g.count]), expect.counts, `${name}: the gaps`);
    assert.equal(ctx.matchesHunks(s.full, s.hunks), true, `${name}: the full read holds the hunks`);
  });
}

const THREE = { 3: "changed 03", 50: "changed 50", 97: "changed 97" };

scenario("a change in the middle of 100 lines", { files: { "f.txt": doc(100) }, edit: (r) => put(r, "f.txt", doc(100, { 50: "changed 50" })), expect: { counts: [[0, 46], [1, 47]] } });
scenario("changes near both ends: no gap before the first, none after the last", {
  files: { "f.txt": doc(100) }, edit: (r) => put(r, "f.txt", doc(100, { 1: "changed 01", 100: "changed 100" })), expect: { counts: [[1, 92]] },
});
scenario("three hunks", { files: { "f.txt": doc(100) }, edit: (r) => put(r, "f.txt", doc(100, THREE)), expect: { counts: [[1, 40], [2, 40]] } });
scenario("one change that makes one hunk of the whole small file: no gap", {
  files: { "f.txt": doc(6) }, edit: (r) => put(r, "f.txt", doc(6, { 3: "changed 03" })), expect: { counts: [] },
});
// The gap between two hunks is (unchanged lines) - 6: 1, 40 and 41 lines.
for (const gapSize of [1, 2, 39, 40, 41, 42]) {
  scenario(`a gap of exactly ${gapSize} between two hunks`, {
    files: { "f.txt": doc(120) },
    edit: (r) => put(r, "f.txt", doc(120, { 20: "changed 20", [20 + 7 + gapSize]: "changed more" })),
    expect: { counts: [[0, 16], [1, gapSize], [2, 120 - (20 + 7 + gapSize) - 3]] },
  });
}
scenario("a pure insertion in the middle (a hunk with 0 old lines)", {
  files: { "f.txt": doc(60) }, edit: (r) => put(r, "f.txt", doc(60, { 30: ["line 30", "inserted a", "inserted b"] })), expect: { counts: [[0, 27], [1, 27]] },
});
scenario("a pure deletion in the middle (a hunk with 0 new lines)", {
  files: { "f.txt": doc(60) }, edit: (r) => put(r, "f.txt", doc(60, { 30: null, 31: null })), expect: { counts: [[0, 26], [1, 26]] },
});
scenario("a deletion and an insertion far apart", {
  files: { "f.txt": doc(90) }, edit: (r) => put(r, "f.txt", doc(90, { 10: null, 70: ["line 70", "inserted"] })),
});
scenario("a change at the very first and very last line of a file of 2 lines", {
  files: { "f.txt": doc(2) }, edit: (r) => put(r, "f.txt", doc(2, { 1: "changed 01", 2: "changed 02" })), expect: { counts: [] },
});
// -U0 gives hunks with a side of 0 lines: git numbers such a side by the line BEFORE it (the rule of the header of the kit).
scenario("-U0: a pure insertion, a pure deletion and a change, far apart (a side with no lines)", {
  files: { "f.txt": doc(100) }, u: 0, edit: (r) => put(r, "f.txt", doc(100, { 20: ["line 20", "inserted a", "inserted b"], 50: null, 51: null, 80: "changed 80" })),
});
scenario("-U0: a deletion right after an insertion, a pure deletion at the start and an insertion at the end", {
  files: { "f.txt": doc(60) }, u: 0, edit: (r) => put(r, "f.txt", doc(60, { 1: null, 30: ["line 30", "ins"], 31: null, 60: ["line 60", "tail"] })),
});
scenario("no newline at the end (old and new)", {
  files: { "f.txt": doc(50, {}, { eof: false }) }, edit: (r) => put(r, "f.txt", doc(50, { 10: "changed 10", 50: "changed 50" }, { eof: false })),
});
scenario("no newline at the end appears", {
  files: { "f.txt": doc(50) }, edit: (r) => put(r, "f.txt", doc(50, { 20: "changed 20" }, { eof: false })),
});
scenario("no newline at the end goes away", {
  files: { "f.txt": doc(50, {}, { eof: false }) }, edit: (r) => put(r, "f.txt", doc(50, { 20: "changed 20" })),
});
scenario("CRLF lines", {
  files: { "f.txt": doc(80, {}, { eol: "\r\n" }) }, edit: (r) => put(r, "f.txt", doc(80, { 5: "changed 05", 70: "changed 70" }, { eol: "\r\n" })),
});
scenario("tabs", {
  files: { "f.txt": doc(60, { 20: "\tindented\twith tabs" }) }, edit: (r) => put(r, "f.txt", doc(60, { 20: "\tindented\twith tabs", 5: "\tnew\ttab", 55: "x\t" })),
});
scenario("a file with empty lines and lines that look like diff syntax", {
  files: { "f.txt": doc(70, { 20: "", 21: "@@ -1,2 +3,4 @@ fake", 22: "--- a/x", 23: "+++ b/x", 24: " leading space" }) },
  edit: (r) => put(r, "f.txt", doc(70, { 20: "", 21: "@@ -1,2 +3,4 @@ fake", 22: "--- a/x", 23: "+++ b/x", 24: " leading space", 60: "changed 60" })),
});
scenario("a staged change (index against HEAD)", {
  files: { "f.txt": doc(100) }, edit: (r) => { put(r, "f.txt", doc(100, THREE)); r.git("add", "--", "f.txt"); put(r, "f.txt", doc(100, { 1: "worktree only" })); }, staged: true,
});
scenario("a staged file whose work tree differs again: the index side is the new side", {
  files: { "f.txt": doc(80) }, edit: (r) => { put(r, "f.txt", doc(80, { 40: "changed 40" })); r.git("add", "--", "f.txt"); put(r, "f.txt", doc(10)); }, staged: true,
});
scenario("a staged new file: one hunk, no gap", {
  files: { "keep.txt": "k\n" }, edit: (r) => { put(r, "f.txt", doc(90)); r.git("add", "--", "f.txt"); }, staged: true, expect: { counts: [] },
});
scenario("a staged deleted file: one hunk, no gap", {
  files: { "f.txt": doc(90) }, edit: (r) => { r.git("rm", "-q", "--", "f.txt"); }, staged: true, expect: { counts: [] },
});
scenario("a deleted file in the work tree", {
  files: { "f.txt": doc(90) }, edit: (r) => { r.rm("f.txt"); }, expect: { counts: [] },
});
scenario("a staged rename with an edit", {
  files: { "old.txt": doc(100) }, path: "new.txt", from: "old.txt", staged: true,
  edit: (r) => { r.git("mv", "old.txt", "new.txt"); put(r, "new.txt", doc(100, { 50: "changed 50" })); r.git("add", "--", "new.txt"); },
});
scenario("an emptied file", { files: { "f.txt": doc(10) }, edit: (r) => put(r, "f.txt", ""), expect: { counts: [] } });
scenario("a file that was empty", { files: { "f.txt": "" }, edit: (r) => put(r, "f.txt", doc(10)), expect: { counts: [] } });
scenario("a file of 20,001 lines", {
  files: { "f.txt": doc(20001) }, edit: (r) => put(r, "f.txt", doc(20001, { 10: "changed 10", 20000: "changed 20000" })), expect: { counts: [[0, 6], [1, 19983]] },
});
scenario("the same line twice (repeated code): the numbers decide, not the text", {
  files: { "f.txt": Array.from({ length: 80 }, (_v, i) => (i % 2 ? "dup b" : "dup a")).join("\n") + "\n" },
  edit: (r) => put(r, "f.txt", Array.from({ length: 80 }, (_v, i) => (i === 40 ? "changed" : i % 2 ? "dup b" : "dup a")).join("\n") + "\n"),
});

test("AC-D2-CTX-1 R158 gapsOf with no total (before the context read) gives the gaps the hunk numbers give: before the first hunk and between two, none after the last", () => {
  const repo = makeRepo({ files: { "f.txt": doc(200) }, commit: true });
  put(repo, "f.txt", doc(200, { 30: "changed 30", 100: "changed 100", 150: "changed 150" }));
  const s = readBoth(repo, "f.txt");
  const whole = ctx.gapsOf(s.hunks, s.newLines.length);
  assert.ok(whole.some((g) => g.at === s.hunks.length), "control: with the total there is a gap after the last");
  for (const total of [null, undefined, NaN]) assert.deepEqual(ctx.gapsOf(s.hunks, total), whole.filter((g) => g.at < s.hunks.length), `total ${total}`);
});

test("AC-D2-CTX-1 gapsOf of a diff with no hunk, and of junk, never throws and gives no gap", () => {
  assert.deepEqual(ctx.gapsOf([], 100), []);
  assert.deepEqual(ctx.gapsOf([], 0), []);
  for (const junk of [null, undefined, "x", 3, {}]) assert.doesNotThrow(() => ctx.gapsOf(junk, 10));
  assert.deepEqual(ctx.gapsOf(null, 10), []);
});

test("AC-D2-CTX-1 the gap after a hunk that git's text cut (2,000 lines) is not offered: its size is unknown", () => {
  const repo = makeRepo({ files: { "f.txt": doc(3000) }, commit: true });
  const over = {};
  for (let i = 10; i <= 2900; i++) over[i] = `changed ${i}`;
  put(repo, "f.txt", doc(3000, over));
  const s = readBoth(repo, "f.txt");
  assert.equal(s.hunks.length, 1, "control: one long hunk");
  const cut = capLines(s.hunks, 2000).hunks;
  assert.ok(cut[0].lines.length < s.hunks[0].lines.length, "control: the hunk is cut");
  const gaps = ctx.gapsOf(cut, s.newLines.length);
  assert.deepEqual(gaps.filter((g) => g.at === cut.length), [], "no gap after a hunk with lines missing");
  assert.equal(ctx.matchesHunks(s.full, cut), false, "a cut that the caller did not say is not a match");
  assert.deepEqual(gaps.map((g) => [g.at, g.count]), [[0, 6]], "the gap before it is still true");
  assert.equal(ctx.matchesHunks(s.full, cut, { more: 1 }), true, "a cut hunk is still a piece of the full read when `more` says it was cut");
});

test("AC-D2-CTX-1 hunks cut after a whole one (the cap fell on a title): the later hunks are gone and the gap after the last is not offered", () => {
  const repo = makeRepo({ files: { "f.txt": doc(300) }, commit: true });
  const over = {};
  for (const n of [10, 60, 110, 160]) over[n] = `changed ${n}`;
  put(repo, "f.txt", doc(300, over));
  const s = readBoth(repo, "f.txt");
  assert.equal(s.hunks.length, 4);
  // Keep the first two hunks whole: what capLines does with a cap of their size.
  const keep = s.hunks[0].lines.length + s.hunks[1].lines.length;
  const cut = capLines(s.hunks, keep).hunks;
  assert.equal(cut.length, 2);
  const gaps = ctx.gapsOf(cut, s.newLines.length, { more: 1 });
  assert.deepEqual(gaps.filter((g) => g.at === 2), [], "when `more` says hunks were left out, nothing after the last shown");
  assert.deepEqual(gaps.map((g) => g.at), [0, 1], "the gaps before the shown hunks are still true");
  assert.equal(ctx.matchesHunks(s.full, cut, { more: 1 }), true, "the shown hunks are the first ones of the read");
  assert.equal(ctx.matchesHunks(s.full, cut), false, "without `more`, hunks missing from the screen are no match");
  assert.equal(ctx.matchesHunks(s.full, [s.hunks[1], s.hunks[2]], { more: 1 }), false, "the first hunks are not the ones of the read");
});

// ---- contextRows ----

test("AC-D2-CTX-1 contextRows: the first 40 lines next to the hunk above; the last ones next to the first hunk; a second press gives the next ones", () => {
  const repo = makeRepo({ files: { "f.txt": doc(300) }, commit: true });
  put(repo, "f.txt", doc(300, { 100: "changed 100", 200: "changed 200" }));
  const s = readBoth(repo, "f.txt");
  const [before, between, after] = ctx.gapsOf(s.hunks, 300);
  assert.deepEqual([before.at, between.at, after.at], [0, 1, 2]);
  const lastBefore = ctx.contextRows(s.full, before, 40);
  assert.equal(lastBefore[0].new, before.count - 40 + 1, "before the first hunk: the 40 lines next to it");
  assert.equal(lastBefore.at(-1).new, before.count);
  const next = ctx.contextRows(s.full, before, ctx.nextShown(before, 40));
  assert.equal(next.length, 80);
  assert.equal(next.at(-1).new, before.count, "still next to the hunk");
  assert.equal(next[0].new, before.count - 80 + 1);
  const firstBetween = ctx.contextRows(s.full, between, 40);
  assert.equal(firstBetween[0].new, between.new, "between: next to the hunk above");
  assert.equal(firstBetween.length, 40);
  assert.equal(ctx.contextRows(s.full, after, 40)[0].new, after.new);
});

test("AC-D2-CTX-1 contextRows keep the CR of CRLF lines (cr: true) and give both numbers", () => {
  const repo = makeRepo({ files: { "f.txt": doc(80, {}, { eol: "\r\n" }) }, commit: true });
  put(repo, "f.txt", doc(80, { 40: "changed 40" }, { eol: "\r\n" }));
  const s = readBoth(repo, "f.txt");
  const [gap] = ctx.gapsOf(s.hunks, 80);
  const rows = ctx.contextRows(s.full, gap, 5);
  assert.equal(rows.length, 5);
  for (const r of rows) {
    assert.equal(r.cr, true, "a line that ended in CR says so, as the lines of a hunk do");
    assert.ok(!r.text.endsWith("\r"), "the text has no CR");
    assert.equal(typeof r.old, "number");
    assert.equal(typeof r.new, "number");
  }
  const lf = makeRepo({ files: { "f.txt": doc(80) }, commit: true });
  put(lf, "f.txt", doc(80, { 40: "changed 40" }));
  const t = readBoth(lf, "f.txt");
  assert.ok(ctx.contextRows(t.full, ctx.gapsOf(t.hunks, 80)[0], 3).every((r) => !r.cr), "an LF line has no cr");
});

test("AC-D2-CTX-1 contextRows of a gap never shows a changed line or a line of a hunk", () => {
  const repo = makeRepo({ files: { "f.txt": doc(200) }, commit: true });
  put(repo, "f.txt", doc(200, { 20: "changed 20", 80: "changed 80", 150: "changed 150" }));
  const s = readBoth(repo, "f.txt");
  const gaps = ctx.gapsOf(s.hunks, 200);
  const inHunks = new Set(s.hunks.flatMap((h) => h.lines.filter((l) => l.new !== null).map((l) => l.new)));
  for (const gap of gaps) for (const r of ctx.contextRows(s.full, gap, 1000)) {
    assert.ok(!inHunks.has(r.new), `line ${r.new} is already in a hunk`);
    assert.ok(!/changed/.test(r.text), r.text);
  }
});

test("AC-D2-CTX-1 nextShown: 40 more each time, never past the gap", () => {
  const gap = (count) => ({ at: 1, count, old: 1, new: 1 });
  assert.equal(ctx.CONTEXT_STEP, 40);
  assert.equal(ctx.nextShown(gap(34), 0), 34);
  assert.equal(ctx.nextShown(gap(100), 0), 40);
  assert.equal(ctx.nextShown(gap(100), 40), 80);
  assert.equal(ctx.nextShown(gap(100), 80), 100);
  assert.equal(ctx.nextShown(gap(100), 100), 100);
  assert.equal(ctx.nextShown(gap(40), 0), 40);
  assert.equal(ctx.nextShown(gap(41), 0), 40);
  assert.equal(ctx.nextShown(gap(41), 40), 41);
  assert.equal(ctx.nextShown(gap(1), 0), 1);
});

// ---- matchesHunks (CTX-3, CTX-4) ----

test("AC-D2-CTX-4 matchesHunks: the same text is a match; a file edited since is not", () => {
  const repo = makeRepo({ files: { "f.txt": doc(100) }, commit: true });
  put(repo, "f.txt", doc(100, THREE));
  const screen = parseExact(diffOf(repo, "f.txt"));
  const same = parseExact(diffOf(repo, "f.txt", { u: FULL_U }));
  assert.equal(ctx.matchesHunks(same, screen), true);
  const edits = {
    "a line added above the first hunk": doc(100, { 1: ["added on top", "line 01"], ...THREE }),
    "a line removed above the last hunk": doc(100, { 10: null, ...THREE }),
    "a context line of a hunk edited": doc(100, { ...THREE, 4: "context edited" }),
    "a changed line edited again": doc(100, { ...THREE, 50: "changed 50 again" }),
    "the first hunk's change undone": doc(100, { 50: "changed 50", 97: "changed 97" }),
    "a hunk added": doc(100, { ...THREE, 75: "one more" }),
    "a hunk less": doc(100, { 3: "changed 03", 97: "changed 97" }),
    "the end of the file cut": doc(60, { 3: "changed 03", 50: "changed 50" }),
  };
  for (const [name, text] of Object.entries(edits)) {
    put(repo, "f.txt", text);
    const now = parseExact(diffOf(repo, "f.txt", { u: FULL_U }));
    assert.equal(ctx.matchesHunks(now, screen), false, `${name}: not a match`);
  }
});

test("AC-D2-CTX-4 matchesHunks counts the numbers: the same lines at other numbers do not match", () => {
  const repo = makeRepo({ files: { "f.txt": doc(100) }, commit: true });
  put(repo, "f.txt", doc(100, { 50: "changed 50" }));
  const screen = parseExact(diffOf(repo, "f.txt"));
  // The same edit with 5 more lines on top: every line of the hunk is the same text, only the numbers moved.
  put(repo, "f.txt", doc(100, { 1: ["a", "b", "c", "d", "e", "line 01"], 50: "changed 50" }));
  const shifted = parseExact(diffOf(repo, "f.txt", { u: FULL_U }));
  assert.equal(ctx.matchesHunks(shifted, screen), false);
});

test("AC-D2-CTX-4 matchesHunks counts the CR of a line, a text and a kind", () => {
  const repo = makeRepo({ files: { "f.txt": doc(30, {}, { eol: "\r\n" }) }, commit: true });
  put(repo, "f.txt", doc(30, { 15: "changed 15" }, { eol: "\r\n" }));
  const screen = parseExact(diffOf(repo, "f.txt"));
  const full = parseExact(diffOf(repo, "f.txt", { u: FULL_U }));
  assert.equal(ctx.matchesHunks(full, screen), true, "control");
  assert.ok(screen[0].lines.every((l) => l.cr === true), "control: the lines of the screen carry the CR");
  const noCr = structuredClone(full);
  delete noCr[0].lines.find((l) => l.new === 13).cr;
  assert.equal(ctx.matchesHunks(noCr, screen), false, "a context line of the read without the CR it has on screen");
  const text = structuredClone(full);
  text[0].lines.find((l) => l.new === 13).text = "line 13 ";
  assert.equal(ctx.matchesHunks(text, screen), false, "another text, same numbers");
  const kind = structuredClone(full);
  kind[0].lines.find((l) => l.new === 13).kind = "add";
  assert.equal(ctx.matchesHunks(kind, screen), false, "another kind, same numbers and text");
  const old = structuredClone(full);
  old[0].lines.find((l) => l.new === 13).old = 99;
  assert.equal(ctx.matchesHunks(old, screen), false, "another old number");
});

test("AC-D2-CTX-4 matchesHunks is false for a hunk missing in the read, a read with another file, and junk; it never throws", () => {
  const repo = makeRepo({ files: { "f.txt": doc(100), "g.txt": doc(100) }, commit: true });
  put(repo, "f.txt", doc(100, THREE));
  put(repo, "g.txt", doc(100, { 3: "other 03", 50: "other 50", 97: "other 97" }));
  const screen = parseExact(diffOf(repo, "f.txt"));
  const other = parseExact(diffOf(repo, "g.txt", { u: FULL_U }));
  assert.equal(ctx.matchesHunks(other, screen), false, "the read of another file");
  assert.equal(ctx.matchesHunks([], screen), false, "an empty read");
  for (const junk of [null, undefined, "x", 3, {}, [null]]) {
    assert.doesNotThrow(() => ctx.matchesHunks(junk, screen));
    assert.doesNotThrow(() => ctx.matchesHunks(parseExact(diffOf(repo, "f.txt", { u: FULL_U })), junk));
    assert.equal(ctx.matchesHunks(junk, screen), false);
  }
  // A screen with a line the read does not have, in the middle of a hunk.
  const full = parseExact(diffOf(repo, "f.txt", { u: FULL_U }));
  const broken = structuredClone(screen);
  broken[1].lines.splice(2, 1);
  assert.equal(ctx.matchesHunks(full, broken), false, "a line missing in the middle of a hunk");
  const reordered = [screen[1], screen[0], screen[2]];
  assert.equal(ctx.matchesHunks(full, reordered), false, "hunks in another order");
  const dropped = [screen[0], screen[2]];
  assert.equal(ctx.matchesHunks(full, dropped, { more: 1 }), false, "a hunk skipped in the middle");
  assert.equal(ctx.matchesHunks(full, [screen[0], screen[1]], { more: 1 }), true, "the first hunks of the read, the rest cut");
  assert.equal(ctx.matchesHunks(full, [screen[0], screen[1]]), false, "the same, with nothing said about a cut");
});

test("AC-D2-CTX-4 matchesHunks of the real full read of a file with no newline at the end and of a staged diff", () => {
  const repo = makeRepo({ files: { "f.txt": doc(40, {}, { eof: false }) }, commit: true });
  put(repo, "f.txt", doc(40, { 40: "changed 40" }, { eof: false }));
  assert.equal(ctx.matchesHunks(parseExact(diffOf(repo, "f.txt", { u: FULL_U })), parseExact(diffOf(repo, "f.txt"))), true);
  repo.git("add", "--", "f.txt");
  assert.equal(ctx.matchesHunks(parseExact(diffOf(repo, "f.txt", { u: FULL_U, staged: true })), parseExact(diffOf(repo, "f.txt", { staged: true }))), true);
});

// ---- wholeReason (CTX-2) ----

test("AC-D2-CTX-2 wholeReason: 20,000 lines is fine, 20,001 is too large; so is a file over 1 MiB", () => {
  assert.equal(ctx.wholeReason({ lines: 0, bytes: 0 }), null);
  assert.equal(ctx.wholeReason({ lines: 20000, bytes: 1000 }), null);
  assert.equal(ctx.wholeReason({ lines: 20001, bytes: 1000 }), "Too large to show whole");
  assert.equal(ctx.wholeReason({ lines: 10, bytes: 2000000 }), "Too large to show whole");
  assert.equal(ctx.wholeReason({ lines: 10, bytes: 1048577 }), "Too large to show whole");
  assert.equal(ctx.wholeReason({ lines: 10, bytes: 900000 }), null);
  assert.equal(ctx.wholeReason({ lines: 1, bytes: 1048576 - 1 }), null);
});
