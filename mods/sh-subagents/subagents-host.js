// Host side of the Subagents module: the four host calls that the reader takes (`deps`), the copy of a result and "Open transcript".
// Nothing here reads or writes a file; the only program it starts is the one the adapter names for a transcript (openArgs, R162).
import { hc, exec, readTextFile, home, notify } from "herdr";
import { WORDS, MAIN_ID } from "./subagents.js";

const OPEN_TIMEOUT = 10000;

// What readSnapshot takes. `home` is the herdr function, not its answer.
export const deps = { hc, exec, readTextFile, home };

// The whole result goes to the clipboard on an explicit press; a plain notice says so.
export function copyResult(text, cx) {
  cx.write_to_clipboard(text);
  notify({ title: WORDS.COPIED, level: "info" });
}

// -> { ok: true } or { ok: false, reason }. A bad id or folder makes no call (transcriptFile gives null); a nonzero exit says the file is gone.
// The main agent has no file below `dir`: `file` is its transcript, already checked by mainFile (AC-AG-34). It counts for no other id.
export async function openTranscript({ provider, dir, id, file } = {}) {
  const gone = { ok: false, reason: WORDS.TRANSCRIPT_GONE };
  let path = null;
  try { path = id === MAIN_ID ? file : provider.transcriptFile(dir, id); } catch { path = null; }
  if (typeof path !== "string" || path === "") return gone;
  try {
    const [command, args] = provider.openArgs(path);
    const done = await exec(command, args, { timeout: OPEN_TIMEOUT });
    return done?.code === 0 ? { ok: true } : gone;
  } catch { return gone; }
}
