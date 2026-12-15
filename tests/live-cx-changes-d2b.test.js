// D2b, the Changes view, driven through mods/sh-changes/main.js on real scratch repos with a cx that dies after each call (R26):
// AC-D2-HUNK-1 (pick a hunk, the Stage hunk Button), AC-D2-MSG-1 (the message draft) and AC-D2-MSG-2 (Commit N files, the key cmd-enter).
// Written from the spec before the code. The harness is a small copy of live-cx-changes-d2-review.test.js.
//
// ELEMENT IDS AND HOOKS (the contract; the old ids stay). New, defined here and nowhere else:
//   diff-hunk-pill   the "Stage hunk" / "Unstage hunk" Button in the diff header; drawn while a hunk is picked; disabled (its tooltip holds
//                    hunkReason) when the hunk cannot be staged; pressing it runs gate.pressHunk then runHunk
//   the click on a hunk title goes through `on_item_click((key, cx))` of the virtual list `diff-lines`; the stub below records the key
//   function of the list, so a test asks it for the key of a row and calls the handler with it.
// ASSUMPTIONS (tell me if the code reads the spec differently):
//   - a picked hunk's title says "Hunk 2 of 3" (anywhere in the row text) and the row, or an element inside it, has the fill `selected`;
//     a title that is not picked says "Line N" as before and has no `selected` fill.
//   - `]` and `[` (keystroke) move the pick to the next and the previous hunk while a hunk is picked; Esc is the keystroke "escape".
//   - the draft is saved with setShared("slate-herdr.changes.draft") by a wait of 600 ms (cx.sleep) after the last "change" of the field;
//     a change of repo saves at once; the field of another repo shows that repo's draft or nothing.
//   - cmd-enter in the field: the host sends keystroke "cmd-enter" to the on_key_down handlers above the field AND fires "submit" on the
//     InputState (pitfall 2026-12-12); the harness plays both, in that order.
//   - the Commit Button label is one string, "Commit", "Commit 1 file", "Commit 3 files" (the texts of the Button joined).
import "./support/repo-kit.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { makeRepo } from "./support/repo-kit.js";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";
import { hunkReason } from "../mods/sh-changes/changes-hunk.js";
import { DRAFT_KEY, draftOf } from "../mods/sh-changes/changes-draft.js";

const root = new URL("../", import.meta.url);
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const base = (cmd) => String(cmd).split("/").pop();
const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });
const OPEN = { v: 1, sizes: { lists: 220 }, collapsed: [], hidden: [], max: null, before: null, epoch: 0 };

const doc = (n, over = {}) => Array.from({ length: n }, (_v, i) => (i + 1 in over ? over[i + 1] : `line ${String(i + 1).padStart(2, "0")}`)).join("\n") + "\n";
const THREE = { 3: "changed 03", 20: "changed 20", 37: "changed 37" };

// ---- the harness ----

let patched = false;
function patchStubs(k) {
  if (patched) return;
  patched = true;
  const g = globalThis.__herdsidianStubs;
  g.herdr.theme = () => new Proxy({}, { get: (_t, key) => (key === "then" ? undefined : `c:${String(key)}`) });
  g["gpui-kit"].image = (arg) => k.el("image", arg);
  g["gpui-base"].v_virtual_list = (id, count, _size, keyOf, rows) => {
    const node = k.el("virtual", id);
    node.keyOf = keyOf;
    return node.children(rows({ start: 0, end: count }));
  };
  g["gpui-base"].ScrollHandle = { new: () => ({ scroll_to_item() {}, offset: () => ({ x: 0, y: 0 }), release: () => true }) };
  g["gpui-base"].VirtualListScrollHandle = { new: () => ({ scroll_to_item() {}, offset: () => ({ x: 0, y: 0 }), release: () => true }) };
}

const layoutOf = () => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", hidden: false, children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [
      { id: "side-body", type: "stack", active: "changes", children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});

function handleGroup() {
  const group = [];
  const make = () => {
    const h = { focused: false, focus() { for (const o of group) o.focused = false; h.focused = true; }, blur() { h.focused = false; }, is_focused: () => h.focused };
    group.push(h);
    return h;
  };
  return { make };
}

const run = (cmd, args, opts = {}) => new Promise((resolve) => {
  execFile(cmd, args, { cwd: opts.cwd, maxBuffer: 1 << 26, encoding: "utf8" }, (err, stdout, stderr) => {
    resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
  });
});

const STD = {
  files: { "a.txt": doc(40), "s.txt": doc(40), "b.txt": "bee\n" },
  edit(repo) {
    repo.put("a.txt", doc(40, THREE));
    repo.put("s.txt", doc(40, { 3: "changed 03", 30: "changed 30" }));
    repo.git("add", "--", "s.txt");
    repo.put("new.txt", doc(6));
  },
};

// A world with one repo in the focused space and a module drawn on it. `viewState`: shared records seeded before the first draw.
async function mount({ setup = STD, seed = {}, first = "a.txt" } = {}) {
  errors.length = 0;
  const k = await b2kit();
  patchStubs(k);
  const repo = makeRepo({ files: setup.files, commit: true });
  setup.edit?.(repo);
  const m = { k, repo, log: [], hook: null, first, width: 340 };
  m.exec = (cmd, args, opts) => {
    m.log.push([cmd, args]);
    const hooked = m.hook?.(cmd, args);
    return hooked === undefined ? run(cmd, args, opts) : Promise.resolve(hooked);
  };
  k.state.exec = m.exec;
  k.state.readTextFile = async (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };
  k.state.layout = layoutOf();
  k.state.shared = new Proxy({}, { set(target, key, value) { target[key] = structuredClone(value); return true; } });
  k.state.shared["slate-herdr.sections.changes"] = OPEN;
  for (const [key, value] of Object.entries(seed)) k.state.shared[key] = value;
  k.world.spaces = [{ id: "s1", active: true, folder: repo.dir }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: repo.dir };
  Object.assign(m, await openView(m));
  assert.ok(await m.until((t) => !k.texts(t).includes("Loading…") && k.texts(t).includes(first)), "the lists are drawn");
  m.size(340);
  return m;
}

// A view of the module on the world of `m`; a second one is a restart of Herdr on the same shared records.
async function openView(m) {
  const { k } = m;
  const { default: Module } = await import(new URL("mods/sh-changes/main.js", root));
  const handles = handleGroup();
  const cx = k.cx();
  cx.focus_handle = () => handles.make();
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  const state = { view, cx, tree: null };
  const draw = () => (state.tree = during(cx, (c) => view.render(c)));
  draw();
  const until = async (done, ms = 8000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      if (done(draw())) return true;
      if (Date.now() > deadline) return false;
      await sleep(30);
    }
  };
  const size = (width, height = 900) => {
    m.width = width;
    for (const fn of k.walk(draw()).flatMap((n) => k.callsOf(n, "on_size_change").map((a) => a[0]))) during(cx, (c) => fn({ width, height }, c));
    return draw();
  };
  return { view, cx, draw, until, size };
}

const byId = (m, id, tree = m.draw()) => m.k.walk(tree).find((n) => n.nodeId === id) ?? null;
const need = (m, id, tree = m.draw()) => { const n = byId(m, id, tree); assert.ok(n, `"${id}" is drawn`); return n; };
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
  assert.ok(holder, "an element with on_key_down is drawn");
  const [fn] = m.k.callsOf(holder, "on_key_down")[0];
  during(m.cx, (c) => fn({ keystroke, key: keystroke }, c));
  return m.draw();
}
const textOf = (m, node) => m.k.texts(node).join("");
const picked = (m) => (m.view.selected ? `${m.view.selected.section}:${m.view.selected.path}` : null);
const noErrors = () => assert.deepEqual(errors.map((e) => String(e?.message ?? e)), [], "no error in a started task");
const settle = async (m) => { await m.until(() => true); await sleep(150); await m.until(() => true); };

// Select a file and wait for its diff.
async function openFile(m, id, path, section) {
  pressAt(m, id);
  assert.ok(await m.until(() => m.view.body?.key === `${section}:${path}` && byId(m, "diff-lines")), `the diff of ${path} is drawn`);
}

// ---- the diff: hunk titles, the pick ----

const titles = (m) => need(m, "diff-lines").kids.map((kid, i) => ({ i, kid, text: textOf(m, kid) })).filter((x) => /^(Line \d+|Hunk \d+ of \d+)/.test(x.text));
const filled = (m, kid) => m.k.walk(kid).some((n) => m.k.has(n, "bg", "c:selected"));
const hunkNo = (m) => { const hit = titles(m).find((x) => /^Hunk \d+ of \d+/.test(x.text)); return hit ? hit.text.match(/^Hunk (\d+) of (\d+)/).slice(1).map(Number) : null; };
function clickTitle(m, n) {
  const list = need(m, "diff-lines"), at = titles(m)[n];
  assert.ok(at, `a title for hunk ${n + 1}`);
  const handlers = m.k.callsOf(list, "on_item_click");
  assert.ok(handlers.length > 0, "the list has an on_item_click handler");
  const [fn] = handlers[0];
  during(m.cx, (c) => fn(list.keyOf(at.i), c));
  return m.draw();
}
const applies = (m) => m.log.filter(([cmd, args]) => base(cmd) === "sh" && args[2] === "changes-apply");
const indexText = (repo, path) => { try { return repo.git("--no-optional-locks", "show", `:${path}`); } catch { return null; } };

test("AC-D2-HUNK-1 a click on a hunk title picks it: 'Hunk 2 of 3', the selected fill, the Stage hunk Button; the others stay as they were; nothing is written", async () => {
  const m = await mount();
  await openFile(m, "change-not-staged:a.txt", "a.txt", "not-staged");
  assert.equal(titles(m).length, 3, "control: three hunk titles");
  assert.equal(byId(m, "diff-hunk-pill"), null, "control: no pick, no Button");
  assert.equal(hunkNo(m), null);
  assert.ok(titles(m).every((t) => !filled(m, t.kid)), "control: no title has the fill");
  const before = m.repo.index();
  clickTitle(m, 1);
  assert.deepEqual(hunkNo(m), [2, 3]);
  const t = titles(m);
  assert.equal(filled(m, t[1].kid), true, "the picked title has the selected fill");
  assert.equal(filled(m, t[0].kid) || filled(m, t[2].kid), false, "the others do not");
  assert.match(t[0].text, /^Line 1\b/, "a change at line 3 has 2 lines of context above it");
  assert.match(t[2].text, /^Line 34\b/);
  const pill = need(m, "diff-hunk-pill");
  assert.equal(textOf(m, pill), "Stage hunk");
  assert.equal(applies(m).length, 0, "a click runs no apply");
  assert.deepEqual(m.repo.index(), before, "and writes nothing");
  assert.equal(m.log.filter(([cmd, args]) => base(cmd) === "git" && ["add", "apply", "restore", "update-index"].some((w) => args.includes(w))).length, 0);
  clickTitle(m, 2);
  assert.deepEqual(hunkNo(m), [3, 3], "another click moves the pick");
  noErrors();
});

test("AC-D2-HUNK-1 ] and [ with the focus on the diff move the pick; Esc takes it off", async () => {
  const m = await mount();
  await openFile(m, "change-not-staged:a.txt", "a.txt", "not-staged");
  clickTitle(m, 1);
  m.view.focusDiff.focus();
  key(m, "]");
  assert.deepEqual(hunkNo(m), [3, 3]);
  key(m, "[");
  assert.deepEqual(hunkNo(m), [2, 3]);
  key(m, "[");
  assert.deepEqual(hunkNo(m), [1, 3]);
  assert.ok(byId(m, "diff-hunk-pill"));
  key(m, "escape");
  assert.equal(hunkNo(m), null, "Esc takes the pick off");
  assert.equal(byId(m, "diff-hunk-pill"), null);
  assert.ok(titles(m).every((t) => !filled(m, t.kid)));
  assert.equal(titles(m).length, 3, "the titles say Line N again");
  assert.equal(applies(m).length, 0);
  noErrors();
});

test("AC-D2-HUNK-1 another file, or a diff that changed, takes the pick off; a poll that reads the same diff keeps it", async () => {
  const m = await mount();
  await openFile(m, "change-not-staged:a.txt", "a.txt", "not-staged");
  clickTitle(m, 1);
  await m.view.refresh(m.cx);
  await settle(m);
  assert.deepEqual(hunkNo(m), [2, 3], "control: the same diff read again keeps the pick");
  m.repo.put("a.txt", doc(40, { ...THREE, 20: "changed again" }));
  await m.view.refresh(m.cx);
  assert.ok(await m.until(() => textOf(m, need(m, "diff-lines")).includes("changed again")), "the new diff shows");
  assert.equal(hunkNo(m), null, "a changed diff took the pick off");
  assert.equal(byId(m, "diff-hunk-pill"), null);
  clickTitle(m, 0);
  assert.deepEqual(hunkNo(m), [1, 3]);
  pressAt(m, "change-not-staged:new.txt");
  assert.ok(await m.until(() => m.view.body?.key === "not-staged:new.txt"));
  assert.equal(hunkNo(m), null, "another file took the pick off");
  await openFile(m, "change-not-staged:a.txt", "a.txt", "not-staged");
  assert.equal(hunkNo(m), null, "and coming back does not bring it");
  noErrors();
});

test("AC-D2-HUNK-1 a staged file says Unstage hunk", async () => {
  const m = await mount();
  await openFile(m, "change-staged:s.txt", "s.txt", "staged");
  clickTitle(m, 0);
  assert.deepEqual(hunkNo(m), [1, 2]);
  assert.equal(textOf(m, need(m, "diff-hunk-pill")), "Unstage hunk");
  noErrors();
});

test("AC-D2-HUNK-4 a hunk that cannot be staged has a disabled Button with the reason in its tooltip, and pressing it does nothing", async () => {
  const m = await mount();
  await openFile(m, "change-not-staged:new.txt", "new.txt", "not-staged");
  clickTitle(m, 0);
  const pill = need(m, "diff-hunk-pill");
  const reason = hunkReason(m.view.selected, m.view.body, 0);
  assert.equal(typeof reason, "string", "control: the model has a reason for an untracked file");
  const tips = m.k.callsOf(pill, "tooltip").map((a) => String(a[0])).join("|");
  assert.ok(tips.includes(reason), `the tooltip says why: ${tips}`);
  const before = m.repo.index();
  click(m, "diff-hunk-pill");
  await settle(m);
  assert.equal(applies(m).length, 0);
  assert.deepEqual(m.repo.index(), before);
  noErrors();
});

test("AC-D2-HUNK-2 the Stage hunk Button writes one hunk of the file through the gate: the other hunks stay, the lists show it in both", async () => {
  const m = await mount();
  await openFile(m, "change-not-staged:a.txt", "a.txt", "not-staged");
  const work = readFileSync(`${m.repo.dir}/a.txt`, "utf8");
  clickTitle(m, 1);
  click(m, "diff-hunk-pill");
  assert.ok(await m.until(() => indexText(m.repo, "a.txt") === doc(40, { 20: "changed 20" })), "the index holds the base and the second hunk only");
  assert.equal(applies(m).length, 1, "one apply");
  assert.equal(readFileSync(`${m.repo.dir}/a.txt`, "utf8"), work, "the work tree file is the same");
  assert.ok(await m.until((t) => byId(m, "change-staged:a.txt", t) && byId(m, "change-not-staged:a.txt", t)), "a.txt is in both lists");
  assert.ok(await m.until(() => m.view.body?.key === "not-staged:a.txt" && titles(m).length === 2), "the diff shows the two hunks left");
  assert.equal(hunkNo(m), null, "the diff changed, so the pick went");
  noErrors();
});

test("AC-D2-HUNK-2 the Unstage hunk Button takes one hunk out of the index and leaves the work tree", async () => {
  const m = await mount();
  await openFile(m, "change-staged:s.txt", "s.txt", "staged");
  const work = readFileSync(`${m.repo.dir}/s.txt`, "utf8");
  clickTitle(m, 1);
  click(m, "diff-hunk-pill");
  assert.ok(await m.until(() => indexText(m.repo, "s.txt") === doc(40, { 3: "changed 03" })), "only the first hunk is still staged");
  assert.equal(readFileSync(`${m.repo.dir}/s.txt`, "utf8"), work);
  noErrors();
});

// ---- AC-D2-MSG-1: the draft of the message ----

const setText = (m, text, view = m) => {
  view.view.input.set_value(text);
  during(view.cx, (c) => view.view.input.fire("change", {}, c));
};
const draftIn = (m, repoRoot) => draftOf(m.k.state.shared[DRAFT_KEY], repoRoot) || "";

test("AC-D2-MSG-1 text in the field is kept 600 ms after the last key, per repo, and a restart brings it back", async () => {
  const m = await mount();
  const rootOf = m.view.read.root;
  assert.equal(m.view.input.value(), "", "control: an empty field at the start");
  const typed = Date.now();
  setText(m, "fix the thing\nwith two lines");
  assert.equal(draftIn(m, rootOf), "", "not saved at the key");
  assert.ok(await m.until(() => draftIn(m, rootOf) === "fix the thing\nwith two lines", 8000), "saved");
  assert.ok(Date.now() - typed >= 500, `after the wait of 600 ms, not before (${Date.now() - typed} ms)`);
  assert.deepEqual(m.k.state.shared[DRAFT_KEY], { v: 1, repos: { [rootOf]: "fix the thing\nwith two lines" } });
  const again = await openView(m);
  assert.ok(await again.until((t) => !m.k.texts(t).includes("Loading…") && m.k.texts(t).includes("a.txt")));
  assert.ok(await again.until(() => again.view.input.value() === "fix the thing\nwith two lines"), `the restarted field shows it: ${JSON.stringify(again.view.input.value())}`);
  noErrors();
});

test("AC-D2-MSG-1 a key that comes within the wait starts it again: one save, with the last text", async () => {
  const m = await mount();
  const rootOf = m.view.read.root;
  const writes = [];
  const shared = m.k.state.shared;
  m.k.state.shared = new Proxy(shared, { set(target, name, value) { if (name === DRAFT_KEY) writes.push(structuredClone(value)); target[name] = structuredClone(value); return true; } });
  setText(m, "first");
  await sleep(100);
  setText(m, "second");
  await sleep(100);
  setText(m, "third");
  assert.ok(await m.until(() => draftIn(m, rootOf) === "third"));
  await settle(m);
  assert.deepEqual(writes.map((w) => w.repos[rootOf]), ["third"], "only the last text was saved");
  noErrors();
});

test("AC-D2-MSG-1 a change of repo saves the draft at once and the field never shows the draft of the other repo", async () => {
  const m = await mount();
  const rootA = m.view.read.root;
  const other = makeRepo({ files: { "x.txt": "x\n" }, commit: true });
  other.put("x.txt", "x changed\n");
  const typed = Date.now();
  setText(m, "draft for repo A");
  m.k.world.spaces = [{ id: "s2", active: true, folder: other.dir }];
  m.k.focus.current = { space: "s2", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: other.dir };
  assert.ok(await m.until((t) => m.view.read?.root === other.dir && m.k.texts(t).includes("x.txt")), "the other repo is shown");
  await new Promise((resolve) => { setImmediate(resolve); });
  const rootB = m.view.read.root;
  assert.equal(draftIn(m, rootA), "draft for repo A", `saved when the repo changed (${Date.now() - typed} ms after the key)`);
  assert.equal(m.view.input.value(), "", "the other repo has no draft: the field is empty");
  await m.until(() => Date.now() - typed > 1200);
  assert.equal(draftIn(m, rootB), "", "the draft of A was not saved for B");
  assert.equal(draftIn(m, rootA), "draft for repo A", "and A keeps its own");
  setText(m, "draft for repo B");
  assert.ok(await m.until(() => draftIn(m, rootB) === "draft for repo B"));
  m.k.world.spaces = [{ id: "s1", active: true, folder: m.repo.dir }];
  m.k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: m.repo.dir };
  assert.ok(await m.until((t) => m.view.read?.root === rootA && m.k.texts(t).includes("a.txt")), "back to A");
  assert.ok(await m.until(() => m.view.input.value() === "draft for repo A"), `A's draft is back: ${JSON.stringify(m.view.input.value())}`);
  assert.equal(draftIn(m, rootB), "draft for repo B", "B keeps its own");
  noErrors();
});

test("AC-D2-MSG-1 a stored draft of the repo shown is in the field after a restart, and the one of another repo is not", async () => {
  const m = await mount();
  const rootOf = m.view.read.root;
  m.k.state.shared[DRAFT_KEY] = { v: 1, repos: { "/some/other/repo": "not here" } };
  let again = await openView(m);
  assert.ok(await again.until((t) => !m.k.texts(t).includes("Loading…") && m.k.texts(t).includes("a.txt")));
  await settle({ ...again, k: m.k });
  assert.equal(again.view.input.value(), "", "this repo has no draft: the field is empty, not the other one's");
  m.k.state.shared[DRAFT_KEY] = { v: 1, repos: { "/some/other/repo": "not here", [rootOf]: "kept here" } };
  again = await openView(m);
  assert.ok(await again.until(() => again.view.input.value() === "kept here"), `the field shows the draft of this repo: ${JSON.stringify(again.view.input.value())}`);
  assert.equal(draftOf(m.k.state.shared[DRAFT_KEY], "/some/other/repo"), "not here", "control: the other draft is still stored");
  noErrors();
});

test("AC-D2-MSG-1 a commit that worked clears the draft and the field; one that failed keeps both", async () => {
  const m = await mount();
  const rootOf = m.view.read.root;
  m.repo.git("add", "--", "a.txt");
  await m.view.refresh(m.cx);
  const commits = () => Number(m.repo.git("rev-list", "--count", "HEAD").trim());
  const start = commits();
  // The failed one first: the pre-commit hook refuses.
  m.repo.hook("pre-commit", "echo no >&2; exit 1");
  setText(m, "this one fails");
  assert.ok(await m.until(() => draftIn(m, rootOf) === "this one fails"));
  click(m, "commit-button");
  assert.ok(byId(m, "changes-confirm"), "the card asks");
  click(m, "changes-confirm-yes");
  assert.ok(await m.until((t) => byId(m, "changes-result", t)), "the failure shows");
  assert.equal(commits(), start, "nothing was committed");
  assert.equal(m.view.input.value(), "this one fails", "the field keeps the text");
  assert.equal(draftIn(m, rootOf), "this one fails", "and the draft stays");
  // Now one that works.
  m.repo.rm(".git/hooks/pre-commit");
  click(m, "changes-result-dismiss");
  assert.ok(await m.until(() => !byId(m, "changes-result")));
  click(m, "commit-button");
  click(m, "changes-confirm-yes");
  assert.ok(await m.until(() => commits() === start + 1), "the commit was made");
  assert.ok(await m.until(() => m.view.input.value() === "" && draftIn(m, rootOf) === ""), `cleared: field ${JSON.stringify(m.view.input.value())}, draft ${JSON.stringify(draftIn(m, rootOf))}`);
  assert.equal(m.k.state.shared[DRAFT_KEY]?.repos?.[rootOf], undefined, "the repo has no entry any more");
  noErrors();
});

// ---- AC-D2-MSG-2: the Button label and cmd-enter ----

const label = (m) => textOf(m, need(m, "commit-button"));

// The host sends the key to the elements above the focused field, innermost first, then fires submit on the field.
function cmdEnter(m) {
  const tree = m.draw();
  const input = m.k.walk(tree).find((n) => n.kind === "input");
  assert.ok(input, "the message field is drawn");
  const trail = pathTo(tree, input).reverse();
  const before = m.cx.stopped;
  during(m.cx, (c) => {
    for (const n of trail) {
      for (const [fn] of m.k.callsOf(n, "on_key_down")) fn({ keystroke: "cmd-enter", key: "enter" }, c);
      if (m.cx.stopped > before) break;
    }
    m.view.input.fire("submit", {}, c);
  });
  return m.draw();
}

test("AC-D2-MSG-2 the Commit Button says how many files it commits", async () => {
  const m = await mount({ setup: { files: { "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n" }, edit: (repo) => { for (const f of ["a.txt", "b.txt", "c.txt"]) repo.put(f, `${f} changed\n`); } } });
  assert.equal(label(m), "Commit", "nothing staged");
  m.repo.git("add", "--", "a.txt");
  await m.view.refresh(m.cx);
  assert.equal(label(m), "Commit 1 file");
  m.repo.git("add", "--", "b.txt", "c.txt");
  await m.view.refresh(m.cx);
  assert.equal(label(m), "Commit 3 files");
  m.repo.git("reset", "-q", "--", "b.txt");
  await m.view.refresh(m.cx);
  assert.equal(label(m), "Commit 2 files");
  noErrors();
});

test("AC-D2-MSG-2 cmd-enter in the field does what the Button does: it opens the same confirm card and never commits by itself", async () => {
  const m = await mount();
  m.repo.git("add", "--", "a.txt");
  await m.view.refresh(m.cx);
  const commits = () => Number(m.repo.git("rev-list", "--count", "HEAD").trim());
  const start = commits();
  setText(m, "a message");
  cmdEnter(m);
  const card = need(m, "changes-confirm");
  const viaKey = textOf(m, card);
  assert.match(viaKey, /a message/);
  await settle(m);
  assert.equal(commits(), start, "the key never commits");
  assert.equal(m.view.gate.card?.action, "commit");
  click(m, "changes-confirm-no");
  assert.equal(byId(m, "changes-confirm"), null, "control: Cancel closes it");
  click(m, "commit-button");
  assert.equal(textOf(m, need(m, "changes-confirm")), viaKey, "the Button opens the same card");
  assert.equal(commits(), start);
  click(m, "changes-confirm-yes");
  assert.ok(await m.until(() => commits() === start + 1), "control: the yes of the card commits");
  noErrors();
});

test("AC-D2-MSG-2 cmd-enter with no message, or with nothing staged, does nothing (the Button is disabled then)", async () => {
  const m = await mount();
  m.repo.git("add", "--", "a.txt");
  await m.view.refresh(m.cx);
  cmdEnter(m);
  assert.equal(byId(m, "changes-confirm"), null, "no message: no card");
  m.repo.git("reset", "-q");
  await m.view.refresh(m.cx);
  setText(m, "a message");
  cmdEnter(m);
  assert.equal(byId(m, "changes-confirm"), null, "nothing staged: no card");
  assert.equal(m.view.gate.card, null);
  m.repo.git("add", "--", "a.txt");
  await m.view.refresh(m.cx);
  cmdEnter(m);
  assert.ok(byId(m, "changes-confirm"), "control: with both, the card opens");
  noErrors();
});

// ---- the code review of D2b (R128) ----

test("AC-D2-MSG-2 R128 submit with `secondary` (cmd-enter as the host fires it) opens one card and commits nothing; a plain Enter opens none", async () => {
  const m = await mount();
  m.repo.git("add", "--", "a.txt");
  await m.view.refresh(m.cx);
  const commits = () => Number(m.repo.git("rev-list", "--count", "HEAD").trim());
  const start = commits();
  setText(m, "a message");
  during(m.cx, (c) => m.view.input.fire("submit", { secondary: false }, c));
  m.draw();
  assert.equal(m.view.gate.card, null, "a plain Enter opens no card");
  during(m.cx, (c) => m.view.input.fire("submit", { secondary: true }, c));
  m.draw();
  const card = m.view.gate.card;
  assert.equal(card?.action, "commit");
  during(m.cx, (c) => m.view.input.fire("submit", { secondary: true }, c));
  await settle(m);
  assert.equal(m.view.gate.card, card, "a second press keeps the same card");
  assert.equal(commits(), start, "and never says yes to it");
  noErrors();
});

test("AC-D2-HUNK-1 R128 n and p pick the next and the previous hunk too (] and [ need a modifier on a Spanish keyboard)", async () => {
  const m = await mount();
  await openFile(m, "change-not-staged:a.txt", "a.txt", "not-staged");
  clickTitle(m, 0);
  m.view.focusDiff.focus();
  key(m, "n");
  assert.deepEqual(hunkNo(m), [2, 3]);
  key(m, "p");
  assert.deepEqual(hunkNo(m), [1, 3]);
  noErrors();
});

test("AC-D2-HUNK-6 R128 the outcome of a write that ends after another repo is shown does not show there", async () => {
  const m = await mount();
  const other = makeRepo({ files: { "x.txt": "x\n" }, commit: true });
  other.put("x.txt", "x changed\n");
  const rootA = m.view.read.root;
  const late = { action: "stage-hunk", root: rootA, on: null, path: "a.txt", kind: "failed", title: "Stage hunk failed", lines: ["boom"], full: "" };
  m.view.gate.ownResult = late;
  assert.ok(m.k.texts(m.draw()).includes("Stage hunk failed"), "control: it shows in its own repo");
  m.k.world.spaces = [{ id: "s2", active: true, folder: other.dir }];
  m.k.focus.current = { space: "s2", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: other.dir };
  assert.ok(await m.until((t) => m.view.read?.root === other.dir && m.k.texts(t).includes("x.txt")), "the other repo is shown");
  // The write of repo A ends now.
  m.view.gate.ownResult = late;
  assert.equal(m.k.texts(m.draw()).includes("Stage hunk failed"), false);
  noErrors();
});
