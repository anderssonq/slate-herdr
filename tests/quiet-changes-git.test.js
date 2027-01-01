// Quiet polls of Changes and Git: every cx.notify() of a mod draws the whole window again, so a read that says what the last one
// said must not notify, must keep the objects on screen (the memos hang on them), and Git must not read the history again while
// no ref moved. A read that does change something still shows. Real scratch repos, the cx of tests/support/b2-kit.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeRepo } from "./support/repo-kit.js";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";
import { diffRowsOf, settle } from "../mods/sh-git/git-view-model.js";

const root = new URL("../", import.meta.url);
// Set before the first import of a mod: the runtime stub binds the functions it finds then.
await b2kit();
const win = { active: true };
globalThis.__herdsidianStubs.herdr.window = () => ({ platform: "macos", titlebar: "none", fullscreen: false, visible: true, active: win.active });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });

const layoutOf = (active) => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [
      { id: "side-body", type: "stack", active, children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});

// Mounts one module on a scratch repo. `calls` lists every git command the module runs, as its words after `-C <root>`.
async function mount(mod, prepare, ready) {
  errors.length = 0;
  const k = await b2kit();
  const repo = makeRepo({ files: { "a.txt": "one\n" }, commit: true });
  prepare(repo);
  const calls = [];
  k.state.exec = (cmd, args, opts = {}) => new Promise((resolve) => {
    calls.push([cmd, ...args]);
    execFile(cmd, args, { cwd: opts.cwd, maxBuffer: 1 << 26, encoding: "utf8" }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
    });
  });
  k.state.readTextFile = async (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };
  k.state.layout = layoutOf(mod);
  k.world.spaces = [{ id: "s1", active: true, folder: repo.dir }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: repo.dir };
  const { default: Module } = await import(new URL(`mods/sh-${mod}/main.js`, root));
  const cx = k.cx();
  // The poll loop of init waits here: `tick()` ends its wait, as 5 s would.
  const waits = [], sleep0 = cx.sleep;
  cx.sleep = (ms) => (ms >= 1000 ? new Promise((resolve) => { waits.push(resolve); }) : sleep0(ms));
  // A round ends when the loop waits again, however long its git commands take; the pause after it lets a read too many show.
  const tick = async () => {
    waits.shift()?.();
    const end = Date.now() + 10000;
    while (!waits.length) {
      assert.ok(Date.now() < end, "the round of the poll loop ended");
      await sleep(10);
    }
    await sleep(250);
  };
  win.active = true;
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  const draw = () => during(cx, (c) => view.render(c));
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    await sleep(40);
    if (ready(k, draw(), view)) break;
  }
  await sleep(200);
  draw();
  // One poll, as the loop of init runs it, then everything it started.
  const poll = async () => { await view.refresh(cx); await sleep(200); };
  return { k, repo, view, cx, draw, calls, poll, tick };
}

const changes = () => mount("changes", (repo) => { repo.put("a.txt", "one\ntwo\n"); repo.put("b.txt", "new\n"); },
  (k, tree) => k.texts(tree).includes("a.txt") && !k.texts(tree).includes("Loading…"));
const git = () => mount("git", (repo) => { repo.put("a.txt", "one\ntwo\n"); repo.git("commit", "-q", "-am", "second commit"); },
  (k, tree, view) => k.groups(tree).length > 0 && view.selected);
// A new minute draws the ages again (QUIET-GIT-6): a test that counts no redraw starts with enough of the minute left.
const roomInMinute = async () => { const left = 60000 - (Date.now() % 60000); if (left < 10000) await sleep(left + 50); };
const logs = (calls) => calls.filter((words) => words.includes("log") && words.includes("--topo-order")).length;

test("QUIET-CHG-1 Changes: a poll that reads the same lists notifies nothing and keeps the read and the selected row", async () => {
  const m = await changes();
  await m.poll();
  const { read, selected } = m.view, before = m.cx.notifies;
  assert.equal(read.state, "ready");
  await m.poll();
  await m.poll();
  assert.equal(m.cx.notifies, before, "no redraw for the same answer");
  assert.equal(m.view.read, read, "the read on screen is the same object");
  assert.equal(m.view.selected, selected, "the selected row is the same object");
  assert.deepEqual(errors, []);
});

test("QUIET-CHG-2 Changes: a poll after a new file notifies and shows it; after the file goes, it notifies and drops it", async () => {
  const m = await changes();
  await m.poll();
  let before = m.cx.notifies;
  m.repo.put("c.txt", "more\n");
  await m.poll();
  assert.ok(m.cx.notifies > before, "the new file asks for a redraw");
  assert.ok(m.k.texts(m.draw()).includes("c.txt"));
  before = m.cx.notifies;
  m.repo.git("add", "c.txt");
  await m.poll();
  assert.ok(m.cx.notifies > before, "a file that moved to Staged asks for a redraw");
  assert.equal(m.view.read.staged.map((r) => r.path).join(), "c.txt");
});

test("QUIET-CHG-3 Changes: the same text in a file with another content is a new read (the diff counts change)", async () => {
  const m = await changes();
  await m.poll();
  const before = m.cx.notifies;
  m.repo.put("a.txt", "one\ntwo\nthree\n");
  await m.poll();
  assert.ok(m.cx.notifies > before, "one more added line asks for a redraw");
});

test("QUIET-CHG-4 Changes: with a Viewed mark that still holds, a poll notifies nothing", async () => {
  const m = await changes();
  await m.poll();
  const row = m.view.rows().find((r) => r.path === "a.txt");
  await m.view.toggleViewed(row, false, m.cx);
  await sleep(200);
  await m.poll();
  assert.ok(m.view.viewed().keys.size === 1, "control: one file is marked");
  const before = m.cx.notifies;
  await m.poll();
  await m.poll();
  assert.equal(m.cx.notifies, before, "the mark did not change, nothing is drawn again");
  m.repo.put("a.txt", "one\ntwo\nother\n");
  await m.poll();
  assert.ok(m.cx.notifies > before, "a marked file that changed asks for a redraw");
  assert.equal(m.view.viewed().keys.size, 0, "and loses its mark");
});

test("QUIET-GIT-1 Git: a poll with no change notifies nothing, keeps the read and its history model, and runs no git log", async () => {
  const m = await git();
  await roomInMinute();
  await m.poll();
  const { read } = m.view, model = m.view.historyOf(read), before = m.cx.notifies, logged = logs(m.calls);
  await m.poll();
  await m.poll();
  assert.equal(m.cx.notifies, before, "no redraw for the same answer");
  assert.equal(m.view.read, read, "the read on screen is the same object");
  assert.equal(m.view.historyOf(m.view.read), model, "the lanes are not built again");
  assert.equal(logs(m.calls), logged, "the history is not read again while no ref moved");
  assert.deepEqual(errors, []);
});

test("QUIET-GIT-6 Git: a poll in a new minute notifies, so the ages of the commits are drawn again", async () => {
  const m = await git();
  await roomInMinute();
  await m.poll();
  m.view.historyOf(m.view.read);
  const before = m.cx.notifies;
  await m.poll();
  assert.equal(m.cx.notifies, before, "control: the same minute draws nothing");
  m.view.shape.from[4] -= 1;
  await m.poll();
  assert.ok(m.cx.notifies > before, "the minute changed");
});

test("QUIET-GIT-2 Git: a new commit reads the history again, notifies and shows it", async () => {
  const m = await git();
  await m.poll();
  const before = m.cx.notifies, logged = logs(m.calls);
  m.repo.put("a.txt", "one\ntwo\nthree\n");
  m.repo.git("commit", "-q", "-am", "third commit");
  await m.poll();
  assert.equal(logs(m.calls), logged + 1, "one read of the history");
  assert.ok(m.cx.notifies > before);
  assert.equal(m.view.read.commits[0].subject, "third commit");
  assert.equal(m.view.historyOf(m.view.read).rows.find((row) => row.kind === "commit")?.message, "third commit", "the model drawn has it first");
});

test("QUIET-GIT-3 Git: a new branch or tag on an old commit reads the history again (its pill must show)", async () => {
  const m = await git();
  await m.poll();
  const logged = logs(m.calls), before = m.cx.notifies;
  m.repo.git("tag", "v-quiet", "HEAD~1");
  await m.poll();
  assert.equal(logs(m.calls), logged + 1);
  assert.ok(m.cx.notifies > before);
  assert.ok(m.view.read.snap.refs.some((r) => r.name === "v-quiet"));
});

test("QUIET-GIT-4 Git: a changed file with no ref move notifies and counts, with no read of the history; the commits stay", async () => {
  const m = await git();
  await m.poll();
  const { commits } = m.view.read, before = m.cx.notifies, logged = logs(m.calls), changed = m.view.read.snap.changed;
  m.repo.put("z.txt", "new\n");
  await m.poll();
  assert.ok(m.cx.notifies > before, "the uncommitted count asks for a redraw");
  assert.equal(m.view.read.snap.changed, changed + 1);
  assert.equal(logs(m.calls), logged, "no ref moved: no read of the history");
  assert.deepEqual(m.view.read.commits, commits);
});

test("QUIET-GIT-5 Git: the rows of a commit's diff are built once per body", () => {
  const hunk = { header: "@@ -1,2 +1,2 @@", lines: [{ type: "context", text: "one" }, { type: "del", text: "two" }, { type: "add", text: "2" }] };
  const body = { hunks: [hunk] }, twin = { hunks: [structuredClone(hunk)] };
  const rows = diffRowsOf(body);
  assert.equal(diffRowsOf(body), rows, "the same body gives the same rows");
  assert.notEqual(diffRowsOf(twin), rows, "another body has its own rows");
  assert.deepEqual(diffRowsOf(twin), rows, "that say the same");
  const cut = { hunks: [hunk], more: 5000 };
  assert.equal(diffRowsOf(cut).at(-1).type, "notice");
  assert.equal(diffRowsOf(cut).length, rows.length + 1, "the note of a cut body is added once, not at each call");
  assert.equal(diffRowsOf(cut).length, rows.length + 1);
});

const statuses = (calls) => calls.filter((words) => words.includes("status")).length;

for (const [name, make] of [["Changes", changes], ["Git", git]]) {
  test(`QUIET-IDLE ${name}: the poll loop reads at each round in front, and at each third round while Herdr is not the app in front`, async () => {
    const m = await make();
    let before = statuses(m.calls);
    await m.tick();
    await m.tick();
    assert.equal(statuses(m.calls), before + 2, "in front: one read per round");
    win.active = false;
    before = statuses(m.calls);
    const rounds = [];
    for (let i = 0; i < 6; i++) { await m.tick(); rounds.push(statuses(m.calls) - before); }
    assert.equal(rounds.at(-1), 2, `two reads in six rounds (${rounds})`);
    win.active = true;
    before = statuses(m.calls);
    await m.tick();
    assert.equal(statuses(m.calls), before + 1, "in front again: the next round reads");
  });
}

// ---- what `git log --all` reads and the refs of the snapshot do not list ----

const subjects = (m) => m.view.read.commits.map((c) => c.subject);
const inTree = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" });

test("QUIET-GIT-7 Git: a commit, and then an amend, in a linked worktree with a detached HEAD show at the next poll", async () => {
  const m = await git();
  const tree = `${m.repo.dir}-wt`;
  m.repo.git("worktree", "add", "-q", "--detach", tree, "HEAD");
  await m.poll();
  let before = m.cx.notifies;
  inTree(tree, "commit", "-q", "--allow-empty", "-m", "agent work");
  await m.poll();
  assert.ok(subjects(m).includes("agent work"), `the commit of the other worktree is in the history (${subjects(m)})`);
  assert.ok(m.cx.notifies > before);
  before = m.cx.notifies;
  inTree(tree, "commit", "-q", "--amend", "--allow-empty", "-m", "amended");
  await m.poll();
  assert.ok(subjects(m).includes("amended") && !subjects(m).includes("agent work"), `the amended one replaces it (${subjects(m)})`);
  assert.ok(m.cx.notifies > before);
});

test("QUIET-GIT-8 Git: a new ref outside heads, remotes and tags (refs/pull/1/head) shows its commits at the next poll", async () => {
  const m = await git();
  await m.poll();
  const tree = `${m.repo.dir}-pr`;
  m.repo.git("worktree", "add", "-q", "--detach", tree, "HEAD");
  inTree(tree, "commit", "-q", "--allow-empty", "-m", "pr head");
  m.repo.git("update-ref", "refs/pull/1/head", inTree(tree, "rev-parse", "HEAD").trim());
  m.repo.git("worktree", "remove", "--force", tree);
  await m.poll();
  assert.ok(subjects(m).includes("pr head"), `${subjects(m)}`);
});

test("QUIET-GIT-9 Git: in a shallow repo the history is read at every poll (it can grow with no tip moving)", async () => {
  const m = await git();
  writeFileSync(join(m.repo.dir, ".git", "shallow"), `${m.repo.git("rev-parse", "HEAD").trim()}\n`);
  await m.poll();
  const logged = logs(m.calls);
  await m.poll();
  await m.poll();
  assert.equal(logs(m.calls), logged + 2);
});

test("QUIET-GIT-10 Git: the read after a write of the module reads the history also when no ref moved", async () => {
  const m = await git();
  await m.poll();
  const logged = logs(m.calls);
  await m.view.refresh(m.cx, true);
  assert.equal(logs(m.calls), logged + 1);
});

test("QUIET-GIT-11 settle: the read on screen stays only when the commits read are its own first commits", () => {
  const snap = { head: "h2", branch: "main", refs: [{ kind: "local", name: "main", sha: "h2" }], changed: 0 };
  const commit = (hash) => ({ hash, parents: [], subject: hash });
  const old = { state: "ready", root: "/r", snap, tips: "h2", commits: [commit("h2"), commit("h1")], hasMore: false };
  const twin = { ...old, snap: structuredClone(snap), commits: [commit("h2"), commit("h1")] };
  assert.equal(settle(old, twin).read, old, "the same answer keeps the object on screen");
  const amended = { ...twin, commits: [commit("x9"), commit("h2"), commit("h1")] };
  assert.equal(settle(old, amended).read, amended, "a longer history is the new read");
  const swapped = { ...twin, commits: [commit("x9"), commit("h1")] };
  assert.deepEqual([settle(old, swapped).read, settle(old, swapped).still], [swapped, false], "the same length with another top is the new read, and the loaded pages go");
  const moved = { ...twin, tips: "h2\nx9" };
  assert.equal(settle(old, moved).still, false, "another tip: the pages of Load more do not stay");
  const paged = { ...old, commits: [commit("h2"), commit("h1"), commit("h0")], hasMore: false };
  const firstPage = { ...twin, hasMore: true };
  assert.equal(settle(paged, firstPage).read, paged, "the pages loaded with Load more stay over the same first page");
  const shorter = { ...twin, commits: [commit("h2")], hasMore: false };
  assert.deepEqual([settle(old, shorter).read, settle(old, shorter).still], [shorter, false], "a history that ends before the one on screen is the new read");
  const more = { ...twin, hasMore: true };
  assert.equal(settle(old, more).read, more, "the same commits with more after them is a new read");
});
