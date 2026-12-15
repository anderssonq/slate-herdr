// R26 live cx for Wave B2 Git (AC-B2-GIT-1, AC-B2-GIT-2, AC-B2-UI-5): the history/detail divider drag, the section header press and the
// shared Button clicks (the five pills, the confirm card) run with a cx that dies when the handler returns, on a real scratch repo.
// Contracts: the stack's on_resize handler uses no cx (works with a dead one); pills keep ids git-pill-<action>; section header ids are
// the section ids `history` and `detail`; the key is slate-herdr.sections.git.
import "./support/repo-kit.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { makeRepo } from "./support/repo-kit.js";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";

const root = new URL("../", import.meta.url);
const KEY = "slate-herdr.sections.git";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });

const layoutOf = () => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [
      { id: "side-body", type: "stack", active: "git", children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});

async function mount() {
  errors.length = 0;
  const k = await b2kit();
  const repo = makeRepo({ files: { "a.txt": "one\n" }, commit: true });
  repo.put("a.txt", "one\ntwo\n");
  repo.git("commit", "-q", "-am", "second commit");
  k.state.exec = (cmd, args, opts = {}) => new Promise((resolve) => {
    execFile(cmd, args, { cwd: opts.cwd, maxBuffer: 1 << 26, encoding: "utf8" }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
    });
  });
  k.state.readTextFile = async (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };
  k.state.layout = layoutOf();
  k.world.spaces = [{ id: "s1", active: true, folder: repo.dir }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: repo.dir };
  const { default: Module } = await import(new URL("mods/sh-git/main.js", root));
  const cx = k.cx();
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
  await until((t) => k.groups(t).length > 0 && view.selected);
  await sleep(150);
  tree = draw();
  return { k, repo, view, cx, draw, until, tree: () => tree };
}

const byId = (k, tree, id) => k.walk(tree).find((n) => n.nodeId === id) ?? null;
const noStale = () => assert.deepEqual(errors.map((e) => String(e?.message ?? e)).filter((s) => /stale context/i.test(s)), [], "no stale-context error");

test("AC-B2-GIT-2 R26 the divider drag ends with a cx that dies: the sizes are stored, no stale-context error", async () => {
  const m = await mount();
  const [group] = m.k.groups(m.tree());
  const [handler] = group.calls.find(([n]) => n === "on_resize")[1];
  during(m.cx, (c) => handler([380, 300, 28], c));
  await sleep(100);
  assert.equal(m.k.state.shared[KEY]?.sizes?.history, 380);
  noStale();
});

test("AC-B2-GIT-2 R26 the drag handler works with a cx that is already dead (it uses none)", async () => {
  const m = await mount();
  const [group] = m.k.groups(m.tree());
  let dead;
  during(m.cx, (c) => { dead = c; });
  assert.throws(() => dead.notify(), /stale context/, "control: the cx is dead");
  assert.doesNotThrow(() => m.k.dragEnd(group, [260, 300, 28], dead));
  assert.equal(m.k.state.shared[KEY]?.sizes?.history, 260);
});

test("AC-B2-GIT-2 R26 a drag under 84 px is stored as 84, through a cx that dies", async () => {
  const m = await mount();
  const [group] = m.k.groups(m.tree());
  during(m.cx, (c) => m.k.dragEnd(group, [5, 700, 28], c));
  assert.equal(m.k.state.shared[KEY].sizes.history, 84);
  noStale();
});

test("AC-B2-GIT-2 R26 pressing a section header with a cx that dies keeps the three panels drawn and the commit selected", async () => {
  const m = await mount();
  const selected = m.view.selected;
  for (const id of ["history", "detail"]) {
    const header = byId(m.k, m.tree(), id);
    assert.ok(header?.onClick, `the "${id}" header is pressable`);
    assert.doesNotThrow(() => during(m.cx, (c) => header.onClick({}, c)));
  }
  const tree = m.draw();
  assert.equal(m.k.panels(m.k.groups(tree)[0]).length, 3);
  assert.equal(m.view.selected, selected);
  noStale();
});

test("AC-B2-GIT-1 R26 the Branch pill (Button outline sm) opens its card through a cx that dies, and Cancel closes it", async () => {
  const m = await mount();
  during(m.cx, (c) => byId(m.k, m.tree(), "git-pill-branch").onClick({}, c));
  assert.ok(await m.until(() => m.view.gate.card), "the card opens");
  const cancel = m.k.rowOf(m.draw(), "Cancel");
  assert.ok(cancel, "Cancel is drawn");
  during(m.cx, (c) => m.k.press(cancel, { click_count: 1 }, c));
  assert.equal(m.view.gate.card, null, "the card closes");
  noStale();
});

test("AC-B2-GIT-1 R26 a disabled pill ignores a press made with a cx that dies and leaves the stored sizes alone", async () => {
  const m = await mount();
  const tree = m.draw();
  const off = ["fetch", "pull", "push"].map((a) => byId(m.k, tree, `git-pill-${a}`)).find((b) => b?.calls.some(([n]) => n === "opacity"));
  assert.ok(off, "a repo with no remote has a disabled pill");
  assert.doesNotThrow(() => during(m.cx, (c) => off.onClick?.({}, c)));
  assert.equal(m.view.gate.card, null);
  assert.equal(m.k.state.shared[KEY], undefined, "a press writes no sections record");
  noStale();
});
