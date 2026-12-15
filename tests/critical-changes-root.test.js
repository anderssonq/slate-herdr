// AC-MOD-6 [critical: data]: every git write of Changes runs in the repo of the focused space, and right before the write
// the top level git returns equals the asked root and <root>/.git exists; else it refuses in words and nothing runs.
// Reason: a write in the wrong repo or worktree (Herdsidian pitfall 2026-12-03). The five writes of the module are
// driven through the mod's WriteGate (mods/sh-changes/commit-gate.js): Stage, Unstage, Discard, Stage all, Commit.
// Real scratch repos (tests/support/repo-kit.js). Run by hand once: real-git fixtures can pass for the wrong reason.
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { renameSync } from "node:fs";
import { join } from "node:path";
import { makeRepo, claimRoot, cleanTemps } from "./support/repo-kit.js";

after(cleanTemps);

let gateApi;
const loaded = import("../mods/sh-changes/commit-gate.js").then((m) => { gateApi = m; return null; }, (error) => error);
const test = (name, fn) => nodeTest(name, async (t) => { const error = await loaded; if (error) throw error; return fn(t); });

const KINDS = ["stage", "unstage", "discard", "stage-all", "commit"];
const BASE = "one\ntwo\nthree\n";

// a.txt: staged edit ("M "); b.txt: not staged edit (" M"). Both committed before.
function fixture() {
  const repo = makeRepo({ files: { "a.txt": BASE, "b.txt": BASE }, commit: true });
  repo.put("a.txt", "one\nTWO\nthree\n");
  repo.git("add", "--", "a.txt");
  repo.put("b.txt", "one\ntwo\nTHREE\n");
  return repo;
}

const rowOf = (repo, path) => {
  const r = repo.rows().find((x) => x.path === path);
  const staged = r.xy[0] !== " " && r.xy[0] !== "?";
  return { ...r, section: staged ? "staged" : "not-staged", mark: "M", add: 1, del: 1, conflict: false };
};

// The view's last read, by hand: the rows of repo, the root the view asks to write in.
const ctxOf = (repo, root = repo.dir) => Object.freeze({
  root, on: null, head: repo.head(), op: null, note: null,
  latest: (path) => repo.rows().find((r) => r.path === path)?.xy ?? null,
  staged: repo.rows().filter((r) => r.xy[0] !== " " && r.xy[0] !== "?").map((r) => rowOf(repo, r.path)),
  notStaged: repo.rows().filter((r) => r.xy[1] !== " ").map((r) => rowOf(repo, r.path)),
});

// Presses a write of `kind`, runs `between()` once the write is armed (a card is open, or a Stage is about to run), then
// completes it. `where` is the repo the confirm sees as focused. -> { pressed, out, outcome, mark, gate }.
async function drive(kind, repo, io, { root = repo.dir, where = { cwd: repo.dir, on: null }, between = () => {} } = {}) {
  const gate = new gateApi.WriteGate(io);
  const ctx = ctxOf(repo, root);
  let pressed, out = null, mark;
  if (kind === "stage" || kind === "unstage") {
    pressed = gate.press(kind, rowOf(repo, kind === "stage" ? "b.txt" : "a.txt"), ctx);
    mark = repo.calls.length;
    between();
    if (pressed === "run") out = await gate.run();
  } else if (kind === "discard") {
    pressed = gate.press("discard", rowOf(repo, "b.txt"), ctx);
    const opened = pressed === "read" ? await gate.open() : null;
    mark = repo.calls.length;
    between();
    out = opened === "card" ? await gate.confirm(where, null) : opened;
  } else {
    pressed = kind === "stage-all" ? gate.pressStageAll(ctx) : gate.pressCommit("a message", ctx);
    mark = repo.calls.length;
    between();
    if (pressed === "card") out = await gate.confirm(where, null);
  }
  return { pressed, out, outcome: out ?? gate.result, mark, gate };
}

const isTop = (args) => args.includes("rev-parse") && args.includes("--show-toplevel");

// The refusal in words: not-run, at least one non-empty line, nothing ran, the lock is free.
function assertRefused(repo, res, before, what) {
  const o = res.outcome;
  assert.ok(o && typeof o === "object", `${what}: an outcome says why: ${JSON.stringify(o)}`);
  assert.equal(o.kind, "not-run", `${what}: kind`);
  assert.ok(Array.isArray(o.lines) && o.lines.length >= 1 && o.lines.every((l) => typeof l === "string" && l.trim() !== ""), `${what}: words`);
  assert.equal(typeof o.title, "string");
  assert.doesNotMatch(o.title, /undefined/);
  assert.deepEqual(repo.writes(), [], `${what}: no git write`);
  assert.deepEqual(repo.io.trash.calls, [], `${what}: no Trash call`);
  assert.deepEqual(repo.snapshot(), before, `${what}: same work tree and index`);
  assert.equal(res.gate.card, null, `${what}: no card left`);
  assert.equal(res.gate.lock.running, null, `${what}: lock free`);
  assert.equal(res.gate.lock.checking, null, `${what}: lock free`);
}

// ---- The write runs in the focused repo, and only there ----

for (const kind of KINDS) {
  test(`AC-MOD-6 ${kind}: the write runs in the asked repo with -C <root>; another repo with the same files is untouched`, async () => {
    const repo = fixture(), wrong = fixture();
    const wrongBefore = wrong.snapshot(), wrongHead = wrong.head(), before = repo.snapshot(), head = repo.head();
    const res = await drive(kind, repo, repo.io);
    assert.equal(res.out?.kind, "done", JSON.stringify(res.outcome));
    assert.notDeepEqual([repo.snapshot(), repo.head()], [before, head], "the asked repo changed");
    assert.deepEqual(wrong.snapshot(), wrongBefore, "the other repo has the same work tree and index");
    assert.equal(wrong.head(), wrongHead);
    assert.deepEqual(wrong.writes(), []);
    const writes = repo.writes();
    assert.ok(writes.length >= 1, "a git write ran");
    for (const [, args] of writes) {
      assert.equal(args[args.indexOf("-C") + 1], repo.dir, `a write names the asked root: ${args.join(" ")}`);
      assert.equal(args.some((a) => a.includes(wrong.dir)), false, "no write names another repo");
    }
  });

  test(`AC-MOD-6 ${kind}: right before the write, git is asked for the top level of the asked root`, async () => {
    const repo = fixture();
    const res = await drive(kind, repo, repo.io);
    assert.equal(res.out?.kind, "done", JSON.stringify(res.outcome));
    const first = repo.calls.findIndex(([cmd, args], i) => i >= res.mark && repo.writes().some((w) => w[1] === args && w[0] === cmd));
    assert.ok(first > res.mark, `a write follows the press (index ${first}, mark ${res.mark})`);
    const asks = repo.calls.slice(res.mark, first).filter(([, args]) => isTop(args));
    assert.ok(asks.length >= 1, "a rev-parse --show-toplevel runs between the press and the write");
    assert.equal(asks.at(-1)[1][asks.at(-1)[1].indexOf("-C") + 1], repo.dir);
  });

  // The asked root is a folder inside the repo with no .git of its own: git's top level is the parent repo.
  test(`AC-MOD-6 ${kind}: a nested folder with no .git as root is refused in words; the repo around it is not written`, async () => {
    const repo = fixture();
    const nested = repo.nested("sub");
    const before = repo.snapshot();
    const res = await drive(kind, repo, repo.io, { root: nested, where: { cwd: nested, on: null } });
    assertRefused(repo, res, before, `${kind} nested`);
  });

  // git still names the root (a stale or wrong answer), but <root>/.git is gone right before the write.
  test(`AC-MOD-6 ${kind}: <root>/.git missing right before the write is refused in words, whatever git answers`, async () => {
    const repo = fixture();
    const io = claimRoot(repo.io, repo.dir);
    const before = repo.snapshot();
    const res = await drive(kind, repo, io, { between: () => renameSync(join(repo.dir, ".git"), join(repo.dir, ".git-gone")) });
    const o = res.outcome;
    assert.ok(o && typeof o === "object" && o.kind === "not-run", `refused: ${JSON.stringify(o)}`);
    assert.ok(o.lines.length >= 1 && o.lines.every((l) => typeof l === "string" && l.trim() !== ""));
    assert.deepEqual(repo.writes(), [], "no git write ran");
    assert.deepEqual(repo.io.trash.calls, []);
    assert.equal(res.gate.card, null);
    assert.equal(res.gate.lock.running, null);
    renameSync(join(repo.dir, ".git-gone"), join(repo.dir, ".git"));
    assert.deepEqual(repo.snapshot(), before, "the work tree and the index are the same");
  });
}

// ---- The focus moves to another repo while a card is open ----

for (const kind of ["discard", "stage-all", "commit"]) {
  test(`AC-MOD-6 ${kind}: a card made in one repo is refused when the confirm sees another repo as focused; neither repo is written`, async () => {
    const repo = fixture(), moved = fixture();
    const before = repo.snapshot(), movedBefore = moved.snapshot(), head = repo.head();
    const res = await drive(kind, repo, repo.io, { where: { cwd: moved.dir, on: null } });
    assertRefused(repo, res, before, `${kind} moved`);
    assert.deepEqual(moved.snapshot(), movedBefore, "the focused repo is untouched");
    assert.equal(repo.head(), head);
    assert.deepEqual(repo.writes(), []);
  });
}

test("AC-MOD-6 a refusal does not hold the shared lock: the same gate writes afterwards in the right repo", async () => {
  const repo = fixture();
  const nested = repo.nested("sub");
  const gate = new gateApi.WriteGate(repo.io);
  assert.equal(gate.press("stage", rowOf(repo, "b.txt"), ctxOf(repo, nested)), "run");
  assert.equal((await gate.run())?.kind, "not-run");
  assert.equal(gate.lock.busy, null);
  assert.equal(gate.press("stage", rowOf(repo, "b.txt"), ctxOf(repo)), "run");
  assert.equal((await gate.run())?.kind, "done");
  assert.equal(repo.rows().find((r) => r.path === "b.txt").xy, "M ");
});

test("AC-MOD-6 a Stage asked for a linked worktree lands in the worktree (its own root) or is refused; the main repo is never written", async () => {
  const repo = fixture();
  repo.git("worktree", "add", "-q", "-b", "side", join(repo.base, "wt"));
  const wt = join(repo.base, "wt");
  const gate = new gateApi.WriteGate(repo.io);
  // The row list is the main repo's; the asked root is the worktree: the write must land in the worktree or be refused,
  // never in the main repo.
  const before = repo.snapshot();
  const ctx = ctxOf(repo, wt);
  const pressed = gate.press("stage", rowOf(repo, "b.txt"), ctx);
  if (pressed === "run") await gate.run();
  assert.deepEqual(repo.snapshot(), before, "the main repo is not written");
  for (const [, args] of repo.writes()) assert.equal(args[args.indexOf("-C") + 1], wt);
});
