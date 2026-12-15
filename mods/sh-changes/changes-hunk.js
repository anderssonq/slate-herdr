// One hunk of a file's diff: how the patch is read (for the screen and for a write), its hunks with nothing lost, why a hunk cannot
// be staged alone, and the lone patch with the `sh` arguments that put it in the index or take it out (AC-D2-HUNK-2..6, R125, R126).
// Pure: no git runs here; commit-gate.js runs the write.
import { QUIET, cappedBody, isBinaryPatch, parseHunks, patchBody } from "./changes.js";
import { classOf } from "./changes-actions.js";
import { runningText } from "./commit.js";

// The words of a write that found another file than the one on screen (AC-D2-HUNK-3).
export const HUNK_STALE = "The file changed. Check the new diff and try again.";
// APPLY_SCRIPT ends with this code when the index moved: git apply itself ends with 0, 1 or 128.
export const MOVED_CODE = 3;

const MAX_PATCH = 262144; // UTF-8 bytes of the patch that is applied
const TOO_BIG = "The hunk is over 256 KB: take the whole file";
const LOSSY = "The file has bytes that text cannot carry: take the whole file";

// ---- the read ----

// `git diff` would refresh the index and write it when a file's stat is stale; this keeps every read a read.
export const NO_REFRESH = ["-c", "diff.autoRefreshIndex=false"];
// The person's git config never changes a patch: the same prefixes, context and blank lines for everybody.
const PLAIN = ["-U3", "--inter-hunk-context=0", "--src-prefix=a/", "--dst-prefix=b/", "--submodule=short", "--no-color", "--no-ext-diff", "--no-textconv"];

// The patch of one row. Staged: index against HEAD (`--cached`), a rename names its old and new path so git pairs them.
// Not staged: work tree against index. Each path is one argument after "--", read literally.
export function patchArgsOf(root, row, section, flags = []) {
  const staged = section === "staged";
  const paired = staged && Boolean(row.from);
  return [...QUIET, ...NO_REFRESH, "-c", "diff.suppressBlankEmpty=false", "--literal-pathspecs", "-C", root,
    "diff", ...(staged ? ["--cached"] : []), ...PLAIN, ...flags, ...(paired ? ["-M"] : []), "--", ...(paired ? [row.from, row.path] : [row.path])];
}

// The read of a write: the patch of the screen, with whole blob ids.
export const hunkPatchArgs = (root, row) => patchArgsOf(root, row, row.section, ["--full-index"]);

// ---- the hunks ----

const HEAD_LINE = /^@@ -(\d+)(,\d+)? \+(\d+)(,\d+)? @@/;

// parseHunks with the raw lines it read: [{ hunk, head, raw, ended }]. It reads a hunk by its counts and gives one line for each raw
// line, so the raw lines of a hunk are the ones right after its "@@" line. `ended`: the last of them has its line ending.
function rawHunks(patch) {
  const lines = patch.split("\n");
  let at = 0;
  return parseHunks(patch).map((hunk) => {
    while (at < lines.length && !HEAD_LINE.test(lines[at])) at += 1;
    const from = at + 1;
    at = from + hunk.lines.length;
    return { hunk, head: lines[from - 1], raw: lines.slice(from, at), ended: at < lines.length };
  });
}

// The hunks of a patch, with `cr: true` on a line that ended in CR (parseHunks drops it).
export const parseExact = (patch) => rawHunks(patch).map(({ hunk, raw }) => ({
  ...hunk, lines: hunk.lines.map((line, i) => (line.kind !== "note" && raw[i].endsWith("\r") ? { ...line, cr: true } : line)),
}));

// U+FFFD, what the host gives for bytes that are not UTF-8; a NUL cannot be an argument.
const REPLACED = String.fromCharCode(0xfffd);
const isLossy = (text) => text.includes(REPLACED) || text.includes("\0");

// One patch read ({ code, stdout, stderr }) as the body on screen: patchBody with exact hunks. `lossy`: the whole read, also the part
// past MAX_LINES, holds a character that stands for bytes lost on the way.
export function exactBody(result) {
  if (result.code !== 0 || isBinaryPatch(result.stdout)) return patchBody(result);
  return { ...cappedBody({ hunks: parseExact(result.stdout) }), ...(isLossy(result.stdout) ? { lossy: true } : {}) };
}

const HUNK_FIELDS = ["oldStart", "oldCount", "newStart", "newCount", "section"];
const LINE_FIELDS = ["kind", "old", "new", "text", "cr"];
const sameFields = (a, b, fields) => fields.every((f) => a[f] === b[f]);

// Whether two lists of hunks say the same, to the last character and number.
export function sameHunks(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((hunk, i) => sameFields(hunk, b[i], HUNK_FIELDS) && hunk.lines.length === b[i].lines.length
    && hunk.lines.every((line, j) => sameFields(line, b[i].lines[j], LINE_FIELDS)));
}

// A hunk has the lines its "@@" line counts; one cut at MAX_LINES, or by a read that stopped, has less.
export function isWhole(hunk) {
  const count = (kind) => hunk.lines.filter((l) => l.kind === "context" || l.kind === kind).length;
  return count("del") === hunk.oldCount && count("add") === hunk.newCount;
}

// ---- why not ----

// null when the patch that is applied is small enough in UTF-8; else the reason in words. A pair of surrogates is one character of 4 bytes.
export function sizeReason(patch) {
  // No unit takes more than 3 bytes, so a short text is not counted (this runs in render).
  if (patch.length * 3 <= MAX_PATCH) return null;
  let bytes = 0;
  for (let i = 0; i < patch.length && bytes <= MAX_PATCH; i += 1) {
    const unit = patch.charCodeAt(i);
    bytes += unit < 0x80 ? 1 : unit < 0x800 || (unit >= 0xd800 && unit <= 0xdfff) ? 2 : 3;
  }
  return bytes > MAX_PATCH ? TOO_BIG : null;
}

const SUBMODULE = /^Subproject commit [0-9a-f]{40,64}(?:-dirty)?$/;

// null when hunk `at` of the body on screen can be staged (a staged row: unstaged) alone; else the reason in words.
export function hunkReason(row, body, at) {
  const cls = classOf(row.xy, row.path);
  if (cls === "conflict") return "Resolve the conflict first";
  if (cls !== "modified" || row.xy[row.section === "staged" ? 0 : 1] !== "M") return "Only a modified file has hunks to take alone";
  const hunks = body?.hunks;
  if (!Array.isArray(hunks) || hunks.length === 0) return "This diff has no hunk of text";
  const hunk = hunks[at];
  if (!hunk) return "This hunk is not in the diff";
  if (!isWhole(hunk)) return "The hunk is too long to show whole: take the whole file";
  if (hunk.lines.every((l) => SUBMODULE.test(l.text))) return "Submodule: use a terminal";
  if (body.lossy || hunks.some((h) => isLossy(h.section) || h.lines.some((l) => isLossy(l.text)))) return LOSSY;
  // The sign and the line ending of each line; the header of the patch is added when it is read again (sizeReason in the gate).
  return sizeReason(hunk.lines.map((l) => `${l.kind === "note" ? "" : " "}${l.text}${l.cr ? "\r" : ""}\n`).join(""));
}

// The Button of the picked hunk: { label, reason }. `busy` is the write that holds the lock, or null.
export const hunkPill = (row, body, at, busy) => ({
  label: row.section === "staged" ? "Unstage hunk" : "Stage hunk", reason: busy ? runningText(busy) : hunkReason(row, body, at),
});

// ---- the lone patch ----

// `git apply` looks for a hunk from its new line number (from the old one with -R). Alone in its patch the hunk has no other hunk before
// it, so both sides start at the line it has in the index: else repeated code could take it in another block (R125.1). The start
// of a side with no lines is the line before it.
function renumber(head, reverse) {
  return head.replace(HEAD_LINE, (_m, old, oldCount = "", now, newCount = "") => {
    const [from, fromCount, toCount] = reverse ? [Number(now), newCount, oldCount] : [Number(old), oldCount, newCount];
    const to = toCount === ",0" ? from - 1 : fromCount === ",0" ? from + 1 : from;
    return `@@ -${reverse ? to : from}${oldCount} +${reverse ? from : to}${newCount} @@`;
  });
}

// The lines before the first hunk, or null when the patch is not the one of a plain modification of one file: a file that is new, gone or
// of another type has the same hunks as an edit that empties or fills it.
const NOT_PLAIN = /^(?:new file|deleted file|similarity|rename|copy) |^index .* 160000$/;
function headerOf(patch) {
  const lines = patch.split("\n"), end = lines.findIndex((l) => HEAD_LINE.test(l));
  const header = lines.slice(0, Math.max(0, end));
  return header[0]?.startsWith("diff --git ") && !header.some((l) => NOT_PLAIN.test(l)) ? header : null;
}

// The patch of hunk `at` alone: git's names, the renumbered "@@" line and git's own bytes. The mode and index lines stay out, so a mode
// never moves with a hunk. `reverse`: the patch is for an Unstage. null when the hunk is not there or not whole.
export function hunkPatch(raw, at, reverse = false) {
  const header = headerOf(raw), found = rawHunks(raw)[at];
  if (!header || !found?.ended || !isWhole(found.hunk)) return null;
  const names = header.filter((l) => /^(?:diff --git|---|\+\+\+) /.test(l));
  return `${[...names, renumber(found.head, reverse), ...found.raw].join("\n")}\n`;
}

// The blob id of the index side of a --full-index patch: the old one of a not staged row, the new one of a staged row. null without one.
export function indexOid(raw, reverse) {
  const line = headerOf(raw)?.find((l) => l.startsWith("index "));
  return /^index ([0-9a-f]{40,64})\.\.([0-9a-f]{40,64})(?: \d+)?$/.exec(line ?? "")?.[reverse ? 2 : 1] ?? null;
}

// The one write: the root, the patch, the path, the blob id and the direction are arguments, never a part of the script text. The index
// must still hold that blob for the path, else nothing is applied (MOVED_CODE). The patch goes in by a pipe, so there is no temp file, and
// the person's apply config never changes a byte or loosens the match.
const APPLY_SCRIPT = [
  `at=$(git ${QUIET.join(" ")} --literal-pathspecs -C "$1" ls-files -s -- "$3") || exit`,
  `case "\${at#* }" in "$4 0"*) ;; *) exit ${MOVED_CODE} ;; esac`,
  "back=",
  'if [ "$5" = unstage ]; then back=-R; fi',
  `printf '%s' "$2" | git ${QUIET.join(" ")} -C "$1" -c apply.ignoreWhitespace=no apply --cached --whitespace=nowarn $back -`,
].join("\n");

export const applyArgs = (root, patch, { reverse, path, oid }) =>
  ["-c", APPLY_SCRIPT, "changes-apply", root, patch, path, oid, reverse ? "unstage" : "stage"];
