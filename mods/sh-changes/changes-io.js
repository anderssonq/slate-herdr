// The Herdr side of Changes: the io the gate and the reads get, and the folder watch. Everything pure is elsewhere.
import { exec, readTextFile, watchFolder } from "herdr";
import { watchRoot as watch } from "./watch.js";

// Exit 0 when the path exists, a dangling link too.
const EXISTS_SCRIPT = '[ -e "$1" ] || [ -L "$1" ]';
const there = async (abs) => (await exec("sh", ["-c", EXISTS_SCRIPT, "slate-herdr", abs])).code === 0;

// To the Trash, local only. Exit 0 alone proves nothing, so the item must be gone. `abs` is absolute, so it cannot look
// like an option of `trash` (it has no `--`).
async function trash(abs) {
  const bad = (reason) => ({ ok: false, reason });
  if (typeof abs !== "string" || !abs.startsWith("/")) return bad("The path is not valid");
  try {
    if (!(await there(abs))) return bad("The item no longer exists");
    const r = await exec("/usr/bin/trash", ["-s", abs]);
    if (r.code !== 0) return bad(String(r.stderr ?? "").trim() || "Cannot move the item to the Trash");
    if (await there(abs)) return bad("The item is still there after the Trash call");
    return { ok: true, reason: null };
  } catch (error) {
    return bad(String(error?.message ?? error));
  }
}

export const io = { exec, readTextFile, trash };

// The folder watch of lib/watch.js on the host's watchFolder. Returns stop().
export const watchRoot = (cx, root, alive, refresh) => watch(cx, root, alive, refresh, watchFolder);
