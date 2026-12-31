// The leader of a space, the pin mark, the color of the space on an agent and the lines from a space to its agents
// (mods/sh-side: side-leader.js, space-agents.js, agents.js, menus.js), through main.js as Herdr drives it.
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
const stubs = await import(new URL("support/mod-stubs.js", import.meta.url));
const { during } = await import(new URL("support/live-cx.js", import.meta.url));
const { state } = stubs;
const H = globalThis.__herdsidianStubs.herdr;
const W = { spaces: [], agents: [], terminals: [], view: "split", calls: [], fails: () => false, toasts: [] };

H.theme = () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : k === "canvas" ? "#000000" : `c:${String(k)}`) });
Object.assign(H, {
  spaces: () => W.spaces, panes: () => [], agents: () => W.agents, terminals: () => W.terminals, machines: () => [{ name: null, layout: "ready" }], keys: () => [], focused: () => null,
  checking: () => false, layoutOptions: () => ({ sidebar_view: W.view }), updates: () => ({ app: {}, mode: "" }), setAgentOrder: () => null,
  window: () => ({ platform: "macos", titlebar: "none", fullscreen: false, visible: true, active: true }),
  watchFolder: () => Object.assign(new Promise(() => {}), { cancel() {} }),
  shared: (key) => state.shared[key], setShared: (key, value) => { state.shared[key] = value; },
  notify: (n) => { W.toasts.push(n.title); },
  // As herdr-core: `key=` removes a label, and a refused call changes nothing.
  hc: async (args) => {
    if (args[0] !== "label") return { code: 0, stdout: JSON.stringify({ machines: [] }), stderr: "" };
    W.calls.push(args.slice(1));
    if (W.fails(args)) return { code: 1, stdout: "", stderr: "no" };
    const terminal = W.terminals.find((k) => k.address === args[1]);
    for (const pair of args.slice(2)) {
      const [key, value] = pair.split("=");
      if (value) terminal.labels[key] = value; else delete terminal.labels[key];
      if (key === "herdr.pinned") W.agents.find((a) => a.address === args[1]).pinned = Boolean(value);
    }
    return { code: 0, stdout: "", stderr: "" };
  },
  run: (name, args = {}) => { state.runs.push([name, args]); return null; },
});

const agent = (address, space, o = {}) => ({ address, pane: `p-${address}`, space, space_name: space, tab: `t-${address}`, tab_index: 1, tab_name: `task ${address}`,
  status: "idle", since: 1, program: { key: "claude", name: "Claude Code", icon: "claude.svg", agent: true }, title: address, seq: 1, pinned: false, focused: false, ...o });
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };

async function mount(props) {
  state.props = props;
  const { default: Side } = await import(new URL("mods/sh-side/main.js", root));
  const base = { notify() {}, focus_handle: () => ({ focus() {} }), stop_propagation() {}, sleep: () => new Promise(() => {}), timer: { after() {}, every() {} }, spawn: (task) => Promise.resolve().then(() => task(base)) };
  const view = new Side();
  during(base, (cx) => view.init({}, cx));
  const m = { base, draw: () => during(base, (cx) => view.render(cx)) };
  m.draw();
  await settle();
  return m;
}
const COLORS = { s1: "#ff0000", s2: "#00ff00" };
async function boot({ agents, leaders = [], helpers = [], view = "split", part = "spaces", archived = { spaces: [], agents: [] }, sort }) {
  W.spaces = ["s1", "s2"].map((id) => ({ id, index: 0, name: id, folder: `/work/${id}`, machine: null, active: id === "s2", status: null,
    tabs: agents.filter((a) => a.space === id).map((a) => ({ id: a.tab, name: a.tab_name, named: true })) }));
  const terminals = agents.map((a) => ({ address: a.address, parent: null, state: "live", status: a.status, labels: { "herdr.space": a.space.split("/").at(-1), ...(leaders.includes(a.address) ? { "slate.leader": "1" } : {}) } }));
  Object.assign(W, { agents, terminals: [...terminals, ...helpers], view, calls: [], fails: () => false, toasts: [] });
  Object.assign(state, { runs: [], overlays: [], closed: [], layout: { id: "root", children: [{ id: "sidebar", size: { px: 268 } }] }, exec: async () => ({ code: 128, stdout: "", stderr: "" }),
    shared: { layout: "slate-herdr", "space.folders": { root: [], projects: {} }, "space.folders.parents": {}, "slate-herdr.archived": archived, "space.colors": { ...COLORS }, ...(sort ? { "agents.sort": sort } : {}) } });
  for (const k of ["helpers.folded", "agents.changed", "agents.pendingPins", "spaces.agentsFolded"]) localStorage.removeItem(k);
  localStorage.setItem("idle.open", "true");
  localStorage.setItem("spaces.agentsOpen", '["s1","s2"]');
  return mount({ part });
}

const find = (tree, id) => stubs.walk(tree).find((n) => n.nodeId === id) ?? null;
const need = (tree, id) => find(tree, id) ?? assert.fail(`${id} is not drawn: ${stubs.walk(tree).map((n) => n.nodeId).filter(Boolean)}`);
const icons = (node) => stubs.svgPaths(node).map((p) => p.split("/").pop());
const arg = (node, name) => node.calls.find(([k]) => k === name)?.[1][0];
const bgs = (node) => stubs.walk(node).filter((n) => arg(n, "size") === 8).map((n) => arg(n, "bg"));
const isBold = (node) => stubs.walk(node).some((n) => n.calls.some(([k]) => k === "font_semibold"));
const rightClick = (m, id) => during(m.base, (cx) => need(m.draw(), id).calls.find(([k, a]) => k === "on_mouse_down" && a[0] === "right")[1][1]({ button: "right" }, cx));
const menuOf = async (address) => mount({ menu: "agent", agent: address });
const labelsOf = (tree) => stubs.walk(tree).filter((n) => /^menu-item-/.test(n.nodeId ?? "")).map((n) => stubs.walk(n).flatMap((k) => k.kids.filter((c) => typeof c === "string"))[0]);
async function choose(address, label) {
  const m = await menuOf(address), tree = m.draw(), at = labelsOf(tree).indexOf(label);
  assert.ok(at >= 0, `${label} is not in ${labelsOf(tree)}`);
  during(m.base, (cx) => need(tree, `menu-item-${at}`).onClick({}, cx));
  await settle();
}
const leaders = () => W.terminals.filter((k) => k.labels?.["slate.leader"] === "1").map((k) => k.address);
// The lines of a row: "|" goes on to the next agent, "L" reaches its icon.
const linesOf = (row) => row.kids.filter((k) => k?.calls?.some(([n]) => n === "absolute")).map((k) => (k.calls.some(([n]) => n === "border_b") ? "L" : "|"));

test("a right click on an agent opens its menu, in the three lists that draw it", async () => {
  const pinned = () => [agent("a1", "s1", { pinned: true })];
  for (const [options, id] of [[{ part: "agents" }, "agent-a1"], [{}, "agent-in-space-a1"], [{ view: "unified" }, "strip-a1"]]) {
    const m = await boot({ agents: pinned(), ...options });
    rightClick(m, id);
    assert.deepEqual(state.overlays.at(-1)?.spec.props, { menu: "agent", agent: "a1" }, id);
  }
});

test("Mark as leader pins the agent in the same call and takes the mark off the old leader of that space only", async () => {
  await boot({ agents: [agent("a1", "s1"), agent("a2", "s1"), agent("b1", "s2")], leaders: ["a1", "b1"] });
  await choose("a2", "Mark as leader");
  assert.deepEqual(W.calls, [["a2", "slate.leader=1", "herdr.pinned=1"], ["a1", "slate.leader="]]);
  assert.deepEqual(leaders(), ["a2", "b1"]);
});

test("a refused mark leaves the old leader and says so", async () => {
  await boot({ agents: [agent("a1", "s1"), agent("a2", "s1")], leaders: ["a1"] });
  W.fails = (args) => args[1] === "a2";
  await choose("a2", "Mark as leader");
  assert.deepEqual(leaders(), ["a1"]);
  assert.deepEqual(W.toasts, ["Cannot mark the leader"]);
  assert.equal(W.calls.length, 1);
});

test("Remove as leader keeps the pin", async () => {
  await boot({ agents: [agent("a1", "s1", { pinned: true })], leaders: ["a1"] });
  await choose("a1", "Remove as leader");
  assert.deepEqual(W.calls, [["a1", "slate.leader="]]);
  assert.equal(W.agents[0].pinned, true);
});

test("the menu offers what fits the agent, and nothing for one that ended", async () => {
  const agents = [agent("a1", "s1", { pinned: true }), agent("a2", "s1"), agent("a3", "s1", { pinned: true }), agent("b1", "s2")];
  await boot({ agents, leaders: ["a1"], archived: { spaces: ["s2"], agents: ["a2"] } });
  const items = async (address) => labelsOf((await menuOf(address)).draw());
  assert.deepEqual(await items("a1"), ["Remove as leader", "Archive"]);
  assert.deepEqual(await items("a2"), ["Restore"]);
  assert.deepEqual(await items("b1"), []);
  assert.deepEqual(await items("a3"), ["Mark as leader", "Unpin", "Archive"]);
  assert.deepEqual(await items("gone"), []);
});

test("an old leader that quit its agent loses the mark too, also on another machine, and one in the same space id elsewhere keeps it", async () => {
  await boot({ agents: [agent("a1", "s1"), agent("a2", "s1")], leaders: ["a1"] });
  W.agents = W.agents.filter((a) => a.address !== "a1"); // Claude ended; its shell is live
  await choose("a2", "Mark as leader");
  assert.deepEqual(leaders(), ["a2"]);
  await boot({ agents: [agent("vps/t1", "vps/s1"), agent("vps/t2", "vps/s1"), agent("t1", "s1")], leaders: ["vps/t1", "t1"] });
  await choose("vps/t2", "Mark as leader");
  assert.deepEqual(leaders(), ["vps/t2", "t1"]);
});

test("a pin that the core refuses is said", async () => {
  await boot({ agents: [agent("a1", "s1")] });
  W.fails = () => true;
  await choose("a1", "Pin to the top");
  assert.deepEqual(W.toasts, ["Cannot pin the agent"]);
});

test("archiving a leader ends its role, from the menu and from the button of the row", async () => {
  await boot({ agents: [agent("a1", "s1", { pinned: true })], leaders: ["a1"] });
  await choose("a1", "Archive");
  assert.deepEqual([leaders(), W.agents[0].pinned], [[], false]);
  const m = await boot({ agents: [agent("a1", "s1", { pinned: true })], leaders: ["a1"], part: "agents" });
  during(m.base, (cx) => need(m.draw(), "agent-a1").calls.find(([k]) => k === "on_hover")[1][0](true, cx));
  assert.equal(find(m.draw(), "pin-a1"), null, "a leader has no pin button: it is always pinned");
  during(m.base, (cx) => need(m.draw(), "agent-archive-a1").onClick({}, cx));
  await settle();
  assert.deepEqual([leaders(), W.agents[0].pinned], [[], false]);
});

test("Archive in the menu archives the agent and unpins it", async () => {
  await boot({ agents: [agent("a1", "s1", { pinned: true })] });
  await choose("a1", "Archive");
  assert.deepEqual(state.shared["slate-herdr.archived"].agents, ["a1"]);
  assert.deepEqual(W.calls, [["a1", "herdr.pinned="]]);
});

test("the leader has a hat and a bold name, an agent that is only pinned a small pin, and the others neither", async () => {
  const agents = () => [agent("a1", "s1", { pinned: true }), agent("a2", "s1", { pinned: true }), agent("a3", "s1")];
  const want = { a1: [true, false, true], a2: [false, true, false], a3: [false, false, false] };
  for (const [options, prefix, ids] of [[{ part: "agents" }, "agent-", ["a1", "a2", "a3"]], [{}, "agent-in-space-", ["a1", "a2", "a3"]], [{ view: "unified" }, "strip-", ["a1", "a2"]]]) {
    const tree = (await boot({ agents: agents(), leaders: ["a1"], ...options })).draw();
    for (const id of ids) {
      const row = need(tree, prefix + id);
      // The word of the state is bold too, so the priority list is asked for the name only.
      const name = stubs.walk(row).find((n) => n.kids.some((k) => k === (prefix === "agent-" ? "s1" : `task ${id}`)));
      assert.deepEqual([icons(row).includes("hat.svg"), icons(row).includes("pin.svg"), isBold(name)], want[id], prefix + id);
    }
  }
});

test("a mark of a terminal that ended is not a leader", async () => {
  const m = await boot({ agents: [agent("a1", "s1")], leaders: ["a1"] });
  W.terminals[0].state = "exited";
  assert.ok(!icons(need(m.draw(), "agent-in-space-a1")).includes("hat.svg"));
});

test("an agent shows the color of its space: on its row by priority and when pinned, on the heading when grouped by space", async () => {
  const agents = () => [agent("a1", "s1", { pinned: true }), agent("a2", "s1"), agent("b1", "s2")];
  let tree = (await boot({ agents: agents(), part: "agents" })).draw();
  assert.deepEqual(["agent-a1", "agent-a2", "agent-b1"].map((id) => bgs(need(tree, id))), [["#ff0000"], ["#ff0000"], ["#00ff00"]]);
  tree = (await boot({ agents: agents(), part: "agents", sort: "grouped" })).draw();
  assert.deepEqual(["agent-a1", "agent-a2", "agent-b1"].map((id) => bgs(need(tree, id))), [["#ff0000"], [], []]);
  assert.deepEqual(["agent-section-pinned", "agent-section-space-s1", "agent-section-space-s2"].map((id) => bgs(need(tree, id))), [[], ["#ff0000"], ["#00ff00"]]);
});

test("the lines of a space reach every agent, go on past the helpers and end at the last one", async () => {
  const helper = { address: "h1", parent: "a1", state: "live", status: "working", name: "h1", program: null };
  const last = { ...helper, address: "h2", parent: "a2" };
  const tree = (await boot({ agents: [agent("a1", "s1"), agent("a2", "s1"), agent("b1", "s2")], helpers: [helper, last], view: "unified" })).draw();
  assert.deepEqual(["agent-in-space-a1", "helper-a1-h1", "agent-in-space-a2", "helper-a2-h2", "agent-in-space-b1"].map((id) => linesOf(need(tree, id))),
    [["|", "L"], ["|"], ["L"], [], ["L"]]);
  const color = (id) => arg(need(tree, id).kids.find((k) => k?.calls?.some(([n]) => n === "border_b")), "border_color");
  assert.deepEqual([color("agent-in-space-a1"), color("agent-in-space-b1")], ["#990000", "#009900"]); // 60 % of the color on #000000
});
