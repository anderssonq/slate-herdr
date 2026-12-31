// AC-AG-1 [critical: data] (agents spec section 6, plan AG.2, rulings R189, R190, R199, R205, risk R-AG-3):
//   With two Claude panes in one folder, the summary, the turns and the cards are those of the focused pane's session only, within one cycle
//   of a focus move. The folder never picks a main transcript. An answer about the other pane that comes late (the list or the read of the
//   main transcript) is dropped and is not drawn even once.
// CONTRACT (plan AG.2):
//   readSnapshot(...) of lib/subagents.js: the `ok` answer has `main` = { file, bornMs, mtimeMs, size } of `<project>/<sessionId>.jsonl`, or null.
//   The module reads that file with READ_SCRIPT only, and draws the list `ag-timeline` with the row keys t:<n> (turn), a:<step id> (activity
//   line), c:<subagent id> (card), n:<subagent id> (nested), m:<n> (show more), and the summary `ag-summary`. With no main transcript the
//   module opens in the Subagents view (lists `sub-working` and `sub-finished`); `ag-view-timeline` shows the words of a missing transcript.
// "Within one cycle" here: one draw after the focus move starts the cycle; when its host calls are answered, the next draw is right. No sleeper
// is let through in between.
// Every text of a session starts with the word of that session (Alpha, Beta, Decoy, Gamma). Every fixture home is made by the kit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, statSync } from "node:fs";
import { fixture, deps, stage, mountSubagents, pane, assistant, toolUse, SIX } from "./support/subagents-kit.js";
import { mainPath, writeMain, human, aiTitle, reply, result, agentCall } from "./support/agents-kit.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

const BASE = Date.now(); // the real clock: the staged clock starts here, so no Working row is "quiet"
const CWD = "/fakehome/work/app";
const NO_SESSION = "Can't find this agent's session";
const CANT_READ_MAIN = "Can't read this session's transcript";
const WORDS_OF = ["Alpha", "Beta", "Decoy", "Gamma"];
const ID = { a1: "aaaaaaaaaaaaaaaa1", a2: "aaaaaaaaaaaaaaaa2", b1: "bbbbbbbbbbbbbbbb1", d1: "dddddddddddddddd1", g1: "eeeeeeeeeeeeeeee1" };

// The main transcript of one session: a title, two turns, two steps, and one Agent call for each subagent.
function mainLines({ word, sessionId, subs, tokens }) {
  const at = BASE - 500000;
  return [
    aiTitle({ text: `${word} session title`, sessionId }),
    human({ text: `${word} first message`, at }),
    reply({ at: at + 1000, usage: [tokens, 0, 0, 0], model: `${word}-model`, content: [toolUse(`tu-${word}-1`, "Bash", { command: `echo ${word} command` })] }),
    result({ toolUseId: `tu-${word}-1`, at: at + 2000, output: "invented" }),
    human({ text: `${word} second message`, at: at + 3000 }),
    ...subs.map((id, i) => agentCall(`toolu_${id}`, { description: `${word} task ${i + 1}`, prompt: `${word} prompt`, at: at + 4000 + i * 1000, model: `${word}-model` })),
    reply({ text: `${word} answer`, at: at + 9000, model: `${word}-model` }),
  ];
}

// A subagent that works: its card has the word of its session, its id and its last step.
const working = (fx, sess, id, word, n) => fx.subagent(sess, id, {
  meta: { description: `${word} task ${n}` },
  lines: [assistant({ id: `msg-${id}`, at: BASE - 4000, usage: [10, 0, 0, 5], content: [toolUse(`tu-${id}`, "Bash", { command: `echo ${word} step` })] })],
  metaMs: BASE - 5000, logMs: BASE - 4000,
});

function session(fx, { pid, sessionId, word, subs, tokens = 1000, main = true, startedAt = BASE - 600000, slug }) {
  const s = fx.session({ pid, sessionId, cwd: CWD, startedAt, slug });
  subs.forEach((id, i) => working(fx, s, id, word, i + 1));
  if (main) writeMain(fx, s, mainLines({ word, sessionId, subs, tokens }));
  return s;
}

// Two panes in ONE folder with two sessions, plus a newer session of the same folder that no pane has (its transcript is the newest file and
// the biggest): a reader that picks a transcript by folder takes a wrong one for at least one pane. t4 has no session.
function world({ mainB = true } = {}) {
  const fx = fixture();
  const d = deps(fx);
  const A = session(fx, { pid: 4101, sessionId: "sess-aaaa-1111", word: "Alpha", subs: [ID.a1, ID.a2], tokens: 111000 });
  const B = session(fx, { pid: 4102, sessionId: "sess-bbbb-2222", word: "Beta", subs: [ID.b1], tokens: 222000, main: mainB });
  const D = session(fx, { pid: 4999, sessionId: "sess-decoy-9999", word: "Decoy", subs: [ID.d1], tokens: 333000, startedAt: BASE - 1000 });
  for (let i = 0; i < 20; i++) fx.append(mainPath(D), human({ text: `Decoy extra message ${i}`, at: BASE - 900 + i }));
  d.terminal("t1", { pid: 4101, cwd: CWD });
  d.terminal("t2", { pid: 4102, cwd: CWD });
  d.terminal("t4", { pid: 4400, cwd: CWD });
  d.script((command) => command === "/usr/bin/pgrep", { code: 1, stdout: "" });
  return { fx, d, A, B, D };
}

const input = (terminal) => ({ target: { terminal, space: "s1" }, pane: pane({ pane: `p-${terminal}`, terminal, cwd: CWD }), remote: false });
const idsOf = (snap) => snap.rows.map((r) => r.id).sort();
const wait = async (done, ms = 8000) => {
  const end = performance.now() + ms;
  while (!done()) {
    if (performance.now() > end) return false;
    await new Promise((resolve) => { setImmediate(resolve); });
  }
  return true;
};

// ---- the reader: readSnapshot ----

test("AC-AG-1 two panes in one folder: each snapshot names the main transcript of its own session, never the newest or the biggest of the folder", async () => {
  const { readSnapshot } = await load("lib/subagents.js");
  const { fx, d, A, B } = world();
  for (const [terminal, s, ids] of [["t1", A, [ID.a1, ID.a2]], ["t2", B, [ID.b1]], ["t1", A, [ID.a1, ID.a2]]]) {
    const snap = await readSnapshot(input(terminal), d);
    assert.equal(snap.kind, "ok", JSON.stringify(snap));
    assert.equal(snap.key, `${terminal}|${s.sessionId}`);
    assert.equal(snap.main?.file, mainPath(s), "the main transcript is <project>/<sessionId>.jsonl of the pane's session");
    assert.equal(snap.main.size, statSync(mainPath(s)).size);
    assert.deepEqual(idsOf(snap), ids);
  }
  assert.deepEqual(d.refused, []);
  fx.remove();
});

test("AC-AG-1 a session with no main transcript has main null, with and without subagents, when other sessions of the folder have one", async () => {
  const { readSnapshot } = await load("lib/subagents.js");
  const { fx, d, A } = world({ mainB: false });
  const alone = fx.session({ pid: 4103, sessionId: "sess-gggg-5555", cwd: CWD, startedAt: BASE - 2000 });
  d.terminal("t5", { pid: 4103, cwd: CWD });
  const mainOfA = await readSnapshot(input("t1"), d);
  assert.equal(mainOfA.main?.file, mainPath(A), "control: the snapshot of pane A has its main transcript");
  const b = await readSnapshot(input("t2"), d);
  assert.equal(b.kind, "ok", JSON.stringify(b));
  assert.equal(b.main, null);
  assert.deepEqual(idsOf(b), [ID.b1]);
  const c = await readSnapshot(input("t5"), d);
  assert.equal(c.kind, "ok", JSON.stringify(c));
  assert.equal(c.key, `t5|${alone.sessionId}`);
  assert.equal(c.main, null);
  assert.deepEqual(c.rows, []);
  fx.remove();
});

test("AC-AG-1 a session with no subagent has its own main transcript, also when its project folder has another name", async () => {
  const { readSnapshot } = await load("lib/subagents.js");
  const { fx, d } = world();
  const near = session(fx, { pid: 4104, sessionId: "sess-near-6666", word: "Gamma", subs: [] });
  const far = session(fx, { pid: 4105, sessionId: "sess-farr-7777", word: "Gamma", subs: [], slug: "-another-folder" });
  const farWithSub = session(fx, { pid: 4106, sessionId: "sess-fars-8888", word: "Gamma", subs: [ID.g1], slug: "-another-folder" });
  for (const [terminal, s] of [["t6", near], ["t7", far], ["t8", farWithSub]]) {
    d.terminal(terminal, { pid: s.pid, cwd: CWD });
    const snap = await readSnapshot(input(terminal), d);
    assert.equal(snap.kind, "ok", JSON.stringify(snap));
    assert.equal(snap.main?.file, mainPath(s), terminal);
  }
  fx.remove();
});

test("AC-AG-1 a new sessionId on the same pid gives the main transcript of the new session", async () => {
  const { readSnapshot } = await load("lib/subagents.js");
  const { fx, d, A } = world();
  const first = await readSnapshot(input("t1"), d);
  assert.equal(first.main?.file, mainPath(A));
  const next = session(fx, { pid: 4101, sessionId: "sess-gggg-5555", word: "Gamma", subs: [ID.g1] });
  const second = await readSnapshot(input("t1"), d);
  assert.equal(second.key, `t1|${next.sessionId}`);
  assert.equal(second.main?.file, mainPath(next));
  fx.remove();
});

test("AC-AG-1 a late list carries its own key and its own main transcript, and does not touch the answer of the other pane", async () => {
  const { readSnapshot } = await load("lib/subagents.js");
  const { fx, d, A, B } = world();
  const hold = d.hold("exec", ([command, args]) => command === "/bin/sh" && args[5] === A.sessionId);
  const late = readSnapshot(input("t1"), d);
  assert.ok(await wait(() => hold.hits.length === 1), "the list of pane A started and is held");
  const b = await readSnapshot(input("t2"), d);
  assert.equal(b.main?.file, mainPath(B));
  hold.release();
  const a = await late;
  assert.deepEqual([a.key, a.main?.file], [`t1|${A.sessionId}`, mainPath(A)]);
  assert.deepEqual([b.key, b.main?.file], [`t2|${B.sessionId}`, mainPath(B)]);
  fx.remove();
});

// ---- what the module draws ----

const tick = (w) => w.pass(Math.max(1, w.waiting.length), { advance: false });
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

// Every text a drawn tree holds: the children, every text argument of a call (tooltip, label, ...), text views and the row keys of its lists.
export function surface(walk, tree) {
  const out = [];
  for (const n of walk(tree)) {
    out.push(...n.kids.filter((kid) => typeof kid === "string"));
    for (const [, args] of n.calls) out.push(...args.filter((a) => typeof a === "string"));
    if (n.kind === "text-view") out.push(n.arg.markdown);
    if (Array.isArray(n.keys)) out.push(...n.keys);
  }
  return out.join("\n");
}
// The sessions that a text shows: by their word, by the ids of their subagents or by the tokens of their main agent.
const TRACES = { Alpha: ["Alpha", ID.a1, ID.a2, "111k"], Beta: ["Beta", ID.b1, "222k"], Decoy: ["Decoy", ID.d1, "333k"], Gamma: ["Gamma", ID.g1] };
export const sessionsIn = (text) => WORDS_OF.filter((word) => TRACES[word].some((trace) => text.includes(trace)));

// Records what the view shows at every draw (the test's own and the ones the mod asks for with cx.notify()).
function watch(w, m, show) {
  const log = [];
  let inside = false;
  const orig = w.cx.notify;
  const draw = m.draw;
  m.draw = (...a) => { const t = draw.apply(m, a); if (!inside) log.push(show()); return t; };
  w.cx.notify = (...a) => {
    orig.apply(w.cx, a);
    if (inside) return;
    inside = true;
    try { draw.call(m); log.push(show()); } finally { inside = false; }
  };
  return { log, stop: () => { w.cx.notify = orig; m.draw = draw; } };
}

test("control: the watch log catches one planted draw of another session, through cx.notify and through a plain draw", () => {
  const make = () => {
    const fake = { state: "Beta title", draw() { return fake.state; } };
    const w = { cx: { notify() {} } };
    return { fake, w, seen: watch(w, fake, () => sessionsIn(fake.state).join("+")) };
  };
  const viaNotify = make();
  viaNotify.fake.state = "Alpha title";
  viaNotify.w.cx.notify();
  viaNotify.fake.state = "Beta title";
  viaNotify.fake.draw();
  assert.deepEqual(viaNotify.seen.log, ["Alpha", "Beta"]);
  const viaDraw = make();
  viaDraw.fake.state = "Beta title, Alpha turn";
  viaDraw.fake.draw();
  assert.deepEqual(viaDraw.seen.log, ["Alpha+Beta"]);
});

test("control: the surface sees a trace of a session in a text, a tooltip, a label, a text view and a row key", async () => {
  const fx = fixture();
  const w = await stage({ fx, deps: deps(fx) });
  try {
    const { el, walk } = w.k;
    const seen = (node) => sessionsIn(surface(walk, el("div").child(node)));
    assert.deepEqual(seen(el("div").child("plain")), []);
    assert.deepEqual(seen(el("div").child("an Alpha title")), ["Alpha"]);
    assert.deepEqual(seen(el("div").tooltip("Beta message")), ["Beta"]);
    assert.deepEqual(seen(el("div").accessibility_label("Decoy")), ["Decoy"]);
    assert.deepEqual(seen(el("text-view", { id: "x", markdown: "Gamma answer" })), ["Gamma"]);
    assert.deepEqual(seen(Object.assign(el("virtual", "ag-timeline"), { keys: ["t:1", `c:${ID.a1}`] })), ["Alpha"]);
    assert.deepEqual(seen(el("div").child("Main 222k · 222k tokens")), ["Beta"]);
  } finally { w.close(); fx.remove(); }
});

async function open(over) {
  const W = world(over);
  const w = await stage({ fx: W.fx, deps: W.d, modules: SIX, active: "subagents", start: BASE });
  w.setPanes([["p1", "t1"], ["p2", "t2"], ["p4", "t4"]].map(([id, terminal]) => ({ ...pane({ pane: id, terminal, cwd: CWD }), status: "working" })));
  const focus = (terminal) => w.setFocus(terminal, { cwd: W.fx.home });
  return { ...W, w, focus, end: () => { w.close(); W.fx.remove(); } };
}
const shownOf = (w, m) => surface(w.k.walk, m.tree);
const keysOf = (m, kind) => m.keys("ag-timeline").filter((key) => key.startsWith(`${kind}:`));
// The whole module of one session: the title and the tokens in the summary, both turns, the activity line and the cards.
function missing(w, m, { word, cards, tokens }) {
  const summary = m.byId("ag-summary");
  const text = shownOf(w, m);
  const lacks = [];
  if (!summary || !surface(w.k.walk, summary).includes(`${word} session title`)) lacks.push("the title in the summary (ag-summary)");
  for (const part of [`Main ${tokens}`, `${word} first message`, `${word} second message`, `${word} command`]) if (!text.includes(part)) lacks.push(part);
  if (JSON.stringify(keysOf(m, "t")) !== JSON.stringify(["t:1", "t:2"])) lacks.push(`the turns, drawn ${JSON.stringify(keysOf(m, "t"))}`);
  if (JSON.stringify(keysOf(m, "a")) !== JSON.stringify([`a:tu-${word}-1`])) lacks.push(`the activity line, drawn ${JSON.stringify(keysOf(m, "a"))}`);
  if (JSON.stringify(keysOf(m, "c")) !== JSON.stringify(cards.map((id) => `c:${id}`))) lacks.push(`the cards, drawn ${JSON.stringify(keysOf(m, "c"))}`);
  return lacks;
}
const ALPHA = { word: "Alpha", cards: [ID.a1, ID.a2], tokens: "111k" };
const BETA = { word: "Beta", cards: [ID.b1], tokens: "222k" };
const GAMMA = { word: "Gamma", cards: [ID.g1], tokens: "1k" };
const isWhole = (w, m, one) => () => missing(w, m, one).length === 0;
const others = (log, word) => log.filter((text) => sessionsIn(text).some((found) => found !== word));
const mainReads = (d) => d.calls.exec.filter((c) => c.kind === "read").map((c) => c.args[3]).filter((file) => !file.includes("/subagents/"));

test("AC-AG-1 module: the summary, the turns and the cards follow the focus within one cycle, A to B and back, and no draw holds two sessions", async () => {
  const { w, d, A, B, focus, end } = await open();
  try {
    focus("t1");
    const m = await mountSubagents(w);
    await until(w, m, isWhole(w, m, ALPHA));
    assert.deepEqual(missing(w, m, ALPHA), [], "pane A shows its own session");
    assert.deepEqual(sessionsIn(shownOf(w, m)), ["Alpha"]);
    const seen = watch(w, m, () => shownOf(w, m));
    for (const [terminal, one] of [["t2", BETA], ["t1", ALPHA], ["t2", BETA]]) {
      focus(terminal);
      seen.log.length = 0;
      m.draw(); // sees the new focus and starts the cycle
      await w.idle();
      m.draw();
      assert.deepEqual(missing(w, m, one), [], `${one.word} is whole after one cycle`);
      assert.ok(seen.log.length >= 2);
      assert.deepEqual(others(seen.log, one.word), [], `no draw after the focus moved to ${one.word} held another session`);
    }
    seen.stop();
    assert.deepEqual([...new Set(mainReads(d))].sort(), [mainPath(A), mainPath(B)].sort(), "no other main transcript is read");
    assert.ok(!d.calls.read.some((path) => path.endsWith(".jsonl")), "readTextFile never reads a transcript");
    assert.deepEqual([w.errors, d.refused], [[], []]);
  } finally { end(); }
});

for (const [what, heldCall] of [
  ["read of the main transcript", (A) => ([command, args]) => command === "/bin/sh" && args[3] === mainPath(A)],
  ["list", (A) => ([command, args]) => command === "/bin/sh" && args[5] === A.sessionId],
]) {
  test(`AC-AG-1 module: a held ${what} of pane A that is answered after the focus moved to B is dropped, not drawn even once`, async () => {
    const { w, d, A, focus, end } = await open();
    try {
      const hold = d.hold("exec", heldCall(A));
      focus("t1");
      const m = await mountSubagents(w);
      assert.ok(await until(w, m, () => hold.hits.length === 1), `the ${what} of pane A started and is held`);
      const seen = watch(w, m, () => shownOf(w, m));
      focus("t2");
      // With one host call in flight B may have to wait for A: it may or may not be whole before the release.
      await until(w, m, isWhole(w, m, BETA), 6);
      hold.release();
      await until(w, m, isWhole(w, m, BETA));
      assert.deepEqual(missing(w, m, BETA), [], "pane B shows its own session");
      for (let i = 0; i < 3; i++) { await tick(w); m.draw(); }
      seen.stop();
      assert.deepEqual(others(seen.log, "Beta"), [], "no draw after the focus moved held a text, a row or a number of A");
      assert.deepEqual(missing(w, m, BETA), []);
      assert.deepEqual(w.errors, []);
    } finally { end(); }
  });
}

test("AC-AG-1 module: a new sessionId in the same pane, while the old main transcript is being read: the new session is whole and the old one never comes back", async () => {
  const { w, d, fx, A, focus, end } = await open();
  try {
    const hold = d.hold("exec", ([command, args]) => command === "/bin/sh" && args[3] === mainPath(A));
    focus("t1");
    const m = await mountSubagents(w);
    assert.ok(await until(w, m, () => hold.hits.length === 1), "the read of the old main transcript started and is held");
    session(fx, { pid: 4101, sessionId: "sess-gggg-5555", word: "Gamma", subs: [ID.g1] });
    const seen = watch(w, m, () => shownOf(w, m));
    hold.release();
    await until(w, m, isWhole(w, m, GAMMA));
    assert.deepEqual(missing(w, m, GAMMA), [], "the new session is drawn");
    for (let i = 0; i < 3; i++) { await tick(w); m.draw(); }
    seen.stop();
    assert.deepEqual(seen.log.filter((text) => sessionsIn(text).length > 1), [], "no draw holds two sessions");
    const first = seen.log.findIndex((text) => sessionsIn(text).includes("Gamma"));
    assert.deepEqual(others(seen.log.slice(first), "Gamma"), [], "nothing of the old session comes back");
  } finally { end(); }
});

test("AC-AG-1 module: the open detail of the main agent of pane A goes away with the focus; pane B opens with its own session", async () => {
  const { w, focus, end } = await open();
  try {
    focus("t1");
    const m = await mountSubagents(w);
    await until(w, m, isWhole(w, m, ALPHA));
    assert.deepEqual(missing(w, m, ALPHA), []);
    m.press("ag-timeline", "a:tu-Alpha-1");
    await w.idle();
    m.draw();
    assert.ok(m.byId("sub-detail-@main"), "a press on an activity line opens the detail of the main agent");
    assert.ok(m.keys("sub-steps").includes("tu-Alpha-1"), "with its steps");
    const seen = watch(w, m, () => shownOf(w, m));
    focus("t2");
    await until(w, m, isWhole(w, m, BETA));
    seen.stop();
    assert.deepEqual(missing(w, m, BETA), []);
    assert.equal(m.byId("sub-detail-@main"), null, "no selection of pane A stays");
    assert.deepEqual(others(seen.log, "Beta"), []);
  } finally { end(); }
});

test("AC-AG-1 module: a pane whose session has no main transcript shows its own subagents and says so, never the transcript of another session of the folder", async () => {
  const { w, d, A, focus, end } = await open({ mainB: false });
  try {
    focus("t1");
    const m = await mountSubagents(w);
    await until(w, m, isWhole(w, m, ALPHA));
    assert.deepEqual(missing(w, m, ALPHA), []);
    const seen = watch(w, m, () => shownOf(w, m));
    focus("t2");
    assert.ok(await until(w, m, () => JSON.stringify(m.keys("sub-working")) === JSON.stringify([ID.b1])), `the Subagents view of pane B is drawn: ${shownOf(w, m)}`);
    m.click(m.byId("ag-view-timeline"));
    await w.idle();
    m.draw();
    assert.ok(m.texts().includes(CANT_READ_MAIN), `the Timeline says why it is empty: ${JSON.stringify(m.texts())}`);
    for (let i = 0; i < 3; i++) { await tick(w); m.draw(); }
    seen.stop();
    assert.deepEqual(others(seen.log, "Beta"), []);
    assert.deepEqual([...new Set(mainReads(d))], [mainPath(A)]);
  } finally { end(); }
});

test("AC-AG-1 module: a main transcript that goes away is not replaced by another one of the folder", async () => {
  const { w, d, A, focus, end } = await open();
  try {
    focus("t1");
    const m = await mountSubagents(w);
    await until(w, m, isWhole(w, m, ALPHA));
    assert.deepEqual(missing(w, m, ALPHA), []);
    rmSync(mainPath(A));
    const seen = watch(w, m, () => shownOf(w, m));
    for (let i = 0; i < 4; i++) { await tick(w); m.draw(); }
    seen.stop();
    assert.deepEqual(others(seen.log, "Alpha"), []);
    assert.deepEqual([...new Set(mainReads(d))], [mainPath(A)]);
  } finally { end(); }
});

test("AC-AG-1 module: a pane with no session says so and keeps no title, turn or card; focus on a mod pane keeps the last agent pane", async () => {
  const { w, focus, end } = await open();
  try {
    focus("t1");
    const m = await mountSubagents(w);
    await until(w, m, isWhole(w, m, ALPHA));
    assert.deepEqual(missing(w, m, ALPHA), []);
    focus(null);
    for (let i = 0; i < 3; i++) { await tick(w); m.draw(); }
    assert.deepEqual(missing(w, m, ALPHA), [], "still pane A");
    assert.deepEqual(sessionsIn(shownOf(w, m)), ["Alpha"]);
    const seen = watch(w, m, () => shownOf(w, m));
    focus("t4");
    assert.ok(await until(w, m, () => m.texts().includes(NO_SESSION)), `the words show: ${JSON.stringify(m.texts())}`);
    seen.stop();
    assert.deepEqual(seen.log.flatMap(sessionsIn), [], "nothing of pane A stays, and no session is taken from the folder");
    assert.deepEqual(m.keys("ag-timeline"), []);
  } finally { end(); }
});
