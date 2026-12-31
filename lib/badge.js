// The number of changed files, for the rail and the pane header (plan 2.4). Canonical copy: lib/badge.js. Pure: no herdr or gpui import.
// The badge shows the number the Changes header shows (R27): every untracked file, renames detected.

// Same limit as Changes (lib/changes.js): above it the read falls back to "normal".
const UNTRACKED_LIMIT = 5000;

// git status for the badge: read only, no index lock, no fsmonitor. `mode` is the --untracked-files value.
export const statusArgs = (root, mode = "all") => ["--no-optional-locks", "-c", "core.fsmonitor=false", "-C", root, "status", "--porcelain=v1", "-z", `--untracked-files=${mode}`];

// Walks a porcelain v1 -z output entry by entry: a rename or copy entry (R or C in either column) has a second NUL field, the old path.
function entries(stdout) {
  const out = [];
  if (typeof stdout !== "string") return out;
  const fields = stdout.split("\0");
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (!f) continue;
    out.push(f);
    if (/^[RC]|^.[RC]/.test(f)) i++;
  }
  return out;
}

// Changed files: one per entry. Empty, missing or an error gives 0.
export const countOf = (stdout) => entries(stdout).length;

// Untracked entries of the output, to compare with UNTRACKED_LIMIT.
const untrackedOf = (stdout) => entries(stdout).filter((e) => e.startsWith("??")).length;

// The changed files of several repos together: one that git cannot read counts 0. `read(root, mode)`.
export const changedIn = async (roots, normal, read) =>
  (await Promise.all(roots.map((root) => changedCount(root, normal, (mode) => read(root, mode)).catch(() => 0)))).reduce((sum, n) => sum + n, 0);

// Changed files of `cwd`. `read(mode)` gives the status output; `normal` keeps the folders with too many untracked files to list one by one.
export async function changedCount(cwd, normal, read) {
  if (!normal.has(cwd)) {
    const all = await read("all");
    if (untrackedOf(all) <= UNTRACKED_LIMIT) return countOf(all);
    normal.add(cwd);
  }
  return countOf(await read("normal"));
}
