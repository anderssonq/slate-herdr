// D2a fix round (R119), the parts that need main.js, with a cx that dies after each call (R26) on a real scratch repo.
// (1) Viewed signs what was shown, (2) a late signature read never takes the check of a newer mark, (6) v moves the selection only
// while the marked row is still selected, (8) s does nothing where Split has no room, (9) j and k scroll the row into view and stop
// at the drawn rows, (10) a body that changed keeps the scroll place when the same line is still there, else goes to the top.
// Written before the code; red until the fix. The harness is a small copy of live-cx-changes-d2.test.js.
import "./support/repo-kit.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { makeRepo } from "./support/repo-kit.js";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";

const DIFF_KEY = "slate-herdr.changes.diff", VIEWED_KEY = "slate-herdr.changes.viewed";
const root = new URL("../", import.meta.url);
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const base = (cmd) => String(cmd).split("/").pop();
const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });
const OPEN = { v: 1, sizes: { lists: 220 }, collapsed: [], hidden: [], max: null, before: null, epoch: 0 };

// What the scroll handles were asked: the plain one of the lists and the virtual one of the diff.
const spies = { list: { to: [] }, diff: { to: [], y: 0 } };
let patched = false;
function patchStubs(k) {
  if (patched) return;
  patched = true;
  const g = globalThis.__herdsidianStubs;
  g.herdr.theme = () => new Proxy({}, { get: (_t, key) => (key === "then" ? undefined : `c:${String(key)}`) });
  g["gpui-kit"].image = (arg) => k.el("image", arg);
  g["gpui-base"].v_virtual_list = (id, count, _size, _key, rows) => k.el("virtual", id).children(rows({ start: 0, end: count }));
  g["gpui-base"].ScrollHandle = { new: () => ({ scroll_to_item: (i) => spies.list.to.push(i), offset: () => ({ x: 0, y: 0 }), release: () => true }) };
  g["gpui-base"].VirtualListScrollHandle = { new: () => ({ scroll_to_item: (i) => spies.diff.to.push(i), offset: () => ({ x: 0, y: spies.diff.y }), release: () => true }) };
}

const layoutOf = (full) => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", hidden: full, children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [
      { id: "side-body", type: "stack", active: "changes", children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});
const STD = { files: { "a.txt": "ctx1\nold1\nctx2\n" }, edit(repo) { repo.put("a.txt", "ctx1\nnew1\nctx2\n"); repo.put("b.txt", "bee\n"); repo.put("c.txt", "sea\n"); } };

function handleGroup() {
  const group = [];
  const make = () => {
    const h = { focused: false, focus() { for (const o of group) o.focused = false; h.focused = true; }, blur() { h.focused = false; }, is_focused: () => h.focused };
    group.push(h);
    return h;
  };
  return { make };
}

// `hook(cmd, args, run)`: undefined runs the command; a promise or a value is the answer. `run()` runs it for real.
async function mount({ setup = STD, width = 340, first = "a.txt", viewed } = {}) {
  errors.length = 0;
  spies.list.to.length = 0; spies.diff.to.length = 0; spies.diff.y = 0;
  const k = await b2kit();
  patchStubs(k);
  const repo = makeRepo({ files: setup.files, commit: true });
  setup.edit?.(repo);
  const m = { k, repo, log: [], hook: null, width };
  const real = (cmd, args, opts = {}) => new Promise((resolve) => {
    execFile(cmd, args, { cwd: opts.cwd, maxBuffer: 1 << 26, encoding: "utf8" }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
    });
  });
  m.real = real;
  m.exec = (cmd, args, opts) => {
    m.log.push([cmd, args]);
    const hooked = m.hook?.(cmd, args, () => real(cmd, args, opts));
    return hooked === undefined ? real(cmd, args, opts) : Promise.resolve(hooked);
  };
  k.state.exec = m.exec;
  k.state.readTextFile = async (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };
  k.state.layout = layoutOf(false);
  k.state.shared = new Proxy({}, { set(target, key, value) { target[key] = structuredClone(value); return true; } });
  k.state.shared["slate-herdr.sections.changes"] = OPEN;
  if (viewed !== undefined) k.state.shared[VIEWED_KEY] = viewed;
  k.world.spaces = [{ id: "s1", active: true, folder: repo.dir }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: repo.dir };
  const { default: Module } = await import(new URL("mods/sh-changes/main.js", root));
  const handles = handleGroup();
  const cx = k.cx();
  cx.focus_handle = () => handles.make();
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  Object.assign(m, { view, cx, handles, tree: null });
  m.draw = () => (m.tree = during(cx, (c) => view.render(c)));
  m.until = async (done, ms = 5000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      if (done(m.draw())) return true;
      if (Date.now() > deadline) return false;
      await sleep(30);
    }
  };
  m.size = (w) => {
    m.width = w;
    for (const fn of k.walk(m.draw()).flatMap((n) => k.callsOf(n, "on_size_change").map((a) => a[0]))) during(cx, (c) => fn({ width: w, height: 900 }, c));
    return m.draw();
  };
  assert.ok(await m.until((t) => !k.texts(t).includes("Loading…") && k.texts(t).includes(first) && m.view.body), "the lists and the diff are drawn");
  m.size(width);
  return m;
}

const byId = (k, tree, id) => k.walk(tree).find((n) => n.nodeId === id) ?? null;
const need = (m, id, tree = m.draw()) => { const n = byId(m.k, tree, id); assert.ok(n, `"${id}" is drawn`); return n; };
const picked = (m) => (m.view.selected ? `${m.view.selected.section}:${m.view.selected.path}` : null);
function pathTo(rootNode, target) {
  const visit = (n, trail) => {
    const next = [...trail, n];
    if (n === target) return next;
    for (const c of n.kids ?? []) if (c && typeof c === "object" && "kids" in c) { const hit = visit(c, next); if (hit) return hit; }
    return null;
  };
  return visit(rootNode, []);
}
function pressAt(m, id) {
  const tree = m.draw(), node = need(m, id, tree);
  const hit = pathTo(tree, node).reverse().find((n) => m.k.handlerOf(n));
  assert.ok(hit, `a press handler on "${id}"`);
  during(m.cx, (c) => m.k.handlerOf(hit)({ click_count: 1 }, c));
  return m.draw();
}
const click = (m, id) => { during(m.cx, (c) => m.k.handlerOf(need(m, id))({ click_count: 1 }, c)); return m.draw(); };
function key(m, keystroke) {
  const holder = m.k.walk(m.draw()).find((n) => m.k.callsOf(n, "on_key_down").length > 0);
  const [fn] = m.k.callsOf(holder, "on_key_down")[0];
  during(m.cx, (c) => fn({ keystroke, key: keystroke }, c));
  return m.draw();
}
const marks = (m) => Object.keys(m.k.state.shared[VIEWED_KEY]?.repos?.[m.view.read.root] ?? {}).sort();
const scrollTexts = (m) => { const s = byId(m.k, m.draw(), "diff-scroll"); return s ? m.k.texts(s) : []; };
const hasCheck = (m, id) => m.k.walk(need(m, id)).some((n) => n.kind === "svg" && /check/i.test(String(n.arg)));
const deferred = () => { let go; const gate = new Promise((resolve) => { go = resolve; }); return { gate, go }; };
const settle = async (m) => { await m.until(() => true); await sleep(150); await m.until(() => true); };
const noErrors = () => assert.deepEqual(errors.map((e) => String(e?.message ?? e)), [], "no error in a started task");

test("AC-D2-VIEW-2 R119.1 Viewed signs what was shown: when the file changed during the read, the new diff shows and nothing is marked", async () => {
  const m = await mount();
  assert.ok(await m.until(() => scrollTexts(m).includes("new1")), "control: the diff on screen has new1");
  m.hook = (cmd) => {
    if (base(cmd) !== "sh") return undefined;
    m.hook = null;
    m.repo.put("a.txt", "ctx1\nchanged during the read\nctx2\n");
    return undefined;
  };
  click(m, "diff-viewed");
  assert.ok(await m.until(() => scrollTexts(m).includes("changed during the read")), "the new patch shows");
  await settle(m);
  assert.deepEqual(marks(m), [], "nothing was marked");
  assert.equal(hasCheck(m, "change-not-staged:a.txt"), false);
  click(m, "diff-viewed");
  assert.ok(await m.until(() => marks(m).length === 1), "pressed again on what is shown it marks");
  noErrors();
});

test("AC-D2-VIEW-2 R119.2 a signature read that ends late never takes the check of a newer mark", async () => {
  const m = await mount();
  // a.txt is viewed, so every refresh reads its signature.
  click(m, "diff-viewed");
  assert.ok(await m.until(() => marks(m).length === 1));
  const hold = deferred();
  let held = false;
  m.hook = (cmd, args, run) => {
    if (base(cmd) !== "sh" || held) return undefined;
    held = true;
    return hold.gate.then(run);
  };
  const refreshing = m.view.refresh(m.cx);
  assert.ok(await m.until(() => held), "the refresh waits in its signature read");
  pressAt(m, "change-not-staged:b.txt");
  assert.ok(await m.until(() => picked(m) === "not-staged:b.txt" && m.view.body), "its diff is on screen");
  click(m, "diff-viewed");
  assert.ok(await m.until(() => hasCheck(m, "change-not-staged:b.txt")), "b.txt is viewed now");
  hold.go();
  await refreshing;
  await settle(m);
  assert.ok(hasCheck(m, "change-not-staged:b.txt"), "the late read did not take its check");
  assert.ok(hasCheck(m, "change-not-staged:a.txt"));
  assert.deepEqual(marks(m), ["not-staged:a.txt", "not-staged:b.txt"]);
  noErrors();
});

test("AC-D2-VIEW-3 R119.6 v moves the selection only while the marked row is still selected", async () => {
  const m = await mount();
  pressAt(m, "change-not-staged:a.txt");
  assert.ok(await m.until(() => m.view.body), "its diff is on screen");
  const hold = deferred();
  let held = false;
  m.hook = (cmd, args, run) => {
    if (base(cmd) !== "sh" || held) return undefined;
    held = true;
    return hold.gate.then(run);
  };
  key(m, "v");
  assert.ok(await m.until(() => held));
  pressAt(m, "change-not-staged:c.txt");
  assert.ok(await m.until(() => picked(m) === "not-staged:c.txt"));
  hold.go();
  assert.ok(await m.until(() => marks(m).length === 1), "a.txt is marked");
  await settle(m);
  assert.equal(picked(m), "not-staged:c.txt", "the person's own pick stays");
  noErrors();
});

test("AC-D2-DIFF-1 R119.8 s does nothing where Split has no room, and the toggle says why; with room it works", async () => {
  const m = await mount({ width: 400 });
  pressAt(m, "change-not-staged:a.txt");
  key(m, "s");
  await settle(m);
  assert.equal(m.k.state.shared[DIFF_KEY], undefined, "nothing was stored at 400 px");
  const tips = m.k.callsOf(need(m, "diff-mode"), "tooltip").map((a) => String(a[0])).join("|");
  assert.match(tips, /Split needs a wider panel/);
  click(m, "diff-mode");
  assert.equal(m.k.state.shared[DIFF_KEY], undefined, "the toggle does nothing either");
  m.size(800);
  key(m, "s");
  assert.equal(m.k.state.shared[DIFF_KEY]?.mode, "unified", "control: with room s changes it");
  noErrors();
});

test("AC-D2-KEYS-1 R119.9 j and k scroll the row into view in the lists", async () => {
  const m = await mount();
  assert.ok(m.k.callsOf(need(m, "changes-lists"), "track_scroll").length > 0, "the lists have a scroll handle");
  pressAt(m, "change-not-staged:a.txt");
  spies.list.to.length = 0;
  key(m, "j");
  assert.ok(await m.until(() => picked(m) === "not-staged:b.txt"));
  assert.equal(spies.list.to.at(-1), 3, "child 0 and 1 are the two titles, a.txt is 2, b.txt is 3");
  key(m, "k");
  assert.ok(await m.until(() => picked(m) === "not-staged:a.txt"));
  assert.equal(spies.list.to.at(-1), 2);
  noErrors();
});

test("AC-D2-KEYS-1 R119.9 j stops at the last drawn row: it never selects a row the list does not draw", async () => {
  const many = { files: { "a.txt": "x\n" }, edit(repo) { for (let i = 0; i < 520; i++) repo.put(`many/f${String(i).padStart(4, "0")}.txt`, `${i}\n`); } };
  const m = await mount({ setup: many, first: "many/f0000.txt" });
  const last = m.view.read.notStaged[499];
  during(m.cx, (c) => m.view.select(last, c));
  pressAt(m, `change-not-staged:${last.path}`);
  key(m, "j");
  await settle(m);
  assert.equal(picked(m), `not-staged:${last.path}`, "the 500th row is the end of what is drawn");
  noErrors();
});

// A file of 100 lines with one changed line: the diff has a hunk of 9 unified rows at width 340.
const HUNDRED = (changed) => Array.from({ length: 100 }, (_, i) => (changed.includes(i + 1) ? `zzzzzzzz ${i + 1}` : `line ${i + 1}`)).join("\n") + "\n";
const LONG = { files: { "a.txt": HUNDRED([]) }, edit(repo) { repo.put("a.txt", HUNDRED([50])); } };

test("AC-D2-DIFF-6 R119.10 a body that changed under the same file keeps the scroll place when the same line is still there", async () => {
  const m = await mount({ setup: LONG });
  assert.ok(await m.until(() => scrollTexts(m).includes("zzzzzzzz 50")));
  // D2c (R158, OK by Andersson 2026-12-14): a "Show 46 unchanged lines" row sits above the hunk title, so every row is one lower.
  spies.diff.y = 20 * 5; // the top of the list is row 5: the removed "line 50"
  spies.diff.to.length = 0;
  m.repo.put("a.txt", HUNDRED([49, 50]));
  await m.view.refresh(m.cx);
  assert.ok(await m.until(() => scrollTexts(m).includes("zzzzzzzz 49")));
  assert.deepEqual(spies.diff.to, [6], "row 5 is now row 6: one more removed line above it");
  noErrors();
});

test("AC-D2-DIFF-6 R119.10 when the line at the top is gone the list goes to the top; an unchanged body does not move it", async () => {
  const m = await mount({ setup: LONG });
  assert.ok(await m.until(() => scrollTexts(m).includes("zzzzzzzz 50")));
  spies.diff.y = 20 * 4;
  spies.diff.to.length = 0;
  const before = m.view.body;
  await m.view.refresh(m.cx);
  await m.view.refresh(m.cx);
  assert.deepEqual(spies.diff.to, [], "the same diff read again: no scroll");
  assert.equal(m.view.body, before, "and the same body is kept (its rows too)");
  m.repo.put("a.txt", HUNDRED([10]));
  await m.view.refresh(m.cx);
  assert.ok(await m.until(() => scrollTexts(m).includes("zzzzzzzz 10")));
  assert.deepEqual(spies.diff.to, [0], "the line is gone: the top");
  noErrors();
});

// ================= second review (R122) =================

test("AC-D2-VIEW-1 R122 v while the diff still loads marks nothing: it was not seen", async () => {
  const m = await mount();
  const hold = deferred();
  m.hook = (cmd, args, run) => (args.includes("b.txt") && args.includes("diff") ? hold.gate.then(run) : undefined);
  pressAt(m, "change-not-staged:b.txt");
  assert.equal(m.view.body, null, "control: b.txt is loading");
  key(m, "v");
  await settle(m);
  assert.deepEqual(marks(m), []);
  hold.go();
  m.hook = null;
  assert.ok(await m.until(() => m.view.body?.key === "not-staged:b.txt"));
  key(m, "v");
  assert.ok(await m.until(() => marks(m).length === 1), "control: once it shows v marks it");
  noErrors();
});

test("AC-D2-VIEW-3 R122 a pick of another file while v reads does not lose the mark of the file that was seen", async () => {
  const m = await mount();
  pressAt(m, "change-not-staged:a.txt");
  assert.ok(await m.until(() => m.view.body?.key === "not-staged:a.txt"));
  const hold = deferred();
  let held = false;
  // The patch that v reads again is held; the click comes meanwhile.
  m.hook = (cmd, args, run) => {
    if (held || !(args.includes("diff") && args.includes("a.txt"))) return undefined;
    held = true;
    return hold.gate.then(run);
  };
  key(m, "v");
  assert.ok(await m.until(() => held));
  pressAt(m, "change-not-staged:c.txt");
  hold.go();
  assert.ok(await m.until(() => marks(m).includes("not-staged:a.txt")), "a.txt was seen and is marked");
  assert.equal(picked(m), "not-staged:c.txt");
  noErrors();
});

test("AC-D2-VIEW-3 R122 v scrolls the list to the file it goes to", async () => {
  const m = await mount();
  pressAt(m, "change-not-staged:a.txt");
  assert.ok(await m.until(() => m.view.body?.key === "not-staged:a.txt"));
  spies.list.to.length = 0;
  key(m, "v");
  assert.ok(await m.until(() => picked(m) === "not-staged:b.txt"));
  assert.equal(spies.list.to.at(-1), 3);
  noErrors();
});

test("AC-D2-DIFF-6 R122 when the selected file goes away the next one starts at the top", async () => {
  const m = await mount();
  pressAt(m, "change-not-staged:a.txt");
  assert.ok(await m.until(() => m.view.body?.key === "not-staged:a.txt"));
  spies.diff.to.length = 0;
  m.repo.git("checkout", "--", "a.txt");
  await m.view.refresh(m.cx);
  assert.notEqual(picked(m), "not-staged:a.txt", "control: a.txt has no change now");
  assert.ok(spies.diff.to.includes(0), "the diff list went to the top");
  noErrors();
});

test("AC-D2-DIFF-1 R122 in a narrow panel Split is not lit while a file loads", async () => {
  const m = await mount({ width: 400 });
  const ink = () => m.k.callsOf(need(m, "diff-mode"), "text_color").at(-1)?.[0];
  const off = ink();
  const hold = deferred();
  m.hook = (cmd, args, run) => (args.includes("b.txt") && args.includes("diff") ? hold.gate.then(run) : undefined);
  pressAt(m, "change-not-staged:b.txt");
  assert.equal(m.view.body, null, "control: loading");
  assert.equal(ink(), off);
  hold.go();
  await settle(m);
  noErrors();
});

test("AC-D2-VIEW-1 R122 with the Diff section collapsed v opens it and marks nothing; pressed again it marks", async () => {
  const m = await mount();
  m.k.state.shared["slate-herdr.sections.changes"] = { ...OPEN, collapsed: ["diff"] };
  m.draw();
  assert.equal(byId(m.k, m.draw(), "diff-header"), null, "control: the diff is not drawn");
  m.view.focus.focus();
  key(m, "v");
  await settle(m);
  assert.deepEqual(marks(m), []);
  assert.ok(byId(m.k, m.draw(), "diff-header"), "the diff shows");
  key(m, "v");
  assert.ok(await m.until(() => marks(m).length === 1));
  noErrors();
});
