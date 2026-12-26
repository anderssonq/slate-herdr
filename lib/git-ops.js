// The six writes of Wave D4c: a branch or a tag at a commit, the delete of a branch, and apply, pop or drop of one stash (R144 to R149).
// Here: why one cannot run, its card, its words, its commands, the compare of the re-check and the outcome. GitGate runs them.
// Canonical copy: lib/git-ops.js; mods/sh-git carries a byte copy. Pure: no herdr, gpui-kit or gpui-base import, so Node tests import it.
import { LABELS, disabledReason, fullOf, linesOf, noAnswerText, staleOf, switchTargets } from "./git-actions.js";
import { fold, shortHash } from "./git-model.js";
import { isHash } from "./git-refs.js";

export const OPS = ["branch-at", "tag-at", "branch-delete", "stash-apply", "stash-pop", "stash-drop"];
export const isOp = (action) => OPS.includes(action);
export const isStashOp = (action) => ["stash-apply", "stash-pop", "stash-drop"].includes(action);
// The two that write to the files of the person, the two that ask a name, and the three that take something away.
export const isApplyOp = (action) => action === "stash-apply" || action === "stash-pop";
export const asksName = (action) => action === "branch-at" || action === "tag-at";
const removes = (action) => ["branch-delete", "stash-pop", "stash-drop"].includes(action);

const OP_LABELS = { "branch-at": "New branch", "tag-at": "New tag", "branch-delete": "Delete branch", "stash-apply": "Apply", "stash-pop": "Pop",
  "stash-drop": "Drop" };
export const labelOf = (action) => OP_LABELS[action] ?? LABELS[action] ?? "Another git action";

const TIMEOUT_MS = 120000;
// The exit code of the drop script when another stash stood at the place: nothing was dropped.
const MOVED = 75;

export const GONE = "That stash is gone. Nothing was done.";
const TWIN = "Another branch has almost the same name: use a terminal";
const NOT_MERGED = "Not merged: nothing was deleted.";
const SETTINGS = "Its settings, such as its upstream, went too.";
const KEPT = "The stash is kept.";
const FILES_CHANGED = "Some files may have changed.";
const LIST_CHANGED = "The stash list changed.";
const BACK_NOTE = "You can bring it back until git cleans up.";
const NAMED = 3;

// A control character is drawn and copied as a space (R147).
const clean = (text) => String(text ?? "").replace(/[\u0000-\u001f\u007f]/g, " ");
const nameOf = (input) => String(input ?? "").trim();
const hasHash = (stashes, hash) => stashes.some((s) => s.hash === hash);

// ---- why a write cannot run ----

function deleteReason(snap, target) {
  const { local } = switchTargets(snap), branch = local.find((b) => b.full === target?.full);
  if (!branch || branch.sha !== target.sha) return "The branch changed since you asked. Check again.";
  return local.some((b) => b !== branch && fold(b.name) === fold(branch.name)) ? TWIN : branch.reason;
}

// ctx = { snap, stashes, target, running }. target: { hash } of a commit or of a stash, { full, sha } of a branch, as they were drawn.
/** @param {string} action @param {{ snap?: any, stashes?: any[], target?: any, running?: any }} [ctx] */
export function opReason(action, { snap, stashes, target, running } = {}) {
  if (!isOp(action)) return "Git does not know this action";
  if (running) return `${labelOf(running.action)} is running`;
  // lib's words for the state of the repo. An operation in progress and conflicts matter only to what writes to the files.
  const state = disabledReason("branch", isApplyOp(action) || !snap ? snap : { ...snap, op: null, unmerged: 0 }, null);
  if (state) return state;
  if (asksName(action)) return isHash(target?.hash) ? null : "That is not a commit";
  if (action === "branch-delete") return deleteReason(snap, target);
  if (!stashes) return "Cannot read the stash list";
  return hasHash(stashes, target?.hash) ? null : GONE;
}

// The rules of git check-ref-format, plus a leading "-", which git lets a tag have.
const BAD_REF = /[\u0000- \u007f~^:?*[\\]|\.\.|@\{|\/\/|^[-/]|[/.]$|(^|\/)\.|\.lock(\/|$)/;

// Why the name typed cannot be used, or null. `snap` null: only what needs no refs.
export function opNameError(action, input, snap) {
  const name = nameOf(input), isTag = action === "tag-at";
  if (!name || name === "HEAD" || name === "@" || BAD_REF.test(name)) return `Not a valid ${isTag ? "tag" : "branch"} name`;
  if (!snap) return null;
  // lib finds the twins of a remote branch among the local ones (case, Unicode form, folders): the new name stands in for one.
  const taken = snap.refs.filter((r) => r.kind === (isTag ? "tag" : "local")).map((r) => ({ ...r, kind: "local" }));
  const [free] = switchTargets({ remotes: ["new"], refs: [...taken, { kind: "remote", name: `new/${name}` }] }).remote;
  return free ? free.reason : `${name} already exists`;
}

// ---- the card ----

// What the card shows and what the re-check compares, or null when the write cannot run.
export function opCard(action, ctx) {
  if (opReason(action, ctx) !== null) return null;
  const { snap, stashes, target } = ctx;
  const what = () => {
    if (action === "branch-delete") return { full: target.full, sha: target.sha, name: target.full.slice("refs/heads/".length) };
    return isStashOp(action) ? { hash: target.hash, message: stashes.find((s) => s.hash === target.hash).message } : { hash: target.hash };
  };
  return { action, root: snap.root, on: snap.on ?? null, branch: snap.branch, head: snap.head, target: what() };
}

// The words of the card, one text a line. The first one names what is asked.
export function opText({ action, target }, input) {
  const name = nameOf(input), at = shortHash(target.hash ?? target.sha), stash = `this stash? ${target.message}`;
  const named = (kind) => `Create ${name ? `the ${kind} ${name}` : `a ${kind}`} at ${at}?`;
  const lines = {
    "branch-at": () => [named("branch"), "You stay where you are. Your files do not change."],
    "tag-at": () => [named("tag"), "You stay where you are. Your files do not change."],
    "branch-delete": () => [`Delete the branch ${target.name}? Its last commit is ${at}.`,
      "Git refuses when its commits are not merged. Its settings, such as its upstream, go too."],
    "stash-apply": () => [`Apply ${stash}`, "Its changes come into your files. The stash stays in the list."],
    "stash-pop": () => [`Pop ${stash}`, "Its changes come into your files. Then it leaves the list, only when all went well."],
    "stash-drop": () => [`Drop ${stash}`, "It leaves the list. Your files do not change."],
  };
  return lines[action]().map(clean);
}

// "ok", "gone" (the stash is not in the list) or "stale". fresh = { snap, stashes } of the re-check.
export function opCheck(card, fresh) {
  const { action, target } = card, snap = fresh?.snap;
  if (!snap || snap.error || snap.root !== card.root || (snap.on ?? null) !== card.on) return "stale";
  // A new ref goes to a fixed commit and a drop touches no branch: where HEAD is matters to the others only.
  if ((action === "branch-delete" || isApplyOp(action)) && (snap.branch !== card.branch || snap.head !== card.head)) return "stale";
  const reason = opReason(action, { ...fresh, target });
  if (reason === null) return "ok";
  return reason === GONE ? "gone" : "stale";
}

// ---- the commands ----

// Values reach sh as arguments only. The hash is read right before the delete; LC_ALL=C: "not fully merged" is known by git's words.
const DELETE_SCRIPT = `export LC_ALL=C
git -C "$1" rev-parse --verify -q "refs/heads/$2"
git -C "$1" branch -d -- "$2"`;
// git drops a place, never a hash: the place is checked right before.
const DROP_SCRIPT = `[ "$(git -C "$1" rev-parse --verify -q "refs/stash@{$3}")" = "$2" ] || exit ${MOVED}
git -C "$1" stash drop "stash@{$3}"`;

const git = (root, ...args) => ({ cmd: "git", args: ["-C", root, ...args], timeout: TIMEOUT_MS });
const sh = (script, ...args) => ({ cmd: "sh", args: ["-c", script, "slate-herdr", ...args], timeout: TIMEOUT_MS });

// The steps of a confirmed card; `after: "ok"` runs only when the one before ended with 0. null: the stash is not in the fresh list.
// Without renames git writes only to the paths that were looked at; --no-index: a setting cannot make it write what was staged apart.
export function opSteps({ action, root, target }, input, fresh) {
  if (action === "branch-at") return [git(root, "branch", nameOf(input), target.hash)];
  if (action === "tag-at") return [git(root, "tag", "--no-sign", nameOf(input), target.hash)];
  if (action === "branch-delete") return [sh(DELETE_SCRIPT, root, target.name)];
  const stash = fresh.stashes.find((s) => s.hash === target.hash);
  if (!stash) return null;
  const apply = git(root, "-c", "merge.renames=false", "-c", "merge.directoryRenames=false", "stash", "apply", "--no-index", target.hash);
  const drop = sh(DROP_SCRIPT, root, target.hash, /\d+/.exec(stash.ref)[0]);
  return { "stash-apply": [apply], "stash-pop": [apply, { ...drop, after: "ok" }], "stash-drop": [drop] }[action];
}

export const storeCommand = (root, { hash, message }) => git(root, "stash", "store", "-m", message, hash);

// The hash that the delete script read, from its output; undefined when there is none.
export const wasOf = (stdout) => String(stdout ?? "").split("\n").slice(0, 1).find(isHash);

// The other stashes that the drop took. `before` and `after`: the lists. `result`: of the drop, undefined when it gave no answer.
// A full hash that git printed and that is not the one of the card was taken, also when someone else dropped that one in the same moment. Its
// message is null when it came after the first list. While the stash of the card is still there, what left the list was taken too.
export function takenOthers({ target }, before, after, result) {
  if (result?.code === MOVED) return [];
  const isListed = (hash) => Boolean(after) && hasHash(after, hash);
  const printed = (result?.stdout.match(/\b[0-9a-f]+\b/g) ?? []).filter((hash) => isHash(hash) && hash !== target.hash)
    .map((hash) => before.find((s) => s.hash === hash) ?? { hash, message: null });
  return [...new Set([...(isListed(target.hash) ? before : []), ...printed])].filter((s) => !isListed(s.hash));
}

// ---- the outcome ----

// An outcome of a card that ran nothing.
export const notRunOf = (card, lines, kind = "not-run") => ({ action: card.action, root: card.root, on: card.on, kind,
  title: `${labelOf(card.action)} did not run`, lines, full: "" });
export const opStale = (card) => notRunOf(card, staleOf(card).lines, "stale");

// "a, b, c and 2 more"
function namesOf(paths) {
  const more = paths.length - NAMED, names = clean(paths.slice(0, NAMED).join(", "));
  return more > 0 ? `${names} and ${more} more` : names;
}
export const inTheWay = (paths) => `${namesOf(paths)} ${paths.length === 1 ? "is" : "are"} in the way. Nothing was done.`;

// The way back, safe to paste in sh and zsh: single quotes only.
const quoted = (text) => `'${clean(text).replace(/'/g, "'\\''")}'`;
const stashBack = ({ hash, message }) => ({ hash, command: `git stash store -m ${quoted(message)} ${hash}` });
const branchBack = (name, hash) => ({ hash, command: `git branch ${quoted(name)} ${hash}` });

// Whether the branch or the stash of the card is not there any more; null when nobody knows.
function isGone({ action, target }, after) {
  if (action === "branch-delete") return after?.snap && !after.snap.error ? !after.snap.refs.some((r) => r.full === target.full) : null;
  return after?.stashes ? !hasHash(after.stashes, target.hash) : null;
}

const gitWords = ({ stdout, stderr }) => {
  const said = linesOf(stderr);
  return (said.length ? said : linesOf(stdout)).slice(0, 4);
};

/** @param {any} card @param {any} input @param {any[]} results */
function doneWords({ action, target }, input, [first]) {
  if (asksName(action)) return [`${nameOf(input)} is at ${shortHash(target.hash)}. You are where you were.`];
  if (action === "stash-apply") return ["The stash was applied. It is still in the list."];
  if (action === "stash-pop") return ["The stash was applied."];
  // git warns there when the branch is merged to its upstream only.
  return action === "branch-delete" ? linesOf(first.stderr).slice(0, 2) : [];
}

// Why a write that ran did not end well. isWhole: no stash left the list.
function failedWords(card, result, { taken, conflicts, isWhole }) {
  if (card.action === "branch-delete" && /not fully merged/.test(result.stderr)) return [NOT_MERGED];
  if (!card.dropping) return conflicts.length ? [`CONFLICT in ${namesOf(conflicts)}.`] : gitWords(result);
  if (result.code !== 0 && result.code !== MOVED && !taken.length) return gitWords(result);
  return [isWhole ? `${LIST_CHANGED} Nothing was dropped.` : LIST_CHANGED];
}

// What is said of a stash that is still there, or may be (isUnsure).
function keptWords({ action, target, dropping }, isUnsure) {
  if (isUnsure) return [`The stash you asked for is ${target.hash}.`];
  if (dropping) return action === "stash-pop" ? [KEPT] : [];
  return isApplyOp(action) ? [`${FILES_CHANGED} ${KEPT}`] : [];
}

// results: of the steps that ran. error: an exec that gave no answer. was: the hash of the branch right before its delete.
// after: what was read again, { snap } for a delete, { stashes, taken } for a drop or a pop (`taken`: takenOthers).
// conflicts: the paths with conflicts after an apply.
/** @param {any} card @param {any[]} results @param {{ error?: any, input?: any, after?: any, was?: string, conflicts?: string[] }} [run] */
export function opOutcome(card, results, { error, input, after, was, conflicts = [] } = {}) {
  const { action, root, on, target } = card, last = results[results.length - 1], hash = was ?? target.sha ?? target.hash;
  const gone = removes(action) ? isGone(card, after) : null;
  const taken = after?.taken ?? [], lost = taken.filter((s) => !hasHash(after.stashes ?? [], s.hash));
  const isDone = !error && results.every((r) => r.code === 0) && gone !== false && !taken.length;
  const isRemoved = removes(action) && (isDone || gone === true);
  // A pop has two steps: whether it came to the drop.
  const step = { ...card, dropping: action === "stash-drop" || (action === "stash-pop" && results[0]?.code === 0) };
  const isDelete = action === "branch-delete", isUnsure = step.dropping && (Boolean(error) || after?.stashes === null);
  const own = () => (isDelete ? branchBack(target.name, hash) : stashBack(target));
  const back = isRemoved ? own() : lost.length ? stashBack(lost[0]) : null;
  const lines = [];
  if (error) lines.push(noAnswerText(TIMEOUT_MS / 1000));
  if (isUnsure && !isDone) lines.push("Check the stash list.");
  if (!isDone && action === "stash-pop" && step.dropping) lines.push("The stash was applied.");
  if (isDone) lines.push(...doneWords(card, input, results));
  else if (!error) lines.push(...failedWords(step, last, { taken, conflicts, isWhole: !isRemoved && !isUnsure && !lost.length }));
  if (isRemoved && isDelete) lines.push(`The branch ${target.name} is gone. Its last commit was ${hash}.`, SETTINGS);
  else if (isRemoved) lines.push(...(step.dropping ? [] : [FILES_CHANGED]), `The stash left the list. Its commit is ${hash}.`);
  else if (!isDone) lines.push(...keptWords(step, isUnsure));
  for (const stash of taken) {
    const { hash: other, command } = stashBack(stash);
    if (!lost.includes(stash)) lines.push(`Git took another stash. It is in the list again: ${stash.message}`);
    // The card copies one command; a second one is a line of its own.
    else lines.push(`Another stash left the list. Its commit is ${other}.`, ...(back.hash === other ? [] : [command]));
  }
  if (back) lines.push(BACK_NOTE);
  return { action, root, on, kind: isDone ? "done" : error ? "no-answer" : "failed", title: `${labelOf(action)} ${isDone ? "done" : "failed"}`,
    lines: lines.map(clean), full: error ? String(error.message ?? error) : fullOf(last.stdout, last.stderr), ...(back ? { back } : {}) };
}
