// AC-AG-5, spec G8, rulings R189, R205, R206: the main read never holds up the rest of the module. A main read that never answers is given up
// like any other (the lesson of subagents-stuck.test.js), and a long one is cut in slices of 3 windows, with the list and the steps of the
// subagents between two slices. The main detail is view.details["@main"]; a turn header in the list "ag-timeline" has the key "t:<n>".
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { fixture, deps, stage, pane, mountSubagents, assistant, toolUse, filler, MIB } from "./support/subagents-kit.js";
import { during } from "./support/live-cx.js";
import { mainPath, writeMain, human, reply, aiTitle } from "./support/agents-kit.js";
import { CALL_MAX, MODULE_MS } from "../lib/subagents.js";

const REAL = Date.now;
const CWD = "/fakehome/work/app";
const MAIN = "@main";
const READING = "Reading the session…";
const READ_LIMIT = 20000; // the timeout of one transcript read
let current = null;
const test = (name, fn) => nodeTest(name, async (t) => {
  current = null;
  await fn(t);
  if (current) assert.deepEqual(current.errors.map((e) => String(e?.message ?? e)), [], "no error thrown inside a cx task or a handler");
});

const stepLine = (id, at) => assistant({ id: `m-${id}`, at, content: [toolUse(id, "Read", { file_path: `/fakehome/${id}` })] });

// One Claude pane whose session has a main transcript and one working subagent "sub" with the step s1.
async function world(t, mainLines) {
  const start = REAL(), fx = fixture(), d = deps(fx);
  d.terminal("T1", { pid: 4242, cwd: CWD, name: "claude" });
  const sess = fx.session({ pid: 4242, sessionId: "sess-T1", cwd: CWD, startedAt: start - 3_600_000 });
  const main = writeMain(fx, sess, mainLines(start), { ms: start - 5000 });
  const sub = fx.subagent(sess, "sub", { meta: { description: "Invented subagent" }, metaMs: start - 5000, logMs: start - 5000, lines: [stepLine("s1", start - 5000)] });
  const w = await stage({ fx, deps: d, start });
  t.after(() => { w.close(); fx.remove(); });
  w.setPanes([pane({ pane: "p-T1", terminal: "T1", cwd: CWD })]);
  w.setFocus("T1");
  current = w;
  return { w, d, fx, sess, main, sub };
}
const isMain = ([command, args]) => command === "/bin/sh" && args[3]?.endsWith("/-fakehome-work-app/sess-T1.jsonl");
const short = (start) => [aiTitle({ text: "Invented title" }), human({ text: "Invented question", at: start - 9000 }), reply({ at: start - 8000, content: [toolUse("a1", "Bash", { command: "echo a" })] })];

async function open(w) {
  const m = await mountSubagents(w);
  m.draw();
  await w.idle();
  m.draw();
  return m;
}
// One round of every timer, `ms` later.
async function tick(w, m, ms) {
  w.clock.advance(ms);
  await w.pass(w.waiting.length, { advance: false });
  m.draw();
}
const texts = (m) => m.texts().join(" | ");
const says = (m, text) => m.texts().some((s) => s.includes(text));
const headers = (m) => m.keys("ag-timeline").filter((k) => k.startsWith("t:"));
const stepsOf = (m, id) => m.view.details[id]?.steps.map((s) => s.id) ?? [];

test("AC-AG-5 while no main read answers, the cycles go on and the subagent updates; the timeline comes when the host answers again", async (t) => {
  const { w, d, sess, main, sub, fx } = await world(t, short);
  assert.equal(main, mainPath(sess));
  const real = d.exec;
  let lost = 0;
  d.exec = (...a) => { if (!isMain(a)) return real(...a); lost++; return new Promise(() => {}); };
  const m = await open(w);
  assert.equal(lost, 1, "the main transcript is asked for");
  assert.deepEqual(stepsOf(m, "sub"), ["s1"], "the subagent is read before it");
  assert.ok(says(m, READING), texts(m));

  // The wait doubles after each lost call, up to 4 times.
  let patience = CALL_MAX;
  for (const id of ["s2", "s3", "s4"]) {
    fx.append(sub.logFile, stepLine(id, w.clock.now()));
    await tick(w, m, READ_LIMIT + patience + 1);
    patience = Math.min(patience * 2, CALL_MAX * 4);
    assert.equal(stepsOf(m, "sub").at(-1), id, "the subagent shows its new step");
  }
  assert.equal(lost, 4, "each new cycle asks again, once");
  assert.ok(says(m, READING), texts(m));

  d.exec = real;
  await tick(w, m, READ_LIMIT + patience + 1);
  assert.deepEqual(headers(m), ["t:1"], texts(m));
  assert.ok(says(m, "Invented question"));
  assert.ok(!says(m, READING));
  assert.deepEqual(stepsOf(m, MAIN), ["a1"]);
  assert.equal(m.view.details[MAIN].failed, false);
});

test("AC-AG-5 an answer that comes after its read was given up adds nothing", async (t) => {
  const { w, d } = await world(t, short);
  const late = d.hold("exec", isMain);
  const m = await open(w);
  assert.equal(late.hits.length, 1);
  await tick(w, m, READ_LIMIT + CALL_MAX + 1);
  assert.deepEqual(headers(m), ["t:1"], texts(m));
  const detail = m.view.details[MAIN];
  late.release();
  await w.idle();
  m.draw();
  assert.equal(m.view.details[MAIN], detail);
  assert.deepEqual(headers(m), ["t:1"]);
});

test("AC-AG-5 a timeline that is drawn stays while a later main read is lost, and then gets the new turn", async (t) => {
  const { w, d, fx, main } = await world(t, short);
  const m = await open(w);
  assert.deepEqual(headers(m), ["t:1"], texts(m));
  const lost = d.hold("exec", isMain);
  fx.append(main, human({ text: "Invented second", at: w.clock.now() }));
  await tick(w, m, MODULE_MS.busy);
  assert.equal(lost.hits.length, 1);
  assert.deepEqual(headers(m), ["t:1"]);
  assert.ok(!says(m, READING), "only the first read says that it is reading");
  await tick(w, m, READ_LIMIT + CALL_MAX + 1);
  assert.deepEqual(headers(m), ["t:1", "t:2"], texts(m));
  assert.ok(says(m, "Invented second"));
});

test("R206 a long main read goes in slices of 3 windows, with the list and the subagent's new steps between them and no sleep", async (t) => {
  // 28 lines of 1 MiB: more than two slices of 12 MiB.
  const { w, d, fx, main, sub } = await world(t, (start) => [
    human({ text: "Invented question", at: start - 9000 }), ...Array.from({ length: 28 }, (_, i) => reply({ at: start - 8000, content: [toolUse(`b${i}`, "Bash", { command: filler(MIB) })] })),
  ]);
  const real = d.exec;
  const order = []; // "main", "list" or "sub", as they are asked
  d.exec = (...a) => {
    order.push(isMain(a) ? "main" : a[1][3].endsWith("/agent-sub.jsonl") ? "sub" : "list");
    // The subagent takes a step while the first slice is read.
    if (order.filter((x) => x === "main").length === 2 && order.at(-1) === "main") fx.append(sub.logFile, stepLine("s2", w.clock.now()));
    return real(...a);
  };
  const m = await open(w);
  assert.equal(m.view.details[MAIN]?.offset, statSync(main).size, `the whole transcript is read with no timer let through: ${order.join(" ")}`);
  const slices = order.join(" ").split(/ ?(?:list|sub) ?/).filter(Boolean).map((s) => s.trim().split(" ").length);
  assert.ok(slices.length >= 3 && slices.every((n) => n <= 3), `slices of 3 windows at most: ${order.join(" ")}`);
  const first = order.indexOf("main"), last = order.lastIndexOf("main");
  const between = order.slice(first, last);
  assert.equal(between.filter((x) => x === "list").length, slices.length - 1, "one list between two slices");
  assert.ok(between.includes("sub"), `the new step is read before the main read ends: ${order.join(" ")}`);
  assert.deepEqual(stepsOf(m, "sub"), ["s1", "s2"]);
  assert.equal(m.view.details[MAIN].steps.length, 28);
  assert.deepEqual(headers(m), ["t:1"]);
  assert.ok(d.calls.read.every((path) => /\/sessions\/\d+\.json$/.test(path)), "readTextFile is only for the session file (AC-AG-4)");
});

test("R228 a press on a row while a slice is read keeps the windows that the slice already has", async (t) => {
  const { w, d, main } = await world(t, (start) => [
    human({ text: "Invented question", at: start - 9000 }), ...Array.from({ length: 16 }, (_, i) => reply({ at: start - 8000, content: [toolUse(`b${i}`, "Bash", { command: filler(MIB) })] })),
  ]);
  const offsets = () => d.calls.exec.filter((e) => isMain([e.command, e.args])).map((e) => Number(e.args[4]));
  // The third window of the first slice waits: two are read.
  const held = d.hold("exec", (a) => isMain(a) && offsets().length === 3);
  const m = await open(w);
  assert.equal(held.hits.length, 1, `three windows are asked for: ${offsets()}`);
  const [first, second, third] = offsets();
  assert.ok(first === 0 && second > first && third > second, String(offsets()));
  during(w.cx, (cx) => m.view.pick("sub", cx));
  held.release();
  await w.idle();
  m.draw();
  assert.equal(m.view.selected, "sub", "control: the press was taken");
  assert.ok(offsets().length > 3 && offsets()[3] >= third, `the next read goes on from there: ${offsets()}`);
  assert.equal(m.view.details[MAIN].offset, statSync(main).size);
  assert.deepEqual(stepsOf(m, MAIN), Array.from({ length: 16 }, (_, i) => `b${i}`), "every step once");
  assert.equal(m.view.details[MAIN].talk.turns.length, 1);
});

test("R206 a slice that is lost keeps the windows already read: the next cycle goes on from there", async (t) => {
  const { w, d, main } = await world(t, (start) => [
    human({ text: "Invented question", at: start - 9000 }), ...Array.from({ length: 16 }, (_, i) => reply({ at: start - 8000, content: [toolUse(`b${i}`, "Bash", { command: filler(MIB) })] })),
  ]);
  // The first read of the second slice: the fourth of the main transcript.
  const offsets = [];
  const lost = d.hold("exec", (a) => isMain(a) && offsets.push(Number(a[1][4])) === 4);
  const m = await open(w);
  assert.equal(lost.hits.length, 1, "the second slice is asked for");
  assert.equal(m.view.details[MAIN].offset, offsets[3], "the first slice is kept");
  assert.ok(says(m, READING), texts(m));
  await tick(w, m, READ_LIMIT + CALL_MAX + 1);
  const again = d.calls.exec.filter((e) => isMain([e.command, e.args])).map((e) => Number(e.args[4]));
  assert.equal(again[4], again[3], "from the same byte, not from the start");
  assert.equal(m.view.details[MAIN].offset, statSync(main).size);
  assert.equal(m.view.details[MAIN].steps.length, 16);
  assert.deepEqual(headers(m), ["t:1"]);
});
