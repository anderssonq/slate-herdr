// What Git compares: the order of two commits, the base of a branch, and the reads both need (R136).
// Canonical copy: lib/git-compare.js; mods/sh-git carries a byte copy.
// Pure: no herdr, gpui-kit or gpui-base import, so Node tests import it. Every read carries QUIET and takes full hashes only: a builder
// gives null for anything else, so nothing that looks like a flag or a path reaches git. A parser gives null for what it does not know.
import { QUIET } from "./changes.js";
import { isHash } from "./git-hash.js";

const onHashes = (root, hashes, ...args) => (hashes.every(isHash) ? [...QUIET, "-C", root, ...args] : null);

// "Is a an ancestor of b": the answer is the exit code. null: git does not know one of them.
export const ancestorArgs = (root, a, b) => onHashes(root, [a, b], "merge-base", "--is-ancestor", a, b);
export function parseAncestor(r) {
  if (r?.code === 0) return true;
  return r?.code === 1 ? false : null;
}

// The last common commit; null when there is none.
export const mergeBaseArgs = (root, a, b) => onHashes(root, [a, b], "merge-base", a, b);
export function parseMergeBase(out) {
  const hash = typeof out === "string" ? out.replace(/\n$/, "") : null;
  return isHash(hash) ? hash : null;
}

// How many commits `to` has that `from` has not.
export const countArgs = (root, from, to) => onHashes(root, [from, to], "rev-list", "--count", `${from}..${to}`);
export const parseCount = (out) => (typeof out === "string" && /^\d+\n?$/.test(out) ? Number(out) : null);

// Prints one commit when `a` or `b` is in no branch, tag or HEAD any more (a stash does not count, as in the history); else nothing.
export const lostArgs = (root, a, b) => onHashes(root, [a, b], "rev-list", "-n", "1", a, b, "--not", "--exclude=refs/stash", "--all");

// The full name of the branch origin/HEAD points to.
export const defaultBranchArgs = (root) => [...QUIET, "-C", root, "symbolic-ref", "refs/remotes/origin/HEAD"];
export const parseDefaultBranch = (out) => (typeof out === "string" ? /^(refs\/remotes\/origin\/[^\n]+)\n?$/.exec(out)?.[1] ?? null : null);

// The pair of two commits { hash, at }: the ancestor is `from`; with neither, the older one, on a `separate` line of history.
// aInB = a is an ancestor of b; bInA the other way; null (not known) counts as no.
export function orderPair(a, b, { aInB, bInA }) {
  if (a.hash === b.hash) return null;
  const separate = !aInB && !bInA, swap = separate ? b.at !== null && a.at > b.at : !aInB;
  return swap ? { from: b.hash, to: a.hash, separate } : { from: a.hash, to: b.hash, separate };
}

export const BASES = ["refs/heads/main", "refs/remotes/origin/main", "refs/heads/master", "refs/remotes/origin/master"];

// What a branch is compared with: the branch origin/HEAD points to (`head`), else main, else master. -> { name, full, sha } | null
/** @param {{ refs?: any[], head?: string }} [repo] */
export function baseOf({ refs, head } = {}) {
  const found = [head, ...BASES].map((full) => (refs ?? []).find((r) => r.full === full)).find(Boolean);
  return found ? { name: found.name, full: found.full, sha: found.sha } : null;
}
