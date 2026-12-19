// Files menu model (D1): the rows of the tree menu, the targets it posts, the requests to Search, Changes and Git, Open with and Reveal.
// Pure: no herdr, gpui-kit or gpui-base import, so Node tests import it. Paths are relative to the folder shown; "" is the root.
import { routeModule } from "./panel.js";
import { MAC_ONLY } from "./files-ops-model.js";
import { absOf } from "./files-path-model.js";

const NO_REPO = "Not a git repository";
const NO_CHANGE = "No changes in this file";

// The path below the root, with no leading "/" or "./". `path` may be relative or absolute.
export function copyRelativeText({ root, path }) {
  const base = String(root ?? "").replace(/\/+$/, "");
  let rel = String(path ?? "");
  if (base && rel.startsWith(`${base}/`)) rel = rel.slice(base.length + 1);
  return rel.replace(/^(?:\.\/)+/, "").replace(/^\/+/, "");
}

const LABELS = {
  "open-window": "Open in new Slate window", "open-with": "Open with…", "open-changes": "Open in Changes", history: "History of this file", reveal: "Reveal in Finder", "new-file": "New file here",
  "new-folder": "New folder here", duplicate: "Duplicate", copy: "Copy", paste: "Paste", "copy-path": "Copy path",
  "copy-relative": "Copy relative path", rename: "Rename…", delete: "Delete…", find: "Find in folder",
};
const PATH_COPIES = ["copy-path", "copy-relative"];
const FILE_IDS = ["open-window", "open-with", "open-changes", "history", "reveal", "new-file", "new-folder", "duplicate", "copy", "paste", "copy-path", "copy-relative", "rename", "delete"];
const FOLDER_IDS = FILE_IDS.filter((id) => id !== "history" && id !== "open-window").map((id) => (id === "open-changes" ? "find" : id));
const ROOT_IDS = ["new-file", "new-folder", "paste", "find", "reveal", "copy-path"];
const MULTI_IDS = ["copy", "copy-path", "copy-relative", "delete"];

const notIn = (modules, id) => Array.isArray(modules) && !modules.includes(id);
const NOT_IN = { search: "Search is not in this layout", changes: "Changes is not in this layout", git: "Git is not in this layout" };

// The reason a row cannot run, or null. A remote place blocks everything but the two path copies.
function reasonFor(id, { remote, modules, repo, changed }) {
  if (remote && !PATH_COPIES.includes(id)) return MAC_ONLY;
  if (id === "find" && notIn(modules, "search")) return NOT_IN.search;
  if (id === "history" && notIn(modules, "git")) return NOT_IN.git;
  if (id !== "open-changes") return null;
  if (notIn(modules, "changes")) return NOT_IN.changes;
  if (repo === false) return NO_REPO;
  if (changed === false) return NO_CHANGE;
  return null;
}

// The rows of a tree menu. `local` rows are done by the popup (a path copy); the others post a request.
// picked = the outermost selected rows [{ path, dir }] when the row is one of 2 or more, else empty.
export function treeMenu({ row, root, remote, picked, modules, repo, changed }) {
  const ctx = { remote, modules, repo, changed };
  const many = Array.isArray(picked) && picked.length >= 2;
  const isRoot = Boolean(row.root) || !row.path;
  const ids = many ? MULTI_IDS : isRoot ? ROOT_IDS : row.dir ? FOLDER_IDS : FILE_IDS;
  const items = ids.map((id) => ({
    id,
    label: many && id === "delete" ? `Delete ${picked.length} items…` : LABELS[id],
    disabled: reasonFor(id, ctx),
    local: PATH_COPIES.includes(id),
  }));
  if (many) {
    const texts = { "copy-path": picked.map((p) => absOf(root, p.path)).join("\n"), "copy-relative": picked.map((p) => copyRelativeText({ root, path: p.path })).join("\n") };
    return { items, texts, target: { paths: picked } };
  }
  const texts = { "copy-path": absOf(root, row.path) };
  if (!isRoot) texts["copy-relative"] = copyRelativeText({ root, path: row.path });
  return { items, texts, target: { path: row.path, dir: Boolean(row.dir) } };
}

// ---- the items of a menu request, read again: a relative path below the folder shown ----
function readItem(raw) {
  if (typeof raw !== "object" || raw === null || typeof raw.path !== "string" || !raw.path) return null;
  if (raw.path.startsWith("/") || raw.path.includes("\0") || raw.path.split("/").includes("..")) return null;
  return { path: raw.path, dir: typeof raw.dir === "boolean" ? raw.dir : raw.kind === "dir" || raw.kind === "root" };
}

// -> [{ path, dir }] or null when the list is empty or one item is not a clean path below the folder shown.
export function readTargets(raw) {
  if (!Array.isArray(raw) || !raw.length) return null;
  const items = raw.map(readItem);
  return items.every(Boolean) ? items : null;
}

// ---- Find in folder, Open in Changes and History of this file: a request for another module, and the commands that show it ----
let sequence = 0;
function request(module, { root, path, state, now }, fields) {
  if (!state?.modules?.includes(module)) return { ok: false, reason: NOT_IN[module] };
  if (!Number.isFinite(now)) return { ok: false, reason: "No time to date the request" };
  if (typeof path !== "string" || path.startsWith("/") || path.includes("\0") || path.split("/").includes("..")) return { ok: false, reason: "That item is outside the folder shown" };
  sequence += 1;
  const id = `f${now.toString(36)}-${sequence.toString(36)}`;
  const shown = state?.active === module && state.hidden !== true;
  return { ok: true, request: { id, at: now, module, ...fields(absOf(root, path)) }, commands: shown ? [] : routeModule(state, module, null) };
}

export const findRequest = (args) => request("search", args, (abs) => ({ folder: abs }));
export const changesRequest = (args) => request("changes", args, (abs) => ({ path: abs }));
export const historyRequest = (args) => request("git", args, (abs) => ({ historyOf: abs }));

// ---- Reveal in Finder and Open with ----
// The fixed list. `path` null is the default app. TextEdit is offered for files only.
export const APPS = [
  { id: "default", label: "Default app", path: null, filesOnly: false },
  { id: "vscode", label: "Visual Studio Code", path: "/Applications/Visual Studio Code.app", filesOnly: false },
  { id: "obsidian", label: "Obsidian", path: "/Applications/Obsidian.app", filesOnly: false },
  { id: "textedit", label: "TextEdit", path: "/System/Applications/TextEdit.app", filesOnly: true },
];

// The rows of the Open with popup: Default app always, the others when found (`installed` = their ids).
export function openWithMenu({ dir, installed }) {
  const found = Array.isArray(installed) ? installed : [];
  return APPS.filter((app) => app.path === null || (found.includes(app.id) && !(dir && app.filesOnly)))
    .map((app) => ({ id: `app-${app.id}`, label: app.label, disabled: null, local: false }));
}

export const openArgs = ({ app, abs }) => ["/usr/bin/open", app?.path ? ["-a", app.path, abs] : [abs]];
export const revealArgs = (abs) => ["/usr/bin/open", ["-R", abs]];
