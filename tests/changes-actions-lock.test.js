// One write at a time (critical: data, AC26): a real ActionGate (the Git tab) and a real ChangesGate (the Changes tab) on
// one WriteLock, over one io that answers both gates' reads, records every exec and Trash call, and counts the writes
// in flight at once (`most`). Plan Decision 2 (the shared lock), Decision 6 and D5. Every order is its own test.
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

// The modules load lazily, so a missing one fails each test, not the file as one load error.
let WriteLock, readSnapshot, ActionGate, disabledReason, ChangesGate, reasonOf;
const loaded = Promise.all([
  import("../lib/git-lock.js"), import("../lib/git-run.js"), import("../lib/git-actions.js"),
  import("../lib/changes-gate.js"), import("../lib/changes-actions.js"),
]).then(([lock, run, actions, gate, rules]) => {
  ({ WriteLock } = lock); ({ readSnapshot, ActionGate } = run); ({ disabledReason } = actions);
  ({ ChangesGate } = gate); ({ reasonOf } = rules);
  return null;
}, (error) => error);
const test = (name, fn) => nodeTest(name, async (t) => { const error = await loaded; if (error) throw error; return fn(t); });

const H = "1a2b3c4" + "d".repeat(33);
const S = "7c8d9e0" + "f".repeat(33);
const ROOT = "/work/repo";
const HERE = Object.freeze({ cwd: ROOT, on: null });
const NO_NOTE = Object.freeze({ path: null, dirty: false });
const NUL = "\0";

const base = (cmd) => String(cmd).split("/").pop();

// The git sub-command: the first word after the leading options (-C and -c take a value).
function subOf(args) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "-C" || args[i] === "-c") { i++; continue; }
    if (args[i].startsWith("-")) continue;
    return args[i];
  }
  return null;
}

// The kind of a call. Reads are an allowlist; anything else (the Git tab's fetch, pull, push, branch, stash, pop and the
// Changes tab's add, restore, rm) is a write.
const READS = new Set(["dirs", "status", "refs", "remotes", "stash-list", "check", "hash", "exists", "ls-files"]);
function kindOf(cmd, args) {
  if (base(cmd) === "sh") return "exists";
  if (cmd === "env") return ["fetch", "pull", "push"].find((k) => args.includes(k)) ?? "env";
  if (base(cmd) !== "git") return base(cmd);
  const sub = subOf(args);
  if (sub === "switch") return "branch";
  if (sub === "stash") return { push: "stash", pop: "pop", list: "stash-list" }[args[args.indexOf("stash") + 1]] ?? "stash-other";
  return { "rev-parse": "dirs", status: "status", "for-each-ref": "refs", remote: "remotes", "check-ref-format": "check",
    "hash-object": "hash" }[sub] ?? sub ?? "git";
}

const done = (stdout = "", stderr = "", code = 0) => ({ stdout, stderr, code });
const hexOf = (token) => createHash("sha1").update(String(token)).digest("hex");

// The middle repo of the Git gate tests (a branch with an upstream, 2 ahead, 1 behind, one stash) whose changed files are
// the table: { [path]: { xy, disk } }. `disk` is a token (a file), "absent", or none (`<path>:disk`).
const UP = { remote: "origin", ref: "refs/heads/feat/login", short: "origin/feat/login" };
function status2(live, table) {
  const out = [`# branch.oid ${H}`, `# branch.head ${live.branch}`, `# branch.upstream ${UP.short}`, "# branch.ab +2 -1", "# stash 1"];
  for (const [path, e] of Object.entries(table)) {
    if (!e.xy) continue;
    out.push(e.xy === "??" ? `? ${path}` : `1 ${e.xy.replace(/ /g, ".")} N... 100644 100644 100644 ${hexOf(`${path}:head`)} ${hexOf(`${path}:index`)} ${path}`);
  }
  return out.map((r) => r + NUL).join("");
}
const refLines = (live) => [`refs/heads/${live.branch}`, H, "", "", UP.remote, UP.ref, "*"].join(NUL) + "\n"
  + [`refs/remotes/${UP.short}`, H, "", "", "", "", " "].join(NUL) + "\n";

// One io for both gates = { exec, readTextFile, trash }. spec: table, branch, reject (kinds whose exec rejects), write (a
// result or a function (cmd, args, opts) for every write), trash (an answer or a function), hold ({ kind: promise }, "trash"
// too). A held write counts as in flight from its call to its answer.
function fakeIo(spec = {}) {
  const live = { branch: "feat/login", reject: [], write: null, trash: null, hold: {}, ...spec };
  const table = {};
  for (const [path, e] of Object.entries(spec.table ?? { "a.txt": { xy: " M" }, "x.txt": { xy: "??" } })) table[path] = { ...e };
  const calls = [], files = [], trashed = [];
  let inFlight = 0;
  const rel = (p) => (typeof p === "string" && p.startsWith(`${ROOT}/`) ? p.slice(ROOT.length + 1) : p);
  const diskOf = (p) => (table[p] ? table[p].disk ?? `${p}:disk` : "absent");
  const enter = () => { inFlight++; io.most = Math.max(io.most, inFlight); };
  const io = {
    calls, files, trashed, live, table, most: 0,
    set: (patch) => { Object.assign(live, patch); },
    setFile: (patch) => { for (const [path, fields] of Object.entries(patch)) table[path] = { ...(table[path] ?? {}), ...fields }; },
    kinds: () => calls.map(([cmd, args]) => kindOf(cmd, args)),
    writes: () => calls.filter(([cmd, args]) => !READS.has(kindOf(cmd, args))).map(([cmd, args]) => kindOf(cmd, args)),
    clear: () => { calls.length = 0; files.length = 0; trashed.length = 0; },
    exec: async (cmd, args, opts) => {
      calls.push([cmd, args, opts]);
      const kind = kindOf(cmd, args), write = !READS.has(kind);
      if (write) enter();
      try {
        if (live.hold[kind]) await live.hold[kind];
        if (live.reject.includes(kind)) throw new Error(`fake ${kind} rejection`);
        if (write) {
          const reply = typeof live.write === "function" ? await live.write(cmd, args, opts) : live.write;
          return { stdout: "", stderr: "", code: 0, ...(reply ?? {}) };
        }
        switch (kind) {
          case "dirs": return done(`${ROOT}\n${ROOT}/.git\n`);
          case "status": return done(status2(live, table));
          case "refs": return done(refLines(live));
          case "remotes": return done("origin\n");
          case "stash-list": return done(`${S}${NUL}On feat/login: wip notes\n`);
          case "hash": {
            const disk = diskOf(rel(args[args.indexOf("--") + 1]));
            return disk === "absent" ? done("", "fatal: could not open\n", 128) : done(`${hexOf(disk)}\n`);
          }
          case "exists": return diskOf(rel(args.at(-1))) === "absent" ? done("", "", 1) : done();
          default: return done();
        }
      } finally {
        if (write) inFlight--;
      }
    },
    readTextFile: async (path, opts) => { files.push([path, opts]); return null; },
    trash: async (...args) => {
      trashed.push(args);
      enter();
      try {
        if (live.hold.trash) await live.hold.trash;
        const reply = typeof live.trash === "function" ? await live.trash(...args) : live.trash;
        return reply ?? { ok: true, reason: null };
      } finally {
        inFlight--;
      }
    },
  };
  return io;
}

// A promise the test resolves later.
function deferred() {
  const hold = {};
  hold.promise = new Promise((resolve, reject) => { hold.resolve = resolve; hold.reject = reject; });
  return hold;
}

// Lets started tasks move until `ready()` holds (no real wait: one event-loop turn per try).
async function until(ready) {
  for (let i = 0; i < 500; i++) {
    if (ready()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error("the condition never held");
}

// A few event-loop turns and one 1 ms timer, so a task a method started could reach exec before the log is checked.
async function turns(count = 5) {
  for (let i = 0; i < count; i++) await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setTimeout(resolve, 1));
}

// run() and friends answer a promise or null; this gives what it settles to.
const settled = async (value) => (value === null || value === undefined ? null : await value);

const ROW_M = Object.freeze({ path: "a.txt", from: null, xy: " M" });
const ROW_U = Object.freeze({ path: "x.txt", from: null, xy: "??" });

// Both gates on one lock over one io, the Git snapshot read through it; the log starts empty.
async function worldOf(spec = {}) {
  const io = fakeIo(spec);
  const lock = new WriteLock();
  const git = new ActionGate(io, lock);
  const changes = new ChangesGate(io, lock);
  const snap = await readSnapshot(io, HERE);
  assert.equal(snap.error, undefined, JSON.stringify(snap));
  io.clear();
  const ctx = Object.freeze({ root: ROOT, on: null, head: H, op: null, latest: (path) => io.table[path]?.xy ?? null, note: NO_NOTE });
  return { io, lock, git, changes, snap, ctx };
}

// A Discard card on the Changes gate, made by press and open.
async function discardCard(w, row = ROW_M) {
  assert.equal(w.changes.press("discard", row, w.ctx), "read");
  assert.equal(await w.changes.open(), "card");
}

// The writes the control runs on each side once the lock is free: Fetch on the Git side, Stage on the Changes side.
async function gitControl(w) {
  const before = w.io.writes().length;
  assert.equal(w.git.press("fetch", w.snap, HERE), "run");
  const outcome = await settled(w.git.run());
  assert.equal(outcome?.kind, "done");
  assert.deepEqual(w.io.writes().slice(before), ["fetch"]);
}
async function changesControl(w) {
  const before = w.io.writes().length;
  assert.equal(w.changes.press("stage", ROW_M, w.ctx), "run");
  const outcome = await settled(w.changes.run());
  assert.equal(outcome?.kind, "done");
  assert.deepEqual(w.io.writes().slice(before), ["add"]);
}

// ---------- WriteLock and the Git gate over it (Decision 2) ----------

test("WriteLock: starts free; busy is running, else checking", () => {
  const lock = new WriteLock();
  assert.equal(lock.running, null);
  assert.equal(lock.checking, null);
  assert.equal(lock.busy, null);
  const check = { action: "pull", root: ROOT, on: null }, run = { action: "stage", root: ROOT, on: null };
  lock.checking = check;
  assert.equal(lock.busy, check);
  lock.running = run;
  assert.equal(lock.busy, run);
  lock.checking = null;
  assert.equal(lock.busy, run);
});

test("ActionGate reads and writes running, and reads confirming, through the shared lock", () => {
  const lock = new WriteLock();
  const git = new ActionGate(fakeIo(), lock);
  assert.equal(git.lock, lock);
  const held = { action: "discard", root: ROOT, on: null };
  lock.running = held;
  assert.equal(git.running, held);
  const mine = { action: "fetch", root: ROOT, on: null };
  git.running = mine;
  assert.equal(lock.running, mine);
  git.running = null;
  assert.equal(lock.running, null);
  assert.equal(git.confirming, false);
  lock.checking = { action: "discard", root: ROOT, on: null };
  assert.equal(git.confirming, true);
  lock.checking = null;
  assert.equal(git.confirming, false);
});

// ---------- AC26: every order of one Git action and one Changes action around a held await ----------

// A holder: the side that holds the lock at one held point. setup runs before the log is cleared; `hold` is the kind the
// held await waits on; start begins the held call; `ends` is the write log once it ends; `label` the lock holder.
const HOLDERS = {
  "Fetch run, its write": { side: "git", label: "fetch", hold: "fetch", ends: ["fetch"], end: "done",
    setup: async (w) => { assert.equal(w.git.press("fetch", w.snap, HERE), "run"); }, start: (w) => settled(w.git.run()) },
  "Pull confirm, its read": { side: "git", label: "pull", hold: "dirs", ends: ["pull"], end: "done",
    setup: async (w) => { assert.equal(w.git.press("pull", w.snap, HERE), "card"); }, start: (w) => w.git.confirm(HERE) },
  "Pull confirm, its write": { side: "git", label: "pull", hold: "pull", ends: ["pull"], end: "done",
    setup: async (w) => { assert.equal(w.git.press("pull", w.snap, HERE), "card"); }, start: (w) => w.git.confirm(HERE) },
  "Stage run, its write": { side: "changes", label: "stage", hold: "add", ends: ["add"], end: "done",
    setup: async (w) => { assert.equal(w.changes.press("stage", ROW_M, w.ctx), "run"); }, start: (w) => settled(w.changes.run()) },
  "Discard open, its read": { side: "changes", label: "discard", hold: "dirs", ends: [], end: "card",
    setup: async (w) => { assert.equal(w.changes.press("discard", ROW_M, w.ctx), "read"); }, start: (w) => w.changes.open() },
  "Discard confirm, its read": { side: "changes", label: "discard", hold: "dirs", ends: ["restore", "restore"], end: "done",
    setup: (w) => discardCard(w), start: (w) => w.changes.confirm(HERE, NO_NOTE) },
  "Discard confirm, its write": { side: "changes", label: "discard", hold: "restore", ends: ["restore", "restore"], end: "done",
    setup: (w) => discardCard(w), start: (w) => w.changes.confirm(HERE, NO_NOTE) },
  "Discard confirm, its Trash step": { side: "changes", label: "discard", hold: "trash", ends: [], trashed: 1, end: "done",
    setup: (w) => discardCard(w, ROW_U), start: (w) => w.changes.confirm(HERE, NO_NOTE) },
};

// The other side's calls. prime runs before the holder starts (the lock is free then); call runs while it is held.
const GIT_CALLS = {
  "press(fetch)": { call: (w) => w.git.press("fetch", w.snap, HERE) },
  "press(pull)": { call: (w) => w.git.press("pull", w.snap, HERE) },
  "run() after a Fetch press": { prime: async (w) => { assert.equal(w.git.press("fetch", w.snap, HERE), "run"); }, call: (w) => settled(w.git.run()) },
  "confirm() of a Pull card": { prime: async (w) => { assert.equal(w.git.press("pull", w.snap, HERE), "card"); }, call: (w) => w.git.confirm(HERE) },
};
const CHANGES_CALLS = {
  "press(stage)": { call: (w) => w.changes.press("stage", ROW_M, w.ctx) },
  "press(discard)": { call: (w) => w.changes.press("discard", ROW_M, w.ctx) },
  "run() after a Stage press": { prime: async (w) => { assert.equal(w.changes.press("stage", ROW_M, w.ctx), "run"); }, call: (w) => settled(w.changes.run()) },
  "open() after a Discard press": { prime: async (w) => { assert.equal(w.changes.press("discard", ROW_M, w.ctx), "read"); }, call: (w) => settled(w.changes.open()) },
  "confirm() of a Discard card": { prime: (w) => discardCard(w), call: (w) => settled(w.changes.confirm(HERE, NO_NOTE)) },
};

// The other side primes first, while the lock is free, so the holder's own press is the last one before the hold.
for (const [holderName, holder] of Object.entries(HOLDERS)) {
  const others = holder.side === "git" ? CHANGES_CALLS : GIT_CALLS;
  const otherSide = holder.side === "git" ? "Changes" : "Git";
  for (const [callName, other] of Object.entries(others)) {
    test(`AC26: while ${holderName} is held, the ${otherSide} gate's ${callName} answers null and adds no call`, async () => {
      const w = await worldOf();
      if (other.prime) await other.prime(w);
      await holder.setup(w);
      w.io.clear();
      const hold = deferred();
      w.io.set({ hold: { [holder.hold]: hold.promise } });
      const pending = holder.start(w);
      await until(() => (holder.hold === "trash" ? w.io.trashed.length === 1 : w.io.kinds().includes(holder.hold)));
      const held = w.lock.busy;
      assert.equal(held?.action, holder.label);
      const before = [w.io.calls.length, w.io.files.length, w.io.trashed.length];
      // Not awaited before the checks: a call that wrongly reads would wait on the same hold.
      const answer = other.call(w);
      await turns();
      assert.deepEqual([w.io.calls.length, w.io.files.length, w.io.trashed.length], before);
      // The refused call did not free or replace the holder's lock.
      assert.equal(w.lock.busy, held);
      hold.resolve();
      assert.equal(await answer, null);
      const end = await pending;
      await turns();
      assert.equal(typeof end === "string" ? end : end?.kind, holder.end);
      assert.deepEqual(w.io.writes(), holder.ends);
      assert.equal(w.io.trashed.length, holder.trashed ?? 0);
      assert.ok(w.io.most <= 1, `writes in flight at once: ${w.io.most}`);
      assert.equal(w.lock.running, null);
      assert.equal(w.lock.checking, null);
      // Control: with the lock free the same side can write again.
      await (holder.side === "git" ? changesControl(w) : gitControl(w));
      assert.ok(w.io.most <= 1, `writes in flight at once: ${w.io.most}`);
    });
  }
}

// ---------- AC26: both sides called in the same turn: the first takes the lock ----------

const FIRSTS = [
  { name: "Fetch run() and Stage run()", git: { prime: (w) => GIT_CALLS["run() after a Fetch press"].prime(w), call: (w) => settled(w.git.run()), writes: ["fetch"] },
    changes: { prime: (w) => CHANGES_CALLS["run() after a Stage press"].prime(w), call: (w) => settled(w.changes.run()), writes: ["add"] } },
  { name: "Pull confirm() and Discard confirm()", git: { prime: (w) => GIT_CALLS["confirm() of a Pull card"].prime(w), call: (w) => w.git.confirm(HERE), writes: ["pull"] },
    changes: { prime: (w) => discardCard(w), call: (w) => w.changes.confirm(HERE, NO_NOTE), writes: ["restore", "restore"] } },
  { name: "Pull confirm() and Discard open()", git: { prime: (w) => GIT_CALLS["confirm() of a Pull card"].prime(w), call: (w) => w.git.confirm(HERE), writes: ["pull"] },
    changes: { prime: (w) => CHANGES_CALLS["open() after a Discard press"].prime(w), call: (w) => w.changes.open(), writes: [] } },
  { name: "Fetch run() and Discard confirm()", git: { prime: (w) => GIT_CALLS["run() after a Fetch press"].prime(w), call: (w) => settled(w.git.run()), writes: ["fetch"] },
    changes: { prime: (w) => discardCard(w), call: (w) => w.changes.confirm(HERE, NO_NOTE), writes: ["restore", "restore"] } },
  { name: "Pull confirm() and Stage run()", git: { prime: (w) => GIT_CALLS["confirm() of a Pull card"].prime(w), call: (w) => w.git.confirm(HERE), writes: ["pull"] },
    changes: { prime: (w) => CHANGES_CALLS["run() after a Stage press"].prime(w), call: (w) => settled(w.changes.run()), writes: ["add"] } },
];
for (const pair of FIRSTS) {
  for (const [first, second] of [["git", "changes"], ["changes", "git"]]) {
    test(`AC26: ${pair.name} in one turn, ${first === "git" ? "Git" : "Changes"} first: only the first one acts`, async () => {
      const w = await worldOf();
      await pair.git.prime(w);
      await pair.changes.prime(w);
      w.io.clear();
      const a = pair[first].call(w);
      const b = pair[second].call(w);
      const [, late] = await Promise.all([a, b]);
      await turns();
      assert.equal(late, null);
      assert.deepEqual(w.io.writes(), pair[first].writes);
      assert.ok(w.io.most <= 1, `writes in flight at once: ${w.io.most}`);
      assert.equal(w.lock.running, null);
      assert.equal(w.lock.checking, null);
    });
  }
}

// ---------- AC26 and D5: the disabled reasons while the other side holds the lock ----------

for (const [holderName, label, text] of [
  ["Discard confirm, its read", "discard", "Discard is running"],
  ["Discard confirm, its write", "discard", "Discard is running"],
  ["Discard open, its read", "discard", "Discard is running"],
  ["Stage run, its write", "stage", "Stage is running"],
]) {
  test(`AC26: while ${holderName} is held, every Git action is disabled with "${text}"`, async () => {
    const w = await worldOf();
    const holder = HOLDERS[holderName];
    await holder.setup(w);
    w.io.clear();
    const hold = deferred();
    w.io.set({ hold: { [holder.hold]: hold.promise } });
    const pending = holder.start(w);
    await until(() => w.io.kinds().includes(holder.hold));
    assert.equal(w.lock.busy?.action, label);
    for (const action of ["fetch", "pull", "push", "branch", "stash", "pop"]) {
      assert.equal(disabledReason(action, w.snap, w.lock.busy), text, action);
    }
    hold.resolve();
    await pending;
    // Control: the lock is free again, so the reason is gone.
    assert.equal(disabledReason("pull", w.snap, w.lock.busy), null);
  });
}

for (const [holderName, text] of [
  ["Pull confirm, its write", "Pull is running"],
  ["Pull confirm, its read", "Pull is running"],
  ["Fetch run, its write", "Fetch is running"],
]) {
  test(`AC26: while ${holderName} is held, every Changes action is disabled with "${text}"`, async () => {
    const w = await worldOf();
    const holder = HOLDERS[holderName];
    await holder.setup(w);
    w.io.clear();
    const hold = deferred();
    w.io.set({ hold: { [holder.hold]: hold.promise } });
    const pending = holder.start(w);
    await until(() => w.io.kinds().includes(holder.hold));
    for (const action of ["stage", "unstage", "discard"]) {
      assert.equal(reasonOf(action, ROW_M, { busy: w.lock.busy, op: null, on: null }), text, action);
    }
    assert.equal(reasonOf("stage", ROW_U, { busy: w.lock.busy, op: null, on: null }), text);
    hold.resolve();
    await pending;
    // Control: the lock is free again, so Stage of the row is enabled.
    assert.equal(reasonOf("stage", ROW_M, { busy: w.lock.busy, op: null, on: null }), null);
  });
}

// ---------- AC26: drop() does not free the lock or stop a write ----------

for (const [holderName, holder] of Object.entries(HOLDERS)) {
  if (!["Fetch run, its write", "Pull confirm, its write", "Stage run, its write", "Discard confirm, its write", "Discard confirm, its Trash step"].includes(holderName)) continue;
  test(`AC26: drop() on both gates while ${holderName} is held keeps the lock and the write`, async () => {
    const w = await worldOf();
    await holder.setup(w);
    w.io.clear();
    const hold = deferred();
    w.io.set({ hold: { [holder.hold]: hold.promise } });
    const pending = holder.start(w);
    await until(() => (holder.hold === "trash" ? w.io.trashed.length === 1 : w.io.kinds().includes(holder.hold)));
    const held = w.lock.running;
    assert.equal(held?.action, holder.label);
    w.git.drop();
    w.changes.drop();
    w.git.drop("/work/other", "devbox");
    w.changes.drop("/work/other", "devbox");
    assert.equal(w.lock.running, held);
    hold.resolve();
    const end = await pending;
    await turns();
    assert.equal(end?.kind, "done");
    assert.deepEqual(w.io.writes(), holder.ends);
    assert.equal(w.io.trashed.length, holder.trashed ?? 0);
    assert.equal(w.lock.running, null);
    assert.equal(w.lock.checking, null);
  });
}

// ---------- AC26: after any end the lock is free and the other gate can write ----------

const restoreFails = (w) => w.io.set({ write: (cmd, args) => (kindOf(cmd, args) === "restore" ? { code: 1, stderr: "fatal: fake\n" } : null) });
const CHANGES_ENDS = [
  ["a done Discard", async (w) => { await discardCard(w); await w.changes.confirm(HERE, NO_NOTE); }],
  ["a failed Discard", async (w) => { await discardCard(w); restoreFails(w); await w.changes.confirm(HERE, NO_NOTE); }],
  ["a rejected Discard", async (w) => { await discardCard(w); w.io.set({ reject: ["restore"] }); await w.changes.confirm(HERE, NO_NOTE); }],
  ["a stale Discard", async (w) => { await discardCard(w); w.io.setFile({ "a.txt": { disk: "agent-edit" } }); await w.changes.confirm(HERE, NO_NOTE); }],
  ["a Discard card dropped during its re-check", async (w) => {
    await discardCard(w);
    const hold = deferred();
    w.io.set({ hold: { dirs: hold.promise } });
    const pending = w.changes.confirm(HERE, NO_NOTE);
    await until(() => w.io.kinds().filter((k) => k === "dirs").length === 2);
    w.changes.drop();
    hold.resolve();
    await pending;
    w.io.set({ hold: {} });
  }],
  ["a failed Trash", async (w) => { await discardCard(w, ROW_U); w.io.set({ trash: { ok: false, reason: "Permission denied" } }); await w.changes.confirm(HERE, NO_NOTE); }],
  ["a Trash that throws", async (w) => { await discardCard(w, ROW_U); w.io.set({ trash: () => { throw new Error("broke"); } }); await w.changes.confirm(HERE, NO_NOTE).catch(() => null); }],
  ["a done Stage", async (w) => { assert.equal(w.changes.press("stage", ROW_M, w.ctx), "run"); await w.changes.run(); }],
  ["a failed Stage", async (w) => { w.io.set({ write: (cmd, args) => (kindOf(cmd, args) === "add" ? { code: 128 } : null) }); assert.equal(w.changes.press("stage", ROW_M, w.ctx), "run"); await w.changes.run(); }],
  ["a rejected Stage", async (w) => { w.io.set({ reject: ["add"] }); assert.equal(w.changes.press("stage", ROW_M, w.ctx), "run"); await w.changes.run(); }],
  ["a Discard open that opens a card", async (w) => { await discardCard(w); }],
  ["a Discard open that finds the file changed", async (w) => { w.io.setFile({ "a.txt": { xy: "MM" } }); assert.equal(w.changes.press("discard", ROW_M, w.ctx), "read"); await w.changes.open(); }],
  ["a Discard open whose read rejects", async (w) => { w.io.set({ reject: ["dirs"] }); assert.equal(w.changes.press("discard", ROW_M, w.ctx), "read"); await w.changes.open(); w.io.set({ reject: [] }); }],
];
for (const [name, act] of CHANGES_ENDS) {
  test(`AC26: after ${name} the lock is free and the Git gate runs one Fetch`, async () => {
    const w = await worldOf();
    await act(w);
    await turns();
    assert.equal(w.lock.running, null);
    assert.equal(w.lock.checking, null);
    await gitControl(w);
    assert.ok(w.io.most <= 1, `writes in flight at once: ${w.io.most}`);
  });
}

const GIT_ENDS = [
  ["a done Fetch", async (w) => { assert.equal(w.git.press("fetch", w.snap, HERE), "run"); await w.git.run(); }],
  ["a done Pull", async (w) => { assert.equal(w.git.press("pull", w.snap, HERE), "card"); await w.git.confirm(HERE); }],
  ["a failed Pull", async (w) => { w.io.set({ write: (cmd, args) => (kindOf(cmd, args) === "pull" ? { code: 1, stderr: "fatal: fake\n" } : null) }); assert.equal(w.git.press("pull", w.snap, HERE), "card"); await w.git.confirm(HERE); }],
  ["a rejected Pull", async (w) => { w.io.set({ reject: ["pull"] }); assert.equal(w.git.press("pull", w.snap, HERE), "card"); await w.git.confirm(HERE); }],
  ["a stale Pull", async (w) => { assert.equal(w.git.press("pull", w.snap, HERE), "card"); w.io.set({ branch: "feat/other" }); await w.git.confirm(HERE); w.io.set({ branch: "feat/login" }); }],
  ["a Pull card dropped during its re-check", async (w) => {
    assert.equal(w.git.press("pull", w.snap, HERE), "card");
    const hold = deferred();
    w.io.set({ hold: { dirs: hold.promise } });
    const pending = w.git.confirm(HERE);
    await until(() => w.io.kinds().includes("dirs"));
    w.git.drop();
    hold.resolve();
    await pending;
    w.io.set({ hold: {} });
  }],
];
for (const [name, act] of GIT_ENDS) {
  test(`AC26: after ${name} the lock is free and the Changes gate runs one Stage`, async () => {
    const w = await worldOf();
    await act(w);
    await turns();
    assert.equal(w.lock.running, null);
    assert.equal(w.lock.checking, null);
    await changesControl(w);
    assert.ok(w.io.most <= 1, `writes in flight at once: ${w.io.most}`);
  });
}

// ---------- one test per guard: the lock taken by hand between the press and the next call ----------

const BY_HAND = { running: { action: "pull", root: ROOT, on: null }, checking: { action: "pull", root: ROOT, on: null } };
const GIT_BY_HAND = { running: { action: "discard", root: ROOT, on: null }, checking: { action: "discard", root: ROOT, on: null } };

for (const field of ["running", "checking"]) {
  test(`Guard: ChangesGate.run() after "run" with lock.${field} taken by hand answers null and keeps the lock`, async () => {
    const w = await worldOf();
    assert.equal(w.changes.press("stage", ROW_M, w.ctx), "run");
    const hand = { ...BY_HAND[field] };
    w.lock[field] = hand;
    assert.equal(await settled(w.changes.run()), null);
    await turns();
    assert.deepEqual(w.io.calls, []);
    assert.equal(w.lock[field], hand);
  });

  test(`Guard: ChangesGate.open() after "read" with lock.${field} taken by hand answers null and keeps the lock`, async () => {
    const w = await worldOf();
    assert.equal(w.changes.press("discard", ROW_M, w.ctx), "read");
    const hand = { ...BY_HAND[field] };
    w.lock[field] = hand;
    assert.equal(await settled(w.changes.open()), null);
    await turns();
    assert.deepEqual(w.io.calls, []);
    assert.deepEqual(w.io.files, []);
    assert.equal(w.lock[field], hand);
    assert.equal(w.changes.card, null);
  });

  test(`Guard: ChangesGate.confirm() of a card with lock.${field} taken by hand answers null and keeps the lock`, async () => {
    const w = await worldOf();
    await discardCard(w);
    w.io.clear();
    const hand = { ...BY_HAND[field] };
    w.lock[field] = hand;
    assert.equal(await settled(w.changes.confirm(HERE, NO_NOTE)), null);
    await turns();
    assert.deepEqual(w.io.calls, []);
    assert.deepEqual(w.io.trashed, []);
    assert.equal(w.lock[field], hand);
  });

  test(`Guard: ActionGate.run() after "run" with lock.${field} taken by hand answers null and keeps the lock`, async () => {
    const w = await worldOf();
    assert.equal(w.git.press("fetch", w.snap, HERE), "run");
    const hand = { ...GIT_BY_HAND[field] };
    w.lock[field] = hand;
    assert.equal(await settled(w.git.run()), null);
    await turns();
    assert.deepEqual(w.io.calls, []);
    assert.equal(w.lock[field], hand);
  });

  test(`Guard: ActionGate.confirm() of a Pull card with lock.${field} taken by hand answers null and keeps the lock`, async () => {
    const w = await worldOf();
    assert.equal(w.git.press("pull", w.snap, HERE), "card");
    const hand = { ...GIT_BY_HAND[field] };
    w.lock[field] = hand;
    assert.equal(await w.git.confirm(HERE), null);
    await turns();
    assert.deepEqual(w.io.calls, []);
    assert.equal(w.lock[field], hand);
  });
}

test("Guard control: with the lock free, run(), open() and confirm() of both gates act", async () => {
  const w = await worldOf();
  assert.equal(w.changes.press("stage", ROW_M, w.ctx), "run");
  assert.equal((await settled(w.changes.run()))?.kind, "done");
  assert.equal(w.changes.press("discard", ROW_M, w.ctx), "read");
  assert.equal(await w.changes.open(), "card");
  assert.equal((await w.changes.confirm(HERE, NO_NOTE))?.kind, "done");
  assert.equal(w.git.press("fetch", w.snap, HERE), "run");
  assert.equal((await settled(w.git.run()))?.kind, "done");
  assert.equal(w.git.press("pull", w.snap, HERE), "card");
  assert.equal((await w.git.confirm(HERE))?.kind, "done");
  assert.deepEqual(w.io.writes(), ["add", "restore", "restore", "fetch", "pull"]);
  assert.ok(w.io.most <= 1, `writes in flight at once: ${w.io.most}`);
});

// ---------- the unchanged Git gate: one argument, its own lock ----------

test("Control: new ActionGate(io) with one argument has its own lock and passes a Pull confirm and a Fetch run", async () => {
  const io = fakeIo();
  const snap = await readSnapshot(io, HERE);
  io.clear();
  const gate = new ActionGate(io);
  assert.ok(gate.lock instanceof WriteLock);
  assert.equal(gate.press("pull", snap, HERE), "card");
  assert.equal((await gate.confirm(HERE))?.kind, "done");
  assert.equal(gate.press("fetch", snap, HERE), "run");
  assert.equal((await settled(gate.run()))?.kind, "done");
  assert.deepEqual(io.writes(), ["pull", "fetch"]);
  assert.equal(gate.running, null);
  assert.equal(gate.confirming, false);
});

test("Control: two one-argument ActionGates do not block each other", async () => {
  const io = fakeIo();
  const snap = await readSnapshot(io, HERE);
  io.clear();
  const one = new ActionGate(io), two = new ActionGate(io);
  assert.notEqual(one.lock, two.lock);
  const hold = deferred();
  io.set({ hold: { pull: hold.promise } });
  assert.equal(one.press("pull", snap, HERE), "card");
  const pulling = one.confirm(HERE);
  await until(() => io.kinds().includes("pull"));
  assert.equal(two.press("fetch", snap, HERE), "run");
  assert.equal((await settled(two.run()))?.kind, "done");
  hold.resolve();
  assert.equal((await pulling)?.kind, "done");
  assert.deepEqual(io.writes(), ["pull", "fetch"]);
  assert.equal(io.most, 2);
});
