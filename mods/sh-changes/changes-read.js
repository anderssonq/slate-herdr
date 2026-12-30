// The Changes reads: the status with its two number lists, and the patch of one file (also with all its context). Pure: `io` = { exec, readTextFile } is
// handed in, so Node tests run it on a real scratch repo. A read never writes the index: every `diff` carries
// `-c diff.autoRefreshIndex=false` and every command `--no-optional-locks` (AC-MOD-7), and a read never throws.
import { QUIET, UNTRACKED_LIMIT, statusArgs, parseNumstat, cappedBody, wholeFile, execFailed, firstLine, isBinaryPatch } from "./changes.js";
import { dirsArgs, parseDirs, OP_FILES, opOf } from "./git-log.js";
import { parseEntries, listsOf } from "./changes-model.js";
import { rowKey } from "./changes-viewed.js";
import { NO_REFRESH, exactBody, parseExact, patchArgsOf } from "./changes-hunk.js";
import { BIG_CONTEXT } from "./changes-context.js";
import { isPicture } from "./changes-image-model.js";

export { patchArgsOf };

export const stagedArgs = (root) => [...QUIET, ...NO_REFRESH, "-C", root, "diff", "--cached", "--numstat", "-z"];
export const unstagedArgs = (root) => [...QUIET, ...NO_REFRESH, "-C", root, "diff", "--numstat", "-z"];
const headArgs = (root) => [...QUIET, "-C", root, "rev-parse", "--verify", "-q", "HEAD"];

const git = (io, args, on) => io.exec("git", args, { on });

// The operation in progress ("merge", "rebase", ...) or null: a file in the git dir says so, no git command. A read that
// fails counts as no file.
async function operationOf(io, gitDir, on) {
  const present = await Promise.all(OP_FILES.map(([file]) =>
    Promise.resolve().then(() => io.readTextFile(`${gitDir}/${file}`, { on })).then((text) => (text === null ? null : file), () => null)));
  return opOf(present.filter(Boolean));
}

// Per io: the repos (machine and root) that were read with "normal" untracked files.
const foldedBy = new WeakMap();

// -> { state: "norepo" } | { state: "error", error } | { state: "ready", root, branch, head, op, entries, count, staged, notStaged }.
// `where` = { cwd, on }: the folder of the focused space and its machine.
export async function readChanges(io, where) {
  const on = where.on ?? null;
  try {
    const top = await git(io, dirsArgs(where.cwd), on);
    const dirs = top.code === 0 ? parseDirs(top.stdout) : null;
    if (!dirs) return { state: "norepo" };
    const { root, gitDir } = dirs;
    const key = `${on}|${root}`;
    if (!foldedBy.has(io)) foldedBy.set(io, new Set());
    const folded = foldedBy.get(io);
    const [first, staged, unstaged, head, op] = await Promise.all([
      git(io, statusArgs(root, folded.has(key) ? "normal" : "all"), on), git(io, stagedArgs(root), on), git(io, unstagedArgs(root), on),
      git(io, headArgs(root), on), operationOf(io, gitDir, on),
    ]);
    let status = first;
    let { branch, entries } = status.code === 0 ? parseEntries(status.stdout) : { branch: null, entries: [] };
    // Past UNTRACKED_LIMIT untracked files a new folder is one row ("normal"); the repo stays on it, so reads never flip.
    const untracked = entries.filter((e) => e.xy === "??");
    if (status.code === 0 && !folded.has(key) && untracked.length > UNTRACKED_LIMIT) {
      folded.add(key);
      status = await git(io, statusArgs(root, "normal"), on);
      if (status.code === 0) ({ branch, entries } = parseEntries(status.stdout));
    }
    const failed = [status, staged, unstaged].find((r) => r.code !== 0);
    if (failed) return { state: "error", error: firstLine(failed.stderr) || `git exited with ${failed.code}` };
    const lists = listsOf(entries, { staged: parseNumstat(staged.stdout), notStaged: parseNumstat(unstaged.stdout) });
    return { state: "ready", root, branch, head: head.code === 0 ? head.stdout.trim() : null, op, entries, count: entries.length, ...lists };
  } catch (error) {
    return { state: "error", error: String(error?.message ?? error) };
  }
}

// The body of one file's diff: { hunks, more, lossy? } (exactBody) or { notice }. `ctx` = { root, on }; `section` = "staged" | "not-staged".
// An untracked file has no git diff: it is read whole as one hunk of added lines. A picture's patch says "Binary files ... differ"
// whatever its bytes, so its `stamp` is the index line: new blob ids are a new picture (AC-D2-IMG-4).
export async function readPatch(io, ctx, row, section) {
  const on = ctx.on ?? null;
  if (section !== "staged" && row.xy === "??") {
    const read = await io.readTextFile(`${ctx.root}/${row.path}`, { on }).then((text) => ({ text }), (error) => ({ error }));
    return cappedBody(wholeFile(read));
  }
  const read = await git(io, patchArgsOf(ctx.root, row, section), on).catch(execFailed);
  const body = exactBody(read);
  return isPicture(row.path) ? { ...body, stamp: /^index .*$/m.exec(read.stdout)?.[0] ?? null } : body;
}

// Two reads of the repo that say the same: a read is plain data, in the order git gave it.
export const sameRead = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Two reads of one file's diff that say the same.
export const sameBody = (a, b) => JSON.stringify([a.hunks, a.more, a.notice, a.lossy, a.stamp]) === JSON.stringify([b.hunks, b.more, b.notice, b.lossy, b.stamp]);

// The one big read of R157: the same patch with every unchanged line around it (BIG_CONTEXT), as exact hunks; null when it fails.
export async function readFull(io, ctx, row, section) {
  const read = await git(io, patchArgsOf(ctx.root, row, section, [`-U${BIG_CONTEXT}`]), ctx.on ?? null).catch(execFailed);
  return read.code === 0 && !isBinaryPatch(read.stdout) ? parseExact(read.stdout) : null;
}

// ---- Viewed signatures (AC-D2-VIEW-2) ----

const sigArgs = (root, rest) => [...QUIET, "--literal-pathspecs", "-C", root, ...rest];
// Run one read; a nonzero exit or a thrown error is a failure (null). `stdout` otherwise.
const attempt = async (io, args, on) => {
  const out = await git(io, args, on).catch(() => null);
  return out && out.code === 0 ? out.stdout : null;
};
// "<mode> <sha> <stage>\t<path>" (ls-files -s) or "<mode> <type> <sha>\t<path>" (ls-tree) records, split by NUL: path -> [sha, ...].
function shaByPath(stdout, shaAt) {
  const map = new Map();
  for (const record of String(stdout).split("\0")) {
    const tab = record.indexOf("\t");
    if (tab < 0) continue;
    const path = record.slice(tab + 1);
    map.set(path, [...(map.get(path) ?? []), record.slice(0, tab).split(" ")[shaAt]]);
  }
  return map;
}

// The work tree side of a signature, in ONE sh call (R119.3): the script goes to the root, then prints one NUL-ended class for each
// path: `l<target text>` for a link, `f` for a regular file that can be read, `n` for anything else (a folder, a submodule, a missing path). The
// regular files become the positional parameters left and one quiet `git hash-object` (no -w) reads them all. A path is an argument,
// never a part of the script text, so no name can be read as shell. The classes come first, then one blob id for each `f`.
const WORK_SCRIPT = [
  'cd -- "$1" || exit 1',
  "shift",
  'n=$#',
  'while [ "$n" -gt 0 ]; do',
  '  p=$1; shift; n=$((n - 1))',
  `  if [ -L "$p" ]; then printf 'l%s\\0' "$(readlink -- "$p")"`,
  `  elif [ -f "$p" ] && [ -r "$p" ]; then printf 'f\\0'; set -- "$@" "$p"`,
  `  else printf 'n\\0'; fi`,
  "done",
  `if [ "$#" -gt 0 ]; then git ${QUIET.join(" ")} hash-object --no-filters -- "$@"; fi`,
].join("\n");

// -> Map<path, "l:<target>" | "<blob id>" | ""> for the paths read, or null when the call failed. "" is a path that is not there.
async function workOf(io, root, rows, on) {
  const out = await io.exec("sh", ["-c", WORK_SCRIPT, "changes-sign", root, ...rows.map((r) => r.path)], { on }).catch(() => null);
  if (!out || out.code !== 0) return null;
  const parts = String(out.stdout).split("\0");
  const classes = parts.slice(0, rows.length), blobs = parts.slice(rows.length).join("\0").split("\n").filter(Boolean);
  if (classes.length < rows.length || blobs.length !== classes.filter((c) => c === "f").length) return null;
  let next = 0;
  return new Map(rows.map((row, i) => {
    const kind = classes[i];
    // Not there: a removed file (or a removed conflict file) is read as empty; a folder or a submodule has nothing to read.
    if (kind === "n") return [row, row.xy?.[1] === "D" || row.conflict ? "" : null];
    return [row, kind === "f" ? blobs[next++] : `l:${kind.slice(1)}`];
  }));
}

// The signature of each row: the blob ids of its two sides (index and work tree for a not staged row, HEAD and index for a staged
// one; a link is its target text). -> Map<"<section>:<path>", string>. At most 3 host calls however many rows, none with no rows.
// Nothing is written (hash-object without -w). A row whose read failed, a folder and a submodule are left out; this never throws.
export async function readSignatures(io, ctx, rows) {
  const out = new Map();
  if (!Array.isArray(rows) || rows.length === 0) return out;
  const on = ctx.on ?? null, root = ctx.root;
  const staged = rows.filter((r) => r.section === "staged");
  const hashed = rows.filter((r) => r.section !== "staged" && !r.path.endsWith("/"));
  // What each row needs from the index and from HEAD.
  const needIndex = rows.filter((r) => (r.section === "staged" ? r.xy?.[0] !== "D" : r.xy !== "??"));
  const needHead = staged.filter((r) => r.xy?.[0] !== "A");
  const [indexText, headText, work] = await Promise.all([
    needIndex.length ? attempt(io, sigArgs(root, ["ls-files", "-s", "-z", "--", ...needIndex.map((r) => r.path)]), on) : "",
    needHead.length ? attempt(io, sigArgs(root, ["ls-tree", "-z", "HEAD", "--", ...needHead.map((r) => r.from ?? r.path)]), on) : "",
    hashed.length ? workOf(io, root, hashed, on) : new Map(),
  ]);
  const index = indexText === null ? null : shaByPath(indexText, 1);
  const head = headText === null ? null : shaByPath(headText, 2);
  for (const row of rows) {
    // A folder row (an untracked folder git shows as one) has no blob to read.
    if (row.path.endsWith("/")) continue;
    const inIndex = needIndex.includes(row), inHead = needHead.includes(row), inWork = hashed.includes(row);
    if ((inIndex && !index) || (inHead && !head) || (inWork && (!work || work.get(row) === null))) continue;
    const blobs = (map, path) => (map?.get(path) ?? []).join(",");
    out.set(rowKey(row), row.section === "staged"
      ? `h:${inHead ? blobs(head, row.from ?? row.path) : ""}|i:${inIndex ? blobs(index, row.path) : ""}`
      : `i:${inIndex ? blobs(index, row.path) : ""}|w:${inWork ? work.get(row) : ""}`);
  }
  return out;
}
