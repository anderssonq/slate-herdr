// Portions derived from herdr-powertools (Stefano Ginella), packages/git-diff/mods/git-diff/syntax.js, Apache-2.0; modified (see NOTICE).
// Light syntax colors for one line of a diff: comments, strings, numbers and keywords. A diff can start in the middle of a file, so
// a token is read from the text of its own line only. A scanner, not one big regex: an unterminated quote cannot make it slow.
// Pure: no imports.

const COMMON = "as break case catch class const continue default do else enum export extends false finally for foreach from function if import in let new null private public return static super switch this throw true try type undefined var void while yield";
const words = (list) => new Set(list.split(" "));
const SLASH = { line: ["//"], block: [["/*", "*/"]] };

const slash = { ...SLASH, words: words(`${COMMON} async await interface implements instanceof of readonly require use namespace struct fn func go defer mut pub use match impl self`) };
const php = { line: ["//", "#"], block: SLASH.block, hashAttr: true, words: words(`${COMMON} abstract array echo endif final isset namespace null parent self unset use`) };
const hash = { line: ["#"], block: [], words: words(`${COMMON} and async await def elif end except fi lambda None not or pass print raise require then with`) };
const css = { line: [], block: SLASH.block, words: words("important inherit initial revert unset") };
const data = { line: ["#"], block: [], words: words("true false null yes no") };
const json = { ...SLASH, words: words("true false null") };
const markup = { line: [], block: [["<!--", "-->"]], words: new Set() };
const sql = { line: ["--"], block: SLASH.block, lower: true, words: words("alter and as by create delete distinct drop exists from group insert into join limit not null on order select table union update values where") };

const endings = new Map();
for (const [grammar, list] of /** @type {[grammar: any, list: string][]} */ ([
  [slash, "js jsx ts tsx mjs cjs mts cts java kt cs go rs c cc cpp h hpp swift dart vue svelte"],
  [php, "php phtml"], [hash, "py rb sh bash zsh fish pl"], [css, "css scss less"],
  [data, "yml yaml toml ini"], [json, "json jsonc"], [markup, "html htm xml svg"], [sql, "sql"],
])) {
  for (const ending of list.split(" ")) endings.set(ending, grammar);
}

// The grammar of a file by the end of its name (any case), or null. A name with no dot after its first character has none.
export function language(path) {
  if (typeof path !== "string") return null;
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? endings.get(name.slice(dot + 1).toLowerCase()) ?? null : null;
}

const NUMBER = /(?:0[xob][0-9a-f_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:e[+-]?\d[\d_]*)?)\b/iy;
const IDENT = /[a-z_][a-z0-9_]*/iy;
const WORD_CHAR = /\w/;
const QUOTES = new Set(['"', "'", "`"]);

// The end of the string that opens at `at` (past its closing quote), or -1 when this line never closes it.
function stringEnd(text, at) {
  const quote = text[at];
  for (let i = at + 1; i < text.length; i += 1) {
    if (text[i] === "\\") i += 1;
    else if (text[i] === quote) return i + 1;
  }
  return -1;
}

// [{ start, end, tone }] in order, never overlapping, inside `text`. A null language has none.
export function spans(text, grammar) {
  const out = [];
  if (!grammar || !text) return out;
  // A quote that found no end has none later in the line either (the scan from a later one meets the same characters).
  const open = new Set();
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const line = grammar.line.find((p) => text.startsWith(p, i) && !(grammar.hashAttr && p === "#" && text[i + 1] === "["));
    if (line) {
      out.push({ start: i, end: text.length, tone: "comment" });
      break;
    }
    const block = grammar.block.find(([from]) => text.startsWith(from, i));
    if (block) {
      const close = text.indexOf(block[1], i + block[0].length);
      const end = close < 0 ? text.length : close + block[1].length;
      out.push({ start: i, end, tone: "comment" });
      i = end;
    } else if (QUOTES.has(c) && !open.has(c)) {
      const end = stringEnd(text, i);
      if (end < 0) {
        open.add(c);
        i += 1;
      } else {
        out.push({ start: i, end, tone: "string" });
        i = end;
      }
    } else if (c >= "0" && c <= "9" && !(i > 0 && WORD_CHAR.test(text[i - 1]))) {
      NUMBER.lastIndex = i;
      const m = NUMBER.exec(text);
      if (m) {
        out.push({ start: i, end: i + m[0].length, tone: "number" });
        i += m[0].length;
      } else i += 1;
    } else if (/[a-z_]/i.test(c)) {
      IDENT.lastIndex = i;
      const word = IDENT.exec(text)[0];
      if (grammar.words.has(grammar.lower ? word.toLowerCase() : word)) out.push({ start: i, end: i + word.length, tone: "keyword" });
      i += word.length;
    } else i += 1;
  }
  return out;
}

// A cut never falls between the two halves of a surrogate pair.
const inPair = (text, at) => at > 0 && at < text.length && text.charCodeAt(at - 1) >= 0xd800 && text.charCodeAt(at - 1) <= 0xdbff;

// The text cut where a span or the word range starts or ends: [{ text, tone | null, word }]. Joined, it is exactly `text`.
// `word` = [start, end) in UTF-16 units or null; an empty range marks nothing.
export function pieces(text, word, found) {
  if (!text) return [];
  const mark = word && word[1] > word[0] ? word : null;
  if (!mark && found.length === 0) return [{ text, tone: null, word: false }];
  const cuts = new Set([0, text.length]);
  for (const at of [...(mark ?? []), ...found.flatMap((s) => [s.start, s.end])]) {
    if (at > 0 && at < text.length) cuts.add(inPair(text, at) ? at - 1 : at);
  }
  const order = [...cuts].sort((a, b) => a - b);
  const out = [];
  let k = 0;
  for (let n = 0; n + 1 < order.length; n += 1) {
    const start = order[n], end = order[n + 1];
    while (k < found.length && found[k].end <= start) k += 1;
    out.push({
      text: text.slice(start, end),
      tone: k < found.length && found[k].start <= start ? found[k].tone : null,
      word: Boolean(mark) && start >= mark[0] && end <= mark[1],
    });
  }
  return out;
}
