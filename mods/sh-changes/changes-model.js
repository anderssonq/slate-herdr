// The pure model of the Changes module: header text, the status rows and their two lists, marks and numbers, the row
// actions and the view states (the diff rows are in changes-diff-model.js). No git runs here and nothing imports herdr or gpui-kit.
// Colors are theme names (closed list in tokens.js), never a value: the view maps a name to theme()[name].
import { parseBranch } from "./changes.js";
import { classOf, confirmOf, reasonOf } from "./changes-actions.js";
import { stateOf } from "./states.js";
import { runningText } from "./commit.js";

// The branch name, "detached HEAD", or null with no branch information.
export const branchLabel = (branch) => (!branch ? null : branch.name ?? "detached HEAD");

// "4 files on main"; one file is singular; no label drops " on ...".
export const headerText = (count, label) => `${count} ${count === 1 ? "file" : "files"}${label ? ` on ${label}` : ""}`;

// `git status --porcelain=v1 -z --branch`: { branch, entries: [{ path, from, xy }] }. A rename or copy is followed by its old path.
export function parseEntries(stdout) {
  const parts = String(stdout ?? "").split("\0"), entries = [];
  let branch = null;
  for (let i = 0; i < parts.length; i++) {
    const record = parts[i];
    if (!record) continue;
    if (record.startsWith("## ")) { branch = parseBranch(record); continue; }
    const xy = record.slice(0, 2);
    entries.push({ path: record.slice(3), from: /[RC]/.test(xy) ? parts[++i] || null : null, xy });
  }
  return { branch, entries };
}

// The Files rule: one letter, "U" for a file git does not track, "M" for every other change.
export const markOf = (xy) => (xy === "??" ? "U" : "M");

// `stats` = { staged, notStaged }: Maps of path to { add, del } (parseNumstat). A file in both lists takes the numbers of its
// own list. An untracked file has none (git gives none); a tracked file with no stat is 0.
export function listsOf(entries, stats) {
  const staged = [], notStaged = [];
  const numbers = (map, entry) => (entry.xy === "??" ? { add: null, del: null } : map.get(entry.path) ?? { add: 0, del: 0 });
  for (const entry of entries) {
    const conflict = classOf(entry.xy, entry.path) === "conflict";
    const row = { path: entry.path, from: entry.from, xy: entry.xy, mark: markOf(entry.xy), conflict };
    if (!conflict && entry.xy[0] !== " " && entry.xy[0] !== "?") staged.push({ ...row, section: "staged", ...numbers(stats.staged, entry) });
    if (conflict || entry.xy[1] !== " ") notStaged.push({ ...row, section: "not-staged", ...numbers(stats.notStaged, entry) });
  }
  return { staged, notStaged };
}

// "+4" and "−2" (U+2212); a zero or missing count is blank.
export const numberText = (add, del) => ({ add: add > 0 ? `+${add}` : "", del: del > 0 ? `−${del}` : "" });

export const sectionTitle = (section, count) => `${section === "staged" ? "Staged" : "Not staged"} · ${count}`;

// The pill (Stage or Unstage) and the Discard icon of a row, each with the reason it is disabled or null.
// ctx = { busy: { action } | null, op: "merge" | ... | null, on }.
export function rowActions(row, ctx = {}) {
  const action = row.section === "staged" ? "unstage" : "stage";
  const reason = (name) => (ctx.busy ? runningText(ctx.busy) : reasonOf(name, row, ctx));
  return { pill: { action, label: action === "stage" ? "Stage" : "Unstage", reason: reason(action) }, discard: { reason: reason("discard") } };
}

const files = (n) => `${n} ${n === 1 ? "file" : "files"}`;
const MAX_LISTED = 5;

// The confirm card of a write: { text, lines, yes }. `lines` are the staged paths of a Commit, drawn as plain text.
export function cardView(card) {
  if (card.action === "stage-all") return { text: `Stage all ${files(card.count)}? Every change and every new file goes to Staged.`, lines: [], yes: "Stage all" };
  if (card.action === "commit") {
    const more = card.paths.length - MAX_LISTED;
    return {
      text: `Commit ${files(card.paths.length)} with this message? "${card.message.trim()}"`,
      lines: [...card.paths.slice(0, MAX_LISTED), ...(more > 0 ? [`and ${more} more`] : [])],
      yes: "Commit",
    };
  }
  return { ...confirmOf(card), lines: [] };
}

export const readError = (read) => read.error || "Git could not read this repo";

// What the list area shows: { kind, text, action? } from stateOf. `read` is the last read, null before the first.
// Later reads keep the old rows, so a read in flight shows "Loading…" only when there is nothing to show.
export function viewState({ folder, read, loading }) {
  return stateOf({
    folder,
    repo: read ? read.state !== "norepo" : true,
    loading: loading && !read,
    error: read?.state === "error" ? readError(read) : null,
    empty: read?.state === "ready" && read.count === 0 ? "No changes" : false,
  });
}

const OPEN_FRESH_MS = 5000;

// A request of the key slate-herdr.open is fresh for 5 s.
export const openFresh = (request, now) => Number.isFinite(request?.at) && now - request.at >= 0 && now - request.at < OPEN_FRESH_MS;

// shared("slate-herdr.open") -> { id, row } for a fresh request for Changes that was not handled, else null.
// `path` is absolute and inside `root`; `row` is the not staged row of the file, else the staged one, else null.
export function changesOpenRequest(request, { handled, now, root, rows }) {
  const id = request?.id ?? null;
  if (id === null || id === handled || request.module !== "changes" || !openFresh(request, now)) return null;
  const { path } = request;
  if (typeof path !== "string" || typeof root !== "string" || !root || !path.startsWith(`${root}/`)) return null;
  const rel = path.slice(root.length + 1);
  const parts = rel.split("/");
  if (!rel || rel.includes("\0") || parts.some((p) => !p || p === "." || p === "..")) return null;
  const list = Array.isArray(rows) ? rows.filter((r) => r.path === rel) : [];
  return { id, row: list.find((r) => r.section === "not-staged") ?? list.find((r) => r.section === "staged") ?? null };
}
