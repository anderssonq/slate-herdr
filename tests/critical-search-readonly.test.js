// AC-C-SRCH-17 [critical: access] and AC-C-SRCH-18 [critical: data] (R22):
//   17  In a remote space (the place has a machine) the Files and Commits scopes say "Works on this Mac only" and run no engine and no readTextFile
//       on the local path of the same name; no call ever passes `on:`. The Vault scope still works (the vault is a local folder from
//       shared("herdsidian.vault")).
//   18  mods/sh-search never writes, moves or deletes a file and never runs a git write: no writeTextFile, no /usr/bin/trash, no mv, no git subcommand
//       other than grep, log, show and rev-parse; the only programs are rg, git and /usr/bin/wc.
// Both are proved at run time (a fake host that behaves like Herdr, tests/support/search-kit.js, over every Search action, both engines) and by a
// source scan. The ids of the card are the contract of tests/support/search-kit.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { searchKit, mountSearch, rgJson, gitGrepOut, commitsOut, hashOf, agentOf, place, searchSources, hit, commitHit } from "./support/search-kit.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const ROOT = "/work/proj", VAULT = "/vaults/main";
const HASH = hashOf(0xa41c9e2);
const ALL = { v: 1, case: false, word: false, regex: false, scopes: ["files", "vault", "commits"] };
const gitRoot = (args) => args[args.indexOf("-C") + 1];
// Hit row ids come from hitKey (the contract of the kit), never written by hand.
let keys = null;
async function ids_() {
  if (keys) return keys;
  const { hitKey } = await load("mods/sh-search/search-model.js");
  keys = { files: `hit-${hitKey(hit("files", "src/a.js", 3))}`, vault: `hit-${hitKey(hit("vault", "Projects/Plan.md", 2))}`, commits: `hit-${hitKey(commitHit(0xa41c9e2))}` };
  return keys;
}
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const until = async (cond, ms = 3000) => { const end = Date.now() + ms; while (!cond()) { if (Date.now() > end) return false; await wait(20); } return true; };

// The programs answer like the real ones for a small world: a Files hit, a Vault hit and a commit.
function world(k, { engine }) {
  k.state.shared["herdsidian.vault"] = VAULT;
  k.state.shared["slate-herdr.search"] = ALL;
  k.files[`${ROOT}/src/a.js`] = "one\ntwo\nlet foo = 1\nfour\nfive\n";
  k.files[`${VAULT}/Projects/Plan.md`] = "# Plan\nfoo here\n";
  if (engine === "rg") {
    k.host.install("rg", (args, opts) => {
      if (args[0] === "--version") return { stdout: "ripgrep 15.2.0\n" };
      return opts.cwd === VAULT ? { stdout: rgJson([{ path: "Projects/Plan.md", line: 2, text: "foo here", match: "foo" }]) } : { stdout: rgJson([{ path: "src/a.js", line: 3, text: "let foo = 1", match: "foo" }]) };
    });
  } else {
    k.host.remove("rg");
  }
  k.host.install("git", (args) => {
    if (args.includes("rev-parse")) return { stdout: "true\n" };
    if (args.includes("grep")) return gitRoot(args) === VAULT ? { stdout: gitGrepOut([{ path: "Projects/Plan.md", line: 2, text: "foo here", match: "foo" }]) } : { stdout: gitGrepOut([{ path: "src/a.js", line: 3, text: "let foo = 1", match: "foo" }]) };
    if (args.includes("log")) return { stdout: commitsOut([{ hash: HASH, subject: "Fix foo" }]) };
    if (args.includes("show")) return { stdout: "Fix foo\n\nBody line one\nBody line two\n" };
    return { code: 1 };
  });
}

// ---- AC-C-SRCH-17: a remote space ----

async function remoteCard() {
  const k = await searchKit();
  place(k, { on: "devbox" });
  world(k, { engine: "rg" });
  const m = await mountSearch(k);
  const ids = await ids_();
  m.type("foo");
  assert.ok(await m.settle((x) => x.node(ids.vault)), `the Vault hit shows in a remote space; drawn: ${JSON.stringify(m.words())}`);
  return m;
}

test("AC-C-SRCH-17 a remote space: the Files and Commits scopes run no engine and no read of the local path; the Vault scope still runs, in the vault folder", async () => {
  const m = await remoteCard();
  const { k } = m;
  await wait(300);
  m.draw();
  const searches = k.host.calls.filter((c) => !(c.program === "rg" && c.args[0] === "--version"));
  assert.ok(searches.length >= 1, "the vault was searched");
  for (const c of searches) assert.equal(c.program === "rg" ? c.opts.cwd : gitRoot(c.args), VAULT, `only the vault folder is searched: ${c.program} ${c.args.slice(0, 4)}`);
  assert.deepEqual(k.host.of("git").filter((c) => k.host.gitSub(c) === "log" || gitRoot(c.args) !== VAULT), [], "no log (Commits is local only) and no git call rooted outside the vault");
  assert.deepEqual(k.counts.reads, [], "no readTextFile on a local path");
  assert.equal(k.host.of("/usr/bin/wc").length, 0, "no size read");
});

test("AC-C-SRCH-17 a remote space says 'Works on this Mac only' for the Files and Commits scopes and shows no Files or Commits hit", async () => {
  const m = await remoteCard();
  const said = m.words().filter((w) => w.includes("Works on this Mac only"));
  assert.ok(said.length >= 1, `the card says it; words: ${JSON.stringify(m.words())}`);
  const ids = await ids_();
  assert.equal(m.node(ids.files) || m.node(ids.commits), null, "no Files or Commits hit is drawn");
});

test("AC-C-SRCH-17 no exec or read in any state ever passes `on:` (the remote machine) and every exec has its own argv", async () => {
  const m = await remoteCard();
  m.press(m.node("toggle-word"), {});
  m.press(m.node("scope-files"), {});
  await wait(400);
  for (const c of m.k.host.calls) {
    assert.equal("on" in c.opts, false, `${c.program} ${c.args.join(" ")} has an on: option`);
    assert.ok(Array.isArray(c.args));
  }
});

test("AC-C-SRCH-17 a Files hit left from a local run is not read after the space turns remote: ⇥ runs no wc and no readTextFile", async () => {
  const k = await searchKit();
  world(k, { engine: "rg" });
  const m = await mountSearch(k);
  const ids = await ids_();
  m.type("foo");
  assert.ok(await m.settle((x) => x.node(ids.files) && x.node(ids.vault) && x.node(ids.commits)), "the local run shows all three hits");
  m.key("down");
  m.draw();
  const wc = k.host.of("/usr/bin/wc").length, reads = k.counts.reads.length, calls = k.host.calls.length;
  place(k, { on: "devbox" });
  m.draw();
  m.key("tab");
  await wait(300);
  m.draw();
  assert.equal(k.host.of("/usr/bin/wc").length, wc, "no size read in a remote space");
  assert.equal(k.counts.reads.length, reads, "no file read in a remote space");
  assert.equal(k.host.calls.length, calls, "no exec at all");
});

test("AC-C-SRCH-17 the Vault hit of a remote space can still be expanded: it reads the local vault file", async () => {
  const m = await remoteCard();
  const { k } = m;
  m.key("down");
  m.draw();
  m.key("tab");
  assert.ok(await until(() => k.counts.reads.includes(`${VAULT}/Projects/Plan.md`)), "the vault note was read");
  assert.deepEqual(k.counts.reads.filter((p) => !p.startsWith(VAULT)), [], "and nothing else");
});

// ---- AC-C-SRCH-18: reads only ----

async function tour(engine) {
  const k = await searchKit();
  place(k);
  k.room.agents = [agentOf("claude", "t1")];
  world(k, { engine });
  const m = await mountSearch(k);
  const ids = await ids_();
  m.type("foo");
  assert.ok(await m.settle((x) => x.node(ids.files) && x.node(ids.vault) && x.node(ids.commits)), `the three hits show; drawn: ${JSON.stringify(m.words())}`);
  // Expand every hit (⇥), moving with ↓; send; open; escape.
  for (const want of [() => k.host.of("/usr/bin/wc").some((c) => c.args[1] === `${ROOT}/src/a.js`), () => k.host.of("/usr/bin/wc").some((c) => c.args[1] === `${VAULT}/Projects/Plan.md`), () => k.host.of("git").some((c) => c.args.includes("show"))]) {
    m.key("down");
    m.draw();
    m.key("tab");
    assert.ok(await until(want), "⇥ read the hit");
    m.draw();
  }
  m.key("cmd-enter");
  m.key("enter");
  m.key("escape");
  await wait(200);
  // Every toggle and scope pill, each run again at once.
  for (const id of ["toggle-case", "toggle-word", "toggle-regex", "toggle-regex", "scope-vault", "scope-commits", "scope-vault", "scope-commits"]) {
    m.draw();
    m.press(m.node(id), {});
    await wait(120);
  }
  m.type("fo");
  await wait(400);
  m.draw();
  return { k, m };
}

for (const engine of ["rg", "git"]) {
  test(`AC-C-SRCH-18 over every Search action (${engine} engine) the only programs are rg, git and /usr/bin/wc; git runs grep, log, show and rev-parse only`, async () => {
    const { k } = await tour(engine);
    const programs = k.host.programs();
    assert.ok(programs.length >= 2, `programs run: ${programs}`);
    for (const p of programs) assert.ok(["rg", "git", "/usr/bin/wc"].includes(p), `unexpected program ${p}`);
    for (const c of k.host.of("git")) assert.ok(["grep", "log", "show", "rev-parse"].includes(k.host.gitSub(c)), `git ${k.host.gitSub(c)} is not a read: ${c.args.join(" ")}`);
    for (const c of k.host.of("git")) c.args.forEach((a, i) => { if (a === "-c") assert.equal(c.args[i + 1], "core.fsmonitor=false", `only -c core.fsmonitor=false may be set: ${c.args.join(" ")}`); });
    for (const c of k.host.of("/usr/bin/wc")) assert.ok(c.args.length === 2 && c.args[0] === "-c", `wc is only asked for a size: ${c.args}`);
    for (const c of k.host.calls) {
      assert.equal("on" in c.opts, false, "no call passes on:");
      assert.ok(!c.args.some((a) => ["mv", "rm", "trash", "/usr/bin/trash", "cp", "touch", "mkdir"].includes(a)), `a write program in the argv: ${c.args}`);
    }
    assert.ok(k.host.of("git").some((c) => k.host.gitSub(c) === "show"), "the commit was shown");
    assert.ok(k.host.of("git").some((c) => k.host.gitSub(c) === "log"), "commits were searched");
  });

  test(`AC-C-SRCH-18 over every Search action (${engine} engine) no file is written, moved or trashed and no layout or file-state record changes`, async () => {
    const { k } = await tour(engine);
    assert.deepEqual(k.counts.writes, [], "no writeTextFile");
    assert.deepEqual(k.state.runs.filter(([name]) => /^layout\.(set|hide|show|resize)/.test(name)), [], "a hit shown by ⇥ changes no layout");
    for (const [path] of k.counts.reads.map((p) => [p])) assert.ok(path.startsWith(ROOT) || path.startsWith(VAULT), `a read outside both roots: ${path}`);
  });
}

test("AC-C-SRCH-18 a commit is shown with `git show` of a validated 40-hex hash: no checkout, no apply, no other subcommand", async () => {
  const { k } = await tour("rg");
  const show = k.host.of("git").filter((c) => k.host.gitSub(c) === "show");
  assert.ok(show.length >= 1);
  for (const c of show) {
    assert.equal(gitRoot(c.args), ROOT);
    // R71: subcommand show, the validated hash last and the only non-option, no patch output.
    const tail = c.args.slice(c.args.indexOf("show") + 1);
    assert.equal(tail.at(-1), HASH, `the hash is the last argument: ${c.args}`);
    assert.ok(tail.slice(0, -1).every((a) => a.startsWith("-")), `only options between show and the hash: ${c.args}`);
    assert.ok(tail.includes("-s") || tail.includes("--no-patch"), `no patch output: ${c.args}`);
  }
});

// ---- the source ----

test("AC-C-SRCH-18 mods/sh-search holds no writeTextFile, no Trash, no mv, no file-system write and no git write subcommand", () => {
  const own = searchSources().filter(([n]) => !/^(ui|panel|full|tokens|sections|menu|menu-view|send|agent-send|states|notes|note-order|files-tree)\.js$/.test(n));
  assert.ok(own.some(([n]) => n === "main.js") && own.some(([n]) => n === "search-io.js"), "the module files exist");
  for (const [file, n, line] of searchSources()) {
    const at = `${file}:${n}: ${line.trim()}`;
    assert.doesNotMatch(line, /\bwriteTextFile\b|\/usr\/bin\/trash|\bunlink(?:Sync)?\b|\bwriteFile(?:Sync)?\b|\brmSync\b|\brenameSync\b|\bnode:fs\b/, at);
    assert.doesNotMatch(line, /["'`](?:mv|rm|cp|touch|mkdir|ln|chmod|trash|tee|dd)["'`]/, at);
  }
  for (const [file, n, line] of own) {
    assert.doesNotMatch(line, /["'`](?:push|pull|fetch|checkout|reset|stash|merge|rebase|cherry-pick|revert|clean|apply|switch|update-ref|worktree|clone|prune|gc)["'`]/, `${file}:${n}: a git write subcommand`);
  }
});

test("AC-C-SRCH-18 mods/sh-search never passes `on:` to a host call and reads the machine from the place, not from a space name", () => {
  const own = searchSources().filter(([name]) => /^(search-io|main)\.js$/.test(name));
  assert.ok(own.some(([name]) => name === "search-io.js"), "search-io.js exists");
  for (const [file, n, line] of own) {
    assert.doesNotMatch(line, /\b(?:exec|readTextFile|watchFolder)\([^)]*\bon\s*:/, `${file}:${n}: ${line.trim()}`);
  }
});

test("AC-C-SRCH-17 the result of a remote scope is words, not an error: scopePlan has no `on` in what it hands to the runner", async () => {
  const { scopePlan } = await load("mods/sh-search/search-model.js");
  const plan = scopePlan({ scopes: ["files", "vault", "commits"], place: { cwd: "/srv/app", on: "devbox" }, vault: VAULT });
  assert.equal(JSON.stringify(plan).includes("devbox"), false, "the machine name never reaches a runner");
  assert.deepEqual(plan.files, { run: false, text: "Works on this Mac only" });
});
