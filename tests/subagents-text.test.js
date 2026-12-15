// AC-SUB-9, plan SUB.1 (p): oneLine(text, max = STEP_MAX) in lib/subagents.js. Hostile text in a description, a command or a step (control
// characters, ANSI, quotes, newlines, direction and zero-width marks) is drawn as one line of plain text.
// Contract used here (SUB.2): not a string gives ""; ANSI sequences are removed; every control, line and direction character becomes a
// space; runs of spaces join; the cut is at `max` code points and the cut text ends with the ellipsis (the whole result is at most `max`
// code points). The file holds only ASCII: every special character is built from its code point, so no hidden character sits in the source.
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const oneLine = async () => (await load("lib/subagents.js")).oneLine;
const points = (s) => [...s].length;
const C = (...codes) => String.fromCodePoint(...codes);
const ESC = C(0x1b);
const ELLIPSIS = C(0x2026);
const LS = C(0x2028);
const PS = C(0x2029);
const EMOJI = C(0x1f600);
const range = (a, b) => `${C(a)}-${C(b)}`;
// Everything that must never reach a drawn line: C0, DEL, C1, line and paragraph separators, bidi and zero-width marks, BOM.
const HIDDEN = new RegExp(`[${range(0, 0x1f)}${range(0x7f, 0x9f)}${LS}${PS}${range(0x200b, 0x200f)}${range(0x202a, 0x202e)}${range(0x2060, 0x2069)}${C(0xfeff)}]`);
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

test("AC-SUB-9 STEP_MAX is 160 (spec S3: 160 characters at most)", async () => {
  assert.equal((await load("lib/subagents.js")).STEP_MAX, 160);
});

test("AC-SUB-9 a value that is not a string gives an empty line, and nothing throws", async () => {
  const f = await oneLine();
  for (const v of [undefined, null, 0, 42, true, {}, [], ["a"], () => "a", Object.create(null)]) assert.equal(f(v), "", String(typeof v));
});

test("AC-SUB-9 plain text stays as it is, quotes and shell characters included", async () => {
  const f = await oneLine();
  assert.equal(f("Run the invented compare tests"), "Run the invented compare tests");
  const quoted = "say \"hi\" and 'bye' `cmd` $(x) \\n <b>&amp;</b> | ; &&";
  assert.equal(f(quoted), quoted);
});

test("AC-SUB-9 newlines, carriage returns and tabs become one space", async () => {
  const f = await oneLine();
  assert.equal(f("line1\nline2\r\nline3\ttab"), "line1 line2 line3 tab");
  assert.equal(f("a\n\n\n\nb"), "a b");
  assert.equal(f("a \n \t b"), "a b");
});

test("AC-SUB-9 ANSI sequences are removed, not drawn", async () => {
  const f = await oneLine();
  assert.equal(f(`${ESC}[31mred${ESC}[0m text`), "red text");
  assert.equal(f(`go ${ESC}[1;31;40mbold${ESC}[0m and ${ESC}[2Jclear${ESC}[H home`), "go bold and clear home");
  assert.doesNotMatch(f(`${ESC}[38;5;196mx${ESC}[m`), /\[38/);
});

test("AC-SUB-9 other control characters (C0, DEL, C1, a lone ESC) become a space", async () => {
  const f = await oneLine();
  assert.equal(f(`a${C(0, 7)}b`), "a b");
  assert.equal(f(`a${C(8)}b${C(0x7f)}c`), "a b c");
  assert.equal(f(`a${C(0x85)}b${C(0x9b)}c`), "a b c");
  assert.equal(f(`a${ESC}b`), "a b");
});

test("AC-SUB-9 line and paragraph separators (U+2028, U+2029) become a space", async () => {
  const f = await oneLine();
  assert.equal(f(`before${LS}after`), "before after");
  assert.equal(f(`before${PS}after`), "before after");
});

test("AC-SUB-9 direction and zero-width marks become a space, so text cannot be drawn backwards or hidden", async () => {
  const f = await oneLine();
  for (const code of [0x202e, 0x202d, 0x202a, 0x202c, 0x200e, 0x200f, 0x2066, 0x2067, 0x2069, 0x200b, 0x200c, 0x200d, 0xfeff]) {
    assert.equal(f(`a${C(code)}b`), "a b", `U+${code.toString(16)}`);
  }
});

test("AC-SUB-9 hostile text of every kind gives a line with no hidden character in it", async () => {
  const f = await oneLine();
  const samples = [
    `rm -rf /\n${ESC}[2K${ESC}[1A fake line`,
    `name${C(0x202e)} gpj.exe`,
    `${C(0, 1, 2)} start`,
    `end ${LS}${PS}\n\r`,
    `${ESC}]0;title${C(7)} osc then text`,
    `tab\tsep${C(0x0b)}vt${C(0x0c)}ff`,
    `mix "q" ${C(0x200b, 0x200d)} 'x' ${ESC}[0m${C(0x85)}`,
  ];
  for (const s of samples) {
    const out = f(s);
    assert.equal(typeof out, "string");
    assert.doesNotMatch(out, HIDDEN, JSON.stringify(s));
    assert.doesNotMatch(out, / {2}/, `runs of spaces join: ${JSON.stringify(s)}`);
  }
});

test("AC-SUB-9 a text of exactly max code points stays; one more is cut with an ellipsis, at most max code points in all", async () => {
  const f = await oneLine();
  const exact = "x".repeat(160);
  assert.equal(f(exact), exact);
  const cut = f("x".repeat(161));
  assert.ok(points(cut) <= 160, `cut has ${points(cut)} code points`);
  assert.ok(cut.endsWith(ELLIPSIS));
  assert.ok(cut.slice(0, -1).split("").every((c) => c === "x") && cut.length > 150, "the cut keeps the start of the text");
});

test("AC-SUB-9 an explicit max replaces the default", async () => {
  const f = await oneLine();
  const cut = f("abcdefghij", 5);
  assert.ok(points(cut) <= 5);
  assert.ok(cut.endsWith(ELLIPSIS));
  assert.ok("abcdefghij".startsWith(cut.slice(0, -1)) && cut.length > 1);
  assert.equal(f("abcde", 5), "abcde");
  const long = f("y".repeat(300), 40);
  assert.ok(points(long) <= 40 && long.endsWith(ELLIPSIS));
});

test("AC-SUB-9 the cut falls on a code point: an emoji at the cut is never split", async () => {
  const f = await oneLine();
  for (const lead of [157, 158, 159, 160]) {
    const out = f(`${"x".repeat(lead)}${EMOJI.repeat(4)}`);
    assert.doesNotMatch(out, LONE_SURROGATE, `lead ${lead}`);
    assert.ok(points(out) <= 160, `lead ${lead}: ${points(out)} code points`);
  }
  const small = f(EMOJI.repeat(6), 4);
  assert.doesNotMatch(small, LONE_SURROGATE);
  assert.ok(points(small) <= 4);
});

test("AC-SUB-9 the cut is made after the clean-up: control characters do not use up the length", async () => {
  const f = await oneLine();
  const out = f(`${`${ESC}[31m`.repeat(50)}${"z".repeat(100)}`);
  assert.equal(out, "z".repeat(100));
});

test("AC-SUB-9 an empty or blank string gives an empty line", async () => {
  const f = await oneLine();
  assert.equal(f(""), "");
  assert.doesNotMatch(f("\n\n\t "), /[^ ]/);
});
