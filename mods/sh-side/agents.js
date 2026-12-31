import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, machines, terminals, panes, focused, spaces, hc, run, shared, setShared, setAgentOrder, window, layoutOptions } from "herdr";
import { ARCHIVE_KEY, isArchivedAgent, machineOf, prunedAgents } from "./archive.js";
import { helperName, labelsFor } from "./agent-labels.js";
import { CHANGED_KEY, age, agedState, agentTitle, agesOf, appIcon, families, haveAged, hoverable, isListed, topState, urgency } from "./agent-rows.js";
import { workingMark } from "./motion.js";
import { archive, archiveButton, archivedHeader, loadArchive, restore } from "./side-archive-view.js";
import { PIN_LABEL, agentIcon, leadersIn, openAgentMenu, pinMark, setLeader } from "./side-leader.js";
import { isUnified } from "./side-view.js";

const sections = { blocked: "Needs you", done: "Done", working: "Working", idle: "Idle" };
export const groupedBySpace = () => shared("agents.sort") === "grouped";

// A shape in the text color (or in `color`), plus the status word when there is room (AC-LSB-4): pulse, triangle, check, pause.
const shapes = { working: "mods/sh-side/working.svg", blocked: "mods/sh-side/triangle.svg", done: "mods/sh-side/check.svg", idle: "mods/sh-side/pause.svg" };
const words = { working: "Working", blocked: "Needs you", done: "Done", idle: "Idle" };
function mark(t, status, compact = false, color = t.foreground) {
  const slot = h_flex().flex_none().gap(4).items_center().justify_center().text_color(color);
  if (!shapes[status]) return slot.w(14);
  const shape = status === "working" ? workingMark(shapes.working, "mods/sh-side/turning.svg") : svg(shapes[status]);
  slot.child(shape.size(12).flex_none());
  return compact ? slot.w(14) : slot.child(div().text_size(10.5).font_semibold().child(words[status]));
}

const spaceMark = fill => div().size(8).rounded(2).flex_none().bg(fill);

// Agent address -> helpers folded (true) or shown (false), as the person last chose. Read fresh
// each time: several copies of this mod share the store, and none may write over another's click.
function helperChoices() {
  try {
    const value = JSON.parse(localStorage.getItem("helpers.folded") ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
const saveHelperChoices = choices => localStorage.setItem("helpers.folded", JSON.stringify(choices));

export class AgentList {
  static mark = mark; // for the Spaces list: the exports of this file stay those of the shipped one

  // `unified`: this is the list of the one-list view, else that of the Agents block. Only the one in use works on its timer.
  constructor(cx, persist, unified = false) {
    this.persist = persist;
    this.ages = []; // the ages the last rows() drew (agesOf); the one-list view keeps its own (spaces.js)
    this.idleOpen = localStorage.getItem("idle.open") === "true";
    this.folded = new Set();
    this.archivedOpen = false; // the Archived section: folded at each start
    this.counted = []; // the agents the last rows() drew outside Archived, helpers too
    this.pendingPins = new Map();
    this.writingPins = new Set();
    this.restoringPins = new Set();
    try { this.changed = JSON.parse(localStorage.getItem("agents.changed") ?? "{}"); }
    catch { this.changed = {}; }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};

    if (persist) cx.timer.every(30000, cx => {
      if (!window()?.visible || isUnified() !== unified) return;
      this.forgetEnded();
      if (haveAged(this.ages)) cx.notify();
    });
  }

  // Herdr does not say what terminals() lists for a machine that is away, so only a ready one is asked.
  forgetEnded() {
    const ready = new Set(machines().filter(m => m.layout === "ready").map(m => m.name ?? null));
    const stored = loadArchive(), kept = prunedAgents(stored, terminals().filter(k => ready.has(machineOf(k.address))));
    if (kept !== stored) setShared(ARCHIVE_KEY, kept);
  }

  archive(agent, cx) {
    archive("agents", agent.address);
    if (leadersIn(terminals()).has(agent.address)) setLeader(agent, false);
    if (agent.pinned) this.writePin(agent.address, false, cx);
  }

  restorePins(all) {
    const stored = localStorage.getItem("agents.pendingPins");
    if (!stored) return;
    let pins;
    try { pins = JSON.parse(stored); } catch { return; }
    if (!Array.isArray(pins) || !pins.length) return;

    const live = new Map(all.filter(terminal => terminal.state === "live").map(terminal => [terminal.address, terminal]));
    // The core's label is the confirmation, even if the write was sent earlier.
    const pending = pins.filter(address => {
      if (typeof address !== "string" || !address) return false;
      const terminal = live.get(address);
      if (!terminal || terminal.labels?.[PIN_LABEL]) {
        this.restoringPins.delete(address);
        return !terminal;
      }
      if (!this.restoringPins.has(address)) {
        this.restoringPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length !== pins.length) localStorage.setItem("agents.pendingPins", JSON.stringify(pending));
  }

  togglePin(agent, cx) {
    const request = this.pendingPins.get(agent.address);
    this.writePin(agent.address, !(request?.visible ? request.pinned : agent.pinned), cx);
  }

  writePin(address, pinned, cx) {
    const request = { pinned, accepted: false, visible: true };
    this.pendingPins.set(address, request);
    this.hovered = null;
    cx.notify();
    // The feedback can expire while an older request still holds up this one.
    cx.timer.after(4000, cx => {
      if (this.pendingPins.get(address) !== request) return;
      request.visible = false;
      if (request.accepted) this.pendingPins.delete(address);
      cx.notify();
    });

    // Use the same core label as terminal.pin, with a result we can check.
    // Serialize clicks on one row so a slow pin cannot overwrite a newer unpin.
    if (this.writingPins.has(address)) return;
    this.writingPins.add(address);
    cx.spawn(async cx => {
      try {
        for (let next = this.pendingPins.get(address); next; next = this.pendingPins.get(address)) {
          let accepted = false;
          try {
            const result = await hc(["label", address, `${PIN_LABEL}=${next.pinned ? "1" : ""}`]);
            accepted = result.code === 0;
          } catch {}
          if (this.pendingPins.get(address) !== next) continue;
          if (accepted && next.visible) next.accepted = true;
          else this.pendingPins.delete(address);
          cx.notify();
          break;
        }
      } finally {
        this.writingPins.delete(address);
      }
    });
  }

  // The other view of the sidebar keeps its ages in another store, so what it saw while this one was hidden comes from shared().
  track(list, now) {
    let dirty = false;
    const seen = shared(CHANGED_KEY) ?? {};
    for (const a of list) {
      const status = agedState(a.status);
      const kept = seen[a.address];
      if (kept?.s === status && Number.isFinite(kept.at) && kept.at !== this.changed[a.address]?.at) {
        this.changed[a.address] = { s: status, at: kept.at };
        dirty = true;
        continue;
      }
      const previous = this.changed[a.address];
      if ((previous?.s ?? previous?.status) === status) continue;
      this.changed[a.address] = { s: status, at: now };
      dirty = true;
    }
    if (this.persist && (dirty || !shared(CHANGED_KEY))) {
      setShared(CHANGED_KEY, Object.fromEntries(list.map(a => [a.address, { s: agedState(a.status), at: this.changed[a.address].at }])));
    }
    if (!dirty) return;
    const addresses = new Set(list.map(a => a.address));
    for (const [address, entry] of Object.entries(this.changed)) {
      if (!addresses.has(address) && now - entry.at > 30 * 86400000) {
        delete this.changed[address];
      }
    }
    // A fold outlives its agent only as long as the agent's age record does.
    if (this.persist) {
      const choices = helperChoices();
      const stale = Object.keys(choices).filter(a => !addresses.has(a) && !(a in this.changed));
      if (stale.length) { for (const a of stale) delete choices[a]; saveHelperChoices(choices); }
    }
    if (this.persist) localStorage.setItem("agents.changed", JSON.stringify(this.changed));
  }

  // Until the person chooses, the layout's option decides; a helper that needs you always shows (`forced`).
  helperFold(a, kids, choices = helperChoices()) {
    const forced = kids.some(k => k.status === "blocked");
    return { forced, folded: (choices[a.address] ?? layoutOptions().helpers === "folded") && !forced };
  }

  toggleHelpers(a, folded) {
    return (_e, cx) => {
      cx.stop_propagation();
      saveHelperChoices({ ...helperChoices(), [a.address]: !folded });
      cx.notify();
    };
  }

  foldButton(t, a, members, folded, forced) {
    return h_flex().id(`helper-fold-${a.address}`).gap(2).flex_none().items_center()
      .text_size(11.5).text_color(t.dim)
      .when(!forced, btn => btn.h(18).px(3).rounded(4).cursor_pointer()
        .hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(this.toggleHelpers(a, folded)).tooltip(folded ? "Show helpers" : "Hide helpers"))
      .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11))
      .when(folded, btn => btn.child(String(members.length)));
  }

  pinButton(t, a, key = a.address) {
    return div().id(`pin-${key}`).p(2).rounded(4).flex_none().text_color(t.dim).cursor_pointer()
      .hover(s => s.bg(t.hover).text_color(t.foreground))
      .tooltip(a.pinned ? "Unpin" : "Pin to the top")
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.togglePin(a, cx);
      })
      .child(svg(`mods/workspace-chrome/${a.pinned ? "pin-off" : "pin"}.svg`).size(13));
  }

  archiveControl(t, a, archived) {
    return archiveButton(t, `agent-${archived ? "restore" : "archive"}-${a.address}`, archived !== null, cx => {
      this.hovered = null; // the row leaves the pointer, and no hover-out comes
      archived ? restore("agents", a.address) : this.archive(a, cx);
    });
  }

  // `archived`: null, "agent" (on its own: it can be restored) or "space" (through its space). `fill`: the color of its space.
  row(t, a, { label, detail }, members, now, byPriority, folded, forced, archived, { isLeader, fill }) {
    const duration = age(now - this.changed[a.address].at);
    const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
    const pic = agentIcon(t, a, 15, isLeader);
    const full = byPriority || a.pinned || archived !== null;
    const title = full ? a.space_name || label : agentTitle(a, { label, detail });
    this.ages.push({ at: this.changed[a.address].at, label: duration });
    return hoverable(h_flex().id(`agent-${a.address}`), this, a.address).h(30).px(8).gap(7).rounded(7).flex_none().items_center()
      .when(a.focused, el => el.bg(t.selected))
      .hover(s => s.bg(t.hover)).cursor_pointer()
      .tooltip([a.space_name, detail, machine, isLeader && "Leader"].filter(Boolean).join(" · "))
      .on_click(() => run("pane.focus", { pane: a.pane })).on_mouse_down("right", openAgentMenu(a))
      // Where the row says its space, it has the mark of the Spaces list too.
      .when(full, el => el.child(spaceMark(fill)))
      .when(Boolean(pic), el => el.child(pic.id(`agent-icon-${a.address}`)
        .when(members.length > 0 && !forced, icon => icon.on_click(this.toggleHelpers(a, folded)))))
      .child(h_flex().flex_1().min_w(0).items_center().gap(5)
        .child(div().min_w(0).max_w(full && detail ? 112 : 200).truncate().text_color(a.status === "idle" && !a.focused && !isLeader ? t.muted : t.foreground).when(isLeader, el => el.font_semibold()).child(title))
        .when(full && Boolean(detail), el => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`· ${detail}`))))
      .when(Boolean(machine), el => el.child(div().text_size(10).text_color(t.dim).child(machine)))
      .when(members.length > 0, el => el.child(this.foldButton(t, a, members, folded, forced)))
      .when(this.hovered === a.address && archived === null && !isLeader, el => el.child(this.pinButton(t, a)))
      .when(this.hovered === a.address && archived !== "space", el => el.child(this.archiveControl(t, a, archived)))
      .when(a.pinned && !isLeader && this.hovered !== a.address, el => el.child(pinMark(t)))
      .when(this.hovered !== a.address, el => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(duration)))
      .child(mark(t, a.status, byPriority && !a.pinned && archived === null));
  }

  subRow(t, parent, { terminal: k, status, lines }, shown, listed, byPriority) {
    const pic = appIcon(k.program, 14, t);
    return h_flex().id(`helper-${parent}-${k.address}`).h(26).pl(28).pr(8).rounded(7).flex_none().items_center()
      .when(k.address === shown, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
      .on_click(() => run(listed.has(k.address) ? "pane.focus" : "terminal.peek", { terminal: k.address }))
      .children(lines.map(line => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(line), el => el.border_l(1.5).border_color(t.input))
        .when(line === "└" || line === "├", el => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().min_w(0).truncate().text_color(k.address === shown ? t.foreground : t.muted).child(helperName(k)))
      .child(mark(t, status, byPriority));
  }

  // What every view needs before it draws: the agents with the pins being written, their families, and the ages brought up to date.
  read() {
    const all = terminals();
    if (this.persist) this.restorePins(all);
    const list = agents().map(agent => {
      const request = this.pendingPins.get(agent.address);
      if (!request?.visible) return agent;
      if (request.accepted && agent.pinned === request.pinned) {
        this.pendingPins.delete(agent.address);
        return agent;
      }
      return { ...agent, pinned: request.pinned };
    });
    const store = loadArchive();
    const now = Date.now();
    this.track(list, now);
    return { list, store, family: families(list, all, store), changed: this.changed, now };
  }

  // `fillOf`: space id -> the color of its mark.
  rows(t, rail, fillOf) {
    const { list, store, family, now } = this.read();
    const { listed, helpers } = family;
    this.ages = [];
    const drawn = list.filter(a => rail || isListed(a, family)).map(a => ({ agent: a, state: family.state(a) }));
    const top = drawn.filter(({ agent }) => !isArchivedAgent(store, agent));
    const away = drawn.filter(({ agent }) => isArchivedAgent(store, agent));
    const shownHere = new Set(top.flatMap(({ agent: a }) => [a.address, ...helpers.get(a.address).map(k => k.terminal.address)]));
    this.counted = list.filter(a => shownHere.has(a.address));
    const byPriority = !groupedBySpace();
    if (byPriority) top.sort((a, b) => urgency(b.state) - urgency(a.state)
      || this.changed[b.agent.address].at - this.changed[a.agent.address].at
      || b.agent.seq - a.agent.seq);
    const pinned = top.filter(item => item.agent.pinned);
    const rest = top.filter(item => !item.agent.pinned);

    const ordered = [...pinned, ...rest];
    setAgentOrder(ordered.map(({ agent }) => agent.address));
    // A fixed cell centered in the rail: the rail is wider where window buttons sit above it.
    if (rail) return ordered.map(({ agent: a }, i) => h_flex().flex_none().justify_center().child(h_flex().id(`agent-${a.address}`).w(36).h(26).px(1).gap(3)
      .rounded(6).flex_none().items_center().when(a.focused, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
      .tooltip(`${a.space_name} · ${a.tab_name}`).on_click(() => run("pane.focus", { pane: a.pane }))
      .child(h_flex().flex_1().min_w(0).justify_end().child(appIcon(a.program, 15, t) ?? div().text_color(a.focused ? t.foreground : t.muted).child(String(i + 1))))
      .child(mark(t, a.status, true))));

    const titles = labelsFor([...ordered, ...away].map(({ agent }) => agent), panes(), spaces());
    const shown = focused()?.agent;
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", members: pinned }] : [];
    for (const item of rest) {
      const { agent, state } = item;
      const section = state ?? "idle";
      const id = byPriority ? `status-${section}` : `space-${agent.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(item);
      else groups.push({ id, label: byPriority ? sections[section] : agent.space_name, members: [item], state: byPriority ? section : null, fill: byPriority ? null : fillOf(agent.space) });
    }
    const choices = helperChoices(), leaders = leadersIn(family.all);
    const draw = ({ agent: a }, archived) => {
      const kids = helpers.get(a.address);
      const { folded, forced } = this.helperFold(a, kids, choices);
      return [this.row(t, a, titles.get(a.address), kids, now, byPriority, folded, forced, archived, { isLeader: leaders.has(a.address), fill: fillOf(a.space) }),
        ...(folded ? [] : kids.map(k => this.subRow(t, a.address, k, shown, listed, byPriority && archived === null)))];
    };
    const archivedHead = away.length ? [archivedHeader(t, { id: "agents-archived", count: away.length, needs: away.some(({ state }) => state === "blocked"),
      open: this.archivedOpen, toggle: () => { this.archivedOpen = !this.archivedOpen; } })] : [];
    const archivedRows = this.archivedOpen ? away.flatMap(item => draw(item, store.spaces.includes(item.agent.space) ? "space" : "agent")) : [];
    return [...groups.flatMap(({ id, label, members, state, fill }) => {
      const idle = state === "idle";
      const open = idle ? this.idleOpen : !this.folded.has(id);
      const top = topState(members.map(({ agent }) => agent.status));
      const header = h_flex().id(`agent-section-${id}`).mt(4).h(26).px(8).gap(7).flex_none().items_center().text_size(11.5)
        .text_color(idle ? t.muted : t.foreground).when(Boolean(fill), el => el.child(spaceMark(fill))).child(div().font_medium().truncate().child(label))
        .when(byPriority || !open, el => el.child(div().text_color(t.dim).child(String(members.length))))
        .rounded(7).hover(s => s.bg(t.hover)).cursor_pointer()
        .on_click((_e, cx) => {
          if (idle) {
            this.idleOpen = !open;
            if (this.persist) localStorage.setItem("idle.open", String(this.idleOpen));
          } else if (open) this.folded.add(id);
          else this.folded.delete(id);
          cx.notify();
        })
        .child(div().flex_1())
        .when(!open && !byPriority && top && top !== "idle", el => el.child(mark(t, top, true)))
        .when(!open || idle, el => el.child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(13).text_color(t.dim)));
      return [header, ...(open ? members.flatMap(item => draw(item, null)) : [])];
    }), ...archivedHead, ...archivedRows];
  }
}
