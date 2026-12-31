// The leader of a space: the agent a person chose to lead the others. The mark is a label of its terminal in herdr-core, like the
// pin. Agents find it with `hc ls --json --label slate.leader=1` (a plain `hc ls` does not print labels). A space has one leader, and it
// is always pinned: only an agent that does not lead can be unpinned. Archiving a leader ends its role.
// Also the small marks of a row: the hat on the icon of the leader and the pin of an agent that is only pinned.

import { div, svg } from "gpui-kit";
import { hc, notify, openOverlay, terminals } from "herdr";
import { appIcon } from "./agent-rows.js";
import { machineOf } from "./archive.js";

const LEADER_LABEL = "slate.leader";
export const PIN_LABEL = "herdr.pinned";
export const HAT = "mods/sh-side/hat.svg";

export const leadersIn = (all) => new Set(all.filter((k) => k.state === "live" && k.labels?.[LEADER_LABEL] === "1").map((k) => k.address));

// `labels`: { name: on }. One call sets them all. -> whether the core took it.
async function writeLabels(address, labels) {
  try {
    return (await hc(["label", address, ...Object.entries(labels).map(([name, on]) => `${name}=${on ? "1" : ""}`)])).code === 0;
  } catch { return false; }
}

// The new leader first: when that fails, the space keeps the one it has.
export async function setLeader(agent, on) {
  const done = await writeLabels(agent.address, on ? { [LEADER_LABEL]: true, [PIN_LABEL]: true } : { [LEADER_LABEL]: false });
  if (!done) {
    notify({ title: on ? "Cannot mark the leader" : "Cannot remove the leader", body: "herdr-core did not take the change.", level: "warning" });
    return;
  }
  if (!on) return;
  // By the space label of the terminals, not by agents(): a leader that quit left its mark, and would lead again when it starts. The
  // label has no machine in front, as agent.space has.
  const machine = machineOf(agent.address), space = machine ? agent.space.slice(machine.length + 1) : agent.space;
  const all = terminals(), leaders = leadersIn(all);
  const old = all.filter((k) => leaders.has(k.address) && k.address !== agent.address && machineOf(k.address) === machine && k.labels["herdr.space"] === space).map((k) => k.address);
  const left = await Promise.all(old.map((address) => writeLabels(address, { [LEADER_LABEL]: false })));
  if (left.includes(false)) notify({ title: "This space has two leaders", body: "herdr-core did not take the mark off the old one.", level: "warning" });
}

export async function setPin(address, on) {
  if (!(await writeLabels(address, { [PIN_LABEL]: on }))) notify({ title: on ? "Cannot pin the agent" : "Cannot unpin the agent", body: "herdr-core did not take the change.", level: "warning" });
}

// Off the pin and off the lead, when an agent is archived.
export async function unmark(agent) {
  const leads = leadersIn(terminals()).has(agent.address);
  if (!leads && !agent.pinned) return;
  if (!(await writeLabels(agent.address, { ...(leads ? { [LEADER_LABEL]: false } : {}), [PIN_LABEL]: false }))) notify({ title: "The agent is still pinned", body: "herdr-core did not take the change.", level: "warning" });
}

export const openAgentMenu = (a) => () => openOverlay({ mod: "sh-side", kind: "popup", width: 216, height: 120, props: { menu: "agent", agent: a.address } });

// The icon of an agent, with a hat when it leads; null when there is nothing to draw.
export function agentIcon(t, a, size, isLeader) {
  const pic = appIcon(a.program, size, t);
  if (!isLeader) return pic && div().flex_none().child(pic);
  const hat = svg(HAT).size(12).flex_none().text_color(t.foreground);
  return pic ? div().relative().flex_none().child(pic).child(div().absolute().top(-9).left((size - 12) / 2).child(hat)) : div().flex_none().child(hat);
}

export const pinMark = (t) => svg("mods/workspace-chrome/pin.svg").size(10).flex_none().text_color(t.dim);
