// AC-WT-6 [critical: data]: Files when a worktree is picked. An unsaved edit asks before Files goes to the new worktree; Save writes the old
// file of the old worktree and never the file of the same path in the new one; and a click inside a module, which gives the focus to no
// terminal, keeps the picked place. The real mod over real git and real files (tests/support/worktrees-kit.js): every check compares the
// bytes of every worktree. The tests named "control" use no pick. Written from .spec/worktrees-spec.md only.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { EDITED, addRepo, button, cleanTemps, find, focus, focusModule, neverLeaves, open, pin, press, shownNow, shows, snapshot, textIn, until,
  walk } from "./support/worktrees-kit.js";
import { during } from "./support/live-cx.js";

after(cleanTemps);

const MINE = "my unsaved text\n";
const openFiles = (t, options) => open(t, { mods: ["files"], ...options });
const editor = (app) => walk(app.render("files")).find((n) => n.kind === "editor")?.arg ?? null;
const asks = (app) => Boolean(find(app, "files", "files-ask"));
async function click(app, id) {
  press(app, "files", await button(app, "files", id));
  await app.quiet();
}

// The file of `tag`, the worktree shown, is open with an edit that is not saved.
async function edit(app, tag) {
  const onDisk = textIn(app.trees[tag], EDITED);
  await click(app, `file-${EDITED}`);
  await until(app, () => editor(app)?.value() === onDisk, `the file of ${tag} in the preview`);
  await click(app, "files-edit");
  const state = editor(app);
  state.set_value(MINE);
  during(app.views.files.cx, (c) => state.fire("change", {}, c));
  await app.quiet();
  assert.equal(editor(app).value(), MINE);
}

// Only the edited file of `tag` changed since `before`, and it holds the edit.
function savedOnly(app, tag, before) {
  const want = structuredClone(before);
  want.trees[tag].files[EDITED] = Buffer.from(MINE);
  assertSame(app, want, `the edit is in ${tag} and nowhere else`);
  assert.deepEqual(app.saves, [join(app.trees[tag], EDITED)], "one write");
}
// Buffers that went through a copy are plain byte arrays.
const plain = (value) => JSON.stringify(value, (_key, v) => (v instanceof Uint8Array ? Buffer.from(v).toString("latin1") : v?.type === "Buffer" ? Buffer.from(v.data).toString("latin1") : v));
const assertSame = (app, want, why) => assert.equal(plain(snapshot(app)), plain(want), why);
function nothingSaved(app, before, why) {
  assert.deepEqual(app.saves, [], `${why}: no write`);
  assertSame(app, before, `${why}: no byte changed`);
}

// ---- Controls ----

for (const tag of ["main", "linked"]) {
  test(`AC-WT-6 control, no pick: with the pane in ${tag}, Save writes the file of ${tag} only`, async (t) => {
    const app = await openFiles(t, { pane: tag }), before = snapshot(app);
    await edit(app, tag);
    nothingSaved(app, before, "before Save");
    await click(app, "files-save");
    savedOnly(app, tag, before);
  });
}

// ---- The picked worktree is the one that is drawn and written ----

for (const count of [2, 3]) {
  test(`AC-WT-6 linked picked, of ${count} worktrees: Files lists it, and Save writes its file only`, async (t) => {
    const app = await openFiles(t, { count }), before = snapshot(app);
    pin(app, "linked");
    await shows(app, "linked");
    await edit(app, "linked");
    await click(app, "files-save");
    savedOnly(app, "linked", before);
  });
}

test("AC-WT-6 linked picked: New file makes the file in linked only", async (t) => {
  const app = await openFiles(t), before = snapshot(app);
  pin(app, "linked");
  await shows(app, "linked");
  await click(app, "files-new");
  const row = find(app, "files", "files-new-row"), input = walk(row).find((n) => n.kind === "input").arg;
  input.set_value("made.txt");
  during(app.views.files.cx, (c) => input.fire("submit", {}, c));
  await app.quiet();
  const want = structuredClone(before);
  want.trees.linked.files["made.txt"] = Buffer.from("");
  assert.equal(textIn(app.trees.linked, "made.txt"), "");
  assert.deepEqual(app.saves, [join(app.trees.linked, "made.txt")]);
  for (const tag of ["main", "third"]) assert.equal(plain(snapshot(app).trees[tag]), plain(want.trees[tag]), tag);
});

// ---- An unsaved edit and a pick ----

const CHANGES = [
  { what: "linked is picked", start: null, from: "main", pinTo: "linked", to: "linked" },
  { what: "the pick moves to the third", start: "linked", from: "linked", pinTo: "third", to: "third" },
  { what: "the pick ends", start: "linked", from: "linked", pinTo: null, to: "main" },
];
// The press that picks is a click in a module, so at that moment the focus has no terminal.
const FOCUS = [{ where: "in the terminal", go: () => {} }, { where: "in the module", go: (app) => focusModule(app.trees.main) }];

for (const { what, start, from, pinTo, to } of CHANGES) {
  // An edit in `from` that is not saved, and then the change of the pick.
  const changed = async (t, go = () => {}) => {
    const app = await openFiles(t);
    if (start) { pin(app, start); await shows(app, start); }
    await edit(app, from);
    const before = snapshot(app);
    go(app);
    pin(app, pinTo);
    return { app, before };
  };

  for (const { where, go } of FOCUS) {
    test(`AC-WT-6 ${what} over an unsaved edit of ${from}, with the focus ${where}: Files asks and stays; Save writes the file of ${from} only, then ${to} is drawn`, async (t) => {
      const { app, before } = await changed(t, go);
      await until(app, () => asks(app), "the question");
      assert.deepEqual(shownNow(app), { files: from }, "the old worktree stays until the answer");
      assert.equal(editor(app).value(), MINE, "the edit is kept");
      // Time alone answers nothing.
      await app.advance(25000);
      assert.ok(asks(app));
      nothingSaved(app, before, "before the answer");
      await click(app, "files-ask-save");
      savedOnly(app, from, before);
      await shows(app, to);
      savedOnly(app, from, before);
      assert.ok(!asks(app));
    });
  }

  test(`AC-WT-6 ${what} over an unsaved edit of ${from}: Discard writes nothing and ${to} is drawn, with its own file`, async (t) => {
    const { app, before } = await changed(t);
    await until(app, () => asks(app), "the question");
    await click(app, "files-ask-discard");
    await shows(app, to);
    nothingSaved(app, before, "Discard");
    await click(app, `file-${EDITED}`);
    await until(app, () => editor(app)?.value() === textIn(app.trees[to], EDITED), `the file of ${to}`);
    nothingSaved(app, before, "after it");
  });

  test(`AC-WT-6 ${what} over an unsaved edit of ${from}: after Cancel the edit stays, and Save writes the file of ${from} only`, async (t) => {
    const { app, before } = await changed(t);
    await until(app, () => asks(app), "the question");
    await click(app, "files-ask-cancel");
    for (let i = 0; i < 3; i++) { assert.deepEqual(shownNow(app), { files: from }); await app.quiet(); }
    assert.equal(editor(app).value(), MINE);
    nothingSaved(app, before, "Cancel");
    await click(app, "files-save");
    savedOnly(app, from, before);
  });

  test(`AC-WT-6 ${what} and the Save of the preview of ${from} is pressed before the next draw: it writes the file of ${from} only`, async (t) => {
    const app = await openFiles(t);
    if (start) { pin(app, start); await shows(app, start); }
    await edit(app, from);
    const save = await button(app, "files", "files-save"), before = snapshot(app);
    pin(app, pinTo);
    press(app, "files", save);
    await app.quiet();
    savedOnly(app, from, before);
    await shows(app, to);
    savedOnly(app, from, before);
  });
}

// ---- The focus moves with a pick ----

const KEEPS = [
  { how: "a click inside a module, with main as the folder of the space", go: (app) => focusModule(app.trees.main) },
  { how: "a click inside a module, with a folder outside the repo as the folder of the space", go: (app) => focusModule(app.base) },
  { how: "cd src in the pane of main", go: (app) => focus(join(app.trees.main, "src")) },
  { how: "another pane, in the third worktree", go: (app) => focus(app.trees.third, { pane: "p2" }) },
];
for (const { how, go } of KEEPS) {
  test(`AC-WT-6 linked picked and ${how}: linked stays drawn, an unsaved edit asks nothing, and Save writes the file of linked only`, async (t) => {
    const app = await openFiles(t), before = snapshot(app);
    pin(app, "linked");
    await shows(app, "linked");
    await edit(app, "linked");
    go(app);
    await neverLeaves(app, "linked", { always: true });
    assert.ok(!asks(app), "no question");
    assert.equal(editor(app).value(), MINE);
    await click(app, "files-save");
    savedOnly(app, "linked", before);
  });
}

test("AC-WT-6 linked picked and the focus goes to a terminal in another repo: Files follows it and Save writes there only", async (t) => {
  const app = await openFiles(t, { count: 2 });
  addRepo(app, "other");
  const before = snapshot(app);
  pin(app, "linked");
  await shows(app, "linked");
  focus(app.trees.other, { pane: "p2" });
  await shows(app, "other");
  await edit(app, "other");
  await click(app, "files-save");
  savedOnly(app, "other", before);
  // Back in the repo the pick is used again.
  focus(join(app.trees.main, "src"));
  await shows(app, "linked");
});
