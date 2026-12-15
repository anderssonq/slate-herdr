// D4a live cx (AC-D4-BR-1, BR-3, BR-4, REF-1, REF-2, HIST-1, HIST-2, HIST-3, MENU-1, READ-1, WORDS-1): mods/sh-git/main.js on real scratch
// repos, every handler run with a cx that dies when the call returns (tests/support/live-cx.js), every exec recorded. The write of a
// switch is in tests/critical-git-switch.test.js; here a switch only has to reach its card.
// Contract FIXED HERE for the code author (the spec names no ids; the tests assert effects: words drawn, ids, execs, stores):
//   - header: #git-branch is the branch button: its text is the branch name ("detached at <7>" when detached), it holds an svg whose path says
//     "chevron" and has a tooltip in words. Its press opens or closes the list #git-branches (the filter #git-branches-filter holds the Input
//     and takes the focus; rows container #git-branches-rows with `h` and overflow_y_scrollbar; rows #git-branch-row-<full ref>; lines
//     #git-branches-more ("N more: type to find them"), #git-branches-empty ("No branch matches"), #git-branches-reason (the whole list is
//     off). A row that cannot be picked has no press handler, has opacity and draws its reason; Escape (on_key_down of #git-branches) closes.
//   - the stack has a third section `refs` (header #refs, title "Refs", starts collapsed); its body is #git-refs: the filter #git-refs-filter
//     (Input inside) and the virtual list `git-refs-list`. Keys of that list: "section:<id>" (a group header, id of lib refSections), the
//     row's `key` for a ref or a stash, "all:<id>" (Show all). A key press is `on_item_click(key, cx)`, a right press `on_item_secondary_click`.
//   - history: the virtual list `git-rows` has keys: hash, "uncommitted" (first), "more"/"end". #git-history has on_size_change; under 300 px of
//     width the initials circle is not drawn. The circle is a node with size 20 holding the initials as its text. The uncommitted row has a
//     node with border_dashed in place of the dot.
//   - detail: the message lines are text children of #git-detail, a control #git-message-all ("Show all") only when lines are left out; a file
//     row is #git-file-<path>; its right press is on_mouse_down("right", handler).
//   - menus (ADR-0010): the right press calls openOverlay({ mod: "sh-git", kind: "popup", props: { menu: { mod, items, target, texts } } }); the
//     request a row posts is shared("slate-herdr.menu") = { id, at, mod: "sh-git", op: <row id>, target: <the target of that menu> }.
//     Open in Files / Changes write shared("slate-herdr.open") = { id, at, module, path: <absolute> } and run layout.select.
import "./support/repo-kit.js";
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { makeRepo, cleanTemps, scratchDir } from "./support/repo-kit.js";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";

after(cleanTemps);

const root = new URL("../", import.meta.url);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });
// git answers in English whatever the locale of the machine: the words of "not a repo" are read from it.
process.env.LC_ALL = "C";
const SECTIONS = "slate-herdr.sections.git";
const MENU_KEY = "slate-herdr.menu";
const OPEN_KEY = "slate-herdr.open";
const MOD = "sh-git";

const when = (iso, fn) => {
  process.env.GIT_COMMITTER_DATE = iso; process.env.GIT_AUTHOR_DATE = iso;
  try { return fn(); } finally { delete process.env.GIT_COMMITTER_DATE; delete process.env.GIT_AUTHOR_DATE; }
};
const commitAt = (repo, msg, iso) => when(iso, () => repo.git("commit", "-q", "--allow-empty", "-m", msg));
const base = (cmd) => String(cmd).split("/").pop();
const gitArgs = (cmd, args) => (base(cmd) === "git" ? args : base(cmd) === "env" && args.includes("git") ? args.slice(args.indexOf("git") + 1) : null);

let patched = false;
const world = { agents: [] };
function patch(k) {
  if (patched) return;
  patched = true;
  const s = globalThis.__herdsidianStubs;
  s["gpui-kit"].image = (arg) => k.el("image", arg);
  s["gpui-base"].v_virtual_list = (id, count, _size, keyOf, rows) => {
    const node = k.el("virtual", id).children(rows({ start: 0, end: count }));
    node.keys = Array.from({ length: count }, (_, i) => keyOf(i));
    return node;
  };
  s.herdr.agents = () => world.agents;
}

const layoutOf = (modules = ["files", "search", "changes", "git", "vault"]) => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [
      { id: "side-body", type: "stack", active: "git", children: modules.map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});
// `sizes.refs` says the record knows the Refs section (a record without it comes from before D4a and opens Refs collapsed).
const record = (over = {}) => ({ v: 1, sizes: { refs: 200 }, collapsed: ["refs"], hidden: [], max: null, before: null, epoch: 0, ...over });
// Refs open and the detail closed; the detail open and Refs closed; both open.
const REFS_ONLY = record({ collapsed: ["detail"] });
const DETAIL_OPEN = record();
const BOTH_OPEN = record({ collapsed: [] });

// ---- fixtures ----

// main (current, c2 of 2024-01-02), new (2024-03-01), mid (2024-02-01), old (2024-01-01); origin: main, new, and the branches with no local
// twin zed (2024-05) and aaa (2024-04).
function branches(repo) {
  repo.put("a.txt", "one\ntwo\n");
  when("2024-01-02T10:00:00Z", () => repo.git("commit", "-q", "-am", "c2"));
  for (const [name, iso] of [["old", "2024-01-01T10:00:00Z"], ["mid", "2024-02-01T10:00:00Z"], ["new", "2024-03-01T10:00:00Z"]]) {
    repo.git("checkout", "-q", "-b", name, "main");
    commitAt(repo, `${name} work`, iso);
  }
  repo.git("checkout", "-q", "main");
  const bare = join(repo.base, "origin.git");
  repo.git("init", "-q", "--bare", "-b", "main", bare);
  repo.git("remote", "add", "origin", bare);
  repo.git("push", "-q", "origin", "main", "new");
  for (const [name, iso] of [["aaa", "2024-04-01T10:00:00Z"], ["zed", "2024-05-01T10:00:00Z"]]) {
    repo.git("checkout", "-q", "-b", `tmp-${name}`, "main");
    commitAt(repo, `${name} work`, iso);
    repo.git("push", "-q", "origin", `HEAD:refs/heads/${name}`);
    repo.git("checkout", "-q", "main");
    repo.git("branch", "-q", "-D", `tmp-${name}`);
  }
  repo.git("fetch", "-q", "origin");
}

// Tags v1 to v8 on their own commits (2024-06-0N), an annotated tag, two remotes, two stashes (one with an untracked file).
function rich(repo) {
  branches(repo);
  repo.git("checkout", "-q", "-b", "lots", "main");
  for (let i = 1; i <= 8; i++) { commitAt(repo, `t${i}`, `2024-06-0${i}T10:00:00Z`); repo.git("tag", `v${i}`); }
  repo.git("tag", "-a", "-m", "release", "rel", "main");
  repo.git("checkout", "-q", "main");
  const bare = join(repo.base, "upstream.git");
  repo.git("init", "-q", "--bare", "-b", "main", bare);
  repo.git("remote", "add", "upstream", bare);
  repo.git("push", "-q", "upstream", "main");
  repo.git("fetch", "-q", "upstream");
  repo.put("a.txt", "one\ntwo\nstashed\n");
  repo.put("u.txt", "untracked body\n");
  repo.git("stash", "push", "-u", "-m", "my work");
  repo.put("b.txt", "bee\nsecond\n");
  repo.git("stash", "push", "-m", "other work");
}

async function mount({ setup, files = { "a.txt": "one\n", "b.txt": "bee\n" }, stored = record(), modules, agents = [], panes = [] } = {}) {
  errors.length = 0;
  const k = await b2kit();
  patch(k);
  world.agents = agents;
  const repo = makeRepo({ files, commit: true });
  setup?.(repo);
  const m = { k, repo, log: [], hooks: [], first: repo };
  k.state.exec = (cmd, args = [], opts = {}) => {
    const entry = { cmd, args, git: gitArgs(cmd, args), n: m.log.length };
    m.log.push(entry);
    const real = () => (m.repoOf?.(args) ?? repo).io.exec(cmd, args, opts);
    const hook = m.hooks.find((h) => !h.spent && h.match(cmd, args));
    if (!hook) return real();
    if (hook.once) hook.spent = true;
    hook.hits.push(entry);
    return hook.act(real);
  };
  k.state.readTextFile = repo.io.readTextFile;
  k.state.layout = layoutOf(modules);
  if (stored) k.state.shared[SECTIONS] = structuredClone(stored);
  k.world.spaces = [{ id: "s1", active: true, folder: repo.dir }];
  k.world.panes = panes;
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: repo.dir };
  const { default: Module } = await import(new URL("mods/sh-git/main.js", root));
  const cx = k.cx();
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  view.lock.running = null;
  view.lock.checking = null;
  Object.assign(m, { cx, view, tree: null });
  m.draw = () => (m.tree = during(cx, (c) => view.render(c)));
  m.until = async (done, ms = 5000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      m.draw();
      if (done(m.tree)) return true;
      if (Date.now() > deadline) return false;
      await sleep(30);
    }
  };
  m.byId = (id, tree = m.tree) => k.walk(tree).find((n) => n.nodeId === id) ?? null;
  m.click = (node, event = { click_count: 1 }) => { assert.ok(node?.onClick, "the element to press is drawn and can be pressed"); return during(cx, (c) => node.onClick(event, c)); };
  m.texts = (node) => k.texts(node ?? m.tree);
  m.mark = () => m.log.length;
  m.execs = (from = 0) => m.log.slice(from).filter((e) => e.git);
  m.when = (match, act, { once = false } = {}) => { const hook = { match, act, once, hits: [], spent: false }; m.hooks.push(hook); return hook; };
  m.hold = (match, opts) => {
    let go; const gate = new Promise((resolve) => { go = resolve; });
    const hook = m.when(match, (real) => gate.then(real), opts);
    hook.release = () => go();
    return hook;
  };
  m.never = (match, opts) => m.when(match, () => new Promise(() => {}), opts);
  m.answer = (match, result, opts) => m.when(match, async () => result, opts);
  // The list of a view: keys and the node of a key.
  m.list = (id) => k.walk(m.tree).find((n) => n.kind === "virtual" && n.nodeId === id) ?? null;
  m.keys = (id) => m.list(id)?.keys ?? [];
  m.row = (id, key) => { const list = m.list(id); const at = list?.keys.indexOf(key) ?? -1; return at < 0 ? null : list.kids[at]; };
  m.item = (id, key, c) => { const [h] = m.list(id).calls.find(([n]) => n === "on_item_click")[1]; return h(key, c); };
  m.press = (id, key) => during(cx, (c) => m.item(id, key, c));
  m.secondary = (id, key, event = { position: { x: 40, y: 60 } }) => {
    const [h] = m.list(id).calls.find(([n]) => n === "on_item_secondary_click")[1];
    return during(cx, (c) => h(key, event, c));
  };
  m.overlay = () => k.state.overlays.at(-1)?.spec ?? null;
  m.menu = () => m.overlay()?.props?.menu ?? null;
  m.post = (op, target, over = {}) => { k.state.shared[MENU_KEY] = { id: `r${Math.random().toString(36).slice(2)}`, at: Date.now(), mod: MOD, op, target, ...over }; m.draw(); };
  m.state = () => [repo.snapshot(), repo.head(), repo.git("for-each-ref"), repo.git("branch", "--show-current")];
  m.focusOn = (other) => {
    m.repoOf = (args) => (args.some((a) => String(a).startsWith(other.dir)) ? other : repo);
    k.focus.current = { ...k.focus.current, cwd: other.dir };
    k.world.spaces = [{ id: "s1", active: true, folder: other.dir }];
  };
  await m.until((t) => view.read?.state === "ready" && m.byId("git-pill-fetch", t));
  await sleep(120);
  m.draw();
  return m;
}
const test = (name, fn) => nodeTest(name, async (t) => { await fn(t); assert.deepEqual(errors.map((e) => String(e?.message ?? e)).filter((s) => /stale context/i.test(s)), [], "no stale-context error"); });
const full = (n) => `refs/heads/${n}`;
const remote = (n) => `refs/remotes/origin/${n}`;
const rowId = (f) => `git-branch-row-${f}`;
const rowIds = (m) => m.k.walk(m.tree).map((n) => n.nodeId).filter((id) => typeof id === "string" && id.startsWith("git-branch-row-"));
const rowFulls = (m) => rowIds(m).map((id) => id.slice("git-branch-row-".length));
const open = async (m) => { m.click(m.byId("git-branch")); m.draw(); await sleep(60); m.draw(); assert.ok(m.byId("git-branches"), "the list is open"); };
const inputOf = (m, id) => m.k.walk(m.byId(id)).find((n) => n.kind === "input")?.arg;
const type = (m, id, text) => { const input = inputOf(m, id); assert.ok(input, `${id} holds an Input`); input.set_value(text); during(m.cx, (c) => input.fire("change", {}, c)); m.draw(); };
const callOf = (node, name) => node?.calls.find(([n]) => n === name)?.[1] ?? null;
const stashArgs = async (m) => (await import(new URL("lib/git-refs.js", root))).stashListArgs(m.repo.dir);
const isStashList = (cmd, args) => base(cmd) === "git" && args.includes("stash") && args.includes("list") && !args.includes("-n");
const sameArgs = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// A read of the whole message is the exact argument list of lib messageArgs(root, hash), not a guess at its flags.
const refsLib = await import(new URL("lib/git-refs.js", root)).catch(() => ({}));
const isMessageOf = (m, hash) => (cmd, args) => base(cmd) === "git" && typeof refsLib.messageArgs === "function" && sameArgs(args, refsLib.messageArgs(m.repo.dir, hash));
const isAMessage = (m, git) => (git ?? []).some((a) => /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(a) && isMessageOf(m, a)("git", git));
const NO_STORE = null;

// ============================== AC-D4-BR-1: the branch list ==============================

test("AC-D4-BR-1 the branch name in the header is a button with a chevron and a tooltip in words", async () => {
  const m = await mount({ setup: branches });
  const button = m.byId("git-branch");
  assert.ok(button?.onClick, "a button");
  assert.ok(m.texts(button).includes("main"), `it shows the branch name: ${m.texts(button)}`);
  assert.ok(m.k.walk(button).some((n) => n.kind === "svg" && /chevron/.test(String(n.arg))), "a chevron");
  const tip = callOf(button, "tooltip")?.[0];
  assert.equal(typeof tip, "string");
  assert.match(tip, /branch/i);
  assert.ok(!m.byId("git-branches"), "the list starts closed");
});

test("AC-D4-BR-1 the press opens the list under the pills with the filter focused: local branches (current first, then the newest), then remote ones with no local branch", async () => {
  const m = await mount({ setup: branches });
  await open(m);
  assert.deepEqual(rowFulls(m), ["main", "new", "mid", "old"].map(full).concat(["zed", "aaa"].map(remote)));
  assert.ok(!rowIds(m).includes(remote("main")) && !rowIds(m).includes(remote("new")), "a remote branch with a local twin is not listed");
  const input = inputOf(m, "git-branches-filter");
  assert.ok(input.calls.some(([n]) => n === "focus"), "the filter has the focus");
  const order = m.k.walk(m.tree).map((n) => n.nodeId);
  assert.ok(order.indexOf("git-pill-fetch") < order.indexOf("git-branches"), "under the pills");
  const current = m.byId(rowId(full("main")));
  assert.ok(m.texts(current).some((s) => /Current branch/.test(s)), "the current one says so");
});

test("AC-D4-BR-1 a second press and Escape close the list", async () => {
  const m = await mount({ setup: branches });
  await open(m);
  m.click(m.byId("git-branch"));
  m.draw();
  assert.ok(!m.byId("git-branches"), "a second press closes");
  await open(m);
  const [onKey] = callOf(m.byId("git-branches"), "on_key_down");
  during(m.cx, (c) => onKey({ keystroke: "escape" }, c));
  m.draw();
  assert.ok(!m.byId("git-branches"), "Escape closes");
  await open(m);
  during(m.cx, (c) => callOf(m.byId("git-branches"), "on_key_down")[0]({ keystroke: "a" }, c));
  m.draw();
  assert.ok(m.byId("git-branches"), "another key leaves it open");
});

test("AC-D4-BR-1 another repo or a lost repo closes the list, and it stays closed when the first repo comes back", async () => {
  const m = await mount({ setup: branches });
  const other = makeRepo({ files: { "o.txt": "x\n" }, commit: true });
  await open(m);
  m.focusOn(other);
  m.draw();
  assert.ok(!m.byId("git-branches"), "closed at once, before the other repo was read");
  assert.ok(await m.until(() => m.view.read?.state === "ready" && m.view.read.root === other.dir));
  assert.ok(!m.byId("git-branches"));
  await open(m);
  const plain = scratchDir("sh-kit-plain-");
  m.focusOn({ dir: plain, io: m.repo.io });
  assert.ok(await m.until(() => m.view.read?.state === "norepo"));
  assert.ok(!m.byId("git-branches"), "a lost repo");
  m.focusOn(m.repo);
  assert.ok(await m.until(() => m.view.read?.state === "ready"));
  assert.ok(!m.byId("git-branches"), "it does not come back by itself");
});

test("AC-D4-BR-1 the list is 9 rows high at most with its own scroll", async () => {
  const few = await mount();
  few.repo.git("branch", "b1");
  few.repo.git("branch", "b2");
  await few.view.refresh(few.cx);
  await open(few);
  assert.equal(rowIds(few).length, 3);
  const rowsOf = (m) => m.byId("git-branches-rows");
  const rowH = callOf(rowsOf(few), "h")[0] / 3;
  assert.ok(rowH > 12 && rowH < 60, `a row is ${rowH} px high`);
  const many = await mount({ setup: (repo) => { for (let i = 0; i < 20; i++) repo.git("branch", `b${i}`); } });
  await open(many);
  assert.equal(callOf(rowsOf(many), "h")[0], 9 * rowH, "9 rows high");
  assert.ok(callOf(rowsOf(many), "overflow_y_scrollbar"), "its own scroll");
  assert.ok(rowIds(many).length >= 20, "every row is there to scroll to");
});

test("AC-D4-BR-1 50 rows at most, then 'N more: type to find them'", async () => {
  const m = await mount({ setup: (repo) => {
    const sha = repo.head();
    execFileSync("git", ["-C", repo.dir, "update-ref", "--stdin"], { input: Array.from({ length: 63 }, (_, i) => `create refs/heads/b${String(i).padStart(2, "0")} ${sha}\n`).join("") });
  } });
  await open(m);
  assert.equal(rowIds(m).length, 50);
  assert.ok(m.texts(m.byId("git-branches")).includes("14 more: type to find them"), m.texts(m.byId("git-branches")).join("|"));
  type(m, "git-branches-filter", "b6");
  assert.ok(!m.texts(m.byId("git-branches")).some((s) => /more: type to find/.test(s)), "a narrow filter has no 'more' line");
  assert.deepEqual(rowFulls(m), ["b60", "b61", "b62"].map(full));
});

test("AC-D4-BR-1 the filter finds in any case; an empty answer says so; clearing it brings the rows back", async () => {
  const m = await mount({ setup: branches });
  await open(m);
  type(m, "git-branches-filter", "NE");
  assert.deepEqual(rowFulls(m), [full("new")]);
  type(m, "git-branches-filter", "Z");
  assert.deepEqual(rowFulls(m), [remote("zed")]);
  type(m, "git-branches-filter", "zzz");
  assert.deepEqual(rowFulls(m), []);
  assert.ok(m.texts(m.byId("git-branches")).includes("No branch matches"));
  type(m, "git-branches-filter", "");
  assert.equal(rowIds(m).length, 6);
});

test("AC-D4-BR-1 a poll that replaces the snapshot while the list and its filter are open keeps both, and shows the new branch", async () => {
  const m = await mount({ setup: branches });
  await open(m);
  type(m, "git-branches-filter", "feat");
  assert.deepEqual(rowFulls(m), []);
  m.repo.git("branch", "feature-late", "main");
  await m.view.refresh(m.cx);
  m.draw();
  assert.ok(m.byId("git-branches"), "still open");
  assert.equal(inputOf(m, "git-branches-filter").value(), "feat", "the filter keeps its text");
  assert.deepEqual(rowFulls(m), [full("feature-late")]);
});

test("AC-D4-BR-1 the head of a repo with no commit has no branch to pick: no throw, no write, nothing to press", async () => {
  const m = await mount({ files: {}, setup: (repo) => repo.git("update-ref", "-d", "refs/heads/main") });
  const mark = m.mark();
  const button = m.byId("git-branch");
  assert.ok(button?.onClick, "the branch name is a button for a repo with no commit too");
  m.click(button);
  m.draw();
  assert.ok(rowIds(m).every((id) => !m.byId(id).onClick));
  assert.equal(m.execs(mark).filter((e) => /switch|branch|checkout/.test(e.git.join(" ")) && !e.git.includes("for-each-ref")).length, 0);
});

test("AC-D4-BR-1 a detached HEAD: the button says so, the list opens with no current row, and its card names the commit", async () => {
  const m = await mount({ setup: (repo) => { branches(repo); repo.git("checkout", "-q", "--detach"); } });
  assert.match(m.texts(m.byId("git-branch")).join(" "), /detached at [0-9a-f]{7}/);
  await open(m);
  assert.ok(!m.texts(m.byId("git-branches")).some((s) => /Current branch/.test(s)));
  m.click(m.byId(rowId(full("new"))));
  m.draw();
  assert.ok(m.texts(m.byId("git-confirm")).some((s) => /HEAD is detached at [0-9a-f]{7}/.test(s)));
});

// ============================== AC-D4-BR-3: a branch that cannot be picked ==============================

const dimmed = (m, f, reason) => {
  const row = m.byId(rowId(f));
  assert.ok(row, `${f} is listed`);
  assert.ok(!row.onClick, `${f} has no press`);
  assert.ok(callOf(row, "opacity"), `${f} is dimmed`);
  assert.ok(m.texts(row).some((s) => reason.test(s)) || String(callOf(row, "tooltip")?.[0]).match(reason), `${f} says why: ${m.texts(row)}`);
};

test("AC-D4-BR-3 the current branch is dimmed with its reason and a press does nothing", async () => {
  const m = await mount({ setup: branches });
  await open(m);
  dimmed(m, full("main"), /Current branch/);
  m.click(m.byId("git-branch"));
  m.draw();
  assert.equal(m.view.gate.card, null);
});

test("AC-D4-BR-3 a branch open in another worktree is dimmed with the folder in words", async () => {
  const m = await mount({ setup: (repo) => { branches(repo); repo.git("worktree", "add", "-q", join(repo.base, "wt-folder"), "mid"); } });
  await open(m);
  dimmed(m, full("mid"), /wt-folder/);
  assert.ok(m.byId(rowId(full("new"))).onClick, "the others are fine");
});

test("AC-D4-BR-3 a remote branch whose name collides with a local one (a folder of it) is dimmed with the reason", async () => {
  const m = await mount({ setup: (repo) => {
    branches(repo);
    repo.git("branch", "team", "main");
    repo.git("update-ref", remote("team/x"), repo.head());
  } });
  await open(m);
  dimmed(m, remote("team/x"), /Conflicts with team/);
});

test("AC-D4-BR-3 an operation in progress dims the whole list with its reason; a press opens no card", async () => {
  const m = await mount({ setup: (repo) => { branches(repo); repo.conflict("a.txt"); } });
  await open(m);
  assert.ok(m.texts(m.byId("git-branches")).some((s) => /Finish the merge first/.test(s)), m.texts(m.byId("git-branches")).join("|"));
  for (const id of rowIds(m)) assert.ok(!m.byId(id).onClick, `${id} cannot be pressed`);
  assert.equal(m.view.gate.card, null);
});

test("AC-D4-BR-3 git busy (a Changes write holds the lock) dims the list with the reason, and the list comes back when it is free", async () => {
  const m = await mount({ setup: branches });
  await open(m);
  m.view.lock.running = { action: "stage", root: m.repo.dir, on: null };
  m.draw();
  assert.ok(m.texts(m.byId("git-branches")).some((s) => /Stage is running/.test(s)));
  for (const id of rowIds(m)) assert.ok(!m.byId(id).onClick, id);
  m.view.lock.running = null;
  m.draw();
  assert.ok(m.byId(rowId(full("new"))).onClick, "free again");
  m.view.lock.running = { action: "rebase-all", root: m.repo.dir, on: null };
  m.draw();
  assert.ok(m.texts(m.byId("git-branches")).some((s) => /another git action is running/i.test(s)), "an action only Changes knows");
  m.view.lock.running = null;
});

// ============================== AC-D4-BR-4: an agent works in the folder ==============================

const claude = (over = {}) => ({ address: "t1", pane: "p1", space: "s1", status: "working", focused: false, program: { key: "claude", name: "claude" }, ...over });
const pane = (cwd, over = {}) => ({ pane: "p1", terminal: "t1", tab: "t1", cwd, ...over });

test("AC-D4-BR-4 an agent that works in this folder is named on the card; the card still switches", async () => {
  const repo0 = { dir: null };
  const m = await mount({ setup: (repo) => { branches(repo); repo0.dir = repo.dir; }, agents: [claude()] });
  m.k.world.panes = [pane(repo0.dir)];
  await open(m);
  m.click(m.byId(rowId(full("new"))));
  m.draw();
  assert.ok(m.texts(m.byId("git-confirm")).some((s) => s.includes("claude is working in this folder.")), m.texts(m.byId("git-confirm")).join("|"));
  const mark = m.mark();
  m.click(m.byId("git-confirm-yes"));
  assert.ok(await m.until(() => m.view.gate.result));
  assert.equal(m.execs(mark).filter((e) => e.git.includes("switch")).length, 1, "it does not block");
});

test("AC-D4-BR-4 no line for an idle agent, an agent in another folder, or an agent with no pane", async () => {
  const repo0 = { dir: null };
  const m = await mount({ setup: (repo) => { branches(repo); repo0.dir = repo.dir; }, agents: [claude({ status: "idle" })] });
  const words = async () => { await open(m); m.click(m.byId(rowId(full("new")))); m.draw(); const t = m.texts(m.byId("git-confirm")).join("|"); m.click(m.byId("git-confirm-no")); m.draw(); return t; };
  m.k.world.panes = [pane(repo0.dir)];
  assert.doesNotMatch(await words(), /working in this folder/, "idle");
  world.agents = [claude()];
  m.k.world.panes = [pane("/somewhere/else")];
  assert.doesNotMatch(await words(), /working in this folder/, "another folder");
  m.k.world.panes = [];
  assert.doesNotMatch(await words(), /working in this folder/, "no pane");
  world.agents = [claude({ status: "blocked" }), claude({ pane: "p2", status: "working", program: { key: "codex", name: "codex" } })];
  m.k.world.panes = [pane(repo0.dir), pane(repo0.dir, { pane: "p2", terminal: "t2" })];
  const both = await words();
  assert.match(both, /codex is working in this folder\./);
});

// ============================== AC-D4-REF-1: the Refs section ==============================

test("AC-D4-REF-1 Refs is the third section and starts collapsed with no stored record; a press on its header opens it and stores that", async () => {
  const m = await mount({ setup: rich, stored: NO_STORE });
  const panels = m.k.panels(m.k.groups(m.tree)[0]);
  assert.equal(panels.length, 3);
  assert.deepEqual(m.k.walk(panels[2]).map((n) => n.nodeId).filter((id) => ["refs", "git-refs"].includes(id)), ["refs"], "only the header is drawn");
  assert.ok(m.texts(m.byId("refs")).includes("Refs"));
  const mark = m.mark();
  during(m.cx, (c) => m.byId("refs").onClick({}, c));
  m.draw();
  assert.ok(m.byId("git-refs"), "the body is drawn");
  assert.ok(!m.k.state.shared[SECTIONS].collapsed.includes("refs"), "the open state is stored");
  assert.ok(m.execs(mark).some((e) => isStashList(e.cmd, e.args)), "the stash list is read when it opens");
});

test("AC-D4-REF-1 a record stored before Refs existed (no word of refs in it) opens with Refs collapsed; a record that knows Refs keeps its choice", async () => {
  const old = { v: 1, sizes: { history: 300 }, collapsed: ["detail"], hidden: [], max: null, before: null, epoch: 2 };
  const m = await mount({ setup: rich, stored: old });
  const refsBody = (t) => m.k.walk(t).some((n) => n.nodeId === "git-refs");
  assert.ok(m.byId("refs"), "the Refs header is drawn");
  assert.ok(!refsBody(m.tree), "an old record does not open the new section");
  assert.ok(!m.execs().some((e) => isStashList(e.cmd, e.args)), "and the stash list is not read");
  const known = await mount({ setup: rich, stored: { ...old, sizes: { history: 300, refs: 180 }, collapsed: ["detail"] } });
  assert.ok(known.byId("git-refs"), "a record that has the Refs size and does not collapse it has it open");
  const shut = await mount({ setup: rich, stored: { ...old, sizes: { history: 300, refs: 180 }, collapsed: ["detail", "refs"] } });
  assert.ok(!shut.byId("git-refs"));
});

test("AC-D4-REF-1 the groups with their counts: Branches, Stashes, a group for each remote, Tags; remotes start folded", async () => {
  const m = await mount({ setup: rich, stored: REFS_ONLY });
  assert.ok(await m.until(() => m.keys("git-refs-list").includes("section:stashes")));
  const keys = m.keys("git-refs-list");
  const headers = keys.filter((k) => k.startsWith("section:"));
  assert.deepEqual(headers, ["section:branches", "section:stashes", "section:remote:origin", "section:remote:upstream", "section:tags"]);
  const head = (id) => m.texts(m.row("git-refs-list", `section:${id}`));
  assert.deepEqual([head("branches").includes("Branches"), head("branches").includes("5")], [true, true]);
  assert.ok(head("stashes").includes("Stashes") && head("stashes").includes("2"));
  assert.ok(head("remote:origin").includes("origin") && head("remote:origin").includes("4"), head("remote:origin").join("|"));
  assert.ok(head("tags").includes("Tags") && head("tags").includes("9"));
  assert.ok(!keys.includes(remote("main")), "a folded remote draws no rows");
  assert.ok(keys.includes(full("main")) && keys.includes("stash@{0}"));
  m.press("git-refs-list", "section:remote:origin");
  m.draw();
  assert.ok(m.keys("git-refs-list").includes(remote("zed")), "a press on the header opens the group");
  m.press("git-refs-list", "section:remote:origin");
  m.draw();
  assert.ok(!m.keys("git-refs-list").includes(remote("zed")), "and closes it");
  m.press("git-refs-list", "section:branches");
  m.draw();
  assert.ok(!m.keys("git-refs-list").includes(full("main")), "Branches folds too");
});

test("AC-D4-REF-1 Tags show the 5 newest and Show all", async () => {
  const m = await mount({ setup: rich, stored: REFS_ONLY });
  assert.ok(await m.until(() => m.keys("git-refs-list").includes("section:tags")));
  const tagKeys = () => m.keys("git-refs-list").filter((k) => k.startsWith("refs/tags/"));
  assert.deepEqual(tagKeys(), ["v8", "v7", "v6", "v5", "v4"].map((n) => `refs/tags/${n}`));
  assert.ok(m.keys("git-refs-list").includes("all:tags"));
  assert.ok(m.texts(m.row("git-refs-list", "all:tags")).some((s) => /Show all/.test(s)));
  m.press("git-refs-list", "all:tags");
  m.draw();
  assert.equal(tagKeys().length, 9);
  assert.ok(!m.keys("git-refs-list").includes("all:tags"), "no Show all when everything shows");
});

test("AC-D4-REF-1 a group shows 100 rows at most before Show all", async () => {
  const m = await mount({ stored: REFS_ONLY, setup: (repo) => {
    const sha = repo.head();
    execFileSync("git", ["-C", repo.dir, "update-ref", "--stdin"], { input: Array.from({ length: 129 }, (_, i) => `create refs/heads/b${String(i).padStart(3, "0")} ${sha}\n`).join("") });
  } });
  assert.ok(await m.until(() => m.keys("git-refs-list").includes("section:branches")));
  const heads = () => m.keys("git-refs-list").filter((k) => k.startsWith("refs/heads/"));
  assert.equal(heads().length, 100);
  assert.ok(m.keys("git-refs-list").includes("all:branches"));
  m.press("git-refs-list", "all:branches");
  m.draw();
  assert.equal(heads().length, 130);
});

test("AC-D4-REF-1 an empty group is not drawn: no stash, no remote, no tag", async () => {
  const m = await mount({ stored: REFS_ONLY });
  assert.ok(await m.until(() => m.keys("git-refs-list").includes("section:branches")));
  assert.deepEqual(m.keys("git-refs-list").filter((k) => k.startsWith("section:")), ["section:branches"]);
  const words = m.texts(m.byId("git-refs"));
  for (const gone of ["Stashes", "Tags", "origin"]) assert.ok(!words.includes(gone), gone);
});

test("AC-D4-REF-1 the filter finds by every word in any case, opens the groups that match, and survives a poll", async () => {
  const m = await mount({ setup: rich, stored: REFS_ONLY });
  assert.ok(await m.until(() => m.keys("git-refs-list").includes("section:tags")));
  type(m, "git-refs-filter", "ORIGIN Zed");
  assert.deepEqual(m.keys("git-refs-list"), ["section:remote:origin", remote("zed")], "the folded remote opens");
  type(m, "git-refs-filter", "v3");
  assert.deepEqual(m.keys("git-refs-list"), ["section:tags", "refs/tags/v3"]);
  type(m, "git-refs-filter", "my WORK");
  assert.deepEqual(m.keys("git-refs-list"), ["section:stashes", "stash@{1}"], "a stash is found by its message");
  type(m, "git-refs-filter", "zzz-no-such");
  assert.deepEqual(m.keys("git-refs-list"), []);
  type(m, "git-refs-filter", "main");
  m.repo.git("branch", "main-two", "main");
  await m.view.refresh(m.cx);
  m.draw();
  assert.equal(inputOf(m, "git-refs-filter").value(), "main", "a poll keeps the filter");
  assert.ok(m.keys("git-refs-list").includes(full("main-two")), "and shows the new branch");
  type(m, "git-refs-filter", "");
  assert.ok(m.keys("git-refs-list").includes("section:branches"));
});

test("AC-D4-REF-1 a poll keeps what the person folded and opened", async () => {
  const m = await mount({ setup: rich, stored: REFS_ONLY });
  assert.ok(await m.until(() => m.keys("git-refs-list").includes("section:tags")));
  m.press("git-refs-list", "section:remote:upstream");
  m.press("git-refs-list", "section:tags");
  m.draw();
  await m.view.refresh(m.cx);
  await m.view.refresh(m.cx);
  m.draw();
  assert.ok(m.keys("git-refs-list").includes(remote("zed").replace("origin", "upstream").replace("zed", "main")), "upstream stays open");
  assert.ok(!m.keys("git-refs-list").some((k) => k.startsWith("refs/tags/")), "tags stay folded");
});

test("AC-D4-REF-1 the new controls have no color only look: every group header and Show all has its words", async () => {
  const m = await mount({ setup: rich, stored: REFS_ONLY });
  assert.ok(await m.until(() => m.keys("git-refs-list").includes("section:tags")));
  for (const key of m.keys("git-refs-list").filter((k) => k.startsWith("section:") || k.startsWith("all:"))) {
    assert.ok(m.texts(m.row("git-refs-list", key)).some((s) => /[A-Za-z]{3,}/.test(s)), `${key} has a word`);
  }
});

// ============================== READ-1: when the new reads run ==============================

test("AC-D4-READ-1 with Refs collapsed the stash list is not read; opening it reads once; closing it reads no more", async () => {
  const m = await mount({ setup: rich, stored: record() });
  const args = await stashArgs(m);
  const reads = (from = 0) => m.execs(from).filter((e) => sameArgs(e.git, args));
  await m.view.refresh(m.cx);
  for (let i = 0; i < 5; i++) m.draw();
  assert.equal(reads().length, 0, "collapsed: never read (not at mount, not in a poll, not in a render)");
  const mark = m.mark();
  during(m.cx, (c) => m.byId("refs").onClick({}, c));
  assert.ok(await m.until(() => m.keys("git-refs-list").includes("section:stashes")));
  assert.equal(reads(mark).length, 1);
  const after = m.mark();
  for (let i = 0; i < 6; i++) m.draw();
  await sleep(100);
  assert.equal(reads(after).length, 0, "a render reads nothing");
  await m.view.refresh(m.cx);
  assert.equal(reads(after).length, 1, "a poll while it is open reads it again");
  during(m.cx, (c) => m.byId("refs").onClick({}, c));
  m.draw();
  const closed = m.mark();
  await m.view.refresh(m.cx);
  assert.equal(reads(closed).length, 0, "closed again: no read");
});

test("AC-D4-READ-1 a stash list that fails with 128 or never answers draws the other groups and never throws", async () => {
  const m = await mount({ setup: rich, stored: REFS_ONLY });
  assert.ok(await m.until(() => m.keys("git-refs-list").includes("section:stashes")));
  const args = await stashArgs(m);
  m.answer((c, a) => sameArgs(gitArgs(c, a), args), { code: 128, stdout: "", stderr: "fatal: bad\n" }, { once: true });
  await m.view.refresh(m.cx);
  m.draw();
  assert.ok(m.keys("git-refs-list").includes("section:branches"));
  m.never((c, a) => sameArgs(gitArgs(c, a), args), { once: true });
  await m.view.refresh(m.cx);
  m.draw();
  assert.ok(m.keys("git-refs-list").includes("section:tags"), "the other groups are there");
});

test("AC-D4-READ-1 a stash list that lands after the repo changed is dropped", async () => {
  const m = await mount({ setup: rich, stored: record({ collapsed: ["detail", "refs"] }) });
  const args = await stashArgs(m);
  const slow = m.hold((c, a) => sameArgs(gitArgs(c, a), args), { once: true });
  during(m.cx, (c) => m.byId("refs").onClick({}, c));
  assert.ok(await m.until(() => slow.hits.length === 1));
  const other = makeRepo({ files: { "o.txt": "x\n" }, commit: true });
  m.focusOn(other);
  assert.ok(await m.until(() => m.view.read?.state === "ready" && m.view.read.root === other.dir));
  slow.release();
  await sleep(250);
  m.draw();
  assert.ok(!m.texts(m.byId("git-refs") ?? m.tree).includes("my work") && !m.texts().some((s) => /On main: my work/.test(s)), "the other repo shows nothing of the first repo's stashes");
  assert.ok(!m.keys("git-refs-list").some((k) => k.startsWith("stash@")));
});

// ============================== REF-2: a press in Refs ==============================

test("AC-D4-REF-2 a press on a branch, a remote branch or a tag selects its commit in History and opens its detail", async () => {
  const m = await mount({ setup: rich, stored: BOTH_OPEN });
  assert.ok(await m.until(() => m.keys("git-refs-list").includes("section:tags")));
  m.press("git-refs-list", "section:remote:origin");
  m.draw();
  m.press("git-refs-list", "section:tags");
  m.press("git-refs-list", "all:tags");
  m.draw();
  const rev = (ref) => m.repo.git("rev-parse", `${ref}^{commit}`).trim();
  for (const [key, ref] of [[full("new"), "refs/heads/new"], [remote("zed"), "refs/remotes/origin/zed"], ["refs/tags/v2", "refs/tags/v2"], ["refs/tags/rel", "refs/tags/rel"]]) {
    m.press("git-refs-list", key);
    m.draw();
    assert.equal(m.view.selected, rev(ref), `${key} selects its commit`);
    assert.ok(m.keys("git-rows").includes(rev(ref)), "it is a row of the history");
    assert.ok(await m.until(() => m.byId("git-detail") && m.texts(m.byId("git-detail")).length > 2), "the detail shows");
    assert.ok(!m.k.state.shared[SECTIONS].collapsed.includes("detail"), "the detail section is open");
  }
});

test("AC-D4-REF-2 a branch whose commit is not in the loaded pages says so and selects nothing", async () => {
  const m = await mount({ stored: BOTH_OPEN, setup: (repo) => {
    const lines = [];
    for (let i = 1; i <= 320; i++) lines.push(`commit refs/heads/main\nmark :${i}\ncommitter T <t@example.com> ${1700000000 + i} +0000\ndata ${`c${i}`.length}\nc${i}\n${i > 1 ? `from :${i - 1}\n` : ""}M 644 inline a.txt\ndata ${String(i).length}\n${i}\n`);
    lines.push("reset refs/heads/ancient\nfrom :1\n");
    execFileSync("git", ["-C", repo.dir, "fast-import", "--quiet", "--force"], { input: `${lines.join("\n")}\n` });
    repo.git("reset", "-q", "--hard", "main");
  } });
  assert.ok(await m.until(() => m.keys("git-refs-list").includes(full("ancient"))));
  const before = m.view.selected;
  m.k.state.toasts.length = 0;
  m.press("git-refs-list", full("ancient"));
  m.draw();
  assert.ok(m.k.state.toasts.some((t) => t.title === "That commit is not loaded. Use Load more."), JSON.stringify(m.k.state.toasts));
  assert.equal(m.view.selected, before);
});

test("AC-D4-REF-2 a press on a stash shows its message and its files, the untracked one too, and a file opens its diff", async () => {
  const m = await mount({ setup: rich, stored: BOTH_OPEN });
  assert.ok(await m.until(() => m.keys("git-refs-list").includes("stash@{1}")));
  m.press("git-refs-list", "stash@{1}");
  m.draw();
  assert.ok(await m.until(() => m.byId("git-file-a.txt") && m.byId("git-file-u.txt")), m.texts(m.byId("git-detail") ?? m.tree).join("|"));
  assert.ok(m.texts(m.byId("git-detail")).some((s) => s.includes("my work")), "its message");
  assert.ok(!m.k.state.shared[SECTIONS].collapsed.includes("detail"));
  m.click(m.byId("git-file-a.txt"));
  assert.ok(await m.until(() => m.texts(m.byId("git-detail")).includes("stashed")), "the diff of a tracked file");
  m.click(m.byId("git-file-u.txt"));
  assert.ok(await m.until(() => m.texts(m.byId("git-detail")).includes("untracked body")), "the diff of the untracked file");
});

test("AC-D4-REF-2 a stash detail that lands after another selection is dropped", async () => {
  const m = await mount({ setup: rich, stored: BOTH_OPEN });
  assert.ok(await m.until(() => m.keys("git-refs-list").includes("stash@{1}")));
  const slow = m.hold((c, a) => base(c) === "git" && a.includes("diff-tree"), { once: true });
  m.press("git-refs-list", "stash@{1}");
  assert.ok(await m.until(() => slow.hits.length >= 1));
  m.press("git-refs-list", full("new"));
  assert.ok(await m.until(() => m.view.selected === m.repo.git("rev-parse", "new").trim()));
  slow.release();
  await sleep(300);
  m.draw();
  assert.ok(!m.byId("git-file-u.txt"), "the files of the stash do not replace the commit's");
  assert.ok(!m.texts(m.byId("git-detail")).some((s) => s.includes("my work")));
});

// ============================== HIST-1: the author's circle ==============================

const circles = (m, initials) => m.k.walk(m.list("git-rows")).filter((n) => n.calls.some(([name, a]) => name === "size" && a[0] === 20) && m.texts(n).includes(initials));

test("AC-D4-HIST-1 each commit row shows the initials of its author in a 20 px circle; the age and the hash stay", async () => {
  const m = await mount({ setup: (repo) => { repo.put("a.txt", "two\n"); repo.git("commit", "-q", "-a", "--author", "李 小龍 <x@example.com>", "-m", "second"); } });
  assert.ok(circles(m, "TA").length >= 1, "Test Author");
  assert.ok(circles(m, "李小").length >= 1, "Unicode initials");
  const row = m.row("git-rows", m.keys("git-rows")[0]);
  assert.ok(m.texts(row).some((s) => /^[0-9a-f]{7} · /.test(s)), `hash and age: ${m.texts(row)}`);
  assert.ok(m.k.walk(row).some((n) => n.calls.some(([name, a]) => name === "rounded_full")), "a circle");
  m.press("git-rows", m.view.selected);
  assert.ok(await m.until(() => m.texts(m.byId("git-detail")).some((s) => s.includes("Test Author") || s.includes("李 小龍"))), "the full name is in the detail");
});

test("AC-D4-HIST-1 below 300 px of list width the circle goes first; the age and the hash stay; it comes back", async () => {
  const m = await mount();
  const [onSize] = callOf(m.byId("git-history"), "on_size_change");
  during(m.cx, (c) => onSize({ width: 280, height: 400 }, c));
  m.draw();
  assert.equal(circles(m, "TA").length, 0, "no circle at 280");
  assert.ok(m.texts(m.list("git-rows")).some((s) => /^[0-9a-f]{7}/.test(s)), "the hash stays");
  during(m.cx, (c) => callOf(m.byId("git-history"), "on_size_change")[0]({ width: 340, height: 400 }, c));
  m.draw();
  assert.ok(circles(m, "TA").length >= 1, "back at 340");
  during(m.cx, (c) => callOf(m.byId("git-history"), "on_size_change")[0]({ width: 299, height: 400 }, c));
  m.draw();
  assert.equal(circles(m, "TA").length, 0, "299 is below 300");
});

// ============================== HIST-2: Uncommitted changes ==============================

const dirty = (repo) => { repo.put("a.txt", "one\nedit\n"); repo.put("n1.txt", "new\n"); repo.put("n2.txt", "new\n"); };

test("AC-D4-HIST-2 uncommitted changes: the first row says Uncommitted changes and N files, with a dashed mark in place of the dot", async () => {
  const m = await mount({ setup: dirty });
  assert.equal(m.keys("git-rows")[0], "uncommitted");
  const row = m.row("git-rows", "uncommitted");
  assert.ok(m.texts(row).includes("Uncommitted changes"));
  assert.ok(m.texts(row).some((s) => /3 files/.test(s)), m.texts(row).join("|"));
  assert.ok(m.k.walk(row).some((n) => n.calls.some(([name]) => name === "border_dashed")), "a dashed mark");
  assert.equal(m.k.walk(row).filter((n) => n.calls.some(([name, a]) => name === "bg" && a[0] === "c:foreground")).length, 0, "no filled head dot");
  assert.equal(m.view.selected, m.keys("git-rows")[1], "a real commit stays selected");
});

test("AC-D4-HIST-2 a press shows the Changes module and selects nothing", async () => {
  const m = await mount({ setup: dirty });
  const selected = m.view.selected;
  m.k.state.runs.length = 0;
  m.press("git-rows", "uncommitted");
  m.draw();
  assert.ok(m.k.state.runs.some(([name, args]) => name === "layout.select" && args.child === "changes"), JSON.stringify(m.k.state.runs));
  assert.equal(m.view.selected, selected);
  assert.ok(m.k.state.runs.every(([name]) => !/pane|terminal/.test(name)), "nothing is sent");
});

test("AC-D4-HIST-2 a press with no Changes module in the layout does not throw and says so", async () => {
  const m = await mount({ setup: dirty, modules: ["files", "git"] });
  m.k.state.runs.length = 0;
  m.k.state.toasts.length = 0;
  const drawnBefore = new Set(m.texts());
  assert.doesNotThrow(() => m.press("git-rows", "uncommitted"));
  m.draw();
  assert.ok(!m.k.state.runs.some(([, args]) => args?.child === "changes"));
  assert.equal(m.view.selected, m.keys("git-rows")[1]);
  // It says so in words, as a toast or in new drawn text: Changes is named together with a "not" or a "no".
  const said = [...m.k.state.toasts.map((t) => JSON.stringify(t)), ...m.texts().filter((s) => !drawnBefore.has(s))];
  const words = /\bChanges\b[^]*\b(not|no|missing)\b|\b(not|no|missing)\b[^]*\bChanges\b/;
  assert.ok(said.some((s) => words.test(s)), `the missing Changes module is said in words: ${said.join(" | ")}`);
});

test("AC-D4-HIST-2 the arrow keys skip it, and copy and send never take it for a commit", async () => {
  const m = await mount({ setup: dirty, agents: [claude({ focused: true })] });
  const first = m.keys("git-rows")[1];
  const key = (keystroke) => during(m.cx, (c) => m.view.keyDown({ keystroke }, c));
  m.view.selected = null;
  key("down");
  assert.equal(m.view.selected, first, "down from nothing goes to the first commit");
  key("up");
  assert.equal(m.view.selected, first, "up at the top stays on the first commit");
  assert.notEqual(m.view.selected, "uncommitted");
  m.press("git-rows", "uncommitted");
  key("cmd-c");
  assert.deepEqual(m.cx.clipboard.filter((s) => /uncommitted/i.test(s)), []);
  assert.ok(m.cx.clipboard.every((s) => /^[0-9a-f]{40}$/.test(s)), JSON.stringify(m.cx.clipboard));
});

test("AC-D4-HIST-2 with no change there is no row; a poll after a change shows it, a poll after a commit takes it away", async () => {
  const m = await mount();
  assert.ok(!m.keys("git-rows").includes("uncommitted"));
  m.repo.put("a.txt", "one\nlater\n");
  await m.view.refresh(m.cx);
  m.draw();
  assert.equal(m.keys("git-rows")[0], "uncommitted");
  assert.ok(m.texts(m.row("git-rows", "uncommitted")).some((s) => /1 file(?!s)/.test(s)));
  m.repo.git("commit", "-q", "-am", "done");
  await m.view.refresh(m.cx);
  m.draw();
  assert.ok(!m.keys("git-rows").includes("uncommitted"));
});

// ============================== HIST-3: the whole message ==============================

const lines = (n) => Array.from({ length: n }, (_, i) => `body line ${i + 1}`).join("\n");
const withBody = (body, subject = "the subject") => (repo) => {
  repo.put("a.txt", "two\n");
  repo.git("commit", "-q", "-a", "-m", subject, "-m", body);
};
const messageReads = (m, from = 0) => m.execs(from).filter((e) => isAMessage(m, e.git));

test("AC-D4-HIST-3 the detail shows the subject, then the body with its line breaks, 12 lines at most before Show all", async () => {
  const m = await mount({ setup: withBody(lines(30)), stored: DETAIL_OPEN });
  m.press("git-rows", m.view.selected);
  assert.ok(await m.until(() => m.texts(m.byId("git-detail")).includes("body line 1")));
  const words = m.texts(m.byId("git-detail"));
  assert.ok(words.includes("the subject"));
  assert.ok(words.includes("body line 12"));
  assert.ok(!words.includes("body line 13"), "the 13th line waits behind Show all");
  const all = m.byId("git-message-all");
  assert.ok(all?.onClick && m.texts(all).some((s) => /Show all/.test(s)));
  m.click(all);
  m.draw();
  assert.ok(m.texts(m.byId("git-detail")).includes("body line 30"));
  assert.ok(!m.byId("git-message-all"), "nothing left to show");
});

test("AC-D4-HIST-3 12 lines or none: no Show all; two paragraphs keep their break", async () => {
  const twelve = await mount({ setup: withBody(lines(12)), stored: DETAIL_OPEN });
  assert.ok(await twelve.until(() => twelve.texts(twelve.byId("git-detail")).includes("body line 12")));
  assert.ok(!twelve.byId("git-message-all"));
  const none = await mount({ setup: (repo) => { repo.put("a.txt", "two\n"); repo.git("commit", "-q", "-a", "-m", "only a subject"); }, stored: DETAIL_OPEN });
  assert.ok(await none.until(() => none.texts(none.byId("git-detail")).includes("only a subject")));
  assert.ok(!none.byId("git-message-all"));
  const paras = await mount({ setup: withBody("first paragraph\nsecond line\n\nsecond paragraph"), stored: DETAIL_OPEN });
  assert.ok(await paras.until(() => paras.texts(paras.byId("git-detail")).includes("second paragraph")));
  const text = paras.texts(paras.byId("git-detail"));
  assert.ok(text.indexOf("first paragraph") < text.indexOf("second line") && text.indexOf("second line") < text.indexOf("second paragraph"), text.join("|"));
});

test("AC-D4-HIST-3 a message with quotes, an ANSI code and shell words is drawn as text", async () => {
  const body = "x \u001b[31mred\u001b[0m \"q\" 'x' $(rm -rf /) `y` %s {{a}} \t tab";
  const subject = "s \u001b[1mbold\u001b[0m <b>";
  const m = await mount({ setup: withBody(body, subject), stored: DETAIL_OPEN });
  assert.ok(await m.until(() => m.texts(m.byId("git-detail")).includes(body)), m.texts(m.byId("git-detail")).join("|"));
  assert.ok(m.texts(m.byId("git-detail")).includes(subject));
});

test("AC-D4-READ-1 the message is read on a press, not in a render; a late answer of another selection is dropped", async () => {
  const m = await mount({ setup: (repo) => { withBody("body of the second")(repo); }, stored: DETAIL_OPEN });
  const [second, first] = m.keys("git-rows").filter((k) => /^[0-9a-f]{40}$/.test(k));
  assert.ok(await m.until(() => m.texts(m.byId("git-detail")).includes("body of the second")));
  const mark = m.mark();
  for (let i = 0; i < 6; i++) m.draw();
  await sleep(100);
  assert.equal(messageReads(m, mark).length, 0, "a render reads nothing");
  const slow = m.hold(isMessageOf(m, first), { once: true });
  m.press("git-rows", first);
  assert.ok(await m.until(() => slow.hits.length === 1));
  m.press("git-rows", second);
  assert.ok(await m.until(() => m.texts(m.byId("git-detail")).includes("body of the second")));
  slow.release();
  await sleep(250);
  m.draw();
  assert.equal(m.view.selected, second);
  assert.ok(m.texts(m.byId("git-detail")).includes("body of the second"), "the body of the commit now selected stays");
  assert.ok(m.texts(m.byId("git-detail")).includes("the subject"));
});

test("AC-D4-READ-1 a message that lands after the repo changed is dropped; a message read that fails or never answers leaves the subject", async () => {
  const m = await mount({ setup: (repo) => { withBody("body one")(repo); repo.put("a.txt", "three\n"); repo.git("commit", "-q", "-a", "-m", "tip", "-m", "tip body"); }, stored: DETAIL_OPEN });
  const [tip, prev] = m.keys("git-rows").filter((k) => /^[0-9a-f]{40}$/.test(k));
  assert.ok(await m.until(() => m.texts(m.byId("git-detail")).includes("tip body")));
  m.answer(isMessageOf(m, prev), { code: 128, stdout: "", stderr: "fatal: bad object\n" }, { once: true });
  m.press("git-rows", prev);
  assert.ok(await m.until(() => m.texts(m.byId("git-detail")).includes("the subject")));
  assert.ok(!m.texts(m.byId("git-detail")).includes("body one"), "no body, no throw");
  m.never(isMessageOf(m, tip), { once: true });
  m.press("git-rows", tip);
  await sleep(150);
  m.draw();
  assert.ok(m.texts(m.byId("git-detail")).includes("tip"), "the subject is drawn while the body never comes");
  const slow = m.hold(isMessageOf(m, prev), { once: true });
  m.press("git-rows", prev);
  assert.ok(await m.until(() => slow.hits.length === 1));
  const other = makeRepo({ files: { "o.txt": "x\n" }, commit: true });
  m.focusOn(other);
  assert.ok(await m.until(() => m.view.read?.state === "ready" && m.view.read.root === other.dir));
  slow.release();
  await sleep(250);
  m.draw();
  assert.ok(!m.texts().includes("body one"), "the first repo's message is not drawn in the other");
});

// ============================== MENU-1: right-click menus ==============================

const claudeAgent = claude({ focused: true });

test("AC-D4-MENU-1 a right press on a commit row opens the menu with Copy hash, Copy short hash, Copy subject, Copy branch name and Send to agent", async () => {
  const m = await mount({ setup: branches, agents: [claudeAgent] });
  const hash = m.repo.git("rev-parse", "main").trim();
  m.secondary("git-rows", hash);
  const menu = m.menu();
  assert.ok(menu, "the popup is opened");
  assert.equal(m.overlay().mod, MOD);
  assert.equal(m.overlay().kind, "popup");
  assert.equal(menu.mod, MOD);
  assert.deepEqual(menu.items.map((i) => i.label).filter((l) => !l.startsWith("Copy branch name")), ["Copy hash", "Copy short hash", "Copy subject", "New branch here…", "New tag here…", "Compare with the selected commit", "Send to agent"]);
  assert.equal(menu.texts[menu.items[0].id], hash);
  assert.equal(menu.texts[menu.items[1].id], hash.slice(0, 7));
  const names = menu.items.filter((i) => i.label.startsWith("Copy branch name")).map((i) => menu.texts[i.id]).sort();
  assert.ok(names.includes("main") && names.includes("origin/main"), names.join(","));
  assert.ok(menu.items.at(-1).disabled === null, "Send works with an agent");
  JSON.stringify(menu);
});

test("AC-D4-MENU-1 Copy branch name: at most 5 rows; none on a commit with no branch", async () => {
  const m = await mount({ setup: (repo) => { for (let i = 0; i < 8; i++) repo.git("branch", `b${i}`); repo.git("checkout", "-q", "--detach"); repo.put("a.txt", "two\n"); repo.git("commit", "-q", "-a", "-m", "no branch here"); } });
  const rows = () => m.menu().items.filter((i) => i.label.startsWith("Copy branch name"));
  const keys = m.keys("git-rows").filter((k) => /^[0-9a-f]{40}$/.test(k));
  m.secondary("git-rows", keys[1]);
  assert.equal(rows().length, 5, "8 branches on the commit, 5 rows");
  m.secondary("git-rows", keys[0]);
  assert.equal(rows().length, 0, "no branch there");
});

test("AC-D4-MENU-1 Send to agent is dimmed with its reason when no agent runs", async () => {
  const m = await mount({ setup: branches });
  m.secondary("git-rows", m.view.selected);
  const send = m.menu().items.find((i) => i.label === "Send to agent");
  assert.match(send.disabled, /agent/i);
});

test("AC-D4-MENU-1 the Send row posts one request; the module runs it once, only while fresh and only for itself", async () => {
  const m = await mount({ setup: branches, agents: [claudeAgent] });
  const hash = m.view.selected;
  m.secondary("git-rows", hash);
  const target = m.menu().target;
  const runs = () => m.k.state.runs.filter(([name]) => name === "pane.focus").length;
  m.post("send", target, { at: Date.now() - 6000 });
  await sleep(100);
  assert.equal(runs(), 0, "a stale request (6 s) runs nothing");
  m.post("send", target, { mod: "sh-files" });
  await sleep(100);
  assert.equal(runs(), 0, "another module's request runs nothing");
  m.post("send", target);
  await sleep(100);
  m.draw();
  assert.equal(runs(), 1);
  assert.ok(m.cx.clipboard.includes(hash));
  m.draw(); m.draw();
  await sleep(100);
  assert.equal(runs(), 1, "the same request never runs twice");
});

// A second view of the module (the full-width copy): its own cx, the same world.
async function second(m) {
  const { default: Module } = await import(new URL("mods/sh-git/main.js", root));
  const cx = m.k.cx();
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  return { view, cx, draw: () => during(cx, (c) => view.render(c)) };
}
const focuses = (m) => m.k.state.runs.filter(([name]) => name === "pane.focus").length;

test("AC-D4-MENU-1 a request found at start never runs (shared() is persisted); a fresh one runs", async () => {
  const m = await mount({ setup: branches, agents: [claudeAgent] });
  m.k.state.shared[MENU_KEY] = { id: "persisted", at: Date.now(), mod: MOD, op: "send", target: { commit: m.view.selected } };
  const v2 = await second(m);
  for (let i = 0; i < 3; i++) { v2.draw(); await sleep(60); }
  assert.equal(focuses(m), 0, "a new view finds the request and leaves it");
  m.post("send", { commit: m.view.selected });
  await sleep(100);
  assert.equal(focuses(m), 1, "a fresh request is run");
});

test("AC-D4-MENU-1 two views of the module run one request once", async () => {
  const m = await mount({ setup: branches, agents: [claudeAgent] });
  const v2 = await second(m);
  v2.draw();
  m.post("send", { commit: m.view.selected });
  for (let i = 0; i < 3; i++) { v2.draw(); m.draw(); await sleep(60); }
  assert.equal(focuses(m), 1);
});

const fileOf = async (m, path) => {
  m.press("git-rows", m.view.selected);
  assert.ok(await m.until(() => m.byId(`git-file-${path}`)), m.texts(m.byId("git-detail") ?? m.tree).join("|"));
  const node = m.byId(`git-file-${path}`);
  const [, handler] = node.calls.find(([n, a]) => n === "on_mouse_down" && a[0] === "right")[1];
  return () => during(m.cx, (c) => handler({ position: { x: 5, y: 5 } }, c));
};

test("AC-D4-MENU-1 a right press on a file of the detail: Copy path, Open in Files, Open in Changes (with changes now)", async () => {
  const m = await mount({ setup: (repo) => { repo.put("a.txt", "two\n"); repo.put("sub dir/\"q\".txt", "x\n"); repo.git("add", "-A"); repo.git("commit", "-q", "-m", "files"); repo.put("a.txt", "three\n"); }, stored: DETAIL_OPEN });
  (await fileOf(m, "a.txt"))();
  const menu = m.menu();
  assert.deepEqual(menu.items.map((i) => i.label), ["Copy path", "Open in Files", "Open in Changes", "History of this file"]);
  assert.equal(menu.texts[menu.items[0].id], `${m.repo.dir}/a.txt`);
  assert.deepEqual(menu.items.map((i) => i.disabled), [null, null, null, null], "a.txt has changes now");
  (await fileOf(m, "sub dir/\"q\".txt"))();
  const clean = m.menu();
  assert.equal(clean.items[2].disabled, "No changes in this file");
  assert.equal(clean.texts[clean.items[0].id], `${m.repo.dir}/sub dir/"q".txt`);
});

test("AC-D4-MENU-1 Open in Files and Open in Changes write one request with an absolute path and show that module", async () => {
  const m = await mount({ setup: (repo) => { repo.put("a.txt", "two\n"); repo.git("commit", "-q", "-a", "-m", "edit"); repo.put("a.txt", "three\n"); }, stored: DETAIL_OPEN });
  (await fileOf(m, "a.txt"))();
  const { target } = m.menu();
  for (const [op, module] of [["open-files", "files"], ["open-changes", "changes"]]) {
    m.k.state.runs.length = 0;
    delete m.k.state.shared[OPEN_KEY];
    m.post(op, target);
    await sleep(100);
    m.draw();
    const req = m.k.state.shared[OPEN_KEY];
    assert.equal(req?.module, module, op);
    assert.equal(req.path, `${m.repo.dir}/a.txt`);
    assert.ok(Number.isFinite(req.at) && typeof req.id === "string");
    assert.ok(m.k.state.runs.some(([n, a]) => n === "layout.select" && a.child === module), `${op} shows ${module}`);
  }
});

test("AC-D4-MENU-1 a path that leaves the repo is never written to a request", async () => {
  const m = await mount({ setup: branches, agents: [claudeAgent] });
  m.post("open-files", { path: "a.txt" });
  await sleep(60);
  m.draw();
  assert.equal(m.k.state.shared[OPEN_KEY]?.path, `${m.repo.dir}/a.txt`, "control: a clean path is written");
  for (const path of ["../outside.txt", "/etc/passwd", "a/../../x", "a\0b", ""]) {
    delete m.k.state.shared[OPEN_KEY];
    m.post("open-files", { path });
    await sleep(60);
    m.draw();
    assert.equal(m.k.state.shared[OPEN_KEY], undefined, JSON.stringify(path));
  }
});

test("AC-D4-MENU-1 a right press on a ref row: Copy name, Show in history, Switch to it… (only a branch); a row that cannot run is dimmed", async () => {
  const m = await mount({ setup: rich, stored: REFS_ONLY });
  assert.ok(await m.until(() => m.keys("git-refs-list").includes("section:tags")));
  m.secondary("git-refs-list", full("new"));
  // The base is origin/main when git knows origin/HEAD (a fetch sets it since git 2.48), else main (R136).
  assert.deepEqual(m.menu().items.map((i) => i.label.replace("origin/main", "main")), ["Copy name", "Show in history", "Compare with main", "Switch to it…", "Delete branch…"]);
  assert.equal(m.menu().texts["copy-name"] ?? Object.values(m.menu().texts)[0], "new");
  assert.equal(m.menu().items[3].disabled, null);
  m.secondary("git-refs-list", full("main"));
  assert.equal(m.menu().items[3].disabled, "Current branch", "the current branch is dimmed with its reason");
  m.secondary("git-refs-list", "refs/tags/v2");
  assert.deepEqual(m.menu().items.map((i) => i.label), ["Copy name", "Show in history"]);
  m.secondary("git-refs-list", "stash@{0}");
  assert.ok(!m.menu().items.some((i) => /Switch/.test(i.label)));
  const opened = m.k.state.overlays.length;
  m.secondary("git-refs-list", "section:tags");
  assert.equal(m.k.state.overlays.length, opened, "a group header opens no menu of refs");
});

test("AC-D4-MENU-1 Show in history selects the commit; Switch to it… opens the card of a switch and writes nothing; each request runs once", async () => {
  const m = await mount({ setup: rich, stored: REFS_ONLY });
  assert.ok(await m.until(() => m.keys("git-refs-list").includes("section:tags")));
  const mark = m.mark();
  m.post("show-history", { key: full("mid") });
  await sleep(100);
  m.draw();
  assert.equal(m.view.selected, m.repo.git("rev-parse", "mid").trim());
  m.post("switch", { key: full("old") });
  await sleep(100);
  m.draw();
  assert.equal(m.view.gate.card?.action, "switch");
  assert.equal(m.view.gate.card.target.full, full("old"));
  assert.equal(m.execs(mark).filter((e) => /switch|checkout/.test(e.git.join(" "))).length, 0, "nothing was written");
  const card = m.view.gate.card;
  m.view.gate.cancel();
  m.draw();
  await sleep(100);
  m.draw();
  assert.equal(m.view.gate.card, null, "the same request does not open it again");
  m.post("switch", { key: full("main") });
  await sleep(100);
  m.draw();
  assert.equal(m.view.gate.card, null, "a branch that cannot be picked opens no card");
  assert.notEqual(card, null);
  m.post("switch", { key: "refs/heads/not-there" });
  m.post("switch", { key: "--detach" });
  await sleep(60);
  m.draw();
  assert.equal(m.view.gate.card, null);
});

test("AC-D4-MENU-1 the popup copy of the module (props().menu) draws the rows only and starts nothing", async () => {
  const k = await b2kit();
  patch(k);
  k.state.props = { menu: { mod: MOD, items: [{ id: "copy-hash", label: "Copy hash", disabled: null, local: true }, { id: "send", label: "Send to agent", disabled: "No agent running", local: false }], target: { commit: "a".repeat(40) }, texts: { "copy-hash": "a".repeat(40) } } };
  const before = k.counts.exec;
  const { default: Module } = await import(new URL("mods/sh-git/main.js", root));
  const cx = k.cx();
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  const tree = during(cx, (c) => view.render(c));
  assert.ok(k.texts(tree).includes("Copy hash") && k.texts(tree).includes("Send to agent"));
  await sleep(100);
  assert.equal(k.counts.exec, before, "no git is run by the popup");
  k.state.props = {};
});

// ============================== WORDS-1 ==============================

test("AC-D4-WORDS-1 every new control has a tooltip or a label in words; the new text fields have radius 4", async () => {
  const m = await mount({ setup: rich, stored: REFS_ONLY });
  assert.ok(await m.until(() => m.keys("git-refs-list").includes("section:tags")));
  const words = (node) => m.texts(node).some((s) => /[A-Za-z]{3,}/.test(s)) || typeof callOf(node, "tooltip")?.[0] === "string";
  assert.ok(words(m.byId("git-branch")));
  assert.ok(words(m.byId("refs")));
  await open(m);
  for (const id of rowIds(m)) assert.ok(words(m.byId(id)), id);
  for (const id of ["git-branches-filter", "git-refs-filter"]) {
    const field = m.byId(id);
    assert.ok(field, `${id} is drawn`);
    assert.ok(m.k.walk(field).some((n) => n.calls.some(([name, a]) => name === "rounded" && a[0] === 4)), `${id} has radius 4`);
    const input = m.k.walk(field).find((n) => n.kind === "input")?.arg;
    assert.ok(input, `${id} holds an Input`);
  }
});
