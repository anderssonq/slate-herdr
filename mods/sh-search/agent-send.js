// What Send to agent needs: the agent that is focused, the text that is pasted and the check of a menu request. Canonical copy:
// lib/agent-send.js. Each module mod that uses it carries a byte-identical copy (`npm run lint` checks it).
// New code (R48), not an upstream copy: the functions are the same as in Herdsidian's context.js, without its link store.
// Pure: no imports.

// True for an item and everything below it, not for a sibling with the same start.
export const under = (path, item) => path === item || path.startsWith(`${item}/`);

export const isClaude = (agent) => agent?.program?.key === "claude" || /claude/i.test(agent?.app ?? "");

// How Claude Code mentions a path with a space: @"/a b.md".
const quoteAt = (abs) => `@"${abs}"`;

// One line of paths for the agent's prompt: "@/abs" for Claude Code, "/abs" otherwise, quoted when it has whitespace, joined
// by spaces with one trailing space. Paths that cannot be on one line (any control character, double quote) are skipped and
// counted. The text holds at most `maxChars` characters, trailing space included; a path that does not fit is left out and
// counted in `overflow` (a field that is only present when it is above 0).
export const MAX_SEND_CHARS = 600;

export function deliveryText(notes, vault, agent, claudeQuoted = quoteAt, maxChars = MAX_SEND_CHARS) {
  const claude = isClaude(agent);
  const parts = [];
  let skipped = 0, overflow = 0, used = 0;
  for (const note of notes) {
    const abs = `${vault}/${typeof note === "string" ? note : note.path}`;
    if (/[\u0000-\u001f\u007f-\u009f"]/.test(abs)) { skipped++; continue; }
    const spaced = /\s/.test(abs);
    const part = claude ? (spaced ? claudeQuoted(abs) : `@${abs}`) : (spaced ? `"${abs}"` : abs);
    if (used + part.length + 1 > maxChars) { overflow++; continue; }
    parts.push(part);
    used += part.length + 1;
  }
  const text = parts.length ? parts.join(" ") + " " : "";
  return overflow ? { text, skipped, overflow } : { text, skipped };
}

// Notes in send order: the center first if it is one of them, then agent, space and auto notes, each in the given order, no
// duplicates. notes: [{ path, scope }].
export function sendOrder(notes, center) {
  const rank = { agent: 0, space: 1, auto: 2 };
  const seen = new Set();
  const unique = notes.filter((n) => !seen.has(n.path) && seen.add(n.path));
  const head = unique.filter((n) => n.path === center);
  const rest = unique.filter((n) => n.path !== center);
  return [...head, ...[0, 1, 2].flatMap((r) => rest.filter((n) => rank[n.scope] === r))];
}

// The focused agent. focused: { space, terminal } | null. memory: { [spaceId]: address }.
export function pickAgent({ agents, focused, spaces, memory }) {
  const direct = agents.find((a) => a.focused);
  if (direct) return { agent: direct, spaceId: direct.space, memory: { ...memory, [direct.space]: direct.address } };

  const spaceId = focused?.space ?? spaces.find((s) => s.active)?.id ?? null;
  if (spaceId === null) return { agent: null, spaceId, memory };
  const { [spaceId]: remembered, ...rest } = memory;
  if (focused?.terminal) return { agent: null, spaceId, memory: rest };

  const agent = agents.find((a) => a.address === remembered) ?? null;
  return { agent, spaceId, memory: agent ? memory : rest };
}

// Whether Send to agent works, and why not.
export function canSend({ agent, space, notes }) {
  if (!agent) return { ok: false, reason: "No agent focused" };
  if (!notes.length) return { ok: false, reason: "No context notes" };
  if (space?.machine != null) return { ok: false, reason: "Vault paths are local to this Mac" };
  return { ok: true, reason: null };
}

// A request is fresh while it is younger than 5 s (and not stamped in the future).
export function isFreshRequest(request, now, maxAgeMs = 5000) {
  if (!request || !Number.isFinite(request.at)) return false;
  const age = now - request.at;
  return age >= 0 && age < maxAgeMs;
}
