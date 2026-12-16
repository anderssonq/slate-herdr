// What comparing does in Git (AC-D4-CMP-1 to 3, R136, R140). Functions of the module view `view` (main.js).
// view.compare = { commit, separate, empty, count }. `commit` stands in for a commit in the detail, as a stash does: its hash is the "to"
// side and its one parent the "from" side (none: no common commit). `empty`: the words when there is nothing to show. The commit selected before
// stays selected under it: it is the one the next compare press starts from.
import { notify } from "herdr";
import { io } from "./git-io.js";
import { shortHash } from "./git-model.js";
import { baseOf } from "./git-compare.js";
import { isLost, readCount, readDefaultBranch, readMergeBase, readPair } from "./git-read.js";

const whereOf = (view) => ({ root: view.read.root, on: null });
const comparison = ({ from, to, title, separate = false, empty = null }) => ({
  separate, empty, count: null, commit: { hash: to, parents: from === null ? [] : [from], subject: title, author: "", at: null },
});

// `make(where)` reads what to compare. An answer that is not the last one asked is dropped. It wins over a file history still being read.
function begin(view, cx, make) {
  const ticket = ++view.compareTicket, where = whereOf(view);
  view.compareAsked = ticket;
  view.logTicket++;
  view.focus.focus();
  cx.spawn(async (c) => {
    const made = await make(where);
    if (ticket !== view.compareTicket) return;
    view.compareAsked = null;
    if (!made) return;
    view.compare = made;
    view.load(c);
    view.openDetail(c);
    c.notify();
    if (made.empty) return;
    const count = await readCount(io, where, made.commit.parents[0], made.commit.hash);
    if (ticket !== view.compareTicket) return;
    view.compare = { ...made, count };
    c.notify();
  });
}

// The commit selected (a stash is not one) and another one that is drawn.
const pairOf = (view, hash) => {
  const anchor = view.commitOf(view.selected), other = view.commits().find((c) => c.hash === hash);
  return anchor && other && anchor !== other ? [anchor, other] : null;
};
export const canCompare = (view, hash) => pairOf(view, hash) !== null;

export function compareWith(view, hash, cx) {
  const pair = pairOf(view, hash);
  if (!pair) return;
  begin(view, cx, async (where) => {
    const { from, to, separate } = await readPair(io, where, ...pair);
    return comparison({ from, to, separate, title: `Comparing ${shortHash(from)} to ${shortHash(to)}` });
  });
}

// What the branch of `row` (a row of Refs) adds since it left its base.
export function compareBase(view, row, cx) {
  const base = view.refs.base(view.read.snap);
  if (base && base.full !== row.full) begin(view, cx, (where) => againstBase(where, base, row));
}

// What the HEAD of the worktree shown adds (the Review of the worktree list). Refs can be closed, so the default branch is read here.
export function compareHead(view, cx) {
  const { snap } = view.read, row = { name: snap.branch ?? shortHash(snap.head), sha: snap.head };
  begin(view, cx, async (where) => {
    const base = baseOf({ refs: snap.refs, head: await readDefaultBranch(io, where) });
    return base ? againstBase(where, base, row) : null;
  });
}

async function againstBase(where, base, row) {
  const { hash: from, error } = await readMergeBase(io, where, base.sha, row.sha);
  if (error) { notify({ title: error, level: "info" }); return null; }
  const none = from === null ? `No common commit with ${base.name}` : null;
  return comparison({ from, to: row.sha, title: `What ${row.name} adds to ${base.name}`, empty: none ?? (from === row.sha ? "Nothing to compare" : null) });
}

// A comparison stands or is being read. Every way to drop one moves compareTicket on.
export const isComparing = (view) => Boolean(view.compare) || view.compareAsked === view.compareTicket;

// Back to the commit that was selected. Until the comparison landed the detail still shows it.
export function endCompare(view, cx) {
  view.compareTicket++;
  if (!view.compare) return;
  view.compare = null;
  if (view.selectedCommit()) view.load(cx);
  else view.reselect(cx);
  cx.notify();
}

// The refs moved: the comparison stands while both its commits are in the history. A list with no page left tells; else git is asked.
export function checkCompare(view, cx) {
  if (!view.compare) return;
  const { read, compareTicket: ticket } = view, { hash, parents: [from = hash] } = view.compare.commit;
  if ([from, hash].every((h) => read.commits.some((c) => c.hash === h))) return;
  if (!read.hasMore) { endCompare(view, cx); return; }
  cx.spawn(async (c) => {
    if (await isLost(io, whereOf(view), from, hash) && ticket === view.compareTicket) endCompare(view, c);
  });
}
