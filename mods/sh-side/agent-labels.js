// The name of an agent: the sidebar draws it and the palette searches it, so both must read the same.
// Canonical copy: lib/agent-labels.js. Pure (no Herdr or GPUI imports). The rules are those of the sheet-side mod shipped with Herdr.
// agents, terminals, panes and spaces are what Herdr's functions of that name give; store = readArchive(...) of archive.js.

const clean = s => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

// The agents that have a row of their own -> Map(address -> { label, detail, key }); detail is null when the label is only a tab number.
export function labelsFor(list, panes, spaces) {
  const leads = new Map();
  for (const pane of panes) {
    if (!pane.terminal) continue;
    const lead = leads.get(pane.tab);
    if (!lead || (!lead.program?.agent && (pane.program?.agent || (!lead.focused && pane.focused)))) leads.set(pane.tab, pane);
  }
  const tabs = new Map(spaces.flatMap(s => s.tabs).map(tab => [tab.id, tab]));
  const counts = new Map();
  for (const a of list) counts.set(a.tab, (counts.get(a.tab) ?? 0) + 1);
  const labels = new Map();
  const seen = new Map();
  for (const a of list) {
    const tab = tabs.get(a.tab);
    const many = counts.get(a.tab) > 1;
    const lead = many ? a : leads.get(a.tab);
    const program = lead?.program?.name;
    const live = clean(lead?.title);
    const path = /^[~/]|^[A-Za-z]:\\/.test((lead?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
    const telling = live && live !== (lead?.terminal ?? lead?.address) && live !== program && !path && !live.includes("@") && live.toLowerCase() !== lead?.program?.key;
    const label = tab ? ((tab.name === program || !tab.named || many) && telling ? live : tab.name) : a.title || a.program?.name || "";
    const detail = /^\d+$/.test(label) ? null : label;
    const key = JSON.stringify([a.space_name, detail]);
    seen.set(key, (seen.get(key) ?? 0) + 1);
    labels.set(a.address, { label, detail, key });
  }
  for (const entry of labels.values()) {
    if (entry.detail === null && seen.get(entry.key) > 1) entry.detail = entry.label;
  }
  return labels;
}

// The addresses drawn under an agent: live terminals below it, at any depth. One archived on its own is a row, not a helper.
export function helpersIn({ agents, terminals, store }) {
  const alone = new Set(agents.map((a) => a.address).filter((address) => store.agents.includes(address)));
  const below = new Map();
  for (const k of terminals) {
    if (k.parent && k.state === "live" && !alone.has(k.address)) below.set(k.parent, [...(below.get(k.parent) ?? []), k.address]);
  }
  const found = new Set();
  const queue = agents.map((a) => a.address);
  for (const address of queue) {
    for (const child of below.get(address) ?? []) {
      if (!found.has(child)) { found.add(child); queue.push(child); }
    }
  }
  return found;
}

export const helperName = (k) => k.name || k.template || k.program?.name || k.address;

// The name of every agent as the sidebar shows it: Map(address -> name).
export function sidebarNames({ agents, terminals, panes, spaces, store }) {
  const helpers = helpersIn({ agents, terminals, store });
  const rows = agents.filter((a) => a.pinned || !helpers.has(a.address));
  const names = new Map([...labelsFor(rows, panes, spaces)].map(([address, { label }]) => [address, label]));
  for (const k of terminals) if (helpers.has(k.address) && !names.has(k.address)) names.set(k.address, helperName(k));
  return names;
}
