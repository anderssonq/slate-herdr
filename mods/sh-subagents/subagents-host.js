// Host side of the Subagents module: the four host calls that the reader takes (`deps`), the copy of a result and "Open transcript".
// Nothing here reads or writes a file; the only program it starts is the one the adapter names for a transcript (openArgs, R162).
import { hc, exec, readTextFile, home, notify } from "herdr";
import { WORDS } from "./subagents.js";

const OPEN_TIMEOUT = 10000;

// What readSnapshot takes. `home` is the herdr function, not its answer.
export const deps = { hc, exec, readTextFile, home };

// The whole result goes to the clipboard on an explicit press; a plain notice says so.
export function copyResult(text, cx) {
  cx.write_to_clipboard(text);
  notify({ title: WORDS.COPIED, level: "info" });
}

// -> { ok: true } or { ok: false, reason }. A bad id or folder makes no call (transcriptFile gives null); a nonzero exit says the file is gone.
export async function openTranscript({ provider, dir, id } = {}) {
  const gone = { ok: false, reason: WORDS.TRANSCRIPT_GONE };
  let file = null;
  try { file = provider.transcriptFile(dir, id); } catch { file = null; }
  if (file === null || file === undefined) return gone;
  try {
    const [command, args] = provider.openArgs(file);
    const done = await exec(command, args, { timeout: OPEN_TIMEOUT });
    return done?.code === 0 ? { ok: true } : gone;
  } catch { return gone; }
}
