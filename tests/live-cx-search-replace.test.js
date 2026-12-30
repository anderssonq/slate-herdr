// AC-D5-SRCH-1, AC-D5-SRCH-2, AC-D5-UNDO-2 (Search side), AC-D5-OUT-1 and AC-D5-WORDS-1 for the Search card (R26 / R40 live cx: every render and handler
// runs through `during`). The card runs over REAL files in scratch folders with real ripgrep (tests/support/replace-kit.js `liveKit`), so "as
// ripgrep works it out" is literal. Search draws only: it opens the review dialog of mods/sh-replace and writes nothing (AC-C-SRCH-18 stays).
// Ids and shapes are fixed in the header of tests/support/replace-kit.js.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import {
  scratch, cleanScratch, put, fileHost, liveKit, mountCard, dialogOf, noStale, world, readText, writeExecs, join, repo,
} from "./support/replace-kit.js";
import { recordShared } from "./support/search-kit.js";
import { searchSources } from "./support/search-kit.js";

after(cleanScratch);
const OPEN = "slate-herdr.open";
const PRE_D5 = (query, extra = []) => ["--json", "--max-count", "100", "--max-filesize", "1M", "-s", "-F", ...extra, "-e", query, "--", "."];

async function card({ files = { "a.js": "const needle = 1;\nneedle again, needle\n", "sub/b.js": "// needle here\n" }, prefs = {}, hostOpts, on = null, vault = null } = {}) {
  const dir = scratch("card");
  for (const [rel, text] of Object.entries(files)) put(dir, rel, text);
  const host = fileHost(hostOpts);
  const k = await liveKit({ root: dir, host });
  Object.assign(k.state.shared["slate-herdr.search"], prefs);
  if (on) { const { place } = await import("./support/search-kit.js"); place(k, { cwd: dir, on }); }
  if (vault) k.state.shared["herdsidian.vault"] = vault;
  const writes = recordShared(k);
  const m = await mountCard(k, dir);
  return { dir, host, k, m, writes };
}
const rgRuns = (s) => s.host.calls.execs.filter((c) => c.program === "rg" && !c.args.includes("--version"));
const reviewSpec = (s) => s.k.state.overlays.filter((o) => o.spec.mod === "sh-replace");

// ---------------------------------------------------------------- AC-D5-SRCH-1: the field and the new text ----------------------------------------------------------------

test("AC-D5-SRCH-1 the Replace button opens and closes a second field under Find; closed, Search is as before D5 and runs the same command", async () => {
  const s = await card();
  const { m, k } = s;
  const inputs = () => k.walk(m.tree).filter((n) => n.kind === "input").length;
  assert.equal(inputs(), 1, "closed: only the Find field");
  await m.search("needle", 2);
  assert.deepEqual(rgRuns(s).map((c) => c.args), [PRE_D5("needle")], "the closed command is the one of Wave C, item for item");
  m.press("replace-toggle");
  assert.equal(inputs(), 2, "open: Find and Replace");
  assert.ok(m.node("replace-review") && m.node("replace-undo-last"));
  assert.equal(k.room.fields.length, 2);
  m.press("replace-toggle");
  assert.equal(inputs(), 1, "closed again");
  assert.equal(m.node("replace-review"), null);
  await m.settle((x) => x.rows().length >= 2);
  await m.idle();
  for (const c of rgRuns(s).filter((c) => !c.args.some((a) => /^--replace/.test(a) || a === "-r"))) assert.deepEqual(c.args, PRE_D5("needle"), "every closed run is the old command");
  m.draw();
  assert.deepEqual(m.struck(), [], "closed: nothing struck");
  noStale(m);
});

test("AC-D5-SRCH-1 open: each Files hit shows the old text struck through and the new text beside it; typing in the field updates it; an empty field shows the old text struck only", async () => {
  const s = await card();
  const { m } = s;
  await m.search("needle", 2);
  m.press("replace-toggle");
  assert.ok(await m.settle((x) => x.struck().length >= 3), `struck: ${JSON.stringify(m.struck())}`);
  assert.deepEqual(m.struck().sort(), ["needle", "needle", "needle", "needle"], "all four matches, the old text only");
  assert.ok(!m.plain().includes("pin"));
  m.typeReplace("pin");
  assert.ok(await m.settle((x) => x.plain().filter((t) => t === "pin").length === 4), `new text beside each old one: ${JSON.stringify(m.plain())}`);
  assert.deepEqual(m.struck().sort(), ["needle", "needle", "needle", "needle"]);
  m.typeReplace("");
  assert.ok(await m.settle((x) => !x.plain().includes("pin")));
  assert.equal(m.struck().length, 4, "an empty field: old text struck, nothing beside it");
  noStale(m);
});

test("AC-D5-SRCH-1 the new text is the one ripgrep works out: groups, ${name}, $$ in a regex; `$` is a `$` in plain text", async () => {
  const s = await card({ files: { "m.txt": "write to ab@cd now\n" } });
  const { m } = s;
  await m.search("(?P<u>\\w+)@(?P<h>\\w+)", 0);
  m.press("toggle-regex");
  await m.settle((x) => x.rows().length === 1);
  m.press("replace-toggle");
  m.typeReplace("$h:${u} costs $$5 ($1)");
  assert.ok(await m.settle((x) => x.plain().includes("cd:ab costs $5 (ab)")), `regex: ${JSON.stringify(m.plain())}`);
  assert.deepEqual(m.struck(), ["ab@cd"]);
  m.press("toggle-regex");
  m.type("ab@cd");
  m.typeReplace("a$1b $$ ${x}");
  assert.ok(await m.settle((x) => x.plain().includes("a$1b $$ ${x}")), `plain text keeps every $: ${JSON.stringify(m.plain())}`);
});

test("AC-D5-SRCH-1 Vault and Commits hits stay as they are (no struck text, no new text) while the field is open", async () => {
  const vault = scratch("vault");
  put(vault, "notes/n.md", "a needle in my notes\n");
  const s = await card({ files: { "a.js": "needle\n" }, prefs: { scopes: ["files", "vault", "commits"] }, vault });
  execFileSync("git", ["-C", s.dir, "init", "-q"]);
  execFileSync("git", ["-C", s.dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "needle fix"]);
  const { m } = s;
  await m.search("needle", 1);
  await m.settle((x) => x.rows().length >= 3);
  assert.equal(m.rows().length, 3, "a Files hit, a Vault hit and a Commits hit");
  m.press("replace-toggle");
  m.typeReplace("pin");
  await m.settle((x) => x.struck().length === 1);
  await m.quiet(6);
  assert.deepEqual(m.struck(), ["needle"], "only the Files hit is struck");
  assert.equal(m.plain().filter((t) => t === "pin").length, 1, "and only it has a new text");
  const vaultRow = m.rows().find((r) => m.k.texts(r).join("").includes("in my notes"));
  assert.ok(vaultRow && !m.k.walk(vaultRow).some((n) => m.k.callsOf(n, "line_through").length), "the Vault row is as before");
  const commitRow = m.rows().find((r) => m.k.texts(r).join("").includes("needle fix"));
  assert.ok(commitRow && !m.k.walk(commitRow).some((n) => m.k.callsOf(n, "line_through").length), "the Commits row is as before");
});

// ---------------------------------------------------------------- AC-D5-SRCH-2: Review ----------------------------------------------------------------

test("AC-D5-SRCH-2 Review is disabled with its reason: no query, no Files hit, Files scope off; a press does nothing", async () => {
  const s = await card();
  const { m, k } = s;
  m.press("replace-toggle");
  assert.match(m.tooltip("replace-review"), /\S/, "no query: a reason");
  assert.ok(m.dim("replace-review"), "no query: dimmed");
  m.press("replace-review");
  assert.deepEqual(reviewSpec(s), []);
  await m.search("zzznotthere", 0);
  await m.settle(() => m.said("No results"));
  assert.match(m.tooltip("replace-review"), /\S/, "no Files hit: a reason");
  assert.ok(m.dim("replace-review"), "no Files hit: dimmed");
  m.press("replace-review");
  assert.deepEqual(reviewSpec(s), []);
  const t = await card({ prefs: { scopes: ["vault"] }, vault: scratch("v2") });
  t.m.press("replace-toggle");
  t.m.type("needle");
  await t.m.quiet(8);
  assert.match(t.m.tooltip("replace-review"), /\S/, "Files scope off: a reason");
  assert.ok(t.m.dim("replace-review"), "Files scope off: dimmed");
  t.m.press("replace-review");
  assert.deepEqual(reviewSpec(t), []);
  assert.equal(k.state.overlays.length, 0);
});

test("AC-D5-SRCH-2 a remote space: \"Works on this Mac only\"; ripgrep missing: \"Needs ripgrep: brew install ripgrep\"", async () => {
  const remote = await card({ on: "devbox" });
  remote.m.press("replace-toggle");
  remote.m.type("needle");
  await remote.m.quiet(8);
  assert.ok(remote.m.tooltip("replace-review").includes("Works on this Mac only"), remote.m.tooltip("replace-review"));
  assert.ok(remote.m.dim("replace-review"));
  remote.m.press("replace-review");
  assert.deepEqual(reviewSpec(remote), []);
  const noRg = await card({ hostOpts: { missing: ["rg"] } });
  noRg.m.press("replace-toggle");
  await noRg.m.search("needle", 1);
  assert.ok(noRg.m.tooltip("replace-review").includes("Needs ripgrep: brew install ripgrep"), noRg.m.tooltip("replace-review"));
  assert.ok(noRg.m.dim("replace-review"));
  noRg.m.press("replace-review");
  assert.deepEqual(reviewSpec(noRg), []);
});

test("AC-D5-SRCH-2 Review opens the dialog with the contract: mod sh-replace, dialog, 880 x 620, the root, the query, the new text, the toggles and the folder", async () => {
  const s = await card({ files: { "a.js": "needle\n", "sub/b.js": "needle\n" } });
  const { m, k } = s;
  await m.search("needle", 2);
  m.press("replace-toggle");
  m.typeReplace("pin");
  await m.settle((x) => x.node("replace-review") && !x.dim("replace-review"));
  m.press("replace-review");
  assert.equal(reviewSpec(s).length, 1);
  assert.deepEqual(reviewSpec(s)[0].spec, {
    mod: "sh-replace", kind: "dialog", width: 880, height: 620,
    props: { replace: { root: s.dir, query: "needle", to: "pin", case: true, word: false, regex: false, folder: "", only: null } },
  });
  m.press("toggle-word");
  m.press("toggle-case");
  await m.idle();
  assert.ok(await m.settle((x) => x.groups().length === 2 && x.rows().length === 2), "both files are back after the run of the toggles");
  m.press("replace-review");
  const last = reviewSpec(s).at(-1).spec.props.replace;
  assert.equal(last.word, true);
  assert.equal(last.case, false);
  k.state.shared[OPEN] = { id: "f-1", at: Date.now(), module: "search", folder: join(s.dir, "sub") };
  m.draw();
  await m.idle();
  assert.ok(await m.settle((x) => x.groups().length === 1 && x.rows().length === 1), "only sub/b.js is left");
  m.press("replace-review");
  assert.equal(reviewSpec(s).at(-1).spec.props.replace.folder, "sub");
  noStale(m);
});

test("AC-D5-SRCH-2 the menu of a Files hit gets \"Replace this match…\" and that of a group \"Replace in this file…\" only while the field is open; Vault hits get neither", async () => {
  const vault = scratch("vault2");
  put(vault, "n.md", "needle in a note\n");
  const s = await card({ prefs: { scopes: ["files", "vault"] }, vault });
  const { m, k } = s;
  await m.search("needle", 3);
  const hitMenu = async () => { m.right(m.rows().find((r) => k.texts(r).join("").includes("// needle here"))); return m.popup(); };
  const groupMenu = async () => { m.right(m.groups().find((g) => k.texts(g).includes("b.js"))); return m.popup(); };
  const vaultMenu = async () => { m.right(m.rows().find((r) => k.texts(r).join("").includes("in a note"))); return m.popup(); };
  assert.ok(!(await hitMenu()).items.some((i) => /replace/i.test(i.label)), "closed: no Replace row");
  assert.ok(!(await groupMenu()).items.some((i) => /replace/i.test(i.label)));
  m.press("replace-toggle");
  await m.settle((x) => x.rows().length >= 3);
  const hm = await hitMenu();
  const row = hm.items.find((i) => i.label === "Replace this match…");
  assert.ok(row && !row.disabled, JSON.stringify(hm.items));
  const gm = await groupMenu();
  assert.ok(gm.items.some((i) => i.label === "Replace in this file…" && !i.disabled), JSON.stringify(gm.items));
  assert.ok(!(await vaultMenu()).items.some((i) => /replace/i.test(i.label)), "a Vault hit is not replaced");
});

test("AC-D5-SRCH-2 \"Replace this match…\" opens the review for that match only (the start is a UTF-16 offset in the WHOLE line, even for a line Search cuts); \"Replace in this file…\" for that file", async () => {
  const long = `${"x".repeat(400)}needle tail`;
  const s = await card({ files: { "a.js": "one needle\n", "b.js": `${long}\n`, "c.js": "\u{1F600} needle\n" } });
  const { m, k } = s;
  await m.search("needle", 3);
  m.press("replace-toggle");
  m.typeReplace("pin");
  await m.settle((x) => x.rows().length >= 3);
  const press = async (rowNode, id) => {
    m.right(rowNode);
    const pop = await m.popup();
    k.state.overlays.length = 0;
    const node = pop.node(`menu-${id}`);
    assert.ok(node, `row menu-${id}; items ${JSON.stringify(pop.items.map((i) => i.id))}`);
    m.pressNode(node, {});
    assert.ok(await m.settle(() => m.dialogSpec()), `the dialog opened for ${id}`);
    return m.dialogSpec().spec;
  };
  const rowOf = (text) => m.rows().find((r) => k.texts(r).join("").includes(text));
  const base = { root: s.dir, query: "needle", to: "pin", case: true, word: false, regex: false, folder: "" };
  const a = await press(rowOf("one needle"), "replace-match");
  assert.deepEqual(a, { mod: "sh-replace", kind: "dialog", width: 880, height: 620, props: { replace: { ...base, only: { path: "a.js", line: 1, start: 4 } } } });
  const b = await press(rowOf("needle tail"), "replace-match");
  assert.deepEqual(b.props.replace.only, { path: "b.js", line: 1, start: 400 }, "not the position inside the 300 characters Search shows");
  const c = await press(rowOf("\u{1F600}"), "replace-match");
  assert.deepEqual(c.props.replace.only, { path: "c.js", line: 1, start: 3 }, "emoji before the match count two units");
  const group = await press(m.groups().find((g) => k.texts(g).includes("c.js")), "replace-file");
  assert.deepEqual(group.props.replace, { ...base, only: { path: "c.js" } });
  noStale(m);
});

// ---------------------------------------------------------------- the way back from Search, the outcome, and what is never stored ----------------------------------------------------------------

test("AC-D5-UNDO-1 + AC-D5-OUT-1 end to end: Review, Replace, Search runs again by itself and the hits are gone; \"Undo last replace…\" works after the dialog was closed, and Search runs again", async () => {
  const s = await card({ files: { "a.js": "needle one\n", "sub/b.js": "x needle\n" } });
  const { m, k, host } = s;
  await m.search("needle", 2);
  m.press("replace-toggle");
  m.typeReplace("pin");
  await m.settle((x) => x.node("replace-review") && !x.dim("replace-review"));
  m.press("replace-review");
  const d = await dialogOf(k, reviewSpec(s)[0]);
  assert.ok(await d.settle((x) => x.node("replace-run")));
  d.press("replace-run");
  assert.ok(await d.settle((x) => x.said(/Replaced 2 matches in 2 files/)), JSON.stringify(d.words()));
  const runs = rgRuns(s).length;
  assert.ok(await m.settle((x) => x.rows().length === 0 || x.said("No results")), "Search ran again: the old text is no longer found");
  assert.ok(rgRuns(s).length > runs - 1);
  assert.equal(readText(s.dir, "a.js"), "pin one\n");
  await d.close();
  d.press("replace-close");
  assert.ok(d.closedByIt());
  const before = world(s.dir);
  m.press("replace-undo-last");
  const spec = m.dialogSpec();
  assert.deepEqual(reviewSpec(s).at(-1).spec.props, { undo: true });
  const u = await dialogOf(k, spec);
  assert.ok(await u.settle((x) => x.node("replace-undo")), JSON.stringify(u.words()));
  assert.deepEqual(world(s.dir), before, "opening the way back writes nothing");
  u.press("replace-undo");
  // The undo writes one file after the other: wait for both.
  await u.settle(() => readText(s.dir, "a.js") === "needle one\n" && readText(s.dir, "sub/b.js") === "x needle\n");
  assert.equal(readText(s.dir, "a.js"), "needle one\n", "the file is back");
  assert.equal(readText(s.dir, "sub/b.js"), "x needle\n");
  assert.ok(await m.settle((x) => x.rows().length === 2), "Search ran again: the hits are back");
  assert.deepEqual(host.calls.writes.filter((w) => !w.done), []);
  noStale(m, d, u);
});

test("AC-D5-UNDO-2 no text of a file, query or replacement of a run reaches shared(): only the Search preferences it has today, the menu request and the sections", async () => {
  const s = await card({ files: { "a.js": "FILETEXT_Q1 needleQ7 here\n" } });
  const { m, k, writes } = s;
  await m.search("needleQ7", 1);
  m.press("replace-toggle");
  m.typeReplace("SECRETTO_Z9");
  await m.settle((x) => x.node("replace-review") && !x.dim("replace-review"));
  m.right(m.rows()[0]);
  const pop = await m.popup();
  m.pressNode(pop.node("menu-replace-match"), {});
  assert.ok(await m.settle(() => m.dialogSpec()));
  const d = await dialogOf(k, m.dialogSpec());
  assert.ok(await d.settle((x) => x.node("replace-run")));
  d.press("replace-run");
  assert.ok(await d.settle((x) => x.said(/Replaced 1 match/)));
  u: {
    m.press("replace-undo-last");
    const un = await dialogOf(k, m.dialogSpec());
    await un.settle((x) => x.node("replace-undo"));
    un.press("replace-undo");
    await un.settle(() => readText(s.dir, "a.js") === "FILETEXT_Q1 needleQ7 here\n");
    break u;
  }
  const all = JSON.stringify([...writes, ...Object.entries(k.state.shared)]);
  for (const secret of ["FILETEXT_Q1", "needleQ7", "SECRETTO_Z9", "FILETEXT"]) assert.ok(!all.includes(secret), `${secret} reached shared()`);
  assert.deepEqual([...new Set(writes.map(([key]) => key))].filter((key) => !/^slate-herdr\.(search|sections\.search|menu|menu\.done|open)$/.test(key)), [], "no other key");
});

test("AC-D5-WORDS-1 Search: every Replace control has a label or a tooltip; both fields have radius 4", async () => {
  const s = await card();
  const { m, k } = s;
  await m.search("needle", 2);
  m.press("replace-toggle");
  await m.settle((x) => x.node("replace-review"));
  for (const id of ["replace-toggle", "replace-review", "replace-undo-last"]) {
    const n = m.need(id);
    assert.ok(k.texts(n).some((t) => t.length > 1) || k.callsOf(n, "tooltip").length, `${id} has words`);
  }
  const boxes = k.walk(m.tree).filter((n) => k.callsOf(n, "rounded").some(([r]) => r === 4) && k.walk(n).some((x) => x.kind === "input"));
  assert.ok(boxes.length >= 2, `the Find and the Replace field boxes have radius 4 (${boxes.length})`);
});

// ---------------------------------------------------------------- AC-D5-SRCH-2 / UNDO-2: Search never writes ----------------------------------------------------------------

test("AC-D5-SRCH-2 sh-search writes nothing: no writeTextFile, no write program, over the whole Replace flow of the card; the source has no writeTextFile and imports nothing of sh-replace", async () => {
  const s = await card();
  const { m } = s;
  await m.search("needle", 2);
  m.press("replace-toggle");
  m.typeReplace("pin");
  await m.settle((x) => x.node("replace-review") && !x.dim("replace-review"));
  m.press("replace-review");
  m.press("replace-undo-last");
  const start = world(s.dir);
  await m.idle();
  assert.deepEqual(s.host.calls.writes, [], "the card never calls writeTextFile");
  assert.deepEqual(world(s.dir), start);
  assert.deepEqual(writeExecs(s.host), [], "only READ programs run");
  for (const c of s.host.calls.execs) assert.equal("on" in c.opts, false);
  for (const [file, n, line] of searchSources()) {
    assert.doesNotMatch(line, /\bwriteTextFile\b/, `${file}:${n}`);
    assert.doesNotMatch(line, /from\s+["'][^"']*sh-replace/, `${file}:${n}: Search does not import the writing mod`);
  }
});

test("AC-D5-UNDO-2 source scan of mods/sh-replace: it never stores anything (no setShared, no localStorage, no file API), reads only the unsaved key, and writeTextFile lives in main.js and replace-run.js only", () => {
  const dir = new URL("mods/sh-replace/", repo);
  const files = readdirSync(dir).filter((n) => n.endsWith(".js"));
  assert.ok(files.includes("main.js") && files.includes("replace-model.js") && files.includes("replace-run.js"), files.join());
  for (const name of files) {
    const lines = readFileSync(new URL(name, dir), "utf8").split("\n").map((l, i) => [i + 1, l.replace(/\/\*.*?\*\//g, "").replace(/^\s*(\/\/|\*|\/\*).*$/, "").replace(/\s\/\/.*$/, "")]);
    for (const [n, line] of lines) {
      const at = `${name}:${n}: ${line.trim()}`;
      assert.doesNotMatch(line, /\bsetShared\b|\blocalStorage\b|\bnode:fs\b|\bwriteFileSync\b|\bappendFile|\bglobalThis\.(?:localStorage)/, at);
      if (/\bshared\(/.test(line)) assert.match(line, /slate-herdr\.files\.unsaved|UNSAVED/, at);
      if (/\bwriteTextFile\b/.test(line)) assert.ok(["main.js", "replace-run.js"].includes(name), at);
    }
  }
  assert.equal(readFileSync(new URL("replace-model.js", dir), "utf8").includes('from "herdr"'), false, "the model is pure");
  assert.equal(readFileSync(new URL("replace-run.js", dir), "utf8").includes('from "herdr"'), false, "the run is pure: every host call goes through io");
});
