// Project-owned opencode usage source. The upstream usage.js copy stays unchanged: current OpenCode
// versions expose richer JSON stats, including every token class, sessions and prompts.
const finite = (n) => typeof n === "number" && Number.isFinite(n);

export function compactTokens(value) {
  const n = finite(value) && value >= 0 ? value : 0;
  for (const [size, suffix] of [[1000000000, "B"], [1000000, "M"], [1000, "K"]]) {
    if (n >= size) return `${(n / size).toFixed(n / size >= 100 ? 0 : 1).replace(/\.0$/, "")}${suffix}`;
  }
  return String(Math.round(n));
}

function totalOf(tokens) {
  const read = finite(tokens?.cache?.read) ? tokens.cache.read : 0, write = finite(tokens?.cache?.write) ? tokens.cache.write : 0;
  const reasoning = finite(tokens?.reasoning) ? tokens.reasoning : 0;
  return (finite(tokens?.input) ? tokens.input : 0) + (finite(tokens?.output) ? tokens.output : 0) + reasoning + read + write;
}

export function parseOpencodeJson(text) {
  try {
    const json = JSON.parse(String(text ?? "")), tokens = json?.tokens;
    if (!tokens || !finite(tokens.input) || !finite(tokens.output)) return { error: "unavailable" };
    const total = totalOf(tokens);
    const sessions = finite(json.sessions) ? json.sessions : 0, prompts = finite(json.prompts) ? json.prompts : 0;
    const price = finite(json.cost) && json.cost > 0 ? ` · $${json.cost.toFixed(2)}` : "";
    return { data: { kind: "stats", cost: `${compactTokens(total)} tokens${price}`, input: compactTokens(tokens.input), output: compactTokens(tokens.output), label: `7 d · ${sessions} sessions · ${prompts} prompts` } };
  } catch {
    return { error: "unavailable" };
  }
}

// Tokens of the last five hours as a share of the 7 d total. Only sessions updated inside the window need
// their messages read. Message text is never retained: the parsed result is just the two totals and the percent.
export async function fetchOpencode(exec, now = Date.now) {
  const res = await exec("opencode", ["stats", "--days", "7", "--json"]);
  if (res?.code !== 0) return { error: "unavailable" };
  const result = parseOpencodeJson(res.stdout);
  if (result.error) return result;
  try {
    const cutoff = now() - 5 * 60 * 60 * 1000;
    const listed = await exec("opencode", ["api", "GET", "/api/session"]);
    const sessions = listed?.code === 0 ? JSON.parse(listed.stdout)?.data : null;
    if (!Array.isArray(sessions)) return result;
    const active = sessions.filter((s) => finite(s?.time?.updated) && s.time.updated >= cutoff && typeof s.id === "string");
    const replies = await Promise.all(active.map((s) => exec("opencode", ["api", "GET", `/api/session/${s.id}/message`])));
    let recent = 0;
    for (const reply of replies) {
      const messages = reply?.code === 0 ? JSON.parse(reply.stdout)?.data : [];
      if (!Array.isArray(messages)) continue;
      for (const message of messages) if (finite(message?.time?.created) && message.time.created >= cutoff) recent += totalOf(message.tokens);
    }
    const total = totalOf(JSON.parse(res.stdout).tokens);
    const percent = total > 0 ? Math.min(100, Math.max(0, Math.round((100 * recent) / total))) : 0;
    result.data.fiveHour = { tokens: recent, percent };
    result.data.cost += ` · Δ 5h ${percent}%`;
  } catch {
    // The weekly reading stays useful when an older server does not expose session messages.
  }
  return result;
}

// The same loading/error/cache contract as the other providers, but only for OpenCode's JSON source.
export function createOpencodeUsage({ exec, after, now = Date.now, onChange = () => {}, limitMs = 15000, ttlMs = 300000 }) {
  let entry = null, running = false, serial = 0;

  const finish = (id, result) => {
    if (!entry || entry.id !== id || entry.state !== "loading") return;
    entry.cancel?.();
    entry = result.error ? { id, state: "error", error: result.error } : { id, state: "ok", data: result.data, at: now() };
    onChange();
  };

  const start = () => {
    const id = ++serial;
    entry = { id, state: "loading", cancel: null };
    entry.cancel = after(limitMs, () => finish(id, { error: "timeout" }));
    running = true;
    fetchOpencode(exec, now)
      .then((result) => { running = false; finish(id, result); })
      .catch(() => { running = false; finish(id, { error: "unavailable" }); });
  };

  return {
    hover() {
      if (running || entry?.state === "loading") return;
      if (entry?.state === "ok" && now() - entry.at < ttlMs) return;
      start();
    },
    view: () => entry ?? { state: "loading" },
  };
}
