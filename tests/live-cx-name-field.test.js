// The name fields of Vault and Files. Herdr releases what a view made when that view closes ("this input state has been released and can no
// longer be rendered"), and the copies of a mod share one runtime: a field kept in module memory must not outlive the copy that made it.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { boot, cleanup } from "./support/files-b2-harness.js";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";

after(cleanup);

// The rules of Herdr for a field: made by the view whose call runs, dead with it, never made during a render, and an error once it is dead.
const host = { view: null, drawing: false, fields: [] };
await b2kit();
const base = globalThis.__herdsidianStubs["gpui-base"];
const plainNew = base.InputState.new, plainInput = base.Input.new;
base.InputState = { new: (opts) => {
  if (host.drawing) throw new Error("InputState.new(...) cannot run during render");
  const field = plainNew(opts), by = host.view;
  const guarded = new Proxy(field, { get(target, key) {
    if (key === "dead" || key === "then") return host.fields.find((f) => f.field === guarded)?.dead;
    if (key === "release") return () => { const f = host.fields.find((x) => x.field === guarded), was = !f.dead; f.dead = true; return was; };
    if (guarded.dead) throw new Error("this input state has been released");
    return target[key];
  } });
  host.fields.push({ field: guarded, by, dead: false });
  return guarded;
} };
base.Input = { new: (model) => {
  if (model?.dead) throw new Error("this input state has been released and can no longer be rendered");
  return plainInput(model);
} };

const { default: Vault } = await import("../mods/sh-vault/main.js");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function vaults() {
  const k = await b2kit();
  k.state.shared["herdsidian.vault"] = "/vault";
  const errors = [];
  const open = () => {
    const view = new Vault(), cx = k.cx();
    const as = (fn) => { const before = host.view; host.view = view; try { return fn(); } finally { host.view = before; } };
    cx.spawn = (task) => Promise.resolve().then(() => as(() => task(cx))).catch((e) => { errors.push(e); });
    // A task belongs to the view that started it and ends with it.
    let closed = false;
    cx.sleep = () => (closed ? new Promise(() => {}) : sleep(0).then(() => (closed ? new Promise(() => {}) : undefined)));
    as(() => during(cx, (c) => view.init({}, c)));
    const m = { view, tree: null };
    m.draw = () => { host.drawing = true; try { return (m.tree = as(() => during(cx, (c) => view.render(c)))); } finally { host.drawing = false; } };
    m.node = (id) => k.walk(m.tree).find((n) => n.nodeId === id) ?? null;
    m.press = (id) => { as(() => during(cx, (c) => k.handlerOf(m.node(id))({}, c))); m.draw(); };
    m.close = async () => { closed = true; for (const f of host.fields) if (f.by === view) f.dead = true; await view.close?.(); };
    m.draw();
    return m;
  };
  return { k, open, errors };
}

test("Vault: New note opens its prompt after the copy that opened one before has closed", async () => {
  const { open, errors } = await vaults();
  const first = open();
  first.press("vault-new");
  assert.ok(first.node("vault-name-prompt"));
  await first.close();
  const second = open();
  second.press("vault-new");
  assert.ok(second.node("vault-name-prompt"), "the prompt is drawn");
  second.view.nameInput.set_value("Fresh");
  await sleep(10);
  assert.deepEqual(errors, []);
});

test("Vault: a prompt goes with the copy that made it, and the copy that stays draws on", async () => {
  const { open, errors } = await vaults();
  const stays = open(), goes = open();
  goes.press("vault-new");
  await goes.close();
  stays.draw();
  assert.equal(stays.node("vault-name-prompt"), null);
  stays.press("vault-new");
  assert.ok(stays.node("vault-name-prompt"));
  await sleep(10);
  assert.deepEqual(errors, []);
});

test("Vault: closing a copy that did not make the prompt leaves it open with what was typed", async () => {
  const { open } = await vaults();
  const goes = open(), stays = open();
  stays.press("vault-new");
  stays.view.nameInput.set_value("typed");
  await goes.close();
  stays.draw();
  assert.ok(stays.node("vault-name-prompt"));
  assert.equal(stays.view.nameInput.value(), "typed");
});

test("Vault: New note from the menu (taken during a render) makes no field in that render", async () => {
  const { k, open, errors } = await vaults();
  const m = open();
  const { menuRequest } = await import("../lib/menu.js");
  k.state.shared["slate-herdr.menu"] = menuRequest({ mod: "sh-vault", op: "new-note", target: { path: "", kind: "root" }, now: Date.now() });
  m.draw();
  await sleep(10);
  m.draw();
  assert.ok(m.node("vault-name-prompt"));
  assert.deepEqual(errors, []);
});

test("Files: New file and Rename from the menu open again after the copy that made their field has closed", async () => {
  const first = await boot({ files: { "a.js": "a\n" } });
  const ask = async (h, op, target) => {
    const { menuRequest } = await import("../lib/menu.js");
    h.state.shared["slate-herdr.menu"] = menuRequest({ mod: "sh-files", op, target, now: Date.now() });
    h.draw();
    await sleep(60);
    h.draw();
    return h.nodes().find((n) => n.kind === "input");
  };
  assert.ok(await ask(first, "new-file", { path: "", dir: true }));
  for (const f of host.fields) f.dead = true;
  await first.view.close();
  const second = await boot({ files: { "a.js": "a\n" } });
  assert.ok(await ask(second, "new-file", { path: "", dir: true }), "New file");
  for (const f of host.fields) f.dead = true;
  await second.view.close();
  const third = await boot({ files: { "a.js": "a\n" } });
  const field = await ask(third, "rename", { path: "a.js", dir: false });
  assert.equal(field?.arg.value(), "a.js", "Rename");
});
