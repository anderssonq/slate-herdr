// Regression tests of the D3 code review (mods/sh-side): git that is not known yet, "New space here" on a machine that is away or with a
// command that fails, archived helpers, the title count, slow echoes of space.move, the drag look, long stored names, agents of an away machine.
// The spaces here have a tab and a pane with a live folder, as in the app; a view is driven with a cx that dies with its call (live-cx.js).
import { test } from "node:test";
import assert from "node:assert/strict";

const stubs = await import(new URL("support/mod-stubs.js", import.meta.url));
const { during } = await import(new URL("support/live-cx.js", import.meta.url));
const H = globalThis.__herdsidianStubs.herdr;
const { state } = stubs;
const mod = (name) => import(new URL(`../mods/sh-side/${name}`, import.meta.url));

const W = { spaces: [], panes: [], machines: [], agents: [], terminals: [], git: () => null, moves: [], queue: [], echo: 0, drop: false, created: [], failNew: false };
const clock = { now: 9_000_000 };
Date.now = () => clock.now;
const plain = (v) => JSON.parse(JSON.stringify(v));
const freeze = (v) => { if (v && typeof v === "object") { Object.freeze(v); Object.values(v).forEach(freeze); } return v; };
const machineOf = (id) => (id.includes("/") ? id.slice(0, id.indexOf("/")) : null);
const LOCAL = [{ name: null, layout: "ready" }];
const withBox = (layout) => [...LOCAL, { name: "box", layout }];
const space = (id, o = {}) => ({ id, index: 0, name: id, named: true, folder: `/work/${id}`, machine: machineOf(id), branch: null, active: false, status: null, tabs: [{ id: `tab-${id}`, name: "1", named: false }], ...o });
const pane = (id, cwd = `/work/${id}`) => ({ pane: `pane-${id}`, tab: `tab-${id}`, terminal: `term-${id}`, cwd, status: null, program: { shell: true } });
const fd = (id, spaces = [], extra = {}) => ({ id, name: id, folded: false, on: null, spaces, ...extra });
const seed = (key, value) => { state.shared[key] = freeze(plain(value)); };

function moveIn({ id, index }) {
  const from = W.spaces.findIndex((s) => s.id === id);
  if (from < 0) return;
  const list = W.spaces.slice();
  list.splice(index - 1, 0, list.splice(from, 1)[0]);
  W.spaces = list;
}
H.theme = () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : `c:${String(k)}`) });
Object.assign(H, {
  spaces: () => W.spaces, panes: () => W.panes, agents: () => W.agents, terminals: () => W.terminals, machines: () => W.machines, keys: () => [], focused: () => null,
  checking: () => false, layoutOptions: () => ({}), updates: () => ({ app: {}, mode: "" }), setAgentOrder: () => null,
  window: () => ({ platform: "macos", titlebar: "none", fullscreen: false, visible: true, active: true }),
  watchFolder: () => Object.assign(new Promise(() => {}), { cancel() {} }),
  setShared: (key, value) => { state.shared[key] = freeze(plain(value ?? null)); },
  hc: async (args) => (args[0] === "machine"
    ? { code: 0, stdout: JSON.stringify({ machines: W.machines.filter((m) => m.name).map((m) => ({ name: m.name, state: m.layout === "ready" ? "connected" : "asleep" })) }), stderr: "" }
    : { code: 0, stdout: "", stderr: "" }),
  run: (name, args = {}) => {
    state.runs.push([name, args]);
    if (name === "space.move") {
      W.moves.push(args);
      if (W.drop) return null;
      if (W.echo) W.queue.push({ at: clock.now + W.echo, args }); else moveIn(args);
    }
    if (name === "space.new") {
      if (W.failNew) throw new Error("layout unavailable");
      W.created.push(args);
    }
    return null;
  },
});
const NOT_REPO = { code: 128, stdout: "", stderr: "fatal: not a git repository" };
const ok = (stdout) => ({ code: 0, stdout: `${stdout}\n`, stderr: "" });
// `places`: folder -> { top, common }; a folder it does not have is no repo.
const gitOf = (places) => async (args, cwd) => {
  const at = places[cwd];
  if (!at) return NOT_REPO;
  if (args.includes("--show-toplevel")) return ok(at.top);
  if (args.includes("--git-common-dir")) return ok(at.common);
  return args[0] === "symbolic-ref" ? ok("refs/heads/main") : { code: 1, stdout: "", stderr: "no upstream" };
};

async function boot({ ids = [], list = [], parents = {}, archived = {}, machines = LOCAL, git = gitOf({}), part = "spaces", agents = [], terminals = [] }) {
  Object.assign(W, { spaces: ids.map((id, i) => space(id, { active: i === 0 })), panes: ids.map((id) => pane(id)), machines, agents, terminals, git, moves: [], queue: [], echo: 0, drop: false, created: [], failNew: false });
  Object.assign(state, { shared: {}, runs: [], overlays: [], closed: [], toasts: [], layout: { id: "root", children: [{ id: "sidebar", size: { px: 268 } }] } });
  state.exec = (_cmd, args, opts) => W.git(args, opts?.cwd);
  localStorage.removeItem("folders.newSpaces");
  seed("space.folders", { root: list, projects: {} });
  seed("space.folders.parents", parents);
  seed("slate-herdr.archived", { spaces: [], agents: [], ...archived });
  seed("space.colors", Object.fromEntries(ids.map((id) => [id, "ansi6"])));
  return mount({ part });
}
async function mount(props) {
  state.props = props;
  const { default: Side } = await mod("main.js");
  const errors = [], timers = [];
  const base = { notify() {}, stop_propagation() {}, write_to_clipboard() {}, focus_handle: () => globalThis.__herdsidianAnything(), sleep: () => new Promise(() => {}),
    timer: { after() {}, every: (ms, fn) => timers.push({ ms, fn, acc: 0 }) },
    spawn: (task) => Promise.resolve().then(() => task(base)).catch((e) => { errors.push(e); }) };
  const view = new Side();
  during(base, (cx) => view.init({}, cx));
  const m = { errors };
  m.call = (fn, e = { button: "left", pressed_button: "left" }) => during(base, (cx) => fn(e, cx));
  m.draw = () => during(base, (cx) => view.render(cx));
  m.round = async (ms = 250) => {
    clock.now += ms;
    const due = W.queue.filter((q) => q.at <= clock.now);
    W.queue = W.queue.filter((q) => q.at > clock.now);
    for (const q of due) { moveIn(q.args); m.draw(); } // each move echoes on its own
    for (const t of timers) { t.acc += ms; if (t.acc >= t.ms) { t.acc = 0; during(base, (cx) => t.fn(cx)); } }
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    return m.draw();
  };
  m.run = async (ms) => { let tree = m.draw(); for (let t = 0; t < ms; t += 250) tree = await m.round(); return tree; };
  return m;
}
const popup = async () => { const o = state.overlays.at(-1); return mount({ ...o.spec.props, overlay: o.id }); };
const clean = (...ms) => { for (const m of ms) assert.deepEqual(m.errors.map(String), []); };
const find = (tree, id) => stubs.findById(tree, id);
const need = (tree, id) => { const n = find(tree, id); assert.ok(n, `${id} is drawn`); return n; };
const ids = (tree) => stubs.walk(tree).map((n) => n.nodeId).filter(Boolean);
const words = (node) => stubs.walk(node).flatMap((n) => n.kids.filter((k) => typeof k === "string"));
const handler = (node, name, button) => node.calls.find(([n, a]) => n === name && (button === undefined || a[0] === button))[1].find((a) => typeof a === "function");
const drawn = (tree) => ids(tree).filter((id) => /^space-(?!archive|restore)/.test(id)).map((id) => id.slice(6));
const real = () => W.spaces.map((s) => s.id);
const hover = (m, id) => { m.call((_e, cx) => handler(need(m.draw(), id), "on_hover")(true, cx)); return m.draw(); };
const menuRow = (tree, label) => stubs.walk(tree).find((n) => n.onClick && words(n).includes(label));
const folder = (id) => state.shared["space.folders"].root.find((e) => e?.id === id);

// ---- 1: a place whose git is not known yet ----
const REPO = { "/work/m1": { top: "/work/m1", common: "/work/m1/.git" }, "/work/wt": { top: "/work/wt", common: "/work/m1/.git" }, "/work/wt/src": { top: "/work/wt", common: "/work/m1/.git" } };
const TREE_WORLD = { ids: ["m1", "wt", "x"], list: ["m1", "x"], git: gitOf(REPO) };

test("1 a mount with the order already right moves nothing while the git of a worktree is not known yet", async () => {
  const m = await boot(TREE_WORLD);
  const tree = await m.run(5000);
  assert.deepEqual(drawn(tree), ["m1", "wt", "x"], "control: the worktree is under its main");
  assert.deepEqual(W.moves, []);
  clean(m);
});

test("1 a cd in the first pane of a worktree moves nothing and the list does not jump while the new place is checked", async () => {
  const m = await boot(TREE_WORLD);
  await m.run(5000);
  W.moves = [];
  W.panes = W.panes.map((p) => (p.tab === "tab-wt" ? pane("wt", "/work/wt/src") : p));
  assert.deepEqual(drawn(m.draw()), ["m1", "wt", "x"], "right after the cd");
  await m.run(5000);
  assert.deepEqual(drawn(m.draw()), ["m1", "wt", "x"]);
  assert.deepEqual(W.moves, []);
  clean(m);
});

test("1 a cd to a place that cannot be checked keeps what was known, also while it is asked again", async () => {
  const m = await boot(TREE_WORLD);
  await m.run(5000);
  W.moves = [];
  const known = W.git;
  W.git = async (args, cwd) => (cwd === "/work/else" ? { code: 1, stdout: "", stderr: "timed out" } : known(args, cwd));
  W.panes = W.panes.map((p) => (p.tab === "tab-wt" ? pane("wt", "/work/else") : p));
  await m.run(130000);
  assert.deepEqual(drawn(m.draw()), ["m1", "wt", "x"]);
  assert.deepEqual(W.moves, []);
  clean(m);
});

test("1 a place that could not be checked does not change the list while a slow check asks it again", async () => {
  const m = await boot(TREE_WORLD);
  await m.run(5000);
  W.moves = [];
  const known = W.git;
  let asked = 0, hang = false;
  W.git = (args, cwd) => {
    if (cwd !== "/work/else") return known(args, cwd);
    asked++;
    return hang ? new Promise(() => {}) : Promise.resolve({ code: 1, stdout: "", stderr: "timed out" });
  };
  W.panes = W.panes.map((p) => (p.tab === "tab-wt" ? pane("wt", "/work/else") : p));
  await m.run(5000);
  const before = asked;
  hang = true;
  W.spaces = W.spaces.map((s) => ({ ...s, active: s.id === "wt" })); // the place of the active space is asked again
  await m.run(130000);
  assert.ok(asked > before, "control: it was asked again and that check is still open");
  assert.deepEqual(drawn(m.draw()), ["m1", "wt", "x"]);
  assert.deepEqual(W.moves, []);
  clean(m);
});

test("1 a place that git refuses for another reason is an answer: the old repo of the space goes", async () => {
  for (const stderr of ["fatal: detected dubious ownership in repository at '/work/else'", "fatal: no es un repositorio git"]) {
    const m = await boot(TREE_WORLD);
    await m.run(5000);
    const known = W.git;
    W.git = async (args, cwd) => (cwd === "/work/else" ? { code: 128, stdout: "", stderr } : known(args, cwd));
    W.panes = W.panes.map((p) => (p.tab === "tab-wt" ? pane("wt", "/work/else") : p));
    const tree = await m.run(5000);
    assert.ok(!words(need(tree, "space-wt")).includes("main"), "no branch of the old place");
    assert.deepEqual(drawn(tree), ["m1", "x", "wt"], "it is no worktree of m1 any more");
    clean(m);
  }
});

test("1 a check that fails or never answers does not block the order for ever", async () => {
  for (const [name, git] of [["fails", async () => ({ code: 1, stdout: "", stderr: "timed out" })], ["rejects", async () => { throw new Error("no git"); }], ["never answers", () => new Promise(() => {})]]) {
    const m = await boot({ ids: ["a", "b", "c"], list: ["c", "a", "b"], git });
    await m.run(60000);
    assert.deepEqual(real(), ["c", "a", "b"], name);
    clean(m);
  }
});

test("1 a machine whose spaces are not checked yet does not hold the order of another machine", async () => {
  const git = (args, cwd) => (cwd.startsWith("/work/box") ? new Promise(() => {}) : Promise.resolve(NOT_REPO));
  const m = await boot({ ids: ["a", "b", "box/x", "box/y"], machines: withBox("ready"), list: ["b", "a", "box/y", "box/x"], git });
  for (let t = 0; t < 12; t++) await m.round();
  assert.deepEqual(real(), ["b", "a", "box/x", "box/y"], "this computer is in order, box waits for its git");
  clean(m);
});

// ---- 2: New space here ----
async function newSpaceHere(m, id) {
  m.call(handler(need(m.draw(), `folder-${id}`), "on_mouse_down", "right"));
  return popup();
}

test("2 New space here on a machine that is not ready is refused in words; its old spaces are not filed when it is back", async () => {
  for (const layout of ["unavailable", "loading"]) {
    const m = await boot({ ids: ["a"], machines: withBox(layout), list: ["a", fd("fb", [], { on: "box" })] });
    await m.run(1000);
    const menu = await newSpaceHere(m, "fb");
    const row = menuRow(menu.draw(), "New space here");
    assert.ok(words(row).some((t) => t !== "New space here" && /[a-z]{3}/i.test(t)), `the row says why: ${JSON.stringify(words(row))}`);
    assert.ok(row.calls.some(([n, [t]]) => n === "tooltip" && /box/.test(t)), "and names the machine");
    menu.call(row.onClick);
    assert.deepEqual(W.created, [], "no command");
    assert.equal(localStorage.getItem("folders.newSpaces"), null, "no marker");
    W.machines = withBox("ready");
    W.spaces = [...W.spaces, space("box/old")];
    W.panes = [...W.panes, pane("box/old")];
    await m.run(3000);
    assert.deepEqual(folder("fb").spaces, [], "an old space is not filed");
    clean(m, menu);
  }
});

test("2 a space.new that fails leaves no marker and says so", async () => {
  const m = await boot({ ids: ["a"], list: ["a", fd("f", [])] });
  await m.run(1000);
  const menu = await newSpaceHere(m, "f");
  W.failNew = true;
  menu.call(menuRow(menu.draw(), "New space here").onClick);
  assert.equal(state.toasts.length, 1);
  W.spaces = [...W.spaces, space("later")];
  W.panes = [...W.panes, pane("later")];
  await m.run(3000);
  assert.deepEqual(folder("f").spaces, [], "another new space is not filed");
  clean(m, menu);
});

// ---- 3, 4, 8: agents ----
const agent = (address, o = {}) => ({ address, pane: `pane-${address}`, space: "s1", space_name: "s1", tab: `t-${address}`, tab_index: 1, tab_name: "1", status: "working", since: 1, app: "claude-code",
  program: { key: "claude", name: "Claude Code", icon: null, agent: true }, title: address, pane_name: null, seq: 1, pinned: false, focused: false, ...o });
const terminal = (address, o = {}) => ({ address, state: "live", parent: null, labels: {}, status: "working", name: address, program: {}, ...o });
const FAMILY = { part: "agents", ids: ["s1"], terminals: [terminal("top"), terminal("kid", { parent: "top" }), terminal("other")] };
const title = (tree) => words(stubs.walk(tree).find((n) => n.kids.includes("Agents")));

test("3 a pinned helper that is archived shows in Archived with Restore, and not under its parent", async () => {
  const m = await boot({ ...FAMILY, agents: [agent("top"), agent("kid", { pinned: true }), agent("other")] });
  m.call(need(hover(m, "agent-kid"), "agent-archive-kid").onClick);
  W.agents = [agent("top"), agent("kid"), agent("other")];
  await m.run(5000);
  assert.deepEqual(state.shared["slate-herdr.archived"].agents, ["kid"]);
  m.call(need(m.draw(), "agents-archived").onClick);
  const order = ids(m.draw());
  assert.ok(order.indexOf("agent-kid") > order.indexOf("agents-archived"), "its row is in Archived");
  assert.ok(!order.includes("helper-top-kid"), "and not under its parent");
  m.call(need(hover(m, "agent-kid"), "agent-restore-kid").onClick);
  assert.ok(ids(m.draw()).includes("helper-top-kid"), "restored: a helper of its parent again");
  clean(m);
});

test("4 the title leaves out the helpers of an archived agent, in the count and in \"needs you\"", async () => {
  const world = { ...FAMILY, agents: [agent("top"), agent("kid", { status: "blocked" }), agent("other")] };
  const all = await boot(world);
  assert.ok(title(all.draw()).includes("3"), "control");
  const m = await boot({ ...world, archived: { agents: ["top"] } });
  assert.ok(title(m.draw()).includes("1"), `only the other one: ${JSON.stringify(title(m.draw()))}`);
  seed("agents.sort", "grouped");
  assert.ok(!title(m.draw()).some((t) => /need/.test(t)), "its helper does not ask in the title");
  clean(all, m);
});

test("8 an archived agent of a machine that is away keeps its mark, whatever terminals() still lists there", async () => {
  const m = await boot({ part: "agents", ids: ["s1"], machines: withBox("unavailable"), archived: { agents: ["gone", "box/t1", "box/t2"] }, agents: [agent("top")],
    terminals: [terminal("top"), terminal("box/t1", { state: "dead" })] });
  await m.run(31000);
  assert.deepEqual(state.shared["slate-herdr.archived"].agents, ["box/t1", "box/t2"], "only the ended agent of this computer goes");
  W.machines = withBox("ready");
  W.terminals = [terminal("top"), terminal("box/t1")];
  await m.run(31000);
  assert.deepEqual(state.shared["slate-herdr.archived"].agents, ["box/t1"], "box is ready: box/t2 ended");
  clean(m);
});

// ---- 5: slow echoes ----
const FIVE = ["s1", "s2", "s3", "s4", "s5"];

test("5 two changes of the order close together, with an echo slower than the settle time, end in the last order", async () => {
  for (const echo of [1500, 3000, 6000]) {
    const m = await boot({ ids: FIVE, list: FIVE });
    await m.run(3000);
    assert.deepEqual(W.moves, [], "control: the order is right");
    W.echo = echo;
    const last = ["s4", "s5", "s2", "s1", "s3"];
    seed("space.folders", { root: ["s3", "s5", "s1", "s4", "s2"], projects: {} });
    await m.run(500);
    seed("space.folders", { root: last, projects: {} });
    await m.run(60000);
    assert.deepEqual(real(), last, `echo after ${echo} ms`);
    const sent = W.moves.length;
    await m.run(30000);
    assert.equal(W.moves.length, sent, "then it is quiet");
    clean(m);
  }
});

test("5 it still never loops: a core that drops every move, and another layout that sorts in its own way", async () => {
  const last = ["s4", "s5", "s2", "s1", "s3"];
  const drops = await boot({ ids: FIVE, list: FIVE });
  await drops.run(3000);
  W.drop = true;
  seed("space.folders", { root: ["s3", "s5", "s1", "s4", "s2"], projects: {} });
  await drops.run(500);
  seed("space.folders", { root: last, projects: {} });
  await drops.run(120000);
  assert.ok(W.moves.length <= 3 * FIVE.length, `one batch for the first order, two for the last (${W.moves.length})`);
  const other = await boot({ ids: FIVE, list: last });
  let rounds = 0;
  for (let t = 0; t < 480; t++) {
    const before = W.moves.length;
    await other.round();
    if (W.moves.length > before) { rounds++; W.spaces = FIVE.map((id) => space(id)); }
  }
  assert.ok(rounds > 0 && rounds <= 2, `two batches at most (${rounds})`);
  clean(drops, other);
});

// ---- 6: the drag look ----
test("6 a worktree row and an archived row do not dim as a drag source; a row that can be dragged does", async () => {
  const m = await boot({ ids: ["m1", "wt", "x", "old"], list: ["m1", "x", "old"], archived: { spaces: ["old"] }, git: gitOf(REPO) });
  await m.run(3000);
  m.call(need(m.draw(), "spaces-archived").onClick);
  const dims = (from) => {
    m.call(handler(need(m.draw(), `space-${from}`), "on_mouse_down", "left"));
    m.call(handler(need(m.draw(), `space-${from === "x" ? "m1" : "x"}`), "on_mouse_move"));
    return need(m.draw(), `space-${from}`).calls.some(([n]) => n === "opacity");
  };
  assert.equal(dims("x"), true, "control");
  assert.equal(dims("wt"), false);
  assert.equal(dims("old"), false);
  clean(m);
});

// ---- 7: long stored names ----
test("7 a stored name over 60 characters is kept by every other write; a new name and a rename have the limit", async () => {
  const f = await mod("side-folders.js");
  const long = `${"long ".repeat(20)}end`;
  const m = f.readFolders({ root: [fd("a", ["s1"], { name: long }), fd("b")], projects: {} }, {});
  const nameIn = (model, id) => f.foldersRecord(model).root.find((e) => e.id === id).name;
  for (const next of [m, f.setFolded(m, "a", true), f.moveSpace(m, "s2", { folder: "a" }), f.renameFolder(m, "b", "B")]) assert.equal(nameIn(next, "a"), long);
  assert.equal(nameIn(f.renameFolder(m, "a", "x".repeat(70)), "a").length, 60);
  assert.equal(nameIn(f.addFolder(m, { id: "n", name: "x".repeat(70), on: null }), "n").length, 60);
});
