// D4b live cx (AC-D4-CMP-1, CMP-2, CMP-3, FH-1, FH-2, HUB-1, HUB-2, HUB-3, READ-2, R136-R140): mods/sh-git/main.js on real scratch repos, every
// handler run with a cx that dies when the call returns (tests/support/live-cx.js), every exec recorded. `gh` and the browser are FAKED here:
// no exec of `env ... gh ...` and none of /usr/bin/open ever reaches the machine (the real `gh` is installed on this Mac).
// The spec names few ids and words; the tests assert effects (words drawn, ids, execs, stores). The git reads are matched by the shape of the
// lib builders (ancestorArgs, mergeBaseArgs, countArgs, defaultBranchArgs, commitFilesArgs, fileLogArgs, logArgs: their own words, minus the
// root and the hashes), never by a command named here. TIME: Date.now() is FROZEN in this file and only advance() moves it; no test waits for
// a real second, and a real timeout only ends a test that failed. Contract FIXED HERE for the code author, on top of the D4a header of
// tests/live-cx-git-d4.test.js (which stays true; its file menu rows grow by R139):
//   COMPARE (CMP-1, CMP-3, R136, R140 (1), (2))
//   - `#git-history` has on_mouse_down("left", (e, cx)); its e.modifiers.platform or .shift marks the NEXT on_item_click of `git-rows` on a
//     commit as a compare press (a press with no modifier, or a key that is not a commit, is not). With a commit S selected, a compare press on
//     X (X is not S) compares S with X: S stays the anchor. A compare press on S does nothing at all (no read, nothing drawn). A compare press
//     again on Y (Y is not S) compares S with Y. A plain press, Escape (view.keyDown) or the button #git-compare-close (tooltip in words)
//     ends it; the anchor stays selected. "Uncommitted changes", a stash and a repo with no selected commit cannot start one.
//   - R136 orders the pair (lib orderPair, from ancestorArgs reads). Drawn: in the row of
//     `from` a text "from", in the row of `to` a text "to"; in #git-detail the texts "Comparing <from7> to <to7>" (7-digit hashes), "N commits"
//     or "1 commit" (lib countArgs, from..to), "On separate lines of history" only when the pair is separate, and the files that differ as
//     #git-file-<path> rows (+N −N) read with commitFilesArgs(root, { hash: to, parents: [from] }); a file opens its diff with commitPatchArgs.
//     An answer of an older comparison (ancestry, merge base, count, files) never lands in a newer one.
//   - view.keyDown cmd-c and #git-hint-copy copy the `to` hash; cmd-enter and #git-hint-send send it. R140 (2): on "Nothing to compare" the
//     `to` is the tip of the branch, so copy and send act on it.
//   - R140 (1): a comparison keeps the two commits it was asked with while both exist, also when the branch it came from moves.
//   - the commit menu has the row { id: "compare", label: "Compare with the selected commit" } just before "send" when a commit is selected, it
//     is not the pressed one and no stash shows; its request is { op: "compare", target: <the target of that menu> } (ADR-0010, as D4a).
//   - a branch row of Refs (local or remote) has { id: "compare-base", label: "Compare with <base.name>" } before "switch"; when the row IS the
//     base it is dimmed (a reason in words), with no base: label "Compare with the base branch", disabled "No base branch found". Its request
//     is { op: "compare-base", target: { key } }; the key names the ref by its FULL name (a tag named like a branch is another ref). It shows in
//     #git-detail "What <row name> adds to <base name>" (row name = name of the row: "feat",
//     "origin/feat"), the count, the files; marks "from" on the merge base and "to" on the branch commit when loaded. "Nothing to compare"
//     when the branch adds nothing; /no common commit/i when there is no merge base. The base is read with lib defaultBranchArgs by the poll;
//     the answer of another repo is dropped.
//   FILE HISTORY (FH-1, FH-2, R137, R139, R140 (3), (4), (5))
//   - R139: a file row of the detail has NO button; its right press (on_mouse_down("right"), as D4a) opens the file menu, whose row
//     { id: "history", label: "History of this file" } sits right after "open-changes"; its request is { op: "history", target: <the target of
//     that menu> }. A Files request is
//     shared("slate-herdr.open") = { id, at, module: "git", historyOf: <absolute path> } (fresh: 5 s, run once). The page is read with
//     fileLogArgs(root, <path relative to root>, 301, <loaded>) (LOG_PAGE + 1, as readHistory; the args read loaded + 301 records and the
//     caller drops the first <loaded>, see tests/git-file-log.test.js). While it shows: #git-filelog-bar (in #git-history)
//     with the text "History of <leaf name>", #git-filelog-close (tooltip in words); the list git-rows has the commits of the file and "more" or
//     "end", no "uncommitted" row; a press on a commit selects it, opens the detail, chooses the file by the name it had in that commit and
//     opens its diff. #git-filelog-close and Escape give the whole history back, the selection kept. Words (a toast or drawn text): untracked
//     or never committed: "Git has no history of this file yet"; outside the repo or inside a nested repo: "That file is not in this repo"; the list
//     stays as it was. R140 (3): after the cross, a selected commit the whole history has not loaded gives way to the first commit. R140 (4): a
//     compare press works inside a file history (Escape ends the comparison first, the history at the next press); the arrow keys walk the rows
//     drawn, not the whole history; a commit only the file history loaded shows its detail like any other (also after Load more and a poll).
//   HUB (HUB-1, HUB-2, HUB-3, R138, R140 (6)-(9))
//   - gh runs as exec("env", ghArgs(kind), { cwd: <root>, timeout: 20000 }); repo view first; pr list only when it gave an https repo; no
//     other command (no run list). The root is the root of the repo, whatever folder is focused. A browser
//     press runs exec("/usr/bin/open", [url]). Time is read from Date.now() only (the tests move it); a poll is view.refresh(cx).
//   - #git-pr-line under the pills for the current branch: texts "#N", the title as ONE text, "Draft" for a draft, and "Checks passed" |
//     "Checks failed" | "Checks running" for the state, plus an svg that differs for each state; its press opens the page when the link is the
//     repo's (else it has no press or the press does nothing). In Refs the row of a local branch with a pull request has the same words
//     and svg; its menu has { id: "open-pr", label: "Open pull request #N" } when the link is the repo's.
//   - the first read after the first refresh; then a minute apart, 20 s apart while the last answer said "running"; a failure (no gh, an
//     error, broken JSON, no github repo, a failed `pr list` alone too) waits 10 minutes, and Fetch asks at once; R140 (9): after an error the
//     old pull request marks are gone; R140 (8) hidden = the window not visible, the side panel hidden or another module shown: never; one
//     read at a time; two live copies share it (also when they ask at the same moment).
import "./support/repo-kit.js";
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { makeRepo, cleanTemps, scratchDir } from "./support/repo-kit.js";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";
import { chain, branchy, orphan, shallowClone, fastImport, when, D, body } from "./support/d4b-kit.js";

after(cleanTemps);

const root = new URL("../", import.meta.url);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });
process.env.LC_ALL = "C";
const SECTIONS = "slate-herdr.sections.git";
const MENU_KEY = "slate-herdr.menu";
const OPEN_KEY = "slate-herdr.open";
const MOD = "sh-git";
const REPO_URL = "https://github.com/o/r";

// The clock is FROZEN: Date.now() answers the same number until a test calls advance(ms). Real time (realNow) is for the waits of the tests only.
const realNow = Date.now.bind(Date);
const clock = { now: realNow() };
Date.now = () => clock.now;
const advance = (ms) => { clock.now += ms; };

const base = (cmd) => String(cmd).split("/").pop();
const gitArgs = (cmd, args) => (base(cmd) === "git" ? args : base(cmd) === "env" && args.includes("git") ? args.slice(args.indexOf("git") + 1) : null);
const isGh = (cmd, args) => base(cmd) === "gh" || (base(cmd) === "env" && args.includes("gh") && !args.includes("git"));
const sameArgs = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const logLib = await import(new URL("lib/git-log.js", root));
const fileLib = await import(new URL("lib/git-file-log.js", root)).catch(() => ({}));
const cmpLib = await import(new URL("lib/git-compare.js", root)).catch(() => ({}));

// A git read is known by the words its lib builder gives it (the template made with these stand-ins), not by a command named in a test.
const P = { root: "/stand-in/root", a: "1".repeat(40), b: "2".repeat(40), path: "stand-in.txt", count: 4321, skip: 1234 };
const wordsOf = (args) => (args ?? []).filter((w) => typeof w === "string" && !w.includes(P.root) && !w.includes(P.a) && !w.includes(P.b) && !w.includes(P.path) && !/^\d+$/.test(w) && !/^--skip=\d+$/.test(w) && w !== "-C");
const readLike = (args) => { const words = wordsOf(args); return (cmd, got) => words.length > 0 && base(cmd) === "git" && words.every((w) => got.includes(w)); };
const isAncestry = (cmd, args) => readLike(cmpLib.ancestorArgs(P.root, P.a, P.b))(cmd, args);
const isMergeBase = (cmd, args) => readLike(cmpLib.mergeBaseArgs(P.root, P.a, P.b))(cmd, args) && !isAncestry(cmd, args);
const isCount = readLike(cmpLib.countArgs(P.root, P.a, P.b));
const isOriginHead = readLike(cmpLib.defaultBranchArgs(P.root));
const isFilesRead = readLike(logLib.commitFilesArgs(P.root, { hash: P.b, parents: [P.a] }));
const isFileLog = readLike(fileLib.fileLogArgs?.(P.root, P.path, P.count, P.skip));
const isWholeLog = readLike(logLib.logArgs(P.root, P.count, P.skip));
// A page of the whole history that skips `skip` commits (the skip word is the one logArgs gives).
const isWholePage = (skip) => (cmd, args) => isWholeLog(cmd, args) && !isFileLog(cmd, args) && args.includes(logLib.logArgs(P.root, 1, skip).find((w) => w.startsWith("--skip")));

let patched = false;
const world = { agents: [], visible: true };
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
  s.herdr.window = () => (world.visible === null ? null : { platform: "macos", titlebar: "none", fullscreen: false, visible: world.visible });
}

const layoutOf = (active = "git", modules = ["files", "search", "changes", "git", "vault"], hidden = false) => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden, children: [
      { id: "side-body", type: "stack", active, children: modules.map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});
const record = (over = {}) => ({ v: 1, sizes: { refs: 200 }, collapsed: ["refs"], hidden: [], max: null, before: null, epoch: 0, ...over });
const DETAIL_OPEN = record();
const REFS_ONLY = record({ collapsed: ["detail"] });
const BOTH_OPEN = record({ collapsed: [] });

// ---- the world of a test ----

// What a fake `gh` answers; `mode`: "ok" | "missing" (exit 127) | "throw" (the exec rejects) | "fail" (exit 1) | "broken" (not JSON).
const subOf = (cmd, args) => (base(cmd) === "gh" ? args : args.slice(args.indexOf("gh") + 1)).slice(0, 2).join(" ");
function fakeGh(m, entry) {
  const gh = m.gh, sub = entry.sub;
  if (!["repo view", "pr list"].includes(sub)) gh.stray.push(entry);
  if (gh.mode === "missing") return Promise.resolve({ code: 127, stdout: "", stderr: "env: gh: No such file or directory\n" });
  if (gh.mode === "throw") return Promise.reject(new Error("spawn env ENOENT"));
  if (gh.mode === "fail") return Promise.resolve({ code: 1, stdout: "", stderr: "gh: authentication required\n" });
  if (gh.mode === "broken") return Promise.resolve({ code: 0, stdout: "<<not json", stderr: "" });
  if (sub === "pr list" && gh.prMode === "fail") return Promise.resolve({ code: 1, stdout: "", stderr: "gh: pull requests are not available\n" });
  const body = sub === "repo view" ? { nameWithOwner: gh.name, url: gh.url } : gh.prs;
  return Promise.resolve({ code: 0, stdout: JSON.stringify(body), stderr: "" });
}

async function mount({ setup, stored = DETAIL_OPEN, modules, agents = [], gh = {}, files = {}, commit = false, folder = "" } = {}) {
  errors.length = 0;
  advance(3_600_000);
  world.visible = true;
  const k = await b2kit();
  patch(k);
  world.agents = agents;
  const repo = makeRepo({ files, commit });
  setup?.(repo);
  const m = { k, repo, log: [], hooks: [], opened: [], gh: { mode: "missing", prMode: "ok", name: "o/r", url: REPO_URL, prs: [], log: [], stray: [], ...gh } };
  k.state.exec = (cmd, args = [], opts = {}) => {
    const entry = { cmd, args, opts, git: gitArgs(cmd, args), n: m.log.length };
    m.log.push(entry);
    if (isGh(cmd, args)) { entry.sub = subOf(cmd, args); m.gh.log.push(entry); }
    const real = () => {
      if (isGh(cmd, args)) return fakeGh(m, entry);
      if (cmd === "/usr/bin/open") { m.opened.push(entry); return Promise.resolve({ code: 0, stdout: "", stderr: "" }); }
      return (m.repoOf?.(args) ?? repo).io.exec(cmd, args, opts);
    };
    const hook = m.hooks.find((h) => !h.spent && h.match(cmd, args));
    if (!hook) return real();
    if (hook.once) hook.spent = true;
    hook.hits.push(entry);
    return hook.act(real);
  };
  k.state.readTextFile = repo.io.readTextFile;
  k.state.layout = layoutOf("git", modules);
  if (stored) k.state.shared[SECTIONS] = structuredClone(stored);
  k.world.spaces = [{ id: "s1", active: true, folder: repo.dir }];
  k.world.panes = [];
  // `folder`: a folder below the root is the focused one (the repo is still the one around it).
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: folder ? join(repo.dir, folder) : repo.dir };
  const { default: Module } = await import(new URL("mods/sh-git/main.js", root));
  const cx = k.cx();
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  view.lock.running = null;
  view.lock.checking = null;
  Object.assign(m, { cx, view, tree: null });
  m.draw = () => (m.tree = during(cx, (c) => view.render(c)));
  // The limit is REAL time and only ends a wait that failed; the frozen clock of the module is not read here.
  m.until = async (done, ms = 8000) => {
    const deadline = realNow() + ms;
    for (;;) {
      m.draw();
      if (done(m.tree)) return true;
      if (realNow() > deadline) return false;
      await sleep(30);
    }
  };
  m.byId = (id, tree = m.tree) => k.walk(tree).find((n) => n.nodeId === id) ?? null;
  m.click = (node) => { assert.ok(node?.onClick, "the element to press is drawn and can be pressed"); return during(cx, (c) => node.onClick({ click_count: 1 }, c)); };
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
  m.list = (id) => k.walk(m.tree).find((n) => n.kind === "virtual" && n.nodeId === id) ?? null;
  m.keys = (id) => m.list(id)?.keys ?? [];
  m.row = (id, key) => { const list = m.list(id); const at = list?.keys.indexOf(key) ?? -1; return at < 0 ? null : list.kids[at]; };
  m.press = (id, key) => during(cx, (c) => { const [h] = m.list(id).calls.find(([n]) => n === "on_item_click")[1]; return h(key, c); });
  m.secondary = (id, key, event = { position: { x: 40, y: 60 } }) => {
    const [h] = m.list(id).calls.find(([n]) => n === "on_item_secondary_click")[1];
    return during(cx, (c) => h(key, event, c));
  };
  m.overlay = () => k.state.overlays.at(-1)?.spec ?? null;
  m.menu = () => m.overlay()?.props?.menu ?? null;
  m.post = (op, target, over = {}) => { k.state.shared[MENU_KEY] = { id: `r${Math.random().toString(36).slice(2)}`, at: Date.now(), mod: MOD, op, target, ...over }; m.draw(); };
  m.request = (over) => { k.state.shared[OPEN_KEY] = { id: `q${Math.random().toString(36).slice(2)}`, at: Date.now(), module: "git", ...over }; m.draw(); };
  m.state = () => [repo.snapshot(), repo.head(), repo.git("for-each-ref"), repo.git("branch", "--show-current")];
  m.focusOn = (other) => {
    m.repoOf = (args) => (args.some((a) => String(a).startsWith(other.dir)) ? other : repo);
    k.focus.current = { ...k.focus.current, cwd: other.dir };
    k.world.spaces = [{ id: "s1", active: true, folder: other.dir }];
  };
  m.key = (keystroke) => during(cx, (c) => view.keyDown({ keystroke }, c));
  await m.until((t) => view.read?.state === "ready" && m.byId("git-pill-fetch", t));
  await sleep(150);
  m.draw();
  return m;
}
const test = (name, fn) => nodeTest(name, async (t) => { await fn(t); assert.deepEqual(errors.map((e) => String(e?.message ?? e)).filter((s) => /stale context/i.test(s)), [], "no stale-context error"); });

// ---- helpers of what is drawn ----

const callOf = (node, name) => node?.calls.find(([n]) => n === name)?.[1] ?? null;
const short = (h) => h.slice(0, 7);
const HASH = /^[0-9a-f]{40}$/;
const detailTexts = (m) => m.texts(m.byId("git-detail"));
const comparing = (m, from, to) => detailTexts(m).includes(`Comparing ${short(from)} to ${short(to)}`);
const anyComparing = (t, m) => m.texts(m.byId("git-detail", t)).some((s) => s.startsWith("Comparing "));
const rowTexts = (m, key) => m.texts(m.row("git-rows", key));
const marks = (m) => Object.fromEntries(m.keys("git-rows").filter((k) => HASH.test(k)).map((k) => [k, ["from", "to"].filter((w) => rowTexts(m, k).includes(w))]).filter(([, v]) => v.length));
const commitKeys = (m) => m.keys("git-rows").filter((k) => HASH.test(k));
const said = (m, re, before = new Set()) => [...m.k.state.toasts.map((t) => String(t.title ?? JSON.stringify(t))), ...m.texts().filter((s) => !before.has(s))].some((s) => re.test(s));
const isFilesOf = (m, from, to) => (cmd, args) => base(cmd) === "git" && sameArgs(args, logLib.commitFilesArgs(m.repo.dir, { hash: to, parents: [from] }));
const settle = async (m, ms = 250) => { await sleep(ms); m.draw(); };

// A press of the list with the modifiers the host gives the element around it (on_mouse_down comes first, on_item_click after).
const down = (m, modifiers = {}) => {
  const [, handler] = m.byId("git-history").calls.find(([n, a]) => n === "on_mouse_down" && a[0] === "left")[1];
  const full = { shift: false, control: false, alt: false, platform: false, function: false, ...modifiers };
  during(m.cx, (c) => handler({ button: "left", click_count: 1, position: { x: 5, y: 5 }, modifiers: full }, c));
};
const plain = (m, key) => { down(m); m.press("git-rows", key); m.draw(); };
const cmd = (m, key) => { down(m, { platform: true }); m.press("git-rows", key); m.draw(); };
const shift = (m, key) => { down(m, { shift: true }); m.press("git-rows", key); m.draw(); };
const select = async (m, hash) => {
  plain(m, hash);
  assert.ok(await m.until(() => m.view.selected === hash && m.texts(m.byId("git-detail")).length > 2 && !m.texts(m.byId("git-detail")).includes("Loading…")), `${short(hash)} is selected`);
};
// The count of a comparison lands after the pair does.
const counts = (m, text) => m.until(() => detailTexts(m).includes(text));
const compare = async (m, anchor, other, press = cmd) => {
  await select(m, anchor);
  press(m, other);
  assert.ok(await m.until((t) => anyComparing(t, m)), `a comparison shows: ${detailTexts(m).join("|")}`);
};

const h = {};
const withChain = (repo) => { Object.assign(h, chain(repo)); };
const withBranchy = (repo) => {
  Object.assign(h, branchy(repo));
  const bare = join(repo.base, "origin.git");
  repo.git("init", "-q", "--bare", "-b", "main", bare);
  repo.git("remote", "add", "origin", bare);
  repo.git("push", "-q", "origin", "main", "feat");
  repo.git("fetch", "-q", "origin");
  // git 2.48 and later makes origin/HEAD on a fetch; the tests that want it make it themselves.
  repo.gitCode("remote", "set-head", "origin", "-d");
};

// ============================== CMP-1: compare two commits ==============================

test("AC-D4-CMP-1 a press with cmd on another commit compares: both rows say from and to, the detail says Comparing, the count and the files that differ", async () => {
  const m = await mount({ setup: withChain });
  await compare(m, h.c2, h.c4);
  assert.deepEqual(marks(m), { [h.c2]: ["from"], [h.c4]: ["to"] });
  assert.ok(comparing(m, h.c2, h.c4), detailTexts(m).join("|"));
  assert.ok(await counts(m, "2 commits"), detailTexts(m).join("|"));
  assert.ok(!detailTexts(m).includes("On separate lines of history"));
  assert.ok(await m.until(() => m.byId("git-file-a.txt") && m.byId("git-file-b.txt")), "the files that differ");
  assert.ok(!m.byId("git-file-c.txt"), "c.txt came and went: it does not differ");
  assert.ok(m.texts(m.byId("git-file-a.txt")).includes("+1"), m.texts(m.byId("git-file-a.txt")).join("|"));
  assert.ok(m.texts(m.byId("git-file-b.txt")).some((s) => s === "+1") && m.texts(m.byId("git-file-b.txt")).some((s) => s === "−1"));
  assert.equal(m.execs().filter(({ args }) => sameArgs(args, logLib.commitFilesArgs(m.repo.dir, { hash: h.c4, parents: [h.c2] }))).length >= 1, true, "read with commitFilesArgs of { hash: to, parents: [from] }");
});

test("AC-D4-CMP-1 shift does the same as cmd; a count of one is '1 commit'", async () => {
  const m = await mount({ setup: withChain });
  await compare(m, h.c2, h.c3, shift);
  assert.ok(comparing(m, h.c2, h.c3));
  assert.ok(await counts(m, "1 commit"), detailTexts(m).join("|"));
});

test("AC-D4-CMP-1 the pair is ordered by history, not by the order of the presses: the ancestor is from", async () => {
  const m = await mount({ setup: withChain });
  await compare(m, h.c4, h.c2);
  assert.deepEqual(marks(m), { [h.c2]: ["from"], [h.c4]: ["to"] });
  assert.ok(comparing(m, h.c2, h.c4));
});

test("AC-D4-CMP-1 a file of the comparison opens its diff: the patch of { hash: to, parents: [from] } for that file", async () => {
  const m = await mount({ setup: withChain });
  await compare(m, h.c2, h.c4);
  assert.ok(await m.until(() => m.byId("git-file-a.txt")));
  const mark = m.mark();
  m.click(m.byId("git-file-a.txt"));
  assert.ok(await m.until(() => m.texts(m.byId("git-detail")).includes("l4")), "the added line is drawn");
  const patch = m.execs(mark).find((e) => e.git.includes("-p"));
  assert.ok(patch && sameArgs(patch.args, logLib.commitPatchArgs(m.repo.dir, { hash: h.c4, parents: [h.c2] }, { path: "a.txt", from: null })), JSON.stringify(patch?.args));
});

test("AC-D4-CMP-1 a third press of that kind compares with the first commit again", async () => {
  const m = await mount({ setup: withChain });
  await compare(m, h.c1, h.c3);
  assert.deepEqual(marks(m), { [h.c1]: ["from"], [h.c3]: ["to"] });
  cmd(m, h.c5);
  assert.ok(await m.until(() => comparing(m, h.c1, h.c5)), detailTexts(m).join("|"));
  assert.deepEqual(marks(m), { [h.c1]: ["from"], [h.c5]: ["to"] }, "c3 is out of it");
  assert.ok(await counts(m, "4 commits"), detailTexts(m).join("|"));
});

test("AC-D4-CMP-1 a plain press ends the comparison and selects the commit pressed; Escape and the cross end it and keep the first commit selected", async () => {
  const m = await mount({ setup: withChain });
  await compare(m, h.c2, h.c4);
  plain(m, h.c2);
  assert.ok(await m.until((t) => !anyComparing(t, m) && m.texts(m.byId("git-detail", t)).includes("c2")), "a plain press on the first commit ends it too");
  assert.deepEqual(marks(m), {});
  await compare(m, h.c2, h.c4);
  plain(m, h.c3);
  assert.ok(await m.until((t) => !anyComparing(t, m) && m.view.selected === h.c3));
  assert.deepEqual(marks(m), {});
  assert.ok(await m.until(() => m.texts(m.byId("git-detail")).includes("c3")), "the detail is the commit now");
  await compare(m, h.c2, h.c4);
  assert.ok(await m.until(() => m.byId("git-file-b.txt")), "the comparison has b.txt");
  const stopped = m.cx.stopped;
  m.key("escape");
  assert.ok(m.cx.stopped > stopped, "Escape was used: it goes no further");
  assert.ok(await m.until((t) => !anyComparing(t, m)));
  assert.equal(m.view.selected, h.c2, "the commit the person started from stays");
  assert.deepEqual(marks(m), {});
  assert.ok(await m.until(() => m.texts(m.byId("git-detail")).includes("c2")));
  assert.ok(await m.until(() => m.byId("git-file-a.txt") && !m.byId("git-file-b.txt")), "the files of the first commit are back, not the files of the comparison");
  await compare(m, h.c2, h.c4);
  const close = m.byId("git-compare-close");
  assert.equal(typeof callOf(close, "tooltip")?.[0], "string", "the cross has its words");
  m.click(close);
  assert.ok(await m.until((t) => !anyComparing(t, m)));
  assert.equal(m.view.selected, h.c2);
});

test("AC-D4-CMP-1 Escape with no comparison does nothing; a press on the commit that is selected does nothing: no read, nothing new drawn", async () => {
  const m = await mount({ setup: withChain });
  await select(m, h.c3);
  const mark = m.mark(), before = m.texts(m.byId("git-detail")).join("|"), stopped = m.cx.stopped;
  m.key("escape");
  assert.equal(m.cx.stopped, stopped, "Escape with nothing to end is left for the others");
  cmd(m, h.c3);
  shift(m, h.c3);
  await settle(m);
  assert.equal(m.view.selected, h.c3);
  assert.equal(m.texts(m.byId("git-detail")).join("|"), before);
  assert.equal(m.execs(mark).length, 0, "nothing was read");
});

test("AC-D4-CMP-1 in a comparison a press on the first commit does nothing; the pair stays", async () => {
  const m = await mount({ setup: withChain });
  await compare(m, h.c1, h.c3);
  await settle(m);
  const mark = m.mark();
  cmd(m, h.c1);
  await settle(m);
  assert.ok(comparing(m, h.c1, h.c3));
  assert.deepEqual(marks(m), { [h.c1]: ["from"], [h.c3]: ["to"] });
  assert.equal(m.execs(mark).length, 0);
});

test("AC-D4-CMP-1 the modifier of one press never leaks into the next: a plain press after a cmd press is plain, also with no mouse down at all", async () => {
  const m = await mount({ setup: withChain });
  await select(m, h.c2);
  down(m, { platform: true });
  down(m, {});
  m.press("git-rows", h.c4);
  m.draw();
  assert.ok(await m.until(() => m.view.selected === h.c4), "a cmd that was let go before the press does not compare");
  assert.ok(!detailTexts(m).some((s) => s.startsWith("Comparing ")));
  await compare(m, h.c4, h.c2);
  m.press("git-rows", h.c5);
  m.draw();
  assert.ok(await m.until((t) => !anyComparing(t, m) && m.view.selected === h.c5), "a press with no mouse down before it (the keyboard) is plain");
  down(m, { platform: true });
  m.press("git-rows", "end");
  m.press("git-rows", "end");
  plain(m, h.c3);
  assert.ok(await m.until(() => m.view.selected === h.c3 && !anyComparing(m.tree, m)));
});

test("AC-D4-CMP-3 Uncommitted changes cannot be part of a comparison, and a press with cmd on it starts nothing", async () => {
  const m = await mount({ setup: (repo) => { withChain(repo); repo.put("a.txt", "dirty\n"); } });
  assert.equal(m.keys("git-rows")[0], "uncommitted");
  await select(m, h.c3);
  const mark = m.mark();
  cmd(m, "uncommitted");
  await settle(m);
  assert.ok(!anyComparing(m.tree, m));
  assert.equal(m.view.selected, h.c3);
  assert.equal(m.execs(mark).filter((e) => isFilesRead(e.cmd, e.args) || isMergeBase(e.cmd, e.args) || isAncestry(e.cmd, e.args)).length, 0);
  assert.deepEqual(marks(m), {});
  await compare(m, h.c1, h.c3);
  assert.ok(!Object.keys(marks(m)).includes("uncommitted") && !m.texts(m.row("git-rows", "uncommitted")).some((s) => s === "from" || s === "to"));
});

test("AC-D4-CMP-3 a stash cannot be part of a comparison: with a stash in the detail a press with cmd starts nothing", async () => {
  const m = await mount({ setup: (repo) => { withChain(repo); repo.put("a.txt", "wip\n"); repo.git("stash", "push", "-m", "wip"); }, stored: BOTH_OPEN });
  assert.ok(await m.until(() => m.keys("git-refs-list").includes("stash@{0}")));
  m.press("git-refs-list", "stash@{0}");
  assert.ok(await m.until(() => m.texts(m.byId("git-detail")).some((s) => s.includes("wip"))));
  cmd(m, h.c2);
  await settle(m);
  assert.ok(!anyComparing(m.tree, m), "no comparison with a stash in it");
  assert.deepEqual(marks(m), {});
});

test("AC-D4-CMP-3 a poll keeps the comparison while both commits are there; a poll while its files are on their way keeps it too", async () => {
  const m = await mount({ setup: withChain });
  const slow = m.hold(isFilesOf(m, h.c2, h.c4), { once: true });
  await select(m, h.c2);
  cmd(m, h.c4);
  assert.ok(await m.until(() => slow.hits.length === 1));
  await m.view.refresh(m.cx);
  m.draw();
  assert.ok(comparing(m, h.c2, h.c4), "the poll keeps it");
  slow.release();
  assert.ok(await m.until(() => m.byId("git-file-a.txt")), "the files come after the poll");
  await m.view.refresh(m.cx);
  await m.view.refresh(m.cx);
  m.draw();
  assert.ok(comparing(m, h.c2, h.c4) && m.byId("git-file-a.txt"));
  assert.deepEqual(marks(m), { [h.c2]: ["from"], [h.c4]: ["to"] });
});

test("AC-D4-CMP-3 a commit of the comparison that is gone after a poll ends it, the second one or the first one, with no error and no read of the gone commit", async () => {
  const m = await mount({ setup: withChain });
  await compare(m, h.c2, h.c4);
  assert.ok(await m.until(() => m.byId("git-file-b.txt")), "the comparison has b.txt");
  m.repo.git("reset", "-q", "--hard", h.c3);
  await m.view.refresh(m.cx);
  m.draw();
  assert.ok(await m.until((t) => !anyComparing(t, m)), "c4 is gone");
  assert.deepEqual(commitKeys(m), [h.c3, h.c2, h.c1]);
  assert.equal(m.view.selected, h.c2, "the first commit stays selected");
  assert.deepEqual(marks(m), {});
  assert.ok(await m.until(() => m.byId("git-file-a.txt") && !m.byId("git-file-b.txt")), "the detail is the first commit again, not the files of the comparison");
  const m2 = await mount({ setup: withChain });
  await compare(m2, h.c4, h.c2);
  m2.repo.git("reset", "-q", "--hard", h.c3);
  const mark = m2.mark();
  await m2.view.refresh(m2.cx);
  assert.ok(await m2.until((t) => !anyComparing(t, m2) && m2.view.selected !== h.c4), "the selected commit is gone too");
  assert.ok(commitKeys(m2).includes(m2.view.selected), "something that exists is selected now");
  assert.equal(m2.execs(mark).filter((e) => e.git.includes(h.c4)).length, 0, "nothing reads the gone commit");
});

test("AC-D4-CMP-3 another repo ends the comparison, and so does a lost repo", async () => {
  const m = await mount({ setup: withChain });
  const other = makeRepo({ files: { "o.txt": "x\n" }, commit: true });
  await compare(m, h.c2, h.c4);
  m.focusOn(other);
  m.draw();
  assert.ok(!anyComparing(m.tree, m), "at once, before the other repo was read");
  assert.ok(await m.until(() => m.view.read?.state === "ready" && m.view.read.root === other.dir));
  assert.ok(!anyComparing(m.tree, m));
  m.focusOn(m.repo);
  assert.ok(await m.until(() => m.view.read?.root === m.repo.dir));
  assert.ok(!anyComparing(m.tree, m), "it does not come back");
});

test("AC-D4-CMP-3 copy and send act on the `to` commit, whichever commit was pressed first; the hint buttons too", async () => {
  const agent = { address: "t1", pane: "p1", space: "s1", status: "idle", focused: true, program: { key: "claude", name: "claude" } };
  const m = await mount({ setup: withChain, agents: [agent] });
  for (const [first, second] of [[h.c2, h.c4], [h.c4, h.c2]]) {
    await compare(m, first, second);
    m.cx.clipboard.length = 0;
    m.key("cmd-c");
    assert.deepEqual(m.cx.clipboard, [h.c4], "the `to` commit");
    m.cx.clipboard.length = 0;
    m.click(m.byId("git-hint-copy"));
    assert.deepEqual(m.cx.clipboard, [h.c4]);
    if (first === h.c2) {
      m.cx.clipboard.length = 0;
      m.k.state.runs.length = 0;
      m.key("cmd-enter");
      await settle(m);
      assert.ok(m.cx.clipboard.includes(h.c4) && !m.cx.clipboard.includes(h.c2), JSON.stringify(m.cx.clipboard));
      assert.ok(m.k.state.runs.some(([name]) => name === "pane.focus"), "sent to the agent");
    }
    m.key("escape");
  }
});

test("AC-D4-CMP-1 two commits on separate lines: the older by date is from, and the detail says On separate lines of history", async () => {
  const m = await mount({ setup: (repo) => { Object.assign(h, branchy(repo)); } });
  await compare(m, h.f2, h.c5);
  assert.deepEqual(marks(m), { [h.c5]: ["from"], [h.f2]: ["to"] }, "c5 (Jan 5) is older than f2 (Jan 11)");
  assert.ok(detailTexts(m).includes("On separate lines of history"), detailTexts(m).join("|"));
  assert.ok(comparing(m, h.c5, h.f2));
  assert.ok(await counts(m, "2 commits"), "f1 and f2 are what f2 has and c5 has not");
});

test("AC-D4-CMP-1 unrelated histories: two roots compare, as separate lines, with the files of both", async () => {
  const m = await mount({ setup: (repo) => { Object.assign(h, branchy(repo)); h.lone = orphan(repo); } });
  await compare(m, h.lone, h.c5);
  assert.ok(detailTexts(m).includes("On separate lines of history"));
  assert.ok(comparing(m, h.c5, h.lone), "c5 is older");
  assert.ok(await m.until(() => m.byId("git-file-lone.txt") && m.byId("git-file-a.txt")), detailTexts(m).join("|"));
});

test("AC-D4-CMP-1 a detached HEAD compares like any other", async () => {
  const m = await mount({ setup: (repo) => { withChain(repo); repo.git("checkout", "-q", "--detach", h.c4); } });
  assert.match(m.texts(m.byId("git-branch")).join(" "), /detached at/);
  await compare(m, h.c1, h.c3);
  assert.ok(comparing(m, h.c1, h.c3));
  assert.ok(await m.until(() => m.byId("git-file-a.txt")));
});

test("AC-D4-CMP-1 an ancestry read that never answers leaves the person free: another press works, and a later comparison works", async () => {
  const m = await mount({ setup: withChain });
  await select(m, h.c1);
  m.never(isAncestry, { once: true });
  cmd(m, h.c3);
  await settle(m, 300);
  plain(m, h.c2);
  assert.ok(await m.until(() => m.view.selected === h.c2 && m.texts(m.byId("git-detail")).includes("c2")));
  assert.ok(!anyComparing(m.tree, m));
  cmd(m, h.c4);
  assert.ok(await m.until((t) => anyComparing(t, m)));
  assert.ok(comparing(m, h.c2, h.c4));
});

test("AC-D4-CMP-1 a late answer of a comparison that is over is dropped: the files of the old pair never replace the commit pressed since", async () => {
  const m = await mount({ setup: withChain });
  const slow = m.hold(isFilesOf(m, h.c1, h.c4), { once: true });
  await select(m, h.c1);
  cmd(m, h.c4);
  assert.ok(await m.until(() => slow.hits.length === 1));
  plain(m, h.c5);
  assert.ok(await m.until(() => m.view.selected === h.c5 && m.byId("git-file-a.txt")), "the files of c5");
  slow.release();
  await settle(m, 300);
  assert.ok(!anyComparing(m.tree, m));
  assert.ok(!m.byId("git-file-b.txt"), "c5 has a.txt only: the files of the old pair are not drawn");
  assert.ok(m.texts(m.byId("git-detail")).includes("c5"));
});

test("AC-D4-CMP-1 a late count of an old pair never replaces the count of the new one", async () => {
  const m = await mount({ setup: withChain });
  await select(m, h.c1);
  const slow = m.hold(isCount, { once: true });
  cmd(m, h.c2);
  assert.ok(await m.until(() => slow.hits.length === 1));
  cmd(m, h.c4);
  assert.ok(await m.until(() => comparing(m, h.c1, h.c4) && detailTexts(m).includes("3 commits")), detailTexts(m).join("|"));
  slow.release();
  await settle(m, 300);
  assert.ok(detailTexts(m).includes("3 commits") && !detailTexts(m).includes("1 commit"), detailTexts(m).join("|"));
});

test("AC-D4-CMP-3 a Load more that runs while a comparison stands: a poll comes meanwhile, and the comparison and the pages stay", async () => {
  const m = await mount({ setup: (repo) => { big(repo); h.top = repo.git("rev-parse", "main").trim(); h.next = repo.git("rev-parse", "main~1").trim(); } });
  await compare(m, h.next, h.top);
  assert.deepEqual(commitKeys(m).length, 300);
  const slow = m.hold(isWholePage(300), { once: true });
  m.press("git-rows", "more");
  assert.ok(await m.until(() => slow.hits.length === 1));
  await m.view.refresh(m.cx);
  m.draw();
  assert.ok(comparing(m, h.next, h.top), "the poll keeps the comparison");
  slow.release();
  assert.ok(await m.until(() => commitKeys(m).length === 332), `${commitKeys(m).length} commits`);
  assert.ok(comparing(m, h.next, h.top));
  assert.equal(new Set(commitKeys(m)).size, 332, "no commit twice");
});

test("AC-D4-CMP-1 the menu of a commit has Compare with the selected commit before Send; not on the commit that is selected; its request compares", async () => {
  const m = await mount({ setup: withChain, agents: [{ address: "t1", pane: "p1", space: "s1", status: "idle", focused: true, program: { key: "claude", name: "claude" } }] });
  await select(m, h.c2);
  m.secondary("git-rows", h.c4);
  const labels = m.menu().items.map((i) => i.label);
  assert.ok(labels.includes("Compare with the selected commit"), labels.join("|"));
  assert.equal(labels.at(-1), "Send to agent");
  assert.equal(labels.indexOf("Compare with the selected commit"), labels.length - 2, "just before Send");
  const row = m.menu().items.find((i) => i.id === "compare");
  assert.deepEqual([row.disabled, row.local], [null, false]);
  m.secondary("git-rows", h.c2);
  assert.ok(!m.menu().items.some((i) => i.id === "compare"), "the selected commit is not compared with itself");
  m.secondary("git-rows", h.c4);
  const mark = m.mark();
  m.post("compare", m.menu().target);
  assert.ok(await m.until(() => comparing(m, h.c2, h.c4)), detailTexts(m).join("|"));
  assert.deepEqual(marks(m), { [h.c2]: ["from"], [h.c4]: ["to"] });
  await settle(m);
  m.draw(); m.draw();
  await sleep(100);
  const reads = m.execs(mark).filter((e) => sameArgs(e.git, logLib.commitFilesArgs(m.repo.dir, { hash: h.c4, parents: [h.c2] })));
  assert.equal(reads.length, 1, "the request runs once");
  m.key("escape");
  assert.ok(await m.until((t) => !anyComparing(t, m)));
  await settle(m);
  assert.ok(!anyComparing(m.tree, m), "and does not run again");
});

test("AC-D4-CMP-1 a stale menu request, another module's, and one for another repo compare nothing", async () => {
  const m = await mount({ setup: withChain });
  await select(m, h.c2);
  m.secondary("git-rows", h.c4);
  const target = m.menu().target;
  m.post("compare", target, { at: Date.now() - 6000 });
  m.post("compare", target, { mod: "sh-files" });
  m.post("compare", { ...target, root: "/somewhere/else" });
  m.post("compare", { ...target, commit: "--evil" });
  m.post("compare", { ...target, commit: "f".repeat(40) });
  await settle(m, 300);
  assert.ok(!anyComparing(m.tree, m));
});

// A second copy of the module with its own cx over the world of `m` (the full width view).
async function copyOf(m) {
  const { default: Module } = await import(new URL("mods/sh-git/main.js", root));
  const cx = m.k.cx();
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  const c = { cx, view: new Module(), tree: null };
  during(cx, (x) => c.view.init({}, x));
  c.draw = () => (c.tree = during(cx, (x) => c.view.render(x)));
  c.until = async (done, ms = 8000) => { for (const end = realNow() + ms; realNow() < end; await sleep(25)) { c.draw(); if (done()) return true; } return false; };
  c.ready = () => c.until(() => c.view.read?.state === "ready" && c.view.selected);
  c.byId = (id) => m.k.walk(c.tree).find((n) => n.nodeId === id) ?? null;
  c.list = (id) => m.k.walk(c.tree).find((n) => n.kind === "virtual" && n.nodeId === id);
  c.keys = (id) => c.list(id)?.keys ?? [];
  c.texts = (id) => m.k.texts(c.byId(id));
  c.click = (id) => { const node = c.byId(id); assert.ok(node?.onClick, `${id} can be pressed`); during(cx, (x) => node.onClick({ click_count: 1 }, x)); };
  return c;
}

test("AC-D4-CMP-1 two live copies: the copy that opened the menu is the one that compares, whichever copy draws first; the other shows no comparison", async () => {
  const m = await mount({ setup: withChain });
  const b = await copyOf(m);
  assert.ok(await b.ready());
  await select(m, h.c2);
  m.secondary("git-rows", h.c4);
  const mark = m.mark();
  m.post("compare", m.menu().target);
  for (let i = 0; i < 4; i++) { b.draw(); await sleep(60); }
  m.draw();
  assert.ok(await m.until(() => comparing(m, h.c2, h.c4)));
  b.draw();
  assert.ok(!b.texts("git-detail").some((s) => s.startsWith("Comparing ")), "the other copy shows nothing");
  assert.equal(m.execs(mark).filter((e) => sameArgs(e.git, logLib.commitFilesArgs(m.repo.dir, { hash: h.c4, parents: [h.c2] }))).length, 1, "read once");
});

test("AC-D4-CMP-1 two live copies: a press with cmd in one copy compares in that copy only", async () => {
  const m = await mount({ setup: withChain });
  const b = await copyOf(m);
  assert.ok(await b.ready());
  await compare(m, h.c1, h.c3);
  for (let i = 0; i < 3; i++) { b.draw(); await sleep(50); }
  assert.ok(!b.texts("git-detail").some((s) => s.startsWith("Comparing ")));
  assert.ok(comparing(m, h.c1, h.c3));
});

// ============================== CMP-2: a branch against its base ==============================

const BRANCH = (name) => `refs/heads/${name}`;
const REMOTE = (name) => `refs/remotes/origin/${name}`;
const baseWords = (m, branch, onto) => `What ${branch} adds to ${onto}`;
// Refs is open: the poll reads the stashes and the base of the branches; twice, so that both have landed.
const openRefs = async (m) => { await m.view.refresh(m.cx); assert.ok(await m.until(() => m.keys("git-refs-list").length > 0)); await m.view.refresh(m.cx); m.draw(); };

test("AC-D4-CMP-2 a branch row has Compare with <base> before Switch; the base row has it dimmed with a reason; a tag and a stash have none", async () => {
  const m = await mount({ setup: (repo) => { withBranchy(repo); repo.git("tag", "t1", h.c2); }, stored: REFS_ONLY });
  await openRefs(m);
  m.secondary("git-refs-list", BRANCH("feat"));
  assert.deepEqual(m.menu().items.map((i) => i.label), ["Copy name", "Show in history", "Compare with main", "Switch to it…", "Delete branch…"]);
  const row = m.menu().items.find((i) => i.id === "compare-base");
  assert.deepEqual([row.disabled, row.local], [null, false]);
  m.secondary("git-refs-list", BRANCH("main"));
  const own = m.menu().items.find((i) => i.id === "compare-base");
  assert.ok(typeof own.disabled === "string" && own.disabled.length > 3, "the base itself is dimmed with its words");
  assert.equal(m.menu().items.at(-1).disabled, "Current branch", "Switch is still the last row");
  m.secondary("git-refs-list", REMOTE("feat"));
  assert.ok(m.menu().items.some((i) => i.id === "compare-base" && i.label === "Compare with main"), "a remote branch too");
  m.secondary("git-refs-list", "refs/tags/t1");
  assert.deepEqual(m.menu().items.map((i) => i.label), ["Copy name", "Show in history"]);
});

test("AC-D4-CMP-2 Compare with the base shows what the branch adds since the merge base: the words, the count, the files, from and to", async () => {
  const m = await mount({ setup: withBranchy, stored: BOTH_OPEN });
  await openRefs(m);
  m.secondary("git-refs-list", BRANCH("feat"));
  const mark = m.mark();
  m.post("compare-base", m.menu().target);
  assert.ok(await m.until(() => detailTexts(m).includes(baseWords(m, "feat", "main"))), detailTexts(m).join("|"));
  assert.ok(await counts(m, "2 commits"), detailTexts(m).join("|"));
  assert.ok(await m.until(() => m.byId("git-file-f.txt")), "what feat adds");
  assert.ok(!m.byId("git-file-a.txt") && !m.byId("git-file-b.txt"), "not what main did meanwhile");
  assert.deepEqual(marks(m), { [h.c3]: ["from"], [h.f2]: ["to"] });
  assert.ok(m.execs(mark).some((e) => sameArgs(e.git, logLib.commitFilesArgs(m.repo.dir, { hash: h.f2, parents: [h.c3] }))), "from the merge base");
  m.click(m.byId("git-file-f.txt"));
  assert.ok(await m.until(() => m.texts(m.byId("git-detail")).includes("f2")), "a file opens its diff");
  m.key("escape");
  assert.ok(await m.until(() => !detailTexts(m).includes(baseWords(m, "feat", "main"))));
  assert.deepEqual(marks(m), {});
});

test("AC-D4-CMP-2 a remote branch is compared by its own name; the same words with the remote's name", async () => {
  const m = await mount({ setup: (repo) => { withBranchy(repo); repo.git("branch", "-q", "-D", "feat"); }, stored: BOTH_OPEN });
  await openRefs(m);
  m.press("git-refs-list", "section:remote:origin");
  m.draw();
  m.secondary("git-refs-list", REMOTE("feat"));
  m.post("compare-base", m.menu().target);
  assert.ok(await m.until(() => detailTexts(m).includes(baseWords(m, "origin/feat", "main"))), detailTexts(m).join("|"));
  assert.ok(await m.until(() => m.byId("git-file-f.txt")));
});

test("AC-D4-CMP-2 a branch with nothing to add says Nothing to compare; no files, no Comparing", async () => {
  const m = await mount({ setup: (repo) => { withBranchy(repo); repo.git("branch", "old", h.c2); repo.git("branch", "same", "main"); }, stored: BOTH_OPEN });
  await openRefs(m);
  for (const name of ["old", "same"]) {
    m.secondary("git-refs-list", BRANCH(name));
    m.post("compare-base", m.menu().target);
    assert.ok(await m.until(() => detailTexts(m).includes("Nothing to compare")), `${name}: ${detailTexts(m).join("|")}`);
    assert.ok(!anyComparing(m.tree, m));
    assert.deepEqual(m.k.walk(m.byId("git-detail")).map((n) => n.nodeId).filter((id) => String(id).startsWith("git-file-")), []);
    m.key("escape");
    assert.ok(await m.until(() => !detailTexts(m).includes("Nothing to compare")), "Escape ends it");
  }
});

test("AC-D4-CMP-2 no common commit says so in words: an orphan branch, and a shallow clone that cut the base away", async () => {
  const m = await mount({ setup: (repo) => { withBranchy(repo); h.lone = orphan(repo); }, stored: BOTH_OPEN });
  await openRefs(m);
  m.secondary("git-refs-list", BRANCH("lone"));
  m.post("compare-base", m.menu().target);
  assert.ok(await m.until(() => detailTexts(m).some((s) => /no common commit/i.test(s))), detailTexts(m).join("|"));
  assert.ok(!anyComparing(m.tree, m));
  const clone = shallowClone(m.repo, 1, { all: true });
  const other = { dir: clone, io: m.repo.io };
  m.focusOn(other);
  assert.ok(await m.until(() => m.view.read?.state === "ready" && m.view.read.root === clone));
  await openRefs(m);
  m.press("git-refs-list", "section:remote:origin");
  m.draw();
  m.secondary("git-refs-list", REMOTE("feat"));
  m.post("compare-base", m.menu().target);
  assert.ok(await m.until(() => detailTexts(m).some((s) => /no common commit/i.test(s))), detailTexts(m).join("|"));
});

test("AC-D4-CMP-2 the base is the branch origin/HEAD points to, before a local main", async () => {
  const m = await mount({ setup: (repo) => {
    withBranchy(repo);
    repo.git("update-ref", REMOTE("develop"), h.c2);
    repo.git("symbolic-ref", "refs/remotes/origin/HEAD", REMOTE("develop"));
  }, stored: BOTH_OPEN });
  await openRefs(m);
  m.secondary("git-refs-list", BRANCH("feat"));
  assert.ok(m.menu().items.some((i) => i.label === "Compare with origin/develop"), m.menu().items.map((i) => i.label).join("|"));
  m.post("compare-base", m.menu().target);
  assert.ok(await m.until(() => detailTexts(m).includes(baseWords(m, "feat", "origin/develop"))), detailTexts(m).join("|"));
  assert.ok(await counts(m, "3 commits"), "c3, f1 and f2 since c2");
});

test("AC-D4-CMP-2 with no main or master there is no base: the row is dimmed with No base branch found and does nothing", async () => {
  const m = await mount({ setup: (repo) => { withBranchy(repo); repo.git("branch", "-m", "main", "trunk"); repo.git("update-ref", "-d", REMOTE("main")); }, stored: BOTH_OPEN });
  await openRefs(m);
  m.secondary("git-refs-list", BRANCH("feat"));
  const row = m.menu().items.find((i) => i.id === "compare-base");
  assert.equal(row.label, "Compare with the base branch");
  assert.equal(row.disabled, "No base branch found");
  m.post("compare-base", m.menu().target);
  await settle(m, 300);
  assert.ok(!detailTexts(m).some((s) => /^What |Nothing to compare|no common/i.test(s)));
});

test("AC-D4-CMP-2 a branch name with quotes, a semicolon, $( ) and unicode is taken literally", async () => {
  const name = "q\"uote;$(touch-x)`y`é";
  const m = await mount({ setup: (repo) => { withBranchy(repo); repo.git("branch", name, h.f2); }, stored: BOTH_OPEN });
  await openRefs(m);
  m.secondary("git-refs-list", BRANCH(name));
  m.post("compare-base", m.menu().target);
  assert.ok(await m.until(() => detailTexts(m).includes(baseWords(m, name, "main"))), detailTexts(m).join("|"));
  assert.equal(m.repo.exists("x"), false);
});

test("AC-D4-CMP-2 a request for a branch that is not there, whose key is a flag, or that is a tag, compares nothing", async () => {
  const m = await mount({ setup: (repo) => { withBranchy(repo); repo.git("tag", "t1", h.f2); }, stored: BOTH_OPEN });
  await openRefs(m);
  m.secondary("git-refs-list", BRANCH("feat"));
  const target = m.menu().target;
  const mark = m.mark();
  for (const key of ["refs/heads/not-there", "--detach", "", null, 7, "refs/tags/x", "refs/tags/t1"]) m.post("compare-base", { ...target, key });
  await settle(m, 300);
  assert.ok(!detailTexts(m).some((s) => s.startsWith("What ")));
  assert.equal(m.execs(mark).filter((e) => isFilesRead(e.cmd, e.args)).length, 0);
});

test("AC-D4-CMP-2 a poll keeps the branch comparison, its files and its marks", async () => {
  const m = await mount({ setup: withBranchy, stored: BOTH_OPEN });
  await openRefs(m);
  m.secondary("git-refs-list", BRANCH("feat"));
  m.post("compare-base", m.menu().target);
  assert.ok(await m.until(() => detailTexts(m).includes(baseWords(m, "feat", "main")) && m.byId("git-file-f.txt")));
  await m.view.refresh(m.cx);
  await m.view.refresh(m.cx);
  m.draw();
  assert.ok(detailTexts(m).includes(baseWords(m, "feat", "main")) && m.byId("git-file-f.txt"));
  assert.deepEqual(marks(m), { [h.c3]: ["from"], [h.f2]: ["to"] });
});

test("AC-D4-READ-2 the reads of a comparison carry --no-optional-locks, start in no render and write nothing in the repo", async () => {
  const m = await mount({ setup: withBranchy, stored: BOTH_OPEN });
  await openRefs(m);
  const before = m.state();
  const mark = m.mark();
  await compare(m, h.c1, h.c4);
  m.secondary("git-refs-list", BRANCH("feat"));
  m.post("compare-base", m.menu().target);
  assert.ok(await m.until(() => detailTexts(m).includes(baseWords(m, "feat", "main"))));
  await m.view.refresh(m.cx);
  const mine = m.execs(mark).filter((e) => isAncestry(e.cmd, e.args) || isMergeBase(e.cmd, e.args) || isCount(e.cmd, e.args) || isOriginHead(e.cmd, e.args));
  assert.ok(mine.length >= 3, "the reads were made");
  for (const e of mine) assert.equal(e.git[0], "--no-optional-locks", JSON.stringify(e.git));
  const quiet = m.mark();
  for (let i = 0; i < 6; i++) m.draw();
  await sleep(100);
  assert.equal(m.execs(quiet).length, 0, "a render reads nothing");
  assert.deepEqual(m.state(), before, "the repo is as it was");
});

// ============================== FH: the history of one file ==============================

const TEN = "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n";
// h1 a.txt + b.txt; h2 b.txt; h3 a.txt (+ "from-h3"); h4 a.txt renamed z.txt; h5 z.txt (+ "from-h5"); h6 b.txt.
function withFiles(repo) {
  const put = (n, path, text, msg) => { repo.put(path, text); repo.git("add", "-A"); when(D(n), () => repo.git("commit", "-q", "-m", msg)); h[`h${n}`] = repo.head(); };
  repo.put("b.txt", "b1\n");
  put(1, "a.txt", TEN, "h1");
  put(2, "b.txt", "b1\nb2\n", "h2");
  put(3, "a.txt", `${TEN}from-h3\n`, "h3");
  repo.git("mv", "a.txt", "z.txt");
  when(D(4), () => repo.git("commit", "-q", "-m", "h4")); h.h4 = repo.head();
  put(5, "z.txt", `${TEN}from-h3\nfrom-h5\n`, "h5");
  put(6, "b.txt", "b1\nb2\nb6\n", "h6");
}
const WHOLE = () => [h.h6, h.h5, h.h4, h.h3, h.h2, h.h1];
const ZLOG = () => [h.h5, h.h4, h.h3, h.h1];
const barOf = (m) => m.byId("git-filelog-bar");
const inFileHistory = (m) => Boolean(barOf(m));
// R139: the right press of a file of the detail opens its menu (as in D4a); the row `history` posts the request that is run from a task.
const fileMenuOf = async (m, path) => {
  assert.ok(await m.until(() => m.byId(`git-file-${path}`)), `a row for ${path}: ${detailTexts(m).join("|")}`);
  const [, handler] = m.byId(`git-file-${path}`).calls.find(([n, a]) => n === "on_mouse_down" && a[0] === "right")[1];
  during(m.cx, (c) => handler({ position: { x: 5, y: 5 } }, c));
  return m.menu();
};
const startHistory = async (m, commit, path) => {
  await select(m, commit);
  const menu = await fileMenuOf(m, path);
  m.post("history", menu.target);
  assert.ok(await m.until(() => inFileHistory(m)), "the bar shows");
};
const asArgs = (m, path, count, skip) => fileLib.fileLogArgs(m.repo.dir, path, count, skip);

test("AC-D4-FH-1 History of this file on a file of the detail: the bar, only the commits that touched it newest first through the rename, a ✕", async () => {
  const m = await mount({ setup: withFiles });
  assert.deepEqual(commitKeys(m), WHOLE());
  await select(m, h.h5);
  assert.ok(!m.k.walk(m.byId("git-detail")).some((n) => String(n.nodeId ?? "").startsWith("git-file-history")), "R139: no button on the file rows");
  const menu = await fileMenuOf(m, "z.txt");
  const ids = menu.items.map((i) => i.id);
  assert.equal(ids[ids.indexOf("open-changes") + 1], "history", "the row History of this file, right after Open in Changes");
  const row = menu.items.find((i) => i.id === "history");
  assert.deepEqual([row.label, row.disabled ?? null, row.local], ["History of this file", null, false]);
  const mark = m.mark();
  m.post("history", menu.target);
  assert.ok(await m.until(() => inFileHistory(m)));
  assert.ok(m.texts(barOf(m)).includes("History of z.txt"), m.texts(barOf(m)).join("|"));
  assert.equal(typeof callOf(m.byId("git-filelog-close"), "tooltip")?.[0], "string");
  assert.deepEqual(commitKeys(m), ZLOG());
  assert.deepEqual(m.keys("git-rows").slice(-1), ["end"]);
  assert.ok(m.execs(mark).some((e) => sameArgs(e.git, asArgs(m, "z.txt", 301, 0))), "read with fileLogArgs(root, path, 301, 0)");
  assert.ok(!m.keys("git-rows").includes("uncommitted"));
});

test("AC-D4-FH-1 a press on a commit of the history shows it with the file chosen by the name it had then, and its diff open", async () => {
  const m = await mount({ setup: withFiles });
  await startHistory(m, h.h5, "z.txt");
  plain(m, h.h3);
  assert.ok(await m.until(() => m.view.selected === h.h3 && m.byId("git-file-a.txt")), "a.txt: the name in h3");
  assert.ok(await m.until(() => m.texts(m.byId("git-detail")).includes("from-h3")), "its diff is open");
  assert.ok(!m.byId("git-file-z.txt"));
  plain(m, h.h5);
  assert.ok(await m.until(() => m.view.selected === h.h5 && m.texts(m.byId("git-detail")).includes("from-h5")));
  assert.ok(inFileHistory(m), "a press on a commit stays in the history of the file");
  assert.ok(m.byId("git-file-z.txt"));
  m.key("escape");
  assert.ok(await m.until(() => !inFileHistory(m)));
  await startHistory(m, h.h6, "b.txt");
  plain(m, h.h1);
  assert.ok(await m.until(() => m.view.selected === h.h1 && m.byId("git-file-a.txt") && m.byId("git-file-b.txt")), "h1 has two files");
  assert.ok(await m.until(() => m.texts(m.byId("git-detail")).includes("b1")), "the diff of b.txt, the file asked for, is the one open");
  assert.ok(!m.texts(m.byId("git-detail")).includes("10"), "not the diff of a.txt, the first file of the commit");
});

test("AC-D4-FH-1 the cross and Escape give the whole history back with the selection kept; Escape twice is harmless", async () => {
  const m = await mount({ setup: withFiles });
  await startHistory(m, h.h5, "z.txt");
  plain(m, h.h3);
  assert.ok(await m.until(() => m.view.selected === h.h3));
  m.click(m.byId("git-filelog-close"));
  assert.ok(await m.until(() => !inFileHistory(m)));
  assert.deepEqual(commitKeys(m), WHOLE());
  assert.equal(m.view.selected, h.h3, "the selection is kept");
  assert.ok(m.row("git-rows", h.h3) && m.texts(m.row("git-rows", h.h3)).includes("h3"));
  await startHistory(m, h.h2, "b.txt");
  assert.deepEqual(commitKeys(m), [h.h6, h.h2, h.h1]);
  assert.equal(m.view.selected, h.h2);
  m.key("escape");
  assert.ok(await m.until(() => !inFileHistory(m)));
  m.key("escape");
  await settle(m);
  assert.deepEqual(commitKeys(m), WHOLE());
  assert.equal(m.view.selected, h.h2);
});

test("AC-D4-FH-1 a request of Files (historyOf, an absolute path) opens the history of that file once; a stale one, one for another module and a later one are handled", async () => {
  const m = await mount({ setup: withFiles });
  m.request({ historyOf: `${m.repo.dir}/z.txt`, at: Date.now() - 6000 });
  await settle(m, 300);
  assert.ok(!inFileHistory(m), "stale");
  m.request({ historyOf: `${m.repo.dir}/z.txt`, module: "files" });
  await settle(m, 300);
  assert.ok(!inFileHistory(m), "another module's");
  m.request({ historyOf: `${m.repo.dir}/z.txt` });
  assert.ok(await m.until(() => inFileHistory(m)), "fresh");
  assert.deepEqual(commitKeys(m), ZLOG());
  m.click(m.byId("git-filelog-close"));
  await settle(m, 300);
  m.draw(); m.draw();
  assert.ok(!inFileHistory(m), "the same request never runs twice");
  m.request({ historyOf: `${m.repo.dir}/b.txt` });
  assert.ok(await m.until(() => inFileHistory(m) && m.texts(barOf(m)).includes("History of b.txt")));
  assert.deepEqual(commitKeys(m), [h.h6, h.h2, h.h1]);
});

test("AC-D4-FH-2 a file git does not know yet: the words, and the history stays as it was", async () => {
  const m = await mount({ setup: withFiles });
  m.repo.put("fresh.txt", "new\n");
  const before = new Set(m.texts()), keys = [...m.keys("git-rows")];
  m.request({ historyOf: `${m.repo.dir}/fresh.txt` });
  assert.ok(await m.until(() => said(m, /Git has no history of this file yet/, before)), JSON.stringify(m.k.state.toasts));
  assert.ok(!inFileHistory(m));
  assert.deepEqual(m.keys("git-rows").filter((k) => k !== "uncommitted"), keys.filter((k) => k !== "uncommitted"));
});

test("AC-D4-FH-2 a file outside the repo, one that climbs out of it and one in a nested repo: That file is not in this repo, and no history read for the first two", async () => {
  const m = await mount({ setup: (repo) => { withFiles(repo); const inner = repo.nested("inner"); execFileSync("git", ["-C", inner, "init", "-q", "-b", "main"]); repo.put("inner/in.txt", "1\n"); execFileSync("git", ["-C", inner, "add", "-A"]); when(D(9), () => execFileSync("git", ["-C", inner, "commit", "-q", "-m", "inner"])); } });
  const outside = join(scratchDir("d4b-out-"), "x.txt");
  for (const path of [outside, `${m.repo.dir}/../x.txt`, `${m.repo.dir}-sibling/x.txt`, "/etc/hosts"]) {
    const mark = m.mark(), toasts = m.k.state.toasts.length;
    m.request({ historyOf: path });
    await settle(m, 300);
    assert.ok(m.k.state.toasts.slice(toasts).some((t) => /That file is not in this repo/.test(String(t.title))) || m.texts().some((s) => /That file is not in this repo/.test(s)), `${path}: ${JSON.stringify(m.k.state.toasts.slice(toasts))}`);
    assert.ok(!inFileHistory(m));
    assert.equal(m.execs(mark).filter((e) => isFileLog(e.cmd, e.args)).length, 0, `${path}: no read`);
  }
  const toasts = m.k.state.toasts.length;
  m.request({ historyOf: `${m.repo.dir}/inner/in.txt` });
  await settle(m, 300);
  assert.ok(m.k.state.toasts.slice(toasts).some((t) => /That file is not in this repo/.test(String(t.title))) || m.texts().some((s) => /not in this repo/.test(s)), "a nested repo");
  assert.ok(!inFileHistory(m));
});

test("AC-D4-FH-1 a deleted file: its history from the commit that deleted it, which opens by the name of the deleted file", async () => {
  const m = await mount({ setup: (repo) => {
    repo.put("gone.txt", "line-a\nline-b\n"); repo.put("keep.txt", "k\n"); repo.git("add", "-A"); when(D(1), () => repo.git("commit", "-q", "-m", "add")); h.add = repo.head();
    repo.put("gone.txt", "line-a\nline-b\nline-c\n"); repo.git("add", "-A"); when(D(2), () => repo.git("commit", "-q", "-m", "edit")); h.edit = repo.head();
    repo.git("rm", "-q", "gone.txt"); when(D(3), () => repo.git("commit", "-q", "-m", "delete")); h.del = repo.head();
    repo.put("keep.txt", "k\nk2\n"); repo.git("add", "-A"); when(D(4), () => repo.git("commit", "-q", "-m", "after")); h.after = repo.head();
  } });
  await startHistory(m, h.del, "gone.txt");
  assert.deepEqual(commitKeys(m), [h.del, h.edit, h.add]);
  plain(m, h.del);
  assert.ok(await m.until(() => m.byId("git-file-gone.txt") && m.texts(m.byId("git-detail")).includes("line-c")), detailTexts(m).join("|"));
});

test("AC-D4-FH-1 a file whose history has a merge: every commit once, no uncommitted row, the pages and the list agree", async () => {
  const m = await mount({ setup: (repo) => {
    const put = (n, path, text, msg) => { repo.put(path, text); repo.git("add", "-A"); when(D(n), () => repo.git("commit", "-q", "-m", msg)); return repo.head(); };
    h.m0 = put(1, "m.txt", TEN, "m0");
    repo.git("checkout", "-q", "-b", "side");
    h.s1 = put(3, "m.txt", TEN.replace("1\n", "one\n"), "s1");
    repo.git("checkout", "-q", "main");
    h.a1 = put(4, "m.txt", TEN.replace("10\n", "ten\n"), "a1");
    when(D(5), () => repo.git("merge", "-q", "--no-ff", "-m", "merge side", "side"));
    repo.put("dirty.txt", "x\n");
  } });
  await select(m, h.a1);
  m.post("history", (await fileMenuOf(m, "m.txt")).target);
  assert.ok(await m.until(() => inFileHistory(m)));
  const keys = commitKeys(m);
  assert.equal(new Set(keys).size, keys.length, "no commit twice");
  for (const x of [h.m0, h.s1, h.a1]) assert.ok(keys.includes(x));
  assert.ok(!m.keys("git-rows").includes("uncommitted"));
});

test("AC-D4-FH-1 a file name with pathspec magic, a glob, quotes and a newline is taken literally: only its own commits", async () => {
  const names = [":(top)magic.txt", "*.txt", "q\"uote'.txt", "-rf.txt", "new\nline.txt", "two words.txt"];
  const m = await mount({ setup: (repo) => {
    const put = (n, path, text) => { repo.put(path, text); repo.git("add", "-A"); when(D(n), () => repo.git("commit", "-q", "-m", `${path}@${n}`)); return repo.head(); };
    put(1, "a.txt", "decoy\n");
    names.forEach((name, i) => { h[name] = [put(2 + i * 3, name, body(name)), put(3 + i * 3, "a.txt", `decoy ${i}\n`), put(4 + i * 3, name, `${body(name)}more\n`)]; });
  } });
  for (const name of names) {
    m.request({ historyOf: `${m.repo.dir}/${name}` });
    assert.ok(await m.until(() => inFileHistory(m) && commitKeys(m).length === 2 && commitKeys(m)[0] === h[name][2]), `${JSON.stringify(name)}: ${commitKeys(m).length}`);
    assert.deepEqual(commitKeys(m), [h[name][2], h[name][0]], JSON.stringify(name));
    m.key("escape");
    assert.ok(await m.until(() => !inFileHistory(m)));
  }
});

test("AC-D4-FH-1 the uncommitted row is not in a file history and comes back with the whole history", async () => {
  const m = await mount({ setup: (repo) => { withFiles(repo); repo.put("b.txt", "dirty\n"); } });
  assert.equal(m.keys("git-rows")[0], "uncommitted");
  await startHistory(m, h.h6, "b.txt");
  assert.ok(!m.keys("git-rows").includes("uncommitted"));
  m.key("escape");
  assert.ok(await m.until(() => !inFileHistory(m) && m.keys("git-rows")[0] === "uncommitted"));
});

test("AC-D4-FH-1 a detached HEAD has a file history too", async () => {
  const m = await mount({ setup: (repo) => { withFiles(repo); repo.git("checkout", "-q", "--detach", h.h5); } });
  await startHistory(m, h.h5, "z.txt");
  assert.deepEqual(commitKeys(m), ZLOG());
});

test("AC-D4-FH-1 a poll in the file history keeps it: the bar, the rows, the selection", async () => {
  const m = await mount({ setup: withFiles });
  await startHistory(m, h.h5, "z.txt");
  plain(m, h.h3);
  assert.ok(await m.until(() => m.view.selected === h.h3));
  await m.view.refresh(m.cx);
  await m.view.refresh(m.cx);
  m.draw();
  assert.ok(inFileHistory(m));
  assert.deepEqual(commitKeys(m), ZLOG());
  assert.equal(m.view.selected, h.h3);
});

test("AC-D4-FH-1 another repo ends the file history; so does a lost repo", async () => {
  const m = await mount({ setup: withFiles });
  const other = makeRepo({ files: { "o.txt": "x\n" }, commit: true });
  await startHistory(m, h.h5, "z.txt");
  m.focusOn(other);
  m.draw();
  assert.ok(!inFileHistory(m), "at once");
  assert.ok(await m.until(() => m.view.read?.state === "ready" && m.view.read.root === other.dir));
  assert.ok(!inFileHistory(m));
  assert.deepEqual(commitKeys(m), [other.head()]);
});

test("AC-D4-FH-1 two live copies: the history of a file in one copy leaves the other copy as it was", async () => {
  const m = await mount({ setup: withFiles });
  const b = await copyOf(m);
  assert.ok(await b.ready());
  await startHistory(m, h.h5, "z.txt");
  for (let i = 0; i < 3; i++) { b.draw(); await sleep(50); }
  assert.ok(!b.byId("git-filelog-bar"));
  assert.deepEqual(b.keys("git-rows").filter((k) => HASH.test(k)), WHOLE());
});

function big(repo) {
  const lines = [];
  for (let i = 1; i <= 332; i++) lines.push(`commit refs/heads/main\nmark :${i}\ncommitter T <t@example.com> ${1700000000 + i * 60} +0000\ndata ${`c${i}`.length}\nc${i}\n${i > 1 ? `from :${i - 1}\n` : ""}M 644 inline ${i <= 320 ? "f.txt" : "g.txt"}\ndata ${String(i).length}\n${i}\n`);
  fastImport(repo, `${lines.join("\n")}\n`);
}
const nth = (repo, i) => repo.git("rev-parse", `main~${332 - i}`).trim();

test("AC-D4-FH-1 Load more pages a file history: 300, then the rest, read with the next page of fileLogArgs", async () => {
  const m = await mount({ setup: big });
  m.request({ historyOf: `${m.repo.dir}/f.txt` });
  assert.ok(await m.until(() => inFileHistory(m) && commitKeys(m).length === 300), `${commitKeys(m).length}`);
  assert.equal(m.keys("git-rows").at(-1), "more");
  assert.equal(commitKeys(m)[0], nth(m.repo, 320));
  const mark = m.mark();
  m.press("git-rows", "more");
  assert.ok(await m.until(() => commitKeys(m).length === 320), `${commitKeys(m).length}`);
  assert.equal(m.keys("git-rows").at(-1), "end");
  assert.equal(new Set(commitKeys(m)).size, 320);
  assert.ok(m.execs(mark).some((e) => sameArgs(e.git, asArgs(m, "f.txt", 301, 300))), "the next page");
  assert.ok(inFileHistory(m));
});

test("AC-D4-FH-1 a poll while Load more of a file history runs: the page lands once, the bar stays, no commit twice", async () => {
  const m = await mount({ setup: big });
  m.request({ historyOf: `${m.repo.dir}/f.txt` });
  assert.ok(await m.until(() => inFileHistory(m) && commitKeys(m).length === 300));
  const slow = m.hold((c, a) => sameArgs(a, asArgs(m, "f.txt", 301, 300)), { once: true });
  m.press("git-rows", "more");
  assert.ok(await m.until(() => slow.hits.length === 1));
  await m.view.refresh(m.cx);
  await m.view.refresh(m.cx);
  m.draw();
  assert.ok(inFileHistory(m) && commitKeys(m).length === 300);
  slow.release();
  assert.ok(await m.until(() => commitKeys(m).length === 320), `${commitKeys(m).length}`);
  assert.equal(new Set(commitKeys(m)).size, 320);
  assert.ok(inFileHistory(m));
});

test("AC-D4-FH-1 a page of the file history that lands after the cross is dropped: the whole history does not get commits of the file", async () => {
  const m = await mount({ setup: big });
  m.request({ historyOf: `${m.repo.dir}/f.txt` });
  assert.ok(await m.until(() => inFileHistory(m) && commitKeys(m).length === 300));
  const slow = m.hold((c, a) => sameArgs(a, asArgs(m, "f.txt", 301, 300)), { once: true });
  m.press("git-rows", "more");
  assert.ok(await m.until(() => slow.hits.length === 1));
  m.key("escape");
  assert.ok(await m.until(() => !inFileHistory(m)));
  const whole = commitKeys(m);
  slow.release();
  await settle(m, 300);
  assert.deepEqual(commitKeys(m), whole, "nothing was added");
  assert.ok(!commitKeys(m).includes(nth(m.repo, 1)));
});

test("AC-D4-FH-1 a page of the whole history that lands after the file history started is dropped from the file's list", async () => {
  const m = await mount({ setup: big });
  assert.equal(commitKeys(m).length, 300);
  const slow = m.hold((c, a) => isWholePage(300)(c, a), { once: true });
  m.press("git-rows", "more");
  assert.ok(await m.until(() => slow.hits.length === 1));
  m.request({ historyOf: `${m.repo.dir}/g.txt` });
  assert.ok(await m.until(() => inFileHistory(m) && commitKeys(m).length === 12), `${commitKeys(m).length}`);
  slow.release();
  await settle(m, 300);
  assert.equal(commitKeys(m).length, 12, "the file's list is what it was");
  assert.equal(m.keys("git-rows").at(-1), "end");
  m.key("escape");
  assert.ok(await m.until(() => !inFileHistory(m)));
  const keys = commitKeys(m);
  assert.equal(new Set(keys).size, keys.length, "no commit twice in the whole history");
  assert.ok(keys.length === 300 || keys.length === 332, `${keys.length} commits`);
});

test("AC-D4-FH-1 a first page that lands after the repo changed, or after another file was asked, is dropped", async () => {
  const m = await mount({ setup: withFiles });
  const other = makeRepo({ files: { "o.txt": "x\n" }, commit: true });
  const slow = m.hold((c, a) => isFileLog(c, a) && a.includes("z.txt"), { once: true });
  m.request({ historyOf: `${m.repo.dir}/z.txt` });
  assert.ok(await m.until(() => slow.hits.length === 1));
  m.request({ historyOf: `${m.repo.dir}/b.txt` });
  assert.ok(await m.until(() => inFileHistory(m) && m.texts(barOf(m)).includes("History of b.txt")));
  slow.release();
  await settle(m, 300);
  assert.ok(m.texts(barOf(m)).includes("History of b.txt"), "the first answer did not replace the second");
  assert.deepEqual(commitKeys(m), [h.h6, h.h2, h.h1]);
  const slow2 = m.hold((c, a) => isFileLog(c, a) && a.includes("a.txt"), { once: true });
  m.request({ historyOf: `${m.repo.dir}/a.txt` });
  assert.ok(await m.until(() => slow2.hits.length === 1));
  m.focusOn(other);
  assert.ok(await m.until(() => m.view.read?.state === "ready" && m.view.read.root === other.dir));
  slow2.release();
  await settle(m, 300);
  assert.ok(!inFileHistory(m), "the other repo has no bar of the first one");
  assert.deepEqual(commitKeys(m), [other.head()]);
});

test("AC-D4-FH-1 a first page that never comes leaves the history usable; another file can be asked after it", async () => {
  const m = await mount({ setup: withFiles });
  m.never((c, a) => isFileLog(c, a), { once: true });
  m.request({ historyOf: `${m.repo.dir}/z.txt` });
  await settle(m, 300);
  plain(m, h.h3);
  assert.ok(await m.until(() => m.view.selected === h.h3));
  m.request({ historyOf: `${m.repo.dir}/b.txt` });
  assert.ok(await m.until(() => inFileHistory(m) && m.texts(barOf(m)).includes("History of b.txt")));
  assert.deepEqual(commitKeys(m), [h.h6, h.h2, h.h1]);
});

test("AC-D4-FH-2 a history read that fails says nothing wrong and leaves the history as it was", async () => {
  const m = await mount({ setup: withFiles });
  m.answer((c, a) => isFileLog(c, a), { code: 128, stdout: "", stderr: "fatal: bad\n" }, { once: true });
  const keys = [...m.keys("git-rows")];
  m.request({ historyOf: `${m.repo.dir}/z.txt` });
  await settle(m, 300);
  assert.ok(!inFileHistory(m));
  assert.deepEqual(m.keys("git-rows"), keys);
});

test("AC-D4-READ-2 the reads of a file history carry --no-optional-locks first, start in no render, and write nothing in the repo", async () => {
  const m = await mount({ setup: withFiles });
  const before = m.state(), mark = m.mark();
  await startHistory(m, h.h5, "z.txt");
  plain(m, h.h3);
  assert.ok(await m.until(() => m.texts(m.byId("git-detail")).includes("from-h3")));
  for (const e of m.execs(mark).filter((x) => isFileLog(x.cmd, x.args))) assert.equal(e.git[0], "--no-optional-locks", JSON.stringify(e.git));
  const quiet = m.mark();
  for (let i = 0; i < 6; i++) m.draw();
  await sleep(100);
  assert.equal(m.execs(quiet).length, 0);
  assert.deepEqual(m.state(), before);
});

// ============================== HUB: GitHub reads ==============================

const ghPr = (over = {}) => ({ number: 12, title: "Add the thing", headRefName: "feat", headRefOid: "", isDraft: false, isCrossRepository: false, url: `${REPO_URL}/pull/12`,
  statusCheckRollup: [{ status: "COMPLETED", conclusion: "SUCCESS" }], ...over });
const FAILED = [{ status: "COMPLETED", conclusion: "FAILURE" }];
const RUNNING = [{ status: "IN_PROGRESS", conclusion: "" }];
const withPr = (repo) => { withBranchy(repo); repo.git("checkout", "-q", "feat"); };
const asks = (m, sub = "repo view") => m.gh.log.filter((e) => e.sub === sub).length;
const prLine = (m) => m.byId("git-pr-line");
const hubMount = (over = {}) => mount({ setup: withPr, gh: { mode: "ok", prs: [ghPr()] }, stored: REFS_ONLY, ...over });
const svgsOf = (m, node) => m.k.walk(node).filter((n) => n.kind === "svg").map((n) => String(n.arg));

test("AC-D4-HUB-1 the current branch with an open pull request: a line under the pills with #N, the title, the checks in words and a shape; its press opens the page", async () => {
  const m = await hubMount();
  assert.ok(await m.until(() => prLine(m)), `no line: ${m.gh.log.length} gh calls, ${m.gh.stray.length} stray`);
  const words = m.texts(prLine(m));
  assert.ok(words.includes("#12"), words.join("|"));
  assert.ok(words.includes("Add the thing"));
  assert.ok(words.includes("Checks passed"));
  assert.ok(svgsOf(m, prLine(m)).length >= 1, "a shape");
  const order = m.k.walk(m.tree).map((n) => n.nodeId);
  assert.ok(order.indexOf("git-pill-fetch") < order.indexOf("git-pr-line"), "under the pills");
  m.click(prLine(m));
  assert.deepEqual(m.opened.map((e) => [e.cmd, e.args]), [["/usr/bin/open", [`${REPO_URL}/pull/12`]]]);
});

test("AC-D4-HUB-1 the checks failed, running, a draft: each has its words and its own shape, in the line and in Refs", async () => {
  const m = await hubMount({ gh: { mode: "ok", prs: [ghPr({ statusCheckRollup: FAILED }), ghPr({ number: 13, headRefName: "b2", statusCheckRollup: RUNNING, url: `${REPO_URL}/pull/13` }),
    ghPr({ number: 14, headRefName: "b3", isDraft: true, statusCheckRollup: [], url: `${REPO_URL}/pull/14` }), ghPr({ number: 15, headRefName: "b4", url: `${REPO_URL}/pull/15` })] },
  setup: (repo) => { withPr(repo); for (const b of ["b2", "b3", "b4"]) repo.git("branch", b, h.c3); } });
  assert.ok(await m.until(() => prLine(m) && m.keys("git-refs-list").includes(BRANCH("b4"))));
  await m.view.refresh(m.cx);
  assert.ok(await m.until(() => m.texts(prLine(m)).includes("Checks failed")), m.texts(prLine(m)).join("|"));
  const row = (name) => m.texts(m.row("git-refs-list", BRANCH(name))).join("|");
  assert.match(row("feat"), /#12/);
  assert.match(row("feat"), /Checks failed/);
  assert.match(row("b2"), /#13/);
  assert.match(row("b2"), /Checks running/);
  assert.match(row("b3"), /#14/);
  assert.match(row("b3"), /Draft/);
  assert.match(row("b4"), /Checks passed/);
  const shapes = ["feat", "b2", "b4"].map((n) => svgsOf(m, m.row("git-refs-list", BRANCH(n))).join(","));
  assert.ok(shapes.every((s) => s.length > 0), "a shape for each state");
  assert.equal(new Set(shapes).size, 3, `a shape for each state: ${shapes.join(" / ")}`);
  for (const s of shapes.flatMap((x) => x.split(","))) assert.ok(existsSync(new URL(s, root)), `the shape ${s} is a file of the mod`);
  assert.ok(!row("main").includes("#"), "a branch with no pull request");
});

test("AC-D4-HUB-1 a pull request from a fork counts only when its commit is the branch's", async () => {
  const m = await hubMount({ gh: { mode: "ok", prs: [] }, setup: (repo) => { withPr(repo); repo.git("branch", "fx", h.c3); repo.git("branch", "fy", h.c2); } });
  m.gh.prs = [ghPr({ number: 21, headRefName: "fx", isCrossRepository: true, headRefOid: h.c3, url: `${REPO_URL}/pull/21` }),
    ghPr({ number: 22, headRefName: "fy", isCrossRepository: true, headRefOid: h.c3, url: `${REPO_URL}/pull/22` }), ghPr({ number: 23, headRefName: "feat", headRefOid: h.c1 })];
  advance(61_000);
  await m.view.refresh(m.cx);
  assert.ok(await m.until(() => /#21/.test(m.texts(m.row("git-refs-list", BRANCH("fx")) ?? m.tree).join("|"))), "the fork whose commit it is");
  assert.ok(!/#22/.test(m.texts(m.row("git-refs-list", BRANCH("fy"))).join("|")), "a fork that uses the name");
  assert.ok(/#23/.test(m.texts(m.row("git-refs-list", BRANCH("feat"))).join("|")), "this repo, the branch moved");
});

test("AC-D4-HUB-1 the menu of a branch with a pull request has Open pull request #N, and it opens the page", async () => {
  const m = await hubMount();
  assert.ok(await m.until(() => /#12/.test(m.texts(m.row("git-refs-list", BRANCH("feat")) ?? m.tree).join("|"))));
  m.secondary("git-refs-list", BRANCH("feat"));
  const row = m.menu().items.find((i) => i.id === "open-pr");
  assert.equal(row?.label, "Open pull request #12", m.menu().items.map((i) => i.label).join("|"));
  assert.deepEqual(m.menu().items.map((i) => i.id).slice(-4), ["compare-base", "switch", "open-pr", "branch-delete"], "R141: Open pull request comes after Switch; R146: Delete branch is the last");
  m.secondary("git-refs-list", BRANCH("main"));
  assert.ok(!m.menu().items.some((i) => i.id === "open-pr"));
  m.secondary("git-refs-list", BRANCH("feat"));
  m.post("open-pr", m.menu().target);
  await settle(m, 200);
  assert.deepEqual(m.opened.map((e) => e.args), [[`${REPO_URL}/pull/12`]]);
  m.draw(); m.draw();
  await sleep(100);
  assert.equal(m.opened.length, 1, "once");
});

test("AC-D4-HUB-1 the words of a pull request are text: ANSI, a newline and control characters never reach the screen", async () => {
  const m = await hubMount({ gh: { mode: "ok", prs: [ghPr({ title: "\u001b[31mred\u001b[0m\nsecond \u001b]0;pwned\u0007line\ttab" })] } });
  assert.ok(await m.until(() => prLine(m)));
  const words = m.texts(prLine(m));
  assert.ok(words.includes("red second line tab"), words.join("|"));
  assert.ok(m.texts().every((s) => !/[\u0000-\u0008\u000a-\u001f\u007f]/.test(s)), "no control character is drawn anywhere");
});

test("AC-D4-HUB-1 a link that is not the repo's opens nothing: another repo, another host, http, javascript:, a climbing path", async () => {
  const m = await hubMount();
  assert.ok(await m.until(() => prLine(m)));
  for (const url of ["https://github.com/o/other/pull/12", "https://evil.example/o/r/pull/12", "http://github.com/o/r/pull/12", "javascript:alert(1)", `${REPO_URL}2/pull/1`, `${REPO_URL}/pull/../../x`, "-o x", ""]) {
    m.gh.prs = [ghPr({ url })];
    advance(61_000);
    await m.view.refresh(m.cx);
    await settle(m, 250);
    assert.ok(prLine(m), `the line is drawn for ${JSON.stringify(url)}`);
    if (prLine(m).onClick) m.click(prLine(m));
    m.secondary("git-refs-list", BRANCH("feat"));
    if (m.menu().items.some((i) => i.id === "open-pr")) { m.post("open-pr", m.menu().target); await settle(m, 120); }
    assert.deepEqual(m.opened, [], JSON.stringify(url));
  }
});

test("AC-D4-HUB-1 a repo url that is not https draws nothing at all and no pull request is asked", async () => {
  const m = await hubMount({ gh: { mode: "ok", url: "http://github.com/o/r", prs: [ghPr()] } });
  await settle(m, 300);
  assert.ok(!prLine(m));
  assert.equal(asks(m, "pr list"), 0);
  assert.ok(!/#12/.test(m.texts(m.row("git-refs-list", BRANCH("feat")) ?? m.tree).join("|")));
});

test("AC-D4-HUB-1 a detached HEAD has no line under the pills", async () => {
  const m = await hubMount({ setup: (repo) => { withPr(repo); repo.git("checkout", "-q", "--detach", "feat"); } });
  await settle(m, 400);
  assert.ok(!prLine(m));
  assert.ok(asks(m) >= 1, "gh was asked");
});

test("AC-D4-HUB-2 no gh, no session, an error, broken JSON, no GitHub remote: nothing is drawn and nothing is said", async () => {
  for (const mode of ["missing", "fail", "throw", "broken"]) {
    const m = await hubMount({ gh: { mode, prs: [ghPr()] } });
    await settle(m, 300);
    assert.ok(asks(m) >= 1, `${mode}: gh was asked`);
    assert.ok(!m.k.walk(m.tree).some((n) => String(n.nodeId ?? "").startsWith("git-pr")), mode);
    assert.deepEqual(m.k.state.toasts, [], `${mode}: no toast`);
    assert.equal(m.view.gate.result, null);
    assert.ok(m.texts().every((s) => !/pull request|github|\bgh\b|authenticat|logged in|ENOENT|not json/i.test(s)), `${mode}: ${m.texts().filter((s) => /gh|github/i.test(s)).join("|")}`);
    assert.ok(m.keys("git-rows").length > 0, "Git itself is fine");
  }
  const m = await hubMount({ gh: { mode: "ok", prs: [ghPr()], name: "", url: "" } });
  await settle(m, 300);
  assert.ok(!prLine(m), "a repo with no github url");
});

test("AC-D4-HUB-2 after an error gh is asked again after 10 minutes, not before; on Fetch at once; and what it then says is drawn", async () => {
  const m = await hubMount({ setup: (repo) => { withPr(repo); }, gh: { mode: "fail", prs: [ghPr()] } });
  await settle(m, 300);
  assert.equal(asks(m), 1);
  advance(9 * 60_000);
  await m.view.refresh(m.cx);
  await settle(m, 200);
  assert.equal(asks(m), 1, "9 minutes: not yet");
  advance(61_000);
  await m.view.refresh(m.cx);
  assert.ok(await m.until(() => asks(m) === 2), "after 10 minutes");
  m.gh.mode = "ok";
  advance(60_000);
  await m.view.refresh(m.cx);
  await settle(m, 200);
  assert.equal(asks(m), 2, "a minute after an error is too early");
  m.click(m.byId("git-pill-fetch"));
  assert.ok(await m.until(() => asks(m) === 3 && prLine(m)), `Fetch asks at once: ${asks(m)} asks`);
});

test("AC-D4-HUB-3 gh is asked at most once a minute, every 20 s while checks run, and a render never asks", async () => {
  const m = await hubMount();
  await settle(m, 300);
  assert.equal(asks(m), 1);
  for (let i = 0; i < 5; i++) { await m.view.refresh(m.cx); m.draw(); }
  await settle(m, 150);
  assert.equal(asks(m), 1, "polls in the same minute");
  advance(59_000);
  await m.view.refresh(m.cx);
  await settle(m, 150);
  assert.equal(asks(m), 1, "59 s");
  advance(2_000);
  await m.view.refresh(m.cx);
  assert.ok(await m.until(() => asks(m) === 2), "61 s");
  m.gh.prs = [ghPr({ statusCheckRollup: RUNNING })];
  advance(61_000);
  await m.view.refresh(m.cx);
  assert.ok(await m.until(() => asks(m) === 3 && m.texts(prLine(m) ?? m.tree).includes("Checks running")));
  advance(19_000);
  await m.view.refresh(m.cx);
  await settle(m, 150);
  assert.equal(asks(m), 3, "19 s while running");
  advance(2_000);
  await m.view.refresh(m.cx);
  assert.ok(await m.until(() => asks(m) === 4), "21 s while running");
  m.gh.prs = [ghPr()];
  advance(21_000);
  await m.view.refresh(m.cx);
  assert.ok(await m.until(() => asks(m) === 5 && m.texts(prLine(m) ?? m.tree).includes("Checks passed")), "still every 20 s: the last answer said running");
  advance(21_000);
  await m.view.refresh(m.cx);
  await settle(m, 150);
  assert.equal(asks(m), 5, "passed now: a minute again");
  const before = asks(m, "pr list"), repoBefore = asks(m);
  advance(61_000);
  for (let i = 0; i < 8; i++) m.draw();
  await sleep(100);
  assert.deepEqual([asks(m, "pr list"), asks(m)], [before, repoBefore], "a minute later, a render still asks nothing: only a poll, a watch or a press does");
});

test("AC-D4-HUB-3 a hidden window and Git not shown ask never; when it shows again it asks", async () => {
  const m = await hubMount();
  await settle(m, 300);
  const n = asks(m);
  world.visible = false;
  advance(10 * 60_000);
  await m.view.refresh(m.cx);
  await settle(m, 200);
  assert.equal(asks(m), n, "hidden");
  world.visible = null;
  advance(10 * 60_000);
  await m.view.refresh(m.cx);
  await settle(m, 200);
  assert.equal(asks(m), n, "no window answer at all counts as hidden");
  world.visible = true;
  m.k.state.layout = layoutOf("files");
  await m.view.refresh(m.cx);
  await settle(m, 200);
  assert.equal(asks(m), n, "another module is shown");
  m.k.state.layout = layoutOf("git", undefined, true);
  await m.view.refresh(m.cx);
  await settle(m, 200);
  assert.equal(asks(m), n, "R140 (8): Git is the active module but the side panel is hidden");
  m.k.state.layout = layoutOf("git");
  await m.view.refresh(m.cx);
  assert.ok(await m.until(() => asks(m) === n + 1), "shown again");
});

test("AC-D4-HUB-3 one read at a time, and the git part never waits for it: a gh that never answers holds nothing back", async () => {
  const m = await hubMount({ gh: { mode: "ok", prs: [ghPr()] } });
  await settle(m, 300);
  m.never((c, a) => isGh(c, a) && a.includes("repo"), {});
  advance(61_000);
  await m.view.refresh(m.cx);
  await settle(m, 200);
  const n = asks(m);
  assert.equal(n, 2, "the read that never answers was started");
  for (let i = 0; i < 4; i++) {
    advance(61_000);
    let done = false;
    m.view.refresh(m.cx).then(() => { done = true; });
    assert.ok(await m.until(() => done), "the git part did not wait for gh");
  }
  await settle(m, 200);
  assert.equal(asks(m), n, "no second read while one runs");
  m.repo.git("branch", "new-while-waiting");
  await m.view.refresh(m.cx);
  assert.ok(await m.until(() => m.view.read.snap.refs.some((r) => r.name === "new-while-waiting")), "git keeps up");
});

test("AC-D4-HUB-3 an answer of another repo is dropped", async () => {
  const other = makeRepo({ files: { "o.txt": "x\n" }, commit: true });
  other.git("branch", "feat");
  const m = await hubMount({ gh: { mode: "ok", prs: [ghPr()] }, setup: (repo) => withPr(repo) });
  assert.ok(await m.until(() => prLine(m)));
  const slow = m.hold((c, a) => isGh(c, a) && a.includes("repo"), { once: true });
  m.focusOn(other);
  assert.ok(await m.until(() => m.view.read?.state === "ready" && m.view.read.root === other.dir));
  assert.ok(!prLine(m), "nothing of the first repo");
  advance(61_000);
  await m.view.refresh(m.cx);
  assert.ok(await m.until(() => slow.hits.length === 1), "the other repo asked");
  m.focusOn(m.repo);
  assert.ok(await m.until(() => m.view.read?.root === m.repo.dir));
  m.gh.prs = [ghPr({ number: 99, title: "A pull request of the other repo" })];
  slow.release();
  await settle(m, 400);
  assert.ok(!m.texts().some((s) => /A pull request of the other repo|#99/.test(s)), "an answer for a repo that is not focused is not drawn");
});

test("AC-D4-HUB-3 two live copies share one read: the second copy does not ask again within the minute", async () => {
  const m = await hubMount();
  await settle(m, 300);
  const n = asks(m);
  const b = await copyOf(m);
  assert.ok(await b.ready());
  await sleep(300);
  b.draw();
  assert.equal(asks(m), n);
  advance(61_000);
  await m.view.refresh(m.cx);
  await b.view.refresh(b.cx);
  await settle(m, 300);
  assert.equal(asks(m), n + 1, "one read for two copies");
});

test("AC-D4-HUB-3 every gh call is one of the two reads (R140 (6): no run list), through env with the two switches, from the repo root with a 20 s timeout; nothing else, and nothing in the popup copy", async () => {
  const m = await hubMount({ gh: { mode: "ok", prs: [ghPr()] } });
  assert.ok(await m.until(() => prLine(m)));
  advance(61_000);
  await m.view.refresh(m.cx);
  await settle(m, 300);
  assert.deepEqual(m.gh.stray, []);
  assert.ok(m.gh.log.length >= 2);
  assert.equal(m.gh.log[0].sub, "repo view", "the repo first");
  for (const e of m.gh.log) {
    assert.equal(base(e.cmd), "env");
    assert.deepEqual(e.args.slice(0, 3), ["GH_PROMPT_DISABLED=1", "GH_NO_UPDATE_NOTIFIER=1", "gh"]);
    assert.equal(e.opts.cwd, m.repo.dir);
    assert.equal(e.opts.timeout, 20000);
    assert.ok(["repo view", "pr list"].includes(e.sub), e.sub);
  }
  assert.ok(m.gh.log.some((e) => e.sub === "pr list"));
  const k = await b2kit();
  patch(k);
  k.state.props = { menu: { mod: MOD, items: [{ id: "copy-hash", label: "Copy hash", disabled: null, local: true }], target: { commit: "a".repeat(40) }, texts: { "copy-hash": "a".repeat(40) } } };
  const before = k.counts.exec;
  const { default: Module } = await import(new URL("mods/sh-git/main.js", root));
  const cx = k.cx();
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  during(cx, (c) => view.render(c));
  await sleep(100);
  assert.equal(k.counts.exec, before, "the popup runs nothing");
  k.state.props = {};
});

test("AC-D4-READ-2 a repo with gh asked, a comparison and a file history at once is still read only: nothing changed in it", async () => {
  const m = await hubMount({ setup: (repo) => { withPr(repo); repo.put("a.txt", "dirty\n"); }, gh: { mode: "ok", prs: [ghPr()] } });
  assert.ok(await m.until(() => prLine(m)));
  const before = m.state();
  await compare(m, h.c1, h.c3);
  m.key("escape");
  await select(m, h.c3);
  m.post("history", (await fileMenuOf(m, "b.txt")).target);
  assert.ok(await m.until(() => inFileHistory(m)));
  assert.deepEqual(m.state(), before);
});

// ============================== the holes of the review (R140) ==============================

const AGENT = { address: "t1", pane: "p1", space: "s1", status: "idle", focused: true, program: { key: "claude", name: "claude" } };
const toBase = (m, name) => { m.secondary("git-refs-list", BRANCH(name)); m.post("compare-base", m.menu().target); };

test("AC-D4-CMP-1 a late ancestry answer of an old press never replaces the comparison of a newer one", async () => {
  const m = await mount({ setup: withChain });
  await select(m, h.c1);
  const slow = m.hold(isAncestry, { once: true });
  cmd(m, h.c3);
  assert.ok(await m.until(() => slow.hits.length === 1));
  cmd(m, h.c4);
  assert.ok(await m.until(() => comparing(m, h.c1, h.c4)));
  slow.release();
  await settle(m, 400);
  assert.ok(comparing(m, h.c1, h.c4), detailTexts(m).join("|"));
  assert.deepEqual(marks(m), { [h.c1]: ["from"], [h.c4]: ["to"] });
});

test("AC-D4-CMP-2 a late merge base answer of an old branch comparison never replaces a newer one", async () => {
  const m = await mount({ setup: (repo) => { withBranchy(repo); repo.git("branch", "two", h.f1); }, stored: BOTH_OPEN });
  await openRefs(m);
  const slow = m.hold(isMergeBase, { once: true });
  toBase(m, "two");
  assert.ok(await m.until(() => slow.hits.length === 1));
  toBase(m, "feat");
  assert.ok(await counts(m, "2 commits"));
  slow.release();
  await settle(m, 400);
  assert.ok(detailTexts(m).includes(baseWords(m, "feat", "main")), detailTexts(m).join("|"));
  assert.deepEqual(marks(m), { [h.c3]: ["from"], [h.f2]: ["to"] });
});

test("AC-D4-CMP-2 a tag with the name of the branch is another ref: the comparison is of the branch", async () => {
  const m = await mount({ setup: (repo) => { withBranchy(repo); repo.git("tag", "feat", h.c1); }, stored: BOTH_OPEN });
  await openRefs(m);
  toBase(m, "feat");
  assert.ok(await counts(m, "2 commits"), detailTexts(m).join("|"));
  assert.deepEqual(marks(m), { [h.c3]: ["from"], [h.f2]: ["to"] });
});

test("AC-D4-CMP-3 copy and the Send button act on the `to` commit of a comparison of two commits, and of a branch against its base", async () => {
  const m = await mount({ setup: withChain, agents: [AGENT] });
  await compare(m, h.c2, h.c4);
  m.cx.clipboard.length = 0;
  m.click(m.byId("git-hint-send"));
  await settle(m);
  assert.ok(m.cx.clipboard.includes(h.c4) && !m.cx.clipboard.includes(h.c2), JSON.stringify(m.cx.clipboard));
  const b = await mount({ setup: withBranchy, stored: BOTH_OPEN, agents: [AGENT] });
  await openRefs(b);
  await select(b, h.c5);
  toBase(b, "feat");
  assert.ok(await counts(b, "2 commits"));
  b.cx.clipboard.length = 0;
  b.key("cmd-c");
  assert.deepEqual(b.cx.clipboard, [h.f2], "the tip of the branch, not the commit that was selected");
  b.cx.clipboard.length = 0;
  b.click(b.byId("git-hint-send"));
  await settle(b);
  assert.ok(b.cx.clipboard.includes(h.f2) && !b.cx.clipboard.includes(h.c5), JSON.stringify(b.cx.clipboard));
});

test("AC-D4-CMP-2 R140 (2) on Nothing to compare copy and send act on the tip of the branch", async () => {
  const m = await mount({ setup: (repo) => { withBranchy(repo); repo.git("branch", "old", h.c2); }, stored: BOTH_OPEN, agents: [AGENT] });
  await openRefs(m);
  await select(m, h.c5);
  toBase(m, "old");
  assert.ok(await m.until(() => detailTexts(m).includes("Nothing to compare")));
  m.cx.clipboard.length = 0;
  m.key("cmd-c");
  assert.deepEqual(m.cx.clipboard, [h.c2], "the tip of old");
  m.cx.clipboard.length = 0;
  m.click(m.byId("git-hint-copy"));
  assert.deepEqual(m.cx.clipboard, [h.c2]);
  m.cx.clipboard.length = 0;
  m.k.state.runs.length = 0;
  m.key("cmd-enter");
  await settle(m);
  assert.ok(m.cx.clipboard.includes(h.c2) && !m.cx.clipboard.includes(h.c5), JSON.stringify(m.cx.clipboard));
  assert.ok(m.k.state.runs.some(([name]) => name === "pane.focus"), "sent to the agent");
});

test("AC-D4-CMP-3 R140 (1) a comparison of a branch keeps its two commits while both exist, also when the branch moves; it ends when one is gone", async () => {
  const m = await mount({ setup: withBranchy, stored: BOTH_OPEN });
  await openRefs(m);
  toBase(m, "feat");
  assert.ok(await m.until(() => detailTexts(m).includes(baseWords(m, "feat", "main")) && m.byId("git-file-f.txt")));
  m.repo.git("update-ref", BRANCH("feat"), h.f1);
  await m.view.refresh(m.cx);
  await m.view.refresh(m.cx);
  m.draw();
  assert.ok(detailTexts(m).includes(baseWords(m, "feat", "main")), "feat moved, f2 is still there (origin/feat)");
  assert.deepEqual(marks(m), { [h.c3]: ["from"], [h.f2]: ["to"] });
  assert.ok(m.byId("git-file-f.txt"));
  m.repo.git("update-ref", "-d", BRANCH("feat"));
  m.repo.git("update-ref", "-d", REMOTE("feat"));
  await m.view.refresh(m.cx);
  assert.ok(await m.until(() => !detailTexts(m).includes(baseWords(m, "feat", "main"))), "f2 is gone from the history");
  assert.deepEqual(marks(m), {});
});

test("AC-D4-CMP-1 a stash in the detail: the menu of a commit has no Compare row and a compare request does nothing", async () => {
  const m = await mount({ setup: (repo) => { withChain(repo); repo.put("a.txt", "wip\n"); repo.git("stash", "push", "-m", "wip"); }, stored: BOTH_OPEN });
  await select(m, h.c2);
  m.secondary("git-rows", h.c4);
  assert.ok(m.menu().items.some((i) => i.id === "compare"), "control: with a commit selected it is offered");
  const target = m.menu().target;
  assert.ok(await m.until(() => m.keys("git-refs-list").includes("stash@{0}")));
  m.press("git-refs-list", "stash@{0}");
  assert.ok(await m.until(() => detailTexts(m).some((s) => s.includes("wip"))));
  m.secondary("git-rows", h.c4);
  assert.ok(!m.menu().items.some((i) => i.id === "compare"), m.menu().items.map((i) => i.label).join("|"));
  m.post("compare", target);
  await settle(m, 300);
  assert.ok(!anyComparing(m.tree, m));
});

test("AC-D4-FH-1 R140 (4) arrow keys in a file history walk the rows drawn, not the whole history", async () => {
  const m = await mount({ setup: withFiles });
  await startHistory(m, h.h3, "a.txt");
  assert.deepEqual(commitKeys(m), [h.h4, h.h3, h.h1]);
  m.key("down");
  assert.ok(await m.until(() => m.view.selected === h.h1), "h2 is not in this history: h1 is next");
  m.key("up");
  assert.ok(await m.until(() => m.view.selected === h.h3));
  m.key("up");
  assert.ok(await m.until(() => m.view.selected === h.h4));
});

test("AC-D4-FH-1 R140 (4) two commits compare inside a file history: Escape ends the comparison first, the file history at the next press; a commit the list does not draw is not compared", async () => {
  const m = await mount({ setup: withFiles });
  await startHistory(m, h.h5, "z.txt");
  m.post("compare", { commit: h.h2, root: m.repo.dir });
  await settle(m, 300);
  assert.ok(!anyComparing(m.tree, m), "h2 is not in the history of z.txt");
  cmd(m, h.h3);
  assert.ok(await m.until(() => comparing(m, h.h3, h.h5)), detailTexts(m).join("|"));
  assert.deepEqual(marks(m), { [h.h3]: ["from"], [h.h5]: ["to"] });
  assert.ok(inFileHistory(m));
  m.key("escape");
  assert.ok(await m.until((t) => !anyComparing(t, m)));
  assert.ok(inFileHistory(m), "the file history is still there");
  assert.equal(m.view.selected, h.h5);
  m.key("escape");
  assert.ok(await m.until(() => !inFileHistory(m)));
  assert.deepEqual(commitKeys(m), WHOLE());
});

test("AC-D4-FH-1 after Load more a press on a commit that only the file history loaded shows its detail with that file open; a poll keeps it; the cross gives way to the first commit (R140 (3), (4))", async () => {
  const m = await mount({ setup: big });
  m.request({ historyOf: `${m.repo.dir}/f.txt` });
  assert.ok(await m.until(() => inFileHistory(m) && commitKeys(m).length === 300));
  m.press("git-rows", "more");
  assert.ok(await m.until(() => commitKeys(m).length === 320));
  const old = nth(m.repo, 5), top = nth(m.repo, 332);
  plain(m, old);
  assert.ok(await m.until(() => m.view.selected === old && m.byId("git-file-f.txt") && m.texts(m.byId("git-detail")).includes("5")), detailTexts(m).join("|"));
  assert.ok(m.texts(m.byId("git-detail")).includes("4"), "its diff is open");
  await m.view.refresh(m.cx);
  await m.view.refresh(m.cx);
  m.draw();
  assert.equal(m.view.selected, old, "a poll keeps it");
  assert.ok(m.byId("git-file-f.txt"));
  m.click(m.byId("git-filelog-close"));
  assert.ok(await m.until(() => !inFileHistory(m)));
  assert.ok(!commitKeys(m).includes(old), "the whole history has not loaded it");
  assert.ok(await m.until(() => m.view.selected === top && m.texts(m.byId("git-detail")).includes("c332")), `selected ${m.view.selected}; ${detailTexts(m).join("|")}`);
});

test("AC-D4-FH-1 R139 the menu row History of this file of the detail runs once, and a path that leaves the repo changes nothing", async () => {
  const m = await mount({ setup: withFiles });
  await select(m, h.h5);
  const menu = await fileMenuOf(m, "z.txt");
  const mark = m.mark();
  m.post("history", menu.target);
  assert.ok(await m.until(() => inFileHistory(m)));
  await settle(m, 200);
  m.draw(); m.draw();
  assert.equal(m.execs(mark).filter((e) => sameArgs(e.git, asArgs(m, "z.txt", 301, 0))).length, 1, "read once");
  m.post("history", { path: "../x" });
  m.post("history", { path: "/etc/hosts" });
  await settle(m, 200);
  assert.ok(m.texts(barOf(m)).includes("History of z.txt"), "a path that leaves the repo changes nothing");
});

test("AC-D4-HUB-3 two live copies that ask at the same moment ask once", async () => {
  const m = await hubMount();
  const b = await copyOf(m);
  assert.ok(await b.ready());
  await settle(m, 400);
  const n = asks(m);
  const hold = m.hold(isGh, {});
  advance(61_000);
  await Promise.all([m.view.refresh(m.cx), b.view.refresh(b.cx)]);
  await settle(m, 300);
  assert.equal(asks(m), n + 1, "one read for two copies at the same moment");
  hold.release();
  await settle(m, 200);
});

test("AC-D4-HUB-2 R140 (9) after an error the old pull request marks are gone", async () => {
  const m = await hubMount();
  assert.ok(await m.until(() => prLine(m)));
  m.gh.mode = "fail";
  advance(61_000);
  await m.view.refresh(m.cx);
  assert.ok(await m.until(() => asks(m) === 2 && !prLine(m)), "the line is gone");
  assert.ok(!/#12/.test(m.texts(m.row("git-refs-list", BRANCH("feat")) ?? m.tree).join("|")), "and the mark in Refs");
  const o = await hubMount();
  assert.ok(await o.until(() => prLine(o)));
  o.gh.prMode = "fail";
  advance(61_000);
  await o.view.refresh(o.cx);
  assert.ok(await o.until(() => asks(o, "pr list") === 2 && !prLine(o)), "a failed pr list alone draws no old line either");
});

test("AC-D4-HUB-2 R140 (9) a failed pr list alone waits 10 minutes, as any other failure", async () => {
  const m = await hubMount();
  await settle(m, 300);
  m.gh.prMode = "fail";
  advance(61_000);
  await m.view.refresh(m.cx);
  assert.ok(await m.until(() => asks(m, "pr list") === 2));
  const n = asks(m);
  advance(2 * 60_000);
  await m.view.refresh(m.cx);
  await settle(m, 200);
  assert.equal(asks(m), n, "3 minutes after: not yet");
  advance(6 * 60_000);
  await m.view.refresh(m.cx);
  await settle(m, 200);
  assert.equal(asks(m), n, "9 minutes after: not yet");
  advance(2 * 60_000);
  await m.view.refresh(m.cx);
  assert.ok(await m.until(() => asks(m) === n + 1), "after 10 minutes");
});

test("AC-D4-HUB-3 gh runs from the root of the repo, also when a folder below it is the focused one", async () => {
  const m = await hubMount({ folder: "sub", setup: (repo) => { withPr(repo); repo.put("sub/x.txt", "x\n"); } });
  assert.equal(m.view.read.root, m.repo.dir, "control: the repo is the one around the folder");
  assert.ok(await m.until(() => prLine(m)));
  assert.ok(m.gh.log.length >= 2);
  for (const e of m.gh.log) assert.equal(e.opts.cwd, m.repo.dir);
});

test("AC-D4-CMP-2 an origin/HEAD answer that lands after the repo changed is dropped: the base of the other repo is its own", async () => {
  const m = await mount({ setup: (repo) => {
    withBranchy(repo);
    repo.git("update-ref", REMOTE("develop"), h.c2);
    repo.git("symbolic-ref", "refs/remotes/origin/HEAD", REMOTE("develop"));
  }, stored: REFS_ONLY });
  const other = makeRepo({ files: { "o.txt": "x\n" }, commit: true });
  other.git("branch", "x");
  other.git("update-ref", REMOTE("develop"), other.head());
  const slow = m.hold((c, a) => isOriginHead(c, a) && a.includes(m.repo.dir), { once: true });
  await m.view.refresh(m.cx);
  assert.ok(await m.until(() => slow.hits.length === 1));
  m.focusOn(other);
  assert.ok(await m.until(() => m.view.read?.state === "ready" && m.view.read.root === other.dir));
  await openRefs(m);
  slow.release();
  await settle(m, 400);
  m.secondary("git-refs-list", BRANCH("x"));
  assert.deepEqual(m.menu().items.map((i) => i.label), ["Copy name", "Show in history", "Compare with main", "Switch to it…", "Delete branch…"], "main, not the origin/develop of the first repo");
});

test("AC-D4-FH-1 a file history that starts ends the comparison that stood", async () => {
  const m = await mount({ setup: withFiles });
  await compare(m, h.h3, h.h5);
  m.request({ historyOf: `${m.repo.dir}/b.txt` });
  assert.ok(await m.until(() => inFileHistory(m) && m.texts(barOf(m)).includes("History of b.txt")));
  assert.ok(!anyComparing(m.tree, m), detailTexts(m).join("|"));
  assert.deepEqual(marks(m), {});
});

test("AC-D4-CMP-2 a request to compare the base with itself does nothing", async () => {
  const m = await mount({ setup: withBranchy, stored: BOTH_OPEN });
  await openRefs(m);
  m.secondary("git-refs-list", BRANCH("feat"));
  const target = m.menu().target;
  m.post("compare-base", { ...target, key: BRANCH("main") });
  await settle(m, 300);
  assert.ok(!detailTexts(m).some((s) => /^What |Nothing to compare|no common/i.test(s)), detailTexts(m).join("|"));
  assert.deepEqual(marks(m), {});
});

test("AC-D4-CMP-2 the base follows origin/HEAD when it moves and when it goes", async () => {
  const m = await mount({ setup: (repo) => {
    withBranchy(repo);
    repo.git("update-ref", REMOTE("develop"), h.c2);
    repo.git("symbolic-ref", "refs/remotes/origin/HEAD", REMOTE("develop"));
  }, stored: REFS_ONLY });
  await openRefs(m);
  const label = () => { m.secondary("git-refs-list", BRANCH("feat")); return m.menu().items.find((i) => i.id === "compare-base").label; };
  assert.equal(label(), "Compare with origin/develop");
  m.repo.git("symbolic-ref", "refs/remotes/origin/HEAD", REMOTE("feat"));
  await openRefs(m);
  assert.equal(label(), "Compare with origin/feat");
  m.repo.git("symbolic-ref", "-d", "refs/remotes/origin/HEAD");
  await openRefs(m);
  assert.equal(label(), "Compare with main");
});
