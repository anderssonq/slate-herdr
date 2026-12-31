// The summary of the Agents module (plan AG.2; rulings R199, R202 to R205, R208, R210, R219 to R221): title, state, token totals, which view
// shows, the reads the totals need, and the main agent as a row for the detail pane.
// Pure: it imports only ./subagents.js, ./subagents-model.js and ./agents-timeline.js. Every function is total.
import { WORDS, MAIN_ID, MAIN_WORDS, mainState, countWorking, oneLine } from "./subagents.js";
import { tokensOf, tokensLabel, tokensTip, sinceLabel, failedOf, isCounted, isRead } from "./subagents-model.js";
import { answeredTurns } from "./agents-timeline.js";

const FIRST_READS = 5;
const SHAPES = { working: "working", blocked: "blocked", done: "check", idle: "idle" };

const isTime = (v) => typeof v === "number" && Number.isFinite(v);
const rowsIn = (rows) => (Array.isArray(rows) ? rows.filter((r) => r && typeof r.id === "string") : []);
const bytes = (row) => isTime(row.size) && row.size > 0;

export function titleOf(talk, session) {
  const first = answeredTurns(talk)[0];
  const cwd = typeof session?.cwd === "string" ? session.cwd : "";
  return oneLine(talk?.title) || oneLine(first?.text) || (first?.image === true ? WORDS.IMAGE : "") || oneLine(cwd.split("/").filter(Boolean).pop());
}

export function mainRow({ snap, pane, detail } = {}) {
  const state = mainState(pane?.status);
  const size = snap?.main?.size;
  return {
    id: MAIN_ID,
    main: true,
    state,
    word: state ? MAIN_WORDS[state] : "",
    type: null,
    description: titleOf(detail?.talk, snap?.session),
    model: oneLine(detail?.talk?.model) || null,
    depth: null,
    parent: null,
    quiet: false,
    startedMs: isTime(detail?.firstMs) ? detail.firstMs : null,
    activityMs: isTime(detail?.lastMs) ? detail.lastMs : null,
    size: isTime(size) ? size : null,
    known: true,
    toolUseId: null,
  };
}

// From the first to the last line of the transcript; "" when one of the two is not known.
export const mainTook = (row) => (isTime(row?.startedMs) && isTime(row?.activityMs) ? sinceLabel(row.activityMs - row.startedMs) : "");

const sum = (parts) =>(parts.length === 0 ? null : parts.reduce((all, n) => all + n, 0));

// The exact numbers. `of` counts the listed subagents with bytes; a part with no usage is null.
export function totalsOf(rows, details) {
  const listed = rowsIn(rows);
  const main = tokensOf(details?.[MAIN_ID])?.total ?? null;
  const subs = sum(listed.map((r) => tokensOf(details?.[r.id])?.total).filter(isTime));
  const waited = listed.filter(bytes);
  const read = waited.filter((r) => isCounted(r, details?.[r.id])).length;
  return {
    main,
    subs,
    total: main === null && subs === null ? null : (main ?? 0) + (subs ?? 0),
    read,
    of: waited.length,
    failed: failedOf(details?.[MAIN_ID]) + listed.reduce((all, r) => all + failedOf(details?.[r.id]), 0),
    plus: read < waited.length,
  };
}

function tokensLine({ main, subs, total, plus }) {
  if (total === null) return "";
  const bare = (n) => tokensLabel(n).replace(/ tokens$/, "");
  const more = plus ? "+" : "";
  return [
    main === null ? null : `Main ${bare(main)}`,
    subs === null ? null : `Subagents ${bare(subs)}${more}`,
    `${bare(total)}${more} tokens`,
  ].filter(Boolean).join(" · ");
}

export function summaryOf({ snap, pane, details } = {}) {
  const rows = rowsIn(snap?.rows);
  const main = mainRow({ snap, pane, detail: details?.[MAIN_ID] });
  const totals = totalsOf(rows, details);
  const working = countWorking(rows);
  const tokens = tokensLine(totals);
  const cacheRead = [MAIN_ID, ...rows.map((r) => r.id)].reduce((all, id) => all + (tokensOf(details?.[id])?.cacheRead ?? 0), 0);
  return {
    title: main.description,
    about: [main.word, main.model, mainTook(main), working > 0 ? WORDS.working(working) : null].filter(Boolean).join(" · "),
    state: main.word || null,
    shape: main.state ? SHAPES[main.state] : null,
    strong: main.state === "working" || main.state === "blocked",
    tokens,
    tip: [totals.plus ? `${WORDS.readOf(totals.read, totals.of)}.` : null, tokens ? tokensTip(cacheRead) : null].filter(Boolean).join(" "),
    failed: totals.failed,
    plus: totals.plus,
    counts: { subagents: rows.length },
  };
}

// The ids to read for the totals: the never read ones, newest first, then those that changed since their last read (R226), then ONE whose
// last read failed, so that a transcript that never reads cannot take the slots of every cycle.
// `taken` = the queue of queueOf in this cycle, with `details` as they were then: its first reads count toward `limit`.
export function totalsQueue({ rows, details, taken, limit = FIRST_READS } = {}) {
  const kept = details ?? {};
  const busy = new Set(Array.isArray(taken) ? taken : []);
  const first = [...busy].filter((id) => kept[id] == null || kept[id].stuckAt != null).length;
  const rank = (r) => (kept[r.id] == null ? 0 : kept[r.id].failed === true ? 2 : 1);
  const unread = rowsIn(rows)
    .filter((r) => bytes(r) && !busy.has(r.id) && !isRead(kept[r.id], r.size))
    .sort((a, b) => rank(a) - rank(b) || (b.activityMs || 0) - (a.activityMs || 0));
  const retry = unread.find((r) => rank(r) === 2);
  return unread.filter((r) => rank(r) < 2 || r === retry).slice(0, Math.max(0, limit - first)).map((r) => r.id);
}

// A failed read shows the list only while no turn was read yet (R219).
export function viewOf(chosen, main, detail) {
  if (chosen === "timeline" || chosen === "subagents") return chosen;
  if (!main || typeof main !== "object") return "subagents";
  return detail?.failed === true && !(detail.talk?.turns?.length > 0) ? "subagents" : "timeline";
}

export function mainResult(state, detail) {
  if (state === "working" || state === "blocked") return { text: null, reason: WORDS.NO_RESULT };
  const text = detail?.text;
  return typeof text === "string" && text.trim() !== "" ? { text } : { text: null, reason: WORDS.NO_RESULT_MAIN };
}

// The prompt of a subagent: the ask of the step that launched it, in the transcript of its parent.
export function promptOf(row, rows, details) {
  if (typeof row?.toolUseId !== "string") return null;
  const parent = row.parent == null ? MAIN_ID : row.parent;
  const steps = details?.[parent]?.steps;
  const ask = Array.isArray(steps) ? steps.find((s) => s?.id === row.toolUseId)?.ask : null;
  return typeof ask === "string" && ask !== "" ? ask : null;
}

// True while the transcript of the parent is not read to its end, so the launch step can still come (R227). `mainSize` is the listed size of
// the main transcript (0 with none); without it the main one is read once main.js marked it `ready`.
export function promptPending(row, rows, details, mainSize) {
  if (typeof row?.toolUseId !== "string") return false;
  if (row.parent == null) {
    const detail = details?.[MAIN_ID];
    if (!isTime(mainSize)) return detail?.ready !== true;
    return mainSize > 0 && !isRead(detail, mainSize);
  }
  const parent = rowsIn(rows).find((r) => r.id === row.parent);
  return parent !== undefined && bytes(parent) && !isRead(details?.[parent.id], parent.size);
}

// The tab "Prompts" of the main agent: the message of each turn, newest first.
export function promptsOf(talk) {
  return answeredTurns(talk).map((turn, i) => ({
    n: i + 1,
    text: typeof turn.text === "string" && turn.text !== "" ? turn.text : turn.image === true ? WORDS.IMAGE : "",
  })).reverse();
}
