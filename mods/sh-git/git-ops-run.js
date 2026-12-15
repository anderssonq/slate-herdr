// Runs one confirmed write of lib git-ops.js and reads what it left (R144 to R149). GitGate calls it with the lock held and the root checked.
// Pure: io = { exec, readTextFile } is handed in, so Node tests run it on a real scratch repo.
import { GONE, inTheWay, isApplyOp, notRunOf, opOutcome, opSteps, storeCommand, takenOthers, wasOf } from "./git-ops.js";
import { QUIET } from "./changes.js";
import { messageArgs, parseMessage } from "./git-refs.js";
import { readSnapshot } from "./git-run.js";
import { readStashes } from "./git-read.js";
import { pathsInTheWay } from "./git-ops-look.js";

const UNKNOWN = "Cannot check the files of this stash: use a terminal. Nothing was done.";

// Why Apply or Pop must not start, in words, or null.
async function lookFirst(io, card) {
  try {
    const paths = await pathsInTheWay(io, card);
    return paths.length ? inTheWay(paths) : null;
  } catch {
    return UNKNOWN;
  }
}

// Puts a stash that the drop took by mistake in the list again, with its message. One that fails is seen in the next read of the list.
async function storeAgain(io, card, stash) {
  const { cmd, args, timeout } = storeCommand(card.root, stash);
  await io.exec(cmd, args, { on: card.on, timeout }).catch(() => null);
}

async function withMessage(io, card, stash) {
  if (stash.message !== null) return stash;
  const r = await io.exec("git", messageArgs(card.root, stash.hash), { on: card.on }).catch(() => null);
  return { ...stash, message: parseMessage(r?.stdout).subject };
}

// The paths with conflicts, from the index: git's words change with the language. None when git does not say.
async function readConflicts(io, { root, on }) {
  const r = await io.exec("git", [...QUIET, "-C", root, "ls-files", "-u", "-z"], { on }).catch(() => null);
  // "mode hash stage<tab>path", one record for each side.
  return [...new Set((r?.stdout ?? "").split("\0").filter(Boolean).map((record) => record.slice(record.indexOf("\t") + 1)))];
}

// The list after a drop. Another stash that went in its place is stored again; not after a drop that gave no answer: it can still be running.
async function afterDrop(io, card, before, { result, error }) {
  const stashes = await readStashes(io, card);
  const taken = [];
  for (const stash of takenOthers(card, before, stashes, result)) taken.push(await withMessage(io, card, stash));
  if (!taken.length || error) return { stashes, taken };
  for (const stash of taken) await storeAgain(io, card, stash);
  return { stashes: await readStashes(io, card), taken };
}

// fresh = { snap, stashes } of the re-check. -> the outcome; it never throws.
export async function runOp(io, card, input, fresh) {
  const steps = opSteps(card, input, fresh), results = [];
  if (!steps) return notRunOf(card, [GONE]);
  const refused = isApplyOp(card.action) ? await lookFirst(io, card) : null;
  if (refused) return notRunOf(card, [refused]);
  let error;
  try {
    for (const { cmd, args, timeout, after } of steps) {
      if (after === "ok" && results[results.length - 1].code !== 0) break;
      results.push(await io.exec(cmd, args, { on: card.on, timeout }));
    }
  } catch (e) {
    error = e ?? new Error("No answer");
  }
  const left = { error, input };
  if (isApplyOp(card.action) && !error && results[0].code !== 0) left.conflicts = await readConflicts(io, card);
  if (card.action === "branch-delete") {
    left.was = wasOf(results[0]?.stdout);
    if (results[0]?.code !== 0) left.after = { snap: await readSnapshot(io, { cwd: card.root, on: card.on }) };
  }
  // The last step of Drop and Pop is the drop.
  if (card.action === "stash-drop" || card.action === "stash-pop") {
    const isDropRun = results.length === steps.length || (error && results.length === steps.length - 1);
    left.after = isDropRun ? await afterDrop(io, card, fresh.stashes, { result: results[steps.length - 1], error })
      : { stashes: await readStashes(io, card) };
  }
  return opOutcome(card, results, left);
}
