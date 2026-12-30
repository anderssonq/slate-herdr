// The pages of the history of Git, and the history of one file (AC-D4-FH-1, 2, R137, R140, R142, R143). Functions of the module view `view`
// (main.js). view.fileLog = { id, path, start, commits, hasMore } | null: the history of `path` (relative to the root), drawn in place of the
// whole one, which stays in view.read. `start`: the commit it starts at, null for HEAD. Each of its commits has the `path` the file had
// then. `id`: the logTicket it was asked with, so an answer for another repo, another file or an older history never lands in it.
import { notify } from "herdr";
import { io } from "./git-io.js";
import { LOG_PAGE } from "./git-log.js";
import { fileLogArgs } from "./git-file-log.js";
import { refsKey } from "./git-model.js";
import { isInOtherRepo, readCommitFile, readFileHistory, readHistory, readStart } from "./git-read.js";
import { endCompare, isComparing } from "./git-compare-ctl.js";

const NOT_HERE = "That file is not in this repo";
const NO_HISTORY = "Git has no history of this file yet";
const say = (title) => notify({ title, level: "info" });
const whereOf = ({ read }) => ({ root: read.root, on: null });

// The next page of the list drawn.
export function loadMore(view, cx) {
  const { read, fileLog } = view, { commits, hasMore } = fileLog ?? read ?? {};
  if (!hasMore) return;
  const where = whereOf(view), skip = commits.length, key = refsKey(read.snap), { tips } = read, ticket = ++view.moreTicket;
  cx.spawn(async (c) => {
    const page = await (fileLog ? readFileHistory(io, where, fileLog.path, { skip, start: fileLog.start }) : readHistory(io, where, { skip }));
    // Dropped when the focus moved, another page was asked, or the list changed (HEAD, the refs, a tip of another worktree, another file) meanwhile.
    const now = view.read, list = fileLog ? view.fileLog : now;
    if (ticket !== view.moreTicket || now?.state !== "ready" || now.root !== where.root || refsKey(now.snap) !== key || now.tips !== tips
      || list?.id !== fileLog?.id || list.commits.length !== skip) return;
    if (page.error) { say(page.error); return; }
    const longer = { ...list, commits: [...list.commits, ...page.commits], hasMore: page.hasMore };
    if (fileLog) view.fileLog = longer;
    else view.read = longer;
    c.notify();
  });
}

// `abs`: the absolute path of the file; `shown`: the commit of the detail it was asked from, or null. A file with no history here gets words and changes
// nothing. A press on a commit and a request that come while it is read win: they take the next logTicket.
export function askFileHistory(view, abs, cx, shown = null) {
  // Outside a repo there is no root, so no path is below it.
  const { root } = view.read, path = abs.startsWith(`${root}/`) ? abs.slice(root.length + 1) : null;
  if (!fileLogArgs(root, path, 1)) { say(NOT_HERE); return; }
  const ticket = ++view.logTicket, where = whereOf(view), { snap } = view.read;
  cx.spawn(async (c) => {
    const start = shown && await readStart(io, where, snap.head, shown), page = await readFileHistory(io, where, path, { start });
    const elsewhere = page.commits?.length === 0 && await isInOtherRepo(io, where, path);
    if (ticket !== view.logTicket) return;
    if (!page.commits?.length) { say(page.error ?? (elsewhere ? NOT_HERE : NO_HISTORY)); return; }
    if (isComparing(view)) endCompare(view, c);
    view.fileLog = { id: ticket, path, start, ...page };
    if (refsKey(view.read.snap) !== refsKey(snap)) refreshFileHistory(view, c);
    view.focus.focus();
    view.openDetail(c, true);
    view.reveal(view.selected, c);
    c.notify();
  });
}

// The refs moved: the same pages are read again, from the same start. The last re-read asked is the one that lands. The list stays when
// git does not answer, and goes when the file has no history there any more.
export function refreshFileHistory(view, cx) {
  if (!view.fileLog) return;
  const { id, path, start, commits } = view.fileLog, where = whereOf(view), ticket = ++view.rereadTicket;
  cx.spawn(async (c) => {
    const page = await readFileHistory(io, where, path, { start, count: Math.max(LOG_PAGE, commits.length) });
    if (ticket !== view.rereadTicket || view.fileLog?.id !== id || page.error) return;
    if (!page.commits.length) { say(NO_HISTORY); leave(view, c); return; }
    // Load more brought a page meanwhile: read as many as are drawn now.
    if (page.hasMore && page.commits.length < view.fileLog.commits.length) { refreshFileHistory(view, c); return; }
    view.fileLog = { id, path, start, ...page };
    view.reselect(c);
    c.notify();
  });
}

// The person gives the whole history back: a file history that is being read is dropped too.
export function closeFileHistory(view, cx) {
  view.logTicket++;
  leave(view, cx);
}

// The whole history again. The selection stays when it is loaded there.
function leave(view, cx) {
  view.fileLog = null;
  view.reselect(cx);
  view.reveal(view.selected, cx);
  cx.notify();
}

// A commit of a file history opens on that file, by the name it had then. The detail holds the first files of a big commit only: a file past
// them is read on its own and drawn first, unless the person chose or opened another one meanwhile.
export function openLogFile(view, cx) {
  const { detail, chosen, patchTicket } = view, asked = view.compare ? null : view.fileLog?.commits.find((c) => c.hash === view.selected);
  if (!asked || !detail?.files || view.open?.path === asked.path) return;
  if (detail.files.some((f) => f.path === asked.path)) { view.clickFile(asked.path, cx); return; }
  if (detail.count === detail.files.length) return;
  cx.spawn(async (c) => {
    const file = await readCommitFile(io, whereOf(view), asked, asked);
    if (!file || view.chosen !== chosen || view.patchTicket !== patchTicket) return;
    view.detail = { ...detail, files: [file, ...detail.files] };
    view.clickFile(file.path, c);
  });
}
