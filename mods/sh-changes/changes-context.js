// The lines git left out between the hunks of a diff (AC-D2-CTX-1..4, R157-R159): where the gaps are, their lines from the one big read,
// whether that read holds the diff on screen, and the raw rows of a body with its open gaps. Pure: no Herdr, no gpui.
// A gap { at, count, old, new } sits before hunk `at` (hunks.length: after the last); `old` and `new` number its first line on each side.
// The context of a body is `body.open` = { full, total, reason, whole, shown }: the big read (null before it), the lines of the new side,
// why the file cannot show whole, Whole file, and the lines shown per gap. Every change makes a new object, so the rows built for one
// state are kept with it (changes-diff-model.js), and another body starts closed.
import { splitRows, unifiedRows } from "./diff.js";
import { isWhole } from "./changes-hunk.js";

export const CONTEXT_STEP = 40;
// The -U of the big read: every gap of a file small enough to show whole fits in it, so the read is one hunk from the first line to the last.
export const BIG_CONTEXT = 20000;
const MAX_LINES = 20000;
const MAX_BYTES = 1048576;
// The display read has -U3: a last hunk that ends in fewer unchanged lines reached the end of the file.
const TAIL = 3;

export const closedContext = () => ({ full: null, total: null, reason: null, whole: false, shown: {} });

// git numbers a side with no lines by the line before it.
const firstOf = (start, count) => (count === 0 ? start + 1 : start);

// The gaps of `hunks` with lines in them. Without `total` (before the big read) there is none after the last hunk; nor after a cut diff.
export function gapsOf(hunks, total, { more } = {}) {
  if (!Array.isArray(hunks)) return [];
  const gaps = [];
  let old = 1, now = 1;
  hunks.forEach((hunk, at) => {
    const first = firstOf(hunk.newStart, hunk.newCount);
    if (first > now) gaps.push({ at, count: first - now, old, new: now });
    old = firstOf(hunk.oldStart, hunk.oldCount) + hunk.oldCount;
    now = first + hunk.newCount;
  });
  const last = hunks.at(-1);
  if (last && Number.isFinite(total) && total >= now && !(more > 0) && isWhole(last)) gaps.push({ at: hunks.length, count: total - now + 1, old, new: now });
  return gaps;
}

const byNew = new WeakMap();
function contextByNew(full) {
  if (!byNew.has(full)) byNew.set(full, new Map(full.flatMap((h) => h.lines).filter((l) => l.kind === "context").map((l) => [l.new, l])));
  return byNew.get(full);
}

// The first `shown` lines of a gap (the last ones before the first hunk: the ones next to it), in file order, from the big read.
export function contextRows(full, gap, shown) {
  const n = Math.min(gap.count, shown);
  if (!Array.isArray(full) || !(n > 0)) return [];
  const lines = contextByNew(full), first = gap.new + (gap.at === 0 ? gap.count - n : 0);
  return Array.from({ length: n }, (_v, i) => lines.get(first + i)).filter(Boolean);
}

// The state after one more press on the gap.
export const nextShown = (gap, shown) => Math.min(gap.count, shown + CONTEXT_STEP);

const same = (a, b) => a.kind === b.kind && a.old === b.old && a.new === b.new && a.text === b.text && Boolean(a.cr) === Boolean(b.cr);
const changed = (lines) => lines.filter((l) => l.kind === "add" || l.kind === "del");

// Whether the big read holds the diff on screen: each hunk line for line, in order, and its changed lines are all the changed lines of the
// read (the first ones when `more` says the screen was cut). A change between two hunks, or after the last, is no match.
export function matchesHunks(full, hunks, { more } = {}) {
  try {
    if (!Array.isArray(full) || !Array.isArray(hunks) || hunks.length === 0) return false;
    const all = full.flatMap((h) => h.lines);
    let at = 0;
    for (const hunk of hunks) {
      while (at < all.length && !same(all[at], hunk.lines[0])) at += 1;
      if (!hunk.lines.every((line, j) => all[at + j] !== undefined && same(all[at + j], line))) return false;
      at += hunk.lines.length;
    }
    const want = hunks.flatMap((h) => changed(h.lines)), have = changed(all);
    if (more > 0 ? want.length > have.length : want.length !== have.length) return false;
    return want.every((line, i) => same(line, have[i]));
  } catch {
    return false;
  }
}

// The UTF-8 bytes of a text: a pair of surrogates is one character of 4 bytes.
function utf8(text) {
  let n = 0;
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    n += unit < 0x80 ? 1 : unit < 0x800 || (unit >= 0xd800 && unit <= 0xdfff) ? 2 : 3;
  }
  return n;
}

// The new side of the big read: its last line number and about its bytes (a line ending each). A read that is not the whole file ends
// past line 20,000, so it is too large either way.
export function fileSize(full) {
  let lines = 0, bytes = 0;
  for (const line of full.flatMap((h) => h.lines)) {
    if (typeof line.new !== "number") continue;
    lines = Math.max(lines, line.new);
    bytes += utf8(line.text) + (line.cr ? 2 : 1);
  }
  return { lines, bytes };
}

export const wholeReason = ({ lines, bytes }) => (lines > MAX_LINES || bytes > MAX_BYTES ? "Too large to show whole" : null);

// Before the big read the end of the file is not known: a last hunk that ends in unchanged lines may have more after it (R158).
function tailUnknown(hunks, more) {
  const last = hunks.at(-1), end = last ? last.lines.slice(-TAIL) : [];
  return !(more > 0) && Boolean(last) && isWhole(last) && end.length === TAIL && end.every((l) => l.kind === "context");
}

// One object for each pair of hunks and state of their context: what is built for a body is kept on it, so a render reads no hunk line
// (AC-D2-DIFF-6), and new hunks or a new state build again.
const states = new WeakMap();
export function stateOf({ hunks, open }) {
  if (!states.has(hunks)) states.set(hunks, new WeakMap());
  const byOpen = states.get(hunks);
  if (!byOpen.has(open)) byOpen.set(open, {});
  return byOpen.get(open);
}

// The gaps a body offers now; before the big read the one after the last hunk has no count (null).
function findGaps({ hunks, more, open }) {
  if (open.full) return open.reason ? [] : gapsOf(hunks, open.total, { more });
  const gaps = gapsOf(hunks, null, { more });
  return tailUnknown(hunks, more) ? [...gaps, { at: hunks.length, count: null }] : gaps;
}
export function openGaps(body) {
  const state = stateOf(body);
  state.gaps ??= findGaps(body);
  return state.gaps;
}

// Why Whole file is off for a body, or null.
export function wholeOff(body) {
  if (!body?.hunks) return "No lines to show";
  if (body.open.reason) return body.open.reason;
  return body.open.full || openGaps(body).length ? null : "Every line shows already";
}

const lineCount = (n) => `${n} ${n === 1 ? "line" : "lines"}`;
// A context line has no hunk: a hunk of its own gives it the shape diff.js draws, and the title row of that hunk is dropped.
const asRows = (draw, lines) => draw([{ oldStart: 0, oldCount: 0, newStart: 0, newCount: 0, section: "", lines }]).slice(1);

// One number for each body (its hunks), the first part of every key of its rows: a press taken from another body names no row (R160 (1)).
const bodies = new WeakMap();
let lastBody = 0;
const bodyId = (hunks) => {
  if (!bodies.has(hunks)) bodies.set(hunks, ++lastBody);
  return bodies.get(hunks);
};

// The rows of a body in `mode` before any cut, each with a key that names it whatever opens around it (R159.2): after the body number,
// a title `t<at>`, a hunk line `h<at>.<j>`, a context line `c<new number>`, the Show row of a gap `g<at>` and its Hide row `x<at>`.
// Before the first hunk the hidden lines are the first ones, so its Show row comes above the lines shown; elsewhere below them.
// `hunkRows` are the rows of the hunks in `mode`, uncut, as bodyRows (changes-diff-model.js) gives them: each hunk starts with its title.
export function contextRaw(body, mode, hunkRows) {
  const draw = mode === "split" ? splitRows : unifiedRows, { open } = body, id = bodyId(body.hunks);
  const keyed = (rows, keyOf) => rows.map((r, j) => ({ ...r, key: `${id}:${keyOf(j)}` }));
  const gaps = new Map(openGaps(body).map((g) => [g.at, g]));
  const gapRows = (gap) => {
    const lines = gap.count === null ? [] : contextRows(open.full, gap, open.whole ? gap.count : open.shown[gap.at] ?? 0);
    const hidden = gap.count === null ? null : gap.count - lines.length;
    const show = hidden === 0 ? [] : [{ type: "gap", at: gap.at, key: `${id}:g${gap.at}`, text: hidden === null ? "Show more lines" : `Show ${hidden} unchanged ${hidden === 1 ? "line" : "lines"}` }];
    const hide = lines.length && !open.whole ? [{ type: "hide", at: gap.at, key: `${id}:x${gap.at}`, text: `Hide ${lineCount(lines.length)}` }] : [];
    const shown = keyed(asRows(draw, lines), (j) => `c${lines[j].new}`);
    return gap.at === 0 ? [...show, ...hide, ...shown] : [...shown, ...show, ...hide];
  };
  const ofHunk = body.hunks.map(() => []);
  let at = -1;
  for (const row of hunkRows) {
    if (row.type === "hunk") at += 1;
    ofHunk[at].push(row);
  }
  const parts = ofHunk.flatMap((rows, n) => [
    gaps.has(n) ? gapRows(gaps.get(n)) : [],
    keyed(rows, (j) => (j === 0 ? `t${n}` : `h${n}.${j}`)),
  ]);
  if (gaps.has(body.hunks.length)) parts.push(gapRows(gaps.get(body.hunks.length)));
  return parts.flat();
}
