// The shell side of the notes of a vault: the list of notes, the chunked awk index, the times of a folder's entries and the
// watcher rules. Canonical copy: lib/notes-io.js. Each module mod that uses it carries a byte-identical copy (`npm run lint` checks it).
// New code (R48), not an upstream copy: the functions are the same as in Herdsidian's io.js, without its context file.
// Pure: every command comes in as `deps` = { exec }, so Node tests run all of it and the file imports no host module.
import { HIDDEN } from "./notes.js";
import { INDEX_AWK, chunks, parseIndexOutput } from "./graph.js";

export const MAX_NOTES = 5000;

// The -name args of the pruned folders, shared with the file operations that must skip them.
export const PRUNE = [...HIDDEN].flatMap((n, i) => [...(i ? ["-o"] : []), "-name", n]);

// Every note in the vault, as paths relative to it, capped at MAX_NOTES: { notes, total, truncated }.
// total counts all the notes found, so the cap can be shown.
export async function listNotes(vault, deps) {
  const r = await deps.exec("find", [vault, "(", ...PRUNE, ")", "-prune", "-o", "-type", "f", "-iname", "*.md", "-print"]);
  // find exits 1 on an unreadable subfolder yet still lists the rest: only no output at all is an error.
  if (r.code !== 0 && !r.stdout.trim()) throw new Error(r.stderr || "Cannot list the vault");
  const found = r.stdout.split("\n").filter(Boolean).map((p) => p.slice(vault.length + 1)).sort();
  return { notes: found.slice(0, MAX_NOTES), total: found.length, truncated: found.length > MAX_NOTES };
}

// Links of every note: one awk call per chunk of files, merged into one Map.
export async function indexNotes(vault, files, deps) {
  const raw = new Map();
  for (const chunk of chunks(files)) {
    const r = await deps.exec("awk", [INDEX_AWK, ...chunk], { cwd: vault });
    if (r.code !== 0 && !r.stdout) throw new Error(r.stderr || "Cannot index links");
    for (const [path, entry] of parseIndexOutput(r.stdout)) raw.set(path, entry);
  }
  return raw;
}

// When the notes of one folder were made and last changed: Map name -> { created, modified } in seconds. A note that
// cannot be read is left out. BSD/macOS `stat -f` first; on GNU/Linux that is a filesystem query, so fall back to `stat -c`.
export async function entryTimes(dir, names, deps) {
  const times = new Map();
  if (!names.length) return times;
  const paths = names.map((name) => `${dir}/${name}`);
  for (const args of [["-f", "%FB %Fm %N"], ["-c", "%W %Y %n"]]) {
    const r = await deps.exec("stat", [...args, ...paths]).catch(() => null);
    for (const line of (r?.stdout ?? "").split("\n")) {
      const m = /^(-?[\d.]+) (-?[\d.]+) (\/.*)$/.exec(line);
      if (m) times.set(m[3].slice(dir.length + 1), { created: Number(m[1]) > 0 ? Number(m[1]) : Number(m[2]), modified: Number(m[2]) });
    }
    if (times.size) break;
  }
  return times;
}

// The wait before the next watch retry: 1 s after the first failure, doubling, at most 30 s.
export const backoffMs = (failures) => Math.min(30_000, 1000 * 2 ** Math.max(0, failures - 1));

// Whether some reported path is the vault or inside it. False for the real paths of a symlinked vault.
export const underVault = (changed, vault) => changed.some((p) => p === vault || p.startsWith(`${vault}/`));

// Two watcher batches as one; null (read everything) wins.
export const mergeChanged = (a, b) => (a && b ? [...a, ...b] : null);

// Whether a watcher batch (absolute paths) may have changed the note. An empty or unknown list says
// nothing, so it counts; a reported folder counts for the notes inside it (a rename reports the folder).
export function touches(changed, vault, note) {
  if (!changed || changed.length === 0) return true;
  // A symlinked vault may be reported by its real path: then nothing can be matched, so re-read.
  if (!underVault(changed, vault)) return true;
  const abs = `${vault}/${note}`;
  return changed.some((p) => {
    const dir = p.replace(/\/+$/, "");
    return dir === abs || dir === vault || abs.startsWith(`${dir}/`);
  });
}
