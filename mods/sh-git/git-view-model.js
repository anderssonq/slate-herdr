// The pure model of the Git module: header words, the five pills, the history rows with their lanes, the detail card of a
// commit, the diff rows inside it, the Send plan and the view state. No git runs here and nothing imports herdr or gpui-kit.
// Colors are theme names (closed list in tokens.js), never a value: the view maps a name to theme()[name].
import { shortHash, shownRefs, refsByCommit, pickPill, initialsOf, refsKey } from "./git-model.js";
import { openBodies } from "./sections.js";
import { layoutLanes } from "./git-lanes.js";
import { disabledReason, LABELS } from "./git-actions.js";
import { ago, unifiedRows } from "./diff.js";
import { MAX_LINES } from "./changes.js";
import { isFreshRequest } from "./context.js";
import { stateOf } from "./states.js";
import { isHash } from "./git-refs.js";

const MINUS = "−";
const PILLS = ["fetch", "pull", "push", "branch", "stash"];
const OPEN_HINTS = ["↵ Open diff", "⌘C Copy hash", "⌘↵ Send to agent"];

// "2 ahead of origin", "3 behind origin", both counts in words, nothing when the branch is level, "No upstream" without one.
function syncText(snap) {
  if (!snap.branch) return "";
  if (!snap.upstream) return "No upstream";
  const { ahead, behind } = snap;
  if (ahead === null && behind === null) return "Upstream branch is gone";
  const remote = snap.upstream.remote;
  if (ahead > 0 && behind > 0) return `${ahead} ahead, ${behind} behind ${remote}`;
  if (ahead > 0) return `${ahead} ahead of ${remote}`;
  if (behind > 0) return `${behind} behind ${remote}`;
  return "Up to date";
}

export const headerModel = (snap) => ({
  title: "Git",
  badge: snap.branch ?? `detached at ${shortHash(snap.head)}`,
  sync: syncText(snap),
});

// The reason an action cannot run. The lock can be held by an action only Changes knows (commit, stage-all): lib has no label
// for it, so the words name no action.
export const reasonOf = (action, snap, running) => (running && !LABELS[running.action]
  ? "Another git action is running"
  : disabledReason(action, snap, running));

// The five pills in order. A pill with a reason is disabled at 70 % opacity and the reason is its tooltip.
export const pillsOf = (snap, running) => PILLS.map((action) => {
  const reason = reasonOf(action, snap, running);
  return { action, label: LABELS[action], disabled: reason !== null, reason, opacity: reason === null ? 1 : 0.7 };
});

// The yes button of a confirm card.
export function yesLabel(card) {
  if (card.action === "push") return card.publish ? "Publish" : "Push";
  return { pull: "Pull", branch: "Create branch", stash: "Stash", switch: "Switch", "branch-at": "Create branch", "tag-at": "Create tag",
    "branch-delete": "Delete branch", "stash-apply": "Apply", "stash-pop": "Pop", "stash-drop": "Drop" }[card.action] ?? "Yes";
}

// Who works now in the folder of the repo, one line each. `panes` gives the folder of an agent's pane.
export function agentLines({ agents, panes, root }) {
  const here = new Set(panes.filter((p) => p.cwd === root || p.cwd?.startsWith(`${root}/`)).map((p) => p.pane));
  const names = agents.filter((a) => a.status === "working" && here.has(a.pane)).map(nameOf);
  return [...new Set(names)].map((name) => `${name} is working in this folder.`);
}

// The paths with changes now, read from the text of `git status --porcelain=v2 -z`: how many words come before the path of each kind of row.
const BEFORE_PATH = { 1: 8, 2: 9, u: 10, "?": 1 };
export function changedPaths(statusText) {
  const paths = new Set(), records = String(statusText ?? "").split("\0");
  for (let i = 0; i < records.length; i++) {
    const words = BEFORE_PATH[records[i][0]];
    if (!words) continue;
    paths.add(records[i].split(" ").slice(words).join(" "));
    // A rename has its old path as one more record.
    if (records[i][0] === "2") i++;
  }
  return paths;
}

// ---- sections ----

// A record stored before Refs existed does not name it: Refs starts collapsed there too, also after a Maximize ends.
export function withRefsClosed(state, raw) {
  if (state.collapsed.includes("refs") || Number.isFinite(raw?.sizes?.refs)) return state;
  const close = (s) => ({ ...s, collapsed: [...s.collapsed, "refs"] });
  return { ...close(state), before: state.before && close(state.before) };
}

// ---- history ----

// The lanes of a commits array, laid out once: a new selection or minute on the same array reuses them (R28). `oneLine`: the commits of
// one file, whose real parents are not in the list, so each one is drawn under the one before.
const laned = new WeakMap();
const lanesOf = (commits, oneLine) => {
  const parentsOf = (c, i) => (oneLine ? commits.slice(i + 1, i + 2).map((next) => next.hash) : c.parents);
  if (!laned.has(commits)) laned.set(commits, layoutLanes(commits.map((c, i) => ({ hash: c.hash, parents: parentsOf(c, i) }))));
  return laned.get(commits);
};

const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
const filesText = (n) => plural(n, "file");

// The row above the commits while files have changes. It is no commit: no hash, never selected.
export const UNCOMMITTED = "uncommitted";
const uncommittedRow = (n) => ({
  key: UNCOMMITTED, kind: UNCOMMITTED, hash: null, message: "Uncommitted changes", meta: filesText(n), dot: "dashed", chip: null, selected: false,
});

// The commit rows with their lane (lib layoutLanes), the HEAD dot, the author's initials, the ref chip, and the last row.
// uncommitted = how many files have changes now. compare = { from, to } (hashes) | null: the rows that say "from" and "to".
export function historyModel({ commits, snap, hasMore, now, selected, uncommitted, compare, oneLine }) {
  if (!commits.length) return { rows: [], footer: null, empty: "No commits yet", width: 0 };
  const { rows: lanes, width } = lanesOf(commits, oneLine);
  const refs = refsByCommit(shownRefs(snap));
  const rows = commits.map((c, i) => {
    const age = c.at === null ? "" : ago(c.at, now);
    const picked = pickPill(refs.get(c.hash));
    return {
      key: c.hash, kind: "commit", initials: initialsOf(c.author), author: c.author,
      hash: c.hash, short: shortHash(c.hash), message: c.subject, meta: age ? `${shortHash(c.hash)} · ${age}` : shortHash(c.hash),
      dot: c.hash === snap.head ? "head" : "ring",
      chip: picked ? { label: picked.ref.name, kind: picked.ref.kind, current: Boolean(picked.ref.current), more: picked.more } : null,
      lane: lanes[i], selected: c.hash === selected, mark: ["from", "to"].find((side) => compare?.[side] === c.hash) ?? null,
    };
  });
  if (Number.isInteger(uncommitted) && uncommitted > 0) rows.unshift(uncommittedRow(uncommitted));
  return { rows, width, empty: null, footer: hasMore ? { kind: "more", text: "Load more" } : { kind: "end", text: "Start of history" } };
}

// The commit one step up or down from `selected` (the first when none is selected); the same one at either end.
export function stepCommit(commits, selected, step) {
  if (!commits.length) return null;
  const at = commits.findIndex((c) => c.hash === selected);
  if (at < 0) return commits[0].hash;
  return commits[Math.min(commits.length - 1, Math.max(0, at + step))].hash;
}

// ---- the diff inside the detail card ----

// body = { notice } | { hunks, more? } (git-read.js readCommitPatch) -> rows. A row carries its kind only: git-detail-view.js
// owns the look (the diff colors of Changes, AC-B4-DIFF-1).
// Kept per body: a render that draws the same body again does not pair its words again. Do not change the rows.
const rowsBy = new WeakMap();
export function diffRowsOf(body) {
  if (body.notice) return [{ type: "notice", text: body.notice }];
  let rows = rowsBy.get(body);
  if (!rows) {
    rows = unifiedRows(body.hunks);
    if (body.more > 0) rows.push({ type: "notice", text: `Showing the first ${MAX_LINES} of ${body.more} lines` });
    rowsBy.set(body, rows);
  }
  return rows;
}

// ---- the detail card ----

const MESSAGE_LINES = 12;
// The lines of a message after its subject, 12 at most until `all`; `more` = the lines left out. Git keeps white space before the
// first line of a body; it is cut here, so that line starts where the title does.
export function messageModel({ body, all } = {}) {
  const text = typeof body === "string" ? body.trimStart() : "", lines = text ? text.split("\n") : [], shown = all ? lines : lines.slice(0, MESSAGE_LINES);
  return { lines: shown, more: lines.length - shown.length };
}

const MARKS = { added: "A", deleted: "D", renamed: "R" };
const countText = (sign, n) => (n ? `${sign}${n}` : "");

// `files` = the first files of the commit, `count` = all of them. `open` = { path, body } | null: the file whose diff shows.
export function detailModel({ commit, files, count, now, open }) {
  const age = commit.at === null ? "" : ago(commit.at, now);
  const meta = [shortHash(commit.hash), commit.author, age, filesText(count)].filter(Boolean).join(" · ");
  return {
    title: commit.subject, hash: commit.hash, short: shortHash(commit.hash), meta,
    files: files.map((f) => ({
      path: f.path, from: f.from, name: f.path.slice(f.path.lastIndexOf("/") + 1), mark: MARKS[f.status] ?? "M",
      add: countText("+", f.add), del: countText(MINUS, f.del),
      open: open?.path === f.path, rows: open?.path === f.path ? diffRowsOf(open.body) : null,
    })),
    hints: OPEN_HINTS,
  };
}

// What the detail says of a comparison under its title. count: null until git gave it.
export const compareWords = ({ count, separate }) => [
  ...(count === null ? [] : [plural(count, "commit")]), ...(separate ? ["On separate lines of history"] : []),
];

// ↵ on the open file closes it; ↵ on another moves the open one.
export const nextOpen = (current, path) => (current === path ? null : path);

// The file one step before or after `path` (the first when none is chosen).
export function stepFile(files, path, step) {
  if (!files.length) return null;
  const at = files.findIndex((f) => f.path === path);
  if (at < 0) return files[0].path;
  return files[Math.min(files.length - 1, Math.max(0, at + step))].path;
}

// ⌘C copies the full hash.
export const hashText = (commit) => commit?.hash ?? "";

// ---- Send to agent (AC-MOD-5) ----

const nameOf = (agent) => agent.program?.name ?? agent.program?.key ?? "agent";

// The hash alone: no "@" prefix (a hash is not a path), no newline, nothing the agent could take as Enter.
export function sendPlan({ commit, agent }) {
  if (!agent) return { ok: false, reason: "No agent running" };
  if (!commit) return { ok: false, reason: "No commit selected" };
  if (!isHash(commit.hash)) return { ok: false, reason: "Nothing to send" };
  return { ok: true, text: commit.hash, address: agent.address, name: nameOf(agent), more: "" };
}

// ---- view state and the open request Search writes (plan 2.6) ----

// The words of the states. A read that is ready keeps its rows while the next one loads (no flash to empty).
export function gitState({ folder, read, loading }) {
  if (read?.state === "ready") return { kind: "ready" };
  return stateOf({
    folder, repo: read?.state !== "norepo", loading: loading || (Boolean(folder) && !read),
    error: read?.state === "error" ? read.error : null,
  });
}

// shared("slate-herdr.open") -> the hash to select, the file (an absolute path) whose history is asked or the worktree to review; null when the request is not
// for Git, is stale or already handled.
export function openRequest(request, { handled, now }) {
  const id = request?.id ?? null;
  if (id === null || id === handled || request.module !== "git" || !isFreshRequest(request, now)) return null;
  if (typeof request.historyOf === "string") return { id, historyOf: request.historyOf };
  if (typeof request.review === "string") return { id, review: request.review };
  return isHash(request.commit) ? { id, commit: request.commit } : null;
}

// ---- what a poll keeps ----

// What the module holds after a read of the repo of `old` (null: another repo). `still`: no ref, no tip of `git log --all` and no
// commit of the page read changed, so the history is the same and the pages loaded with Load more stay. A read that says the same
// in all keeps `old` itself: the history model hangs on it, and the module draws nothing again. A read that ends before the
// pages of `old` do (a shallow history that got shorter) is not the same top.
const sameTop = (old, read) => read.commits.every((c, i) => old.commits[i]?.hash === c.hash)
  && ((old.commits.length > read.commits.length && read.hasMore) || (old.commits.length === read.commits.length && old.hasMore === read.hasMore));
export function settle(old, read) {
  const still = Boolean(old) && refsKey(old.snap) === refsKey(read.snap) && old.tips === read.tips && sameTop(old, read);
  if (still && JSON.stringify(old.snap) === JSON.stringify(read.snap)) return { still, read: old };
  return { still, read: still && old.commits.length > read.commits.length ? { ...read, commits: old.commits, hasMore: old.hasMore } : read };
}

// The props of sectionStack with only the views that are drawn open built (sections.js openBodies).
export const openStack = (state, spec, views) => ({ state, spec, bodies: openBodies(state, spec, views) });
