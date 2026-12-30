// The folder watch of the Changes, Git and Files modules and of the sidebar. Pure: the host's `watchFolder` is handed in, so this file imports no runtime.
import { relevant, DEBOUNCE_MS, MAX_WAIT_MS } from "./changes.js";

// Returns stop(). Calls `refresh(cx)` once per quiet period after a relevant change under `root`, until `alive()` is false.
// `watchFolder(root)` is the host's: a promise of the changed paths that has cancel(). A watch that fails ends quietly: the poll
// of the module still reads (the sidebar starts its watch again at its next look).
export function watchRoot(cx, root, alive, refresh, watchFolder) {
  let pending = null;
  cx.spawn(async (cx) => {
    const next = () => (pending ??= watchFolder(root));
    try {
      while (alive()) {
        const changed = await next();
        pending = null;
        if (!alive()) return;
        if (!relevant(changed, root)) continue;
        // One read per quiet period; the wait from the first relevant batch is capped, so constant writes still refresh.
        const start = Date.now();
        let timer = cx.sleep(DEBOUNCE_MS).then(() => null);
        for (;;) {
          const batch = next().then((c) => ({ c }));
          batch.catch(() => {});
          const won = await Promise.race([timer, batch]);
          if (!alive()) return;
          if (!won) break;
          pending = null;
          if (!relevant(won.c, root)) continue;
          const left = MAX_WAIT_MS - (Date.now() - start);
          if (left <= 0) break;
          timer = cx.sleep(Math.min(DEBOUNCE_MS, left)).then(() => null);
        }
        refresh(cx);
      }
    } catch {
      // The watch is gone; the poll covers it.
    }
  });
  // The stop function: cancels the pending host watch, so a finished follow leaves no watch behind.
  return () => pending?.cancel?.();
}
