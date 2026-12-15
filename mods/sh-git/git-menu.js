// The rows of the right-click menus of Git: a commit, a file of the detail, a row of Refs (AC-D4-MENU-1, ADR-0010).
// Pure. Each builder gives { items, texts, target }: `disabled` is the reason in words or null, a `local` row is a copy the popup does.
import { shortHash } from "./git-model.js";
import { sendPlan } from "./git-view-model.js";

const MAX_BRANCHES = 5;
const NAMES = { files: "Files", changes: "Changes" };

// The six writes (lib git-ops.js), by the row they belong to.
const OP_ROWS = {
  commit: [["branch-at", "New branch here…"], ["tag-at", "New tag here…"]],
  local: [["branch-delete", "Delete branch…"]],
  stash: [["stash-apply", "Apply"], ["stash-pop", "Pop…"], ["stash-drop", "Drop…"]],
};

const copy = (id, label) => ({ id, label, disabled: null, local: true });
const ask = (id, label, reason) => ({ id, label, disabled: reason, local: false });

// whyNot(action) gives the reason one of the six cannot run, or null; left out, they are not offered.
const opRows = (kind, whyNot) => (whyNot ? (OP_ROWS[kind] ?? []).map(([id, label]) => ask(id, label, whyNot(id))) : []);

// Why another module cannot be shown, or null.
export const missingModule = (modules, id) => (modules?.includes(id) ? null : `${NAMES[id]} is not in this layout`);

// branches = the names of the branches on the commit. compare: another commit is selected.
export function commitMenu({ commit, branches = [], agent, compare, whyNot }) {
  const names = branches.slice(0, MAX_BRANCHES).map((name, i) => [`copy-branch-${i}`, name]);
  return {
    items: [
      copy("copy-hash", "Copy hash"), copy("copy-short", "Copy short hash"), copy("copy-subject", "Copy subject"),
      ...names.map(([id, name]) => copy(id, `Copy branch name: ${name}`)),
      ...opRows("commit", whyNot),
      ...(compare ? [ask("compare", "Compare with the selected commit", null)] : []),
      ask("send", "Send to agent", sendPlan({ commit, agent }).reason ?? null),
    ],
    texts: { "copy-hash": commit.hash, "copy-short": shortHash(commit.hash), "copy-subject": commit.subject, ...Object.fromEntries(names) },
    target: { commit: commit.hash },
  };
}

// changed: the file has changes in the working tree now.
export const fileMenu = ({ root, path, changed, modules }) => ({
  items: [
    copy("copy-path", "Copy path"), ask("open-files", "Open in Files", missingModule(modules, "files")),
    ask("open-changes", "Open in Changes", missingModule(modules, "changes") ?? (changed ? null : "No changes in this file")),
    ask("history", "History of this file", null),
  ],
  texts: { "copy-path": `${root}/${path}` },
  target: { path },
});

function compareRow(row, base) {
  if (!base) return ask("compare-base", "Compare with the base branch", "No base branch found");
  return ask("compare-base", `Compare with ${base.name}`, base.full === row.full ? "This is the base branch" : null);
}

export const isBranch = (row) => row.kind === "local" || row.kind === "remote";

// reason: why the branch cannot be switched to, or null. base: what it is compared with (lib baseOf); left out, the row is not offered.
// pr: its pull request (lib marksOf). `sha` names the commit or the stash of the row as it is drawn: a place such as stash@{0} moves.
export const refMenu = ({ row, reason, base, pr, whyNot }) => ({
  items: [
    copy("copy-name", "Copy name"), ask("show-history", "Show in history", row.kind === "stash" ? "A stash is not in the history" : null),
    ...(isBranch(row) && base !== undefined ? [compareRow(row, base)] : []),
    ...(isBranch(row) ? [ask("switch", "Switch to it…", reason)] : []),
    ...(pr?.url ? [ask("open-pr", `Open pull request #${pr.number}`, null)] : []),
    ...opRows(row.kind, whyNot),
  ],
  texts: { "copy-name": row.name },
  target: { key: row.key, ...(whyNot ? { sha: row.sha } : {}) },
});
