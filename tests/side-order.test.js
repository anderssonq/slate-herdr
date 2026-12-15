// AC-D3-FLD-1, 2, 4, 5, 7, ORD-1, ORD-2, PERF-1: the drawn list, the real order and the drop of mods/sh-side (side-order.js), and the
// real order as the view sets it through a fake core (late echo, a dropped move, a reorder by another window, a machine that is away).
// CONTRACT these tests assume (the spec fixes the names and the first two shapes; the rest is fixed here):
//   rows       [{ w: { id, machine, name, active, status }, tree }]  the rows SpaceList.ordered() makes: a worktree row (tree: true) follows its main.
//   folders    a model of side-folders.js (readFolders)             archived  the archive store { spaces: [id], agents: [address] }
//   sideTree({ rows, folders, archived, machine }) -> [{ type: "folder", id, depth, folded, count, needs } | { type: "space", row, depth }]
//       one machine (null: this computer); archived spaces are not in it; a folded folder keeps the active space's row.
//   sideOrder({ rows, folders, archived, machines }) -> [space id]    machines: [{ name, layout }] as machines() gives them
//   dropTarget({ source, over, rows, folders, archived }) -> null (refused) | { dest, ... }   source / over: { kind: "space" | "folder", id }
//       dest is what moveSpace(m, id, dest) (a space) or moveFolder(m, id, dest) (a folder) takes.
// A space dropped on a space takes that space's place: down, after it; up, before it; from another list, before it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Counts the builds of the tree: side-order.js is loaded with its sideTree wrapped (PERF-1).
globalThis.__sideCalls = { tree: 0 };
registerHooks({
  load(url, context, next) {
    const out = next(url, context);
    if (!url.endsWith("/mods/sh-side/side-order.js")) return out;
    let src = String(out.source);
    const fn = /export\s+function\s+sideTree\b/;
    const cst = /export\s+const\s+sideTree\b/;
    if (fn.test(src)) src = `${src.replace(fn, "function __sideTree")}\nexport function sideTree(...a) { globalThis.__sideCalls.tree++; return __sideTree(...a); }\n`;
    else if (cst.test(src)) src = `${src.replace(cst, "const __sideTree")}\nexport const sideTree = (...a) => { globalThis.__sideCalls.tree++; return __sideTree(...a); };\n`;
    else throw new Error("side-order.js must declare `export function sideTree` or `export const sideTree` (the count of PERF-1 wraps it)");
    return { ...out, source: src };
  },
});
const stubs = await import(new URL("support/mod-stubs.js", import.meta.url));
const { during } = await import(new URL("support/live-cx.js", import.meta.url));

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const S = () => load("mods/sh-side/side-order.js");
const F = () => load("mods/sh-side/side-folders.js");

const fd = (id, spaces = [], extra = {}) => ({ id, name: id, folded: false, on: null, spaces, ...extra });
const rec = (list) => ({ root: list, projects: {} });
const machineOf = (id) => (id.includes("/") ? id.slice(0, id.indexOf("/")) : null);
const row = (id, o = {}) => ({ w: { id, name: id, machine: machineOf(id), active: Boolean(o.active), status: o.status ?? null }, i: 0, g: null, tree: Boolean(o.tree) });
const NONE = { spaces: [], agents: [] };
const LOCAL = [{ name: null, layout: "ready" }];
const shape = (items) => items.map((x) => (x.type === "folder" ? `f:${x.id}@${x.depth}` : x.row.tree ? `w:${x.row.w.id}` : `s:${x.row.w.id}@${x.depth}`));

async function tree(rows, list, { parents = {}, archived = [], machine = null } = {}) {
  const [s, f] = await Promise.all([S(), F()]);
  return s.sideTree({ rows, folders: f.readFolders(rec(list), parents), archived: { spaces: archived, agents: [] }, machine });
}

test("FLD-1 loose spaces and folders are drawn in stored order, a folder's spaces one level in", async () => {
  const rows = ["s1", "s2", "s3", "s4"].map((id) => row(id));
  assert.deepEqual(shape(await tree(rows, ["s1", fd("f1", ["s2", "s3"]), "s4"])), ["s:s1@0", "f:f1@0", "s:s2@1", "s:s3@1", "s:s4@0"]);
});

test("FLD-1 with no folder the list is the rows as they come; a space the store does not list goes last", async () => {
  const rows = ["s1", "s2", "s3"].map((id) => row(id));
  assert.deepEqual(shape(await tree(rows, [])), ["s:s1@0", "s:s2@0", "s:s3@0"]);
  assert.deepEqual(shape(await tree(rows, [fd("f1", ["s3"])])), ["f:f1@0", "s:s3@1", "s:s1@0", "s:s2@0"]);
  assert.deepEqual(shape(await tree(rows, ["s2", fd("f1", ["ghost", "s3"])])), ["s:s2@0", "f:f1@0", "s:s3@1", "s:s1@0"], "an id of a closed space is not drawn");
});

test("FLD-1 subfolders come before the spaces of their folder, each level one deeper", async () => {
  const rows = ["s2", "s3", "s5", "s6"].map((id) => row(id));
  const list = [fd("f1", ["s2"]), fd("g1", ["s3", "s5"]), fd("h1", ["s6"])];
  assert.deepEqual(shape(await tree(rows, list, { parents: { g1: "f1", h1: "g1" } })), ["f:f1@0", "f:g1@1", "f:h1@2", "s:s6@3", "s:s3@2", "s:s5@2", "s:s2@1"]);
});

test("FLD-1 each machine has its own list: its folders and loose spaces, and a folder holds its own machine's spaces only", async () => {
  const rows = ["s1", "s2", "box/a", "box/b", "box/c"].map((id) => row(id));
  const list = [fd("f", ["s1"]), fd("g", ["box/a"], { on: "box" }), "box/c", "box/b"];
  assert.deepEqual(shape(await tree(rows, list, { machine: null })), ["f:f@0", "s:s1@1", "s:s2@0"]);
  assert.deepEqual(shape(await tree(rows, list, { machine: "box" })), ["f:g@0", "s:box/a@1", "s:box/c@0", "s:box/b@0"]);
});

test("FLD-2 a folded folder shows how many spaces it holds at every level and whether one needs you; open ones hide nothing", async () => {
  const rows = [row("s1"), row("s2", { status: "blocked" }), row("s3", { status: "working" }), row("s4")];
  const list = [fd("f1", ["s1"], { folded: true }), fd("g1", ["s2", "s3"]), "s4"];
  const items = await tree(rows, list, { parents: { g1: "f1" } });
  assert.deepEqual(shape(items), ["f:f1@0", "s:s4@0"], "folded: only its header");
  const head = items[0];
  assert.equal(head.folded, true);
  assert.equal(head.count, 3);
  assert.equal(head.needs, true);
  const calm = await tree([row("s1"), row("s2", { status: "working" }), row("s3", { status: "idle" })], [fd("f1", ["s1", "s2", "s3"], { folded: true })]);
  assert.equal(calm[0].count, 3);
  assert.equal(calm[0].needs, false, "working and idle need nobody");
  const open = await tree(rows, [fd("f1", ["s1", "s2"], { folded: false }), "s3", "s4"]);
  assert.deepEqual(shape(open), ["f:f1@0", "s:s1@1", "s:s2@1", "s:s3@0", "s:s4@0"]);
  assert.equal(open[0].folded, false);
});

test("FLD-2 a folded folder that holds the active space keeps that one row visible", async () => {
  const rows = [row("s1"), row("s2", { active: true }), row("s3")];
  const items = await tree(rows, [fd("f1", ["s1", "s2", "s3"], { folded: true })]);
  assert.deepEqual(shape(items), ["f:f1@0", "s:s2@1"]);
  assert.equal(items[0].folded, true);
  assert.equal(items[0].count, 3);
});

test("FLD-5 a worktree is drawn under its main checkout and goes with it into a folder, wherever the store has the worktree", async () => {
  const rows = [row("m1"), row("wt1", { tree: true }), row("m2")];
  assert.deepEqual(shape(await tree(rows, [fd("f1", ["m1"]), "m2"])), ["f:f1@0", "s:m1@1", "w:wt1", "s:m2@0"]);
  assert.deepEqual(shape(await tree(rows, [fd("f1", ["m1"]), fd("f2", ["wt1"]), "m2"])), ["f:f1@0", "s:m1@1", "w:wt1", "f:f2@0", "s:m2@0"]);
  const items = await tree(rows, [fd("f1", ["m1"], { folded: true }), "m2"]);
  assert.equal(items[0].count, 2, "the folder holds the main and its worktree");
});

test("FLD-5 when its main is gone a worktree stands alone where the store has it, else at the root", async () => {
  const rows = [row("wt1"), row("m2")];
  assert.deepEqual(shape(await tree(rows, [fd("f1", ["wt1"])])), ["f:f1@0", "s:wt1@1", "s:m2@0"]);
  assert.deepEqual(shape(await tree(rows, [fd("f1", [])])), ["f:f1@0", "s:wt1@0", "s:m2@0"]);
});

test("FLD-7 damaged data: every space is drawn once and nothing throws", async () => {
  const rows = ["s1", "s2", "s3", "box/a", "box/b"].map((id) => row(id));
  const list = ["s1", fd("a", ["s1", "s2", "box/a"]), "s1", null, 7, fd("b", ["box/b", "s3"], { on: "ghost", weird: { x: 1 } }), { id: "c", spaces: ["s3"] }];
  const seen = [];
  for (const machine of [null, "box", "ghost"]) {
    const items = await tree(rows, list, { parents: { a: "b", b: "a", c: "c" }, machine });
    seen.push(...items.filter((x) => x.type === "space").map((x) => x.row.w.id));
  }
  assert.deepEqual(seen.slice().sort(), ["box/a", "box/b", "s1", "s2", "s3"].sort());
});

test("ARC-1 an archived space is not in the drawn list; the others are", async () => {
  const rows = ["s1", "s2", "s3"].map((id) => row(id));
  assert.deepEqual(shape(await tree(rows, [fd("f1", ["s1", "s2"]), "s3"], { archived: ["s2"] })), ["f:f1@0", "s:s1@1", "s:s3@0"]);
  assert.deepEqual(shape(await tree(rows, [fd("f1", ["s1", "s2"]), "s3"], { archived: [] })), ["f:f1@0", "s:s1@1", "s:s2@1", "s:s3@0"]);
});

test("PERF-1 60 spaces in 15 folders: every space once, every folder once", async () => {
  const rows = Array.from({ length: 60 }, (_, i) => row(`s${i}`));
  const list = Array.from({ length: 15 }, (_, k) => fd(`f${k}`, [0, 1, 2, 3].map((j) => `s${k * 4 + j}`)));
  const items = await tree(rows, list);
  assert.equal(items.filter((x) => x.type === "folder").length, 15);
  assert.equal(new Set(items.filter((x) => x.type === "space").map((x) => x.row.w.id)).size, 60);
});

test("ORD-1 the real order is the drawn order, archived spaces last in their machine block, this computer first and the others by name", async () => {
  const [s, f] = await Promise.all([S(), F()]);
  const rows = ["zed/z1", "box/x", "a", "box/y", "b", "c", "d", "zed/z2"].map((id) => row(id));
  const m = f.readFolders(rec([fd("f1", ["c", "a"]), "d", "b", fd("bx", ["box/y"], { on: "box" })]), {});
  const machines = [{ name: "zed", layout: "ready" }, { name: "box", layout: "ready" }, { name: null, layout: "ready" }];
  const order = s.sideOrder({ rows, folders: m, archived: { spaces: ["b", "box/x"], agents: [] }, machines });
  assert.deepEqual(order, ["c", "a", "d", "b", "box/y", "box/x", "zed/z1", "zed/z2"]);
});

test("ORD-1 a worktree follows its main, a space the store does not list goes after the listed ones, before the archived", async () => {
  const [s, f] = await Promise.all([S(), F()]);
  const rows = [row("n1"), row("m1"), row("wt1", { tree: true }), row("a1"), row("n2")];
  const m = f.readFolders(rec(["m1", "a1"]), {});
  assert.deepEqual(s.sideOrder({ rows, folders: m, archived: { spaces: ["a1"], agents: [] }, machines: LOCAL }), ["m1", "wt1", "n1", "n2", "a1"]);
});

// ---- the drop ----
const base = () => ({
  rows: ["s1", "s2", "s3", "s4", "s5", "box/a"].map((id) => row(id)),
  list: ["s1", fd("f1", ["s2", "s3"]), fd("f2", ["s4"]), "s5", fd("fb", ["box/a"], { on: "box" })],
});
async function drop(source, over, { rows, list, parents = {} } = base()) {
  const [s, f] = await Promise.all([S(), F()]);
  const m = f.readFolders(rec(list), parents);
  const r = s.dropTarget({ source, over, rows, folders: m, archived: NONE });
  if (r === null) return null;
  const next = source.kind === "space" ? f.moveSpace(m, source.id, r.dest) : f.moveFolder(m, source.id, r.dest);
  return shape(s.sideTree({ rows, folders: next, archived: NONE, machine: null }));
}
const sp = (id) => ({ kind: "space", id });
const fo = (id) => ({ kind: "folder", id });

test("FLD-4 a space dropped on a folder header goes last in that folder, folded or not", async () => {
  assert.deepEqual(await drop(sp("s1"), fo("f2")), ["f:f1@0", "s:s2@1", "s:s3@1", "f:f2@0", "s:s4@1", "s:s1@1", "s:s5@0"]);
  assert.deepEqual(await drop(sp("s5"), fo("f1")), ["s:s1@0", "f:f1@0", "s:s2@1", "s:s3@1", "s:s5@1", "f:f2@0", "s:s4@1"]);
  const b = base();
  b.list[1].folded = true;
  assert.deepEqual(await drop(sp("s5"), fo("f1"), b), ["s:s1@0", "f:f1@0", "f:f2@0", "s:s4@1"], "folded: the header only, s5 is inside");
  b.list[1].folded = false;
  assert.deepEqual(await drop(sp("s5"), fo("f1"), b), ["s:s1@0", "f:f1@0", "s:s2@1", "s:s3@1", "s:s5@1", "f:f2@0", "s:s4@1"]);
});

test("FLD-4 a space dropped on a space takes its place, in the same folder (down: after it, up: before it)", async () => {
  assert.deepEqual(await drop(sp("s2"), sp("s3")), ["s:s1@0", "f:f1@0", "s:s3@1", "s:s2@1", "f:f2@0", "s:s4@1", "s:s5@0"]);
  assert.deepEqual(await drop(sp("s3"), sp("s2")), ["s:s1@0", "f:f1@0", "s:s3@1", "s:s2@1", "f:f2@0", "s:s4@1", "s:s5@0"]);
  assert.deepEqual(await drop(sp("s5"), sp("s1")), ["s:s5@0", "s:s1@0", "f:f1@0", "s:s2@1", "s:s3@1", "f:f2@0", "s:s4@1"]);
});

test("FLD-4 a space dropped on a space of another folder, or out of its folder, lands at that place", async () => {
  assert.deepEqual(await drop(sp("s5"), sp("s2")), ["s:s1@0", "f:f1@0", "s:s5@1", "s:s2@1", "s:s3@1", "f:f2@0", "s:s4@1"]);
  const a = await drop(sp("s1"), sp("s4"));
  assert.deepEqual(a.slice(0, 2), ["f:f1@0", "s:s2@1"]);
  assert.deepEqual(a.slice(3, 6).sort(), ["f:f2@0", "s:s1@1", "s:s4@1"].sort(), "s1 is in f2 beside s4");
  assert.equal(a.at(-1), "s:s5@0");
  const b = await drop(sp("s2"), sp("s5"));
  assert.ok(b.includes("s:s2@0") && b.includes("s:s5@0"), "s2 is out of f1, loose");
  assert.equal(Math.abs(b.indexOf("s:s2@0") - b.indexOf("s:s5@0")), 1, "beside s5");
  assert.ok(!b.includes("s:s2@1"));
});

test("FLD-4 another machine is refused: its spaces and its folders", async () => {
  assert.equal(await drop(sp("s1"), sp("box/a")), null);
  assert.equal(await drop(sp("s1"), fo("fb")), null);
  assert.equal(await drop(sp("box/a"), sp("s2")), null);
  assert.equal(await drop(sp("box/a"), fo("f1")), null);
  assert.ok(await drop(sp("s1"), sp("s2")), "the same machine is accepted");
});

test("FLD-4 a drag of a folder header moves the folder among its siblings", async () => {
  const rows = ["s1", "s2", "s3"].map((id) => row(id));
  const list = [fd("f1", ["s1"]), fd("f2", ["s2"]), fd("f3", ["s3"])];
  assert.deepEqual(await drop(fo("f3"), fo("f1"), { rows, list }), ["f:f3@0", "s:s3@1", "f:f1@0", "s:s1@1", "f:f2@0", "s:s2@1"]);
  assert.deepEqual(await drop(fo("f1"), fo("f3"), { rows, list }), ["f:f2@0", "s:s2@1", "f:f3@0", "s:s3@1", "f:f1@0", "s:s1@1"]);
  const sub = [fd("f1", ["s1"]), fd("g1", ["s2"]), fd("g2", ["s3"])];
  assert.deepEqual(await drop(fo("g2"), fo("g1"), { rows, list: sub, parents: { g1: "f1", g2: "f1" } }), ["f:f1@0", "f:g2@1", "s:s3@2", "f:g1@1", "s:s2@2", "s:s1@1"]);
});

test("FLD-5 a worktree row is no drag source", async () => {
  const rows = [row("m1"), row("wt1", { tree: true }), row("m2")];
  assert.equal(await drop(sp("wt1"), sp("m2"), { rows, list: [fd("f1", ["m1"]), "m2"] }), null);
  assert.ok(await drop(sp("m1"), sp("m2"), { rows, list: [fd("f1", ["m1"]), "m2"] }), "its main is a source");
});

test("FLD-4 a drop on itself, or a folder on what is inside it, never breaks the tree", async () => {
  const rows = ["s1", "s2"].map((id) => row(id));
  const list = [fd("f1", ["s1"]), fd("g1", ["s2"])];
  const parents = { g1: "f1" };
  const home = ["f:f1@0", "f:g1@1", "s:s2@2", "s:s1@1"];
  for (const r of [await drop(sp("s1"), sp("s1"), { rows, list, parents }), await drop(fo("f1"), fo("f1"), { rows, list, parents }), await drop(fo("f1"), fo("g1"), { rows, list, parents })]) {
    assert.ok(r === null || JSON.stringify(r) === JSON.stringify(home), `unchanged or refused, got ${JSON.stringify(r)}`);
  }
});

// ---- the view: a fake core ----
const H = globalThis.__herdsidianStubs.herdr;
const W = { spaces: [], machines: [], moves: [], pending: [], mode: "now", writes: [] };
const clock = { now: 1_000_000 };
Date.now = () => clock.now;
const freeze = (v) => { if (v && typeof v === "object") { Object.freeze(v); Object.values(v).forEach(freeze); } return v; };
const blockRank = (s, names) => (s.machine == null ? -1 : names.indexOf(s.machine));
function moveIn(id, index) {
  const names = [...new Set(W.spaces.map((s) => s.machine).filter((m) => m != null))].sort();
  const list = W.spaces.slice();
  const from = list.findIndex((s) => s.id === id);
  if (from < 0) return;
  list.splice(Math.max(0, Math.min(list.length - 1, index - 1)), 0, list.splice(from, 1)[0]);
  W.spaces = list.map((s, i) => [s, i]).sort((a, b) => blockRank(a[0], names) - blockRank(b[0], names) || a[1] - b[1]).map(([s]) => s);
}
H.theme = () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : `c:${String(k)}`) });
Object.assign(H, {
  spaces: () => W.spaces, panes: () => [], agents: () => [], terminals: () => [], machines: () => W.machines, keys: () => [], focused: () => null,
  checking: () => false, layoutOptions: () => ({}), updates: () => ({ app: {}, mode: "" }), setAgentOrder: () => null,
  window: () => ({ platform: "macos", titlebar: "none", fullscreen: false, visible: true, active: true }),
  watchFolder: () => Object.assign(new Promise(() => {}), { cancel() {} }),
  setShared: (key, value) => { W.writes.push(key); stubs.state.shared[key] = freeze(JSON.parse(JSON.stringify(value))); },
  hc: async () => ({ code: 0, stdout: JSON.stringify({ machines: W.machines.filter((m) => m.name).map((m) => ({ name: m.name, state: m.layout === "ready" ? "connected" : "asleep" })) }), stderr: "" }),
  run: (name, args) => {
    stubs.state.runs.push([name, args]);
    if (name !== "space.move") return null;
    W.moves.push({ id: args.id, index: args.index, at: clock.now });
    const there = W.machines.find((m) => m.name === machineOf(args.id));
    if (W.mode === "drop" || (there && there.layout !== "ready")) return null;
    const apply = () => moveIn(args.id, args.index);
    if (W.mode === "late") W.pending.push(apply); else apply();
    return null;
  },
});
const sp0 = (id) => ({ id, index: 0, name: id, named: true, folder: `/work/${id.replace("/", "-")}`, machine: machineOf(id), branch: null, active: false, status: null, tabs: [] });
const seed = (key, value) => { stubs.state.shared[key] = freeze(JSON.parse(JSON.stringify(value))); };
const SIDEBAR = (px) => ({ id: "root", children: [{ id: "sidebar", size: { px } }] });

function reset({ ids, machines = LOCAL, list = [], parents = {}, archived = [], px = 268 }) {
  W.spaces = ids.map(sp0); W.spaces[0].active = true;
  W.machines = machines; W.moves = []; W.pending = []; W.mode = "now"; W.writes = [];
  const s = stubs.state;
  s.shared = {}; s.runs = []; s.overlays = []; s.closed = []; s.props = {}; s.layout = SIDEBAR(px);
  s.exec = async () => ({ code: 128, stdout: "", stderr: "fatal: not a git repository" });
  seed("space.folders", rec(list)); seed("space.folders.parents", parents); seed("slate-herdr.archived", { spaces: archived, agents: [] });
  seed("space.colors", Object.fromEntries(ids.map((id) => [id, "ansi6"])));
  for (const k of ["machines.folded", "machines.reconnecting", "helpers.folded", "agents.changed", "idle.open", "agents.pendingPins"]) localStorage.removeItem(k);
}
async function mount(props = { part: "spaces" }) {
  stubs.state.props = props;
  const { default: Side } = await import(new URL("mods/sh-side/main.js", root));
  const errors = [], timers = [];
  const base = { notify() {}, stop_propagation() {}, write_to_clipboard() {}, focus_handle: () => globalThis.__herdsidianAnything(), sleep: () => new Promise(() => {}),
    timer: { after() {}, every: (ms, fn) => timers.push({ ms, fn, acc: 0 }) },
    spawn(task) { return Promise.resolve().then(() => task(base)).catch((e) => { errors.push(e); }); } };
  const view = new Side();
  during(base, (cx) => view.init({}, cx));
  const draw = () => during(base, (cx) => view.render(cx));
  const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
  const round = async (ms = 250) => {
    clock.now += ms;
    for (const t of timers) { t.acc += ms; if (t.acc >= t.ms) { t.acc = 0; during(base, (cx) => t.fn(cx)); } }
    await flush();
    draw();
  };
  return { view, draw, round, flush, errors };
}
const ids = () => W.spaces.map((s) => s.id);
async function run(m, ms) { for (let t = 0; t < ms; t += 250) await m.round(250); }

const FIVE = ["s1", "s2", "s3", "s4", "s5"];
const TARGET = ["s3", "s1", "s5", "s2", "s4"];
const SCRAMBLED = () => ({ ids: FIVE, list: [fd("f1", ["s3", "s1"]), "s5", "s2", "s4"] });
const quietEnd = (m, before) => assert.equal(W.moves.length, before, "no space.move after that");

test("ORD-1 the drawn order is already the real order: 20 s of renders and ticks never call space.move", async () => {
  reset({ ids: TARGET, list: [fd("f1", ["s3", "s1"]), "s5", "s2", "s4"] });
  const m = await mount();
  m.draw();
  await run(m, 20000);
  assert.deepEqual(W.moves, []);
  assert.deepEqual(m.errors, []);
});

test("ORD-1 a different real order is set by one batch of space.move, then never again", async () => {
  reset(SCRAMBLED());
  const m = await mount();
  m.draw();
  const first = W.moves.length;
  assert.ok(first > 0 && first <= FIVE.length, `one batch (${first})`);
  assert.ok(W.moves.every((x) => Number.isInteger(x.index) && x.index >= 1 && x.index <= FIVE.length && FIVE.includes(x.id)));
  await run(m, 20000);
  assert.deepEqual(ids(), TARGET);
  quietEnd(m, first);
  assert.deepEqual(m.errors, []);
});

test("ORD-1 a late echo (the real order changes 750 ms after the batch) sends no second batch", async () => {
  reset(SCRAMBLED());
  W.mode = "late";
  const m = await mount();
  m.draw();
  const first = W.moves.length;
  assert.ok(first > 0);
  await run(m, 750);
  assert.equal(W.moves.length, first, "still one batch while the echo is on its way");
  W.pending.splice(0).forEach((f) => f());
  await run(m, 20000);
  assert.deepEqual(ids(), TARGET);
  quietEnd(m, first);
});

test("ORD-1 an echo later than the settle time costs at most one more batch, then the order settles", async () => {
  reset(SCRAMBLED());
  W.mode = "late";
  const m = await mount();
  m.draw();
  const first = W.moves.length;
  await run(m, 3000);
  assert.ok(W.moves.length <= 2 * first, `at most two batches (${W.moves.length} for a batch of ${first})`);
  W.pending.splice(0).forEach((f) => f());
  await run(m, 5000);
  assert.deepEqual(ids(), TARGET);
  const settled = W.moves.length;
  await run(m, 20000);
  quietEnd(m, settled);
});

test("ORD-1 a move the core drops for good is tried at most twice: it never loops", async () => {
  reset(SCRAMBLED());
  W.mode = "drop";
  const m = await mount();
  m.draw();
  const first = W.moves.length;
  assert.ok(first > 0);
  await run(m, 30000);
  const at30 = W.moves.length;
  assert.ok(at30 <= 2 * first, `at most two batches (${at30} for a batch of ${first})`);
  await run(m, 30000);
  quietEnd(m, at30);
  assert.deepEqual(m.errors, []);
});

test("ORD-1 another window reorders the spaces: the order is set again once, then it is quiet", async () => {
  reset(SCRAMBLED());
  const m = await mount();
  await run(m, 5000);
  assert.deepEqual(ids(), TARGET);
  const settled = W.moves.length;
  W.spaces = W.spaces.slice().reverse();
  await run(m, 5000);
  assert.ok(W.moves.length > settled, "the drawn order wins");
  assert.ok(W.moves.length - settled <= FIVE.length, `one batch (${W.moves.length - settled})`);
  assert.deepEqual(ids(), TARGET);
  const again = W.moves.length;
  await run(m, 20000);
  quietEnd(m, again);
});

test("ORD-1 two windows over one store and one core never make it loop", async () => {
  reset(SCRAMBLED());
  W.mode = "late";
  const a = await mount(), b = await mount();
  a.draw(); b.draw();
  const first = W.moves.length;
  assert.ok(first > 0 && first <= 2 * FIVE.length);
  for (let t = 0; t < 750; t += 250) { await a.round(250); await b.round(0); }
  W.pending.splice(0).forEach((f) => f());
  for (let t = 0; t < 20000; t += 250) { await a.round(250); await b.round(0); }
  assert.deepEqual(ids(), TARGET);
  assert.ok(W.moves.length <= 2 * first, `bounded (${W.moves.length})`);
  const settled = W.moves.length;
  for (let t = 0; t < 20000; t += 250) { await a.round(250); await b.round(0); }
  quietEnd(a, settled);
});

const BOX = ["box/b1", "box/b2", "box/b3"];
const away = (layout) => [{ name: null, layout: "ready" }, { name: "box", layout }];

test("ORD-1 a machine that is away is not moved; when it is back its spaces are set once", async () => {
  reset({ ids: ["s1", "s2", "s3"], machines: away("unavailable"), list: [fd("bx", ["box/b3", "box/b1", "box/b2"], { on: "box" })] });
  const m = await mount();
  await run(m, 20000);
  assert.deepEqual(W.moves.filter((x) => x.id.startsWith("box/")), [], "nothing to move there");
  assert.deepEqual(stubs.state.shared["space.folders"].root[0].spaces, ["box/b3", "box/b1", "box/b2"], "the store keeps what the away machine holds");
  W.spaces = [...W.spaces, ...BOX.map(sp0)];
  W.machines = away("ready");
  await run(m, 20000);
  assert.deepEqual(ids().filter((id) => id.startsWith("box/")), ["box/b3", "box/b1", "box/b2"]);
  const back = W.moves.filter((x) => x.id.startsWith("box/")).length;
  assert.ok(back > 0 && back <= 2 * BOX.length, `bounded (${back})`);
  const settled = W.moves.length;
  await run(m, 20000);
  quietEnd(m, settled);
});

test("ORD-1 a machine that is listed but refuses every move costs a bounded number of moves; it settles when it answers again", async () => {
  reset({ ids: ["s1", ...BOX], machines: away("unavailable"), list: [fd("bx", ["box/b3", "box/b1", "box/b2"], { on: "box" })] });
  const m = await mount();
  await run(m, 30000);
  const refused = W.moves.length;
  assert.ok(refused <= 2 * BOX.length, `bounded while away (${refused})`);
  await run(m, 30000);
  quietEnd(m, refused);
  W.machines = away("ready");
  await run(m, 20000);
  assert.deepEqual(ids().filter((id) => id.startsWith("box/")), ["box/b3", "box/b1", "box/b2"]);
  const settled = W.moves.length;
  assert.ok(settled - refused <= 2 * BOX.length, `bounded once it is back (${settled - refused})`);
  await run(m, 20000);
  quietEnd(m, settled);
});

test("ORD-2 the narrow rail draws no folder, keeps the order of the spaces and hides the archived ones", async () => {
  const world = { ids: ["s1", "s2", "s3", "s4"], list: [fd("f1", ["s3", "s1"]), "s2", "s4"], archived: ["s2"] };
  reset({ ...world, px: 268 });
  const wide = await mount();
  await run(wide, 5000);
  const idsOf = (tree) => stubs.walk(tree).map((n) => n.nodeId).filter(Boolean);
  const open = idsOf(wide.draw());
  assert.ok(open.includes("folder-f1"), "control: the wide list draws the folder");
  assert.ok(!open.includes("space-s2"), "control: and hides the archived space");
  const real = ids();
  assert.deepEqual(real, ["s3", "s1", "s4", "s2"], "archived last, folder order first");
  reset({ ...world, px: 44 });
  W.spaces = real.map(sp0); W.spaces[0].active = true;
  const narrow = await mount();
  await run(narrow, 5000);
  const shown = idsOf(narrow.draw());
  assert.deepEqual(shown.filter((id) => id.startsWith("folder-")), []);
  assert.deepEqual(shown.filter((id) => id.startsWith("space-")), ["space-s3", "space-s1", "space-s4"]);
  assert.ok(!shown.some((id) => /archived/.test(id)));
  assert.deepEqual(narrow.errors, []);
});

test("PERF-1 60 spaces in 15 folders: a render writes nothing to shared and builds the tree once", async () => {
  const idsAll = Array.from({ length: 60 }, (_, i) => `s${i}`);
  const list = Array.from({ length: 15 }, (_, k) => fd(`f${k}`, [0, 1, 2, 3].map((j) => `s${k * 4 + j}`)));
  reset({ ids: idsAll, list });
  const m = await mount();
  await run(m, 5000);
  W.writes = [];
  globalThis.__sideCalls.tree = 0;
  const tree = m.draw();
  assert.deepEqual(W.writes, [], "no write to shared in a render");
  assert.equal(globalThis.__sideCalls.tree, 1, "one build of the tree for this machine");
  assert.equal(stubs.walk(tree).filter((n) => /^folder-/.test(n.nodeId ?? "")).length, 15);
  assert.equal(stubs.walk(tree).filter((n) => /^space-/.test(n.nodeId ?? "")).length, 60);
  globalThis.__sideCalls.tree = 0;
  for (let i = 0; i < 5; i++) m.draw();
  assert.deepEqual(W.writes, []);
  assert.equal(globalThis.__sideCalls.tree, 5);
});

test("FLD-2 the count of a folder leaves archived spaces out, and an archived one that needs you does not mark it (R130)", async () => {
  const [s, f] = await Promise.all([S(), F()]);
  const m = f.readFolders(rec([fd("a", ["s1", "s2"], { folded: true })]), {});
  const rows = [row("s1"), row("s2", { status: "blocked" })];
  const build = (spaces) => s.sideTree({ rows, folders: m, archived: { spaces, agents: [] }, machine: null })[0];
  assert.equal(build([]).count, 2);
  assert.ok(build([]).needs, "control: s2 needs you");
  assert.equal(build(["s2"]).count, 1);
  assert.ok(!build(["s2"]).needs, "the Archived header says it (ARC-3)");
});

test("FLD-4 a folder is dropped only on a sibling: a folder of another level or a child refuses it (R130)", async () => {
  const [s, f] = await Promise.all([S(), F()]);
  const m = f.readFolders(rec([fd("a"), fd("b"), fd("a1"), fd("b1")]), { a1: "a", b1: "b" });
  const drop = (from, to) => s.dropTarget({ source: { kind: "folder", id: from }, over: { kind: "folder", id: to }, rows: [], folders: m, archived: NONE });
  assert.ok(drop("a", "b")?.dest, "control: siblings");
  for (const [from, to] of [["a1", "b1"], ["a1", "b"], ["a", "a1"], ["a", "a"]]) assert.equal(drop(from, to), null, `${from} on ${to}`);
});
