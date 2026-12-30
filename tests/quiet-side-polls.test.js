// The left sidebar (mods/sh-side) redraws and runs git only when something it shows can have changed: every notify of a mod
// draws the whole window. Through main.js as Herdr drives it, over a fake clock; notify, exec and watchFolder are counted.
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
const stubs = await import(new URL("support/mod-stubs.js", import.meta.url));
const { during } = await import(new URL("support/live-cx.js", import.meta.url));
const { state } = stubs;
const H = globalThis.__herdsidianStubs.herdr;
const W = { spaces: [], panes: [], agents: [], terminals: [], options: {}, listed: [], failsList: false, watches: [], repos: {}, git: 0 };
const START = 60_000_000;
const clock = { now: START };
Date.now = () => clock.now;

H.theme = () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : `c:${String(k)}`) });
Object.assign(H, {
  spaces: () => W.spaces, panes: () => W.panes, agents: () => W.agents, terminals: () => W.terminals, machines: () => [{ name: null, layout: "ready" }], keys: () => [], focused: () => null,
  checking: () => false, layoutOptions: () => W.options, updates: () => ({ app: {}, mode: "" }), setAgentOrder: () => null,
  window: () => ({ platform: "macos", titlebar: "none", fullscreen: false, visible: true, active: true }),
  watchFolder: (path) => {
    const watch = { path, isOpen: true };
    const pending = new Promise((resolve, reject) => {
      watch.end = (changed) => { watch.isOpen = false; resolve(changed); };
      watch.fail = () => { watch.isOpen = false; reject(new Error("no watch")); };
    });
    W.watches.push(watch);
    return Object.assign(pending, { cancel: () => watch.end([]) });
  },
  hc: async () => (W.failsList ? { code: 1, stdout: "", stderr: "away" } : { code: 0, stdout: JSON.stringify({ machines: W.listed }), stderr: "" }),
});
const NOT_REPO = { code: 128, stdout: "", stderr: "fatal: not a git repository" };
const ok = (stdout) => ({ code: 0, stdout: `${stdout}\n`, stderr: "" });
state.exec = async (_cmd, args, { cwd }) => {
  W.git++;
  const repo = W.repos[cwd];
  if (!repo) return NOT_REPO;
  if (args.includes("--show-toplevel")) return ok(cwd);
  if (args.includes("--git-common-dir")) return ok(repo.common);
  return args[0] === "symbolic-ref" ? ok(`refs/heads/${repo.branch}`) : ok(`${repo.ahead}\t0`);
};

const agent = (address, space, o = {}) => ({ address, pane: `p-${address}`, space, space_name: space, tab: `t-${address}`, tab_index: 1, tab_name: `task ${address}`,
  status: "working", since: 1, program: { key: "claude", name: "Claude Code", icon: null, agent: true }, title: address, seq: 1, pinned: false, focused: false, ...o });
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };

async function boot({ part = "spaces", ids = ["s1", "s2"], agents = [], view = "split", repos = {}, changed, opened = [] } = {}) {
  clock.now = START;
  Object.assign(W, { agents, terminals: [], options: { sidebar_view: view }, listed: [], failsList: false, watches: [], repos, git: 0, panes: [] });
  W.spaces = ids.map((id, i) => ({ id, index: i, name: id, folder: `/work/${id}`, machine: null, active: i === 0, status: null, tabs: [{ id: `tab-${id}`, name: "1", named: false }] }));
  Object.assign(state, { runs: [], layout: { id: "root", children: [{ id: "sidebar", size: { px: 268 } }] },
    shared: { "space.folders": { root: ids, projects: {} }, "space.folders.parents": {}, "slate-herdr.archived": { spaces: [], agents: [] },
      "space.colors": Object.fromEntries(ids.map((id) => [id, "ansi6"])), ...(changed ? { "slate-herdr.agentsChanged": changed } : {}) } });
  for (const k of ["machines.folded", "machines.reconnecting", "helpers.folded", "agents.changed", "idle.open", "agents.pendingPins", "spaces.agentsFolded"]) localStorage.removeItem(k);
  localStorage.setItem("spaces.agentsOpen", JSON.stringify(opened));
  state.props = { part };
  const { default: Side } = await import(new URL("mods/sh-side/main.js", root));
  const timers = [], errors = [];
  let sleeps = [];
  const base = { notified: 0, notify() { base.notified++; }, stop_propagation() {}, timer: { after() {}, every: (ms, fn) => timers.push({ ms, fn, at: clock.now + ms }) },
    sleep: (ms) => new Promise((resolve) => { sleeps.push({ at: clock.now + ms, resolve }); }),
    spawn: (task) => Promise.resolve().then(() => task(base)).catch((e) => { errors.push(e); }) };
  const side = new Side();
  during(base, (cx) => side.init({}, cx));
  const m = { side, base, draw: () => during(base, (cx) => side.render(cx)) };
  // Time goes on; as in the app, a notify draws.
  m.run = async (ms) => {
    for (const end = clock.now + ms; clock.now < end;) {
      clock.now += 50;
      const before = base.notified;
      const due = sleeps.filter((s) => s.at <= clock.now);
      sleeps = sleeps.filter((s) => s.at > clock.now);
      due.forEach((s) => s.resolve());
      for (const t of timers) if (t.at <= clock.now) { t.at += t.ms; during(base, (cx) => t.fn(cx)); }
      await settle();
      if (base.notified > before) m.draw();
    }
    assert.deepEqual(errors.map(String), []);
  };
  // What `ms` cost: { notified, git }.
  m.cost = async (ms) => {
    const notified = base.notified, git = W.git;
    await m.run(ms);
    return { notified: base.notified - notified, git: W.git - git };
  };
  m.draw();
  await settle();
  m.draw();
  return m;
}
const need = (m, id) => stubs.findById(m.draw(), id) ?? assert.fail(`${id} is not drawn`);
const textsOf = (node) => stubs.walk(node).flatMap((n) => n.kids.filter((k) => typeof k === "string"));
const repo = (id, o = {}) => ({ common: `/work/${id}/.git`, branch: "main", ahead: 0, ...o });
const openOn = (path) => W.watches.filter((w) => w.path === path && w.isOpen);
async function write(path, names) {
  const [watch] = openOn(path);
  assert.ok(watch, `${path} is watched`);
  watch.end(names.map((name) => (name === "" ? path : `${path}/${name}`)));
  await settle();
}

// ---- 1: the machines ----
test("the machines poll draws nothing while the list is the same, or cannot be read", async () => {
  const m = await boot();
  W.listed = [{ name: "box", state: "connected", target: "box" }];
  await m.run(16000);
  assert.equal((await m.cost(40000)).notified, 0, "the same list");
  W.failsList = true;
  assert.equal((await m.cost(40000)).notified, 0, "no answer: what is shown stays");
});

test("a machine that comes, changes or goes is drawn at the next poll", async () => {
  const m = await boot();
  await m.run(16000);
  const box = { name: "box", state: "connected", target: "box" };
  for (const listed of [[box], [{ ...box, state: "unreachable", why: "no route" }], []]) {
    W.listed = listed;
    assert.equal((await m.cost(15000)).notified, 1, JSON.stringify(listed));
    assert.equal(stubs.findById(m.draw(), "machine-box") !== null, listed.length > 0);
  }
});

// ---- 2: the git of a place ----
test("a look at git that finds the same draws nothing; a new branch or count is drawn", async () => {
  const m = await boot({ ids: ["s1"], repos: { "/work/s1": repo("s1") } });
  await m.run(1000);
  const same = await m.cost(62000);
  assert.ok(same.git > 0, "control: the fallback asked git again");
  assert.equal(same.notified, 0);
  W.repos["/work/s1"].branch = "spike";
  W.repos["/work/s1"].ahead = 2;
  assert.equal((await m.cost(62000)).notified, 1);
  const texts = textsOf(need(m, "space-s1"));
  assert.ok(texts.includes("spike") && texts.includes("\u21912"), JSON.stringify(texts));
});

test("a place that is no repo is drawn once, and again when it becomes one", async () => {
  const m = await boot({ ids: ["s1"] });
  assert.equal((await m.cost(1000)).notified, 1, "the first answer");
  assert.equal((await m.cost(5000)).notified, 0);
  const busy = (is) => { W.panes = [{ pane: "p", tab: "tab-s1", terminal: "t", cwd: "/work/s1", status: null, program: { shell: !is } }]; };
  busy(true);
  await m.run(500);
  W.repos = { "/work/s1": repo("s1", { branch: "spike" }) }; // git init in its terminal
  busy(false);
  assert.equal((await m.cost(1000)).notified, 1);
  assert.ok(textsOf(need(m, "space-s1")).includes("spike"));
});

test("a space that moves to a place with a known git is drawn again", async () => {
  const m = await boot({ repos: { "/work/s1": repo("s1"), "/work/s2": repo("s2", { branch: "spike" }) } });
  await m.run(1000);
  W.panes = [{ pane: "p", tab: "tab-s1", terminal: "t", cwd: "/work/s2", status: null, program: { shell: true } }];
  assert.equal((await m.cost(1000)).notified, 1);
});

// ---- 3: the watch of .git ----
const GIT = "/work/s1/.git";
async function watched(o = {}) {
  const m = await boot({ ids: ["s1"], repos: { "/work/s1": repo("s1") }, ...o });
  await m.run(1000);
  return m;
}

test("writes that cannot change a row start no git: objects, locks and the index", async () => {
  const m = await watched();
  const before = W.git;
  for (const names of [["objects/ab/cdef", "objects/pack/tmp_1"], ["index.lock", "refs/heads/main.lock"], ["index"], ["worktrees/w1/index", "worktrees/w1/index.lock"]]) {
    await write(GIT, names);
    await m.run(3000);
    assert.equal(W.git, before, names.join());
  }
  assert.equal(openOn(GIT).length, 1, "and the watch goes on");
});

test("a change of HEAD, a ref, the packed refs or the config is drawn within 3 s, also in a batch with objects", async () => {
  const m = await watched();
  const batches = [["HEAD"], ["objects/ab/cdef", "index.lock", "refs/heads/main"], ["packed-refs"], ["config"], ["worktrees/w1/HEAD"], ["refs/heads/index"], ["refs/heads/build/objects/x"], [""], []];
  for (const [i, names] of batches.entries()) {
    W.repos["/work/s1"].branch = `b${i}`;
    await write(GIT, names);
    assert.deepEqual(await m.cost(3000), { notified: 1, git: 4 }, JSON.stringify(names));
    assert.ok(textsOf(need(m, "space-s1")).includes(`b${i}`), JSON.stringify(names));
  }
});

test("a burst of writes is one look, after 600 ms of quiet", async () => {
  const m = await watched();
  const before = W.git;
  for (let i = 0; i < 6; i++) {
    await write(GIT, [`refs/heads/b${i}`]);
    await m.run(200);
  }
  assert.equal(W.git, before, "still writing");
  await write(GIT, ["objects/ab/cdef"]);
  await m.run(500);
  assert.equal(W.git - before, 4, "objects do not make it wait longer");
  assert.equal((await m.cost(5000)).git, 0);
});

test("writes that never stop still give a look within 3 s", async () => {
  const m = await watched();
  const before = W.git;
  for (let t = 0; t < 2800; t += 200) {
    await write(GIT, ["refs/heads/main"]);
    await m.run(200);
  }
  assert.equal(W.git - before, 4);
});

test("a watch that fails is started again at the next look, and one of a closed space is cancelled", async () => {
  const m = await watched({ ids: ["s1", "s2"] });
  openOn(GIT)[0].fail();
  await m.run(1000);
  assert.equal(openOn(GIT).length, 0);
  await m.run(62000);
  assert.equal(openOn(GIT).length, 1);
  W.spaces = W.spaces.slice(1);
  await m.run(1000);
  assert.equal(openOn(GIT).length, 0);
  assert.equal(W.watches.length, 2, "no other watch was left or started");
});

// ---- 4: hover ----
function hover(m, id, over) {
  const [, [fn]] = need(m, id).calls.find(([k]) => k === "on_hover");
  const before = m.base.notified;
  during(m.base, (cx) => fn(over, cx));
  return m.base.notified - before;
}
const HOVERS = [
  ["a space", { opened: [] }, "space-s1", "space-s2"],
  ["an agent of the Agents list", { part: "agents" }, "agent-a1", "agent-a2"],
  ["an agent of the one list", { view: "unified" }, "agent-in-space-a1", "agent-in-space-a2"],
];
for (const [name, options, one, two] of HOVERS) {
  test(`hover on ${name}: only a change of the hovered row draws`, async () => {
    const m = await boot({ agents: [agent("a1", "s1"), agent("a2", "s2")], ...options });
    assert.equal(hover(m, one, false), 0, "a leave of a row that was not hovered");
    assert.equal(hover(m, one, true), 1);
    assert.equal(hover(m, one, true), 0, "again");
    assert.equal(hover(m, two, true), 1, "the next row");
    assert.equal(hover(m, one, false), 0, "the late leave of the first");
    assert.equal(hover(m, two, false), 1);
    assert.equal(hover(m, two, false), 0);
  });
}

// ---- 5: the ages ----
const MIN = 60000;
const aged = (minutes) => ({ a1: { s: "working", at: START - minutes * MIN } });
const ageOn = (m, id) => textsOf(need(m, id)).find((x) => /^(<1m|\d+[mhd])$/.test(x));

test("two lists: the Agents list draws when an age reads differently, and only then", async () => {
  const m = await boot({ part: "agents", agents: [agent("a1", "s1")], changed: aged(5) });
  assert.equal(ageOn(m, "agent-a1"), "5m");
  assert.equal((await m.cost(5 * MIN)).notified, 5);
  assert.equal(ageOn(m, "agent-a1"), "10m");
  const old = await boot({ part: "agents", agents: [agent("a1", "s1")], changed: aged(130) });
  assert.equal((await old.cost(10 * MIN)).notified, 0, "2h stays 2h");
});

test("two lists: the Spaces part draws for the ages of the agents it shows, and not for those of a closed space", async () => {
  const closed = await boot({ agents: [agent("a1", "s1")], changed: aged(5) });
  await closed.run(1000);
  assert.equal((await closed.cost(5 * MIN)).notified, 0);
  const open = await boot({ agents: [agent("a1", "s1")], changed: aged(5), opened: ["s1"] });
  await open.run(1000);
  assert.equal((await open.cost(5 * MIN)).notified, 5);
  assert.equal(ageOn(open, "agent-in-space-a1"), "10m");
});

test("one list: the Spaces part keeps the ages, also in the strip of a folded space, and the hidden Agents block does nothing", async () => {
  const world = { view: "unified", agents: [agent("a1", "s1", { pinned: true })], changed: aged(5) };
  const m = await boot(world);
  localStorage.setItem("spaces.agentsFolded", '["s1"]');
  await m.run(1000);
  m.draw();
  assert.equal((await m.cost(5 * MIN)).notified, 5);
  assert.equal(ageOn(m, "strip-a1"), "10m");
  const hidden = await boot({ ...world, part: "agents" });
  state.shared["slate-herdr.archived"] = { spaces: [], agents: ["ended"] };
  assert.equal((await hidden.cost(5 * MIN)).notified, 0);
  assert.deepEqual(state.shared["slate-herdr.archived"].agents, ["ended"], "the Spaces part forgets the ended ones");
});

test("a switch of the view moves the work to the part that draws", async () => {
  const m = await boot({ part: "agents", agents: [agent("a1", "s1")], changed: aged(5) });
  W.options = { sidebar_view: "unified" };
  m.draw();
  assert.equal((await m.cost(5 * MIN)).notified, 0);
  W.options = { sidebar_view: "split" };
  m.draw();
  assert.equal((await m.cost(2 * MIN)).notified, 2);
});
