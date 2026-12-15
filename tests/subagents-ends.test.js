// Delivery 1b, AC-SUB-24, rulings R180 and R181: the SubagentStop end records as a second source of "this subagent ended".
// Contract (R181):
//   the hook appends {"v":1,"agent_id","agent_type","at"} lines to $HOME/.local/state/slate-herdr/subagents/<session id>.jsonl
//   LIST_SCRIPT (same arguments) also reads the last 256 KiB of that file and prints one `E<tab><agent_id><tab><at>` line per valid
//     record, before the final `Z` line; the Z count stays the number of metas. A bad line (bad JSON, bad id, no at) gives no E line.
//     A missing file gives no E line.
//   parseList(stdout) -> { complete, dir, items, ends }   ends: Map id -> at (ms)
//   list(session, deps) items carry `end` (ms or null)
//   rowsOf(items, session, now): stoppedByUser -> stopped; else finished OR an end -> finished. An end beats Working, quiet, Interrupted and
//     the revive rule. An end for an id that has no meta adds no row. No record file: exactly the states of delivery 1.
// The record file is fixture data written with node fs under the fixture home (the kit runs the real script with HOME = the fixture).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, deps, pane } from "./support/subagents-kit.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const claude = () => load("lib/subagents-claude.js");
const sub = () => load("lib/subagents.js");

const AT = 1_800_000_000_123;
const START = 1_800_000_000_000;
const rec = (id, at = AT, type = "reviewer") => `${JSON.stringify({ v: 1, agent_id: id, agent_type: type, at })}\n`;
const recordsDir = (fx) => join(fx.home, ".local", "state", "slate-herdr", "subagents");
function writeRecords(fx, sessionId, text) {
  mkdirSync(recordsDir(fx), { recursive: true });
  writeFileSync(join(recordsDir(fx), `${sessionId}.jsonl`), text);
}
const eLines = (stdout) => stdout.split("\n").filter((l) => l.startsWith("E\t"));

async function runList(fx, d, sess) {
  const c = await claude();
  const [command, args] = c.listArgs({ home: fx.home, slug: c.projectSlug(sess.cwd), sessionId: sess.sessionId });
  const r = await d.exec(command, args, { timeout: 5000 });
  assert.equal(r.code, 0, r.stderr);
  return r.stdout;
}
async function withSession(fn, { subs = ["aaa", "bbb"] } = {}) {
  const fx = fixture();
  try {
    const d = deps(fx);
    const sess = fx.session({ pid: 4242, sessionId: "sess-1", startedAt: Date.now() - 3_600_000 });
    for (const id of subs) fx.subagent(sess, id, { meta: { description: `Invented ${id}` } });
    return await fn({ fx, d, sess });
  } finally { fx.remove(); }
}

// ---- the real LIST_SCRIPT ----

test("AC-SUB-24 LIST_SCRIPT prints one E line per valid record, in file order, with the id and the time", async () => {
  await withSession(async ({ fx, d, sess }) => {
    writeRecords(fx, "sess-1", rec("aaa", AT) + rec("bbb", AT + 5) + rec("ccc", AT + 9, ""));
    const out = await runList(fx, d, sess);
    assert.deepEqual(eLines(out), [`E\taaa\t${AT}`, `E\tbbb\t${AT + 5}`, `E\tccc\t${AT + 9}`]);
  });
});

test("AC-SUB-24 the E lines come before the last line, and the last line is Z with the number of metas", async () => {
  await withSession(async ({ fx, d, sess }) => {
    writeRecords(fx, "sess-1", rec("aaa") + rec("bbb") + rec("ccc") + rec("ddd") + rec("eee"));
    const lines = (await runList(fx, d, sess)).split("\n").filter(Boolean);
    assert.equal(lines.at(-1), "Z\t2", "the Z count stays the number of metas, not of records");
    const lastE = lines.map((l, i) => (l.startsWith("E\t") ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
    assert.equal(lines.filter((l) => l.startsWith("E\t")).length, 5);
    assert.ok(lastE < lines.length - 1, "every E line is before Z");
  });
});

test("AC-SUB-24 a bad line gives no E line: bad JSON, a bad id, a missing at; the good lines around it still count", async () => {
  await withSession(async ({ fx, d, sess }) => {
    const bad = [
      "this is not json\n",
      "{ broken json\n",
      `${JSON.stringify({ v: 1, agent_id: "a/b", agent_type: "x", at: AT })}\n`,
      `${JSON.stringify({ v: 1, agent_id: "", agent_type: "x", at: AT })}\n`,
      `${JSON.stringify({ v: 1, agent_id: "x".repeat(65), agent_type: "x", at: AT })}\n`,
      `${JSON.stringify({ v: 1, agent_id: "has space", agent_type: "x", at: AT })}\n`,
      `${JSON.stringify({ v: 1, agent_id: "noat", agent_type: "x" })}\n`,
      `${JSON.stringify({ v: 1, agent_type: "x", at: AT })}\n`,
      "\n",
    ].join("");
    writeRecords(fx, "sess-1", rec("first") + bad + rec("last", AT + 1));
    assert.deepEqual(eLines(await runList(fx, d, sess)), [`E\tfirst\t${AT}`, `E\tlast\t${AT + 1}`]);
  });
});

test("AC-SUB-24 only the last 256 KiB of the record file is read", async () => {
  await withSession(async ({ fx, d, sess }) => {
    const junk = `${"x".repeat(99)}\n`.repeat(3100);
    const text = rec("old1") + junk + rec("new1", AT + 1) + rec("new2", AT + 2);
    assert.ok(Buffer.byteLength(text) > 300 * 1024, "the file is over 300 KiB");
    writeRecords(fx, "sess-1", text);
    assert.deepEqual(eLines(await runList(fx, d, sess)), [`E\tnew1\t${AT + 1}`, `E\tnew2\t${AT + 2}`]);
  });
});

test("AC-SUB-24 a record file of a valid line that the 256 KiB cut splits in two gives no E line for it, and the lines after it still count", async () => {
  await withSession(async ({ fx, d, sess }) => {
    const first = rec("cutme");
    const last = rec("kept", AT + 3);
    // The file is 30 bytes over 256 KiB, so the cut falls inside the first record.
    const junkBytes = 256 * 1024 + 30 - Buffer.byteLength(first) - Buffer.byteLength(last);
    const text = `${first}${"y".repeat(junkBytes - 1)}\n${last}`;
    assert.equal(Buffer.byteLength(text), 256 * 1024 + 30);
    writeRecords(fx, "sess-1", text);
    const out = eLines(await runList(fx, d, sess));
    assert.deepEqual(out, [`E\tkept\t${AT + 3}`]);
  });
});

test("AC-SUB-24 no record file: no E line, and the list is still complete with its Z line", async () => {
  await withSession(async ({ d, sess, fx }) => {
    const out = await runList(fx, d, sess);
    assert.deepEqual(eLines(out), []);
    assert.equal(out.split("\n").filter(Boolean).at(-1), "Z\t2");
  });
});

test("AC-SUB-24 only the record file of the session in the argument is read", async () => {
  await withSession(async ({ fx, d, sess }) => {
    writeRecords(fx, "sess-other", rec("aaa"));
    assert.deepEqual(eLines(await runList(fx, d, sess)), []);
  });
});

test("AC-SUB-24 the list still ends with Z when there are no subagents and a record file exists", async () => {
  await withSession(async ({ fx, d, sess }) => {
    writeRecords(fx, "sess-1", rec("ghost"));
    const lines = (await runList(fx, d, sess)).split("\n").filter(Boolean);
    assert.equal(lines.at(-1), "Z\t0");
  }, { subs: [] });
});

test("AC-SUB-24 reading the records writes nothing: the fixture tree is the same after", async () => {
  await withSession(async ({ fx, d, sess }) => {
    writeRecords(fx, "sess-1", rec("aaa"));
    const before = fx.tree();
    await runList(fx, d, sess);
    assert.deepEqual(fx.tree(), before);
    assert.deepEqual(d.refused, []);
  });
});

// ---- parseList and list ----

test("AC-SUB-24 parseList returns ends: a Map from id to the time of the end", async () => {
  const { parseList } = await claude();
  const r = parseList(`M\taaa\t{}\nE\taaa\t${AT}\nE\tbbb\t${AT + 7}\nZ\t1\n`);
  assert.ok(r.ends instanceof Map);
  assert.equal(r.ends.size, 2);
  assert.equal(r.ends.get("aaa"), AT);
  assert.equal(r.ends.get("bbb"), AT + 7);
  assert.equal(r.complete, true);
});

test("AC-SUB-24 parseList: the latest at of an id wins", async () => {
  const { parseList } = await claude();
  const r = parseList(`E\taaa\t100\nE\tbbb\t200\nE\taaa\t300\nZ\t0\n`);
  assert.equal(r.ends.get("aaa"), 300);
  assert.equal(r.ends.get("bbb"), 200);
});

test("R182 parseList: the end of an id is the numeric maximum of its times, whatever the line order (a larger at earlier in the file wins)", async () => {
  const { parseList } = await claude();
  const r = parseList(`E\taaa\t900\nE\tbbb\t50\nE\taaa\t100\nE\tbbb\t60\nE\taaa\t9\nZ\t0\n`);
  assert.equal(r.ends.get("aaa"), 900);
  assert.equal(r.ends.get("bbb"), 60);
  const big = parseList(`E\tccc\t${AT + 5}\nE\tccc\t${AT}\nE\tccc\t99999\nZ\t0\n`);
  assert.equal(big.ends.get("ccc"), AT + 5, "numeric, not text order");
});

test("R182 the real script and list(): a record file with a larger time first gives the larger time as the end of the item", async () => {
  const c = await claude();
  await withSession(async ({ fx, d, sess }) => {
    writeRecords(fx, "sess-1", rec("aaa", AT + 500) + rec("aaa", AT + 100) + rec("aaa", AT));
    const session = { pid: 4242, sessionId: "sess-1", cwd: sess.cwd, startedAt: START, version: "2.1.999", home: fx.home };
    const r = await c.list(session, d);
    assert.equal(r.items.find((i) => i.id === "aaa").end, AT + 500);
  });
});

test("AC-SUB-24 parseList: a bad E line is skipped (a bad id, a time that is not a number, a missing field)", async () => {
  const { parseList } = await claude();
  const r = parseList(`E\ta/b\t5\nE\thas space\t5\nE\tgood\tnot-a-number\nE\tnotime\t\nE\tonlyid\nE\t\t9\nE\t${"x".repeat(65)}\t5\nE\tfine\t42\nZ\t0\n`);
  assert.deepEqual([...r.ends.entries()], [["fine", 42]]);
});

test("AC-SUB-24 parseList: no E line gives an empty Map, also for garbage and for no text", async () => {
  const { parseList } = await claude();
  for (const text of [`M\taaa\t{}\nZ\t1\n`, "", "garbage", undefined, null, 5]) {
    const r = parseList(text);
    assert.ok(r.ends instanceof Map, String(text));
    assert.equal(r.ends.size, 0);
  }
});

test("AC-SUB-24 list(): each item carries end, the time of its record or null", async () => {
  const c = await claude();
  await withSession(async ({ fx, d, sess }) => {
    writeRecords(fx, "sess-1", rec("aaa", AT) + rec("zzz", AT + 1));
    const session = { pid: 4242, sessionId: "sess-1", cwd: sess.cwd, startedAt: START, version: "2.1.999", home: fx.home };
    const r = await c.list(session, d);
    assert.equal(r.ok, true);
    const by = Object.fromEntries(r.items.map((i) => [i.id, i.end]));
    assert.deepEqual(by, { aaa: AT, bbb: null });
  });
});

test("AC-SUB-24 list(): with no record file every end is null", async () => {
  const c = await claude();
  await withSession(async ({ fx, d, sess }) => {
    const session = { pid: 4242, sessionId: "sess-1", cwd: sess.cwd, startedAt: START, version: "2.1.999", home: fx.home };
    const r = await c.list(session, d);
    assert.deepEqual(r.items.map((i) => i.end), [null, null]);
  });
});

// ---- rowsOf ----

const meta = (over = {}) => ({ type: "general-purpose", description: "Invented task", model: "claude-test-model", depth: 1, parent: null, finished: false, stopped: false, toolUseId: "toolu_x", ...over });
const item = (over = {}) => ({ id: "abc", meta: meta(), bornMs: START + 1000, metaMs: START + 1000, logMs: START + 5000, size: 100, end: null, ...over });
const session = (over = {}) => ({ pid: 4242, sessionId: "sess-1", cwd: "/fakehome/work/app", startedAt: START, version: "2.1.999", home: "/fakehome", ...over });
const NOW = START + 20_000_000;

test("AC-SUB-24 rowsOf: a meta with no finished and an end record is Finished", async () => {
  const { rowsOf } = await sub();
  const [r] = rowsOf([item({ end: START + 6000 })], session(), NOW);
  assert.equal(r.state, "finished");
  const [none] = rowsOf([item({ end: null })], session(), NOW);
  assert.equal(none.state, "working", "without the end the row keeps its delivery 1 state");
});

test("AC-SUB-24 rowsOf: no end gives exactly the states of delivery 1", async () => {
  const { rowsOf } = await sub();
  const fresh = START + 20_000_000 - 1000;
  const rows = rowsOf([
    item({ id: "w", metaMs: fresh, logMs: fresh, end: null }),
    item({ id: "f", meta: meta({ finished: true }), logMs: START + 1000, end: null }),
    item({ id: "s", meta: meta({ stopped: true }), end: null }),
    item({ id: "i", metaMs: START - 9000, logMs: START - 9000, end: null }),
    item({ id: "u", end: undefined }),
  ], session(), NOW);
  assert.deepEqual(rows.map((r) => [r.id, r.state]), [["w", "working"], ["f", "finished"], ["s", "stopped"], ["i", "interrupted"], ["u", "working"]]);
});

test("AC-SUB-24 rowsOf: stoppedByUser still wins over an end: Stopped", async () => {
  const { rowsOf } = await sub();
  const [a, b] = rowsOf([item({ id: "a", meta: meta({ stopped: true }), end: START + 6000 }), item({ id: "b", meta: meta({ stopped: true, finished: true }), end: START + 6000 })], session(), NOW);
  assert.equal(a.state, "stopped");
  assert.equal(b.state, "stopped");
});

test("AC-SUB-24 rowsOf: a Working row that is quiet and has an end is Finished, is not quiet, and is not counted", async () => {
  const { rowsOf, countWorking } = await sub();
  const old = NOW - 3_600_000;
  const quiet = rowsOf([item({ metaMs: old, logMs: old })], session(), NOW);
  assert.equal(quiet[0].state, "working");
  assert.equal(quiet[0].quiet, true);
  const ended = rowsOf([item({ metaMs: old, logMs: old, end: old + 1000 })], session(), NOW);
  assert.equal(ended[0].state, "finished");
  assert.equal(ended[0].quiet, false);
  assert.equal(countWorking(ended), 0);
});

test("AC-SUB-24 rowsOf: a Working row that is not quiet and has an end leaves the rail count", async () => {
  const { rowsOf, countWorking } = await sub();
  const fresh = NOW - 1000;
  const without = rowsOf([item({ id: "a", metaMs: fresh, logMs: fresh }), item({ id: "b", metaMs: fresh, logMs: fresh })], session(), NOW);
  assert.equal(countWorking(without), 2);
  const withEnd = rowsOf([item({ id: "a", metaMs: fresh, logMs: fresh }), item({ id: "b", metaMs: fresh, logMs: fresh, end: fresh })], session(), NOW);
  assert.equal(countWorking(withEnd), 1);
  assert.deepEqual(withEnd.map((r) => [r.id, r.state]), [["a", "working"], ["b", "finished"]]);
});

test("AC-SUB-24 rowsOf: an end beats Interrupted (the process died before the file times)", async () => {
  const { rowsOf } = await sub();
  const [r] = rowsOf([item({ metaMs: START - 9000, logMs: START - 8000, end: START - 7000 })], session(), NOW);
  assert.equal(r.state, "finished");
});

test("AC-SUB-24 rowsOf: an end beats the revive rule (a transcript newer than the meta by more than 2 s)", async () => {
  const { rowsOf } = await sub();
  const at = START + 10_000;
  const revived = item({ meta: meta({ finished: true }), metaMs: at, logMs: at + 5000 });
  assert.equal(rowsOf([revived], session(), NOW)[0].state, "working");
  assert.equal(rowsOf([{ ...revived, end: at + 6000 }], session(), NOW)[0].state, "finished");
});

test("AC-SUB-24 rowsOf: a meta that is already finished stays Finished with an end", async () => {
  const { rowsOf } = await sub();
  assert.equal(rowsOf([item({ meta: meta({ finished: true }), logMs: START + 1000, end: START + 6000 })], session(), NOW)[0].state, "finished");
});

test("AC-SUB-24 rowsOf: an end that is not a time is ignored", async () => {
  const { rowsOf } = await sub();
  const fresh = NOW - 1000;
  for (const end of [null, undefined, NaN, "later", {}]) assert.equal(rowsOf([item({ metaMs: fresh, logMs: fresh, end })], session(), NOW)[0].state, "working", String(end));
});

// ---- R185 (1): an end counts only while the transcript did not grow after it (logMs - end > 2000 ignores the end) ----

test("R185 rowsOf: an end and a transcript newer than the end by 60 s is Working (revived), and it is counted", async () => {
  const { rowsOf, countWorking } = await sub();
  const end = START + 10_000;
  const now = START + 75_000;
  const rows = rowsOf([item({ metaMs: START + 1000, logMs: end + 60_000, end })], session(), now);
  assert.equal(rows[0].state, "working");
  assert.equal(rows[0].quiet, false);
  assert.equal(countWorking(rows), 1);
});

test("R185 rowsOf: then a larger end, after that growth, makes it Finished again and it leaves the count", async () => {
  const { rowsOf, countWorking } = await sub();
  const end = START + 10_000;
  const logMs = end + 60_000;
  const now = START + 75_000;
  const grown = rowsOf([item({ metaMs: START + 1000, logMs, end })], session(), now);
  assert.equal(grown[0].state, "working");
  const again = rowsOf([item({ metaMs: START + 1000, logMs, end: logMs + 1000 })], session(), now);
  assert.equal(again[0].state, "finished");
  assert.equal(countWorking(again), 0);
  assert.equal(rowsOf([item({ metaMs: START + 1000, logMs, end: logMs })], session(), now)[0].state, "finished");
});

test("R185 rowsOf: the boundary is 2000 ms: a transcript newer than the end by exactly 2000 ms is Finished, by 2001 ms it is Working", async () => {
  const { rowsOf } = await sub();
  const end = START + 10_000;
  const now = START + 40_000;
  const state = (growth) => rowsOf([item({ metaMs: START + 1000, logMs: end + growth, end })], session(), now)[0].state;
  assert.equal(state(0), "finished");
  assert.equal(state(1999), "finished");
  assert.equal(state(2000), "finished");
  assert.equal(state(2001), "working");
});

test("R185 rowsOf: stopped with an end and a grown transcript stays Stopped", async () => {
  const { rowsOf } = await sub();
  const end = START + 10_000;
  const [r] = rowsOf([item({ meta: meta({ stopped: true }), logMs: end + 60_000, end })], session(), START + 75_000);
  assert.equal(r.state, "stopped");
});

test("R185 rowsOf: an ignored end leaves the decision to the rules of delivery 1: Interrupted stays Interrupted, a finished meta stays Finished", async () => {
  const { rowsOf } = await sub();
  const dead = rowsOf([item({ metaMs: START - 90_000, logMs: START - 5000, end: START - 70_000 })], session(), START + 75_000);
  assert.equal(dead[0].state, "interrupted");
  const finishedMeta = rowsOf([item({ meta: meta({ finished: true }), metaMs: START + 69_000, logMs: START + 70_000, end: START + 10_000 })], session(), START + 75_000);
  assert.equal(finishedMeta[0].state, "finished");
});

test("R185 rowsOf: an ignored end with a finished meta that is revived by more than 2 s is Working (the revive rule decides)", async () => {
  const { rowsOf } = await sub();
  const [r] = rowsOf([item({ meta: meta({ finished: true }), metaMs: START + 10_000, logMs: START + 70_000, end: START + 10_000 })], session(), START + 75_000);
  assert.equal(r.state, "working");
});

// ---- through readSnapshot ----

async function snapshot(d) {
  const { readSnapshot } = await sub();
  return readSnapshot({ target: { terminal: "t1", space: "s1" }, pane: pane(), remote: false }, d);
}

test("AC-SUB-24 readSnapshot: a subagent with a record is Finished, the rail count drops, and a record for an unknown id adds no row", async () => {
  const { countWorking } = await sub();
  await withSession(async ({ fx, d }) => {
    d.terminal("t1", { pid: 4242 });
    const before = await snapshot(d);
    assert.equal(before.kind, "ok");
    assert.equal(countWorking(before.rows), 2);
    writeRecords(fx, "sess-1", rec("aaa", Date.now()) + rec("not-a-subagent", Date.now()));
    const after = await snapshot(d);
    assert.equal(after.kind, "ok");
    assert.deepEqual(after.rows.map((r) => [r.id, r.state]).sort(), [["aaa", "finished"], ["bbb", "working"]]);
    assert.equal(countWorking(after.rows), 1);
  });
});

test("R185 readSnapshot: a record older than the transcript by 60 s does not finish the subagent; a record after the growth does", async () => {
  const { countWorking } = await sub();
  await withSession(async ({ fx, d }) => {
    d.terminal("t1", { pid: 4242 });
    writeRecords(fx, "sess-1", rec("aaa", Date.now() - 60_000));
    const grown = await snapshot(d);
    assert.deepEqual(grown.rows.map((r) => [r.id, r.state]).sort(), [["aaa", "working"], ["bbb", "working"]]);
    assert.equal(countWorking(grown.rows), 2);
    writeRecords(fx, "sess-1", rec("aaa", Date.now() - 60_000) + rec("aaa", Date.now() + 1000));
    const ended = await snapshot(d);
    assert.deepEqual(ended.rows.map((r) => [r.id, r.state]).sort(), [["aaa", "finished"], ["bbb", "working"]]);
    assert.equal(countWorking(ended.rows), 1);
  });
});

test("AC-SUB-24 readSnapshot: with no record file the rows are the rows of delivery 1", async () => {
  await withSession(async ({ d }) => {
    d.terminal("t1", { pid: 4242 });
    const snap = await snapshot(d);
    assert.deepEqual(snap.rows.map((r) => [r.id, r.state]).sort(), [["aaa", "working"], ["bbb", "working"]]);
    assert.equal(d.calls.exec.length, 1, "the records cost no extra call: they come in the same list script");
  });
});

test("AC-SUB-24 readSnapshot: a record file with only bad lines changes nothing", async () => {
  await withSession(async ({ fx, d }) => {
    d.terminal("t1", { pid: 4242 });
    writeRecords(fx, "sess-1", "not json\n{ broken\n");
    const snap = await snapshot(d);
    assert.deepEqual(snap.rows.map((r) => [r.id, r.state]).sort(), [["aaa", "working"], ["bbb", "working"]]);
  });
});

test("AC-SUB-24 noticeStep: a subagent that goes Working to Finished by its end record makes one notice", async () => {
  const { noticeStep } = await sub();
  await withSession(async ({ fx, d }) => {
    d.terminal("t1", { pid: 4242 });
    const one = await snapshot(d);
    const first = noticeStep(null, one);
    assert.equal(first.notice, null);
    writeRecords(fx, "sess-1", rec("aaa", Date.now()));
    const two = await snapshot(d);
    const step = noticeStep(first.next, two);
    assert.deepEqual(step.notice, { title: "general-purpose finished", body: "Invented aaa" });
    assert.equal(noticeStep(step.next, await snapshot(d)).notice, null);
  });
});
