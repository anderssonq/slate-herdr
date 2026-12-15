// Wave B review fixes (R22) that need git or the source: finding 5 (untracked limit falls back to "normal"), finding 8
// (Stage all keeps the not-staged paths in its card and refuses if they changed) and the cleanup (rootProblem is no longer
// exported). Findings 1, 2 and 12 are in changes-fixes.test.js. Real git: run once by hand (vault pitfall 2026-12-03).
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeRepo, cleanTemps } from "./support/repo-kit.js";

after(cleanTemps);

let read, gateApi, changes;
const loaded = Promise.all([import("../mods/sh-changes/changes-read.js"), import("../mods/sh-changes/commit-gate.js"), import("../lib/changes.js")]).then(
  ([r, g, c]) => { read = r; gateApi = g; changes = c; return null; }, (error) => error);
const test = (name, fn) => nodeTest(name, async (t) => { const error = await loaded; if (error) throw error; return fn(t); });

const NUL = "\0";
const BASE = "one\ntwo\nthree\n";

// ---- Finding 5: the untracked limit ----

const untrackedArg = (args) => args.find((a) => a.startsWith("--untracked-files="));
const isStatus = (args) => args.includes("status");

// A fake io: `all` answers more untracked files than the limit, `normal` answers one folder row.
// `folder: false`: the normal answer has no folder row (files only), so the sticky rule of lib readCollapsing cannot hold it.
function fakeIo(count, { root = "/work/repo", folder = true } = {}) {
  const calls = [];
  return {
    calls,
    readTextFile: async () => null,
    trash: async () => ({ ok: true, reason: null }),
    exec: async (cmd, args, opts) => {
      calls.push([cmd, args, opts]);
      if (args.includes("--show-toplevel")) return { code: 0, stdout: `${root}\n${root}/.git\n`, stderr: "" };
      if (args.includes("--verify")) return { code: 0, stdout: `${"a".repeat(40)}\n`, stderr: "" };
      if (isStatus(args)) {
        if (untrackedArg(args) === "--untracked-files=normal") return { code: 0, stdout: ["## main", ...(folder ? ["?? big/"] : ["?? x1.txt", "?? x2.txt"]), ""].join(NUL), stderr: "" };
        return { code: 0, stdout: ["## main", ...Array.from({ length: count }, (_, i) => `?? big/f${i}.txt`), ""].join(NUL), stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    },
  };
}

test("finding 5: more untracked files than UNTRACKED_LIMIT: the next status read asks --untracked-files=normal", async () => {
  const io = fakeIo(changes.UNTRACKED_LIMIT + 1);
  const where = { cwd: "/work/repo", on: null };
  await read.readChanges(io, where);
  const out = await read.readChanges(io, where);
  const statuses = io.calls.filter(([, args]) => isStatus(args)).map(([, args]) => untrackedArg(args));
  assert.equal(statuses[0], "--untracked-files=all", "the first read lists every file");
  assert.equal(statuses.at(-1), "--untracked-files=normal", `the last read falls back: ${statuses.join(" ")}`);
  assert.equal(out.state, "ready");
  assert.ok(out.count <= changes.UNTRACKED_LIMIT, `the folder is one row: ${out.count}`);
});

test("finding 5 control: a few untracked files keep every status read on --untracked-files=all", async () => {
  const io = fakeIo(3);
  const where = { cwd: "/work/repo", on: null };
  await read.readChanges(io, where);
  await read.readChanges(io, where);
  const statuses = io.calls.filter(([, args]) => isStatus(args)).map(([, args]) => untrackedArg(args));
  assert.ok(statuses.length >= 2);
  assert.deepEqual([...new Set(statuses)], ["--untracked-files=all"]);
});

// R24 finding 7: a repo over the limit whose normal answer has no folder row.
const statusOf = (io, from) => io.calls.slice(from).filter(([, args]) => isStatus(args)).map(([, args]) => untrackedArg(args));

test("R24 finding 7: the fallback to normal is remembered per root; consecutive reads do not alternate all and normal", async () => {
  const io = fakeIo(changes.UNTRACKED_LIMIT + 1, { folder: false });
  const where = { cwd: "/work/repo", on: null };
  await read.readChanges(io, where);
  for (let i = 0; i < 4; i++) {
    const from = io.calls.length;
    const out = await read.readChanges(io, where);
    assert.equal(out.state, "ready");
    assert.deepEqual(statusOf(io, from), ["--untracked-files=normal"], `read ${i + 2}: one status call, on normal`);
  }
});

test("R24 finding 7: the memory is per root: another repo starts on --untracked-files=all", async () => {
  const where = { cwd: "/work/repo", on: null };
  const big = fakeIo(changes.UNTRACKED_LIMIT + 1, { folder: false });
  await read.readChanges(big, where);
  await read.readChanges(big, where);
  const small = fakeIo(3, { root: "/work/other" });
  await read.readChanges(small, { cwd: "/work/other", on: null });
  assert.deepEqual(statusOf(small, 0), ["--untracked-files=all"]);
});

// ---- Finding 8: Stage all keeps the not-staged paths and re-checks them ----

function mixedRepo() {
  const repo = makeRepo({ files: { "a.txt": BASE, "b.txt": BASE }, commit: true });
  repo.put("a.txt", "edited\n");
  repo.put("u.txt", "untracked\n");
  return repo;
}
const notStagedRows = (repo) => repo.rows().filter((r) => r.xy[1] !== " ").map((r) => ({ ...r, section: "not-staged", mark: "M", add: 0, del: 0, conflict: false }));
const ctxOf = (repo) => Object.freeze({
  root: repo.dir, on: null, head: repo.head(), op: null, note: null,
  latest: (path) => repo.rows().find((r) => r.path === path)?.xy ?? null, staged: [], notStaged: notStagedRows(repo),
});
const where = (repo) => ({ cwd: repo.dir, on: null });

test("finding 8: the Stage all card keeps the not-staged paths it was made for", async () => {
  const repo = mixedRepo();
  const gate = new gateApi.WriteGate(repo.io);
  assert.equal(gate.pressStageAll(ctxOf(repo)), "card");
  assert.deepEqual([...gate.card.paths].sort(), ["a.txt", "u.txt"]);
});

test("finding 8: a file that appeared after the card: the confirm refuses in words, stages nothing", async () => {
  const repo = mixedRepo();
  const gate = new gateApi.WriteGate(repo.io);
  gate.pressStageAll(ctxOf(repo));
  repo.put("late.txt", "came after the card\n");
  const before = repo.snapshot();
  const out = await gate.confirm(where(repo), null);
  assert.equal(out?.kind, "not-run");
  assert.ok(out.lines.length >= 1 && out.lines.every((l) => typeof l === "string" && l.trim() !== ""));
  assert.deepEqual(repo.writes(), [], "no git write");
  assert.deepEqual(repo.snapshot(), before);
  assert.equal(gate.card, null);
  assert.equal(gate.lock.running, null);
});

test("finding 8: a file that went away after the card: the confirm refuses and stages nothing", async () => {
  const repo = mixedRepo();
  const gate = new gateApi.WriteGate(repo.io);
  gate.pressStageAll(ctxOf(repo));
  repo.rm("u.txt");
  const before = repo.snapshot();
  const out = await gate.confirm(where(repo), null);
  assert.equal(out?.kind, "not-run");
  assert.deepEqual(repo.writes(), []);
  assert.deepEqual(repo.snapshot(), before);
});

test("finding 8: a file staged by someone else after the card changes the set: the confirm refuses", async () => {
  const repo = mixedRepo();
  const gate = new gateApi.WriteGate(repo.io);
  gate.pressStageAll(ctxOf(repo));
  repo.git("add", "--", "a.txt");
  const out = await gate.confirm(where(repo), null);
  assert.equal(out?.kind, "not-run");
  assert.deepEqual(repo.writes(), []);
});

test("finding 8 control: the same set at the confirm stages every not-staged file", async () => {
  const repo = mixedRepo();
  const gate = new gateApi.WriteGate(repo.io);
  gate.pressStageAll(ctxOf(repo));
  const out = await gate.confirm(where(repo), null);
  assert.equal(out?.kind, "done", JSON.stringify(out));
  assert.deepEqual(repo.rows().map((r) => r.xy[1]).filter((y) => y !== " "), []);
});

// ---- Cleanup: the root check is the gate's own ----

test("cleanup: commit-gate.js no longer exports rootProblem", () => {
  const source = readFileSync(new URL("../mods/sh-changes/commit-gate.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /export\s+(async\s+)?function\s+rootProblem/);
  assert.doesNotMatch(source, /export\s*\{[^}]*\brootProblem\b/);
  assert.equal("rootProblem" in gateApi, false);
});
