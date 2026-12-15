// The history of one file, through its renames. Canonical copy: lib/git-file-log.js; mods/sh-git carries a byte copy.
// Pure: no herdr, gpui-kit or gpui-base import, so Node tests import it.
import { QUIET } from "./changes.js";
import { LOG_FORMAT, parseLog } from "./git-log.js";
import { isHash } from "./git-refs.js";

const isBelow = (path) => typeof path === "string" && !path.includes("\0") && !path.split("/").some((part) => ["", ".", ".."].includes(part));

// `path` is relative to the root and taken literally; null for what cannot be a file below it, and for a count or a skip that is no count.
// git's --skip loses a rename in the part it skips, so the first skip + count records are read: the caller drops the first `skip`.
// `start`: the commit the log starts at (a full hash); null is HEAD. Never two of them: --follow knows one name of the file only (R143).
export function fileLogArgs(root, path, count, skip = 0, start = null) {
  if (!isBelow(path) || !Number.isInteger(count) || count < 1 || !Number.isInteger(skip) || skip < 0 || (start !== null && !isHash(start))) return null;
  return [...QUIET, "--literal-pathspecs", "-C", root, "log", "--follow", "--no-color", "-z", "--name-status", "-n", String(skip + count), `--format=${LOG_FORMAT}`,
    ...(start === null ? [] : [start]), "--", path];
}

// The commits as parseLog gives them, each with `path`, the name of the file in that commit, and `from`, the name it had before when
// that commit renamed it, else null. A record: the six fields, then "\n<status>" and the path (a rename: the old one, then the new one).
export function parseFileLog(out) {
  const parts = typeof out === "string" ? out.split("\0") : [], list = [];
  for (let i = 0; i + 7 < parts.length;) {
    const [commit] = parseLog(parts.slice(i, i + 6).join("\0")), renamed = /^\n[RC]/.test(parts[i + 6]);
    const path = parts[i + (renamed ? 8 : 7)];
    if (!isHash(commit?.hash) || !path) break;
    list.push({ ...commit, path, from: renamed ? parts[i + 7] : null });
    i += renamed ? 9 : 8;
  }
  return list;
}
