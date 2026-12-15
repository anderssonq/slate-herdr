// Wave C Search, the pure engine layer (task C1a): AC-SRCH-1 (engine), AC-SRCH-2 (toggles -> arguments), AC-SRCH-6 (errors in words),
// the parser caps of ADR-0013 (100 hits per file, 500 in total, 300 characters per line), cut detection (P-C-2), byte offsets (H2).
// Contract fixed here for the code author (mods/sh-search/search.js is pure: no herdr, gpui-kit or gpui-base import):
//   engineOf(outcome) -> "rg" | "git"        outcome = the resolved exec result of `rg --version` ({ code }) or null/undefined when exec rejected.
//   rgArgs({ query, case, word, regex, vault }) -> argv (no program name):
//     ["--json", "--max-count", "100", "--max-filesize", "1M", case ? "-s" : "-i", word && "-w", !regex && "-F", vault && "-g" "*.md", "-e", query, "--", "."]
//   gitGrepArgs({ root, query, case, word, regex, vault, repo }) -> argv:
//     ["-C", root, "grep", repo ? "--untracked" : "--no-index", "-n", "--column", "-I", "--no-color", "--null", !case && "-i", word && "-w",
//      regex ? "-E" : "-F", "-e", query, "--", vault && "*.md"]
//   commitArgs({ root, query, case, regex }) -> ["-C", root, "log", "--no-color", "-n", "500", "--format=%H%x00%s%x00%an%x00%ar%x1e", !case && "-i",
//     regex ? "-E" : "-F", "--grep=" + query, "--"]       (Whole word is a JS filter in parseCommits, not an argument)
//   showArgs({ root, hash }) -> ["-C", root, "show", "-s", "--no-color", "--format=%B", hash] | null when hash is not /^[0-9a-f]{40}$/
//   parseRg(stdout) / parseGitGrep(stdout, { query, case, word, regex }) / parseCommits(stdout, { query, case, word })
//     -> { hits, capped, cut }   capped: a cap dropped hits; cut: stdout.length >= 8388608 (the last line is dropped, never thrown)
//     file hit { path (no "./"), line, text (no newline, at most 300 characters, holds the first match), marks: [{ start, end }] (UTF-16) }
//     commit hit { hash, text (the subject), author, age, marks: [] }
//   parseSize(wcOutput) -> bytes | null
//   errorText(engine, code, stderr, regex = true) -> null for code 0 and 1; else words: "Invalid regular expression: <reason>" when regex is on and the
//     code is the engine's regex code (rg 2, git grep 128); else "Search failed: <reason>"
//   rejectText(error) -> "Search took too long" (timeout) | "Search could not start: <reason>"
//   search-io.js detectEngine() -> "rg" | "git": exec("rg", ["--version"], { timeout: 3000 }); asks every time (the cache is main.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { searchKit, gitSub, rgJson, gitGrepOut, commitsOut, hashOf, EXEC_CAP } from "./support/search-kit.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const search = () => load("mods/sh-search/search.js");
const need = (m, name) => { assert.equal(typeof m[name], "function", `search.js exports ${name}`); return m[name]; };
const OFF = { query: "foo", case: false, word: false, regex: false, vault: false };
const has = (args, ...seq) => args.some((_, i) => seq.every((s, j) => args[i + j] === s));

// ---- AC-SRCH-1: the engine ----

test("AC-SRCH-1 engineOf: rg when `rg --version` resolved with code 0; git grep for anything else", async () => {
  const engineOf = need(await search(), "engineOf");
  assert.equal(engineOf({ code: 0, stdout: "ripgrep 15.2.0", stderr: "" }), "rg");
  for (const outcome of [{ code: 1 }, { code: 127 }, { code: 2, stderr: "x" }, null, undefined]) assert.equal(engineOf(outcome), "git", JSON.stringify(outcome));
});

test("AC-SRCH-1 detectEngine asks `rg --version` (3 s) and answers rg when it runs", async () => {
  const k = await searchKit();
  k.host.install("rg", () => ({ stdout: "ripgrep 15.2.0\n", code: 0 }));
  const { detectEngine } = await load("mods/sh-search/search-io.js");
  assert.equal(await detectEngine(), "rg");
  assert.deepEqual(k.host.calls.map((c) => [c.program, c.args, c.opts.timeout]), [["rg", ["--version"], 3000]]);
});

test("AC-SRCH-1 detectEngine falls back to git grep when rg is not installed (the real reject text) or exits nonzero, and never throws", async () => {
  const k = await searchKit();
  k.host.remove("rg");
  const { detectEngine } = await load("mods/sh-search/search-io.js");
  assert.equal(await detectEngine(), "git", "exec rejected: cannot run rg");
  k.host.install("rg", () => ({ code: 127, stderr: "rg: command not found" }));
  assert.equal(await detectEngine(), "git", "exec resolved with a nonzero code");
  k.host.install("rg", () => ({ timeout: true }));
  assert.equal(await detectEngine(), "git", "exec timed out");
});

// ---- AC-SRCH-2: toggles -> arguments, both engines ----

test("AC-SRCH-2 rgArgs: the base is --json, 100 hits per file, files under 1 MB, case-insensitive, fixed string; the query ends the list", async () => {
  const rgArgs = need(await search(), "rgArgs");
  const a = rgArgs(OFF);
  assert.ok(a.includes("--json") && has(a, "--max-count", "100") && has(a, "--max-filesize", "1M"));
  assert.ok(a.includes("-i") && a.includes("-F"));
  for (const flag of ["-s", "-w", "-g"]) assert.equal(a.includes(flag), false, flag);
  assert.deepEqual(a.slice(-4), ["-e", "foo", "--", "."]);
});

test("AC-SRCH-2 rgArgs: Match case swaps -i for -s, Whole word adds -w, Regex drops -F, the vault adds -g *.md; each toggle changes only its own flag", async () => {
  const rgArgs = need(await search(), "rgArgs");
  const withCase = rgArgs({ ...OFF, case: true });
  assert.ok(withCase.includes("-s") && !withCase.includes("-i"));
  const word = rgArgs({ ...OFF, word: true });
  assert.ok(word.includes("-w") && word.includes("-i") && word.includes("-F"));
  const regex = rgArgs({ ...OFF, regex: true });
  assert.ok(!regex.includes("-F") && regex.includes("-i") && !regex.includes("-w"));
  const vault = rgArgs({ ...OFF, vault: true });
  assert.ok(has(vault, "-g", "*.md"));
  assert.equal(rgArgs(OFF).includes("-g"), false);
  for (const a of [withCase, word, regex, vault]) assert.deepEqual(a.slice(-4), ["-e", "foo", "--", "."]);
  const all = rgArgs({ query: "foo", case: true, word: true, regex: true, vault: true });
  assert.ok(all.includes("-s") && all.includes("-w") && !all.includes("-F") && !all.includes("-i") && has(all, "-g", "*.md"));
});

test("AC-SRCH-2 gitGrepArgs: -C root grep, a repo uses --untracked and a folder that is not one uses --no-index, null-separated with columns, no color, no binary", async () => {
  const gitGrepArgs = need(await search(), "gitGrepArgs");
  const repoA = gitGrepArgs({ ...OFF, root: "/r", repo: true });
  assert.equal(gitSub(repoA), "grep");
  assert.equal(repoA[repoA.indexOf("-C") + 1], "/r");
  for (const flag of ["-n", "--column", "-I", "--no-color", "--null", "--untracked"]) assert.ok(repoA.includes(flag), flag);
  assert.equal(repoA.includes("--no-index"), false);
  const folder = gitGrepArgs({ ...OFF, root: "/r", repo: false });
  assert.ok(folder.includes("--no-index") && !folder.includes("--untracked"));
  assert.deepEqual(repoA.slice(-3), ["-e", "foo", "--"]);
});

test("AC-SRCH-2 gitGrepArgs: Match case drops -i, Whole word adds -w, Regex gives -E instead of -F, the vault adds the *.md pathspec after --", async () => {
  const gitGrepArgs = need(await search(), "gitGrepArgs");
  const base = { ...OFF, root: "/r", repo: true };
  const off = gitGrepArgs(base);
  assert.ok(off.includes("-i") && off.includes("-F") && !off.includes("-w") && !off.includes("-E"));
  const withCase = gitGrepArgs({ ...base, case: true });
  assert.equal(withCase.includes("-i"), false);
  assert.ok(gitGrepArgs({ ...base, word: true }).includes("-w"));
  const regex = gitGrepArgs({ ...base, regex: true });
  assert.ok(regex.includes("-E") && !regex.includes("-F"));
  const vault = gitGrepArgs({ ...base, vault: true });
  assert.deepEqual(vault.slice(-4), ["-e", "foo", "--", "*.md"]);
});

test("AC-SRCH-2 commitArgs: git log of 500 commits with a null-separated format and --grep=<query>; case and regex change the flags; word does not", async () => {
  const commitArgs = need(await search(), "commitArgs");
  const o = { root: "/r", query: "fix", case: false, regex: false };
  const a = commitArgs(o);
  assert.equal(gitSub(a), "log");
  assert.equal(a[a.indexOf("-C") + 1], "/r");
  assert.ok(a.includes("--no-color") && has(a, "-n", "500") && a.includes("--format=%H%x00%s%x00%an%x00%ar%x1e"));
  assert.ok(a.includes("-i") && a.includes("-F"));
  assert.deepEqual(a.slice(-2), ["--grep=fix", "--"]);
  assert.equal(commitArgs({ ...o, case: true }).includes("-i"), false);
  const regex = commitArgs({ ...o, regex: true });
  assert.ok(regex.includes("-E") && !regex.includes("-F"));
  assert.deepEqual(commitArgs({ ...o, word: true }), a, "Whole word is a filter on the results");
});

test("AC-SRCH-5 showArgs: the hash must be 40 lowercase hex before the call; anything else gives null (no option can ride in)", async () => {
  const showArgs = need(await search(), "showArgs");
  const hash = hashOf(0xabc123);
  const shown = showArgs({ root: "/r", hash });
  assert.equal(gitSub(shown), "show");
  assert.deepEqual(shown.slice(shown.indexOf("show")), ["show", "-s", "--no-color", "--format=%B", hash]);
  assert.equal(shown[shown.indexOf("-C") + 1], "/r");
  for (const bad of ["", "HEAD", "-p", "--output=/tmp/x", hash.slice(1), `${hash}0`, `${hash}\n`, hash.toUpperCase(), `${hash.slice(1)}g`, null, undefined, 5]) {
    assert.equal(showArgs({ root: "/r", hash: bad }), null, JSON.stringify(bad));
  }
});

// ---- AC-SRCH-6: errors in words ----

test("AC-SRCH-6 errorText: an invalid regex is code 2 for rg and 128 for git grep; the words carry the engine's reason", async () => {
  const errorText = need(await search(), "errorText");
  const rg = errorText("rg", 2, "regex parse error:\n    (\n    ^\nerror: unclosed group\n", true);
  assert.match(rg, /^Invalid regular expression: /);
  assert.match(rg, /unclosed group/);
  const git = errorText("git", 128, "fatal: command line, '(': Unmatched ( or \\(\n", true);
  assert.match(git, /^Invalid regular expression: /);
  assert.match(git, /Unmatched \(/);
  assert.doesNotMatch(git, /fatal:/, "the engine's prefix is not shown");
});

test("AC-SRCH-6 errorText: 0 and 1 are not errors; another failure is not called a regex error when Regex is off; empty stderr still says something", async () => {
  const errorText = need(await search(), "errorText");
  assert.equal(errorText("rg", 0, "", true), null);
  assert.equal(errorText("rg", 1, "", true), null);
  assert.equal(errorText("git", 1, "", false), null);
  const plain = errorText("rg", 2, "rg: ./x: Permission denied", false);
  assert.doesNotMatch(plain, /Invalid regular expression/);
  assert.match(plain, /Permission denied/);
  for (const [engine, code] of [["rg", 2], ["git", 128], ["rg", 3], ["git", 2]]) {
    const text = errorText(engine, code, "", true);
    assert.equal(typeof text, "string");
    assert.ok(text.length > 5, `${engine} ${code}: ${text}`);
  }
});

test("AC-SRCH-6 rejectText: a timeout is 'Search took too long', a missing program is 'Search could not start: <reason>'; no host prefix", async () => {
  const rejectText = need(await search(), "rejectText");
  const { TIMED_OUT, MISSING } = await load("tests/support/search-kit.js");
  assert.match(rejectText(new Error(TIMED_OUT("rg", 10000))), /^Search took too long/);
  const missing = rejectText(new Error(MISSING("git")));
  assert.match(missing, /^Search could not start: /);
  assert.match(missing, /No such file or directory/);
  assert.doesNotMatch(missing, /herdr\.exec/);
  assert.match(rejectText("plain text"), /^Search could not start: /);
  assert.match(rejectText(undefined), /^Search could not start: /);
});

// ---- parseRg ----

test("AC-SRCH-4 parseRg: hits by file and line with the text, the match marked, no './' and no newline; begin, end and summary events are not hits", async () => {
  const parseRg = need(await search(), "parseRg");
  const out = rgJson([
    { path: "src/a.js", line: 3, text: "let foo = foo + 1;", match: "foo" },
    { path: "src/a.js", line: 9, text: "// nothing here but Foo", match: "Foo" },
    { path: "b.md", line: 1, text: "foo", match: "foo" },
  ]);
  const r = parseRg(out);
  assert.equal(r.capped, false);
  assert.equal(r.cut, false);
  assert.deepEqual(r.hits.map((h) => [h.path, h.line, h.text]), [["src/a.js", 3, "let foo = foo + 1;"], ["src/a.js", 9, "// nothing here but Foo"], ["b.md", 1, "foo"]]);
  assert.deepEqual(r.hits[0].marks, [{ start: 4, end: 7 }, { start: 10, end: 13 }]);
  assert.deepEqual(r.hits[2].marks, [{ start: 0, end: 3 }]);
});

test("AC-SRCH-4 parseRg (H2): submatch offsets are UTF-8 bytes; the marks are UTF-16 indexes, also after accents and an emoji (two UTF-16 units)", async () => {
  const parseRg = need(await search(), "parseRg");
  const text = "héllo wörld 😀 foo — foo";
  const r = parseRg(rgJson([{ path: "u.txt", line: 2, text, match: "foo" }]));
  const [h] = r.hits;
  assert.equal(h.text, text);
  assert.equal(h.marks.length, 2);
  for (const m of h.marks) assert.equal(h.text.slice(m.start, m.end), "foo");
  assert.notEqual(h.marks[0].start, Buffer.byteLength(text.slice(0, text.indexOf("foo"))), "not the byte offset");
});

test("AC-SRCH-4 parseRg: damaged lines, context events and non-text paths or lines are skipped, never thrown", async () => {
  const parseRg = need(await search(), "parseRg");
  const good = rgJson([{ path: "a.txt", line: 1, text: "foo", match: "foo" }]).split("\n").filter(Boolean);
  const bytesPath = JSON.stringify({ type: "match", data: { path: { bytes: "Zm9v" }, lines: { text: "foo\n" }, line_number: 1, submatches: [{ match: { text: "foo" }, start: 0, end: 3 }] } });
  const bytesLine = JSON.stringify({ type: "match", data: { path: { text: "./b.bin" }, lines: { bytes: "Zm9v" }, line_number: 1, submatches: [] } });
  const context = JSON.stringify({ type: "context", data: { path: { text: "./a.txt" }, lines: { text: "ctx\n" }, line_number: 2, submatches: [] } });
  const out = [good[0], "{not json", "", "null", "[]", bytesPath, bytesLine, context, ...good.slice(1)].join("\n");
  let r;
  assert.doesNotThrow(() => { r = parseRg(out); });
  assert.deepEqual(r.hits.map((h) => [h.path, h.line]), [["a.txt", 1]]);
  assert.deepEqual(parseRg("").hits, []);
});

test("AC-SRCH-4 parseRg: a line longer than 300 characters is cut around the first match (rg --json ignores --max-columns, H2)", async () => {
  const parseRg = need(await search(), "parseRg");
  const long = `${"x".repeat(5000)}needle${"y".repeat(5000)}`;
  const [mid] = parseRg(rgJson([{ path: "l.txt", line: 1, text: long, match: "needle" }])).hits;
  assert.ok(mid.text.length <= 300, `length ${mid.text.length}`);
  assert.equal(mid.text.slice(mid.marks[0].start, mid.marks[0].end), "needle");
  const [head] = parseRg(rgJson([{ path: "l.txt", line: 2, text: `needle${"y".repeat(9000)}`, match: "needle" }])).hits;
  assert.ok(head.text.length <= 300 && head.text.slice(head.marks[0].start, head.marks[0].end) === "needle");
  const [tail] = parseRg(rgJson([{ path: "l.txt", line: 3, text: `${"x".repeat(9000)}needle`, match: "needle" }])).hits;
  assert.ok(tail.text.length <= 300 && tail.text.slice(tail.marks[0].start, tail.marks[0].end) === "needle");
  const exact = `${"a".repeat(294)}needle`;
  const [fits] = parseRg(rgJson([{ path: "l.txt", line: 4, text: exact, match: "needle" }])).hits;
  assert.equal(fits.text, exact, "a line of 300 characters is kept whole");
  for (const h of [mid, head, tail, fits]) for (const m of h.marks) assert.ok(m.start >= 0 && m.end <= h.text.length);
});

test("AC-SRCH-4 parseRg: 100 hits per file and 500 in total; capped says a cap dropped hits", async () => {
  const parseRg = need(await search(), "parseRg");
  const many = (path, n) => Array.from({ length: n }, (_, i) => ({ path, line: i + 1, text: "foo", match: "foo" }));
  const one = parseRg(rgJson(many("a.txt", 150)));
  assert.equal(one.hits.length, 100);
  assert.deepEqual(one.hits.map((h) => h.line), Array.from({ length: 100 }, (_, i) => i + 1), "the first 100, in order");
  assert.equal(one.capped, true);
  const exact = parseRg(rgJson(many("a.txt", 100)));
  assert.equal(exact.hits.length, 100);
  assert.equal(exact.capped, false);
  const six = parseRg(rgJson(["a", "b", "c", "d", "e", "f"].flatMap((f) => many(`${f}.txt`, 100))));
  assert.equal(six.hits.length, 500);
  assert.equal(six.capped, true);
  assert.deepEqual([...new Set(six.hits.map((h) => h.path))], ["a.txt", "b.txt", "c.txt", "d.txt", "e.txt"]);
});

test("AC-SRCH-4 parseRg (P-C-2): output of 8388608 characters or more is cut; the last line is dropped even if it parses; one character less is not cut", async () => {
  const parseRg = need(await search(), "parseRg");
  const head = rgJson([{ path: "a.txt", line: 1, text: "foo", match: "foo" }, { path: "a.txt", line: 2, text: "foo", match: "foo" }]).split("\n").filter(Boolean);
  const last = rgJson([{ path: "z.txt", line: 7, text: "foo", match: "foo" }]).split("\n").filter(Boolean)[1];
  const body = `${head.slice(0, 3).join("\n")}\n${last}`;
  const padded = (length) => body + " ".repeat(length - body.length);
  const cut = parseRg(padded(EXEC_CAP));
  assert.equal(cut.cut, true);
  assert.deepEqual(cut.hits.map((h) => h.path), ["a.txt", "a.txt"], "the last line (z.txt) is dropped");
  const notCut = parseRg(padded(EXEC_CAP - 1));
  assert.equal(notCut.cut, false);
  assert.deepEqual(notCut.hits.map((h) => h.path), ["a.txt", "a.txt", "z.txt"]);
  const torn = parseRg(`${head.slice(0, 3).join("\n")}\n${last.slice(0, 40)}`.padEnd(EXEC_CAP, " "));
  assert.equal(torn.cut, true);
});

// ---- parseGitGrep ----

test("AC-SRCH-4 parseGitGrep: path NUL line NUL column NUL text; the mark comes from the column (bytes -> UTF-16), not from a guess", async () => {
  const parseGitGrep = need(await search(), "parseGitGrep");
  const opts = { query: "foo", case: false, word: false, regex: false };
  const out = gitGrepOut([
    { path: "src/a.js", line: 3, text: "héllo foo bar", match: "foo" },
    { path: "b.md", line: 12, text: "second Foo line", match: "Foo" },
  ]);
  const r = parseGitGrep(out, opts);
  assert.equal(r.capped, false);
  assert.equal(r.cut, false);
  assert.deepEqual(r.hits.map((h) => [h.path, h.line, h.text]), [["src/a.js", 3, "héllo foo bar"], ["b.md", 12, "second Foo line"]]);
  assert.deepEqual(r.hits[0].marks, [{ start: 6, end: 9 }], "column 8 in bytes is index 6 in UTF-16");
  assert.equal(r.hits[1].text.slice(r.hits[1].marks[0].start, r.hits[1].marks[0].end), "Foo", "the mark keeps the case of the text");
});

test("AC-SRCH-4 parseGitGrep: with Regex on the mark is found again as a JS RegExp; a pattern JS cannot use gives a row with no mark, never a throw", async () => {
  const parseGitGrep = need(await search(), "parseGitGrep");
  const out = gitGrepOut([{ path: "a.txt", line: 1, text: "a fooo b", match: "fo" }]);
  const [h] = parseGitGrep(out, { query: "fo+", case: true, word: false, regex: true }).hits;
  assert.equal(h.text.slice(h.marks[0].start, h.marks[0].end), "fooo");
  for (const query of ["[[:digit:]]+", "(", "a{2,1}", "*x", "\\"]) {
    let r;
    assert.doesNotThrow(() => { r = parseGitGrep(out, { query, case: true, word: false, regex: true }); }, query);
    assert.equal(r.hits.length, 1, query);
    assert.ok(Array.isArray(r.hits[0].marks), query);
  }
});

test("AC-SRCH-4 parseGitGrep: records with fewer than four fields are skipped; 100 hits per file and 500 in total; 300 characters per line; cut at 8 MiB", async () => {
  const parseGitGrep = need(await search(), "parseGitGrep");
  const opts = { query: "foo", case: false, word: false, regex: false };
  const many = (path, n) => Array.from({ length: n }, (_, i) => ({ path, line: i + 1, text: "foo", match: "foo" }));
  const damaged = `a.txt\0not a record\nb.txt\0\0\0\n${gitGrepOut(many("c.txt", 1))}`;
  assert.deepEqual(parseGitGrep(damaged, opts).hits.map((h) => h.path), ["c.txt"]);
  const one = parseGitGrep(gitGrepOut(many("a.txt", 130)), opts);
  assert.equal(one.hits.length, 100);
  assert.equal(one.capped, true);
  const total = parseGitGrep(gitGrepOut(["a", "b", "c", "d", "e", "f"].flatMap((f) => many(`${f}.txt`, 100))), opts);
  assert.equal(total.hits.length, 500);
  assert.equal(total.capped, true);
  const [long] = parseGitGrep(gitGrepOut([{ path: "l.txt", line: 1, text: `${"x".repeat(4000)}needle${"y".repeat(4000)}`, match: "needle" }]), { ...opts, query: "needle" }).hits;
  assert.ok(long.text.length <= 300 && long.text.includes("needle"));
  const body = gitGrepOut(many("a.txt", 2));
  const cut = parseGitGrep(`${body}z.txt\0${"9".repeat(40)}`.padEnd(EXEC_CAP, "x"), opts);
  assert.equal(cut.cut, true);
  assert.deepEqual(cut.hits.map((h) => h.path), ["a.txt", "a.txt"], "the torn last record is dropped");
});

// ---- parseCommits ----

test("AC-C-SRCH-21 parseCommits: records end with the record separator and a newline; fields are NUL-separated", async () => {
  const parseCommits = need(await search(), "parseCommits");
  const list = [
    { hash: hashOf(1), subject: "Fix: the parser (again)", author: "Ander", age: "2 days ago" },
    { hash: hashOf(2), subject: "Add search", author: "Mia Pérez", age: "3 weeks ago" },
  ];
  const r = parseCommits(commitsOut(list), {});
  assert.equal(r.cut, false);
  assert.deepEqual(r.hits.map((h) => [h.hash, h.text, h.author, h.age]), list.map((c) => [c.hash, c.subject, c.author, c.age]));
  assert.deepEqual(parseCommits("", {}).hits, []);
  assert.deepEqual(parseCommits("garbage without separators", {}).hits, []);
});

test("AC-C-SRCH-21 parseCommits: Whole word keeps the subjects with the query between word borders (case as the toggle says)", async () => {
  const parseCommits = need(await search(), "parseCommits");
  const out = commitsOut([
    { hash: hashOf(1), subject: "Fix bug in parser" },
    { hash: hashOf(2), subject: "Prefix change" },
    { hash: hashOf(3), subject: "fixed it" },
    { hash: hashOf(4), subject: "Hotfix: (fix) the thing" },
  ]);
  const insensitive = parseCommits(out, { query: "fix", case: false, word: true });
  assert.deepEqual(insensitive.hits.map((h) => h.hash), [hashOf(1), hashOf(4)]);
  const sensitive = parseCommits(out, { query: "fix", case: true, word: true });
  assert.deepEqual(sensitive.hits.map((h) => h.hash), [hashOf(4)]);
  assert.equal(parseCommits(out, { query: "fix", case: false, word: false }).hits.length, 4, "no filter without the toggle");
});

test("AC-C-SRCH-21 parseCommits: the 500 cap and the cut: a torn last record is dropped", async () => {
  const parseCommits = need(await search(), "parseCommits");
  const list = Array.from({ length: 520 }, (_, i) => ({ hash: hashOf(i + 1), subject: `c${i}` }));
  const r = parseCommits(commitsOut(list), {});
  assert.equal(r.hits.length, 500);
  assert.equal(r.capped, true);
  const two = commitsOut(list.slice(0, 2));
  const cut = parseCommits(`${two}${hashOf(9)}\0Torn subj`.padEnd(EXEC_CAP, "x"), {});
  assert.equal(cut.cut, true);
  assert.deepEqual(cut.hits.map((h) => h.hash), [hashOf(1), hashOf(2)]);
});

// ---- parseSize ----

test("AC-C-SRCH-32 parseSize reads the byte count of `wc -c` output; anything else is null", async () => {
  const parseSize = need(await search(), "parseSize");
  assert.equal(parseSize("    1234 /a/b c.txt\n"), 1234);
  assert.equal(parseSize("       0 /a\n"), 0);
  assert.equal(parseSize("1048577 /big"), 1048577);
  for (const bad of ["", "wc: /x: open: No such file or directory", "abc /x", null, undefined, "-5 /x"]) assert.equal(parseSize(bad), null, JSON.stringify(bad));
});
