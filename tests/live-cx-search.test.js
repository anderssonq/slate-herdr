// R26 / R40 live cx for the Search card (task C1b): every render and handler runs through `during` (tests/support/live-cx.js), so the cx dies
// when the call returns. The kit is tests/support/search-kit.js (C1a); the ids are the ones its header fixes:
//   card "search"; the Find field is the one Input; "toggle-case|word|regex"; "scope-files|vault|commits"; section header "results" and its
//   Maximize "max-results"; hit rows "hit-<hitKey>", group headers "group-<scope>:<path>".
// Criteria (R59): AC-C-SRCH-23 (one Section, nothing else), 34 (headers), 37 (async only through cx.spawn, no stale cx, popup copy starts
// nothing), 26 / 27 / 28 (click, Enter and the menu Open route to Files, Vault, Git), 30 (target missing: words, no request), 31 (gestures that
// never navigate), R64-1 (a hit-row click refocuses the Find field; Enter runs once although the card and `submit` both see it).
// Contract added here for the code author (the kit and the plan leave it open):
//   - the hit menu row that opens is `menu-open` (item id "open"); a disabled row carries the reason text in `disabled`.
//   - an open writes shared("slate-herdr.open") and runs the route commands in the same handler turn; the menu Open takes the popup request
//     (shared "slate-herdr.menu", mod "sh-search", op "open") on the next render of the main copy.
//   - the words for a missing target are drawn in the card: "Files is not in this layout", "Vault is not in this layout", "Git is not in this layout".
import { test } from "node:test";
import assert from "node:assert/strict";
import { searchKit, rgJson, commitsOut, hashOf, recordShared, agentOf } from "./support/search-kit.js";
import { during } from "./support/live-cx.js";

const ROOT = "/work/proj", VAULT = "/work/vault";
const OPEN = "slate-herdr.open", MENU = "slate-herdr.menu";
const ALL = ["files", "search", "changes", "git", "vault"];
const FILE_HITS = [
  { path: "src/a.js", line: 2, text: "const needle = 1;", match: "needle" },
  { path: "src/a.js", line: 7, text: "needle again", match: "needle" },
  { path: "lib/b.js", line: 5, text: "// needle here", match: "needle" },
];
const VAULT_HITS = [{ path: "Notes/idea.md", line: 3, text: "a needle in my notes", match: "needle" }];
const COMMIT = { hash: hashOf(0xabc123), subject: "needle fix" };
const A_TEXT = ["alpha", "const needle = 1;", "gamma", "delta", "epsilon", "zeta", "needle again", "eta"].join("\n");
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const errors = [];

const layoutOf = ({ active = "search", modules = ALL, hidden = false } = {}) => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden, children: [{ id: "side-body", type: "stack", active, children: modules.map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});

// Mounts Search over a world with Files, Vault and Commits hits. `modules` / `hidden` shape the layout; `props` makes the popup copy.
async function start({ modules = ALL, hidden = false, props = {}, agent = false } = {}) {
  errors.length = 0;
  const k = await searchKit();
  k.state.layout = layoutOf({ modules, hidden });
  k.state.shared["herdsidian.vault"] = VAULT;
  k.files[`${ROOT}/src/a.js`] = A_TEXT;
  k.files[`${VAULT}/Notes/idea.md`] = "one\na needle in my notes\nthree\n";
  if (agent) { k.room.agents = [agentOf()]; k.focus.current = { ...k.focus.current, agent: "t1" }; }
  k.host.install("rg", (args, o) => (args.includes("--version") ? { stdout: "ripgrep 15.2.0\n" } : { stdout: rgJson(o.cwd === VAULT ? VAULT_HITS : FILE_HITS) }));
  k.host.install("git", (args) => {
    const sub = k.host.gitSub({ args });
    if (sub === "log") return { stdout: commitsOut([COMMIT]) };
    if (sub === "rev-parse") return { stdout: "true\n" };
    if (sub === "show") return { stdout: "needle fix\n\nthe body\n" };
    return { stdout: "", code: 1 };
  });
  const writes = recordShared(k);
  k.state.props = props;
  const { default: Module } = await import(new URL("../mods/sh-search/main.js", import.meta.url));
  const view = new Module();
  const cx = k.cx();
  cx.spawn = (task) => { k.counts.spawns++; return Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); }); };
  during(cx, (c) => view.init?.({}, c));
  const m = { k, view, cx, writes, tree: null };
  m.draw = () => (m.tree = during(cx, (c) => view.render(c)));
  m.node = (id) => k.walk(m.tree).find((n) => n.nodeId === id) ?? null;
  m.need = (id) => { const n = m.node(id); assert.ok(n, `"${id}" is drawn; ids: ${JSON.stringify(k.walk(m.tree).map((x) => x.nodeId).filter(Boolean))}`); return n; };
  m.words = () => k.texts(m.tree);
  m.field = () => k.room.fields[0];
  m.settle = async (done, ms = 2500) => {
    const end = Date.now() + ms;
    for (;;) {
      m.draw();
      if (done(m)) return true;
      if (Date.now() > end) return false;
      await sleep(20);
    }
  };
  m.quiet = async (turns = 4) => { for (let i = 0; i < turns; i++) { await sleep(25); m.draw(); } };
  m.rows = () => k.walk(m.tree).filter((n) => String(n.nodeId ?? "").startsWith("hit-"));
  // The selected hit shows the 1 px `input` outline (§11.8, AC-C-SRCH-31); nothing is selected until an arrow key moves the selection.
  m.outlined = () => m.rows().filter((r) => k.has(r, "border_color", "c:input"));
  m.select = (part) => {
    for (let i = 0; i < 12; i++) {
      m.draw();
      if (m.outlined().some((r) => k.texts(r).join("").includes(part))) return;
      k.kb.press(m.tree, "down", cx);
    }
    m.draw();
    assert.ok(m.outlined().some((r) => k.texts(r).join("").includes(part)), `↓ reaches the hit "${part}"`);
  };
  m.groups = () => k.walk(m.tree).filter((n) => String(n.nodeId ?? "").startsWith("group-"));
  m.row = (part) => m.rows().find((n) => k.texts(n).join("").includes(part)) ?? null;
  m.press = (id, event = {}) => { k.kb.clickRow(m.need(id), event, cx); m.draw(); };
  m.click = (node, event = { click_count: 1 }) => { k.kb.clickRow(node, event, cx); m.draw(); };
  m.right = (node, event = { position: { x: 40, y: 60 } }) => { during(cx, (c) => k.rightClick(node, event, c)); m.draw(); };
  m.type = (text) => { during(cx, (c) => m.field().type(text, c)); m.draw(); };
  m.search = async (text = "needle") => { m.type(text); return m.settle((x) => x.rows().length > 0); };
  m.scope = async (id, done) => { m.press(`scope-${id}`); return m.settle(done); };
  m.opens = () => writes.to(OPEN);
  m.runs = () => k.state.runs;
  m.said = (words) => m.words().includes(words);
  m.popup = async () => {
    const overlay = k.state.overlays.at(-1);
    if (!overlay) throw new Error("no popup was opened");
    const { MenuPopup } = await import(new URL("../lib/menu-view.js", import.meta.url));
    const props = { ...overlay.spec.props, overlay: overlay.id };
    const tree = during(cx, (c) => MenuPopup.render(k.t, true, props, c));
    return { overlay, items: props.menu.items, tree, node: (id) => k.walk(tree).find((n) => n.nodeId === id) ?? null };
  };
  m.draw();
  return m;
}
const noStale = (m) => {
  const all = [...errors.map((e) => String(e?.message ?? e)), ...m.words()];
  assert.deepEqual(all.filter((s) => /stale context/i.test(s)), [], "no stale-context error");
  assert.deepEqual(errors.map((e) => String(e?.message ?? e)), [], "no error in a started task");
};
const ids = (m, node = m.tree) => m.k.walk(node).map((n) => n.nodeId).filter(Boolean);
const pressable = (m, node) => m.k.walk(node).filter((n) => m.k.handlerOf(n)).map((n) => n.nodeId).filter(Boolean);

// ---- the card (AC-C-SRCH-23, 34) ----

test("AC-C-SRCH-23 the card: module header (name, context, Expand only), Find area, ONE section `results`, footer; no Preview, no Editor, no Open / Copy / Send button", async () => {
  const m = await start();
  const check = (stage) => {
    const header = m.k.walk(m.tree).find((n) => m.k.has(n, "h", 44));
    assert.ok(header, `${stage}: a 44 px module header`);
    assert.ok(m.k.texts(header).includes("Search"));
    assert.deepEqual(pressable(m, header), ["full-width"], `${stage}: Expand is the only button of the module header`);
    const [group, ...more] = m.k.groups(m.tree);
    assert.ok(group && more.length === 0, `${stage}: one resizable stack`);
    assert.equal(m.k.panels(group).length, 1, `${stage}: one section, so no divider`);
    assert.ok(m.node("results"), `${stage}: the Results header`);
    assert.equal(m.node("preview"), null, `${stage}: no Preview section`);
    assert.ok(!m.k.walk(m.tree).some((n) => n.kind === "editor"), `${stage}: no Editor`);
    const bad = ids(m).filter((id) => /(^|[-_:])(open|copy|send|preview)([-_:]|$)/i.test(id));
    assert.deepEqual(bad, [], `${stage}: no Open, Copy, Send or Preview element`);
    assert.equal(m.k.walk(m.tree).filter((n) => n.kind === "input").length, 1, `${stage}: the Find field is the one input`);
  };
  check("first draw");
  assert.ok(!m.words().some((w) => /\bresults?\b.*\bfiles?\b/i.test(w)), "no result count before the first run");
  await m.search();
  check("with results");
  assert.ok(m.words().some((w) => /3 results in 2 files/.test(w)), `the module header says the count: ${JSON.stringify(m.words().slice(0, 8))}`);
  noStale(m);
});

test("AC-C-SRCH-34 the Results header holds only the chevron, the title and Maximize", async () => {
  const m = await start();
  await m.search();
  const header = m.need("results");
  assert.ok(m.k.texts(header).includes("Results"));
  assert.deepEqual(pressable(m, header).filter((id) => id !== "results"), ["max-results"]);
  assert.ok(m.k.walk(header).some((n) => n.kind === "svg"), "the chevron");
});

// ---- async only through cx.spawn (AC-C-SRCH-37) ----

test("AC-C-SRCH-37 R26 typing: the run starts from the change handler's cx.spawn, the hits land and Loading… goes away; no stale cx", async () => {
  const m = await start();
  assert.ok(await m.search("needle"), `hits landed: ${JSON.stringify(m.words())}`);
  assert.ok(m.k.host.of("rg").some((c) => c.args.includes("--json")), "rg ran with --json");
  assert.ok(!m.words().includes("Loading…"));
  assert.equal(m.rows().length, 3);
  noStale(m);
});

test("AC-C-SRCH-37 R26 render starts nothing of its own: after a run, many renders with no event make no exec call and no spawn", async () => {
  const m = await start();
  await m.search();
  await m.quiet(4);
  const execs = m.k.counts.exec, spawns = m.k.counts.spawns;
  for (let i = 0; i < 4; i++) { m.draw(); await sleep(15); }
  assert.equal(m.k.counts.exec, execs, "no exec from render");
  assert.equal(m.k.counts.spawns, spawns, "no spawn from render");
  noStale(m);
});

test("AC-C-SRCH-37 R26 a toggle and a scope pill run again through the handler's cx.spawn: results land, no stale cx", async () => {
  const m = await start();
  await m.search();
  const runs = () => m.k.host.of("rg").filter((c) => c.args.includes("--json")).length;
  const before = runs();
  m.press("toggle-case");
  assert.ok(await m.settle(() => runs() > before), "Match case asks a run at once");
  m.press("toggle-word");
  m.press("toggle-regex");
  assert.ok(await m.scope("vault", (x) => x.words().some((w) => /my notes|Notes/.test(w)) || x.groups().some((g) => /vault/.test(g.nodeId))), "the Vault scope shows its hits");
  assert.ok(!m.words().includes("Loading…"));
  noStale(m);
});

test("AC-C-SRCH-37 R26 a Commits scope run lands its group", async () => {
  const m = await start();
  await m.search();
  assert.ok(await m.scope("commits", (x) => x.rows().some((r) => x.k.texts(r).join("").includes("needle fix"))));
  assert.ok(m.node("group-commits:") || m.groups().some((g) => /commits/.test(g.nodeId)), "the Commits group header");
  assert.ok(!m.words().includes("Loading…"));
  noStale(m);
});

test("AC-C-SRCH-37 R26 click, right-click, Tab, Enter, cmd-Enter, arrows and the menu rows all run with a dying cx and leave no stale-cx error", async () => {
  const m = await start({ agent: true });
  await m.search();
  m.right(m.row("const needle"));
  const pop = await m.popup();
  for (const id of pop.items.map((i) => i.id)) assert.ok(pop.node(`menu-${id}`), `row menu-${id} is drawn in the popup`);
  m.k.state.overlays.length = 0;
  m.key = (name) => { m.k.kb.press(m.tree, name, m.cx); m.draw(); };
  m.key("down");
  m.k.kb.command("expand");
  await m.quiet(6);
  m.key("up");
  m.key("down");
  m.key("cmd-enter");
  await m.quiet(4);
  m.key("enter");
  await m.quiet(4);
  m.click(m.row("const needle"));
  await m.quiet(4);
  assert.ok(!m.words().includes("Loading…"));
  noStale(m);
});

test("AC-C-SRCH-37 the popup copy of the mod starts no run, no timer and no command loop, and draws the menu rows", async () => {
  const items = [{ id: "copy-path", label: "Copy path", local: true }, { id: "open", label: "Open" }];
  const m = await start({ props: { menu: { mod: "sh-search", items, target: { kind: "hit" }, texts: { "copy-path": "/work/proj/a.js" } }, overlay: "overlay-1" } });
  for (let i = 0; i < 3; i++) { m.draw(); await sleep(15); }
  assert.equal(m.k.counts.exec, 0, "no exec");
  assert.equal(m.k.counts.timers, 0, "no timer");
  assert.equal(m.k.counts.sleeps, 0, "no sleep");
  assert.equal(m.k.counts.spawns, 0, "no spawn (the command loop is a spawn)");
  assert.equal(m.k.host.calls.length, 0, "the engine was not asked");
  assert.ok(m.node("menu-copy-path") && m.node("menu-open"), "the rows are drawn");
  assert.deepEqual(m.writes.filter(([key]) => key === OPEN), []);
});

// ---- Enter, a click and the menu route to the target (AC-C-SRCH-26, 27, 28) ----

const SCOPE = {
  files: { part: "const needle", module: "files", extra: {}, request: () => ({ module: "files", path: `${ROOT}/src/a.js`, line: 2 }) },
  vault: { part: "a needle in my notes", module: "vault", extra: { vault: true }, request: () => ({ module: "vault", path: `${VAULT}/Notes/idea.md`, line: 3 }) },
  commits: { part: "needle fix", module: "git", extra: { commits: true }, request: () => ({ module: "git", commit: COMMIT.hash }) },
};
async function withScope(m, name) {
  await m.search();
  if (name === "vault") assert.ok(await m.scope("vault", (x) => x.row(SCOPE.vault.part)), "vault hit");
  if (name === "commits") assert.ok(await m.scope("commits", (x) => x.row(SCOPE.commits.part)), "commit hit");
  return m.row(SCOPE[name].part);
}
const ROUTE = (module) => [["layout.select", { stack: "side-body", child: module }]];
const shape = (m) => { const [[, value]] = m.opens(); const { id, at, ...rest } = value; assert.ok(typeof id === "string" && id && Number.isFinite(at)); return rest; };

for (const [name, spec] of Object.entries(SCOPE)) {
  test(`AC-C-SRCH-26/27/28 R26 a click on a ${name} hit writes one open request for ${spec.module} and routes the panel to it`, async () => {
    const m = await start();
    const row = await withScope(m, name);
    assert.ok(row, "the hit row");
    m.click(row);
    assert.equal(m.opens().length, 1, "one write to slate-herdr.open");
    assert.deepEqual(shape(m), spec.request());
    assert.deepEqual(m.runs(), ROUTE(spec.module));
    noStale(m);
  });

  test(`AC-C-SRCH-26/27/28 R26 Enter on a selected ${name} hit does what the click does, and exactly once although the card and submit both see Enter`, async () => {
    const m = await start();
    await withScope(m, name);
    m.select(spec.part);
    m.k.kb.focusField();
    const seen = m.k.kb.press(m.tree, "enter", m.cx);
    assert.ok(seen.includes("card") && seen.includes("submit"), `the host gives Enter to the card and to submit: ${JSON.stringify(seen)}`);
    m.draw();
    assert.equal(m.opens().length, 1, "one write although two paths saw Enter");
    assert.equal(shape(m).module, spec.module);
    assert.deepEqual(m.runs(), ROUTE(spec.module));
    noStale(m);
  });

  test(`AC-C-SRCH-26/27/28 R26 the menu Open row on a ${name} hit does what the click does (the popup posts the request, the main copy runs it)`, async () => {
    const m = await start();
    const row = await withScope(m, name);
    m.right(row);
    const pop = await m.popup();
    assert.ok(pop.node("menu-open"), `an Open row; items: ${JSON.stringify(pop.items.map((i) => i.id))}`);
    during(m.cx, (c) => m.k.press(pop.node("menu-open"), {}, c));
    assert.equal(m.k.state.shared[MENU]?.mod, "sh-search");
    assert.equal(m.k.state.shared[MENU]?.op, "open");
    assert.equal(m.opens().length, 0, "the popup copy writes no open request itself");
    assert.ok(await m.settle(() => m.opens().length > 0), "the main copy writes it on its next render");
    await m.quiet(4);
    assert.equal(m.opens().length, 1, "once");
    assert.deepEqual(shape(m), spec.request());
    assert.deepEqual(m.runs(), ROUTE(spec.module));
    noStale(m);
  });
}

test("AC-C-SRCH-26 an open from a hidden panel shows it: the route is select then show (never hide)", async () => {
  const m = await start({ hidden: true });
  const row = await withScope(m, "files");
  m.click(row);
  assert.deepEqual(m.runs(), [...ROUTE("files"), ["layout.show", { id: "side-panel" }]]);
  assert.ok(!m.runs().some(([name]) => name === "layout.hide"));
});

// ---- the target is not in the layout (AC-C-SRCH-30) ----

const WORDS = { files: "Files is not in this layout", vault: "Vault is not in this layout", git: "Git is not in this layout" };
for (const [name, spec] of Object.entries(SCOPE)) {
  test(`AC-C-SRCH-30 R26 no ${spec.module} in the layout: a click on a ${name} hit writes no request, stays on Search, expands the hit and says "${WORDS[spec.module]}"`, async () => {
    const m = await start({ modules: ALL.filter((id) => id !== spec.module) });
    const row = await withScope(m, name);
    m.click(row);
    await m.quiet(4);
    assert.deepEqual(m.opens(), [], "no open request");
    assert.deepEqual(m.runs(), [], "no route");
    assert.ok(m.said(WORDS[spec.module]), `the words are drawn: ${JSON.stringify(m.words())}`);
    if (name === "files") assert.ok(m.words().includes("gamma"), "the hit expanded with its context lines");
    noStale(m);
  });

  test(`AC-C-SRCH-30 no ${spec.module} in the layout: Enter does the same and the menu Open row of the hit is disabled with the same words`, async () => {
    const m = await start({ modules: ALL.filter((id) => id !== spec.module) });
    const row = await withScope(m, name);
    m.select(spec.part);
    m.k.kb.press(m.tree, "enter", m.cx);
    await m.quiet(3);
    assert.deepEqual(m.opens(), []);
    assert.deepEqual(m.runs(), []);
    assert.ok(m.said(WORDS[spec.module]));
    m.right(row);
    const pop = await m.popup();
    assert.equal(pop.items.find((i) => i.id === "open")?.disabled, WORDS[spec.module]);
    during(m.cx, (c) => m.k.press(pop.node("menu-open"), {}, c));
    await m.quiet(4);
    assert.deepEqual(m.opens(), [], "a press on the disabled row writes nothing");
    assert.equal(m.k.state.shared[MENU] ?? null, null, "and posts no menu request");
  });
}

// ---- gestures that never navigate (AC-C-SRCH-31) ----

const GESTURES = {
  "a click on a group header": (m) => m.click(m.groups()[0]),
  "a right-click on a group header": (m) => m.right(m.groups()[0]),
  "a right-click on a hit": (m) => m.right(m.row("const needle")),
  "Match case": (m) => m.press("toggle-case"),
  "Whole word": (m) => m.press("toggle-word"),
  "Regex": (m) => m.press("toggle-regex"),
  "a scope pill": (m) => m.press("scope-vault"),
  "the Results header": (m) => m.press("results"),
  "Maximize": (m) => m.press("max-results"),
  "typing in the Find field": (m) => m.type("needle2"),
  "Tab": (m) => { m.k.kb.press(m.tree, "tab", m.cx); },
  "Up": (m) => { m.k.kb.press(m.tree, "up", m.cx); },
  "Down": (m) => { m.k.kb.press(m.tree, "down", m.cx); },
};
for (const [name, gesture] of Object.entries(GESTURES)) {
  test(`AC-C-SRCH-31 ${name} writes no open request, runs no layout command and changes no section of another module`, async () => {
    const m = await start();
    await m.search();
    m.writes.length = 0;
    gesture(m);
    await m.quiet(6);
    assert.deepEqual(m.opens(), [], "no open request");
    assert.deepEqual(m.runs(), [], "the panel stays on Search");
    const keys = [...new Set(m.writes.map(([key]) => key))];
    assert.deepEqual(keys.filter((key) => /^slate-herdr\.sections\.(files|vault|git|changes)$|\.open$|^slate-herdr\.menu/.test(key)), [], `shared writes: ${JSON.stringify(keys)}`);
    noStale(m);
  });
}

test("AC-C-SRCH-31 with no hit selected, Enter, Tab and cmd-Enter do nothing at all (Q-B4-7: the keyboard never reveals by itself)", async () => {
  const m = await start({ agent: true });
  await m.search();
  m.writes.length = 0;
  const before = m.words().join("|");
  for (const key of ["enter", "cmd-enter", "tab"]) { m.k.kb.press(m.tree, key, m.cx); await m.quiet(3); }
  assert.deepEqual(m.opens(), []);
  assert.deepEqual(m.runs(), []);
  assert.deepEqual([...m.writes], []);
  assert.equal(m.words().join("|"), before, "the card did not change");
  noStale(m);
});

test("AC-C-SRCH-31 cmd-Enter on a selected hit never also opens it (Send is its own path)", async () => {
  const m = await start({ agent: true });
  await m.search();
  m.k.kb.press(m.tree, "down", m.cx);
  m.writes.length = 0;
  m.k.kb.press(m.tree, "cmd-enter", m.cx);
  await m.quiet(6);
  assert.deepEqual(m.opens(), []);
  assert.ok(!m.runs().some(([name]) => name === "layout.select"), "no route");
});

test("AC-C-SRCH-31 Tab (the expand command) opens no target module: it expands the selected hit in place, with its context lines", async () => {
  const m = await start();
  await m.search();
  m.k.kb.press(m.tree, "down", m.cx);
  m.draw();
  m.writes.length = 0;
  m.k.kb.command("expand");
  assert.ok(await m.settle((x) => x.words().includes("gamma")), `the context shows: ${JSON.stringify(m.words())}`);
  assert.ok(m.words().includes("alpha"), "the line above");
  assert.ok(!m.words().includes("zeta"), "not more than 2 lines each side");
  assert.deepEqual(m.opens(), []);
  assert.deepEqual(m.runs(), []);
  assert.ok(!m.words().includes("Loading…"));
  noStale(m);
});

test("AC-C-SRCH-31 Up and Down only move the selection: ↓ selects, ↑ moves back, and nothing is opened", async () => {
  const m = await start();
  await m.search();
  const outlined = () => m.outlined().map((r) => r.nodeId);
  assert.deepEqual(outlined(), [], "nothing selected at first");
  m.k.kb.press(m.tree, "down", m.cx); m.draw();
  const first = outlined();
  assert.equal(first.length, 1);
  m.k.kb.press(m.tree, "down", m.cx); m.draw();
  assert.notDeepEqual(outlined(), first);
  m.k.kb.press(m.tree, "up", m.cx); m.draw();
  assert.deepEqual(outlined(), first);
  assert.deepEqual(m.opens(), []);
});

// ---- the Find field keeps the keyboard (R64-1) ----

test("R64-1 a click on a hit row refocuses the Find field (the click blurs it at mouse down; the handler takes the focus back)", async () => {
  const m = await start();
  await m.search();
  m.click(m.row("const needle"));
  assert.equal(m.k.kb.where(), "field", "the focus is in the Find field after the click");
  assert.ok(m.field().calls.some(([name]) => name === "focus"));
});

test("R64-1 the same when the click does not navigate (target missing): the focus is back in the Find field", async () => {
  const m = await start({ modules: ALL.filter((id) => id !== "files") });
  await m.search();
  m.click(m.row("const needle"));
  assert.equal(m.k.kb.where(), "field");
});

test("R64-1 Enter is read once in the card: a lone submit event (with or without secondary) opens nothing", async () => {
  const m = await start({ agent: true });
  await m.search();
  m.k.kb.press(m.tree, "down", m.cx);
  m.writes.length = 0;
  during(m.cx, (c) => m.field().fire("submit", { secondary: false }, c));
  during(m.cx, (c) => m.field().fire("submit", { secondary: true }, c));
  await m.quiet(4);
  assert.deepEqual(m.opens(), []);
  assert.deepEqual(m.runs(), []);
});

test("R64-1 typing after a click goes on: the field still gets the text and the next run lands", async () => {
  const m = await start();
  await m.search();
  m.click(m.row("const needle"));
  m.k.state.runs.length = 0;
  m.type("needle more");
  assert.ok(await m.settle((x) => x.k.host.of("rg").filter((c) => c.args.includes("--json")).length >= 2));
  noStale(m);
});
