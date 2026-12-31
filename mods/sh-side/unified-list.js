// The one-list view of the sidebar (side-view.js): what it adds to the Spaces list (spaces.js). Each space shows its agents with
// their helpers, and the agents that need you, then the pinned ones, are also in a strip above the list that never scrolls away.
// `agentList` is the AgentList of the Spaces part: its own list is not drawn here. It keeps
// the ages, the pins and the folds, and gives the buttons and the rows of the helpers.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { focused, run } from "herdr";
import { hoverable } from "./agent-rows.js";
import { AgentList } from "./agents.js";
import { agentIcon, openAgentMenu, pinMark } from "./side-leader.js";
import { memberAge, spaceAgentRow } from "./space-agents.js";

const STRIP_ROW = 42;
const STRIP_HEAD = 26;
// The strip keeps this height at most and then scrolls, so the spaces always have room.
const STRIP_MAX = 236;

// The row of an agent and the rows of its helpers. `archived`: null, "agent" (on its own) or "space" (through its space).
export function unifiedAgentRows(t, agentList, member, left, archived = null) {
  const { agent: a, helpers, listed, isLeader } = member;
  const { folded, forced } = agentList.helperFold(a, helpers);
  const isHovered = agentList.hovered === a.address;
  const controls = [
    ...(helpers.length ? [agentList.foldButton(t, a, helpers, folded, forced)] : []),
    ...(isHovered && archived === null && !isLeader ? [agentList.pinButton(t, a)] : []),
    ...(isHovered && archived !== "space" ? [agentList.archiveControl(t, a, archived)] : []),
  ];
  const shown = focused()?.agent;
  return [hoverable(spaceAgentRow(t, member, left, { controls, hidesAge: isHovered }), agentList, a.address),
    ...(folded ? [] : helpers.map((k) => agentList.subRow(t, a.address, k, shown, listed, true).pl(left + 4)))];
}

// Whether the row of the agent, or of a helper that shows under it, is where the person is.
export function isWhereYouAre(agentList, { agent: a, helpers }) {
  const here = focused()?.agent;
  return a.focused || (Boolean(here) && !agentList.helperFold(a, helpers).folded && helpers.some((k) => k.terminal.address === here));
}

// The agents of the strip: those that need you, then the pinned ones.
export function stripMembers(members) {
  return { needs: members.filter((m) => m.state === "blocked"), pinned: members.filter((m) => m.agent.pinned && m.state !== "blocked") };
}

const contentHeight = (groups) => groups.reduce((sum, members) => sum + (members.length ? STRIP_HEAD + STRIP_ROW * members.length : 0), 0);
export const stripHeight = ({ needs, pinned }) => Math.min(contentHeight([needs, pinned]), STRIP_MAX);

// `placeOf`: the second line of a row, the space of the agent and its branch.
export function strip(t, agentList, { needs, pinned }, placeOf) {
  const groups = [["needs", "Needs you", needs], ["pinned", "Pinned", pinned]].filter(([, , members]) => members.length);
  if (!groups.length) return null;
  const rows = groups.flatMap(([id, label, members]) => [
    h_flex().id(`strip-${id}`).h(STRIP_HEAD).px(8).gap(7).flex_none().items_center().text_size(11.5).text_color(t.foreground)
      .child(div().font_medium().child(label)).child(div().text_color(t.dim).child(String(members.length))),
    ...members.map((m) => stripRow(t, agentList, m, placeOf(m.agent))),
  ]);
  return v_flex().flex_none().mx(8).mb(4).pb(4).border_b(1).border_color(t.border)
    .child(v_flex().id("sheet-strip").h(stripHeight({ needs, pinned }))
      .when(contentHeight([needs, pinned]) > STRIP_MAX, (el) => el.overflow_y_scrollbar().mode("hover")).children(rows));
}

function stripRow(t, agentList, member, where) {
  const { agent: a, state, title, isLeader } = member;
  const key = `strip-${a.address}`;
  const isHovered = agentList.hovered === key;
  const pic = agentIcon(t, a, 14, isLeader);
  const age = memberAge(member);
  return hoverable(h_flex().id(key).h(STRIP_ROW).px(8).gap(8).rounded(7).flex_none().items_center()
    .when(a.focused, (el) => el.bg(t.selected)).when(!a.focused, (el) => el.hover((s) => s.bg(t.hover))).cursor_pointer()
    .tooltip(`${title} · ${where}${isLeader ? " · Leader" : ""}`)
    .on_click(() => run("pane.focus", { pane: a.pane })).on_mouse_down("right", openAgentMenu(a)), agentList, key)
    .when(Boolean(pic), (el) => el.child(pic))
    .child(v_flex().flex_1().min_w(0)
      .child(div().truncate().text_color(t.foreground).when(isLeader, (el) => el.font_semibold()).child(title))
      .child(div().truncate().text_size(11.5).text_color(t.dim).child(where)))
    .when(isHovered && !isLeader, (el) => el.child(agentList.pinButton(t, a, key)))
    .when(a.pinned && !isLeader && !isHovered, (el) => el.child(pinMark(t)))
    .when((!isHovered || isLeader) && age !== null, (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(age)))
    .child(AgentList.mark(t, state, true));
}
