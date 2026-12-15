// Changes badge of the rail (plan 2.4). Pure: no herdr or gpui import.
// The badge shows the number the Changes header shows (R27): every untracked file, renames detected.

// Same limit as Changes (lib/changes.js): above it the read falls back to "normal".
export const UNTRACKED_LIMIT = 5000;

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
export const untrackedOf = (stdout) => entries(stdout).filter((e) => e.startsWith("??")).length;
