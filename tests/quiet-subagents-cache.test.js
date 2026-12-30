// One read of the subagents per terminal (lib/subagents.js): `oneReader(deps).snapshot(input, maxAge)` shares its answer between the readers
// of every mod for SNAP_MS, and a read in flight between the ones that ask meanwhile. A fake host counts the reads: one `hc get` is one read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CALL_MAX, SNAP_MS, WORDS, oneReader } from "../lib/subagents.js";
import { oneReader as railCopy } from "../mods/sh-rail/subagents.js";
import { oneReader as paneCopy } from "../mods/sh-pane/subagents.js";
import { oneReader as moduleCopy } from "../mods/sh-subagents/subagents.js";

const LIFE = 4000;
const at = (terminal = "t1") => ({ target: { terminal, space: "s1" }, pane: { terminal, program: { key: "claude", name: "Claude Code", agent: true } }, remote: false });
const SESSION = JSON.stringify({ sessionId: "sess-1", cwd: "/work", startedAt: 1, version: "2" });
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((done) => { setImmediate(done); }); };

// A host with its own home (each test has its own answers) and a clock set by hand. `lose`: how many of the next calls never answer.
let homes = 0;
function host() {
  const home = `/fakehome/quiet-${++homes}`;
  const h = { t: 1_000_000, asked: [], lists: 0, code: 0, lose: { hc: 0, read: 0, exec: 0 }, lost: [] };
  const answer = (kind, value) => {
    if (h.lose[kind] === 0) return Promise.resolve(value);
    h.lose[kind]--;
    return new Promise((done) => { h.lost.push(() => done(value)); });
  };
  h.now = () => h.t;
  h.deps = {
    home: () => home,
    hc: (args) => { h.asked.push(args[1]); return answer("hc", { code: 0, stdout: JSON.stringify({ foreground: { pid: 42 } }) }); },
    readTextFile: () => answer("read", SESSION),
    exec: () => { h.lists++; return answer("exec", { code: h.code, stdout: "Z\t0\n" }); },
  };
  h.reader = (make = oneReader) => make(h.deps, h.now);
  return h;
}

test("the copies of the rail, the pane and the module share one read inside its life", async () => {
  const h = host();
  const [module, rail, pane] = [moduleCopy, railCopy, paneCopy].map((make) => h.reader(make));
  const first = await module.snapshot(at(), 0);
  assert.equal(first.kind, "ok");
  h.t += 1500;
  assert.deepEqual(await rail.snapshot(at()), first);
  h.t += LIFE - 1501;
  assert.deepEqual(await pane.snapshot(at()), first);
  assert.deepEqual([h.asked.length, h.lists], [1, 1]);
});

test("after its life an answer is read again", async () => {
  const h = host();
  assert.equal(SNAP_MS, LIFE);
  await h.reader().snapshot(at());
  h.t += LIFE;
  await h.reader().snapshot(at());
  assert.equal(h.asked.length, 2);
});

test("a view never gets the answer it already had: its next cycle reads, or uses the newer read of another view", async () => {
  const h = host(), a = h.reader(), b = h.reader();
  await a.snapshot(at());
  await a.snapshot(at());
  assert.equal(h.asked.length, 2);
  await b.snapshot(at());
  assert.equal(h.asked.length, 2, "b uses the last read of a");
  await b.snapshot(at());
  await a.snapshot(at());
  assert.equal(h.asked.length, 3, "a uses the new read of b");
});

test("two terminals are two reads", async () => {
  const h = host(), r = h.reader();
  const [a, b] = await Promise.all([r.snapshot(at("t1")), r.snapshot(at("t2"))]);
  assert.deepEqual(h.asked, ["t1", "t2"]);
  assert.notEqual(a.key, b.key);
});

test("two that ask at the same moment share the read in flight, also the one that wants fresh data", async () => {
  const h = host();
  const [a, b] = await Promise.all([h.reader(railCopy).snapshot(at()), h.reader(moduleCopy).snapshot(at(), 0)]);
  assert.equal(h.asked.length, 1);
  assert.deepEqual(a, b);
});

test("a caller gets no answer older than the age it accepts", async () => {
  const h = host(), ask = (maxAge) => h.reader().snapshot(at(), maxAge); // each time another view
  await ask();
  await ask(0);
  assert.equal(h.asked.length, 2, "0 is always a new read");
  h.t += 1000;
  await ask(1001);
  assert.equal(h.asked.length, 2);
  await ask(1000);
  assert.equal(h.asked.length, 3);
  h.t += LIFE;
  await ask(LIFE * 10);
  assert.equal(h.asked.length, 4, "never older than its life");
});

test("the age counts from the start of the read, and a clock set back does not keep an answer", async () => {
  const h = host();
  h.lose.exec = 1;
  const slow = h.reader().snapshot(at());
  await settle();
  h.t += LIFE;
  h.lost[0]();
  await slow;
  await h.reader().snapshot(at());
  assert.equal(h.asked.length, 2);
  h.t -= 60_000;
  await h.reader().snapshot(at());
  assert.equal(h.asked.length, 3);
});

test("a read that failed is not kept", async () => {
  const h = host();
  h.code = 1;
  assert.deepEqual(await h.reader().snapshot(at()), { kind: "failed" });
  h.code = 0;
  assert.equal((await h.reader().snapshot(at())).kind, "ok");
  assert.equal(h.asked.length, 2);
});

test("a pane with no agent costs no read and takes no answer of its terminal", async () => {
  const h = host(), r = h.reader();
  await r.snapshot(at());
  const shell = { ...at(), pane: { terminal: "t1", program: { key: "zsh", name: "zsh", agent: false } } };
  assert.equal((await r.snapshot(shell)).words, WORDS.NO_AGENT);
  assert.equal((await r.snapshot({ ...at(), remote: true })).words, WORDS.MAC_ONLY);
  assert.equal(h.asked.length, 1);
});

for (const [kind, limit] of [["hc", CALL_MAX], ["read", CALL_MAX], ["exec", CALL_MAX + 5000]]) {
  test(`a read whose ${kind} call never answers is given up after its limit, by every reader that waits for it`, async () => {
    const h = host(), a = h.reader(railCopy), b = h.reader(paneCopy), got = [];
    const ask = (r, name) => r.once(async () => { got.push([name, (await r.snapshot(at())).kind]); });
    h.lose[kind] = 1;
    ask(a, "a");
    ask(b, "b");
    await settle();
    h.t += limit;
    assert.deepEqual([a.stuck(), b.stuck()], [false, false], "inside the limit they wait");
    const late = h.reader();
    late.snapshot(at());
    await settle();
    assert.equal(h.asked.length, 1, "one that comes inside the limit waits too");
    h.t += 1;
    assert.deepEqual([a.stuck(), b.stuck(), late.stuck()], [true, true, true]);
    ask(b, "b");
    ask(a, "a");
    await settle();
    assert.deepEqual(got.sort(), [["a", "ok"], ["b", "ok"]]);
    assert.equal(h.asked.length, 2, "one new read for both");
  });
}

test("the late answer of a read that was given up does not take the place of the newer one", async () => {
  const h = host(), r = h.reader();
  h.lose.hc = 1;
  const old = r.snapshot(at());
  await settle();
  h.t += CALL_MAX + 1;
  h.code = 0;
  const fresh = await r.snapshot(at());
  h.code = 1;
  h.lost[0]();
  assert.equal((await old).kind, "failed");
  assert.equal(await h.reader().snapshot(at()), fresh);
  assert.equal(h.asked.length, 2);
});

test("a terminal that is gone leaves nothing behind: settled and stuck reads are dropped by the next one", async () => {
  const h = host(), r = h.reader();
  const cache = () => globalThis[Symbol.for("slate-herdr.subagent-snapshots.1")];
  const mine = () => [...cache().keys()].filter((key) => key.includes(h.deps.home()));
  for (let i = 0; i < 20; i++) await r.snapshot(at(`gone-${i}`));
  h.lose.hc = 1;
  r.snapshot(at("stuck"));
  await settle();
  assert.equal(mine().length, 21);
  h.t += CALL_MAX + 1;
  await r.snapshot(at("alive"));
  assert.equal(mine().length, 1);
});
