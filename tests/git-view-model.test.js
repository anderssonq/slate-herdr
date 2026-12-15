// AC-GIT-1, AC-GIT-2, AC-GIT-8, AC-GIT-9 and the Git edge cases: the pure view model of the Git module.
// Contract fixed here for the code author (mods/sh-git/git-view-model.js, pure: no herdr, gpui-kit or gpui-base import;
// it may import the lib/ copies git-model.js, git-lanes.js, git-actions.js, git-log.js, diff.js, states.js):
//   headerModel(snap) -> { title: "Git", badge, sync }
//     badge: the branch name, or "detached at <7 chars of HEAD>". sync (rail-reference.html: "2 ahead of origin"):
//     ahead only "N ahead of <remote>"; behind only "N behind <remote>" (never "0 ..."); both: both counts in words;
//     up to date: no "ahead" and no "behind"; no upstream: "No upstream"; detached: "" ; <remote> = snap.upstream.remote.
//   pillsOf(snap, running) -> 5 pills in the order Fetch, Pull, Push, Branch, Stash:
//     { action: "fetch"|..., label, disabled, reason, opacity }. reason = lib/git-actions.js disabledReason(action, snap, running)
//     (null when enabled); opacity 0.7 when disabled, 1 otherwise.
//   historyModel({ commits, snap, hasMore, now, selected }) -> { rows, footer, empty, width }
//     row: { hash, short, message, meta: "<short> · <age>" (age = lib/diff.js ago(at, now); "<short>" alone when at is null),
//     dot: "head" (hash === snap.head: filled foreground) | "ring" (muted ring), chip: null | { label, kind, current, more }
//     (lib/git-model.js pickPill over shownRefs(snap); more = the other refs), lane: the row of lib/git-lanes.js layoutLanes,
//     selected: hash === selected }. width = layoutLanes width.
//     footer: { kind: "more", text: "Load more" } when hasMore, else { kind: "end", text: "Start of history" }.
//     No commit at all: rows [], footer null, empty "No commits yet".
//   detailModel({ commit, files, count, now, open }) -> { title, hash, short, meta, files, hints }
//     meta: "<short> · <author> · <age> · <N> file(s)" ("1 file", "3 files"; N = count). files: [{ path, name, mark, add, del,
//     open, rows }]: mark M/A/D/R from the file status; add "+N" and del "−N" (U+2212), "" when 0 or null; open: path === open?.path;
//     rows: diffRowsOf(open.body) for the open file, null for the others (Q3: the diff opens inside the card, no navigation).
//     hints: ["↵ Open diff", "⌘C Copy hash", "⌘↵ Send to agent"].
//   nextOpen(current, path) -> path, or null when path is already the open one (↵ again closes).
//   diffRowsOf(body) -> rows. body = { notice } -> [{ type: "notice", text }]. body = { hunks, more? } -> lib/diff.js unifiedRows(hunks),
//     each row is its kind (R32 / AC-B4-THEME-3: no color, fill, weight or strike in the model; the view draws the look).
//     When body.more > 0, a last row { type: "notice", text: "Showing the first 2000 of <more> lines" }.
//   hashText(commit) -> the full hash ("" when there is no commit).
//   sendPlan({ commit, agent, space }) -> { ok: true, text, address, name, more: "" } | { ok: false, reason }
//     text = the full hash, optionally one trailing space, never a newline or "@"; no agent -> reason /agent/i; no commit -> /commit/i;
//     a hash that is not hex -> "Nothing to send".
//   gitState({ folder, read, loading }) -> { kind, text, action? } (lib/states.js words): no folder "No folder for this space";
//     read.state "norepo" "Not a git repository"; read.state "error" the error text with action "Retry"; loading with no read
//     "Loading…"; loading with an old ready read -> kind "ready" (the old rows stay); else "ready".
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";

let m;
const loaded = import("../mods/sh-git/git-view-model.js").then((x) => { m = x; return null; }, (error) => error);
const test = (name, fn) => nodeTest(name, async (t) => { const error = await loaded; if (error) throw error; return fn(t); });

const H = "a41c9e2" + "0".repeat(33);
const H2 = "5be02c7" + "1".repeat(33);
const H3 = "7f3d210" + "2".repeat(33);
const H4 = "c19a4f0" + "3".repeat(33);
const H5 = "0bd3875" + "4".repeat(33);
const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);
const MIN = 60 * 1000;
const UP = { remote: "origin", ref: "refs/heads/main", short: "origin/main" };
const SNAP = { root: "/fake/repo", gitDir: "/fake/repo/.git", on: null, head: H, branch: "main", upstream: UP, ahead: 2, behind: 0,
  remotes: ["origin"], changed: 1, unmerged: 0, op: null, stash: null,
  refs: [{ full: "refs/heads/main", name: "main", kind: "local", sha: H, current: true },
    { full: "refs/remotes/origin/main", name: "origin/main", kind: "remote", sha: H5, current: false }] };
const commit = (hash, parents, subject, at = null, author = "Ander") => ({ hash, parents, author, email: "a@example.com", at, subject });

// ---- AC-GIT-1: the header ----

test("AC-GIT-1 the header shows the branch badge and 'N ahead of origin' in words", () => {
  const h = m.headerModel(SNAP);
  assert.equal(h.title, "Git");
  assert.equal(h.badge, "main");
  assert.equal(h.sync, "2 ahead of origin");
});

test("AC-GIT-1 behind only, both, and up to date: the counts are words, never '0 ahead'", () => {
  const behind = m.headerModel({ ...SNAP, ahead: 0, behind: 3 }).sync;
  assert.match(behind, /^3 behind\b/);
  assert.match(behind, /origin/);
  assert.doesNotMatch(behind, /ahead|\b0\b/);
  const both = m.headerModel({ ...SNAP, ahead: 2, behind: 1 }).sync;
  assert.match(both, /2 ahead/);
  assert.match(both, /1 behind/);
  const even = m.headerModel({ ...SNAP, ahead: 0, behind: 0 }).sync;
  assert.doesNotMatch(even, /ahead|behind/);
});

test("AC-GIT-1 no upstream says 'No upstream'; a detached HEAD says 'detached at <hash>' and is not 'No upstream'", () => {
  assert.equal(m.headerModel({ ...SNAP, upstream: null, ahead: null, behind: null }).sync, "No upstream");
  const d = m.headerModel({ ...SNAP, branch: null, upstream: null, ahead: null, behind: null });
  assert.equal(d.badge, "detached at a41c9e2");
  assert.doesNotMatch(d.sync, /No upstream/);
});

// ---- AC-GIT-2: the pills ----

const byAction = (pills) => Object.fromEntries(pills.map((p) => [p.action, p]));

test("AC-GIT-2 five pills in order, all enabled on a healthy repo, 100 % opacity, no reason", () => {
  const pills = m.pillsOf(SNAP, null);
  assert.deepEqual(pills.map((p) => p.action), ["fetch", "pull", "push", "branch", "stash"]);
  assert.deepEqual(pills.map((p) => p.label), ["Fetch", "Pull", "Push", "Branch", "Stash"]);
  for (const p of pills) assert.deepEqual([p.disabled, p.reason, p.opacity], [false, null, 1], p.action);
});

test("AC-GIT-2 a pill that cannot run is disabled at 70 % opacity with its reason in words", () => {
  const cases = [
    ["no remote", { ...SNAP, remotes: [], upstream: null }, { fetch: "No remote", pull: "No remote", push: "No remote" }],
    ["detached", { ...SNAP, branch: null, upstream: null }, { pull: "Detached HEAD", push: "Detached HEAD" }],
    ["no upstream", { ...SNAP, upstream: null }, { pull: "No upstream branch" }],
    ["nothing to push", { ...SNAP, ahead: 0 }, { push: "Nothing to push" }],
    ["nothing to stash", { ...SNAP, changed: 0 }, { stash: "Nothing to stash" }],
    ["conflicts", { ...SNAP, unmerged: 2 }, { branch: "Resolve the conflicts first", stash: "Resolve the conflicts first" }],
    ["no commits", { ...SNAP, head: null, upstream: null, ahead: null, behind: null },
      { pull: "No commits yet", push: "No commits yet", branch: "No commits yet", stash: "No commits yet" }],
    ["unreadable", { error: "fatal: index file corrupt" }, { fetch: "Cannot read the repo state", stash: "Cannot read the repo state" }],
  ];
  for (const [name, snap, expected] of cases) {
    const pills = byAction(m.pillsOf(snap, null));
    for (const [action, reason] of Object.entries(expected)) {
      assert.equal(pills[action].disabled, true, `${name} ${action}`);
      assert.equal(pills[action].reason, reason, `${name} ${action}`);
      assert.equal(pills[action].opacity, 0.7, `${name} ${action}`);
    }
  }
});

test("AC-GIT-2 an action that runs disables every pill with '<Label> is running'", () => {
  const pills = m.pillsOf(SNAP, { action: "pull", root: SNAP.root, on: null });
  for (const p of pills) assert.deepEqual([p.disabled, p.reason, p.opacity], [true, "Pull is running", 0.7], p.action);
});

// sh-changes marks the shared lock with "stage-all" and "commit", which lib LABELS does not know: never "undefined is running".
test("AC-GIT-2 a lock held by an action only Changes knows (commit, stage-all, stage, unstage, discard, or an unknown name) gives a readable reason", () => {
  for (const action of ["commit", "stage-all", "stage", "unstage", "discard", "something-new"]) {
    for (const p of m.pillsOf(SNAP, { action, root: SNAP.root, on: null })) {
      assert.equal(p.disabled, true, `${action} ${p.action}`);
      assert.equal(p.opacity, 0.7);
      assert.equal(typeof p.reason, "string");
      assert.doesNotMatch(p.reason, /undefined|null|NaN/, `${action}: ${p.reason}`);
      assert.match(p.reason, /is running$|^Another git action is running$/, `${action}: ${p.reason}`);
    }
  }
  // A known Changes label keeps lib's words.
  assert.equal(m.pillsOf(SNAP, { action: "stage", root: SNAP.root, on: null })[0].reason, "Stage is running");
});

test("AC-GIT-2 a pill is disabled exactly when lib disabledReason says so, for every state above", async () => {
  const { disabledReason } = await import("../lib/git-actions.js");
  for (const snap of [SNAP, { ...SNAP, upstream: null }, { ...SNAP, branch: null }, { ...SNAP, remotes: [] }, { ...SNAP, op: "merge" }, { ...SNAP, changed: 0 }]) {
    for (const p of m.pillsOf(snap, null)) {
      assert.equal(p.reason, disabledReason(p.action, snap, null), p.action);
      assert.equal(p.disabled, p.reason !== null);
    }
  }
});

// ---- AC-GIT-8: history rows, lanes, dots, chips, last row ----

const MERGE = [
  commit(H, [H2, H3], "merge feature", NOW - 12 * MIN),
  commit(H2, [H4], "main work", NOW - 40 * MIN),
  commit(H3, [H4], "feature work", NOW - 2 * 60 * MIN),
  commit(H4, [], "root", NOW - 3 * 24 * 60 * MIN),
];

test("AC-GIT-8 each row has the message, 'hash · age' and the lane of lib layoutLanes; width is the lane count", async () => {
  const { layoutLanes } = await import("../lib/git-lanes.js");
  const h = m.historyModel({ commits: MERGE, snap: SNAP, hasMore: false, now: NOW, selected: null });
  const lanes = layoutLanes(MERGE.map((c) => ({ hash: c.hash, parents: c.parents })));
  assert.equal(h.rows.length, 4);
  assert.deepEqual(h.rows.map((r) => r.lane), lanes.rows);
  assert.equal(h.width, 2);
  assert.deepEqual(h.rows.map((r) => r.lane.col), [0, 0, 1, 0]);
  assert.deepEqual(h.rows[0].lane.outs, [1]);
  assert.deepEqual(h.rows[3].lane.ins, [1]);
  assert.deepEqual(h.rows.map((r) => r.message), ["merge feature", "main work", "feature work", "root"]);
  assert.deepEqual(h.rows.map((r) => r.meta), ["a41c9e2 · 12 min ago", "5be02c7 · 40 min ago", "7f3d210 · 2 h ago", "c19a4f0 · 3 d ago"]);
  assert.deepEqual(h.rows.map((r) => r.short), ["a41c9e2", "5be02c7", "7f3d210", "c19a4f0"]);
});

test("AC-GIT-8 the HEAD commit has the filled dot, every other the muted ring", () => {
  const h = m.historyModel({ commits: MERGE, snap: SNAP, hasMore: false, now: NOW, selected: null });
  assert.deepEqual(h.rows.map((r) => r.dot), ["head", "ring", "ring", "ring"]);
  const old = m.historyModel({ commits: MERGE, snap: { ...SNAP, head: H3 }, hasMore: false, now: NOW, selected: null });
  assert.deepEqual(old.rows.map((r) => r.dot), ["ring", "ring", "head", "ring"]);
});

test("AC-GIT-8 a commit with no date shows the hash alone; the selected row is marked", () => {
  const h = m.historyModel({ commits: [commit(H, [], "x", null)], snap: SNAP, hasMore: false, now: NOW, selected: H });
  assert.equal(h.rows[0].meta, "a41c9e2");
  assert.equal(h.rows[0].selected, true);
  const other = m.historyModel({ commits: MERGE, snap: SNAP, hasMore: false, now: NOW, selected: H3 });
  assert.deepEqual(other.rows.map((r) => r.selected), [false, false, true, false]);
});

test("AC-GIT-8 ref chips: the current branch first with the count of the others; a tag alone; none -> null", () => {
  const refs = [
    { full: "refs/heads/main", name: "main", kind: "local", sha: H, current: true },
    { full: "refs/remotes/origin/main", name: "origin/main", kind: "remote", sha: H, current: false },
    { full: "refs/tags/v1", name: "v1", kind: "tag", sha: H2, current: false },
  ];
  const h = m.historyModel({ commits: MERGE, snap: { ...SNAP, refs }, hasMore: false, now: NOW, selected: null });
  assert.deepEqual(h.rows[0].chip, { label: "main", kind: "local", current: true, more: 1 });
  assert.deepEqual(h.rows[1].chip, { label: "v1", kind: "tag", current: false, more: 0 });
  assert.equal(h.rows[2].chip, null);
});

test("AC-GIT-8 a detached HEAD gets a 'HEAD' chip on its commit", () => {
  const snap = { ...SNAP, branch: null, upstream: null, refs: [{ full: "refs/heads/main", name: "main", kind: "local", sha: H2, current: false }] };
  const h = m.historyModel({ commits: MERGE, snap, hasMore: false, now: NOW, selected: null });
  assert.equal(h.rows[0].chip.label, "HEAD");
  assert.equal(h.rows[0].dot, "head");
});

test("AC-GIT-8 the last row is 'Load more' when there is more history, else 'Start of history'", () => {
  const more = m.historyModel({ commits: MERGE, snap: SNAP, hasMore: true, now: NOW, selected: null });
  assert.deepEqual(more.footer, { kind: "more", text: "Load more" });
  const end = m.historyModel({ commits: MERGE, snap: SNAP, hasMore: false, now: NOW, selected: null });
  assert.deepEqual(end.footer, { kind: "end", text: "Start of history" });
});

test("AC-GIT-8 no commit yet: no row, no footer, 'No commits yet'", () => {
  const h = m.historyModel({ commits: [], snap: { ...SNAP, head: null, upstream: null }, hasMore: false, now: NOW, selected: null });
  assert.deepEqual(h.rows, []);
  assert.equal(h.footer, null);
  assert.equal(h.empty, "No commits yet");
});

test("AC-GIT-8 a linear history is one lane with a dot per row", () => {
  const linear = [commit(H, [H2], "a"), commit(H2, [H3], "b"), commit(H3, [], "c")];
  const h = m.historyModel({ commits: linear, snap: SNAP, hasMore: false, now: NOW, selected: null });
  assert.equal(h.width, 1);
  assert.deepEqual(h.rows.map((r) => r.lane.col), [0, 0, 0]);
  assert.deepEqual(h.rows.map((r) => r.lane.down), [true, true, false]);
});

// ---- AC-GIT-9: the detail card ----

const FILES = [
  { path: "SPEC.md", from: null, status: "modified", add: 2, del: 2 },
  { path: "src/new.js", from: null, status: "added", add: 48, del: 0 },
  { path: "old.js", from: null, status: "deleted", add: 0, del: 7 },
  { path: "b.js", from: "a.js", status: "renamed", add: 0, del: 0 },
  { path: "img.png", from: null, status: "modified", add: null, del: null },
];

test("AC-GIT-9 the card shows title, hash, author, age and the file count; files show the mark and +N −N", () => {
  const d = m.detailModel({ commit: commit(H, [H2], "docs: mark T3 done", NOW - 12 * MIN), files: FILES, count: 5, now: NOW, open: null });
  assert.equal(d.title, "docs: mark T3 done");
  assert.equal(d.hash, H);
  assert.equal(d.short, "a41c9e2");
  assert.equal(d.meta, "a41c9e2 · Ander · 12 min ago · 5 files");
  assert.deepEqual(d.files.map((f) => [f.path, f.name, f.mark, f.add, f.del]), [
    ["SPEC.md", "SPEC.md", "M", "+2", "−2"], ["src/new.js", "new.js", "A", "+48", ""], ["old.js", "old.js", "D", "", "−7"],
    ["b.js", "b.js", "R", "", ""], ["img.png", "img.png", "M", "", ""]]);
  assert.deepEqual(d.hints, ["↵ Open diff", "⌘C Copy hash", "⌘↵ Send to agent"]);
});

test("AC-GIT-9 the meta says '1 file' for one file and counts all files, not only the shown ones", () => {
  const one = m.detailModel({ commit: commit(H, [], "x", NOW), files: [FILES[0]], count: 1, now: NOW, open: null });
  assert.match(one.meta, /· 1 file$/);
  const many = m.detailModel({ commit: commit(H, [], "x", NOW), files: FILES.slice(0, 2), count: 700, now: NOW, open: null });
  assert.match(many.meta, /· 700 files$/);
});

test("AC-GIT-9 ↵ opens the selected file row to its unified diff inside the card; the other rows stay closed", () => {
  const body = { hunks: [{ oldStart: 1, oldCount: 1, newStart: 1, newCount: 1, section: "", lines: [
    { kind: "del", old: 1, new: null, text: "two" }, { kind: "add", old: null, new: 1, text: "TWO" }] }] };
  const d = m.detailModel({ commit: commit(H, [], "x", NOW), files: FILES.slice(0, 2), count: 2, now: NOW, open: { path: "SPEC.md", body } });
  assert.deepEqual(d.files.map((f) => f.open), [true, false]);
  assert.equal(d.files[1].rows, null);
  assert.ok(Array.isArray(d.files[0].rows) && d.files[0].rows.length === 3, "hunk, del, add");
  assert.equal(d.files[0].rows[0].type, "hunk");
});

test("AC-GIT-9 ↵ again on the open file closes it; ↵ on another file moves the open one", () => {
  assert.equal(m.nextOpen(null, "a.js"), "a.js");
  assert.equal(m.nextOpen("a.js", "a.js"), null);
  assert.equal(m.nextOpen("a.js", "b.js"), "b.js");
});

test("AC-GIT-9 diff rows: each row is its kind with its text; the look is in the view (AC-B4-DIFF-1, 2), not in the model", () => {
  const body = { hunks: [{ oldStart: 3, oldCount: 3, newStart: 3, newCount: 3, section: "fn", lines: [
    { kind: "context", old: 3, new: 3, text: "keep" }, { kind: "del", old: 4, new: null, text: "old" },
    { kind: "add", old: null, new: 4, text: "new" }, { kind: "context", old: 5, new: 5, text: "tail" }] }] };
  const rows = m.diffRowsOf(body);
  const at = (kind) => rows.find((r) => r.kind === kind || r.type === kind);
  assert.equal(at("hunk").type, "hunk");
  assert.equal(at("add").text, "new");
  assert.equal(at("del").text, "old");
});

test("AC-GIT-9 diff rows of a binary or empty body are one notice row; a capped body adds the count", () => {
  assert.deepEqual(m.diffRowsOf({ notice: "Binary file, no preview" }), [{ type: "notice", text: "Binary file, no preview" }]);
  const lines = [{ kind: "add", old: null, new: 1, text: "x" }];
  const capped = m.diffRowsOf({ hunks: [{ oldStart: 0, oldCount: 0, newStart: 1, newCount: 1, section: "", lines }], more: 2500 });
  assert.deepEqual(capped.at(-1), { type: "notice", text: "Showing the first 2000 of 2500 lines" });
});

test("AC-GIT-9 ⌘C copies the full hash of the selected commit; nothing selected copies nothing", () => {
  assert.equal(m.hashText(commit(H, [], "x")), H);
  assert.equal(m.hashText(null), "");
  assert.doesNotMatch(m.hashText(commit(H, [], "x")), /\s/);
});

// ---- Git edge cases: the state model ----

test("Git edge cases: no folder, not a repo, error with Retry, loading, and old rows stay while loading", () => {
  assert.deepEqual(m.gitState({ folder: null, read: null, loading: false }), { kind: "no-folder", text: "No folder for this space" });
  assert.deepEqual(m.gitState({ folder: "/fake/r", read: { state: "norepo" }, loading: false }), { kind: "no-repo", text: "Not a git repository" });
  const err = m.gitState({ folder: "/fake/r", read: { state: "error", error: "fatal: bad object" }, loading: false });
  assert.equal(err.kind, "error");
  assert.equal(err.text, "fatal: bad object");
  assert.equal(err.action, "Retry");
  assert.deepEqual(m.gitState({ folder: "/fake/r", read: null, loading: true }), { kind: "loading", text: "Loading…" });
  assert.equal(m.gitState({ folder: "/fake/r", read: { state: "ready" }, loading: true }).kind, "ready");
  assert.equal(m.gitState({ folder: "/fake/r", read: { state: "ready" }, loading: false }).kind, "ready");
});

// ---- AC-MOD-5 plan (the send itself is in critical-git-send.test.js) ----

test("AC-MOD-5 the Git send plan is the hash alone: no '@', no newline, at most one trailing space", () => {
  const claude = { address: "t1", program: { key: "claude", name: "claude" } };
  const p = m.sendPlan({ commit: commit(H, [], "x"), agent: claude, space: { id: "s" } });
  assert.equal(p.ok, true);
  assert.match(p.text, /^[0-9a-f]{40} ?$/);
  assert.equal(p.text.trim(), H);
  assert.equal(p.address, "t1");
  assert.equal(p.name, "claude");
});
