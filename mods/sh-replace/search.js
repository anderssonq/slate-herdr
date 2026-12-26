// Search engines, pure (ADR-0013): the argument lists of rg, git grep and git log, the parsers of what they print, and the words of a failure.
// Canonical copy: lib/search.js. sh-search and sh-replace carry a byte-identical copy (`npm run lint` checks it).
// No host import, so Node tests import it. The query is always ONE argv item: right after `-e` (then `--`), or inside the one `--grep=` item.
// Nothing here builds a shell line: the module never runs a shell (AC-SRCH-5).

export const PER_FILE = 100;
export const TOTAL_HITS = 500;
export const MAX_LINE = 300;
// `exec` cuts its output at 8 MiB without a word (P-C-2): a string that long is a cut one.
export const OUT_CAP = 8388608;

// Git reads only: no optional lock on the index, no fsmonitor hook that could slow a read (as the other modules).
const QUIET = ["--no-optional-locks", "-c", "core.fsmonitor=false"];
const HASH = /^[0-9a-f]{40}$/;

// "rg" when `rg --version` ran and exited 0; else "git" (git grep). `outcome` is the resolved exec result, or null when exec rejected.
export const engineOf = (outcome) => (outcome && outcome.code === 0 ? "rg" : "git");

const text = (value) => (value == null ? "" : String(value));

// A folder to search in: relative, with no empty, "." or ".." part and no NUL. Anything else is not a folder (it never reaches an argv).
export function cleanFolder(folder) {
  return typeof folder === "string" && folder !== "" && !folder.includes("\0") && !folder.startsWith("/")
    && folder.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

// What makes rg work out the new text of each match (R150): no personal config, the text as one item that cannot be read as an option, and
// outside a regex every `$` is only a `$`.
export const replaceFlags = (to, regex) => ["--no-config", `--replace=${regex ? to : to.replaceAll("$", "$$$$")}`];

// rg: JSON lines, 100 hits per file, files under 1 MB, case-insensitive unless Match case, a fixed string unless Regex.
// A clean `folder` turns the last item "." into "./<folder>". With `replace` (a string) rg also gives the new text of each match.
export function rgArgs({ query, case: matchCase, word, regex, vault, folder, replace }) {
  return [
    "--json", "--max-count", String(PER_FILE), "--max-filesize", "1M", matchCase ? "-s" : "-i",
    ...(word ? ["-w"] : []), ...(regex ? [] : ["-F"]), ...(vault ? ["-g", "*.md"] : []),
    ...(replace === undefined ? [] : replaceFlags(replace, regex)), "-e", text(query), "--", cleanFolder(folder) ? `./${folder}` : ".",
  ];
}

// git grep: null-separated with columns. `repo` = the folder is inside a work tree (else --no-index searches a plain folder).
// A clean `folder` is one literal pathspec item after "--" (no glob, no option).
export function gitGrepArgs({ root, query, case: matchCase, word, regex, vault, repo, folder }) {
  return [
    ...QUIET, "-C", root, "grep", repo ? "--untracked" : "--no-index", "-n", "--column", "-I", "--no-color", "--null",
    ...(matchCase ? [] : ["-i"]), ...(word ? ["-w"] : []), regex ? "-E" : "-F", "-e", text(query), "--",
    ...(cleanFolder(folder) ? [`:(literal)${folder}`] : vault ? ["*.md"] : []),
  ];
}

// git log of the last 500 commits whose message holds the query. Whole word is a filter in parseCommits.
export function commitArgs({ root, query, case: matchCase, regex }) {
  return [
    ...QUIET, "-C", root, "log", "--no-color", "-n", String(TOTAL_HITS), "--format=%H%x00%s%x00%an%x00%ar%x1e",
    ...(matchCase ? [] : ["-i"]), regex ? "-E" : "-F", "--grep=" + text(query), "--",
  ];
}

// The message of one commit; null unless `hash` is 40 lowercase hex (no option can ride in).
export function showArgs({ root, hash }) {
  if (typeof hash !== "string" || !HASH.test(hash)) return null;
  return [...QUIET, "-C", root, "show", "-s", "--no-color", "--format=%B", hash];
}

// ---- parsers ----

// Gives the UTF-16 index of UTF-8 byte offsets in `str` (rg and git count bytes, JS counts UTF-16 units). Ask in rising order: the whole
// line is walked once, however many matches it has.
export function byteWalker(str) {
  let b = 0, i = 0;
  return (bytes) => {
    while (i < str.length && b < bytes) {
      const cp = str.codePointAt(i);
      b += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
      i += cp > 0xffff ? 2 : 1;
    }
    return i;
  };
}
const indexOfByte = (str, bytes) => byteWalker(str)(bytes);

// A line cut to 300 characters around its first mark (rg --json ignores --max-columns, H2); the marks move with it.
function fit(line, marks) {
  if (line.length <= MAX_LINE) return { text: line, marks };
  const first = marks[0];
  let from = first ? Math.max(0, first.start - 40) : 0;
  const to = Math.min(line.length, from + MAX_LINE);
  from = Math.max(0, to - MAX_LINE);
  const size = to - from;
  const kept = marks
    .map((m) => ({ ...m, start: Math.max(0, m.start - from), end: Math.min(size, m.end - from) }))
    .filter((m) => m.end > m.start);
  return { text: line.slice(from, to), marks: kept };
}

// Collects hits with the caps: 100 per file, 500 in total. `capped` tells that a cap dropped hits.
function collector() {
  const hits = [], perFile = new Map();
  const state = { hits, capped: false };
  state.add = (path, hit) => {
    if (hits.length >= TOTAL_HITS) { state.capped = true; return false; }
    const n = perFile.get(path) ?? 0;
    if (n >= PER_FILE) { state.capped = true; return true; }
    perFile.set(path, n + 1);
    hits.push(hit);
    return true;
  };
  return state;
}

// The output of `rg --json`: one JSON object per line; only `match` events are hits. Damaged lines and non-text paths are skipped.
// A hit has the place of its first match in the WHOLE line (`start`); a mark has the new text rg worked out (`to`) when it was asked for.
export function parseRg(stdout) {
  const out = typeof stdout === "string" ? stdout : "";
  const cut = out.length >= OUT_CAP;
  const lines = out.split("\n");
  if (cut) lines.pop();
  const found = collector();
  for (const raw of lines) {
    if (!raw.trim()) continue;
    let event;
    try { event = JSON.parse(raw); } catch { continue; }
    if (event?.type !== "match") continue;
    const data = event.data;
    const path = data?.path?.text, line = data?.lines?.text;
    if (typeof path !== "string" || typeof line !== "string" || !Number.isInteger(data.line_number)) continue;
    const body = line.replace(/\r?\n$/, "");
    const marks = (Array.isArray(data.submatches) ? data.submatches : [])
      .filter((s) => Number.isFinite(s?.start) && Number.isFinite(s?.end))
      .map((s) => ({ start: indexOfByte(line, s.start), end: indexOfByte(line, s.end), ...(typeof s.replacement?.text === "string" ? { to: s.replacement.text } : {}) }));
    const start = marks.find((m) => m.end > m.start)?.start;
    const shown = fit(body, marks);
    const name = path.replace(/^\.\//, "");
    if (!found.add(name, { path: name, line: data.line_number, start, text: shown.text, marks: shown.marks })) break;
  }
  return { hits: found.hits, capped: found.capped, cut };
}

// The mark of a git grep row: found again in JS from the column (bytes, from 1). Plain text: exact. Regex: a JS RegExp at that place,
// in a try; a pattern JS cannot use, or no match there, gives no mark.
/** @typedef {{ query?: any, case?: boolean, word?: boolean, regex?: boolean }} SearchOptions */
/** @param {string} line @param {number} column @param {SearchOptions} opts */
function markOf(line, column, { query, case: matchCase, word, regex }) {
  const start = indexOfByte(line, column - 1);
  const q = text(query);
  if (!q) return [];
  if (regex) {
    try {
      const re = new RegExp(word ? "\\b(?:" + q + ")\\b" : q, "y" + (matchCase ? "" : "i"));
      re.lastIndex = start;
      const m = re.exec(line);
      return m && m[0].length > 0 ? [{ start, end: start + m[0].length }] : [];
    } catch {
      return [];
    }
  }
  const end = start + q.length;
  return line.slice(start, end).toLowerCase() === q.toLowerCase() ? [{ start, end }] : [];
}

// `git grep -n --column --null`: path NUL line NUL column NUL text. A record with fewer than four fields is skipped.
/** @param {string} stdout @param {SearchOptions} [opts] */
export function parseGitGrep(stdout, opts = {}) {
  const out = typeof stdout === "string" ? stdout : "";
  const cut = out.length >= OUT_CAP;
  const lines = out.split("\n");
  if (cut) lines.pop();
  const found = collector();
  for (const raw of lines) {
    const f = raw.split("\0");
    if (f.length < 4 || !f[0] || !/^\d+$/.test(f[1]) || !/^\d+$/.test(f[2])) continue;
    const n = Number(f[1]), column = Number(f[2]);
    if (n < 1 || column < 1) continue;
    const body = f.slice(3).join("\0").replace(/\r$/, "");
    const shown = fit(body, markOf(body, column, opts));
    if (!found.add(f[0], { path: f[0], line: n, text: shown.text, marks: shown.marks })) break;
  }
  return { hits: found.hits, capped: found.capped, cut };
}

const isWordChar = (ch) => ch !== undefined && /[A-Za-z0-9_]/.test(ch);

// Whole word on a subject: the query sits between word borders (a JS filter, git log has no such flag).
function hasWord(subject, query, matchCase, regex) {
  if (regex) {
    try { return new RegExp("\\b(?:" + query + ")\\b", matchCase ? "" : "i").test(subject); } catch { /* a literal check follows */ }
  }
  const hay = matchCase ? subject : subject.toLowerCase();
  const needle = matchCase ? query : query.toLowerCase();
  if (!needle) return false;
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
    if (!isWordChar(hay[at - 1]) && !isWordChar(hay[at + needle.length])) return true;
  }
  return false;
}

// `git log --format=%H%x00%s%x00%an%x00%ar%x1e`: records end with the separator (and a newline). The tail after the last separator is
// never a record: empty, or a torn one when the output was cut.
export function parseCommits(stdout, opts = {}) {
  const out = typeof stdout === "string" ? stdout : "";
  const cut = out.length >= OUT_CAP;
  const parts = out.split("\x1e");
  parts.pop();
  const hits = [];
  let capped = false;
  for (const part of parts) {
    const f = part.replace(/^\n/, "").split("\0");
    if (f.length !== 4 || !HASH.test(f[0])) continue;
    if (opts.word && opts.query && !hasWord(f[1], text(opts.query), opts.case === true, opts.regex === true)) continue;
    if (hits.length >= TOTAL_HITS) { capped = true; break; }
    hits.push({ hash: f[0], text: f[1], author: f[2], age: f[3], marks: [] });
  }
  return { hits, capped, cut };
}

// The byte size printed by `wc -c <file>`; null for anything else.
export function parseSize(output) {
  const m = typeof output === "string" ? /^\s*(\d+)\s+\S/.exec(output) : null;
  return m ? Number(m[1]) : null;
}

// ---- the words of a failure ----

// The engine's reason on one line: rg's "error: ..." line, else the first line without git's "fatal:" prefix.
function reasonOf(stderr) {
  const lines = text(stderr).split("\n").map((l) => l.trim()).filter(Boolean);
  const own = lines.find((l) => /^error:/i.test(l)) ?? lines[0] ?? "";
  return own.replace(/^(?:fatal|error):\s*/i, "");
}

// null for exit 0 (hits) and 1 (none). With Regex on, "Invalid regular expression" needs the engine's regex code (rg 2, git grep 128) AND
// stderr in the engine's pattern form: rg's "regex parse error", git's "fatal: command line, ..." or "fatal: -e option, ..." line.
// Any other exit 2 or 128 (a folder that is gone, a file that cannot be read) is "Search failed", never a regex error (R72-5, R73).
export function errorText(engine, code, stderr, regex = true) {
  if (code === 0 || code === 1) return null;
  const reason = reasonOf(stderr);
  const names = engine === "rg" ? /regex parse error/.test(text(stderr)) : /^fatal: (?:command line|-e option)/m.test(text(stderr));
  if (regex && code === (engine === "rg" ? 2 : 128) && names) return reason ? "Invalid regular expression: " + reason : "Invalid regular expression";
  return reason ? "Search failed: " + reason : "Search failed (exit " + code + ")";
}

// The words of a host error, without the host's prefix.
export const hostReason = (error) => text(error?.message ?? error).replace(/^[^:]*herdr\.\w+[^:]*:\s*/, "").trim() || "unknown error";

// A rejected exec: the timeout (the child was stopped) or a program that could not start.
export function rejectText(error) {
  const reason = hostReason(error);
  return /took longer than/.test(reason) ? "Search took too long" : "Search could not start: " + reason;
}
