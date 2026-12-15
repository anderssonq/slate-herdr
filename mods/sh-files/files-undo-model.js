// Files undo model (D1): the record of the last batch (move, rename or Trash) and the plan that takes it back.
// Pure: no herdr, gpui-kit or gpui-base import, so Node tests import it. Paths are absolute; the host checks every step again before it acts.
import { folderName } from "./files-model.js";

export const UNDO_MS = 300000;
const NOTHING_TO_UNDO = "Nothing to undo";
const KINDS = ["move", "rename", "trash"];

// One step per done item: { from, to, id } for a move or rename, { from, trashed, id } for a Trash (trashed null when unknown).
// No done item gives null: the caller keeps the old record.
export function recordOf({ kind, root, at, done }) {
  if (!KINDS.includes(kind) || !Array.isArray(done) || !done.length) return null;
  const steps = done.map((d) => (kind === "trash" ? { from: d.from, trashed: d.trashed ?? null, id: d.id } : { from: d.from, to: d.to, id: d.id }));
  return { kind, root, at, steps };
}

// The record after Duplicate, Paste, New file or New folder: an older move cannot be undone behind them.
export const blockedBy = (label) => ({ blocked: label });

// -> { ok: true, steps } (last first) or { ok: false, reason, keep }. `keep` says whether the record stays.
export function undoPlan(record, { root, now }) {
  const no = (reason, keep) => ({ ok: false, reason, keep });
  if (!record || typeof record !== "object") return no(NOTHING_TO_UNDO, false);
  if (typeof record.blocked === "string") return no(`${record.blocked} cannot be undone`, true);
  if (!Array.isArray(record.steps) || !record.steps.length || !(now - record.at < UNDO_MS)) return no(NOTHING_TO_UNDO, false);
  if (record.root !== root) return no(`The last change was in ${folderName(record.root)}: show that folder to undo it`, true);
  return { ok: true, steps: [...record.steps].reverse() };
}

// How many steps of a Trash record have a known place in the Trash.
export const restorable = (record) => (Array.isArray(record?.steps) ? record.steps.filter((s) => typeof s.trashed === "string" && s.trashed).length : 0);
