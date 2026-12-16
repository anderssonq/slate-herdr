// AC-WT-7 [critical: data]: the left sidebar (sh-side), which owns the list, and the stored pick. It clears the pick at init (shared values are
// on disk: an old one would send a write to a worktree nobody picked today), never picks one itself, ends the pick of a worktree that is
// gone, and runs only git reads.
// The real sidebar over real git (tests/support/worktrees-kit.js), with the kit's clock: it does not matter if the sidebar waits with cx.sleep or
// cx.timer. What a test looks at is what the sidebar stored under the pin key, its notices, the log of its commands and the bytes of every
// worktree. Written from .spec/worktrees-spec.md only.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { state, LIST_KEY, PIN_KEY, addRepo, assertNothing, cleanTemps, focus, focusModule, isGit, isGitRead, isList, isThere, open, pin, removeFolder, snapshot,
  unlink } from "./support/worktrees-kit.js";

after(cleanTemps);

const openSidebar = (t, options) => open(t, { mods: ["side"], ...options });
const listStored = () => state.shared[LIST_KEY] ?? null;

// `seconds` pass, with a draw at each one, as a notify would make.
async function pass(app, seconds) {
  for (let i = 0; i < seconds; i++) { app.render("side"); await app.advance(1000); }
}
// Time passes until `check` holds: at most three reads of 15 s.
async function comes(app, check, what) {
  for (let i = 0; i < 48; i++) {
    if (check()) return;
    await pass(app, 1);
  }
  assert.fail(`never came: ${what}; stored list: ${JSON.stringify(listStored())}; pick: ${JSON.stringify(app.pin())}`);
}
const paths = () => (listStored()?.trees ?? []).map((tree) => tree.path).sort();
const treesOf = (app) => Object.entries(app.trees).filter(([tag]) => tag !== "other" && tag !== "inner").map(([, dir]) => dir).sort();
const listed = (app) => comes(app, () => JSON.stringify(paths()) === JSON.stringify(treesOf(app)), "the list of every worktree");

// The sidebar runs, its list is stored, and then a person picks `tag`.
async function picked(t, tag, options) {
  const app = await openSidebar(t, options);
  await listed(app);
  pin(app, tag);
  return app;
}
const notices = (app, tag = "linked") => state.toasts.filter((n) => `${n.title}\n${n.body ?? ""}`.includes(`${basename(app.trees[tag])} was removed`));

// Every value the sidebar stored is null, or the pick that was there: it never picks.
function neverPicked(app, path = null) {
  for (const value of app.pinsStored()) assert.ok(value === null || (path !== null && value.path === path), `the sidebar stored ${JSON.stringify(value)}`);
}
function onlyReads(app, from = 0) {
  const other = app.calls.slice(from).filter(({ cmd, args }) => isGit(cmd, args) && !isGitRead(cmd, args));
  assert.deepEqual(other.map(({ args }) => args), [], "only git reads");
  assert.deepEqual(app.writes(from), [], "no write command");
  assert.deepEqual(app.saves, [], "no file is written");
}

// ---- The pick at init ----

const STORED = [
  ["of a worktree that is there", (app) => ({ path: app.trees.linked, roots: Object.values(app.trees), not: [] })],
  ["of a worktree that is gone", (app) => ({ path: "/gone/tree", roots: [app.trees.main, "/gone/tree"], not: [] })],
  ["that is broken", () => "junk"],
];
for (const [what, value] of STORED) {
  test(`AC-WT-7 a stored pick ${what} is null as soon as the sidebar starts, and stays null`, async (t) => {
    const app = await openSidebar(t, { mods: [], seed: (a) => ({ [PIN_KEY]: value(a) }) });
    assert.notEqual(app.pin(), null, "the fixture: a pick is stored");
    await app.mount("side");
    assert.equal(app.pin(), null, "cleared in init, before any read");
    await pass(app, 35);
    assert.equal(app.pin(), null);
    assert.deepEqual(state.toasts, [], "nothing was removed today");
    neverPicked(app);
    onlyReads(app);
  });
}

test("AC-WT-7 while Herdr only checks the mod, the stored pick is not touched", async (t) => {
  const app = await openSidebar(t, { mods: [], checking: true, seed: (a) => ({ [PIN_KEY]: { path: a.trees.linked, roots: Object.values(a.trees), not: [] } }) });
  const was = app.pin();
  await app.mount("side");
  await app.advance(1000);
  assert.deepEqual(app.pin(), was);
  assert.deepEqual(app.pinsStored(), []);
});

// ---- It never picks, and it only reads ----

for (const count of [1, 2, 3]) {
  test(`AC-WT-7 with ${count} worktree(s) and no pick, the sidebar reads the worktrees, picks none over a minute of moves, and changes no byte`, async (t) => {
    const app = await openSidebar(t, { count }), before = snapshot(app);
    await comes(app, () => app.calls.some(({ cmd, args }) => isList(cmd, args)), "a read of the worktrees");
    if (count > 1) await listed(app);
    for (const [tag, dir] of Object.entries(app.trees)) {
      focus(join(dir, "src"), { pane: `p-${tag}` });
      await pass(app, 17);
    }
    focusModule(app.trees.main);
    await pass(app, 17);
    assert.equal(app.pin(), null);
    neverPicked(app);
    onlyReads(app);
    await assertNothing(app, before, 0, "a minute of reads");
  });
}

test("AC-WT-7 work in a worktree that is not shown does not pick it", async (t) => {
  const app = await openSidebar(t);
  await listed(app);
  writeFileSync(join(app.trees.third, "agent.txt"), "an agent was here\n");
  app.git("-C", app.trees.linked, "commit", "-q", "-m", "an agent's commit");
  const before = snapshot(app), from = app.calls.length;
  await pass(app, 35);
  assert.equal(app.pin(), null);
  neverPicked(app);
  await assertNothing(app, before, from, "the reads");
});

test("AC-WT-7 with a pick, the sidebar keeps its path over moves of the focus, and changes no byte", async (t) => {
  const app = await picked(t, "linked"), before = snapshot(app), from = app.calls.length;
  for (const go of [() => focus(join(app.trees.main, "src")), () => focus(app.trees.third, { pane: "p2" }), () => focus(app.trees.linked, { pane: "p3" }), () => focusModule(app.trees.main)]) {
    go();
    await pass(app, 17);
    assert.equal(app.pin()?.path, app.trees.linked);
  }
  assert.ok(app.calls.slice(from).some(({ cmd, args }) => isList(cmd, args)), "the worktrees were read again");
  assert.deepEqual(state.toasts, []);
  neverPicked(app, app.trees.linked);
  onlyReads(app, from);
  await assertNothing(app, before, from, "the reads");
});

// ---- What the pick covers is kept up to date ----

// Where a module looks from `cwd` with the pick that is stored now.
async function placeOf(app, cwd) {
  const lib = await import("../lib/worktrees.js");
  return lib.placeOf({ cwd, on: null }, app.pin()).cwd;
}

test("AC-WT-7 a worktree that is made after the pick becomes one of its roots: the path stays, and a pane there keeps the pick", async (t) => {
  const app = await picked(t, "linked", { count: 2 }), made = join(app.base, "made later");
  app.git("worktree", "add", "-q", "-b", "later", made);
  await comes(app, () => app.pin()?.roots?.includes(made), "the new root");
  assert.equal(app.pin().path, app.trees.linked);
  assert.equal(await placeOf(app, join(made, "src")), app.trees.linked);
  neverPicked(app, app.trees.linked);
});

test("AC-WT-7 the focus goes to another repo inside main: the pick stays for the repo and no longer covers that folder", async (t) => {
  const app = await picked(t, "linked", { count: 2 }), inner = addRepo(app, "inner"), before = snapshot(app), from = app.calls.length;
  focus(inner, { pane: "p2" });
  await comes(app, () => app.pin()?.not?.includes(inner), "the other repo in `not`");
  assert.equal(await placeOf(app, join(inner, "src")), join(inner, "src"), "a write from there stays there");
  assert.equal(await placeOf(app, app.trees.main), app.trees.linked);
  assert.equal(app.pin().path, app.trees.linked);
  assert.deepEqual(state.toasts, []);
  neverPicked(app, app.trees.linked);
  await assertNothing(app, before, from, "the reads");
});

test("AC-WT-7 the focus goes to another repo: its list does not name the picked worktree, and that is no removal", async (t) => {
  const app = await picked(t, "linked", { count: 2 }), other = addRepo(app, "other");
  focus(other, { pane: "p2" });
  await pass(app, 35);
  assert.deepEqual(state.toasts, [], "nothing was removed");
  assert.equal(app.pin()?.path, app.trees.linked);
  assert.equal(await placeOf(app, other), other, "the other repo is followed");
  focus(app.trees.main);
  await pass(app, 17);
  assert.equal(app.pin()?.path, app.trees.linked);
  neverPicked(app, app.trees.linked);
});

// ---- The picked worktree is gone ----

const gitRemove = (app) => app.git("worktree", "remove", "--force", "--force", app.trees.linked);
const GONE = [
  { what: "removed by git", options: { count: 2 }, remove: gitRemove },
  { what: "removed by git, of 3 worktrees", options: {}, remove: gitRemove },
  { what: "its folder deleted", options: {}, remove: (app) => removeFolder(app, "linked") },
  { what: "its folder deleted while it is locked, so git still lists it", options: { locked: true }, remove: (app) => removeFolder(app, "linked") },
  { what: "nested in main, with no .git any more", options: { count: 2, nested: true }, remove: (app) => unlink(app, "linked") },
  { what: "nested in main and locked, with no .git any more", options: { nested: true, locked: true }, remove: (app) => unlink(app, "linked") },
  { what: "its folder deleted, with the pane inside it", options: { pane: "linked", sub: "src" }, remove: (app) => removeFolder(app, "linked") },
];
for (const { what, options, remove } of GONE) {
  test(`AC-WT-7 the picked worktree is gone (${what}): the pick becomes null with exactly one notice, and nothing is written`, async (t) => {
    const app = await picked(t, "linked", options);
    remove(app);
    assert.ok(!isThere(app, "linked"));
    const before = snapshot(app), from = app.calls.length;
    await comes(app, () => app.pin() === null, "the end of the pick");
    await app.quiet();
    assert.equal(notices(app).length, 1, `one notice names the folder: ${JSON.stringify(state.toasts)}`);
    focus(app.trees.main);
    await pass(app, 35);
    assert.equal(app.pin(), null, "it does not come back");
    assert.equal(notices(app).length, 1, "later reads say nothing more");
    neverPicked(app, app.trees.linked);
    onlyReads(app, from);
    await assertNothing(app, before, from, "the end of the pick");
  });
}

test("AC-WT-7 another worktree is gone, not the picked one: the pick stays and there is no notice", async (t) => {
  const app = await picked(t, "linked");
  app.git("worktree", "remove", "--force", app.trees.third);
  await comes(app, () => listStored()?.trees?.length === 2, "the new list");
  await pass(app, 17);
  assert.equal(app.pin()?.path, app.trees.linked);
  assert.deepEqual(state.toasts, []);
});

// No answer is not a removal.
const FAILS = [
  { what: "the list exits 128", match: isList, how: "128" }, { what: "the list does not run", match: isList, how: "reject" },
  { what: "no git command runs", match: isGit, how: "reject" },
];
for (const { what, match, how } of FAILS) {
  for (const locked of [false, true]) {
    test(`AC-WT-7 ${what} while the picked${locked ? ", locked" : ""} worktree is on disk: the pick stays and there is no notice`, async (t) => {
      const app = await picked(t, "linked", { locked }), mend = app.fail(match, how), from = app.calls.length;
      await pass(app, 35);
      assert.ok(app.calls.slice(from).some(({ cmd, args }) => isList(cmd, args)), "a read was tried");
      assert.equal(app.pin()?.path, app.trees.linked);
      mend();
      await pass(app, 35);
      assert.equal(app.pin()?.path, app.trees.linked);
      assert.deepEqual(state.toasts, []);
      neverPicked(app, app.trees.linked);
    });
  }
}

// ---- The person picks while a read runs ----

// The space list of the sidebar asks --show-toplevel too; only the read of the worktrees asks the git dir with it.
const isDirs = (cmd, args) => isGit(cmd, args) && args.includes("--show-toplevel") && args.includes("--absolute-git-dir");
const HOLDS = [{ what: "the list", match: isList }, { what: "the read of the folder after the list", match: isDirs }];
const PRESSES = [
  { what: "ends the pick", start: "linked", to: null }, { what: "moves the pick to the third worktree", start: "linked", to: "third" }, { what: "picks linked", start: null, to: "linked" },
];
for (const { what: held, match } of HOLDS) {
  for (const { what, start, to } of PRESSES) {
    test(`AC-WT-7 a person ${what} while ${held} is held: the end of that read does not bring back the old pick`, async (t) => {
      const app = await picked(t, start);
      // The read that is held has news for the pick: a new root.
      app.git("worktree", "add", "-q", "-b", "later", join(app.base, "made later"));
      const hold = app.hold(match);
      await pass(app, 17);
      assert.ok(hold.started > 0, "a read is held");
      pin(app, to);
      hold.release();
      const want = to && app.trees[to];
      await app.quiet();
      assert.equal(app.pin()?.path ?? null, want, "right after the read");
      await pass(app, 35);
      assert.equal(app.pin()?.path ?? null, want, "and later");
      assert.deepEqual(state.toasts, []);
    });
  }

  test(`AC-WT-7 the picked worktree is gone and a person picks the third one while ${held} is held: the new pick stays`, async (t) => {
    const app = await picked(t, "linked");
    rmSync(app.trees.linked, { recursive: true, force: true });
    const hold = app.hold(match);
    await pass(app, 17);
    assert.ok(hold.started > 0, "a read is held");
    pin(app, "third");
    hold.release();
    await app.quiet();
    assert.equal(app.pin()?.path, app.trees.third);
    await pass(app, 35);
    assert.equal(app.pin()?.path, app.trees.third);
  });
}
