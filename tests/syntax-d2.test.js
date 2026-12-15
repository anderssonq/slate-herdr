// lib/syntax.js (AC-D2-DIFF-4, plan D2a): the colors of code in the diff. Written from the spec before the code; red until it exists.
// Contract the code author meets (tasks.md "D2a", contracts):
//   language(path) -> an opaque grammar or null. By the end of the file name, any case; a name with no known ending gives null.
//   spans(text, language) -> [{ start, end, tone }] sorted, not overlapping, inside the text; tone is "comment", "string", "number" or
//     "keyword" (the names of the reference syntax.js); a null language gives []. A token is read from this line only.
//   pieces(text, word, spans) -> [{ text, tone | null, word: boolean }]: the text cut where a span or the word range starts or ends,
//     joined back it is exactly `text`. `word` is [start, end) in UTF-16 units (as lib/diff.js wordRanges) or null.
// Assumptions: a piece is never empty; with no span and no word the answer is the one piece of the whole text.
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";

let syntax;
const loaded = import("../lib/syntax.js").then((m) => { syntax = m; return null; }, (error) => error);
const test = (name, fn) => nodeTest(name, async (t) => { const error = await loaded; if (error) throw error; return fn(t); });

// [tone, source text] of every span of `text` read as the language of `path`.
const toned = (path, text) => syntax.spans(text, syntax.language(path)).map((s) => [s.tone, text.slice(s.start, s.end)]);

// ---- language ----

test("AC-D2-DIFF-4 language: every ending of the reference table has a grammar, in any case and in a folder", () => {
  const endings = "js jsx ts tsx mjs cjs mts cts java kt cs go rs c cc cpp h hpp swift dart vue svelte php phtml py rb sh bash zsh fish pl css scss less yml yaml toml ini json jsonc html htm xml svg sql".split(" ");
  for (const ending of endings) {
    assert.notEqual(syntax.language(`file.${ending}`), null, `.${ending}`);
    assert.notEqual(syntax.language(`FILE.${ending.toUpperCase()}`), null, `.${ending.toUpperCase()}`);
  }
  assert.notEqual(syntax.language("src/deep/dir/a.test.ts"), null, "the last ending counts");
});

test("AC-D2-DIFF-4 language: an unknown ending, no ending, a dotfile, an empty ending and a dot in a folder give null", () => {
  for (const path of ["a.xyz", "README", "Makefile", "", ".gitignore", "a.", "v1.2/Makefile", "notes.txt", "a.md", "image.png"]) {
    assert.equal(syntax.language(path), null, JSON.stringify(path));
  }
  assert.notEqual(syntax.language("a.js"), null, "control: a known ending has a grammar");
});

// ---- spans ----

test("AC-D2-DIFF-4 spans: a keyword, a number and a comment of JavaScript, each with its tone and exact place", () => {
  const text = "const a = 1; // note";
  assert.deepEqual(syntax.spans(text, syntax.language("a.js")), [
    { start: 0, end: 5, tone: "keyword" }, { start: 10, end: 11, tone: "number" }, { start: 13, end: 20, tone: "comment" },
  ]);
});

test("AC-D2-DIFF-4 spans: a string that holds // is one string, and the comment after it starts at its own //", () => {
  assert.deepEqual(toned("a.js", 'let u = "http://x.y/z"; // end'), [["keyword", "let"], ["string", '"http://x.y/z"'], ["comment", "// end"]]);
  assert.deepEqual(toned("a.ts", "const u = 'a // b'"), [["keyword", "const"], ["string", "'a // b'"]]);
});

test("AC-D2-DIFF-4 spans: quotes inside a comment are not strings", () => {
  assert.deepEqual(toned("a.js", `// say "hi" and 'bye'`), [["comment", `// say "hi" and 'bye'`]]);
  assert.deepEqual(toned("a.py", `# it's "fine"`), [["comment", `# it's "fine"`]]);
});

test("AC-D2-DIFF-4 spans: an escaped quote does not end a string; single, double and backtick strings", () => {
  assert.deepEqual(toned("a.js", String.raw`x = 'it\'s' + "a\"b" + ` + "`t\\`x`"), [
    ["string", String.raw`'it\'s'`], ["string", String.raw`"a\"b"`], ["string", "`t\\`x`"],
  ]);
});

test("AC-D2-DIFF-4 spans: a block comment, also one that does not end on the line", () => {
  assert.deepEqual(toned("a.js", "x /* a */ y"), [["comment", "/* a */"]]);
  assert.deepEqual(toned("a.js", "x /* open"), [["comment", "/* open"]]);
  assert.deepEqual(toned("a.css", "/* c */ a { top: 0 }"), [["comment", "/* c */"], ["number", "0"]]);
});

test("AC-D2-DIFF-4 spans: numbers are whole numbers (hex, underscores, decimals, exponents), never a part of a name", () => {
  assert.deepEqual(toned("a.js", "0xFF 1_000 3.14 1e10"), [["number", "0xFF"], ["number", "1_000"], ["number", "3.14"], ["number", "1e10"]]);
  assert.deepEqual(toned("a.js", "abc1 v2 _3"), [], "a digit in a name is not a number");
});

test("AC-D2-DIFF-4 spans: a keyword is a whole word", () => {
  assert.deepEqual(toned("a.js", "iffy if constant const returned return"), [["keyword", "if"], ["keyword", "const"], ["keyword", "return"]]);
});

test("AC-D2-DIFF-4 spans: Python and shell use # for comments, not //, and keep None and def as keywords", () => {
  assert.deepEqual(toned("a.py", "if x is None: return 1  # why"), [["keyword", "if"], ["keyword", "None"], ["keyword", "return"], ["number", "1"], ["comment", "# why"]]);
  assert.deepEqual(toned("a.py", "a // b"), [], "// is not a comment in Python");
  assert.deepEqual(toned("a.py", 's = "a # b"'), [["string", '"a # b"']], "a # inside a string is the string");
  assert.deepEqual(toned("a.js", "x = #y"), [], "# is not a comment in JavaScript");
});

test("AC-D2-DIFF-4 spans: CSS has block comments only; JSON has strings, numbers and true, false, null", () => {
  assert.deepEqual(toned("a.css", "a { z-index: 10; } // not a comment"), [["number", "10"]]);
  assert.deepEqual(toned("a.json", '{"a": [true, null, 12.5]}'), [["string", '"a"'], ["keyword", "true"], ["keyword", "null"], ["number", "12.5"]]);
});

test("AC-D2-DIFF-4 spans: SQL keywords in any case, and -- comments", () => {
  assert.deepEqual(toned("a.sql", "SELECT id FROM t WHERE n > 10 -- tail"), [
    ["keyword", "SELECT"], ["keyword", "FROM"], ["keyword", "WHERE"], ["number", "10"], ["comment", "-- tail"],
  ]);
  assert.deepEqual(toned("a.sql", "select 1 from t"), [["keyword", "select"], ["number", "1"], ["keyword", "from"]]);
});

test("AC-D2-DIFF-4 spans: markup comments, PHP # comments (not #[ attributes), YAML words", () => {
  assert.deepEqual(toned("a.html", "<p>hi</p> <!-- c -->"), [["comment", "<!-- c -->"]]);
  assert.deepEqual(toned("a.php", "echo 1; # c"), [["keyword", "echo"], ["number", "1"], ["comment", "# c"]]);
  assert.deepEqual(toned("a.php", "// c"), [["comment", "// c"]]);
  assert.deepEqual(toned("a.php", "#[Route] $x"), [], "an attribute is not a comment");
  assert.deepEqual(toned("a.yml", "enabled: true # c"), [["keyword", "true"], ["comment", "# c"]]);
});

test("AC-D2-DIFF-4 spans: an unknown language has no span (no color), and an empty text has none", () => {
  assert.deepEqual(syntax.spans("const a = 1; // note", null), []);
  assert.deepEqual(syntax.spans("const a = 1; // note", syntax.language("a.txt")), []);
  assert.deepEqual(syntax.spans("", syntax.language("a.js")), []);
  assert.notDeepEqual(syntax.spans("const a = 1", syntax.language("a.js")), [], "control: the same text in a known language has spans");
});

const SAMPLES = [
  'const a = "x // y"; /* c */ // d', "if x:\n  pass  # z".replace("\n", " "), "SELECT '1', 2 -- c", "<!-- a --> <b>1</b>", "{\"k\": [1, true]}",
  "\tconst s = `a\tb`; // \u{1F600} tab and emoji", "x = 'unterminated", 'y = "also', "/* never closed", "0x 1_ 1e 9.", "", " ", "\t\t",
];

test("AC-D2-DIFF-4 spans: for every language and sample the spans are whole, in order, inside the text, and use the four tones only", () => {
  const paths = ["a.js", "a.php", "a.py", "a.css", "a.yml", "a.json", "a.html", "a.sql"];
  for (const path of paths) {
    for (const text of SAMPLES) {
      const spans = syntax.spans(text, syntax.language(path));
      let last = 0;
      for (const s of spans) {
        assert.ok(Number.isInteger(s.start) && Number.isInteger(s.end), `${path} ${JSON.stringify(text)}: integers`);
        assert.ok(s.start >= last && s.end > s.start && s.end <= text.length, `${path} ${JSON.stringify(text)}: ${JSON.stringify(s)} is in order and inside`);
        assert.ok(["comment", "string", "number", "keyword"].includes(s.tone), `${path}: tone ${s.tone}`);
        last = s.end;
      }
    }
  }
});

test("AC-D2-DIFF-4 spans: a 10000-character line in little time, also the shapes that make a regex slow", () => {
  const shapes = [
    "word ".repeat(2000), `"${"\\".repeat(10000)}`, "/*".repeat(5000), "'".repeat(10000), "'x'.".repeat(2500), `'q${"y".repeat(10000)}`,
    "1_".repeat(5000), `"${"a\\\"".repeat(3300)}`, `// ${"c".repeat(9990)}`, "a".repeat(10000), "\t".repeat(10000), "😀".repeat(5000),
  ];
  const language = syntax.language("a.js");
  for (const text of shapes) {
    const started = performance.now();
    const spans = syntax.spans(text, language);
    const out = syntax.pieces(text, null, spans);
    const ms = performance.now() - started;
    assert.ok(ms < 300, `${JSON.stringify(text.slice(0, 12))}... took ${ms.toFixed(0)} ms`);
    assert.equal(out.map((p) => p.text).join(""), text, "and it still joins to the text");
  }
});

// ---- pieces ----

const join = (list) => list.map((p) => p.text).join("");
// What each UTF-16 unit of the text got: its tone and its word flag, read back from the pieces.
const unitsOf = (list) => list.flatMap((p) => Array.from({ length: p.text.length }, () => ({ tone: p.tone, word: p.word })));
const expectedUnits = (text, spans, word) => Array.from({ length: text.length }, (_, i) => ({
  tone: spans.find((s) => i >= s.start && i < s.end)?.tone ?? null,
  word: Boolean(word) && i >= word[0] && i < word[1],
}));

test("AC-D2-DIFF-4 pieces: no span and no word is one piece with no tone and no word", () => {
  assert.deepEqual(syntax.pieces("plain", null, []), [{ text: "plain", tone: null, word: false }]);
});

test("AC-D2-DIFF-4 pieces: a word range alone cuts at its two ends", () => {
  assert.deepEqual(syntax.pieces("ab cd", [1, 4], []), [
    { text: "a", tone: null, word: false }, { text: "b c", tone: null, word: true }, { text: "d", tone: null, word: false },
  ]);
});

test("AC-D2-DIFF-4 pieces: a span alone cuts at its two ends and keeps its tone", () => {
  assert.deepEqual(syntax.pieces("x // y", null, [{ start: 2, end: 6, tone: "comment" }]), [
    { text: "x ", tone: null, word: false }, { text: "// y", tone: "comment", word: false },
  ]);
});

test("AC-D2-DIFF-4 pieces: a word range across a span boundary gives the word mark to the characters inside it, the tone to the span", () => {
  assert.deepEqual(syntax.pieces("const x", [3, 7], [{ start: 0, end: 5, tone: "keyword" }]), [
    { text: "con", tone: "keyword", word: false }, { text: "st", tone: "keyword", word: true }, { text: " x", tone: null, word: true },
  ]);
});

test("AC-D2-DIFF-4 pieces: an empty word range and a null word mark nothing", () => {
  for (const word of [null, [2, 2], [0, 0]]) {
    const out = syntax.pieces("abcdef", word, []);
    assert.equal(join(out), "abcdef");
    assert.ok(out.every((p) => p.word === false), JSON.stringify(word));
  }
  assert.ok(syntax.pieces("abcdef", [1, 3], []).some((p) => p.word === true), "control: a real range marks");
});

test("AC-D2-DIFF-4 pieces: the word flag is a boolean and the tone is null or one of the four", () => {
  const text = 'let s = "a"; // c';
  const out = syntax.pieces(text, [4, 9], syntax.spans(text, syntax.language("a.js")));
  for (const p of out) {
    assert.equal(typeof p.word, "boolean");
    assert.ok(p.tone === null || ["comment", "string", "number", "keyword"].includes(p.tone), String(p.tone));
    assert.ok(p.text.length > 0, "no empty piece");
  }
});

test("AC-D2-DIFF-4 pieces: a string that holds // and a comment after it, end to end, unit by unit", () => {
  const text = 'x = "a // b"; // c';
  const spans = syntax.spans(text, syntax.language("a.js"));
  const out = syntax.pieces(text, [4, 7], spans);
  assert.equal(join(out), text);
  assert.deepEqual(unitsOf(out), expectedUnits(text, spans, [4, 7]));
  assert.deepEqual(spans.map((s) => s.tone), ["string", "comment"]);
});

test("AC-D2-DIFF-4 pieces: no character is added, lost or moved (tabs, emoji, CJK, ZWJ, combining marks, NFD), whatever the word range", () => {
  const texts = [
    "\tconst s = '\t'; // tab", 'const s = "😀 ok"; // 🎉 done', "x = '漢字'; y = 1", "👨‍👩‍👧 const a", "n\u0303 const b = 2", "e\u0301\u0302 = 'é'", "a😀b",
    "const\u00a0x\u2003=\u30001", "", " ",
  ];
  const language = syntax.language("a.js");
  for (const text of texts) {
    const spans = syntax.spans(text, language);
    const ranges = [null, [0, text.length], [0, 0]];
    // Every start and end that does not fall inside a surrogate pair (lib/diff.js never cuts one either).
    const ok = (i) => i === 0 || i === text.length || !(text.charCodeAt(i - 1) >= 0xd800 && text.charCodeAt(i - 1) <= 0xdbff);
    for (let a = 0; a <= text.length; a += 1) for (let b = a + 1; b <= text.length; b += 3) if (ok(a) && ok(b)) ranges.push([a, b]);
    for (const word of ranges) {
      const out = syntax.pieces(text, word, spans);
      assert.equal(join(out), text, `${JSON.stringify(text)} word ${JSON.stringify(word)}`);
      assert.deepEqual(unitsOf(out), expectedUnits(text, spans, word), `${JSON.stringify(text)} word ${JSON.stringify(word)}: tone and word per character`);
      for (const p of out) assert.ok(p.text.isWellFormed(), `a piece of ${JSON.stringify(text)} splits a character`);
    }
  }
});

test("AC-D2-DIFF-4 pieces: the pieces of a 10000-character line with thousands of spans and a word range join back and are quick", () => {
  const text = "'x',".repeat(2500);
  const spans = syntax.spans(text, syntax.language("a.js"));
  const started = performance.now();
  const out = syntax.pieces(text, [100, 9000], spans);
  const ms = performance.now() - started;
  assert.equal(spans.length, 2500, "control: one string span per quoted x");
  assert.equal(join(out), text);
  assert.ok(ms < 300, `took ${ms.toFixed(0)} ms`);
});
