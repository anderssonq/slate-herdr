// The requests Git runs from its render: a row of its right-click menu and an open request of another module. Herdr starts the task of
// cx.spawn() inside the render that calls it, where cx.notify() throws; the other kits start it later, so they do not show that.
import { open, focus, until, state } from "./support/worktrees-kit.js";
import { scratchDir } from "./support/repo-kit.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

async function history(t) {
  const app = await open(t, { count: 1, mods: ["git"] });
  const dir = scratchDir("sh-tasks-");
  git(dir, "init", "-q", "-b", "main");
  for (const text of ["one", "two"]) {
    writeFileSync(join(dir, "a.txt"), `${text}\n`);
    if (text === "two") writeFileSync(join(dir, "only.txt"), "new\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", text);
  }
  focus(dir);
  const { view, cx } = app.views.git, { render } = view;
  const root = git(dir, "rev-parse", "--show-toplevel");
  await until(app, () => { app.render("git"); return view.read?.root === root && view.detail?.files; }, "the history");
  await app.quiet();
  let drawing = false;
  view.render = (c) => { drawing = true; try { return render.call(view, c); } finally { drawing = false; } };
  cx.notify = () => { if (drawing) throw new Error("cx.notify() is not allowed during the `render` phase"); };
  cx.spawn = (task) => { try { return Promise.resolve(task(cx)).catch((e) => { app.errors.push(e); }); } catch (e) { app.errors.push(e); return Promise.resolve(); } };
  const draw = async () => { app.render("git"); await app.advance(1); await app.quiet(); };
  return { app, view, draw, head: git(dir, "rev-parse", "HEAD"), first: git(dir, "rev-parse", "HEAD~1") };
}

test("a row of the right-click menu of Git runs once, after the render that finds its request", async (t) => {
  const { app, view, draw, head } = await history(t);
  state.shared["slate-herdr.menu"] = { id: "m1", at: Date.now(), mod: "sh-git", op: "branch-at", target: { commit: head } };
  await draw();
  assert.deepEqual([view.gate.card?.action, app.errors], ["branch-at", []]);
  view.gate.cancel();
  await draw();
  assert.equal(view.gate.card, null, "the request does not run again");
});

test("an open request for a commit selects it and shows its files, after the render that finds it", async (t) => {
  const { app, view, draw, head, first } = await history(t);
  assert.equal(view.selected, head);
  state.shared["slate-herdr.open"] = { id: "o1", at: Date.now(), module: "git", commit: first };
  await draw();
  assert.deepEqual([view.selected, view.detail?.files?.map((f) => f.path), app.errors], [first, ["a.txt"], []]);
});

test("two renders before the task starts run the row once, and a folder change in between runs nothing in the other repo", async (t) => {
  const { app, view, draw, head } = await history(t);
  const ask = (id) => { state.shared["slate-herdr.menu"] = { id, at: Date.now(), mod: "sh-git", op: "branch-at", target: { commit: head, root: view.read.root } }; };
  let cards = 0;
  const { ask: show } = view.gate;
  view.gate.ask = (...args) => { cards++; return show.apply(view.gate, args); };
  ask("m2");
  app.render("git");
  app.render("git");
  await draw();
  assert.deepEqual([cards, view.gate.card?.action, app.errors], [1, "branch-at", []]);
  view.gate.cancel();
  const other = scratchDir("sh-tasks-other-");
  git(other, "init", "-q", "-b", "main");
  git(other, "commit", "-q", "--allow-empty", "-m", "base");
  state.toasts.length = 0;
  ask("m3");
  state.shared["slate-herdr.open"] = { id: "o2", at: Date.now(), module: "git", commit: head };
  app.render("git");
  focus(other);
  await draw();
  await draw();
  assert.equal(view.read?.root, git(other, "rev-parse", "--show-toplevel"), "the other repo is read");
  // The menu says so once; the open request ended with its folder, so it says nothing.
  assert.deepEqual(state.toasts.map((toast) => toast.title), ["That menu was opened in another repo. Nothing was done."]);
  assert.deepEqual([cards, view.gate.card, app.errors], [1, null, []]);
});

test("an open request while the history of a file is shown gives the whole history back and selects the commit", async (t) => {
  const { app, view, draw, head, first } = await history(t);
  state.shared["slate-herdr.open"] = { id: "o3", at: Date.now(), module: "git", historyOf: join(view.read.root, "only.txt") };
  await draw();
  assert.equal(view.fileLog?.path, "only.txt", "the history of a file that only the last commit has");
  state.shared["slate-herdr.open"] = { id: "o4", at: Date.now(), module: "git", commit: first };
  await draw();
  assert.deepEqual([view.fileLog, view.selected, app.errors], [null, first, []]);
  assert.notEqual(head, first);
});
