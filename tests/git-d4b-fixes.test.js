// Regressions of the Opus reviews of the D4b code (R142, R143): the reads of a file history (tickets, where it starts, pages, a file past the cap of a
// commit), Escape and a later request while a read runs, a lost repo; plus the two reads of D4b no other test proves (a compared commit that
// left the loaded pages, a file history read again when the refs move).
// mods/sh-git/main.js on real scratch repos with a cx that dies when the call returns, as in tests/live-cx-git-d4b.test.js, whose header has
// the ids. `gh` always answers "not installed" here and never runs. Date.now() is FROZEN; the waits use real time.
import "./support/repo-kit.js";
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { renameSync } from "node:fs";
import { join } from "node:path";
import { makeRepo, cleanTemps } from "./support/repo-kit.js";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";
import { chain, branchy, body, fastImport, load, when, D } from "./support/d4b-kit.js";

after(cleanTemps);

const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const realNow = Date.now.bind(Date);
const NOW = realNow();
Date.now = () => NOW;

const HASH = /^[0-9a-f]{40}$/;
const short = (hash) => hash.slice(0, 7);
const isFileLog = (cmd, args) => cmd === "git" && args.includes("--follow");
const isAncestry = (cmd, args) => cmd === "git" && args.includes("--is-ancestor");
const isLostRead = (cmd, args) => cmd === "git" && args.includes("--not");

const LAYOUT = {
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [
      { id: "side-body", type: "stack", active: "git", children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
};

let patched = false;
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
  s.herdr.agents = () => [];
}

async function mount(setup) {
  errors.length = 0;
  const k = await b2kit();
  patch(k);
  const repo = makeRepo({ files: {}, commit: false });
  setup(repo);
  const m = { k, repo, log: [], hooks: [], root: repo.dir };
  k.state.exec = (cmd, args = [], opts = {}) => {
    m.log.push({ cmd, args });
    if (cmd !== "git" && args.includes("gh")) return Promise.resolve({ code: 127, stdout: "", stderr: "no gh\n" });
    const real = () => repo.io.exec(cmd, args, opts);
    const hook = m.hooks.find((h) => !h.spent && h.match(cmd, args));
    if (!hook) return real();
    hook.spent = true;
    hook.hits++;
    return hook.act(real);
  };
  k.state.readTextFile = repo.io.readTextFile;
  k.state.layout = LAYOUT;
  k.state.shared["slate-herdr.sections.git"] = { v: 1, sizes: { refs: 200 }, collapsed: [], hidden: [], max: null, before: null, epoch: 0 };
  k.world.spaces = [{ id: "s1", active: true, folder: repo.dir }];
  k.world.panes = [];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: repo.dir };
  const { default: Module } = await load("mods/sh-git/main.js");
  const cx = k.cx();
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  Object.assign(m, { cx, view });
  m.draw = () => (m.tree = during(cx, (c) => view.render(c)));
  m.until = async (done, ms = 8000) => {
    for (const end = realNow() + ms; realNow() < end; await sleep(25)) {
      m.draw();
      if (done()) return true;
    }
    return false;
  };
  m.settle = async (ms = 350) => { await sleep(ms); m.draw(); };
  m.poll = async () => { await view.refresh(cx); m.draw(); };
  m.byId = (id) => k.walk(m.tree).find((n) => n.nodeId === id) ?? null;
  m.list = (id) => k.walk(m.tree).find((n) => n.kind === "virtual" && n.nodeId === id);
  m.commits = () => (m.list("git-rows")?.keys ?? []).filter((key) => HASH.test(key));
  m.detail = () => k.texts(m.byId("git-detail"));
  m.toasts = () => k.state.toasts.map((t) => String(t.title));
  m.press = (key, list = "git-rows") => { during(cx, (c) => m.list(list).calls.find(([n]) => n === "on_item_click")[1][0](key, c)); m.draw(); };
  m.down = (platform) => {
    const [, handler] = m.byId("git-history").calls.find(([n, a]) => n === "on_mouse_down" && a[0] === "left")[1];
    during(cx, (c) => handler({ modifiers: { platform, shift: false } }, c));
  };
  m.cmd = (key) => { m.down(true); m.press(key); };
  m.select = async (hash) => {
    m.press(hash);
    assert.ok(await m.until(() => view.selected === hash && view.detail?.files), `${short(hash)} is selected`);
  };
  m.key = (keystroke) => during(cx, (c) => view.keyDown({ keystroke }, c));
  m.request = (over) => { k.state.shared["slate-herdr.open"] = { id: `q${Math.random()}`, at: NOW, module: "git", ...over }; m.draw(); };
  m.bar = () => (m.byId("git-filelog-bar") ? k.texts(m.byId("git-filelog-bar"))[0] : null);
  // From Files.
  m.history = async (path) => { m.request({ historyOf: `${m.root}/${path}` }); assert.ok(await m.until(() => m.bar() === `History of ${path}`), "the bar shows"); };
  // From the menu of a file of the detail.
  m.fileMenu = (path) => {
    k.state.shared["slate-herdr.menu"] = { id: `m${Math.random()}`, at: NOW, mod: "sh-git", op: "history", target: { path } };
    m.draw();
  };
  m.focusOn = (other) => {
    m.root = other.dir;
    k.focus.current = { ...k.focus.current, cwd: other.dir };
    k.world.spaces = [{ id: "s1", active: true, folder: other.dir }];
  };
  // Holds the next read that matches: `late` answers with what git says at the release, else with what it said at the start.
  m.hold = (match, { late = false } = {}) => {
    let go;
    const gate = new Promise((resolve) => { go = resolve; });
    const hook = { match, hits: 0, spent: false, act: (real) => { const now = late ? null : real(); return gate.then(() => now ?? real()); }, release: () => go() };
    m.hooks.push(hook);
    return hook;
  };
  m.comparing = (from, to) => m.detail().includes(`Comparing ${short(from)} to ${short(to)}`);
  m.anyComparing = () => m.detail().some((s) => s.startsWith("Comparing "));
  assert.ok(await m.until(() => view.read?.state === "ready" && view.detail?.files), "ready");
  return m;
}
const test = (name, fn) => nodeTest(name, async () => { await fn(); assert.deepEqual(errors.map((e) => String(e?.message ?? e)), [], "no error in a task"); });

const commit = (repo, path, text, msg, n = 20) => { repo.put(path, text); repo.git("add", "-A"); when(D(n), () => repo.git("commit", "-q", "-m", msg)); return repo.head(); };
// c1 b.txt + a.txt; c2 a.txt; c3 b.txt; c4 a.txt.
const h = {};
const files = (repo) => {
  repo.put("b.txt", "b1\n");
  h.c1 = commit(repo, "a.txt", "a1\n", "c1", 1);
  h.c2 = commit(repo, "a.txt", "a1\na2\n", "c2", 2);
  h.c3 = commit(repo, "b.txt", "b1\nb2\n", "c3", 3);
  h.c4 = commit(repo, "a.txt", "a1\na2\na4\n", "c4", 4);
};
// 320 commits of f.txt, then 12 of g.txt.
function big(repo) {
  const lines = [];
  for (let i = 1; i <= 332; i++) lines.push(`commit refs/heads/main\nmark :${i}\ncommitter T <t@example.com> ${1700000000 + i * 60} +0000\ndata ${`c${i}`.length}\nc${i}\n${i > 1 ? `from :${i - 1}\n` : ""}M 644 inline ${i <= 320 ? "f.txt" : "g.txt"}\ndata ${String(i).length}\n${i}\n`);
  fastImport(repo, `${lines.join("\n")}\n`);
}

// ---- 1, 2, 7: the re-reads of a file history ----

test("AC-D4-FH-1 R142 a slow re-read of one repo never lands in the history of a file of the same name in another repo", async () => {
  const m = await mount(files);
  const other = makeRepo({ files: { "a.txt": "other\n" }, commit: true });
  await m.history("a.txt");
  const slow = m.hold(isFileLog);
  commit(m.repo, "a.txt", "new\n", "n1");
  await m.poll();
  assert.ok(await m.until(() => slow.hits === 1), "the re-read runs");
  m.focusOn(other);
  assert.ok(await m.until(() => m.view.read?.root === other.dir));
  await m.history("a.txt");
  assert.deepEqual(m.commits(), [other.head()]);
  slow.release();
  await m.settle();
  assert.deepEqual(m.commits(), [other.head()], "the commits of the first repo are not drawn here");
});

test("AC-D4-FH-1 R142 two re-reads that land out of order: the last one asked stays", async () => {
  const m = await mount(files);
  await m.history("a.txt");
  const slow = m.hold(isFileLog);
  const n1 = commit(m.repo, "a.txt", "n1\n", "n1", 20);
  await m.poll();
  assert.ok(await m.until(() => slow.hits === 1));
  await m.settle();
  const n2 = commit(m.repo, "a.txt", "n2\n", "n2", 21);
  await m.poll();
  assert.ok(await m.until(() => m.commits()[0] === n2));
  slow.release();
  await m.settle();
  assert.deepEqual(m.commits(), [n2, n1, h.c4, h.c2, h.c1]);
});

test("AC-D4-FH-1 R142 a page that Load more brings during a re-read stays", async () => {
  const m = await mount(big);
  await m.history("f.txt");
  assert.equal(m.commits().length, 300);
  const slow = m.hold(isFileLog);
  m.repo.git("branch", "other");
  await m.poll();
  assert.ok(await m.until(() => slow.hits === 1));
  m.press("more");
  assert.ok(await m.until(() => m.commits().length === 320));
  slow.release();
  await m.settle(600);
  assert.equal(m.commits().length, 320);
  assert.equal(new Set(m.commits()).size, 320);
  assert.equal(m.list("git-rows").keys.at(-1), "end");
});

// ---- the history is read again when the refs move ----

test("AC-D4-FH-1 a new commit of the file joins its history at the next poll; a HEAD with no such file gives the whole history back, with words", async () => {
  const m = await mount(files);
  await m.history("a.txt");
  const n1 = commit(m.repo, "a.txt", "n1\n", "n1");
  await m.poll();
  assert.ok(await m.until(() => m.commits()[0] === n1));
  assert.equal(m.commits().length, 4);
  m.repo.git("checkout", "-q", "--orphan", "empty");
  m.repo.git("rm", "-rfq", ".");
  commit(m.repo, "q.txt", "q\n", "q");
  await m.poll();
  assert.ok(await m.until(() => m.bar() === null));
  assert.ok(m.toasts().includes("Git has no history of this file yet"));
});

test("AC-D4-FH-1 refs that move while the first read of a file history runs: the new commit is there at the end", async () => {
  const m = await mount(files);
  const slow = m.hold(isFileLog);
  m.request({ historyOf: `${m.root}/a.txt` });
  assert.ok(await m.until(() => slow.hits === 1));
  await m.settle();
  const n1 = commit(m.repo, "a.txt", "n1\n", "n1");
  await m.poll();
  slow.release();
  assert.ok(await m.until(() => m.commits()[0] === n1 && m.bar()), m.commits().map(short).join(" "));
});

// ---- 3: where a file history starts ----

test("AC-D4-FH-1 R143 fileLogArgs takes the commit to start at, in place of HEAD; anything but a full hash gives null", async () => {
  const { fileLogArgs } = await load("lib/git-file-log.js"), tip = "a".repeat(40);
  const args = fileLogArgs("/r", "a.txt", 301, 0, tip);
  assert.deepEqual(args.slice(-3), [tip, "--", "a.txt"]);
  assert.ok(!args.includes("HEAD"), "one start only");
  assert.deepEqual(fileLogArgs("/r", "a.txt", 301, 0, null), fileLogArgs("/r", "a.txt", 301, 0));
  for (const bad of ["--all", "main", "abc1234", "", `${tip}\n`, 7, {}]) assert.equal(fileLogArgs("/r", "a.txt", 301, 0, bad), null, JSON.stringify(bad));
});

test("AC-D4-FH-1 R142 from the detail of a commit of an unmerged branch, the file has its history; a poll that moves the refs keeps it", async () => {
  const m = await mount((repo) => { Object.assign(h, branchy(repo)); });
  await m.select(h.f2);
  m.fileMenu("f.txt");
  assert.ok(await m.until(() => m.bar() === "History of f.txt"), m.toasts().join("|"));
  assert.deepEqual(m.commits(), [h.f2, h.f1]);
  m.repo.git("branch", "other");
  await m.poll();
  await m.settle();
  assert.deepEqual(m.commits(), [h.f2, h.f1], "the re-read starts at the same commits");
  assert.equal(m.bar(), "History of f.txt");
});

test("AC-D4-FH-1 R143 a file with history on both lines: the commit shown is not in HEAD, so its own line is listed", async () => {
  const m = await mount((repo) => {
    Object.assign(h, branchy(repo));
    repo.git("checkout", "-q", "feat");
    h.f3 = commit(repo, "a.txt", "on feat\n", "f3", 12);
    repo.git("checkout", "-q", "main");
  });
  await m.select(h.f3);
  m.fileMenu("a.txt");
  assert.ok(await m.until(() => m.bar()));
  assert.deepEqual(m.commits(), [h.f3, h.c2, h.c1]);
});

test("AC-D4-FH-1 R143 a branch that renamed the file and was squashed into HEAD: the branch's own commits, through the rename", async () => {
  const m = await mount((repo) => {
    h.s1 = commit(repo, "a.txt", body("a"), "s1", 1);
    repo.git("checkout", "-q", "-b", "feat");
    repo.git("mv", "a.txt", "n.txt");
    h.s2 = commit(repo, "n.txt", body("a"), "s2", 2);
    h.s3 = commit(repo, "n.txt", `${body("a")}x\n`, "s3", 3);
    repo.git("checkout", "-q", "main");
    repo.git("merge", "-q", "--squash", "feat");
    when(D(4), () => repo.git("commit", "-q", "-m", "squash"));
  });
  await m.select(h.s3);
  m.fileMenu("n.txt");
  assert.ok(await m.until(() => m.bar()));
  assert.deepEqual(m.commits(), [h.s3, h.s2, h.s1]);
});

test("AC-D4-FH-1 R143 HEAD reaches the commit shown: the history starts at HEAD; the start is asked once, not for a re-read", async () => {
  const m = await mount(files);
  await m.select(h.c2);
  m.fileMenu("a.txt");
  assert.ok(await m.until(() => m.bar()));
  assert.deepEqual(m.commits(), [h.c4, h.c2, h.c1]);
  const asked = () => m.log.filter((e) => isAncestry(e.cmd, e.args)).length;
  assert.equal(asked(), 1);
  const n1 = commit(m.repo, "a.txt", "n1\n", "n1");
  await m.poll();
  assert.ok(await m.until(() => m.commits()[0] === n1));
  assert.equal(asked(), 1);
});

test("AC-D4-FH-1 R143 the history of a file of a stash starts at the commit the stash was made on", async () => {
  const m = await mount((repo) => {
    Object.assign(h, branchy(repo));
    repo.git("checkout", "-q", "feat");
    repo.put("f.txt", "f1\nf2\nwip\n");
    // Staged: the stash then has a commit for the index that names the file too.
    repo.git("add", "f.txt");
    repo.git("stash", "push", "-q", "-m", "wip");
    repo.git("checkout", "-q", "main");
  });
  assert.ok(await m.until(() => m.list("git-refs-list")?.keys.includes("stash@{0}")));
  m.press("stash@{0}", "git-refs-list");
  assert.ok(await m.until(() => m.byId("git-file-f.txt")));
  m.fileMenu("f.txt");
  assert.ok(await m.until(() => m.bar()), m.toasts().join("|"));
  assert.deepEqual(m.commits(), [h.f2, h.f1], "no commit of the stash itself");
});

test("AC-D4-FH-1 R142 Load more of a file of an unmerged branch goes on from the same commits", async () => {
  const m = await mount((repo) => { big(repo); repo.git("branch", "long"); repo.git("reset", "-q", "--hard", "main~331"); });
  await m.select(m.commits()[12]);
  m.fileMenu("f.txt");
  assert.ok(await m.until(() => m.bar() && m.commits().length === 300), `${m.commits().length} ${m.toasts().join("|")}`);
  m.press("more");
  assert.ok(await m.until(() => m.commits().length === 320), String(m.commits().length));
  assert.equal(new Set(m.commits()).size, 320);
  assert.equal(m.log.filter((e) => isAncestry(e.cmd, e.args)).length, 1, "R143: a page does not ask for the start again");
});

test("AC-D4-FH-1 R142 with no commit on HEAD yet, a file of the commit shown still has its history", async () => {
  const m = await mount((repo) => { Object.assign(h, branchy(repo)); repo.git("checkout", "-q", "--orphan", "empty"); });
  await m.select(h.f2);
  m.fileMenu("f.txt");
  assert.ok(await m.until(() => m.bar()), m.toasts().join("|"));
  assert.deepEqual(m.commits(), [h.f2, h.f1]);
});

test("AC-D4-FH-2 R142 from Files a history starts at HEAD: a file only an unmerged branch has gets the words", async () => {
  const m = await mount((repo) => { Object.assign(h, branchy(repo)); });
  await m.select(h.f2);
  m.request({ historyOf: `${m.root}/f.txt` });
  assert.ok(await m.until(() => m.toasts().includes("Git has no history of this file yet")));
  assert.equal(m.bar(), null);
});

// ---- 4: a commit with more files than the detail draws ----

const many = (repo) => {
  for (let i = 0; i < 600; i++) repo.put(`f${String(i).padStart(3, "0")}.txt`, `text-${i}\n`);
  h.all = commit(repo, "z.txt", "z\n", "all", 1);
  h.edit = commit(repo, "f550.txt", "text-550\nmore\n", "edit", 2);
};

test("AC-D4-FH-1 a press on a commit of more than 500 files opens the file asked for, not the first one", async () => {
  const m = await mount(many);
  await m.history("f550.txt");
  m.press(h.all);
  assert.ok(await m.until(() => m.view.selected === h.all && m.detail().includes("text-550")), m.detail().slice(0, 8).join("|"));
  assert.ok(m.byId("git-file-f550.txt"), "its row is drawn");
  assert.ok(!m.detail().includes("text-0"));
  assert.ok(m.detail().some((s) => s.includes("601 files")), "the count is the one of the commit");
});

test("AC-D4-FH-1 the same when that commit was selected before the file history", async () => {
  const m = await mount(many);
  await m.select(h.all);
  await m.history("f550.txt");
  m.press(h.all);
  assert.ok(await m.until(() => m.detail().includes("text-550")));
});

test("AC-D4-FH-1 a late read of the file asked for leaves the file the person opened, or chose, meanwhile", async () => {
  for (const act of [(m) => during(m.cx, (c) => m.byId("git-file-f000.txt").onClick({ click_count: 1 }, c)), (m) => m.key("right")]) {
    const m = await mount(many);
    await m.history("f550.txt");
    const slow = m.hold((cmd, args) => args.includes("--raw") && args.includes("f550.txt"));
    m.press(h.all);
    assert.ok(await m.until(() => slow.hits === 1));
    act(m);
    await m.settle();
    const before = [m.view.open?.path, m.view.chosen];
    slow.release();
    await m.settle();
    assert.deepEqual([m.view.open?.path, m.view.chosen], before);
  }
});

test("AC-D4-FH-1 a late read of the file asked for that lands after another commit was selected changes nothing", async () => {
  const m = await mount(many);
  await m.history("f550.txt");
  const slow = m.hold((cmd, args) => args.includes("--raw") && args.includes("f550.txt"));
  m.press(h.all);
  assert.ok(await m.until(() => slow.hits === 1));
  m.press(h.edit);
  assert.ok(await m.until(() => m.view.selected === h.edit && m.detail().includes("more")));
  const before = m.detail();
  slow.release();
  await m.settle();
  assert.equal(m.view.selected, h.edit);
  assert.deepEqual(m.detail(), before);
});

// ---- 5: Escape while a comparison is read ----

test("AC-D4-CMP-1 R142 Escape while a comparison is being read drops it, and goes no further", async () => {
  const m = await mount((repo) => { Object.assign(h, chain(repo)); });
  await m.select(h.c1);
  const slow = m.hold(isAncestry);
  m.cmd(h.c3);
  assert.ok(await m.until(() => slow.hits === 1));
  const { stopped } = m.cx;
  m.key("escape");
  assert.ok(m.cx.stopped > stopped, "Escape was used");
  slow.release();
  await m.settle();
  assert.ok(!m.anyComparing(), m.detail().join("|"));
  assert.equal(m.view.selected, h.c1);
  const after1 = m.cx.stopped;
  m.key("escape");
  assert.equal(m.cx.stopped, after1, "nothing is left to end");
});

// ---- 6: a later request while a file history is read ----

test("AC-D4-FH-1 R142 a Search request, a press on a commit (also the selected one), an arrow or a comparison wins over a file history still being read", async () => {
  const m = await mount(files);
  const later = {
    search: () => m.request({ commit: h.c3 }), press: () => m.press(h.c3), again: () => m.press(h.c3), arrow: () => m.key("down"), compare: () => m.cmd(h.c4),
  };
  for (const [name, act] of Object.entries(later)) {
    const slow = m.hold(isFileLog);
    m.request({ historyOf: `${m.root}/a.txt` });
    assert.ok(await m.until(() => slow.hits === 1), name);
    act();
    await m.settle(150);
    slow.release();
    await m.settle();
    assert.equal(m.bar(), null, `${name}: the late history does not cover what was asked since`);
    assert.ok(m.commits().includes(m.view.selected), name);
  }
  assert.ok(m.anyComparing(), "the comparison stands");
});

test("AC-D4-FH-1 a poll is not a later request: the file history that is being read still comes", async () => {
  const m = await mount(files);
  const slow = m.hold(isFileLog);
  m.request({ historyOf: `${m.root}/a.txt` });
  assert.ok(await m.until(() => slow.hits === 1));
  await m.poll();
  slow.release();
  assert.ok(await m.until(() => m.bar() === "History of a.txt"));
});

test("AC-D4-FH-1 a poll that takes the selected commit away does not cancel the file history that is being read", async () => {
  const m = await mount(files);
  await m.select(h.c4);
  const slow = m.hold(isFileLog, { late: true });
  m.request({ historyOf: `${m.root}/a.txt` });
  assert.ok(await m.until(() => slow.hits === 1));
  m.repo.git("reset", "-q", "--hard", h.c3);
  await m.poll();
  assert.notEqual(m.view.selected, h.c4, "control: the selection gave way");
  slow.release();
  assert.ok(await m.until(() => m.bar() === "History of a.txt"));
  assert.deepEqual(m.commits(), [h.c2, h.c1]);
});

test("AC-D4-FH-1 a re-read that comes back empty closes its own history only: the newer one still being read comes", async () => {
  const m = await mount(files);
  await m.history("a.txt");
  m.repo.git("checkout", "-q", "--orphan", "empty");
  m.repo.git("rm", "-rfq", ".");
  const only = commit(m.repo, "b.txt", "q\n", "q");
  const slow = m.hold((cmd, args) => isFileLog(cmd, args) && args.includes("b.txt"));
  m.request({ historyOf: `${m.root}/b.txt` });
  assert.ok(await m.until(() => slow.hits === 1));
  await m.poll();
  assert.ok(await m.until(() => m.bar() === null), "the old one is closed");
  slow.release();
  assert.ok(await m.until(() => m.bar() === "History of b.txt"));
  assert.deepEqual(m.commits(), [only]);
});

test("AC-D4-FH-1 a file history asked after a comparison that is still being read wins over it", async () => {
  const m = await mount(files);
  await m.select(h.c1);
  const slow = m.hold(isAncestry);
  m.cmd(h.c4);
  assert.ok(await m.until(() => slow.hits === 1));
  await m.history("a.txt");
  slow.release();
  await m.settle();
  assert.ok(!m.anyComparing(), m.detail().join("|"));
  assert.equal(m.bar(), "History of a.txt");
});

// ---- 8: a lost repo ----

test("AC-D4-CMP-3 AC-D4-FH-1 a lost repo ends the comparison and the file history, and they do not come back with it", async () => {
  const m = await mount(files), git = join(m.repo.dir, ".git"), away = join(m.repo.base, "away.git");
  for (const start of [async () => { await m.select(h.c1); m.cmd(h.c4); return m.until(() => m.anyComparing()); }, async () => { await m.history("a.txt"); return true; }]) {
    assert.ok(await start());
    renameSync(git, away);
    await m.poll();
    assert.ok(await m.until(() => m.view.read?.state === "norepo"), m.view.read?.state);
    assert.ok(!m.byId("git-filelog-bar") && !m.byId("git-detail"));
    renameSync(away, git);
    await m.poll();
    assert.ok(await m.until(() => m.view.read?.state === "ready" && m.byId("git-detail")));
    await m.settle();
    assert.equal(m.bar(), null);
    assert.ok(!m.anyComparing());
    assert.deepEqual(m.commits(), [h.c4, h.c3, h.c2, h.c1]);
  }
});

// ---- the extra read of a comparison whose commits left the loaded pages ----

test("AC-D4-CMP-3 refs that move push a compared commit out of the loaded page: git is asked once, and the comparison stays while the commit exists", async () => {
  const m = await mount(big), keys = m.commits(), [to, from] = [keys[298], keys[299]];
  await m.select(from);
  m.cmd(to);
  assert.ok(await m.until(() => m.comparing(from, to)));
  for (let i = 0; i < 3; i++) commit(m.repo, "n.txt", `${i}\n`, `n${i}`);
  await m.poll();
  await m.settle();
  assert.ok(!m.commits().includes(from), "control: it is not loaded any more");
  assert.ok(m.comparing(from, to));
  const reads = () => m.log.filter((e) => isLostRead(e.cmd, e.args));
  assert.equal(reads().length, 1);
  assert.equal(reads()[0].args[0], "--no-optional-locks");
  await m.poll();
  await m.settle();
  assert.equal(reads().length, 1, "a poll that moves nothing asks nothing");
});

test("AC-D4-CMP-3 a compared commit that is gone ends the comparison, also when the history has more pages", async () => {
  const m = await mount(big), [to, from] = m.commits();
  await m.select(from);
  m.cmd(to);
  assert.ok(await m.until(() => m.comparing(from, to)));
  m.repo.git("reset", "-q", "--hard", "main~1");
  await m.poll();
  assert.ok(await m.until(() => !m.anyComparing()), m.detail().join("|"));
  assert.equal(m.view.selected, from);
});
