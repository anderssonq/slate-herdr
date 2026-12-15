// Git reads a Search open request (ADR-0012, AC-C-SRCH-28, 29; R64 (2); probe P-C-3 (c)). Every call runs through `during` (R26) on a real
// scratch repo (tests/support/repo-kit.js).
//   AC-C-SRCH-28  the request selects the commit and opens the detail section (a collapsed or hidden detail opens; a Maximize on History
//                 ends and the sizes from before come back); a commit Git has not loaded is said in words (R28(8)); a stale request does nothing
//   R64-2         a request that Git first sees while a slow first history read runs (over 5 s) is kept and applied when the read is ready
//                 (P-C-3 (c): the request was 7.7 s old when the read landed and was dropped without a word)
// The slow read is a fake exec that holds every call until the test lets it go; Date.now moves forward by hand (no real wait).
import "./support/repo-kit.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { makeRepo, cleanTemps } from "./support/repo-kit.js";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";

after(cleanTemps);
const root = new URL("../", import.meta.url);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const OPEN = "slate-herdr.open";
const KEY = "slate-herdr.sections.git";
const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });

const realNow = Date.now;
let skew = 0;
Date.now = () => realNow() + skew;
after(() => { Date.now = realNow; });

const layout = () => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [
      { id: "side-body", type: "stack", active: "git", children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});
const record = (over) => ({ v: 1, sizes: {}, collapsed: [], hidden: [], max: null, before: null, epoch: 2, ...over });

// Mounts Git on a repo of two commits. `hold`: every exec waits for `release()`.
async function mount({ stored = null, hold = false } = {}) {
  errors.length = 0;
  skew = 0;
  const k = await b2kit();
  const repo = makeRepo({ files: { "a.txt": "one\n" }, commit: true });
  repo.put("a.txt", "one\ntwo\n");
  repo.git("commit", "-q", "-am", "second commit");
  const head = repo.git("rev-parse", "HEAD").trim(), first = repo.git("rev-parse", "HEAD~1").trim();
  let release = () => {};
  const gate = hold ? new Promise((resolve) => { release = resolve; }) : null;
  k.state.exec = async (cmd, args, opts = {}) => {
    if (gate) await gate;
    return new Promise((resolve) => {
      execFile(cmd, args, { cwd: opts.cwd, maxBuffer: 1 << 26, encoding: "utf8" }, (err, stdout, stderr) => {
        resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
      });
    });
  };
  k.state.layout = layout();
  if (stored) k.state.shared[KEY] = structuredClone(stored);
  k.world.spaces = [{ id: "s1", active: true, folder: repo.dir }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: repo.dir };
  const { default: Module } = await import(new URL("mods/sh-git/main.js", root));
  const cx = k.cx();
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  const m = { k, repo, view, cx, head, first, release, tree: null, rec: () => k.state.shared[KEY] };
  m.draw = () => (m.tree = during(cx, (c) => view.render(c)));
  m.request = (commit, at = Date.now(), extra = {}) => { k.state.shared[OPEN] = { id: `r${at}-${Math.random().toString(36).slice(2, 7)}`, at, module: "git", commit, ...extra }; };
  m.settle = async (done, ms = 4000) => {
    const startedAt = realNow();
    for (;;) {
      m.draw();
      if (done(m)) return true;
      if (realNow() - startedAt > ms) return false;
      await sleep(25);
    }
  };
  m.ready = (x) => x.view.read?.state === "ready" && x.view.selected;
  return m;
}
const noStale = () => assert.deepEqual(errors.map((e) => String(e?.message ?? e)).filter((s) => /stale context/i.test(s)), [], "no stale-context error");

test("R64-2 a request first seen while a slow first read runs (7 s later) is kept and applied when the read is ready", async () => {
  const m = await mount({ hold: true });
  m.draw();
  assert.equal(m.view.read, null, "the first read has not landed");
  m.request(m.first);
  m.draw();
  skew = 7000;
  m.release();
  assert.ok(await m.settle((x) => x.ready(x)), "the read lands");
  assert.ok(await m.settle((x) => x.view.selected === m.first), `the requested commit is selected (selected: ${m.view.selected})`);
  // The detail of the requested commit loads with its own git show; wait for it instead of racing the poll (R70).
  assert.ok(await m.settle((x) => x.k.texts(x.draw()).every((t) => t !== "Loading…")), "nothing stays on Loading…");
  noStale();
});

test("R64-2 the kept request is applied once: a later render does not select it again after the person picked another commit", async () => {
  const m = await mount({ hold: true });
  m.draw();
  m.request(m.first);
  m.draw();
  skew = 7000;
  m.release();
  assert.ok(await m.settle((x) => x.view.selected === m.first));
  during(m.cx, (c) => m.view.item(m.head, c));
  await sleep(150);
  for (let i = 0; i < 3; i++) { m.draw(); await sleep(20); }
  assert.equal(m.view.selected, m.head, "the click stays; the request is not applied again");
  noStale();
});

test("R64-2 a request that is already stale when Git first sees it with a ready read is still refused (the 5 s rule holds for a ready Git)", async () => {
  const m = await mount();
  assert.ok(await m.settle((x) => x.ready(x)));
  const before = m.view.selected;
  m.request(m.first, Date.now() - 9000);
  for (let i = 0; i < 3; i++) { m.draw(); await sleep(20); }
  assert.equal(m.view.selected, before);
  noStale();
});

test("AC-C-SRCH-29 a request for another module, or a hash that is not 40 hex, is ignored by Git", async () => {
  const m = await mount();
  assert.ok(await m.settle((x) => x.ready(x)));
  const before = m.view.selected;
  m.request(m.first, Date.now(), { module: "files", path: "/x", line: 1 });
  m.draw();
  m.request("not-a-hash");
  m.draw();
  m.request(`${m.first.slice(0, 12)}`);
  m.draw();
  await sleep(100);
  assert.equal(m.view.selected, before);
  noStale();
});

for (const [name, stored] of [
  ["collapsed", record({ sizes: { history: 300 }, collapsed: ["detail"] })],
  ["hidden", record({ sizes: { history: 300 }, hidden: ["detail"] })],
  ["maximized", record({ sizes: { history: 500 }, collapsed: ["detail"], max: "history", before: { sizes: { history: 180 }, collapsed: [] } })],
]) {
  test(`AC-C-SRCH-28 a request for another commit selects it and opens the detail section (${name} before)`, async () => {
    const m = await mount({ stored });
    assert.ok(await m.settle((x) => x.ready(x)));
    m.request(m.first);
    assert.ok(await m.settle((x) => x.view.selected === m.first));
    await sleep(150);
    m.draw();
    const r = m.rec();
    assert.ok(!r.collapsed.includes("detail") && !r.hidden.includes("detail"), "the detail section is open in the stored record");
    assert.equal(r.max, null, "no maximize");
    assert.ok(r.epoch > stored.epoch, "a new group id so the sizes apply");
    if (name === "maximized") assert.equal(r.sizes.history, 180, "the sizes from before come back");
    assert.ok(m.k.walk(m.tree).some((n) => n.nodeId === "git-detail"), "the detail card is drawn");
    noStale();
  });
}

test("AC-C-SRCH-28 a request for the commit that is already selected also opens a closed detail section", async () => {
  const m = await mount({ stored: record({ sizes: { history: 300 }, collapsed: ["detail"] }) });
  assert.ok(await m.settle((x) => x.ready(x)));
  m.request(m.view.selected);
  m.draw();
  await sleep(150);
  m.draw();
  assert.ok(!m.rec().collapsed.includes("detail"));
  noStale();
});

test("AC-C-SRCH-28 R28(8) a commit Git has not loaded is said in words and nothing else changes", async () => {
  const m = await mount();
  assert.ok(await m.settle((x) => x.ready(x)));
  const before = m.view.selected, record0 = JSON.stringify(m.rec() ?? null);
  m.request("f".repeat(40));
  m.draw();
  await sleep(50);
  assert.ok(m.k.state.toasts.some((t) => /not loaded/i.test(t.title)), `toasts: ${JSON.stringify(m.k.state.toasts)}`);
  assert.equal(m.view.selected, before);
  assert.equal(JSON.stringify(m.rec() ?? null), record0, "no section change");
  noStale();
});

// ---- R72-6: a pending request does not outlive its place or 60 s ----
const tick = async (m, ms = 300) => { for (let i = 0; i < ms / 30; i++) { m.draw(); await sleep(30); } };
const notLoaded = (m) => m.k.state.toasts.filter((t) => /not loaded/i.test(t.title));

test("R72-6 a request pending behind a slow first read is dropped when the focused folder changes before it is applied", async () => {
  const m = await mount({ hold: true });
  m.draw();
  m.request(m.first);
  m.draw();
  const other = makeRepo({ files: { "b.txt": "other\n" }, commit: true });
  m.k.focus.current = { ...m.k.focus.current, cwd: other.dir };
  m.k.world.spaces = [{ id: "s1", active: true, folder: other.dir }];
  m.draw();
  m.release();
  assert.ok(await m.settle((x) => x.view.cwd === other.dir && x.ready(x)), "the new folder is read");
  await tick(m);
  assert.equal(m.view.selected, other.git("rev-parse", "HEAD").trim(), "the other repo keeps its own first commit");
  assert.deepEqual(notLoaded(m), [], "the old request said nothing in the new place");
  noStale();
});

test("R72-6 a request pending for 60 s or more is dropped; one pending 59 s is still applied", async () => {
  const late = await mount({ hold: true });
  late.draw();
  late.request(late.first);
  late.draw();
  skew = 61000;
  late.release();
  assert.ok(await late.settle((x) => x.ready(x)));
  await tick(late);
  assert.equal(late.view.selected, late.head, "dropped: the first commit stays selected");
  assert.deepEqual(notLoaded(late), []);
  const soon = await mount({ hold: true });
  soon.draw();
  soon.request(soon.first);
  soon.draw();
  skew = 59000;
  soon.release();
  assert.ok(await soon.settle((x) => x.ready(x)));
  assert.ok(await soon.settle((x) => x.view.selected === soon.first), "59 s: applied");
  noStale();
});
