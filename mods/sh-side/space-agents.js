// The agents of a space, in the Spaces list: a seal at the right of its row (the shape of the most urgent state and how
// many there are) that opens a row for each. A press on a row goes to its pane. One that needs you shows even when the
// space is closed. The names and which agents have a row are those of the Agents list (agent-rows.js); the state here counts
// the helpers, which have a row of their own only in the one-list view (unified-list.js).

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, panes, run, shared, spaces, terminals } from "herdr";
import { labelsFor } from "./agent-labels.js";
import { CHANGED_KEY, age, agedState, agentTitle, families, isListed, topState } from "./agent-rows.js";
import { AgentList } from "./agents.js";
import { loadArchive } from "./side-archive-view.js";
import { agentIcon, leadersIn, openAgentMenu, pinMark } from "./side-leader.js";

function freshSource() {
  const list = agents(), store = loadArchive();
  return { list, store, family: families(list, terminals(), store), changed: shared(CHANGED_KEY) ?? {} };
}

// The agents with a row of their own, in the order Herdr gives them: { agent, state, title, since, isAway, isLeader, helpers, listed }.
// `state` counts the helpers too; `isAway`: archived on its own; `since` is null until the view that keeps the ages has seen the state it has now.
// `source`: what AgentList.read() gives, for the view that keeps the ages itself.
export function agentMembers(source = freshSource()) {
  const { list, store, family, changed } = source;
  if (!list.length) return [];
  const listed = list.filter((a) => isListed(a, family));
  const labels = labelsFor(listed, panes(), spaces()), leaders = leadersIn(family.all);
  return listed.map((a) => {
    const kept = changed[a.address];
    return { agent: a, state: family.state(a), title: agentTitle(a, labels.get(a.address)), since: kept?.s === agedState(a.status) ? kept.at : null,
      isAway: store.agents.includes(a.address), isLeader: leaders.has(a.address), helpers: family.helpers.get(a.address), listed: family.listed };
  });
}

// Space id -> its members, without those archived on their own.
export function bySpace(members) {
  const found = new Map();
  for (const m of members) {
    if (m.isAway) continue;
    if (!found.has(m.agent.space)) found.set(m.agent.space, []);
    found.get(m.agent.space).push(m);
  }
  return found;
}

export const stateOf = (members) => topState(members.map((m) => m.state));

// The rows drawn under the space: all when it is open, else only those that need you.
export const shownAgents = (members, open) => (open ? members : members.filter((m) => m.state === "blocked"));

// The press must not select or drag the space, so it stops here. The release goes on: a space can be dropped on the seal.
export function agentsSeal(t, id, members, open, toggle) {
  const state = stateOf(members);
  const count = `${members.length} ${members.length === 1 ? "agent" : "agents"}`;
  return h_flex().id(`agents-of-${id}`).h(22).min_w(32).px(5).gap(4).flex_none().items_center().justify_center().rounded(5)
    .text_size(11.5).text_color(state === "idle" || open ? t.dim : t.foreground).cursor_pointer()
    .hover(s => s.bg(t.hover).text_color(t.foreground))
    .tooltip(`${open ? "Hide" : "Show"} ${count}`)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation();
      toggle();
      cx.notify();
    })
    .when(open, el => el.child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none()))
    .when(!open, el => el.child(AgentList.mark(t, state, true, state === "idle" ? t.dim : t.foreground)).child(String(members.length)));
}

export const memberAge = ({ since }) => (since === null ? null : age(Date.now() - since));

const LEG = 1.5; // the width of a line, as in the rows of the helpers
// The lines from the mark of a space to its agents, in the color of the space. `groups`: the rows of each agent, its own first and then
// those of its helpers. `x`: the middle of the mark; `reach`: from there to the icon of an agent. -> all the rows.
export function withLegs(groups, { color, x, reach }) {
  const line = () => div().absolute().left(x).top(0);
  return groups.flatMap((rows, i) => rows.map((row, j) => row.relative()
    .when(i < groups.length - 1, el => el.child(line().bottom(0).w(LEG).bg(color)))
    .when(j === 0, el => el.child(line().w(reach).h(14).border_l(LEG).border_b(LEG).border_color(color).rounded_bl(6)))));
}

// `controls`: what the one-list view puts before the age (unified-list.js).
export function spaceAgentRow(t, member, left, { controls = [], hidesAge = false } = {}) {
  const { agent: a, state, title, isLeader } = member;
  const since = hidesAge ? null : memberAge(member);
  const pic = agentIcon(t, a, 14, isLeader);
  return h_flex().id(`agent-in-space-${a.address}`).h(28).pl(left).pr(8).gap(8).rounded(7).flex_none().items_center()
    .when(a.focused, el => el.bg(t.selected)).when(!a.focused, el => el.hover(s => s.bg(t.hover))).cursor_pointer()
    .tooltip(`${a.space_name} · ${title}${isLeader ? " · Leader" : ""}`)
    .on_click(() => run("pane.focus", { pane: a.pane })).on_mouse_down("right", openAgentMenu(a))
    .when(Boolean(pic), el => el.child(pic))
    .child(div().flex_1().min_w(0).truncate().text_color(state === "idle" && !a.focused && !isLeader ? t.muted : t.foreground).when(isLeader, el => el.font_semibold()).child(title))
    .children(controls)
    .when(a.pinned && !isLeader && !hidesAge, el => el.child(pinMark(t)))
    .when(since !== null, el => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(since)))
    .child(AgentList.mark(t, state, true));
}
