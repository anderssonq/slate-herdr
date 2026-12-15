// The pure Changes model (mods/sh-changes/changes-model.js): header text, status rows with their two lists, marks and
// numbers, the row actions, the unified diff rows and the view states. AC-CHG-1 to AC-CHG-4, AC-CHG-7 (the disabled
// rows) and the Changes edge cases of tasks.md. No git runs here; the real repo cases are in changes-repo.test.js.
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";

// The modules load lazily, so a missing one fails each test, not the file as one load error.
let model, parseHunks, parseNumstat, reasonOf, bodyRows;
const loaded = Promise.all([
  import("../mods/sh-changes/changes-model.js"), import("../lib/changes.js"), import("../lib/changes-actions.js"), import("../mods/sh-changes/changes-diff-model.js"),
]).then(([m, changes, actions, diffModel]) => {
  model = m; ({ parseHunks, parseNumstat } = changes); ({ reasonOf } = actions); ({ bodyRows } = diffModel);
  return null;
}, (error) => error);
const test = (name, fn) => nodeTest(name, async (t) => { const error = await loaded; if (error) throw error; return fn(t); });

const NUL = "\0";
const statsOf = (obj) => new Map(Object.entries(obj));

// ---- AC-CHG-1: the header ----

test("AC-CHG-1 headerText: 'N files on <branch>', one file singular, no label drops 'on'", () => {
  assert.equal(model.headerText(4, "main"), "4 files on main");
  assert.equal(model.headerText(1, "main"), "1 file on main");
  assert.equal(model.headerText(0, "main"), "0 files on main");
  assert.equal(model.headerText(3, null), "3 files");
});

test("AC-CHG-1 branchLabel: the branch name, 'detached HEAD' when detached, the unborn branch name with no commit", () => {
  assert.equal(model.branchLabel({ name: "main", head: true }), "main");
  assert.equal(model.branchLabel({ name: null, head: true }), "detached HEAD");
  assert.equal(model.branchLabel({ name: "main", head: false }), "main");
  assert.equal(model.branchLabel(null), null);
});

test("AC-CHG-1 the header counts changed files, not rows: a partly staged file counts once", () => {
  const out = [`## main`, " M a.txt", "MM c.txt", "?? u.txt", ""].join(NUL);
  const { branch, entries } = model.parseEntries(out);
  assert.equal(entries.length, 3);
  assert.equal(model.headerText(entries.length, model.branchLabel(branch)), "3 files on main");
});

// ---- AC-CHG-2: status entries, two lists, marks, numbers ----

test("AC-CHG-2 parseEntries: path, from and XY of each record; a rename is followed by its old path", () => {
  const out = ["## main...origin/main [ahead 1]", " M a.txt", "R  new.txt", "old.txt", "?? u.txt", "UU c.txt", ""].join(NUL);
  const { branch, entries } = model.parseEntries(out);
  assert.deepEqual(branch, { name: "main", head: true });
  assert.deepEqual(entries, [
    { path: "a.txt", from: null, xy: " M" },
    { path: "new.txt", from: "old.txt", xy: "R " },
    { path: "u.txt", from: null, xy: "??" },
    { path: "c.txt", from: null, xy: "UU" },
  ]);
});

test("AC-CHG-2 parseEntries keeps a path with spaces and a leading dash whole", () => {
  const { entries } = model.parseEntries(["## main", " M with space.txt", "?? -rf", ""].join(NUL));
  assert.deepEqual(entries.map((e) => e.path), ["with space.txt", "-rf"]);
});

const ENTRIES = [
  { path: "a.txt", from: null, xy: " M" },
  { path: "b.txt", from: null, xy: "M " },
  { path: "c.txt", from: null, xy: "MM" },
  { path: "u.txt", from: null, xy: "??" },
  { path: "n.txt", from: null, xy: "A " },
  { path: "x.txt", from: null, xy: "UU" },
  { path: "new.txt", from: "old.txt", xy: "R " },
  { path: "d.txt", from: null, xy: " D" },
];
const STATS = {
  staged: statsOf({ "b.txt": { add: 2, del: 1 }, "c.txt": { add: 3, del: 0 }, "n.txt": { add: 5, del: 0 }, "new.txt": { add: 0, del: 0 } }),
  notStaged: statsOf({ "a.txt": { add: 1, del: 1 }, "c.txt": { add: 4, del: 2 }, "d.txt": { add: 0, del: 7 } }),
};

test("AC-CHG-2 listsOf: Staged holds the files with a staged letter in git's order; a partly staged file is in both lists", () => {
  const { staged, notStaged } = model.listsOf(ENTRIES, STATS);
  assert.deepEqual(staged.map((r) => r.path), ["b.txt", "c.txt", "n.txt", "new.txt"]);
  assert.deepEqual(notStaged.map((r) => r.path), ["a.txt", "c.txt", "u.txt", "x.txt", "d.txt"]);
  assert.ok(staged.every((r) => r.section === "staged"));
  assert.ok(notStaged.every((r) => r.section === "not-staged"));
});

test("AC-CHG-2 listsOf: each row takes the numbers of its own list; an untracked file has none; a missing stat is 0", () => {
  const { staged, notStaged } = model.listsOf(ENTRIES, STATS);
  const by = (list, path) => list.find((r) => r.path === path);
  assert.deepEqual([by(staged, "b.txt").add, by(staged, "b.txt").del], [2, 1]);
  assert.deepEqual([by(staged, "c.txt").add, by(staged, "c.txt").del], [3, 0]);
  assert.deepEqual([by(notStaged, "c.txt").add, by(notStaged, "c.txt").del], [4, 2]);
  assert.deepEqual([by(notStaged, "d.txt").add, by(notStaged, "d.txt").del], [0, 7]);
  assert.deepEqual([by(notStaged, "u.txt").add, by(notStaged, "u.txt").del], [null, null]);
  const lone = model.listsOf([{ path: "z.txt", from: null, xy: " M" }], { staged: new Map(), notStaged: new Map() });
  assert.deepEqual([lone.notStaged[0].add, lone.notStaged[0].del], [0, 0]);
});

test("AC-CHG-2 listsOf: a rename carries its old path; a conflict row is flagged and only in Not staged", () => {
  const { staged, notStaged } = model.listsOf(ENTRIES, STATS);
  assert.equal(staged.find((r) => r.path === "new.txt").from, "old.txt");
  assert.equal(notStaged.find((r) => r.path === "x.txt").conflict, true);
  assert.equal(staged.some((r) => r.path === "x.txt"), false);
  assert.ok(staged.concat(notStaged).filter((r) => r.path !== "x.txt").every((r) => r.conflict === false));
});

test("AC-CHG-2 marks: 'U' for an untracked file, 'M' for every other change (one letter, the Files rule)", () => {
  const { staged, notStaged } = model.listsOf(ENTRIES, STATS);
  for (const row of [...staged, ...notStaged]) {
    if (row.xy === "??") assert.equal(row.mark, "U", row.path);
    else if (!row.conflict) assert.equal(row.mark, "M", row.path);
    assert.equal(typeof row.mark, "string");
    assert.equal(row.mark.length, 1);
  }
  assert.equal(model.markOf("??"), "U");
  for (const xy of [" M", "M ", "MM", "A ", " D", "R "]) assert.equal(model.markOf(xy), "M", xy);
});

test("AC-CHG-2 numberText: '+N' and '−N' (U+2212); a zero or missing count is blank", () => {
  assert.deepEqual(model.numberText(4, 2), { add: "+4", del: "−2" });
  assert.deepEqual(model.numberText(48, 0), { add: "+48", del: "" });
  assert.deepEqual(model.numberText(0, 7), { add: "", del: "−7" });
  assert.deepEqual(model.numberText(null, null), { add: "", del: "" });
});

test("AC-CHG-2 numbers come from the lib numstat parser: a numstat of git reads into the maps listsOf takes", () => {
  const stats = parseNumstat(["3\t1\ta.txt", "-\t-\tbin.dat", ""].join(NUL));
  const { notStaged } = model.listsOf([{ path: "a.txt", from: null, xy: " M" }, { path: "bin.dat", from: null, xy: " M" }], { staged: new Map(), notStaged: stats });
  assert.deepEqual([notStaged[0].add, notStaged[0].del], [3, 1]);
  assert.deepEqual([notStaged[1].add, notStaged[1].del], [null, null]);
});

test("AC-CHG-2 sectionTitle: 'Staged · N' and 'Not staged · N' with a middle dot", () => {
  assert.equal(model.sectionTitle("staged", 1), "Staged · 1");
  assert.equal(model.sectionTitle("not-staged", 3), "Not staged · 3");
  assert.equal(model.sectionTitle("staged", 0), "Staged · 0");
});

// ---- AC-CHG-4, AC-CHG-7: the row actions ----

const rowIn = (section, xy, extra = {}) => ({ path: "f.txt", from: null, xy, section, mark: "M", add: 1, del: 0, conflict: false, ...extra });

test("AC-CHG-4 rowActions: a Not staged row offers Stage, a Staged row offers Unstage; both are enabled on a plain row", () => {
  const stage = model.rowActions(rowIn("not-staged", " M"), {});
  assert.deepEqual(stage.pill, { action: "stage", label: "Stage", reason: null });
  const unstage = model.rowActions(rowIn("staged", "M "), {});
  assert.deepEqual(unstage.pill, { action: "unstage", label: "Unstage", reason: null });
  assert.deepEqual(stage.discard, { reason: null });
});

test("AC-CHG-7 rowActions: a conflict row disables Stage and Discard with the reason of the gate rules", () => {
  const row = rowIn("not-staged", "UU", { conflict: true });
  const out = model.rowActions(row, {});
  assert.ok(reasonOf("stage", row, {}), "fixture: the lib rule gives a reason");
  assert.equal(out.pill.reason, reasonOf("stage", row, {}));
  assert.equal(out.discard.reason, reasonOf("discard", row, {}));
});

test("AC-CHG-7 rowActions: a merge in progress disables Discard with 'Finish the merge first'; Stage stays enabled", () => {
  const out = model.rowActions(rowIn("not-staged", " M"), { op: "merge" });
  assert.equal(out.discard.reason, "Finish the merge first");
  assert.equal(out.pill.reason, null);
});

test("AC-CHG-7 rowActions: a write in flight disables all actions with its reason in words", () => {
  const out = model.rowActions(rowIn("not-staged", " M"), { busy: { action: "stage" } });
  assert.equal(out.pill.reason, "Stage is running");
  assert.equal(out.discard.reason, "Stage is running");
});

// ---- AC-CHG-3: the unified diff rows ----

const PATCH = [
  "diff --git a/f b/f", "index 1111111..2222222 100644", "--- a/f", "+++ b/f",
  "@@ -1,4 +1,4 @@ section", " one", "-two", "+TWO", " three", " four", "",
].join("\n");
// R120: the rows of a body come from bodyRows (no wrap cut here), in both modes. The signs are drawn, not in the row: changes-b4.test.js.
const bodyOf = (patch, mode) => bodyRows({ hunks: parseHunks(patch), prefs: { v: 1, mode, wrap: false, files: true }, width: 900 }).rows;
// The lines of the rows in git's order: a unified row is a line; a split pair is its left cell, then its right one when it is another line.
const linesOf = (rows, mode) => rows.filter((r) => r.type !== "hunk").flatMap((r) => (mode === "unified" ? [r] : [r.left, r.right].filter(Boolean)));
const numberOf = (line) => (line.no !== undefined ? line.no : line.new ?? line.old);

for (const mode of ["unified", "split"]) {
  test(`AC-CHG-3 bodyRows (${mode}): the hunk row is 'Line N · section', no '@@' (look: AC-B4-DIFF-2, in the view)`, () => {
    const rows = bodyOf(PATCH, mode);
    assert.equal(rows[0].type, "hunk");
    assert.equal(rows[0].title, "Line 1 · section");
    assert.ok(!JSON.stringify(rows[0]).includes("@@"));
    assert.equal(rows.filter((r) => r.type === "hunk").length, 1);
  });

  test(`AC-CHG-3 bodyRows (${mode}): an added line has the text and the number of its new line (look: AC-B4-DIFF-1, in the view)`, () => {
    const adds = linesOf(bodyOf(PATCH, mode), mode).filter((l) => l.kind === "add");
    assert.equal(adds.length, 1);
    assert.equal(adds[0].text, "TWO");
    assert.equal(numberOf(adds[0]), 2);
    if (mode === "unified") assert.equal(adds[0].new, 2);
  });

  test(`AC-CHG-3 bodyRows (${mode}): a removed line has the text and the number of its old line (look: AC-B4-DIFF-1, in the view)`, () => {
    const dels = linesOf(bodyOf(PATCH, mode), mode).filter((l) => l.kind === "del");
    assert.equal(dels.length, 1);
    assert.equal(dels[0].text, "two");
    assert.equal(numberOf(dels[0]), 2);
    if (mode === "unified") assert.equal(dels[0].old, 2);
  });

  test(`AC-CHG-3 bodyRows (${mode}): a context line has its text and number; rows keep git's order (look: AC-B4-DIFF-2, in the view)`, () => {
    const rows = bodyOf(PATCH, mode);
    if (mode === "unified") {
      assert.deepEqual(rows.map((r) => r.kind ?? r.type), ["hunk", "context", "del", "add", "context", "context"]);
    } else {
      // Split puts the removed and the added line on one row: hunk, context, del | add, context, context.
      assert.deepEqual(rows.map((r) => (r.type === "pair" ? `${r.left?.kind ?? "-"}|${r.right?.kind ?? "-"}` : r.type)), ["hunk", "context|context", "del|add", "context|context", "context|context"]);
    }
    const ctx = linesOf(rows, mode).find((l) => l.kind === "context");
    assert.equal(ctx.text, "one");
    assert.equal(numberOf(ctx), 1);
    const texts = mode === "unified" ? rows.filter((r) => r.kind === "context").map((r) => r.text) : rows.filter((r) => r.left?.kind === "context").map((r) => r.left.text);
    assert.deepEqual(texts, ["one", "three", "four"]);
  });

  test(`AC-CHG-3 bodyRows (${mode}): a '\\ No newline' note keeps its text (look: AC-B4-DIFF-2, in the view)`, () => {
    const patch = ["@@ -1 +1 @@", "-a", "\\ No newline at end of file", "+b", ""].join("\n");
    const rows = bodyOf(patch, mode);
    const note = mode === "unified" ? rows.find((r) => r.type === "note") : rows.filter((r) => r.type === "pair").flatMap((r) => [r.left, r.right]).find((c) => c?.kind === "note");
    assert.ok(note, "a note row");
    assert.ok(note.text.includes("No newline"));
  });

  test(`AC-CHG-3 bodyRows (${mode}): the rows carry no color and no fill, in a row or in a cell (the look is read in the view)`, () => {
    const rows = bodyOf(PATCH, mode);
    const patch = ["@@ -1 +1 @@", "-a", "\\ No newline at end of file", "+b", ""].join("\n");
    const every = [...rows, ...bodyOf(patch, mode)];
    assert.ok(linesOf(every, mode).some((l) => l.kind === "add") && linesOf(every, mode).some((l) => l.kind === "del"), "control: changed lines are checked");
    for (const row of every) {
      for (const item of [row, row.left, row.right].filter(Boolean)) {
        assert.ok(!("color" in item), `${item.type ?? item.kind} has a color`);
        assert.ok(!("fill" in item), `${item.type ?? item.kind} has a fill`);
      }
    }
  });
}

test("AC-D2-DIFF-1 (replaces the 'Unified' label of AC-CHG-3, R95) the diff has two modes, Split first; the label is gone", async () => {
  const { readDiffPrefs } = await import("../mods/sh-changes/changes-diff-model.js");
  assert.equal("DIFF_LABEL" in model, false);
  assert.equal(readDiffPrefs(null).mode, "split");
  assert.equal(readDiffPrefs({ v: 1, mode: "unified", wrap: true, files: true }).mode, "unified");
});

test("AC-CHG-3 bodyRows of no hunks is empty, in both modes", () => {
  for (const mode of ["unified", "split"]) assert.deepEqual(bodyOf("", mode), []);
  assert.deepEqual(bodyRows({ hunks: [], prefs: { v: 1, mode: "split", wrap: false, files: true }, width: 900 }).rows, []);
});

// ---- Edge cases and states (tasks.md, Changes) ----

const READY = (count) => ({ state: "ready", root: "/r", count, staged: [], notStaged: [] });

test("AC-CHG-1 viewState: no folder says 'No folder for this space'", () => {
  assert.deepEqual(model.viewState({ folder: null, read: null, loading: false }).text, "No folder for this space");
  assert.equal(model.viewState({ folder: "", read: null, loading: false }).kind, "no-folder");
});

test("AC-CHG-1 viewState: a folder that is not a repo says 'Not a git repository'", () => {
  const out = model.viewState({ folder: "/f", read: { state: "norepo" }, loading: false });
  assert.equal(out.kind, "no-repo");
  assert.equal(out.text, "Not a git repository");
});

test("AC-CHG-1 viewState: the first read shows 'Loading…'; later reads keep the old rows (no flash to empty)", () => {
  const first = model.viewState({ folder: "/f", read: null, loading: true });
  assert.deepEqual([first.kind, first.text], ["loading", "Loading…"]);
  assert.equal(model.viewState({ folder: "/f", read: READY(2), loading: true }).kind, "ready");
  assert.equal(model.viewState({ folder: "/f", read: READY(0), loading: true }).kind, "empty");
});

test("AC-CHG-1 viewState: a repo with no change says 'No changes'; with changes it is ready", () => {
  const empty = model.viewState({ folder: "/f", read: READY(0), loading: false });
  assert.deepEqual([empty.kind, empty.text], ["empty", "No changes"]);
  assert.equal(model.viewState({ folder: "/f", read: READY(1), loading: false }).kind, "ready");
});

test("AC-CHG-1 viewState: a git error shows its text in words with a Refresh or Retry action; the module keeps working", () => {
  const out = model.viewState({ folder: "/f", read: { state: "error", error: "fatal: index file corrupt" }, loading: false });
  assert.equal(out.kind, "error");
  assert.equal(out.text, "fatal: index file corrupt");
  assert.ok(["Retry", "Refresh"].includes(out.action), out.action);
});
