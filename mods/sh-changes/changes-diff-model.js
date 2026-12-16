// The pure model of the Changes diff view (D2a): the wide layout, the stored choices, the rows of a body and the keys.
// No Herdr and no gpui here, so Node tests import it. The rows come from diff.js (unified or split, then cut to the width).
import { unifiedRows, splitRows, wrapRows, wrapCols, cellWidth, numWidth, viewMode } from "./diff.js";
import { MAX_ROWS } from "./changes.js";
import { rowKey } from "./changes-viewed.js";
import { contextRaw, stateOf } from "./changes-context.js";

export const WIDE_MIN = 700; // px of the module at which the expanded Changes shows the file column beside the diff
export const LIST_W = 260;
// The file column can be dragged: its least width, and what the diff keeps.
const COLUMN_MIN = 180;
const DIFF_MIN = 320;
// The width drawn in a module of `width` px: the one the person chose, inside what there is. Anything damaged is the first width.
export const columnWidth = (chosen, width) =>
  Math.round(Math.max(COLUMN_MIN, Math.min(Number.isFinite(chosen) ? chosen : LIST_W, (Number.isFinite(width) ? width : Infinity) - DIFF_MIN)));
export const DIFF_KEY = "slate-herdr.changes.diff";
// The diff sits in an inset box: 12 px of margin and 1 px of border on each side.
const INSET = 26;
const KEPT_CUTS = 4;

// Wide: the module is expanded and has its width (the first frame has none: the stack).
export const isWide = ({ full, width } = {}) => full === true && Number.isFinite(width) && width >= WIDE_MIN;

// The name, the toggles and the two write Buttons fit in one bar of the header from this width of the diff on.
const ONE_BAR_MIN = 560;
export const isOneBar = (wide, width) => wide && width >= ONE_BAR_MIN;

// The stored choices: { v: 1, mode, wrap, files }. Nothing stored, or anything damaged, gives Split, Wrap on and Files on.
export function readDiffPrefs(raw) {
  const ok = raw !== null && typeof raw === "object" && !Array.isArray(raw) && raw.v === 1;
  return { v: 1, mode: ok && raw.mode === "unified" ? "unified" : "split", wrap: !ok || raw.wrap !== false, files: !ok || raw.files !== false };
}

// Per hunks array: the rows of each mode, and the last few cuts of them (by mode and columns). The rows are built once and kept.
const built = new WeakMap();

// Where a cut piece sits in its whole line: the colors of code are read on the line, not on the piece. cell -> { id, text, at }.
// `id` is one object for all the pieces of a line, so what is read on the line is kept once for them.
const origins = new WeakMap();
// The whole line of a cell and where the cell starts in it; a cell that was not cut is its own line.
export const lineOf = (cell) => origins.get(cell) ?? { id: cell, text: cell.text, at: 0 };

// wrapRows gives the pieces of a line in order, the later ones marked `cont`.
function noteOrigins(raw, cut) {
  const sides = (r) => (r.type === "pair" ? [r.left, r.right] : r.type === "line" ? [r] : []);
  const uncut = new Set(raw);
  const whole = raw.flatMap((r) => { const cells = sides(r); return cells.length ? [cells] : []; });
  let n = -1;
  const open = [null, null];
  for (const row of cut) {
    const cells = sides(row);
    if (!cells.length) continue;
    if (!cells.some((c) => c?.cont)) n += 1;
    if (uncut.has(row)) continue;
    cells.forEach((cell, i) => {
      if (!cell || cell.kind === "note") return;
      if (!cell.cont) open[i] = { id: {}, text: whole[n][i].text, at: 0 };
      origins.set(cell, { ...open[i] });
      open[i].at += cell.text.length;
    });
  }
}

// The characters that fit in a code cell of `width` px of diff (Infinity while the width is not known).
// Unified shows one number column where diff.js counts two, so the code cell is wider by one.
export function colsOf(rows, mode, width) {
  if (!(width > 0)) return Infinity;
  return wrapCols(cellWidth(width - INSET + (mode === "split" ? 0 : numWidth(rows)), rows, mode));
}

// A piece of a cut line takes the key of its line and its place in it, so a key names the same row whatever opens above it (R159.2).
function keyPieces(raw, cut) {
  let n = -1, piece = 0;
  for (const row of cut) {
    const cont = row.type === "pair" ? Boolean(row.left?.cont || row.right?.cont) : Boolean(row.cont);
    if (cont) piece += 1;
    else { n += 1; piece = 0; }
    if (raw[n].key !== undefined) row.key = piece ? `${raw[n].key}~${piece}` : raw[n].key;
  }
}

// The rows of `owner` (built by rawOf(mode) once), cut to the width when Wrap is on.
function rowsFor(owner, rawOf, mode, width, wrap) {
  if (!built.has(owner)) built.set(owner, { raw: {}, cuts: new Map() });
  const entry = built.get(owner);
  const raw = (entry.raw[mode] ??= rawOf(mode));
  if (!wrap || !(width > 0)) return raw;
  const cols = colsOf(raw, mode, width);
  const key = `${mode}:${cols}`;
  if (!entry.cuts.has(key)) {
    if (entry.cuts.size >= KEPT_CUTS) entry.cuts.delete(entry.cuts.keys().next().value);
    const cut = wrapRows(raw, mode, cols);
    noteOrigins(raw, cut);
    keyPieces(raw, cut);
    entry.cuts.set(key, cut);
  }
  return entry.cuts.get(key);
}

// The rows to draw for the hunks of a body: { mode, note, rows }. `width` is the diff's width in px (not known yet: unified, no cut).
// `note` is true when Split is chosen but the width is too small for it.
export function bodyRows({ hunks, prefs, width }) {
  const { mode, note } = viewMode(prefs.mode, width);
  const raw = (m) => (m === "split" ? splitRows(hunks) : unifiedRows(hunks));
  return { mode, note, rows: Array.isArray(hunks) && hunks.length > 0 ? rowsFor(hunks, raw, mode, width, prefs.wrap) : [] };
}

// The rows of a body on screen: the uncut rows bodyRows gives for its hunks, with the gaps between them and the lines open in them
// (changes-context.js) and a key on each, then cut to the width. Kept per hunks and state of its context: `body.open` is a new object at
// every change.
export function viewRows({ body, prefs, width }) {
  const { mode, note } = viewMode(prefs.mode, width);
  const hunkRows = () => bodyRows({ hunks: body.hunks, prefs: { ...prefs, wrap: false }, width }).rows;
  return { mode, note, rows: rowsFor(stateOf(body), (m) => contextRaw(body, m, hunkRows()), mode, width, prefs.wrap) };
}

// Whether two looks (from the view: wide, column, oneBar, mode, note, cols, splitReason, rows) draw the same layout and the same cut of rows.
export const sameLayout = (a, b) => ["wide", "column", "oneBar", "mode", "note", "cols", "splitReason"].every((k) => a[k] === b[k]) && (a.rows === b.rows || (a.rows?.length === 0 && b.rows?.length === 0));

const KEYS = new Map([["j", "next"], ["down", "next"], ["k", "prev"], ["up", "prev"], ["s", "mode"], ["w", "wrap"], ["v", "viewed"], ["f", "whole"]]);

// The action of a key of the lists or the diff, or null.
export const keyAction = (keystroke) => KEYS.get(keystroke) ?? null;

// What a key of the diff does to the picked hunk: the next (1), the previous (-1), no pick (0); null for another key.
export const hunkStep = (keystroke) => ({ "]": 1, n: 1, "[": -1, p: -1, escape: 0 })[keystroke] ?? null;

// The places of the hunk titles in the rows of a diff, in order. Kept per rows array: it is built once and never changed.
const titles = new WeakMap();
export function titleRows(rows) {
  if (!titles.has(rows)) titles.set(rows, rows.flatMap((r, i) => (r.type === "hunk" ? [i] : [])));
  return titles.get(rows);
}

// The hunk `step` places from the picked one (it stays at the ends). With no pick: the first title from row `top` down (1), or the last
// one above it (-1). null with no hunk.
export function nextHunk(rows, picked, step, top) {
  const at = titleRows(rows), last = at.length - 1;
  if (last < 0) return null;
  const below = at.findIndex((i) => i >= top);
  const to = picked !== null ? picked + step : step > 0 ? (below < 0 ? last : below) : (below < 0 ? last : below - 1);
  return Math.min(last, Math.max(0, to));
}

// The row `step` places from `row` (-1 or 1) in the two lists, or null at the end.
export function stepFrom(rows, row, step) {
  const at = rows.findIndex((r) => rowKey(r) === rowKey(row));
  return at < 0 ? null : rows[at + step] ?? null;
}

// The first row that is not viewed, looking after `row` and then from the top; null when every other row is viewed.
export function nextUnviewed(rows, row, viewedKeys) {
  const at = rows.findIndex((r) => rowKey(r) === rowKey(row));
  const order = [...rows.slice(at + 1), ...rows.slice(0, Math.max(0, at))];
  return order.find((r) => !viewedKeys.has(rowKey(r))) ?? null;
}

// Why the Split toggle is off, or null: the width has no room for two columns, or there is nothing to show (R119.8).
export function splitReason(width, rows) {
  if (viewMode("split", width).note) return "Split needs a wider panel";
  return rows?.length ? null : "Nothing to show in columns";
}

// The rows the two lists draw: the first MAX_ROWS of each. j and k go through these only.
export const drawnRows = (staged, notStaged) => [...staged.slice(0, MAX_ROWS), ...notStaged.slice(0, MAX_ROWS)];

// The place of a row among the direct children of the lists element (the two titles and the rows), or null when it is not drawn.
export function listChild(staged, notStaged, row) {
  const drawn = Math.min(staged.length, MAX_ROWS);
  const inStaged = staged.slice(0, MAX_ROWS).findIndex((r) => rowKey(r) === rowKey(row));
  if (inStaged >= 0) return 1 + inStaged;
  const inNot = notStaged.slice(0, MAX_ROWS).findIndex((r) => rowKey(r) === rowKey(row));
  return inNot >= 0 ? 1 + drawn + 1 + inNot : null;
}

const cellId = (c, no) => (c ? `${c.kind}:${no}:${c.cont ? 1 : 0}:${c.text}` : "-");

// What names a row of the diff, so the same line can be found again in another read. The new number is not in it: a line added
// above moves it. The old number stays while the index does.
export function rowId(row) {
  if (row.type === "pair") return `pair|${cellId(row.left, row.left?.no)}|${cellId(row.right, "")}`;
  if (row.type === "line") return `line|${row.kind}|${row.old}|${row.cont ? 1 : 0}|${row.text}`;
  return `${row.type}|${row.title ?? row.text}`;
}

// Where the line that was row `top` of `before` is in `after`: the nearest row with the same id, else 0 (the top).
export function anchorIndex(before, after, top) {
  if (!(top > 0) || top >= before.length) return 0;
  const id = rowId(before[top]);
  let best = 0, gap = Infinity;
  after.forEach((r, i) => {
    if (rowId(r) === id && Math.abs(i - top) < gap) { best = i; gap = Math.abs(i - top); }
  });
  return best;
}

// Why Viewed is off for a row, or null: a folder has no content to compare, and neither has a row a press found no signature for.
export function viewReason(row, noSig) {
  if (row.path.endsWith("/") || noSig.has(rowKey(row))) return "A folder or a submodule has no content to compare";
  return null;
}
