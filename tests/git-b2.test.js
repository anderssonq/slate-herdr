// B2-8 test author: Git on the shared resizable stack and the shared Button (AC-B2-GIT-1, AC-B2-GIT-2, AC-B2-UI-2, ADR-0006, ADR-0008).
// Contracts the code must meet:
//   - key `slate-herdr.sections.git`; spec ids `history` and `detail`; group id "git-stack-<epoch>"
//   - the stack is lib/ui.js sectionStack: panel 1 holds #git-history, panel 2 the detail card (drawn only with a selected commit)
//   - the action pills keep their ids `git-pill-<action>` and are Button outline sm: h 24, 1 px input border, no fill, round
//   - the confirm card (git-confirm-view.js) and the Retry use Button too; no round clickable of its own outside ui.js (lint L16)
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
// R90: the detail starts collapsed with no record. These tests need it open on first draw, so they seed an open record.
const OPEN = { v: 1, sizes: {}, collapsed: [], hidden: [], max: null, before: null, epoch: 0 };
const ACTIONS = ["fetch", "pull", "push", "branch", "stash"];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const layoutOf = (active) => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [
      { id: "side-body", type: "stack", active, children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});

async function mount(stored) {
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
  k.state.layout = layoutOf("git");
  if (stored !== undefined) k.state.shared[KEY] = stored;
  k.world.spaces = [{ id: "s1", active: true, folder: repo.dir }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: repo.dir };
  const { default: Module } = await import(new URL("mods/sh-git/main.js", root));
  const cx = k.cx();
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  const draw = () => during(cx, (c) => view.render(c));
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    await sleep(40);
    const tree = draw();
    if (k.groups(tree).length && k.walk(tree).some((n) => n.nodeId === "git-pill-fetch") && view.selected) break;
  }
  await sleep(150);
  return { k, repo, view, cx, draw };
}

const byId = (k, tree, id) => k.walk(tree).find((n) => n.nodeId === id) ?? null;
const call1 = (node, name) => node.calls.find(([n]) => n === name)?.[1] ?? null;
const record = (m) => m.k.state.shared[KEY];

// ---- AC-B2-GIT-2: history and detail are the shared stack ----

test("AC-B2-GIT-2 the history, the detail and Refs (D4a) are three panels of one v_resizable group, the open ones at least 84 px", async () => {
  const m = await mount(OPEN);
  const groups = m.k.groups(m.draw());
  assert.equal(groups.length, 1);
  assert.equal(groups[0].arg, "git-stack-0");
  const panels = m.k.panels(groups[0]);
  assert.equal(panels.length, 3);
  for (const p of panels.slice(0, 2)) assert.deepEqual(call1(p, "size_range"), [84]);
  const ids = (n) => m.k.walk(n).map((x) => x.nodeId);
  assert.ok(ids(panels[0]).includes("git-history"), "history in panel 1");
  assert.ok(ids(panels[0]).includes("history") && ids(panels[1]).includes("detail") && ids(panels[2]).includes("refs"), "section headers carry the section ids");
});

test("AC-B2-GIT-2 the pills stay above the stack and the keys and focus stay on the card", async () => {
  const m = await mount();
  const tree = m.draw();
  const [group] = m.k.groups(tree);
  assert.ok(!m.k.walk(group).some((n) => n.nodeId === "git-pills"), "the action row is not a panel");
  assert.ok(byId(m.k, tree, "git-pills"));
  assert.ok(byId(m.k, tree, "git")?.calls.some(([n]) => n === "on_key_down"), "keyDown on the card");
  assert.ok(byId(m.k, tree, "git")?.calls.some(([n]) => n === "track_focus"), "focus handle on the card");
});

test("AC-B2-GIT-2 render writes nothing; the end of a drag stores the sizes and keeps the epoch", async () => {
  const m = await mount();
  m.draw(); m.draw();
  assert.equal(record(m), undefined, "no write from render");
  m.k.state.shared[KEY] = OPEN; // R90: the detail starts collapsed; the drag below needs both panels open, so the open record is seeded after the no-write check
  const [group] = m.k.groups(m.draw());
  during(m.cx, (c) => m.k.dragEnd(group, [400, 300, 28], c));
  assert.equal(record(m).v, 1);
  assert.equal(record(m).sizes.history, 400);
  assert.equal(record(m).epoch ?? 0, 0);
  const [next] = m.k.groups(m.draw());
  assert.equal(next.arg, "git-stack-0");
  assert.deepEqual(call1(m.k.panels(next)[0], "size"), [400], "the stored size comes back as the initial size");
});

test("AC-B2-GIT-2 the stack clamps: a drag under 84 px is stored as 84; a damaged array changes nothing", async () => {
  const m = await mount();
  const [group] = m.k.groups(m.draw());
  during(m.cx, (c) => m.k.dragEnd(group, [20, 500, 28], c));
  assert.equal(record(m).sizes.history, 84);
  const before = JSON.stringify(record(m));
  for (const bad of [[100], [1, 2], [1, 2, 3, 4], [NaN, 5, 28], null]) during(m.cx, (c) => m.k.dragEnd(group, bad, c));
  assert.equal(JSON.stringify(record(m)), before);
});

test("AC-B2-GIT-2 sizes survive hide/show and restart: a new view over the same record draws them; the epoch names the group", async () => {
  const first = await mount(OPEN);
  const [g1] = first.k.groups(first.draw());
  during(first.cx, (c) => first.k.dragEnd(g1, [350, 300, 28], c));
  const saved = structuredClone(record(first));
  const again = await mount(saved);
  const [g2] = again.k.groups(again.draw());
  assert.deepEqual(call1(again.k.panels(g2)[0], "size"), [350]);
  const epoch = await mount({ v: 1, sizes: { history: 222 }, collapsed: [], hidden: [], max: null, before: null, epoch: 4 });
  const [g3] = epoch.k.groups(epoch.draw());
  assert.equal(g3.arg, "git-stack-4");
  assert.deepEqual(call1(epoch.k.panels(g3)[0], "size"), [222]);
});

test("AC-B2-GIT-2 a damaged record gives the defaults and does not throw", async () => {
  for (const bad of ["x", 3, { v: 9 }, { v: 1, sizes: { history: -1 }, epoch: "a" }]) {
    const m = await mount(bad);
    const [group] = m.k.groups(m.draw());
    assert.equal(group.arg, "git-stack-0");
  }
});

// ---- AC-B2-GIT-1: the five pills are the shared Button outline sm ----

test("AC-B2-GIT-1 Fetch, Pull, Push, Branch and Stash are Button outline sm: 24 px, round, 1 px input border, no fill", async () => {
  const m = await mount();
  const tree = m.draw();
  for (const action of ACTIONS) {
    const b = byId(m.k, tree, `git-pill-${action}`);
    assert.ok(b, `${action} is drawn`);
    assert.deepEqual(call1(b, "h"), [24], `${action} height`);
    assert.ok(b.calls.some(([n]) => n === "rounded_full"), `${action} round`);
    assert.deepEqual(call1(b, "border_color"), ["c:input"], `${action} border`);
    assert.equal(call1(b, "bg"), null, `${action} no fill`);
    assert.deepEqual(call1(b, "text_size"), [12], `${action} sm text 12 (the 14 px text of Wave B is superseded)`);
  }
});

test("AC-B2-GIT-1 the Git pills are the same component and size as the Changes Stage button", async () => {
  const m = await mount();
  const pill = byId(m.k, m.draw(), "git-pill-branch");
  // The Stage button of Changes is outline sm; its look is the pure table of lib/tokens.js.
  const { buttonStyle, BUTTON } = await import(new URL("lib/tokens.js", root));
  const t = new Proxy({}, { get: (_t, key) => `c:${String(key)}` });
  const stage = buttonStyle(t, { variant: "outline", size: "sm" });
  assert.deepEqual(call1(pill, "h"), [stage.h]);
  assert.deepEqual(call1(pill, "px"), [stage.px]);
  assert.deepEqual(call1(pill, "text_size"), [stage.text]);
  assert.equal(BUTTON.sm.h, 24);
});

test("AC-B2-GIT-1 a disabled pill is the Button's disabled look: 70 % opacity, its reason as the tooltip, no action (AC-GIT-2 unchanged)", async () => {
  const m = await mount();
  const tree = m.draw();
  const off = ACTIONS.map((a) => byId(m.k, tree, `git-pill-${a}`)).filter((b) => call1(b, "opacity"));
  assert.ok(off.length > 0, "a repo with no remote disables at least Fetch, Pull or Push");
  for (const b of off) {
    assert.deepEqual(call1(b, "opacity"), [0.7]);
    assert.match(String(call1(b, "tooltip")?.[0]), /\S/, "the reason in words");
    during(m.cx, (c) => b.onClick?.({}, c));
    assert.equal(m.view.gate.card, null, "a disabled pill opens no card");
  }
});

test("AC-B2-GIT-1 Branch still opens its card, and the card buttons are Button sm (Cancel outline, the yes primary)", async () => {
  const m = await mount();
  during(m.cx, (c) => byId(m.k, m.draw(), "git-pill-branch").onClick({}, c));
  assert.ok(m.view.gate.card, "the card is open");
  const tree = m.draw();
  const cancel = m.k.rowOf(tree, "Cancel");
  assert.ok(cancel, "Cancel is drawn");
  assert.deepEqual(call1(cancel, "h"), [24]);
  assert.deepEqual(call1(cancel, "border_color"), ["c:input"]);
  const yes = m.k.walk(tree).find((n) => n.nodeId === "git-confirm-yes" || /confirm-yes/.test(n.nodeId ?? ""));
  assert.ok(yes, "the yes button keeps an id with confirm-yes");
  assert.deepEqual(call1(yes, "h"), [24]);
  assert.deepEqual(call1(yes, "bg"), ["c:solid"]);
});

// ---- AC-B2-UI-2: source check ----

const GIT_FILES = ["main.js", "git-history-view.js", "git-confirm-view.js", "git-detail-view.js"];
const read = (file) => readFileSync(new URL(`mods/sh-git/${file}`, root), "utf8");
const codeLines = (src) => src.split("\n").filter((l) => !/^\s*\/\//.test(l));

test("AC-B2-UI-2 the Git views import Button from ./ui.js and use it", () => {
  for (const file of ["git-history-view.js", "git-confirm-view.js"]) {
    assert.match(read(file), /import\s*\{[^}]*\bButton\b[^}]*\}\s*from\s*"\.\/ui\.js"/, `${file} imports Button`);
    assert.match(read(file), /\bButton\(/, `${file} calls Button`);
  }
  assert.match(read("main.js"), /\bsectionStack\(/);
  assert.match(read("main.js"), /sectionsKey\(|slate-herdr\.sections\./);
});

test("AC-B2-UI-2 no own pill or button in the Git mod: no round clickable or clickable taller than 28 outside ui.js (lint L16)", () => {
  for (const file of GIT_FILES) {
    for (const line of codeLines(read(file))) {
      const clickable = /\.id\(|\.on_click\(/.test(line);
      assert.ok(!(clickable && /\.rounded_full\(\)/.test(line)), `${file}: a round control of its own: ${line.trim()}`);
      const h = /\.h\((\d+(?:\.\d+)?)\)/.exec(line);
      assert.ok(!(clickable && h && Number(h[1]) > 28), `${file}: a clickable ${h?.[1]} px high: ${line.trim()}`);
    }
    assert.doesNotMatch(read(file), /import\s*\{[^}]*\b(pill|iconButton)\b[^}]*\}\s*from\s*"\.\/ui\.js"/, `${file} no superseded builder`);
  }
  assert.doesNotMatch(read("git-history-view.js"), /^function pill\(/m, "the local pill builder is gone");
  assert.ok(!/id\("git-retry"\)[^\n]*rounded_full/.test(read("main.js")), "Retry is a Button");
});
