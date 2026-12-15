// AC-SRCH-5 [critical: data]: a query, whatever it holds, is passed as ONE argv item right after `-e` (Commits: the one `--grep=<query>` item),
// followed by `--`, with no shell, and is never read as an option. Both engines and Commits.
// The proof is by comparison: for every hostile query the argv of every exec call equals the argv for a harmless query, except for the one item
// that holds the query. So the query cannot add, split, drop or move an item, and cannot change a flag, a path or the program.
//   - pure builders (search.js): rgArgs, gitGrepArgs, commitArgs with every toggle mix
//   - the real path (search-io.js runScope) for the three scopes and both engines: only `rg` and `git` run, every item is a string
//   - source scan of mods/sh-search: no shell program, no `-c` script, no child_process, no template string that interpolates the query
// Contract: see tests/search-args.test.js (rgArgs, gitGrepArgs, commitArgs) and tests/search-model.test.js (runScope).
import { test } from "node:test";
import assert from "node:assert/strict";
import { searchKit, searchSources, gitSub } from "./support/search-kit.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const BENIGN = "benign";
const ATTACKS = [
  "-", "--", "-e", "-i", "-F", "--files", "--no-config", "--pre=/bin/sh", "--output=/tmp/pwned", "-f /etc/passwd", "--grep=x", "-e foo -e bar", "-- -x",
  " leading space", "trailing space ", "two  spaces", 'say "hi"', "it's", "a'b\"c", "$(touch /tmp/pwned)", "`touch /tmp/pwned`", "${IFS}x", "$HOME", "a; rm -rf /",
  "a && b || c", "a | b", "a > /tmp/pwned", "a < /etc/passwd", "a\nb", "a\r\nb", "tab\there", "*.md", "[a-z]+", "(foo|bar)", "../../etc/passwd", "/etc/passwd", "~/x",
  "\\", "\\n", "%H%x00", "‮foo", "😀 héllo", "a".repeat(5000), "-".repeat(40), "--end-of-options",
];
const MIXES = [
  { case: false, word: false, regex: false }, { case: true, word: true, regex: true }, { case: false, word: false, regex: true }, { case: true, word: true, regex: false },
];

// ---- the pure builders ----

test("AC-SRCH-5 rgArgs: the query is one item right after -e, then --, then the path; nothing else changes with it, for every mix and the vault filter", async () => {
  const { rgArgs } = await load("mods/sh-search/search.js");
  for (const mix of MIXES) for (const vault of [false, true]) {
    const base = rgArgs({ ...mix, vault, query: BENIGN });
    const at = base.indexOf("-e");
    assert.ok(at >= 0 && base[at + 1] === BENIGN && base[at + 2] === "--");
    for (const q of ATTACKS) {
      const args = rgArgs({ ...mix, vault, query: q });
      assert.ok(args.every((a) => typeof a === "string"), `strings only for ${JSON.stringify(q).slice(0, 40)}`);
      assert.equal(args.length, base.length, `no item added or split: ${JSON.stringify(q).slice(0, 40)}`);
      assert.equal(args.filter((a, i) => a === "-e" && i < at + 1).length, 1, "one -e");
      assert.equal(args[at], "-e");
      assert.equal(args[at + 1], q, "the query is exactly the item after -e");
      assert.equal(args[at + 2], "--", "-- follows the query");
      assert.deepEqual(args.map((a, i) => (i === at + 1 ? null : a)), base.map((a, i) => (i === at + 1 ? null : a)), "every other item is the same as for a harmless query");
    }
  }
});

test("AC-SRCH-5 gitGrepArgs: the query is one item right after -e, then --, then the pathspec; nothing else changes with it, repo or not", async () => {
  const { gitGrepArgs } = await load("mods/sh-search/search.js");
  for (const mix of MIXES) for (const vault of [false, true]) for (const repo of [false, true]) {
    const o = { ...mix, vault, repo, root: "/work/proj" };
    const base = gitGrepArgs({ ...o, query: BENIGN });
    const at = base.indexOf("-e");
    assert.ok(at >= 0 && base[at + 1] === BENIGN && base[at + 2] === "--");
    for (const q of ATTACKS) {
      const args = gitGrepArgs({ ...o, query: q });
      assert.equal(args.length, base.length, JSON.stringify(q).slice(0, 40));
      assert.equal(args[at], "-e");
      assert.equal(args[at + 1], q);
      assert.equal(args[at + 2], "--");
      assert.deepEqual(args.map((a, i) => (i === at + 1 ? null : a)), base.map((a, i) => (i === at + 1 ? null : a)));
      assert.equal(gitSub(args), "grep", "the program's subcommand is not the query's to change");
      assert.equal(args[args.indexOf("-C") + 1], "/work/proj");
    }
  }
});

test("AC-SRCH-5 commitArgs: the query is inside the single --grep= item, `--` ends the list, nothing else changes with it", async () => {
  const { commitArgs } = await load("mods/sh-search/search.js");
  for (const mix of MIXES) {
    const o = { ...mix, root: "/work/proj" };
    const base = commitArgs({ ...o, query: BENIGN });
    for (const q of ATTACKS) {
      const args = commitArgs({ ...o, query: q });
      assert.equal(args.length, base.length, JSON.stringify(q).slice(0, 40));
      assert.equal(args.at(-2), `--grep=${q}`, "one item: --grep= and the query together");
      assert.equal(args.at(-1), "--", "-- ends the list");
      assert.deepEqual(args.slice(0, -2), base.slice(0, -2), "everything before is the same as for a harmless query");
      assert.equal(args.filter((a) => a.startsWith("--grep")).length, 1);
    }
  }
});

// ---- the real path: every exec call of every scope ----

// Runs the three scopes for both engines with `query` and answers "no hit" (code 1) to every program; returns the search calls made for
// it. The `rev-parse` call is asked once per folder and kept, so it is left out (it holds no query: its argv is fixed).
async function callsFor(k, query, mix, runScope) {
  const before = k.host.calls.length;
  const results = [];
  for (const engine of ["rg", "git"]) for (const scope of ["files", "vault", "commits"]) {
    results.push(await runScope({ scope, root: `/roots/${scope}-${engine}`, engine, prefs: mix, query }));
  }
  k.lastResults = results;
  const made = k.host.calls.slice(before);
  for (const c of made.filter((x) => x.args.includes("rev-parse"))) assert.deepEqual(c.args.slice(c.args.indexOf("rev-parse")), ["rev-parse", "--is-inside-work-tree"], "rev-parse never carries the query");
  return made.filter((c) => !c.args.includes("rev-parse"));
}

test("AC-SRCH-5 runScope: only `rg` and `git` run; for every hostile query each call's argv equals the harmless one except for the single query item", async () => {
  const k = await searchKit();
  k.host.install("rg", () => ({ code: 1 }));
  k.host.install("git", () => ({ code: 1 }));
  const { runScope } = await load("mods/sh-search/search-io.js");
  for (const mix of MIXES) {
    const benign = await callsFor(k, BENIGN, mix, runScope);
    assert.ok(benign.length >= 6, `the harmless run made ${benign.length} calls`);
    assert.ok(benign.every((c) => c.program === "rg" || c.program === "git"), `programs: ${[...new Set(benign.map((c) => c.program))]}`);
    for (const q of ATTACKS) {
      const calls = await callsFor(k, q, mix, runScope);
      const label = JSON.stringify(q).slice(0, 40);
      if (/[\r\n]/.test(q) && calls.length === 0) {
        // A multi-line query may be refused in words instead of run (R68): then nothing runs at all.
        assert.ok(k.lastResults.every((r) => r.ok === false && typeof r.text === "string" && r.text.length > 5), `${label}: refused in words`);
        continue;
      }
      assert.equal(calls.length, benign.length, `the same calls as for a harmless query: ${label}`);
      calls.forEach((c, i) => {
        const b = benign[i];
        assert.equal(c.program, b.program, label);
        assert.ok(["rg", "git"].includes(c.program), `${label}: program ${c.program}`);
        assert.deepEqual(c.opts, b.opts, `${label}: options do not depend on the query`);
        assert.ok(c.args.every((a) => typeof a === "string"), label);
        assert.equal(c.args.length, b.args.length, `${label}: no item added or split`);
        const diff = c.args.map((a, j) => [a, b.args[j]]).filter(([x, y]) => x !== y);
        assert.equal(diff.length, 1, `${label}: exactly one item differs (${c.program} ${c.args.slice(0, 3)})`);
        const [[got, harmless]] = diff;
        if (b.args.some((a) => a.startsWith("--grep="))) {
          assert.equal([got, harmless].join("|"), [`--grep=${q}`, `--grep=${BENIGN}`].join("|"));
          assert.equal(c.args.at(-1), "--");
        } else {
          const at = c.args.indexOf("-e");
          assert.equal(c.args[at + 1], q, label);
          assert.equal(c.args[at + 2], "--", label);
        }
      });
    }
  }
});

test("AC-SRCH-5 the Preview and ⇥ reads never take the query: git show gets a 40-hex hash only, wc gets one path", async () => {
  const k = await searchKit();
  const { readCommit, readPreview } = await load("mods/sh-search/search-io.js");
  k.host.install("git", () => ({ stdout: "x" }));
  k.files["/p/a b; rm -rf.txt"] = "x";
  await readPreview("/p/a b; rm -rf.txt");
  assert.deepEqual(k.host.of("/usr/bin/wc").map((c) => c.args), [["-c", "/p/a b; rm -rf.txt"]], "one argv item, spaces and semicolon intact, no shell");
  for (const bad of ["-p", "--output=/tmp/pwned", "HEAD; rm -rf /", "$(id)", "`id`", `${"a".repeat(39)}\n`]) await readCommit("/r", bad);
  assert.deepEqual(k.host.of("git"), [], "nothing that is not a hash reaches git show");
  await readCommit("/r", "a".repeat(40));
  assert.deepEqual(k.host.of("git").map((c) => c.args.at(-1)), ["a".repeat(40)]);
});

// ---- the source ----

test("AC-SRCH-5 mods/sh-search: no shell program, no -c script, no child_process, no shell option, no query inside a template string", () => {
  const files = searchSources();
  assert.ok(files.some(([n]) => n === "search.js") && files.some(([n]) => n === "search-io.js"), "search.js and search-io.js exist");
  for (const [file, n, line] of files) {
    const at = `${file}:${n}`;
    assert.doesNotMatch(line, /["'`]\s*(?:\/(?:usr\/)?bin\/)?(?:sh|bash|zsh|dash|fish|ksh|csh|tcsh|env)\s*["'`]/, `${at}: a shell as the program`);
    assert.doesNotMatch(line, /child_process|\bexecSync\b|\bspawnSync\b|\bexecFile\b|(?<![.\w])spawn\s*\(|shell\s*:\s*true/, `${at}: a second way to run a program`);
    assert.doesNotMatch(line, /`[^`]*\$\{\s*(?:query|q|needle|pattern)\b[^}]*\}[^`]*`/, `${at}: the query inside a template string (build argv items with + or as a plain item)`);
    assert.doesNotMatch(line, /\beval\s*\(|new Function\s*\(/, `${at}`);
  }
});
