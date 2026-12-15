// AC-D5-REV-1 and AC-D5-REV-2 (the pure part of the review): the tree of files and matches with their checks, the counts and the plan that
// the press hands to the write. Also the parser and the argument list on hand-made ripgrep output. Shapes: tests/support/replace-kit.js header.
import { test } from "node:test";
import assert from "node:assert/strict";
import { model } from "./support/replace-kit.js";

const m = (path, line, start, end = start + 3, to = "bar", text = "a foo foo") => ({ path, line, text, start, end, to });
const PARSED = {
  matches: [m("a.js", 1, 2), m("a.js", 1, 6), m("a.js", 4, 0), m("sub/b.js", 2, 5), m("c.js", 9, 1)],
  odd: [{ path: "bin.dat", kind: "binary" }, { path: "latin.txt", kind: "bytes" }],
  more: false,
};
const STAMPS = { "a.js": "1 10 5 1.5", "sub/b.js": "1 11 5 1.6", "c.js": "1 12 5 1.7" };
const freeze = (o) => { Object.values(o).forEach((v) => { if (v && typeof v === "object") freeze(v); }); return Object.freeze(o); };
const keys = (tree) => tree.files.flatMap((f) => f.matches.map((x) => `${x.path}:${x.line}:${x.start}:${x.checked ? 1 : 0}`));
const strip = (tree) => JSON.stringify(tree, (k, v) => (k === "checked" ? undefined : v));

test("AC-D5-REV-1 reviewTree: files in the order of the matches, every match on, each with its line, old text and new text", async () => {
  const { reviewTree } = await model();
  const tree = reviewTree(PARSED);
  assert.deepEqual(tree.files.map((f) => f.path), ["a.js", "sub/b.js", "c.js"]);
  assert.deepEqual(keys(tree), ["a.js:1:2:1", "a.js:1:6:1", "a.js:4:0:1", "sub/b.js:2:5:1", "c.js:9:1:1"]);
  assert.deepEqual(tree.files[0].matches[1], { ...PARSED.matches[1], checked: true });
  assert.equal(tree.more, false);
  assert.equal(reviewTree({ ...PARSED, more: true }).more, true);
});

test("AC-D5-REV-3 (R153-1) the stamps of the review ride in the tree and in the plan: each file keeps its own, and a file with none has none", async () => {
  const { reviewTree, checkedPlan, toggleMatch, toggleFile } = await model();
  let tree = reviewTree(PARSED, {}, STAMPS);
  assert.deepEqual(tree.files.map((f) => f.stamp), ["1 10 5 1.5", "1 11 5 1.6", "1 12 5 1.7"]);
  tree = toggleFile(toggleMatch(tree, "a.js", 1, 2), "sub/b.js");
  assert.deepEqual(checkedPlan("/r", tree).files.map((f) => [f.path, f.stamp]), [["a.js", "1 10 5 1.5"], ["c.js", "1 12 5 1.7"]]);
  assert.deepEqual(checkedPlan("/r", reviewTree(PARSED, {}, { "a.js": "1 10 5 1.5" })).files.map((f) => [f.path, "stamp" in f]), [["a.js", true], ["sub/b.js", false], ["c.js", false]]);
});

test("AC-D5-REV-2 reviewTree: a file that cannot be changed is listed apart with its reason, never in `files`, never checked (blocked ones first, then binary and not UTF-8)", async () => {
  const { reviewTree, checkedPlan } = await model();
  const tree = reviewTree(PARSED, { "a.js": "read-only", "sub/b.js": "has unsaved edits in Files" });
  assert.deepEqual(tree.files.map((f) => f.path), ["c.js"]);
  assert.deepEqual(tree.apart.map((a) => [a.path, a.reason, a.count]), [
    ["a.js", "read-only", 3], ["sub/b.js", "has unsaved edits in Files", 1], ["bin.dat", "binary", 0], ["latin.txt", "not UTF-8 text", 0],
  ]);
  assert.deepEqual(checkedPlan("/r", tree), { root: "/r", files: [{ path: "c.js", matches: [PARSED.matches[4]] }] }, "an apart file never reaches the write");
});

test("AC-D5-REV-1 toggleMatch: only that match (path, line AND start: two matches on one line differ) changes; the old tree is not touched", async () => {
  const { reviewTree, toggleMatch } = await model();
  const tree = freeze(reviewTree(PARSED));
  const next = toggleMatch(tree, "a.js", 1, 6);
  assert.deepEqual(keys(next), ["a.js:1:2:1", "a.js:1:6:0", "a.js:4:0:1", "sub/b.js:2:5:1", "c.js:9:1:1"]);
  assert.equal(strip(next), strip(tree), "only checks changed");
  assert.deepEqual(keys(toggleMatch(next, "a.js", 1, 6)), keys(tree), "twice is back");
  assert.deepEqual(keys(toggleMatch(tree, "a.js", 1, 99)), keys(tree), "no such match: no change");
  assert.deepEqual(keys(toggleMatch(tree, "nope.js", 1, 2)), keys(tree));
});

test("AC-D5-REV-1 toggleFile and fileState: all on -> all off; some or none -> all on; other files stay", async () => {
  const { reviewTree, toggleMatch, toggleFile, fileState } = await model();
  const tree = freeze(reviewTree(PARSED));
  const a = (t) => fileState(t.files.find((f) => f.path === "a.js"));
  assert.equal(a(tree), "all");
  const off = toggleFile(tree, "a.js");
  assert.equal(a(off), "none");
  assert.deepEqual(keys(off), ["a.js:1:2:0", "a.js:1:6:0", "a.js:4:0:0", "sub/b.js:2:5:1", "c.js:9:1:1"]);
  const some = toggleMatch(off, "a.js", 4, 0);
  assert.equal(a(some), "some");
  assert.equal(a(toggleFile(some, "a.js")), "all");
  assert.equal(a(toggleFile(off, "a.js")), "all");
  assert.equal(strip(off), strip(tree));
  assert.deepEqual(keys(toggleFile(tree, "nope.js")), keys(tree));
});

test("AC-D5-REV-1 selectAll and selectNone change only the checks, and are idempotent", async () => {
  const { reviewTree, selectAll, selectNone, tally } = await model();
  const tree = freeze(reviewTree(PARSED));
  const none = selectNone(tree);
  assert.deepEqual(keys(none).map((k) => k.at(-1)), ["0", "0", "0", "0", "0"]);
  assert.equal(strip(none), strip(tree));
  assert.deepEqual(keys(selectNone(none)), keys(none));
  assert.deepEqual(keys(selectAll(none)), keys(tree));
  assert.deepEqual(tally(none), { matches: 0, files: 0 });
});

test("AC-D5-REV-1 tally counts the CHECKED matches and the files that have one; headline counts what is listed and says 1 match in 1 file", async () => {
  const { reviewTree, toggleMatch, toggleFile, tally, headline } = await model();
  let tree = reviewTree(PARSED);
  assert.deepEqual(tally(tree), { matches: 5, files: 3 });
  assert.equal(headline(tree), "5 matches in 3 files");
  tree = toggleMatch(tree, "a.js", 1, 6);
  tree = toggleFile(tree, "c.js");
  assert.deepEqual(tally(tree), { matches: 3, files: 2 });
  assert.equal(headline(tree), "5 matches in 3 files", "the headline is about what is listed, not what is checked");
  const one = reviewTree({ matches: [m("a.js", 1, 0)], odd: [], more: false });
  assert.equal(headline(one), "1 match in 1 file");
  assert.equal(headline(reviewTree({ matches: [m("a.js", 1, 0), m("a.js", 2, 0)], odd: [], more: false })), "2 matches in 1 file");
  assert.equal(headline(reviewTree({ matches: [], odd: [], more: false })), "0 matches in 0 files");
});

test("AC-D5-REV-3 checkedPlan: only the checked matches, only the files that have one, each match as the search gave it", async () => {
  const { reviewTree, toggleMatch, toggleFile, checkedPlan, selectNone } = await model();
  let tree = reviewTree(PARSED);
  assert.deepEqual(checkedPlan("/r", tree), { root: "/r", files: [
    { path: "a.js", matches: PARSED.matches.slice(0, 3) }, { path: "sub/b.js", matches: [PARSED.matches[3]] }, { path: "c.js", matches: [PARSED.matches[4]] },
  ] });
  tree = toggleMatch(tree, "a.js", 1, 2);
  tree = toggleFile(tree, "sub/b.js");
  assert.deepEqual(checkedPlan("/r", tree), { root: "/r", files: [{ path: "a.js", matches: PARSED.matches.slice(1, 3) }, { path: "c.js", matches: [PARSED.matches[4]] }] });
  assert.deepEqual(checkedPlan("/r", selectNone(tree)), { root: "/r", files: [] });
});

// ---------------------------------------------------------------- parseReplace on hand-made output ----------------------------------------------------------------

const ev = (type, data) => JSON.stringify({ type, data });
const begin = (path) => ev("begin", { path: { text: path } });
const end = (path, binary = null) => ev("end", { path: { text: path }, binary_offset: binary, stats: {} });
const match = (path, line, text, subs) => ev("match", { path: { text: path }, lines: { text }, line_number: line, absolute_offset: 0, submatches: subs });
const sub = (start, end, to, text = "x") => ({ match: { text }, replacement: { text: to }, start, end });

test("AC-D5-WR-1 parseReplace: bytes become UTF-16 offsets; the line keeps its \\r and loses one \\n; the path loses ./; damaged lines and other events are skipped", async () => {
  const { parseReplace } = await model();
  const out = [
    "not json", begin("./a.txt"),
    match("./a.txt", 3, "é😀 foo\r\n", [sub(7, 10, "bar", "foo")]),
    match("./a.txt", 4, "no newline foo", [sub(11, 14, "")]),
    ev("context", { path: { text: "./a.txt" } }), "{\"type\":\"match\"", end("./a.txt"), ev("summary", {}), "",
  ].join("\n");
  assert.ok(out.includes("summary"));
  const r = parseReplace(out);
  assert.deepEqual(r.matches, [
    { path: "a.txt", line: 3, text: "é😀 foo\r", start: 4, end: 7, to: "bar" },
    { path: "a.txt", line: 4, text: "no newline foo", start: 11, end: 14, to: "" },
  ]);
  assert.deepEqual(r.odd, []);
  assert.equal(r.more, false);
});

test("AC-D5-WR-1 parseReplace: empty matches go, a binary file and a bytes line become `odd` once, the others stay, and it never throws on garbage", async () => {
  const { parseReplace } = await model();
  const out = [
    begin("./e.txt"), match("./e.txt", 1, "abc\n", [sub(0, 0, "Q"), sub(1, 1, "Q")]), end("./e.txt"),
    begin("./bin"), match("./bin", 1, "foo\n", [sub(0, 3, "b", "foo")]), match("./bin", 2, "foo\n", [sub(0, 3, "b", "foo")]), end("./bin", 12),
    begin("./l.txt"), ev("match", { path: { text: "./l.txt" }, lines: { bytes: "Y2Fm6SBmb28K" }, line_number: 1, submatches: [sub(5, 8, "b", "foo")] }), end("./l.txt"),
    begin("./ok.txt"), match("./ok.txt", 2, "foo\n", [sub(0, 3, "b", "foo")]), end("./ok.txt"),
  ].join("\n");
  const r = parseReplace(out);
  assert.deepEqual(r.matches.map((x) => `${x.path}:${x.line}`), ["ok.txt:2"]);
  assert.deepEqual(r.odd, [{ path: "bin", kind: "binary" }, { path: "l.txt", kind: "bytes" }]);
  for (const junk of [undefined, null, 5, {}, [], "\0\0\0", "{}\n[]\nnull\n1\n", ev("match", null), ev("match", { path: 5 })]) {
    const g = parseReplace(junk);
    assert.deepEqual(g.matches, []);
    assert.equal(g.more, true, "no summary record: not whole");
  }
});

// ---------------------------------------------------------------- replaceArgs ----------------------------------------------------------------

test("AC-D5-WR-4 replaceArgs: --json and --no-config, the query right behind -e, no limit for each file, the folder as ./folder only when it is clean", async () => {
  const { replaceArgs } = await model();
  const base = { query: "q", to: "t", case: true, word: false, regex: false, folder: "" };
  const a = replaceArgs(base);
  assert.ok(a.includes("--json") && a.includes("--no-config"));
  assert.equal(a[a.indexOf("-e") + 1], "q");
  assert.ok(!a.some((x) => /max-count/.test(x)), "R151: no limit for each file");
  assert.equal(a.at(-1), ".");
  assert.equal(a[a.length - 2], "--");
  assert.equal(replaceArgs({ ...base, folder: "src/lib" }).at(-1), "./src/lib");
  for (const folder of ["../x", "/etc", "a//b", "a/./b", "a/../b", "-x/..", "a\0b", "sub/", "sub//", ".", "..", 5, {}, ["a"]]) assert.equal(replaceArgs({ ...base, folder }), null, `a folder that is not a clean relative path is refused, never widened to the root: ${JSON.stringify(folder)}`);
  for (const folder of ["", undefined, null]) assert.equal(replaceArgs({ ...base, folder }).at(-1), ".", `no folder = the root: ${String(folder)}`);
  assert.ok(replaceArgs({ ...base, case: true }).includes("-s") && !replaceArgs({ ...base, case: true }).includes("-i"));
  assert.ok(replaceArgs({ ...base, case: false }).includes("-i") && !replaceArgs({ ...base, case: false }).includes("-s"));
  assert.ok(replaceArgs({ ...base, word: true }).includes("-w") && !a.includes("-w"));
  assert.ok(a.includes("-F") && !replaceArgs({ ...base, regex: true }).includes("-F"));
  assert.ok(replaceArgs({ ...base, query: "-x" }).slice(0, replaceArgs({ ...base, query: "-x" }).indexOf("--")).includes("-e"));
});

test("AC-D5-WR-4 replaceArgs: `$` is doubled for plain text and left alone for a regex; the replacement is never its own argv item that could be an option", async () => {
  const { replaceArgs } = await model();
  const base = { query: "q", case: true, word: false, folder: "" };
  const plain = replaceArgs({ ...base, regex: false, to: "a$1$$" });
  const rx = replaceArgs({ ...base, regex: true, to: "a$1$$" });
  assert.ok(plain.some((x) => x.includes("a$$1$$$$")) && !plain.some((x) => x === "a$1$$"));
  assert.ok(rx.some((x) => x.includes("a$1$$")));
  const dash = replaceArgs({ ...base, regex: false, to: "-x" });
  const at = dash.findIndex((x) => x.endsWith("-x"));
  assert.ok(at >= 0 && (dash[at] !== "-x" || ["--replace", "-r"].includes(dash[at - 1])), "-x is the value of --replace, not an option of its own");
});
