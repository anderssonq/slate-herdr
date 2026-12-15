// The write of Replace and its way back (R150 to R154). Every host call goes through `io` = { exec, readTextFile, writeTextFile, unsaved?, stop?,
// keep? }: unsaved() = what Files says it has unsaved edits in ({ path } | null), stop() = true ends the run before the next file,
// keep({ root, path, before, after }, record) is told of each file right after its write; record = the way back of the run so far.
// A file is written only when every look says it is the file of the review. Any doubt skips it, with the reason in words.
import { applyEdits, BINARY, CHANGED, NOT_TEXT } from "./replace-model.js";
import { cleanFolder, hostReason } from "./search.js";

const LOOK_MS = 10000;
// How many files one look names at most (an argument list has a limit).
const BATCH = 200;
const MAX_BYTES = 1048576;
// The way back holds at most this many characters, old and new texts together (R151, R153).
export const KEEP_MAX = 24000000;

export const UNSAVED = "has unsaved edits in Files";
const STOPPED = "Stopped before this file.";
const TOO_LARGE = "larger than 1 MB";
const NOT_WRITABLE = "not writable";
const IN_GIT = "inside a .git folder";
const UNSEEN = "is gone, or could not be looked at";
const REPLACED_SINCE = "Changed since the replace.";

// ---- the looks: read programs only, each path is one argument and starts with "/" ----

// null when there is no answer at all (it could not run, or took too long).
async function ask(io, program, args) {
  try { return await io.exec(program, args, { timeout: LOOK_MS }); } catch { return null; }
}

// One line of stat: kind, names, mode, last change of any kind, and the stamp. null when a part is missing: that is no answer.
function factOf(line) {
  const m = /^([^\t]+)\t(\d+)\t([^\t]{10})\t(-?\d+(?:\.\d+)?)\t(-?\d+ \d+ (\d+) -?\d+(?:\.\d+)?)$/.exec(line);
  return m && { type: m[1], links: Number(m[2]), mode: m[3], changedAt: Number(m[4]) * 1000, stamp: m[5], size: Number(m[6]) };
}

// What stat says of each path, in order; a link is not followed. null for a path it says nothing about: then the batch is cut in two to
// find which one it is.
async function factsOf(io, paths) {
  const out = await ask(io, "/usr/bin/stat", ["-f", "%HT%t%l%t%Sp%t%Fc%t%d %i %z %Fm", ...paths]);
  if (!out) return paths.map(() => null);
  const lines = out.stdout.split("\n").filter(Boolean);
  if (out.code === 0 && lines.length === paths.length) return lines.map(factOf);
  if (paths.length === 1) return [null];
  const half = paths.length >> 1;
  return [...await factsOf(io, paths.slice(0, half)), ...await factsOf(io, paths.slice(half))];
}

// The paths that pass a look at many of them at once; a batch that fails is cut in two.
async function passing(io, paths, look) {
  const out = await ask(io, ...look(paths));
  if (out && look.passes(out)) return paths;
  if (!out || paths.length === 1) return [];
  const half = paths.length >> 1;
  return [...await passing(io, paths.slice(0, half), look), ...await passing(io, paths.slice(half), look)];
}
const writable = (paths) => ["/bin/test", paths.flatMap((p, i) => (i ? ["-a", "-w", p] : ["-w", p]))];
writable.passes = (out) => out.code === 0;
// `ls -e` puts each rule of an access list on a line of its own, " 0: …".
const ruleFree = (paths) => ["/bin/ls", ["-lde", ...paths]];
ruleFree.passes = (out) => out.code === 0 && !/^ \d+: /m.test(out.stdout);

const parentsOf = (path) => path.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"));
const inGit = (path) => path.toLowerCase().split("/").includes(".git");
const isLink = (fact) => fact?.type === "Symbolic Link";

// Looks at files of `root` by their relative paths. -> Map of path -> { reason } (it cannot be changed) or { stamp, changedAt }.
// stamp = device, inode, size and time of change, as the review keeps it; changedAt = the last change of any kind, in ms.
export async function lookAt(io, root, paths) {
  const found = new Map(), left = [];
  // The root itself can be in a .git folder, also by way of a link. No answer: no file of it is changed.
  const real = await ask(io, "/bin/realpath", [root]);
  const rootReason = real?.code !== 0 || !real.stdout.startsWith("/") ? UNSEEN : inGit(real.stdout.replace(/\n$/, "")) ? IN_GIT : null;
  for (const path of paths) {
    if (!cleanFolder(path)) found.set(path, { reason: "outside the folder" });
    else if (rootReason) found.set(path, { reason: rootReason });
    else if (inGit(path)) found.set(path, { reason: IN_GIT });
    else left.push(path);
  }
  for (let at = 0; at < left.length; at += BATCH) {
    const batch = left.slice(at, at + BATCH), abs = batch.map((p) => `${root}/${p}`);
    const parts = [...new Set(batch.flatMap((p) => [...parentsOf(p), p]))];
    const [facts, canWrite, noRules] = await Promise.all([
      factsOf(io, parts.map((p) => `${root}/${p}`)), passing(io, abs, writable), passing(io, abs, ruleFree),
    ]);
    const factsAt = new Map(parts.map((p, i) => [p, facts[i]])), may = new Set(canWrite), free = new Set(noRules);
    batch.forEach((path, i) => {
      const fact = factsAt.get(path), parents = parentsOf(path).map((p) => factsAt.get(p));
      let reason = null;
      if (isLink(fact) || parents.some(isLink)) reason = "is a link";
      else if (!fact || parents.some((f) => !f)) reason = UNSEEN;
      else if (fact.type !== "Regular File") reason = "not a file";
      else if (fact.links > 1) reason = "has another name (hard link)";
      else if (fact.size > MAX_BYTES) reason = TOO_LARGE;
      else if (fact.mode[2] !== "w") reason = "read-only";
      else if (!may.has(abs[i])) reason = NOT_WRITABLE;
      else if (!free.has(abs[i])) reason = "has access rules";
      found.set(path, reason ? { reason } : { stamp: fact.stamp, changedAt: fact.changedAt });
    });
  }
  return found;
}

// Asks Files now. -> a test of (absolute path, stamp): the file with unsaved edits is known by its device and inode, however its path is
// spelled. Files may name another file while stat runs: then it is asked again. With no answer from stat, or not a whole one, every file may be the one.
export async function editedIn(io) {
  const named = () => io.unsaved?.()?.path ?? null;
  for (;;) {
    const path = named();
    if (path === null) return () => false;
    const out = await ask(io, "/usr/bin/stat", ["-L", "-f", "%d %i", path]);
    if (named() !== path) continue;
    const id = out?.stdout.trim(), unsure = !out || (out.code === 0 && !/^-?\d+ \d+$/.test(id));
    return (abs, stamp) => unsure || abs === path || (out.code === 0 && stamp.startsWith(`${id} `));
  }
}

// ---- one file ----

function failure(error, changed) {
  const reason = hostReason(error);
  if (/exceeds 1 MiB/.test(reason)) return TOO_LARGE;
  if (/UTF-8/.test(reason)) return NOT_TEXT;
  return /changed outside Herdr/.test(reason) ? changed : reason;
}

// The text of a file, or why there is none: { text } or { reason }.
export async function textOf(io, abs, changed) {
  try {
    const text = await io.readTextFile(abs);
    if (text === null) return { reason: changed };
    return text.includes("\0") ? { reason: BINARY } : { text };
  } catch (e) {
    return { reason: failure(e, changed) };
  }
}

// Reads a file, looks at it, works out its new text and writes it, only over the text that was read (compare and swap).
// make(text, stamp) -> the new text, or null when the file is not the one that was meant; `changed` is the reason then.
// -> { before, after } or { reason } (nothing was written).
async function swapText(io, root, path, make, changed) {
  const abs = `${root}/${path}`;
  // A path that is not clean is never read; the look gives its reason.
  const read = cleanFolder(path) ? await textOf(io, abs, changed) : {};
  // After the read and right before the write: a file that changed in between is another file.
  const { reason, stamp } = (await lookAt(io, root, [path])).get(path);
  if (reason ?? read.reason) return { reason: reason ?? read.reason };
  const before = read.text, after = make(before, stamp);
  if (after === null) return { reason: changed };
  if (after === before) return { reason: "The new text is the same." };
  if ((await editedIn(io))(abs, stamp)) return { reason: UNSAVED };
  if (io.stop?.()) return { reason: STOPPED };
  try {
    await io.writeTextFile(abs, after, before);
  } catch (e) {
    // An error is not proof that nothing was written: the file says it.
    if ((await textOf(io, abs, changed)).text !== after) return { reason: failure(e, changed) };
  }
  return { before, after };
}
// A file that fails in any way is skipped, so the run goes on and its outcome is told.
const tryFile = (...args) => swapText(...args).catch((e) => ({ reason: hostReason(e) }));

// ---- the run and its way back ----

// Collects the way back of one run. record() = { root, files: [{ path, before, after }] }, or null with no file or over KEEP_MAX.
function wayBack(root) {
  let files = [], size = 0;
  return {
    add({ path, before, after }) {
      size += before.length + after.length;
      files = size > KEEP_MAX ? [] : [...files, { path, before, after }];
    },
    record: () => (files.length ? { root, files } : null),
  };
}

// Whether the way back of `plan` may pass KEEP_MAX. The size of a file in bytes is never less than its characters, so this never says "fits"
// when it does not.
export function passesKeepMax(plan) {
  const size = plan.files.reduce((n, f) => n + f.matches.reduce((m, e) => m + e.to.length - (e.end - e.start), 2 * Number(f.stamp.split(" ")[2])), 0);
  return size > KEEP_MAX;
}

// Writes the plan, one file after the other. -> { written: [{ path, count }], skipped: [{ path, reason }], stopped, record }
export async function replaceFiles(io, plan) {
  const written = [], skipped = [], way = wayBack(plan.root);
  let stopped = false;
  for (const { path, matches, stamp } of plan.files) {
    stopped = stopped || Boolean(io.stop?.());
    const make = (text, now) => (now === stamp ? applyEdits(text, matches).text ?? null : null);
    const r = stopped ? { reason: STOPPED } : await tryFile(io, plan.root, path, make, CHANGED);
    if (r.reason) { skipped.push({ path, reason: r.reason }); stopped = stopped || r.reason === STOPPED; continue; }
    const entry = { path, before: r.before, after: r.after };
    written.push({ path, count: matches.length });
    way.add(entry);
    io.keep?.({ root: plan.root, ...entry }, way.record());
  }
  return { written, skipped, stopped, record: way.record() };
}

// Puts back each file that still has the text of the replace. -> { restored: [{ path }], skipped: [{ path, reason }], record }: record is the
// way back of the files that were skipped, or null.
export async function undoLast(io, record) {
  const restored = [], skipped = [], files = [];
  for (const file of record.files) {
    const r = await tryFile(io, record.root, file.path, (text) => (text === file.after ? file.before : null), REPLACED_SINCE);
    if (r.reason) { skipped.push({ path: file.path, reason: r.reason }); files.push(file); } else restored.push({ path: file.path });
  }
  return { restored, skipped, record: files.length ? { root: record.root, files } : null };
}
