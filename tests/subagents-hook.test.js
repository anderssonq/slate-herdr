// AC-SUB-22 (delivery 1b, spec H1, rulings R180 and R181): the SubagentStop hook script runs for real.
//   /bin/sh hooks/slate-herdr-subagent-stop.sh, HOME = a temp folder, the SubagentStop JSON on stdin (the real key set of probe P-SUB-6).
// CONTRACT (R181): session_id must match ^[A-Za-z0-9-]{1,64}$ and agent_id ^[A-Za-z0-9_-]{1,64}$, else nothing is written; agent_type is a string
//   cut to 64 characters with control characters removed (empty allowed); the folder $HOME/.local/state/slate-herdr/subagents is made when
//   missing (XDG_STATE_HOME is ignored); one line {"v":1,"agent_id":..,"agent_type":..,"at":<epoch ms>} is appended to <session_id>.jsonl;
//   stdout and stderr stay empty and the exit code is 0 in EVERY case (missing jq, bad JSON, unwritable folder).
// Not decided by R181, so not tested: agent_type missing or not a string; whether the cut comes before or after the control characters go
// (the long value below has none, the short one has only controls); a session_id with an underscore is refused here (R181 regex, spec H1 says
// "[A-Za-z0-9_-]" for both ids: R181 wins).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, chmodSync, existsSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const HOOK = join(ROOT, "hooks", "slate-herdr-subagent-stop.sh");
const MIN_ENV = { PATH: "/usr/bin:/bin" };

const homes = [];
const newHome = () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "subagents-hook-")));
  homes.push(home);
  return home;
};
process.on("exit", () => { for (const h of homes) { try { chmodSync(join(h, ".local"), 0o700); } catch { /* not made */ } rmSync(h, { recursive: true, force: true }); } });

const stateDir = (home) => join(home, ".local", "state", "slate-herdr", "subagents");
const SESSION = "11111111-2222-3333-4444-555555555555";
const AGENT = "a1b2c3d4e5f6a7b8c";

// The real key set of probe P-SUB-6 (the values are invented).
const input = (over = {}) => ({
  session_id: SESSION, agent_id: AGENT, agent_type: "general-purpose", agent_transcript_path: `/fakehome/.claude/projects/-x/${SESSION}/subagents/agent-${AGENT}.jsonl`,
  background_tasks: [], context_window: { used_percentage: 3 }, cwd: "/fakehome/work/app", effort: "medium", hook_event_name: "SubagentStop",
  last_assistant_message: "An invented final message.", model: "claude-test-model", permission_mode: "default", prompt_id: "p-0001", session_crons: [],
  stop_hook_active: false, transcript_path: `/fakehome/.claude/projects/-x/${SESSION}.jsonl`, ...over,
});

function filesIn(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p); else out.push(relative(dir, p));
    }
  };
  walk(dir);
  return out.sort();
}

// Runs the hook; EVERY run must exit 0 and print nothing.
function run(home, stdin, { env = {}, script = HOOK } = {}) {
  assert.ok(existsSync(script), `${script} does not exist`);
  const r = spawnSync("/bin/sh", [script], { input: typeof stdin === "string" ? stdin : JSON.stringify(stdin), env: { HOME: home, ...MIN_ENV, ...env }, encoding: "utf8", timeout: 10000 });
  assert.equal(r.error, undefined, String(r.error));
  assert.equal(r.status, 0, `exit code (stderr: ${r.stderr})`);
  assert.equal(r.stdout, "", "stdout is empty");
  assert.equal(r.stderr, "", "stderr is empty");
  return r;
}
const linesOf = (file) => readFileSync(file, "utf8").split("\n").filter((l) => l !== "");

test("AC-SUB-22 the hook script exists", () => {
  assert.ok(existsSync(HOOK), "hooks/slate-herdr-subagent-stop.sh exists");
});

test("AC-SUB-22 one valid input appends exactly one line {v, agent_id, agent_type, at} to <session_id>.jsonl and makes the folder", () => {
  const home = newHome();
  assert.equal(existsSync(join(home, ".local")), false);
  const before = Date.now();
  run(home, input());
  const after = Date.now();
  assert.deepEqual(filesIn(home), [relative(home, join(stateDir(home), `${SESSION}.jsonl`))]);
  const raw = readFileSync(join(stateDir(home), `${SESSION}.jsonl`), "utf8");
  assert.ok(raw.endsWith("\n") && raw.indexOf("\n") === raw.length - 1, "one line with its newline");
  const rec = JSON.parse(raw);
  assert.deepEqual(Object.keys(rec), ["v", "agent_id", "agent_type", "at"]);
  assert.equal(rec.v, 1);
  assert.equal(rec.agent_id, AGENT);
  assert.equal(rec.agent_type, "general-purpose");
  assert.ok(Number.isInteger(rec.at) && rec.at >= before - 2000 && rec.at <= after + 2000, `at is epoch milliseconds: ${rec.at}`);
});

test("AC-SUB-22 an underscore and a dash are fine in agent_id; an empty agent_type is allowed", () => {
  const home = newHome();
  run(home, input({ agent_id: "a_b-C9", agent_type: "" }));
  const [line] = linesOf(join(stateDir(home), `${SESSION}.jsonl`));
  const rec = JSON.parse(line);
  assert.equal(rec.agent_id, "a_b-C9");
  assert.equal(rec.agent_type, "");
});

test("AC-SUB-22 two inputs of one session append two lines in order; another session gets its own file; an existing file keeps its lines", () => {
  const home = newHome();
  mkdirSync(stateDir(home), { recursive: true });
  const file = join(stateDir(home), `${SESSION}.jsonl`);
  writeFileSync(file, `${JSON.stringify({ v: 1, agent_id: "old", agent_type: "x", at: 1 })}\n`);
  run(home, input({ agent_id: "first" }));
  run(home, input({ agent_id: "second", agent_type: "Explore" }));
  run(home, input({ session_id: "other-session", agent_id: "third" }));
  assert.deepEqual(linesOf(file).map((l) => JSON.parse(l).agent_id), ["old", "first", "second"]);
  assert.deepEqual(linesOf(join(stateDir(home), "other-session.jsonl")).map((l) => JSON.parse(l).agent_id), ["third"]);
  assert.deepEqual(filesIn(home).length, 2);
});

test("AC-SUB-22 bad JSON writes nothing (empty input, text, a half object, an array, null, a number)", () => {
  for (const bad of ["", "not json", '{"session_id": "x", ', "[]", "null", "42", '"text"', "{}"]) {
    const home = newHome();
    run(home, bad);
    assert.deepEqual(filesIn(home), [], `input ${JSON.stringify(bad)} wrote a file`);
  }
});

test("AC-SUB-22 a bad session_id writes nothing (path escape, empty, 65 characters, a space, a slash, a dot, an underscore, a number, missing)", () => {
  const bads = ["../x", "..", "a/b", "", "x".repeat(65), "a b", "a.b", "a_b", 7, null, "\n", "ab\n"];
  for (const session_id of bads) {
    const home = newHome();
    run(home, input({ session_id }));
    assert.deepEqual(filesIn(home), [], `session_id ${JSON.stringify(session_id)} wrote a file`);
  }
  const home = newHome();
  const { session_id: _gone, ...without } = input();
  run(home, without);
  assert.deepEqual(filesIn(home), [], "a missing session_id wrote a file");
  const ok = newHome();
  run(ok, input({ session_id: "x".repeat(64) }));
  assert.equal(filesIn(ok).length, 1, "64 characters are allowed");
});

test("AC-SUB-22 a bad agent_id writes nothing (empty, 65 characters, a space, a slash, dots, a newline, a number, missing)", () => {
  const bads = ["", "x".repeat(65), "a b", "a/b", "..", "a.b", "a\nb", 7, null];
  for (const agent_id of bads) {
    const home = newHome();
    run(home, input({ agent_id }));
    assert.deepEqual(filesIn(home), [], `agent_id ${JSON.stringify(agent_id)} wrote a file`);
  }
  const home = newHome();
  const { agent_id: _gone, ...without } = input();
  run(home, without);
  assert.deepEqual(filesIn(home), [], "a missing agent_id wrote a file");
});

test("AC-SUB-22 agent_type: control characters (newline, bell, escape, DEL) are removed so the record stays one line; a long value is cut at 64", () => {
  const home = newHome();
  const ctl = (...codes) => String.fromCodePoint(...codes);
  run(home, input({ agent_id: "ctl", agent_type: `build${ctl(10)}tests${ctl(7)}more${ctl(27)}x${ctl(127)}${ctl(13)}end` }));
  run(home, input({ agent_id: "long", agent_type: "y".repeat(100) }));
  run(home, input({ agent_id: "quote", agent_type: 'a"b\\c' }));
  const lines = linesOf(join(stateDir(home), `${SESSION}.jsonl`));
  assert.equal(lines.length, 3, "one line per input");
  const [a, b, c] = lines.map((l) => JSON.parse(l));
  assert.equal(a.agent_type, "buildtestsmorexend");
  assert.equal(b.agent_type, "y".repeat(64));
  assert.equal(c.agent_type, 'a"b\\c', "quotes and backslashes are kept and the line stays valid JSON");
});

test("AC-SUB-22 XDG_STATE_HOME is ignored: the record goes under $HOME/.local/state (R181 1)", () => {
  const home = newHome();
  const other = newHome();
  run(home, input(), { env: { XDG_STATE_HOME: other } });
  assert.equal(filesIn(home).length, 1);
  assert.deepEqual(filesIn(other), []);
});

test("AC-SUB-22 a very large input (1 MiB message) still gives one small line", () => {
  const home = newHome();
  run(home, input({ last_assistant_message: "lorem ipsum ".repeat(90000) }));
  const [raw] = [readFileSync(join(stateDir(home), `${SESSION}.jsonl`), "utf8")];
  assert.ok(raw.length < 400, `the line is ${raw.length} bytes`);
  assert.equal(raw.split("\n").length, 2);
});

test("AC-SUB-22 an unwritable folder: exit 0, no output, no file (the parent is chmod 000, then restored)", () => {
  const home = newHome();
  mkdirSync(join(home, ".local"), { recursive: true });
  chmodSync(join(home, ".local"), 0o000);
  try {
    run(home, input());
  } finally { chmodSync(join(home, ".local"), 0o700); }
  assert.deepEqual(filesIn(home), []);
});

test("AC-SUB-22 a read-only state folder that exists: exit 0, no output, nothing appended", () => {
  const home = newHome();
  mkdirSync(stateDir(home), { recursive: true });
  chmodSync(stateDir(home), 0o555);
  try {
    run(home, input());
  } finally { chmodSync(stateDir(home), 0o700); }
  assert.deepEqual(filesIn(home), []);
});

test("AC-SUB-22 jq missing: exit 0, no output, nothing written (a temp copy of the script points at a jq that does not exist)", () => {
  const text = readFileSync(HOOK, "utf8");
  assert.ok(text.includes("/usr/bin/jq"), "the hook calls /usr/bin/jq by its absolute path (R181)");
  const dir = newHome();
  const copy = join(dir, "hook-without-jq.sh");
  writeFileSync(copy, text.split("/usr/bin/jq").join("/fakehome/no-such-dir/jq"));
  const home = newHome();
  run(home, input(), { script: copy });
  assert.deepEqual(filesIn(home), []);
});

test("AC-SUB-22 a run takes under 150 ms on average over 20 runs (the spec says 50 ms; the bound is generous against a loaded machine)", (t) => {
  const home = newHome();
  run(home, input({ agent_id: "warm" }));
  const stamps = [];
  for (let i = 0; i < 20; i++) {
    const start = performance.now();
    run(home, input({ agent_id: `t${i}` }));
    stamps.push(performance.now() - start);
  }
  const mean = stamps.reduce((a, b) => a + b, 0) / stamps.length;
  t.diagnostic(`mean ${mean.toFixed(1)} ms, max ${Math.max(...stamps).toFixed(1)} ms over 20 runs`);
  assert.ok(mean < 150, `mean ${mean.toFixed(1)} ms`);
});

test("AC-SUB-22 R185 stdin with two JSON objects takes only the first: one line in aaa.jsonl, no bbb.jsonl, and it is the record of x1", () => {
  const home = newHome();
  const two = `${JSON.stringify(input({ session_id: "aaa", agent_id: "x1", agent_type: "first" }))}${JSON.stringify(input({ session_id: "bbb", agent_id: "x2", agent_type: "second" }))}`;
  run(home, two);
  assert.deepEqual(filesIn(home), [relative(home, join(stateDir(home), "aaa.jsonl"))]);
  const lines = linesOf(join(stateDir(home), "aaa.jsonl"));
  assert.equal(lines.length, 1);
  const rec = JSON.parse(lines[0]);
  assert.equal(rec.agent_id, "x1");
  assert.equal(rec.agent_type, "first");
  assert.equal(existsSync(join(stateDir(home), "bbb.jsonl")), false);
  // The same with a newline between the objects.
  const home2 = newHome();
  run(home2, `${JSON.stringify(input({ session_id: "aaa", agent_id: "x1" }))}\n${JSON.stringify(input({ session_id: "bbb", agent_id: "x2" }))}\n`);
  assert.deepEqual(filesIn(home2), [relative(home2, join(stateDir(home2), "aaa.jsonl"))]);
  assert.equal(linesOf(join(stateDir(home2), "aaa.jsonl")).length, 1);
});

test("AC-SUB-22 R185 agent_type loses C1 controls (U+0085), bidi (U+202E), line and paragraph separators (U+2028, U+2029) and zero-width marks (U+200B), then is cut to 64", () => {
  const bad = String.fromCodePoint(0x85, 0x202e, 0x2028, 0x2029, 0x200b);
  const home = newHome();
  run(home, input({ agent_id: "mix", agent_type: `ab${bad}cd${bad}` }));
  run(home, input({ agent_id: "each", agent_type: ["x", String.fromCodePoint(0x85), "y", String.fromCodePoint(0x202e), "z", String.fromCodePoint(0x2028), "w", String.fromCodePoint(0x2029), "v", String.fromCodePoint(0x200b), "u"].join("") }));
  run(home, input({ agent_id: "long", agent_type: `${bad}${"q".repeat(100)}` }));
  const [mix, each, long] = linesOf(join(stateDir(home), `${SESSION}.jsonl`)).map((l) => JSON.parse(l));
  assert.equal(mix.agent_type, "abcd");
  assert.equal(each.agent_type, "xyzwvu");
  assert.equal(long.agent_type, "q".repeat(64), "removed first, then cut");
  const banned = new RegExp(`[${String.fromCodePoint(0x80)}-${String.fromCodePoint(0x9f)}${String.fromCodePoint(0x200b)}-${String.fromCodePoint(0x200f)}${String.fromCodePoint(0x2028)}-${String.fromCodePoint(0x202e)}]`);
  for (const rec of [mix, each, long]) assert.doesNotMatch(rec.agent_type, banned);
});
