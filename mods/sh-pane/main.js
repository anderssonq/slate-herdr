// The header of a terminal pane: the program, the folder and the state, a soft light on the top edge while its agent works, and buttons
// to its subagents and its changes. A modified clone of the shipped sheet-pane (Apache-2.0; see NOTICE). One copy per pane.
import { View, div, svg, image, Background, PathBuilder } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, exec, hc, home, layout, panes, props, readTextFile, run, shared, spaces, theme, window as win } from "herdr";
import { changedIn, statusArgs } from "./badge.js";
import { REPOS_KEY, reposFor } from "./repos.js";
import { animated } from "./motion.js";
import { chipsOf, folderLabel, nameOf, readable } from "./pane-model.js";
import { panelState, routeModule } from "./panel.js";
import { RAIL_MS, countWorking, oneReader, showCommands } from "./subagents.js";
import { alpha } from "./tokens.js";

const WIDE = 520; // px of header from which the buttons have words
const ROOM = 300; // px from which they fit beside the split, zoom and close buttons
const SETTLE_MS = 250; // a folder must stay this long before it is read: a script can walk through many
// The subagents of a pane at rest (its agent does not work and no subagent does) are read every third round of RAIL_MS.
const REST_MS = 14000; // under three rounds
const AT_REST = ["idle", "done", "blocked"]; // a state that is not known is not rest
const levelOf = (width) => (width >= WIDE ? 2 : width >= ROOM ? 1 : 0);
// The light: soft and still, or, with the option "Animations" on, it breathes from dim to soft and back. FADE is how long it takes to come and to leave.
const EDGE = 8; // the corner radius of the pane in the layout: the light starts where the corner ends
const GLOW = 0.5;
const BREATH = { from: 0.08, to: 0.75, period: 3000 };
const FADE = 700;
const FULL = [[0, 0], ["100%", 0], ["100%", "100%"], [0, "100%"]];

const glow = (from, to) => globalThis.window.paint_path(PathBuilder.fill().add_polygon(FULL).build(), Background.linear_gradient(90, from, to)).h_full().flex_1();

// The number of changed files by folder, shared by every pane: panes of one folder ask git once. A busy answer that never came (its pane
// closed) is asked again after STUCK_MS.
const GIT_MS = 9000; // under two rounds of RAIL_MS, so git runs every 10 s
const STUCK_MS = 30000;
const answers = new Map();
const groups = new Map(); // folder -> the repos in it: the shared list is only about the focused folder
const crowded = new Set(); // folders with too many untracked files (badge.js)

function changesOf(cwd) {
  const now = Date.now(), roots = reposFor(shared(REPOS_KEY), cwd);
  if (roots) groups.set(cwd, roots);
  else if (shared(REPOS_KEY)?.cwd === cwd) groups.delete(cwd); // the folder became a repo, or has none any more
  for (const [key, a] of answers) if (now - a.at >= (a.busy ? STUCK_MS : GIT_MS)) answers.delete(key);
  const known = answers.get(cwd);
  if (known) return known.promise;
  const answer = { at: now, busy: true, promise: null };
  answer.promise = changedIn(groups.get(cwd) ?? [cwd], crowded, async (root, mode) => {
    const out = await exec("git", statusArgs(root, mode), { cwd: root });
    return out.code === 0 ? out.stdout : "";
  }).finally(() => { answer.busy = false; answer.at = Date.now(); });
  answers.set(cwd, answer);
  return answer.promise;
}

export default class Pane extends View {
  init(_props, cx) {
    this.hovered = false;
    this.width = 0;
    this.subagents = 0;
    this.changes = 0;
    this.cwd = null; // the folder and the terminal that the numbers are about
    this.terminal = null;
    this.ticket = 0;
    this.reader = oneReader({ hc, exec, readTextFile, home });
    this.calm = { reads: 0, at: 0 }; // the reads in a row that found the pane at rest, and when the last one started
    this.chips = []; // the buttons of the last draw
    this.light = { working: false, drawn: false, lit: false };
    cx.spawn(async (cx) => {
      for (;;) {
        await cx.sleep(RAIL_MS); // the first read comes from the first render, with the folder
        cx.spawn((cx) => this.read(cx)); // not awaited: a slow git must not hold the next round
      }
    });
  }

  me() {
    const id = props()?.pane;
    return panes().find((p) => p.pane === id);
  }

  onScreen(p) {
    return !checking() && Boolean(win()?.visible) && readable(p, spaces());
  }

  // The two reads do not wait for each other: git can be slow in a big folder. Only the subagents go through the reader: git has its own
  // limit by folder, and an answer that never comes must not stop the next ones. `cx` must be a long-lived one.
  read(cx) {
    return Promise.all([this.reader.once(() => this.readSubagents(cx)), this.readChanges(cx)]);
  }

  async readSubagents(cx) {
    const p = this.me();
    if (!this.onScreen(p)) return;
    const { terminal } = p, rest = AT_REST.includes(p.status), at = Date.now(), age = at - this.calm.at;
    // Two reads in a row, not one: the first can use an answer from before the agent stopped, with a subagent missing.
    if (rest && this.calm.reads > 1 && age >= 0 && age < REST_MS) return;
    const ticket = ++this.ticket;
    const snap = await this.reader.snapshot({ target: terminal ? { terminal } : null, pane: p, remote: false });
    if (ticket !== this.ticket || snap.kind === "failed" || this.me()?.terminal !== terminal) return;
    const busy = !rest || (snap.kind === "ok" && snap.rows.some((r) => r.state === "working"));
    this.calm = { reads: busy ? 0 : this.calm.reads + 1, at };
    const n = snap.kind === "ok" ? countWorking(snap.rows) : 0;
    if (n !== this.subagents) { this.subagents = n; cx.notify(); }
  }

  async readChanges(cx) {
    const p = this.me();
    if (!this.onScreen(p)) return;
    const { cwd } = p;
    const n = cwd ? await changesOf(cwd) : 0;
    if (this.me()?.cwd === cwd && n !== this.changes) { this.changes = n; cx.notify(); }
  }

  // The light fades in and out: it is drawn dark first and lit on the next turn, and stays drawn until it has left.
  follow(working, cx) {
    if (working === this.light.working) return;
    const light = this.light = { working, drawn: working || this.light.drawn, lit: working ? this.light.lit : false };
    cx.spawn(async (cx) => {
      await cx.sleep(working ? 30 : FADE);
      if (this.light !== light) return;
      if (working) light.lit = true;
      else light.drawn = false;
      cx.notify();
    });
  }

  lightLine(t) {
    const ink = t.foreground;
    const line = div().size_full().flex().child(glow(alpha(ink, 0), ink)).child(glow(ink, alpha(ink, 0)));
    return div().absolute().top(0).left(EDGE).right(EDGE).h(2).opacity(this.light.lit ? 1 : 0).transition("opacity", FADE)
      .child(animated() ? line.loop("opacity", BREATH) : line.opacity(GLOW));
  }

  // Focus the pane first: the modules follow the focused pane.
  show(module, pane) {
    run("pane.focus", { pane });
    for (const [name, args] of showCommands(panelState(layout()), module, routeModule)) run(name, args);
  }

  chip(t, pane, { module, text, tip }) {
    return h_flex().id(`ph-${module}-${pane}`).flex_none().h(20).px(7).gap(5).items_center().rounded(6).border(1).border_color(t.border)
      .text_size(11).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip)
      .on_click((_e, cx) => { cx.stop_propagation(); this.show(module, pane); })
      .child(svg(`mods/sh-pane/${module}.svg`).size(12).flex_none()).child(text);
  }

  button(t, id, icon, command, args) {
    return div().id(id).p(3).rounded(4).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); run(command, args); })
      .child(svg(`mods/pane/${icon}.svg`).size(14));
  }

  render(cx) {
    const p = this.me();
    if (!p) return div();
    const t = theme();
    const { pane, status, program } = p;
    this.follow(status === "working", cx);
    // Another folder or terminal: its number is not known yet.
    if (p.cwd !== this.cwd || p.terminal !== this.terminal) {
      if (p.cwd !== this.cwd) this.changes = 0;
      if (p.terminal !== this.terminal) this.subagents = 0;
      this.cwd = p.cwd;
      this.terminal = p.terminal;
      this.calm = { reads: 0, at: 0 };
      cx.spawn(async (cx) => {
        await cx.sleep(SETTLE_MS);
        if (p.cwd === this.cwd && p.terminal === this.terminal) await this.read(cx);
      });
    }
    const ink = p.focused ? t.foreground : t.dim;
    const pic = !program?.icon ? null : program.tint ? svg(program.icon).size(14).flex_none().text_color(ink) : image(program.icon).size(14).flex_none();
    const level = levelOf(this.width);
    const now = level > 0 ? chipsOf({ subagents: this.subagents, changes: this.changes, wide: level === 2 }) : [];
    // While the pointer is on the header the same buttons stay, with fresh numbers: none comes or goes, so Close never moves under a press.
    const chips = this.chips = !this.hovered || level === 0 ? now : this.chips.map((c) => now.find((n) => n.module === c.module) ?? c);
    // Working has no mark here: the light says it. The others leave a narrow header to the buttons while the pointer is on it.
    const state = level === 2 || !this.hovered;
    return h_flex().id(`pane-head-${pane}`).relative().size_full().px(14).gap(8).items_center().text_size(12.5)
      .on_size_change((size, cx) => {
        const was = levelOf(this.width);
        this.width = size.width;
        if (was !== levelOf(size.width)) cx.notify();
      })
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_click(() => run("pane.focus", { pane }))
      .when(this.light.drawn, (el) => el.child(this.lightLine(t)))
      .when(Boolean(pic), (el) => el.child(div().flex_none().opacity(p.focused ? 1 : 0.6).child(pic)))
      .child(div().min_w(0).truncate().max_w(260).font_medium().text_color(p.focused ? t.foreground : t.muted).child(nameOf(p)))
      .when(p.zoomed, (el) => el.child(h_flex().id(`ph-zoomed-${pane}`).flex_none().h(20).px(7).gap(5).items_center().rounded(6)
        .bg(alpha(t.accent, 0.14)).text_size(11).font_medium().text_color(t.accent).cursor_pointer()
        .hover((s) => s.bg(alpha(t.accent, 0.22))).tooltip("Show all panes")
        .on_click((_e, cx) => { cx.stop_propagation(); run("pane.zoom", { pane }); })
        .child(svg("mods/pane/unzoom.svg").size(12))
        .child(`Zoomed · ${panes().filter((o) => o.tab === p.tab).length} panes`)))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(folderLabel(p, home())))
      .when(state && status === "blocked", (el) => el.child(h_flex().flex_none().px(6).h(18).items_center().rounded(5).bg(alpha(t.blocked, 0.15))
        .text_size(10.5).font_semibold().text_color(t.blocked).child("Needs you")))
      .when(state && status === "done", (el) => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
      .when(this.hovered, (el) => el
        .child(this.button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
        .child(this.button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
        .child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
        .child(this.button(t, `ph-x-${pane}`, "close", "pane.close", { pane })))
      // Last, at the right edge: what comes and goes is at their left, so they stay under the pointer and a press never lands on Close.
      .children(chips.map((c) => this.chip(t, pane, c)));
  }
}
