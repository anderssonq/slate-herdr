// AC-SUB-15 and C5, pure parts (lib/subagents.js): the rail number. The module and the rail count with the same function, so the same
// input gives the same number.
//   badgeText(n)       -> null for 0 or less, "99+" above 99, else the number as text (BADGE_MAX is 99)
//   countWorking(rows) -> the number of rows whose state is "working"
//   readSnapshot       -> rows with their state; the count of a snapshot is countWorking(rows)
// R174 (1): rowsOf(items, session, now) sets `quiet` on Working rows quiet for 10 minutes; countWorking counts Working rows that are not quiet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, deps, pane, stage, mountSubagents } from "./support/subagents-kit.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const sub = () => load("lib/subagents.js");

const row = (id, state) => ({ id, type: "general-purpose", description: `Invented task ${id}`, model: null, depth: 1, parent: null, state, startedMs: Date.now(), activityMs: Date.now(), size: 0, known: true });

test("AC-SUB-15 BADGE_MAX is 99", async () => {
  assert.equal((await sub()).BADGE_MAX, 99);
});

test("AC-SUB-15 badgeText: no badge at 0 or less, the number from 1 to 99, 99+ above 99", async () => {
  const { badgeText } = await sub();
  for (const n of [0, -1, -50]) assert.equal(badgeText(n), null, String(n));
  assert.equal(badgeText(1), "1");
  assert.equal(badgeText(7), "7");
  assert.equal(badgeText(98), "98");
  assert.equal(badgeText(99), "99");
  assert.equal(badgeText(100), "99+");
  assert.equal(badgeText(101), "99+");
  assert.equal(badgeText(5000), "99+");
});

test("AC-SUB-15 countWorking counts the rows in state working and no other state", async () => {
  const { countWorking } = await sub();
  assert.equal(countWorking([]), 0);
  assert.equal(countWorking([row("a", "finished"), row("b", "stopped"), row("c", "interrupted")]), 0);
  assert.equal(countWorking([row("a", "working")]), 1);
  assert.equal(countWorking([row("a", "working"), row("b", "finished"), row("c", "working"), row("d", "stopped"), row("e", "interrupted")]), 2);
});

test("AC-SUB-15 countWorking counts a nested row once, like any other", async () => {
  const { countWorking } = await sub();
  const child = { ...row("child", "working"), depth: 2, parent: "top" };
  assert.equal(countWorking([row("top", "working"), child]), 2);
});

test("AC-SUB-15 a hundred working rows give 100, and the badge says 99+", async () => {
  const { countWorking, badgeText } = await sub();
  const rows = Array.from({ length: 100 }, (_, i) => row(`w${i}`, "working"));
  assert.equal(countWorking(rows), 100);
  assert.equal(badgeText(countWorking(rows)), "99+");
  assert.equal(badgeText(countWorking(rows.slice(0, 99))), "99");
});

test("R174 countWorking leaves out the quiet rows and has no clock of its own", async () => {
  const { countWorking } = await sub();
  const quiet = { ...row("q", "working"), quiet: true };
  assert.equal(countWorking([quiet]), 0);
  assert.equal(countWorking([row("a", "working"), quiet, { ...row("b", "working"), quiet: false }]), 2);
  assert.equal(countWorking([{ ...row("c", "finished"), quiet: false }, quiet]), 0);
});

test("R174 the number follows the quiet flag that rowsOf sets: a subagent quiet for 10 minutes is not counted", async () => {
  const { rowsOf, countWorking } = await sub();
  const START = 1_800_000_000_000;
  const NOW = START + 10_000_000;
  const meta = { type: "t", description: "Invented", model: null, depth: 1, parent: null, finished: false, stopped: false, toolUseId: null };
  const item = (id, ms) => ({ id, meta, bornMs: START + 1, metaMs: ms, logMs: ms, size: 1 });
  const session = { pid: 1, sessionId: "s", cwd: null, startedAt: START, version: null, home: "/fakehome" };
  const rows = rowsOf([item("a", NOW - 1000), item("b", NOW - 600_000), item("c", NOW - 3_600_000)], session, NOW);
  assert.deepEqual(rows.map((r) => [r.id, r.state, r.quiet]), [["a", "working", false], ["b", "working", true], ["c", "working", true]]);
  assert.equal(countWorking(rows), 1);
});

test("R177 the number of the 'Working' title is what the rail counts: a quiet row stays listed under Working but is not counted", async () => {
  const fx = fixture();
  const d = deps(fx);
  const w = await stage({ fx, deps: d });
  try {
    const at = w.clock.now();
    const sess = fx.session({ pid: 4242, sessionId: "sess-1", startedAt: at - 7_200_000 });
    fx.subagent(sess, "fresh", { meta: { description: "Invented fresh" }, metaMs: at - 5000, logMs: at - 1000 });
    fx.subagent(sess, "quiet", { meta: { description: "Invented quiet" }, metaMs: at - 3_600_000, logMs: at - 3_500_000 });
    d.terminal("t1", { pid: 4242 });
    w.setPanes([pane()]);
    w.setFocus("t1");
    const m = await mountSubagents(w);
    let ok = false;
    for (let i = 0; i < 20 && !ok; i++) {
      m.draw();
      ok = m.keys("sub-working").length === 2;
      if (!ok) await w.pass(1);
    }
    assert.ok(ok, "both rows are listed under Working");
    const dot = String.fromCodePoint(0xb7);
    const titles = m.texts().filter((s) => s.startsWith("Working "));
    assert.ok(titles.includes(`Working ${dot} 1`), `the title counts 1 (got ${JSON.stringify(titles)})`);
    assert.ok(!titles.includes(`Working ${dot} 2`));
  } finally { w.close(); fx.remove(); }
});

test("AC-SUB-15 the same fixture gives the same number whoever asks: a snapshot of two working and one finished subagent counts 2", async () => {
  const { readSnapshot, countWorking, badgeText } = await sub();
  const fx = fixture();
  try {
    const d = deps(fx);
    const sess = fx.session({ pid: 4242, sessionId: "sess-1", startedAt: Date.now() - 600000 });
    fx.subagent(sess, "aaa", { meta: { description: "Invented one" } });
    fx.subagent(sess, "bbb", { meta: { description: "Invented two" } });
    fx.subagent(sess, "ccc", { meta: { description: "Invented three", finished: true } });
    d.terminal("t1", { pid: 4242 });
    const input = { target: { terminal: "t1", space: "s1" }, pane: pane(), remote: false };
    const first = await readSnapshot(input, d);
    const second = await readSnapshot(input, d);
    assert.equal(first.kind, "ok");
    assert.equal(countWorking(first.rows), 2);
    assert.equal(countWorking(second.rows), countWorking(first.rows));
    assert.equal(badgeText(countWorking(first.rows)), "2");
  } finally { fx.remove(); }
});
