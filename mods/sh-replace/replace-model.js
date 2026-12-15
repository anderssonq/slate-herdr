// Replace model, pure (R150 to R153): the one ripgrep command of the review, the parser of its answer, the edits of one file, the tree of
// files and matches with their checks, and the words. No host import, so Node tests import it. The host calls are in replace-run.js.
// A match is { path, line, text, start, end, to }: the line as ripgrep gives it without its "\n", UTF-16 places in it, and the new text.
import { byteWalker, cleanFolder, replaceFlags } from "./search.js";

export const MAX_MATCHES = 5000;
export const CHANGED = "Changed since the search.";
export const BINARY = "binary";
export const NOT_TEXT = "not UTF-8 text";

// ---- the search of the review ----

// The same search as Search, with no limit for each file and no size filter. null: the folder is not a clean relative path (it is never
// widened to the root).
export function replaceArgs({ query, to, case: matchCase, word, regex, folder }) {
  const whole = folder === undefined || folder === null || folder === "";
  if (!whole && !cleanFolder(folder)) return null;
  return [
    "--json", ...replaceFlags(to, regex), matchCase ? "-s" : "-i", ...(word ? ["-w"] : []), ...(regex ? [] : ["-F"]),
    "-e", query, "--", whole ? "." : `./${folder}`,
  ];
}

// The matches of one `match` event. null: ripgrep gave a part of it as bytes, so the file cannot be changed as text.
function matchesOf(path, data) {
  const subs = data.submatches.filter((s) => s.end > s.start);
  if (!subs.length) return [];
  const line = data.lines?.text;
  if (typeof line !== "string" || subs.some((s) => typeof s.match?.text !== "string" || typeof s.replacement?.text !== "string")) return null;
  const text = line.endsWith("\n") ? line.slice(0, -1) : line;
  const at = byteWalker(line);
  return subs.map((s) => ({ path, line: data.line_number, text, start: at(s.start), end: at(s.end), to: s.replacement.text }));
}

// The output of `rg --json --replace`. -> { matches (the first 5000), odd: [{ path, kind: "binary" | "bytes" }], more, needsNewer }
// more: there were more matches, or the answer is not whole (its last record, the summary, is missing). needsNewer: ripgrep gave no new text.
export function parseReplace(stdout) {
  const matches = [], odd = [];
  let more = false, whole = false, needsNewer = false, file = null;
  const close = (kind) => {
    if (!file) return;
    if (kind && (file.bytes || file.matches.length)) odd.push({ path: file.path, kind });
    else {
      const room = MAX_MATCHES - matches.length;
      if (file.matches.length > room) more = true;
      matches.push(...file.matches.slice(0, room));
    }
    file = null;
  };
  const closeNow = () => close(file?.bytes ? "bytes" : null);
  for (const raw of typeof stdout === "string" ? stdout.split("\n") : []) {
    let event;
    try { event = JSON.parse(raw); } catch { continue; }
    if (event?.type === "summary") { whole = true; continue; }
    const data = event?.data, name = data?.path?.text;
    if (typeof name !== "string") continue;
    const path = name.replace(/^\.\//, "");
    if (file?.path !== path) { closeNow(); file = { path, matches: [], bytes: false }; }
    if (event.type === "end") { if (data.binary_offset != null) close("binary"); else closeNow(); }
    if (event.type !== "match" || !Array.isArray(data.submatches)) continue;
    if (data.submatches.some((s) => s.replacement === undefined)) { needsNewer = true; continue; }
    const found = matchesOf(path, data);
    if (!found) file.bytes = true;
    // One by one: a long line can have more matches than a call takes arguments.
    else for (const m of found) file.matches.push(m);
  }
  closeNow();
  return { matches, odd, more: more || !whole, needsNewer };
}

// ---- the edits of one file ----

// `text` with the edits made, only when each one is still exactly there: the same line text at the same line number. Any doubt (a line that
// changed, a place outside the line, two edits that overlap) refuses the whole file. Every other character stays.
// A BOM is U+FEFF at index 0; ripgrep does not count it.
export function applyEdits(text, edits) {
  const refused = { ok: false, reason: CHANGED };
  if (typeof text !== "string") return refused;
  let out = "", copied = 0, line = 1, from = text.startsWith("﻿") ? 1 : 0;
  for (const e of [...edits].sort((a, b) => a.line - b.line || a.start - b.start)) {
    while (line < e.line) {
      const next = text.indexOf("\n", from);
      if (next < 0) return refused;
      from = next + 1;
      line++;
    }
    const next = text.indexOf("\n", from);
    const here = text.slice(from, next < 0 ? text.length : next);
    const inside = Number.isInteger(e.start) && Number.isInteger(e.end) && e.start >= 0 && e.start < e.end && e.end <= here.length;
    if (line !== e.line || here !== e.text || !inside || typeof e.to !== "string" || from + e.start < copied) return refused;
    out += text.slice(copied, from + e.start) + e.to;
    copied = from + e.end;
  }
  return { ok: true, text: out + text.slice(copied) };
}

// ---- the tree of the review ----

const own = (table, key) => (Object.hasOwn(table, key) ? table[key] : undefined);

// `blocked` = { [path]: why it cannot be changed }, `stamps` = { [path]: what the file was right after the search }.
export function reviewTree(parsed, blocked = {}, stamps = {}) {
  const files = new Map();
  for (const m of parsed.matches) {
    if (!files.has(m.path)) files.set(m.path, []);
    files.get(m.path).push({ ...m, checked: true });
  }
  const apart = Object.keys(blocked).map((path) => ({ path, reason: blocked[path], count: files.get(path)?.length ?? 0 }));
  const odd = parsed.odd.map(({ path, kind }) => ({ path, reason: kind === "binary" ? BINARY : NOT_TEXT, count: 0 }));
  return {
    files: [...files].filter(([path]) => own(blocked, path) === undefined).map(([path, matches]) => withStamp({ path, matches }, own(stamps, path))),
    apart: [...apart, ...odd], more: parsed.more,
  };
}
const withStamp = (file, stamp) => (stamp === undefined ? file : { ...file, stamp });

const checkAll = (file, checked) => ({ ...file, matches: file.matches.map((m) => ({ ...m, checked })) });
const inFile = (tree, path, change) => ({ ...tree, files: tree.files.map((f) => (f.path === path ? change(f) : f)) });

export const toggleMatch = (tree, path, line, start) =>
  inFile(tree, path, (f) => ({ ...f, matches: f.matches.map((m) => (m.line === line && m.start === start ? { ...m, checked: !m.checked } : m)) }));
export const toggleFile = (tree, path) => inFile(tree, path, (f) => checkAll(f, fileState(f) !== "all"));
export const selectAll = (tree) => ({ ...tree, files: tree.files.map((f) => checkAll(f, true)) });
export const selectNone = (tree) => ({ ...tree, files: tree.files.map((f) => checkAll(f, false)) });

export function fileState(file) {
  const on = file.matches.filter((m) => m.checked).length;
  return on === 0 ? "none" : on === file.matches.length ? "all" : "some";
}

// What the press writes: the checked matches as the search gave them, without the files that have none.
export function checkedPlan(root, tree) {
  const files = tree.files.map((f) => withStamp({
    path: f.path, matches: f.matches.filter((m) => m.checked).map(({ checked: _checked, ...m }) => m),
  }, f.stamp));
  return { root, files: files.filter((f) => f.matches.length) };
}

export function tally(tree) {
  const on = tree.files.map((f) => f.matches.filter((m) => m.checked).length).filter(Boolean);
  return { matches: on.reduce((a, b) => a + b, 0), files: on.length };
}

// ---- the words ----

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const matchWords = (n) => count(n, "match", "matches");
export const fileWords = (n) => count(n, "file", "files");
export const headline = (tree) => `${matchWords(tree.files.reduce((n, f) => n + f.matches.length, 0))} in ${fileWords(tree.files.length)}`;

// ---- what a row draws of a text (what is written never goes through here) ----

// Characters that do not show or that change the direction of the text around them, and one half of a pair.
const HIDDEN = /[\p{Cc}\p{Cs}\u061C\u200B-\u200F\u2028-\u202E\u2066-\u2069\uFEFF]/u;
// A visible mark for such a character: the control pictures of Unicode, else its number.
function mark(ch) {
  if (!HIDDEN.test(ch)) return ch;
  const code = ch.codePointAt(0);
  if (code === 0x7f) return "␡";
  return code < 0x20 ? String.fromCharCode(0x2400 + code) : `⟨U+${code.toString(16).toUpperCase().padStart(4, "0")}⟩`;
}

// The marks of `chars` that fit in `max` characters as they are drawn.
function fitting(chars, max) {
  const out = [];
  let size = 0;
  for (const ch of chars) {
    const m = mark(ch);
    size += m.length;
    if (size > max) return { out, cut: true };
    out.push(m);
  }
  return { out, cut: false };
}
// The start of a text, then "…" when there is more.
export function startOf(text, max) {
  const { out, cut } = fitting(text, max);
  return out.join("") + (cut ? "…" : "");
}
// The end of a text, with "…" before it when there is more.
export function endOf(text, max) {
  // One more than fits, so that a longer text is seen as cut.
  const { out, cut } = fitting([...text.slice(-max - 1)].reverse(), max);
  return (cut ? "…" : "") + out.reverse().join("");
}

// ---- the rows of the list: what each press and each key acts on ----

// In the order they are drawn, each with the key the list gives back: a file, its matches, and last the files that cannot be changed.
export function rowsOf(tree) {
  const rows = tree.files.flatMap((file) => [
    { key: `check-file:${file.path}`, kind: "file", file },
    ...file.matches.map((match) => ({ key: `check-match:${match.path}:${match.line}:${match.start}`, kind: "match", match })),
  ]);
  if (tree.apart.length) rows.push({ key: "apart", kind: "title" }, ...tree.apart.map((item) => ({ key: `apart:${item.path}`, kind: "apart", item })));
  return rows;
}

export function toggleRow(tree, row) {
  if (row?.kind === "file") return toggleFile(tree, row.file.path);
  return row?.kind === "match" ? toggleMatch(tree, row.match.path, row.match.line, row.match.start) : tree;
}
