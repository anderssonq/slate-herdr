// mods/sh-side/peers.sh (slate-peers): the other agents of this space, from a stand-in `hc` that answers as the real one does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../mods/sh-side/peers.sh", import.meta.url));

// `terminals`: what `hc ls` lists for the space s1. `leader`: the address with the label. `own`: the answer of `hc get`.
function peers(t, { terminals = [], leader = null, own = { address: "t1", labels: { "herdr.space": "s1" } }, env = {}, args = [], broken = false, answer = null } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "slate-peers-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, "my repo");
  mkdirSync(join(repo, "src"), { recursive: true });
  spawnSync("git", ["init", "-q", repo]);
  const list = terminals.map((one) => ({ state: "live", cwd: join(repo, "src"), ...one }));
  writeFileSync(join(dir, "own.json"), JSON.stringify(own));
  // `hc ls` has the folder where a terminal opened; `hc get` also has the one where the program runs now (`now`).
  for (const { now, ...one } of list) writeFileSync(join(dir, `get-${one.address.replace("/", "-")}.json`), JSON.stringify({ ...one, foreground: now === undefined ? null : { cwd: now } }));
  writeFileSync(join(dir, "all.json"), answer ?? JSON.stringify({ terminals: list }));
  writeFileSync(join(dir, "lead.json"), JSON.stringify({ terminals: [{ address: "t1", state: "live" }, ...list].filter((one) => one.address === leader) }));
  writeFileSync(join(dir, "hc"), `#!/bin/sh
echo "$*" >> "${dir}/calls"
${broken ? "exit 1" : ""}
case "$*" in
  "get t1 --json") cat "${dir}/own.json" ;;
  "get t"?" --json") cat "${dir}/get-$2.json" ;;
  "ls --json --label herdr.space=s1") cat "${dir}/all.json" ;;
  "ls --json --label herdr.space=s1 --label slate.leader=1") cat "${dir}/lead.json" ;;
  *) exit 2 ;;
esac
`);
  chmodSync(join(dir, "hc"), 0o755);
  const r = spawnSync("sh", [SCRIPT, ...args], { encoding: "utf8", env: { PATH: `${dir}:${process.env.PATH}`, HC_TERMINAL_ID: "t1", ...env } });
  let calls = [];
  try { calls = readFileSync(join(dir, "calls"), "utf8").trim().split("\n"); } catch { /* hc did not run */ }
  return { code: r.status, err: r.stderr, lines: r.stdout.trimEnd().split("\n").map((line) => line.split("\t")), calls, repo, dir };
}

test("it lists the other agents with their state, the leader and the root of their repo", (t) => {
  const { code, lines, repo } = peers(t, { leader: "t2", terminals: [
    { address: "t1", agent: "claude-code", status: "working" }, { address: "t2", agent: "claude-code", status: "idle" },
    { address: "t3", agent: "claude-code", status: "done" }, { address: "t4", agent: "claude-code", status: "working" },
    { address: "t5", agent: "claude-code", status: "blocked" },
  ] });
  assert.equal(code, 0);
  assert.deepEqual(lines, [
    ["space", "s1", "you", "t1", "leader", "no"], ["t2", "claude-code", "free", "leader", repo], ["t3", "claude-code", "free", "-", repo],
    ["t4", "claude-code", "busy", "-", repo], ["t5", "claude-code", "waiting", "-", repo],
  ]);
});

test("an agent that says no state, or a new word, is unknown and never free", (t) => {
  const { lines } = peers(t, { terminals: [{ address: "t2", agent: "codex", status: null }, { address: "t3", agent: "codex" }, { address: "t4", agent: "claude-code", status: "error" },
    { address: "t5", agent: "claude" }] });
  assert.deepEqual(lines.slice(1).map(([address, , state]) => [address, state]), [["t2", "unknown"], ["t3", "unknown"], ["t4", "unknown"], ["t5", "unknown"]]);
});

test("shells, finished terminals and other machines are left out", (t) => {
  const { lines } = peers(t, { leader: "t1", terminals: [
    { address: "t2", agent: "zsh" }, { address: "t3", agent: "claude-code", status: "idle", state: "finished" }, { address: "vps/t4", agent: "claude-code", status: "idle" },
  ] });
  assert.deepEqual(lines, [["space", "s1", "you", "t1", "leader", "yes"], ["no other agent in this space"]]);
});

test("a folder that is no repo shows as it is", (t) => {
  const { lines } = peers(t, { terminals: [{ address: "t2", agent: "claude-code", status: "idle", cwd: "/" }] });
  assert.equal(lines[1][4], "/");
});

test("the folder is the one where the agent runs now, not the one where its terminal opened", (t) => {
  const { lines, dir } = peers(t, { terminals: [{ address: "t2", agent: "claude-code", status: "idle", now: "/" }, { address: "t3", agent: "claude-code", status: "idle", now: "" }] });
  assert.equal(lines[1][4], "/");
  assert.equal(lines[2][4], join(dir, "my repo"), "an empty one counts as not known");
});

test("an agent with no folder shows -, never the repo of the caller, and an odd name stays on one line", (t) => {
  const { lines } = peers(t, { terminals: [{ address: "t2", agent: "claude-code", status: "idle", cwd: "" }, { address: "t3", agent: "claude-code", status: "idle", cwd: "/a\tb\nc" }] });
  assert.deepEqual(lines.slice(1).map((line) => line.slice(4)), [["-"], ["/a?b?c"]]);
});

test("an answer that is no list is an error, never an empty space", (t) => {
  for (const answer of ["", "not json", "{}", '{"terminals":[{"address":"t2","agent":"claude-code","state":"live","status":"idle"},{"address":7,"state":"live"}]}']) {
    const { code, lines, err } = peers(t, { answer });
    assert.equal(code, 4, answer);
    assert.match(err, answer ? /cannot read the answer/ : /does not answer/);
    assert.deepEqual(lines, [[""]]);
  }
});

test("it only reads: every call to hc is get or ls", (t) => {
  const { calls } = peers(t, { terminals: [{ address: "t2", agent: "claude-code", status: "idle" }] });
  assert.equal(calls.length, 4);
  for (const call of calls) assert.match(call, /^(get|ls) /);
});

test("it says why it cannot answer, and lists nothing", (t) => {
  for (const [options, code, words] of [
    [{ env: { HC_TERMINAL_ID: "" } }, 4, /not a terminal of Herdr/], [{ own: { address: "t1", labels: {} } }, 4, /in no space/],
    [{ broken: true }, 4, /does not answer/], [{ args: ["t2"] }, 2, /usage/],
  ]) {
    const r = peers(t, options);
    assert.equal(r.code, code);
    assert.match(r.err, words);
    assert.deepEqual(r.lines, [[""]]);
  }
});
