// D1 Open in Changes, the Changes side (AC-D1-MENU-6, plan "Wave D plan - D1" D1.2 "Changes"). Written from the spec before the code; red until task K5.
// Contract the code author meets:
//   changes-model.js changesOpenRequest(request, { handled, now, root, rows }) -> { id, row } | null.
//     The request is { id, at, module: "changes", path: <absolute> }, fresh for 5 s, run once. `root` is the repo root, `rows` the rows of
//     the last read (each { section: "staged" | "not-staged", path: <relative to root>, ... }). `row` is the not staged row of the file,
//     else the staged one, else null (the file has no row). A path outside the repo, relative or not clean gives null.
//   main.js reads it in render when the read is ready, keeps a request seen before the first read for at most 60 s (R64 pattern, as Files),
//   and selects the row (select(row, c) from cx.spawn): the file is selected and the Diff section opens (R55).
import "./support/repo-kit.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { makeRepo } from "./support/repo-kit.js";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";

const repoUrl = new URL("../", import.meta.url);
const OPEN = "slate-herdr.open", SECTIONS = "slate-herdr.sections.changes";

async function need() {
  const mod = await import(new URL("mods/sh-changes/changes-model.js", repoUrl));
  assert.equal(typeof mod.changesOpenRequest, "function", "changes-model.js exports changesOpenRequest");
  return mod.changesOpenRequest;
}

// ---- the request model ----

const ROOT = "/work/repo", NOW = 1_700_000_000_000;
const staged = { section: "staged", path: "a.txt" };
const notStaged = { section: "not-staged", path: "a.txt" };
const nested = { section: "not-staged", path: "dir/b c.txt" };
const ROWS = [staged, notStaged, nested];
const ask = (o = {}) => ({ id: "c1", at: NOW - 1000, module: "changes", path: `${ROOT}/a.txt`, ...o });
const live = (o = {}) => ({ handled: null, now: NOW, root: ROOT, rows: ROWS, ...o });

test("AC-D1-MENU-6 changesOpenRequest: a fresh request for Changes gives its id and the row of the file", async () => {
  const changesOpenRequest = await need();
  const out = changesOpenRequest(ask({ path: `${ROOT}/dir/b c.txt` }), live());
  assert.deepEqual(out, { id: "c1", row: nested });
  assert.equal(out.row, nested, "the very row of the read, not a copy");
});

test("AC-D1-MENU-6 changesOpenRequest: a file in both lists gives the not staged row, whatever the order of the rows", async () => {
  const changesOpenRequest = await need();
  assert.equal(changesOpenRequest(ask(), live({ rows: [staged, notStaged, nested] })).row, notStaged);
  assert.equal(changesOpenRequest(ask(), live({ rows: [nested, notStaged, staged] })).row, notStaged);
  assert.equal(changesOpenRequest(ask(), live({ rows: [notStaged, staged] })).row, notStaged);
});

test("AC-D1-MENU-6 changesOpenRequest: a file that is only staged gives the staged row", async () => {
  const changesOpenRequest = await need();
  assert.equal(changesOpenRequest(ask(), live({ rows: [nested, staged] })).row, staged);
});

test("AC-D1-MENU-6 changesOpenRequest: a file with no row gives { id, row: null } (the request is read and run once, nothing is selected)", async () => {
  const changesOpenRequest = await need();
  assert.deepEqual(changesOpenRequest(ask({ path: `${ROOT}/clean.txt` }), live()), { id: "c1", row: null });
  assert.deepEqual(changesOpenRequest(ask(), live({ rows: [] })), { id: "c1", row: null });
  assert.deepEqual(changesOpenRequest(ask({ path: `${ROOT}/dir` }), live()), { id: "c1", row: null }, "a folder has no row");
});

test("AC-D1-MENU-6 changesOpenRequest is fresh for 5 s: 4.999 s yes, 5 s no, a request with no or a bad time no", async () => {
  const changesOpenRequest = await need();
  assert.deepEqual(changesOpenRequest(ask({ at: NOW - 4999 }), live()), { id: "c1", row: notStaged });
  assert.equal(changesOpenRequest(ask({ at: NOW - 5000 }), live()), null);
  assert.equal(changesOpenRequest(ask({ at: NOW - 3600000 }), live()), null);
  assert.equal(changesOpenRequest(ask({ at: undefined }), live()), null);
  assert.equal(changesOpenRequest(ask({ at: "now" }), live()), null);
});

test("AC-D1-MENU-6 changesOpenRequest runs each request once: the handled id gives null, another id still works", async () => {
  const changesOpenRequest = await need();
  assert.equal(changesOpenRequest(ask(), live({ handled: "c1" })), null);
  assert.deepEqual(changesOpenRequest(ask({ id: "c2" }), live({ handled: "c1" })), { id: "c2", row: notStaged });
});

test("AC-D1-MENU-6 changesOpenRequest ignores a request for another module and a missing or malformed one", async () => {
  const changesOpenRequest = await need();
  for (const module of ["files", "search", "git", "vault", undefined, null, 7]) assert.equal(changesOpenRequest(ask({ module }), live()), null, `module ${String(module)}`);
  for (const bad of [null, undefined, "x", 7, [], {}, ask({ id: undefined }), ask({ path: undefined }), ask({ path: "" }), ask({ path: 5 })]) {
    assert.doesNotThrow(() => changesOpenRequest(bad, live()));
    assert.equal(changesOpenRequest(bad, live()), null, JSON.stringify(bad));
  }
});

test("AC-D1-MENU-6 changesOpenRequest: a path outside the repo, the repo itself, a relative or an unclean path gives null, never a row", async () => {
  const changesOpenRequest = await need();
  for (const path of ["/work/other/a.txt", "/work/repo-old/a.txt", `${ROOT}/../repo/a.txt`, `${ROOT}/dir/../a.txt`, `${ROOT}/a\0.txt`, ROOT, "a.txt", "dir/b c.txt"]) {
    assert.equal(changesOpenRequest(ask({ path }), live()), null, JSON.stringify(path));
  }
});

test("AC-D1-MENU-6 changesOpenRequest is total: no root or no rows gives null or { id, row: null }, and never throws", async () => {
  const changesOpenRequest = await need();
  assert.doesNotThrow(() => changesOpenRequest(ask(), live({ root: null })));
  assert.equal(changesOpenRequest(ask(), live({ root: null })), null);
  assert.doesNotThrow(() => changesOpenRequest(ask(), live({ rows: undefined })));
  assert.deepEqual(changesOpenRequest(ask(), live({ rows: undefined })), { id: "c1", row: null });
});

// ---- live-cx: the view (the render and handler cx die after the call, R26) ----

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const turn = () => new Promise((resolve) => { setImmediate(resolve); });
const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });

const layoutOf = () => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [
      { id: "side-body", type: "stack", active: "changes", children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});

// `prepare(repo)` shapes the repo. `hold`: every git call waits until `m.release()`, so a request can be seen before the first read.
async function mount({ prepare, hold = false } = {}) {
  errors.length = 0;
  const k = await b2kit();
  const repo = makeRepo({ files: { "a.txt": "one\n" }, commit: true });
  repo.put("a.txt", "one\ntwo\n");
  repo.put("b.txt", "new\n");
  prepare?.(repo);
  const gate = { opened: !hold, open: null };
  gate.promise = new Promise((resolve) => { gate.open = () => { gate.opened = true; resolve(); }; });
  k.state.exec = (cmd, args, opts = {}) => new Promise((resolve) => {
    const go = () => execFile(cmd, args, { cwd: opts.cwd, maxBuffer: 1 << 26, encoding: "utf8" }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
    });
    if (gate.opened) go(); else gate.promise.then(go);
  });
  k.state.readTextFile = async (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };
  k.state.layout = layoutOf();
  k.world.spaces = [{ id: "s1", active: true, folder: repo.dir }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: repo.dir };
  const { default: Module } = await import(new URL("mods/sh-changes/main.js", repoUrl));
  const cx = k.cx();
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  const draw = () => during(cx, (c) => view.render(c));
  let tree = draw();
  const until = async (done, ms = 5000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      tree = draw();
      if (done(tree)) return true;
      if (Date.now() > deadline) return false;
      await sleep(40);
    }
  };
  const ready = (t) => k.groups(t).length > 0 && !k.texts(t).includes("Loading…") && k.texts(t).includes("a.txt");
  const m = { k, repo, view, cx, draw: () => (tree = draw()), until, tree: () => tree, release: gate.open, ready };
  if (!hold) await until(ready);
  // Lets every task that is already queued run, then draws: for "nothing happens" checks (no clock, no fixed wait).
  m.drain = async (turns = 6) => { for (let i = 0; i < turns; i++) { await turn(); m.draw(); } };
  m.ask = (path, o = {}) => { k.state.shared[OPEN] = { id: `c${++m.asked}`, at: Date.now(), module: "changes", path: `${repo.dir}/${path}`, ...o }; m.draw(); };
  m.asked = 0;
  m.picked = () => (view.selected ? `${view.selected.section}:${view.selected.path}` : null);
  m.diffOpen = () => { const s = k.state.shared[SECTIONS]; return Boolean(s) && !s.collapsed.includes("diff") && !s.hidden.includes("diff"); };
  m.row = (key) => k.walk(m.tree()).find((n) => n.nodeId === `change-${key}`) ?? null;
  return m;
}
const noStale = () => {
  assert.deepEqual(errors.map((e) => String(e?.message ?? e)).filter((s) => /stale context/i.test(s)), [], "no stale-context error");
  assert.deepEqual(errors.map((e) => String(e?.message ?? e)), [], "no error in a started task");
};
// Date.now() runs `skew` ms ahead while `run` goes on; it is always put back.
async function skewed(run) {
  const real = Date.now;
  const clock = { skew: 0 };
  Date.now = () => real() + clock.skew;
  try { return await run(clock); } finally { Date.now = real; }
}

test("AC-D1-MENU-6 R26 a request for a changed file selects it and opens the Diff section", async () => {
  const m = await mount();
  assert.equal(m.picked(), "not-staged:a.txt", "control: the first row is selected at first");
  assert.equal(m.diffOpen(), false, "control: the Diff section starts closed (R90)");
  m.ask("b.txt");
  assert.ok(await m.until(() => m.picked() === "not-staged:b.txt"), `b.txt is selected, now ${m.picked()}`);
  assert.equal(m.diffOpen(), true, `the Diff section is open: ${JSON.stringify(m.k.state.shared[SECTIONS])}`);
  noStale();
});

test("AC-D1-MENU-6 R26 a file in both lists is selected in the Not staged list", async () => {
  const m = await mount({ prepare: (repo) => { repo.git("add", "a.txt"); repo.put("a.txt", "one\ntwo\nthree\n"); } });
  assert.equal(m.picked(), "staged:a.txt", "control: the staged row is the first one");
  m.ask("a.txt");
  assert.ok(await m.until(() => m.picked() === "not-staged:a.txt"), `the not staged row is selected, now ${m.picked()}`);
  assert.equal(m.diffOpen(), true);
  noStale();
});

test("AC-D1-MENU-6 R26 a file that is only staged is selected in the Staged list", async () => {
  const m = await mount({ prepare: (repo) => { repo.git("add", "a.txt"); } });
  const clicked = m.row("not-staged:b.txt");
  assert.ok(clicked, "control: the b.txt row is drawn");
  during(m.cx, (c) => clicked.onClick({}, c));
  assert.ok(await m.until(() => m.picked() === "not-staged:b.txt"));
  m.ask("a.txt");
  assert.ok(await m.until(() => m.picked() === "staged:a.txt"), `the staged row is selected, now ${m.picked()}`);
  noStale();
});

test("AC-D1-MENU-6 R26 each request runs once: after a click on another row the selection stays where the person put it", async () => {
  const m = await mount();
  m.ask("b.txt");
  assert.ok(await m.until(() => m.picked() === "not-staged:b.txt"));
  const other = m.row("not-staged:a.txt");
  assert.ok(other, "the a.txt row is drawn");
  during(m.cx, (c) => other.onClick({}, c));
  assert.ok(await m.until(() => m.picked() === "not-staged:a.txt"));
  await m.drain();
  assert.equal(m.picked(), "not-staged:a.txt", "the request was not applied a second time");
  noStale();
});

test("AC-D1-MENU-6 R26 a stale request (older than 5 s) and a request for another module change nothing", async () => {
  const m = await mount();
  m.ask("b.txt", { at: Date.now() - 6000 });
  await m.drain();
  m.ask("b.txt", { module: "files" });
  await m.drain();
  m.ask("b.txt", { module: "git" });
  await m.drain();
  assert.equal(m.picked(), "not-staged:a.txt");
  assert.equal(m.diffOpen(), false, "the Diff section stays closed and writes nothing");
  assert.equal(m.k.state.shared[SECTIONS], undefined);
  noStale();
});

test("AC-D1-MENU-6 R26 a file with no change and a path outside the repo select nothing and open no section", async () => {
  const m = await mount();
  m.ask("clean-and-missing.txt");
  await m.drain();
  m.k.state.shared[OPEN] = { id: "outside", at: Date.now(), module: "changes", path: "/work/other/b.txt" };
  await m.drain();
  assert.equal(m.picked(), "not-staged:a.txt");
  assert.equal(m.diffOpen(), false);
  assert.equal(m.k.state.shared[SECTIONS], undefined);
  noStale();
});

test("AC-D1-MENU-6 R64 a request seen before the first read is kept and applied when the read lands, up to 60 s later", async () => {
  await skewed(async (clock) => {
    const m = await mount({ hold: true });
    m.ask("b.txt");
    await m.drain(3);
    assert.equal(m.view.read, null, "control: the first read has not landed");
    clock.skew = 55000;
    m.release();
    assert.ok(await m.until(m.ready), "the lists are drawn");
    assert.ok(await m.until(() => m.picked() === "not-staged:b.txt"), `b.txt is selected, now ${m.picked()}`);
    assert.equal(m.diffOpen(), true);
    noStale();
  });
});

test("AC-D1-MENU-6 R64 a request seen before the first read is dropped when it is older than 60 s by then", async () => {
  await skewed(async (clock) => {
    const m = await mount({ hold: true });
    m.ask("b.txt");
    await m.drain(3);
    clock.skew = 65000;
    m.release();
    assert.ok(await m.until(m.ready), "the lists are drawn");
    await m.drain();
    assert.equal(m.picked(), "not-staged:a.txt", "the old request is not applied");
    assert.equal(m.diffOpen(), false);
    noStale();
  });
});
