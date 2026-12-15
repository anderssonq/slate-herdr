// Wave C fix loop, ruling R72 (Search):
//   R72-1  a hit keeps the root its run used: after the focused place (or the vault) changes, open, ⇥, Copy path and ⌘↵ still use the OLD root.
//   R72-4  the rev-parse that decides --untracked or --no-index has a timeout of at most 3 s (one scope run stays near 10 s).
//   R72-5  git exit 128 with Regex on is a regex error only when stderr names the pattern; otherwise "Search failed: <reason>".
import { test } from "node:test";
import assert from "node:assert/strict";
import { searchKit, mountSearch, rgJson, commitsOut, hashOf, hit, commitHit, agentOf, place } from "./support/search-kit.js";
import { during } from "./support/live-cx.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const A = "/work/projA", B = "/work/projB", VA = "/vaults/a", VB = "/vaults/b";
const HASH = hashOf(0xa41c9e2);
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const until = async (cond, ms = 3000) => { const end = Date.now() + ms; while (!cond()) { if (Date.now() > end) return false; await wait(20); } return true; };
const LAYOUT = {
  id: "root", children: [{ id: "side-panel", children: [{ id: "side-body", active: "search", children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id })) }] }],
};
const ROWS = { files: () => hit("files", "src/a.js", 3), vault: () => hit("vault", "Projects/Plan.md", 5), commits: () => commitHit(0xa41c9e2, "Fix foo") };

// A card that searched in projA (or vault A), then the place (or the vault) changed. -> { m, k, id }
async function scene(scope) {
  const k = await searchKit();
  place(k, { cwd: A });
  k.room.agents = [agentOf("claude", "t1")];
  k.state.layout = LAYOUT;
  k.state.shared["herdsidian.vault"] = VA;
  k.state.shared["slate-herdr.search"] = { v: 1, case: false, word: false, regex: false, scopes: [scope] };
  for (const dir of [A, B]) k.files[`${dir}/src/a.js`] = "one\ntwo\nlet foo = 1\n";
  for (const dir of [VA, VB]) k.files[`${dir}/Projects/Plan.md`] = "# Plan\nfoo\n";
  k.host.install("rg", (args, opts) => {
    if (args[0] === "--version") return { stdout: "ripgrep 15.2.0\n" };
    return opts.cwd === VA ? { stdout: rgJson([{ path: "Projects/Plan.md", line: 5, text: "foo plan", match: "foo" }]) } : { stdout: rgJson([{ path: "src/a.js", line: 3, text: "let foo = 1", match: "foo" }]) };
  });
  k.host.install("git", (args) => {
    if (args.includes("log")) return { stdout: commitsOut([{ hash: HASH, subject: "Fix foo" }]) };
    if (args.includes("show")) return { stdout: "Fix foo\n\nBody one\n" };
    return { code: 1 };
  });
  const m = await mountSearch(k);
  const { hitKey } = await load("mods/sh-search/search-model.js");
  const id = `hit-${hitKey(ROWS[scope]())}`;
  m.type("foo");
  assert.ok(await m.settle((x) => x.node(id)), `the hit is drawn; words: ${JSON.stringify(m.words())}`);
  // The place changes under the results: a terminal elsewhere (Files and Commits) or another vault (Vault).
  if (scope === "vault") k.state.shared["herdsidian.vault"] = VB; else place(k, { cwd: B });
  m.draw();
  return { m, k, id };
}

async function menuPress(m, rowId, itemId) {
  const { MenuPopup } = await load("lib/menu-view.js");
  const { k, cx } = m;
  const before = k.state.overlays.length;
  during(cx, (c) => k.rightClick(m.node(rowId), { position: { x: 40, y: 60 } }, c));
  assert.equal(k.state.overlays.length, before + 1, "a popup opened");
  const overlay = k.state.overlays.at(-1);
  const tree = MenuPopup.render(k.t, false, { overlay: overlay.id, menu: overlay.spec.props.menu }, cx);
  const row = k.walk(tree).find((n) => n.nodeId === `menu-${itemId}`);
  assert.ok(row, `the popup has the row ${itemId}`);
  k.press(row, {}, cx);
}

const OLD = { files: A, vault: VA };
const NEW = { files: B, vault: VB };

for (const scope of ["files", "vault"]) {
  test(`R72-1 ${scope} hit: after the place changes, a click writes the open request with the OLD root`, async () => {
    const { m, k, id } = await scene(scope);
    m.click(m.node(id));
    const request = k.state.shared["slate-herdr.open"];
    assert.ok(request, "a request was written");
    assert.equal(request.path, `${OLD[scope]}/${scope === "files" ? "src/a.js" : "Projects/Plan.md"}`, `not under ${NEW[scope]}`);
  });

  test(`R72-1 ${scope} hit: ⇥ reads the file under the OLD root (size and text)`, async () => {
    const { m, k, id } = await scene(scope);
    m.click(m.node(id));
    m.draw();
    m.key("tab");
    const abs = `${OLD[scope]}/${scope === "files" ? "src/a.js" : "Projects/Plan.md"}`;
    assert.ok(await until(() => k.counts.reads.length > 0), "⇥ read the file");
    assert.deepEqual(k.counts.reads, [abs]);
    assert.deepEqual(k.host.of("/usr/bin/wc").map((c) => c.args[1]), [abs]);
  });

  test(`R72-1 ${scope} hit: Copy path puts the OLD absolute path on the clipboard`, async () => {
    const { m, id } = await scene(scope);
    await menuPress(m, id, "copy-path");
    assert.equal(m.cx.clipboard.at(-1), `${OLD[scope]}/${scope === "files" ? "src/a.js" : "Projects/Plan.md"}`);
  });

  test(`R72-1 ${scope} hit: ⌘↵ and the Send row paste path:line of the OLD root`, async () => {
    const { m, k, id } = await scene(scope);
    m.click(m.node(id));
    m.draw();
    m.key("cmd-enter");
    await wait(400);
    const want = `@${OLD[scope]}/${scope === "files" ? "src/a.js:3" : "Projects/Plan.md:5"} `;
    assert.equal(m.cx.clipboard.at(-1), want);
    assert.ok(k.state.runs.some(([n]) => n === "terminal.paste"), "pasted");
    await menuPress(m, id, "send");
    m.draw();
    await wait(400);
    assert.equal(m.cx.clipboard.at(-1), want, "the row sends the same text");
  });
}

test("R72-1 commits hit: after the place changes, ⇥ runs `git show` rooted at the OLD folder and the click requests the same hash", async () => {
  const { m, k, id } = await scene("commits");
  m.click(m.node(id));
  assert.equal(k.state.shared["slate-herdr.open"]?.commit, HASH);
  m.draw();
  m.key("tab");
  assert.ok(await until(() => k.host.of("git").some((c) => k.host.gitSub(c) === "show")), "git show ran");
  for (const c of k.host.of("git").filter((x) => k.host.gitSub(x) === "show")) assert.equal(k.host.gitRoot(c), A, `not ${B}`);
});

test("R72-1 the root is stored on the hit by the run: runScope hits carry what menus and sends need (root of the run)", async () => {
  const k = await searchKit();
  k.host.install("rg", () => ({ stdout: rgJson([{ path: "src/a.js", line: 3, text: "foo", match: "foo" }]) }));
  const { runScope } = await load("mods/sh-search/search-io.js");
  const r = await runScope({ scope: "files", root: A, engine: "rg", prefs: { case: false, word: false, regex: false }, query: "foo" });
  assert.equal(r.hits[0].root, A, "hit.root is the folder the run searched");
});

// ---- R72-4 ----

test("R72-4 the rev-parse that picks --untracked or --no-index has a timeout of 3000 ms or less", async () => {
  const k = await searchKit();
  k.host.install("git", (args) => (args.includes("rev-parse") ? { stdout: "true\n" } : { code: 1 }));
  const { runScope } = await load("mods/sh-search/search-io.js");
  await runScope({ scope: "files", root: `/r72/fresh-${Date.now()}`, engine: "git", prefs: { case: false, word: false, regex: false }, query: "foo" });
  const probe = k.host.of("git").find((c) => c.args.includes("rev-parse"));
  assert.ok(probe, "rev-parse ran");
  assert.ok(probe.opts.timeout <= 3000, `timeout ${probe.opts.timeout}`);
  const grep = k.host.of("git").find((c) => c.args.includes("grep"));
  assert.equal(grep.opts.timeout, 10000, "the search itself keeps 10 s");
});

// ---- R72-5 ----

test("R72-5 git exit 128 with Regex on: a stderr that does not name the pattern is 'Search failed', one that names it is an invalid regex", async () => {
  const k = await searchKit();
  const { runScope } = await load("mods/sh-search/search-io.js");
  const prefs = { case: false, word: false, regex: true };
  let stderr = "fatal: cannot change to '/gone': No such file or directory\n";
  k.host.install("git", (args) => (args.includes("rev-parse") ? { stdout: "true\n" } : { code: 128, stderr }));
  const gone = await runScope({ scope: "files", root: `/r72/gone-${Date.now()}`, engine: "git", prefs, query: "(" });
  assert.equal(gone.ok, false);
  assert.match(gone.text, /^Search failed: /);
  assert.match(gone.text, /\/gone/);
  assert.doesNotMatch(gone.text, /Invalid regular expression/);
  stderr = "fatal: command line, '(': Unmatched ( or \\(\n";
  const bad = await runScope({ scope: "files", root: `/r72/bad-${Date.now()}`, engine: "git", prefs, query: "(" });
  assert.equal(bad.ok, false);
  assert.match(bad.text, /^Invalid regular expression: /);
  assert.match(bad.text, /Unmatched \(/);
});

// ---- R73 N1 and N2: a regex error is told by what stderr says, not by the exit code alone ----

const regexRun = async (engine, code, stderr, query = "(") => {
  const k = await searchKit();
  k.host.install("git", (args) => (args.includes("rev-parse") ? { stdout: "true\n" } : { code, stderr }));
  k.host.install("rg", () => ({ code, stderr }));
  const { runScope } = await load("mods/sh-search/search-io.js");
  return runScope({ scope: "files", root: `/r73/${engine}-${Date.now()}-${Math.random()}`, engine, prefs: { case: false, word: false, regex: true }, query });
};

test("R73-N1 git exit 128 with Regex on: a path or other fatal text that merely contains words like Regex, bracket or unmatched is 'Search failed'", async () => {
  for (const stderr of [
    "fatal: cannot change to '/srv/me/Regex notes': No such file or directory\n",
    "fatal: cannot change to '/srv/me/bracket and unmatched': No such file or directory\n",
    "fatal: not a git repository (or any of the parent directories): .git\n",
  ]) {
    const r = await regexRun("git", 128, stderr);
    assert.equal(r.ok, false);
    assert.match(r.text, /^Search failed: /, stderr);
    assert.doesNotMatch(r.text, /Invalid regular expression/, stderr);
  }
  const bad = await regexRun("git", 128, "fatal: command line, '(': Unmatched ( or \\(\n");
  assert.match(bad.text, /^Invalid regular expression: /);
  assert.match(bad.text, /Unmatched \(/);
});

test("R73-N2 rg exit 2 with Regex on: a partial failure (Permission denied, no hits) is 'Search failed'; a regex parse error is an invalid regex", async () => {
  const denied = await regexRun("rg", 2, "rg: ./x: Permission denied (os error 13)\n");
  assert.equal(denied.ok, false);
  assert.match(denied.text, /^Search failed: /);
  assert.match(denied.text, /Permission denied/);
  assert.doesNotMatch(denied.text, /Invalid regular expression/);
  const parse = await regexRun("rg", 2, "regex parse error:\n    (\n    ^\nerror: unclosed group\n");
  assert.equal(parse.ok, false);
  assert.match(parse.text, /^Invalid regular expression: /);
  assert.match(parse.text, /unclosed group/);
});

test("R74 git exit 128 with Regex on: git grep's own form 'fatal: -e option, ...' is an invalid regex", async () => {
  const r = await regexRun("git", 128, "fatal: -e option, '(': Unmatched ( or \\(\n");
  assert.equal(r.ok, false);
  assert.match(r.text, /^Invalid regular expression: /);
  assert.match(r.text, /Unmatched \(/);
});
