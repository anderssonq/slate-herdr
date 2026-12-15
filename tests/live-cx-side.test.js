// AC-D3-FLD-1..7, ARC-1..4, ORD-2 and WORDS-1 through mods/sh-side/main.js: the spaces and agents parts and the popups, as Herdr drives them.
// init, every render and every handler run through tests/support/live-cx.js during(): a cx that dies when the call returns. Work after the
// call (cx.spawn, timers) gets the long-lived cx; an error in it is kept and every test ends by asserting there is none.
// Ids this file reads (the contract; `space-<id>`, `agent-<address>`, `pin-<address>` and `machine-<name>` exist today):
const ID = {
  space: (id) => `space-${id}`, folder: (id) => `folder-${id}`, spacesArchived: "spaces-archived", agentsArchived: "agents-archived",
  spaceArchive: (id) => `space-archive-${id}`, spaceRestore: (id) => `space-restore-${id}`,
  agent: (a) => `agent-${a}`, agentArchive: (a) => `agent-archive-${a}`, agentRestore: (a) => `agent-restore-${a}`, pin: (a) => `pin-${a}`,
  nameInput: "folder-name-input", nameOk: "folder-name-ok", newSpace: "sheet-new-space",
};
// Menu rows are found by their words (the order and the layout are the code's): Archive, Restore, Move to folder, Out of the folder,
// New folder…, New space here, New subfolder…, Rename…, Remove folder. A "Move to folder" row opens its list in the same menu or in a
// second popup. A popup is mounted from the spec of the overlay a click opened: its props are opaque here.
// Stores: "space.folders", "space.folders.parents", "slate-herdr.archived" (R129); "herdsidian.archived" is never read nor written.
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
const stubs = await import(new URL("support/mod-stubs.js", import.meta.url));
const { during } = await import(new URL("support/live-cx.js", import.meta.url));
const H = globalThis.__herdsidianStubs.herdr;
const { state } = stubs;

const W = { spaces: [], machines: [], agents: [], terminals: [], writes: [], reads: [], hcCalls: [], git: {}, n: 0, created: [] };
const clock = { now: 5_000_000 };
Date.now = () => clock.now;
const machineOf = (id) => (id.includes("/") ? id.slice(0, id.indexOf("/")) : null);
const freeze = (v) => { if (v && typeof v === "object") { Object.freeze(v); Object.values(v).forEach(freeze); } return v; };
const plain = (v) => JSON.parse(JSON.stringify(v));
const sp0 = (id, o = {}) => ({ id, index: 0, name: o.name ?? id, named: true, folder: o.folder ?? `/work/${id.replace("/", "-")}`, machine: machineOf(id), branch: null, active: Boolean(o.active), status: o.status ?? null, tabs: [] });

function moveIn(id, index) {
  const list = W.spaces.slice();
  const from = list.findIndex((s) => s.id === id);
  if (from < 0) return;
  list.splice(Math.max(0, Math.min(list.length - 1, index - 1)), 0, list.splice(from, 1)[0]);
  const names = [...new Set(list.map((s) => s.machine).filter((m) => m != null))].sort();
  const rank = (s) => (s.machine == null ? -1 : names.indexOf(s.machine));
  W.spaces = list.map((s, i) => [s, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([s]) => s);
}
H.theme = () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : `c:${String(k)}`) });
const gitAnswer = (args, cwd) => {
  const known = W.git[cwd];
  if (!known) return { code: 128, stdout: "", stderr: "fatal: not a git repository" };
  if (args.includes("--show-toplevel")) return { code: 0, stdout: `${known.top}\n`, stderr: "" };
  if (args.includes("--git-common-dir")) return { code: 0, stdout: `${known.common}\n`, stderr: "" };
  if (args[0] === "symbolic-ref") return { code: 0, stdout: "refs/heads/main\n", stderr: "" };
  return { code: 1, stdout: "", stderr: "no upstream" };
};
Object.assign(H, {
  spaces: () => W.spaces, panes: () => [], agents: () => W.agents, terminals: () => W.terminals, machines: () => W.machines, keys: () => [], focused: () => null,
  checking: () => false, layoutOptions: () => ({}), updates: () => ({ app: {}, mode: "" }), setAgentOrder: () => null,
  window: () => ({ platform: "macos", titlebar: "none", fullscreen: false, visible: true, active: true }),
  watchFolder: () => Object.assign(new Promise(() => {}), { cancel() {} }),
  shared: (key) => { W.reads.push(key); return state.shared[key]; },
  setShared: (key, value) => { W.writes.push(key); state.shared[key] = freeze(plain(value ?? null)); },
  hc: async (args) => {
    W.hcCalls.push(args);
    if (args[0] === "machine") return { code: 0, stdout: JSON.stringify({ machines: W.machines.filter((m) => m.name).map((m) => ({ name: m.name, state: m.layout === "ready" ? "connected" : "asleep" })) }), stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  },
  run: (name, args = {}) => {
    state.runs.push([name, args]);
    if (name === "space.move") moveIn(args.id, args.index);
    else if (name === "space.select") W.spaces.forEach((s) => { s.active = s.id === args.id; });
    else if (name === "space.new") {
      const machine = args.machine || null;
      const s = sp0(machine ? `${machine}/n${++W.n}` : `n${++W.n}`, { active: true });
      const last = W.spaces.map((x) => x.machine).lastIndexOf(machine);
      W.spaces.forEach((x) => { x.active = false; });
      W.spaces.splice(last < 0 ? W.spaces.length : last + 1, 0, s);
      W.created.push({ id: s.id, args });
    }
    return null;
  },
});
const seed = (key, value) => { state.shared[key] = freeze(plain(value)); };
const fd = (id, spaces = [], extra = {}) => ({ id, name: id, folded: false, on: null, spaces, ...extra });
const store = (key) => state.shared[key];
const folderRec = (id) => store("space.folders").root.find((e) => typeof e === "object" && e.id === id);
const LOCAL = [{ name: null, layout: "ready" }];
const away = (layout) => [{ name: null, layout: "ready" }, { name: "box", layout }];

// ---- the tree ----
const find = (tree, id) => stubs.walk(tree).find((n) => n.nodeId === id) ?? null;
const idsOf = (tree) => stubs.walk(tree).map((n) => n.nodeId).filter(Boolean);
const textsOf = (node) => stubs.walk(node).flatMap((n) => n.kids.filter((c) => typeof c === "string"));
const callsOf = (node, name) => node.calls.filter(([n]) => n === name).map(([, a]) => a);
const parentMap = (tree) => { const p = new Map(); for (const n of stubs.walk(tree)) for (const k of n.kids) if (k && typeof k === "object" && "kids" in k) p.set(k, n); return p; };
const sig = (node) => JSON.stringify(stubs.walk(node).map((n) => [n.kind, n.nodeId, n.calls.map(([k, a]) => [k, a.map((x) => (typeof x === "function" ? "fn" : typeof x === "object" ? "obj" : x))]), n.kids.filter((c) => typeof c === "string")]));
const svgIn = (node) => stubs.svgPaths(node);
const listIds = (tree) => idsOf(tree).filter((id) => /^(space-|folder-|spaces-archived$|machine-(local|box)$)/.test(id) && !/^space-(archive|restore)-/.test(id));

async function boot({ ids, folders = {}, active = ids[0], list = [], parents = {}, archived = { spaces: [], agents: [] }, machines = LOCAL, px = 268, part = "spaces", status = {}, agents = [], extra = {}, git = {} }) {
  W.spaces = ids.map((id) => sp0(id, { active: id === active, status: status[id], folder: folders[id] }));
  Object.assign(W, { machines, agents, terminals: [], writes: [], reads: [], hcCalls: [], git, n: 0, created: [] });
  state.shared = {}; state.runs = []; state.overlays = []; state.closed = []; state.layout = { id: "root", children: [{ id: "sidebar", size: { px } }] };
  state.exec = async (cmd, args, opts) => gitAnswer(args, opts?.cwd);
  seed("space.folders", { root: list, projects: {} }); seed("space.folders.parents", parents); seed("slate-herdr.archived", archived);
  seed("space.colors", Object.fromEntries(ids.map((id) => [id, "ansi6"])));
  for (const [k, v] of Object.entries(extra)) seed(k, v);
  for (const k of ["machines.folded", "machines.reconnecting", "helpers.folded", "agents.changed", "idle.open", "agents.pendingPins"]) localStorage.removeItem(k);
  return mount({ part });
}
async function mount(props) {
  state.props = props;
  const { default: Side } = await import(new URL("mods/sh-side/main.js", root));
  const errors = [], timers = [];
  const base = { stopped: 0, notify() {}, stop_propagation() { base.stopped++; }, write_to_clipboard() {}, focus_handle: () => globalThis.__herdsidianAnything(), sleep: () => new Promise(() => {}),
    timer: { after() {}, every: (ms, fn) => timers.push({ ms, fn, acc: 0 }) },
    spawn(task) { return Promise.resolve().then(() => task(base)).catch((e) => { errors.push(e); }); } };
  const view = new Side();
  during(base, (cx) => view.init({}, cx));
  const m = { view, base, errors };
  m.draw = () => during(base, (cx) => view.render(cx));
  m.flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
  m.round = async (ms = 250) => {
    clock.now += ms;
    for (const t of timers) { t.acc += ms; if (t.acc >= t.ms) { t.acc = 0; during(base, (cx) => t.fn(cx)); } }
    await m.flush();
    return m.draw();
  };
  m.settle = async () => {
    let last = "", same = 0, tree;
    for (let i = 0; i < 120 && same < 4; i++) {
      tree = await m.round(250);
      const now = JSON.stringify([state.runs, state.shared, W.spaces.map((s) => s.id), state.overlays.length]);
      same = now === last ? same + 1 : 0;
      last = now;
    }
    return tree;
  };
  await m.settle();
  return m;
}
const clean = (...ms) => { for (const m of ms) assert.deepEqual(m.errors.map(String), [], "no error in a render, a handler or a task (a stale cx included)"); };

// ---- events ----
const ev = (o = {}) => ({ button: "left", pressed_button: "left", click_count: 1, position: { x: 20, y: 20 }, local_position: { x: 20, y: 20 }, ...o });
function bubble(m, tree, node, name, button, event, { stoppable = true } = {}) {
  const parents = parentMap(tree);
  for (let n = node; n; n = parents.get(n)) {
    const call = n.calls.find(([k, a]) => k === name && (button === undefined || a[0] === button) && a.some((x) => typeof x === "function"));
    if (!call) continue;
    const before = m.base.stopped;
    during(m.base, (cx) => call[1].find((x) => typeof x === "function")(event, cx));
    if (stoppable && m.base.stopped > before) return true;
  }
  return false;
}
const need = (tree, id) => { const n = find(tree, id); assert.ok(n, `${id} is drawn; ids: ${JSON.stringify(idsOf(tree))}`); return n; };
async function click(m, id, tree = m.draw()) {
  const node = need(tree, id);
  bubble(m, tree, node, "on_mouse_down", "left", ev());
  bubble(m, tree, node, "on_mouse_up", "left", ev());
  const parents = parentMap(tree);
  for (let n = node; n; n = parents.get(n)) {
    const fn = n.onClick;
    if (fn) { during(m.base, (cx) => fn(ev(), cx)); break; }
  }
  await m.flush();
  return m.draw();
}
async function hover(m, id, over = true, tree = m.draw()) {
  const node = need(tree, id);
  const parents = parentMap(tree);
  for (let n = node; n; n = parents.get(n)) {
    const call = callsOf(n, "on_hover")[0];
    if (call) { during(m.base, (cx) => call[0](over, cx)); break; }
  }
  return m.draw();
}
async function rightClick(m, id, tree = m.draw()) {
  const before = state.overlays.length;
  bubble(m, tree, need(tree, id), "on_mouse_down", "right", ev({ button: "right", pressed_button: "right" }));
  await m.flush();
  assert.ok(state.overlays.length > before, `a right click on ${id} opens a menu`);
  return popup(state.overlays.length - 1);
}
async function popup(index) {
  const o = state.overlays[index];
  const p = await mount({ ...(o.spec.props ?? {}), overlay: o.id });
  p.overlay = o.id;
  return p;
}
function rowByLabel(tree, label) {
  const found = stubs.walk(tree).filter((n) => (n.onClick || callsOf(n, "on_mouse_down").length) && textsOf(n).includes(label));
  found.sort((a, b) => stubs.walk(a).length - stubs.walk(b).length);
  return found[0] ?? null;
}
async function pressLabel(p, label) {
  const tree = p.draw();
  const node = rowByLabel(tree, label);
  assert.ok(node, `a menu row "${label}"; words: ${JSON.stringify(textsOf(tree))}`);
  const fn = node.onClick ?? callsOf(node, "on_mouse_down").find((a) => a[0] === "left")?.[1];
  during(p.base, (cx) => fn(ev(), cx));
  await p.flush();
  return p.draw();
}
const words = (tree) => textsOf(tree);
async function drag(m, from, hops, to, { drop = true } = {}) {
  let tree = m.draw();
  bubble(m, tree, need(tree, from), "on_mouse_down", "left", ev());
  for (const id of [...hops, to]) { tree = m.draw(); bubble(m, tree, need(tree, id), "on_mouse_move", undefined, ev(), { stoppable: false }); }
  const over = m.draw();
  if (!drop) return { over };
  bubble(m, over, need(over, to), "on_mouse_up", "left", ev());
  await m.settle();
  return { over };
}
const hasWords = (node) => callsOf(node, "tooltip").some(([t]) => typeof t === "string" && /[A-Za-z]{3}/.test(t)) || textsOf(node).some((t) => /[A-Za-z]{3}/.test(t));
const onlyRuns = (name) => state.runs.filter(([n]) => n === name);
const writesTo = (key) => W.writes.filter((k) => k === key).length;
const order = (m) => idsOf(m.draw()).filter((id) => /^space-/.test(id) && !/^space-(archive|restore)-/.test(id)).map((id) => id.slice(6));

// ---- FLD-1 ----
test("FLD-1 the list draws folders, subfolders first, and the spaces in them; with no folder it is the plain list", async () => {
  const m = await boot({ ids: ["s1", "s2", "s3", "s4"], list: [fd("f1", ["s1"]), fd("g1", ["s3"]), "s2"], parents: { g1: "f1" } });
  assert.deepEqual(listIds(m.draw()), ["folder-f1", "folder-g1", "space-s3", "space-s1", "space-s2", "space-s4"]);
  clean(m);
  const plain0 = await boot({ ids: ["s1", "s2"] });
  assert.deepEqual(listIds(plain0.draw()), ["space-s1", "space-s2"]);
  assert.deepEqual(idsOf(plain0.draw()).filter((id) => /^(folder-|machine-(local|box)$)/.test(id)), [], "no folder and one machine: nothing new is drawn");
  clean(plain0);
});

test("FLD-1 with more than one machine each has its header and its own folders", async () => {
  const m = await boot({ ids: ["s1", "s2", "box/a", "box/b"], machines: away("ready"), list: [fd("f1", ["s1"]), fd("fb", ["box/a"], { on: "box" })] });
  assert.deepEqual(listIds(m.draw()), ["machine-local", "folder-f1", "space-s1", "space-s2", "machine-box", "folder-fb", "space-box/a", "space-box/b"]);
  clean(m);
});

// ---- FLD-2 ----
test("FLD-2 a click on a folder header folds and opens it, the state is kept, a folded one says how many and who needs you", async () => {
  const m = await boot({ ids: ["s1", "s2", "s3"], active: "s3", list: [fd("f1", ["s1", "s2"]), "s3"], status: { s2: "blocked" } });
  assert.ok(find(m.draw(), "space-s1"));
  let tree = await click(m, ID.folder("f1"));
  assert.equal(folderRec("f1").folded, true, "kept in the store");
  assert.deepEqual(onlyRuns("space.select"), [], "a click on a header selects nothing");
  assert.deepEqual(listIds(tree), ["folder-f1", "space-s3"]);
  const head = need(tree, ID.folder("f1"));
  assert.ok(textsOf(head).includes("2"), `the count of spaces; words: ${JSON.stringify(textsOf(head))}`);
  assert.ok(svgIn(head).some((p) => p.endsWith("triangle.svg")), "the triangle shape: one of them needs you");
  const again = await mount({ part: "spaces" });
  assert.deepEqual(listIds(again.draw()), ["folder-f1", "space-s3"], "after a restart it is still folded");
  tree = await click(m, ID.folder("f1"));
  assert.equal(folderRec("f1").folded, false);
  assert.deepEqual(listIds(tree), ["folder-f1", "space-s1", "space-s2", "space-s3"]);
  clean(m, again);
});

test("FLD-2 a folded folder with nobody waiting shows no triangle; a folded folder that holds the active space keeps that row", async () => {
  const m = await boot({ ids: ["s1", "s2", "s3"], active: "s2", list: [fd("f1", ["s1", "s2"], { folded: true }), "s3"], status: { s1: "working" } });
  const tree = m.draw();
  assert.deepEqual(listIds(tree), ["folder-f1", "space-s2", "space-s3"]);
  assert.ok(!svgIn(need(tree, ID.folder("f1"))).some((p) => p.endsWith("triangle.svg")));
  clean(m);
});

// ---- FLD-3 ----
test("FLD-3 the menu of a space has Move to folder (the folders of its machine, by path, and Out of the folder when it is in one) and New folder…", async () => {
  const list = [fd("f1", ["s1"], { name: "Work" }), fd("g1", [], { name: "Clients" }), fd("f2", [], { name: "Home" }), fd("fb", [], { name: "Elsewhere", on: "box" }), "s2", "box/a"];
  const m = await boot({ ids: ["s1", "s2", "box/a"], machines: away("ready"), list, parents: { g1: "f1" } });
  const inFolder = await rightClick(m, ID.space("s1"));
  for (const label of ["Move to folder", "New folder…", "Archive"]) assert.ok(rowByLabel(inFolder.draw(), label), label);
  let tree = await pressLabel(inFolder, "Move to folder");
  if (!rowByLabel(tree, "Work / Clients") && state.overlays.length > 1) tree = (await popup(state.overlays.length - 1)).draw();
  const w = words(tree);
  for (const path of ["Work", "Work / Clients", "Home", "Out of the folder"]) assert.ok(w.includes(path), `${path} in ${JSON.stringify(w)}`);
  assert.ok(!w.includes("Elsewhere"), "a folder of another machine is not offered");
  const loose = await rightClick(m, ID.space("s2"));
  let t2 = await pressLabel(loose, "Move to folder");
  if (!rowByLabel(t2, "Home") && state.overlays.length > 2) t2 = (await popup(state.overlays.length - 1)).draw();
  assert.ok(words(t2).includes("Home"), "control: the list is there");
  assert.ok(!words(t2).includes("Out of the folder"), "a loose space has no way out");
  clean(m, inFolder, loose);
});

test("FLD-3 Move to folder with a path puts the space in that folder; Out of the folder puts it at the top", async () => {
  const list = [fd("f1", ["s1"], { name: "Work" }), fd("g1", [], { name: "Clients" }), "s2"];
  const m = await boot({ ids: ["s1", "s2"], list, parents: { g1: "f1" } });
  const a = await rightClick(m, ID.space("s2"));
  let tree = await pressLabel(a, "Move to folder");
  let p = a;
  if (!rowByLabel(tree, "Work / Clients") && state.overlays.length > 1) { p = await popup(state.overlays.length - 1); tree = p.draw(); }
  await pressLabel(p, "Work / Clients");
  await m.settle();
  assert.deepEqual(folderRec("g1").spaces, ["s2"]);
  assert.ok(!store("space.folders").root.includes("s2"));
  const b = await rightClick(m, ID.space("s1"));
  let t2 = await pressLabel(b, "Move to folder");
  let q = b;
  if (!rowByLabel(t2, "Out of the folder") && state.overlays.length > 3) { q = await popup(state.overlays.length - 1); t2 = q.draw(); }
  await pressLabel(q, "Out of the folder");
  await m.settle();
  assert.deepEqual(folderRec("f1").spaces, []);
  assert.ok(store("space.folders").root.includes("s1"), "s1 is at the top now");
  clean(m, a, b);
});

async function typeName(p, value) {
  let tree = p.draw();
  const field = need(tree, ID.nameInput);
  const input = stubs.walk(field).find((n) => n.kind === "input");
  assert.ok(input, "the name field is an Input");
  during(p.base, (cx) => { input.arg.set_value(value); input.arg.fire("change", {}, cx); });
  return p.draw();
}
async function submitName(p) { return pressLabelId(p, ID.nameOk); }
async function pressLabelId(p, id) {
  const tree = p.draw();
  const node = need(tree, id);
  const fn = node.onClick ?? callsOf(node, "on_mouse_down").find((a) => a[0] === "left")?.[1];
  assert.ok(fn, `${id} can be pressed`);
  during(p.base, (cx) => fn(ev(), cx));
  await p.flush();
  return p.draw();
}

test("FLD-3 New folder… asks the name, then holds this space; the name is trimmed", async () => {
  const m = await boot({ ids: ["s1", "s2"] });
  const menu = await rightClick(m, ID.space("s1"));
  await pressLabel(menu, "New folder…");
  const last = state.overlays.length - 1;
  assert.ok(last >= 1, "a name popup is open");
  const ask = await popup(last);
  await typeName(ask, "  Work  ");
  await submitName(ask);
  await m.settle();
  const made = store("space.folders").root.find((e) => typeof e === "object");
  assert.ok(made, "a folder was stored");
  assert.equal(made.name, "Work");
  assert.deepEqual(made.spaces, ["s1"]);
  assert.equal(made.on, null);
  assert.ok(state.closed.includes(ask.overlay), "the popup closed");
  const drawn = listIds(m.draw());
  assert.equal(drawn[drawn.indexOf(ID.folder(made.id)) + 1], "space-s1", "s1 is drawn in it");
  clean(m, menu, ask);
});

test("FLD-3 an empty name is refused in words: nothing is stored and the popup stays", async () => {
  const m = await boot({ ids: ["s1"] });
  const menu = await rightClick(m, ID.space("s1"));
  await pressLabel(menu, "New folder…");
  const ask = await popup(state.overlays.length - 1);
  await typeName(ask, "");
  const before = words(ask.draw());
  const tree = await submitName(ask);
  assert.ok(words(tree).some((t) => !before.includes(t) && /[A-Za-z]{3}/.test(t)), "a message in words appears");
  await typeName(ask, "   ");
  await submitName(ask);
  assert.equal(writesTo("space.folders"), 0);
  assert.ok(!state.closed.includes(ask.overlay), "the name popup stays open");
  assert.ok(find(ask.draw(), ID.nameInput));
  await typeName(ask, "Ok");
  await submitName(ask);
  await m.settle();
  assert.ok(writesTo("space.folders") >= 1, "control: a real name is stored");
  clean(m, menu, ask);
});

test("FLD-3 a name of 61 characters is refused in words, one of 60 is stored", async () => {
  const m = await boot({ ids: ["s1"] });
  const menu = await rightClick(m, ID.space("s1"));
  await pressLabel(menu, "New folder…");
  const ask = await popup(state.overlays.length - 1);
  await typeName(ask, "x".repeat(61));
  const before = words(ask.draw());
  const tree = await submitName(ask);
  assert.ok(words(tree).some((t) => !before.includes(t) && /60/.test(t)), "the message names the limit");
  assert.equal(writesTo("space.folders"), 0);
  assert.ok(!state.closed.includes(ask.overlay), "the name popup stays open");
  await typeName(ask, "x".repeat(60));
  await submitName(ask);
  await m.settle();
  assert.equal(store("space.folders").root.find((e) => typeof e === "object")?.name, "x".repeat(60));
  clean(m, menu, ask);
});

test("FLD-3 the menu of a folder: New space here, New subfolder…, Rename…, Move to folder, Remove folder", async () => {
  const m = await boot({ ids: ["s1"], list: [fd("f1", ["s1"], { name: "Work" })] });
  const menu = await rightClick(m, ID.folder("f1"));
  for (const label of ["New space here", "New subfolder…", "Rename…", "Remove folder"]) assert.ok(rowByLabel(menu.draw(), label), label);
  assert.ok(!rowByLabel(menu.draw(), "Archive"), "a folder is not archived");
  clean(m, menu);
});

test("FLD-3 New subfolder… and Rename… ask a name and store it; the subfolder is on its parent's machine", async () => {
  const m = await boot({ ids: ["box/a"], machines: away("ready"), list: [fd("fb", ["box/a"], { name: "Work", on: "box" })] });
  const menu = await rightClick(m, ID.folder("fb"));
  await pressLabel(menu, "New subfolder…");
  const ask = await popup(state.overlays.length - 1);
  await typeName(ask, "Clients");
  await submitName(ask);
  await m.settle();
  const sub = store("space.folders").root.find((e) => typeof e === "object" && e.name === "Clients");
  assert.ok(sub);
  assert.equal(sub.on, "box");
  assert.equal(store("space.folders.parents")[sub.id], "fb");
  const menu2 = await rightClick(m, ID.folder("fb"));
  await pressLabel(menu2, "Rename…");
  const ask2 = await popup(state.overlays.length - 1);
  await typeName(ask2, "Projects");
  await submitName(ask2);
  await m.settle();
  assert.equal(folderRec("fb").name, "Projects");
  clean(m, menu, ask, menu2, ask2);
});

test("FLD-3 the Move to folder of a folder offers the other folders of its machine, never itself or what is inside it", async () => {
  const list = [fd("f1", [], { name: "Work" }), fd("g1", [], { name: "Clients" }), fd("f2", [], { name: "Home" })];
  const m = await boot({ ids: ["s1"], list, parents: { g1: "f1" } });
  const menu = await rightClick(m, ID.folder("f1"));
  let tree = await pressLabel(menu, "Move to folder");
  if (!rowByLabel(tree, "Home") && state.overlays.length > 1) tree = (await popup(state.overlays.length - 1)).draw();
  const w = words(tree);
  assert.ok(w.includes("Home"));
  assert.ok(!w.includes("Work") && !w.includes("Work / Clients"), `neither itself nor its subfolder: ${JSON.stringify(w)}`);
  clean(m, menu);
});

test("FLD-3 Remove folder closes nothing: what it held takes its place", async () => {
  const m = await boot({ ids: ["s1", "s2", "s3"], list: ["s3", fd("f1", ["s1", "s2"])] });
  const menu = await rightClick(m, ID.folder("f1"));
  await pressLabel(menu, "Remove folder");
  await m.settle();
  assert.ok(!store("space.folders").root.some((e) => typeof e === "object"), "the folder is gone");
  assert.deepEqual(listIds(m.draw()), ["space-s3", "space-s1", "space-s2"]);
  assert.deepEqual(onlyRuns("space.close"), []);
  assert.deepEqual(W.spaces.map((s) => s.id).sort(), ["s1", "s2", "s3"], "every space is still there");
  clean(m, menu);
});

// ---- FLD-4 ----
const WORLD4 = () => ({ ids: ["s1", "s2", "s3", "s4", "box/a"], machines: away("ready"), list: ["s1", fd("f1", ["s2", "s3"]), "s4", fd("fb", ["box/a"], { on: "box" })] });

test("FLD-4 a drag of a space onto a folder header puts it last in that folder, and the real order follows", async () => {
  const m = await boot(WORLD4());
  await drag(m, ID.space("s1"), [ID.space("s2")], ID.folder("f1"));
  assert.deepEqual(folderRec("f1").spaces, ["s2", "s3", "s1"]);
  assert.deepEqual(W.spaces.map((s) => s.id).filter((id) => !id.includes("/")), ["s2", "s3", "s1", "s4"]);
  assert.deepEqual(onlyRuns("space.select"), [], "a drag selects nothing");
  clean(m);
});

test("FLD-4 a drag of a space onto a space puts it at that place, also in another folder", async () => {
  const m = await boot(WORLD4());
  await drag(m, ID.space("s4"), [], ID.space("s2"));
  assert.deepEqual(folderRec("f1").spaces, ["s4", "s2", "s3"]);
  assert.deepEqual(W.spaces.map((s) => s.id).filter((id) => !id.includes("/")), ["s1", "s4", "s2", "s3"]);
  await drag(m, ID.space("s3"), [ID.space("s2")], ID.space("s1"));
  assert.ok(!folderRec("f1").spaces.includes("s3"), "out of the folder, at s1's place");
  assert.equal(order(m).indexOf("s3") + 1, order(m).indexOf("s1"), "right before s1");
  clean(m);
});

test("FLD-4 a drag in a store that lists no folder still puts the space at the place", async () => {
  const m = await boot({ ids: ["s1", "s2", "s3"] });
  await drag(m, ID.space("s3"), [ID.space("s2")], ID.space("s1"));
  assert.deepEqual(order(m), ["s3", "s1", "s2"]);
  assert.deepEqual(W.spaces.map((s) => s.id), ["s3", "s1", "s2"]);
  clean(m);
});

test("FLD-4 the place is marked while the pointer is over it, and not over a space of another machine", async () => {
  const m = await boot(WORLD4());
  const before = m.draw();
  const quiet = { s3: sig(need(before, ID.space("s3"))), s4: sig(need(before, ID.space("s4"))), head: sig(need(before, ID.folder("f1"))), box: sig(need(before, ID.space("box/a"))) };
  const { over } = await drag(m, ID.space("s1"), [], ID.space("s3"), { drop: false });
  assert.notEqual(sig(need(over, ID.space("s3"))), quiet.s3, "the place under the pointer is marked");
  assert.equal(sig(need(over, ID.space("s4"))), quiet.s4, "a row the pointer is not on is as it was");
  const onHeader = (await drag(m, ID.space("s1"), [], ID.folder("f1"), { drop: false })).over;
  assert.notEqual(sig(need(onHeader, ID.folder("f1"))), quiet.head, "a folder header is marked too");
  const foreign = (await drag(m, ID.space("s1"), [], ID.space("box/a"), { drop: false })).over;
  assert.equal(sig(need(foreign, ID.space("box/a"))), quiet.box, "another machine: no mark");
  clean(m);
});

test("FLD-4 a drop on another machine is refused: nothing is stored, nothing moves", async () => {
  const m = await boot(WORLD4());
  const runs = state.runs.length;
  W.writes = [];
  await drag(m, ID.space("s1"), [], ID.space("box/a"));
  await drag(m, ID.space("s1"), [ID.space("box/a")], ID.folder("fb"));
  assert.equal(writesTo("space.folders"), 0);
  assert.deepEqual(state.runs.slice(runs).filter(([n]) => n === "space.move"), []);
  await drag(m, ID.space("s1"), [], ID.folder("f1"));
  assert.ok(writesTo("space.folders") >= 1, "control: the same drag onto its own machine is stored");
  clean(m);
});

test("FLD-4 a drag of a folder header moves the folder among its siblings", async () => {
  const m = await boot({ ids: ["s1", "s2", "s3"], list: [fd("f1", ["s1"]), fd("f2", ["s2"]), fd("f3", ["s3"])] });
  await drag(m, ID.folder("f3"), [ID.folder("f2")], ID.folder("f1"));
  assert.deepEqual(store("space.folders").root.map((e) => e.id), ["f3", "f1", "f2"]);
  assert.deepEqual(listIds(m.draw()), ["folder-f3", "space-s3", "folder-f1", "space-s1", "folder-f2", "space-s2"]);
  assert.deepEqual(W.spaces.map((s) => s.id), ["s3", "s1", "s2"]);
  clean(m);
});

test("FLD-4 a press without a move still selects a space or folds a folder", async () => {
  const m = await boot({ ids: ["s1", "s2"], list: [fd("f1", ["s1"]), "s2"] });
  await click(m, ID.space("s2"));
  assert.deepEqual(onlyRuns("space.select"), [["space.select", { id: "s2" }]]);
  assert.equal(writesTo("space.folders"), 0);
  await click(m, ID.folder("f1"));
  assert.equal(folderRec("f1").folded, true);
  assert.equal(onlyRuns("space.select").length, 1, "the fold selected nothing");
  clean(m);
});

// ---- FLD-5 ----
const REPOS = { "/work/app": { top: "/work/app", common: "/work/app/.git" }, "/work/app-wt": { top: "/work/app-wt", common: "/work/app/.git" } };
const worktreeWorld = (extra = {}) => ({ ids: ["m1", "wt1", "m2"], folders: { m1: "/work/app", wt1: "/work/app-wt" }, list: [fd("f1", []), "m1", "m2"], git: REPOS, ...extra });
async function withWorktree(extra) {
  const m = await boot(worktreeWorld(extra));
  for (let i = 0; i < 8; i++) await m.round(2000);
  return m;
}

test("FLD-5 a worktree stays under its main and goes with it into a folder; it is no drag source and its menu has no Move to folder", async () => {
  const m = await withWorktree();
  assert.deepEqual(order(m), ["m1", "wt1", "m2"], "control: the worktree is drawn under its main");
  await drag(m, ID.space("wt1"), [], ID.folder("f1"));
  assert.equal(writesTo("space.folders"), 0, "no drag from a worktree");
  const mainMenu = await rightClick(m, ID.space("m1"));
  assert.ok(rowByLabel(mainMenu.draw(), "Move to folder"), "control: its main has the row");
  const wtMenu = await rightClick(m, ID.space("wt1"));
  assert.ok(!rowByLabel(wtMenu.draw(), "Move to folder"), "a worktree has none");
  await drag(m, ID.space("m1"), [], ID.folder("f1"));
  assert.deepEqual(listIds(m.draw()), ["folder-f1", "space-m1", "space-wt1", "space-m2"]);
  assert.deepEqual(W.spaces.map((s) => s.id), ["m1", "wt1", "m2"]);
  clean(m, mainMenu, wtMenu);
});

// ---- FLD-6 ----
test("FLD-6 New space here puts the new space in that folder; any other new space goes to the end of the root of its machine", async () => {
  const m = await boot({ ids: ["s1", "s2", "box/a"], machines: away("ready"), list: [fd("f1", ["s1"]), "s2", fd("fb", ["box/a"], { on: "box" })] });
  const menu = await rightClick(m, ID.folder("f1"));
  await pressLabel(menu, "New space here");
  assert.equal(W.created.length, 1, "one space.new");
  assert.equal(W.created[0].args.machine ?? "", "", "on this computer");
  await m.settle();
  assert.ok(folderRec("f1").spaces.includes(W.created[0].id), `the new space is in the folder: ${JSON.stringify(store("space.folders"))}`);
  await click(m, ID.newSpace);
  await m.settle();
  const loose = W.created[1].id;
  assert.ok(!store("space.folders").root.some((e) => typeof e === "object" && e.spaces.includes(loose)), "in no folder");
  const local = order(m).filter((id) => !id.includes("/"));
  assert.equal(local.at(-1), loose, "last of this computer's list");
  assert.deepEqual(W.spaces.map((s) => s.id).filter((id) => !id.includes("/")).at(-1), loose, "and last in the real order");
  const boxMenu = await rightClick(m, ID.folder("fb"));
  await pressLabel(boxMenu, "New space here");
  assert.equal(W.created[2].args.machine, "box", "a folder of box makes its space on box");
  await m.settle();
  assert.ok(folderRec("fb").spaces.includes(W.created[2].id));
  clean(m, menu, boxMenu);
});

test("FLD-6 a closed space leaves its folder only when its machine is ready; an empty folder stays", async () => {
  const m = await boot({ ids: ["s1", "s2", "s3"], machines: away("unavailable"), list: [fd("f1", ["s1", "s2"]), fd("e", []), fd("fb", ["box/a", "box/b"], { on: "box" })] });
  assert.deepEqual(folderRec("fb").spaces, ["box/a", "box/b"], "box is away: its spaces are not listed and nothing is lost");
  W.spaces = W.spaces.filter((s) => s.id !== "s2");
  await m.settle();
  assert.deepEqual(folderRec("f1").spaces, ["s1"], "control: a closed space of a ready machine goes");
  assert.ok(folderRec("e"), "an empty folder stays");
  assert.deepEqual(folderRec("fb").spaces, ["box/a", "box/b"]);
  W.machines = away("ready");
  W.spaces = [...W.spaces, sp0("box/a")];
  await m.settle();
  assert.deepEqual(folderRec("fb").spaces, ["box/a"], "box is ready and box/b is closed");
  clean(m);
});

// ---- FLD-7 ----
test("FLD-7 damaged data in the store still draws every space once", async () => {
  const m = await boot({ ids: ["s1", "s2", "s3", "box/a"], machines: away("ready"), list: ["s1", fd("a", ["s1", "s2", "box/a"], { weird: 1 }), null, 5, fd("b", ["s3"], { on: "ghost" })], parents: { a: "b", b: "a", z: "a" } });
  const seen = order(m);
  assert.deepEqual(seen.slice().sort(), ["box/a", "s1", "s2", "s3"]);
  clean(m);
});

// ---- Archived: spaces ----
const WORLD_A = (o = {}) => ({ ids: ["s1", "s2", "s3"], list: ["s1", fd("f1", ["s2", "s3"])], ...o });

test("ARC-1 the hover button archives a space: it goes to a folded Archived section at the end, with its count", async () => {
  const m = await boot(WORLD_A({ archived: { spaces: [], agents: ["a9"] } }));
  const tree = await hover(m, ID.space("s3"));
  await click(m, ID.spaceArchive("s3"), tree);
  await m.settle();
  assert.deepEqual(store("slate-herdr.archived"), { spaces: ["s3"], agents: ["a9"] }, "its own list only: the agents list is kept");
  const after = m.draw();
  assert.ok(!find(after, ID.space("s3")), "hidden from the list");
  const ids = listIds(after);
  assert.equal(ids.at(-1), "spaces-archived", "the section is the last of the list");
  const head = need(after, ID.spacesArchived);
  assert.ok(textsOf(head).includes("Archived") && textsOf(head).includes("1"), `title and count: ${JSON.stringify(textsOf(head))}`);
  assert.deepEqual(W.spaces.map((s) => s.id), ["s1", "s2", "s3"], "archived last in the real order (it was last already)");
  clean(m);
});

test("ARC-1 the menu row Archive hides a space; the section opens on a click and starts folded at each start", async () => {
  const m = await boot(WORLD_A());
  const menu = await rightClick(m, ID.space("s1"));
  await pressLabel(menu, "Archive");
  await m.settle();
  assert.deepEqual(store("slate-herdr.archived").spaces, ["s1"]);
  assert.deepEqual(W.spaces.map((s) => s.id), ["s2", "s3", "s1"], "archived spaces are last in the real order");
  assert.ok(!find(m.draw(), ID.space("s1")), "folded: no row");
  let tree = await click(m, ID.spacesArchived);
  assert.ok(find(tree, ID.space("s1")), "open: the row is there");
  assert.ok(idsOf(tree).indexOf(ID.space("s1")) > idsOf(tree).indexOf(ID.spacesArchived), "under its header");
  const again = await mount({ part: "spaces" });
  assert.ok(!find(again.draw(), ID.space("s1")), "a new start: folded again");
  tree = await click(m, ID.spacesArchived);
  assert.ok(!find(tree, ID.space("s1")), "a second click folds it");
  clean(m, menu, again);
});

test("ARC-1 a row in Archived selects its space on a click and has Restore, which puts it back in its folder", async () => {
  const m = await boot(WORLD_A({ archived: { spaces: ["s2"], agents: [] } }));
  assert.deepEqual(listIds(m.draw()), ["space-s1", "folder-f1", "space-s3", "spaces-archived"]);
  let tree = await click(m, ID.spacesArchived);
  await click(m, ID.space("s2"), tree);
  assert.deepEqual(onlyRuns("space.select"), [["space.select", { id: "s2" }]]);
  tree = m.draw();
  const menu = await rightClick(m, ID.space("s2"), tree);
  assert.ok(rowByLabel(menu.draw(), "Restore"), "Restore in the menu");
  assert.ok(!rowByLabel(menu.draw(), "Archive"), "and no Archive");
  tree = await hover(m, ID.space("s2"));
  await click(m, ID.spaceRestore("s2"), tree);
  await m.settle();
  assert.deepEqual(store("slate-herdr.archived").spaces, []);
  assert.deepEqual(listIds(m.draw()), ["space-s1", "folder-f1", "space-s2", "space-s3"], "back where it was, in its folder");
  assert.deepEqual(W.spaces.map((s) => s.id), ["s1", "s2", "s3"]);
  clean(m, menu);
});

test("ARC-1 the active space can be archived and stays active", async () => {
  const m = await boot(WORLD_A({ active: "s1" }));
  const tree = await hover(m, ID.space("s1"));
  await click(m, ID.spaceArchive("s1"), tree);
  await m.settle();
  assert.deepEqual(store("slate-herdr.archived").spaces, ["s1"]);
  assert.equal(W.spaces.find((s) => s.id === "s1").active, true);
  assert.deepEqual(onlyRuns("space.select").filter(([, a]) => a.id !== "s1"), [], "no other space is selected");
  assert.deepEqual(onlyRuns("space.close"), []);
  clean(m);
});

test("ARC-3 an archived space that needs you makes its Archived header show the triangle and Needs you, folded; it stays archived", async () => {
  const m = await boot(WORLD_A({ archived: { spaces: ["s3"], agents: [] }, status: { s3: "blocked" } }));
  const tree = m.draw();
  const head = need(tree, ID.spacesArchived);
  assert.ok(svgIn(head).some((p) => p.endsWith("triangle.svg")), "triangle");
  assert.ok(textsOf(head).includes("Needs you"), "in words");
  assert.ok(!find(tree, ID.space("s3")), "folded and archived");
  const calm = await boot(WORLD_A({ archived: { spaces: ["s3"], agents: [] }, status: { s3: "idle" } }));
  const h2 = need(calm.draw(), ID.spacesArchived);
  assert.ok(!svgIn(h2).some((p) => p.endsWith("triangle.svg")) && !textsOf(h2).includes("Needs you"), "control: nobody waits");
  clean(m, calm);
});

// ---- Archived: agents ----
const agent = (address, space, o = {}) => ({ address, pane: `p-${address}`, space, space_name: space, tab: `t-${address}`, tab_index: 1, tab_name: "1", status: o.status ?? "working", since: 1,
  app: "claude-code", program: { key: "claude", name: "Claude Code", icon: null, tint: false, shell: false, agent: true }, title: address, pane_name: null, seq: o.seq ?? 1, pinned: Boolean(o.pinned), focused: false });
const AG = () => [agent("t1", "s1", { seq: 1 }), agent("t2", "s1", { status: "blocked", seq: 2 }), agent("t3", "s2", { status: "idle", pinned: true, seq: 3 })];
const agentsWorld = (o = {}) => ({ part: "agents", ids: ["s1", "s2"], agents: AG(), ...o });
const titleCount = (tree) => {
  const title = stubs.walk(tree).find((n) => n.kids.includes("Agents"));
  assert.ok(title, "the Agents title");
  return textsOf(title).filter((t) => /^\d+$/.test(t));
};

test("ARC-2 next to the pin, a button archives the agent: it leaves its group for an Archived section at the end, with Restore", async () => {
  const m = await boot(agentsWorld({ archived: { spaces: ["s2"], agents: [] } }));
  const tree = await hover(m, ID.agent("t1"));
  const pin = need(tree, ID.pin("t1"));
  const button = need(tree, ID.agentArchive("t1"));
  assert.equal(parentMap(tree).get(button), parentMap(tree).get(pin), "next to the pin");
  assert.ok(hasWords(button), "a tooltip in words");
  await click(m, ID.agentArchive("t1"), tree);
  assert.deepEqual(store("slate-herdr.archived"), { spaces: ["s2"], agents: ["t1"] }, "its own list only: the spaces list is kept");
  let after = m.draw();
  assert.ok(find(after, ID.agentsArchived), "the section");
  assert.equal(idsOf(after).at(-1) === ID.agentsArchived || idsOf(after).indexOf(ID.agent("t1")) > idsOf(after).indexOf(ID.agentsArchived), true, "at the end");
  if (!find(after, ID.agent("t1"))) after = await click(m, ID.agentsArchived, after);
  const ids = idsOf(after);
  assert.ok(ids.indexOf(ID.agent("t1")) > ids.indexOf(ID.agentsArchived), "its row is under the Archived header");
  assert.equal(ids.filter((id) => id === ID.agent("t1")).length, 1, "and nowhere else");
  after = await hover(m, ID.agent("t1"), true, after);
  await click(m, ID.agentRestore("t1"), after);
  assert.deepEqual(store("slate-herdr.archived").agents, []);
  assert.ok(find(m.draw(), ID.agent("t1")));
  clean(m);
});

test("ARC-2 every agent of an archived space is hidden from its group and listed in Archived with no Restore of its own", async () => {
  const m = await boot(agentsWorld({ archived: { spaces: ["s1"], agents: [] } }));
  let tree = m.draw();
  assert.ok(find(tree, ID.agentsArchived));
  if (!find(tree, ID.agent("t1"))) tree = await click(m, ID.agentsArchived, tree);
  const ids = idsOf(tree);
  for (const a of ["t1", "t2"]) {
    assert.ok(ids.indexOf(ID.agent(a)) > ids.indexOf(ID.agentsArchived), `${a} is under Archived`);
    assert.ok(!find(tree, ID.agentRestore(a)), `${a} has no Restore`);
  }
  assert.ok(ids.indexOf(ID.agent("t3")) < ids.indexOf(ID.agentsArchived), "control: the agent of another space stays in its group");
  clean(m);
});

test("ARC-2 an archived agent is unpinned", async () => {
  const m = await boot(agentsWorld());
  const tree = await hover(m, ID.agent("t3"));
  await click(m, ID.agentArchive("t3"), tree);
  await m.flush();
  const label = W.hcCalls.some((a) => a[0] === "label" && a.includes("t3") && a.some((x) => /^herdr\.pinned=$/.test(String(x))));
  const pinCmd = state.runs.some(([n, a]) => n === "terminal.pin" && a.terminal === "t3" && a.pinned === false);
  assert.ok(label || pinCmd, `an unpin was sent; hc: ${JSON.stringify(W.hcCalls)}`);
  assert.deepEqual(store("slate-herdr.archived").agents, ["t3"]);
  clean(m);
});

test("ARC-2 the count in the title leaves the archived agents out", async () => {
  const m = await boot(agentsWorld());
  assert.deepEqual(titleCount(m.draw()), ["3"], "control: all three");
  const n = await boot(agentsWorld({ archived: { spaces: ["s1"], agents: ["t3"] } }));
  assert.deepEqual(titleCount(n.draw()), [], "none is left to count (the title shows no 0)");
  const k = await boot(agentsWorld({ archived: { spaces: ["s1"], agents: [] } }));
  assert.deepEqual(titleCount(k.draw()), ["1"]);
  clean(m, n, k);
});

test("ARC-3 an archived agent that needs you makes the Archived header of Agents show the triangle and Needs you, also folded", async () => {
  const m = await boot(agentsWorld({ archived: { spaces: [], agents: ["t2"] } }));
  let tree = m.draw();
  if (find(tree, ID.agent("t2"))) tree = await click(m, ID.agentsArchived, tree);
  assert.ok(!find(tree, ID.agent("t2")), "folded");
  const head = need(tree, ID.agentsArchived);
  assert.ok(svgIn(head).some((p) => p.endsWith("triangle.svg")));
  assert.ok(textsOf(head).includes("Needs you"));
  assert.deepEqual(store("slate-herdr.archived").agents, ["t2"], "still archived");
  const calm = await boot(agentsWorld({ archived: { spaces: [], agents: ["t1"] } }));
  let t2 = calm.draw();
  if (find(t2, ID.agent("t1"))) t2 = await click(calm, ID.agentsArchived, t2);
  assert.ok(!svgIn(need(t2, ID.agentsArchived)).some((p) => p.endsWith("triangle.svg")), "control: a working agent shows no triangle");
  clean(m, calm);
});

// ---- ARC-4 (R129) ----
test("ARC-4 ids in herdsidian.archived and nothing in slate-herdr.archived: every space and agent is drawn, and that store never changes", async () => {
  const theirs = { spaces: ["s2", "s3"], agents: ["t1"] };
  const m = await boot(WORLD_A({ extra: { "herdsidian.archived": theirs } }));
  delete state.shared["slate-herdr.archived"];
  const tree = await m.settle();
  assert.deepEqual(listIds(tree), ["space-s1", "folder-f1", "space-s2", "space-s3"], "no space is hidden");
  assert.ok(!find(tree, ID.spacesArchived));
  const hover1 = await hover(m, ID.space("s2"));
  await click(m, ID.spaceArchive("s2"), hover1);
  await m.settle();
  let t2 = m.draw();
  t2 = await click(m, ID.spacesArchived, t2);
  await click(m, ID.spaceRestore("s2"), await hover(m, ID.space("s2"), true, t2));
  await m.settle();
  assert.deepEqual(store("herdsidian.archived"), theirs, "never written");
  assert.ok(!W.writes.includes("herdsidian.archived"), "no write");
  assert.ok(!W.reads.includes("herdsidian.archived"), "no read");
  const g = await boot(agentsWorld({ extra: { "herdsidian.archived": theirs } }));
  const gt = g.draw();
  for (const a of ["t1", "t2", "t3"]) assert.ok(find(gt, ID.agent(a)), `${a} is drawn`);
  assert.ok(!W.reads.includes("herdsidian.archived"), "the agents part does not read it either");
  clean(m, g);
});

test("ARC-4 the ids of a closed space go from the archive when its machine is ready, and stay while it is away", async () => {
  const m = await boot({ ids: ["s1", "s2"], machines: away("unavailable"), archived: { spaces: ["s2", "s9", "box/b1"], agents: ["t1"] } });
  assert.deepEqual(store("slate-herdr.archived"), { spaces: ["s2", "box/b1"], agents: ["t1"] }, "s9 is closed on a ready machine; box/b1 is on a machine that is away");
  clean(m);
});

// ---- ORD-2 and WORDS-1 ----
test("ORD-2 the narrow rail draws no folder, keeps the order and hides the archived spaces", async () => {
  const world = { ids: ["s1", "s2", "s3", "s4"], list: [fd("f1", ["s3", "s1"]), "s2", "s4"], archived: { spaces: ["s2"], agents: [] } };
  const wide = await boot(world);
  assert.ok(find(wide.draw(), ID.folder("f1")), "control: the wide list has the folder");
  const real = W.spaces.map((s) => s.id);
  const narrow = await boot({ ...world, ids: real, px: 44 });
  const ids = idsOf(narrow.draw());
  assert.deepEqual(ids.filter((id) => /^folder-/.test(id) || /archived/.test(id)), []);
  assert.deepEqual(ids.filter((id) => /^space-/.test(id)), ["space-s3", "space-s1", "space-s4"]);
  clean(wide, narrow);
});

test("WORDS-1 every new control has a tooltip or a label in words, and the new text field has radius 4", async () => {
  const m = await boot(WORLD_A({ list: ["s1", fd("f1", ["s2", "s3"], { name: "Work" })], archived: { spaces: ["s1"], agents: [] } }));
  let tree = await hover(m, ID.space("s3"));
  assert.ok(hasWords(need(tree, ID.spaceArchive("s3"))), "archive button");
  tree = await click(m, ID.spacesArchived, tree);
  tree = await hover(m, ID.space("s1"), true, tree);
  assert.ok(hasWords(need(tree, ID.spaceRestore("s1"))), "restore button");
  assert.ok(hasWords(need(tree, ID.spacesArchived)), "Archived header");
  assert.ok(hasWords(need(tree, ID.folder("f1"))), "folder header");
  const menu = await rightClick(m, ID.space("s3"));
  await pressLabel(menu, "New folder…");
  const ask = await popup(state.overlays.length - 1);
  const ok = need(ask.draw(), ID.nameOk);
  assert.ok(hasWords(ok), "ok button");
  const t = ask.draw();
  const field = need(t, ID.nameInput);
  const up = parentMap(t).get(field);
  const near = [field, ...stubs.walk(field), ...(up ? [up] : [])];
  assert.ok(near.some((n) => callsOf(n, "rounded").some(([r]) => r === 4)), "radius 4");
  assert.ok(!near.some((n) => callsOf(n, "rounded").some(([r]) => r === 7)), "not the old radius 7");
  const a = await boot(agentsWorld({ archived: { spaces: [], agents: ["t2"] } }));
  let at = await hover(a, ID.agent("t1"));
  assert.ok(hasWords(need(at, ID.agentArchive("t1"))), "agent archive button");
  if (!find(at, ID.agent("t2"))) at = await click(a, ID.agentsArchived, at);
  at = await hover(a, ID.agent("t2"), true, at);
  assert.ok(hasWords(need(at, ID.agentRestore("t2"))), "agent restore button");
  assert.ok(hasWords(need(at, ID.agentsArchived)), "agents Archived header");
  clean(m, menu, ask, a);
});
