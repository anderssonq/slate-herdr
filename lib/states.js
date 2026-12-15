// Module states (tasks.md edge cases). Pure. Order: no-folder, no-repo, error, loading, empty, ready.
export function stateOf({ folder, repo, loading, error, empty } = {}) {
  if (!folder) return { kind: "no-folder", text: "No folder for this space" };
  if (!repo) return { kind: "no-repo", text: "Not a git repository" };
  if (error) return { kind: "error", text: String(error), action: "Retry" };
  if (loading) return { kind: "loading", text: "Loading…" };
  if (empty) return { kind: "empty", text: typeof empty === "string" ? empty : "Nothing here" };
  return { kind: "ready" };
}
