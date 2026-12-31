// Changes over a folder that holds several repos: the search for them (lib/repos.js), and the module on real git: the groups, the active
// repo, and that a write reaches only the repo it names.
import { open, focus, find, press, until, texts, state, pressOld } from "./support/worktrees-kit.js";
import { scratchDir } from "./support/repo-kit.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const { REPOS_KEY, findArgs, foundRepos, mainOf, ownRepos, reposFor } = await import("../lib/repos.js");
const { changedIn } = await import("../lib/badge.js");
const { activeOf, arranged, childrenBefore } = await import("../mods/sh-changes/changes-repos.js");

const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const put = (dir, path, text) => writeFileSync(join(dir, path), text);
function repoAt(dir, { dirty = true } = {}) {
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  put(dir, "same.txt", "one\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  if (dirty) put(dir, "same.txt", `edited in ${dir.split("/").pop()}\n`);
}
const subjects = (dir) => git(dir, "log", "--format=%s").trim().split("\n");
const status = (dir) => git(dir, "status", "--porcelain").trimEnd();

test("the search finds the repos one level down, and no worktree of them, hidden folder, deeper repo or the home folder", async () => {
  const base = scratchDir("sh-repos-");
  repoAt(join(base, "web app"));
  repoAt(join(base, "api"));
  repoAt(join(base, ".hidden"));
  repoAt(join(base, "deep/inner"));
  mkdirSync(join(base, "notes"));
  git(join(base, "api"), "worktree", "add", "-q", "-b", "topic", join(base, "api-topic"));
  const run = (home, dir = base) => new Promise((resolve) => { execFile("sh", findArgs(dir), { env: { ...process.env, HOME: home } }, (_e, out) => resolve(out)); });
  const paths = foundRepos(await run("/fakehome"));
  assert.deepEqual(paths, ["api", "api-topic", "web app"].map((name) => join(base, name)));
  const { readFileSync, statSync } = await import("node:fs");
  const found = paths.map((root) => ({ root, main: mainOf(root, statSync(join(root, ".git")).isFile() ? readFileSync(join(root, ".git"), "utf8") : null) }));
  assert.deepEqual(ownRepos(found), [join(base, "api"), join(base, "web app")]);
  assert.equal(await run(base), "", "the home folder is not searched");
  const link = join(scratchDir("sh-repos-"), "link");
  symlinkSync(base, link);
  assert.deepEqual(foundRepos(await run("/fakehome", link)), paths, "a link to the folder gives the real paths");
  assert.equal(await run(base, link), "", "nor by a link to it");
});

test("a linked worktree is told by its .git file, absolute or relative; a submodule is not one", () => {
  assert.equal(mainOf("/w/a-topic", "gitdir: /w/a/.git/worktrees/a-topic\n"), "/w/a");
  assert.equal(mainOf("/w/a-topic", "gitdir: ../a/.git/worktrees/a-topic\n"), "/w/a");
  assert.equal(mainOf("/w/sub", "gitdir: ../.git/modules/sub\n"), null);
  assert.equal(mainOf("/w/a", null), null);
  assert.deepEqual(ownRepos([{ root: "/w/x", main: "/else/x" }]), ["/w/x"], "a worktree whose main is not here is shown");
});

test("the stored list is used only for its own folder", () => {
  const raw = { cwd: "/w", roots: ["/w/a"] };
  assert.deepEqual(reposFor(raw, "/w"), ["/w/a"]);
  for (const [list, cwd] of [[raw, "/w/a"], [null, "/w"], [{ cwd: "/w", roots: [] }, "/w"], [{ cwd: "/w", roots: ["a"] }, "/w"], [{ cwd: "/w" }, "/w"]]) assert.equal(reposFor(list, cwd), null);
});

test("the count of the rail and the pane header is the sum of the repos", async () => {
  const out = { "/w/a": " M x\0?? y\0", "/w/b": " M z\0", "/w/c": "" };
  assert.equal(await changedIn(Object.keys(out), new Set(), async (root) => out[root]), 3);
  assert.equal(await changedIn(Object.keys(out), new Set(), async (root) => { if (root === "/w/b") throw new Error("no answer"); return out[root]; }), 2, "one that fails does not hide the others");
});

const model = (path, n) => ({ path, read: n === null ? { state: "error" } : { state: "ready", count: n, staged: [], notStaged: Array(n).fill({}) } });
test("repos with changes come first at the first read, and keep their places after it", () => {
  const names = (list) => list.map((r) => r.path);
  const first = arranged([model("a", 0), model("b", 2), model("c", 0)], null);
  assert.deepEqual(names(first), ["b", "a", "c"]);
  assert.deepEqual(names(arranged([model("a", 5), model("b", 0), model("c", 1), model("d", 1)], first)), ["b", "a", "c", "d"]);
  assert.equal(activeOf([model("a", 1), model("b", 1)], "b").path, "b");
  assert.equal(activeOf([model("a", 1), model("b", 0)], "b").path, "a");
  assert.equal(activeOf([model("a", 1), model("b", 0)], "b", true).path, "b", "the person is at work in it");
  assert.equal(activeOf([model("a", null), model("b", 0)], null).path, "b");
  assert.equal(childrenBefore([model("a", 2), model("b", 0), model("c", 1)], new Map(), "c"), 1 + 2 + 2 + 1 + 1);
});

// Not as in the kit: spawn runs the first part of a task at once, and notify() throws while a render runs.
function asInHerdr(app) {
  const { view, cx } = app.views.changes, { render } = view;
  let drawing = false;
  view.render = (c) => { drawing = true; try { return render.call(view, c); } finally { drawing = false; } };
  cx.notify = () => { if (drawing) throw new Error("cx.notify() is not allowed during the `render` phase"); };
  cx.spawn = (task) => { try { return Promise.resolve(task(cx)).catch((e) => { app.errors.push(e); }); } catch (e) { app.errors.push(e); return Promise.resolve(); } };
}

async function group(t, repos = { api: {}, app: {}, clean: { dirty: false } }) {
  const app = await open(t, { count: 1, mods: ["changes"] });
  const base = join(app.base, "group"), dirs = Object.fromEntries(Object.keys(repos).map((name) => [name, join(base, name)]));
  for (const [name, options] of Object.entries(repos)) repoAt(dirs[name], options);
  focus(base);
  state.shared[REPOS_KEY] = { cwd: base, roots: Object.values(dirs) };
  await until(app, () => find(app, "changes", `repo-${dirs.api}`), "the groups");
  await app.quiet();
  const row = (name, section = "not-staged") => find(app, "changes", `change-${section}:same.txt`) && app.views.changes.view.at === dirs[name]
    ? find(app, "changes", `change-${section}:same.txt`) : find(app, "changes", `change-${dirs[name]}:${section}:same.txt`);
  const button = (id) => find(app, "changes", id);
  const label = () => texts(button("commit-button")).join("");
  const stage = async (name) => { press(app, "changes", row(name)); await app.quiet(); press(app, "changes", button("stage-all-button")); press(app, "changes", button("changes-confirm-yes")); await app.quiet(); await app.advance(100); };
  const type = (text) => { const { view, cx } = app.views.changes; view.input.set_value(text); view.typed(cx); }; // a key: the stand-in field sends no change
  return { app, base, dirs, row, button, label, stage, type, view: app.views.changes.view };
}

test("each repo is a group with its branch and count; a clean one is folded; the header has the sum", async (t) => {
  const { app, dirs, row, button } = await group(t);
  const words = texts(app.render("changes"));
  assert.ok(words.includes("2 files in 3 repos"), words.join(" | "));
  assert.deepEqual(texts(button(`repo-${dirs.api}`)), ["api", "main", "1 file"]);
  assert.deepEqual(texts(button(`repo-${dirs.clean}`)), ["clean", "main", "No changes"]);
  assert.ok(row("api") && row("app"));
  assert.equal(button(`changes-title-${dirs.clean}:staged`), null);
  press(app, "changes", button(`repo-${dirs.app}`));
  assert.equal(row("app"), null, "folded by a press");
});

test("the titles of a group start further in than its repo, and its files further than the titles; with one repo nothing moves", async (t) => {
  const { app, dirs, row, button } = await group(t);
  // Where the content of a row starts: its margin and its left padding.
  const startOf = (node) => ["mx", "px", "pl"].reduce((sum, name) => sum + (node.calls.findLast(([key]) => key === name)?.[1][0] ?? 0), 0);
  for (const [name, scope] of [["api", ""], ["app", `${dirs.app}:`]]) {
    const repo = startOf(button(`repo-${dirs[name]}`)), title = startOf(button(`changes-title-${scope}not-staged`)), file = startOf(row(name));
    assert.ok(repo < title && title < file, `${name}: ${repo} < ${title} < ${file}`);
  }
  focus(dirs.app);
  app.render("changes");
  await app.quiet();
  assert.deepEqual([startOf(button("changes-title-not-staged")), startOf(button("change-not-staged:same.txt"))], [16, 16]);
});

test("a press on a file of another repo makes that one active: its diff, its name on Commit", async (t) => {
  const { app, dirs, row, view, label } = await group(t);
  assert.equal(view.at, dirs.api);
  assert.equal(label(), "Commit in api");
  press(app, "changes", row("app"));
  await app.quiet();
  assert.deepEqual([view.at, view.read.root, label()], [dirs.app, dirs.app, "Commit in app"]);
  assert.ok(JSON.stringify(view.body.hunks).includes("edited in app"));
});

test("Stage all and Commit write only the active repo, the card names it, and each repo keeps its draft", async (t) => {
  const { app, dirs, row, view, button, label, stage, type } = await group(t);
  await stage("api");
  await stage("app");
  assert.deepEqual([status(dirs.api), status(dirs.app)], ["M  same.txt", "M  same.txt"]);
  type("for app");
  press(app, "changes", row("api", "staged"));
  await app.quiet();
  assert.equal(view.input.value(), "", "the message of app is not in the field of api");
  type("for api");
  assert.equal(label(), "Commit 1 file in api");
  press(app, "changes", button("commit-button"));
  assert.ok(texts(button("changes-confirm")).includes(dirs.api));
  press(app, "changes", button("changes-confirm-yes"));
  await app.quiet();
  assert.deepEqual([subjects(dirs.api), subjects(dirs.app)], [["for api", "base"], ["base"]]);
  assert.equal(status(dirs.app), "M  same.txt");
  await app.advance(100);
  assert.equal(view.at, dirs.app, "api is clean: the next one with changes");
  assert.equal(view.input.value(), "for app");
});

test("a card goes with its repo, and an old yes writes nothing in the other one or after the folder changed", async (t) => {
  const { app, dirs, row, button, stage, type } = await group(t);
  await stage("api");
  await stage("app");
  press(app, "changes", row("api", "staged"));
  await app.quiet();
  type("for api");
  press(app, "changes", button("commit-button"));
  const yes = button("changes-confirm-yes");
  press(app, "changes", row("app", "staged"));
  await app.quiet();
  assert.equal(button("changes-confirm"), null);
  pressOld(app, "changes", yes);
  await app.quiet();
  assert.deepEqual([subjects(dirs.api), subjects(dirs.app)], [["base"], ["base"]]);
  type("for app");
  press(app, "changes", button("commit-button"));
  const other = button("changes-confirm-yes");
  focus(app.trees.main); // not drawn yet
  pressOld(app, "changes", other);
  await app.quiet();
  assert.deepEqual(subjects(dirs.app), ["base"]);
});

test("the stage icon of a file in another repo stages that file, there", async (t) => {
  const { app, dirs, view } = await group(t);
  const key = `${dirs.app}:not-staged:same.txt`, hover = find(app, "changes", `change-${key}`).calls.find(([name]) => name === "on_hover")[1][0];
  hover(true, app.views.changes.cx);
  press(app, "changes", find(app, "changes", `pill-${key}`));
  await app.quiet();
  assert.deepEqual([status(dirs.api), status(dirs.app), view.at], [" M same.txt", "M  same.txt", dirs.app]);
});

test("an open request for a file of another repo shows it there, and a task that starts inside the render draws nothing in it", async (t) => {
  const { app, dirs, view } = await group(t);
  asInHerdr(app);
  put(dirs.app, "zebra.txt", "new\n");
  await app.advance(20000);
  state.shared["slate-herdr.open"] = { id: "x1", at: Date.now(), module: "changes", path: join(dirs.app, "zebra.txt") };
  app.render("changes");
  await app.advance(1);
  assert.deepEqual([view.at, view.selected?.path, view.body?.key, app.errors], [dirs.app, "zebra.txt", "not-staged:zebra.txt", []]);
});

test("inside one of the repos Changes is as always", async (t) => {
  const { app, dirs, view, button, label } = await group(t);
  focus(dirs.app);
  app.render("changes");
  await app.quiet();
  assert.deepEqual([view.repos, view.read.root, button(`repo-${dirs.app}`), label()], [null, dirs.app, null, "Commit"]);
});

test("a button drawn for a repo does nothing in the one that became active before the next draw", async (t) => {
  const { app, dirs, view, button } = await group(t);
  const hover = button("change-not-staged:same.txt").calls.find(([name]) => name === "on_hover")[1][0];
  hover(true, app.views.changes.cx);
  const pill = button("pill-not-staged:same.txt"), all = button("stage-all-button");
  git(dirs.api, "commit", "-q", "-am", "by an agent");
  await view.refresh(app.views.changes.cx);
  assert.equal(view.at, dirs.app);
  pressOld(app, "changes", pill);
  await app.quiet();
  pressOld(app, "changes", all);
  await app.quiet();
  assert.equal(status(dirs.app), " M same.txt");
  assert.equal(button("changes-confirm"), null);
});

test("the diff of the old repo is not shown for the same path of the new one", async (t) => {
  const { app, dirs, view } = await group(t);
  git(dirs.api, "commit", "-q", "-am", "by an agent");
  const patch = app.hold((cmd, args) => args.includes(dirs.app) && args.includes("diff") && !args.includes("--numstat"));
  const reading = view.refresh(app.views.changes.cx);
  await until(app, () => view.at === dirs.app, "app is active");
  assert.ok(!JSON.stringify(view.body ?? null).includes("edited in api"));
  patch.release();
  await reading;
});

test("the active repo stays through a read that fails and while its message is being written", async (t) => {
  const { app, dirs, view, type } = await group(t);
  const { cx } = app.views.changes, recover = app.fail((cmd, args) => args.includes(dirs.api) && args.includes("status"));
  await view.refresh(cx);
  assert.deepEqual([view.at, view.read.state], [dirs.api, "ready"]);
  await view.refresh(cx);
  await view.refresh(cx);
  assert.equal(view.at, dirs.app, "it fails again and again");
  recover();
  await view.refresh(cx);
  view.activate(dirs.api, cx);
  await app.quiet();
  type("half a mess");
  git(dirs.api, "commit", "-q", "-am", "by an agent");
  await view.refresh(cx);
  assert.deepEqual([view.at, view.input.value()], [dirs.api, "half a mess"]);
});

test("the list that comes or goes is used by the read it starts", async (t) => {
  const { app, base, dirs, view, button } = await group(t);
  asInHerdr(app);
  const list = state.shared[REPOS_KEY];
  state.shared[REPOS_KEY] = null;
  app.render("changes");
  await app.quiet();
  assert.deepEqual([view.repos, view.read.state], [null, "norepo"]);
  state.shared[REPOS_KEY] = list;
  app.render("changes");
  await app.quiet();
  assert.deepEqual([view.at, view.cwd, app.errors], [dirs.api, base, []]);
  assert.ok(button(`repo-${dirs.app}`));
});

test("a change in the active repo does not read the others", async (t) => {
  const { app, dirs, view } = await group(t);
  const from = app.calls.length;
  await view.refresh(app.views.changes.cx, false);
  const read = (dir) => app.calls.slice(from).some(({ args }) => args.includes(dir));
  assert.deepEqual([read(dirs.api), read(dirs.app), read(dirs.clean)], [true, false, false]);
});

test("a file that is new since the last read of its repo is found by an open request", async (t) => {
  const { app, dirs, view } = await group(t);
  put(dirs.app, "zebra.txt", "new\n");
  state.toasts.length = 0;
  state.shared["slate-herdr.open"] = { id: "x2", at: Date.now(), module: "changes", path: join(dirs.app, "zebra.txt") };
  app.render("changes");
  await app.quiet(); // the kit starts the task later
  await app.advance(1);
  assert.deepEqual([view.selected?.path, state.toasts.length], ["zebra.txt", 0]);
});

test("an active repo with no changes left says so in the diff, and does not load for ever", async (t) => {
  const { app, dirs, view, type } = await group(t);
  type("half a mess");
  git(dirs.api, "commit", "-q", "-am", "by an agent");
  await view.refresh(app.views.changes.cx);
  view.openDiff();
  const words = texts(app.render("changes"));
  assert.equal(view.at, dirs.api);
  assert.ok(words.includes("No changes in this repo") && !words.includes("Loading…"), words.join(" | "));
});

test("an open request says nothing when the person went to another folder in between", async (t) => {
  const { app, dirs, view } = await group(t);
  const from = state.toasts.length;
  state.shared["slate-herdr.open"] = { id: "x3", at: Date.now(), module: "changes", path: join(dirs.app, "same.txt") };
  app.render("changes");
  await app.quiet();
  focus(app.trees.main);
  app.render("changes");
  await app.advance(1);
  assert.deepEqual([view.cwd, state.toasts.length - from], [app.trees.main, 0]);
});

test("the sidebar stores the repos of the focused folder, says when it has none any more, and nothing for a plain repo", async (t) => {
  const { app, base, dirs } = await group(t);
  const { WorktreesWatch } = await import("../mods/sh-side/worktrees-watch.js");
  const watch = new WorktreesWatch({ spawn() {} });
  assert.equal(state.shared[REPOS_KEY] ?? null, null, "the list of an earlier session goes");
  const real = state.exec;
  state.exec = (cmd, args, opts) => (args[2] === "slate-herdr" ? new Promise((resolve) => { execFile(cmd, args, (e, stdout) => resolve({ code: e ? 1 : 0, stdout, stderr: "" })); }) : real(cmd, args, opts));
  focus(base);
  await watch.read(base);
  assert.deepEqual(state.shared[REPOS_KEY], { cwd: base, roots: [dirs.api, dirs.app, dirs.clean] });
  git(base, "init", "-q");
  await watch.read(base);
  assert.deepEqual(state.shared[REPOS_KEY], { cwd: base, roots: [] });
  focus(dirs.api);
  await watch.read(dirs.api);
  assert.equal(state.shared[REPOS_KEY], null);
});
