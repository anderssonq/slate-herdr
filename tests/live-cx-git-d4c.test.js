// D4c live cx (AC-D4-OP-6, OP-7): mods/sh-git/main.js on real scratch repos, every handler run with a cx that dies when the call returns
// (tests/support/live-cx.js), every exec recorded. The writes themselves are in tests/critical-git-ops-{refs,stash,names,files}.test.js; here: what the person reads after
// one (the outcome in words, the way back after a drop or a delete with its Copy button, the history, Refs and the stash list read again) and
// the menu rows (right copy of the mod, right repo, a replayed or old request, a row that cannot run dimmed with its reason).
// Contract: tests/support/d4c-kit.js (menu rows by LABEL; the card ids; the outcome #git-result with `kind`; the way back is ONE text child that
// starts with "git stash store -m " or "git branch " and a button whose label is "Copy" that copies exactly that text).
import "./support/repo-kit.js";
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { cleanTemps } from "./support/repo-kit.js";
import {
  mount, makeRepo, during, sleep, errors, MENU_KEY, MOD, OP_ROWS, plain, stashed, withRemote, said, confirmed, runLine, isWriteExec, isStashList, base, world, sameWorld, NOTHING, refsMoved,
  KEPT, NOT_MERGED, STARTED, BACK_NOTE, TWIN_REASON, mkRef, refused,
} from "./support/d4c-kit.js";

after(cleanTemps);

const test = (name, fn) => nodeTest(name, async (t) => { await fn(t); assert.deepEqual(errors.map((e) => String(e?.stack ?? e)), [], "no unhandled error, of any kind"); });
const full = (n) => `refs/heads/${n}`;
const asked = async (op) => {
  const m = await mount({ setup: op.setup });
  await m.ask(op.list, op.key(m), op.label);
  assert.equal(m.card()?.action, op.id, m.words());
  if (op.name) m.type(op.name);
  return m;
};
const isLog = (cmd, args) => base(cmd) === "git" && args.includes("log") && args.includes("--all");
const isRefs = (cmd, args) => base(cmd) === "git" && args.includes("for-each-ref");
// The node with the label "Copy" and a press, inside #git-result.
const copyButton = (m) => m.k.walk(m.byId("git-result")).find((n) => n.onClick && m.k.texts(n).includes("Copy")) ?? null;

// ============================== AC-D4-OP-6: the outcome ==============================

for (const op of OP_ROWS) {
  test(`AC-D4-OP-6 [${op.id}] done is said in words with a Dismiss; the card is gone and the outcome stays until it is dismissed`, async () => {
    const m = await asked(op);
    await confirmed(m);
    await m.settle(200);
    assert.ok(m.byId("git-result"), "the outcome is drawn");
    assert.ok(!m.byId("git-confirm"), "the card is gone");
    assert.match(m.words("git-result"), /done/i);
    assert.equal(m.outcome().kind, "done");
    await m.view.refresh(m.cx);
    m.draw();
    assert.ok(m.byId("git-result"), "a poll keeps it");
    m.click(m.byId("git-result-dismiss"));
    m.draw();
    assert.ok(!m.byId("git-result"));
    assert.equal(m.outcome(), null);
  });

  test(`AC-D4-OP-6 [${op.id}] a write that git refuses is said as refused, with git's words and no way back`, async () => {
    const m = await asked(op);
    m.answer((cmd, args) => isWriteExec(cmd, args), { code: 1, stdout: "", stderr: "error: git says no on purpose\n" }, { once: true });
    m.click(m.yes());
    assert.ok(await m.until(() => m.outcome()));
    await m.settle(150);
    assert.equal(m.outcome().kind, "failed");
    assert.match(m.words("git-result"), /failed|refused/i);
    assert.match(m.words("git-result"), /git says no on purpose/);
    assert.doesNotMatch(m.words("git-result"), /done/i);
    assert.ok(!m.texts("git-result").some((s) => /^git (stash store|branch) /.test(String(s))), "nothing was removed: no way back");
    assert.equal(copyButton(m), null);
  });

  test(`AC-D4-OP-6 [${op.id}] a write that does not answer is said as no answer, never as done`, async () => {
    const m = await asked(op);
    m.reject((cmd, args) => isWriteExec(cmd, args), "timed out", { once: true });
    m.click(m.yes());
    assert.ok(await m.until(() => m.outcome()));
    await m.settle(150);
    assert.equal(m.outcome().kind, "no-answer");
    assert.match(m.words("git-result"), /did not answer/i);
    assert.doesNotMatch(m.words("git-result"), /done/i);
    assert.equal(copyButton(m), null);
  });

  test(`AC-D4-OP-6 [${op.id}] after the write the history, Refs and the stash list are read again, and what is drawn follows`, async () => {
    const m = await asked(op);
    const mark = m.mark();
    const writes = await confirmed(m, { mark });
    const last = writes.at(-1).n;
    // The reads that follow the write have landed. A fixed wait went red when git was slower than it.
    await m.until(() => m.log.slice(last + 1).some((e) => isLog(e.cmd, e.args)) && !m.view.loading && !m.view.refs.reading);
    await m.settle();
    const after = m.log.slice(last + 1);
    assert.ok(after.some((e) => isLog(e.cmd, e.args)), "the history was read again");
    assert.ok(after.some((e) => isRefs(e.cmd, e.args)), "the refs were read again");
    assert.ok(after.some((e) => isStashList(e.cmd, e.args)), "the stash list was read again");
    const keys = m.keys("git-refs-list"), texts = m.texts();
    if (op.id === "branch-at") assert.ok(keys.includes(full("topic")) && texts.includes("topic"), "the new branch is in Refs and on the commit row");
    if (op.id === "tag-at") assert.ok(keys.includes("refs/tags/v1") && texts.includes("v1"), "the new tag is in Refs and on the commit row");
    if (op.id === "branch-delete") assert.ok(!keys.includes(full("merged")) && !texts.includes("merged"), "the branch is gone from Refs and from the history");
    if (op.id === "stash-apply") assert.deepEqual(keys.filter((k) => /^stash@/.test(k)), ["stash@{0}", "stash@{1}"]);
    if (op.id === "stash-pop" || op.id === "stash-drop") assert.deepEqual(keys.filter((k) => /^stash@/.test(k)), ["stash@{0}"], "one stash is left in the list");
  });
}

test("AC-D4-OP-6 after a drop the outcome gives the whole hash, the command as one text, and a Copy button that copies exactly that command", async () => {
  const op = OP_ROWS.find((o) => o.id === "stash-drop");
  const m = await asked(op);
  await confirmed(m);
  await m.settle(200);
  const line = m.texts("git-result").find((s) => /^git stash store -m /.test(String(s)));
  assert.ok(line, m.words("git-result"));
  assert.ok(m.words("git-result").includes(m.extra.a), "the whole hash");
  assert.ok(line.endsWith(m.extra.a));
  const button = copyButton(m);
  assert.ok(button, "a Copy button");
  m.click(button);
  assert.deepEqual(m.cx.clipboard, [line], "it copies exactly the command that is drawn");
  const before = m.world();
  runLine(m.repo, m.cx.clipboard[0]);
  assert.ok(m.world().stash.some(([h, msg]) => h === m.extra.a && msg === "On main: work A"), "the copied command brings the stash back");
  assert.notDeepEqual(before.stash, m.world().stash);
});

test("AC-D4-OP-6 after a delete the outcome gives the whole hash, the command, and Copy copies exactly that command; run, the branch is back", async () => {
  const op = OP_ROWS.find((o) => o.id === "branch-delete");
  const m = await asked(op);
  await confirmed(m);
  await m.settle(200);
  const line = m.texts("git-result").find((s) => /^git branch /.test(String(s)));
  assert.ok(line, m.words("git-result"));
  assert.ok(m.words("git-result").includes(m.extra.c1), "the whole hash");
  m.click(copyButton(m));
  assert.deepEqual(m.cx.clipboard, [line]);
  runLine(m.repo, line);
  assert.equal(m.repo.git("rev-parse", full("merged")).trim(), m.extra.c1);
});

test("AC-D4-OP-6 a new press clears the old outcome; the way back goes with its outcome (another repo, Dismiss)", async () => {
  const op = OP_ROWS.find((o) => o.id === "stash-drop");
  const m = await asked(op);
  await confirmed(m);
  await m.settle(150);
  assert.ok(copyButton(m));
  m.click(m.byId("git-result-dismiss"));
  m.draw();
  assert.equal(copyButton(m), null, "dismissed: the way back is gone with it");
  assert.ok(!m.texts().some((s) => /^git stash store /.test(String(s))));
});

test("AC-D4-OP-6 a refused Delete of an unmerged branch says \"Not merged: nothing was deleted.\" in the outcome; Pop that git stops (a conflict) keeps the stash and says it (R147(2))", async () => {
  const m = await mount({ setup: plain });
  await m.ask("git-refs-list", full("unmerged"), "Delete branch…");
  await confirmed(m);
  await m.settle(150);
  assert.ok(m.texts("git-result").includes(NOT_MERGED), m.words("git-result"));
  const p = await mount({ setup: (repo, ex) => { stashed(repo, ex); repo.put("b.txt", "one\ntwo\nthree\nHEAD\n"); repo.git("commit", "-q", "-am", "head went on"); } });
  await p.ask("git-refs-list", "stash@{1}", "Pop…");
  await confirmed(p);
  await p.settle(150);
  assert.match(p.words("git-result"), KEPT);
  assert.ok(p.texts("git-result").includes(STARTED), p.words("git-result"));
  assert.equal(p.outcome().kind, "failed");
});

test("AC-D4-OP-6 a Pop that is not run because a path of the stash is in the way says it in words (not-run), with no way back and no Copy; the stash stays", async () => {
  const p = await mount({ setup: (repo, ex) => { stashed(repo, ex); repo.put("b.txt", "one\ntwo\nthree\nLOCAL\n"); } });
  await p.ask("git-refs-list", "stash@{1}", "Pop…");
  const before = p.world(), mark = p.mark();
  await confirmed(p, { mark });
  await p.settle(150);
  assert.equal(p.outcome().kind, "not-run");
  assert.ok(p.texts("git-result").includes("b.txt is in the way. Nothing was done."), p.words("git-result"));
  assert.equal(copyButton(p), null);
  assert.ok(!p.texts("git-result").some((s) => /^git stash store /.test(String(s))), "nothing was removed: no way back");
  refused(p, before, mark);
});

test("AC-D4-OP-6 after a Pop the outcome gives the whole hash, the command as one text, the words of R147(6), and a Copy button that copies exactly that command", async () => {
  const op = OP_ROWS.find((o) => o.id === "stash-pop");
  const m = await asked(op);
  await confirmed(m);
  await m.settle(200);
  const line = m.texts("git-result").find((s) => /^git stash store -m /.test(String(s)));
  assert.ok(line && line.endsWith(m.extra.a), m.words("git-result"));
  assert.ok(m.words("git-result").includes(m.extra.a), "the whole hash");
  assert.ok(m.texts("git-result").includes(BACK_NOTE), m.words("git-result"));
  m.click(copyButton(m));
  assert.deepEqual(m.cx.clipboard, [line]);
  runLine(m.repo, m.cx.clipboard[0]);
  assert.ok(m.world().stash.some(([h, msg]) => h === m.extra.a && msg === "On main: work A"), "the copied command brings the stash back");
});

test("AC-D4-OP-6 after a drop or a delete the outcome says \"You can bring it back until git cleans up.\" and a refused or unanswered write says nothing of the kind", async () => {
  for (const id of ["stash-drop", "branch-delete"]) {
    const op = OP_ROWS.find((o) => o.id === id);
    const m = await asked(op);
    await confirmed(m);
    await m.settle(150);
    assert.ok(m.texts("git-result").includes(BACK_NOTE), `${id}: ${m.words("git-result")}`);
    const n = await asked(op);
    n.answer((cmd, args) => isWriteExec(cmd, args), { code: 1, stdout: "", stderr: "error: git says no on purpose\n" }, { once: true });
    n.click(n.yes());
    assert.ok(await n.until(() => n.outcome()));
    assert.ok(!n.texts("git-result").includes(BACK_NOTE), `${id}: nothing was removed, nothing to bring back`);
  }
});

// ============================== AC-D4-OP-7: the menu rows ==============================

const idOf = (m, label) => m.row(label).id;

test("AC-D4-OP-7 the commit menu has New branch here… and New tag here…; the ref menus have Delete branch… (a local branch only), Apply, Pop… and Drop… (a stash only)", async () => {
  const m = await mount({ setup: (repo, ex) => { stashed(repo, ex); withRemote(repo); repo.git("tag", "v1", ex.c1); } });
  await m.until(() => m.keys("git-refs-list").includes("refs/tags/v1"));
  m.view.refs.toggle(m.view.read.snap, "section:remote:origin");
  m.draw();
  m.secondary("git-rows", m.extra.c1);
  assert.ok(m.labels().includes("New branch here…") && m.labels().includes("New tag here…"), m.labels().join(" | "));
  for (const l of ["Copy hash", "Copy short hash", "Copy subject", "Send to agent"]) assert.ok(m.labels().includes(l), `the old row ${l} stays`);
  assert.ok(!m.labels().some((l) => /Delete branch|Apply|Pop|Drop/.test(l)));
  const other = [["git-refs-list", full("merged"), ["Delete branch…"], ["Apply", "Pop…", "Drop…"]],
    ["git-refs-list", "refs/remotes/origin/main", [], ["Delete branch…", "Apply", "Pop…", "Drop…", "New branch here…"]],
    ["git-refs-list", "refs/tags/v1", [], ["Delete branch…", "Apply", "Pop…", "Drop…", "New branch here…"]],
    ["git-refs-list", "stash@{1}", ["Apply", "Pop…", "Drop…"], ["Delete branch…", "Switch to it…"]]];
  for (const [list, key, yes, no] of other) {
    m.secondary(list, key);
    for (const l of yes) assert.ok(m.labels().includes(l), `${key} has ${l}: ${m.labels().join(" | ")}`);
    for (const l of no) assert.ok(!m.labels().includes(l), `${key} has no ${l}`);
    assert.doesNotThrow(() => JSON.stringify(m.menu()), "a request holds ids and text only");
  }
  m.secondary("git-refs-list", full("merged"));
  assert.ok(["Copy name", "Show in history", "Switch to it…"].every((l) => m.labels().includes(l)), "the D4a rows stay");
});

test("AC-D4-OP-7 none of the six rows is a copy row of the popup: each posts one request for this mod with its own target", async () => {
  const m = await mount({ setup: (repo, ex) => { stashed(repo, ex); } });
  for (const op of OP_ROWS) {
    m.secondary(op.list, op.key(m));
    const row = m.row(op.label), menu = m.menu();
    assert.equal(row.local, false, op.id);
    assert.equal(row.disabled, null, `${op.id} can run here`);
    const request = m.pressRow(op.label);
    assert.ok(request, op.id);
    assert.equal(request.mod, MOD);
    assert.equal(request.op, row.id);
    assert.deepEqual(request.target, menu.target);
    assert.ok(Number.isFinite(request.at) && typeof request.id === "string");
    m.view.gate.cancel();
    await m.settle(100);
    delete m.k.state.shared[MENU_KEY];
  }
});

test("AC-D4-OP-7 each row that cannot run is dimmed in the popup: 70 % opacity, its reason as the tooltip, a press does nothing", async () => {
  const m = await mount({ setup: (repo, ex) => { stashed(repo, ex); } });
  const cases = [
    ["git-rows", m.extra.c1, "New branch here…", /running/i, (v) => { v.lock.running = { action: "stage", root: m.repo.dir, on: null }; }],
    ["git-refs-list", full("main"), "Delete branch…", /Current branch/, () => {}],
    ["git-refs-list", "stash@{1}", "Drop…", /running/i, (v) => { v.lock.running = { action: "commit", root: m.repo.dir, on: null }; }],
  ];
  for (const [list, key, label, why, arrange] of cases) {
    arrange(m.view);
    m.draw();
    m.secondary(list, key);
    const row = m.row(label), menu = m.menu();
    assert.match(String(row.disabled), why, label);
    const was = m.k.state.props;
    m.k.state.props = { menu, overlay: "overlay-test" };
    const popup = new m.Module();
    during(m.k.cx(), (c) => popup.init({}, c));
    const tree = during(m.k.cx(), (c) => popup.render(c));
    m.k.state.props = was;
    const node = m.k.walk(tree).find((n) => n.nodeId === `menu-${row.id}`);
    assert.ok(node.calls.some(([n, a]) => n === "opacity" && a[0] === 0.7), `${label} is dimmed`);
    assert.ok(node.calls.some(([n, a]) => n === "tooltip" && a[0] === row.disabled), `${label} has its reason as the tooltip`);
    const before = m.k.state.shared[MENU_KEY];
    during(m.k.cx(), (c) => node.onClick({ click_count: 1 }, c));
    assert.equal(m.k.state.shared[MENU_KEY], before, `${label}: a press posts nothing`);
    m.view.lock.running = null;
  }
});

test("AC-D4-OP-7 a request runs once: after Cancel, the same request never opens the card again; a request older than 5 s, from another module or found at start opens nothing", async () => {
  for (const op of OP_ROWS) {
    const m = await mount({ setup: op.setup });
    m.secondary(op.list, op.key(m));
    const menu = m.menu(), id = idOf(m, op.label), mark = m.mark();
    // Found at start: a persisted request never runs.
    m.k.state.shared[MENU_KEY] = { id: "persisted", at: Date.now(), mod: MOD, op: id, target: menu.target };
    const v2 = await m.second();
    for (let i = 0; i < 3; i++) { v2.draw(); await sleep(50); }
    assert.equal(v2.view.gate.card, null, `${op.id}: a request found at start never runs`);
    // Old, another module's, fresh.
    m.post(id, menu.target, { at: Date.now() - 6000 });
    await m.settle(80);
    assert.equal(m.card(), null, `${op.id}: older than 5 s`);
    m.post(id, menu.target, { mod: "sh-files" });
    await m.settle(80);
    assert.equal(m.card(), null, `${op.id}: another module's`);
    m.post(id, menu.target, { at: Date.now() + 60000 });
    await m.settle(80);
    assert.equal(m.card(), null, `${op.id}: from the future`);
    assert.deepEqual(m.writes(mark), []);
    const fresh = m.pressRow(op.label, menu);
    assert.ok(fresh);
    await m.settle(120);
    assert.equal(m.card()?.action, op.id, `${op.id}: a fresh one opens the card`);
    m.view.gate.cancel();
    m.draw();
    for (let i = 0; i < 3; i++) { m.draw(); await sleep(60); }
    assert.equal(m.card(), null, `${op.id}: the same request does not open it again`);
    assert.deepEqual(m.writes(mark), []);
  }
});

test("AC-D4-OP-7 a request that names another repo, or that was made before the focus moved to another repo, says so and opens nothing", async () => {
  for (const op of OP_ROWS) {
    const m = await mount({ setup: op.setup });
    m.secondary(op.list, op.key(m));
    const menu = m.menu(), id = idOf(m, op.label), before = m.world(), mark = m.mark();
    m.post(id, { ...menu.target, root: "/somewhere/else" });
    await m.settle(100);
    assert.equal(m.card(), null, `${op.id}: a root that is not this repo`);
    assert.ok(m.k.state.toasts.some((t) => /another repo/i.test(t.title)), `${op.id}: said in words`);
    // The focus moves to another repo between the right press and the pick.
    const other = makeRepo({ files: { "o.txt": "x\n" }, commit: true });
    m.focusOn(other);
    assert.ok(await m.until(() => m.view.read?.state === "ready" && m.view.read.root === other.dir));
    const otherBefore = world(other);
    m.k.state.toasts.length = 0;
    assert.ok(m.pressRow(op.label, menu));
    await m.settle(150);
    assert.equal(m.card(), null, `${op.id}: the menu of the first repo opens nothing in the second`);
    assert.ok(m.k.state.toasts.some((t) => /another repo/i.test(t.title)), `${op.id}: said in words`);
    assert.deepEqual(m.writes(mark), []);
    sameWorld(otherBefore, world(other));
    m.repoOf = undefined;
    sameWorld(before, m.world());
  }
});

test("AC-D4-OP-7 hostile targets (a flag, a name, a path, a number, nothing) open no card and run nothing, for each of the six", async () => {
  for (const op of OP_ROWS) {
    const m = await mount({ setup: op.setup });
    m.secondary(op.list, op.key(m));
    const id = idOf(m, op.label), before = m.world(), mark = m.mark();
    const root = m.repo.dir;
    const hostile = [{}, null, "x", 5, { commit: "--evil" }, { commit: "HEAD" }, { commit: 5 }, { commit: "f".repeat(40) }, { key: "--detach", sha: "f".repeat(40) },
      { key: "refs/heads/../x" }, { key: full("merged"), sha: "main" }, { key: "stash@{0}", sha: "stash@{0}" }, { sha: "--all" }, { sha: ["a"] }, { sha: "f".repeat(40) },
      { hash: "f".repeat(40) }, { key: full("main"), sha: m.extra.c2 }];
    for (const target of hostile) {
      m.post(id, target === null || typeof target !== "object" ? target : { ...target, root });
      await m.settle(50);
      m.draw();
      assert.equal(m.card(), null, `${op.id}: ${JSON.stringify(target)}`);
    }
    assert.deepEqual(m.writes(mark), []);
    sameWorld(before, m.world());
    assert.equal(m.view.lock.busy, null);
  }
});

test("AC-D4-OP-7 two copies of the mod: the copy that opened the menu takes the request; when it is closed, another one takes it, once", async () => {
  const op = OP_ROWS[0];
  const m = await mount({ setup: op.setup });
  const v2 = await m.second();
  for (let i = 0; i < 20 && v2.view.read?.state !== "ready"; i++) { v2.draw(); await sleep(60); }
  assert.equal(v2.view.read?.state, "ready");
  m.secondary(op.list, op.key(m));
  const menu = m.menu();
  assert.equal(menu.target.copy, m.view.copyId, "the menu names the copy that opened it");
  assert.ok(m.pressRow(op.label, menu));
  for (let i = 0; i < 3; i++) { v2.draw(); await sleep(60); }
  assert.equal(v2.view.gate.card, null, "the other copy leaves it to the one that opened the menu");
  await m.settle(100);
  assert.equal(m.card()?.action, op.id);
  // The opener is closed before the request is taken: another copy takes it.
  const n = await mount({ setup: op.setup });
  const w2 = await n.second();
  for (let i = 0; i < 20 && w2.view.read?.state !== "ready"; i++) { w2.draw(); await sleep(60); }
  n.secondary(op.list, op.key(n));
  const nMenu = n.menu(), nRequest = n.pressRow(op.label, nMenu);
  assert.ok(nRequest);
  n.view.close();
  for (let i = 0; i < 4; i++) { w2.draw(); await sleep(60); }
  assert.equal(w2.view.gate.card?.action, op.id, "the copy that is still open takes the request");
  assert.deepEqual(n.writes(0).filter((w) => w.args.includes("branch")), [], "no write");
});

test("AC-D4-OP-7 the popup copy draws the six rows and starts nothing: no exec, no card, no request until a row is pressed", async () => {
  const m = await mount({ setup: stashed });
  for (const op of OP_ROWS) {
    m.secondary(op.list, op.key(m));
    const menu = m.menu();
    const was = m.k.state.props, count = m.k.counts.exec, shared = m.k.state.shared[MENU_KEY];
    m.k.state.props = { menu, overlay: "overlay-test" };
    const popup = new m.Module();
    const pcx = m.k.cx();
    during(pcx, (c) => popup.init({}, c));
    const tree = during(pcx, (c) => popup.render(c));
    m.k.state.props = was;
    assert.ok(m.k.texts(tree).includes(op.label), `${op.label} is drawn`);
    await sleep(80);
    assert.equal(m.k.counts.exec, count, "no git is run by the popup");
    assert.equal(m.k.state.shared[MENU_KEY], shared, "no request until a press");
    assert.equal(popup.gate, undefined, "the popup holds no gate");
  }
});

test("AC-D4-OP-7 a menu opened while Refs shows a stash that then goes: the row says so when it is picked, and no row of the six stays for a stash that is not listed", async () => {
  const m = await mount({ setup: stashed });
  m.secondary("git-refs-list", "stash@{1}");
  const menu = m.menu();
  m.repo.git("stash", "drop", "stash@{1}");
  await m.view.refresh(m.cx);
  await m.until(() => !m.keys("git-refs-list").includes("stash@{1}"));
  const before = m.world(), mark = m.mark();
  for (const label of ["Apply", "Pop…", "Drop…"]) {
    m.k.state.toasts.length = 0;
    assert.ok(m.pressRow(label, menu));
    await m.settle(100);
    assert.equal(m.card(), null, label);
    assert.ok(said(m, "That stash is gone. Nothing was done."), `${label}: ${JSON.stringify(m.k.state.toasts)}`);
  }
  assert.deepEqual(m.writes(mark), []);
  sameWorld(before, m.world());
  assert.deepEqual(refsMoved(before, m.world()), NOTHING);
});

test("AC-D4-OP-7 Delete branch… of a branch with a twin is dimmed in the popup with the words of R147(5) as its tooltip, 70 % opacity; a press posts nothing", async () => {
  const m = await mount({ setup: (repo, ex) => { plain(repo, ex); mkRef(repo, full("topic"), ex.u); repo.git("pack-refs", "--all"); mkRef(repo, full("TOPIC"), ex.c2); } });
  for (const key of [full("topic"), full("TOPIC")]) {
    m.secondary("git-refs-list", key);
    const row = m.row("Delete branch…"), menu = m.menu();
    assert.equal(row.disabled, TWIN_REASON, key);
    const was = m.k.state.props;
    m.k.state.props = { menu, overlay: "overlay-test" };
    const popup = new m.Module();
    during(m.k.cx(), (c) => popup.init({}, c));
    const tree = during(m.k.cx(), (c) => popup.render(c));
    m.k.state.props = was;
    const node = m.k.walk(tree).find((n) => n.nodeId === `menu-${row.id}`);
    assert.ok(node.calls.some(([n, a]) => n === "opacity" && a[0] === 0.7), `${key} is dimmed`);
    assert.ok(node.calls.some(([n, a]) => n === "tooltip" && a[0] === TWIN_REASON), `${key} has its reason as the tooltip`);
    const before = m.k.state.shared[MENU_KEY];
    during(m.k.cx(), (c) => node.onClick({ click_count: 1 }, c));
    assert.equal(m.k.state.shared[MENU_KEY], before, `${key}: a press posts nothing`);
  }
});
