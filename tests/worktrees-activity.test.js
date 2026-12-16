// What the rail says of the worktrees (AC-WT-9, 11) and the Review of one in Git (AC-WT-10). The real mods over real git.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { state, LIST_KEY, EDITED, cleanTemps, findById, focus, open, pin, texts, until } from "./support/worktrees-kit.js";

after(cleanTemps);

const treeOf = (app, tag) => state.shared[LIST_KEY]?.trees.find((tree) => tree.path === app.trees[tag]);
const dot = (app) => Boolean(findById(app.render("rail"), "rail-worktrees"));
// One more read of the rail, to its end.
async function pass(app, ms = 16000) {
  await app.advance(ms);
}
async function rail(t) {
  const app = await open(t, { mods: ["rail", "side"] });
  await until(app, () => treeOf(app, "linked")?.count != null && treeOf(app, "third")?.count != null, "the counts");
  return app;
}

test("the first read is no activity; an edit in another worktree is, with the same number of files too", async (t) => {
  const app = await rail(t);
  for (const tag of ["main", "linked", "third"]) assert.equal(treeOf(app, tag).active, false, tag);
  assert.equal(dot(app), false);
  const was = treeOf(app, "linked").count;
  writeFileSync(join(app.trees.linked, EDITED), "one more\nline\nthan before\nand another\n");
  await pass(app);
  assert.equal(treeOf(app, "linked").count, was);
  assert.equal(treeOf(app, "linked").active, true);
  assert.equal(treeOf(app, "third").active, false);
  assert.equal(dot(app), true);
});

test("an edit in the worktree shown is no activity, and looking at a changed one ends its mark", async (t) => {
  const app = await rail(t);
  writeFileSync(join(app.trees.main, EDITED), "main again\n");
  writeFileSync(join(app.trees.linked, EDITED), "linked again\n");
  await pass(app);
  assert.equal(treeOf(app, "main").active, false);
  assert.equal(treeOf(app, "linked").active, true);
  pin(app, "linked");
  assert.equal(dot(app), false, "it is the one on screen");
  await pass(app);
  assert.equal(treeOf(app, "linked").active, false);
  pin(app, null);
  await pass(app);
  assert.equal(treeOf(app, "linked").active, false);
});

test("the pane goes to the changed worktree: the dot goes in the same draw", async (t) => {
  const app = await rail(t);
  writeFileSync(join(app.trees.linked, EDITED), "linked again\n");
  await pass(app);
  assert.equal(dot(app), true);
  focus(app.trees.linked);
  assert.equal(dot(app), false);
});

test("a commit of a worktree is counted over its base", async (t) => {
  const app = await rail(t);
  const was = treeOf(app, "linked").ahead;
  app.git("-C", app.trees.linked, "commit", "-q", "-am", "work");
  await pass(app);
  assert.equal(treeOf(app, "linked").ahead, was + 1);
  assert.equal(treeOf(app, "main").ahead, 0);
  assert.equal(treeOf(app, "linked").active, true);
});

test("Review: Git goes to the worktree and shows what its HEAD adds to main", async (t) => {
  const app = await open(t, { mods: ["git"] });
  app.git("-C", app.trees.linked, "commit", "-q", "-am", "work of the agent");
  pin(app, "linked");
  state.shared["slate-herdr.open"] = { id: "w1", at: Date.now(), module: "git", review: app.trees.linked };
  const tree = await until(app, () => { const x = app.render("git"); return texts(x).some((text) => / adds to main/.test(text)) && x; }, "the comparison");
  assert.ok(texts(tree).some((text) => text.startsWith("What ") && text.endsWith(" adds to main")));
});
