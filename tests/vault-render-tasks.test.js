// A note asked by another module while the open note has unsaved edits. Vault reads the request in its render, where Herdr refuses
// cx.notify(): the question (Save, Discard, Cancel) must come from that same render, with no redraw asked inside it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";
import { realHost } from "./support/real-host.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Vault on a real folder with two notes. In a render cx.notify() throws and a task starts at once, as in Herdr.
async function vaultApp(t) {
  const k = await b2kit(), base = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-vrender-"))), vault = join(base, "vault");
  t.after(() => rmSync(base, { recursive: true, force: true }));
  mkdirSync(vault);
  for (const name of ["Alpha", "Beta"]) writeFileSync(join(vault, `${name}.md`), `text of ${name}\n`);
  const host = realHost({ root: base });
  for (const name of ["exec", "readTextFile", "writeTextFile"]) k.state[name] = (...args) => host[name](...args);
  k.state.shared["herdsidian.vault"] = vault;
  k.world.spaces = [{ id: "s1", name: "api", active: true, folder: base }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: base };
  const { default: Vault } = await import("../mods/sh-vault/main.js");
  const view = new Vault(), cx = k.cx(), errors = [];
  let drawing = false;
  cx.notify = () => { if (drawing) throw new Error("cx.notify() is not allowed during the render phase"); };
  cx.spawn = (task) => { const run = (async () => task(cx))(); run.catch((e) => { errors.push(String(e?.message ?? e)); }); return run; };
  during(cx, (c) => view.init({}, c));
  const app = { k, view, cx, errors, vault, tree: null };
  app.draw = () => { drawing = true; try { app.tree = during(cx, (c) => view.render(c)); } finally { drawing = false; } };
  app.press = (find) => {
    const node = k.walk(app.tree).find(find);
    assert.ok(node && k.handlerOf(node), "the button is drawn");
    during(cx, (c) => k.handlerOf(node)({}, c));
  };
  app.until = async (done, what) => {
    for (const end = Date.now() + 5000; !done(); await sleep(20)) { assert.ok(Date.now() < end, `never came: ${what}`); app.draw(); }
  };
  app.ask = (id, name) => { k.state.shared["slate-herdr.open"] = { id, at: Date.now(), module: "vault", path: join(vault, `${name}.md`), line: 1 }; };
  await app.until(() => k.texts(app.tree ?? {}).includes("Alpha"), "the notes");
  return app;
}

test("a note asked by another module while the open one has unsaved edits: the same render asks, and Discard opens it", async (t) => {
  const app = await vaultApp(t), { k, view, errors } = app;
  app.ask("v1", "Alpha");
  await app.until(() => view.note === "Alpha.md", "Alpha");
  during(app.cx, (c) => { view.toggleEdit(c); view.editor.type("unsaved edit", c); });
  app.ask("v2", "Beta");
  app.draw();
  assert.ok(k.texts(app.tree).includes("Discard"), `the question is drawn: ${k.texts(app.tree)}`);
  assert.deepEqual([view.note, view.text], ["Alpha.md", "unsaved edit"]);
  app.press((n) => k.handlerOf(n) && k.texts(n).includes("Discard"));
  await app.until(() => view.note === "Beta.md", "Beta");
  assert.equal(view.text, "text of Beta\n");
  assert.equal(readFileSync(join(app.vault, "Alpha.md"), "utf8"), "text of Alpha\n", "nothing was written");
  assert.deepEqual(errors, []);
});
