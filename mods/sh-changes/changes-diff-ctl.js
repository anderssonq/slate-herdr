// The presses and keys of the Changes diff: a row of the list (a hunk title picks its hunk, Show and Hide open and close the lines between
// hunks), the hunk and file keys, and Whole file (AC-D2-HUNK-1, AC-D2-KEYS-1, AC-D2-CTX-1..4, R157-R159). Functions of the module view
// `view` (main.js), which owns the body, the pick and the scroll.
import { io } from "./changes-io.js";
import { readFull, readPatch, sameBody } from "./changes-read.js";
import { fileSize, matchesHunks, nextShown, openGaps, wholeReason } from "./changes-context.js";
import { drawnRows, hunkStep, keyAction, nextHunk, stepFrom, titleRows, viewReason } from "./changes-diff-model.js";
import { ROW_H } from "./diff.js";

const topIndex = (view) => Math.floor(view.lines.offset().y / ROW_H);
const topKey = (view) => view.diffLook().rows?.[topIndex(view)]?.key;

// After the context changed: the row that was at the top stays at the top (AC-D2-CTX-2).
function keepTop(view, key, cx) {
  const at = view.diffLook().rows?.findIndex((r) => r.key === key) ?? -1;
  if (at >= 0 && at !== topIndex(view)) view.lines.scroll_to_item(at);
  cx.notify();
}

// The one big read of a body (R157, R158), made at the first press and shared by the presses that wait for it; the patch is read with it.
// When either is not the diff on screen the pick goes before anything else (R159.1) and the diff is read again. An answer for a body
// that is no longer on screen (another file, list or repo, a newer diff) is dropped. -> whether the context of `body` can open.
async function readContext(view, body, cx) {
  if (body.open.full) return true;
  const row = view.selected, where = { root: view.read.root, on: null };
  body.reading ??= Promise.all([readPatch(io, where, row, row.section), readFull(io, where, row, row.section)]);
  const [plain, full] = await body.reading;
  if (view.body !== body) return false;
  if (body.open.full) return true;
  if (!sameBody(plain, body) || !matchesHunks(full, body.hunks, { more: body.more })) {
    if (view.pick?.body === body) view.pick = null;
    body.reading = null;
    cx.notify();
    await view.loadBody(cx);
    return false;
  }
  const size = fileSize(full);
  body.open = { ...body.open, full, total: size.lines, reason: wholeReason(size) };
  return true;
}

// A press on "Show N unchanged lines": 40 more of that gap.
async function showMore(view, at, cx) {
  const body = view.body, top = topKey(view);
  if (!(await readContext(view, body, cx))) return;
  const gap = openGaps(body).find((g) => g.at === at), { shown } = body.open;
  if (gap) body.open = { ...body.open, shown: { ...shown, [at]: nextShown(gap, shown[at] ?? 0) } };
  keepTop(view, top, cx);
}

function hide(view, at, cx) {
  const body = view.body, top = topKey(view);
  body.open = { ...body.open, shown: { ...body.open.shown, [at]: 0 } };
  keepTop(view, top, cx);
}

// Whole file on or off; off closes every gap. A file too large to show whole only gets its reason.
export async function toggleWhole(view, cx) {
  const body = view.body, top = topKey(view);
  if (!body || !(await readContext(view, body, cx))) return;
  if (!body.open.reason) body.open = { ...body.open, whole: !body.open.whole, shown: {} };
  keepTop(view, top, cx);
}

// A press on a row of the diff, by its key: a hunk title picks its hunk, Show and Hide act on their gap, any other row only gives the
// focus. A key whose row is gone does nothing. A pick writes nothing.
export function clickRow(view, key, cx) {
  view.focusDiff.focus();
  const { body, rows } = view.diffLook(), at = rows ? rows.findIndex((r) => r.key === key) : -1, row = rows?.[at];
  if (row?.type === "gap") cx.spawn((c) => showMore(view, row.at, c));
  else if (row?.type === "hide") hide(view, row.at, cx);
  else if (row?.type === "hunk") {
    view.pick = { body, at: titleRows(rows).indexOf(at) };
    cx.notify();
  }
}

// The keys ] or n and [ or p pick the next and the previous hunk and scroll to it; Esc takes the pick off. -> whether there was something to do.
function stepHunk(view, step, cx) {
  const { body, rows, picked } = view.diffLook();
  const at = rows && step !== 0 ? nextHunk(rows, picked, step, topIndex(view)) : null;
  if (step === 0 ? picked === null : at === null) return false;
  view.pick = step === 0 ? null : { body, at };
  if (at !== null) view.lines.scroll_to_item(titleRows(rows)[at]);
  cx.notify();
  return true;
}

// The keys of the lists and the diff: only with the focus on one of them (a click gives it). Anywhere else they are text.
export function keyDown(view, e, cx) {
  const step = hunkStep(e?.keystroke);
  if (step !== null) {
    // The hunk keys are of the diff alone.
    if (view.read?.state === "ready" && view.focusDiff.is_focused() && stepHunk(view, step, cx)) cx.stop_propagation();
    return;
  }
  const action = keyAction(e?.keystroke);
  if (!action || view.read?.state !== "ready" || !(view.focus.is_focused() || view.focusDiff.is_focused())) return;
  cx.stop_propagation();
  const { staged, notStaged } = view.read;
  if (action === "next" || action === "prev") {
    // Only the rows the lists draw, and the list scrolls to the one chosen.
    const drawn = drawnRows(staged, notStaged);
    const row = view.selected ? stepFrom(drawn, view.selected, action === "next" ? 1 : -1) : drawn[0];
    if (row) view.selectByKey(row, cx);
  } else if (action === "viewed") {
    const row = view.selected;
    // In the stack a closed Diff section shows nothing to mark: the first press opens it.
    if (!view.wide() && view.openDiff()) { cx.notify(); return; }
    if (row && !viewReason(row, view.noSig)) cx.spawn((c) => view.toggleViewed(row, true, c));
  } else {
    // A toggle that is off (no room for Split, a picture, a file too large) does nothing.
    const look = view.diffLook();
    if ({ mode: look.splitReason, wrap: look.wrapReason, whole: look.wholeReason }[action]) return;
    if (action === "whole") cx.spawn((c) => toggleWhole(view, c));
    else view.flip(action, cx);
  }
}
