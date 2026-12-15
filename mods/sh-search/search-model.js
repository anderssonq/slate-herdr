// Search model, pure: the stored toggles and scopes, the scope plan, the 250 ms wait, the one-run-at-a-time queue, the groups and the caps,
// the words of the states, the selection, the lines of the ⇥ expansion, the open request, Send and the right-click menus.
// No host import, so Node tests import it. The calls to Herdr are in search-io.js; the drawing is in the *-view.js files.
import { sectionsKey } from "./sections.js";
import { routeModule } from "./panel.js";
import { deliveryText } from "./agent-send.js";
import { relativeTo } from "./files-tree.js";
import { cleanFolder } from "./search.js";
import { PREVIEW_LIMIT, BINARY_WORD, GONE_WORD, tooLargeWord } from "./file-kit.js";

export const PREFS_KEY = "slate-herdr.search";
export const SCOPES = ["files", "vault", "commits"];
export const DEBOUNCE_MS = 250;
export const SECTIONS_KEY = sectionsKey("search");
// One section: Results. It starts open and not maximized.
export const SECTIONS = [{ id: "results", title: "Results", size: null, shown: true }];

const NEEDS_RG = "Needs ripgrep: brew install ripgrep";
const MAC_ONLY = "Works on this Mac only";
const NO_AGENT = "No agent running";
const LABELS = { files: "Files", vault: "Vault", commits: "Commits" };
const MODULE_OF = { files: "files", vault: "vault", commits: "git" };
const MODULE_NAME = { files: "Files", vault: "Vault", git: "Git" };
const HASH = /^[0-9a-f]{40}$/;
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

// ---- stored toggles and scopes (AC-C-SRCH-20) ----

const DEFAULTS = () => ({ v: 1, case: false, word: false, regex: false, scopes: ["files"] });

// The record as stored, or the defaults. Damaged, old, foreign or hostile input gives the defaults and never throws; scopes are never empty.
export function readPrefs(raw) {
  try {
    if (!isObject(raw) || raw.v !== 1) return DEFAULTS();
    const scopes = Array.isArray(raw.scopes) ? SCOPES.filter((s) => raw.scopes.includes(s)) : [];
    return { v: 1, case: raw.case === true, word: raw.word === true, regex: raw.regex === true, scopes: scopes.length ? scopes : ["files"] };
  } catch {
    return DEFAULTS();
  }
}

// Flips Match case, Whole word or Regex; any other name changes nothing. The input is not changed.
export function togglePref(prefs, name) {
  const next = { ...prefs, scopes: [...prefs.scopes] };
  if (name === "case" || name === "word" || name === "regex") next[name] = !prefs[name];
  return next;
}

// A scope on or off; the last one on stays ("Keep one scope"). -> { ok, prefs, reason }
export function toggleScope(prefs, scope) {
  if (!SCOPES.includes(scope)) return { ok: false, prefs, reason: "Not a scope" };
  const on = prefs.scopes.includes(scope);
  if (on && prefs.scopes.length === 1) return { ok: false, prefs, reason: "Keep one scope" };
  const scopes = SCOPES.filter((s) => (s === scope ? !on : prefs.scopes.includes(s)));
  return { ok: true, prefs: { ...prefs, scopes }, reason: null };
}

export const toggleButtons = (prefs) => [
  { id: "case", label: "Match case", pressed: prefs.case }, { id: "word", label: "Whole word", pressed: prefs.word }, { id: "regex", label: "Regex", pressed: prefs.regex },
];

export const scopePills = (prefs) => SCOPES.map((id) => ({
  id, label: LABELS[id], pressed: prefs.scopes.includes(id), disabled: prefs.scopes.length === 1 && prefs.scopes.includes(id) ? "Keep one scope" : null,
}));

// What each scope that is on does: { run: true, root } or { run: false, text }. A remote place (it has a machine) runs no Files and no
// Commits (R22); the Vault is a local folder and still runs.
// A folder filter runs only Files, whatever the stored scopes are.
export function scopePlan({ scopes, place, vault, folder }) {
  const plan = {};
  const remote = place?.on != null;
  const wanted = folder ? ["files"] : scopes;
  for (const scope of SCOPES.filter((s) => wanted.includes(s))) {
    if (scope === "vault") plan.vault = vault ? { run: true, root: vault } : { run: false, text: "No vault folder set" };
    else if (remote) plan[scope] = { run: false, text: MAC_ONLY };
    else plan[scope] = place?.cwd ? { run: true, root: place.cwd } : { run: false, text: "No folder for this space" };
  }
  return plan;
}

// ---- the folder filter (AC-D1-MENU-6) ----

// The folder `abs` as a path relative to `root` ("" for the root itself), or null when it is outside or not clean.
export function folderOf(root, abs) {
  if (typeof root !== "string" || typeof abs !== "string" || !root) return null;
  const base = root.replace(/\/+$/, "");
  const full = abs.replace(/\/+$/, "");
  if (full === base) return "";
  if (!full.startsWith(`${base}/`)) return null;
  const rel = full.slice(base.length + 1);
  return cleanFolder(rel) ? rel : null;
}

// The Find in folder request Files wrote to shared("slate-herdr.open"): { id, folder }, { id, outside: true } or null.
// Only for Search, fresh for 5 s, and each id once (`handled` is the last id this view ran).
export function folderRequest(request, { handled, now, root }) {
  if (!isObject(request) || request.module !== "search") return null;
  const { id, at, folder } = request;
  if (typeof id !== "string" || !id || id === handled || typeof folder !== "string") return null;
  if (!Number.isFinite(at) || now < at || now - at >= 5000) return null;
  const rel = folderOf(root, folder);
  return rel === null ? { id, outside: true } : { id, folder: rel };
}

// ---- the wait after a key (AC-C-SRCH-22) and the one-run queue (AC-C-SRCH-38) ----

export const newTyping = () => ({ seq: 0 });

// A key: a new ticket. The run starts only if its ticket is still the last one after the wait. A blank field clears and cancels the wait.
export function typed(typing, text) {
  const seq = typing.seq + 1;
  const blank = String(text ?? "").trim() === "";
  return { typing: { seq }, ticket: seq, action: blank ? "clear" : "wait", wait: blank ? 0 : DEBOUNCE_MS };
}

export const isLatest = (typing, ticket) => typing.seq === ticket;

// One run at a time (a started exec cannot be cancelled). The newest request waits in one slot; an answer for a request that a newer
// one replaced is never drawn.
export function runQueue() {
  let running = null, queued = null;
  return {
    ask(request) {
      if (running === null) { running = request.id; return { start: request }; }
      queued = request;
      return { queued: true };
    },
    settle(id, result) {
      if (running === null || id !== running) return { draw: null, start: null };
      running = null;
      if (queued) {
        const next = queued;
        queued = null;
        running = next.id;
        return { draw: null, start: next };
      }
      return { draw: result, start: null };
    },
  };
}

// ---- hits, groups and the caps (AC-C-SRCH-21) ----

export const hitKey = (hit) => (hit.scope === "commits" ? `commits:${hit.hash}` : `${hit.scope}:${hit.path}:${hit.line}`);

const dirOf = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const leafOf = (path) => path.slice(path.lastIndexOf("/") + 1);

// Files groups, then Vault groups, then one Commits group; inside a scope in the order the hits came.
export function groupHits(hits) {
  const groups = [];
  for (const scope of SCOPES) {
    const mine = hits.filter((h) => h.scope === scope);
    if (!mine.length) continue;
    // A group keeps the root of its hits (all of one scope came from one run) for the copy rows.
    const root = mine[0].root ? { root: mine[0].root } : {};
    if (scope === "commits") { groups.push({ scope, key: "commits:", title: "Commits", folder: "", path: "", count: mine.length, hits: mine, ...root }); continue; }
    const byPath = new Map();
    for (const h of mine) byPath.set(h.path, [...(byPath.get(h.path) ?? []), h]);
    for (const [path, list] of byPath) groups.push({ scope, key: `${scope}:${path}`, title: leafOf(path), folder: dirOf(path), path, count: list.length, hits: list, ...root });
  }
  return groups;
}

// At most `max` hits over all scopes, taken in the order Files, Vault, Commits. `total` is the count before the cap.
export function capHits({ files = [], vault = [], commits = [] } = {}, max = 500) {
  const all = [...files, ...vault, ...commits];
  return { hits: all.slice(0, max), capped: all.length > max, total: all.length };
}

export const capLine = (capped, n) => (capped ? `Showing the first ${n} results` : "");

// "N results in N files" (a file is a path of the Files or Vault scope; Commits are not files). Nothing before the first run.
export function headerText(result) {
  if (!result) return "";
  const hits = result.hits ?? [];
  if (!hits.length) return "No results";
  const files = new Set(hits.filter((h) => h.scope !== "commits").map((h) => `${h.scope}:${h.path}`)).size;
  const count = `${hits.length} result${hits.length === 1 ? "" : "s"}`;
  return files ? `${count} in ${files} file${files === 1 ? "" : "s"}` : count;
}

// What the Results body says (§11.13): an error wins when there is nothing to show; rows stay while the next run loads.
export function searchState({ ran, loading, error, hits }) {
  if (error && hits.length === 0) return { kind: "error", text: error };
  if (hits.length > 0) return { kind: "ready", text: "" };
  if (loading) return { kind: "loading", text: "Loading…" };
  if (ran) return { kind: "empty", text: "No results" };
  return { kind: "idle", text: "" };
}

// The footer: the keys and the engine's name (AC-SRCH-1).
export const footerOf = (engine) => ({ hints: ["↵ Open", "⇥ Expand", "⌘↵ Send"], engine: engine === "rg" ? "rg" : engine === "git" ? "git grep" : "" });

// ---- selection (AC-C-SRCH-31): ↑ and ↓ only move it ----

// The key of the hit one step from `key` in `hits` (display order). Nothing selected, or a key that is gone, lands on the first. No wrap.
export function stepHit(hits, key, delta) {
  if (!hits.length) return null;
  const keys = hits.map(hitKey);
  const at = keys.indexOf(key);
  if (at < 0) return keys[0];
  return keys[Math.min(keys.length - 1, Math.max(0, at + delta))];
}

// ---- the ⇥ expansion (AC-C-SRCH-32, 38) ----

const linesOf = (text) => {
  const rows = String(text).split("\n").map((l) => l.replace(/\r$/, ""));
  if (rows.length > 1 && rows[rows.length - 1] === "") rows.pop();
  return rows;
};

// The hit line with `around` lines above and below it (fewer at the ends). A line that is not in the text gives nothing.
export function contextLines(text, line, around = 2) {
  if (typeof text !== "string" || !Number.isInteger(line) || line < 1) return [];
  const rows = linesOf(text);
  if (line > rows.length) return [];
  const out = [];
  for (let n = Math.max(1, line - around); n <= Math.min(rows.length, line + around); n++) out.push({ n, text: rows[n - 1], hit: n === line });
  return out;
}

// Up to 4 lines of a commit message after its subject, blank lines skipped.
export function commitLines(message) {
  if (typeof message !== "string") return [];
  return message.split("\n").slice(1).map((l) => l.replace(/\r$/, "")).filter((l) => l.trim() !== "").slice(0, 4);
}

// What the expansion of a file hit draws: its lines, or the Files words (a file that is gone, binary or too large).
export function contextView({ size, text, line }) {
  if (size > PREVIEW_LIMIT) return { kind: "message", message: tooLargeWord(size) };
  if (text === null || text === undefined) return { kind: "message", message: GONE_WORD };
  if (text.includes("\0")) return { kind: "message", message: BINARY_WORD };
  const lines = contextLines(text, line, 2);
  return lines.length ? { kind: "lines", lines } : { kind: "message", message: "That line is no longer in the file" };
}

export const toggleExpand = (open, key) => (open.includes(key) ? open.filter((k) => k !== key) : [...open, key]);
export const isExpanded = (open, key) => open.includes(key);
// A read lands only while its hit is still expanded: a late answer for a folded hit is dropped.
export const landContext = (contexts, open, key, result) => (isExpanded(open, key) ? { ...contexts, [key]: result } : contexts);

// ---- Send to agent (AC-C-SRCH-36) ----

// `path:line` for a Files or Vault hit (the root is the folder the run searched), the full hash for a Commits hit.
export function sendPlan({ hit, root, agent, remote }) {
  if (!hit) return { ok: false, reason: "Select a result" };
  if (!agent) return { ok: false, reason: NO_AGENT };
  if (remote) return { ok: false, reason: hit.scope === "vault" ? "Vault paths are local to this Mac" : MAC_ONLY };
  let sent = "";
  if (hit.scope === "commits") sent = typeof hit.hash === "string" && HASH.test(hit.hash) ? hit.hash : "";
  else if (typeof hit.path === "string" && hit.path && Number.isInteger(hit.line)) sent = deliveryText([`${hit.path}:${hit.line}`], root, agent).text;
  if (!sent) return { ok: false, reason: "Nothing to send" };
  return { ok: true, text: sent, address: agent.address, name: agent.program?.name ?? agent.program?.key ?? "agent", more: "" };
}

// ---- the open request (AC-C-SRCH-29, ADR-0012) ----

let sequence = 0;

// The one value written to shared("slate-herdr.open"), and the route to the target. The target must be in the layout; it is routed to
// only when it is not the module shown, so an open never hides the panel. Ids, paths and numbers only.
// -> { ok: true, request, commands } or { ok: false, reason, fallback }
export function openPlan({ hit, place, vault, state }) {
  const target = MODULE_OF[hit?.scope];
  if (!target) return { ok: false, reason: "Nothing to open", fallback: "none" };
  if (!state.modules.includes(target)) return { ok: false, reason: `${MODULE_NAME[target]} is not in this layout`, fallback: "expand" };
  // R22: remote is read from the CURRENT place on purpose (the safe direction: a hit is never opened from a remote one).
  if (hit.scope !== "vault" && place?.on != null) return { ok: false, reason: MAC_ONLY, fallback: "none" };
  // The folder the run searched (R72-1); a hit without one falls back to the current place.
  const base = hit.root ?? (hit.scope === "vault" ? vault : place?.cwd);
  const at = Date.now();
  sequence += 1;
  const head = { id: `s${at}-${sequence.toString(36)}`, at, module: target };
  let request;
  if (hit.scope === "commits") {
    if (typeof hit.hash !== "string" || !HASH.test(hit.hash)) return { ok: false, reason: "Nothing to open", fallback: "none" };
    request = { ...head, commit: hit.hash };
  } else {
    if (!base) return { ok: false, reason: hit.scope === "vault" ? "No vault folder set" : "No folder for this space", fallback: "none" };
    request = { ...head, path: `${String(base).replace(/\/+$/, "")}/${hit.path}`, line: hit.line };
  }
  const commands = state.active === target && !state.hidden ? [] : routeModule(state, target, null);
  return { ok: true, request, commands };
}

// ---- Replace (AC-D5-SRCH-2): Search only opens the dialog of sh-replace, which reviews and writes ----

// Why the review cannot open now, or null. `query` is the text of the Find field, `hits` what is on screen.
export function reviewReason({ query, remote, files, engine, hits }) {
  if (query.trim() === "") return "Type something to find";
  if (remote) return MAC_ONLY;
  if (!files) return "Turn on Files";
  if (engine === "git") return NEEDS_RG;
  return hits.some((h) => h.scope === "files") ? null : "No results in Files";
}

const dialog = (props) => ({ mod: "sh-replace", kind: "dialog", width: 880, height: 620, props });
export const undoSpec = () => dialog({ undo: true });
// The review of what is on screen: `run` is the request of that run; `only` is null (all), { path } or { path, line, start }.
export const reviewSpec = (run, to, only) => dialog({
  replace: { root: run.place.cwd, query: run.query, to, case: run.prefs.case, word: run.prefs.word, regex: run.prefs.regex, folder: run.folder, only },
});

// What a Replace row of a menu asked for, or null: a posted target is data, so it is checked again.
export function replaceTarget({ op, target }) {
  if (!isObject(target) || target.scope !== "files" || !cleanFolder(target.path)) return null;
  const { path, line, start } = target;
  if (op === "replace-file") return { path };
  return op === "replace-match" && Number.isInteger(line) && Number.isInteger(start) ? { path, line, start } : null;
}

// ---- right-click menus (AC-C-SRCH-35) ----

const rel = (root, path) => {
  const base = String(root ?? "").replace(/\/+$/, "");
  return relativeTo(base, `${base}/${path}`) ?? String(path);
};
const absOf = (root, path) => `${String(root ?? "").replace(/\/+$/, "")}/${path}`;

// The rows of a hit: Open, Copy path, Copy relative path, Send to agent (Commits: Open, Copy hash, Send to agent). A `local` row is done by
// the popup (a copy); Open and Send post a request. `disabled` is the reason in words, or null.
// `replace` = { reason } while the Replace field is open: a Files hit gets one more row.
export function hitMenu({ hit, root, remote, agent, modules, replace }) {
  const target = MODULE_OF[hit.scope];
  const reason = remote && hit.scope !== "vault" ? MAC_ONLY : !modules.includes(target) ? `${MODULE_NAME[target]} is not in this layout` : null;
  const send = sendPlan({ hit, root, agent, remote });
  const open = { id: "open", label: "Open", disabled: reason, local: false };
  const sendRow = { id: "send", label: "Send to agent", disabled: send.ok ? null : send.reason, local: false };
  if (hit.scope === "commits") {
    return {
      items: [open, { id: "copy-hash", label: "Copy hash", disabled: null, local: true }, sendRow],
      texts: { "copy-hash": hit.hash }, target: { scope: "commits", hash: hit.hash, ...(hit.root ? { root: hit.root } : {}) },
    };
  }
  const swap = Boolean(replace) && hit.scope === "files";
  return {
    items: [
      open, { id: "copy-path", label: "Copy path", disabled: null, local: true }, { id: "copy-relative", label: "Copy relative path", disabled: null, local: true }, sendRow,
      ...(swap ? [{ id: "replace-match", label: "Replace this match…", disabled: replace.reason ?? (hit.start === undefined ? "Nothing to replace here" : null), local: false }] : []),
    ],
    texts: { "copy-path": absOf(root, hit.path), "copy-relative": rel(root, hit.path) },
    target: { scope: hit.scope, path: hit.path, line: hit.line, ...(hit.root ? { root: hit.root } : {}), ...(swap ? { start: hit.start } : {}) },
  };
}

// The rows of a Files or Vault group header: Copy path and Copy relative path (`replace`: as in hitMenu). A Commits group has no menu.
export function groupMenu({ group, root, replace }) {
  if (group.scope === "commits") return { items: [], texts: {} };
  return {
    items: [
      { id: "copy-path", label: "Copy path", disabled: null, local: true }, { id: "copy-relative", label: "Copy relative path", disabled: null, local: true },
      ...(replace && group.scope === "files" ? [{ id: "replace-file", label: "Replace in this file…", disabled: replace.reason, local: false }] : []),
    ],
    texts: { "copy-path": absOf(root, group.path), "copy-relative": rel(root, group.path) },
  };
}

const rootOf = (raw) => (typeof raw.root === "string" && raw.root.startsWith("/") ? { root: raw.root } : {});

// The hit a menu request names, or null: a posted target is data, so it is checked again (ids, paths and numbers only).
export function readTarget(raw) {
  if (!isObject(raw)) return null;
  if (raw.scope === "commits") return typeof raw.hash === "string" && HASH.test(raw.hash) ? { scope: "commits", hash: raw.hash, text: "", marks: [], ...rootOf(raw) } : null;
  if ((raw.scope === "files" || raw.scope === "vault") && typeof raw.path === "string" && raw.path && Number.isInteger(raw.line) && raw.line >= 1) {
    return { scope: raw.scope, path: raw.path, line: raw.line, text: "", marks: [], ...rootOf(raw) };
  }
  return null;
}
