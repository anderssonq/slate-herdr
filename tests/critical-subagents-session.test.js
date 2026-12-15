// AC-SUB-1 [critical: data] and rule S1 (spec section 4, plan SUB.1 (e), (i), SUB.2, SUB.7):
//   The session of a pane is found by the pid of its foreground process only, and again on every cycle. The folder never picks a session:
//   two agents can share one folder. The list of the focused pane never shows the subagents of another pane or session, and an answer
//   that arrives after the focus moved (a late answer) changes nothing. Both mods follow the same rule: the module (list) and the rail (number).
// CONTRACT (plan SUB.2): readSnapshot({ target, pane, remote }, deps) of lib/subagents.js is the one reader; it answers
//   { kind: "ok", key: "<terminal>|<sessionId>", rows } or { kind: "words", words, key: null }; deps = { hc, exec, readTextFile, home }.
//   Rows have `id`; list rows are drawn in the lists `sub-working` and `sub-finished` with the subagent id as the row key; the rail button is
//   `rail-subagents` and its badge text is the number of Working rows of the focused pane. R171 (1): a missing `sessions/<pid>.json`
//   makes `resolve` try the children of the pid (`/usr/bin/pgrep -P <pid>`) and use the first child that has a session file.
//   R172 (1): `hc(["get", <terminal>, "--json"])`. The host calls are the ones of tests/support/subagents-kit.js (real /bin/sh on a fixture).
// Every fixture home is made by the kit; literal paths are /fakehome/...
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, deps, stage, mountSubagents, mountRail, pane, assistant, toolUse, SIX } from "./support/subagents-kit.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

const BASE = Date.now(); // the real clock: the staged clock starts here, so no Working row is "quiet"
const CWD = "/fakehome/work/app";
const NO_SESSION = "Can't find this agent's session";
const ID = {
  a1: "aaaaaaaaaaaaaaaa1", a2: "aaaaaaaaaaaaaaaa2", a4: "aaaaaaaaaaaaaaaa4",
  b1: "bbbbbbbbbbbbbbbb1",
  d1: "dddddddddddddddd1", d2: "dddddddddddddddd2", d3: "dddddddddddddddd3",
  c1: "cccccccccccccccc1",
};
const A_IDS = [ID.a1, ID.a2];

// One working subagent: unfinished meta, a transcript newer than the session start.
function working(fx, sess, id, description) {
  return fx.subagent(sess, id, {
    meta: { description },
    lines: [assistant({ id: `msg-${id}`, at: BASE - 4000, usage: [10, 0, 0, 5], content: [toolUse(`tu-${id}`, "Bash", { command: "echo invented" })] })],
    metaMs: BASE - 5000, logMs: BASE - 4000,
  });
}

// Two panes in ONE folder with two sessions (A: two subagents, B: one), plus a decoy session of the same folder that is the newest and
// has three subagents, so any reader that picks a session by folder (first, newest or by cwd) gets a wrong list for at least one pane.
// t3 is a wrapper: its foreground pid has no session file, its second child has one. t4 has no session at all.
function world() {
  const fx = fixture();
  const d = deps(fx);
  const A = fx.session({ pid: 4101, sessionId: "sess-aaaa-1111", cwd: CWD, startedAt: BASE - 60000 });
  const B = fx.session({ pid: 4102, sessionId: "sess-bbbb-2222", cwd: CWD, startedAt: BASE - 30000 });
  const D = fx.session({ pid: 4999, sessionId: "sess-decoy-9999", cwd: CWD, startedAt: BASE - 10000 });
  const C = fx.session({ pid: 4302, sessionId: "sess-cccc-3333", cwd: CWD, startedAt: BASE - 20000 });
  working(fx, A, ID.a1, "Alpha task one");
  working(fx, A, ID.a2, "Alpha task two");
  working(fx, B, ID.b1, "Beta task one");
  working(fx, D, ID.d1, "Decoy task one");
  working(fx, D, ID.d2, "Decoy task two");
  working(fx, D, ID.d3, "Decoy task three");
  working(fx, C, ID.c1, "Child task one");
  d.terminal("t1", { pid: 4101, cwd: CWD });
  d.terminal("t2", { pid: 4102, cwd: CWD });
  d.terminal("t3", { pid: 4300, cwd: CWD });
  d.terminal("t4", { pid: 4400, cwd: CWD });
  d.script((command) => command === "git", { code: 0, stdout: "" }); // the rail's existing Changes badge
  d.script((command) => command === "/usr/bin/pgrep", (command, args) => (args[0] === "-P" && args[1] === "4300" ? { code: 0, stdout: "4301\n4302\n" } : { code: 1, stdout: "" }));
  return { fx, d, A, B, D, C };
}

const input = (terminal) => ({ target: { terminal, space: "s1" }, pane: pane({ pane: `p-${terminal}`, terminal, cwd: CWD }), remote: false });
const idsOf = (snap) => snap.rows.map((r) => r.id).sort();
const wait = async (until, ms = 8000) => {
  const end = performance.now() + ms;
  while (!until()) {
    if (performance.now() > end) return false;
    await new Promise((resolve) => { setImmediate(resolve); });
  }
  return true;
};

// ---- the pure reader: readSnapshot ----

test("AC-SUB-1 two panes in one folder: each pane gets the subagents of its own session, never those of the newest or the decoy session of the folder", async () => {
  const { readSnapshot } = await load("lib/subagents.js");
  const { fx, d, A, B } = world();
  const a = await readSnapshot(input("t1"), d);
  assert.equal(a.kind, "ok", JSON.stringify(a));
  assert.equal(a.key, `t1|${A.sessionId}`);
  assert.deepEqual(idsOf(a), A_IDS);
  const b = await readSnapshot(input("t2"), d);
  assert.equal(b.kind, "ok", JSON.stringify(b));
  assert.equal(b.key, `t2|${B.sessionId}`);
  assert.deepEqual(idsOf(b), [ID.b1]);
  // The list script is asked for the session of the pid, and for no other session of that folder.
  const asked = d.calls.exec.filter((c) => c.kind === "list").map((c) => c.args[5]);
  assert.deepEqual(asked.sort(), [A.sessionId, B.sessionId].sort());
  assert.deepEqual(d.refused, []);
  fx.remove();
});

test("AC-SUB-1 the only session files read are sessions/<pid>.json of the pane's pid: no folder, no listing of the sessions folder", async () => {
  const { readSnapshot } = await load("lib/subagents.js");
  const { fx, d } = world();
  await readSnapshot(input("t1"), d);
  await readSnapshot(input("t2"), d);
  assert.deepEqual(d.calls.read, [`${fx.home}/.claude/sessions/4101.json`, `${fx.home}/.claude/sessions/4102.json`]);
  assert.deepEqual(d.calls.exec.filter((c) => c.command !== "/bin/sh"), [], "no other program runs when the pid has its session file");
  assert.deepEqual(d.calls.hc, [["get", "t1", "--json"], ["get", "t2", "--json"]]);
  fx.remove();
});

test("AC-SUB-1 a pane whose pid has no session file says so in words: a session of the same folder is never taken, and no list is read", async () => {
  const { readSnapshot } = await load("lib/subagents.js");
  const { fx, d } = world();
  const snap = await readSnapshot(input("t4"), d);
  assert.equal(snap.kind, "words", JSON.stringify(snap));
  assert.equal(snap.words, NO_SESSION);
  assert.equal(snap.key, null);
  assert.deepEqual(d.calls.exec.filter((c) => c.kind === "list" || c.kind === "read"), [], "no subagent list is read for a pane with no session");
  for (const c of d.calls.exec) {
    assert.equal(c.command, "/usr/bin/pgrep", "the only program that may run before a session is found");
    assert.deepEqual(c.args.slice(0, 1), ["-P"]);
    assert.match(String(c.args[1]), /^[1-9]\d*$/);
    assert.equal(c.args.length, 2);
  }
  for (const p of d.calls.read) assert.match(p, /\/\.claude\/sessions\/\d+\.json$/);
  fx.remove();
});

test("AC-SUB-1 R171 a wrapper: the pid has no session file, so the first child of the pid that has one is used, never a session picked by folder", async () => {
  const { readSnapshot } = await load("lib/subagents.js");
  const { fx, d, C } = world();
  const snap = await readSnapshot(input("t3"), d);
  assert.equal(snap.kind, "ok", JSON.stringify(snap));
  assert.equal(snap.key, `t3|${C.sessionId}`);
  assert.deepEqual(idsOf(snap), [ID.c1]);
  const pg = d.calls.exec.filter((c) => c.command === "/usr/bin/pgrep");
  assert.ok(pg.length >= 1);
  assert.deepEqual(pg[0].args, ["-P", "4300"]);
  for (const c of pg) assert.ok(c.args.length === 2 && c.args[0] === "-P" && /^[1-9]\d*$/.test(c.args[1]), `pgrep argv: ${JSON.stringify(c.args)}`);
  assert.deepEqual(d.refused, []);
  fx.remove();
});

test("AC-SUB-1 a new sessionId on the same pid swaps the list and the key (the session is read again on every call)", async () => {
  const { readSnapshot } = await load("lib/subagents.js");
  const { fx, d, A } = world();
  const first = await readSnapshot(input("t1"), d);
  assert.deepEqual(idsOf(first), A_IDS);
  const A2 = fx.session({ pid: 4101, sessionId: "sess-aaaa-4444", cwd: CWD, startedAt: BASE - 50000 });
  working(fx, A2, ID.a4, "Alpha new session task");
  const second = await readSnapshot(input("t1"), d);
  assert.equal(second.kind, "ok", JSON.stringify(second));
  assert.equal(second.key, `t1|${A2.sessionId}`);
  assert.notEqual(second.key, first.key);
  assert.equal(first.key, `t1|${A.sessionId}`);
  assert.deepEqual(idsOf(second), [ID.a4], "no row of the old session stays");
  fx.remove();
});

test("AC-SUB-1 an answer that comes late carries its own key and rows and does not touch the answer of the other pane", async () => {
  const { readSnapshot } = await load("lib/subagents.js");
  const { fx, d, A, B } = world();
  const hold = d.hold("exec", ([command, args]) => command === "/bin/sh" && args[5] === A.sessionId);
  const late = readSnapshot(input("t1"), d);
  assert.ok(await wait(() => hold.hits.length === 1), "the list of pane A started and is held");
  const b = await readSnapshot(input("t2"), d);
  assert.equal(b.key, `t2|${B.sessionId}`);
  assert.deepEqual(idsOf(b), [ID.b1]);
  hold.release();
  const a = await late;
  assert.equal(a.kind, "ok", JSON.stringify(a));
  assert.equal(a.key, `t1|${A.sessionId}`, "the late answer says which pane and session it is for, so a caller can drop it");
  assert.deepEqual(idsOf(a), A_IDS);
  assert.deepEqual(idsOf(b), [ID.b1], "the answer of B is unchanged");
  fx.remove();
});

// ---- the live mods ----

const tick = (w) => w.pass(Math.max(1, w.waiting.length), { advance: false });
// Draws, lets the loop sleepers through and waits until `done()` holds (a fixed number of rounds; no sleep of its own).
async function until(w, m, done, rounds = 40) {
  for (let i = 0; i < rounds; i++) {
    m.draw();
    if (done()) return true;
    await w.idle();
    if (!done()) await tick(w);
  }
  m.draw();
  return done();
}
const keysOf = (m) => [...m.keys("sub-working"), ...m.keys("sub-finished")].sort();
const listIs = (m, ids) => () => JSON.stringify(keysOf(m)) === JSON.stringify([...ids].sort());
const badgeOf = (m) => { const node = m.byId("rail-subagents"); return node ? m.texts(node).join("").trim() : "<no rail-subagents button>"; };

async function open({ modules = SIX, active = "subagents", hidden = false } = {}) {
  const W = world();
  const w = await stage({ fx: W.fx, deps: W.d, modules, active, hidden, start: BASE });
  w.setPanes([pane({ pane: "p1", terminal: "t1", cwd: CWD }), pane({ pane: "p2", terminal: "t2", cwd: CWD })]);
  return { ...W, w };
}

// Records what the view shows at every draw (the test's own and the ones the mod asks for) and at every cx.notify(), so a transient wrong
// state cannot slip between two looks.
function watch(w, m, show) {
  const log = [];
  let inside = false;
  const orig = w.cx.notify;
  const draw = m.draw;
  const record = () => {
    if (inside) return;
    inside = true;
    try { log.push(show()); } finally { inside = false; }
  };
  m.draw = (...a) => { const t = draw.apply(m, a); record(); return t; };
  w.cx.notify = (...a) => {
    orig.apply(w.cx, a);
    if (inside) return;
    inside = true;
    try { draw.call(m); log.push(show()); } finally { inside = false; }
  };
  return { log, stop: () => { w.cx.notify = orig; m.draw = draw; } };
}

test("control: the watch log catches a planted row of A through cx.notify and through a plain draw, and stays clean for B", () => {
  const make = () => {
    const fake = { state: "B", draw() { return fake.state; } };
    const w = { cx: { notify() {} } };
    return { fake, w, seen: watch(w, fake, () => fake.state) };
  };
  const viaNotify = make();
  viaNotify.fake.state = "A";
  viaNotify.w.cx.notify();
  assert.deepEqual(viaNotify.seen.log, ["A"]);
  const viaDraw = make();
  viaDraw.fake.state = "A";
  viaDraw.fake.draw();
  assert.deepEqual(viaDraw.seen.log, ["A"]);
  const clean = make();
  clean.w.cx.notify();
  clean.fake.draw();
  assert.deepEqual(clean.seen.log.filter((x) => x === "A"), []);
  assert.deepEqual(clean.seen.log, ["B", "B"]);
});

test("AC-SUB-1 module: the list follows the focus; each pane shows only its own session, in a folder with a newer decoy session", async () => {
  const { w, A, B, D, d } = await open();
  try {
    w.setFocus("t1", { cwd: w.fx.home });
    const m = await mountSubagents(w);
    assert.ok(await until(w, m, listIs(m, A_IDS)), `pane A shows its two subagents; drawn: ${JSON.stringify(keysOf(m))}`);
    assert.ok(m.texts().some((t) => t.includes("Alpha task one")));
    assert.ok(!m.texts().some((t) => /Beta|Decoy/.test(t)));
    w.setFocus("t2", { cwd: w.fx.home });
    assert.ok(await until(w, m, listIs(m, [ID.b1])), `pane B shows only its subagent; drawn: ${JSON.stringify(keysOf(m))}`);
    assert.ok(!m.texts().some((t) => /Alpha|Decoy/.test(t)));
    w.setFocus("t1", { cwd: w.fx.home });
    assert.ok(await until(w, m, listIs(m, A_IDS)), "and back to pane A");
    const asked = new Set(d.calls.exec.filter((c) => c.kind === "list").map((c) => c.args[5]));
    assert.ok(asked.has(A.sessionId) && asked.has(B.sessionId));
    assert.ok(!asked.has(D.sessionId), "the decoy session of the same folder is never listed");
    assert.deepEqual(w.errors, []);
    assert.deepEqual(d.refused, []);
  } finally { w.close(); }
});

test("AC-SUB-1 module: a held answer of pane A that arrives after the focus moved to B changes nothing, not even for one draw", async () => {
  const { w, A, d } = await open();
  try {
    const hold = d.hold("exec", ([command, args]) => command === "/bin/sh" && args[5] === A.sessionId);
    w.setFocus("t1", { cwd: w.fx.home });
    const m = await mountSubagents(w);
    const seen = watch(w, m, () => `${keysOf(m).join(",")}|${m.texts().join("|")}`);
    assert.ok(await until(w, m, () => hold.hits.length === 1), "the list of pane A started and is held");
    w.setFocus("t2", { cwd: w.fx.home });
    seen.log.length = 0;
    // With one host call in flight B may have to wait for A: it may or may not be shown before the release.
    await until(w, m, listIs(m, [ID.b1]), 6);
    hold.release();
    assert.ok(await until(w, m, listIs(m, [ID.b1])), `pane B shows only its subagent; drawn: ${JSON.stringify(keysOf(m))}`);
    for (let i = 0; i < 3; i++) { await tick(w); m.draw(); }
    seen.stop();
    assert.deepEqual(seen.log.filter((s) => A_IDS.some((id) => s.includes(id)) || /Alpha/.test(s)), [], "no draw after the focus move held a row of A");
    assert.ok(!m.texts().some((t) => /Alpha/.test(t)));
    assert.deepEqual(keysOf(m), [ID.b1]);
    assert.deepEqual(w.errors, []);
  } finally { w.close(); }
});

test("AC-SUB-1 module: a new sessionId on the same pid swaps the list on the next cycle", async () => {
  const { w, fx } = await open();
  try {
    w.setFocus("t1", { cwd: w.fx.home });
    const m = await mountSubagents(w);
    assert.ok(await until(w, m, listIs(m, A_IDS)));
    const A2 = fx.session({ pid: 4101, sessionId: "sess-aaaa-4444", cwd: CWD, startedAt: BASE - 50000 });
    working(fx, A2, ID.a4, "Alpha new session task");
    assert.ok(await until(w, m, listIs(m, [ID.a4])), `the new session replaces the list; drawn: ${JSON.stringify(keysOf(m))}`);
    assert.ok(!m.texts().some((t) => /Alpha task (one|two)/.test(t)));
    assert.deepEqual(w.errors, []);
  } finally { w.close(); }
});

test("AC-SUB-1 module: a pane with no session says so in words and keeps no list of another pane", async () => {
  const { w } = await open();
  try {
    w.setPanes([pane({ pane: "p1", terminal: "t1", cwd: CWD }), pane({ pane: "p4", terminal: "t4", cwd: CWD })]);
    w.setFocus("t1", { cwd: w.fx.home });
    const m = await mountSubagents(w);
    assert.ok(await until(w, m, listIs(m, A_IDS)));
    w.setFocus("t4", { cwd: w.fx.home });
    assert.ok(await until(w, m, () => m.texts().includes(NO_SESSION)), `the words show; drawn: ${JSON.stringify(m.texts())}`);
    assert.deepEqual(keysOf(m), [], "no row of the first pane stays");
  } finally { w.close(); }
});

test("AC-SUB-1 rail: the number follows the focused pane's own session (2, 1), never the decoy session of the folder (3), with the panel hidden", async () => {
  const { w, d } = await open({ active: "files", hidden: true });
  try {
    w.setFocus("t1", { cwd: w.fx.home });
    const r = await mountRail(w);
    assert.ok(await until(w, r, () => badgeOf(r) === "2"), `pane A has 2 working; badge: ${badgeOf(r)}`);
    w.setFocus("t2", { cwd: w.fx.home });
    assert.ok(await until(w, r, () => badgeOf(r) === "1"), `pane B has 1 working; badge: ${badgeOf(r)}`);
    w.setFocus("t1", { cwd: w.fx.home });
    assert.ok(await until(w, r, () => badgeOf(r) === "2"), `back to pane A; badge: ${badgeOf(r)}`);
    assert.deepEqual(d.calls.exec.filter((c) => c.kind === "list").map((c) => c.args[5]).filter((id) => /decoy/.test(id)), [], "the decoy session is never listed");
    assert.deepEqual(w.errors, []);
  } finally { w.close(); }
});

test("AC-SUB-1 rail: a held answer of pane A that arrives after the focus moved to B changes nothing, not even for one draw", async () => {
  const { w, A, d } = await open({ active: "files", hidden: true });
  try {
    const hold = d.hold("exec", ([command, args]) => command === "/bin/sh" && args[5] === A.sessionId);
    w.setFocus("t1", { cwd: w.fx.home });
    const r = await mountRail(w);
    const seen = watch(w, r, () => badgeOf(r));
    assert.ok(await until(w, r, () => hold.hits.length === 1), "the list of pane A started and is held");
    w.setFocus("t2", { cwd: w.fx.home });
    seen.log.length = 0;
    await until(w, r, () => badgeOf(r) === "1", 6);
    hold.release();
    assert.ok(await until(w, r, () => badgeOf(r) === "1"), `pane B shows 1; badge: ${badgeOf(r)}`);
    for (let i = 0; i < 3; i++) { await tick(w); r.draw(); }
    seen.stop();
    assert.deepEqual(seen.log.filter((s) => s === "2"), [], "no draw after the focus move showed the number of A");
    assert.equal(badgeOf(r), "1");
    assert.deepEqual(w.errors, []);
  } finally { w.close(); }
});

test("AC-SUB-1 rail: a new sessionId on the same pid changes the number on the next cycle", async () => {
  const { w, fx } = await open({ active: "files", hidden: true });
  try {
    w.setFocus("t1", { cwd: w.fx.home });
    const r = await mountRail(w);
    assert.ok(await until(w, r, () => badgeOf(r) === "2"));
    const A2 = fx.session({ pid: 4101, sessionId: "sess-aaaa-4444", cwd: CWD, startedAt: BASE - 50000 });
    working(fx, A2, ID.a4, "Alpha new session task");
    assert.ok(await until(w, r, () => badgeOf(r) === "1"), `the new session has 1 working; badge: ${badgeOf(r)}`);
  } finally { w.close(); }
});

test("AC-SUB-1 focus on the module itself or a mod pane (no terminal) never picks a session by folder: the last agent pane stays", async () => {
  const { w } = await open();
  try {
    w.setFocus("t2", { cwd: w.fx.home });
    const m = await mountSubagents(w);
    assert.ok(await until(w, m, listIs(m, [ID.b1])));
    w.setFocus(null, { cwd: w.fx.home });
    for (let i = 0; i < 3; i++) { await tick(w); m.draw(); }
    assert.deepEqual(keysOf(m), [ID.b1], "still the session of pane B (a folder match would give another one)");
  } finally { w.close(); }
});
