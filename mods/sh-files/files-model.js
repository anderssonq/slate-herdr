// Files module, pure model (plan 3.3): git marks, tree state and rows, the words of the states, the preview model,
// Copy path, New file checks, Send to agent plan and the open request Search writes (plan 2.6).
// Pure: no herdr, gpui-kit or gpui-base import, so Node tests import it. Marks do not use the copy's markOf (F13, U9).
import { TOTAL, ancestors, relativeTo } from "./files-tree.js";
import { deliveryText, isFreshRequest } from "./context.js";
import { normKey } from "./notes.js";
import { cardFill } from "./tokens.js";
import { PREVIEW_LIMIT, formatSize, nextPlace, BINARY_WORD, GONE_WORD, tooLargeWord } from "./file-kit.js";
import { iconFor } from "./file-icons.js";
import { copyRelativeText } from "./files-menu-model.js";
import { MAC_ONLY } from "./files-ops-model.js";
export { treeMenu, copyRelativeText } from "./files-menu-model.js";

// ---- git marks (U9): "U" untracked, "M" every other change ----
export function markFor(xy) {
  if (typeof xy !== "string" || xy === "!!" || xy.trim() === "") return null;
  return xy === "??" ? "U" : "M";
}

// `git status --porcelain=v1 -z --no-renames` of the repo `top`, as { "<top>/<path>": "M" | "U" }.
export function parseMarks(top, stdout, limit = TOTAL) {
  const marks = {};
  for (const entry of stdout.split("\0").filter(Boolean).slice(0, limit)) {
    const mark = markFor(entry.slice(0, 2));
    if (mark) marks[`${top}/${entry.slice(3)}`] = mark;
  }
  return marks;
}

// The ignored entries of the same status call: the `!! ` ones, as { list: abs paths without a trailing "/", limited }.
// Only the first `limit` are kept; `limited` says that more were there.
export function parseIgnored(top, stdout, limit = 5000) {
  const list = [];
  let limited = false;
  for (const entry of stdout.split("\0")) {
    if (!entry.startsWith("!! ")) continue;
    if (list.length >= limit) { limited = true; break; }
    list.push(`${top}/${entry.slice(3).replace(/\/$/, "")}`);
  }
  return { list, limited };
}

// True when `abs` or a folder above it is in `set` (a name that only shares a prefix is not above).
export function isIgnored(set, abs) {
  let path = typeof abs === "string" ? abs : "";
  while (path) {
    if (set.has(path)) return true;
    const cut = path.lastIndexOf("/");
    if (cut <= 0) return false;
    path = path.slice(0, cut);
  }
  return false;
}

// ---- tree state: { folders: Set<path>, selected: path | null }; every function gives a new tree ----
export const emptyTree = () => ({ folders: new Set(), selected: null });

// Opens a closed folder; closing a folder closes the folders below it (a/b is not a/bc).
export function toggleFolder(tree, path) {
  const folders = new Set(tree.folders);
  if (folders.has(path)) {
    for (const folder of tree.folders) if (folder === path || folder.startsWith(`${path}/`)) folders.delete(folder);
  } else {
    folders.add(path);
  }
  return { ...tree, folders };
}

export const collapseAll = (tree) => ({ ...tree, folders: new Set() });

export const selectFile = (tree, path) => ({ ...tree, folders: new Set(tree.folders), selected: path });

// Opens the folders above `rel` and selects it.
export const revealPath = (tree, rel) => ({ folders: new Set([...tree.folders, ...ancestors(rel)]), selected: rel });

// The rows, depth first. entries: Map<"" | folder path, [{ name, dir }]>; marks: { "<root>/<path>": "M" | "U" }.
// Optional: ignored (Set of abs paths), picked (the selected paths), cursor (the keyboard row), dark (the icon variant).
export function treeRows({ root, entries, folders, selected, marks, ignored, picked, cursor, dark }) {
  const out = [];
  const pickedSet = new Set(picked ?? []);
  const dim = ignored?.size > 0;
  const walk = (prefix, depth) => {
    if (depth > 40) return;
    const parent = prefix ? prefix.slice(prefix.lastIndexOf("/") + 1) : null;
    for (const entry of entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) return;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      const dir = Boolean(entry.dir);
      const open = dir && folders.has(path);
      const dimmed = dim && isIgnored(ignored, `${root}/${path}`);
      out.push({
        path, name: entry.name, dir, depth, open, selected: path === selected, mark: dimmed ? null : marks?.[`${root}/${path}`] ?? null,
        ignored: dimmed, picked: pickedSet.has(path), cursor: path === cursor, icon: iconFor({ name: entry.name, parent, dir, open, dark }),
      });
      if (open) walk(path, depth + 1);
    }
  };
  walk("", 0);
  return out;
}

// ---- whether a read found the same as the one before ----
const sameList = (a, b) => a.length === b.length && a.every((e, i) => e.name === b[i].name && e.dir === b[i].dir);
export const sameEntries = (a, b) => a.size === b.size && [...a].every(([path, list]) => b.has(path) && sameList(list, b.get(path)));
export const sameSet = (a, b) => a.size === b.size && [...a].every((v) => b.has(v));
export const sameMarks = (a, b) => {
  const paths = Object.keys(a);
  return paths.length === Object.keys(b).length && paths.every((path) => a[path] === b[path]);
};

// ---- the words of the states (edge cases) ----
export function filesState({ folder, remote, loading, error, rowCount }) {
  if (!folder) return { kind: "no-folder", text: "No folder for this space" };
  if (remote) return { kind: "remote", text: MAC_ONLY };
  if (error) return { kind: "error", text: String(error), action: "Retry" };
  if (loading && !rowCount) return { kind: "loading", text: "Loading…" };
  if (!rowCount) return { kind: "empty", text: "Empty folder" };
  return { kind: "ready" };
}

// ---- preview ----
export const LEGEND = "M modified · U untracked";
export { PREVIEW_LIMIT, formatSize, nextPlace, BINARY_WORD, GONE_WORD, tooLargeWord };

const TYPES = {
  md: "Markdown", markdown: "Markdown", mdx: "Markdown", js: "JavaScript", mjs: "JavaScript", cjs: "JavaScript", jsx: "JavaScript",
  ts: "TypeScript", tsx: "TypeScript", mts: "TypeScript", cts: "TypeScript", json: "JSON", jsonc: "JSON", yaml: "YAML", yml: "YAML",
  toml: "TOML", html: "HTML", htm: "HTML", css: "CSS", scss: "SCSS", svg: "SVG", sh: "Shell", zsh: "Shell", bash: "Shell",
  py: "Python", rs: "Rust", go: "Go", php: "PHP", lua: "Lua", rb: "Ruby", java: "Java", c: "C", h: "C", cpp: "C++", txt: "Text",
};
const extOf = (name) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};
const typeOf = (name) => TYPES[extOf(name)] ?? (extOf(name) ? extOf(name).toUpperCase() : "Text");

const message = (text, footer) => ({ kind: "message", message: text, footer, legend: LEGEND });

// What the preview draws: a text file (the Editor draws its lines) or one message. text may be null when the file is too large.
export function previewModel({ name, text, size }) {
  const footer = footerOf(name, size);
  if (size > PREVIEW_LIMIT) return message(tooLargeWord(size), footer);
  if (text === null || text === undefined) return message(GONE_WORD, footer);
  if (text.includes("\0")) return message(BINARY_WORD, footer);
  if (text === "") return message("Empty file", footer);
  return { kind: "text", footer, legend: LEGEND };
}

// ---- Copy path, folder name ----
export const copyPathText = ({ root, path, full }) => full ?? `${root}/${path}`;

export function folderName(root) {
  if (!root) return "";
  return String(root).replace(/\/+$/, "").split("/").pop();
}

// ---- New file (AC-FILES-6): the reason in words, or null when the name is fine ----
export function newFileError(name, siblings) {
  const text = typeof name === "string" ? name : "";
  if (!text.trim()) return "Name the file";
  if (text === "." || text === "..") return `A file name cannot be ${text}`;
  if (text.includes("/")) return "A file name cannot contain /";
  const key = normKey(text);
  if ((siblings ?? []).some((s) => normKey(s) === key)) return `${text} already exists`;
  return null;
}

// ---- Send to agent (AC-MOD-5): the plan; files-io.js runs it ----
export function sendPlan({ root, path, agent, space }) {
  if (!agent) return { ok: false, reason: "No agent running" };
  if (!path) return { ok: false, reason: "No file selected" };
  if (space?.machine != null) return { ok: false, reason: "Paths are local to this Mac" };
  const { text } = deliveryText([path], root, agent);
  if (!text) return { ok: false, reason: "Nothing to send" };
  return { ok: true, text, address: agent.address, name: agent.program?.name ?? agent.program?.key ?? "agent", more: "" };
}

// ---- Search -> Files open request (plan 2.6) ----
// -> { id, path (below the root), line } or null when the request is not for Files, is stale, handled or unsafe.
export function openRequest(request, { handled, now, root }) {
  const id = request?.id ?? null;
  if (!request || id === null || id === handled || request.module !== "files" || !isFreshRequest(request, now)) return null;
  if (typeof request.path !== "string" || !request.path) return null;
  const path = request.path.startsWith("/") ? relativeTo(root, request.path) : request.path;
  if (!path || path.split("/").includes("..")) return null;
  const line = Number.isInteger(request.line) && request.line > 0 ? request.line : null;
  return { id, path, line };
}

// True for a fresh, not handled Files request with a path that openRequest refuses: the root itself, a path outside the root or a path
// with a `..` part. Together they split every such request: opened or outside, never both (R65, R67, R67a). With no root it is false.
export function requestOutside(request, { handled, now, root }) {
  const id = request?.id ?? null;
  if (!root || !request || id === null || id === handled || request.module !== "files" || !isFreshRequest(request, now)) return false;
  if (typeof request.path !== "string" || !request.path) return false;
  return openRequest(request, { handled, now, root }) === null;
}

// ---- Syntax colors of the Editor (AC-B2-FILES-2) ----
// The theme name each syntax key reads; every other key reads foreground. A color under 4.5:1 on the card falls back to foreground.
const SYNTAX_KEYS = ["keyword", "string", "comment", "function", "type", "number", "constant", "variable", "operator", "punctuation", "boolean", "string.escape"];
const SYNTAX_SOURCE = {
  comment: "code_comment", keyword: "code_keyword", string: "code_string", "string.escape": "code_keyword",
  number: "code_number", constant: "code_number", boolean: "code_keyword", function: "code_number", type: "code_keyword",
  variable: "code_number", operator: "code_comment",
};

const rgb = (color) => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(typeof color === "string" ? color : "");
  return m ? [m[1], m[2], m[3]].map((h) => parseInt(h, 16) / 255) : null;
};
const luminance = (channels) => {
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
// 4.5:1 or more. A color that is not a hex (a test theme) cannot be measured and is kept.
const legible = (color, ground) => {
  const a = rgb(color), b = rgb(ground);
  if (!a || !b) return true;
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05) >= 4.5;
};

export function syntaxOf(t, dark) {
  const ground = cardFill(t, dark);
  const out = {};
  for (const key of SYNTAX_KEYS) {
    const color = t[SYNTAX_SOURCE[key] ?? "foreground"];
    out[key] = legible(color, ground) ? color : t.foreground;
  }
  return out;
}

// ---- Right-click menus (AC-B2-FILES-3, 4, 10, 16): the tree menu is in files-menu-model.js ----

// The menu of the preview: Copy (the selected text), Copy path, Copy relative path. All three are done by the popup.
export function previewMenu({ value, range, abs, root }) {
  const start = Math.min(range?.start ?? 0, range?.end ?? 0), end = Math.max(range?.start ?? 0, range?.end ?? 0);
  const text = String(value ?? "").slice(start, end);
  return {
    items: [
      { id: "copy", label: "Copy", disabled: end > start ? null : "Nothing selected", local: true },
      { id: "copy-path", label: "Copy path", disabled: null, local: true },
      { id: "copy-relative", label: "Copy relative path", disabled: null, local: true },
    ],
    texts: { copy: text, "copy-path": abs, "copy-relative": copyRelativeText({ root, path: abs }) },
  };
}

// ---- The line of a Search hit (AC-B2-FILES-9) ----
// The UTF-16 range of line `line` (from 1), without its newline; null when the file has no such line.
export function hitRange(text, line) {
  if (typeof text !== "string" || !Number.isInteger(line) || line < 1) return null;
  const rows = text.split("\n");
  if (rows.length > 1 && rows[rows.length - 1] === "") rows.pop();
  if (line > rows.length) return null;
  let start = 0;
  for (let i = 0; i < line - 1; i++) start += rows[i].length + 1;
  const row = rows[line - 1];
  return { start, end: start + row.length - (row.endsWith("\r") ? 1 : 0) };
}

// ---- Rename (AC-B2-FILES-14, R33) ----
// The reason a new name is refused, in words, or null. siblings = the names in the folder (the item itself may be among them).
export function renameError({ name, current, siblings }) {
  const reason = newFileError(name, []);
  if (reason) return reason;
  if (name === current) return "That is the name it already has";
  if (normKey(name) === normKey(current)) return "Changing only the letter case is not supported";
  return newFileError(name, (siblings ?? []).filter((s) => s !== current));
}

// `path` after the item `from` became `to`: the item itself and everything below it move with it.
export function movedPath(path, from, to) {
  if (path === from) return to;
  return typeof path === "string" && path.startsWith(`${from}/`) ? `${to}${path.slice(from.length)}` : path;
}

// The words of the Delete card: the item, and for a folder how many items it holds.
export function confirmText({ name, dir, count }) {
  if (!dir) return `Move ${name} to the Trash?`;
  if (!Number.isInteger(count)) return `Move ${name} and everything inside it to the Trash?`;
  if (count === 0) return `Move ${name} to the Trash?`;
  return `Move ${name} and ${count} ${count === 1 ? "item" : "items"} inside to the Trash?`;
}

// ---- The item of Rename and Delete: a clean absolute path below the root, before any host call ----
// -> { ok: true, path, parent, name } | { ok: false, reason }. No "." or ".." part, never the root itself.
export function itemPath({ root, abs }) {
  const bad = (reason) => ({ ok: false, reason });
  if (typeof abs !== "string" || !abs.startsWith("/") || abs.includes("\0")) return bad("The path is not valid");
  if (typeof root !== "string" || !root.startsWith("/")) return bad("There is no folder to work in");
  const parts = abs.split("/").filter(Boolean);
  if (parts.some((p) => p === "." || p === "..")) return bad("The path is not valid");
  const rootParts = root.split("/").filter(Boolean);
  if (parts.length === rootParts.length && rootParts.every((p, i) => p === parts[i])) return bad("That is the folder shown, not an item in it");
  if (parts.length <= rootParts.length || rootParts.some((p, i) => p !== parts[i])) return bad("That item is outside the folder shown");
  const path = `/${parts.join("/")}`;
  return { ok: true, path, parent: `/${parts.slice(0, -1).join("/")}`, name: parts[parts.length - 1] };
}

// ---- Editing (AC-B2-FILES-5 to 8) ----
export const EDIT_LIMIT = 1_000_000;
export const OUTSIDE_MESSAGE = "Changed outside Herdr since you opened it.";

// The UTF-8 length of a text.
export function utf8Length(text) {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++; }
    else n += 3;
  }
  return n;
}

// The type and size line of a file.
export const footerOf = (name, size) => `${typeOf(name)} · ${formatSize(size)}`;

// Whether the file can be edited: { ok: true } or { ok: false, reason } in words.
export function editGuard({ kind, size, remote, text }) {
  const no = (reason) => ({ ok: false, reason });
  if (typeof text === "string" && text.includes("\0")) return no("Binary files cannot be edited");
  if (typeof size === "number" && size >= EDIT_LIMIT) return no("Files of 1 MB or more cannot be edited");
  if (remote) return no(MAC_ONLY);
  if (typeof text === "string" && text.includes("�")) return no("This file is not valid UTF-8 text");
  if (kind !== "text") return no("This file cannot be edited");
  return { ok: true };
}

// A write that Herdr refused because the file no longer holds `expected`.
const STALE = /stale|snapshot|changed|outside|mismatch|differ/i;

// Save: the one write is compare-and-swap against the text as it was loaded. Nothing is read before it and nothing is tried again.
// deps = { writeTextFile }. -> { ok: true, wrote } | { ok: false, reason | message, conflict? }
export async function saveFile({ abs, text, loaded, guard, deps }) {
  if (!guard?.ok) {
    const reason = guard?.reason ?? "This file cannot be edited";
    return { ok: false, reason, message: reason };
  }
  if (text === loaded) return { ok: true, wrote: false };
  try {
    await deps.writeTextFile(abs, text, loaded);
    return { ok: true, wrote: true };
  } catch (e) {
    const why = String(e?.message ?? e);
    if (STALE.test(why)) return { ok: false, conflict: true, message: OUTSIDE_MESSAGE };
    return { ok: false, message: `Cannot save: ${why}` };
  }
}

// Leaving a file with unsaved edits asks first. `intent` says what the person wanted; it comes back as `pending`.
export const leavePlan = ({ edited, intent }) => (edited ? { ask: true, pending: intent } : { ask: false });
