// R26 live cx for the Wave B3 Vault (AC-B3-VLT-4, 6, 8, 9): the Note header buttons (New note, Edit, Send to agent), the Views button of the module header (R58) and the Maximize button run
// with a cx that dies when the handler returns, also while the Note section is collapsed (by its header, or by Maximize on Notes). The contracts are in
// tests/vault-b3.test.js and tests/critical-vault-b3-send.test.js.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { realHost } from "./support/real-host.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });
const KEY = "slate-herdr.sections.vault";
// R91: the Note starts collapsed with no record; the cases below fold it by its header or by Maximize, so they start from an open record.
const OPEN = { v: 1, sizes: {}, collapsed: [], hidden: ["graph"], max: null, before: null, epoch: 0 }; // Graph is hidden by default
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bases = [];
after(() => { for (const b of bases) rmSync(b, { recursive: true, force: true }); });
const FILES = { "Alpha.md": "text of Alpha\n", "Beta.md": "text of Beta\n", "sub/Gamma.md": "text of Gamma\n" };

async function boot() {
  errors.length = 0;
  const { b2kit } = await load("tests/support/b2-kit.js");
  const { during } = await load("tests/support/live-cx.js");
  const k = await b2kit();
  const world = { agents: [] };
  globalThis.__herdsidianStubs.herdr.agents = () => world.agents; // before any module imports "herdr": the stub binds the name once
  const base = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-vlb3-")));
  bases.push(base);
  const vault = join(base, "vault");
  mkdirSync(vault);
  for (const [rel, text] of Object.entries(FILES)) { mkdirSync(dirname(join(vault, rel)), { recursive: true }); writeFileSync(join(vault, rel), text); }
  const host = realHost({ root: base });
  k.state.exec = (cmd, args = [], opts = {}) => { k.counts.execCalls.push([cmd, args]); return host.exec(cmd, args, opts); };
  k.state.readTextFile = async (p) => host.readTextFile(p);
  k.state.writeTextFile = async (p, text, expected) => { k.counts.writes.push([p, text, expected]); return host.writeTextFile(p, text, expected); };
  k.state.shared["herdsidian.vault"] = vault;
  k.world.spaces = [{ id: "s1", name: "api", active: true, folder: join(base, "proj") }];
  world.agents = [{ address: "t1", pane: "p1", space: "s1", focused: true, program: { key: "claude" }, app: "claude" }];
  k.focus.current = { space: "s1", tab: "t1", pane: "p1", terminal: "t1", shown: null, agent: null, cwd: join(base, "proj") };
  const { default: Vault } = await load("mods/sh-vault/main.js");
  const view = new Vault();
  const cx = k.cx();
  cx.spawn = (task) => { k.counts.spawns++; return Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); }); };
  during(cx, (c) => view.init({}, c));
  const m = { k, view, cx, during, vault, tree: null };
  m.draw = () => (m.tree = during(cx, (c) => view.render(c)));
  m.node = (id) => k.walk(m.tree).find((n) => n.nodeId === id) ?? null;
  m.words = () => k.texts(m.tree);
  m.inputs = () => k.walk(m.tree).filter((n) => n.kind === "input").length;
  m.settle = async (done, ms = 4000) => {
    const end = Date.now() + ms;
    for (;;) {
      m.draw();
      if (done(m)) return true;
      if (Date.now() > end) return false;
      await sleep(25);
    }
  };
  m.press = (id, event = {}) => {
    const node = m.node(id);
    assert.ok(node && k.handlerOf(node), `a pressable "${id}" is drawn; ids: ${JSON.stringify(k.walk(m.tree).map((n) => n.nodeId).filter(Boolean).slice(0, 60))}`);
    const pcx = k.cx();
    during(pcx, (c) => k.handlerOf(node)(event, c));
    m.draw();
    return pcx;
  };
  m.open = async (path) => {
    m.press(`note-${path}`);
    assert.ok(await m.settle((x) => x.view.note === path && x.view.text !== ""), `${path} opens`);
  };
  assert.ok(await m.settle((x) => x.words().includes("Alpha")), `the notes are listed; drawn: ${JSON.stringify(m.words())}`);
  return m;
}
const noStale = (m) => {
  const all = [...errors.map((e) => String(e?.message ?? e)), ...m.words()];
  assert.deepEqual(all.filter((s) => /stale context/i.test(s)), [], "no stale-context error");
  assert.deepEqual(errors.map((e) => String(e?.message ?? e)), [], "no unhandled rejection");
};
// New note, Edit and Send live in the Note section header (AC-B3-VLT-4); R58: Views is in the module header, checked in tests/vault-b5.test.js.
const inHeader = (m) => {
  const header = m.node("note");
  assert.ok(header, "the Note header is drawn");
  for (const id of ["vault-new", "vault-edit", "vault-send"]) assert.ok(m.k.walk(header).includes(m.node(id)), `${id} is in the Note header`);
};
const states = [
  ["expanded", async () => {}],
  ["collapsed by its header", async (m) => { m.press("note"); assert.ok(m.node("vault-new"), "the header stays"); }],
  ["collapsed by Maximize on Notes", async (m) => { m.press("max-notes"); assert.ok(m.node("vault-new"), "the header stays"); }],
];

for (const [how, fold] of states) {
  test(`AC-B3-VLT-4 AC-B3-VLT-6 R26 Note header, ${how}: New note opens the prompt and OK makes the note`, async () => {
    const m = await boot();
    m.k.state.shared[KEY] = structuredClone(OPEN);
    m.draw();
    await fold(m);
    inHeader(m);
    m.press("vault-new");
    assert.equal(m.inputs(), 1, "the prompt is drawn at card level");
    m.during(m.cx, (c) => m.view.nameInput.set_value("Fresh"));
    m.press("name-ok");
    assert.ok(await m.settle((x) => existsSync(join(x.vault, "Fresh.md"))), "the note is made");
    assert.deepEqual(m.k.counts.writes.map(([p, , prev]) => [p, prev]), [[join(m.vault, "Fresh.md"), null]], "create-only");
    noStale(m);
  });

  test(`AC-B3-VLT-4 AC-B3-VLT-6 R26 Note header, ${how}: Edit opens the editor for the open note`, async () => {
    const m = await boot();
    await m.open("Alpha.md");
    await fold(m);
    inHeader(m);
    m.press("vault-edit");
    assert.ok(m.view.editor, "the editor is open");
    noStale(m);
  });

  test(`AC-B3-VLT-4 AC-B3-VLT-6 R26 module header Views (R58), ${how}: Views opens the popup and a row turns Graph on`, async () => {
    const m = await boot();
    await fold(m);
    inHeader(m);
    m.press("vault-views", { position: { x: 300, y: 40 } });
    assert.equal(m.k.state.overlays.length, 1);
    const overlay = m.k.state.overlays[0];
    const { MenuPopup } = await load("lib/menu-view.js");
    const pcx = m.k.cx();
    const tree = m.during(pcx, (c) => MenuPopup.render(m.k.t, false, { overlay: overlay.id, menu: overlay.spec.props.menu }, c));
    m.during(pcx, (c) => m.k.handlerOf(m.k.walk(tree).find((n) => n.nodeId === "menu-view-graph"))({}, c));
    m.draw();
    assert.ok(m.node("graph"), "Graph is drawn");
    assert.ok(m.node("vault-views"), "the buttons stay");
    noStale(m);
  });

  test(`AC-B3-VLT-4 AC-B3-VLT-7 AC-B3-VLT-6 R26 Note header, ${how}: Send pastes the open note path; with no note it does nothing`, async () => {
    const m = await boot();
    await fold(m);
    inHeader(m);
    const none = m.press("vault-send");
    await sleep(120);
    assert.deepEqual(m.k.state.runs, [], "no note: nothing runs");
    assert.deepEqual(none.clipboard, []);
    await m.open("Alpha.md");
    const sent = m.press("vault-send");
    await sleep(300);
    assert.deepEqual(sent.clipboard, [`@${join(m.vault, "Alpha.md")} `]);
    assert.deepEqual(m.k.state.runs, [["pane.focus", { terminal: "t1" }], ["terminal.paste", undefined]]);
    noStale(m);
  });
}

test("AC-B3-VLT-9 R26 a stored B2 record that holds context draws and its handlers run with a cx that dies", async () => {
  const m = await boot();
  m.k.state.shared[KEY] = { v: 1, sizes: { context: 150, notes: 300, note: 180, graph: 210 }, collapsed: ["context"], hidden: ["graph"], max: null, before: null, epoch: 2 };
  m.draw();
  assert.equal(m.node("context"), null, "no Context header");
  m.press("notes");
  assert.ok(!Object.hasOwn(m.k.state.shared[KEY].sizes, "context") || m.k.state.shared[KEY].sizes.context === undefined, "the dropped id is not written back");
  assert.ok(!m.k.state.shared[KEY].collapsed.includes("context"));
  noStale(m);
});
