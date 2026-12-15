// D1 Find in folder, the Search side (AC-D1-MENU-6, D1.1 (f), plan "Wave D plan - D1" D1.2 "Search (amends C.2)").
// Written from the spec before the code; every new behaviour here is red until task K4. Pinned today and green now: the argv with no folder.
// Contract the code author meets (the spec names the functions, not the files; the tests look in search-model.js and then in search.js):
//   rgArgs({ ..., folder }), gitGrepArgs({ ..., folder }): rg: the last item "." becomes "./<folder>"; git grep: one item ":(literal)<folder>"
//     after "--". No folder (undefined, null or "") gives the argv of today, byte for byte.
//   folderOf(root, abs) -> the relative folder, "" for the root, null when outside or not clean (.. or NUL).
//   folderRequest(request, { handled, now, root }) -> { id, folder } | { id, outside: true } | null. The request is
//     { id, at, module: "search", folder: <absolute> }, fresh for 5 s, run once.
//   scopePlan({ scopes, place, vault, folder }) runs only Files while folder is not empty; the stored prefs are not changed.
//   View (mods/sh-search/main.js): a row "search-folder" with the text "In <folder>" and the Button "search-folder-clear".
// Search writes nothing but its own prefs and sections (AC-C-SRCH-18).
import "./support/repo-kit.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { scratchDir, makeRepo } from "./support/repo-kit.js";
import { searchKit, rgJson, commitsOut, hashOf, recordShared, place } from "./support/search-kit.js";
import { during } from "./support/live-cx.js";

const repoUrl = new URL("../", import.meta.url);
const load = (rel) => import(new URL(rel, repoUrl));
// An export that the spec puts in Search but not in one file: search-model.js first, then search.js.
async function need(name) {
  const seen = [];
  for (const rel of ["mods/sh-search/search-model.js", "mods/sh-search/search.js"]) {
    const mod = await load(rel);
    if (typeof mod[name] === "function") return mod[name];
    seen.push(rel);
  }
  return assert.fail(`${name} is exported by none of ${seen.join(", ")}`);
}

const ROOT = "/work/proj", VAULT = "/work/vault";
const OPEN = "slate-herdr.open", PREFS = "slate-herdr.search";
const ODD = ["we[1]", "-dash dir", "my dir", "it's \"q\" dir", "a b/c d"];

// ---- the argv with no folder is today's argv (green now; the locked tests call with no folder too) ----

const RG_BASE = ["--json", "--max-count", "100", "--max-filesize", "1M"];
const GIT_BASE = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-C", ROOT, "grep"];
const GIT_FLAGS = ["-n", "--column", "-I", "--no-color", "--null"];

test("D1.1(f) rgArgs with no folder is today's list, item by item", async () => {
  const rgArgs = await need("rgArgs");
  assert.deepEqual(rgArgs({ query: "needle" }), [...RG_BASE, "-i", "-F", "-e", "needle", "--", "."]);
  assert.deepEqual(
    rgArgs({ query: "a.b", case: true, word: true, regex: true, vault: true }),
    [...RG_BASE, "-s", "-w", "-g", "*.md", "-e", "a.b", "--", "."],
  );
});

test("D1.1(f) rgArgs: an undefined, null or empty folder gives the very same list as no folder", async () => {
  const rgArgs = await need("rgArgs");
  const none = rgArgs({ query: "needle" });
  for (const folder of [undefined, null, ""]) assert.deepEqual(rgArgs({ query: "needle", folder }), none, `folder ${JSON.stringify(folder)}`);
});

test("D1.1(f) gitGrepArgs with no folder is today's list, item by item (a repo, no repo, Vault, every toggle)", async () => {
  const gitGrepArgs = await need("gitGrepArgs");
  assert.deepEqual(gitGrepArgs({ root: ROOT, query: "needle", repo: true }), [...GIT_BASE, "--untracked", ...GIT_FLAGS, "-i", "-F", "-e", "needle", "--"]);
  assert.deepEqual(gitGrepArgs({ root: ROOT, query: "needle", repo: false }), [...GIT_BASE, "--no-index", ...GIT_FLAGS, "-i", "-F", "-e", "needle", "--"]);
  assert.deepEqual(
    gitGrepArgs({ root: ROOT, query: "a.b", case: true, word: true, regex: true, vault: true, repo: true }),
    [...GIT_BASE, "--untracked", ...GIT_FLAGS, "-w", "-E", "-e", "a.b", "--", "*.md"],
  );
});

test("D1.1(f) gitGrepArgs: an undefined, null or empty folder gives the very same list as no folder", async () => {
  const gitGrepArgs = await need("gitGrepArgs");
  const none = gitGrepArgs({ root: ROOT, query: "needle", repo: true });
  for (const folder of [undefined, null, ""]) assert.deepEqual(gitGrepArgs({ root: ROOT, query: "needle", repo: true, folder }), none, `folder ${JSON.stringify(folder)}`);
});

// ---- the argv with a folder ----

test("D1.1(f) rgArgs with a folder: only the last item changes, from \".\" to \"./<folder>\"", async () => {
  const rgArgs = await need("rgArgs");
  assert.deepEqual(rgArgs({ query: "needle", folder: "src/lib" }), [...RG_BASE, "-i", "-F", "-e", "needle", "--", "./src/lib"]);
  assert.deepEqual(
    rgArgs({ query: "a.b", case: true, word: true, regex: true, folder: "src" }),
    [...RG_BASE, "-s", "-w", "-e", "a.b", "--", "./src"],
  );
});

test("D1.1(f) gitGrepArgs with a folder: one item \":(literal)<folder>\" after \"--\", every other item as today", async () => {
  const gitGrepArgs = await need("gitGrepArgs");
  assert.deepEqual(
    gitGrepArgs({ root: ROOT, query: "needle", repo: true, folder: "src/lib" }),
    [...GIT_BASE, "--untracked", ...GIT_FLAGS, "-i", "-F", "-e", "needle", "--", ":(literal)src/lib"],
  );
  assert.deepEqual(
    gitGrepArgs({ root: ROOT, query: "needle", repo: false, folder: "src" }),
    [...GIT_BASE, "--no-index", ...GIT_FLAGS, "-i", "-F", "-e", "needle", "--", ":(literal)src"],
  );
});

for (const folder of ODD) {
  test(`D1.1(f) odd folder name ${JSON.stringify(folder)}: one argv item, never split, never a glob or an option`, async () => {
    const rgArgs = await need("rgArgs"), gitGrepArgs = await need("gitGrepArgs");
    const rg = rgArgs({ query: "needle", folder });
    assert.deepEqual(rg, [...RG_BASE, "-i", "-F", "-e", "needle", "--", `./${folder}`]);
    const git = gitGrepArgs({ root: ROOT, query: "needle", repo: true, folder });
    assert.deepEqual(git, [...GIT_BASE, "--untracked", ...GIT_FLAGS, "-i", "-F", "-e", "needle", "--", `:(literal)${folder}`]);
    assert.ok(!rg[rg.length - 1].startsWith("-") && git[git.length - 1].startsWith(":(literal)"), "the folder cannot read as an option");
  });
}

test("D1.1(f) an unclean folder (.., absolute, NUL) never reaches the argv as a path to search: no throw, no such item", async () => {
  const rgArgs = await need("rgArgs"), gitGrepArgs = await need("gitGrepArgs");
  for (const folder of ["../x", "a/../../x", "/etc", "a\0b"]) {
    let rg, git;
    assert.doesNotThrow(() => { rg = rgArgs({ query: "needle", folder }); git = gitGrepArgs({ root: ROOT, query: "needle", repo: true, folder }); }, `folder ${JSON.stringify(folder)}`);
    assert.ok(!rg.includes(`./${folder}`), `rg is not told to search ${JSON.stringify(folder)}`);
    assert.ok(!git.includes(`:(literal)${folder}`), `git grep is not told to search ${JSON.stringify(folder)}`);
  }
});

// ---- the real engines on a real folder: only hits under the folder come back ----

const FILES = {
  "top.txt": "needle top\n",
  "we[1]/a.txt": "needle in the folder\n",
  "we[1]/deep/b.txt": "needle deeper\n",
  "we1/d.txt": "needle in a glob twin\n",
  "we[2]/c.txt": "needle in a sibling\n",
  "we[1]-old/f.txt": "needle in a prefix twin\n",
  "x/we[1]/nested.txt": "needle in the same name one level down\n",
  "-dash dir/e.txt": "needle in the dash folder\n",
  "-dash dir-old/g.txt": "needle in a dash twin\n",
  "my dir/h.txt": "needle with a space\n",
  "it's \"q\" dir/i.txt": "needle with quotes\n",
};
const under = (folder) => Object.keys(FILES).filter((p) => p.startsWith(`${folder}/`)).sort();

function writeTree(dir) {
  for (const [path, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
}
const run = (program, args, cwd) => execFileSync(program, args, { cwd, encoding: "utf8", maxBuffer: 1 << 24 });

for (const folder of ["we[1]", "-dash dir", "my dir", "it's \"q\" dir"]) {
  test(`D1.1(f) real rg in a temp folder: ${JSON.stringify(folder)} returns only the hits under that folder`, async () => {
    const rgArgs = await need("rgArgs");
    const { parseRg } = await load("mods/sh-search/search.js");
    const dir = scratchDir("sh-d1-rg-");
    writeTree(dir);
    const all = parseRg(run("rg", rgArgs({ query: "needle" }), dir)).hits.map((h) => h.path).sort();
    assert.deepEqual(all, Object.keys(FILES).sort(), "control: with no folder every file is a hit");
    const paths = parseRg(run("rg", rgArgs({ query: "needle", folder }), dir)).hits.map((h) => h.path).sort();
    assert.deepEqual(paths, under(folder));
  });

  test(`D1.1(f) real git grep --no-index in a temp folder: ${JSON.stringify(folder)} returns only the hits under that folder`, async () => {
    const gitGrepArgs = await need("gitGrepArgs");
    const { parseGitGrep } = await load("mods/sh-search/search.js");
    const dir = scratchDir("sh-d1-git-");
    writeTree(dir);
    const all = parseGitGrep(run("git", gitGrepArgs({ root: dir, query: "needle", repo: false }), dir), { query: "needle" }).hits.map((h) => h.path).sort();
    assert.deepEqual(all, Object.keys(FILES).sort(), "control: with no folder every file is a hit");
    const paths = parseGitGrep(run("git", gitGrepArgs({ root: dir, query: "needle", repo: false, folder }), dir), { query: "needle" }).hits.map((h) => h.path).sort();
    assert.deepEqual(paths, under(folder));
  });
}

test("D1.1(f) real git grep --untracked in a repo (tracked and new files): \"we[1]\" returns only the hits under that folder", async () => {
  const gitGrepArgs = await need("gitGrepArgs");
  const { parseGitGrep } = await load("mods/sh-search/search.js");
  const repo = makeRepo({ files: FILES, commit: true });
  repo.put("we[1]/new.txt", "needle untracked\n");
  repo.put("we[2]/new.txt", "needle untracked elsewhere\n");
  const out = run("git", gitGrepArgs({ root: repo.dir, query: "needle", repo: true, folder: "we[1]" }), repo.dir);
  const paths = parseGitGrep(out, { query: "needle" }).hits.map((h) => h.path).sort();
  assert.deepEqual(paths, [...under("we[1]"), "we[1]/new.txt"].sort());
});

// ---- folderOf ----

test("D1.2 folderOf: the root is \"\", a folder below it is its relative path with /", async () => {
  const folderOf = await need("folderOf");
  assert.equal(folderOf(ROOT, ROOT), "");
  assert.equal(folderOf(ROOT, `${ROOT}/src`), "src");
  assert.equal(folderOf(ROOT, `${ROOT}/src/lib`), "src/lib");
  assert.equal(folderOf(ROOT, `${ROOT}/we[1]/-dash dir`), "we[1]/-dash dir");
});

test("D1.2 folderOf: outside the root is null, also a folder that only shares the prefix of the root", async () => {
  const folderOf = await need("folderOf");
  assert.equal(folderOf(ROOT, "/work/other"), null);
  assert.equal(folderOf(ROOT, "/work/proj-old"), null);
  assert.equal(folderOf(ROOT, "/work"), null);
  assert.equal(folderOf(ROOT, "/"), null);
});

test("D1.2 folderOf: a path that is not clean (.. parts, NUL) is null, never a relative folder", async () => {
  const folderOf = await need("folderOf");
  assert.equal(folderOf(ROOT, `${ROOT}/../etc`), null);
  assert.equal(folderOf(ROOT, `${ROOT}/src/../../etc`), null);
  assert.equal(folderOf(ROOT, `${ROOT}/src/..`), null);
  assert.equal(folderOf(ROOT, `${ROOT}/a\0b`), null);
});

test("D1.2 folderOf is total: a missing root or a path that is not a string is null and never throws", async () => {
  const folderOf = await need("folderOf");
  for (const bad of [undefined, null, 5, {}, []]) {
    assert.doesNotThrow(() => folderOf(ROOT, bad));
    assert.equal(folderOf(ROOT, bad), null);
  }
  assert.equal(folderOf(null, `${ROOT}/src`), null);
});

// ---- folderRequest ----

const NOW = 1_700_000_000_000;
const ask = (o = {}) => ({ id: "f1", at: NOW - 1000, module: "search", folder: `${ROOT}/src`, ...o });
const live = (o = {}) => ({ handled: null, now: NOW, root: ROOT, ...o });

test("AC-D1-MENU-6 folderRequest: a fresh request for Search gives its id and the relative folder", async () => {
  const folderRequest = await need("folderRequest");
  assert.deepEqual(folderRequest(ask(), live()), { id: "f1", folder: "src" });
  assert.deepEqual(folderRequest(ask({ folder: `${ROOT}/we[1]/-dash dir` }), live()), { id: "f1", folder: "we[1]/-dash dir" });
});

test("AC-D1-MENU-6 folderRequest: the root itself is a valid folder and gives \"\" (the whole folder)", async () => {
  const folderRequest = await need("folderRequest");
  assert.deepEqual(folderRequest(ask({ folder: ROOT }), live()), { id: "f1", folder: "" });
});

test("AC-D1-MENU-6 folderRequest is fresh for 5 s: 4.999 s yes, 5 s no, a request with no or a bad time no", async () => {
  const folderRequest = await need("folderRequest");
  assert.deepEqual(folderRequest(ask({ at: NOW - 4999 }), live()), { id: "f1", folder: "src" });
  assert.equal(folderRequest(ask({ at: NOW - 5000 }), live()), null);
  assert.equal(folderRequest(ask({ at: NOW - 3600000 }), live()), null);
  assert.equal(folderRequest(ask({ at: undefined }), live()), null);
  assert.equal(folderRequest(ask({ at: "now" }), live()), null);
});

test("AC-D1-MENU-6 folderRequest runs each request once: the id that was handled gives null, another id still works", async () => {
  const folderRequest = await need("folderRequest");
  assert.equal(folderRequest(ask(), live({ handled: "f1" })), null);
  assert.deepEqual(folderRequest(ask({ id: "f2" }), live({ handled: "f1" })), { id: "f2", folder: "src" });
});

test("AC-D1-MENU-6 folderRequest ignores a request for another module and a missing or malformed one", async () => {
  const folderRequest = await need("folderRequest");
  for (const module of ["files", "changes", "git", "vault", undefined, null, 7]) assert.equal(folderRequest(ask({ module }), live()), null, `module ${String(module)}`);
  for (const bad of [null, undefined, "x", 7, [], {}, ask({ id: undefined }), ask({ folder: undefined }), ask({ folder: 5 })]) {
    assert.doesNotThrow(() => folderRequest(bad, live()));
    assert.equal(folderRequest(bad, live()), null, JSON.stringify(bad));
  }
});

test("AC-D1-MENU-6 folderRequest: a folder outside the root or not clean gives { id, outside: true }, never a folder", async () => {
  const folderRequest = await need("folderRequest");
  for (const folder of ["/work/other", "/work/proj-old", `${ROOT}/../etc`, `${ROOT}/a\0b`]) {
    assert.deepEqual(folderRequest(ask({ folder }), live()), { id: "f1", outside: true }, JSON.stringify(folder));
  }
  assert.equal(folderRequest(ask({ folder: "/work/other" }), live({ handled: "f1" })), null, "an outside request is run once too");
  assert.equal(folderRequest(ask({ folder: "/work/other", at: NOW - 5000 }), live()), null, "and is fresh for 5 s too");
});

// ---- scopePlan ----

const frozenPlace = Object.freeze({ cwd: ROOT, on: null });

test("D1.2 scopePlan with no folder (undefined, null or empty) is the plan of today for every scope", async () => {
  const scopePlan = await need("scopePlan");
  const all = Object.freeze(["files", "vault", "commits"]);
  const today = { files: { run: true, root: ROOT }, vault: { run: true, root: VAULT }, commits: { run: true, root: ROOT } };
  for (const folder of [undefined, null, ""]) assert.deepEqual(scopePlan({ scopes: all, place: frozenPlace, vault: VAULT, folder }), today, `folder ${JSON.stringify(folder)}`);
});

test("AC-D1-MENU-6 scopePlan with a folder runs only Files: no Vault, no Commits, and the stored scopes are not changed", async () => {
  const scopePlan = await need("scopePlan");
  const scopes = Object.freeze(["files", "vault", "commits"]);
  assert.deepEqual(scopePlan({ scopes, place: frozenPlace, vault: VAULT, folder: "src" }), { files: { run: true, root: ROOT } });
  assert.deepEqual([...scopes], ["files", "vault", "commits"], "the input is untouched");
});

test("AC-D1-MENU-6 scopePlan with a folder runs Files although the stored scopes do not hold it (the filter is for Files only)", async () => {
  const scopePlan = await need("scopePlan");
  assert.deepEqual(scopePlan({ scopes: ["vault"], place: frozenPlace, vault: VAULT, folder: "src" }), { files: { run: true, root: ROOT } });
  assert.deepEqual(scopePlan({ scopes: ["commits"], place: frozenPlace, vault: VAULT, folder: "src" }), { files: { run: true, root: ROOT } });
});

test("AC-D1-MENU-6 scopePlan with a folder in a remote place keeps the words of today for Files", async () => {
  const scopePlan = await need("scopePlan");
  assert.deepEqual(scopePlan({ scopes: ["files", "vault"], place: { cwd: ROOT, on: "mac2" }, vault: VAULT, folder: "src" }), { files: { run: false, text: "Works on this Mac only" } });
});

// ---- live-cx: the view (the render and handler cx die after the call, R26) ----

const ALL = ["files", "search", "changes", "git", "vault"];
const FILE_HITS = [
  { path: "src/a.js", line: 2, text: "const needle = 1;", match: "needle" },
  { path: "src/a.js", line: 7, text: "needle again", match: "needle" },
  { path: "lib/b.js", line: 5, text: "// needle here", match: "needle" },
];
const VAULT_HITS = [{ path: "Notes/idea.md", line: 3, text: "a needle in my notes", match: "needle" }];
const COMMIT = { hash: hashOf(0xabc123), subject: "needle fix" };
const errors = [];
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const turn = () => new Promise((resolve) => { setImmediate(resolve); });

const layoutOf = () => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [{ id: "side-body", type: "stack", active: "search", children: ALL.map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});

async function start({ scopes = null, open = null } = {}) {
  errors.length = 0;
  const k = await searchKit();
  k.state.layout = layoutOf();
  k.state.shared["herdsidian.vault"] = VAULT;
  if (open) k.state.shared["slate-herdr.open"] = open;
  if (scopes) k.state.shared[PREFS] = { v: 1, case: false, word: false, regex: false, scopes };
  // The fake rg answers the way the real one does for a folder: the hits under the last argv item only.
  k.host.install("rg", (args, o) => {
    if (args.includes("--version")) return { stdout: "ripgrep 15.2.0\n" };
    const target = args[args.length - 1];
    const folder = target === "." ? null : target.replace(/^\.\//, "");
    const hits = o.cwd === VAULT ? VAULT_HITS : FILE_HITS.filter((h) => !folder || h.path.startsWith(`${folder}/`));
    return { stdout: rgJson(hits) };
  });
  k.host.install("git", (args) => {
    const sub = k.host.gitSub({ args });
    if (sub === "log") return { stdout: commitsOut([COMMIT]) };
    if (sub === "rev-parse") return { stdout: "true\n" };
    return { stdout: "", code: 1 };
  });
  const writes = recordShared(k);
  k.state.props = {};
  const { default: Module } = await import(new URL("mods/sh-search/main.js", repoUrl));
  const view = new Module();
  const cx = k.cx();
  cx.spawn = (task) => { k.counts.spawns++; return Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); }); };
  during(cx, (c) => view.init?.({}, c));
  const m = { k, view, cx, writes, tree: null };
  m.draw = () => (m.tree = during(cx, (c) => view.render(c)));
  m.node = (id) => k.walk(m.tree).find((n) => n.nodeId === id) ?? null;
  m.need = (id) => { const n = m.node(id); assert.ok(n, `"${id}" is drawn; ids: ${JSON.stringify(k.walk(m.tree).map((x) => x.nodeId).filter(Boolean))}`); return n; };
  m.words = () => k.texts(m.tree);
  m.field = () => k.room.fields[0];
  m.settle = async (done, ms = 2500) => {
    const end = Date.now() + ms;
    for (;;) {
      m.draw();
      if (done(m)) return true;
      if (Date.now() > end) return false;
      await sleep(20);
    }
  };
  // Lets every task that is already queued run, then draws: for "nothing happens" checks (no clock, no fixed wait).
  m.drain = async (turns = 6) => { for (let i = 0; i < turns; i++) { await turn(); m.draw(); } };
  m.rows = () => k.walk(m.tree).filter((n) => String(n.nodeId ?? "").startsWith("hit-"));
  m.press = (id, event = {}) => { k.kb.clickRow(m.need(id), event, cx); m.draw(); };
  m.type = (text) => { during(cx, (c) => m.field().type(text, c)); m.draw(); };
  m.search = async (text = "needle") => { m.type(text); return m.settle((x) => x.rows().length > 0); };
  // The rg runs of a query (not the version probe): { cwd, last } = the folder it ran in and its last argv item.
  m.rg = () => k.host.of("rg").filter((c) => c.args.includes("--json")).map((c) => ({ cwd: c.opts.cwd, last: c.args[c.args.length - 1] }));
  m.logs = () => k.host.of("git").filter((c) => k.host.gitSub(c) === "log").length;
  m.paths = () => m.rows().map((r) => k.texts(r).join(""));
  // The Find in folder request Files writes (D1.1 (e)). It is not a write of Search, so the record of writes is cleared after it.
  m.ask = (folder, o = {}) => {
    k.state.shared[OPEN] = { id: `f${++m.asked}`, at: Date.now(), module: "search", folder, ...o };
    writes.length = 0;
    m.draw();
  };
  m.asked = 0;
  m.draw();
  return m;
}
const noStale = (m) => {
  const all = [...errors.map((e) => String(e?.message ?? e)), ...m.words()];
  assert.deepEqual(all.filter((s) => /stale context/i.test(s)), [], "no stale-context error");
  assert.deepEqual(errors.map((e) => String(e?.message ?? e)), [], "no error in a started task");
};
const filterShown = (x) => x.node("search-folder");

test("AC-D1-MENU-6 R26 a Find in folder request shows the row \"In <folder>\" with the clear Button, and focuses the Find field", async () => {
  const m = await start();
  assert.equal(m.node("search-folder"), null, "no filter before the request");
  assert.equal(m.node("search-folder-clear"), null);
  assert.equal(m.field().focused, false, "control: the field has no focus yet");
  m.ask(`${ROOT}/src`);
  assert.ok(await m.settle(filterShown), `the filter row is drawn; words: ${JSON.stringify(m.words())}`);
  assert.ok(m.k.texts(m.need("search-folder")).includes("In src"), `the row says "In src": ${JSON.stringify(m.k.texts(m.need("search-folder")))}`);
  assert.ok(m.node("search-folder-clear"), "the clear Button is drawn");
  assert.ok(m.k.walk(m.need("search-folder")).some((n) => n.nodeId === "search-folder-clear"), "and it sits in the row");
  assert.ok(await m.settle((x) => x.field().focused === true), "the Find field has the keyboard");
  noStale(m);
});

test("AC-D1-MENU-6 R26 the clear Button carries the tip \"Search the whole folder\"", async () => {
  const m = await start();
  m.ask(`${ROOT}/src`);
  assert.ok(await m.settle(filterShown));
  const clear = m.need("search-folder-clear");
  const tip = m.k.walk(clear).some((n) => n.calls.some(([name, args]) => name === "tooltip" && args[0] === "Search the whole folder"));
  assert.ok(tip, "tooltip Search the whole folder");
});

test("AC-D1-MENU-6 R26 a request with an empty Find field runs nothing; the next query is searched under the folder", async () => {
  const m = await start();
  m.ask(`${ROOT}/src`);
  assert.ok(await m.settle(filterShown));
  await m.drain();
  assert.deepEqual(m.rg(), [], "an empty query asks no engine");
  assert.ok(await m.search("needle"), "the query lands");
  assert.deepEqual(m.rg(), [{ cwd: ROOT, last: "./src" }], "one run, in the root, on ./src");
  assert.equal(m.rows().length, 2, `only the two src hits show: ${JSON.stringify(m.paths())}`);
  assert.ok(!m.paths().some((p) => p.includes("needle here")), "no hit of lib/b.js");
  noStale(m);
});

test("AC-D1-MENU-6 R26 with a query already shown, the request runs it again under the folder, Files only, and the stored prefs do not change", async () => {
  const scopes = ["files", "vault", "commits"];
  const m = await start({ scopes });
  assert.ok(await m.search("needle"));
  assert.ok(await m.settle((x) => x.words().some((w) => /my notes|Notes/.test(w))), "control: the Vault hit shows before the filter");
  const before = { rg: m.rg().length, logs: m.logs() };
  m.ask(`${ROOT}/src`);
  assert.ok(await m.settle((x) => x.rg().length > before.rg && x.rows().length === 2), `src hits only: ${JSON.stringify(m.paths())}`);
  await m.drain();
  const added = m.rg().slice(before.rg);
  assert.deepEqual(added, [{ cwd: ROOT, last: "./src" }], "one run, Files, in the root, on ./src (no Vault run)");
  assert.equal(m.logs(), before.logs, "the Commits scope did not run");
  assert.deepEqual(m.k.state.shared[PREFS].scopes, scopes, "the stored scopes are as they were");
  assert.deepEqual(m.writes.to(PREFS), [], "no write of the prefs");
  noStale(m);
});

test("AC-D1-MENU-6 R26 the clear Button searches the whole root again (every stored scope runs), keeps the query and removes the row", async () => {
  const m = await start({ scopes: ["files", "vault", "commits"] });
  assert.ok(await m.search("needle"));
  m.ask(`${ROOT}/src`);
  assert.ok(await m.settle((x) => x.node("search-folder") && x.rows().length === 2));
  const before = { rg: m.rg().length, logs: m.logs() };
  m.press("search-folder-clear");
  assert.ok(await m.settle((x) => !x.node("search-folder") && x.words().join("").includes("// needle here")), `the row is gone and lib/b.js is back: ${JSON.stringify(m.words())}`);
  assert.equal(m.node("search-folder-clear"), null);
  const added = m.rg().slice(before.rg);
  assert.deepEqual(added.find((r) => r.cwd === ROOT), { cwd: ROOT, last: "." }, "Files runs on the whole root");
  assert.ok(added.some((r) => r.cwd === VAULT), "Vault runs again");
  assert.ok(await m.settle((x) => x.logs() > before.logs), "Commits runs again");
  assert.equal(m.field().value(), "needle", "the query stays");
  assert.deepEqual(m.writes.to(PREFS), [], "clearing writes no pref");
  noStale(m);
});

test("AC-D1-MENU-6 R26 each request runs once: after the clear Button the same request (same id) does not bring the filter back", async () => {
  const m = await start();
  m.ask(`${ROOT}/src`);
  assert.ok(await m.settle(filterShown));
  m.press("search-folder-clear");
  assert.ok(await m.settle((x) => !x.node("search-folder")));
  m.k.state.shared[OPEN] = { id: `f${m.asked}`, at: Date.now(), module: "search", folder: `${ROOT}/src` };
  await m.drain();
  assert.equal(m.node("search-folder"), null, "an id that was handled is not run again");
  m.k.state.shared[OPEN] = { id: "another", at: Date.now(), module: "search", folder: `${ROOT}/lib` };
  assert.ok(await m.settle(filterShown), "a new id is run");
  assert.ok(m.k.texts(m.need("search-folder")).includes("In lib"));
  noStale(m);
});

test("AC-D1-MENU-6 R26 a newer request replaces the folder of the filter", async () => {
  const m = await start();
  m.ask(`${ROOT}/src`);
  assert.ok(await m.settle(filterShown));
  m.ask(`${ROOT}/lib`);
  assert.ok(await m.settle((x) => x.node("search-folder") && x.k.texts(x.node("search-folder")).includes("In lib")), `the row names lib: ${JSON.stringify(m.words())}`);
  noStale(m);
});

test("AC-D1-MENU-6 R26 a request for the root itself shows no filter (it is the whole folder) and focuses the Find field", async () => {
  const m = await start();
  m.ask(ROOT);
  assert.ok(await m.settle((x) => x.field().focused === true));
  await m.drain();
  assert.equal(m.node("search-folder"), null);
  noStale(m);
});

test("AC-D1-MENU-6 R26 a stale request (older than 5 s) and a request for another module change nothing", async () => {
  const m = await start();
  m.ask(`${ROOT}/src`, { at: Date.now() - 6000 });
  await m.drain();
  assert.equal(m.node("search-folder"), null, "stale");
  m.ask(`${ROOT}/src`, { module: "files" });
  await m.drain();
  assert.equal(m.node("search-folder"), null, "another module");
  m.ask(`${ROOT}/src`, { module: "changes" });
  await m.drain();
  assert.equal(m.node("search-folder"), null, "another module");
  assert.equal(m.field().focused, false, "the field was not focused");
  noStale(m);
});

test("AC-D1-MENU-6 R26 a folder outside the root shows no filter and runs nothing", async () => {
  const m = await start();
  assert.ok(await m.search("needle"));
  const runs = m.rg().length;
  m.ask("/work/elsewhere");
  await m.drain();
  assert.equal(m.node("search-folder"), null);
  assert.equal(m.rg().length, runs, "no run");
  noStale(m);
});

test("AC-D1-MENU-6 R26 a change of place clears the filter, and the next query is searched on the new root", async () => {
  const m = await start();
  m.ask(`${ROOT}/src`);
  assert.ok(await m.settle(filterShown));
  place(m.k, { cwd: "/work/other" });
  assert.ok(await m.settle((x) => !x.node("search-folder")), "the filter row is gone in the new place");
  m.type("needle");
  assert.ok(await m.settle((x) => x.rg().length > 0));
  assert.deepEqual(m.rg().at(-1), { cwd: "/work/other", last: "." }, "the whole new root");
  noStale(m);
});

test("AC-C-SRCH-18 AC-D1-MENU-6 R26 Search still writes nothing: a request, a run and the clear Button write no shared key and run only rg, git and wc", async () => {
  const m = await start();
  assert.ok(await m.search("needle"));
  m.ask(`${ROOT}/src`);
  assert.ok(await m.settle((x) => x.node("search-folder") && x.rows().length === 2));
  m.press("search-folder-clear");
  assert.ok(await m.settle((x) => !x.node("search-folder") && x.rows().length === 3));
  assert.deepEqual([...m.writes], [], `shared writes: ${JSON.stringify([...m.writes])}`);
  assert.deepEqual(m.k.counts.writes, [], "no file written");
  assert.deepEqual(m.k.host.programs().filter((p) => !["rg", "git", "/usr/bin/wc"].includes(p)), [], "no other program");
  noStale(m);
});

test("AC-D1-MENU-6 a fresh request that is already there when Search starts runs (Files switched the panel to a Search that was not mounted)", async () => {
  const m = await start({ open: { id: "boot-1", at: Date.now(), module: "search", folder: `${ROOT}/src` } });
  assert.ok(await m.settle((x) => x.node("search-folder")), "the folder row is drawn");
  noStale(m);
});

test("AC-D1-MENU-6 a request older than 5 s that is already there when Search starts never runs (shared() is persisted)", async () => {
  const m = await start({ open: { id: "boot-2", at: Date.now() - 6000, module: "search", folder: `${ROOT}/src` } });
  assert.equal(await m.settle((x) => x.node("search-folder"), 300), false);
});
