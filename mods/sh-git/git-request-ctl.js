// The requests other modules write for Git in shared("slate-herdr.open"): Search asks for a commit, Files for the history of a file. They
// hold ids, hashes and paths only (plan 2.6). Functions of the module view `view` (main.js): view.pending is the request kept now,
// view.handled the id of the last one that ended.
import { shared } from "herdr";
import { OPEN_KEY } from "./git-menu-ctl.js";
import { openRequest } from "./git-view-model.js";
import { askFileHistory } from "./git-history-ctl.js";
import { compareHead } from "./git-compare-ctl.js";

const PENDING_MS = 60000;

// A fresh request is kept on first sight (also while the first history read runs, P-C-3 (c)); a newer one replaces it. A kept one ends
// after PENDING_MS.
export function noteRequest(view) {
  const now = Date.now();
  if (view.pending && now - view.pending.seen >= PENDING_MS) dropRequest(view);
  const request = openRequest(shared(OPEN_KEY), { handled: view.handled, now });
  if (request && request.id !== view.pending?.id) view.pending = { ...request, seen: now };
}

// Also when the place of the request goes (R72-6). Its id stays handled, so it is not noted again.
export function dropRequest(view) {
  if (view.pending) view.handled = view.pending.id;
  view.pending = null;
}

// A kept request waits for the history. Outside a repo the history of a file has its words at once (R141).
export function canAnswer(view) {
  const state = view.read?.state;
  return Boolean(view.pending) && (state === "ready" || (state === "norepo" && Boolean(view.pending.historyOf)));
}

// Applies the kept request: selects the commit and opens its detail section (AC-B4-GIT-1), or asks for the history of the file.
export function readRequest(view, cx) {
  noteRequest(view);
  if (!canAnswer(view)) return;
  const request = view.pending;
  dropRequest(view);
  if (request.review) {
    if (view.read.root === request.review) compareHead(view, cx);
  } else if (request.commit) view.showCommit(request.commit, cx);
  else askFileHistory(view, request.historyOf, cx);
}
