// AC-GIT-4, AC-GIT-5, AC-GIT-7 [critical]: the commands the Git module runs.
//   AC-GIT-4: Pull is `pull --ff-only --no-rebase --no-autostash`.
//   AC-GIT-5: Push has no argument that forces: no --force, --force-with-lease, -f, and no `+` refspec (ruling R7: this is the
//             test of the `+` case; it is not a lint rule). Checked on the argv the gate really builds and runs, and on what git does.
//   AC-GIT-7: a network command (Fetch, Pull, Push) never prompts for a password: the prompt is turned off in its env.
// Contract fixed here for the code author (mods/sh-git/git-gate.js): `new GitGate(io, lock)` as in critical-git-root.test.js.
// The argv is read from the exec calls of a real scratch repo with a real bare remote (tests/support/repo-kit.js).
import { test as nodeTest, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeRepo, cleanTemps } from "./support/repo-kit.js";

after(cleanTemps);

let gateApi, readSnapshot, WriteLock, actions;
const loaded = Promise.all([import("../mods/sh-git/git-gate.js"), import("../lib/git-run.js"), import("../lib/git-lock.js"), import("../lib/git-actions.js")]).then(
  ([gate, run, lock, acts]) => { gateApi = gate; ({ readSnapshot } = run); ({ WriteLock } = lock); actions = acts; return null; }, (error) => error);
const test = (name, fn) => nodeTest(name, async (t) => { const error = await loaded; if (error) throw error; return fn(t); });

const BASE = "one\ntwo\nthree\n";
const base = (cmd) => String(cmd).split("/").pop();
function subOf(args) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "-C" || args[i] === "-c") { i++; continue; }
    if (args[i].startsWith("-")) continue;
    return args[i];
  }
  return null;
}
const gitArgs = (cmd, args) => (base(cmd) === "git" ? args : base(cmd) === "env" && args.includes("git") ? args.slice(args.indexOf("git") + 1) : null);
// Every call that is not a read, as { cmd, args (the env words too), git (the git argv), opts }.
const WRITE_SUBS = new Set(["fetch", "pull", "push", "switch", "checkout", "merge", "rebase", "reset", "commit", "add", "restore", "rm", "clean",
  "tag", "cherry-pick", "revert", "apply", "am", "update-index", "gc", "prune"]);
const isWrite = (args) => {
  const sub = subOf(args);
  return WRITE_SUBS.has(sub) || (sub === "stash" && args[args.indexOf("stash") + 1] !== "list") || (sub === "branch" && args.includes("--track"));
};
const callsOf = (repo, sub) => repo.calls
  .map(([cmd, args, opts]) => ({ cmd, args, opts, git: gitArgs(cmd, args) }))
  .filter((c) => c.git && isWrite(c.git) && subOf(c.git) === sub);
const tailOf = (call) => call.git.slice(call.git.indexOf(subOf(call.git)));

const g = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function fixture() {
  const repo = makeRepo({ files: { "a.txt": BASE, "b.txt": BASE }, commit: true });
  const bare = join(repo.base, "remote.git");
  repo.git("init", "-q", "--bare", "-b", "main", bare);
  repo.git("remote", "add", "origin", bare);
  repo.git("push", "-q", "-u", "origin", "main");
  return { ...repo, bare };
}
// Another clone pushes a commit to origin (touching `file`); the repo does not know yet unless `fetch` is true.
function remoteCommit(repo, file, text, { fetch = false } = {}) {
  const other = join(repo.base, `other-${readdirSync(repo.base).length}`);
  repo.git("clone", "-q", repo.bare, other);
  writeFileSync(join(other, file), text);
  g(other, "add", "-A");
  g(other, "commit", "-q", "-m", `remote ${file}`);
  g(other, "push", "-q", "origin", "main");
  if (fetch) repo.git("fetch", "-q");
}
const localCommit = (repo, file, text) => { repo.put(file, text); repo.git("add", "-A"); repo.git("commit", "-q", "-m", `local ${file}`); };
const here = (repo) => ({ cwd: repo.dir, on: null });
const snapOf = (repo) => readSnapshot(repo.io, here(repo));
async function run(repo, kind, input = "") {
  const gate = new gateApi.GitGate(repo.io, new WriteLock());
  const pressed = gate.press(kind, await snapOf(repo));
  if (pressed === "run") return { pressed, out: await gate.run(), gate };
  if (pressed === "card") return { pressed, out: await gate.confirm(here(repo), input), gate };
  return { pressed, out: null, gate };
}
const remoteMain = (repo) => g(repo.bare, "rev-parse", "main").trim();

// What forces, in any spelling.
const FORCE_FLAG = /^(--force(-with-lease|-if-includes)?(=.*)?|-[a-zA-Z]*f[a-zA-Z]*|--mirror|--delete|-d|--prune|--no-verify)$/;
function assertNoForce(call, what) {
  for (const a of call.git) assert.doesNotMatch(a, FORCE_FLAG, `${what}: ${call.git.join(" ")}`);
  for (const a of call.git) assert.equal(a.startsWith("+"), false, `${what}: a + refspec forces: ${a}`);
  for (const a of call.git.slice(call.git.indexOf("push") + 1)) {
    for (const part of a.split(":")) assert.equal(part.startsWith("+"), false, `${what}: ${a}`);
  }
}

// ---- AC-GIT-4: Pull ----

test("AC-GIT-4 Pull: the built argv is `pull --ff-only --no-rebase --no-autostash` after -C <root>, and nothing else", async () => {
  const repo = fixture();
  remoteCommit(repo, "c.txt", "remote\n", { fetch: true });
  const { out } = await run(repo, "pull");
  assert.equal(out?.kind, "done", JSON.stringify(out));
  const pulls = callsOf(repo, "pull");
  assert.equal(pulls.length, 1);
  assert.deepEqual(tailOf(pulls[0]), ["pull", "--ff-only", "--no-rebase", "--no-autostash"]);
  assert.equal(pulls[0].git[pulls[0].git.indexOf("-C") + 1], repo.dir);
  assert.deepEqual(pulls[0].git.slice(0, 2), ["-C", repo.dir], "-C <root> comes first");
  assert.equal(repo.read("c.txt"), "remote\n", "the fast-forward happened");
});

test("AC-GIT-4 Pull: lib pullCommand is the same argv (the card, the builder and the run agree)", () => {
  const c = actions.pullCommand("/fake/root");
  assert.deepEqual(c.args.slice(c.args.indexOf("pull")), ["pull", "--ff-only", "--no-rebase", "--no-autostash"]);
  assert.deepEqual(actions.commandOf({ action: "pull", root: "/fake/root" }, ""), c);
});

test("AC-GIT-4 Pull on diverged history fails and changes nothing: no merge commit, no rebase, even with pull.rebase=true in the config", async () => {
  const repo = fixture();
  repo.git("config", "pull.rebase", "true");
  repo.git("config", "pull.ff", "false");
  localCommit(repo, "l.txt", "local\n");
  remoteCommit(repo, "r.txt", "remote\n", { fetch: true });
  const head = repo.head();
  const { out } = await run(repo, "pull");
  assert.equal(out?.kind, "failed", JSON.stringify(out));
  assert.equal(repo.head(), head, "HEAD did not move");
  assert.equal(repo.git("rev-list", "--merges", "--count", "HEAD").trim(), "0", "no merge commit");
  assert.equal(repo.exists(".git/rebase-merge") || repo.exists(".git/rebase-apply"), false, "no rebase started");
  assert.equal(repo.exists("r.txt"), false);
});

test("AC-GIT-4 Pull never stashes by itself: with autostash in the config, a dirty file that the pull would overwrite stops it, and no stash appears", async () => {
  const repo = fixture();
  repo.git("config", "pull.rebase", "false");
  repo.git("config", "merge.autoStash", "true");
  repo.git("config", "rebase.autoStash", "true");
  remoteCommit(repo, "a.txt", "remote change\n", { fetch: true });
  repo.put("a.txt", "my local edit\n");
  const head = repo.head();
  const { out } = await run(repo, "pull");
  assert.equal(out?.kind, "failed", JSON.stringify(out));
  assert.equal(repo.head(), head);
  assert.equal(repo.read("a.txt"), "my local edit\n", "the local edit is still in the file");
  assert.equal(repo.git("stash", "list"), "", "no stash was made");
});

// ---- AC-GIT-5: Push ----

test("AC-GIT-5 Push: the built argv has no force flag and no + refspec; it names the refs in full: refs/heads/<b>:<upstream ref>", async () => {
  const repo = fixture();
  localCommit(repo, "l.txt", "local\n");
  const { out } = await run(repo, "push");
  assert.equal(out?.kind, "done", JSON.stringify(out));
  const pushes = callsOf(repo, "push");
  assert.equal(pushes.length, 1);
  assertNoForce(pushes[0], "push");
  assert.deepEqual(tailOf(pushes[0]), ["push", "origin", "refs/heads/main:refs/heads/main"]);
  assert.equal(remoteMain(repo), repo.head(), "the push reached the remote");
});

test("AC-GIT-5 Push of a new branch (publish): --set-upstream, a full refspec, no force, no +", async () => {
  const repo = fixture();
  repo.git("switch", "-q", "-c", "feature/new");
  localCommit(repo, "l.txt", "local\n");
  const { out } = await run(repo, "push");
  assert.equal(out?.kind, "done", JSON.stringify(out));
  const pushes = callsOf(repo, "push");
  assert.equal(pushes.length, 1);
  assertNoForce(pushes[0], "publish");
  assert.deepEqual(tailOf(pushes[0]), ["push", "--set-upstream", "origin", "refs/heads/feature/new:refs/heads/feature/new"]);
  assert.equal(g(repo.bare, "rev-parse", "feature/new").trim(), repo.head());
});

test("AC-GIT-5 Push to an upstream with another name keeps the refspec plain; a branch named with a leading '+' or inner '-f' stays in refs/heads/", async () => {
  const repo = fixture();
  repo.git("switch", "-q", "-c", "work");
  repo.git("push", "-q", "-u", "origin", "work:other-name");
  localCommit(repo, "l.txt", "local\n");
  const { out } = await run(repo, "push");
  assert.equal(out?.kind, "done", JSON.stringify(out));
  const first = callsOf(repo, "push").at(-1);
  assertNoForce(first, "renamed upstream");
  assert.deepEqual(tailOf(first), ["push", "origin", "refs/heads/work:refs/heads/other-name"]);
  for (const name of ["+plus", "x-f", "feat/-f-fix"]) {
    const r = fixture();
    r.git("switch", "-q", "-c", name);
    localCommit(r, "l.txt", "local\n");
    const res = await run(r, "push");
    assert.equal(res.out?.kind, "done", `${name}: ${JSON.stringify(res.out)}`);
    const call = callsOf(r, "push").at(-1);
    assertNoForce(call, name);
    assert.deepEqual(tailOf(call), ["push", "--set-upstream", "origin", `refs/heads/${name}:refs/heads/${name}`]);
  }
});

test("AC-GIT-5 lib pushCommand never forces for any branch, remote or ref it is given", () => {
  const cases = [
    { branch: "main", remote: "origin", remoteRef: "refs/heads/main", publish: false },
    { branch: "main", remote: "origin", remoteRef: null, publish: true },
    { branch: "+x", remote: "origin", remoteRef: "refs/heads/+x", publish: false },
    { branch: "f", remote: "up", remoteRef: "refs/heads/f", publish: true },
  ];
  for (const card of cases) {
    const c = actions.pushCommand("/fake/root", card);
    assertNoForce({ git: gitArgs(c.cmd, c.args) }, JSON.stringify(card));
  }
});

// The remote's own config must not turn the push into a force either: remote.origin.push with a + refspec is used by a bare
// `git push`, remote.origin.mirror=true makes git refuse an explicit refspec. Either way the remote keeps its commit.
const PUSH_CONFIGS = {
  "no config": [],
  "remote.origin.push is a + refspec": [["remote.origin.push", "+refs/heads/*:refs/heads/*"]],
  "remote.origin.mirror is true": [["remote.origin.mirror", "true"]],
  "both": [["remote.origin.push", "+refs/heads/*:refs/heads/*"], ["remote.origin.mirror", "true"]],
};
for (const [name, config] of Object.entries(PUSH_CONFIGS)) {
  test(`AC-GIT-5 Push when the remote moved ahead (${name}): the remote keeps its commit; nothing forces it`, async () => {
    const repo = fixture();
    for (const [key, value] of config) repo.git("config", key, value);
    localCommit(repo, "l.txt", "local\n");
    remoteCommit(repo, "r.txt", "remote\n");
    const theirs = remoteMain(repo);
    const { out } = await run(repo, "push");
    assert.equal(out?.kind, "failed", JSON.stringify(out));
    assert.equal(remoteMain(repo), theirs, "the remote main is still the other clone's commit");
    assert.notEqual(remoteMain(repo), repo.head());
    assertNoForce(callsOf(repo, "push")[0], "rejected push");
  });
}

test("AC-GIT-5 a remote whose name starts with '-' is never put on the command line: Push and Fetch are refused", async () => {
  const repo = makeRepo({ files: { "a.txt": BASE }, commit: true });
  repo.git("config", "remote.--force.url", join(repo.base, "nowhere.git"));
  const gate = new gateApi.GitGate(repo.io, new WriteLock());
  const snap = await snapOf(repo);
  assert.equal(gate.press("push", snap), null);
  assert.equal(gate.press("fetch", snap), null);
  assert.deepEqual(callsOf(repo, "push"), []);
  assert.deepEqual(callsOf(repo, "fetch"), []);
});

test("AC-GIT-5 the module source has no force flag, no delete flag and no hook skip in any command it builds", () => {
  const dir = new URL("../mods/sh-git/", import.meta.url).pathname;
  const files = readdirSync(dir).filter((n) => n.endsWith(".js"));
  assert.ok(files.includes("git-gate.js"), `the module files exist: ${files.join(", ")}`);
  for (const f of files) {
    const src = readFileSync(join(dir, f), "utf8").replace(/\/\/[^\n]*/g, "").replace(/\/\*[^]*?\*\//g, "");
    assert.doesNotMatch(src, /["'`]--force|["'`]-f["'`]|force-with-lease|["'`]--delete|["'`]--no-verify|["'`]--mirror|\+refs\/|\+refs\$\{/, f);
  }
});

// ---- AC-GIT-7: a network command never prompts ----

// R23: git's own prompt is off (GIT_TERMINAL_PROMPT=0) and an SSH passphrase or host-key prompt is off too (BatchMode),
// in the env words before `git` or in opts.env.
const envHas = (call, name, value) => (base(call.cmd) === "env" && call.args.slice(0, call.args.indexOf("git")).includes(`${name}=${value}`))
  || call.opts?.env?.[name] === value;
const promptOff = (call) => envHas(call, "GIT_TERMINAL_PROMPT", "0") && envHas(call, "GIT_SSH_COMMAND", "ssh -o BatchMode=yes");

test("AC-GIT-7 Fetch, Pull and Push each run with GIT_TERMINAL_PROMPT=0 in their env, and a timeout so a hang cannot hold the lock for ever", async () => {
  const repo = fixture();
  localCommit(repo, "l.txt", "local\n");
  remoteCommit(repo, "r.txt", "remote\n", { fetch: false });
  for (const kind of ["fetch"]) assert.equal((await run(repo, kind)).out?.kind, "done");
  // after the fetch the branch has diverged: the pull and the push fail, but they still ran with the prompt off.
  const pull = await run(repo, "pull");
  const push = await run(repo, "push");
  assert.ok(pull.out && push.out);
  for (const sub of ["fetch", "pull", "push"]) {
    const calls = callsOf(repo, sub);
    assert.equal(calls.length, 1, sub);
    assert.ok(promptOff(calls[0]), `${sub}: ${calls[0].cmd} ${calls[0].args.join(" ")}`);
    const timeout = calls[0].opts?.timeout;
    assert.ok(Number.isFinite(timeout) && timeout > 0 && timeout <= 120000, `${sub}: timeout ${timeout}`);
  }
});

test("AC-GIT-7 the publish push and a Fetch with several remotes also turn the prompt off", async () => {
  const repo = fixture();
  repo.git("remote", "add", "second", join(repo.base, "remote.git"));
  repo.git("switch", "-q", "-c", "fresh");
  localCommit(repo, "l.txt", "local\n");
  assert.equal((await run(repo, "push")).out?.kind, "done");
  assert.equal((await run(repo, "fetch")).out?.kind, "done");
  for (const sub of ["push", "fetch"]) for (const call of callsOf(repo, sub)) assert.ok(promptOff(call), `${sub}: ${call.args.join(" ")}`);
});

test("AC-GIT-7 lib builders (the locked copy, no SSH word): every network builder turns the git prompt off; Branch, Stash and Pop (no network) do not need it", () => {
  for (const c of [actions.fetchCommand("/fake/r"), actions.pullCommand("/fake/r"),
    actions.pushCommand("/fake/r", { branch: "b", remote: "origin", remoteRef: "refs/heads/b", publish: false }),
    actions.pushCommand("/fake/r", { branch: "b", remote: "origin", remoteRef: null, publish: true })]) {
    assert.ok(envHas({ cmd: c.cmd, args: c.args, opts: c }, "GIT_TERMINAL_PROMPT", "0"), `${c.cmd} ${c.args.join(" ")}`);
    assert.ok(Number.isFinite(c.timeout) && c.timeout <= 120000);
  }
});

test("AC-GIT-7 the prompt is turned off by the gate's own argv, not by the test process env: the env word is in the call", async () => {
  const repo = fixture();
  const before = process.env.GIT_TERMINAL_PROMPT;
  delete process.env.GIT_TERMINAL_PROMPT;
  try {
    assert.equal((await run(repo, "fetch")).out?.kind, "done");
    const call = callsOf(repo, "fetch")[0];
    assert.ok(promptOff(call), `${call.cmd} ${call.args.join(" ")}`);
  } finally {
    if (before !== undefined) process.env.GIT_TERMINAL_PROMPT = before;
  }
});
