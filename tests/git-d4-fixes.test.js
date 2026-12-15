// D4a review fixes on mods/sh-git/main.js, on real scratch repos; every handler runs with a cx that dies when the call returns.
//   (1) two live copies: the copy that opened a menu is the one that runs its request, once; a copy that still loads never swallows it;
//       when the opener is closed (close()), any ready copy may run it
//   (2) no read starts in render, also when a Search open request ends a Maximize and Refs opens again
//   (3) a slow `stash list` lands although polls come meanwhile, and a change that came meanwhile is read after it
//   (4) a menu request names its repo: in another repo nothing runs and it is said in words
//   (5) R134: a poll between the draw and the press; the scroll index under "Uncommitted changes"; keys typed in a filter; no copy and no
//       send for "Uncommitted changes"
//   (6) looks: the body starts at the left edge of the title; the initials circle has a border that shows on the selected row
import "./support/repo-kit.js";
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { makeRepo, cleanTemps } from "./support/repo-kit.js";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";

after(cleanTemps);
process.env.LC_ALL = "C";

const root = new URL("../", import.meta.url);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SECTIONS = "slate-herdr.sections.git";
const MENU_KEY = "slate-herdr.menu";
const OPEN_KEY = "slate-herdr.open";
const STALE = "The repo changed since you asked. Check again.";
const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });
const test = (name, fn) => nodeTest(name, async () => { errors.length = 0; await fn(); assert.deepEqual(errors.map((e) => String(e?.stack ?? e)), []); });

const world = { agents: [] };
const layout = () => ({ id: "root", children: [{ id: "work", children: [] }, { id: "side-panel", hidden: false, children: [
  { id: "side-body", active: "git", children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id })) }] }] });
const record = (over = {}) => ({ v: 1, sizes: { refs: 200 }, collapsed: ["refs"], hidden: [], max: null, before: null, epoch: 0, ...over });
const REFS_OPEN = record({ collapsed: ["detail"] });
const full = (name) => `refs/heads/${name}`;
const isStashList = (args) => args.includes("stash") && args.includes("list") && !args.includes("-n");
const claude = { address: "t1", pane: "p1", space: "s1", status: "idle", focused: true, program: { key: "claude", name: "claude" } };

// One copy of the module with its own cx over the world of `m`.
async function copyOf(m) {
  const { default: Module } = await import(new URL("mods/sh-git/main.js", root));
  const cx = m.k.cx();
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  const c = { cx, view: new Module(), tree: null };
  during(cx, (x) => c.view.init({}, x));
  c.draw = () => (c.tree = during(cx, (x) => c.view.render(x)));
  c.until = async (done, ms = 5000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) { c.draw(); if (done()) return true; }
    return false;
  };
  c.ready = () => c.until(() => c.view.read?.state === "ready" && c.view.selected);
  c.byId = (id) => m.k.walk(c.tree).find((n) => n.nodeId === id) ?? null;
  c.click = (id) => { const node = c.byId(id); assert.ok(node?.onClick, `${id} can be pressed`); during(cx, (x) => node.onClick({ click_count: 1 }, x)); };
  c.list = (id) => m.k.walk(c.tree).find((n) => n.kind === "virtual" && n.nodeId === id);
  c.keys = (id) => c.list(id)?.keys ?? [];
  const handler = (id, name) => c.list(id).calls.find(([n]) => n === name)[1][0];
  c.press = (id, key) => during(cx, (x) => handler(id, "on_item_click")(key, x));
  c.secondary = (id, key) => during(cx, (x) => handler(id, "on_item_secondary_click")(key, { position: { x: 5, y: 5 } }, x));
  c.key = (keystroke) => during(cx, (x) => c.view.keyDown({ keystroke }, x));
  return c;
}

async function start({ stored = REFS_OPEN, setup } = {}) {
  const k = await b2kit();
  const s = globalThis.__herdsidianStubs;
  s["gpui-kit"].image = (arg) => k.el("image", arg);
  s["gpui-base"].v_virtual_list = (id, count, _sizes, keyOf, rows) => {
    const node = k.el("virtual", id).children(rows({ start: 0, end: count }));
    node.keys = Array.from({ length: count }, (_, i) => keyOf(i));
    return node;
  };
  s.herdr.agents = () => world.agents;
  world.agents = [];
  const repo = makeRepo({ files: { "a.txt": "one\n" }, commit: true });
  repo.put("a.txt", "one\ntwo\n");
  repo.git("commit", "-q", "-am", "second");
  repo.git("branch", "feature", "HEAD~1");
  setup?.(repo);
  const m = { k, repo, log: [], hold: null };
  k.state.exec = async (cmd, args = [], opts = {}) => {
    m.log.push(args);
    const answer = await repo.io.exec(cmd, args, opts);
    // A slow git: the answer is the repo as it was when git ran.
    if (m.hold && m.hold.match(args)) await m.hold.gate;
    return answer;
  };
  k.state.readTextFile = repo.io.readTextFile;
  k.state.layout = layout();
  k.state.shared[SECTIONS] = structuredClone(stored);
  m.focus = (dir) => {
    k.world.spaces = [{ id: "s1", active: true, folder: dir }];
    k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: dir };
  };
  m.focus(repo.dir);
  m.slow = (match) => { let release; const gate = new Promise((resolve) => { release = resolve; }); m.hold = { match, gate }; return () => { m.hold = null; release(); }; };
  // What the popup of the last menu posts when its row `op` is pressed.
  m.post = (op) => { k.state.shared[MENU_KEY] = { id: `r${Math.random()}`, at: Date.now(), mod: "sh-git", op, target: k.state.overlays.at(-1).spec.props.menu.target }; };
  m.a = await copyOf(m);
  m.a.view.lock.running = null;
  m.a.view.lock.checking = null;
  assert.ok(await m.a.ready());
  await sleep(150);
  m.a.draw();
  return m;
}
const settle = async (...copies) => { for (let i = 0; i < 4; i++) { for (const c of copies) c.draw(); await sleep(30); } };

// ---- (1) two live copies ----

test("D4a fix 1 Switch to it… opens the card in the copy that opened the menu, whichever copy draws first", async () => {
  const m = await start(), b = await copyOf(m);
  assert.ok(await b.ready());
  for (const [mine, other] of [[m.a, b], [b, m.a]]) {
    mine.secondary("git-refs-list", full("feature"));
    m.post("switch");
    await settle(other, mine);
    assert.equal(mine.view.gate.card?.action, "switch", "the copy of the menu asks");
    assert.equal(other.view.gate.card, null, "the other copy shows nothing");
    mine.view.gate.cancel();
    await settle(other, mine);
    assert.equal(mine.view.gate.card, null, "the request ran once");
  }
});

test("D4a fix 1 Show in history selects in the copy that opened the menu only", async () => {
  const m = await start(), b = await copyOf(m);
  assert.ok(await b.ready());
  const head = m.a.view.selected;
  m.a.secondary("git-refs-list", full("feature"));
  m.post("show-history");
  await settle(b, m.a);
  assert.equal(m.a.view.selected, m.repo.git("rev-parse", "feature").trim());
  assert.equal(b.view.selected, head, "the other copy keeps its commit");
});

test("D4a fix 1 the copy of the menu that loads again runs the request when it is ready; the request is not lost", async () => {
  const m = await start();
  m.a.secondary("git-refs-list", full("feature"));
  const release = m.slow((args) => args.includes("status"));
  m.focus(`${m.repo.dir}/`);
  m.post("switch");
  await settle(m.a);
  assert.equal(m.a.view.read, null, "it loads");
  release();
  assert.ok(await m.a.until(() => m.a.view.gate.card?.action === "switch"), "the request waited for the read");
});

test("D4a fix 1 when the copy of the menu is closed, a ready copy runs the request, once", async () => {
  const m = await start(), b = await copyOf(m);
  assert.ok(await b.ready());
  m.a.secondary("git-refs-list", full("feature"));
  m.a.view.close();
  m.post("switch");
  await settle(b);
  assert.equal(b.view.gate.card?.action, "switch");
  b.view.gate.cancel();
  await settle(b);
  assert.equal(b.view.gate.card, null);
});

// ---- (2) no read in render ----

test("D4a fix 2 a Search request that ends a Maximize of History opens Refs again: its read does not start in render", async () => {
  const m = await start({ stored: record({ collapsed: ["detail", "refs"], max: "history", before: { sizes: { history: 180, refs: 200 }, collapsed: ["detail"] } }) });
  assert.ok(!m.log.some(isStashList), "Refs is closed: nothing read");
  m.k.state.shared[OPEN_KEY] = { id: "s1", at: Date.now(), module: "git", commit: m.repo.git("rev-parse", "feature").trim() };
  for (let i = 0; i < 4; i++) {
    const mark = m.log.length;
    m.a.draw();
    assert.deepEqual(m.log.slice(mark), [], "render starts no read");
    await sleep(30);
  }
  assert.ok(!m.k.state.shared[SECTIONS].collapsed.includes("refs"), "control: Refs is open again");
  assert.ok(await m.a.until(() => m.log.some(isStashList)), "control: and its list is read");
});

// ---- (3) a slow stash list ----

const stash = (repo, message) => { repo.put("a.txt", `${message}\n`); repo.git("stash", "push", "-q", "-m", message); };
const stashKeys = (c) => c.keys("git-refs-list").filter((k) => k.startsWith("stash@"));

test("D4a fix 3 a stash list slower than the polls lands, and what changed meanwhile is read after it", async () => {
  const m = await start({ stored: record(), setup: (repo) => stash(repo, "first") });
  const release = m.slow(isStashList);
  m.a.click("refs");
  await sleep(150);
  stash(m.repo, "second");
  await m.a.view.refresh(m.a.cx);
  await m.a.view.refresh(m.a.cx);
  assert.equal(m.log.filter(isStashList).length, 1, "the running read is kept: no second one beside it");
  const seen = [];
  const set = Object.getOwnPropertyDescriptor(m.a.view.refs, "stashes");
  Object.defineProperty(m.a.view.refs, "stashes", { configurable: true, get: () => set.value, set: (v) => { set.value = v; seen.push(v?.length ?? null); } });
  release();
  assert.ok(await m.a.until(() => stashKeys(m.a).length === 2), `both stashes show: ${stashKeys(m.a)}`);
  assert.deepEqual(seen, [1, 2], "the slow answer landed, then the read after it");
  assert.equal(m.log.filter(isStashList).length, 2, "one read for the two polls");
});

test("D4a fix 3 Refs closed while a slow stash list runs: no read follows it", async () => {
  const m = await start({ stored: record(), setup: (repo) => stash(repo, "first") });
  const release = m.slow(isStashList);
  m.a.click("refs");
  m.a.draw();
  await m.a.view.refresh(m.a.cx);
  m.a.draw();
  m.a.click("refs");
  release();
  await sleep(250);
  assert.equal(m.log.filter(isStashList).length, 1);
});

// ---- (4) the repo of a menu ----

test("D4a fix 4 a Switch request of one repo opens no card in another one that has the branch, and says so", async () => {
  const m = await start();
  const other = makeRepo({ files: { "o.txt": "x\n" }, commit: true });
  other.git("branch", "feature");
  m.a.secondary("git-refs-list", full("feature"));
  m.focus(other.dir);
  assert.ok(await m.a.until(() => m.a.view.read?.state === "ready" && m.a.view.read.root === other.dir));
  m.k.state.toasts.length = 0;
  m.post("switch");
  await settle(m.a);
  assert.equal(m.a.view.gate.card, null, "no card");
  assert.equal(m.k.state.toasts.filter((x) => /another repo/i.test(x.title)).length, 1, JSON.stringify(m.k.state.toasts));
});

// ---- (5) proofs ----

test("D4a fix 5a R134 a poll that lands between the draw and the press: the yes is refused, nothing runs", async () => {
  const m = await start({ setup: (repo) => repo.put("a.txt", "dirty\n") });
  m.a.click("git-branch");
  m.a.draw();
  const row = m.a.byId(`git-branch-row-${full("feature")}`), drawn = m.a.view.read.snap;
  m.repo.put("a.txt", "one\ntwo\n");
  m.repo.put("c.txt", "new\n");
  await m.a.view.refresh(m.a.cx);
  const now = m.a.view.read.snap;
  assert.ok(now !== drawn && now.changed === drawn.changed && now.statusText !== drawn.statusText, "control: the poll landed, same count, other files");
  during(m.a.cx, (x) => row.onClick({ click_count: 1 }, x));
  assert.equal(m.a.view.gate.card?.action, "switch");
  m.a.draw();
  m.a.click("git-confirm-yes");
  assert.ok(await m.a.until(() => m.k.texts(m.a.tree).includes(STALE)));
  assert.ok(!m.log.some((args) => args.includes("switch")), "git switch never ran");
  assert.equal(m.repo.git("branch", "--show-current").trim(), "main");
});

test("D4a fix 5b the row scrolled to counts the Uncommitted changes row", async () => {
  for (const dirty of [true, false]) {
    const m = await start({ setup: dirty ? (repo) => repo.put("n.txt", "new\n") : undefined });
    const scrolled = [];
    m.a.view.handle = { scroll_to_item: (i) => scrolled.push(i) };
    m.a.key("down");
    await sleep(30);
    m.a.draw();
    assert.deepEqual(scrolled, [m.a.keys("git-rows").indexOf(m.a.view.selected)], `dirty: ${dirty}`);
    assert.deepEqual(scrolled, [dirty ? 2 : 1]);
  }
});

test("D4a fix 5c arrow keys while a filter has the focus do not move the selected commit", async () => {
  const m = await start(), before = m.a.view.selected;
  let focused = false;
  m.a.view.focus = { focus() {}, is_focused: () => focused };
  for (const key of ["down", "up", "down"]) m.a.key(key);
  assert.equal(m.a.view.selected, before);
  focused = true;
  m.a.key("down");
  assert.notEqual(m.a.view.selected, before, "control: with the focus on the card they do");
});

test("D4a fix 5e Uncommitted changes has no menu, and copy and send never act on it", async () => {
  const m = await start({ setup: (repo) => repo.put("n.txt", "new\n") });
  world.agents = [claude];
  const { overlays, runs, shared } = m.k.state, focuses = () => runs.filter(([name]) => name === "pane.focus").length;
  m.a.secondary("git-rows", "uncommitted");
  assert.equal(overlays.length, 0, "no menu");
  const send = async (commit) => { shared[MENU_KEY] = { id: `u${Math.random()}`, at: Date.now(), mod: "sh-git", op: "send", target: { commit } }; await settle(m.a); };
  await send("uncommitted");
  m.a.view.selected = "uncommitted";
  m.a.key("cmd-c");
  m.a.key("cmd-enter");
  await sleep(100);
  assert.deepEqual(m.a.cx.clipboard, [], "nothing copied");
  assert.equal(focuses(), 0, "nothing sent");
  await send(m.repo.head());
  assert.equal(focuses(), 1, "control: a commit is sent");
});

// ---- (6) looks ----

test("D4a fix 6 a body that git gives with a space before its first line is drawn at the left edge of the title", async () => {
  const { messageModel } = await import(new URL("mods/sh-git/git-view-model.js", root));
  assert.deepEqual(messageModel({ body: " The form.\n\n- one\n  more" }).lines, ["The form.", "", "- one", "  more"]);
});

test("D4a fix 6 the initials circle has a 1 px border that is not the fill of the selected row in both themes", async () => {
  const m = await start(), { readFileSync } = await import("node:fs");
  const circle = m.k.walk(m.a.list("git-rows")).find((n) => n.calls.some(([name, a]) => name === "size" && a[0] === 20));
  const arg = (name) => circle.calls.find(([n]) => n === name)?.[1][0];
  assert.equal(arg("border"), 1);
  const name = arg("border_color").slice("c:".length);
  const light = (hex) => [1, 3, 5].reduce((sum, i) => sum + parseInt(hex.slice(i, i + 2), 16), 0) / 3;
  for (const theme of ["slate_herdr", "slate_herdr_light"]) {
    const { colors } = JSON.parse(readFileSync(new URL(`themes/${theme}.json`, root), "utf8"));
    assert.ok(Math.abs(light(colors[name]) - light(colors.raised)) > 40, `${theme}: ${name} shows on raised`);
  }
});
