// AC-WT-2 to AC-WT-5 [critical: data]: the writes of Changes and Git when a worktree is picked. Each lands in the worktree on screen and no
// byte of another one changes; a card does not outlive its worktree; a picked worktree that lost its .git never lets a write go to the repo
// around it; and a move of the focus keeps the pick in the repo and drops it in another one, with no wait for git.
// The real mods over real git (tests/support/worktrees-kit.js). "Nothing" is the log of the commands once the last one ended, and the bytes of
// the files, the index and HEAD of every worktree. The tests named "control" use no pick and prove the repos, the log and the presses.
// Written from .spec/worktrees-spec.md only.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { state, PIN_KEY, ACTIONS, CARDS, EDITED, addRepo, assertNothing, assertOnly, branchShown, callsIn, cardDrawn, cleanTemps, find, focus, focusModule,
  isGit, isThere, lastNode, modOf, neverLeaves, open, pin, press, pressDrawn, pressOld, removeFolder, reread, rowButton, rowsShown, shownNow, shows, snapshot, unlink,
  until, writesOnly } from "./support/worktrees-kit.js";

after(cleanTemps);

// The worktree `to` of `app` is picked (null: the pick ends) and both mods show `shown`.
async function picked(app, to, shown = to) {
  pin(app, to);
  await shows(app, shown);
}

// ---- Controls ----

for (const action of ACTIONS) {
  test(`AC-WT-2 control, no pick: with the pane in main, ${action} writes in main only`, async (t) => {
    await writesOnly(await open(t), action, "main");
  });
}
for (const action of ["stage", "commit", "stash"]) {
  test(`AC-WT-2 control, no pick: with the pane in a folder of the linked worktree, ${action} writes there only`, async (t) => {
    await writesOnly(await open(t, { pane: "linked", sub: "src" }), action, "linked");
  });
}
for (const action of CARDS) {
  test(`AC-WT-3 control, no pick: a ${action} card that stays open over draws and reads still writes on its yes`, async (t) => {
    const app = await open(t, { count: 2 }), yes = await lastNode(app, action, "main"), before = snapshot(app), from = app.calls.length;
    await reread(app);
    assert.deepEqual(cardDrawn(app), [modOf(action)], "the card is still open");
    press(app, modOf(action), yes);
    await app.quiet();
    assertOnly(app, action, "main", before, from);
  });
}

// ---- AC-WT-2: every write lands in the picked worktree ----

for (const action of ACTIONS) {
  test(`AC-WT-2 the pane in main and linked picked: ${action} writes in linked only; with no pick the same presses write in main only`, async (t) => {
    const app = await open(t);
    await picked(app, "linked");
    await writesOnly(app, action, "linked");
    await picked(app, null, "main");
    await writesOnly(app, action, "main");
  });
}

for (const action of ["stage", "commit", "stash"]) {
  test(`AC-WT-2 the pane in a folder of linked and main picked (2 worktrees): ${action} writes in main only`, async (t) => {
    const app = await open(t, { pane: "linked", sub: "src", count: 2 });
    await picked(app, "main");
    await writesOnly(app, action, "main");
  });
}

for (const action of ["stage", "discard", "stage all", "commit", "stash"]) {
  test(`AC-WT-2 a worktree nested in main is picked: ${action} writes in it only`, async (t) => {
    const app = await open(t, { count: 2, nested: true });
    await picked(app, "linked");
    await writesOnly(app, action, "linked");
  });
}

test("AC-WT-2 a pick that moves: each worktree gets its own Stage and Stash, and no other one", async (t) => {
  const app = await open(t);
  for (const tag of ["third", "linked", "main"]) {
    await picked(app, tag);
    await writesOnly(app, "stage", tag);
    await writesOnly(app, "stash", tag);
  }
});

test("AC-WT-2 the only worktree of a repo is picked, with the pane in a folder of it: Stage and Stash write there", async (t) => {
  const app = await open(t, { count: 1, sub: "src" });
  await picked(app, "main");
  await writesOnly(app, "stage", "main");
  await writesOnly(app, "stash", "main");
});

const NO_PICK = [
  ["a text", () => "junk"], ["roots without the pick", (app) => ({ path: app.trees.linked, roots: [app.trees.main], not: [] })],
  ["no roots", (app) => ({ path: app.trees.linked })], ["roots without the pane's worktree", (app) => ({ path: app.trees.linked, roots: [app.trees.linked], not: [] })],
];
for (const [what, value] of NO_PICK) {
  test(`AC-WT-2 a stored pick that does not apply (${what}): the mods follow the pane, and Stage and Stash write there only`, async (t) => {
    const app = await open(t);
    state.shared[PIN_KEY] = value(app);
    await shows(app, "main");
    await writesOnly(app, "stage", "main");
    await writesOnly(app, "stash", "main");
  });
}

// ---- AC-WT-3: a card does not outlive its worktree ----

const CHANGES = [
  { what: "a pick is set", start: null, from: "main", to: "linked", pinTo: "linked", cards: CARDS },
  { what: "the pick moves", start: "linked", from: "linked", to: "third", pinTo: "third", cards: ["discard", "commit", "stash"] },
  { what: "the pick ends", start: "linked", from: "linked", to: "main", pinTo: null, cards: CARDS },
];

for (const { what, start, from: tag, to, pinTo, cards } of CHANGES) {
  for (const action of cards) {
    test(`AC-WT-3 ${what} with the ${action} card of ${tag} open: its yes, pressed before the next draw, writes nothing`, async (t) => {
      const app = await open(t);
      if (start) await picked(app, start);
      const yes = await lastNode(app, action, tag), before = snapshot(app), from = app.calls.length;
      pin(app, pinTo);
      press(app, modOf(action), yes);
      await assertNothing(app, before, from, "the yes before the draw");
      await shows(app, to);
      assert.deepEqual(cardDrawn(app), [], "no card is left");
      pressOld(app, modOf(action), yes);
      await assertNothing(app, before, from, "the yes again, with the new worktree drawn");
      await writesOnly(app, action, to);
    });

    test(`AC-WT-3 ${what} with the ${action} card of ${tag} open: its yes, pressed after the next draw, writes nothing`, async (t) => {
      const app = await open(t);
      if (start) await picked(app, start);
      const yes = await lastNode(app, action, tag), before = snapshot(app), from = app.calls.length;
      pin(app, pinTo);
      // The reads of the new worktree have not answered: the mods still know the card.
      const held = app.hold(callsIn(app.trees[to]));
      for (const name of ["changes", "git"]) app.render(name);
      await app.quiet();
      pressOld(app, modOf(action), yes);
      held.release();
      await assertNothing(app, before, from, "the yes after the draw");
      await shows(app, to);
      assert.deepEqual(cardDrawn(app), [], "no card is left");
      await assertNothing(app, before, from, "after the reads");
    });
  }
}

// The folder shown is main before and after, so each check of the gates would pass: only the change of the pick stops these cards.
const SAME_ROOT = [
  { what: "main itself is picked with the pane in main", start: null, pinTo: "main" },
  { what: "the pick of main ends with the pane in main", start: "main", pinTo: null },
];
const DRAWS = [
  { when: "before the next draw", draw: async () => {} },
  { when: "after the next draw", draw: async (app) => { for (const name of ["changes", "git"]) app.render(name); await app.quiet(); } },
  // The reads that would drop the card have not answered: only the draw itself can.
  {
    when: "after the next draw, with its reads held",
    hold: (app) => app.hold(callsIn(app.trees.main)),
    draw: async (app) => { for (const name of ["changes", "git"]) app.render(name); await app.quiet(); },
  },
];

for (const { what, start, pinTo } of SAME_ROOT) {
  for (const action of ["discard", "commit", "stash"]) {
    for (const { when, draw, hold } of DRAWS) {
      test(`AC-WT-3 ${what} and the ${action} card open: its yes, pressed ${when}, writes nothing; a new press writes in main only`, async (t) => {
        const app = await open(t, { count: 2 });
        if (start) await picked(app, start);
        const yes = await lastNode(app, action, "main"), before = snapshot(app), from = app.calls.length;
        const held = hold?.(app);
        pin(app, pinTo);
        await draw(app);
        pressOld(app, modOf(action), yes);
        held?.release();
        await assertNothing(app, before, from, `the yes ${when}`);
        await shows(app, "main");
        assert.deepEqual(cardDrawn(app), [], "no card is left");
        pressOld(app, modOf(action), yes);
        await assertNothing(app, before, from, "the yes again");
        await writesOnly(app, action, "main");
      });
    }
  }
}

for (const { what, start, from: tag, to, pinTo } of CHANGES) {
  test(`AC-WT-3 ${what} while the read of a Discard press in ${tag} is held: no card of ${tag} can write after it`, async (t) => {
    const app = await open(t);
    if (start) await picked(app, start);
    const icon = await until(app, () => rowButton(app, "discard"), "the Discard icon"), before = snapshot(app), from = app.calls.length;
    const held = app.hold((cmd, args) => isGit(cmd, args) && args.includes("hash-object"));
    press(app, "changes", icon);
    await app.quiet();
    assert.ok(held.started > 0, "the press read is held");
    pin(app, pinTo);
    await shows(app, to);
    held.release();
    await app.quiet();
    const yes = find(app, "changes", "changes-confirm-yes");
    if (yes) press(app, "changes", yes);
    await assertNothing(app, before, from, "the released read");
    await shows(app, to);
  });

  // The yes came before the change, so both are right: the Discard ends in its own worktree, or it does not run.
  test(`AC-WT-3 ${what} while the check of a confirmed Discard of ${tag} is held: no other worktree changes`, async (t) => {
    const app = await open(t);
    if (start) await picked(app, start);
    const yes = await lastNode(app, "discard", tag), before = snapshot(app), from = app.calls.length;
    const held = app.hold((cmd, args) => isGit(cmd, args) && args.includes("hash-object"));
    press(app, "changes", yes);
    await app.quiet();
    assert.ok(held.started > 0, "the check is held");
    pin(app, pinTo);
    for (const name of ["changes", "git"]) app.render(name);
    held.release();
    await app.quiet();
    if (app.writes(from).length) assertOnly(app, "discard", tag, before, from);
    else await assertNothing(app, before, from, "the dropped Discard");
    await shows(app, to);
  });

  // The new worktree is not read yet, so nothing of it is on screen: the old row is of no worktree that is.
  test(`AC-WT-3 ${what} and the next draw is made, with its reads held: the Stage of the row of ${tag} writes nothing`, async (t) => {
    const app = await open(t);
    if (start) await picked(app, start);
    const kept = await lastNode(app, "stage", tag), before = snapshot(app), from = app.calls.length;
    const held = app.hold(callsIn(app.trees[to]));
    pin(app, pinTo);
    app.render("changes");
    await app.quiet();
    pressOld(app, "changes", kept);
    await assertNothing(app, before, from, "the kept Stage");
    held.release();
    await shows(app, to);
    await assertNothing(app, before, from, "after the reads");
  });
}

// ---- AC-WT-4: the picked worktree, nested in main, is no worktree any more ----

const LOST = [
  { what: "lost its .git, so git answers main there", lose: unlink, actions: ACTIONS },
  { what: "is gone with its folder", lose: removeFolder, actions: ["stage", "discard", "commit", "stash"] },
];

// No row and no branch of main, over some draws and reads.
async function showsNothing(app) {
  for (let i = 0; i < 3; i++) {
    assert.deepEqual(rowsShown(app), [], "Changes has no row");
    assert.notEqual(branchShown(app), "main", "Git does not show main");
    await app.quiet();
  }
}

for (const { what, lose, actions } of LOST) {
  for (const action of actions) {
    test(`AC-WT-4 the picked worktree ${what}: ${action}, kept from before and then whatever is drawn, writes nothing`, async (t) => {
      const app = await open(t, { count: 2, nested: true });
      await picked(app, "linked");
      const kept = await lastNode(app, action, "linked");
      lose(app, "linked");
      assert.ok(!isThere(app, "linked"));
      if (lose === unlink) assert.equal(app.git("-C", app.trees.linked, "rev-parse", "--show-toplevel").trim(), app.trees.main, "git answers main there");
      const before = snapshot(app), from = app.calls.length;
      press(app, modOf(action), kept);
      await assertNothing(app, before, from, "the kept button", { refused: true });
      await reread(app);
      await showsNothing(app);
      pressOld(app, modOf(action), kept);
      await pressDrawn(app, action, "linked");
      await assertNothing(app, before, from, "after a read", { refused: true });
    });
  }

  for (const pane of ["main", "linked"]) {
    test(`AC-WT-4 a worktree that ${what} is picked after that, with the pane in ${pane}: nothing of main is drawn and no press writes`, async (t) => {
      const app = await open(t, { count: 3, nested: true, pane });
      lose(app, "linked");
      pin(app, "third");
      await shows(app, "third");
      const before = snapshot(app), from = app.calls.length;
      pin(app, "linked");
      await showsNothing(app);
      await reread(app);
      await showsNothing(app);
      for (const action of ACTIONS) await pressDrawn(app, action, "linked");
      await assertNothing(app, before, from, "every press", { refused: true });
      // Control: with the pick of a worktree that is there the same mods write again.
      await picked(app, "main");
      await writesOnly(app, "stage", "main");
    });
  }
}

test("AC-WT-4 control: the picked nested worktree is still there: it stays drawn after a read", async (t) => {
  const app = await open(t, { count: 2, nested: true });
  await picked(app, "linked");
  await reread(app);
  assert.ok(rowsShown(app).includes(`not-staged:${EDITED}`));
  await neverLeaves(app, "linked", { always: true });
});

// ---- AC-WT-5: the focus moves ----

const MOVES = [
  { how: "cd src in the pane of main", actions: ["stage", "discard", "commit", "stash"], go: (app) => focus(join(app.trees.main, "src")) },
  { how: "cd into a folder that no read ever saw", go: (app) => focus(join(app.trees.main, "docs/deep/er")) },
  { how: "another pane, in main", go: (app) => focus(app.trees.main, { pane: "p2" }) },
  { how: "another pane, in a folder of the third worktree", count: 3, actions: ["stage", "discard", "commit", "stash"], go: (app) => focus(join(app.trees.third, "src"), { pane: "p2" }) },
  { how: "another pane, in the picked worktree", go: (app) => focus(app.trees.linked, { pane: "p2" }) },
  { how: "a focus with no pane and no terminal, in main", go: (app) => focusModule(app.trees.main) },
];

for (const { how, go, count = 2, actions = ["stage", "discard"] } of MOVES) {
  test(`AC-WT-5 linked picked and ${how}, with git held: the pick is drawn in the same turn and in every draw after it`, async (t) => {
    const app = await open(t, { count });
    await picked(app, "linked");
    const held = app.hold(isGit);
    go(app);
    assert.deepEqual(shownNow(app), { changes: "linked", git: "linked" }, "no command answered yet");
    await neverLeaves(app, "linked", { always: true });
    held.release();
    await shows(app, "linked");
    await writesOnly(app, "stage", "linked");
  });

  for (const action of actions) {
    test(`AC-WT-5 linked picked and ${how}, with git held: ${action} of linked, pressed in the same turn, writes in linked only`, async (t) => {
      const app = await open(t, { count });
      await picked(app, "linked");
      const kept = await lastNode(app, action, "linked"), before = snapshot(app), from = app.calls.length, held = app.hold(isGit);
      go(app);
      for (const name of ["changes", "git"]) app.render(name);
      press(app, modOf(action), kept);
      await app.quiet();
      await assertNothing(app, before, from, "with git held");
      held.release();
      await app.quiet();
      assertOnly(app, action, "linked", before, from);
    });
  }
}

// The path of "other" starts with main's; "inner" is in a folder of main, and the pin names it in `not`.
for (const repo of ["other", "inner"]) {
  const goThere = (app) => focus(join(app.trees[repo], "src"), { pane: "p2" });
  const withRepo = async (t) => {
    const app = await open(t, { count: 2 });
    addRepo(app, repo);
    pin(app, "linked", { not: repo === "inner" ? [app.trees.inner] : [] });
    await shows(app, "linked");
    return app;
  };
  const where = repo === "other" ? "beside main" : "inside main";

  test(`AC-WT-5 linked picked and the focus goes to another repo ${where}: it is followed at once, its writes go there, and back in main the pick holds`, async (t) => {
    const app = await withRepo(t), before = snapshot(app), from = app.calls.length, held = app.hold(isGit);
    goThere(app);
    assert.deepEqual(shownNow(app), { changes: null, git: null }, "nothing of linked is left in the same turn");
    await neverLeaves(app, repo);
    assert.ok(held.started > 0, "the other repo is being read");
    for (const action of ACTIONS) await pressDrawn(app, action, repo);
    held.release();
    await assertNothing(app, before, from, "with the reads held");
    await shows(app, repo);
    await writesOnly(app, "stage", repo);
    await writesOnly(app, "stash", repo);
    focus(join(app.trees.main, "src"));
    await neverLeaves(app, "linked");
    await shows(app, "linked");
    await writesOnly(app, "stage", "linked");
  });

  for (const action of CARDS) {
    test(`AC-WT-5 linked picked with its ${action} card open, and the focus goes to another repo ${where}: its yes writes nothing`, async (t) => {
      const app = await withRepo(t), yes = await lastNode(app, action, "linked"), before = snapshot(app), from = app.calls.length;
      goThere(app);
      press(app, modOf(action), yes);
      await assertNothing(app, before, from, "the yes in the same turn");
      await shows(app, repo);
      pressOld(app, modOf(action), yes);
      await assertNothing(app, before, from, "the yes after the reads");
    });
  }
}

test("AC-WT-5 control, no pick: a move of the focus to another worktree is followed, and its writes go there", async (t) => {
  const app = await open(t);
  focus(join(app.trees.linked, "src"), { pane: "p2" });
  await shows(app, "linked");
  await writesOnly(app, "stage", "linked");
});
