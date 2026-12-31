// Subagents module model (plan SUB.2): sections, tree, read queue, labels, step rows, result, signature.
// Pure: it imports only the byte copies of lib (./subagents.js, ./subagents-claude.js) and ./sections.js. No herdr, no gpui, no clock of its own
// (`now` comes in), no io. Every function is total.
import { WORDS, STATE_WORDS, MODULE_MS, markdownText, oneLine } from "./subagents.js";
import { emptyDetail } from "./subagents-claude.js";
import { readSections } from "./sections.js";

const MIN_MS = 60_000;
const MAX_INDENT = 3;
const FIRST_READS = 5;

const isTime = (v) => typeof v === "number" && Number.isFinite(v);
const list = (v) => (Array.isArray(v) ? v : []);
const num = (v) => (isTime(v) ? v : 0);

// ---- sections (SUB.1 (m)) ----

export const SPEC = [
  { id: "working", title: "Working", size: 220, shown: true },
  { id: "finished", title: "Finished", size: 200, shown: true, collapsed: true },
];

// The spec with the titles of this render: the two counts.
export function specWith({ working, finished } = {}) {
  const count = (n) => (isTime(n) && n >= 0 ? ` · ${Math.floor(n)}` : "");
  const counts = { working, finished };
  return SPEC.map((s) => ({ ...s, title: `${s.title}${count(counts[s.id])}` }));
}

// The stored record. One from before the detail pane can hold Steps maximized: the lists come back as they were before that,
// under another epoch so that their sizes apply.
export const storedSections = (raw) => readSections(raw?.max === "steps" ? { ...raw, ...raw.before, max: null, before: null, epoch: raw.epoch + 1 } : raw, SPEC);

// ---- tree (AC-SUB-6) ----

const byStart = (a, b) => num(a.startedMs) - num(b.startedMs);
const byNewest = (a, b) => num(b.activityMs) - num(a.activityMs);

// Working: oldest first. Finished (every other state): newest first. A child goes right after its parent when both are in the same section.
export function sectionsOf(rows) {
  const all = list(rows).filter((r) => r && typeof r.id === "string");
  const byId = new Map(all.map((r) => [r.id, r]));
  const fromOf = (r) => {
    if (r.parent == null) return r.depth > 1 ? WORDS.FROM_UNKNOWN : null;
    const parent = byId.get(r.parent);
    if (!parent) return WORDS.FROM_UNKNOWN;
    return typeof parent.type === "string" && parent.type !== "" ? `from ${parent.type}` : WORDS.FROM_UNKNOWN;
  };
  const place = (members) => {
    const inSection = new Set(members.map((r) => r.id));
    const children = new Map();
    for (const r of members) {
      if (r.parent != null && r.parent !== r.id && inSection.has(r.parent)) {
        if (!children.has(r.parent)) children.set(r.parent, []);
        children.get(r.parent).push(r);
      }
    }
    const out = [];
    const seen = new Set();
    const emit = (r, indent, nested) => {
      if (seen.has(r.id)) return;
      seen.add(r.id);
      out.push({ ...r, indent, from: nested ? null : fromOf(r) });
      for (const c of children.get(r.id) ?? []) emit(c, Math.min(indent + 1, MAX_INDENT), true);
    };
    for (const r of members) {
      if (!(r.parent != null && r.parent !== r.id && inSection.has(r.parent))) emit(r, 0, false);
    }
    // What is left hangs in a cycle: each is drawn once, as a root.
    for (const r of members) emit(r, 0, false);
    return out;
  };
  const working = all.filter((r) => r.state === "working").sort(byStart);
  const finished = all.filter((r) => r.state !== "working").sort(byNewest);
  return { working: place(working), finished: place(finished) };
}

// ---- read queue and rhythm (SUB.1 (h), (i)) ----

// The ids to read now: the selected one, the Working ones (oldest first), then Finished ones (newest first) only while their section is open.
// An id whose listed size is the offset it has is left out; a size that is not known too; at most `limit` first reads.
export function queueOf({ rows, details, selected, finishedOpen, limit = FIRST_READS } = {}) {
  const all = list(rows).filter((r) => r && typeof r.id === "string");
  const kept = details ?? {};
  const ordered = [];
  const picked = all.find((r) => r.id === selected);
  if (picked) ordered.push(picked);
  ordered.push(...all.filter((r) => r.state === "working").sort(byStart));
  if (finishedOpen === true) ordered.push(...all.filter((r) => r.state !== "working").sort(byNewest));
  const queue = [];
  let first = 0;
  for (const r of ordered) {
    if (queue.includes(r.id) || !isTime(r.size)) continue;
    const detail = kept[r.id];
    if (r.size === num(detail?.offset)) continue;
    if (detail?.stuckAt === r.size) continue;
    if (detail == null || detail.stuckAt != null) {
      if (first >= limit) continue;
      first += 1;
    }
    queue.push(r.id);
  }
  return queue;
}

export const delayOf = (rows) => (list(rows).some((r) => r?.state === "working") ? MODULE_MS.busy : MODULE_MS.idle);

// A transcript smaller than the kept offset starts again from nothing (R174 (3)); otherwise the same object.
export const detailFor = (detail, size) => (detail == null ? emptyDetail() : isTime(size) && size < num(detail.offset) ? emptyDetail() : detail);

// After a read (R177 m2): the detail with `stuckAt` = the listed size when the read failed or made no progress; cleared otherwise.
export function afterRead(before, after, size) {
  const base = after ?? emptyDetail();
  const stuck = base.failed === true || num(base.offset) === num(before?.offset);
  return { ...base, stuckAt: stuck && isTime(size) ? size : null };
}

// Read to the listed size, or the last read stopped at that size. A transcript that grew (or shrank) since, or whose last read failed, is
// unread (R226).
export const isRead = (detail, size) => detail != null && detail.failed !== true && (detail.offset === size || detail.stuckAt === size);
// For the "+" only: one that works and was read once always has new bytes, and would make the "+" flicker.
export const isCounted = (row, detail) => isRead(detail, row.size) || (row.state === "working" && detail?.failed !== true && detail?.offset > 0 && row.size > detail.offset);

// ---- labels (R163, R167, R173) ----

export function tokensOf(detail) {
  const usage = detail?.usage;
  if (usage === null || typeof usage !== "object") return null;
  const parts = Object.values(usage).filter(Array.isArray);
  if (parts.length === 0) return null;
  let total = 0;
  let cacheRead = 0;
  for (const u of parts) {
    total += num(u[0]) + num(u[1]) + num(u[3]);
    cacheRead += num(u[2]);
  }
  return { total, cacheRead };
}

// 950, 182k, 1.2M: rounded down.
function countText(n) {
  const v = Math.max(0, Math.floor(num(n)));
  if (v < 1000) return String(v);
  if (v < 1_000_000) return `${Math.floor(v / 1000)}k`;
  return `${Math.floor(v / 100_000) / 10}M`;
}

export const tokensLabel = (n) => `${countText(n)} tokens`;
export const tokensTip = (cacheRead) => WORDS.tokensTip(countText(cacheRead));

export function sinceLabel(ms) {
  const minutes = isTime(ms) && ms > 0 ? Math.floor(ms / MIN_MS) : 0;
  if (minutes < 1) return "<1 min";
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest === 0 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 60)} h ${rest} min`;
}

// How long a step took: "<1 s", "48 s", "1 min 11 s", then as sinceLabel.
export function tookLabel(ms) {
  const seconds = isTime(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
  if (seconds < 1) return "<1 s";
  if (seconds < 60) return `${seconds} s`;
  if (seconds >= 3600) return sinceLabel(ms);
  return seconds % 60 === 0 ? `${seconds / 60} min` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

// The text of a step with the paths inside `cwd` made relative. Only a path that starts there and goes on: "rm -rf <cwd>/" and
// "/other<cwd>/a" stay as they are.
export function relativeText(text, cwd) {
  const folder = typeof cwd === "string" ? cwd.replace(/\/+$/, "") : "";
  if (folder === "") return text;
  return text.replace(new RegExp(`(^|[\\s"'\`=(:,])${folder.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/(?=[^\\s"'\`=():,;&|<>/])`, "g"), "$1");
}

export const failedOf = (detail) => list(detail?.steps).filter((s) => s?.failed === true).length;

export const agoLabel = (ms) => `${sinceLabel(ms)} ago`;

// ---- what is drawn ----

const SHAPES = { working: "working", finished: "check", stopped: "close", interrupted: "blocked" };

export function stepRows(detail, now, { max } = {}) {
  const steps = list(detail?.steps);
  const out = [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i];
    out.push({
      key: String(s?.id ?? i),
      tool: oneLine(s?.tool, 64),
      text: oneLine(s?.text, max),
      age: isTime(s?.atMs) && isTime(now) ? agoLabel(now - s.atMs) : "",
      took: isTime(s?.doneMs) && isTime(s?.atMs) ? tookLabel(s.doneMs - s.atMs) : "",
      failed: s?.failed === true,
      pending: s?.done !== true,
    });
  }
  return out;
}

export function rowView(row, detail, now) {
  const state = STATE_WORDS[row?.state] ? row.state : "interrupted";
  const tokens = tokensOf(detail);
  const meta = [row?.type, row?.model, tokens ? tokensLabel(tokens.total) : null].filter((p) => typeof p === "string" && p !== "").join(" · ");
  const steps = list(detail?.steps);
  const lastStep = steps[steps.length - 1];
  const since = isTime(now) && isTime(row?.startedMs) ? now - row.startedMs : 0;
  const idle = isTime(now) && isTime(row?.activityMs) ? now - row.activityMs : 0;
  let time = "";
  let last;
  if (state === "working") {
    time = sinceLabel(since);
    if (row.quiet === true) last = `${STATE_WORDS.working} · quiet ${sinceLabel(idle)}`;
    else if (lastStep) last = `${oneLine(lastStep.tool)}: ${oneLine(lastStep.text)}`;
    else last = STATE_WORDS.working;
  } else {
    if (isTime(row?.activityMs) && isTime(row?.startedMs)) time = sinceLabel(row.activityMs - row.startedMs);
    last = `${STATE_WORDS[state]} · ${agoLabel(idle)}`;
  }
  return {
    key: String(row?.id ?? ""),
    shape: SHAPES[state],
    title: row?.description || row?.type || `Subagent ${row?.id ?? ""}`.trim(),
    time,
    meta,
    last,
    indent: row?.indent ?? 0,
    from: row?.from ?? null,
    selected: row?.selected === true,
  };
}

// ---- result (S5) ----

const REASONS = { working: WORDS.NO_RESULT, stopped: WORDS.NO_RESULT_STOPPED, interrupted: WORDS.NO_RESULT_INTERRUPTED };

export function resultOf(row, detail) {
  if (row?.state !== "finished") return { text: null, reason: REASONS[row?.state] ?? WORDS.NO_RESULT };
  for (const body of [detail?.handback, detail?.text]) {
    if (typeof body === "string" && body.trim() !== "") return { text: body };
  }
  if (detail?.failed === true || (detail?.stuckAt != null && detail.stuckAt === row.size)) return { text: null, reason: WORDS.CANT_READ };
  if (detail == null || (isTime(row.size) && num(detail.offset) < row.size)) return { text: null, reason: WORDS.LOADING };
  return { text: null, reason: WORDS.NO_RESULT_TEXT };
}

// The whole result as the box draws it.
export const resultMarkdown = (text) => markdownText(text.replace(/\s+$/, ""));

// One string of everything drawn: equal strings mean no render.
export function signature(model) {
  try {
    return JSON.stringify(model) ?? "";
  } catch {
    return "";
  }
}
