// What Files and Search must not let drift (ADR-0011, narrowed by R60): the place rule, the preview size limit and the three file words.
// Pure: no runtime import. Files re-exports these names from files-model.js.

// The place to show. A new folder is followed only when the focus is a terminal; a click inside a mod (no terminal) keeps the
// current place, so the click does not reset the tree and the preview. A space change always switches.
// `asked`: the worktree a person picked (worktrees.js). Another pick is followed from a click inside a mod too.
export function nextPlace(current, located, focus) {
  if (!current) return located;
  if ((current.asked ?? null) !== (located.asked ?? null)) return located;
  if (current.key === located.key) return current;
  if (current.space !== located.space) return located;
  return focus?.terminal ? located : current;
}

// readTextFile stops at 1 MiB, so a larger file is never read whole.
export const PREVIEW_LIMIT = 1_000_000;

export function formatSize(bytes) {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 999_950) return `${(bytes / 1000).toFixed(1)} kB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

export const BINARY_WORD = "Binary file";
export const GONE_WORD = "This file is no longer available";
export const tooLargeWord = (size) => `File too large to preview (${formatSize(size)})`;
