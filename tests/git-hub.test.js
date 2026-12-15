// D4b (AC-D4-HUB-1, AC-D4-HUB-2, AC-D4-HUB-3 source scan, R138, R140 (6) and (7)): the pure GitHub layer lib/git-hub.js and its byte copy
// mods/sh-git/git-hub.js. No test here runs the real `gh` or touches the network: only JSON the way `gh` prints it is parsed. The spec names
// ghArgs, parseRepo, parsePrs, checkState, marksOf (R140 (6): `gh run list` and parseRuns are out of D4b). Shapes FIXED HERE:
//   - GH_TIMEOUT_MS = 20000; ghArgs(kind) with kind "repo" | "prs" -> the arguments for the program `env` (Herdr's exec has no
//     environment option): ["GH_PROMPT_DISABLED=1", "GH_NO_UPDATE_NOTIFIER=1", "gh", ...]. repo: "repo view --json nameWithOwner,url";
//     prs: "pr list --state open --limit 60 --json number,title,headRefName,headRefOid,isDraft,isCrossRepository,url,statusCheckRollup".
//     Any other kind gives null, "runs" too. The mod calls exec("env", ghArgs(kind), { cwd: <repo root>, timeout: GH_TIMEOUT_MS }).
//   - parseRepo(stdout) -> { name, url } | null: url must be https, with a host and exactly owner/repo (a trailing "/" is cut), no user,
//     query, fragment, space or control character. Anything else, broken JSON and a non-string give null.
//   - parsePrs(stdout) -> [{ number, title, branch, oid, cross, draft, state, url }]: title is TEXT: ANSI codes (CSI and OSC) and control
//     characters are gone, a newline or tab is a space, white space is trimmed and collapsed, at most 200 characters; branch = headRefName;
//     oid = headRefOid or null when it is not a hash; cross = isCrossRepository === true; draft = isDraft === true; state = checkState(
//     statusCheckRollup); url = the string `gh` gave or null. An entry with no whole number > 0 or no string branch is left out.
//     Not JSON, not an array: [].
//   - checkState(rollup) -> "failed" | "running" | "passed" | null. Worst wins: failed, then running, then passed; a skipped or neutral
//     check, a check we do not know, no checks and not an array give null (or do not count).
//   - marksOf({ prs, refs, repoUrl }) -> { [full ref of a LOCAL branch]: { number, title, url, draft, state, label } }; label is "Checks
//     passed", "Checks failed", "Checks running" or "". A PR belongs to the local branch of its name; one from a fork (cross) only when its
//     oid is the commit of the branch. `url` is kept only when it is repoUrl + "/..." with printable ASCII, no space, no backslash and no
//     ".." segment; else null (the mark is still drawn, it cannot be opened).
import "./support/repo-kit.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { cleanTemps } from "./support/repo-kit.js";
import { load, sameCopy } from "./support/d4b-kit.js";

after(cleanTemps);

const lib = () => load("lib/git-hub.js");
const H = (c) => String(c).padStart(40, "0");
const json = (v) => JSON.stringify(v);
const REPO = "https://github.com/o/r";
const freeze = (v) => { if (v && typeof v === "object" && !Object.isFrozen(v)) { Object.freeze(v); for (const k of Object.keys(v)) freeze(v[k]); } return v; };

test("AC-D4-HUB-1 the copy in mods/sh-git is byte for byte lib/git-hub.js, the file is pure and has the named exports", async () => {
  assert.ok(sameCopy("git-hub.js"));
  assert.doesNotMatch(readFileSync(new URL("../lib/git-hub.js", import.meta.url), "utf8"), /from\s+"(herdr|gpui-kit|gpui-base)"/);
  const a = await lib(), b = await load("mods/sh-git/git-hub.js");
  for (const name of ["ghArgs", "parseRepo", "parsePrs", "checkState", "marksOf"]) assert.equal(typeof a[name], "function", name);
  assert.equal(a.parseRuns, undefined, "R140 (6): the runs of GitHub are not read in D4b");
  assert.equal(a.GH_TIMEOUT_MS, 20000);
  assert.deepEqual(Object.keys(b).sort(), Object.keys(a).sort());
});

// ---- R138: the one way `gh` runs ----

test("AC-D4-HUB-3 ghArgs: env with the two switches, then gh and one of the two read commands, nothing else", async () => {
  const { ghArgs } = await lib();
  const fields = (args) => String(args[args.indexOf("--json") + 1]).split(",");
  for (const kind of ["repo", "prs"]) {
    const args = ghArgs(kind);
    assert.deepEqual(args.slice(0, 3), ["GH_PROMPT_DISABLED=1", "GH_NO_UPDATE_NOTIFIER=1", "gh"], kind);
    assert.ok(args.every((a) => typeof a === "string"));
    assert.equal(args.filter((a) => a === "--json").length, 1, "--json names the fields");
    assert.ok(!args.some((a) => /^(--web|-w|--jq|-q|--template|-t|--method|-X|--input|--field|-f|-F|--hostname|--repo|-R)$/.test(a)), kind);
  }
  assert.deepEqual(ghArgs("repo").slice(3, 5), ["repo", "view"]);
  assert.deepEqual(ghArgs("prs").slice(3, 5), ["pr", "list"]);
  for (const f of ["nameWithOwner", "url"]) assert.ok(fields(ghArgs("repo")).includes(f), f);
  for (const f of ["number", "title", "headRefName", "headRefOid", "isDraft", "isCrossRepository", "url", "statusCheckRollup"]) assert.ok(fields(ghArgs("prs")).includes(f), f);
  const open = ghArgs("prs");
  assert.equal(open[open.indexOf("--state") + 1], "open", "open pull requests only");
});

test("AC-D4-HUB-3 ghArgs gives null for any other kind: no command of a caller's choosing reaches gh", async () => {
  const { ghArgs } = await lib();
  for (const kind of ["api", "pr create", "auth", "", "REPO", "release", "repo view", "runs", "run list", null, undefined, 3, {}, ["repo"]]) assert.equal(ghArgs(kind), null, JSON.stringify(kind));
});

test("AC-D4-HUB-3 source scan: only git-hub.js names gh, and its strings hold no word of a command that writes or opens something", () => {
  const dir = new URL("../mods/sh-git/", import.meta.url), lines = [];
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".js"))) {
    const text = readFileSync(new URL(name, dir), "utf8").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
    if (/["'`]gh["'`]/.test(text) && name !== "git-hub.js") lines.push(name);
  }
  assert.deepEqual(lines, [], "gh is named outside git-hub.js: every gh command goes through ghArgs");
  const hub = readFileSync(new URL("git-hub.js", dir), "utf8").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
  const strings = [...hub.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)].map((m) => m[1]);
  const FORBIDDEN = ["api", "auth", "create", "merge", "checkout", "edit", "comment", "close", "reopen", "ready", "review", "rerun", "cancel", "delete", "workflow",
    "release", "run", "runs", "browse", "extension", "alias", "config", "secret", "gist", "issue", "label", "cache", "variable", "search", "codespace", "ssh-key", "--web", "-w",
    "--method", "-X", "--input", "--field", "-f", "-F", "fork", "clone", "sync", "download", "watch", "view-web"];
  for (const s of strings) for (const word of s.split(/[\s,]+/)) assert.ok(!FORBIDDEN.includes(word), `git-hub.js has the word ${JSON.stringify(word)} in ${JSON.stringify(s)}`);
});

// ---- parseRepo ----

test("AC-D4-HUB-1 parseRepo: the repo `gh repo view` names, its https url without a trailing slash", async () => {
  const { parseRepo } = await lib();
  assert.deepEqual(parseRepo(json({ nameWithOwner: "o/r", url: REPO })), { name: "o/r", url: REPO });
  assert.deepEqual(parseRepo(`${json({ nameWithOwner: "o/r", url: `${REPO}/` })}\n`), { name: "o/r", url: REPO });
  assert.deepEqual(parseRepo(json({ nameWithOwner: "team/app.v2", url: "https://ghe.corp.example/team/app.v2" })), { name: "team/app.v2", url: "https://ghe.corp.example/team/app.v2" });
});

test("AC-D4-HUB-2 parseRepo gives null for no repo: not https, javascript:, another shape, broken JSON, no text", async () => {
  const { parseRepo } = await lib();
  const bad = [
    json({ nameWithOwner: "o/r", url: "http://github.com/o/r" }), json({ nameWithOwner: "o/r", url: "javascript:alert(1)" }),
    json({ nameWithOwner: "o/r", url: "file:///etc/passwd" }), json({ nameWithOwner: "o/r", url: "HTTPS://github.com/o/r" }),
    json({ nameWithOwner: "o/r", url: "https://user:pw@github.com/o/r" }), json({ nameWithOwner: "o/r", url: "https://github.com/o/r?x=1" }),
    json({ nameWithOwner: "o/r", url: "https://github.com/o/r#frag" }), json({ nameWithOwner: "o/r", url: "https://github.com/o/r/tree/main" }),
    json({ nameWithOwner: "o/r", url: "https://github.com/o" }), json({ nameWithOwner: "o/r", url: "https://github.com/o/r r" }),
    json({ nameWithOwner: "o/r", url: "https://github.com/o/r\n" }), json({ nameWithOwner: "o/r", url: "https://github.com/o/r\u001b[0m" }),
    json({ nameWithOwner: "o/r", url: "https:///o/r" }), json({ nameWithOwner: "o/r" }), json({ url: REPO }), json({ nameWithOwner: "o/r", url: 5 }),
    json({ nameWithOwner: "o/r", url: ["https://github.com/o/r"] }), json([]), json(null), json("x"), json(7), "", "   ", "not json", "{", "{\"url\":", undefined, null, 5, {},
  ];
  for (const text of bad) assert.equal(parseRepo(text), null, JSON.stringify(text));
});

test("AC-D4-HUB-1 parseRepo draws the name as text: an ANSI code or a control character in it is gone", async () => {
  const { parseRepo } = await lib();
  const out = parseRepo(json({ nameWithOwner: "o/\u001b[31mr\u001b[0m\n", url: REPO }));
  assert.ok(out === null || !/[\u0000-\u001f\u007f]/.test(out.name), JSON.stringify(out));
});

// ---- checkState ----

test("AC-D4-HUB-1 checkState: one check of each kind of `gh`: failed, running, passed, or nothing to say", async () => {
  const { checkState } = await lib();
  const run = (status, conclusion = "") => [{ __typename: "CheckRun", status, conclusion }];
  for (const c of ["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR", "failure"]) assert.equal(checkState(run("COMPLETED", c)), "failed", c);
  for (const s of ["IN_PROGRESS", "QUEUED", "PENDING", "WAITING", "REQUESTED", "in_progress"]) assert.equal(checkState(run(s)), "running", s);
  for (const c of ["SUCCESS", "success"]) assert.equal(checkState(run("COMPLETED", c)), "passed", c);
  for (const c of ["SKIPPED", "NEUTRAL", "", null, "STALE", "weird"]) assert.equal(checkState(run("COMPLETED", c)), null, String(c));
  const ctx = (state) => [{ __typename: "StatusContext", state }];
  assert.equal(checkState(ctx("SUCCESS")), "passed");
  for (const s of ["FAILURE", "ERROR"]) assert.equal(checkState(ctx(s)), "failed", s);
  for (const s of ["PENDING", "EXPECTED"]) assert.equal(checkState(ctx(s)), "running", s);
});

test("AC-D4-HUB-1 checkState: the worst of several checks wins; skipped ones do not count; nothing known is null", async () => {
  const { checkState } = await lib();
  const ok = { status: "COMPLETED", conclusion: "SUCCESS" }, bad = { status: "COMPLETED", conclusion: "FAILURE" }, busy = { status: "IN_PROGRESS", conclusion: "" };
  const skip = { status: "COMPLETED", conclusion: "SKIPPED" };
  assert.equal(checkState([ok, bad, ok]), "failed");
  assert.equal(checkState([busy, bad]), "failed");
  assert.equal(checkState([ok, busy]), "running");
  assert.equal(checkState([busy, ok]), "running");
  assert.equal(checkState([skip, ok]), "passed");
  assert.equal(checkState([skip, skip]), null);
  assert.equal(checkState([]), null);
  for (const junk of [undefined, null, "FAILURE", 5, {}, [null], [5], ["failure"], [{}], [{ status: 7, conclusion: {} }]]) assert.equal(checkState(junk), null, JSON.stringify(junk));
  assert.equal(checkState([null, ok]), "passed", "a broken entry is left out, the others count");
});

// ---- parsePrs ----

const pr = (over = {}) => ({ number: 12, title: "Add the thing", headRefName: "feat", headRefOid: H(7), isDraft: false, isCrossRepository: false, url: `${REPO}/pull/12`,
  statusCheckRollup: [{ status: "COMPLETED", conclusion: "SUCCESS" }], ...over });

test("AC-D4-HUB-1 parsePrs: the fields of an open pull request, with the state of its checks", async () => {
  const { parsePrs } = await lib();
  assert.deepEqual(parsePrs(json([pr(), pr({ number: 13, headRefName: "other", isDraft: true, isCrossRepository: true, statusCheckRollup: [], url: null, headRefOid: "zz" })])), [
    { number: 12, title: "Add the thing", branch: "feat", oid: H(7), cross: false, draft: false, state: "passed", url: `${REPO}/pull/12` },
    { number: 13, title: "Add the thing", branch: "other", oid: null, cross: true, draft: true, state: null, url: null },
  ]);
});

test("AC-D4-HUB-2 parsePrs: broken JSON, an object, a string, nothing: [] and no throw; a bad entry is left out, the others stay", async () => {
  const { parsePrs } = await lib();
  for (const text of ["", "not json", "{", "null", "{}", json({ number: 1 }), json("x"), "[1,", undefined, null, 5, {}, []]) assert.deepEqual(parsePrs(text), [], JSON.stringify(text));
  const list = parsePrs(json([null, 5, "x", [], {}, pr({ number: "12" }), pr({ number: 0 }), pr({ number: -3 }), pr({ number: 1.5 }), pr({ headRefName: 5 }), pr({ headRefName: undefined }), pr({ number: 99 })]));
  assert.deepEqual(list.map((p) => p.number), [99]);
});

test("AC-D4-HUB-1 parsePrs: a title is text. An ANSI code, a newline, a control character and a wall of text do not get through", async () => {
  const { parsePrs } = await lib();
  const title = (t) => parsePrs(json([pr({ title: t })]))[0].title;
  assert.equal(title("\u001b[31mred\u001b[0m title"), "red title");
  assert.equal(title("\u001b]0;pwned\u0007title"), "title", "an OSC code with its text");
  assert.equal(title("\u001b]8;;https://evil.example\u001b\\link\u001b]8;;\u001b\\"), "link", "a hyperlink code");
  assert.equal(title("line one\nline two\r\n\tthree"), "line one line two three");
  assert.equal(title("a\u0000b\u0007c\u007fd\u0085e"), "abcde");
  assert.equal(title("  spaced   out  "), "spaced out");
  assert.equal(title("\"quotes\" 'and' $(rm -rf /) `x` <b>&amp; %s {{a}}"), "\"quotes\" 'and' $(rm -rf /) `x` <b>&amp; %s {{a}}", "other text stays as it is");
  assert.equal(title("é中😀"), "é中😀");
  assert.ok(title("x".repeat(5000)).length <= 200);
  assert.equal(title(7), "");
  assert.equal(title(undefined), "");
  assert.doesNotMatch(title("\u001b[2J\u001b[H\u001b[?25l clear"), /[\u0000-\u001f\u007f]/);
});

test("AC-D4-HUB-1 parsePrs: the state comes from the checks, the oid only when it is a hash, a fork and a draft are flags", async () => {
  const { parsePrs } = await lib();
  const one = (over) => parsePrs(json([pr(over)]))[0];
  assert.equal(one({ statusCheckRollup: [{ status: "COMPLETED", conclusion: "FAILURE" }] }).state, "failed");
  assert.equal(one({ statusCheckRollup: [{ status: "IN_PROGRESS" }] }).state, "running");
  assert.equal(one({ statusCheckRollup: null }).state, null);
  assert.equal(one({ headRefOid: `${H(1)}\n` }).oid, null);
  assert.equal(one({ headRefOid: "f".repeat(64) }).oid, "f".repeat(64));
  assert.equal(one({ isCrossRepository: "true" }).cross, false, "only a real true counts");
  assert.equal(one({ isDraft: 1 }).draft, false);
  assert.equal(one({ url: 5 }).url, null);
  assert.equal(one({ url: "javascript:alert(1)" }).url, "javascript:alert(1)", "parsePrs only passes the text; marksOf decides what may open");
});

// ---- marksOf ----

const local = (name, sha) => ({ full: `refs/heads/${name}`, name, kind: "local", sha, current: false });
const prOf = (over = {}) => ({ number: 12, title: "Add the thing", branch: "feat", oid: H(7), cross: false, draft: false, state: "passed", url: `${REPO}/pull/12`, ...over });

test("AC-D4-HUB-1 marksOf: a pull request marks the local branch of its name, with the words of its checks", async () => {
  const { marksOf } = await lib();
  const refs = [local("main", H(1)), local("feat", H(7)), local("other", H(8))];
  const marks = marksOf({ prs: [prOf()], refs, repoUrl: REPO });
  assert.deepEqual(marks["refs/heads/feat"], { number: 12, title: "Add the thing", url: `${REPO}/pull/12`, draft: false, state: "passed", label: "Checks passed" });
  assert.equal(marks["refs/heads/main"], undefined);
  assert.equal(marks["refs/heads/other"], undefined);
  const words = (state) => marksOf({ prs: [prOf({ state })], refs, repoUrl: REPO })["refs/heads/feat"].label;
  assert.deepEqual(["passed", "failed", "running", null].map(words), ["Checks passed", "Checks failed", "Checks running", ""]);
  assert.equal(marksOf({ prs: [prOf({ draft: true })], refs, repoUrl: REPO })["refs/heads/feat"].draft, true);
});

test("AC-D4-HUB-1 marksOf: a pull request from a fork counts only when its commit is the one of the branch; one of this repo counts when the branch moved", async () => {
  const { marksOf } = await lib();
  const refs = [local("feat", H(7))];
  const has = (pr_) => marksOf({ prs: [pr_], refs, repoUrl: REPO })["refs/heads/feat"] !== undefined;
  assert.equal(has(prOf({ cross: true, oid: H(7) })), true, "same commit");
  assert.equal(has(prOf({ cross: true, oid: H(8) })), false, "a fork that happens to use the name");
  assert.equal(has(prOf({ cross: true, oid: null })), false, "a fork with no commit");
  assert.equal(has(prOf({ cross: false, oid: H(8) })), true, "this repo, the branch moved on");
  assert.equal(has(prOf({ cross: false, oid: null })), true);
  const both = marksOf({ prs: [prOf({ number: 5, cross: true, oid: H(8) }), prOf({ number: 6, cross: false, oid: H(7) })], refs, repoUrl: REPO });
  assert.equal(both["refs/heads/feat"].number, 6, "the fork is not the one");
});

test("AC-D4-HUB-1 marksOf: only local branches are marked; a tag, a remote branch and a branch with no pull request are not", async () => {
  const { marksOf } = await lib();
  const refs = [{ full: "refs/tags/feat", name: "feat", kind: "tag", sha: H(7), current: false }, { full: "refs/remotes/origin/other", name: "origin/other", kind: "remote", sha: H(2), current: false }, local("quiet", H(3))];
  const marks = marksOf({ prs: [prOf({ branch: "feat" })], refs, repoUrl: REPO });
  assert.equal(marks["refs/tags/feat"], undefined);
  assert.equal(marks["refs/heads/feat"], undefined);
  assert.equal(marks["refs/heads/quiet"], undefined);
  for (const full of Object.keys(marks)) assert.match(full, /^refs\/heads\//);
});

test("AC-D4-HUB-1 marksOf: a link opens only when it starts with the repo url and a slash; other repos, hosts, schemes, climbing paths and odd characters give no link", async () => {
  const { marksOf } = await lib();
  const refs = [local("feat", H(7))];
  const link = (url) => marksOf({ prs: [prOf({ url })], refs, repoUrl: REPO })["refs/heads/feat"]?.url;
  assert.equal(link(`${REPO}/pull/12`), `${REPO}/pull/12`);
  assert.equal(link(`${REPO}/pull/12/files`), `${REPO}/pull/12/files`);
  for (const bad of [`${REPO}2/pull/1`, `${REPO}.evil.example/pull/1`, `${REPO}`, "https://github.com/o/other/pull/12", "https://evil.example/o/r/pull/12", "http://github.com/o/r/pull/12",
    "javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", `${REPO}/pull/../../x`, `${REPO}/../x`, `${REPO}/pull/12 x`, `${REPO}/pull/12\n`, `${REPO}/pull/\u001b[0m`,
    `${REPO}/pull\\12`, `//evil.example/o/r/pull/12`, "", null, undefined, 5, `${REPO}/pull/é`, "-o ProxyCommand=x", `-${REPO}/pull/12`]) {
    assert.equal(link(bad), null, JSON.stringify(bad));
  }
  assert.notEqual(marksOf({ prs: [prOf({ url: "javascript:alert(1)" })], refs, repoUrl: REPO })["refs/heads/feat"], undefined, "the mark is still there, only the link is not");
  assert.equal(marksOf({ prs: [prOf()], refs, repoUrl: null })["refs/heads/feat"]?.url ?? null, null, "no repo url: no link");
  assert.equal(marksOf({ prs: [prOf()], refs, repoUrl: "http://github.com/o/r" })["refs/heads/feat"]?.url ?? null, null, "a repo url that is not https opens nothing");
});

test("AC-D4-HUB-2 marksOf with nothing to go on: no prs, no refs, no input; the input is never changed", async () => {
  const { marksOf } = await lib();
  for (const input of [undefined, {}, { prs: [], refs: [] }, { prs: undefined, refs: undefined, repoUrl: REPO }, { prs: [prOf()], refs: [] }, { prs: [null, 5], refs: [local("feat", H(1)), null] }]) {
    assert.deepEqual(marksOf(input), {}, JSON.stringify(input));
  }
  assert.doesNotThrow(() => marksOf(freeze({ prs: [prOf()], refs: [local("feat", H(7))], repoUrl: REPO })));
});
