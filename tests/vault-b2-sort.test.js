// Wave B2, Vault sort (AC-B2-VLT-8; Q-B2-3: Obsidian's order when workspace.json names one, else Modified newest first).
// Contract fixed here for the code author (mods/sh-vault/vault-model.js, pure, no herdr import):
//   SORT_KEY = "slate-herdr.vault.sort"          (shared() key; absent = no own choice)
//   SORT_ORDERS = [{ id, label }] in this order: alphabetical "Name A to Z", alphabeticalReverse "Name Z to A", byModifiedTime "Modified (newest first)",
//     byModifiedTimeReverse "Modified (oldest first)", byCreatedTime "Created (newest first)", byCreatedTimeReverse "Created (oldest first)"
//     (the ids are Herdsidian's lib/note-order.js orders).
//   effectiveOrder(stored, obsidian) -> a known order id: stored when it is one, else obsidian when it is one, else "byModifiedTime".
// vault-source.js readOrder: a workspace.json that names no order (or no file) gives "none", NOT "alphabetical"; `.obsidian/workspace.json` is never written.
// main.js: the Sort Button (id "vault-sort", ghost icon-only) is in the Notes section header. It opens a popup of mod "sh-vault" whose items are
//   { id: "sort-<order id>", label, checked } for the six orders (checked = the effective order). The row posts one request (op = the item id); the
//   module stores the id with setShared(SORT_KEY, <order id>) and lists the tree again in that order.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { realHost } from "./support/real-host.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const model = () => load("mods/sh-vault/vault-model.js");
const IDS = ["alphabetical", "alphabeticalReverse", "byModifiedTime", "byModifiedTimeReverse", "byCreatedTime", "byCreatedTimeReverse"];
const LABELS = ["Name A to Z", "Name Z to A", "Modified (newest first)", "Modified (oldest first)", "Created (newest first)", "Created (oldest first)"];

// ---- pure ----

test("AC-B2-VLT-8 the Sort menu offers the six orders, with these words and these ids, in this order", async () => {
  const { SORT_ORDERS, SORT_KEY } = await model();
  assert.equal(SORT_KEY, "slate-herdr.vault.sort");
  assert.deepEqual(SORT_ORDERS.map((o) => o.id), IDS);
  assert.deepEqual(SORT_ORDERS.map((o) => o.label), LABELS);
});

test("AC-B2-VLT-8 each order is one of Herdsidian's note-order.js orders and sorts the way its words say", async () => {
  const { SORT_ORDERS } = await model();
  const { sortEntries } = await load("lib/note-order.js");
  const entries = ["Alpha.md", "Beta.md", "Gamma.md"].map((name) => ({ name, dir: false }));
  const times = new Map([["Alpha.md", { created: 5, modified: 2 }], ["Beta.md", { created: 1, modified: 3 }], ["Gamma.md", { created: 9, modified: 1 }]]);
  const want = {
    alphabetical: ["Alpha", "Beta", "Gamma"], alphabeticalReverse: ["Gamma", "Beta", "Alpha"],
    byModifiedTime: ["Beta", "Alpha", "Gamma"], byModifiedTimeReverse: ["Gamma", "Alpha", "Beta"],
    byCreatedTime: ["Gamma", "Alpha", "Beta"], byCreatedTimeReverse: ["Beta", "Alpha", "Gamma"],
  };
  for (const { id } of SORT_ORDERS) assert.deepEqual(sortEntries(entries, id, times).map((e) => e.name.replace(/\.md$/, "")), want[id], id);
});

test("AC-B2-VLT-8 (Q-B2-3) effectiveOrder: the own choice, else Obsidian's, else Modified newest first", async () => {
  const { effectiveOrder } = await model();
  assert.equal(effectiveOrder("alphabetical", "byCreatedTime"), "alphabetical", "the own choice wins");
  assert.equal(effectiveOrder("byCreatedTimeReverse", null), "byCreatedTimeReverse");
  assert.equal(effectiveOrder(undefined, "byCreatedTime"), "byCreatedTime", "Obsidian's order when there is no own choice");
  assert.equal(effectiveOrder(null, "alphabeticalReverse"), "alphabeticalReverse");
  assert.equal(effectiveOrder(undefined, "alphabetical"), "alphabetical", "Obsidian that says A to Z is an order, not 'none'");
  assert.equal(effectiveOrder(undefined, null), "byModifiedTime", "the default");
  assert.equal(effectiveOrder(undefined, undefined), "byModifiedTime");
  assert.equal(effectiveOrder(null, null), "byModifiedTime");
});

test("AC-B2-VLT-8 effectiveOrder ignores an unknown or damaged stored value and an unknown Obsidian value", async () => {
  const { effectiveOrder } = await model();
  for (const bad of ["bogus", "", 5, {}, [], "ALPHABETICAL"]) {
    assert.equal(effectiveOrder(bad, "alphabeticalReverse"), "alphabeticalReverse", JSON.stringify(bad));
    assert.equal(effectiveOrder(bad, bad), "byModifiedTime", JSON.stringify(bad));
  }
});

// ---- the module: a real scratch vault; Alpha was changed at 2000 s, Beta at 3000 s, Gamma at 1000 s ----

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bases = [];
after(() => { for (const b of bases) rmSync(b, { recursive: true, force: true }); });
const MENU_KEY = "slate-herdr.menu";
const SORT = "slate-herdr.vault.sort";
const explorer = (sortOrder) => JSON.stringify({ main: { children: [{ type: "file-explorer", state: { sortOrder } }] } });

async function boot({ workspace = null, stored } = {}) {
  const { b2kit } = await load("tests/support/b2-kit.js");
  const k = await b2kit();
  const base = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-vb2-")));
  bases.push(base);
  const vault = join(base, "vault");
  mkdirSync(vault);
  for (const [name, secs] of [["Alpha.md", 2000], ["Beta.md", 3000], ["Gamma.md", 1000]]) {
    writeFileSync(join(vault, name), `text of ${name}\n`);
    utimesSync(join(vault, name), secs, secs);
  }
  if (workspace !== null) { mkdirSync(join(vault, ".obsidian")); writeFileSync(join(vault, ".obsidian", "workspace.json"), workspace); }
  const host = realHost({ root: base });
  k.state.exec = (cmd, args = [], opts = {}) => {
    k.counts.exec++; k.counts.execCalls.push([cmd, args]);
    if (cmd === "sh" && String(args[1]).includes("XDG_STATE_HOME")) return Promise.resolve({ code: 0, stdout: join(base, "state"), stderr: "" });
    return host.exec(cmd, args, opts);
  };
  k.state.readTextFile = async (p) => { k.counts.reads.push(p); return host.readTextFile(p); };
  k.state.writeTextFile = async (p, text, expected) => { k.counts.writes.push([p, text, expected]); return host.writeTextFile(p, text, expected); };
  k.state.shared["herdsidian.vault"] = vault;
  if (stored !== undefined) k.state.shared[SORT] = stored;
  k.world.spaces = [{ id: "s1", name: "api", active: true, folder: join(base, "proj") }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: join(base, "proj") };
  return { k, base, vault };
}

async function mount(k, want) {
  const { default: Vault } = await load("mods/sh-vault/main.js");
  const view = new Vault();
  const cx = k.cx();
  view.init({}, cx);
  const m = { k, view, cx, tree: null };
  m.draw = () => (m.tree = view.render(cx));
  m.rows = () => k.walk(m.tree).map((n) => n.nodeId ?? "").filter((id) => /^note-.*\.md$/.test(id)).map((id) => id.slice(5, -3));
  m.settle = async (done, ms = 4000) => {
    const end = Date.now() + ms;
    for (;;) {
      m.draw();
      if (done(m)) return true;
      if (Date.now() > end) return false;
      await sleep(25);
    }
  };
  m.node = (id) => k.walk(m.tree).find((n) => n.nodeId === id) ?? null;
  const ok = await m.settle((x) => JSON.stringify(x.rows()) === JSON.stringify(want));
  assert.ok(ok, `the notes are listed in the order ${want.join(", ")}; got ${m.rows().join(", ")}`);
  return m;
}

test("AC-B2-VLT-8 (Q-B2-3) no own choice and no workspace.json: Modified, newest first", async () => {
  const { k } = await boot();
  await mount(k, ["Beta", "Alpha", "Gamma"]);
});

test("AC-B2-VLT-8 (Q-B2-3) a workspace.json that names no order is the same as none: Modified, newest first", async () => {
  const { k } = await boot({ workspace: JSON.stringify({ main: { children: [] } }) });
  await mount(k, ["Beta", "Alpha", "Gamma"]);
});

test("AC-B2-VLT-8 (Q-B2-3) Obsidian's order is used when workspace.json names one: Z to A, and A to Z (which is an order, not 'none')", async () => {
  const reverse = await boot({ workspace: explorer("alphabeticalReverse") });
  await mount(reverse.k, ["Gamma", "Beta", "Alpha"]);
  const az = await boot({ workspace: explorer("alphabetical") });
  await mount(az.k, ["Alpha", "Beta", "Gamma"]);
  const oldest = await boot({ workspace: explorer("byModifiedTimeReverse") });
  await mount(oldest.k, ["Gamma", "Alpha", "Beta"]);
});

test("AC-B2-VLT-8 the own choice (kept in shared) wins over Obsidian's order; a damaged stored value is ignored", async () => {
  const own = await boot({ workspace: explorer("alphabeticalReverse"), stored: "byModifiedTimeReverse" });
  await mount(own.k, ["Gamma", "Alpha", "Beta"]);
  const bad = await boot({ workspace: explorer("alphabeticalReverse"), stored: "bogus" });
  await mount(bad.k, ["Gamma", "Beta", "Alpha"]);
});

test("AC-B2-VLT-8 the Sort button in the Notes header opens a popup with the six orders and a check on the one in use (the default: Modified newest first)", async () => {
  const { k } = await boot();
  const m = await mount(k, ["Beta", "Alpha", "Gamma"]);
  const button = m.node("vault-sort");
  assert.ok(button, "Sort button");
  assert.ok(k.walk(m.node("notes")).includes(button), "inside the Notes section header");
  k.press(button, { position: { x: 300, y: 60 } }, m.cx);
  assert.equal(k.state.overlays.length, 1);
  const { spec } = k.state.overlays[0];
  assert.equal(spec.mod, "sh-vault");
  assert.equal(spec.kind, "popup");
  assert.deepEqual(spec.props.menu.items.map((i) => [i.id, i.label, Boolean(i.checked)]), IDS.map((id, i) => [`sort-${id}`, LABELS[i], id === "byModifiedTime"]));
});

test("AC-B2-VLT-8 a pick stores the order, lists the tree again in it and keeps it for the next start; workspace.json is never written", async () => {
  const workspace = explorer("alphabeticalReverse");
  const { k, vault } = await boot({ workspace });
  const m = await mount(k, ["Gamma", "Beta", "Alpha"]);
  k.press(m.node("vault-sort"), { position: { x: 300, y: 60 } }, m.cx);
  const overlay = k.state.overlays[0];
  const { MenuPopup } = await load("lib/menu-view.js");
  const popupCx = k.cx();
  const tree = MenuPopup.render(k.t, false, { overlay: overlay.id, menu: overlay.spec.props.menu }, popupCx);
  assert.equal(overlay.spec.props.menu.items.find((i) => i.checked).id, "sort-alphabeticalReverse", "Obsidian's order is the one checked");
  k.press(k.walk(tree).find((n) => n.nodeId === "menu-sort-byModifiedTimeReverse"), {}, popupCx);
  assert.equal(k.state.shared[MENU_KEY].op, "sort-byModifiedTimeReverse");
  assert.ok(await m.settle((x) => JSON.stringify(x.rows()) === JSON.stringify(["Gamma", "Alpha", "Beta"])), `reloaded in the new order; got ${m.rows().join(", ")}`);
  assert.equal(k.state.shared[SORT], "byModifiedTimeReverse", "the choice is kept in shared");
  assert.equal(readFileSync(join(vault, ".obsidian", "workspace.json"), "utf8"), workspace, "workspace.json is untouched");
  assert.deepEqual(k.counts.writes.filter(([p]) => p.includes(".obsidian")), [], "no write under .obsidian");
  const again = await mount(k, ["Gamma", "Alpha", "Beta"]);
  assert.ok(again, "a new copy of the module (a restart) shows the kept order");
  k.press(again.node("vault-sort"), { position: { x: 300, y: 60 } }, again.cx);
  assert.equal(k.state.overlays.at(-1).spec.props.menu.items.find((i) => i.checked).id, "sort-byModifiedTimeReverse");
});

test("AC-B2-VLT-8 folders stay first and A to Z whatever the order; only the notes follow it", async () => {
  const { k, vault } = await boot();
  mkdirSync(join(vault, "Zed"));
  writeFileSync(join(vault, "Zed", "In.md"), "x\n");
  mkdirSync(join(vault, "Ant"));
  writeFileSync(join(vault, "Ant", "In.md"), "x\n");
  const m = await mount(k, ["Beta", "Alpha", "Gamma"]);
  const order = k.walk(m.tree).map((n) => n.nodeId ?? "");
  const at = (id) => order.indexOf(id);
  assert.ok(at("note-Ant") >= 0 && at("note-Ant") < at("note-Zed") && at("note-Zed") < at("note-Beta.md"), `folders first, A to Z; order: ${order.filter((i) => i.startsWith("note-")).join(", ")}`);
});
