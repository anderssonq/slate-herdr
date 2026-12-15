// The review of Replace: its own ripgrep run over the same folder as Search, then one look at every file it found (R151, R153). It only
// reads. `io` is the one of replace-run.js.
import { cleanFolder, errorText, rejectText } from "./search.js";
import { CHANGED, parseReplace, replaceArgs, reviewTree } from "./replace-model.js";
import { UNSAVED, editedIn, lookAt, textOf } from "./replace-run.js";

const SEARCH_MS = 30000;

// request = { root, query, to, case, word, regex, folder, only: null | { path } | { path, line, start } }.
// -> { words } (there is nothing to review, and why) or { tree, notes }.
export async function review(io, { root, to, only, ...request }) {
  if (/[\r\n]/.test(to)) return { words: "The new text cannot hold a line break" };
  if (/[\r\n]/.test(request.query)) return { words: "A search cannot hold a line break" };
  const args = replaceArgs({ ...request, to });
  if (!args || (only && !cleanFolder(only.path))) return { words: "That folder cannot be searched" };
  // One file: only that file is searched, so it is there however many matches the folder has.
  if (only) args[args.length - 1] = `./${only.path}`;
  // The clock counts whole milliseconds: one more, so that a file written just before is not taken for a change. ripgrep needs longer to start.
  const began = Date.now() + 1;
  let out;
  try {
    out = await io.exec("rg", args, { cwd: root, timeout: SEARCH_MS });
  } catch (error) {
    return { words: rejectText(error) };
  }
  const found = parseReplace(out.stdout);
  if (found.needsNewer) return { words: "Needs a newer ripgrep" };
  const matches = only?.line === undefined ? found.matches : found.matches.filter((m) => m.line === only.line && m.start === only.start);
  if (!matches.length && !found.odd.length) return { words: errorText("rg", out.code, out.stderr, request.regex) ?? "No match" };

  const paths = [...new Set(matches.map((m) => m.path))];
  const looks = await lookAt(io, root, paths), isEdited = await editedIn(io);
  // No prototype: a file may be called "constructor".
  const blocked = Object.create(null), stamps = Object.create(null);
  for (const path of paths) {
    const { reason, stamp, changedAt } = looks.get(path);
    const abs = `${root}/${path}`;
    // ripgrep finds text in files that cannot be read as UTF-8 (UTF-16, or other bytes in a line with no match), so each one is read too.
    const why = reason ?? (isEdited(abs, stamp) ? UNSAVED : changedAt >= began ? CHANGED : (await textOf(io, abs, CHANGED)).reason);
    if (why) blocked[path] = why; else stamps[path] = stamp;
  }
  const notes = [];
  if (found.more) notes.push(`Only the first ${found.matches.length} matches are here.`);
  if (out.code > 1) notes.push("Some folders could not be read.");
  if (to === "") notes.push("The matches will be deleted.");
  return { tree: reviewTree({ ...found, matches }, blocked, stamps), notes };
}
