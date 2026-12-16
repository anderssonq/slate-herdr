// The Archived store: spaces and agents hidden from the main sidebar lists, never closed.
// Canonical copy: lib/archive.js. Pure (no Herdr or GPUI imports), so Node tests import it. A fork of lib/archive.js of Herdsidian
// with its own key, so the two layouts keep separate lists (R129), and without endIndex, restoreIndex and stray: here the order of
// the spaces is set in one place (mods/sh-side/spaces.js). Stored as { spaces: [space id], agents: [agent address] }.

export const ARCHIVE_KEY = "slate-herdr.archived";

const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);

// A stored value -> { spaces, agents }; anything missing or mistyped reads as empty.
export function readArchive(raw) {
  const ok = raw && typeof raw === "object" && !Array.isArray(raw);
  return { spaces: ok ? strings(raw.spaces) : [], agents: ok ? strings(raw.agents) : [] };
}

// `kind`: "spaces" | "agents". A write touches its own list only; the other is re-read as stored.
export function withArchived(raw, kind, id) {
  const now = readArchive(raw);
  return now[kind].includes(id) ? now : { ...now, [kind]: [...now[kind], id] };
}

export function withoutArchived(raw, kind, id) {
  const now = readArchive(raw);
  return now[kind].includes(id) ? { ...now, [kind]: now[kind].filter((x) => x !== id) } : now;
}

// An agent is archived on its own (its address) or through its space.
export const isArchivedAgent = (store, a) => store.agents.includes(a.address) || store.spaces.includes(a.space);

// The machine in a space id or an agent address: "<machine>/<id>" away, bare on this computer (null).
export const machineOf = (id) => (id.includes("/") ? id.split("/")[0] : null);

// Drops space ids that are gone, but only on a machine whose layout is "ready" (a machine that is
// loading, away or unknown still has spaces we cannot see). Same object when nothing is dropped.
export function prunedSpaces(store, machineList, spaceList) {
  const ready = new Set((Array.isArray(machineList) ? machineList : []).filter((m) => m.layout === "ready").map((m) => m.name ?? null));
  const listed = new Set(spaceList.map((s) => s.id));
  const kept = store.spaces.filter((id) => listed.has(id) || !ready.has(machineOf(id)));
  return kept.length === store.spaces.length ? store : { ...store, spaces: kept };
}

// Drops agent addresses that ended, like prunePins: only for machines the terminals list has heard from.
export function prunedAgents(store, terminalList) {
  const heard = new Set(terminalList.map((k) => machineOf(k.address)));
  const live = new Set(terminalList.filter((k) => k.state === "live").map((k) => k.address));
  const kept = store.agents.filter((addr) => !heard.has(machineOf(addr)) || live.has(addr));
  return kept.length === store.agents.length ? store : { ...store, agents: kept };
}
