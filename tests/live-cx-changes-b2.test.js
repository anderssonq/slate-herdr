// R26 live cx for Wave B2 Changes (AC-B2-CHG-1, AC-B2-CHG-2, AC-B2-UI-5): the list/diff divider drag, the section header press and the
// shared Button clicks run with a cx that dies when the handler returns (tests/support/live-cx.js), on a real scratch repo.
// Contracts: the on_resize handler of the stack must not use its cx after it returns, and must work with a cx that is already dead
// (applyResize + setShared need none). A Button press (Refresh, Stage all, the confirm card) uses its cx only during the call;
// work that outlives the call goes through cx.spawn, whose task gets the long-lived cx. Element ids as in tests/changes-b2.test.js.
import "./support/repo-kit.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { makeRepo } from "./support/repo-kit.js";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";

const root = new URL("../", import.meta.url);
const KEY = "slate-herdr.sections.changes";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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

async function mount(stored) {
  errors.length = 0;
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
  if (stored) k.state.shared["slate-herdr.sections.changes"] = structuredClone(stored);
  k.world.spaces = [{ id: "s1", active: true, folder: repo.dir }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: repo.dir };
  const { default: Module } = await import(new URL("mods/sh-changes/main.js", root));
  const cx = k.cx();
  // A spawn task gets the long-lived cx; an error inside it is recorded instead of swallowed.
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  const draw = () => during(cx, (c) => view.render(c));
  let tree = draw();
  const until = async (done, ms = 5000) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      await sleep(40);
      tree = draw();
      if (done(tree)) return true;
    }
    return false;
  };
  await until((t) => k.groups(t).length > 0 && !k.texts(t).includes("Loading…") && k.texts(t).includes("a.txt"));
  await sleep(100);
  tree = draw();
  return { k, repo, view, cx, draw, until, tree: () => tree };
}

const byId = (k, tree, id) => k.walk(tree).find((n) => n.nodeId === id) ?? null;
// R90: the Diff starts collapsed with no record; the Stage button of the diff header needs it open, so that test seeds an open record.
const OPEN = { v: 1, sizes: {}, collapsed: [], hidden: [], max: null, before: null, epoch: 0 };
const noStale = () => assert.deepEqual(errors.map((e) => String(e?.message ?? e)).filter((s) => /stale context/i.test(s)), [], "no stale-context error");

test("AC-B2-CHG-1 R26 the divider drag ends with a cx that dies: the sizes are stored, no stale-context error", async () => {
  const m = await mount();
  const [group] = m.k.groups(m.tree());
  const [handler] = group.calls.find(([n]) => n === "on_resize")[1];
  during(m.cx, (c) => handler([310, 420], c));
  await sleep(100);
  assert.equal(m.k.state.shared[KEY]?.sizes?.lists, 310);
  noStale();
  const [next] = m.k.groups(m.draw());
  assert.ok(next.calls.some(([n]) => n === "on_resize"), "the new render still handles drags");
});

test("AC-B2-CHG-1 R26 the drag handler works with a cx that is already dead (it uses none)", async () => {
  const m = await mount();
  const [group] = m.k.groups(m.tree());
  let dead;
  during(m.cx, (c) => { dead = c; });
  assert.throws(() => dead.notify(), /stale context/, "control: the cx is dead");
  assert.doesNotThrow(() => m.k.dragEnd(group, [250, 300], dead));
  assert.equal(m.k.state.shared[KEY]?.sizes?.lists, 250);
});

test("AC-B2-CHG-1 R26 two drags in a row: the last sizes win and the clamp holds (84 px)", async () => {
  const m = await mount();
  const [group] = m.k.groups(m.tree());
  during(m.cx, (c) => m.k.dragEnd(group, [300, 300], c));
  during(m.cx, (c) => m.k.dragEnd(group, [10, 590], c));
  assert.equal(m.k.state.shared[KEY].sizes.lists, 84);
  noStale();
});

test("AC-B2-CHG-1 R26 pressing a section header with a cx that dies never leaves the view without lists or diff", async () => {
  const m = await mount();
  for (const id of ["lists", "diff"]) {
    const header = byId(m.k, m.tree(), id);
    assert.ok(header?.onClick, `the "${id}" header is pressable`);
    assert.doesNotThrow(() => during(m.cx, (c) => header.onClick({}, c)));
    assert.doesNotThrow(() => during(m.cx, (c) => header.onClick({ click_count: 2 }, c)));
  }
  const tree = m.draw();
  assert.ok(m.k.groups(tree).length === 1 && m.k.panels(m.k.groups(tree)[0]).length === 2, "both panels are still drawn");
  assert.ok(byId(m.k, tree, "changes-commit"), "the commit area stays");
  noStale();
});

test("AC-B2-CHG-2 R26 the Refresh Button (ghost icon) reads again through a cx that dies: a new file shows up", async () => {
  const m = await mount();
  m.repo.put("c.txt", "later\n");
  during(m.cx, (c) => byId(m.k, m.tree(), "changes-refresh").onClick({}, c));
  assert.ok(await m.until((t) => m.k.texts(t).includes("c.txt")), "c.txt is listed after Refresh");
  noStale();
});

test("AC-B2-CHG-2 R26 Stage all (secondary md) and its confirm (primary sm) stage everything through cxs that die", async () => {
  const m = await mount();
  during(m.cx, (c) => byId(m.k, m.tree(), "stage-all-button").onClick({}, c));
  assert.ok(await m.until((t) => byId(m.k, t, "changes-confirm-yes")), "the confirm card is drawn");
  during(m.cx, (c) => byId(m.k, m.tree(), "changes-confirm-yes").onClick({ click_count: 1 }, c));
  const clean = () => !/^\?\?| [MD] /m.test(execFileSync("git", ["--no-optional-locks", "-C", m.repo.dir, "status", "--porcelain"], { encoding: "utf8" }));
  for (let i = 0; i < 100 && !clean(); i++) await sleep(50);
  assert.ok(clean(), "everything is staged");
  assert.ok(await m.until((t) => !byId(m.k, t, "changes-confirm-yes")), "the card closes");
  noStale();
});

test("AC-B2-CHG-2 R26 the Stage Button of the diff header stages the selected file on press, with a cx that dies", async () => {
  const m = await mount(OPEN);
  const file = m.view.selected.path;
  during(m.cx, (c) => byId(m.k, m.tree(), "diff-pill").onClick({}, c));
  const staged = () => execFileSync("git", ["-C", m.repo.dir, "diff", "--cached", "--name-only"], { encoding: "utf8" }).split("\n").includes(file);
  for (let i = 0; i < 100 && !staged(); i++) await sleep(50);
  assert.ok(staged(), `${file} is staged`);
  noStale();
});
