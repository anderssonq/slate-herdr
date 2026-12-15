// R115 (the non-critical part): regression tests for the Opus review of the D1 Files code (ruling R115 at the end of .spec/tasks.md).
// The data rules (points 1 to 4, 6, 7, 8) are in critical-files-d1-review.test.js.
//   (5) The selection key holds the space (R106): two spaces on the same folder do not share a selection.
//   (9) A drag redraws only when `moving` or the target changes.
//   Nits: one failed item shows only its reason; Open in Changes says "No changes in this file" when the file has no row.
// Assumptions: a pair of pointer events (the window move, then the row move) that ends where it began is not a change of target; the words of
// Changes may be a line of its card or a toast.
import "./support/repo-kit.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { makeRepo } from "./support/repo-kit.js";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";
import { d1Host, cleanup as cleanupHost } from "./support/d1-host.js";
import { d1boot, pointerEvent } from "./support/d1-kit.js";
import { cleanup as cleanupFiles } from "./support/files-b2-harness.js";

after(() => { cleanupHost(); cleanupFiles(); });

const CMD = pointerEvent(0, 0, { platform: true });
const repoUrl = new URL("../", import.meta.url);

const isMove = (cmd, args) => cmd === "/bin/mv" || (cmd === "sh" && /\bmv\b/.test(String(args?.[1] ?? "")));

// ---- the Files world on a real temp folder (as critical-files-d1-batch.test.js) ----
async function world(files) {
  const h = await d1boot({ files, real: true });
  const host = d1Host({ root: h.temp });
  const { k } = h;
  k.state.exec = async (cmd, args, opts) => {
    k.counts.pending++;
    try { return await host.exec(cmd, args, opts); } finally { k.counts.pending--; }
  };
  k.state.readTextFile = (path) => host.readTextFile(path);
  k.state.writeTextFile = async (path, text, expected) => host.writeTextFile(path, text, expected);
  await h.d1.redraw();
  return { h, v: h.d1, host };
}

async function dragInto(v, from, into) {
  v.down(v.require(`file-${from}`), pointerEvent(20, 40));
  v.draw();
  v.windowMove(v.require("files-tree-area"), pointerEvent(20, 120));
  v.draw();
  v.move(v.require(`file-${into}`), pointerEvent(20, 120));
  v.draw();
  v.windowUp(v.require("files-tree-area"), pointerEvent(20, 120));
  await v.settle();
  await v.redraw();
}

// ======================================================================================================
// (5) the selection key holds the space
// ======================================================================================================
test("R115-5 another space on the same folder starts with an empty selection", async () => {
  const h = await d1boot({ files: { "a.txt": "a\n", "b.txt": "b\n", "d/x.txt": "x\n" } });
  const v = h.d1;
  await v.redraw();
  for (const p of ["a.txt", "b.txt"]) v.click(v.require(`file-${p}`), CMD);
  await v.redraw();
  assert.ok(v.shows("Tree · 2 selected"), `control: two rows are selected; texts: ${JSON.stringify(v.texts())}`);
  await v.redraw();
  assert.ok(v.shows("Tree · 2 selected"), "control: a redraw on the same place keeps the selection");
  h.world.spaces = [{ id: "s2", active: true, folder: h.proj }];
  h.focus.current = { ...h.focus.current, space: "s2" };
  await v.redraw();
  assert.equal(v.texts().some((s) => /selected/.test(s)), false, `the selection is empty in the other space; texts: ${JSON.stringify(v.texts())}`);
  assert.ok(v.shows("Tree"));
});

// ======================================================================================================
// (9) a drag redraws only when `moving` or the target changes
// ======================================================================================================
async function aimedAtD() {
  const h = await d1boot({ files: { "a.txt": "a\n", "d/x.txt": "x\n" } });
  const v = h.d1;
  await v.redraw();
  v.down(v.require("file-a.txt"), pointerEvent(20, 40));
  v.draw();
  const idle = v.cx.notifies;
  v.windowMove(v.require("files-tree-area"), pointerEvent(20, 120));
  assert.ok(v.cx.notifies > idle, "control: the press becomes a drag, which is a redraw");
  v.draw();
  v.move(v.require("file-d"), pointerEvent(20, 120));
  v.draw();
  return v;
}

test("R115-9 row moves over the row that is already the target ask for no redraw", async () => {
  const v = await aimedAtD();
  const before = v.cx.notifies;
  for (let i = 0; i < 5; i++) v.move(v.require("file-d"), pointerEvent(20 + i, 121));
  assert.equal(v.cx.notifies, before, "no redraw while the drag stays on one row");
  v.move(v.require("files-tree-rest"), pointerEvent(20, 200));
  assert.ok(v.cx.notifies > before, "control: another target is a redraw");
});

test("R115-9 the window move and the row move of one pointer step, repeated on one row, ask for no redraw", async () => {
  const v = await aimedAtD();
  const before = v.cx.notifies;
  for (let i = 0; i < 5; i++) {
    v.windowMove(v.require("files-tree-area"), pointerEvent(21 + i, 121 + i));
    v.move(v.require("file-d"), pointerEvent(21 + i, 121 + i));
  }
  assert.equal(v.cx.notifies, before, "no redraw while the drag stays on one row");
  v.move(v.require("files-tree-rest"), pointerEvent(20, 200));
  assert.ok(v.cx.notifies > before, "control: another target is a redraw");
});

// ======================================================================================================
// Nit: one failed item shows only its reason
// ======================================================================================================
const noticeOf = (v) => v.texts(v.require("files-notice")).flatMap((s) => String(s).split("\n"));

test("R115 a drop of one item that fails shows its reason alone", async () => {
  const { v, host } = await world({ "a.txt": "a\n", "d/x.txt": "x\n" });
  host.failOn(isMove, { code: 1, stderr: "boom" });
  await dragInto(v, "a.txt", "d");
  assert.deepEqual(noticeOf(v), ["boom"]);
});

test("R115 control: of two items one fails, the report keeps its count and names the failed item", async () => {
  const { h, v, host } = await world({ "a.txt": "a\n", "b.txt": "b\n", "d/x.txt": "x\n" });
  host.failOn((cmd, args) => isMove(cmd, args) && args.includes(h.abs("b.txt")), { code: 1, stderr: "boom" });
  for (const p of ["a.txt", "b.txt"]) v.click(v.require(`file-${p}`), CMD);
  await v.redraw();
  await dragInto(v, "a.txt", "d");
  assert.deepEqual(noticeOf(v), ["Moved 1 of 2 items", "b.txt: boom"]);
});

// ======================================================================================================
// Nit: Open in Changes, the file has no row
// ======================================================================================================
const OPEN = "slate-herdr.open";
const layoutOf = () => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [
      { id: "side-body", type: "stack", active: "changes", children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function mountChanges() {
  const k = await b2kit();
  const repo = makeRepo({ files: { "a.txt": "one\n" }, commit: true });
  repo.put("a.txt", "one\ntwo\n");
  repo.put("b.txt", "new\n");
  k.state.exec = (cmd, args, opts = {}) => new Promise((resolve) => {
    execFile(cmd, args, { cwd: opts.cwd, maxBuffer: 1 << 26, encoding: "utf8" }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
    });
  });
  k.state.readTextFile = async (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };
  k.state.layout = layoutOf();
  k.world.spaces = [{ id: "s1", active: true, folder: repo.dir }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: repo.dir };
  const { default: Module } = await import(new URL("mods/sh-changes/main.js", repoUrl));
  const cx = k.cx();
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch(() => {});
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  let tree = during(cx, (c) => view.render(c));
  const draw = () => { tree = during(cx, (c) => view.render(c)); return tree; };
  const until = async (done, ms = 5000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      draw();
      if (done()) return true;
      if (Date.now() > deadline) return false;
      await sleep(40);
    }
  };
  assert.ok(await until(() => k.texts(tree).includes("a.txt") && !k.texts(tree).includes("Loading…")), "the lists are drawn");
  const words = () => [...k.texts(tree), ...k.state.toasts.flatMap((t) => [t.title, t.body, t.message].filter((s) => typeof s === "string"))];
  let asked = 0;
  const ask = (path) => { k.state.shared[OPEN] = { id: `c${++asked}`, at: Date.now(), module: "changes", path: `${repo.dir}/${path}` }; draw(); };
  return { k, view, until, words, ask, draw };
}

test("R115 Open in Changes on a file that has no row says: No changes in this file", async () => {
  const m = await mountChanges();
  m.ask("b.txt");
  assert.ok(await m.until(() => m.view.selected?.path === "b.txt"), "control: a request for a changed file selects it");
  assert.equal(m.words().includes("No changes in this file"), false, "control: no such words for a file that has a row");
  m.ask("clean.txt");
  assert.ok(await m.until(() => m.words().includes("No changes in this file")), `words: ${JSON.stringify(m.words())}`);
  assert.equal(m.view.selected?.path, "b.txt", "the selection did not move");
});

// ======================================================================================================
// Second review: a copy that closes while its Save writes, and the words of a change that takes long (R116)
// ======================================================================================================
function gate(host, match) {
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  const state = { reached: false, open: () => release() };
  host.before(match, async () => { state.reached = true; await wait; });
  return state;
}
async function waitFor(cond, what) {
  for (let i = 0; i < 600; i++) {
    if (cond()) return;
    await sleep(5);
  }
  assert.fail(`timed out waiting for ${what}`);
}
const BUSY = "Files is busy: wait for the change that is running";

test("R116 a copy that closes while its Save writes still blocks a move until the write ends", async () => {
  const { h, v, host } = await world({ "a.txt": "alpha\n", "d/x.txt": "x\n" });
  const w = await h.secondView();
  await w.redraw();
  w.pressNode(w.require("file-a.txt"));
  await w.settle();
  await w.redraw();
  await w.press("files-edit");
  await w.redraw();
  w.run((c) => w.nodes().find((n) => n.kind === "editor").arg.type("edited\n", c));
  await w.settle();
  await w.redraw();
  const g = gate(host, (cmd) => cmd === "writeTextFile");
  w.pressNode(w.require("files-save"));
  await waitFor(() => g.reached, "the Save to reach the host");
  try {
    await w.view.close();
    await dragInto(v, "a.txt", "d");
    assert.deepEqual(host.calls.filter(([cmd, args]) => isMove(cmd, args)), [], "no move while the write runs");
    assert.ok(noticeOf(v).includes(BUSY));
  } finally { g.open(); }
  await waitFor(() => readFileSync(h.abs("a.txt"), "utf8") === "edited\n", "the write to end");
  await v.settle();
  await dragInto(v, "a.txt", "d");
  assert.equal(readFileSync(h.abs("d/a.txt"), "utf8"), "edited\n", "control: once the write ended the move runs");
});

test("R116 a change that takes long says what it does, and the words go when it ends", async () => {
  const { h, v, host } = await world({ "a.txt": "a\n", "d/x.txt": "x\n" });
  const g = gate(host, isMove);
  v.down(v.require("file-a.txt"), pointerEvent(20, 40));
  v.draw();
  v.windowMove(v.require("files-tree-area"), pointerEvent(20, 120));
  v.draw();
  v.move(v.require("file-d"), pointerEvent(20, 120));
  v.draw();
  v.windowUp(v.require("files-tree-area"), pointerEvent(20, 120));
  await waitFor(() => g.reached, "the move to start");
  try {
    v.draw();
    assert.equal(v.texts().includes("Moving…"), false, "a quick change shows no such words");
    // The clock of the harness is moved by hand: the waits of up to 1 s end now.
    for (const wait of v.sleeps.splice(0).filter((x) => x.ms <= 1000)) wait.resolve();
    await waitFor(() => { v.draw(); return v.texts().includes("Moving…"); }, "the words of a long change");
  } finally { g.open(); }
  await waitFor(() => { v.draw(); return v.texts().includes("Moved a.txt to d"); }, "the report");
  assert.equal(v.texts().some((s) => s.includes("Moving…")), false);
  await v.settle();
  assert.equal(readFileSync(h.abs("d/a.txt"), "utf8"), "a\n");
});

test("R116 moveTo: a new identity is accepted only when the item is on another volume now", async () => {
  await b2kit();
  const { moveTo } = await import(new URL("mods/sh-files/files-io.js", repoUrl));
  const host = (id) => ({ exec: async (cmd) => ({ code: 0, stdout: cmd === "/usr/bin/stat" ? `${id}\n` : "", stderr: "" }) });
  const run = (now) => moveTo({ from: "/v/a", to: "/w/a", id: "1:10:Regular File", taken: "taken", deps: host(now) });
  assert.equal(await run("1:10:Regular File"), null, "the same item");
  assert.equal(await run("2:77:Regular File"), null, "another volume gives the item a new identity");
  assert.equal(await run("1:11:Regular File"), "The move could not be confirmed", "another item on the same volume");
});
