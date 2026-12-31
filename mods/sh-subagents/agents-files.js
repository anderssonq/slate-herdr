// The files that a turn changed (plan AG.14; rulings R238, R240 to R243): which steps count, the text of a path, the words of the count and
// the request that shows a file in Changes.
// Pure: it imports only ./subagents.js and ./panel.js. Every function is total.
// Privacy (R241): a path comes only from the `path` of a step, never from its text, its output or a prompt.
import { oneLine, showCommands } from "./subagents.js";
import { routeModule } from "./panel.js";

// How many files of a turn are drawn; changedFiles gives all of them.
export const FILES_MAX = 20;

const TOOLS = new Set(["Edit", "Write", "NotebookEdit"]);
const OUTSIDE = "Outside this project";
const NOT_IN_LAYOUT = "Changes is not in this layout";
const NOT_INSIDE = "That file is outside this project";

const isTime = (v) => typeof v === "number" && Number.isFinite(v);
const list = (v) => (Array.isArray(v) ? v : []);
const isEdit = (s) => TOOLS.has(s?.tool) && s.done === true && s.failed !== true && typeof s.path === "string" && s.path !== "";

// The parts of a path with "." and ".." applied, so that a path that leaves the folder is not taken as inside.
function partsOf(path) {
  const parts = [];
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "" && part !== ".") parts.push(part);
  }
  return parts;
}

// The home folder has the name of the user: it is never in the text of a path outside the project (R270). macOS ignores the case.
const withoutHome = (parts) => (/^(users|home)$/i.test(parts[0]) ? parts.slice(2) : parts);

// `relativeText` is for the text of a command: it leaves "<cwd>/(shop)/page.js" absolute. Here the whole text is one path.
export function shortPath(abs, cwd) {
  if (typeof abs !== "string") return { text: "", inside: false };
  const parts = partsOf(abs);
  const folder = typeof cwd === "string" && cwd.startsWith("/") ? partsOf(cwd) : [];
  const inside = abs.startsWith("/") && folder.length > 0 && parts.length > folder.length && folder.every((part, i) => part === parts[i]);
  if (inside) return { text: oneLine(parts.slice(folder.length).join("/")), inside };
  return { text: parts.length === 0 ? "" : oneLine(["…", ...withoutHome(parts).slice(-2)].join("/")), inside };
}

// What Changes accepts: inside the folder, and written with no empty, "." or ".." part and no NUL.
const canJump = (abs, cwd) => shortPath(abs, cwd).inside && !abs.includes("\0") && !abs.slice(1).split("/").some((part) => part === "" || part === "." || part === "..");

// One text for one file. A relative path stays as written: its folder is not known, so a ".." at its start cannot be applied.
const normalized = (path) => (path.startsWith("/") ? `/${partsOf(path).join("/")}` : path);

// Each file once, also when its path is written in several ways, by the time of its first good edit in all the lists; at the same time the earlier list is first. A step with no time has
// the time of the step before it.
export function changedFiles(stepLists, cwd) {
  const edits = list(stepLists).flatMap((steps) => {
    let at = -Infinity;
    return list(steps).flatMap((s) => {
      if (isTime(s?.atMs)) at = s.atMs;
      return isEdit(s) ? [{ abs: normalized(s.path), at }] : [];
    });
  });
  edits.sort((a, b) => (a.at === b.at ? 0 : a.at < b.at ? -1 : 1));
  return [...new Set(edits.map((e) => e.abs))].map((abs) => {
    const { text, inside } = shortPath(abs, cwd);
    return { abs, text, tip: inside ? text : OUTSIDE, jump: canJump(abs, cwd) };
  });
}

const count = (n) => (isTime(n) ? n : 0);

// `plus`: a subagent of the turn is not read yet, so there can be more files.
export const filesWords = (n, plus) => (count(n) === 1 && plus !== true ? "1 file changed" : `${count(n)}${plus === true ? "+" : ""} files changed`);
export const moreWords = (n) => `and ${count(n)} more ${count(n) === 1 ? "file" : "files"}`;

// The request that Changes reads, and the commands that show Changes. The prefix "a" of the id is of Agents. A press never hides the panel.
export function changesJump(input) {
  const { abs, cwd, state, now } = input ?? {};
  if (!Array.isArray(state?.modules) || !state.modules.includes("changes")) return { ok: false, reason: NOT_IN_LAYOUT };
  if (!canJump(abs, cwd) || !isTime(now)) return { ok: false, reason: NOT_INSIDE };
  return {
    ok: true,
    request: { id: `a${now.toString(36)}`, at: now, module: "changes", path: abs },
    commands: showCommands(state, "changes", routeModule),
  };
}
