// Open a note or a file from a terminal: `open.sh <path>[:line]` writes a request file and asks the rail to run it. Here it is checked and
// becomes the request that Search also writes (ADR-0012), plus the commands that show its module. Canonical copy: lib/open-request.js.
// Pure: no herdr import. What the file says is data from outside: every field is checked.
import { routeModule } from "./panel.js";
import { showCommands } from "./subagents.js";
import { under } from "./worktrees.js";

export const OPEN_KEY = "slate-herdr.open";
// The rail reads the file as soon as it is asked: an older request was left behind.
const MAX_AGE_MS = 5000;
const NAMES = { vault: "Vault", files: "Files" };

const clean = (path) => typeof path === "string" && path.startsWith("/") && !path.split("/").includes("..");
const trim = (dir) => (typeof dir === "string" && dir.startsWith("/") ? dir.replace(/\/+$/, "") : "");
const below = (path, dir) => dir !== "" && path !== dir && under(path, dir);

// The command of open.sh is "open-<id>": the id names its request file and its reply, so two calls at once do not meet.
export const openId = (command) => /^open-([\w-]{1,64})$/.exec(command)?.[1] ?? null;

// What a request file says: { paths, line }, or null when it is damaged or old.
// `paths`: the path as typed and with its folder's links followed, because either can match.
export function readOpen(text, { now }) {
  let raw;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!Number.isFinite(raw?.at) || now < raw.at || now - raw.at >= MAX_AGE_MS) return null;
  const paths = Array.isArray(raw.paths) ? raw.paths.filter(clean) : [];
  if (!paths.length) return null;
  return { paths, line: Number.isInteger(raw.line) && raw.line > 0 ? raw.line : null };
}

// Where it opens: a note of the vault shown in Vault, any other file in Files, which shows only what is below its folder.
// `folder` is null when Files shows a folder of another machine. -> { request, commands, name } or { reason }
export function openTarget(open, { now, vault, folder, state }) {
  const roots = { vault: trim(vault), files: trim(folder) };
  const note = open.paths.find((path) => /\.md$/i.test(path) && below(path, roots.vault));
  const module = note ? "vault" : "files";
  if (!state.modules.includes(module)) return { reason: `${NAMES[module]} is not in this layout` };
  const path = note ?? open.paths.find((one) => below(one, roots.files));
  if (!path) return { reason: roots.files ? `That file is not in the folder Files shows (${roots.files})` : "Files shows no folder of this Mac" };
  return {
    request: { id: open.id, at: now, module, path, ...(open.line ? { line: open.line } : {}) },
    commands: showCommands(state, module, routeModule),
    name: NAMES[module],
  };
}
