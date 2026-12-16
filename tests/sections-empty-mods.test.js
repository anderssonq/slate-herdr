// The empty sections of the real modules are drawn folded (lib/sections.js foldEmpty) and open when something comes.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { cleanTemps, find, findById, open, press, state, until, walk } from "./support/worktrees-kit.js";

after(cleanTemps);

// The sections drawn with something under their header, by the panels of the stack.
const opened = (tree, ids) => ids.filter((id) => walk(tree).filter((n) => n.kind === "resizable-panel" && findById(n, id))
  .some((panel) => panel.kids[0].kids.length > 1));
const record = (module, collapsed = []) => ({ [`slate-herdr.sections.${module}`]: { v: 1, sizes: {}, collapsed, hidden: [], max: null, before: null, epoch: 0 } });

test("Files: Preview is folded while no file is open, also when it was left open, and a file opens it", async (t) => {
  const app = await open(t, { mods: ["files"], seed: () => record("files") }), ids = ["tree", "preview"];
  assert.deepEqual(opened(app.render("files"), ids), ["tree"]);
  const was = JSON.stringify(state.shared["slate-herdr.sections.files"]);
  press(app, "files", find(app, "files", "file-start.txt"));
  await until(app, () => opened(app.render("files"), ids).length === 2, "Preview open with the file");
  assert.equal(JSON.stringify(state.shared["slate-herdr.sections.files"]), was, "it was open in the record all the time");
});

test("Git: with refs and a selected commit nothing is folded", async (t) => {
  const app = await open(t, { mods: ["git"], seed: () => ({ ...record("git"), "slate-herdr.sections.git": { ...record("git")["slate-herdr.sections.git"], sizes: { history: 300, refs: 200 } } }) }), ids = ["history", "detail", "refs"];
  await until(app, () => opened(app.render("git"), ids).length === 3, "the three sections open");
});

const { default: Subagents } = await import("../mods/sh-subagents/main.js");
const row = (id, kind) => ({ id, state: kind, type: "worker", description: `Task ${id}`, depth: 0, parent: null, known: true, size: 0, activityMs: 1, bornMs: 1 });
const openIn = (rows, stored, selected = null) => {
  const view = new Subagents();
  Object.assign(view, { selected, details: {}, showAll: false, note: null, snap: { kind: "ok", rows, session: { cwd: "/w" }, provider: { name: "Claude" } } });
  view.state = () => ({ snap: view.snap });
  const { sections } = view.model(Date.now(), stored);
  return ["working", "finished", "steps"].filter((id) => !sections.collapsed.includes(id));
};

test("Subagents: Working, Finished and Steps are folded while they have nothing, and open as they were left", () => {
  const all = record("subagents")["slate-herdr.sections.subagents"], closed = { ...all, collapsed: ["finished"] };
  assert.deepEqual(openIn([row("a", "finished")], all), ["finished"]);
  assert.deepEqual(openIn([row("a", "working")], all), ["working"]);
  assert.deepEqual(openIn([row("a", "working"), row("b", "finished")], all, "a"), ["working", "finished", "steps"]);
  assert.deepEqual(openIn([row("a", "working"), row("b", "finished")], closed), ["working"], "closed by the person");
});
