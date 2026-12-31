// The git repos inside a folder that is not one itself, such as a project with a repo for the api and one for the app. sh-side looks for
// them, one level down, and stores the list in shared(); Changes, the rail and the pane header read it. Canonical copy: lib/repos.js.
// Pure: no herdr, gpui-kit or gpui-base import, so Node tests import it.

// shared(): { cwd, roots }; no roots when the folder had some and has none now.
export const REPOS_KEY = "slate-herdr.repos";
// Set by the first of the sidebar and Changes that starts: it drops the list of an earlier session.
export const REPOS_STARTED = Symbol.for("slate-herdr.repos-started");
// Each one is read by git again and again, so a folder with dozens of repos does not get them all.
export const MAX_REPOS = 12;

// The .git of each folder in $1, by its real path: a .git file names the real one. Never for the home folder or /: they are no project, and macOS asks for permissions there.
const FIND_SCRIPT = 'dir=$(cd -P -- "$1" && pwd) || exit 0; { [ "$dir" = / ] || [ "$dir" -ef "$HOME" ]; } && exit 0; exec find "$dir" -mindepth 2 -maxdepth 2 -name .git -print0';
export const findArgs = (cwd) => ["-c", FIND_SCRIPT, "slate-herdr", cwd];

// The output of the script -> the folders in alphabetical order, without the hidden ones.
export const foundRepos = (stdout) => String(stdout ?? "").split("\0").filter((path) => path.endsWith("/.git")).map((path) => path.slice(0, -5))
  .filter((path) => !/\/\.[^/]*$/.test(path)).sort();

const resolved = (path) => path.split("/").reduce((out, part) => (part === ".." ? out.slice(0, -1) : part === "." || part === "" ? out : [...out, part]), []);

// The main checkout of a linked worktree, from the text of its .git file; null for anything else.
export function mainOf(root, text) {
  const dir = /^gitdir: (.+)\/\.git\/worktrees\/[^/]+\s*$/.exec(typeof text === "string" ? text : "")?.[1];
  return dir ? `/${resolved(dir.startsWith("/") ? dir : `${root}/${dir}`).join("/")}` : null;
}

// found: [{ root, main }]. A worktree of a repo that is in the list is not another project.
export const ownRepos = (found) => found.filter(({ main }) => !found.some(({ root }) => root === main)).map(({ root }) => root);

// The repos of the folder `cwd`, or null when the list is not about it or has none.
export function reposFor(raw, cwd) {
  const isAbs = (path) => typeof path === "string" && path.startsWith("/");
  return isAbs(cwd) && raw?.cwd === cwd && Array.isArray(raw.roots) && raw.roots.length > 0 && raw.roots.every(isAbs) ? raw.roots : null;
}
