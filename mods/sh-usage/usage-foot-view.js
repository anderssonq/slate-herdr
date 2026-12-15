// The sidebar footer row (plan 2.9, SIDEBAR-SPEC 11.2): the machine, the Usage pill, Settings.
// Pure view: the caller builds the pill (usagePill) and passes the handlers.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { Button } from "./ui.js";
import { SIZE } from "./tokens.js";
import { borderOf } from "./glass.js";
import { LABELS } from "./usage-copy.js";

export const NARROW = 160; // below this the row is centered and the pill is compact
export const MACHINE = 70; // below this even the machine button is dropped
const ICON = 14;

const machineIcon = (t, machine) =>
  svg(machine ? "mods/workspace-chrome/server.svg" : "mods/sh-usage/monitor.svg").size(ICON).flex_none().text_color(t.muted);

function machineButton(t, name, label, narrow, onMachines) {
  const button = h_flex().id("usage-machines").h(24).items_center().gap(8).rounded(4).cursor_pointer()
    .hover((s) => s.bg(t.hover)).on_click((e, cx) => onMachines?.(e, cx));
  if (narrow) return button.w(24).justify_center().tooltip(label).child(machineIcon(t, name));
  return button.flex_1().min_w(0).px(4)
    .child(machineIcon(t, name))
    .child(div().min_w(0).truncate().text_size(11).text_color(t.muted).child(label));
}

function settingsButton(t, { dot, tip, onSettings }) {
  const button = Button("usage-settings", t, { icon: "mods/workspace-chrome/settings.svg", variant: "ghost", size: "sm", tip, onClick: onSettings });
  if (!dot) return button;
  return button.relative().child(div().absolute().top(3).right(3).size(5).rounded_full().bg(t.accent));
}

export function footRow(t, dark, { width, machine, updateDot, pill, onMachines, onSettings }) {
  const narrow = width < NARROW;
  const label = machine ?? LABELS.machine;
  const showMachine = !narrow || width >= MACHINE;
  const tip = showMachine ? LABELS.settings : `${LABELS.settings} (${label})`;
  const row = h_flex().id("usage-foot").h(SIZE.footer).w_full().flex_none().items_center().gap(8)
    .border_t(1).border_color(borderOf(t, dark));
  const parts = [];
  if (showMachine) parts.push(machineButton(t, machine, label, narrow, onMachines));
  if (pill) parts.push(pill);
  parts.push(settingsButton(t, { dot: updateDot, tip, onSettings }));
  return (narrow ? row.justify_center() : row.pl(16).pr(8)).children(parts);
}
