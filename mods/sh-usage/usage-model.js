// Usage view model: what the pill, the hover card and the dialog show, as plain data. Pure: no herdr /
// gpui imports, so Node tests import it. Colors and layout are the views' job; the words come from
// usage-copy.js and the copied usage modules.
import { EMPTY_FAILED, EMPTY_NONE, errorText, formatAge, windowView } from "./usage.js";
import { reading } from "./usage-status.js";
import { forecast, limitBlock, windowMsOf, worst } from "./usage-limits.js";
import { DAY_MS, LABELS, dayShort, noteLines, paceWords, resetWords, shortWords } from "./usage-copy.js";
import { pointsFor } from "./usage-history.js";
import { bends, evenAt, nextLocalMidnight, usableMsBetween } from "./pace.js";

import { clamp100 } from "./usage-geom.js";

const isLimits = (entry) => entry?.state === "ok" && entry.data.kind === "limits";

// OpenCode's project-owned source can add sessions/prompts to the 7 d label. Upstream stats keep their old label.
function readingOf(p, entry, now) {
  const r = reading(p.key, entry, now);
  const label = entry?.state === "ok" && entry.data.kind === "stats" && typeof entry.data.label === "string" ? entry.data.label : r.label;
  return { ...r, label };
}

// One entry per window of a limits reading: the copied row view, the block (null once the reset has
// passed or without a reading) and the window length.
function windowsOf(key, entry, now) {
  if (!isLimits(entry)) return [];
  return entry.data.windows.map((w) => {
    const windowMs = windowMsOf(w.label);
    const block = windowMs === null ? null : limitBlock(w.percent, w.resetsAt, windowMs, now);
    return { w, windowMs, block, view: windowView(w, now, key === "codex") };
  });
}

const blocksOf = (rows) => rows.map((r) => r.block).filter(Boolean);

// ---------------- pill ----------------

export function pillModel({ providers, view, now }) {
  const primary = providers[0];
  if (!primary) return { text: LABELS.title, label: "", mark: null, tip: EMPTY_NONE };
  const entry = view(primary.key);
  const r = readingOf(primary, entry, now);
  const worstBlock = worst(blocksOf(windowsOf(primary.key, entry, now)));
  const mark = worstBlock ? (worstBlock.level === "ok" ? "ok" : "tight") : null;
  const tip = [r.label ? `${primary.name}: ${r.text} (${r.label})` : `${primary.name}: ${r.text}`];
  if (worstBlock) tip.push(shortWords(worstBlock, now));
  const text = primary.key === "opencode" && Number.isFinite(entry?.data?.fiveHour?.percent) ? `Δ 5h ${entry.data.fiveHour.percent}%` : r.text;
  return { text, label: r.label, mark, tip: tip.join(". ") };
}

// ---------------- card ----------------

function otherLine(key, entry, now) {
  const r = readingOf({ key }, entry, now);
  return { label: r.label, percentText: r.text, resetText: entry?.state === "error" ? errorText(entry.error) : "", percent: null };
}

function cardSection(p, entry, focusedKey, now) {
  const rows = windowsOf(p.key, entry, now);
  const worstBlock = worst(blocksOf(rows));
  return {
    key: p.key,
    name: p.name,
    icon: p.icon,
    tint: p.tint,
    plan: isLimits(entry) ? entry.data.plan ?? null : null,
    focused: p.key === focusedKey,
    lines: isLimits(entry) ? rows.map((r) => r.view) : [otherLine(p.key, entry, now)],
    forecast: worstBlock ? shortWords(worstBlock, now) : null,
  };
}

export function cardModel({ providers, agentsKnown, failed, view, now, focusedKey }) {
  if (!agentsKnown) return { note: failed ? EMPTY_FAILED : LABELS.loadingAgents };
  if (providers.length === 0) return { note: EMPTY_NONE };
  return { sections: providers.map((p) => cardSection(p, view(p.key), focusedKey, now)) };
}

// ---------------- dialog: rulers ----------------

function hatchTo(block) {
  const p = block.pace;
  if (p.state === "out") return null;
  if (p.runsOutAt) return 100;
  return p.projected > block.pct ? Math.min(100, p.projected) : null;
}

function rulerOf({ w, block, view }, now) {
  const base = { label: w.label, pct: view.percent, pctText: view.percentText };
  if (!block) return { ...base, even: null, hatchTo: null, level: null, paceText: LABELS.awaiting, resetText: "" };
  return {
    ...base,
    even: clamp100(block.even),
    hatchTo: hatchTo(block),
    level: block.level,
    paceText: paceWords(block.diff),
    resetText: resetWords(block.resets, now),
  };
}

// ---------------- dialog: chart ----------------

const xAt = (t, start, windowMs) => clamp100((100 * (t - start)) / windowMs);
const yAt = (pct) => 100 - clamp100(pct);

function dayMarks(start, end, windowMs) {
  const days = [];
  for (let t = nextLocalMidnight(start); t < end && days.length < 40; t = nextLocalMidnight(t)) {
    days.push({ x: xAt(t, start, windowMs), label: dayShort(t) });
  }
  return days;
}

// The projection from the reading to the reset, or to 100% at the dry moment, by usable time.
function projectionOf(block, now, at) {
  const p = block.pace;
  if (p.state === "out") return null;
  const to = p.runsOutAt ?? block.resets;
  const target = p.runsOutAt ? 100 : clamp100(p.projected);
  const span = usableMsBetween(now, to);
  return bends(now, to).map((t) => {
    const share = span > 0 ? usableMsBetween(now, t) / span : 1;
    return at(t, block.pct + (target - block.pct) * share);
  });
}

function chartOf(key, row, doc, now) {
  const { w, block, windowMs } = row;
  const { start, resets } = block;
  const at = (t, pct) => [xAt(t, start, windowMs), yAt(pct)];
  const stored = pointsFor(doc, key, w.label, resets).filter(([t]) => t >= start && t < now);
  const pct = clamp100(w.percent);
  return {
    used: [...stored.map(([t, v]) => at(t, v)), at(now, pct)],
    even: bends(start, resets).map((t) => at(t, evenAt(start, resets, t))),
    projection: projectionOf({ ...block, pct }, now, at),
    nowX: xAt(now, start, windowMs),
    days: dayMarks(start, resets, windowMs),
    empty: stored.length === 0,
  };
}

// The week chart belongs to the provider's window of a day or more.
function weekChart(key, rows, doc, now) {
  const row = rows.find((r) => r.block && r.windowMs >= DAY_MS);
  return row ? chartOf(key, row, doc, now) : null;
}

// ---------------- dialog: rows ----------------

function agentRow(p, entry, doc, now) {
  const head = { key: p.key, name: p.name, icon: p.icon, tint: p.tint, plan: isLimits(entry) ? entry.data.plan ?? null : null };
  if (!isLimits(entry)) {
    const message = entry?.state === "error" ? errorText(entry.error) : LABELS.loadingRow;
    return { ...head, state: entry?.state ?? "loading", message, level: null, note: null, rulers: [], chart: null };
  }
  const rows = windowsOf(p.key, entry, now);
  const top = worst(blocksOf(rows));
  return {
    ...head,
    state: "ok",
    message: "",
    level: top ? top.level : null,
    note: top ? noteLines(p.name, forecast(top, now), now) : null,
    rulers: rows.map((r) => rulerOf(r, now)),
    chart: weekChart(p.key, rows, doc, now),
  };
}

function otherRow(p, entry, now) {
  const r = readingOf(p, entry, now);
  return { key: p.key, name: p.name, icon: p.icon, tint: p.tint, text: r.text, label: r.label };
}

// Claude and Codex always keep an agent row (they have limits); the others join the plain list
// once they have a reading without limits.
const hasLimitsRow = (p, entry) => isLimits(entry) || (entry?.state !== "ok" && (p.key === "claude" || p.key === "codex"));

function updatedAt(entries, now) {
  const times = entries.filter((e) => e?.state === "ok").map((e) => e.at);
  return times.length ? formatAge(Math.max(...times), now) : "";
}

export function dialogModel({ providers, agentsKnown, failed, view, doc, now }) {
  const empty = { updatedAt: "", agents: [], others: [] };
  if (!agentsKnown) return { ...empty, state: failed ? "failed" : "loading", message: failed ? EMPTY_FAILED : LABELS.loadingAgents };
  if (providers.length === 0) return { ...empty, state: "empty", message: EMPTY_NONE };
  const entries = providers.map((p) => view(p.key));
  const agents = [];
  const others = [];
  providers.forEach((p, i) => {
    if (hasLimitsRow(p, entries[i])) agents.push(agentRow(p, entries[i], doc, now));
    else others.push(otherRow(p, entries[i], now));
  });
  return { state: "ready", message: "", updatedAt: updatedAt(entries, now), agents, others };
}
