// The Changes writes that are not Stage, Unstage or Discard: the argument arrays of Commit and Stage all, their disabled
// reasons and the label map of the titles. Pure: no herdr, gpui-kit or gpui-base import, so Node tests import it.
import { LABELS } from "./git-actions.js";

// lib LABELS knows Stage, Unstage and Discard; these are the Changes module's own (R18).
const OWN_LABELS = { "stage-all": "Stage all", commit: "Commit", "stage-hunk": "Stage hunk", "unstage-hunk": "Unstage hunk" };

// The words of an action in a title or a "<Label> is running" reason; never "undefined".
export const labelOf = (action) => OWN_LABELS[action] ?? LABELS[action] ?? "Another action";

export const runningText = (busy) => `${labelOf(busy.action)} is running`;

// The words of the Commit Button: how many files it takes (AC-D2-MSG-2), and in which repo when the folder has several.
export const commitLabel = (staged, repo = null) => `Commit${staged > 0 ? ` ${staged} ${staged === 1 ? "file" : "files"}` : ""}${repo ? ` in ${repo}` : ""}`;

// One argument per item; the message is one whole argument after -m. No flag besides -m (AC-CHG-6).
export const commitCommand = (root, message) => ({ cmd: "git", args: ["-C", root, "commit", "-m", message] });
export const stageAllCommand = (root) => ({ cmd: "git", args: ["-C", root, "add", "-A"] });

// null when Commit can run; else the reason in words.
export function commitDisabledReason({ message, staged, busy } = {}) {
  if (busy) return runningText(busy);
  if (typeof message !== "string" || message.trim() === "") return "Write a commit message first";
  if (!(staged > 0)) return "Stage a file first";
  return null;
}

// null when Stage all can run. A conflict row disables it: `git add -A` would mark the conflict as resolved.
export function stageAllReason({ notStaged = [], busy } = {}) {
  if (busy) return runningText(busy);
  if (notStaged.length === 0) return "Nothing to stage";
  if (notStaged.some((r) => r.conflict)) return "Resolve the conflict first";
  return null;
}
