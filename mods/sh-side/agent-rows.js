// What the Agents list (agents.js) and the agents of a space (space-agents.js) share, so both say the same: which agents have
// a row, their names, their states and their ages. In the shipped sheet-side this is part of agents.js.

import { image, svg } from "gpui-kit";
import { helpersIn } from "./agent-labels.js";

const rank = { blocked: 4, done: 3, working: 2, idle: 1 };
export const urgency = status => rank[status] ?? 0;
export const topState = states => states.reduce((top, next) => urgency(next) > urgency(top) ? next : top, null);

// shared() key: agent address -> { s: state, at: when it got it }. The AgentList of the view that shows writes it:
// localStorage belongs to one part of the mod, so the other part cannot read it.
export const CHANGED_KEY = "slate-herdr.agentsChanged";
// The state an age is kept for: Done and Idle are one.
export const agedState = status => status === "done" ? "idle" : status;

export function age(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

// What a view keeps of the ages it draws, from their start times: { at, label } each. Its timer draws again only when one reads differently now.
export const agesOf = (starts) => {
  const now = Date.now();
  return starts.filter(Number.isFinite).map(at => ({ at, label: age(now - at) }));
};
export const haveAged = (ages) => {
  const now = Date.now();
  return ages.some(({ at, label }) => age(now - at) !== label);
};

// `owner.hovered` is `key` while the pointer is on the row. Only a change draws: the leave of a row can come after the enter of the next.
export const hoverable = (el, owner, key) => el.on_hover((over, cx) => {
  if (over === (owner.hovered === key)) return;
  owner.hovered = over ? key : null;
  cx.notify();
});

export function appIcon(program, size, t) {
  if (!program?.icon) return null;
  return program.tint
    ? svg(program.icon).size(size).flex_none().text_color(t.foreground)
    : image(program.icon).size(size).flex_none();
}

// The name of an agent where its space is already said.
export const agentTitle = (a, { label, detail }) => detail ?? (/^\d+$/.test(label) ? a.program?.name || label : label);

// The agents and the live terminals below them: `all`; `helpers` (address -> its rows, at any depth), `nested` (the addresses
// drawn under another agent) and `state` (the most urgent state of an agent and its helpers).
export function families(list, all, store) {
  const listed = new Map(list.map(a => [a.address, a.status]));
  const below = new Map();
  for (const k of all) {
    if (!k.parent || k.state !== "live") continue;
    if (listed.has(k.address) && store.agents.includes(k.address)) continue; // archived on its own: a row in Archived, not a helper
    if (!below.has(k.parent)) below.set(k.parent, []);
    below.get(k.parent).push(k);
  }
  const tree = (parent, lead = []) => {
    const members = below.get(parent) ?? [];
    return members.flatMap((k, i) => {
      const last = i === members.length - 1;
      const status = listed.get(k.address) ?? (k.status === "error" ? "blocked" : k.status === "done" ? "idle" : k.status);
      return [{ terminal: k, status, lines: [...lead, last ? "└" : "├"] }, ...tree(k.address, [...lead, last ? "" : "│"])];
    });
  };
  const helpers = new Map(list.map(a => [a.address, tree(a.address)]));
  const state = a => topState([a.status, ...helpers.get(a.address).map(k => k.status === "done" ? "idle" : k.status)]);
  return { all, listed, helpers, nested: helpersIn({ agents: list, terminals: all, store }), state };
}

// An agent with a row of its own; the others are drawn under their parent.
export const isListed = (a, { nested }) => a.pinned || !nested.has(a.address);
