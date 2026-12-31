// Agents module, the model of the timeline (plan AG.2, AG.14; rulings R194 to R198, R207, R211, R214, R217, R218, R230 to R236, R238, R239,
// R253, R267, R268): the turns, the activity lines of the main agent, the place of each subagent, the folds, the limit of cards, the files that
// a turn changed, the items of the ONE virtual list and their presses, and the input of the session map.
// Pure: it imports only ./subagents.js, ./subagents-model.js, ./agents-files.js and ./agents-graph.js. No herdr, no gpui, no clock of its own
// (`now` comes in), no io. Every export is total: null, undefined and wrong types give a value, never a throw.
import { WORDS, STATE_WORDS, oneLine } from "./subagents.js";
import { agoLabel, failedOf, isCounted, relativeText, rowView, signature, tookLabel } from "./subagents-model.js";
import { FILES_MAX, changedFiles, filesWords, moreWords } from "./agents-files.js";
import { mapOf } from "./agents-graph.js";

const MIN_MS = 60_000;
const OPEN_TURNS = 3;
const CARDS_MAX = 20;
// From this many activity lines a turn has one summary in their place (R230).
const FOLD_MIN = 2;
const TIP_MAX = 2000;
const TOOL_MAX = 64;
// READ_SCRIPT cuts the text of a step here.
export const STEP_TEXT_MAX = 640;

const isTime = (v) => typeof v === "number" && Number.isFinite(v);
const isObject = (v) => v !== null && typeof v === "object";
const isText = (v) => typeof v === "string" && v !== "";
const list = (v) => (Array.isArray(v) ? v : []);
const count = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
const joined = (parts) => parts.filter(isText).join(" · ");
const add = (map, key, value) => { if (map.has(key)) map.get(key).push(value); else map.set(key, [value]); };

// The height in px of each kind of item (R196).
export const ITEM_H = { turn: 50, start: 32, sum: 28, files: 28, file: 24, act: 28, card: 56, "card-live": 72, nested: 30, more: 28 };

// ---- the words of an activity line (G3, R195) ----

const LOOK = ["Read", "Grep", "Glob"];
const CHANGE = ["Edit", "Write", "NotebookEdit"];
// The tools that launch a subagent; "Task" is the old name (R218).
const LAUNCH = ["Agent", "Task"];

export function groupOf(tool) {
  if (LOOK.includes(tool)) return "look";
  if (CHANGE.includes(tool)) return "change";
  if (tool === "Bash") return "run";
  return `other:${typeof tool === "string" ? tool : ""}`;
}

const relative = (text, cwd) => (typeof text === "string" ? oneLine(relativeText(text, cwd)) : "");

// An Agent call with no description has its prompt as its text, and a prompt is drawn in its own tab only (AC-AG-38).
const isPrompt = (s) => isText(s?.ask) && isText(s.text) && (s.text === s.ask || (s.text.length >= STEP_TEXT_MAX && s.ask.startsWith(s.text)));
const textOf = (s, cwd) => (isPrompt(s) ? "" : relative(s?.text, cwd));
const stepWords = (s, cwd) => [oneLine(s?.tool, TOOL_MAX), textOf(s, cwd)].filter(isText).join(": ");

// Files count once by path; a step with no path is one file.
function filesOf(steps) {
  const paths = new Set(steps.map((s) => s?.path).filter(isText));
  return { n: paths.size + steps.filter((s) => !isText(s?.path)).length, only: paths.size === 1 ? [...paths][0] : null };
}

function lookWords(steps) {
  const reads = steps.filter((s) => s?.tool === "Read");
  const searched = steps.length - reads.length;
  const read = reads.length > 0 ? `Read ${count(filesOf(reads).n, "file")}` : "";
  if (searched === 0) return read;
  return read === "" ? `Searched ${count(searched, "pattern")}` : `${read}, searched ${count(searched, "pattern")}`;
}

function changeWords(steps, cwd) {
  const verb = steps.every((s) => s?.tool === "Write") ? "Wrote" : "Edited";
  const { n, only } = filesOf(steps);
  return `${verb} ${(n === 1 && relative(only, cwd)) || count(n, "file")}`;
}

function runWords(steps, cwd) {
  const text = steps.every((s) => s?.text === steps[0]?.text) ? textOf(steps[0], cwd) : "";
  if (text === "") return `Ran ${count(steps.length, "command")}`;
  if (steps.length === 1) return `Ran ${text}`;
  return `Ran ${text} ${steps.length === 2 ? "twice" : `${steps.length} times`}`;
}

function groupWords(steps, cwd) {
  const group = groupOf(steps[0]?.tool);
  if (group === "look") return lookWords(steps);
  if (group === "change") return changeWords(steps, cwd);
  if (group === "run") return runWords(steps, cwd);
  return steps.length === 1 ? stepWords(steps[0], cwd) : `${oneLine(steps[0]?.tool, TOOL_MAX)} · ${steps.length} times`;
}

// From the first step to the latest result. "running" only while the main agent works: a step that never got a result would say it for ever (C6).
function rightOf(steps, live) {
  if (live === true && steps.some((s) => s?.done !== true)) return WORDS.RUNNING;
  const ends = steps.map((s) => s?.doneMs).filter(isTime);
  return ends.length > 0 && isTime(steps[0]?.atMs) ? tookLabel(Math.max(...ends) - steps[0].atMs) : "";
}

// The words of one run of steps of one group.
/** @param {any} [steps] @param {any} [at] */
export function lineWords(steps, at) {
  const run = list(steps);
  if (run.length === 0) return { text: "", right: "", failed: 0 };
  const failed = run.filter((s) => s?.failed === true).length;
  const words = groupWords(run, at?.cwd);
  return { text: failed > 0 ? `${words} · ${failed} ${WORDS.FAILED}` : words, right: rightOf(run, at?.live), failed };
}

// ---- the turns (G1, G2) ----

const sessionStart = (to) => ({ n: 0, from: 0, to, atMs: null, text: "", image: false });

// The turns of `talk` that count, oldest first: the number of a turn is its place here, from 1. A command that the agent did not answer is no
// turn (OD-AG-5).
/** @param {any} [talk] */
export const answeredTurns = (talk) => list(talk?.turns).filter((one) => isObject(one) && !(one.command === true && !(one.replies > 0)));

// -> [{ n, from, to, atMs, text, image }], oldest first: the steps of a turn are steps[from] to steps[to - 1]. Turn 0 is "Session start", there
// only when a step came before the first turn.
/** @param {any} [talk] @param {any} [steps] */
export function turnsOf(talk, steps) {
  const total = list(steps).length;
  const turns = [];
  let from = 0;
  for (const [i, one] of answeredTurns(talk).entries()) {
    from = Math.min(Math.max(from, isTime(one.at) ? Math.floor(one.at) : 0), total);
    turns.push({ n: i + 1, from, to: total, atMs: isTime(one.atMs) ? one.atMs : null, text: typeof one.text === "string" ? one.text : "", image: one.image === true });
    if (i > 0) turns[i - 1].to = from;
  }
  const before = turns.length > 0 ? turns[0].from : total;
  return before > 0 ? [sessionStart(before), ...turns] : turns;
}

// ---- the join (G4, R194, R217) ----

const startOf = (row) => (isTime(row.startedMs) ? row.startedMs : -Infinity);
const byStart = (a, b) => (startOf(a) === startOf(b) ? 0 : startOf(a) - startOf(b));

// The top card of each row: itself, or the one its chain of parents ends at. Each member of a cycle is a top.
function topsOf(rows, parentOf) {
  const top = new Map();
  for (const row of rows) {
    const path = new Map();
    let at = row;
    while (at && !top.has(at.id) && !path.has(at.id)) { path.set(at.id, path.size); at = parentOf(at); }
    const chain = [...path.keys()];
    const loop = at && path.has(at.id) ? path.get(at.id) : chain.length;
    const end = at ? top.get(at.id) ?? at.id : chain.at(-1);
    chain.forEach((id, i) => top.set(id, i < loop ? end : id));
  }
  return top;
}

// Where each subagent is: at the step that launched it, under its top card (in draw order: a child after its parent), or loose. The place never
// depends on the state, so one that works again does not move.
/** @param {any} [steps] @param {any} [rows] */
export function launchesOf(steps, rows) {
  const known = new Map();
  for (const row of list(rows)) if (isText(row?.id) && !known.has(row.id)) known.set(row.id, row);
  const all = [...known.values()];
  const ids = new Set(list(steps).map((s) => s?.id).filter(isText));
  const byStep = new Map();
  const launched = new Set();
  for (const row of all) {
    if (!ids.has(row.toolUseId) || byStep.has(row.toolUseId)) continue;
    byStep.set(row.toolUseId, row);
    launched.add(row.id);
  }
  const parentOf = (row) => (launched.has(row.id) ? undefined : known.get(row.parent));
  const top = topsOf(all, parentOf);
  const isTop = (row) => top.get(row.id) === row.id;
  const children = new Map();
  for (const row of all.filter((one) => !isTop(one)).sort(byStart)) add(children, row.parent, row);
  const nested = new Map();
  for (const row of all.filter(isTop)) {
    const left = [...(children.get(row.id) ?? [])].reverse();
    while (left.length > 0) {
      const next = left.pop();
      add(nested, row.id, next);
      left.push(...[...(children.get(next.id) ?? [])].reverse());
    }
  }
  return { byStep, nested, loose: all.filter((row) => isTop(row) && !launched.has(row.id)), top };
}

// ---- the parts of a turn ----

// A part is a line { steps, first, atMs } or a card { row, atMs, loose, broken }; `broken`: its launch failed. With `failedOnly` each failed
// step is a line of its own (R211).
function partsOf(turn, steps, byStep, failedOnly) {
  const parts = [];
  let run = null;
  for (let i = turn.from; i < turn.to; i++) {
    const s = steps[i];
    const atMs = isTime(s?.atMs) ? s.atMs : null;
    const row = byStep.get(s?.id);
    if (row) {
      parts.push({ row, atMs, loose: false, broken: s.failed === true });
      run = null;
    } else if (failedOnly) {
      if (s?.failed === true) parts.push({ steps: [s], first: i, atMs });
    } else if (run && groupOf(run.steps[0]?.tool) === groupOf(s?.tool)) {
      run.steps.push(s);
    } else {
      const line = { steps: [s], first: i, atMs };
      parts.push(line);
      run = LAUNCH.includes(s?.tool) ? null : line;
    }
  }
  return parts;
}

// The loose rows (oldest first), each before the first part that is later.
function withLoose(parts, rows) {
  const left = rows.map((row) => ({ row, atMs: startOf(row), loose: true, broken: false }));
  const out = [];
  for (const part of parts) {
    while (left.length > 0 && part.atMs !== null && left[0].atMs < part.atMs) out.push(left.shift());
    out.push(part);
  }
  return [...out, ...left];
}

// The turns, with the loose rows of each by its place in the list: the turn that was open when the row started. One with no start time goes
// first in the oldest turn, a place that never moves.
function placed(turns, rows) {
  const openAt = (row) => (isTime(row.startedMs) ? turns.findLastIndex((turn) => turn.atMs !== null && turn.atMs <= row.startedMs) : Math.min(0, turns.length - 1));
  const early = turns[0]?.n !== 0 && rows.some((row) => openAt(row) < 0);
  const all = early ? [sessionStart(0), ...turns] : turns;
  const loose = new Map();
  for (const row of [...rows].sort(byStart)) add(loose, all[Math.max(0, openAt(row) + (early ? 1 : 0))], row);
  return { turns: all, loose };
}

// The cards that an open turn draws (G7): every one that works or holds one that works, then the newest.
function shownCards(cards, isLive) {
  const live = cards.filter(isLive);
  const rest = cards.filter((card) => !isLive(card)).sort((a, b) => byStart(b.row, a.row));
  return new Set([...live, ...rest.slice(0, Math.max(0, CARDS_MAX - live.length))]);
}

// ---- the items ----

function headerItem(turn, open, now, about) {
  const base = { key: `t:${turn.n}`, n: turn.n, open, counts: open ? "" : about };
  if (turn.n === 0) return { ...base, kind: "start", title: WORDS.SESSION_START, text: "", tip: "" };
  const tip = oneLine(turn.text, TIP_MAX + 1) || (turn.image ? WORDS.IMAGE : "");
  const title = turn.atMs !== null && isTime(now) ? WORDS.turn(turn.n, agoLabel(now - turn.atMs)) : `TURN ${turn.n}`;
  return { ...base, kind: "turn", title, text: oneLine(tip), tip };
}

// The summary of the activity lines of a turn (R231). A pending step leaves the time of the known results: the live line says "running".
const sumItem = (turn, steps, open, about, failed) => ({
  key: `s:${turn.n}`, kind: "sum", n: turn.n, open, text: about, right: rightOf(steps, false), failed, tip: open ? "Hide the steps" : "Show the steps",
});

// The files that a turn changed (R239): one line, and its list when it is open. Nothing for no file.
function fileItems({ n }, files, open, plus) {
  if (files.length === 0) return [];
  const line = { key: `f:${n}`, kind: "files", n, open, text: filesWords(files.length, plus), tip: open ? "Hide the files" : "Show the files" };
  if (!open) return [line];
  const listed = files.slice(0, FILES_MAX).map((file, i) => ({ key: `p:${n}:${i}`, kind: "file", n, ...file }));
  const left = files.length - listed.length;
  return [line, ...listed, ...(left > 0 ? [{ key: `p:${n}:more`, kind: "file", n, text: moreWords(left), tip: "", abs: null, jump: false }] : [])];
}

const lineItem = (part, cwd, live) => ({ key: `a:${part.steps[0]?.id ?? part.first}`, kind: "act", ...lineWords(part.steps, { cwd, live }) });

// What a card and a nested item both say of their subagent. `works`: it works now and is not quiet.
function agentItem(row, detail, { now, selected }, from) {
  const view = rowView(row, detail, now);
  const state = Object.hasOwn(STATE_WORDS, row.state) ? row.state : "interrupted";
  return {
    works: state === "working" && row.quiet !== true, shape: view.shape, title: view.title, time: view.time,
    about: joined([from ? WORDS.FROM_UNKNOWN : "", STATE_WORDS[state], view.meta]), selected: row.id === selected,
  };
}

// The last line of a Working card: its last step, or how long it is quiet.
function lastOf(row, detail, { now, cwd }) {
  if (row.state !== "working") return "";
  return (row.quiet !== true && stepWords(list(detail?.steps).at(-1), cwd)) || rowView(row, detail, now).last;
}

// `joined` on a card: a nested item follows, so the card has no lower border. `end` on a nested item: it draws that border (R196).
function cardItems(part, nested, details, at) {
  const { row } = part;
  const from = part.loose && (row.depth > 1 || row.parent != null);
  const detail = details?.[row.id];
  const card = { key: `c:${row.id}`, kind: row.state === "working" ? "card-live" : "card", ...agentItem(row, detail, at, from), last: lastOf(row, detail, at), joined: nested.length > 0 };
  return [card, ...nested.map((one, i) => ({ key: `n:${one.id}`, kind: "nested", ...agentItem(one, details?.[one.id], at, false), end: i === nested.length - 1 }))];
}

// ---- the timeline ----

// A subagent with bytes that are not read: it can have changed more files (the "+" of R204, R238).
const isUnread = (row, detail) => isTime(row?.size) && row.size > 0 && !isCounted(row, detail);

// All that a build depends on, but for the two things `timelineOf` compares by identity. Times are drawn in minutes, so the minute is enough.
// Of the size of a row only "unread" is drawn: the size itself would build again at each new byte.
function keyOf({ detail, rows, details, now, cwd, live, folds, shownAll, stepsOpen, filesOpen, failedOnly, selected }) {
  const mark = (one) => [one?.rev, one?.offset];
  return signature([
    mark(detail), detail?.firstMs, isTime(now) ? Math.floor(now / MIN_MS) : null, cwd, live === true, failedOnly === true, selected, folds, shownAll,
    Array.isArray(stepsOpen) ? stepsOpen : null, Array.isArray(filesOpen) ? filesOpen : null,
    list(rows).map((r) => [isUnread(r, details?.[r?.id]), r?.id, r?.state, r?.quiet, r?.startedMs, r?.activityMs, r?.parent, r?.depth, r?.toolUseId, r?.type, r?.description, r?.model, ...mark(details?.[r?.id])]),
  ]);
}

// The session map (R259): every subagent of the session, also one whose card is not drawn. With no start time it starts at its launch.
function sessionMap({ steps, turns, launches: { byStep, top }, rows, now, selected }) {
  const launchedAt = new Map(steps.flatMap((s) => (byStep.has(s?.id) ? [[byStep.get(s.id).id, s.atMs]] : [])));
  const agents = rows.map((row) => ({
    id: row.id,
    parent: top.get(row.id) === row.id ? null : row.parent,
    startMs: isTime(row.startedMs) ? row.startedMs : launchedAt.get(row.id) ?? null,
    endMs: row.state !== "working" && isTime(row.activityMs) ? row.activityMs : null,
    state: row.state,
    title: rowView(row, null, now).title,
  }));
  return mapOf({ turns: turns.map(({ n, atMs }) => ({ n, atMs })), agents, now, selected });
}

function build({ detail, rows, details, now, cwd, live, folds, shownAll, stepsOpen, filesOpen, failedOnly, selected }) {
  const steps = list(detail?.steps);
  const launches = launchesOf(steps, rows);
  const { byStep, nested, loose } = launches;
  const { turns, loose: looseIn } = placed(turnsOf(detail?.talk, steps), loose);
  const all = [...byStep.values(), ...loose, ...[...nested.values()].flat()];
  const only = failedOnly === true;
  const failed = new Map(all.map((row) => [row.id, failedOf(details?.[row.id])]));
  const at = { now, cwd, selected };
  const under = (row) => nested.get(row.id) ?? [];
  const isLive = (card) => [card.row, ...under(card.row)].some((row) => row.state === "working");
  const hasFailed = (row) => failed.get(row.id) > 0;
  const items = [];

  for (const [i, turn] of turns.entries()) {
    const parts = withLoose(partsOf(turn, steps, byStep, only), looseIn.get(turn) ?? []);
    const cards = parts.filter((part) => part.row);
    const members = cards.flatMap((card) => [card.row, ...under(card.row)]);
    const own = steps.slice(turn.from, turn.to);
    const failures = failedOf({ steps: own }) + members.reduce((sum, row) => sum + failed.get(row.id), 0);
    if (only && failures === 0) continue;

    const choice = folds?.[turn.n];
    const open = typeof choice === "boolean" ? choice : only || i >= turns.length - OPEN_TURNS || cards.some(isLive);
    const about = joined([
      own.length > 0 ? count(own.length, "step") : "",
      members.length > 0 ? count(members.length, "subagent") : "",
      failures > 0 ? `${failures} ${WORDS.FAILED}` : "",
    ]);
    items.push(headerItem(turn, open, now, about));
    if (!open) continue;

    // The lines fold only for a caller that gives `stepsOpen` (R233), and never under "Only failed" (R234). While the main agent works, the
    // last part of the newest turn stays when it is a line (R235).
    const isFolding = Array.isArray(stepsOpen) && !only && parts.length - cards.length >= FOLD_MIN;
    const linesOpen = !isFolding || stepsOpen.includes(turn.n);
    const liveLine = live === true && i === turns.length - 1 ? parts.at(-1) : null;
    if (isFolding) items.push(sumItem(turn, own, linesOpen, about, failures));
    if (Array.isArray(filesOpen) && !only) {
      const files = changedFiles([own, ...members.map((row) => details?.[row.id]?.steps)], cwd);
      items.push(...fileItems(turn, files, filesOpen.includes(turn.n), members.some((row) => isUnread(row, details?.[row.id]))));
    }

    // A card stays for a failed step of a nested one too: that one is drawn inside it.
    const wanted = only ? cards.filter((card) => card.broken || hasFailed(card.row) || under(card.row).some(hasFailed)) : cards;
    const shown = list(shownAll).includes(turn.n) ? new Set(wanted) : shownCards(wanted, isLive);
    for (const part of parts) {
      if (!part.row) {
        if (linesOpen || part === liveLine) items.push(lineItem(part, cwd, live));
      } else if (shown.has(part)) {
        items.push(...cardItems(part, only ? under(part.row).filter(hasFailed) : under(part.row), details, at));
      }
    }
    if (shown.size < wanted.length) items.push({ key: `m:${turn.n}`, kind: "more", n: turn.n, text: WORDS.more(wanted.length - shown.size) });
  }
  return { items, heights: items.map((item) => ITEM_H[item.kind]), map: sessionMap({ steps, turns, launches, rows: all, now, selected }) };
}

// The last timeline of each main detail. A detail is never changed in place, so the same object is the same transcript: two sessions whose keys
// are equal do not get each other's items. The details of the subagents are compared the same way.
const kept = new WeakMap();

// -> { key, items, heights, map }: `items` in draw order, one height for each; `map` = null with no subagent. The same input in the same minute
// gives the same object (R207, R267).
/** @param {any} [input] */
export function timelineOf(input) {
  const given = input ?? {};
  const { detail, rows, details } = given;
  const key = keyOf(given);
  const subs = list(rows).map((row) => details?.[row?.id]);
  const old = isObject(detail) ? kept.get(detail) : undefined;
  if (old && old.timeline.key === key && old.subs.every((one, i) => one === subs[i])) return old.timeline;
  const timeline = { key, ...build(given) };
  if (isObject(detail)) kept.set(detail, { subs, timeline });
  return timeline;
}

// ---- the presses (R197, R232, R239) ----

// The presses on something of a turn.
const TURN_PRESS = { t: "turn", m: "more", s: "steps", f: "files" };

/** @param {any} [key] */
export function pressOf(key) {
  const [, mark, rest] = typeof key === "string" ? /^([tacnmsfp]):([^]+)$/.exec(key) ?? [] : [];
  if (mark === undefined) return null;
  if (mark === "p") {
    const [, n, i] = /^(\d+):(\d+)$/.exec(rest) ?? [];
    return n === undefined ? null : { kind: "file", n: Number(n), i: Number(i) };
  }
  if (mark === "a") return { kind: "step", id: rest };
  if (mark === "c" || mark === "n") return { kind: "agent", id: rest };
  return /^\d+$/.test(rest) ? { kind: TURN_PRESS[mark], n: Number(rest) } : null;
}
