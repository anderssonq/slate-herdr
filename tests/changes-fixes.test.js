// Wave B review fixes (R22) on the Changes shell, mods/sh-changes/main.js, run on the stubbed host of mod-stubs.js:
//   finding 1  one live watch loop per follow: switching focus between panes of one repo leaves exactly one loop alive
//   finding 2  a remote space (the focused space has a `machine`) shows a state in words and runs no git read or write
//   finding 12 polls run only while Changes is the active child of side-body and side-panel is not hidden
// The stub host: focused(), spaces(), layout(), window() and watchFolder() answer from `world`; exec answers a small repo.
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

const ROOT = "/work/proj";
const SUB = "/work/proj/sub";
const OTHER = "/other/proj";
const NOREPO = "/norepo";
const HEAD = "a".repeat(40);
const world = { focus: null, spaces: [], visible: true, layout: null, calls: [], watches: [], all: [], sleeps: [] };

const layoutOf = ({ hidden = false, active = "changes" } = {}) => ({
  id: "root",
  children: [{ id: "work", children: [] }, { id: "side-panel", hidden, children: [
    { id: "side-body", active, children: [{ id: "files" }, { id: "search" }, { id: "changes" }, { id: "git" }, { id: "vault" }] }] }],
});
const focusOf = (cwd) => ({ space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd });
const localSpace = { id: "s1", active: true, folder: ROOT };
const remoteSpace = { id: "s1", active: true, folder: ROOT, machine: "devbox" };

function reset() {
  Object.assign(world, { focus: focusOf(ROOT), spaces: [localSpace], visible: true, layout: layoutOf(), calls: [], watches: [], all: [], sleeps: [] });
}

let stubs;
async function kit() {
  stubs = await load("tests/support/mod-stubs.js");
  const g = globalThis.__herdsidianStubs, h = g.herdr;
  h.theme = () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : `c:${String(k)}`) });
  h.focused = () => world.focus;
  h.spaces = () => world.spaces;
  h.panes = () => [];
  h.checking = () => false;
  h.window = () => ({ platform: "macos", titlebar: "none", fullscreen: false, visible: world.visible });
  h.layout = () => world.layout;
  // As Herdr's FolderWatch: a promise with cancel(), which resolves it with [].
  h.watchFolder = (path) => {
    const watch = { path, cancelled: false };
    const handle = new Promise((resolve, reject) => { Object.assign(watch, { resolve, reject }); });
    handle.cancel = () => { watch.cancelled = true; watch.resolve([]); };
    world.watches.push(watch);
    world.all.push(watch);
    return handle;
  };
  g["gpui-base"].Button = { new: (id) => stubs.element("button", id) };
  stubs.state.exec = async (cmd, args, opts) => {
    world.calls.push([cmd, args, opts]);
    if (cmd !== "git") return { code: 0, stdout: "", stderr: "" };
    const cwd = args[args.indexOf("-C") + 1] ?? ROOT;
    if (args.includes("--show-toplevel") && cwd.startsWith(NOREPO)) return { code: 128, stdout: "", stderr: "fatal: not a git repository" };
    if (args.includes("--show-toplevel")) {
      const top = cwd.startsWith(OTHER) ? OTHER : ROOT;
      return { code: 0, stdout: `${top}\n${top}/.git\n`, stderr: "" };
    }
    if (args.includes("--verify")) return { code: 0, stdout: `${HEAD}\n`, stderr: "" };
    if (args.includes("status")) return { code: 0, stdout: ["## main", " M a.txt", ""].join("\0"), stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  return stubs;
}

// A module started as the host does. The poll sleep (5 s) waits for the test; the debounce sleeps (under 5 s) end at once.
async function boot({ spaces = [localSpace] } = {}) {
  reset();
  world.spaces = spaces;
  const k = await kit();
  const { default: Module } = await load("mods/sh-changes/main.js");
  const cx = k.fakeCx();
  cx.sleep = (ms) => (ms >= 5000 ? new Promise((resolve) => { world.sleeps.push(resolve); }) : Promise.resolve());
  const m = new Module();
  m.init?.({}, cx);
  m.render(cx);
  await k.settle();
  return { ...k, m, cx };
}

const gitCalls = () => world.calls.filter(([cmd]) => cmd === "git");
const statusReads = () => gitCalls().filter(([, args]) => args.includes("status")).length;
const textsOf = (walk, node) => walk(node).flatMap((n) => n.kids.filter((c) => typeof c === "string"));

// ---- Finding 1: one live watch loop ----

test("finding 1: switching focus between two panes of one repo five times leaves one live watch loop", async () => {
  const b = await boot();
  assert.ok(world.watches.length >= 1, "the repo is watched after the first read");
  for (const cwd of [SUB, ROOT, SUB, ROOT, SUB]) {
    world.focus = focusOf(cwd);
    b.m.render(b.cx);
    await b.settle();
  }
  world.calls.length = 0;
  // A change under the repo reaches every watch that was ever started; only a live loop may read again.
  for (const w of world.watches.splice(0)) w.resolve([`${ROOT}/a.txt`]);
  await b.settle();
  await b.settle();
  assert.equal(statusReads(), 1, "one refresh: the old loops were cancelled");
});

test("finding 1 control: with no switch one change gives one refresh", async () => {
  const b = await boot();
  world.calls.length = 0;
  for (const w of world.watches.splice(0)) w.resolve([`${ROOT}/a.txt`]);
  await b.settle();
  await b.settle();
  assert.equal(statusReads(), 1);
});

test("finding 1: a render in the same cwd and the Refresh button do not start another loop", async () => {
  const b = await boot();
  b.m.render(b.cx);
  await b.m.refresh(b.cx);
  await b.m.refresh(b.cx);
  await b.settle();
  world.calls.length = 0;
  for (const w of world.watches.splice(0)) w.resolve([`${ROOT}/a.txt`]);
  await b.settle();
  await b.settle();
  assert.equal(statusReads(), 1);
});

test("finding 1: after a switch the loop of the new follow still refreshes (the change is not lost)", async () => {
  const b = await boot();
  world.focus = focusOf(SUB);
  b.m.render(b.cx);
  await b.settle();
  world.calls.length = 0;
  for (const w of world.watches.splice(0)) w.resolve([`${ROOT}/a.txt`]);
  await b.settle();
  await b.settle();
  assert.equal(statusReads(), 1);
});

// ---- R24 finding 1: the watch handle is cancelled, not only ignored ----

test("R24 finding 1: moving to another repo calls cancel() on the pending watch of the old one", async () => {
  const b = await boot();
  const old = world.all.filter((w) => w.path === ROOT);
  assert.ok(old.length >= 1, "the first repo is watched");
  world.focus = focusOf(`${OTHER}/sub`);
  b.m.render(b.cx);
  await b.settle();
  assert.ok(old.every((w) => w.cancelled), "every watch of the old repo was cancelled");
  assert.ok(world.all.some((w) => w.path === OTHER && !w.cancelled), "the new repo is watched, live");
});

test("R24 finding 1: moving to a remote space calls cancel() on the pending watch", async () => {
  const b = await boot();
  const old = [...world.all];
  assert.ok(old.length >= 1);
  world.spaces = [remoteSpace];
  world.focus = focusOf("/remote/path");
  b.m.render(b.cx);
  await b.settle();
  assert.ok(old.every((w) => w.cancelled), "the watch was cancelled");
  assert.equal(world.all.length, old.length, "no new watch for the remote space");
});

test("R24 finding 1: a read that finds no repo calls cancel() on the pending watch", async () => {
  const b = await boot();
  const old = [...world.all];
  assert.ok(old.length >= 1);
  world.focus = focusOf(`${NOREPO}/dir`);
  b.m.render(b.cx);
  await b.settle();
  assert.ok(old.every((w) => w.cancelled), "the watch was cancelled");
});

// ---- R24 finding 6: a watch-driven refresh obeys "shown" like the poll ----

for (const [name, layout] of [["another module is the active child", layoutOf({ active: "files" })], ["side-panel is hidden", layoutOf({ hidden: true })]]) {
  test(`R24 finding 6: ${name}: a change under the repo runs no git read`, async () => {
    const b = await boot();
    world.layout = layout;
    world.calls.length = 0;
    for (const w of world.watches.splice(0)) w.resolve([`${ROOT}/a.txt`]);
    await b.settle();
    await b.settle();
    assert.deepEqual(gitCalls(), []);
  });
}

// ---- Finding 2: a remote space ----

test("finding 2: a remote space says 'Works on this Mac only' and runs no command and no watch", async () => {
  const b = await boot({ spaces: [remoteSpace] });
  await b.settle();
  const texts = textsOf(b.walk, b.m.render(b.cx));
  assert.ok(texts.some((t) => /this Mac/i.test(t)), `a state in words: ${JSON.stringify(texts)}`);
  assert.deepEqual(world.calls, [], "no exec at all: no git and no shell on the local path");
});

test("finding 2: from the first render a remote space reads nothing, watches nothing and ignores Refresh, Stage all and Commit", async () => {
  const b = await boot({ spaces: [remoteSpace] });
  await b.m.refresh?.(b.cx);
  b.m.stageAll?.(b.cx);
  b.m.commit?.(b.cx);
  while (world.sleeps.length) world.sleeps.shift()();
  await b.settle();
  assert.deepEqual(world.calls, [], "no exec");
  assert.deepEqual(world.watches, [], "no watch");
});

test("finding 2: moving from a local space to a remote one drops the rows and stops reading", async () => {
  const b = await boot();
  assert.ok(gitCalls().length > 0, "control: the local space was read");
  world.spaces = [remoteSpace];
  world.focus = focusOf("/remote/path");
  world.calls.length = 0;
  b.m.render(b.cx);
  await b.settle();
  while (world.sleeps.length) world.sleeps.shift()();
  await b.settle();
  assert.deepEqual(world.calls, [], "no exec after the move");
  const texts = textsOf(b.walk, b.m.render(b.cx));
  assert.ok(texts.some((t) => /this Mac/i.test(t)), JSON.stringify(texts));
  assert.equal(texts.includes("a.txt"), false, "the rows of the local repo are gone");
});

test("finding 2 control: a local space reads git", async () => {
  await boot();
  assert.ok(statusReads() >= 1);
});

// ---- Finding 12: polls only while Changes is shown ----

async function pollWith(layout, visible = true) {
  const b = await boot();
  world.layout = layout;
  world.visible = visible;
  world.calls.length = 0;
  assert.ok(world.sleeps.length >= 1, "the poll is waiting");
  world.sleeps.shift()();
  await b.settle();
  return b;
}

test("finding 12 control: Changes is the active child and the panel is visible: the poll reads", async () => {
  await pollWith(layoutOf({ active: "changes" }));
  assert.ok(statusReads() >= 1);
});

test("finding 12: another module is the active child of side-body: the poll runs no git read", async () => {
  await pollWith(layoutOf({ active: "files" }));
  assert.deepEqual(gitCalls(), []);
});

test("finding 12: side-panel is hidden: the poll runs no git read", async () => {
  await pollWith(layoutOf({ hidden: true, active: "changes" }));
  assert.deepEqual(gitCalls(), []);
});

test("finding 12: the window is not visible: the poll runs no git read", async () => {
  await pollWith(layoutOf({ active: "changes" }), false);
  assert.deepEqual(gitCalls(), []);
});

test("finding 12: the poll comes back by itself: shown again, the next poll reads", async () => {
  const b = await pollWith(layoutOf({ active: "files" }));
  assert.deepEqual(gitCalls(), []);
  world.layout = layoutOf({ active: "changes" });
  assert.ok(world.sleeps.length >= 1, "the loop sleeps again");
  world.sleeps.shift()();
  await b.settle();
  assert.ok(statusReads() >= 1);
});
