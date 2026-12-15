// D2c, the Changes view driven through mods/sh-changes/main.js on real scratch repos with a cx that dies after each call (R26):
// AC-D2-CTX-1..4 (context between hunks, whole file), AC-D2-IMG-1/IMG-4 (pictures), AC-D2-MENU-1 (the row menu), AC-D2-WORDS-2.
// The harness and the contract (ids, row words, shapes of the pure files) are in tests/support/d2c-kit.js: read its header first.
// ASSUMPTIONS (the spec leaves them open):
//   - the diff in these tests is drawn unified (a module under 520 px): a row reads "<number><sign><code>"; a gap row "Show N unchanged lines"
//     (N = lines still hidden); a row "Hide ..." while some of its lines show. Split/wrap tests say so.
//   - WHEN the big read happens (at the load of the diff, or at the first press) is open: the tests wait for the gap rows to show and never
//     count reads before a press, except "no read in render" and "at most one big read for each diff read".
//   - a menu request is posted with `mod: "sh-changes"` and the ids of the header of d2c-kit.js; two copies of the module share one runtime.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  mount, second, put, doc, makeRepo, indexBlob, headBlob, sleep, base, noErrors, openFile, pressAt, click, key, byId, need, textOf, tips, rowsOf, titlesOf, gapsOfView,
  hideRows, contextLines, hunkNo, pressRow, pressTitle, pressGap, pressHide, pressAndWait, faults, spies, png, gif, blobId, imagesOf, allImagePaths, isBigRead, isDiffRead, realExec, applies,
  rightPress, post, popup, settle, pressKey, writes, scratchDir, everyFile, MENU_KEY,
} from "./support/d2c-kit.js";
import { cleanTemps } from "./support/repo-kit.js";
import { imageSizeText } from "../mods/sh-changes/changes-image-model.js";
import { DIFF_KEY } from "../mods/sh-changes/changes-diff-model.js";

after(cleanTemps);

const OPEN_KEY = "slate-herdr.open";
const ROW_H = 20;
const THREE = { 3: "changed 03", 50: "changed 50", 97: "changed 97" };
const FILES = { "a.txt": doc(100), "c.txt": doc(100), "other.txt": doc(4) };
const STD = { files: FILES, edit: (r) => { put(r, "a.txt", doc(100, THREE)); put(r, "c.txt", doc(100, { 50: "changed 50" })); put(r, "other.txt", doc(4, { 4: "changed 04" })); } };

const workText = (m, path) => readFileSync(join(m.repo.dir, path), "utf8");
// The oracle of a diff on screen: every numbered row says what the text says.
const consistent = (m, path, section = "not-staged", from = path) => {
  const [newText, oldText] = section === "staged"
    ? [indexBlob(m.repo, path)?.toString("utf8") ?? "", headBlob(m.repo, from)?.toString("utf8") ?? ""]
    : [workText(m, path), indexBlob(m.repo, path)?.toString("utf8") ?? ""];
  assert.deepEqual(faults(m, { newText, oldText }), [], `${path}: every row of the diff is a line of the file`);
};
const wait = async (m, fn, what) => assert.ok(await m.until(fn), what);
const gapTexts = (m) => gapsOfView(m).map((g) => g.hidden);
const bigReads = (m) => m.log.filter(([cmd, args]) => isBigRead(cmd, args));
const plainReads = (m) => m.log.filter(([cmd, args]) => isDiffRead(cmd, args) && !isBigRead(cmd, args));
const sees = (m, texts) => { const have = m.k.texts(m.draw()); return texts.every((t) => have.some((x) => String(x).includes(t))); };

// ============================== CTX-1: the gaps, Show and Hide ==============================

test("AC-D2-CTX-1 a row 'Show N unchanged lines' sits between two hunks, before the first and after the last; with nothing left out there is none", async () => {
  const m = await mount({ setup: STD });
  await openFile(m, "a.txt", "not-staged");
  await wait(m, () => gapTexts(m).length === 3, "two gaps between three hunks, and a row after the last");
  assert.deepEqual(gapTexts(m), [40, 40, null], "changes at 3, 50, 97 of 100: none before the first; after the last, a row with no number (R158)");
  const rows = rowsOf(m), at = (k) => rows.findIndex((r) => r.kind === k);
  const titles = rows.filter((r) => r.kind === "title");
  assert.equal(titles.length, 3);
  const gaps = rows.filter((r) => r.kind === "gap");
  assert.ok(titles[0].i < gaps[0].i && gaps[0].i < titles[1].i && titles[1].i < gaps[1].i && gaps[1].i < titles[2].i, "the rows sit between the titles");
  await openFile(m, "c.txt", "not-staged");
  await wait(m, () => gapTexts(m).length === 2, "one change in the middle: a gap on each side");
  assert.deepEqual(gapTexts(m), [46, null], "the number of the row after the last is not known before the read");
  assert.equal(gapsOfView(m)[1].text, "Show more lines");
  const [t] = titlesOf(m), [first, last] = gapsOfView(m);
  assert.ok(first.i < t.i && t.i < last.i, "before the first hunk and after the last");
  assert.ok(at("gap") >= 0);
  await openFile(m, "other.txt", "not-staged");
  assert.equal(gapsOfView(m).length, 0, "a change at the last of 4 lines: the hunk reaches both ends");
  noErrors();
});

test("AC-D2-CTX-1 a press shows up to 40 lines next to the hunk above, a second press the next ones, and Hide takes them away", async () => {
  const m = await mount({ setup: STD });
  await openFile(m, "c.txt", "not-staged");
  await wait(m, () => gapTexts(m).length > 0, "gaps");
  const [t0] = titlesOf(m);
  assert.equal(contextLines(m).length, 3 + 3, "control: only the 3+3 lines git showed");
  // The gap before the first hunk: the 40 lines next to it (7..46), then the rest (1..6).
  await pressGap(m, 0);
  const shown = () => rowsOf(m).filter((r) => r.kind === "line" && r.sign === "");
  assert.equal(shown().length, 6 + 40);
  const before = rowsOf(m).filter((r) => r.kind === "line" && r.i < titlesOf(m)[0].i).map((r) => r.n);
  assert.deepEqual(before, Array.from({ length: 40 }, (_v, i) => 7 + i), "the 40 lines next to the first hunk, in order, above its title");
  assert.deepEqual(gapTexts(m), [6, 47], "6 lines are still hidden before it");
  assert.equal(hideRows(m).length, 1, "a Hide row while some lines show");
  await pressGap(m, 0);
  assert.deepEqual(rowsOf(m).filter((r) => r.kind === "line" && r.i < titlesOf(m)[0].i).map((r) => r.n), Array.from({ length: 46 }, (_v, i) => 1 + i));
  assert.deepEqual(gapTexts(m), [47], "no row for a gap with nothing hidden");
  // After the last hunk: the first 40 lines next to it.
  const lastBefore = rowsOf(m).filter((r) => r.kind === "line").at(-1).n;
  await pressGap(m, 0);
  const after = rowsOf(m).filter((r) => r.kind === "line" && r.i > titlesOf(m)[0].i && r.sign === "").map((r) => r.n);
  assert.deepEqual(after.slice(6), Array.from({ length: 40 }, (_v, i) => 54 + i), "the 40 lines that follow the hunk above");
  assert.deepEqual(gapTexts(m), [7]);
  assert.ok(lastBefore < 54);
  consistent(m, "c.txt");
  // Hide: everything back, the gap row says its whole size again.
  assert.equal(hideRows(m).length, 2, "one Hide for each gap that shows lines");
  while (hideRows(m).length) await pressHide(m, 0);
  assert.deepEqual(gapTexts(m), [46, 47]);
  assert.equal(contextLines(m).length, 6);
  assert.equal(t0.kind, "title");
  noErrors();
});

test("AC-D2-CTX-1 between two hunks the press shows the first lines next to the hunk above; gaps of 1, 40 and 41", async () => {
  const files = { "g1.txt": doc(120), "g40.txt": doc(120), "g41.txt": doc(120) };
  const m = await mount({ setup: { files, edit: (r) => {
    put(r, "g1.txt", doc(120, { 20: "changed 20", 28: "changed 28" }));
    put(r, "g40.txt", doc(120, { 20: "changed 20", 67: "changed 67" }));
    put(r, "g41.txt", doc(120, { 20: "changed 20", 68: "changed 68" }));
  } } });
  const between = (m) => gapsOfView(m).find((g) => g.i > titlesOf(m)[0].i && g.i < titlesOf(m)[1].i);
  await openFile(m, "g1.txt", "not-staged");
  await wait(m, () => between(m), "a gap between");
  assert.equal(between(m).hidden, 1, "one line");
  assert.match(between(m).text, /^Show 1 unchanged lines?$/);
  await pressAndWait(m, between(m));
  assert.equal(between(m), undefined, "the one line shows: no row left");
  assert.deepEqual(contextLines(m).map((r) => r.n).filter((n) => n > 23 && n < 25), [24]);
  consistent(m, "g1.txt");
  await openFile(m, "g40.txt", "not-staged");
  await wait(m, () => between(m), "a gap of 40");
  assert.equal(between(m).hidden, 40);
  await pressAndWait(m, between(m));
  assert.equal(between(m), undefined, "40 lines: one press shows them all");
  assert.equal(contextLines(m).filter((r) => r.n >= 24 && r.n <= 63).length, 40);
  consistent(m, "g40.txt");
  await openFile(m, "g41.txt", "not-staged");
  await wait(m, () => between(m), "a gap of 41");
  assert.equal(between(m).hidden, 41);
  await pressAndWait(m, between(m));
  assert.equal(between(m).hidden, 1, "41 lines: 40 show, 1 is left");
  assert.deepEqual(contextLines(m).filter((r) => r.n >= 24 && r.n <= 64).map((r) => r.n), Array.from({ length: 40 }, (_v, i) => 24 + i), "the 40 next to the hunk above (24..63)");
  await pressAndWait(m, between(m));
  assert.equal(between(m), undefined);
  assert.equal(contextLines(m).filter((r) => r.n >= 24 && r.n <= 64).length, 41);
  consistent(m, "g41.txt");
  noErrors();
});

test("AC-D2-CTX-1 the lines shown are true for the odd files: no newline at the end, CRLF, tabs, a new file, a deleted file, a rename", async () => {
  const m = await mount({
    setup: {
      files: { "nonl.txt": doc(100, {}, { eof: false }), "crlf.txt": doc(100, {}, { eol: "\r\n" }), "tabs.txt": doc(100, { 20: "\tindented\tline" }), "gone.txt": doc(50), "old.txt": doc(100) },
      edit: (r) => {
        put(r, "nonl.txt", doc(100, { 10: "changed 10", 100: "changed 100" }, { eof: false }));
        put(r, "crlf.txt", doc(100, { 10: "changed 10", 80: "changed 80" }, { eol: "\r\n" }));
        put(r, "tabs.txt", doc(100, { 20: "\tindented\tline", 50: "\tchanged\ttab", 90: "x\t" }));
        r.rm("gone.txt");
        put(r, "fresh.txt", doc(40));
        r.git("mv", "old.txt", "new.txt");
        put(r, "new.txt", doc(100, { 50: "changed 50" }));
        r.git("add", "--", "new.txt");
      },
    },
    first: "nonl.txt",
  });
  for (const path of ["nonl.txt", "crlf.txt", "tabs.txt"]) {
    await openFile(m, path, "not-staged");
    await wait(m, () => gapsOfView(m).length > 0, `${path}: gaps`);
    while (gapsOfView(m).length) await pressGap(m, 0);
    consistent(m, path);
    assert.ok(contextLines(m).length > 20, `${path}: context shows`);
  }
  for (const path of ["fresh.txt", "gone.txt"]) {
    await openFile(m, path, "not-staged");
    await sleep(150);
    assert.equal(gapsOfView(m).length, 0, `${path}: one hunk, no gap`);
    assert.equal(titlesOf(m).length, 1);
  }
  await openFile(m, "new.txt", "staged");
  await wait(m, () => gapsOfView(m).length > 0, "a renamed file with an edit has gaps");
  while (gapsOfView(m).length) await pressGap(m, 0);
  consistent(m, "new.txt", "staged", "old.txt");
  noErrors();
});

test("AC-D2-CTX-1 a staged diff takes its context from the index, a not staged one from the work tree; the index and HEAD are not mixed up", async () => {
  const m = await mount({
    setup: {
      files: { "s.txt": doc(100) },
      edit: (r) => {
        put(r, "s.txt", doc(100, { 20: "staged 20", 80: "staged 80" }));
        r.git("add", "--", "s.txt");
        put(r, "s.txt", doc(100, { 20: "staged 20", 80: "staged 80", 50: "worktree 50" }));
      },
    },
  });
  await openFile(m, "s.txt", "staged");
  await wait(m, () => gapsOfView(m).length > 0, "staged gaps");
  while (gapsOfView(m).length) await pressGap(m, 0);
  assert.ok(!rowsOf(m).some((r) => /worktree 50/.test(r.text)), "a staged diff never shows the work tree edit");
  consistent(m, "s.txt", "staged");
  await openFile(m, "s.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length > 0, "not staged gaps");
  while (gapsOfView(m).length) await pressGap(m, 0);
  assert.ok(rowsOf(m).some((r) => r.sign === "" && r.n === 20 && r.code === "staged 20"), "the staged change is context of the not staged diff");
  consistent(m, "s.txt", "not-staged");
  noErrors();
});

test("AC-D2-CTX-1 shown lines wrap like any line (Wrap on) and stay one row (Wrap off); in split they sit in both columns", async () => {
  const long = `long ${"abcdefghij ".repeat(25)}end`;
  const setup = { files: { "w.txt": doc(100, { 40: long }) }, edit: (r) => put(r, "w.txt", doc(100, { 40: long, 70: "changed 70" })) };
  const m = await mount({ setup });
  await openFile(m, "w.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length > 0, "gaps");
  while (gapsOfView(m).length) await pressGap(m, 0);
  const rows = rowsOf(m), at = rows.findIndex((r) => r.kind === "line" && r.n === 40);
  assert.ok(at >= 0, "the long line shows");
  let joined = rows[at].code, i = at + 1;
  while (rows[i]?.kind === "other") { joined += rows[i].text; i += 1; }
  assert.ok(i - at > 1, "a line of 280 characters in 340 px is cut into several rows");
  assert.equal(joined, long, "the pieces are the whole line, in order");
  assert.ok(rows.slice(at + 1, i).every((r) => !/^\d/.test(r.text) || r.text === joined), "the next rows have no number");
  m.k.state.shared[DIFF_KEY] = { v: 1, mode: "unified", wrap: false, files: true };
  m.draw();
  const flat = rowsOf(m), j = flat.findIndex((r) => r.kind === "line" && r.n === 40);
  assert.equal(flat[j + 1].kind, "line", "Wrap off: one row for the line, the next row is the next line");
  m.k.state.shared[DIFF_KEY] = { v: 1, mode: "split", wrap: true, files: true };
  m.size(800);
  const split = rowsOf(m);
  const pair = split.find((r) => m.k.texts(r.kid).filter((x) => x === "line 41").length === 2);
  assert.ok(pair, "in split a context line is on both sides");
  noErrors();
});

test("AC-D2-CTX-1 numbers after a gap: the lines of a hunk below open context keep their own numbers", async () => {
  const m = await mount({ setup: STD });
  await openFile(m, "a.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length > 0, "gaps");
  const before = titlesOf(m).map((t) => t.line);
  await pressGap(m, 0);
  await pressGap(m, 0);
  assert.deepEqual(titlesOf(m).map((t) => t.line), before, "the titles name the same lines with the gaps open");
  consistent(m, "a.txt");
  const nums = rowsOf(m).filter((r) => r.kind === "line" && r.sign !== "−").map((r) => r.n);
  assert.deepEqual(nums, [...nums].sort((a, b) => a - b), "new line numbers only grow down the list");
  noErrors();
});

test("AC-D2-CTX-3 R159 (2) the key of a row is the row: titles, gaps and lines keep their key while context comes and goes; a press with an old key acts on that row or on nothing", async () => {
  const m = await mount({ setup: STD });
  await openFile(m, "a.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length === 3, "gaps");
  const keyByText = () => new Map(rowsOf(m).filter((r) => r.kind === "title" || r.kind === "line").map((r) => [`${r.kind}:${r.text}`, r.key]));
  const before = keyByText();
  const titleKeys = titlesOf(m).map((t) => t.key);
  const gapKey = gapsOfView(m)[1].key;
  assert.equal(new Set(rowsOf(m).map((r) => r.key)).size, rowsOf(m).length, "every key is its own");
  await pressGap(m, 0);
  const after = keyByText();
  for (const [text, key] of before) assert.equal(after.get(text), key, `${text} keeps its key when rows come in above it`);
  assert.deepEqual(titlesOf(m).map((t) => t.key), titleKeys, "the titles keep their keys");
  assert.equal(gapsOfView(m).find((g) => g.key === gapKey)?.text.startsWith("Show"), true, "the gap row keeps its key while its words change");
  // A press with a key taken before the change acts on that row.
  pressKey(m, titleKeys[2]);
  assert.equal(hunkNo(m), 3, "the old key of title 3 picks hunk 3, wherever it is drawn now");
  const hiddenBefore = gapsOfView(m).find((g) => g.key === gapKey);
  await pressAndWait(m, hiddenBefore);
  assert.ok(contextLines(m).length > 30, "the gap of the old key opened its own lines");
  // A key whose row is gone acts on nothing: a context line that Hide took away.
  const lineKey = contextLines(m).find((r) => r.n > 6 && r.n < 45)?.key;
  assert.ok(lineKey, "control: a context line of the gap shows");
  while (hideRows(m).length) await pressHide(m, 0);
  const stateText = rowsOf(m).map((r) => r.text).join("\n");
  const picked = hunkNo(m);
  pressKey(m, lineKey);
  await sleep(100);
  assert.equal(rowsOf(m).map((r) => r.text).join("\n"), stateText, "a key of a row that is gone changes nothing");
  assert.equal(hunkNo(m), picked);
  noErrors();
});

test("AC-D2-CTX-3 R159 (4) the context of a staged diff does not read the work tree, and the one of a not staged diff does not read HEAD", async () => {
  const m = await mount({ setup: { files: { "s.txt": doc(100), "n.txt": doc(100) }, edit: (r) => {
    put(r, "s.txt", doc(100, { 50: "staged 50" })); r.git("add", "--", "s.txt");
    put(r, "n.txt", doc(100, { 30: "index 30" })); r.git("add", "--", "n.txt"); put(r, "n.txt", doc(100, { 30: "index 30", 70: "work 70" }));
  } }, first: "n.txt" });
  rmSync(join(m.repo.dir, "s.txt"));
  await openFile(m, "s.txt", "staged");
  await wait(m, () => gapsOfView(m).length > 0, "the staged diff of a file that is gone from the work tree");
  while (gapsOfView(m).length) await pressGap(m, 0);
  consistent(m, "s.txt", "staged");
  assert.ok(m.log.filter(([cmd, args]) => isBigRead(cmd, args)).every(([, args]) => args.includes("--cached")), "the read is of the index against HEAD");
  await openFile(m, "n.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length > 0, "the not staged diff");
  const reads = () => m.log.filter(([cmd, args]) => isBigRead(cmd, args) && args.includes("n.txt"));
  await pressGap(m, 0);
  assert.ok(reads().length >= 1 && reads().every(([, args]) => !args.includes("--cached") && !args.includes("HEAD")), "work tree against the index, no HEAD");
  noErrors();
});

// ============================== CTX-2: whole file ==============================

test("AC-D2-CTX-2 Whole file (key f): every line of the file in order, once; the diff stays at the line that was on top; off again closes the gaps", async () => {
  const m = await mount({ setup: STD });
  await openFile(m, "a.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length > 0, "gaps");
  assert.ok(need(m, "diff-whole"), "the toggle is drawn");
  assert.match(textOf(m, need(m, "diff-whole")), /Whole file/);
  assert.match(tips(m, "diff-whole"), /\(f\)/, "the tooltip names the key");
  const closedContext = contextLines(m).length;
  const third = titlesOf(m)[2];
  spies.diff.y = third.i * ROW_H;
  spies.diff.to = [];
  m.view.focusDiff.focus();
  key(m, "f");
  await wait(m, () => gapsOfView(m).length === 0, "every gap is open");
  const seq = rowsOf(m).filter((r) => r.kind === "line" && r.sign !== "−");
  assert.deepEqual(seq.map((r) => r.n), Array.from({ length: 100 }, (_v, i) => i + 1), "lines 1..100, each once, in order");
  const lines = workText(m, "a.txt").split("\n");
  assert.deepEqual(seq.map((r) => r.code), lines.slice(0, 100));
  assert.equal(titlesOf(m).length, 3);
  assert.equal(hideRows(m).length >= 0, true);
  const now = titlesOf(m)[2];
  assert.notEqual(now.i, third.i, "the title moved down: the gaps are open");
  assert.equal(spies.diff.to.at(-1), now.i, "the diff scrolls to the line that was on top");
  key(m, "f");
  await wait(m, () => gapsOfView(m).length === 2 && contextLines(m).length === closedContext, "the gaps close");
  noErrors();
});

test("AC-D2-CTX-2 the key f is text when the focus is not on the lists or the diff; the toggle and the gaps store nothing", async () => {
  const m = await mount({ setup: STD });
  await openFile(m, "a.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length > 0, "gaps");
  const stored = JSON.stringify(m.k.state.shared);
  m.view.focusDiff.blur();
  m.view.focus.blur();
  key(m, "f");
  await sleep(200);
  m.draw();
  assert.equal(gapsOfView(m).length, 3, "a key f typed elsewhere opens nothing");
  assert.equal(m.view.body.open?.whole ?? false, false);
  m.view.focus.focus();
  key(m, "f");
  await wait(m, () => gapsOfView(m).length === 0, "with the focus on the lists it does");
  key(m, "f");
  await wait(m, () => gapsOfView(m).length === 2, "and back");
  await pressGap(m, 0);
  await pressHide(m, 0);
  assert.equal(JSON.stringify(m.k.state.shared), stored, "nothing was written to the stored records: the state of the context is not kept");
  noErrors();
});

test("AC-D2-CTX-2 the toggle belongs to the file that is selected: another file, and coming back, have it off; open gaps close too", async () => {
  const m = await mount({ setup: STD });
  await openFile(m, "a.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length > 0, "gaps");
  const closedContext = contextLines(m).length;
  click(m, "diff-whole");
  await wait(m, () => gapsOfView(m).length === 0, "whole");
  await openFile(m, "c.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length === 2, "the other file shows its gaps closed");
  assert.equal(contextLines(m).length, 6);
  await openFile(m, "a.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length === 3, "a.txt is back with its gaps closed");
  assert.equal(titlesOf(m).length, 3);
  await pressGap(m, 0);
  await openFile(m, "c.txt", "not-staged");
  await openFile(m, "a.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length === 3, "one opened gap does not come back either");
  assert.equal(contextLines(m).length, closedContext, "nothing opened");
  noErrors();
});

test("AC-D2-CTX-2 a file over 20,000 lines or over 1 MB says 'Too large to show whole' and offers no gap; 20,000 lines is fine", async () => {
  const wide = (n) => Array.from({ length: n }, (_v, i) => `line ${String(i).padStart(5, "0")} ${"x".repeat(70)}`).join("\n") + "\n";
  const m = await mount({
    setup: {
      files: { "ok.txt": doc(20000), "huge.txt": doc(20001), "fat.txt": wide(15000) },
      edit: (r) => {
        put(r, "ok.txt", doc(20000, { 10: "changed 10", 19990: "changed 19990" }));
        put(r, "huge.txt", doc(20001, { 10: "changed 10", 19990: "changed 19990" }));
        put(r, "fat.txt", wide(15000).replace("line 00010", "changed 00010"));
      },
    },
    first: "ok.txt",
  });
  for (const path of ["huge.txt", "fat.txt"]) {
    await openFile(m, path, "not-staged");
    click(m, "diff-whole");
    await wait(m, () => /Too large to show whole/.test(tips(m, "diff-whole")), `${path}: the tooltip says why`);
    assert.equal(gapsOfView(m).length, 0, `${path}: no gap is offered`);
    key(m, "f");
    await sleep(100);
    assert.equal(gapsOfView(m).length, 0);
    assert.ok(contextLines(m).length <= 12, `${path}: nothing opened`);
  }
  await openFile(m, "ok.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length > 0, "20,000 lines offer gaps");
  assert.ok(!/Too large/.test(tips(m, "diff-whole")));
  click(m, "diff-whole");
  await wait(m, () => gapsOfView(m).length === 0, "20,000 lines show whole", );
  assert.equal(rowsOf(m).filter((r) => r.kind === "line" && r.sign !== "−").length, 20000);
  noErrors();
});

// ============================== CTX-3: hunks stay hunks ==============================

test("AC-D2-CTX-3 a click on a title picks hunk 1..3 whatever is open; a click on a context or gap row picks nothing; titles say the same with the gaps open", async () => {
  const m = await mount({ setup: STD });
  await openFile(m, "a.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length > 0, "gaps");
  const closed = titlesOf(m).map((t) => t.line);
  await pressGap(m, 0);
  await pressGap(m, 0);
  pressTitle(m, 2);
  assert.equal(hunkNo(m), 3, "the third TITLE is hunk 3, not the third row of a kind");
  assert.deepEqual(titlesOf(m).map((t) => t.line), closed);
  pressTitle(m, 0);
  assert.equal(hunkNo(m), 1);
  pressRow(m, contextLines(m)[10]);
  assert.equal(hunkNo(m), 1, "a context row picks nothing and leaves the pick");
  await pressAndWait(m, gapsOfView(m)[0] ?? hideRows(m)[0]);
  assert.equal(hunkNo(m), 1, "a gap row picks nothing; opening it does not move the pick");
  assert.equal(titlesOf(m).filter((t) => t.picked).length, 1);
  m.view.focusDiff.focus();
  key(m, "]");
  assert.equal(hunkNo(m), 2);
  assert.equal(spies.diff.to.at(-1), titlesOf(m)[1].i, "it scrolls to the title where it is drawn now (the gaps are open)");
  key(m, "n");
  assert.equal(hunkNo(m), 3);
  key(m, "]");
  assert.equal(hunkNo(m), 3, "it stays at the last hunk");
  key(m, "p");
  assert.equal(hunkNo(m), 2);
  key(m, "[");
  assert.equal(hunkNo(m), 1);
  key(m, "[");
  assert.equal(hunkNo(m), 1);
  assert.equal(spies.diff.to.at(-1), titlesOf(m)[0].i);
  key(m, "escape");
  assert.equal(hunkNo(m), null);
  noErrors();
});

test("AC-D2-CTX-3 the pick stays on its hunk when a gap is opened or closed, and with the whole file; the pill says Stage hunk", async () => {
  const m = await mount({ setup: STD });
  await openFile(m, "a.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length > 0, "gaps");
  pressTitle(m, 1);
  assert.equal(hunkNo(m), 2);
  await pressGap(m, 0);
  assert.equal(hunkNo(m), 2, "a gap above the picked hunk opened");
  assert.equal(titlesOf(m).find((t) => t.picked).line, 47);
  click(m, "diff-whole");
  await wait(m, () => gapsOfView(m).length === 0, "whole");
  assert.equal(hunkNo(m), 2, "the whole file opened");
  assert.equal(textOf(m, need(m, "diff-hunk-pill")), "Stage hunk");
  click(m, "diff-whole");
  await wait(m, () => gapsOfView(m).length === 2, "closed");
  assert.equal(hunkNo(m), 2);
  noErrors();
});

test("AC-D2-CTX-3 Stage hunk with the whole file open writes the same index as a plain git apply of that hunk", async () => {
  const m = await mount({ setup: STD });
  await openFile(m, "a.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length > 0, "gaps");
  click(m, "diff-whole");
  await wait(m, () => gapsOfView(m).length === 0, "whole");
  pressTitle(m, 1);
  click(m, "diff-hunk-pill");
  await wait(m, () => indexBlob(m.repo, "a.txt")?.toString("utf8") === doc(100, { 50: "changed 50" }), "the index holds the second hunk only");
  assert.equal(applies(m).length, 1);
  assert.equal(workText(m, "a.txt"), doc(100, THREE), "the work tree is the same");
  noErrors();
});

// ============================== CTX-4: reads, stale, late ==============================

test("AC-D2-CTX-4 R158 nothing is read in render, and no context is read before a press: a diff read costs no more git calls than before", async () => {
  const m = await mount({ setup: STD });
  await openFile(m, "a.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length === 3, "gaps");
  await settle(m);
  const closed = m.log.length;
  for (let i = 0; i < 20; i++) m.draw();
  assert.equal(m.log.length, closed, "no command from render");
  const before = plainReads(m).length;
  for (let i = 0; i < 3; i++) { await m.view.refresh(m.cx); await settle(m); }
  assert.equal(bigReads(m).length, 0, "three polls with gaps closed: no context read");
  assert.equal(plainReads(m).length - before, 3, "each poll reads the diff once, as before D2c");
  noErrors();
});

test("AC-D2-CTX-4 R158 the first press (or Whole file) makes the one big read; no later press reads again, Hide and Whole file included", async () => {
  const m = await mount({ setup: STD });
  await openFile(m, "a.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length === 3, "gaps");
  assert.equal(bigReads(m).length, 0);
  await pressGap(m, 0);
  assert.equal(bigReads(m).length, 1, "the first press: one read");
  for (const [, args] of bigReads(m)) {
    assert.ok(args.includes("--no-optional-locks"), "a read, never a refresh of the index");
    assert.ok(args.includes("diff.autoRefreshIndex=false"));
    assert.ok(!args.includes("--cached"), "not staged: no --cached");
    assert.equal(args.at(-1), "a.txt");
    assert.equal(args.at(-2), "--");
  }
  await pressGap(m, 0);
  await pressHide(m, 0);
  click(m, "diff-whole");
  await wait(m, () => gapsOfView(m).length === 0, "whole");
  click(m, "diff-whole");
  await wait(m, () => gapsOfView(m).length === 2, "closed again");
  key(m, "f");
  await wait(m, () => gapsOfView(m).length === 0, "whole again");
  assert.equal(bigReads(m).length, 1, "a second press, Hide and the Whole file toggle read nothing more");
  noErrors();
});

test("AC-D2-CTX-4 R158 Whole file as the first action makes the one read too", async () => {
  const m = await mount({ setup: STD });
  await openFile(m, "c.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length === 2, "gaps");
  assert.equal(bigReads(m).length, 0);
  click(m, "diff-whole");
  await wait(m, () => gapsOfView(m).length === 0, "whole");
  assert.equal(bigReads(m).length, 1);
  noErrors();
});

test("AC-D2-CTX-1 R158 the row after the last hunk says 'Show more lines' with no number until the read; then it has its number, or goes when the hunk reached the end", async () => {
  const m = await mount({ setup: { files: { "e.txt": doc(100), "f.txt": doc(100), "g.txt": doc(100) }, edit: (r) => {
    put(r, "e.txt", doc(100, { 50: "changed 50" }));
    put(r, "f.txt", doc(100, { 100: "changed 100" }));
    put(r, "g.txt", doc(100, { 97: "changed 97" }));
  } }, first: "e.txt" });
  await openFile(m, "e.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length === 2, "gaps");
  assert.equal(gapsOfView(m)[1].text, "Show more lines");
  assert.doesNotMatch(gapsOfView(m)[1].text, /\d/);
  assert.equal(gapsOfView(m)[0].text, "Show 46 unchanged lines", "before the first hunk the hunk numbers give the number");
  await pressGap(m, 1);
  assert.deepEqual(gapTexts(m), [46, 7], "after the read the row has its number, and 40 lines show");
  await openFile(m, "f.txt", "not-staged");
  await sleep(150);
  assert.deepEqual(gapTexts(m), [96], "the hunk ends the file: no row after it");
  assert.ok(!sees(m, ["Show more lines"]));
  await openFile(m, "g.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length === 2, "g.txt: the last hunk ends with 3 lines of context, so the end of the file is not known");
  assert.equal(gapsOfView(m)[1].text, "Show more lines");
  await pressGap(m, 1);
  await wait(m, () => gapsOfView(m).every((g) => g.hidden !== null), "after the read nothing is left to show after the last hunk");
  assert.deepEqual(gapTexts(m), [93]);
  consistent(m, "g.txt");
  noErrors();
});

test("AC-D2-CTX-4 the file changed since the diff on screen: no context of the new text with the old hunks; the diff is read again", async () => {
  const m = await mount({ setup: STD });
  await openFile(m, "c.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length > 0, "gaps");
  const before = titlesOf(m)[0].line;
  // Two lines are added on top between the diff and the press: every number below moves.
  put(m.repo, "c.txt", doc(100, { 1: ["added one", "added two", "line 01"], 50: "changed 50" }));
  await pressGap(m, 0);
  await wait(m, () => titlesOf(m).some((t) => t.line !== before) || contextLines(m).length === 6, "the new diff shows");
  await settle(m);
  consistent(m, "c.txt");
  assert.ok(titlesOf(m).every((t) => t.line !== before) || contextLines(m).every((r) => rowsOf(m).some((x) => x.n === r.n)), "no old title with new text");
  assert.ok(rowsOf(m).some((r) => r.code === "added one") || titlesOf(m).length > 0);
  // And the next press works on the new diff.
  await wait(m, () => gapsOfView(m).length > 0, "gaps of the new diff");
  while (gapsOfView(m).length) await pressGap(m, 0);
  consistent(m, "c.txt");
  assert.ok(rowsOf(m).some((r) => r.code === "added two"), "the new first lines of the file are in the diff");
  noErrors();
});

test("AC-D2-CTX-4 the file changes between the patch read and the context read: the context of the newer text is not mixed with the old hunks", async () => {
  const m = await mount({ setup: STD });
  await openFile(m, "c.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length > 0, "gaps");
  // The plain read of the press answers with the old text; the file is edited right after; the big read then sees the new text.
  const seen = { plain: false, big: false };
  let finishPlain;
  const plainDone = new Promise((resolve) => { finishPlain = resolve; });
  m.hook = (cmd, args) => {
    if (!isDiffRead(cmd, args) || !args.includes("c.txt")) return undefined;
    if (isBigRead(cmd, args)) {
      if (seen.big) return undefined;
      seen.big = true;
      return plainDone.then(() => realExec(cmd, args));
    }
    if (seen.plain) return undefined;
    seen.plain = true;
    return realExec(cmd, args).then((answer) => {
      put(m.repo, "c.txt", doc(100, { 50: "changed 50", 55: "also changed 55" }));
      finishPlain();
      return answer;
    });
  };
  pressRow(m, gapsOfView(m)[1]);
  await wait(m, () => seen.plain && seen.big, "both reads of the press ran");
  await settle(m);
  await wait(m, () => rowsOf(m).some((r) => r.code === "also changed 55"), "the new diff is read and shown");
  consistent(m, "c.txt");
  assert.equal(titlesOf(m).length, 1, "the two changes are 4 lines apart: one hunk");
  noErrors();
});

test("AC-D2-CTX-4 a late answer of another file is dropped: select b while the big read of a runs", async () => {
  const m = await mount({ setup: STD });
  await openFile(m, "a.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length > 0, "gaps");
  let release;
  const held = new Promise((r) => { release = r; });
  m.hook = (cmd, args) => (isBigRead(cmd, args) && args.includes("a.txt") ? held.then(() => realExec(cmd, args)) : undefined);
  pressRow(m, gapsOfView(m)[0]);
  await sleep(50);
  put(m.repo, "a.txt", doc(100, { ...THREE, 10: "edited while the answer was held" }));
  await openFile(m, "other.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length === 0 && titlesOf(m).length === 1, "other.txt shows its own diff");
  const shown = rowsOf(m).map((r) => r.text);
  release();
  await sleep(300);
  await m.until(() => true);
  assert.deepEqual(rowsOf(m).map((r) => r.text), shown, "the late answer changed nothing");
  consistent(m, "other.txt");
  await openFile(m, "a.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length > 0, "a.txt is back, with the edit made while the answer was held");
  assert.equal(hideRows(m).length, 0, "its gaps are closed: the held answer opened nothing");
  consistent(m, "a.txt");
  noErrors();
});

test("AC-D2-CTX-4 a late answer of another section is dropped: the staged diff of the same path never gets the not staged context", async () => {
  const setup = {
    files: { "a.txt": doc(100) },
    edit: (r) => { put(r, "a.txt", doc(100, { 20: "staged 20" })); r.git("add", "--", "a.txt"); put(r, "a.txt", doc(100, { 20: "staged 20", 70: "worktree 70" })); },
  };
  const m = await mount({ setup });
  await openFile(m, "a.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length > 0, "gaps");
  let release;
  const held = new Promise((r) => { release = r; });
  m.hook = (cmd, args) => (isBigRead(cmd, args) && !args.includes("--cached") ? held.then(() => realExec(cmd, args)) : undefined);
  pressRow(m, gapsOfView(m)[0]);
  await sleep(50);
  put(m.repo, "a.txt", doc(100, { 20: "staged 20", 70: "worktree 70", 90: "edited while the answer was held" }));
  await openFile(m, "a.txt", "staged");
  await wait(m, () => gapsOfView(m).length > 0, "the staged diff shows its gaps");
  release();
  await sleep(300);
  await m.until(() => true);
  assert.ok(!rowsOf(m).some((r) => /worktree 70/.test(r.text)));
  consistent(m, "a.txt", "staged");
  while (gapsOfView(m).length) await pressGap(m, 0);
  consistent(m, "a.txt", "staged");
  noErrors();
});

test("AC-D2-CTX-4 a late answer of another repo is dropped", async () => {
  const m = await mount({ setup: STD });
  await openFile(m, "a.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length > 0, "gaps");
  let release;
  const held = new Promise((r) => { release = r; });
  m.hook = (cmd, args) => (isBigRead(cmd, args) && args.some((a) => String(a) === m.repo.dir) ? held.then(() => realExec(cmd, args)) : undefined);
  pressRow(m, gapsOfView(m)[0]);
  await sleep(50);
  put(m.repo, "a.txt", doc(100, { ...THREE, 10: "edited while the answer was held" }));
  const other = makeRepo({ files: { "a.txt": doc(100, { 1: "other repo" }) }, commit: true });
  put(other, "a.txt", doc(100, { 1: "other repo", 30: "other change 30", 80: "other change 80" }));
  m.k.world.spaces = [{ id: "s2", active: true, folder: other.dir }];
  m.k.focus.current = { space: "s2", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: other.dir };
  await wait(m, () => m.k.texts(m.draw()).includes("a.txt") && m.view.read?.root === other.dir, "the other repo shows");
  await openFile(m, "a.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length > 0, "its gaps");
  const shown = rowsOf(m).map((r) => r.text);
  release();
  await sleep(300);
  await m.until(() => true);
  assert.deepEqual(rowsOf(m).map((r) => r.text), shown);
  assert.ok(!rowsOf(m).some((r) => /changed 03|changed 97/.test(r.text)));
  noErrors();
});

test("AC-D2-CTX-4 a poll while gaps are open keeps them open, the rows and the scroll; a poll that finds another diff drops the context", async () => {
  const m = await mount({ setup: STD });
  await openFile(m, "a.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length > 0, "gaps");
  await pressGap(m, 0);
  await pressGap(m, 0);
  const rows = rowsOf(m).map((r) => r.text);
  const scrolls = spies.diff.to.length;
  const bigBefore = bigReads(m).length;
  for (let i = 0; i < 3; i++) { await m.view.refresh(m.cx); await settle(m); }
  assert.deepEqual(rowsOf(m).map((r) => r.text), rows, "the same rows after three polls");
  assert.equal(spies.diff.to.length, scrolls, "the diff did not scroll");
  assert.ok(bigReads(m).length - bigBefore <= 3, "a poll costs at most one more big read");
  put(m.repo, "a.txt", doc(100, { ...THREE, 50: "changed 50 again" }));
  await m.view.refresh(m.cx);
  await settle(m);
  await wait(m, () => rowsOf(m).some((r) => r.code === "changed 50 again"), "the new diff shows");
  consistent(m, "a.txt");
  await pressGap(m, 0);
  consistent(m, "a.txt");
  noErrors();
});

test("AC-D2-CTX-4 a diff cut at 2,000 lines: gaps before the shown hunks are true; none is offered after the last shown", async () => {
  const over = {};
  for (let i = 10; i <= 2900; i++) over[i] = `changed ${i}`;
  const m = await mount({ setup: { files: { "big.txt": doc(3000) }, edit: (r) => put(r, "big.txt", doc(3000, over)) }, first: "big.txt" });
  await openFile(m, "big.txt", "not-staged");
  await sleep(300);
  const titles = titlesOf(m);
  assert.equal(titles.length, 1);
  assert.ok(gapsOfView(m).every((g) => g.i < titles[0].i), "no gap after the last shown line");
  if (gapsOfView(m).length) { await pressGap(m, 0); consistent(m, "big.txt"); }
  noErrors();
});

test("AC-D2-CTX-4 a diff cut right after a whole hunk (2,000 lines): no gap after the last hunk shown, the gaps between the shown ones are true", async () => {
  const over = {};
  for (const from of [10, 527, 1044]) for (let i = from; i < from + 497; i++) over[i] = `changed ${i}`;
  const m = await mount({ setup: { files: { "cut.txt": doc(1700) }, edit: (r) => put(r, "cut.txt", doc(1700, over)) }, first: "cut.txt" });
  await openFile(m, "cut.txt", "not-staged");
  await wait(m, () => titlesOf(m).length === 2, "two hunks fit in 2,000 lines");
  await wait(m, () => gapsOfView(m).length > 0, "the gap between them");
  const last = titlesOf(m).at(-1).i;
  assert.ok(gapsOfView(m).every((g) => g.i < last), "none after the last hunk shown: more of the file changes after it");
  await pressGap(m, 0);
  consistent(m, "cut.txt");
  assert.ok(gapsOfView(m).every((g) => g.i < titlesOf(m).at(-1).i), "after the read too: none after the last hunk shown");
  noErrors();
});

// ============================== MENU-1 ==============================

const MENU_FILES = { "a.txt": doc(30), "sub dir/\"q\".txt": doc(30), "s.txt": doc(30), "mm.txt": doc(30) };
const MENU_SETUP = {
  files: MENU_FILES,
  edit: (r) => { put(r, "a.txt", doc(30, { 5: "changed 05" })); put(r, "sub dir/\"q\".txt", doc(30, { 5: "changed 05" })); put(r, "s.txt", doc(30, { 6: "staged 06" })); r.git("add", "--", "s.txt"); put(r, "n.txt", "new\n");
    put(r, "mm.txt", doc(30, { 4: "staged 04" })); r.git("add", "--", "mm.txt"); put(r, "mm.txt", doc(30, { 4: "staged 04", 20: "worktree 20" })); },
};

test("AC-D2-MENU-1 a right press on a not staged file opens the menu: Stage, Open in Files, History of this file, Copy path, Copy relative path, Discard changes…", async () => {
  const m = await mount({ setup: MENU_SETUP });
  const menu = rightPress(m, "change-not-staged:a.txt");
  assert.ok(menu, "a popup is opened");
  assert.equal(menu.mod, "sh-changes");
  assert.deepEqual(menu.items.map((i) => [i.id, i.label]), [
    ["stage", "Stage"], ["open-files", "Open in Files"], ["history", "History of this file"], ["copy-path", "Copy path"], ["copy-relative", "Copy relative path"], ["discard", "Discard changes…"],
  ]);
  assert.equal(menu.texts["copy-path"], `${m.repo.dir}/a.txt`);
  assert.equal(menu.texts["copy-relative"], "a.txt");
  assert.deepEqual(menu.items.map((i) => i.local === true), [false, false, false, true, true, false], "the copies are done by the popup, the rest are requests");
  assert.deepEqual(menu.items.map((i) => i.disabled), [null, null, null, null, null, null]);
  assert.equal(menu.target.path, "a.txt");
  assert.equal(menu.target.section, "not-staged");
  assert.equal(menu.target.root, m.repo.dir, "the target names the repo");
  assert.equal(typeof menu.target.copy, "string", "and the copy of the module that opened it");
  const staged = rightPress(m, "change-staged:s.txt");
  assert.deepEqual(staged.items.map((i) => i.label), ["Unstage", "Open in Files", "History of this file", "Copy path", "Copy relative path", "Discard changes…"]);
  assert.equal(staged.items[0].id, "unstage");
  assert.equal(staged.target.section, "staged");
  const quoted = rightPress(m, "change-not-staged:sub dir/\"q\".txt");
  assert.equal(quoted.texts["copy-path"], `${m.repo.dir}/sub dir/"q".txt`);
  assert.equal(quoted.texts["copy-relative"], "sub dir/\"q\".txt");
  assert.equal(rightPress(m, "change-not-staged:n.txt").items[0].label, "Stage", "an untracked file stages too");
  noErrors();
});

test("AC-D2-MENU-1 the popup draws the rows; a copy writes the clipboard; a request row posts one request of this module and closes the popup", async () => {
  const m = await mount({ setup: MENU_SETUP });
  const menu = rightPress(m, "change-not-staged:a.txt");
  const p = await popup(m, menu);
  assert.ok(menu.items.every((i) => p.row(i.id)), "every row is drawn");
  const c = p.press("copy-path");
  assert.deepEqual(c.clipboard, [`${m.repo.dir}/a.txt`]);
  assert.equal(m.k.state.shared[MENU_KEY], undefined, "a copy posts nothing");
  p.press("stage");
  const req = m.k.state.shared[MENU_KEY];
  assert.equal(req.mod, "sh-changes");
  assert.equal(req.op, "stage");
  assert.deepEqual(req.target, menu.target);
  assert.ok(m.k.state.closed.length >= 1, "the popup closes");
  noErrors();
});

test("AC-D2-MENU-1 Stage and Unstage of the menu run what the pill runs, once, on the row that was pressed", async () => {
  const m = await mount({ setup: MENU_SETUP });
  const menu = rightPress(m, "change-not-staged:a.txt");
  post(m, "stage", menu.target);
  await wait(m, () => indexBlob(m.repo, "a.txt")?.toString("utf8") === doc(30, { 5: "changed 05" }), "a.txt is staged");
  await settle(m);
  await wait(m, () => byId(m, "change-staged:a.txt"), "it is in Staged");
  for (let i = 0; i < 3; i++) { m.draw(); await sleep(40); }
  const adds = m.log.filter(([cmd, args]) => base(cmd) === "git" && args.includes("add"));
  assert.equal(adds.length, 1, "run once, however often the view draws");
  const sMenu = rightPress(m, "change-staged:s.txt");
  post(m, "unstage", sMenu.target);
  await wait(m, () => indexBlob(m.repo, "s.txt")?.toString("utf8") === doc(30), "s.txt is unstaged");
  assert.equal(workText(m, "s.txt"), doc(30, { 6: "staged 06" }), "the work tree is not touched");
  noErrors();
});

test("AC-D2-MENU-1 a file in both lists: the request acts on the section of the row that was pressed", async () => {
  const m = await mount({ setup: MENU_SETUP });
  const notStaged = rightPress(m, "change-not-staged:mm.txt");
  assert.equal(notStaged.items[0].id, "stage");
  const staged = rightPress(m, "change-staged:mm.txt");
  assert.equal(staged.items[0].id, "unstage");
  post(m, "unstage", notStaged.target);
  await sleep(150); m.draw();
  assert.equal(indexBlob(m.repo, "mm.txt").toString("utf8"), doc(30, { 4: "staged 04" }), "an Unstage of the not staged row does nothing");
  post(m, "stage", notStaged.target);
  await wait(m, () => indexBlob(m.repo, "mm.txt").toString("utf8") === doc(30, { 4: "staged 04", 20: "worktree 20" }), "Stage of the not staged row stages the work tree");
  await settle(m);
  post(m, "unstage", staged.target);
  await wait(m, () => indexBlob(m.repo, "mm.txt").toString("utf8") === doc(30), "Unstage of the staged row takes the whole file out");
  noErrors();
});

test("AC-D2-MENU-1 Discard changes… opens the same card as the button, and does nothing more until the yes", async () => {
  const m = await mount({ setup: MENU_SETUP });
  pressAt(m, "change-not-staged:a.txt");
  await wait(m, () => m.view.body?.key === "not-staged:a.txt", "selected");
  m.view.hover("not-staged:a.txt", true, m.cx);
  await wait(m, () => byId(m, "discard-not-staged:a.txt"), "the hover button");
  click(m, "discard-not-staged:a.txt");
  await wait(m, () => byId(m, "changes-confirm"), "the card of the button");
  const viaButton = textOf(m, need(m, "changes-confirm"));
  click(m, "changes-confirm-no");
  await wait(m, () => !byId(m, "changes-confirm"), "closed");
  const menu = rightPress(m, "change-not-staged:a.txt");
  post(m, "discard", menu.target);
  await wait(m, () => byId(m, "changes-confirm"), "the card of the menu");
  assert.equal(textOf(m, need(m, "changes-confirm")), viaButton, "the same card, word for word");
  assert.equal(workText(m, "a.txt"), doc(30, { 5: "changed 05" }), "nothing is discarded before the yes");
  click(m, "changes-confirm-yes");
  await wait(m, () => workText(m, "a.txt") === doc(30), "the file is back after the yes");
  noErrors();
});

test("AC-D2-MENU-1 Open in Files and History write the requests of R137 with an absolute path, and show that module", async () => {
  const m = await mount({ setup: MENU_SETUP });
  const menu = rightPress(m, "change-not-staged:a.txt");
  for (const [op, expectModule, field] of [["open-files", "files", "path"], ["history", "git", "historyOf"]]) {
    m.k.state.runs.length = 0;
    delete m.k.state.shared[OPEN_KEY];
    post(m, op, menu.target);
    await wait(m, () => m.k.state.shared[OPEN_KEY], `${op} writes a request`);
    const req = m.k.state.shared[OPEN_KEY];
    assert.equal(req.module, expectModule, op);
    assert.equal(req[field], `${m.repo.dir}/a.txt`, op);
    assert.ok(Number.isFinite(req.at) && typeof req.id === "string", "id and at");
    assert.ok(m.k.state.runs.some(([n, a]) => n === "layout.select" && a.child === expectModule), `${op} shows ${expectModule}`);
  }
  noErrors();
});

test("AC-D2-MENU-1 a path that leaves the repo, or an unknown row, is never run", async () => {
  const m = await mount({ setup: MENU_SETUP });
  const menu = rightPress(m, "change-not-staged:a.txt");
  for (const op of ["open-files", "history", "stage", "discard", "unstage"]) {
    for (const path of ["../outside.txt", "/etc/passwd", "a/../../x", "a\0b", "", ...(["stage", "discard", "unstage"].includes(op) ? ["nothere.txt"] : [])]) {
      delete m.k.state.shared[OPEN_KEY];
      post(m, op, { ...menu.target, path });
      await sleep(40);
      m.draw();
      assert.equal(m.k.state.shared[OPEN_KEY], undefined, `${op} ${JSON.stringify(path)}`);
      assert.equal(byId(m, "changes-confirm"), null, `${op} ${JSON.stringify(path)}: no card`);
    }
  }
  assert.equal(writes(m).length, 0, "nothing was written");
  post(m, "no-such-op", menu.target);
  await sleep(40);
  m.draw();
  assert.equal(writes(m).length, 0);
  noErrors();
});

test("AC-D2-MENU-1 a request of another module, an old one, one found at start, and one of another repo are not run", async () => {
  const old = { id: "m-old", at: Date.now() - 60000, mod: "sh-changes", op: "stage", target: { path: "a.txt", section: "not-staged", root: null, copy: "c-none" } };
  const m = await mount({ setup: MENU_SETUP });
  const menu = rightPress(m, "change-not-staged:a.txt");
  post(m, "stage", menu.target, "sh-git");
  await sleep(60); m.draw();
  assert.equal(writes(m).length, 0, "another module's request");
  m.k.state.shared[MENU_KEY] = old;
  await sleep(60); m.draw();
  assert.equal(writes(m).length, 0, "an old request");
  const other = makeRepo({ files: { "a.txt": "x\n" }, commit: true });
  post(m, "stage", { ...menu.target, root: other.dir });
  await wait(m, () => m.k.state.toasts.some((t) => /another repo/i.test(t.title ?? "")), "the toast says it");
  assert.equal(writes(m).length, 0, "a request of another repo does nothing");
  // A request that is already in shared() when the module starts is never run (the record is persisted).
  const repo2 = makeRepo({ files: MENU_FILES, commit: true });
  MENU_SETUP.edit(repo2);
  const fresh = { id: "m-start", at: Date.now(), mod: "sh-changes", op: "stage", target: { path: "a.txt", section: "not-staged", root: repo2.dir, copy: "c-none" } };
  const k2 = await mount({ repo: repo2, seed: { [MENU_KEY]: fresh }, first: "a.txt" });
  const control = { ...fresh, id: "m-control", at: Date.now() };
  await sleep(150); k2.draw();
  assert.equal(writes(k2).length, 0, "found at start: not run");
  k2.k.state.shared[MENU_KEY] = control;
  await wait(k2, () => writes(k2).length > 0, "control: the same request, posted now, runs");
  await wait(k2, () => indexBlob(k2.repo, "a.txt").toString("utf8") === doc(30, { 5: "changed 05" }), "and then it staged the file");
  noErrors();
});

test("AC-D2-MENU-1 two copies of the module: the request runs in the copy that opened the menu; when that copy is closed the other runs it", async () => {
  const m = await mount({ setup: MENU_SETUP });
  const v2 = await second(m);
  const menu = rightPress(v2, "change-not-staged:a.txt");
  assert.ok(menu, "the second copy opens the menu");
  post(m, "discard", menu.target);
  for (let i = 0; i < 5; i++) { m.draw(); v2.draw(); await sleep(40); }
  await wait(v2, () => byId(v2, "changes-confirm"), "the copy that opened it shows the card");
  assert.equal(byId(m, "changes-confirm"), null, "the other copy does not");
  assert.equal(m.view.gate.card ?? null, null);
  // The copy that opened a menu is closed: another one may answer.
  const m2 = await mount({ setup: MENU_SETUP });
  const w2 = await second(m2);
  const menu2 = rightPress(w2, "change-not-staged:a.txt");
  await w2.view.close();
  post(m2, "discard", menu2.target);
  await wait(m2, () => byId(m2, "changes-confirm"), "a copy still open answers once the first is closed");
  noErrors();
});

test("AC-D2-MENU-1 a row that cannot run is dimmed with its reason: a conflict, a running write, a layout without Files", async () => {
  const m = await mount({ setup: { files: { "a.txt": "base\n", "b.txt": "b\n" }, edit: (r) => { r.conflict("a.txt"); put(r, "b.txt", "b2\n"); } }, first: "a.txt" });
  const menu = rightPress(m, "change-not-staged:a.txt");
  const stage = menu.items.find((i) => i.id === "stage"), discard = menu.items.find((i) => i.id === "discard");
  assert.match(stage.disabled, /conflict/i);
  assert.match(discard.disabled, /conflict/i);
  assert.equal(menu.items.find((i) => i.id === "copy-path").disabled, null, "a copy always works");
  const p = await popup(m, menu);
  assert.equal(p.dimmed("stage"), true);
  assert.match(p.tip("stage"), /conflict/i);
  p.press("stage");
  assert.equal(m.k.state.shared[MENU_KEY], undefined, "a dimmed row posts nothing");
  const ok = rightPress(m, "change-not-staged:b.txt");
  assert.equal(ok.items.find((i) => i.id === "stage").disabled, null);
  m.k.state.layout = { ...m.k.state.layout, children: m.k.state.layout.children.map((c) => (c.id === "side-panel" ? { ...c, children: [{ ...c.children[0], children: c.children[0].children.filter((x) => x.id !== "files") }] } : c)) };
  m.draw();
  const noFiles = rightPress(m, "change-not-staged:b.txt");
  assert.match(noFiles.items.find((i) => i.id === "open-files").disabled ?? "", /Files/, "Files is not in this layout");
  noErrors();
});

// ============================== pictures ==============================

const PIC = (shade, extra = {}) => png({ width: 40, height: 20, shade, ...extra });
const A = PIC(10), B = PIC(200, { width: 80, height: 40 });
const PICS = {
  files: { "p.png": A, "t.txt": "t\n", "vec.svg": "<svg>a</svg>\n", "gone.png": PIC(5), "bad.png": "not a picture\n", "my pic.png": A, "-dash.png": A, "stage.png": A },
  edit: (r) => {
    put(r, "p.png", B);
    put(r, "t.txt", "t2\n");
    put(r, "vec.svg", "<svg>b</svg>\n");
    r.rm("gone.png");
    put(r, "bad.png", B);
    put(r, "my pic.png", B);
    put(r, "-dash.png", B);
    put(r, "stage.png", B);
    put(r, "new.gif", gif());
  },
};
const sideText = (m) => m.k.texts(m.draw());
const sizeOf = (bytes, w, h) => imageSizeText({ width: w, height: h, bytes: bytes.length });
// The two pictures and the lowest element that holds both, of ONE draw.
const pair = (m) => {
  const tree = m.draw(), [one, two] = imagesOf(m, tree), all = m.k.walk(tree);
  const have = (n, x) => m.k.walk(n).includes(x);
  return { one, two, holder: one && two ? all.filter((n) => have(n, one) && have(n, two)).at(-1) : undefined };
};
const numbers = (node) => node.calls.filter(([name]) => ["w", "h", "max_w", "max_h", "size", "width", "height"].includes(name)).flatMap(([, args]) => args).filter((x) => typeof x === "number");
const imageWork = (m) => m.log.filter(([cmd, args]) => /sips/.test(cmd) || args.some((a) => /cat-file|slate-herdr-images/.test(String(a))) || (base(cmd) === "sh" && args.some((a) => /slate-herdr-images|sips/.test(String(a)))));

async function picture(m, path, section = "not-staged") {
  pressAt(m, `change-${section}:${path}`);
  await wait(m, () => m.view.selected?.path === path && m.view.selected?.section === section && (imagesOf(m).length > 0 || sees(m, ["Cannot show this picture"]) || sees(m, ["Too large to show"])), `${path}: the picture view`);
}

test("AC-D2-IMG-1 a changed PNG shows Before and After with the size in pixels and bytes, from copies in the temp folder; no text diff, nothing in the repo", async () => {
  const m = await mount({ setup: PICS, first: "p.png" });
  const before = { files: everyFile(m.repo.dir).sort(), index: m.repo.indexBytes().toString("base64") };
  await picture(m, "p.png");
  assert.equal(byId(m, "diff-lines"), null, "a picture is not a list of text rows");
  const t = sideText(m);
  for (const word of ["Before", "After"]) assert.ok(t.includes(word), word);
  assert.ok(t.includes(sizeOf(A, 40, 20)) && t.includes(sizeOf(B, 80, 40)), `the sizes: ${t.filter((x) => /px/.test(String(x)))}`);
  const paths = imagesOf(m).map((n) => String(n.arg));
  assert.deepEqual(paths, [`slate-herdr-images/${blobId(A)}.png`, `slate-herdr-images/${blobId(B)}.png`], "Before then After");
  for (const path of allImagePaths(m)) assert.ok(!path.startsWith("/"), `an absolute path draws nothing: ${path}`);
  assert.deepEqual(readFileSync(join(m.appHome, paths[0])), A);
  assert.deepEqual(readFileSync(join(m.appHome, paths[1])), B);
  assert.ok(readdirSync(join(m.tmp, "slate-herdr-images")).includes(`${blobId(B)}.png`));
  assert.deepEqual({ files: everyFile(m.repo.dir).sort(), index: m.repo.indexBytes().toString("base64") }, before, "no file in the repo, the index as it was");
  noErrors();
});

test("AC-D2-IMG-1 side by side when Split fits, one above the other when not; each fits its column and is never larger than its real size", async () => {
  const wide = png({ width: 1000, height: 600, gray: true, shade: 90 });
  const m = await mount({ setup: { files: { "p.png": A, "wide.png": png({ width: 1000, height: 600, gray: true, shade: 5 }) }, edit: (r) => { put(r, "p.png", B); put(r, "wide.png", wide); } }, first: "p.png", width: 340 });
  await picture(m, "p.png");
  let got = pair(m);
  assert.ok(got.holder, "both pictures are drawn");
  assert.ok(m.k.callsOf(got.holder, "flex_col").length > 0, "340 px: one above the other");
  m.size(800);
  await picture(m, "p.png");
  got = pair(m);
  assert.equal(m.k.callsOf(got.holder, "flex_col").length, 0, "800 px: side by side");
  for (const n of [got.one, got.two]) for (const px of numbers(n)) assert.ok(px <= 80, `never larger than the real size (80 px wide): ${px}`);
  m.size(340);
  await picture(m, "wide.png");
  for (const n of imagesOf(m)) {
    const px = numbers(n);
    assert.ok(px.length > 0, "the size of a picture wider than the column is set");
    assert.ok(px.every((x) => x <= 340), `fits the column of 340 px: ${px}`);
    assert.ok(px.every((x) => x <= 1000), "never above the real size");
  }
  noErrors();
});

test("AC-D2-IMG-1 an untracked picture is New, a deleted one Deleted, staged is HEAD against the index", async () => {
  const m = await mount({ setup: PICS, first: "p.png" });
  await picture(m, "new.gif");
  let t = sideText(m);
  assert.ok(t.includes("New") && !t.includes("Before") && !t.includes("After"));
  assert.equal(imagesOf(m).length, 1);
  await picture(m, "gone.png");
  t = sideText(m);
  assert.ok(t.includes("Deleted") && !t.includes("After"));
  assert.deepEqual(imagesOf(m).map((n) => String(n.arg)), [`slate-herdr-images/${blobId(PIC(5))}.png`]);
  // Stage p.png, then change the work tree again: staged = HEAD (A) against the index (B).
  m.repo.git("add", "--", "p.png");
  put(m.repo, "p.png", PIC(99, { width: 10, height: 10 }));
  await m.view.refresh(m.cx);
  await picture(m, "p.png", "staged");
  assert.deepEqual(imagesOf(m).map((n) => String(n.arg)), [`slate-herdr-images/${blobId(A)}.png`, `slate-herdr-images/${blobId(B)}.png`]);
  await picture(m, "p.png", "not-staged");
  assert.deepEqual(imagesOf(m).map((n) => String(n.arg)), [`slate-herdr-images/${blobId(B)}.png`, `slate-herdr-images/${blobId(PIC(99, { width: 10, height: 10 }))}.png`]);
  noErrors();
});

test("AC-D2-IMG-1 Split, Wrap and Whole file are off for a picture, each with its reason in the tooltip, and a press does nothing", async () => {
  const m = await mount({ setup: PICS, first: "p.png" });
  await picture(m, "p.png");
  const stored = JSON.stringify(m.k.state.shared[DIFF_KEY] ?? null);
  for (const id of ["diff-mode", "diff-wrap", "diff-whole"]) {
    assert.match(tips(m, id), /picture/i, `${id} says why`);
    click(m, id);
  }
  assert.equal(JSON.stringify(m.k.state.shared[DIFF_KEY] ?? null), stored, "no toggle changed");
  key(m, "f");
  key(m, "w");
  key(m, "s");
  assert.equal(JSON.stringify(m.k.state.shared[DIFF_KEY] ?? null), stored, "nor a key");
  await openFile(m, "t.txt", "not-staged");
  assert.doesNotMatch(tips(m, "diff-wrap"), /picture/i, "the reason goes with the picture, not with the toggle");
  noErrors();
});

test("AC-D2-IMG-2 a side that is not a picture, or too large, says why in words and the other side still shows", async () => {
  const big = png({ width: 20, height: 20, pad: 12_000_000 });
  const m = await mount({ setup: { files: { "bad.png": "not a picture\n", "huge.png": A, "ok.png": A }, edit: (r) => { put(r, "bad.png", B); put(r, "huge.png", big); put(r, "ok.png", B); } }, first: "bad.png" });
  await picture(m, "bad.png");
  assert.ok(sees(m, ["Cannot show this picture"]));
  assert.deepEqual(imagesOf(m).map((n) => String(n.arg)), [`slate-herdr-images/${blobId(B)}.png`], "After still shows");
  assert.ok(sideText(m).includes("Before") && sideText(m).includes("After"), "both sides keep their labels");
  await picture(m, "huge.png");
  assert.ok(sees(m, ["Too large to show"]));
  assert.deepEqual(imagesOf(m).map((n) => String(n.arg)), [`slate-herdr-images/${blobId(A)}.png`], "Before still shows");
  noErrors();
});

test("AC-D2-IMG-2 an app home with our link name taken by a file: the words say the picture cannot show, the file is left alone, the view still works", async () => {
  const appHome = scratchDir("d2c-app-");
  writeFileSync(join(appHome, "slate-herdr-images"), "mine\n");
  const m = await mount({ setup: PICS, first: "p.png", appHome });
  await picture(m, "p.png");
  assert.ok(sees(m, ["Cannot show this picture"]));
  assert.equal(imagesOf(m).length, 0);
  assert.equal(readFileSync(join(appHome, "slate-herdr-images"), "utf8"), "mine\n");
  click(m, "diff-pill");
  await wait(m, () => byId(m, "change-staged:p.png"), "Stage still works");
  noErrors();
});

test("AC-D2-IMG-1 an SVG stays a text diff", async () => {
  const m = await mount({ setup: PICS, first: "p.png" });
  await openFile(m, "vec.svg", "not-staged");
  assert.ok(byId(m, "diff-lines"));
  assert.equal(imagesOf(m).length, 0);
  assert.equal(titlesOf(m).length, 1);
  assert.doesNotMatch(tips(m, "diff-whole"), /picture/i);
  noErrors();
});

test("AC-D2-IMG-4 another read of the repo does not copy or draw an unchanged picture again; an edited picture does show new bytes", async () => {
  const m = await mount({ setup: PICS, first: "p.png" });
  await picture(m, "p.png");
  const paths = imagesOf(m).map((n) => String(n.arg));
  const work = imageWork(m).length;
  assert.ok(work > 0, "control: the copies were made by commands this harness can see");
  const stat = readdirSync(join(m.tmp, "slate-herdr-images")).sort();
  for (let i = 0; i < 3; i++) { await m.view.refresh(m.cx); await settle(m); }
  assert.equal(imageWork(m).length, work, "three polls ran no copy and no size read");
  assert.deepEqual(imagesOf(m).map((n) => String(n.arg)), paths);
  assert.deepEqual(readdirSync(join(m.tmp, "slate-herdr-images")).sort(), stat);
  const C = PIC(77, { width: 30, height: 30 });
  put(m.repo, "p.png", C);
  await m.view.refresh(m.cx);
  await wait(m, () => imagesOf(m).some((n) => String(n.arg) === `slate-herdr-images/${blobId(C)}.png`), "the edited picture shows");
  assert.deepEqual(imagesOf(m).map((n) => String(n.arg)), [paths[0], `slate-herdr-images/${blobId(C)}.png`], "Before is the same; After is new, not the stale one");
  assert.deepEqual(readFileSync(join(m.appHome, imagesOf(m)[1].arg)), C);
  noErrors();
});

test("AC-D2-IMG-4 Viewed, Stage and Discard work for a picture as for any file", async () => {
  const m = await mount({ setup: PICS, first: "p.png" });
  await picture(m, "p.png");
  click(m, "diff-viewed");
  await wait(m, () => sees(m, ["1 of"]) || m.k.texts(m.draw()).some((x) => /^1 of \d+ viewed$/.test(String(x))), "the file is marked viewed");
  click(m, "diff-viewed");
  await wait(m, () => !m.k.texts(m.draw()).some((x) => /^1 of \d+ viewed$/.test(String(x))), "and unmarked");
  click(m, "diff-pill");
  await wait(m, () => byId(m, "change-staged:p.png"), "Stage works for a picture");
  assert.deepEqual(indexBlob(m.repo, "p.png"), B, "the index holds the new picture");
  await picture(m, "stage.png");
  m.view.hover("not-staged:stage.png", true, m.cx);
  await wait(m, () => byId(m, "discard-not-staged:stage.png"), "hover");
  click(m, "discard-not-staged:stage.png");
  await wait(m, () => byId(m, "changes-confirm"), "the card");
  click(m, "changes-confirm-yes");
  await wait(m, () => readFileSync(join(m.repo.dir, "stage.png")).equals(A), "Discard puts the picture back");
  noErrors();
});

test("AC-D2-IMG-3 the temp folder emptied while a picture shows: choosing the file again makes the copies again", async () => {
  const m = await mount({ setup: PICS, first: "p.png" });
  await picture(m, "p.png");
  const folder = join(m.tmp, "slate-herdr-images");
  for (const name of readdirSync(folder)) rmSync(join(folder, name));
  await openFile(m, "t.txt", "not-staged");
  await picture(m, "p.png");
  for (const n of imagesOf(m)) assert.ok(existsSync(join(m.appHome, String(n.arg))), "the copy is there again");
  noErrors();
});

test("AC-D2-IMG-1 hostile names: a picture with a space, a leading dash or a newline shows; no command is made from a name", async () => {
  const names = ["my pic.png", "-dash.png"];
  const m = await mount({ setup: PICS, first: "p.png" });
  for (const name of names) {
    await picture(m, name);
    assert.deepEqual(imagesOf(m).map((n) => String(n.arg)), [`slate-herdr-images/${blobId(A)}.png`, `slate-herdr-images/${blobId(B)}.png`], name);
  }
  const m2 = await mount({ setup: { files: { "x.png": A }, edit: (r) => put(r, "a\nb.png", B) }, first: "a\nb.png" });
  await wait(m2, () => m2.view.read?.state === "ready", "ready");
  const row = m2.view.read.notStaged.find((r) => r.path === "a\nb.png");
  assert.ok(row, "control: git lists the name");
  pressAt(m2, `change-not-staged:${row.path}`);
  await wait(m2, () => imagesOf(m2).length === 1 && String(imagesOf(m2)[0].arg).includes(blobId(B)), "the picture of a name with a newline");
  noErrors();
});

test("AC-D2-IMG-2 git that never answers for the pictures: the module goes on (another file, Stage), nothing breaks", async () => {
  const m = await mount({ setup: PICS, first: "p.png" });
  const known = ["changes-sign", "changes-apply", "herdsidian", "slate-herdr"];
  // What reads the pictures: sips, a blob read or hash, and any script of ours that is not one of the old ones.
  m.hook = (cmd, args) => {
    const pictures = /sips/.test(cmd) || args.includes("cat-file") || args.includes("hash-object") || (base(cmd) === "sh" && !known.includes(args[2]));
    return pictures ? new Promise(() => {}) : undefined;
  };
  pressAt(m, "change-not-staged:p.png");
  await sleep(300);
  m.draw();
  await openFile(m, "t.txt", "not-staged");
  assert.ok(titlesOf(m).length > 0, "a text file still shows its diff");
  pressAt(m, "change-not-staged:p.png");
  await sleep(100);
  click(m, "diff-pill");
  await wait(m, () => byId(m, "change-staged:p.png"), "Stage works while the picture never loads");
  noErrors();
});

// ============================== WORDS-2 ==============================

test("AC-D2-WORDS-2 every new control has a label or a tooltip in words and works without colour; the key f is named", async () => {
  const m = await mount({ setup: STD });
  await openFile(m, "a.txt", "not-staged");
  await wait(m, () => gapsOfView(m).length > 0, "gaps");
  const whole = need(m, "diff-whole");
  assert.match(textOf(m, whole), /\bWhole file\b/, "a label, not an icon");
  assert.match(tips(m, "diff-whole"), /\(f\)/);
  for (const g of gapsOfView(m)) assert.match(g.text, /^Show (\d+ unchanged lines?|more lines)$/, "a gap says what it does in words");
  await pressGap(m, 0);
  for (const h of hideRows(m)) assert.match(h.text, /^Hide/);
  const picked = (id) => m.k.callsOf(need(m, id), "tooltip").length;
  assert.ok(picked("diff-whole") > 0);
  const menu = rightPress(m, "change-not-staged:a.txt");
  assert.ok(menu.items.every((i) => typeof i.label === "string" && i.label.length > 3), "menu rows are words");
  noErrors();
});
