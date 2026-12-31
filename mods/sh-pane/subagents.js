// subagents.js: the provider-neutral reader of the Subagents feature (plan SUB.1 (a), (b), (g), (j), (n), (p), SUB.2; rulings R161, R166,
// R167, R170 to R174). Which pane to follow, which words to say, the state of a subagent, the rows, the count, the notice step and the ONE
// reader `readSnapshot` that the rail, the pane header and the module share (`oneReader().snapshot`). It knows no provider: the adapter
// (`./subagents-claude.js`) gives it data.
// PURE by lint rule L14: no import of herdr, gpui-kit or gpui-base. The host calls come in through `deps = { hc, exec, readTextFile, home }`
// (home is the herdr home() FUNCTION) and go to the adapter only. Every function is total: it returns a value and never throws.
import { claude } from "./subagents-claude.js";

// ---- words (exact strings; tests compare them) ----

export const WORDS = {
  NO_AGENT: "This pane has no agent",
  NO_SUBAGENTS: "No subagents in this session yet",
  unsupported: (name) => `${name} is not supported yet`,
  MAC_ONLY: "Agents reads this Mac only",
  NO_SESSION: "Can't find this agent's session",
  BAD_FORMAT: "This version of Claude Code writes a format I can't read",
  LOADING: "Loading…",
  NO_ANSWER: "Herdr does not answer. Trying again…",
  PICK_ONE: "Press a subagent to see its steps",
  NO_RESULT: "No result yet",
  NO_RESULT_STOPPED: "No result: this subagent was stopped",
  NO_RESULT_INTERRUPTED: "No result: this subagent was interrupted",
  NO_RESULT_TEXT: "No result: this subagent left no text",
  TRANSCRIPT_GONE: "The transcript file is gone",
  CANT_READ: "Can't read this transcript",
  FROM_UNKNOWN: "from another subagent",
  COPY_RESULT: "Copy result",
  OPEN_TRANSCRIPT: "Open transcript",
  BACK: "Back to the list",
  FAILED: "failed",
  RUNNING: "running",
  RESULT: "Result",
  steps: (n) => `Steps · ${n}`,
  onlyFailed: (n) => `Only failed · ${n}`,
  NO_STEPS_YET: "No steps yet",
  NO_STEPS: "This subagent took no step",
  NO_STEPS_MAIN: "The main agent took no step",
  TOKENS_TIP: "Input, cache writes and output. Cache reads (<n>) are not counted.",
  tokensTip: (n) => `Input, cache writes and output. Cache reads (${n}) are not counted.`,
  COPIED: "Result copied",
  // the timeline and the summary (plan AG.2)
  SESSION_START: "Session start",
  turn: (n, ago) => `TURN ${n} · ${ago}`,
  IMAGE: "Image",
  READING: "Reading the session…",
  CANT_READ_MAIN: "Can't read this session's transcript",
  NOTHING_YET: "Nothing in this session yet",
  TIMELINE: "Timeline",
  subagents: (n) => `Subagents · ${n}`,
  working: (n) => `${n} ${n === 1 ? "subagent" : "subagents"} working`,
  more: (n) => `Show ${n} more ${n === 1 ? "subagent" : "subagents"}`,
  readOf: (n, m) => `${n} of ${m} subagents read`,
  // the detail (plan AG.2)
  PROMPT: "Prompt",
  prompts: (n) => `Prompts · ${n}`,
  NO_PROMPT: "The prompt of this subagent was not found",
  NO_RESULT_MAIN: "No result: the agent left no text",
  BACK_TIMELINE: "Back to the timeline",
};

export const STATE_WORDS = { working: "Working", finished: "Finished", stopped: "Stopped", interrupted: "Interrupted" };

// ---- the main agent (R189, R203) ----

// "@" is refused by the id rule of a subagent, so the two ids cannot meet.
export const MAIN_ID = "@main";
export const MAIN_WORDS = { working: "Working", blocked: "Needs you", done: "Done", idle: "Idle" };

// The state of the main agent from Herdr's pane status. Any other value has no state.
export const mainState = (status) => (typeof status === "string" && Object.hasOwn(MAIN_WORDS, status) ? status : null);

// ---- rhythm and limits ----

export const MODULE_MS = { busy: 2000, idle: 5000 };
export const RAIL_MS = 5000;
export const STEP_MAX = 160;
export const BADGE_MAX = 99;
export const QUIET_MS = 600000;
// A finished meta whose transcript is newer than the meta by MORE than this is a revive (R171 (3)), with no end record or an end the transcript grew past (R185 (1)).
export const REVIVE_MS = 2000;

// ---- providers and the pane to follow ----

export const PROVIDERS = [claude];

export const providerFor = (pane) => {
  if (pane === null || typeof pane !== "object") return null;
  for (const p of PROVIDERS) { if (p.matches(pane)) return p; }
  return null;
};

// A focus with a terminal becomes the target; a focus with none (a mod pane, the module itself) keeps the last target while it exists.
export function followTarget(prev, focused, terminals) {
  if (typeof focused?.terminal === "string") return { terminal: focused.terminal, space: focused.space };
  const list = terminals == null ? [] : Array.from(terminals);
  return typeof prev?.terminal === "string" && list.includes(prev.terminal) ? prev : null;
}

/** @param {{ target?: any, pane?: any, remote?: any }} [at] */
export function targetKind({ target, pane, remote } = {}) {
  if (!target || !pane) return { kind: "words", words: WORDS.NO_AGENT };
  if (remote) return { kind: "words", words: WORDS.MAC_ONLY };
  const provider = providerFor(pane);
  if (provider) return { kind: "ok", provider };
  if (pane.program?.agent === true) return { kind: "words", words: WORDS.unsupported(String(pane.program.name ?? "This agent")) };
  return { kind: "words", words: WORDS.NO_AGENT };
}

// ---- hostile text (AC-SUB-9) ----

const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g;
const HIDDEN = new RegExp("[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u2069\\ufeff]|[\\ud800-\\udbff](?![\\udc00-\\udfff])|(?<![\\ud800-\\udbff])[\\udc00-\\udfff]", "g");

export function oneLine(text, max = STEP_MAX) {
  if (typeof text !== "string") return "";
  const clean = text.replace(ANSI, "").replace(HIDDEN, " ").replace(/ {2,}/g, " ").trim();
  const points = Array.from(clean);
  const limit = Number.isFinite(max) ? Math.max(0, Math.floor(max)) : STEP_MAX;
  if (points.length <= limit) return clean;
  if (limit === 0) return "";
  return `${points.slice(0, limit - 1).join("").trimEnd()}…`;
}

// Two spaces (a hard break) at the end of a line keep it from running into the next one. Fenced code stays as written: there the spaces
// would be copied, and a shell line that ends in a backslash would break.
const FENCE = /^(?:\s|>|[-*+]\s|\d+[.)]\s)*(`{3,}(?=[^`]*$)|~{3,})(.*)$/;
function keepLines(lines) {
  let fence = null;
  return lines.map((line, i) => {
    const mark = FENCE.exec(line);
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null;
      return line;
    }
    if (mark) { fence = mark[1]; return line; }
    return line.trim() && lines[i + 1]?.trim() ? `${line.trimEnd()}  ` : line;
  });
}

// A result as Markdown for TextView. The indent and the lines stay. The text can come from a web page, so a word joiner after the "!" keeps
// `![…](url)` from being an image: nothing is loaded from the network. It is in code too, where a selection copies it unseen: telling code
// from text here could differ from TextView and let an image through.
export const markdownText = (text) => keepLines(text.replace(ANSI, "").split(/\r\n|\r|\n/)
  .map((line) => line.replace(/\t/g, "    ").replace(HIDDEN, " "))).join("\n").replace(/!(?=\[)/g, "!\u2060");

// ---- state and rows ----

const isTime = (v) => typeof v === "number" && Number.isFinite(v);

// First match wins: stopped, finished, activity strictly after the process start = working, else interrupted. A missing meta or time never
// gives Working.
/** @param {any} meta @param {{ startedAt?: number, activityMs?: number }} [times] */
export function stateOf(meta, { startedAt, activityMs } = {}) {
  if (meta?.stopped === true) return "stopped";
  if (meta?.finished === true) return "finished";
  if (meta && isTime(startedAt) && isTime(activityMs) && activityMs > startedAt) return "working";
  return "interrupted";
}

const orNull = (v) => (typeof v === "string" ? oneLine(v) : null);
const newest = (a, b) => (isTime(a) && isTime(b) ? Math.max(a, b) : isTime(a) ? a : isTime(b) ? b : null);

// `now` is optional: with no clock no row is quiet (R174 (1)).
export function rowsOf(items, session, now) {
  const startedAt = session?.startedAt;
  return (Array.isArray(items) ? items : []).map((it) => {
    const meta = it?.meta ?? null;
    const activityMs = newest(it?.metaMs, it?.logMs);
    let state = stateOf(meta, { startedAt, activityMs });
    // R181, R185 (1): an end record beats Working, quiet and Interrupted (and the revive rule) while the transcript did not grow past it by more than REVIVE_MS;
    // stoppedByUser still wins. A bad end, or an end the transcript grew past, is ignored: the rules of delivery 1 decide.
    const ended = isTime(it?.end) && !(isTime(it?.logMs) && it.logMs - it.end > REVIVE_MS);
    if (state !== "stopped" && ended) state = "finished";
    // R171 (3), R174 (2): with no end record, or an end the transcript grew past, a finished meta whose transcript is newer by more than 2 s is a revive, when that transcript is after the process start.
    if (state === "finished" && !ended && isTime(it.metaMs) && isTime(it.logMs) && isTime(startedAt) && it.logMs - it.metaMs > REVIVE_MS && it.logMs > startedAt) state = "working";
    // Cancelled by its parent: the files say nothing but the mark at the end of the transcript.
    if (state === "working" && it.cut === true) state = "stopped";
    const quiet = state === "working" && isTime(now) && isTime(activityMs) && now - activityMs >= QUIET_MS;
    return {
      id: it?.id,
      type: orNull(meta?.type),
      description: orNull(meta?.description),
      model: orNull(meta?.model),
      depth: isTime(meta?.depth) ? meta.depth : null,
      parent: typeof meta?.parent === "string" ? meta.parent : null,
      state,
      quiet,
      startedMs: isTime(it?.bornMs) ? it.bornMs : null,
      activityMs,
      size: isTime(it?.size) ? it.size : null,
      known: meta !== null,
      // The id of the step that launched it, to place it in the timeline.
      toolUseId: typeof meta?.toolUseId === "string" ? meta.toolUseId : null,
    };
  });
}

// The rail number: Working rows that are not quiet (R166). No clock of its own.
export const countWorking = (rows) => (Array.isArray(rows) ? rows.filter((r) => r?.state === "working" && r.quiet !== true).length : 0);

export const badgeText = (n) => (!(n > 0) ? null : n > BADGE_MAX ? `${BADGE_MAX}+` : String(n));

// ---- the one reader ----

// -> { kind: "words", words, key: null } | { kind: "ok", key, provider, session, dir, rows, main } | { kind: "failed" }
export async function readSnapshot(input, deps) {
  try {
    const k = targetKind(input);
    if (k.kind === "words") return { kind: "words", words: k.words, key: null };
    const found = await k.provider.resolve(input.target.terminal, deps);
    if (!found?.ok) return { kind: "words", words: found?.reason === "bad-session" ? WORDS.BAD_FORMAT : WORDS.NO_SESSION, key: null };
    const listed = await k.provider.list(found.session, deps);
    if (!listed?.ok) return { kind: "failed" };
    const rows = rowsOf(listed.items, found.session, Date.now());
    if (rows.length > 0 && !rows.some((r) => r.known)) return { kind: "words", words: WORDS.BAD_FORMAT, key: null };
    return { kind: "ok", key: `${input.target.terminal}|${found.session.sessionId}`, provider: k.provider, session: found.session, dir: listed.dir ?? null, rows, main: listed.main ?? null };
  } catch { return { kind: "failed" }; }
}

// ---- a host call that never answers ----

// Herdr can leave a host call with no answer for ever (seen 2026-12-24), and who waits for it stops reading. A call is lost after this
// long, or this long after its own timeout. Each lost one doubles the wait, up to 4 times: a host that is only slow gets to answer.
export const CALL_MAX = 5000;

// The host calls of `deps` with a clock on each: `due` holds the limit of every call in flight.
function clocked(deps, due, patience, now) {
  const timed = (fn, wait) => async (...args) => {
    const limit = { at: now() + wait(args) };
    due.add(limit);
    try { return await fn(...args); } finally { due.delete(limit); }
  };
  return { ...deps, hc: timed(deps.hc, patience), readTextFile: timed(deps.readTextFile, patience), exec: timed(deps.exec, ([, , o]) => o.timeout + patience()) };
}
const pastDue = (due, now) => [...due].some((limit) => now() > limit.at);

// ---- one read per terminal ----

// How long an answer is used again: under RAIL_MS, so a reader alone still reads in each of its rounds.
export const SNAP_MS = 4000;

// The last read of each terminal, one map for every mod (as in lock-shared.js). Another shape of the entries needs another number in the key.
const snapshots = () => (globalThis[Symbol.for("slate-herdr.subagent-snapshots.1")] ??= new Map());

// The read of a terminal: the one in flight, or the last one when it started less than `maxAge` ago, or a new one. `had` is the last read this
// view used: it never gets it twice, so each of its cycles has newer data (AC-SUB-1). A lost read (its limits are its own: the view that
// started it can be closed) and an old one are dropped, those of the other terminals too. A failed one is not kept.
function sharedRead(input, deps, { maxAge, had, patience, now }) {
  const all = snapshots(), at = now();
  const young = (read, ms) => at >= read.at && at - read.at < ms;
  for (const [key, read] of all) if (read.busy ? pastDue(read.due, now) : !young(read, SNAP_MS)) all.delete(key);
  let home = "";
  try { home = deps.home(); } catch { /* the adapter says it */ }
  const key = `${home}|${input.target.terminal}`;
  const known = all.get(key);
  if (known && (known.busy || (known !== had && young(known, maxAge)))) return known;
  const read = { at, busy: true, due: new Set(), answer: null };
  all.set(key, read);
  read.answer = readSnapshot(input, clocked(deps, read.due, patience, now)).then((snap) => {
    read.busy = false;
    if (snap.kind === "failed" && all.get(key) === read) all.delete(key);
    return snap;
  });
  return read;
}

// The host calls of one view, with a clock on each. `once` runs one task at a time: a request that comes meanwhile runs the task once more
// when it ends, and a lost task is left behind. The caller drops a late answer (its ticket). `snapshot` is readSnapshot shared with the other
// views: `maxAge` is the oldest answer the caller takes (0: a new read, or the one in flight).
export function oneReader(deps, now = Date.now) {
  const due = new Set();
  let running = null, again = false, patience = CALL_MAX, had = null;
  const wait = () => patience;
  const stuck = () => pastDue(due, now);
  const drop = () => { due.clear(); patience = Math.min(patience * 2, CALL_MAX * 4); };
  async function once(task) {
    if (running) {
      if (!stuck()) { again = true; return; }
      drop();
    }
    const me = running = {};
    try {
      do {
        again = false;
        await task();
      } while (again && running === me);
    } finally { if (running === me) running = null; }
  }
  async function snapshot(input, maxAge = SNAP_MS) {
    if (targetKind(input).kind === "words") return readSnapshot(input, deps); // no host call
    const read = had = sharedRead(input, deps, { maxAge, had, patience: wait, now });
    // Who waits for the read of another view is stuck when that read is.
    const limit = { get at() { return Math.min(...[...read.due].map((one) => one.at)); } };
    due.add(limit);
    try { return await read.answer; } finally { due.delete(limit); }
  }
  return { deps: clocked(deps, due, wait, now), snapshot, stuck, drop, once };
}

// ---- the notice (AC-SUB-16, AC-SUB-17; R161: the caller passes only the focused pane's snapshot) ----

// prev = { key, working: ids } or nothing. A first read, another pane or another session starts a new baseline and posts nothing. A cycle
// that could not read keeps prev.
export function noticeStep(prev, snap) {
  if (snap?.kind !== "ok" || !Array.isArray(snap.rows)) return { next: prev, notice: null };
  const rows = snap.rows;
  const next = { key: snap.key, working: rows.filter((r) => r?.state === "working").map((r) => r.id) };
  if (!prev || prev.key !== snap.key) return { next, notice: null };
  const before = new Set(Array.isArray(prev.working) ? prev.working : []);
  const done = rows.filter((r) => r?.state === "finished" && before.has(r.id));
  if (done.length === 0) return { next, notice: null };
  if (done.length > 1) return { next, notice: { title: `${done.length} subagents finished` } };
  const type = oneLine(done[0].type) || "Subagent";
  const body = oneLine(done[0].description);
  return { next, notice: body === "" ? { title: `${type} finished` } : { title: `${type} finished`, body } };
}

// ---- show from the notice (SUB.1 (o)) ----

// Select then show when the panel is hidden, select when another module is shown, nothing when it is already shown. Never hides.
// `routeModule` is handed in, so this file imports no panel code.
export function showCommands(state, module, routeModule) {
  if (!Array.isArray(state?.modules) || !state.modules.includes(module)) return [];
  if (state.active === module && state.hidden !== true) return [];
  return routeModule(state, module, null);
}
