// What Files does from its render: the rows of its right-click menu, and a file or a line asked by another module. Herdr starts the task of cx.spawn() inside the render that calls it, where cx.notify() and set_selected_range() throw; the other
// kits start it later, so they do not show that.
import { open, state } from "./support/worktrees-kit.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

async function files(t) {
  const app = await open(t, { count: 1, mods: ["files"] });
  writeFileSync(join(app.trees.main, "start.txt"), "one\ntwo\nthree\n");
  const { view, cx } = app.views.files, { render } = view;
  app.render("files");
  await app.advance(500);
  app.render("files");
  assert.ok(view.entries.get("")?.some((e) => e.name === "start.txt"), "the tree is read");
  let drawing = false;
  const inRender = (name) => { if (drawing) throw new Error(`${name} cannot run during render`); };
  view.render = (c) => { drawing = true; try { return render.call(view, c); } finally { drawing = false; } };
  const owners = [];
  cx.spawn = (task, options) => { owners.push(options?.owner); try { return Promise.resolve(task({ ...cx, notify: () => inRender("cx.notify()") })).catch((e) => { app.errors.push(e); }); } catch (e) { app.errors.push(e); return Promise.resolve(); } };
  cx.notify = () => inRender("cx.notify()");
  const draw = async (ms = 50) => { app.render("files"); await app.advance(ms); app.render("files"); await app.quiet(); };
  const post = (op) => { state.shared["slate-herdr.menu"] = { id: `f-${op}`, at: Date.now(), mod: "sh-files", op, target: { path: "start.txt", dir: false } }; };
  const focused = (input) => { let n = 0; input.focus = () => { n++; }; return () => n; };
  return { app, view, draw, post, focused, inRender, owners };
}

for (const [op, field, text] of [["new-file", "nameField", ""], ["new-folder", "nameField", ""], ["rename", "renameField", "start.txt"]]) {
  test(`${op} in the right-click menu of Files gives the keyboard to its name field`, async (t) => {
    const { app, view, draw, post, focused } = await files(t);
    const times = focused(view[field]);
    post(op);
    await draw();
    assert.deepEqual([times(), view[field].value(), app.errors], [1, text, []]);
  });
}

test("a line asked by another module in the file that is open already is selected", async (t) => {
  const { app, view, draw, inRender } = await files(t);
  const ask = (id, line) => { state.shared["slate-herdr.open"] = { id, at: Date.now(), module: "files", path: join(app.trees.main, "start.txt"), line }; };
  ask("l1", 1);
  await draw();
  assert.equal(view.doc?.name, "start.txt");
  const picked = [];
  view.doc.state.set_selected_range = (range) => { inRender("set_selected_range()"); picked.push("one\ntwo\nthree\n".slice(range.start, range.end)); };
  ask("l2", 3);
  await draw();
  assert.deepEqual([picked.map((s) => s.trim()), app.errors], [["three"], []]);
});

test("a file asked by another module opens, and Duplicate starts, with no redraw asked inside the render", async (t) => {
  const { app, view, draw, post, owners } = await files(t);
  state.shared["slate-herdr.open"] = { id: "o1", at: Date.now(), module: "files", path: join(app.trees.main, "start.txt") };
  app.render("files");
  assert.equal(view.doc?.name, "start.txt", "the same render opens it");
  await draw();
  assert.equal(view.doc.loading, false);
  post("duplicate");
  owners.length = 0;
  app.render("files");
  assert.ok(owners.includes(null), "closing Files can not stop the copy half way");
  await draw();
  assert.deepEqual(app.errors, []);
});
