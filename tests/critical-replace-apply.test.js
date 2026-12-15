// AC-D5-WR-1 and AC-D5-WR-4 [critical: data], the pure half: `applyEdits` and the parser `parseReplace` / `replaceArgs` on REAL ripgrep output.
//   - applyEdits changes only the edits it is given and every other character stays (CRLF, a BOM, a last line with no newline, lone CR, emoji and
//     combining marks before a match): 2,000+ seeded random files against a plain reference built from pieces in tests/support/replace-kit.js
//     (never from the product code), also through ONE real ripgrep run over 2,400 files.
//   - a line that is not exactly as the search saw it (changed, moved down by one, gone, a bad offset) refuses the whole file; nothing is built.
//   - the new text is the one rg works out; `$` is a `$` in plain text; a query or a replacement that starts with `-`, has quotes, `$(...)`, `;`
//     or a backtick is never an option or a command; a personal RIPGREP_CONFIG_PATH changes nothing.
// Shapes: see the header of tests/support/replace-kit.js (the spec names none).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  scratch, cleanScratch, put, link, fileHost, model, rgFind, seeded, genFile, EXEC_CAP, readText, wait,
} from "./support/replace-kit.js";
import { rgArgs } from "../mods/sh-search/search.js";
import { execFileSync } from "node:child_process";

after(cleanScratch);
const CHANGED = "Changed since the search.";
const host = () => fileHost();
const edit = (line, text, start, end, to, path = "a.txt") => ({ path, line, text, start, end, to });
const deepFreeze = (o) => { Object.values(o).forEach((v) => { if (v && typeof v === "object") deepFreeze(v); }); return Object.freeze(o); };

// ---------------------------------------------------------------- applyEdits: random files against a plain reference ----------------------------------------------------------------

test("AC-D5-WR-1 applyEdits: 2,000 seeded random files, every picked subset of the matches (all, none, some) gives exactly the reference text", async () => {
  const { applyEdits } = await model();
  let files = 0, edits = 0, withBom = 0, noEol = 0, crlf = 0;
  for (const mode of ["plain", "regex"]) {
    const rand = seeded(mode === "plain" ? 7 : 11);
    for (let i = 0; i < 1000; i++) {
      const g = genFile(rand, { mode, to: PLAIN[i % PLAIN.length] });
      files++; edits += g.edits.length;
      if (g.text.startsWith("﻿")) withBom++;
      if (!/\n$/.test(g.text)) noEol++;
      if (g.text.includes("\r\n")) crlf++;
      const picks = [new Set(g.edits.map((e) => e.index)), new Set(), new Set(g.edits.filter(() => rand() < 0.5).map((e) => e.index))];
      for (const picked of picks) {
        const chosen = g.edits.filter((e) => picked.has(e.index)).sort(() => rand() - 0.5).map(({ index, old, ...m }) => ({ path: "a.txt", ...m }));
        const r = applyEdits(g.text, deepFreeze(chosen));
        assert.equal(r.ok, true, `file ${mode} #${i}: ${JSON.stringify(g.text)} edits ${JSON.stringify(chosen)}`);
        assert.equal(r.text, g.expect(picked), `file ${mode} #${i}: ${JSON.stringify(g.text)} picked ${[...picked]}`);
      }
    }
  }
  assert.ok(files >= 2000 && edits > 2000, `${files} files, ${edits} edits`);
  assert.ok(withBom > 100 && noEol > 100 && crlf > 100, `the generator covers BOM (${withBom}), no final newline (${noEol}) and CRLF (${crlf})`);
});
const PLAIN = ["bar", "", "$1", "a$$b", "$", "${x}", "foo", "'\"`", "-x", "\\n", "é😀", "foofoo", "$&", "$`", "$'"];

test("AC-D5-WR-1 applyEdits: a replacement is text, never a pattern ($&, $1, $$, $`, $' stay as typed), and a replacement that holds the query is not searched again", async () => {
  const { applyEdits } = await model();
  for (const to of ["$&", "$1", "$$", "$`", "$'", "foofoo", "$<n>"]) {
    assert.deepEqual(applyEdits("a foo b foo\n", [edit(1, "a foo b foo", 2, 5, to), edit(1, "a foo b foo", 8, 11, to)]), { ok: true, text: `a ${to} b ${to}\n` }, to);
  }
});

test("AC-D5-WR-1 applyEdits: the same match twice on a line, matches that touch, and edits given in any order", async () => {
  const { applyEdits } = await model();
  const line = "foo foo";
  const e = [edit(1, line, 0, 3, "X"), edit(1, line, 4, 7, "Y")];
  assert.equal(applyEdits(`${line}\n`, e).text, "X Y\n");
  assert.equal(applyEdits(`${line}\n`, [...e].reverse()).text, "X Y\n");
  const touch = "aaa";
  const t = [edit(1, touch, 0, 1, "1"), edit(1, touch, 1, 2, "22"), edit(1, touch, 2, 3, "")];
  assert.equal(applyEdits("aaa", t).text, "122");
  assert.equal(applyEdits("aaa", [...t].reverse()).text, "122");
});

test("AC-D5-WR-1 applyEdits: a BOM stays, line 1 is read without it; no newline at the end stays; a lone CR and CRLF stay; U+2028 and U+0085 are not line ends", async () => {
  const { applyEdits } = await model();
  assert.equal(applyEdits("﻿foo\nfoo", [edit(1, "foo", 0, 3, "X"), edit(2, "foo", 0, 3, "Y")]).text, "﻿X\nY");
  assert.equal(applyEdits("﻿a foo", [edit(1, "a foo", 2, 5, "")]).text, "﻿a ");
  assert.equal(applyEdits("one\r\ntwo foo\r\nthree", [edit(2, "two foo\r", 4, 7, "X")]).text, "one\r\ntwo X\r\nthree");
  assert.equal(applyEdits("a\rb foo\nc", [edit(1, "a\rb foo", 4, 7, "X")]).text, "a\rb X\nc");
  assert.equal(applyEdits("a b\u0085c foo\nz", [edit(1, "a b\u0085c foo", 6, 9, "X")]).text, "a b\u0085c X\nz");
  assert.equal(applyEdits("foo", []).text, "foo");
  assert.equal(applyEdits("", []).text, "");
});

test("AC-D5-WR-1 applyEdits: offsets count UTF-16 units: emoji, combining marks and a long s before the match (not bytes, not code points)", async () => {
  const { applyEdits } = await model();
  const line = "😀é ſ 日本 foo end";
  const start = line.indexOf("foo");
  assert.equal(applyEdits(`${line}\n`, [edit(1, line, start, start + 3, "X")]).text, "😀é ſ 日本 X end\n");
  assert.equal(applyEdits(`x\n${line}`, [edit(2, line, start, start + 3, "")]).text, "x\n😀é ſ 日本  end");
});

test("AC-D5-WR-1 applyEdits: CRLF with a regex that takes the \\r removes that \\r, and only that one", async () => {
  const { applyEdits, parseReplace, replaceArgs } = await model();
  const dir = scratch("crlf");
  put(dir, "a.txt", "a foo\r\nb foo\r\nc foo\n");
  const { exec } = host();
  const out = await exec("rg", replaceArgs({ query: "foo.*", to: "X", case: true, word: false, regex: true, folder: "" }), { cwd: dir });
  const parsed = parseReplace(out.stdout);
  assert.deepEqual(parsed.matches.map((m) => [m.line, m.text, m.start, m.end, m.to]), [[1, "a foo\r", 2, 6, "X"], [2, "b foo\r", 2, 6, "X"], [3, "c foo", 2, 5, "X"]]);
  assert.equal(applyEdits(readFileSync(join(dir, "a.txt"), "utf8"), parsed.matches).text, "a X\nb X\nc X\n", "the \\r is part of the match, so it goes; the \\n stays");
});

test("AC-D5-WR-1 applyEdits: a line that is not exactly as the search saw it refuses the WHOLE file (changed, moved down by one, gone, shifted offsets)", async () => {
  const { applyEdits } = await model();
  const bad = { ok: false, reason: CHANGED };
  const one = edit(2, "two foo", 4, 7, "X");
  const two = edit(4, "four foo", 5, 8, "Y");
  const text = "one\ntwo foo\nthree\nfour foo\n";
  assert.equal(applyEdits(text, [one, two]).text, "one\ntwo X\nthree\nfour Y\n");
  assert.deepEqual(applyEdits("one\ntwo fo0\nthree\nfour foo\n", [one, two]), bad, "the first line changed: the second match is NOT written either");
  assert.deepEqual(applyEdits("one\ntwo foo\nthree\nfour fo\n", [one, two]), bad, "the second line changed");
  assert.deepEqual(applyEdits("new\none\ntwo foo\nthree\nfour foo\n", [one, two]), bad, "every line moved down by one");
  assert.deepEqual(applyEdits("two foo\nthree\nfour foo\n", [one, two]), bad, "a line above was deleted");
  assert.deepEqual(applyEdits("one\ntwo foo", [one, two]), bad, "the file is shorter: line 4 is gone");
  assert.deepEqual(applyEdits("one\ntwo foo \nthree\nfour foo\n", [one]), bad, "trailing space added to the line");
  assert.deepEqual(applyEdits("one\r\ntwo foo\r\n", [edit(2, "two foo", 4, 7, "X")]), bad, "the line ending changed: the line text now holds a \\r");
  assert.deepEqual(applyEdits("", [one]), bad);
  assert.equal(applyEdits("same foo\nsame foo\n", [edit(2, "same foo", 5, 8, "X")]).text, "same foo\nsame X\n", "a line that is still exactly there is changed");
  assert.deepEqual(applyEdits("same foo\n", [edit(2, "same foo", 5, 8, "X")]), bad, "...but not at another place");
});

test("AC-D5-WR-1 applyEdits: the line text is compared EXACTLY (no Unicode normalization): composed and decomposed forms of the same letters are not the same line", async () => {
  const { applyEdits } = await model();
  const nfc = "caf\u00e9 foo";
  const nfd = "cafe\u0301 foo";
  assert.equal(nfc === nfd, false);
  assert.deepEqual(applyEdits(`${nfd}\n`, [edit(1, nfc, 5, 8, "X")]), { ok: false, reason: CHANGED });
  assert.deepEqual(applyEdits(`${nfc}\n`, [edit(1, nfd, 6, 9, "X")]), { ok: false, reason: CHANGED });
  assert.equal(applyEdits(`${nfd}\n`, [edit(1, nfd, 6, 9, "X")]).text, "cafe\u0301 X\n");
});

test("AC-D5-WR-1 applyEdits: a damaged edit (bad offsets, overlap, a twin, no line) refuses everything and never throws or builds half a text", async () => {
  const { applyEdits } = await model();
  const bad = { ok: false, reason: CHANGED };
  const line = "foo foo";
  const t = `${line}\n`;
  for (const e of [
    [edit(1, line, 0, 3, "X"), edit(1, line, 2, 5, "Y")], [edit(1, line, 0, 3, "X"), edit(1, line, 0, 3, "X")], [edit(1, line, -1, 3, "X")], [edit(1, line, 4, 99, "X")],
    [edit(1, line, 3, 3, "X")], [edit(1, line, 5, 2, "X")], [edit(0, line, 0, 3, "X")], [edit(9, line, 0, 3, "X")], [edit(1.5, line, 0, 3, "X")], [edit(1, line, NaN, 3, "X")],
    [edit(1, line, 0, 3, "X"), edit(1, line, 4, 99, "Y")], [{ line: 1, start: 0, end: 3, to: "X" }],
  ]) {
    assert.deepEqual(applyEdits(t, e), bad, JSON.stringify(e));
  }
  assert.deepEqual(applyEdits(null, [edit(1, line, 0, 3, "X")]), bad);
});

// ---------------------------------------------------------------- the parser on real ripgrep over 2,400 random files ----------------------------------------------------------------

for (const [mode, query, regex, to] of [["plain", "foo", false, "$1-a$$b"], ["regex", "f(o+)", true, "[$1|$$]"]]) {
  test(`AC-D5-WR-1 + WR-4 real rg (${mode}): 1,200 random files in one run: the parser gives each match its line, text, UTF-16 offsets and replacement exactly, and applyEdits gives the reference text`, async () => {
    const { applyEdits, replaceArgs, parseReplace } = await model();
    const dir = scratch(`rand-${mode}`);
    const rand = seeded(mode === "plain" ? 101 : 202);
    const made = [];
    let total = 0;
    for (let i = 0; i < 1200; i++) {
      const g = genFile(rand, { mode, to: mode === "plain" ? to : "x" });
      const path = `d${i % 7}/f ${i}.txt`;
      put(dir, path, g.text);
      made.push({ path, g });
      total += g.matchCount;
    }
    assert.ok(total < 4500, `the 5000 cap must not decide this test (${total} matches)`);
    const out = await host().exec("rg", replaceArgs({ query, to, case: true, word: false, regex, folder: "" }), { cwd: dir, timeout: 30000 });
    const parsed = parseReplace(out.stdout);
    assert.equal(parsed.more, false);
    assert.deepEqual(parsed.odd, []);
    const by = new Map();
    for (const m of parsed.matches) by.set(m.path, [...(by.get(m.path) ?? []), m]);
    let checked = 0;
    for (const { path, g } of made) {
      const got = by.get(path) ?? [];
      const want = g.edits.map((e) => ({ path, line: e.line, text: e.text, start: e.start, end: e.end, to: e.to }));
      assert.deepEqual(got, want, `${path}: ${JSON.stringify(g.text)}`);
      if (!want.length) continue;
      const r = applyEdits(g.text, got);
      assert.equal(r.text, g.expect(new Set(g.edits.map((e) => e.index))), path);
      checked++;
    }
    assert.ok(checked > 600, `${checked} files with matches`);
    assert.equal(by.size, made.filter((x) => x.g.matchCount).length, "no file but the ones with a match");
  });
}

// ---------------------------------------------------------------- the parser: the odd files, the empty matches, the caps ----------------------------------------------------------------

async function find(dir, request, env = {}) {
  const { replaceArgs, parseReplace } = await model();
  const args = replaceArgs({ case: true, word: false, regex: false, folder: "", ...request });
  const old = {};
  for (const [k, v] of Object.entries(env)) { old[k] = process.env[k]; process.env[k] = v; }
  try {
    const out = await host().exec("rg", args, { cwd: dir, timeout: 10000 });
    return { args, out, parsed: parseReplace(out.stdout) };
  } finally {
    for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

test("AC-D5-WR-1 parser: a Latin-1 line (bytes), a binary file (NUL after the first match) and a UTF-16 file never become matches that can be written blindly", async () => {
  const dir = scratch("odd");
  put(dir, "good.txt", "a foo\n");
  put(dir, "latin.txt", Buffer.from("caf\xe9 foo\nok foo\n", "latin1"));
  put(dir, "bin.txt", `${"line foo here\n".repeat(6000)}\0tail foo\n`);
  const u16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("a foo\n", "utf16le")]);
  put(dir, "u16.txt", u16);
  const { parsed } = await find(dir, { query: "foo", to: "bar" });
  const paths = new Set(parsed.matches.map((m) => m.path));
  assert.ok(paths.has("good.txt"));
  assert.ok(!paths.has("latin.txt"), "a Latin-1 line has no text to show or apply");
  assert.ok(!paths.has("bin.txt"), "a binary file has no match");
  assert.deepEqual(parsed.odd.filter((o) => o.path === "latin.txt").map((o) => o.kind), ["bytes"]);
  assert.deepEqual(parsed.odd.filter((o) => o.path === "bin.txt").map((o) => o.kind), ["binary"]);
});

test("AC-D5-WR-1 parser: empty matches (x*) are ignored and a pattern that also matches text keeps only the real matches", async () => {
  const dir = scratch("empty");
  put(dir, "a.txt", "a foo b\nnothing\n");
  assert.deepEqual((await find(dir, { query: "x*", to: "Q", regex: true })).parsed.matches, []);
  const { parsed } = await find(dir, { query: "foo|x*", to: "Q", regex: true });
  assert.deepEqual(parsed.matches.map((m) => [m.line, m.start, m.end, m.to]), [[1, 2, 5, "Q"]]);
});

test("AC-D5-REV-1 parser caps: 5,000 matches are all kept, the 5,001st says `more`; an output cut at 8 MiB drops the torn line and says `more`", async () => {
  const { parseReplace } = await model();
  const dir = scratch("cap");
  put(dir, "five.txt", "foo\n".repeat(5000));
  const a = (await find(dir, { query: "foo", to: "b" })).parsed;
  assert.equal(a.matches.length, 5000);
  assert.equal(a.more, false);
  put(dir, "five.txt", "foo\n".repeat(5001));
  const b = (await find(dir, { query: "foo", to: "b" })).parsed;
  assert.equal(b.matches.length, 5000, "the first 5000");
  assert.equal(b.more, true);
  assert.deepEqual(b.matches.slice(0, 2).map((m) => m.line), [1, 2], "the first ones, in order");
  // Output that exec cut at 8388608 characters: a few huge lines.
  const rows = [];
  const long = "z".repeat(900000);
  for (let i = 0; i < 12; i++) {
    const path = `./f${i}.txt`;
    rows.push(JSON.stringify({ type: "begin", data: { path: { text: path } } }));
    rows.push(JSON.stringify({ type: "match", data: { path: { text: path }, lines: { text: `${long} foo\n` }, line_number: 1, absolute_offset: 0, submatches: [{ match: { text: "foo" }, replacement: { text: "b" }, start: long.length + 1, end: long.length + 4 }] } }));
    rows.push(JSON.stringify({ type: "end", data: { path: { text: path }, binary_offset: null, stats: {} } }));
  }
  const whole = `${rows.join("\n")}\n`;
  assert.ok(whole.length > EXEC_CAP);
  const cut = parseReplace(whole.slice(0, EXEC_CAP));
  assert.equal(cut.more, true);
  assert.ok(cut.matches.length >= 1 && cut.matches.length < 12, `${cut.matches.length} whole matches kept`);
  for (const m of cut.matches) assert.equal(m.text.length, long.length + 4);
  const summary = JSON.stringify({ type: "summary", data: { stats: { matches: 1 } } });
  assert.equal(parseReplace(rows.slice(0, 3).join("\n") + "\n").more, true, "no summary record: the answer is not whole");
  assert.equal(parseReplace(rows.slice(0, 3).concat(summary).join("\n") + "\n").more, false, "with the summary record it is whole");
});

// ---------------------------------------------------------------- R153-3 and R153-7: what rg gives ----------------------------------------------------------------

// What an old ripgrep (13) prints: the same JSON with no `replacement` key in a submatch.
const withoutReplacement = (stdout) => stdout.split("\n").map((l) => { if (!l.includes("replacement")) return l; const e = JSON.parse(l); for (const s of e.data.submatches ?? []) delete s.replacement; return JSON.stringify(e); }).join("\n");

test("AC-D5-WR-4 (R153-3) a replacement counts only as `replacement.text`, a string: an answer with no such key (ripgrep 13) gives nothing to review and says it needs a newer ripgrep", async () => {
  const { parseReplace } = await model();
  const dir = scratch("rg13");
  put(dir, "a.txt", "a foo b\nfoo\n");
  const real = await find(dir, { query: "foo", to: "bar" });
  assert.equal(real.parsed.matches.length, 2);
  assert.equal(real.parsed.needsNewer, false);
  const old = parseReplace(withoutReplacement(real.out.stdout));
  assert.equal(old.needsNewer, true);
  assert.deepEqual(old.matches, [], "no match without its replacement: nothing that could be written with a guessed text");
});

test("AC-D5-WR-4 (R153-3) a replacement given as BYTES is not a replacement: the match is listed as one that cannot be changed", async () => {
  const dir = scratch("repbytes");
  put(dir, "a.txt", "caf\u00e9 z\n");
  put(dir, "b.txt", "ok zz\n");
  const r = await find(dir, { query: "((?-u:\\xC3))(?-u:\\xA9)|zz", to: "[$1]", regex: true });
  const bytes = r.out.stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l)).some((e) => e.type === "match" && (e.data.submatches ?? []).some((s) => s.replacement && s.replacement.bytes !== undefined));
  assert.ok(bytes, "this rg really gives a replacement as bytes for the group \\xC3");
  assert.deepEqual(r.parsed.odd.map((o) => [o.path, o.kind]), [["a.txt", "bytes"]]);
  assert.ok(!r.parsed.matches.some((m) => m.path === "a.txt"));
  assert.deepEqual(r.parsed.matches.map((m) => [m.path, m.to]), [["b.txt", "[]"]]);
});

test("AC-D5-WR-1 (R153-7) the answer is whole only when the summary record of ripgrep is there; else it is cut and says so, also when it is short", async () => {
  const { parseReplace } = await model();
  const dir = scratch("summary");
  put(dir, "a.txt", "foo\nfoo\n");
  put(dir, "b.txt", "foo\n");
  const r = await find(dir, { query: "foo", to: "bar" });
  assert.equal(r.parsed.more, false);
  const lines = r.out.stdout.split("\n").filter(Boolean);
  assert.equal(JSON.parse(lines.at(-1)).type, "summary");
  const cut = parseReplace(`${lines.slice(0, -1).join("\n")}\n`);
  assert.equal(cut.more, true, "the summary is missing");
  assert.ok(cut.matches.length >= 1, "what is there is kept");
  assert.equal(parseReplace(`${lines.slice(0, -3).join("\n")}\n{"type":"mat`).more, true);
  assert.equal(parseReplace("").more, true);
});

test("AC-D5-REV-1 (R153-7) an output cut by exec at its limit with NON-ASCII text (3-byte characters: the string is shorter than the limit) is still seen as cut", async () => {
  const { parseReplace } = await model();
  const line = "\u65e5\u672c\u8a9e".repeat(30000);
  const rows = [];
  for (let i = 0; i < 40; i++) {
    const path = `./f${i}.txt`;
    rows.push(JSON.stringify({ type: "begin", data: { path: { text: path } } }));
    rows.push(JSON.stringify({ type: "match", data: { path: { text: path }, lines: { text: `${line} foo\n` }, line_number: 1, absolute_offset: 0, submatches: [{ match: { text: "foo" }, replacement: { text: "b" }, start: Buffer.byteLength(line) + 1, end: Buffer.byteLength(line) + 4 }] } }));
    rows.push(JSON.stringify({ type: "end", data: { path: { text: path }, binary_offset: null, stats: {} } }));
  }
  rows.push(JSON.stringify({ type: "summary", data: { stats: {} } }));
  const whole = `${rows.join("\n")}\n`;
  const bytes = Buffer.from(whole, "utf8");
  assert.ok(bytes.length > EXEC_CAP);
  const cutText = bytes.subarray(0, EXEC_CAP).toString("utf8").replace(/\ufffd+$/, "");
  assert.ok(cutText.length < EXEC_CAP, "the string is shorter than the limit in characters");
  const r = parseReplace(cutText);
  assert.equal(r.more, true);
  assert.ok(r.matches.length >= 1 && r.matches.length < 40);
  for (const m of r.matches) { assert.equal(m.text.length, line.length + 4); assert.equal(m.end - m.start, 3); }
});

// ---------------------------------------------------------------- WR-4: what rg is told ----------------------------------------------------------------

test("AC-D5-WR-4 the new text is the one rg works out: groups, ${name}, $$ in a regex; `$` is a `$` in plain text", async () => {
  const dir = scratch("dollar");
  put(dir, "a.txt", "ab cd\n");
  const regex = (to, query = "(?P<x>a)(b)") => find(dir, { query, to, regex: true });
  assert.equal((await regex("[$2$1]")).parsed.matches[0].to, "[ba]");
  assert.equal((await regex("[${x}!]")).parsed.matches[0].to, "[a!]");
  assert.equal((await regex("cost $$5")).parsed.matches[0].to, "cost $5");
  assert.equal((await regex("<$0>")).parsed.matches[0].to, "<ab>");
  for (const to of ["a$1b", "$$", "$", "${x}", "$0", "$$$1", "a$", "$$$"]) {
    assert.equal((await find(dir, { query: "ab", to })).parsed.matches[0].to, to, `plain text: ${to}`);
  }
});

test("AC-D5-WR-4 a query or a replacement that starts with `-`, has quotes, `$(...)`, `;`, a backtick or a glob is never an option or a command", async () => {
  const dir = scratch("evil");
  put(dir, "a.txt", "x -x y\n--help z\n-e w\n-- v\nq'\"`$(touch pwn);echo * ok\n");
  const queries = ["-x", "--help", "-e", "--", "q'\"`$(touch pwn);echo * ok", "-"];
  for (const query of queries) {
    const r = await find(dir, { query, to: "ok" });
    assert.equal(r.out.code, 0, `${query}: ${r.out.stderr}`);
    assert.ok(r.parsed.matches.length >= 1, `${query} is found as text`);
    assert.ok(r.parsed.matches.every((m) => m.text.includes(query) && m.text.slice(m.start, m.end).toLowerCase() === query.toLowerCase()), query);
  }
  for (const to of ["-y", "--passthru", "--help", "-r", "--", "$(touch pwn)", "`touch pwn`", ";touch pwn", "'\"", "*", "\\"]) {
    const r = await find(dir, { query: "-x", to });
    assert.equal(r.out.code, 0, `${to}: ${r.out.stderr}`);
    assert.deepEqual(r.parsed.matches.map((m) => m.to), [to], `the replacement ${to} is text`);
    const rx = await find(dir, { query: "-x", to: to.replace(/\$/g, "$$$$"), regex: true });
    assert.deepEqual(rx.parsed.matches.map((m) => m.to), [to], `in regex mode too (with $$): ${to}`);
  }
  assert.equal(existsSync(join(dir, "pwn")), false, "nothing was run");
  const { args } = await find(dir, { query: "-x", to: "-y" });
  assert.ok(!args.some((a) => a === "-x" && args[args.indexOf(a) - 1] !== "-e"), "the query rides behind -e");
});

test("AC-D5-WR-4 toggles and folder: Match case, Whole word, Regex and the folder filter work as in Search, and the folder is never an option", async () => {
  const dir = scratch("toggles");
  put(dir, "a.txt", "Foo foo foobar xfoo\n");
  put(dir, "sub dir/b.txt", "foo in sub\n");
  put(dir, "-d/c.txt", "foo in dash\n");
  const col = async (r) => (await find(dir, { to: "B", ...r })).parsed.matches.filter((m) => m.path === "a.txt").map((m) => m.start);
  assert.deepEqual(await col({ query: "foo", case: true }), [4, 8, 16]);
  assert.deepEqual(await col({ query: "foo", case: false }), [0, 4, 8, 16]);
  assert.deepEqual(await col({ query: "foo", case: true, word: true }), [4]);
  assert.deepEqual(await col({ query: "fo+", case: true, regex: true, word: false }), [4, 8, 16]);
  assert.deepEqual(await col({ query: "fo+", case: true, regex: false }), []);
  const paths = async (folder) => [...new Set((await find(dir, { query: "foo", to: "B", folder })).parsed.matches.map((m) => m.path))].sort();
  assert.deepEqual(await paths("sub dir"), ["sub dir/b.txt"]);
  assert.deepEqual(await paths("-d"), ["-d/c.txt"]);
  assert.deepEqual(await paths(""), ["-d/c.txt", "a.txt", "sub dir/b.txt"]);
});

test("AC-D5-WR-4 paths: spaces, accents (composed and decomposed), a newline and a leading `-` come back whole, relative, with no ./", async () => {
  const dir = scratch("names");
  const names = ["with space.txt", "café.txt", "café 2.txt", "-lead.txt", "-dir/in side.txt", "emoji \u{1F600}.txt", "new\nline.txt"];
  const made = [];
  for (const n of names) { try { put(dir, n, "a foo\n"); made.push(n); } catch { /* the file system refuses it */ } }
  const { parsed } = await find(dir, { query: "foo", to: "B" });
  const got = parsed.matches.map((m) => m.path);
  assert.ok(made.length >= 6);
  for (const n of made) assert.ok(got.some((p) => p.normalize("NFC") === n.normalize("NFC")), `${JSON.stringify(n)} in ${JSON.stringify(got)}`);
  assert.ok(got.every((p) => !p.startsWith("./")));
});

test("AC-D5-WR-4 (R150-8) a personal RIPGREP_CONFIG_PATH changes nothing in what is found or replaced", async () => {
  const dir = scratch("config");
  put(dir, "a.txt", "Foo foo\nfoo foo foo\nlong line with foo in it and more words after\n");
  put(dir, ".hidden.txt", "foo\n");
  put(dir, ".ignore", "ign.txt\n");
  put(dir, "ign.txt", "foo\n");
  const conf = join(scratch("conf"), "rgrc");
  writeFileSync(conf, ["--smart-case", "--max-count=1", "--max-columns=10", "--max-columns-preview", "--hidden", "--no-ignore", "--replace=ZZZ", "--only-matching", "--word-regexp", "--fixed-strings", "--multiline", "--trim", "--glob=!a.txt"].join("\n"));
  const plain = await find(dir, { query: "foo", to: "bar" });
  const mine = await find(dir, { query: "foo", to: "bar" }, { RIPGREP_CONFIG_PATH: conf });
  assert.ok(plain.parsed.matches.length >= 5);
  assert.deepEqual(mine.parsed, plain.parsed);
  const { replaceArgs } = await model();
  const noConfig = replaceArgs({ query: "foo", to: "bar", case: true, word: false, regex: false, folder: "" }).filter((a) => a !== "--no-config");
  const bare = await host().exec("rg", noConfig, { cwd: dir });
  const old = process.env.RIPGREP_CONFIG_PATH;
  process.env.RIPGREP_CONFIG_PATH = conf;
  const without = await host().exec("rg", noConfig, { cwd: dir });
  if (old === undefined) delete process.env.RIPGREP_CONFIG_PATH; else process.env.RIPGREP_CONFIG_PATH = old;
  assert.notEqual(without.stdout.length, bare.stdout.length, "the config file really changes rg (so the test can tell)");
});

test("AC-D5-WR-4 (R153-6) the review searches as Search does: .gitignore of a git repo, hidden files and links are not searched (no --hidden, --no-ignore*, --follow)", async () => {
  const dir = scratch("asSearch");
  execFileSync("git", ["-C", dir, "init", "-q"]);
  put(dir, ".gitignore", "ignored.txt\nbuild/\n");
  put(dir, "ignored.txt", "foo\n");
  put(dir, "build/out.txt", "foo\n");
  put(dir, ".hidden.txt", "foo\n");
  put(dir, "sub/b.txt", "foo\n");
  put(dir, "keep.txt", "foo\n");
  link(dir, join(dir, "sub"), "linked-folder");
  link(dir, join(dir, "keep.txt"), "linked-file.txt");
  const search = await host().exec("rg", rgArgs({ query: "foo", case: true, word: false, regex: false, folder: "" }), { cwd: dir });
  const searchFiles = [...new Set(search.stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.type === "match").map((e) => e.data.path.text.replace("./", "")))].sort();
  const mine = [...new Set((await find(dir, { query: "foo", to: "b" })).parsed.matches.map((m) => m.path))].sort();
  assert.deepEqual(searchFiles, ["keep.txt", "sub/b.txt"]);
  assert.deepEqual(mine, searchFiles);
  const { replaceArgs } = await model();
  const args = replaceArgs({ query: "foo", to: "b", case: true, word: false, regex: false, folder: "" });
  for (const bad of ["--hidden", "-.", "--no-ignore", "--no-ignore-vcs", "--no-ignore-dot", "--no-ignore-parent", "--no-ignore-global", "--no-ignore-files", "-u", "-uu", "-uuu", "--unrestricted", "--follow", "-L", "--binary", "-a", "--text"]) assert.ok(!args.includes(bad), bad);
});

test("AC-D5-REV-1 same files as Search: ignore rules (.ignore, hidden, .git) as Search; no per-file limit; a file over 1 MB is still found (the review lists it apart)", async () => {
  const dir = scratch("same");
  put(dir, "a.txt", "foo\n".repeat(150));
  put(dir, ".ignore", "ign.txt\n");
  put(dir, "ign.txt", "foo\n");
  put(dir, ".hid.txt", "foo\n");
  put(dir, ".git/config", "foo\n");
  put(dir, "big.txt", `${"filler line of text here\n".repeat(60000)}foo\n`);
  const search = await host().exec("rg", rgArgs({ query: "foo", case: true, word: false, regex: false, folder: "" }), { cwd: dir });
  const searchFiles = new Set(search.stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.type === "match").map((e) => e.data.path.text.replace("./", "")));
  const mine = (await find(dir, { query: "foo", to: "b" })).parsed;
  const files = new Set(mine.matches.map((m) => m.path));
  assert.deepEqual([...files].filter((p) => p !== "big.txt").sort(), [...searchFiles].sort(), "the same files, so the same ignore rules");
  assert.equal(mine.matches.filter((m) => m.path === "a.txt").length, 150, "no limit for each file (Search stops at 100)");
  assert.ok(files.has("big.txt"), "a 1.4 MB file is found, so the review can list it with its reason");
  assert.ok(!searchFiles.has("big.txt"));
});

test("AC-D5-WR-4 replaceArgs: every item is a string, the same input gives the same argv, and an empty replacement is an empty replacement", async () => {
  const { replaceArgs } = await model();
  const a = replaceArgs({ query: "foo", to: "", case: false, word: true, regex: false, folder: "" });
  assert.ok(a.every((x) => typeof x === "string"));
  assert.deepEqual(a, replaceArgs({ query: "foo", to: "", case: false, word: true, regex: false, folder: "" }));
  assert.ok(a.includes("--json") && a.includes("--no-config"));
  const dir = scratch("emptyto");
  put(dir, "a.txt", "a foo b\n");
  const r = await find(dir, { query: "foo", to: "" });
  assert.deepEqual(r.parsed.matches.map((m) => m.to), [""]);
  await wait(1);
  assert.equal(readText(dir, "a.txt"), "a foo b\n", "a search never writes");
});
