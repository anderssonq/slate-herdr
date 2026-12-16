// The palette as data: the spaces and the agents as entries next to the commands, the match and the order. Pure: main.js gives it what
// Herdr says and draws the rows. An entry is { id, name, args, group, title, words }; a place also has kind, note and archived.
import { isArchivedAgent } from "./archive.js";

const STATUS = { working: "Working", blocked: "Needs you", done: "Done", idle: "Idle" };
const GROUPS = ["Tab", "Pane", "Space", "Layout", "Terminal", "Agent", "Window", "Mod", "App"];
const RECENT = 5;
// What a match outside the title costs, as in Herdr's palette.
const FAR = 4;

const join = (parts) => parts.filter(Boolean).join(" · ");
// Open ones first; the sort is stable, so each half keeps its order.
const archivedLast = (list) => [...list].sort((a, b) => a.archived - b.archived);

// names = sidebarNames(...) of agent-labels.js; store = readArchive(...) of archive.js.
export function placeEntries({ spaces, agents, names, store }) {
  const spaceRows = spaces.map((s) => {
    const archived = store.spaces.includes(s.id);
    return { kind: "space", id: `space:${s.id}`, name: "space.select", args: { id: s.id }, group: "Space", title: s.name, words: "",
      note: join([s.branch, s.machine, archived && "Archived"]), archived };
  });
  const titleOf = (a) => {
    const label = names.get(a.address) ?? "";
    return /^\d*$/.test(label) ? a.program?.name || label || "Agent" : label;
  };
  // Agents that read the same in one space also show their tab; in one tab, their pane.
  const alike = (a, b) => a.space === b.space && titleOf(a) === titleOf(b);
  const whereOf = (a) => {
    const twins = agents.filter((b) => alike(a, b));
    if (twins.length < 2) return null;
    const here = twins.filter((b) => b.tab === a.tab);
    return join([`tab ${a.tab_index}`, here.length > 1 && (a.pane_name || `pane ${here.indexOf(a) + 1}`)]);
  };
  const agentRows = agents.map((a) => {
    const archived = isArchivedAgent(store, a);
    return { kind: "agent", id: `agent:${a.address}`, name: "pane.focus", args: { pane: a.pane }, group: "Agent", title: titleOf(a), words: a.program?.name ?? "",
      note: join([a.space_name, whereOf(a), archived ? "Archived" : STATUS[a.status]]), archived, program: a.program };
  });
  return [...archivedLast(spaceRows), ...archivedLast(agentRows)];
}

// One entry per drawn character, with no accents and no capitals, so a hit is the index of that character.
const fold = (text) => [...text].map((ch) => ch.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase());

// The letters of `q` in order from `from`: word starts and runs score higher.
function scan(q, chars, from) {
  let score = 0;
  let at = from;
  let run = 0;
  const hits = [];
  for (const ch of q) {
    const i = chars.indexOf(ch, at);
    if (i < 0) return null;
    const start = i === 0 || /[\s:.\-_/]/.test(chars[i - 1]);
    run = i === at && hits.length ? run + 1 : 0;
    score += 1 + (start ? 6 : 0) + run * 3 - Math.min(hits.length ? i - at : i, 6) * 0.3;
    hits.push(i);
    at = i + 1;
  }
  return { score: score - chars.length * 0.02, hits };
}

// The best match of `query` in `text` ({ score, hits }) or null. Every place where the first letter stands is tried.
export function match(query, text) {
  const q = fold(query.replace(/\s+/g, "")).filter(Boolean);
  const chars = fold(text);
  if (!q.length) return null;
  let best = null;
  for (let i = chars.indexOf(q[0]); i >= 0; i = chars.indexOf(q[0], i + 1)) {
    const got = scan(q, chars, i);
    if (!got) break;
    if (!best || got.score > best.score) best = got;
  }
  return best;
}

// Outside its title a place needs every word as typed: letters spread over a branch, a state and a name would match anything.
function far(query, e) {
  if (!e.kind) return match(query, `${e.group} ${e.title} ${e.name} ${e.words}`);
  const text = `${e.title} ${e.note} ${e.words} ${e.group}`;
  const plain = fold(text).join("");
  return query.split(/\s+/).every((word) => plain.includes(fold(word).join(""))) ? match(query.split(/\s+/)[0], text) : null;
}

// -> [{ e, head, hits }]: grouped with no query (`head` is the group title), ranked while typing.
export function rowsOf({ query, places, commands, recent }) {
  const q = query.trim();
  if (!q) {
    const last = recent.map((id) => commands.find((e) => e.id === id)).filter(Boolean).slice(0, RECENT);
    const rest = commands.filter((e) => !last.includes(e));
    const ordered = [...GROUPS.flatMap((g) => rest.filter((e) => e.group === g)), ...rest.filter((e) => !GROUPS.includes(e.group))];
    return [
      ...last.map((e) => ({ e, head: "Recent" })),
      ...places.map((e) => ({ e, head: e.kind === "space" ? "Spaces" : "Agents" })),
      ...ordered.map((e) => ({ e, head: e.group })),
    ];
  }
  const age = (e) => { const i = recent.indexOf(e.id); return i < 0 ? recent.length : i; };
  return [...places, ...commands]
    .map((e) => {
      const title = match(q, e.title);
      if (title) return { e, score: title.score, hits: title.hits };
      const more = far(q, e);
      return more && { e, score: more.score - FAR, hits: [] };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score || Boolean(b.e.kind) - Boolean(a.e.kind) || age(a.e) - age(b.e));
}
