// The Git reads: the repo state with one page of history, more history, the history of one file, the files, the patch and the message
// of one commit, the stashes with their files, and what a comparison asks (git-compare.js).
// Pure: io = { exec, readTextFile } is handed in, so Node tests run it on a real scratch repo. A read never writes the index:
// every command carries --no-optional-locks (lib QUIET) and a read never throws (AC-MOD-7).
import { readSnapshot } from "./git-run.js";
import { LOG_PAGE, logArgs, parseLog, commitFilesArgs, parseCommitFiles, commitPatchArgs } from "./git-log.js";
import { QUIET, topArgs, patchBody, firstLine, execFailed } from "./changes.js";
import { stashListArgs, parseStashList, messageArgs, parseMessage } from "./git-refs.js";
import { fileLogArgs, parseFileLog } from "./git-file-log.js";
import {
  ancestorArgs, parseAncestor, orderPair, mergeBaseArgs, parseMergeBase, countArgs, parseCount, defaultBranchArgs, parseDefaultBranch, lostArgs,
} from "./git-compare.js";

// A repo with no commit has no history to read: git says so on stderr.
const NO_HISTORY = /does not have any commits yet|unknown revision|bad default revision/;

// One page of history, read as count + 1 so `hasMore` is true only when a commit exists after the page.
// -> { commits, hasMore } | { error }
async function readPage(io, args, on, parse, count) {
  try {
    const r = await io.exec("git", args, { on });
    if (r.code !== 0) return NO_HISTORY.test(r.stderr) ? { commits: [], hasMore: false } : { error: firstLine(r.stderr) || `git exited with ${r.code}` };
    const all = parse(r.stdout);
    return { commits: all.slice(0, count), hasMore: all.length > count };
  } catch (error) {
    return { error: String(error?.message ?? error) };
  }
}

export const readHistory = (io, { root, on }, { skip = 0, count = LOG_PAGE } = {}) => readPage(io, logArgs(root, count + 1, skip), on, parseLog, count);

// A page of the commits that touched `path` (relative to the root), newest first, through renames, from HEAD or from `start`.
export const readFileHistory = (io, { root, on }, path, { skip = 0, count = LOG_PAGE, start = null } = {}) =>
  readPage(io, fileLogArgs(root, path, count + 1, skip, start), on, (out) => parseFileLog(out).slice(skip), count);

// Where the history of a file of the commit `shown` starts (R143): null (HEAD) when `head` reaches it, else that commit.
export const readStart = async (io, where, head, shown) => (head && await isAncestor(io, where, shown, head) ? null : shown);

// An io that also gives `seen` the text of each status read that answers: readSnapshot keeps only counts, and the re-check of a
// Switch compares the whole text (R133). No call of its own.
export const withStatusText = (io, seen) => ({
  ...io,
  exec: async (cmd, args, opts) => {
    const r = await io.exec(cmd, args, opts);
    if (r.code === 0 && args?.includes("--porcelain=v2")) seen(r.stdout);
    return r;
  },
});

// Where `git log --all` starts: every ref but the stash and the notes, HEAD, and the HEAD of each linked worktree, as sorted
// hashes. null in a shallow repo (its history can grow while no tip moves) and when git does not answer: the history is read then.
// Not seen: a `git replace` onto a commit that is a tip already and an edit of info/grafts, which change parents and move no tip.
const tipsArgs = (root) => [...QUIET, "-C", root, "rev-list", "--no-walk", "--exclude=refs/stash", "--exclude=refs/notes/*", "--all"];
async function readTips(io, root, on) {
  const [tips, shallow] = await Promise.all([
    io.exec("git", tipsArgs(root), { on }).catch(execFailed), io.exec("git", [...QUIET, "-C", root, "rev-parse", "--is-shallow-repository"], { on }).catch(execFailed),
  ]);
  return tips.code === 0 && shallow.code === 0 && shallow.stdout.trim() === "false" ? tips.stdout.split("\n").filter(Boolean).sort().join("\n") : null;
}

// `where` = { cwd, on }: the folder of the focused space and its machine.
// -> { state: "nofolder" } | { state: "norepo" } | { state: "error", error } | { state: "ready", root, snap, commits, hasMore }
// `snap` is lib's snapshot plus `statusText`, the text its counts come from.
// `last`: the ready read on screen. While no tip moved since then (`tips`) its history is still the history, so git log does not run.
export async function readGit(io, where, { count = LOG_PAGE, last = null } = {}) {
  if (!where?.cwd) return { state: "nofolder" };
  let statusText = null;
  const snap = await readSnapshot(withStatusText(io, (text) => { statusText = text; }), where);
  if (snap.error) return /not a git repository/i.test(snap.error) ? { state: "norepo" } : { state: "error", error: snap.error };
  const tips = await readTips(io, snap.root, where.on ?? null);
  const still = last?.state === "ready" && last.root === snap.root && tips !== null && last.tips === tips;
  const history = still ? { commits: last.commits, hasMore: last.hasMore } : await readHistory(io, { root: snap.root, on: where.on ?? null }, { count });
  if (history.error) return { state: "error", error: history.error };
  return { state: "ready", root: snap.root, snap: { ...snap, statusText }, tips, ...history };
}

// The files of a commit: { files, count, total } or { notice } (git's first line).
export async function readCommitFiles(io, { root, on }, commit) {
  const r = await io.exec("git", commitFilesArgs(root, commit), { on }).catch(execFailed);
  if (r.code !== 0) return { notice: firstLine(r.stderr) || "Cannot read the commit" };
  return parseCommitFiles(r.stdout);
}

// One file { path, from } of a commit as readCommitFiles gives it, also past the first MAX_FILES; null when the commit has no change in it.
export async function readCommitFile(io, { root, on }, commit, { path, from }) {
  const all = commitFilesArgs(root, commit), args = [...QUIET, "--literal-pathspecs", ...all.slice(QUIET.length), "--", ...(from ? [from, path] : [path])];
  return parseCommitFiles((await ask(io, args, on)).stdout).files.find((f) => f.path === path) ?? null;
}

// The unified diff of one file of a commit or of a stash: { hunks, more? } or { notice }.
export async function readCommitPatch(io, { root, on }, commit, file) {
  const from = file.untracked ? untrackedOf(commit) : commit;
  return patchBody(await io.exec("git", commitPatchArgs(root, from, file), { on }).catch(execFailed));
}

// The text after the subject of a commit's message; "" when git does not give it.
export async function readBody(io, { root, on }, hash) {
  const r = await io.exec("git", messageArgs(root, hash), { on }).catch(execFailed);
  return r.code === 0 ? parseMessage(r.stdout).body : "";
}

// The stashes, newest first, or null when git does not answer.
export async function readStashes(io, { root, on }) {
  const r = await io.exec("git", stashListArgs(root), { on }).catch(execFailed);
  return r.code === 0 ? parseStashList(r.stdout) : null;
}

// A stash keeps its untracked files in a third parent, a commit with no parent of its own.
const untrackedOf = (stash) => ({ hash: `${stash.hash}^3`, parents: [] });

// The files of a stash, as readCommitFiles gives them, and its untracked ones (`untracked: true`). Git fails on the third parent
// when the stash has none. A path in both (taken out of the index, then stashed as untracked) is drawn once, as untracked.
export async function readStashFiles(io, where, stash) {
  const [kept, extra] = await Promise.all([readCommitFiles(io, where, stash), readCommitFiles(io, where, untrackedOf(stash))]);
  if (kept.notice || extra.notice) return kept;
  const paths = new Set(extra.files.map((f) => f.path)), files = kept.files.filter((f) => !paths.has(f.path));
  return { files: [...files, ...extra.files.map((f) => ({ ...f, untracked: true }))], count: kept.count - (kept.files.length - files.length) + extra.count };
}

// ---- comparisons, and the repo a file is in ----

const ask = (io, args, on) => io.exec("git", args, { on }).catch(execFailed);

// Whether `path` is in a repo inside this one. A folder that is gone gives no.
export async function isInOtherRepo(io, { root, on }, path) {
  const r = await ask(io, [...QUIET, ...topArgs(`${root}/${path}`.replace(/\/[^/]*$/, ""))], on);
  return r.code === 0 && r.stdout.trim() !== root;
}

// true, false, or null when git does not know one of the two.
const isAncestor = async (io, { root, on }, a, b) => parseAncestor(await ask(io, ancestorArgs(root, a, b), on));

// Two commits in the order they are compared (lib orderPair).
export async function readPair(io, where, a, b) {
  const [aInB, bInA] = await Promise.all([isAncestor(io, where, a.hash, b.hash), isAncestor(io, where, b.hash, a.hash)]);
  return orderPair(a, b, { aInB, bInA });
}

// { hash: the last common commit | null } | { error }. Git ends with 1 when there is none.
export async function readMergeBase(io, { root, on }, a, b) {
  const r = await ask(io, mergeBaseArgs(root, a, b), on);
  return r.code === 0 || r.code === 1 ? { hash: parseMergeBase(r.stdout) } : { error: firstLine(r.stderr) || "Cannot compare the branch" };
}

export const readCount = async (io, { root, on }, from, to) => parseCount((await ask(io, countArgs(root, from, to), on)).stdout);

// Whether one of two commits has left the history.
export async function isLost(io, { root, on }, a, b) {
  const r = await ask(io, lostArgs(root, a, b), on);
  return r.code !== 0 || r.stdout !== "";
}

// The full ref origin/HEAD points to, or null.
export const readDefaultBranch = async (io, { root, on }) => parseDefaultBranch((await ask(io, defaultBranchArgs(root), on)).stdout);
