// Wave C Search, the model and the runs (task C1a): AC-SRCH-1 (footer), 2, 3, 4, 6, 7 (⇥ context), AC-C-SRCH-20 (stored toggles), 21 (scopes, groups,
// 500 cap), 22 (250 ms), 32 (context lines and words), 33 (toggle buttons), 35 (hit menu), 38 (only the last run is drawn).
// Contract fixed here for the code author (mods/sh-search/search-model.js is pure; search-io.js is the only file that calls exec, readTextFile, shared()):
//   PREFS_KEY "slate-herdr.search"; SCOPES ["files","vault","commits"]; DEBOUNCE_MS 250; SECTIONS_KEY "slate-herdr.sections.search";
//   SECTIONS = [{ id: "results", title: "Results", size: null, shown: true }] (no other row, no `collapsed` field)
//   readPrefs(raw) -> { v: 1, case, word, regex, scopes } (damaged input: all off, scopes ["files"]; unknown fields and scopes dropped; never empty; canonical order)
//   togglePref(prefs, "case"|"word"|"regex") -> prefs;  toggleScope(prefs, scope) -> { ok, prefs, reason }  (the last one on stays: "Keep one scope")
//   toggleButtons(prefs) -> [{ id, label, pressed }] (case "Match case", word "Whole word", regex "Regex")
//   scopePills(prefs) -> [{ id, label, pressed, disabled }] for Files, Vault, Commits only; disabled = "Keep one scope" on the last one on, else null
//   scopePlan({ scopes, place, vault }) -> { <scope on>: { run: true, root } | { run: false, text } }; place = { cwd, on }; remote = place.on != null
//   typed(typing, text) -> { typing, ticket, action: "wait" | "clear", wait }; isLatest(typing, ticket); newTyping() -> { seq: 0 }
//   runQueue() -> { ask(request), settle(id, result) }; ask -> { start: request } | { queued: true }; settle -> { draw, start } (null when none)
//   hitKey(hit); groupHits(hits) -> [{ scope, key, title, folder, path, count, hits }]; capHits({ files, vault, commits }, max = 500) -> { hits, capped, total }
//   capLine(capped, n); headerText(result | null); searchState({ ran, loading, error, hits }) -> { kind, text }; footerOf(engine) -> { hints, engine }
//   stepHit(hits, key, delta) -> key | null; contextLines(text, line, around = 2) -> [{ n, text, hit }]; commitLines(message) -> up to 4 body lines
//   contextView({ name, size, text, line }) -> { kind: "lines", lines } | { kind: "message", message }  (the words of Files' previewModel)
//   toggleExpand(open, key) -> open'; isExpanded(open, key); landContext(contexts, open, key, result) -> contexts'
//   sendPlan({ hit, root, agent, remote }) -> { ok: true, text, address, name, more: "" } | { ok: false, reason }   (tests/critical-search-send.test.js)
//   hitMenu({ hit, root, remote, agent, modules }) -> { items: [{ id, label, disabled, local }], texts, target }; groupMenu({ group, root }) -> { items, texts }
// search-io.js:
//   runScope({ scope, root, engine, prefs, query }) -> { ok: true, hits (each with `scope`), capped, cut } | { ok: false, text }
//     rg: exec("rg", rgArgs, { cwd: root, timeout: 10000 }); git: exec("git", ["-C", root, "rev-parse", "--is-inside-work-tree"]) once per root, then exec("git", gitGrepArgs, { timeout: 10000 })
//     commits: exec("git", commitArgs, { timeout: 10000 }); exit 1 = no hits; any other code = errorText; a reject = rejectText.
//   readPreview(abs) -> { path, size, text }: `/usr/bin/wc -c abs` first, then ONE readTextFile when size <= 1000000; text null when the file is gone.
//   readCommit(root, hash) -> { ok, text } through `git show`; a hash that is not 40 hex runs nothing.   vaultRoot() -> shared("herdsidian.vault") | shared("slate-herdr.vault") | null
import { test } from "node:test";
import assert from "node:assert/strict";
import { searchKit, rgJson, gitGrepOut, commitsOut, hashOf, hit, commitHit, EXEC_CAP } from "./support/search-kit.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const model = () => load("mods/sh-search/search-model.js");
const io = () => load("mods/sh-search/search-io.js");
const need = (m, name) => { assert.equal(typeof m[name], "function", `exports ${name}`); return m[name]; };
const persist = (v) => JSON.parse(JSON.stringify(v));
const DEFAULTS = { v: 1, case: false, word: false, regex: false, scopes: ["files"] };

// ---- AC-C-SRCH-20: toggles and scopes are stored; the query and the results are not ----

test("AC-C-SRCH-20 the key is slate-herdr.search; the first draw has every toggle off and only Files on", async () => {
  const m = await model();
  assert.equal(m.PREFS_KEY, "slate-herdr.search");
  assert.deepEqual(m.readPrefs(undefined), DEFAULTS);
  assert.deepEqual(m.SCOPES, ["files", "vault", "commits"]);
});

test("AC-C-SRCH-20 readPrefs keeps toggles and scopes through a JSON round trip (a restart) and drops everything else, the query and the results included", async () => {
  const { readPrefs } = await model();
  const stored = { v: 1, case: true, word: false, regex: true, scopes: ["vault", "files"] };
  assert.deepEqual(readPrefs(persist(stored)), { ...stored, scopes: ["files", "vault"] }, "canonical order Files, Vault, Commits");
  const dirty = readPrefs({ ...stored, query: "secret", results: [1, 2], hits: [], text: "x", scopes: ["files", "agents", "nope", 3, null] });
  assert.deepEqual(Object.keys(dirty).sort(), ["case", "regex", "scopes", "v", "word"]);
  assert.deepEqual(dirty.scopes, ["files"], "Agents and unknown scopes are dropped");
});

test("AC-C-SRCH-20 readPrefs: damaged, old and foreign input gives the defaults and never throws; scopes are never empty", async () => {
  const { readPrefs } = await model();
  const hostile = new Proxy({}, { get() { throw new Error("hostile"); }, has() { throw new Error("hostile"); }, ownKeys() { throw new Error("hostile"); } });
  const bad = [null, undefined, 0, NaN, "", "{", "x", true, [], [[]], {}, { v: 2, case: true }, { v: "1" }, { v: 1, case: "yes" }, { v: 1, scopes: "files" }, hostile];
  for (const [i, raw] of bad.entries()) {
    let got;
    assert.doesNotThrow(() => { got = readPrefs(raw); }, `case ${i}`);
    assert.equal(got.v, 1);
    for (const key of ["case", "word", "regex"]) assert.equal(typeof got[key], "boolean", `case ${i} ${key}`);
    assert.ok(Array.isArray(got.scopes) && got.scopes.length >= 1, `scopes of case ${i}`);
  }
  assert.deepEqual(readPrefs({ v: 1, case: true, scopes: [] }).scopes, ["files"]);
  assert.deepEqual(readPrefs({ v: 1, scopes: ["agents"] }).scopes, ["files"]);
  assert.deepEqual(readPrefs({ v: 2, case: true, scopes: ["vault"] }), DEFAULTS, "a newer version is not trusted");
});

test("AC-C-SRCH-20 togglePref flips one toggle and nothing else; the input is not changed", async () => {
  const { togglePref } = await model();
  const before = persist({ ...DEFAULTS, scopes: ["files", "commits"] });
  const frozen = Object.freeze({ ...before, scopes: Object.freeze([...before.scopes]) });
  const next = togglePref(frozen, "word");
  assert.deepEqual(next, { ...before, word: true });
  assert.deepEqual(togglePref(next, "word"), before);
  assert.deepEqual(togglePref(frozen, "regex"), { ...before, regex: true });
  assert.deepEqual(togglePref(frozen, "case"), { ...before, case: true });
  assert.deepEqual(togglePref(frozen, "scopes"), before, "an unknown toggle changes nothing");
});

// ---- AC-C-SRCH-21 and AC-SRCH-3: the scopes ----

test("AC-SRCH-3 the scope row is Files, Vault, Commits (no Agents); the toggles are Match case, Whole word, Regex", async () => {
  const { scopePills, toggleButtons, readPrefs } = await model();
  const prefs = readPrefs(undefined);
  assert.deepEqual(scopePills(prefs).map((p) => [p.id, p.label]), [["files", "Files"], ["vault", "Vault"], ["commits", "Commits"]]);
  assert.deepEqual(toggleButtons(prefs).map((b) => [b.id, b.label, b.pressed]), [["case", "Match case", false], ["word", "Whole word", false], ["regex", "Regex", false]]);
  assert.equal(toggleButtons({ ...prefs, word: true }).find((b) => b.id === "word").pressed, true);
});

test("AC-C-SRCH-21 the scope pills are a multiple choice: any mix, at least one stays on, the last one on is disabled with 'Keep one scope'", async () => {
  const { scopePills, toggleScope, readPrefs } = await model();
  let prefs = readPrefs(undefined);
  assert.deepEqual(scopePills(prefs).map((p) => [p.pressed, p.disabled]), [[true, "Keep one scope"], [false, null], [false, null]], "first draw: only Files on, and it is the last one");
  let r = toggleScope(prefs, "vault");
  assert.equal(r.ok, true);
  assert.deepEqual(r.prefs.scopes, ["files", "vault"]);
  assert.deepEqual(scopePills(r.prefs).map((p) => p.disabled), [null, null, null]);
  r = toggleScope(r.prefs, "commits");
  assert.deepEqual(r.prefs.scopes, ["files", "vault", "commits"], "canonical order after adding the last pill");
  r = toggleScope(r.prefs, "files");
  assert.deepEqual(r.prefs.scopes, ["vault", "commits"]);
  r = toggleScope(r.prefs, "vault");
  assert.deepEqual(r.prefs.scopes, ["commits"]);
  prefs = r.prefs;
  const refused = toggleScope(prefs, "commits");
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "Keep one scope");
  assert.deepEqual(refused.prefs.scopes, ["commits"], "the last one stays on");
  assert.equal(toggleScope(prefs, "agents").ok, false, "Agents is not a scope");
});

test("AC-C-SRCH-17 scopePlan: the Files and Commits scopes run in the folder of the place; a remote place says 'Works on this Mac only' and the Vault still runs", async () => {
  const { scopePlan } = await model();
  const all = ["files", "vault", "commits"];
  const local = scopePlan({ scopes: all, place: { cwd: "/work/proj", on: null }, vault: "/vaults/main" });
  assert.deepEqual(local, { files: { run: true, root: "/work/proj" }, vault: { run: true, root: "/vaults/main" }, commits: { run: true, root: "/work/proj" } });
  const remote = scopePlan({ scopes: all, place: { cwd: "/srv/app", on: "devbox" }, vault: "/vaults/main" });
  assert.deepEqual(remote.files, { run: false, text: "Works on this Mac only" });
  assert.deepEqual(remote.commits, { run: false, text: "Works on this Mac only" });
  assert.deepEqual(remote.vault, { run: true, root: "/vaults/main" });
});

test("AC-C-SRCH-17 scopePlan: only the scopes that are on appear; no vault folder or no space folder says so in words and runs nothing", async () => {
  const { scopePlan } = await model();
  assert.deepEqual(Object.keys(scopePlan({ scopes: ["vault"], place: { cwd: "/p", on: null }, vault: "/v" })), ["vault"]);
  for (const vault of [null, undefined, "", 0]) assert.deepEqual(scopePlan({ scopes: ["vault"], place: { cwd: "/p", on: null }, vault }).vault, { run: false, text: "No vault folder set" });
  for (const cwd of [null, undefined, ""]) {
    const plan = scopePlan({ scopes: ["files", "commits", "vault"], place: { cwd, on: null }, vault: "/v" });
    assert.deepEqual(plan.files, { run: false, text: "No folder for this space" });
    assert.deepEqual(plan.commits, { run: false, text: "No folder for this space" });
    assert.equal(plan.vault.run, true, "the vault does not need a space folder");
  }
  assert.deepEqual(scopePlan({ scopes: ["files"], place: null, vault: "/v" }).files, { run: false, text: "No folder for this space" });
});

// ---- AC-C-SRCH-22: 250 ms ----

test("AC-C-SRCH-22 typing waits 250 ms; only the newest ticket may run; an empty field clears with no run and cancels the pending one", async () => {
  const { typed, isLatest, newTyping, DEBOUNCE_MS } = await model();
  assert.equal(DEBOUNCE_MS, 250);
  let typing = newTyping();
  const a = typed(typing, "f"); typing = a.typing;
  const b = typed(typing, "fo"); typing = b.typing;
  const c = typed(typing, "foo"); typing = c.typing;
  for (const t of [a, b, c]) { assert.equal(t.action, "wait"); assert.equal(t.wait, 250); }
  assert.deepEqual([isLatest(typing, a.ticket), isLatest(typing, b.ticket), isLatest(typing, c.ticket)], [false, false, true]);
  const empty = typed(typing, ""); typing = empty.typing;
  assert.equal(empty.action, "clear");
  assert.equal(isLatest(typing, c.ticket), false, "the run that was waiting never starts");
  const blank = typed(typing, "   ");
  assert.equal(blank.action, "clear", "only spaces is empty");
});

test("AC-C-SRCH-22 with a fake clock: three keys 100 ms apart run once, 250 ms after the last one", async () => {
  const k = await searchKit();
  const { fakeClock } = await load("tests/support/search-kit.js");
  const { typed, isLatest, newTyping } = await model();
  const clock = fakeClock();
  const cx = clock.cx(k);
  const runs = [];
  let typing = newTyping();
  // The handler's task starts a turn after the key (cx.spawn); tick(0) lets it begin its sleep before the clock moves.
  const key = async (text) => {
    const t = typed(typing, text);
    typing = t.typing;
    if (t.action === "wait") cx.spawn(async (c) => { await c.sleep(t.wait); if (isLatest(typing, t.ticket)) runs.push([clock.now(), text]); });
    await clock.tick(0);
  };
  await key("f"); await clock.tick(100); await key("fo"); await clock.tick(100); await key("foo");
  await clock.tick(249);
  assert.deepEqual(runs, [], "249 ms after the last key: not yet");
  await clock.tick(1);
  assert.deepEqual(runs, [[450, "foo"]]);
});

// ---- AC-C-SRCH-38: only the last run is drawn ----

test("AC-C-SRCH-38 runQueue: one run at a time; the newest request waits in one slot and replaces an older waiting one; an old result is never drawn", async () => {
  const { runQueue } = await model();
  const q = runQueue();
  assert.deepEqual(q.ask({ id: 1, query: "a" }), { start: { id: 1, query: "a" } });
  assert.deepEqual(q.ask({ id: 2, query: "ab" }), { queued: true });
  assert.deepEqual(q.ask({ id: 3, query: "abc" }), { queued: true });
  const first = q.settle(1, "result-a");
  assert.equal(first.draw, null, "a newer request was asked: the answer for 'a' is dropped");
  assert.deepEqual(first.start, { id: 3, query: "abc" }, "request 2 was replaced by 3");
  const last = q.settle(3, "result-abc");
  assert.equal(last.draw, "result-abc");
  assert.equal(last.start, null);
});

test("AC-C-SRCH-38 runQueue: a run with nothing newer is drawn; after it the queue is idle and the next ask starts at once; an unknown id changes nothing", async () => {
  const { runQueue } = await model();
  const q = runQueue();
  q.ask({ id: 1 });
  assert.deepEqual(q.settle(1, "r1"), { draw: "r1", start: null });
  assert.deepEqual(q.ask({ id: 2 }), { start: { id: 2 } });
  assert.deepEqual(q.settle(99, "stray"), { draw: null, start: null });
  assert.deepEqual(q.settle(2, "r2"), { draw: "r2", start: null });
  assert.deepEqual(q.settle(2, "again"), { draw: null, start: null }, "an answer is used once");
});

test("AC-C-SRCH-38 ⇥ on hit A then on hit B: each expansion keeps the lines of its own hit; a late answer for a folded hit is dropped", async () => {
  const { hitKey, toggleExpand, isExpanded, landContext } = await model();
  const a = hit("files", "src/a.js", 3), b = hit("files", "src/b.js", 8);
  assert.notEqual(hitKey(a), hitKey(b));
  assert.equal(hitKey(a), hitKey(hit("files", "src/a.js", 3, "other text")), "the key does not depend on the text");
  assert.notEqual(hitKey(a), hitKey(hit("files", "src/a.js", 4)));
  assert.notEqual(hitKey(hit("files", "x.md", 1)), hitKey(hit("vault", "x.md", 1)));
  let open = toggleExpand([], hitKey(a));
  open = toggleExpand(open, hitKey(b));
  assert.ok(isExpanded(open, hitKey(a)) && isExpanded(open, hitKey(b)));
  let contexts = {};
  contexts = landContext(contexts, open, hitKey(b), { lines: "B lines" });
  contexts = landContext(contexts, open, hitKey(a), { lines: "A lines" });
  assert.deepEqual(contexts[hitKey(a)], { lines: "A lines" });
  assert.deepEqual(contexts[hitKey(b)], { lines: "B lines" });
  const folded = toggleExpand(open, hitKey(a));
  assert.equal(isExpanded(folded, hitKey(a)), false, "a second ⇥ folds it");
  assert.equal(isExpanded(folded, hitKey(b)), true);
  const late = landContext({}, folded, hitKey(a), { lines: "late" });
  assert.deepEqual(late, {}, "A was folded while its read was in flight: nothing lands");
});

// ---- AC-SRCH-4 and AC-C-SRCH-21: groups, the 500 cap, the header ----

test("AC-C-SRCH-21 groupHits: Files groups, then Vault groups (folder relative to the vault), then one Commits group; a group has its count", async () => {
  const { groupHits } = await model();
  const hits = [
    hit("vault", "Projects/Plan.md", 2), commitHit(1), hit("files", "src/a.js", 3), hit("files", "src/a.js", 9), hit("files", "b.md", 1),
    hit("vault", "Projects/Plan.md", 5), commitHit(2), hit("vault", "Top.md", 1),
  ];
  const groups = groupHits(hits);
  assert.deepEqual(groups.map((g) => [g.scope, g.key, g.title, g.folder, g.count]), [
    ["files", "files:src/a.js", "a.js", "src", 2],
    ["files", "files:b.md", "b.md", "", 1],
    ["vault", "vault:Projects/Plan.md", "Plan.md", "Projects", 2],
    ["vault", "vault:Top.md", "Top.md", "", 1],
    ["commits", "commits:", "Commits", "", 2],
  ]);
  assert.deepEqual(groups[0].hits.map((h) => h.line), [3, 9]);
  assert.deepEqual(groupHits([]), []);
});

test("AC-C-SRCH-21 capHits: 500 hits over all scopes together, taken in the order Files, Vault, Commits; the total before the cap is kept", async () => {
  const { capHits } = await model();
  const many = (scope, n) => Array.from({ length: n }, (_, i) => hit(scope, `${scope}${i}.txt`, 1));
  const r = capHits({ files: many("files", 300), vault: many("vault", 150), commits: Array.from({ length: 100 }, (_, i) => commitHit(i + 1)) });
  assert.equal(r.hits.length, 500);
  assert.equal(r.capped, true);
  assert.equal(r.total, 550);
  assert.deepEqual([...new Set(r.hits.map((h) => h.scope))], ["files", "vault", "commits"]);
  assert.equal(r.hits.filter((h) => h.scope === "commits").length, 50, "the Commits group is what is cut");
  const small = capHits({ files: many("files", 2), vault: [], commits: [] });
  assert.deepEqual([small.hits.length, small.capped, small.total], [2, false, 2]);
  const exact = capHits({ files: many("files", 500), vault: [], commits: [] });
  assert.equal(exact.capped, false);
  assert.equal(capHits({ files: many("files", 5), vault: many("vault", 5), commits: [] }, 3).hits.length, 3, "the limit is a parameter");
  assert.deepEqual(capHits({}).hits, [], "a missing scope is empty");
});

test("AC-SRCH-4 headerText: 'N results in N files'; nothing before the first run; the Showing line names the cap", async () => {
  const { headerText, capLine } = await model();
  assert.equal(headerText(null), "");
  assert.equal(headerText(undefined), "");
  assert.equal(headerText({ hits: [hit("files", "a.js", 1), hit("files", "a.js", 2), hit("files", "b.js", 1)] }), "3 results in 2 files");
  assert.equal(headerText({ hits: [hit("files", "a.js", 1)] }), "1 result in 1 file");
  assert.equal(headerText({ hits: [hit("files", "a.js", 1), hit("vault", "a.js", 1)] }), "2 results in 2 files", "the same name in two scopes is two files");
  assert.match(headerText({ hits: [] }), /\b0 results\b|No results/i);
  assert.equal(capLine(true, 500), "Showing the first 500 results");
  assert.equal(capLine(false, 12), "");
});

test("AC-SRCH-1 footerOf names the engine and the keys: rg, or git grep", async () => {
  const { footerOf } = await model();
  assert.equal(footerOf("rg").engine, "rg");
  assert.equal(footerOf("git").engine, "git grep");
  for (const engine of ["rg", "git"]) {
    const hints = footerOf(engine).hints.join(" ");
    for (const key of ["↵", "⇥", "⌘↵"]) assert.ok(hints.includes(key), `${engine}: ${key} in ${hints}`);
  }
});

test("AC-C-SRCH-21 searchState: the words of the states (§11.13): idle, loading, error, no results, ready", async () => {
  const { searchState } = await model();
  const some = [hit("files", "a.js", 1)];
  assert.deepEqual(searchState({ ran: false, loading: false, error: null, hits: [] }), { kind: "idle", text: "" });
  assert.deepEqual(searchState({ ran: false, loading: true, error: null, hits: [] }), { kind: "loading", text: "Loading…" });
  assert.deepEqual(searchState({ ran: true, loading: false, error: null, hits: [] }), { kind: "empty", text: "No results" });
  const failed = searchState({ ran: true, loading: false, error: "Invalid regular expression: x", hits: [] });
  assert.deepEqual([failed.kind, failed.text], ["error", "Invalid regular expression: x"]);
  assert.equal(searchState({ ran: true, loading: false, error: null, hits: some }).kind, "ready");
  assert.equal(searchState({ ran: true, loading: true, error: null, hits: some }).kind, "ready", "the rows stay while the next run loads");
});

// ---- selection ----

test("AC-C-SRCH-31 stepHit: ↓ selects the first hit when none is selected, ↑ and ↓ stop at the ends, an empty list gives null; a gone key starts again", async () => {
  const { stepHit, hitKey } = await model();
  const hits = [hit("files", "a.js", 1), hit("files", "a.js", 2), hit("vault", "n.md", 4)];
  const keys = hits.map(hitKey);
  assert.equal(stepHit(hits, null, 1), keys[0]);
  assert.equal(stepHit(hits, null, -1), keys[0], "nothing selected: ↑ lands on the first too");
  assert.equal(stepHit(hits, keys[0], 1), keys[1]);
  assert.equal(stepHit(hits, keys[1], 1), keys[2]);
  assert.equal(stepHit(hits, keys[2], 1), keys[2], "no wrap");
  assert.equal(stepHit(hits, keys[0], -1), keys[0], "no wrap");
  assert.equal(stepHit(hits, "files:gone.js:1", 1), keys[0]);
  assert.equal(stepHit([], null, 1), null);
});

// ---- AC-C-SRCH-32: context lines and the words ----

test("AC-C-SRCH-32 contextLines: 2 lines above and 2 below, the hit line marked; fewer at the start or the end; a trailing newline adds no line", async () => {
  const { contextLines } = await model();
  const text = "l1\nl2\nl3\nl4\nl5\nl6\nl7\n";
  assert.deepEqual(contextLines(text, 4, 2), [{ n: 2, text: "l2", hit: false }, { n: 3, text: "l3", hit: false }, { n: 4, text: "l4", hit: true }, { n: 5, text: "l5", hit: false }, { n: 6, text: "l6", hit: false }]);
  assert.deepEqual(contextLines(text, 1, 2).map((l) => l.n), [1, 2, 3]);
  assert.deepEqual(contextLines(text, 7, 2).map((l) => l.n), [5, 6, 7], "the last line is 7, not 8");
  assert.deepEqual(contextLines(text, 2).map((l) => l.n), [1, 2, 3, 4], "2 is the default");
  assert.deepEqual(contextLines("only", 1, 2), [{ n: 1, text: "only", hit: true }]);
  assert.deepEqual(contextLines(text, 99, 2), [], "a line past the end gives nothing");
  assert.deepEqual(contextLines(text, 0, 2), []);
  assert.deepEqual(contextLines("a\r\nb\r\nc", 2, 1).map((l) => l.text), ["a", "b", "c"], "CRLF is not shown");
});

test("AC-C-SRCH-32 commitLines: up to 4 more lines of the message after the subject, blank lines skipped", async () => {
  const { commitLines } = await model();
  const message = "Subject line\n\nBody one\nBody two\n\nBody three\nfour\nfive\nsix\n";
  assert.deepEqual(commitLines(message), ["Body one", "Body two", "Body three", "four"]);
  assert.deepEqual(commitLines("Only a subject\n"), []);
  assert.deepEqual(commitLines(""), []);
  assert.deepEqual(commitLines(null), []);
});

test("AC-C-SRCH-32 contextView: the file words are the Files words (Binary file, File too large to preview (N MB), This file is no longer available)", async () => {
  const { contextView } = await model();
  const { previewModel } = await load("mods/sh-files/files-model.js");
  const cases = [
    { name: "big.log", size: 2_400_000, text: null },
    { name: "x.bin", size: 10, text: "ab\0cd" },
    { name: "gone.txt", size: null, text: null },
    { name: "gone.txt", size: 0, text: null },
  ];
  for (const c of cases) {
    const expected = previewModel(c);
    assert.equal(expected.kind, "message");
    const got = contextView({ ...c, line: 1 });
    assert.deepEqual([got.kind, got.message], ["message", expected.message], c.name);
  }
  assert.equal(contextView({ name: "big.log", size: 2_400_000, text: null, line: 1 }).message, "File too large to preview (2.4 MB)");
  assert.equal(contextView({ name: "x.bin", size: 5, text: "ab\0", line: 1 }).message, "Binary file");
  assert.equal(contextView({ name: "g", size: 0, text: null, line: 1 }).message, "This file is no longer available");
  const ok = contextView({ name: "a.txt", size: 20, text: "a\nb\nc\nd\ne\n", line: 3 });
  assert.equal(ok.kind, "lines");
  assert.deepEqual(ok.lines.map((l) => l.n), [1, 2, 3, 4, 5]);
  assert.equal(contextView({ name: "a.txt", size: 1_000_000, text: "x\n", line: 1 }).kind, "lines", "1,000,000 bytes is still read (the limit is above it)");
});

// ---- AC-C-SRCH-35: the hit menu ----

const ROOT = "/work/proj";
const claude = { address: "t1", program: { key: "claude", name: "claude" } };
const MODULES = ["files", "search", "changes", "git", "vault"];
const ids = (menu) => menu.items.map((i) => i.id);

test("AC-C-SRCH-35 hitMenu for a Files hit: Open, Copy path, Copy relative path, Send to agent, in this order; Copy rows are local, Open and Send are requests", async () => {
  const { hitMenu } = await model();
  const menu = hitMenu({ hit: hit("files", "src/a.js", 12), root: ROOT, remote: false, agent: claude, modules: MODULES });
  assert.deepEqual(ids(menu), ["open", "copy-path", "copy-relative", "send"]);
  assert.deepEqual(menu.items.map((i) => i.label), ["Open", "Copy path", "Copy relative path", "Send to agent"]);
  assert.deepEqual(menu.items.map((i) => i.local), [false, true, true, false]);
  assert.deepEqual(menu.items.map((i) => i.disabled), [null, null, null, null]);
  assert.equal(menu.texts["copy-path"], "/work/proj/src/a.js");
  assert.equal(menu.texts["copy-relative"], "src/a.js");
  assert.deepEqual(menu.target, { scope: "files", path: "src/a.js", line: 12 });
});

test("AC-C-SRCH-35 hitMenu for a Vault hit: the paths use the vault root; relative text has no leading '/' or './'", async () => {
  const { hitMenu } = await model();
  const menu = hitMenu({ hit: hit("vault", "Projects/Plan.md", 3), root: "/vaults/main", remote: false, agent: claude, modules: MODULES });
  assert.deepEqual(ids(menu), ["open", "copy-path", "copy-relative", "send"]);
  assert.equal(menu.texts["copy-path"], "/vaults/main/Projects/Plan.md");
  assert.equal(menu.texts["copy-relative"], "Projects/Plan.md");
  assert.doesNotMatch(menu.texts["copy-relative"], /^(\/|\.\/)/);
  const { copyRelativeText } = await load("mods/sh-files/files-model.js");
  assert.equal(menu.texts["copy-relative"], copyRelativeText({ root: "/vaults/main", path: "/vaults/main/Projects/Plan.md" }), "the same text as the Files menu");
});

test("AC-C-SRCH-35 hitMenu for a Commits hit: Open, Copy hash (the full 40 hex), Send to agent", async () => {
  const { hitMenu } = await model();
  const c = commitHit(0xabcdef);
  const menu = hitMenu({ hit: c, root: ROOT, remote: false, agent: claude, modules: MODULES });
  assert.deepEqual(ids(menu), ["open", "copy-hash", "send"]);
  assert.deepEqual(menu.items.map((i) => [i.label, i.local]), [["Open", false], ["Copy hash", true], ["Send to agent", false]]);
  assert.equal(menu.texts["copy-hash"], c.hash);
  assert.match(menu.texts["copy-hash"], /^[0-9a-f]{40}$/);
  assert.deepEqual(menu.target, { scope: "commits", hash: c.hash });
});

test("AC-C-SRCH-30 AC-C-SRCH-35 Open is disabled with the reason when the target module is not in the layout", async () => {
  const { hitMenu } = await model();
  const open = (h, modules) => hitMenu({ hit: h, root: ROOT, remote: false, agent: claude, modules }).items.find((i) => i.id === "open");
  assert.equal(open(hit("files", "a.js", 1), ["search", "git", "vault"]).disabled, "Files is not in this layout");
  assert.equal(open(hit("vault", "a.md", 1), ["files", "search", "git"]).disabled, "Vault is not in this layout");
  assert.equal(open(commitHit(1), ["files", "search", "vault"]).disabled, "Git is not in this layout");
  assert.equal(open(hit("files", "a.js", 1), MODULES).disabled, null);
});

test("AC-C-SRCH-17 AC-C-SRCH-35 in a remote space Open and Send of a Files or Commits hit are disabled: 'Works on this Mac only'", async () => {
  const { hitMenu } = await model();
  for (const h of [hit("files", "a.js", 1), commitHit(3)]) {
    const menu = hitMenu({ hit: h, root: ROOT, remote: true, agent: claude, modules: MODULES });
    for (const id of ["open", "send"]) assert.equal(menu.items.find((i) => i.id === id).disabled, "Works on this Mac only", `${h.scope} ${id}`);
  }
});

test("AC-C-SRCH-36 AC-C-SRCH-35 the Send row is disabled with the same reason sendPlan gives (no agent; remote Vault: 'Vault paths are local to this Mac'); enabled otherwise", async () => {
  const { hitMenu, sendPlan } = await model();
  const send = (args) => hitMenu({ root: ROOT, modules: MODULES, ...args }).items.find((i) => i.id === "send");
  const files = hit("files", "a.js", 1), vault = hit("vault", "n.md", 2), c = commitHit(9);
  for (const h of [files, vault, c]) {
    assert.equal(send({ hit: h, remote: false, agent: claude }).disabled, null, `${h.scope} with an agent`);
    const none = send({ hit: h, remote: false, agent: null });
    assert.equal(none.disabled, sendPlan({ hit: h, root: ROOT, agent: null, remote: false }).reason);
    assert.match(none.disabled, /agent/i);
  }
  assert.equal(send({ hit: vault, remote: true, agent: claude }).disabled, "Vault paths are local to this Mac");
  assert.equal(send({ hit: files, remote: true, agent: claude }).disabled, "Works on this Mac only");
});

test("AC-C-SRCH-35 groupMenu: a Files or Vault group header has Copy path and Copy relative path only; a Commits group has no menu", async () => {
  const { groupMenu, groupHits } = await model();
  const [files, vault, commits] = groupHits([hit("files", "src/a.js", 1), hit("vault", "Projects/Plan.md", 1), commitHit(1)]);
  const f = groupMenu({ group: files, root: ROOT });
  assert.deepEqual(ids(f), ["copy-path", "copy-relative"]);
  assert.deepEqual(f.items.map((i) => i.local), [true, true]);
  assert.deepEqual(f.texts, { "copy-path": "/work/proj/src/a.js", "copy-relative": "src/a.js" });
  const v = groupMenu({ group: vault, root: "/vaults/main" });
  assert.deepEqual(v.texts, { "copy-path": "/vaults/main/Projects/Plan.md", "copy-relative": "Projects/Plan.md" });
  assert.deepEqual(groupMenu({ group: commits, root: ROOT }).items, []);
});

// ---- the runs (search-io.js) with a host that behaves as Herdr does ----

const PREFS = { case: false, word: false, regex: false };
const fresh = (() => { let n = 0; return (name = "proj") => `/runs/${name}-${++n}`; })();

test("AC-SRCH-1 runScope with rg: one exec of rg in the folder with a 10 s timeout; hits are Files hits with paths relative to the folder", async () => {
  const k = await searchKit();
  const dir = fresh();
  k.host.install("rg", () => ({ stdout: rgJson([{ path: "src/a.js", line: 3, text: "let foo = 1", match: "foo" }]) }));
  const { runScope } = await io();
  const { rgArgs } = await load("mods/sh-search/search.js");
  const r = await runScope({ scope: "files", root: dir, engine: "rg", prefs: PREFS, query: "foo" });
  assert.equal(r.ok, true);
  assert.deepEqual(r.hits.map((h) => [h.scope, h.path, h.line, h.text]), [["files", "src/a.js", 3, "let foo = 1"]]);
  assert.deepEqual(k.host.calls.map((c) => [c.program, c.args, c.opts]), [["rg", rgArgs({ ...PREFS, query: "foo", vault: false }), { cwd: dir, timeout: 10000 }]]);
});

test("AC-SRCH-1 runScope: exit 1 is no results, not an error; the Vault scope runs rg in the vault folder with the *.md filter and gives Vault hits", async () => {
  const k = await searchKit();
  const vault = fresh("vault");
  const { runScope } = await io();
  k.host.install("rg", () => ({ code: 1, stdout: "" }));
  assert.deepEqual(await runScope({ scope: "files", root: fresh(), engine: "rg", prefs: PREFS, query: "zzz" }), { ok: true, hits: [], capped: false, cut: false });
  k.host.install("rg", () => ({ stdout: rgJson([{ path: "Projects/Plan.md", line: 2, text: "note foo", match: "foo" }]) }));
  const r = await runScope({ scope: "vault", root: vault, engine: "rg", prefs: PREFS, query: "foo" });
  assert.deepEqual(r.hits.map((h) => [h.scope, h.path]), [["vault", "Projects/Plan.md"]]);
  const call = k.host.calls.at(-1);
  assert.equal(call.opts.cwd, vault);
  assert.ok(call.args.some((a, i) => a === "-g" && call.args[i + 1] === "*.md"));
});

test("AC-SRCH-6 runScope: an invalid regex is code 2 (rg) and 128 (git grep): the result says it in words and the call does not throw", async () => {
  const k = await searchKit();
  const { runScope } = await io();
  const prefs = { ...PREFS, regex: true };
  k.host.install("rg", () => ({ code: 2, stderr: "regex parse error:\n    (\n    ^\nerror: unclosed group\n" }));
  const rg = await runScope({ scope: "files", root: fresh(), engine: "rg", prefs, query: "(" });
  assert.equal(rg.ok, false);
  assert.match(rg.text, /^Invalid regular expression: /);
  assert.match(rg.text, /unclosed group/);
  k.host.install("git", (args) => (args.includes("rev-parse") ? { stdout: "true\n" } : { code: 128, stderr: "fatal: command line, '(': Unmatched ( or \\(\n" }));
  const git = await runScope({ scope: "files", root: fresh(), engine: "git", prefs, query: "(" });
  assert.equal(git.ok, false);
  assert.match(git.text, /^Invalid regular expression: /);
});

test("AC-SRCH-1 runScope with git grep: rev-parse once per folder, --untracked in a repo, --no-index outside one; no -m (old git has none)", async () => {
  const k = await searchKit();
  const { runScope } = await io();
  const repo = fresh("repo"), plain = fresh("plain");
  k.host.install("git", (args) => {
    if (args.includes("rev-parse")) return args[args.indexOf("-C") + 1] === repo ? { stdout: "true\n" } : { code: 128, stderr: "fatal: not a git repository\n" };
    return { stdout: gitGrepOut([{ path: "a.txt", line: 1, text: "foo", match: "foo" }]) };
  });
  const a = await runScope({ scope: "files", root: repo, engine: "git", prefs: PREFS, query: "foo" });
  const b = await runScope({ scope: "files", root: plain, engine: "git", prefs: PREFS, query: "foo" });
  assert.deepEqual([a.ok, b.ok], [true, true]);
  assert.deepEqual(a.hits.map((h) => [h.scope, h.path, h.line]), [["files", "a.txt", 1]]);
  const grep = (root) => k.host.of("git").find((c) => k.host.gitRoot(c) === root && c.args.includes("grep")).args;
  assert.ok(grep(repo).includes("--untracked") && !grep(repo).includes("--no-index"));
  assert.ok(grep(plain).includes("--no-index") && !grep(plain).includes("--untracked"));
  assert.equal(grep(repo).includes("-m"), false);
  await runScope({ scope: "files", root: repo, engine: "git", prefs: PREFS, query: "bar" });
  assert.equal(k.host.of("git").filter((c) => c.args.includes("rev-parse") && k.host.gitRoot(c) === repo).length, 1, "the answer is kept per folder");
  assert.ok(k.host.of("git").every((c) => c.opts.timeout === 10000 || c.args.includes("rev-parse")), "a 10 s timeout on the searches");
});

test("AC-C-SRCH-21 runScope for Commits: git log with --grep, Commits hits, Whole word is filtered in JS", async () => {
  const k = await searchKit();
  const { runScope } = await io();
  const dir = fresh();
  k.host.install("git", () => ({ stdout: commitsOut([{ hash: hashOf(1), subject: "Fix bug" }, { hash: hashOf(2), subject: "Prefix it" }]) }));
  const plain = await runScope({ scope: "commits", root: dir, engine: "rg", prefs: PREFS, query: "fix" });
  assert.deepEqual(plain.hits.map((h) => [h.scope, h.hash, h.text]), [["commits", hashOf(1), "Fix bug"], ["commits", hashOf(2), "Prefix it"]]);
  const word = await runScope({ scope: "commits", root: dir, engine: "rg", prefs: { ...PREFS, word: true }, query: "fix" });
  assert.deepEqual(word.hits.map((h) => h.hash), [hashOf(1)]);
  assert.ok(k.host.of("git").every((c) => k.host.gitRoot(c) === dir && k.host.gitSub(c) === "log" && c.args.includes("--grep=fix")));
});

test("AC-SRCH-6 runScope: a timeout, a missing program and a cut are words and flags, never a throw (P-C-2)", async () => {
  const k = await searchKit();
  const { runScope } = await io();
  k.host.install("rg", () => ({ timeout: true }));
  const slow = await runScope({ scope: "files", root: fresh(), engine: "rg", prefs: PREFS, query: "foo" });
  assert.equal(slow.ok, false);
  assert.match(slow.text, /^Search took too long/);
  assert.equal(k.host.calls.at(-1).opts.timeout, 10000);
  k.host.remove("rg");
  const gone = await runScope({ scope: "files", root: fresh(), engine: "rg", prefs: PREFS, query: "foo" });
  assert.equal(gone.ok, false);
  assert.match(gone.text, /^Search could not start: /);
  const lines = rgJson([{ path: "a.txt", line: 1, text: "foo", match: "foo" }, { path: "b.txt", line: 1, text: "foo", match: "foo" }]).split("\n").filter(Boolean);
  k.host.install("rg", () => ({ stdout: `${lines.slice(0, 5).join("\n")}\n`.padEnd(EXEC_CAP + 1000, " ") }));
  const big = await runScope({ scope: "files", root: fresh(), engine: "rg", prefs: PREFS, query: "foo" });
  assert.equal(big.ok, true);
  assert.equal(big.cut, true, "the host cut the output at 8 MiB without a word; the length says so");
  assert.ok(big.hits.length >= 1);
});

test("AC-C-SRCH-22 runScope: an empty or blank query runs nothing (an empty pattern would match every line)", async () => {
  const k = await searchKit();
  const { runScope } = await io();
  for (const query of ["", "   ", "\n", null, undefined]) {
    for (const scope of ["files", "vault", "commits"]) {
      const r = await runScope({ scope, root: fresh(), engine: "rg", prefs: PREFS, query });
      assert.deepEqual([r.ok, r.hits], [true, []], `${scope} ${JSON.stringify(query)}`);
    }
  }
  assert.deepEqual(k.host.calls, []);
});

// ---- the ⇥ reads ----

test("AC-C-SRCH-32 readPreview: the size first (/usr/bin/wc -c), then one readTextFile; a file over 1,000,000 bytes is not read", async () => {
  const k = await searchKit();
  const { readPreview } = await io();
  k.files["/p/a.txt"] = "one\ntwo\n";
  const r = await readPreview("/p/a.txt");
  assert.deepEqual([r.path, r.size, r.text], ["/p/a.txt", 8, "one\ntwo\n"]);
  assert.deepEqual(k.host.calls.map((c) => [c.program, c.args]), [["/usr/bin/wc", ["-c", "/p/a.txt"]]]);
  assert.deepEqual(k.counts.reads, ["/p/a.txt"]);
  k.counts.reads.length = 0;
  k.files["/p/big.log"] = "x".repeat(1_000_001);
  const big = await readPreview("/p/big.log");
  assert.equal(big.size, 1_000_001);
  assert.equal(big.text, null);
  assert.deepEqual(k.counts.reads, [], "no readTextFile for a file above the limit");
});

test("AC-C-SRCH-32 readPreview: a file that is gone gives text null (wc says code 1, readTextFile says null), never a throw; two reads in flight keep their own paths", async () => {
  const k = await searchKit();
  const { readPreview } = await io();
  const gone = await readPreview("/p/missing.txt");
  assert.equal(gone.text, null);
  assert.equal(gone.path, "/p/missing.txt");
  k.files["/p/a.txt"] = "AAA\n";
  k.files["/p/b.txt"] = "BBB\n";
  const gate = k.host.gate();
  const wc = k.host.of("/usr/bin/wc").length;
  k.host.install("/usr/bin/wc", (args) => (args[1] === "/p/a.txt" ? gate.promise : { stdout: `4 ${args[1]}\n` }));
  const slowA = readPreview("/p/a.txt");
  const fastB = readPreview("/p/b.txt");
  const b = await fastB;
  gate.open({ stdout: "4 /p/a.txt\n" });
  const a = await slowA;
  assert.deepEqual([a.path, a.text], ["/p/a.txt", "AAA\n"]);
  assert.deepEqual([b.path, b.text], ["/p/b.txt", "BBB\n"]);
  assert.ok(k.host.of("/usr/bin/wc").length > wc);
});

test("AC-C-SRCH-32 readCommit: git show of a valid hash gives the message; a hash that is not 40 hex runs nothing", async () => {
  const k = await searchKit();
  const { readCommit } = await io();
  const dir = fresh();
  k.host.install("git", () => ({ stdout: "Subject\n\nBody one\nBody two\n" }));
  const r = await readCommit(dir, hashOf(77));
  assert.deepEqual([r.ok, r.text], [true, "Subject\n\nBody one\nBody two\n"]);
  assert.equal(k.host.calls.length, 1);
  assert.equal(k.host.gitRoot(k.host.calls[0]), dir);
  assert.deepEqual(k.host.calls[0].args.slice(k.host.calls[0].args.indexOf("show")), ["show", "-s", "--no-color", "--format=%B", hashOf(77)]);
  const before = k.host.calls.length;
  for (const bad of ["--output=/tmp/x", "HEAD", "", `${hashOf(1)}\n`]) assert.equal((await readCommit(dir, bad)).ok, false);
  assert.equal(k.host.calls.length, before);
});

test("AC-C-SRCH-17 vaultRoot reads shared('herdsidian.vault'), never the Vault module's own localStorage (its shared pick: tests/search-vault-pick.test.js)", async () => {
  const k = await searchKit();
  const { vaultRoot } = await io();
  assert.equal(vaultRoot(), null);
  globalThis.localStorage.setItem("sh-vault.vault", "/own/pick");
  assert.equal(vaultRoot(), null);
  k.state.shared["herdsidian.vault"] = "/vaults/main";
  assert.equal(vaultRoot(), "/vaults/main");
  for (const bad of ["", 7, {}, null]) { k.state.shared["herdsidian.vault"] = bad; assert.equal(vaultRoot(), null, JSON.stringify(bad)); }
  globalThis.localStorage.removeItem("sh-vault.vault");
});
