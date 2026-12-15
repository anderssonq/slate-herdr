// The Claude usage source: the statusline cache first, the OAuth script (lib/usage.js) when the cache is
// missing, unreadable or older than 30 minutes (plan 2.4). Pure: io (exec, readTextFile) is handed in.
import { fromCache } from "./usage-limits.js";

export const CLAUDE_CACHE_REL = ".claude/statusline/.usage-cache.json";
export const LOCAL_FRESH_MS = 30 * 60 * 1000;

// null, or the same shape as parseClaude: the 5 h window only when fiveHour is a number, then the 7 d window.
export function parseClaudeCache(text) {
  const cache = typeof text === "string" ? fromCache(text) : null;
  if (!cache) return null;
  const windows = [];
  if (cache.fiveHour) windows.push({ label: "5 h", percent: cache.fiveHour.pct, resetsAt: cache.fiveHour.resets });
  windows.push({ label: "7 d", percent: cache.pct, resetsAt: cache.resets });
  return { kind: "limits", windows, plan: null, at: null };
}

// The path is an argv item, never shell text.
export const mtimeCommand = (path) => ["/usr/bin/stat", ["-f", "%m", path]];

// Epoch seconds on stdout -> ms, else null.
export function parseMtime(stdout) {
  if (typeof stdout !== "string") return null;
  const text = stdout.trim();
  if (!/^\d+$/.test(text)) return null;
  const seconds = Number(text);
  return Number.isSafeInteger(seconds * 1000) ? seconds * 1000 : null;
}

export const isFresh = (atMs, now) => Number.isFinite(atMs) && Number.isFinite(now) && now - atMs >= 0 && now - atMs < LOCAL_FRESH_MS;

export function createHybrid({ usage, exec, readTextFile, home, now = Date.now }) {
  let local = null; // { data, at }

  // The cache reading with its mtime, or null for any failure.
  const readLocal = async () => {
    try {
      const data = parseClaudeCache(await readTextFile(`${home}/${CLAUDE_CACHE_REL}`));
      if (!data) return null;
      const [command, args] = mtimeCommand(`${home}/${CLAUDE_CACHE_REL}`);
      const result = await exec(command, args);
      if (result?.code !== 0) return null;
      const at = parseMtime(result.stdout);
      return isFresh(at, now()) ? { data, at } : null;
    } catch {
      return null;
    }
  };

  return {
    async refresh(keys) {
      try {
        const list = [...keys];
        if (!list.includes("claude")) {
          usage.hover(list);
          return;
        }
        local = await readLocal();
        usage.hover(local ? list.filter((key) => key !== "claude") : list);
      } catch {
        // never rejects
      }
    },
    view(key) {
      if (key !== "claude") return usage.view(key);
      if (local && isFresh(local.at, now())) return { state: "ok", data: local.data, at: local.at, source: "local" };
      return { ...usage.view(key), source: "api" };
    },
  };
}
