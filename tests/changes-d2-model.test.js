// The pure models of D2a (tasks.md "D2a", contracts): changes-diff-model.js (WIDE_MIN, LIST_W, isWide, readDiffPrefs, bodyRows) and
// changes-viewed.js (VIEWED_KEY, viewedOf, withViewed, progress). AC-D2-WIDE-1, AC-D2-DIFF-1, 3, 4 (word marks), 6 (hunk titles), AC-D2-VIEW-1, 2.
// Written from the spec before the code; red until the two modules exist.
// Assumptions where the spec is silent (the code author meets them):
//   - `bodyRows` builds on lib/diff.js (the copy in mods/sh-changes): rows of unifiedRows or splitRows, then wrapRows when prefs.wrap is
//     true and the width is known. With an unknown width (undefined, NaN, null) the mode is unified, note false and nothing wraps (AC28).
//   - `bodyRows` keeps the rows it built per (hunks array, mode, width, wrap) and gives the same array back for the same four (build count).
//   - `viewedOf` gives a plain object { [rowKey]: signature }; `progress` takes that object and a Map of signatures; rowKey = "<section>:<path>".
//   - "the oldest go" = the first added: a repo or a file that is set again keeps its place or moves to the end, nothing else leaves.
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";

let diffModel, viewed;
const loaded = Promise.all([import("../mods/sh-changes/changes-diff-model.js"), import("../mods/sh-changes/changes-viewed.js")])
  .then(([a, b]) => { diffModel = a; viewed = b; return null; }, (error) => error);
const test = (name, fn) => nodeTest(name, async (t) => { const error = await loaded; if (error) throw error; return fn(t); });

// ---- constants, isWide, readDiffPrefs ----

test("AC-D2-WIDE-1 WIDE_MIN is 700 and LIST_W is 260", () => {
  assert.equal(diffModel.WIDE_MIN, 700);
  assert.equal(diffModel.LIST_W, 260);
});

test("AC-D2-WIDE-1 isWide: expanded and at least 700 px, the border included", () => {
  assert.equal(diffModel.isWide({ full: true, width: 700 }), true);
  assert.equal(diffModel.isWide({ full: true, width: 954 }), true);
  assert.equal(diffModel.isWide({ full: true, width: 699.9 }), false);
  assert.equal(diffModel.isWide({ full: true, width: 340 }), false);
  assert.equal(diffModel.isWide({ full: false, width: 954 }), false, "not expanded: the stack, however wide");
  assert.equal(diffModel.isWide({ full: false, width: 700 }), false);
});

test("AC-D2-WIDE-1 isWide: a width that is not known yet is not wide, and nothing throws", () => {
  for (const width of [undefined, null, NaN, -1]) {
    assert.doesNotThrow(() => diffModel.isWide({ full: true, width }));
    assert.equal(diffModel.isWide({ full: true, width }), false, String(width));
  }
  assert.doesNotThrow(() => diffModel.isWide({}));
  assert.equal(diffModel.isWide({}), false);
});

test("AC-D2-DIFF-1 readDiffPrefs: nothing stored gives split, wrap on, files on, in the shape { v: 1, mode, wrap, files }", () => {
  assert.deepEqual(diffModel.readDiffPrefs(undefined), { v: 1, mode: "split", wrap: true, files: true });
  assert.deepEqual(diffModel.readDiffPrefs(null), { v: 1, mode: "split", wrap: true, files: true });
});

test("AC-D2-DIFF-1 readDiffPrefs: a stored record is read as it is, with no extra field", () => {
  assert.deepEqual(diffModel.readDiffPrefs({ v: 1, mode: "unified", wrap: false, files: false }), { v: 1, mode: "unified", wrap: false, files: false });
  assert.deepEqual(diffModel.readDiffPrefs({ v: 1, mode: "split", wrap: false, files: true }), { v: 1, mode: "split", wrap: false, files: true });
  assert.deepEqual(diffModel.readDiffPrefs({ v: 1, mode: "unified", wrap: true, files: false, extra: "x" }), { v: 1, mode: "unified", wrap: true, files: false });
});

test("AC-D2-DIFF-1 readDiffPrefs: damaged, old, foreign or hostile input gives the defaults and never throws", () => {
  const defaults = { v: 1, mode: "split", wrap: true, files: true };
  const bad = [0, 1, "x", true, [], [1, 2], {}, { v: 2, mode: "unified", wrap: false, files: false }, { v: "1", mode: "unified" }, () => 1, new Date(0),
    JSON.parse('{"__proto__": {"v": 1, "mode": "unified"}}'), Object.create(null)];
  bad.forEach((raw, i) => {
    assert.doesNotThrow(() => diffModel.readDiffPrefs(raw), `case ${i}`);
    assert.deepEqual(diffModel.readDiffPrefs(raw), defaults, `case ${i}`);
  });
  assert.equal({}.polluted, undefined);
});

// ---- bodyRows ----

// A hunk of the shape parseHunks gives. Counts follow the lines; `over` replaces any field.
const L = (kind, old, nu, text) => ({ kind, old, new: nu, text });
const hunkOf = (oldStart, newStart, section, lines, over = {}) => ({
  oldStart, newStart, section,
  oldCount: lines.filter((l) => l.kind === "context" || l.kind === "del").length,
  newCount: lines.filter((l) => l.kind === "context" || l.kind === "add").length,
  lines, ...over,
});
const FIX = [hunkOf(10, 10, "render()", [
  L("context", 10, 10, "alpha"), L("del", 11, null, "foo bar baz"), L("add", null, 11, "foo qux baz"), L("context", 12, 12, "omega"),
])];
const prefs = (over = {}) => ({ v: 1, mode: "split", wrap: false, files: true, ...over });

test("AC-D2-DIFF-1 bodyRows: split with 520 px or more is split, no note; the border is included", () => {
  for (const width of [520, 700, 1400]) {
    const out = diffModel.bodyRows({ hunks: FIX, prefs: prefs(), width });
    assert.equal(out.mode, "split", `width ${width}`);
    assert.equal(out.note, false, `width ${width}`);
    assert.ok(out.rows.some((r) => r.type === "pair"));
  }
});

test("AC-D2-DIFF-1 bodyRows: split chosen and under 520 px shows unified with the note", () => {
  for (const width of [519.9, 519, 300, 0]) {
    const out = diffModel.bodyRows({ hunks: FIX, prefs: prefs(), width });
    assert.equal(out.mode, "unified", `width ${width}`);
    assert.equal(out.note, true, `width ${width}`);
    assert.ok(out.rows.some((r) => r.type === "line") && !out.rows.some((r) => r.type === "pair"));
  }
});

test("AC-D2-DIFF-1 bodyRows: unified chosen is unified at any width and never has the note", () => {
  for (const width of [300, 519, 520, 1400]) {
    const out = diffModel.bodyRows({ hunks: FIX, prefs: prefs({ mode: "unified" }), width });
    assert.equal(out.mode, "unified", `width ${width}`);
    assert.equal(out.note, false, `width ${width}`);
  }
});

test("AC-D2-DIFF-1 bodyRows: until the width is known the diff is unified with no note (a first frame never flashes the note)", () => {
  for (const width of [undefined, null, NaN]) {
    const out = diffModel.bodyRows({ hunks: FIX, prefs: prefs(), width });
    assert.equal(out.mode, "unified", String(width));
    assert.equal(out.note, false, String(width));
  }
});

test("AC-D2-DIFF-6 bodyRows: the hunk row says `Line N` and the function name, in both modes, and no raw @@ text is left", () => {
  const hunks = [
    hunkOf(10, 10, "render()", [L("context", 10, 10, "a"), L("add", null, 11, "b")]),
    hunkOf(40, 41, "", [L("context", 40, 41, "c"), L("del", 41, null, "d")]),
    hunkOf(7, 6, "gone()", [L("del", 7, null, "x"), L("del", 8, null, "y")], { newCount: 0 }),
  ];
  for (const mode of ["split", "unified"]) {
    const out = diffModel.bodyRows({ hunks, prefs: prefs({ mode }), width: 900 });
    const titles = out.rows.filter((r) => r.type === "hunk").map((r) => r.title);
    assert.deepEqual(titles, ["Line 10 · render()", "Line 41", "Line 7 · gone()"], `${mode}: a delete-only hunk names the old line`);
    assert.ok(!JSON.stringify(out.rows).includes("@@"), `${mode}: no @@ in any row`);
  }
});

test("AC-D2-DIFF-4 bodyRows unified: a removed and an added line that pair carry the word range; a context line has none", () => {
  const out = diffModel.bodyRows({ hunks: FIX, prefs: prefs({ mode: "unified" }), width: 900 });
  const lines = out.rows.filter((r) => r.type === "line");
  assert.deepEqual(lines.map((r) => [r.kind, r.old, r.new, r.text]), [
    ["context", 10, 10, "alpha"], ["del", 11, null, "foo bar baz"], ["add", null, 11, "foo qux baz"], ["context", 12, 12, "omega"],
  ]);
  assert.deepEqual(lines[1].word, [4, 7]);
  assert.deepEqual(lines[2].word, [4, 7]);
  assert.equal(lines[0].word ?? null, null);
  assert.equal(lines[3].word ?? null, null);
});

test("AC-D2-DIFF-4 bodyRows: a pair that changes most of the line has no word range", () => {
  const hunks = [hunkOf(1, 1, "", [L("del", 1, null, "abcdefgh"), L("add", null, 1, "xyz12345")])];
  const lines = diffModel.bodyRows({ hunks, prefs: prefs({ mode: "unified" }), width: 900 }).rows.filter((r) => r.type === "line");
  assert.equal(lines[0].word ?? null, null);
  assert.equal(lines[1].word ?? null, null);
});

test("AC-D2-DIFF-2 bodyRows split: removed at the left, added at the right, paired by row; the word range rides each side", () => {
  const out = diffModel.bodyRows({ hunks: FIX, prefs: prefs(), width: 900 });
  assert.deepEqual(out.rows.map((r) => r.type), ["hunk", "pair", "pair", "pair"]);
  const [, ctx, change, tail] = out.rows;
  assert.deepEqual([ctx.left.kind, ctx.left.no, ctx.left.text, ctx.right.kind, ctx.right.no, ctx.right.text], ["context", 10, "alpha", "context", 10, "alpha"]);
  assert.deepEqual([change.left.kind, change.left.no, change.left.text], ["del", 11, "foo bar baz"]);
  assert.deepEqual([change.right.kind, change.right.no, change.right.text], ["add", 11, "foo qux baz"]);
  assert.deepEqual(change.left.word, [4, 7]);
  assert.deepEqual(change.right.word, [4, 7]);
  assert.deepEqual([tail.left.no, tail.right.no], [12, 12]);
});

test("AC-D2-DIFF-2 bodyRows split: an unequal run leaves an empty side (null) on the shorter one, row by row", () => {
  const hunks = [hunkOf(1, 1, "", [
    L("del", 1, null, "one"), L("del", 2, null, "two"), L("del", 3, null, "three"), L("add", null, 1, "uno"),
    L("context", 4, 2, "same"),
    L("add", null, 3, "lone"),
  ])];
  const pairs = diffModel.bodyRows({ hunks, prefs: prefs(), width: 900 }).rows.filter((r) => r.type === "pair");
  assert.deepEqual(pairs.map((p) => [p.left?.text ?? null, p.right?.text ?? null]), [["one", "uno"], ["two", null], ["three", null], ["same", "same"], [null, "lone"]]);
  assert.equal(pairs[1].right, null, "the empty side is null: the view fills it with `raised`");
  assert.equal(pairs[4].left, null);
});

test("AC-D2-DIFF-2 bodyRows: no hunks and an empty list give no rows and do not throw", () => {
  for (const hunks of [[], undefined, null]) {
    for (const mode of ["split", "unified"]) {
      assert.doesNotThrow(() => diffModel.bodyRows({ hunks, prefs: prefs({ mode }), width: 900 }));
      assert.deepEqual(diffModel.bodyRows({ hunks, prefs: prefs({ mode }), width: 900 }).rows, []);
    }
  }
});

// ---- wrap ----

const LONG = "abcdefghij".repeat(30);
const longHunk = (lines) => [hunkOf(1, 1, "", lines)];
const addLong = (text) => longHunk([L("context", 1, 1, "ctx1"), L("add", null, 2, text)]);

// The logical lines of wrapped rows, each joined from its row and the rows that go on from it (cont): { u } in unified,
// { left, right } in split (a side with no cell has no key).
function joined(rows, mode) {
  const out = [];
  for (const r of rows) {
    if (mode === "split") {
      if (r.type !== "pair") continue;
      const cells = { left: r.left, right: r.right };
      const cont = Object.values(cells).some((c) => c?.cont);
      const entry = cont ? out.at(-1) : (out.push({}), out.at(-1));
      for (const [side, cell] of Object.entries(cells)) if (cell) entry[side] = (cont ? entry[side] ?? "" : "") + cell.text;
    } else if (r.type === "line") {
      if (r.cont) out.at(-1).u += r.text;
      else out.push({ u: r.text });
    }
  }
  return out;
}

test("AC-D2-DIFF-3 bodyRows unified: Wrap on, a long line goes on in the next rows with no number and no sign, and no text is lost", () => {
  const off = diffModel.bodyRows({ hunks: addLong(LONG), prefs: prefs({ mode: "unified", wrap: false }), width: 400 });
  const on = diffModel.bodyRows({ hunks: addLong(LONG), prefs: prefs({ mode: "unified", wrap: true }), width: 400 });
  const lines = on.rows.filter((r) => r.type === "line");
  const cont = lines.filter((r) => r.cont);
  assert.ok(cont.length >= 3, `a 300-character line at 400 px goes on in several rows, got ${cont.length}`);
  for (const r of cont) {
    assert.equal(r.old ?? null, null, "no old number");
    assert.equal(r.new ?? null, null, "no new number");
    assert.equal(r.kind, "add", "the same kind, so the same fill");
  }
  const first = lines.find((r) => r.kind === "add" && !r.cont);
  assert.equal(first.new, 2, "the first row keeps the number");
  assert.ok(lines.every((r) => r.text.length <= 60), "no row is longer than the width allows");
  assert.equal(lines.filter((r) => r.kind === "add").map((r) => r.text).join(""), LONG, "every character, in order");
  assert.equal(off.rows.filter((r) => r.cont).length, 0, "control: off, nothing goes on");
  assert.deepEqual(off.rows.filter((r) => r.kind === "add").map((r) => r.text), [LONG], "off: one row holds the whole line (the view cuts it)");
});

test("AC-D2-DIFF-3 bodyRows split: Wrap on cuts each side to its cell; the continuation has no number and the joined text is whole", () => {
  const hunks = longHunk([L("del", 1, null, LONG.replaceAll("a", "A")), L("add", null, 1, LONG), L("add", null, 2, `${LONG}!`)]);
  const on = diffModel.bodyRows({ hunks, prefs: prefs({ mode: "split", wrap: true }), width: 700 });
  const off = diffModel.bodyRows({ hunks, prefs: prefs({ mode: "split", wrap: false }), width: 700 });
  assert.equal(on.mode, "split");
  const pairs = on.rows.filter((r) => r.type === "pair");
  assert.ok(pairs.length > off.rows.filter((r) => r.type === "pair").length, "a pair takes as many rows as its longer side");
  for (const p of pairs) {
    for (const cell of [p.left, p.right]) {
      if (cell) assert.ok(cell.text.length <= 60, "no cell is longer than its width allows");
      if (cell?.cont) assert.equal(cell.no ?? null, null, "a continuation has no number");
    }
  }
  const lines = joined(on.rows, "split");
  assert.deepEqual(lines.map((l) => [l.left ?? null, l.right ?? null]), [[LONG.replaceAll("a", "A"), LONG], [null, `${LONG}!`]]);
  assert.deepEqual(joined(off.rows, "split").map((l) => [l.left ?? null, l.right ?? null]), lines.map((l) => [l.left ?? null, l.right ?? null]), "off and on hold the same text");
});

test("AC-D2-DIFF-3 bodyRows: a line that fits, hunk titles and notes are never cut; an unknown width wraps nothing", () => {
  const note = `\\ ${"No newline at end of file ".repeat(20)}`;
  const hunks = longHunk([L("context", 1, 1, "short"), L("add", null, 2, LONG), L("note", null, null, note)]);
  const known = diffModel.bodyRows({ hunks, prefs: prefs({ mode: "unified", wrap: true }), width: 400 });
  assert.equal(known.rows.find((r) => r.type === "note").text, note, "a note stays whole");
  assert.equal(known.rows.filter((r) => r.type === "hunk").length, 1);
  assert.ok(known.rows.find((r) => r.text === "short"), "a short line stays one row");
  const unknown = diffModel.bodyRows({ hunks, prefs: prefs({ mode: "unified", wrap: true }), width: undefined });
  assert.equal(unknown.rows.filter((r) => r.cont).length, 0, "no width, no cut");
  const wide = diffModel.bodyRows({ hunks, prefs: prefs({ mode: "unified", wrap: true }), width: 4000 });
  assert.equal(wide.rows.filter((r) => r.cont).length, 0, "a width that holds the line does not cut it");
});

test("AC-D2-DIFF-3 bodyRows: wrap keeps every character of tabs, emoji, CJK and combining marks, and never cuts a character in two", () => {
  const texts = ["\tindent\twith\ttabs ".repeat(12), "😀🎉👨‍👩‍👧".repeat(40), "漢字かな漢字かな".repeat(20), "éñä ".repeat(60), `${"x".repeat(55)}😀${"y".repeat(55)}`];
  for (const mode of ["unified", "split"]) {
    for (const text of texts) {
      const hunks = longHunk([L("context", 1, 1, "ctx1"), L("add", null, 2, text)]);
      for (const width of [320, 560, 900]) {
        const out = diffModel.bodyRows({ hunks, prefs: prefs({ mode, wrap: true }), width });
        const back = joined(out.rows, out.mode).map((l) => l.u ?? l.right ?? l.left);
        assert.deepEqual(back, ["ctx1", text], `${mode} at ${width}: ${JSON.stringify(text.slice(0, 10))}`);
        for (const row of out.rows) {
          for (const cell of [row, row.left, row.right]) if (cell?.text !== undefined) assert.ok(cell.text.isWellFormed(), "a cut inside a surrogate pair");
        }
      }
    }
  }
});

test("AC-D2-DIFF-3 bodyRows: the wrapped word range follows its text (each piece holds the part of the mark that falls in it)", () => {
  const del = `${"p".repeat(100)}OLD${"q".repeat(100)}`;
  const add = `${"p".repeat(100)}NEW${"q".repeat(100)}`;
  const hunks = longHunk([L("del", 1, null, del), L("add", null, 1, add)]);
  const rows = diffModel.bodyRows({ hunks, prefs: prefs({ mode: "unified", wrap: true }), width: 400 }).rows.filter((r) => r.type === "line" && r.kind === "add");
  const marked = rows.filter((r) => r.word).map((r) => r.text.slice(r.word[0], r.word[1])).join("");
  assert.equal(marked, "NEW", "the marked characters across the pieces are exactly the changed word");
  assert.ok(rows.length > 1, "control: the line was cut");
});

// ---- rows are built once ----

// Counts how many times the rows are built by counting reads of `hunk.lines`.
function counted(hunks) {
  const box = { reads: 0 };
  const out = hunks.map((h) => {
    const lines = h.lines;
    const copy = { ...h };
    Object.defineProperty(copy, "lines", { get() { box.reads += 1; return lines; }, enumerable: true });
    return copy;
  });
  return { hunks: out, box };
}

test("AC-D2-DIFF-6 bodyRows: the same body, mode, width and wrap build the rows once, however many renders ask", () => {
  const { hunks, box } = counted(FIX);
  const first = diffModel.bodyRows({ hunks, prefs: prefs({ wrap: true }), width: 900 });
  assert.ok(box.reads > 0, "control: the first call built the rows");
  const built = box.reads;
  for (let i = 0; i < 25; i++) {
    const again = diffModel.bodyRows({ hunks, prefs: { ...prefs({ wrap: true }) }, width: 900 });
    assert.equal(again.rows, first.rows, "the very same rows array");
    assert.equal(again.mode, first.mode);
  }
  assert.equal(box.reads, built, "no later call read the lines again");
});

test("AC-D2-DIFF-6 bodyRows: another mode or another body is built again (the cache is not a constant)", () => {
  const { hunks, box } = counted(FIX);
  const split = diffModel.bodyRows({ hunks, prefs: prefs(), width: 900 });
  const reads = box.reads;
  const unified = diffModel.bodyRows({ hunks, prefs: prefs({ mode: "unified" }), width: 900 });
  assert.ok(box.reads > reads, "the unified rows were built");
  assert.notEqual(unified.rows, split.rows);
  const other = diffModel.bodyRows({ hunks: FIX.map((h) => ({ ...h })), prefs: prefs(), width: 900 });
  assert.notEqual(other.rows, split.rows, "a new body gives new rows");
  assert.deepEqual(other.rows, split.rows, "and the same content");
});

test("AC-D2-DIFF-6 bodyRows: a 2000-line diff is built in well under a second in every mode, and a second ask is instant", () => {
  const lines = [];
  for (let i = 1; i <= 1000; i++) lines.push(L("del", i, null, `old line number ${i} with some text to pair`), L("add", null, i, `new line number ${i} with some text to pair`));
  const hunks = [hunkOf(1, 1, "big()", lines)];
  for (const [mode, wrap] of [["unified", false], ["split", false], ["unified", true], ["split", true]]) {
    const started = performance.now();
    const out = diffModel.bodyRows({ hunks, prefs: prefs({ mode, wrap }), width: 700 });
    const ms = performance.now() - started;
    assert.ok(out.rows.length >= 1000, `${mode} wrap ${wrap}: ${out.rows.length} rows`);
    assert.ok(ms < 1000, `${mode} wrap ${wrap} took ${ms.toFixed(0)} ms`);
    const second = performance.now();
    assert.equal(diffModel.bodyRows({ hunks, prefs: prefs({ mode, wrap }), width: 700 }).rows, out.rows);
    assert.ok(performance.now() - second < 50, "the second ask only looks it up");
  }
});

// ---- changes-viewed.js ----

const R = "/work/repo";
const row = (section, path) => ({ section, path });
const key = (section, path) => `${section}:${path}`;

test("AC-D2-VIEW-1 VIEWED_KEY is slate-herdr.changes.viewed", () => {
  assert.equal(viewed.VIEWED_KEY, "slate-herdr.changes.viewed");
});

test("AC-D2-VIEW-1 withViewed: a mark makes the stored value { v: 1, repos: { [root]: { [rowKey]: signature } } }, and viewedOf reads it", () => {
  const raw = viewed.withViewed(null, R, "staged:a.txt", "sig-1");
  assert.deepEqual(raw, { v: 1, repos: { [R]: { "staged:a.txt": "sig-1" } } });
  assert.deepEqual(viewed.viewedOf(raw, R), { "staged:a.txt": "sig-1" });
  const more = viewed.withViewed(raw, R, "not-staged:a.txt", "sig-2");
  assert.deepEqual(viewed.viewedOf(more, R), { "staged:a.txt": "sig-1", "not-staged:a.txt": "sig-2" }, "staged and not staged apart");
  assert.deepEqual(viewed.viewedOf(more, "/other"), {}, "another repo has no mark");
  assert.deepEqual(viewed.viewedOf(viewed.withViewed(more, "/other", "staged:a.txt", "s3"), R), viewed.viewedOf(more, R), "marks are per repo");
});

test("AC-D2-VIEW-1 withViewed: a null signature takes the mark off and leaves the others; taking off one that is not there changes nothing", () => {
  let raw = viewed.withViewed(null, R, "staged:a.txt", "s1");
  raw = viewed.withViewed(raw, R, "staged:b.txt", "s2");
  const off = viewed.withViewed(raw, R, "staged:a.txt", null);
  assert.deepEqual(viewed.viewedOf(off, R), { "staged:b.txt": "s2" });
  assert.deepEqual(viewed.viewedOf(viewed.withViewed(off, R, "staged:zzz.txt", null), R), { "staged:b.txt": "s2" });
  assert.deepEqual(viewed.viewedOf(viewed.withViewed(off, R, "staged:b.txt", null), R), {});
  assert.doesNotThrow(() => viewed.withViewed(null, R, "staged:a.txt", null));
  assert.deepEqual(viewed.viewedOf(viewed.withViewed(null, R, "staged:a.txt", null), R), {});
});

test("AC-D2-VIEW-1 withViewed: marking again with a new signature replaces it", () => {
  const raw = viewed.withViewed(viewed.withViewed(null, R, "staged:a.txt", "old"), R, "staged:a.txt", "new");
  assert.deepEqual(viewed.viewedOf(raw, R), { "staged:a.txt": "new" });
});

test("AC-D2-VIEW-1 withViewed: the stored record is never changed in place (a frozen one works)", () => {
  const deepFreeze = (o) => { for (const v of Object.values(o)) if (v && typeof v === "object") deepFreeze(v); return Object.freeze(o); };
  const raw = deepFreeze(viewed.withViewed(viewed.withViewed(null, R, "staged:a.txt", "s1"), "/other", "staged:b.txt", "s2"));
  const copy = structuredClone(raw);
  const next = viewed.withViewed(raw, R, "staged:c.txt", "s3");
  assert.deepEqual(raw, copy);
  assert.notEqual(next, raw);
  assert.deepEqual(viewed.viewedOf(next, R), { "staged:a.txt": "s1", "staged:c.txt": "s3" });
  assert.doesNotThrow(() => viewed.withViewed(raw, R, "staged:a.txt", null));
  assert.deepEqual(raw, copy);
});

test("AC-D2-VIEW-1 withViewed: at most 300 files a repo; the 301st mark pushes the oldest out", () => {
  let raw = null;
  for (let i = 0; i < 300; i++) raw = viewed.withViewed(raw, R, `not-staged:f${i}`, `s${i}`);
  assert.equal(Object.keys(viewed.viewedOf(raw, R)).length, 300, "300 fit");
  assert.equal(viewed.viewedOf(raw, R)["not-staged:f0"], "s0", "control: the first is still there at 300");
  raw = viewed.withViewed(raw, R, "not-staged:f300", "s300");
  const marks = viewed.viewedOf(raw, R);
  assert.equal(Object.keys(marks).length, 300);
  assert.equal("not-staged:f0" in marks, false, "the oldest is out");
  assert.equal(marks["not-staged:f1"], "s1");
  assert.equal(marks["not-staged:f300"], "s300", "the new one is in");
  raw = viewed.withViewed(raw, R, "not-staged:f301", "s301");
  assert.equal("not-staged:f1" in viewed.viewedOf(raw, R), false, "then the next oldest");
  assert.equal(Object.keys(viewed.viewedOf(raw, R)).length, 300);
});

test("AC-D2-VIEW-1 withViewed: setting a mark that is already there at the limit pushes nothing out; the limit is per repo", () => {
  let raw = null;
  for (let i = 0; i < 300; i++) raw = viewed.withViewed(raw, R, `staged:f${i}`, `s${i}`);
  raw = viewed.withViewed(raw, "/other", "staged:keep", "k");
  const again = viewed.withViewed(raw, R, "staged:f150", "changed");
  assert.equal(Object.keys(viewed.viewedOf(again, R)).length, 300);
  assert.equal(viewed.viewedOf(again, R)["staged:f0"], "s0", "nothing left");
  assert.equal(viewed.viewedOf(again, R)["staged:f150"], "changed");
  const over = viewed.withViewed(raw, R, "staged:new", "n");
  assert.deepEqual(viewed.viewedOf(over, "/other"), { "staged:keep": "k" }, "another repo keeps its mark");
});

test("AC-D2-VIEW-1 withViewed: at most 20 repos; the 21st repo pushes the oldest repo out", () => {
  let raw = null;
  for (let i = 0; i < 20; i++) raw = viewed.withViewed(raw, `/repo/${i}`, "staged:a", `s${i}`);
  assert.equal(Object.keys(raw.repos).length, 20, "20 fit");
  assert.deepEqual(viewed.viewedOf(raw, "/repo/0"), { "staged:a": "s0" }, "control: the first repo is there at 20");
  raw = viewed.withViewed(raw, "/repo/20", "staged:a", "s20");
  assert.equal(Object.keys(raw.repos).length, 20);
  assert.deepEqual(viewed.viewedOf(raw, "/repo/0"), {}, "the oldest repo is out");
  assert.deepEqual(viewed.viewedOf(raw, "/repo/1"), { "staged:a": "s1" });
  assert.deepEqual(viewed.viewedOf(raw, "/repo/20"), { "staged:a": "s20" });
});

const DAMAGED = [
  undefined, null, 0, 7, "x", true, [], [1], {}, { v: 2, repos: { [R]: { "staged:a": "s" } } }, { v: 1 }, { v: 1, repos: null }, { v: 1, repos: [] },
  { v: 1, repos: "x" }, { v: 1, repos: { [R]: "x" } }, { v: 1, repos: { [R]: [] } }, { v: 1, repos: { [R]: null } }, { v: "1", repos: {} },
];

test("AC-D2-VIEW-1 viewedOf: damaged, old or foreign input gives no marks and never throws", () => {
  for (const raw of DAMAGED) {
    assert.doesNotThrow(() => viewed.viewedOf(raw, R), JSON.stringify(raw));
    assert.deepEqual(viewed.viewedOf(raw, R), {}, JSON.stringify(raw));
  }
  const strings = viewed.viewedOf({ v: 1, repos: { [R]: { "staged:a": "ok", "staged:b": 5, "staged:c": null, "staged:d": { x: 1 }, "staged:e": "" } } }, R);
  for (const v of Object.values(strings)) assert.equal(typeof v, "string", "a signature is a string");
  assert.equal(strings["staged:a"], "ok", "a good mark next to bad ones stays");
  assert.deepEqual(viewed.viewedOf({ v: 1, repos: { [R]: { "staged:a": "s" } } }, 5), {}, "a root that is not a string");
});

test("AC-D2-VIEW-1 withViewed: from damaged input it starts a clean record", () => {
  for (const raw of DAMAGED) {
    assert.doesNotThrow(() => viewed.withViewed(raw, R, "staged:a", "sig"), JSON.stringify(raw));
    const next = viewed.withViewed(raw, R, "staged:a", "sig");
    assert.deepEqual(viewed.viewedOf(next, R), { "staged:a": "sig" }, JSON.stringify(raw));
    assert.equal(next.v, 1);
  }
});

test("AC-D2-VIEW-1 viewedOf and withViewed: a hostile root or key (__proto__, constructor) never reaches Object.prototype and never throws", () => {
  for (const name of ["__proto__", "constructor", "prototype", "toString", "hasOwnProperty"]) {
    assert.doesNotThrow(() => viewed.withViewed(null, name, "staged:a", "s"));
    assert.doesNotThrow(() => viewed.withViewed(null, R, name, "s"));
    assert.doesNotThrow(() => viewed.viewedOf(viewed.withViewed(null, R, name, "s"), R));
    assert.doesNotThrow(() => viewed.viewedOf(JSON.parse(`{"v":1,"repos":{"${name}":{"${name}":"s"}}}`), name));
  }
  assert.equal({}.s, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(Object.prototype, "staged:a"), false);
  assert.deepEqual(viewed.viewedOf(viewed.withViewed(null, R, "staged:a", "s"), "toString"), {}, "a repo named like a method has no marks");
  assert.deepEqual(viewed.viewedOf({ v: 1, repos: {} }, "constructor"), {});
});

test("AC-D2-VIEW-1 progress: nothing marked is 0 of the rows, with no key", () => {
  const rows = [row("staged", "a.txt"), row("not-staged", "a.txt"), row("not-staged", "b.txt")];
  const out = viewed.progress(rows, {}, new Map(rows.map((r) => [key(r.section, r.path), "s"])));
  assert.equal(out.done, 0);
  assert.equal(out.total, 3);
  assert.ok(out.keys instanceof Set && out.keys.size === 0);
});

test("AC-D2-VIEW-1 progress: a mark whose signature is the same counts, per list; a file in both lists is two rows", () => {
  const rows = [row("staged", "a.txt"), row("not-staged", "a.txt"), row("not-staged", "b.txt")];
  const sigs = new Map([["staged:a.txt", "S"], ["not-staged:a.txt", "N"], ["not-staged:b.txt", "B"]]);
  const out = viewed.progress(rows, { "not-staged:a.txt": "N", "not-staged:b.txt": "B" }, sigs);
  assert.deepEqual([out.done, out.total], [2, 3]);
  assert.deepEqual([...out.keys].sort(), ["not-staged:a.txt", "not-staged:b.txt"]);
  const staged = viewed.progress(rows, { "staged:a.txt": "S" }, sigs);
  assert.deepEqual([staged.done, [...staged.keys]], [1, ["staged:a.txt"]], "the staged mark does not mark the not staged row");
});

test("AC-D2-VIEW-2 progress: a changed signature, a missing signature (a failed read) and a mark of a row that is gone do not count", () => {
  const rows = [row("not-staged", "a.txt"), row("not-staged", "b.txt"), row("not-staged", "c.txt")];
  const stored = { "not-staged:a.txt": "old", "not-staged:b.txt": "B", "not-staged:c.txt": "C", "not-staged:gone.txt": "G" };
  const sigs = new Map([["not-staged:a.txt", "new"], ["not-staged:c.txt", "C"], ["not-staged:gone.txt", "G"]]);
  const out = viewed.progress(rows, stored, sigs);
  assert.deepEqual([...out.keys], ["not-staged:c.txt"], "a changed (a), a unread (b) and a gone (gone.txt) do not count");
  assert.deepEqual([out.done, out.total], [1, 3]);
  assert.equal(stored["not-staged:b.txt"], "B", "progress does not touch the stored marks (a failed read keeps them)");
});

test("AC-D2-VIEW-1 progress: no rows is 0 of 0 and does not throw", () => {
  const out = viewed.progress([], { "staged:a": "s" }, new Map());
  assert.deepEqual([out.done, out.total, out.keys.size], [0, 0, 0]);
  assert.doesNotThrow(() => viewed.progress([], undefined, new Map()));
});

// ---- the colors of a line that was cut (seen in the first shot: the words of a comment were colored on its second row) ----
test("AC-D2-DIFF-4 a cut line keeps its place in the whole line: every piece names the whole text and where it starts, in both modes", async () => {
  const { bodyRows, lineOf } = await import("../mods/sh-changes/changes-diff-model.js");
  const long = `// ${"if it is in a comment else it is not ".repeat(8)}`;
  const hunks = [{ oldStart: 1, oldCount: 2, newStart: 1, newCount: 2, section: "", lines: [
    { kind: "del", old: 1, new: null, text: "short" }, { kind: "add", old: null, new: 1, text: long }, { kind: "context", old: 2, new: 2, text: long },
  ] }];
  for (const mode of ["unified", "split"]) {
    const { rows } = bodyRows({ hunks, prefs: { v: 1, mode, wrap: true, files: true }, width: 700 });
    const cells = rows.flatMap((r) => (r.type === "pair" ? [r.left, r.right] : r.type === "line" ? [r] : [])).filter(Boolean);
    assert.ok(cells.some((c) => c.cont && c.text), `control: the line is cut (${mode})`);
    for (const c of cells) {
      const { text, at } = lineOf(c);
      assert.equal(text.slice(at, at + c.text.length), c.text, `${mode}: ${JSON.stringify(c.text)} at ${at}`);
      assert.ok(text === long || text === "short");
    }
  }
});
