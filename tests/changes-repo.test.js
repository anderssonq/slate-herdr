// Changes on a real scratch repo: AC-CHG-2 (the two lists equal git's numbers), AC-CHG-4 (Stage and Unstage of one file run
// on press and move the file), AC-CHG-5 (Stage all asks first, then stages every not-staged file). The gate is the
// mod's WriteGate (mods/sh-changes/commit-gate.js) over the real git of repo-kit.js. The critical commit, discard and
// root rules are in the critical-changes-* files. Real git: run once by hand (vault pitfall 2026-12-03).
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { makeRepo, cleanTemps } from "./support/repo-kit.js";

after(cleanTemps);

let read, gateApi;
const loaded = Promise.all([import("../mods/sh-changes/changes-read.js"), import("../mods/sh-changes/commit-gate.js")]).then(
  ([r, g]) => { read = r; gateApi = g; return null; }, (error) => error);
const test = (name, fn) => nodeTest(name, async (t) => { const error = await loaded; if (error) throw error; return fn(t); });

const NUL = "\0";
const where = (repo) => ({ cwd: repo.dir, on: null });
const BASE = "one\ntwo\nthree\n";
const sorted = (list) => [...list].sort();

// What the view knows when it presses: the last read.
const ctxOf = (repo, out) => Object.freeze({
  root: repo.dir, on: null, head: out.head, op: null, note: null,
  latest: (path) => out.entries.find((e) => e.path === path)?.xy ?? null,
  staged: out.staged, notStaged: out.notStaged,
});

// git's own numbers, read by plain git (never by the code under test): { path: [add, del] }.
function numstat(repo, ...args) {
  const parts = repo.git("diff", ...args, "--numstat", "-z").split(NUL), out = {};
  for (let i = 0; i < parts.length; i++) {
    const m = /^(\d+|-)\t(\d+|-)\t([^]*)$/.exec(parts[i]);
    if (!m) continue;
    const path = m[3] === "" ? (i += 2, parts[i]) : m[3];
    out[path] = [m[1] === "-" ? null : Number(m[1]), m[2] === "-" ? null : Number(m[2])];
  }
  return out;
}
const names = (text) => text.split(NUL).filter(Boolean);

// a.txt staged; b.txt not staged; c.txt both; n.txt new and staged; u.txt untracked; d.txt deleted, not staged.
function mixedRepo() {
  const repo = makeRepo({ files: { "a.txt": BASE, "b.txt": BASE, "c.txt": BASE, "d.txt": "d1\nd2\n" }, commit: true });
  repo.put("a.txt", "one\nTWO\nthree\nfour\n");
  repo.git("add", "--", "a.txt");
  repo.put("b.txt", "one\nthree\n");
  repo.put("c.txt", "ONE\ntwo\nthree\n");
  repo.git("add", "--", "c.txt");
  repo.put("c.txt", "ONE\ntwo\nthree\nlast\n");
  repo.put("n.txt", "n1\nn2\n");
  repo.git("add", "--", "n.txt");
  repo.put("u.txt", "u\n");
  repo.rm("d.txt");
  return repo;
}

// ---- AC-CHG-2 ----

test("AC-CHG-2 the Staged list holds the files git has staged, with git's +N and −N", async () => {
  const repo = mixedRepo();
  const out = await read.readChanges(repo.io, where(repo));
  assert.deepEqual(sorted(out.staged.map((r) => r.path)), sorted(names(repo.git("diff", "--cached", "--name-only", "-z"))));
  const git = numstat(repo, "--cached");
  for (const row of out.staged) assert.deepEqual([row.add, row.del], git[row.path], `staged ${row.path}`);
  assert.deepEqual(sorted(out.staged.map((r) => r.path)), ["a.txt", "c.txt", "n.txt"]);
});

test("AC-CHG-2 the Not staged list holds the changed and the untracked files, with git's +N and −N; untracked has none", async () => {
  const repo = mixedRepo();
  const out = await read.readChanges(repo.io, where(repo));
  const tracked = names(repo.git("diff", "--name-only", "-z"));
  const untracked = names(repo.git("ls-files", "-z", "-o", "--exclude-standard"));
  assert.deepEqual(sorted(out.notStaged.map((r) => r.path)), sorted([...tracked, ...untracked]));
  const git = numstat(repo);
  for (const row of out.notStaged) {
    if (row.xy === "??") assert.deepEqual([row.add, row.del], [null, null], row.path);
    else assert.deepEqual([row.add, row.del], git[row.path], `not staged ${row.path}`);
  }
});

test("AC-CHG-2 a partly staged file is in both lists with the numbers of each side", async () => {
  const repo = mixedRepo();
  const out = await read.readChanges(repo.io, where(repo));
  const s = out.staged.find((r) => r.path === "c.txt"), n = out.notStaged.find((r) => r.path === "c.txt");
  assert.deepEqual([s.add, s.del], [1, 1]);
  assert.deepEqual([n.add, n.del], [1, 0]);
  assert.equal(out.count, 6);
});

test("AC-CHG-2 a staged rename is one row with its old path and git's numbers", async () => {
  const repo = makeRepo({ files: { "old.txt": "1\n2\n3\n4\n5\n6\n" }, commit: true });
  repo.git("mv", "--", "old.txt", "new.txt");
  repo.put("new.txt", "1\n2\n3\n4\n5\n6\n7\n");
  repo.git("add", "--", "new.txt");
  const out = await read.readChanges(repo.io, where(repo));
  const row = out.staged.find((r) => r.path === "new.txt");
  assert.equal(row.from, "old.txt");
  assert.deepEqual([row.add, row.del], numstat(repo, "--cached")["new.txt"]);
});

test("AC-CHG-2 every row has a one letter mark: 'U' untracked, 'M' the rest", async () => {
  const repo = mixedRepo();
  const out = await read.readChanges(repo.io, where(repo));
  for (const row of [...out.staged, ...out.notStaged]) assert.equal(row.mark, row.xy === "??" ? "U" : "M", row.path);
});

// ---- AC-CHG-4: Stage and Unstage of one file run on press ----

async function press(repo, action, path, section) {
  const out = await read.readChanges(repo.io, where(repo));
  const row = (section === "staged" ? out.staged : out.notStaged).find((r) => r.path === path);
  assert.ok(row, `fixture: ${path} is in ${section}`);
  const gate = new gateApi.WriteGate(repo.io);
  const pressed = gate.press(action, row, ctxOf(repo, out));
  return { gate, pressed };
}

test("AC-CHG-4 Stage on a not-staged file runs on press (no card) and the file moves to Staged", async () => {
  const repo = mixedRepo();
  const { gate, pressed } = await press(repo, "stage", "b.txt", "not-staged");
  assert.equal(pressed, "run");
  assert.equal(gate.card, null, "no card for one file (Q1)");
  assert.deepEqual(repo.writes(), [], "press itself writes nothing");
  const out = await gate.run();
  assert.equal(out?.kind, "done");
  assert.deepEqual(repo.writes().map(([, args]) => args), [["-C", repo.dir, "--literal-pathspecs", "add", "--", "b.txt"]]);
  const after = await read.readChanges(repo.io, where(repo));
  assert.ok(after.staged.some((r) => r.path === "b.txt" && r.xy === "M "));
  assert.equal(after.notStaged.some((r) => r.path === "b.txt"), false);
});

test("AC-CHG-4 Stage on an untracked file adds it and a deleted file stages its removal", async () => {
  const repo = mixedRepo();
  for (const path of ["u.txt", "d.txt"]) {
    const { gate, pressed } = await press(repo, "stage", path, "not-staged");
    assert.equal(pressed, "run", path);
    assert.equal((await gate.run())?.kind, "done", path);
  }
  const after = await read.readChanges(repo.io, where(repo));
  assert.equal(after.staged.find((r) => r.path === "u.txt")?.xy, "A ");
  assert.equal(after.staged.find((r) => r.path === "d.txt")?.xy, "D ");
});

test("AC-CHG-4 Unstage moves a staged file back to Not staged", async () => {
  const repo = mixedRepo();
  const { gate, pressed } = await press(repo, "unstage", "a.txt", "staged");
  assert.equal(pressed, "run");
  assert.equal(gate.card, null);
  assert.equal((await gate.run())?.kind, "done");
  const after = await read.readChanges(repo.io, where(repo));
  assert.equal(after.staged.some((r) => r.path === "a.txt"), false);
  assert.equal(after.notStaged.find((r) => r.path === "a.txt")?.xy, " M");
  assert.equal(repo.read("a.txt"), "one\nTWO\nthree\nfour\n", "the work tree keeps its bytes");
});

test("AC-CHG-4 Unstage of a new staged file makes it untracked again; the bytes stay", async () => {
  const repo = mixedRepo();
  const { gate } = await press(repo, "unstage", "n.txt", "staged");
  assert.equal((await gate.run())?.kind, "done");
  const after = await read.readChanges(repo.io, where(repo));
  assert.equal(after.notStaged.find((r) => r.path === "n.txt")?.xy, "??");
  assert.equal(repo.read("n.txt"), "n1\nn2\n");
});

test("AC-CHG-4 Stage then Unstage of the same file returns to the first state", async () => {
  const repo = mixedRepo();
  const before = await read.readChanges(repo.io, where(repo));
  const s = await press(repo, "stage", "b.txt", "not-staged");
  await s.gate.run();
  const u = await press(repo, "unstage", "b.txt", "staged");
  assert.equal((await u.gate.run())?.kind, "done");
  const after = await read.readChanges(repo.io, where(repo));
  assert.deepEqual(after.notStaged.map((r) => [r.path, r.xy]), before.notStaged.map((r) => [r.path, r.xy]));
  assert.deepEqual(after.staged.map((r) => [r.path, r.xy]), before.staged.map((r) => [r.path, r.xy]));
});

test("AC-CHG-4 in a repo with no commit Stage and Unstage work (Unstage takes the file out of the index)", async () => {
  const repo = makeRepo({ files: { "a.txt": BASE } });
  const s = await press(repo, "stage", "a.txt", "not-staged");
  assert.equal(s.pressed, "run");
  assert.equal((await s.gate.run())?.kind, "done");
  assert.equal((await read.readChanges(repo.io, where(repo))).staged.length, 1);
  const u = await press(repo, "unstage", "a.txt", "staged");
  assert.equal((await u.gate.run())?.kind, "done");
  const after = await read.readChanges(repo.io, where(repo));
  assert.equal(after.staged.length, 0);
  assert.equal(after.notStaged.find((r) => r.path === "a.txt")?.xy, "??");
});

test("AC-CHG-4 Stage names its file literally: 'a*.txt' stages only that file, not a1.txt", async () => {
  const repo = makeRepo({ files: { "a1.txt": BASE, "a*.txt": BASE }, commit: true });
  repo.put("a1.txt", "x\n");
  repo.put("a*.txt", "y\n");
  const { gate } = await press(repo, "stage", "a*.txt", "not-staged");
  assert.equal((await gate.run())?.kind, "done");
  const after = await read.readChanges(repo.io, where(repo));
  assert.deepEqual(after.staged.map((r) => r.path), ["a*.txt"]);
  assert.deepEqual(after.notStaged.map((r) => r.path), ["a1.txt"]);
});

test("AC-CHG-4 a stale row (the file changed state since the last read) is refused and nothing is staged", async () => {
  const repo = mixedRepo();
  const out = await read.readChanges(repo.io, where(repo));
  const row = out.notStaged.find((r) => r.path === "b.txt");
  repo.git("add", "--", "b.txt");
  const gate = new gateApi.WriteGate(repo.io);
  const lateCtx = { ...ctxOf(repo, out), latest: () => "M " };
  assert.equal(gate.press("stage", row, lateCtx), null);
  assert.equal(gate.result?.kind, "not-run");
  assert.deepEqual(repo.writes(), []);
});

// ---- AC-CHG-5: Stage all asks first ----

test("AC-CHG-5 Stage all: press opens a confirm card and writes nothing", async () => {
  const repo = mixedRepo();
  const out = await read.readChanges(repo.io, where(repo));
  const indexBefore = repo.index();
  const gate = new gateApi.WriteGate(repo.io);
  assert.equal(gate.pressStageAll(ctxOf(repo, out)), "card");
  assert.equal(gate.card?.action, "stage-all");
  assert.equal(gate.card?.root, repo.dir);
  assert.deepEqual(repo.writes(), []);
  assert.deepEqual(repo.index(), indexBefore);
});

test("AC-CHG-5 Stage all: on yes every not-staged file is staged (changed, deleted and untracked)", async () => {
  const repo = mixedRepo();
  const out = await read.readChanges(repo.io, where(repo));
  const gate = new gateApi.WriteGate(repo.io);
  gate.pressStageAll(ctxOf(repo, out));
  const done = await gate.confirm(where(repo), null);
  assert.equal(done?.kind, "done");
  assert.equal(gate.card, null);
  const after = await read.readChanges(repo.io, where(repo));
  assert.deepEqual(after.notStaged, []);
  assert.deepEqual(sorted(after.staged.map((r) => r.path)), ["a.txt", "b.txt", "c.txt", "d.txt", "n.txt", "u.txt"]);
  assert.equal(repo.writes().length, 1, "one git write");
  assert.deepEqual(repo.writes()[0][1].slice(0, 3), ["-C", repo.dir, "add"]);
});

test("AC-CHG-5 Stage all: cancel closes the card; a later confirm runs nothing", async () => {
  const repo = mixedRepo();
  const out = await read.readChanges(repo.io, where(repo));
  const gate = new gateApi.WriteGate(repo.io);
  gate.pressStageAll(ctxOf(repo, out));
  gate.cancel();
  assert.equal(gate.card, null);
  assert.equal(await gate.confirm(where(repo), null), null);
  assert.deepEqual(repo.writes(), []);
});

test("AC-CHG-5 Stage all: a double confirm stages once (the second call runs nothing)", async () => {
  const repo = mixedRepo();
  const out = await read.readChanges(repo.io, where(repo));
  const gate = new gateApi.WriteGate(repo.io);
  gate.pressStageAll(ctxOf(repo, out));
  const [a, b] = await Promise.all([gate.confirm(where(repo), null), gate.confirm(where(repo), null)]);
  assert.deepEqual([a, b].map((o) => o?.kind ?? null).sort(), ["done", null]);
  assert.equal(repo.writes().length, 1);
});

test("AC-CHG-5 Stage all is disabled with a reason when nothing is not staged", async () => {
  const repo = makeRepo({ files: { "a.txt": BASE }, commit: true });
  const out = await read.readChanges(repo.io, where(repo));
  const gate = new gateApi.WriteGate(repo.io);
  assert.equal(gate.pressStageAll(ctxOf(repo, out)), null);
  assert.equal(gate.card, null);
  assert.deepEqual(repo.writes(), []);
});

const commitApi = () => import("../mods/sh-changes/commit.js");

test("AC-CHG-5 stageAllReason: null with not-staged files; a reason with none; a reason with a conflict row (Stage is disabled there)", async () => {
  const { stageAllReason } = await commitApi();
  const row = (xy, extra = {}) => ({ path: "f.txt", from: null, xy, section: "not-staged", conflict: false, ...extra });
  assert.equal(stageAllReason({ notStaged: [row(" M")] }), null);
  assert.equal(typeof stageAllReason({ notStaged: [] }), "string");
  assert.ok(stageAllReason({ notStaged: [] }).length > 0);
  assert.equal(typeof stageAllReason({ notStaged: [row(" M"), row("UU", { conflict: true })] }), "string");
  assert.equal(typeof stageAllReason({ notStaged: [row(" M")], busy: { action: "stage" } }), "string");
});

test("AC-CHG-5 Stage all is refused while a merge conflict is listed; nothing is staged", async () => {
  const repo = makeRepo({ files: { "a.txt": BASE, "b.txt": BASE }, commit: true });
  repo.conflict("a.txt");
  repo.put("b.txt", "edited\n");
  const out = await read.readChanges(repo.io, where(repo));
  assert.equal(out.notStaged.find((r) => r.path === "a.txt")?.conflict, true);
  const gate = new gateApi.WriteGate(repo.io);
  assert.equal(gate.pressStageAll(ctxOf(repo, out)), null);
  assert.equal(gate.card, null);
  assert.deepEqual(repo.writes(), []);
});

test("AC-CHG-5 stageAllCommand: git -C <root> add -A, one array, no path", async () => {
  const { stageAllCommand } = await commitApi();
  assert.deepEqual(stageAllCommand("/r"), { cmd: "git", args: ["-C", "/r", "add", "-A"] });
});
