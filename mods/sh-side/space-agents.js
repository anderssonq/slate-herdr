// The agents of a space, in the Spaces list: a seal at the right of its row (the shape of the most urgent state and how
// many there are) that opens a row for each. A press on a row goes to its pane. One that needs you shows even when the
// space is closed. The names and which agents have a row are those of the Agents list (agent-rows.js); the state here counts
// the helpers, which have no row of their own.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, panes, run, shared, spaces, terminals } from "herdr";
import { labelsFor } from "./agent-labels.js";
import { CHANGED_KEY, age, agedState, agentTitle, appIcon, families, isListed, topState } from "./agent-rows.js";
import { AgentList } from "./agents.js";
import { loadArchive } from "./side-archive-view.js";

// Space id -> its agents, in the order Herdr gives them: { agent, state, title, since }. `state` counts the helpers too.
// One archived on its own is not here; `since` is null until the Agents list has seen the state it has now.
export function agentsBySpace() {
  const list = agents();
  const found = new Map();
  if (!list.length) return found;
  const store = loadArchive();
  const family = families(list, terminals(), store);
  const listed = list.filter((a) => isListed(a, family));
  const labels = labelsFor(listed, panes(), spaces());
  const changed = shared(CHANGED_KEY) ?? {};
  for (const a of listed) {
    if (store.agents.includes(a.address)) continue;
    if (!found.has(a.space)) found.set(a.space, []);
    const kept = changed[a.address];
    found.get(a.space).push({ agent: a, state: family.state(a), title: agentTitle(a, labels.get(a.address)), since: kept?.s === agedState(a.status) ? kept.at : null });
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

export function spaceAgentRow(t, { agent: a, state, title, since }, left) {
  const pic = appIcon(a.program, 14, t);
  return h_flex().id(`agent-in-space-${a.address}`).h(28).pl(left).pr(8).gap(8).rounded(7).flex_none().items_center()
    .when(a.focused, el => el.bg(t.selected)).when(!a.focused, el => el.hover(s => s.bg(t.hover))).cursor_pointer()
    .tooltip(`${a.space_name} · ${title}`)
    .on_click(() => run("pane.focus", { pane: a.pane }))
    .when(Boolean(pic), el => el.child(div().flex_none().child(pic)))
    .child(div().flex_1().min_w(0).truncate().text_color(state === "idle" && !a.focused ? t.muted : t.foreground).child(title))
    .when(since !== null, el => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(age(Date.now() - since))))
    .child(AgentList.mark(t, state, true));
}
