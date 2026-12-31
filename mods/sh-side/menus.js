import { div, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { agents, closeOverlay, exec, keys, machines, openOverlay, panes, props, run, setShared, shared, spaces, terminals, window } from "herdr";
import { archive, loadArchive, restore } from "./side-archive-view.js";
import { arrangeFolders, archiveSpace, changeFolders, loadFolders, newSpaceIn, newSpaceProblem } from "./side-folder-view.js";
import { folderById, folderOf, foldersOn, homesOf, moveFolder, moveSpace, parentOf, pathOf, removeFolder } from "./side-folders.js";
import { HAT, leadersIn, setLeader, setPin, unmark } from "./side-leader.js";
import { coreMachines, DEFAULT_COLOR, PALETTE, markFill, place } from "./spaces.js";

export function formatShortcut(keys, mac) {
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", function: "Fn" }
    : { control: "Ctrl", alt: "Alt", shift: "⇧", platform: "Super", function: "Fn" };
  const modifier = new Map([
    ["ctrl", "control"], ["alt", "alt"], ["shift", "shift"], ["fn", "function"],
    ["cmd", "platform"], ["super", "platform"], ["win", "platform"],
    ["secondary", mac ? "platform" : "control"],
  ]);
  const keyLabels = new Map([...Object.entries(labels), ["escape", "Esc"], ["pageup", "Page Up"], ["pagedown", "Page Down"]]);
  const lowerAscii = text => text.replace(/[A-Z]/g, letter => letter.toLowerCase());

  return (keys ?? "").split(/\p{White_Space}+/u).filter(Boolean).map(stroke => {
    const parts = stroke.split("-");
    const held = new Set();
    let key;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const lower = lowerAscii(part);
      const mod = modifier.get(lower);
      if (mod) {
        held.add(mod);
      } else if (i === parts.length - 1) {
        if (/^[A-Z]$/.test(part)) held.add("shift");
        key = lower;
      } else if (parts[i + 1] === "" && stroke.endsWith("-")) {
        key = "-";
        break;
      } else if (parts[i + 1].length > 1 && parts[i + 1].startsWith(">")) {
        key = part;
        i++;
      } else {
        return stroke;
      }
    }
    // A modifier-only stroke presses the first held key in GPUI's priority order.
    if (key === undefined) {
      key = ["shift", "control", "alt", "platform", "function"].find(mod => held.has(mod));
      if (key === undefined) return stroke;
      held.delete(key);
    }
    const first = [...key][0] ?? "";
    const label = keyLabels.get(key) ?? first.toUpperCase() + key.slice(first.length);
    return [...Object.keys(labels).filter(mod => held.has(mod)).map(mod => labels[mod]), label].join(mac ? "" : " ");
  }).join(", ");
}

export function icon(name, size) {
  return svg(name.includes("/") ? name : `mods/workspace-chrome/${name}.svg`).size(size).flex_none();
}

export class SidebarMenu {
  constructor(options, cx) {
    this.options = options;
    this.at = 0;
    this.colors = false;
    this.moving = false; // the list of "Move to folder" is shown in place of the menu
    this.scroll = ScrollHandle.new();
    this.focus = cx.focus_handle();
    this.focus.focus();
    if (options.menu === "folder" || options.menu === "agent") return;
    if (options.menu !== "space") {
      cx.spawn(async cx => {
        try { this.coreMachines = await coreMachines(); cx.notify(); } catch {}
      });
      return;
    }
    const space = spaces().find(s => s.id === options.space);
    const cwd = space && place(space, panes());
    if (!cwd) return;
    cx.spawn(async cx => {
      try {
        const on = space.machine;
        const [top, common] = await Promise.all([
          exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
          exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
        ]);
        if (top.code === 0 && common.code === 0) {
          this.git = common.stdout.replace(/\n$/, "") === `${top.stdout.replace(/\n$/, "")}/.git` ? "main" : "linked";
          cx.notify();
        }
      } catch {}
    });
  }

  machines() {
    const close = () => closeOverlay(props().overlay);
    const active = spaces().find(s => s.active)?.machine ?? null;
    const next = machinesFromSpaces();
    const names = new Set([...machines(), ...(this.coreMachines ?? [])].map(m => m.name).filter(Boolean));
    for (const remote of [...names].sort()) {
      if (!next.has(remote)) next.set(remote, null);
    }
    return [
      ...[...next].map(([name, space]) => ({
        label: name ?? "This computer", icon: name ? "server" : "monitor", checked: name === active,
        action: () => {
          close();
          if (space) run("space.select", { id: space.id });
          else run("space.new", { machine: name ?? "" });
        },
      })),
      { label: "Add machine", icon: "plus", action: () => { close(); run("mod.open", { name: "machine-add" }); } },
      { label: "Manage machines", icon: "settings", action: () => { close(); run("app.settings", { section: "machines" }); } },
    ];
  }

  spaceItems() {
    const { space: id } = this.options;
    const command = (label, icon, name) => ({ label, icon, hint: formatShortcut(keys().find(b => b.section === "global"
      && (b.action === name || b.action === `${name}:${id}`))?.keys, window()?.platform === "macos"), action: () => {
      closeOverlay(props().overlay);
      run(name, { id });
    } });
    const worktree = (label, action) => ({ label, icon: "git-branch", action: () => {
      closeOverlay(props().overlay);
      openOverlay({ mod: "worktree", kind: "dialog",
        ...(action === "open" ? { width: 560, height: 480 } : { width: 440, height: 260 }),
        props: { space: id, action } });
    } });
    const isArchived = loadArchive().spaces.includes(id);
    return [
      command("Rename", "square-pen", "space.rename"),
      ...(this.git ? [worktree("New worktree", "new"), worktree("Open worktree", "open")] : []),
      ...(this.git === "linked" ? [worktree("Remove worktree", "remove")] : []),
      { label: "Color", icon: "circle-check", action: () => { this.colors = !this.colors; this.colorAt = -1; } },
      ...(this.options.worktree || isArchived ? [] : [this.moveItem(), this.askName("New folder…", "folder-plus", { space: id })]),
      isArchived ? this.closing("Restore", "mods/sh-side/put-back.svg", () => restore("spaces", id))
        : this.closing("Archive", "archive", () => archiveSpace(id)),
      { ...command("Close", "x", "space.close"), separated: true },
    ];
  }

  // Nothing for an agent that ended while the menu was open, and only Restore for an archived one: a pin would not show there.
  // A pin that the button of the row is still writing is not known here: the menu then says what the core says.
  agentItems() {
    const agent = agents().find(a => a.address === this.options.agent);
    if (!agent) return [];
    const { address, pinned } = agent, store = loadArchive(), leads = leadersIn(terminals()).has(address);
    if (store.agents.includes(address)) return [this.closing("Restore", "mods/sh-side/put-back.svg", () => restore("agents", address))];
    if (store.spaces.includes(agent.space)) return [];
    return [
      this.closing(leads ? "Remove as leader" : "Mark as leader", HAT, () => setLeader(agent, !leads)),
      ...(leads ? [] : [this.closing(pinned ? "Unpin" : "Pin to the top", pinned ? "pin-off" : "pin", () => setPin(address, !pinned))]),
      this.closing("Archive", "archive", () => { archive("agents", address); unmark(agent); }),
    ];
  }

  // An item that closes the menu and acts.
  closing(label, icon, action) {
    return { label, icon, action: () => { closeOverlay(props().overlay); action(); } };
  }

  askName(label, icon, options) {
    return this.closing(label, icon, () => openOverlay({ mod: "sh-side", kind: "dialog", width: 360, height: 172, props: { menu: "folder-name", ...options } }));
  }

  moveItem() {
    return { label: "Move to folder", icon: "folder", more: true, action: () => this.showMoves(true) };
  }

  showMoves(moving) {
    this.moving = moving;
    this.colors = false;
    this.at = 0;
  }

  folderItems() {
    const { folder: id } = this.options;
    const folder = folderById(loadFolders(), id);
    if (!folder) return [];
    const problem = newSpaceProblem(folder);
    return [
      { ...this.closing("New space here", "plus", () => newSpaceIn(folder)), ...(problem ? { problem, hint: "Not ready", action: () => {} } : {}) },
      this.askName("New subfolder…", "folder-plus", { parent: id }),
      this.askName("Rename…", "square-pen", { rename: id }),
      this.moveItem(),
      { ...this.closing("Remove folder", "x", () => changeFolders(m => removeFolder(m, id))), separated: true },
    ];
  }

  // Where "Move to folder" can put the space or the folder of this menu; the folder it is in has the check.
  moveItems() {
    const { space, folder: id } = this.options;
    const m = loadFolders();
    const homes = space ? foldersOn(m, spaces().find(s => s.id === space)?.machine ?? null) : homesOf(m, id);
    const now = space ? folderOf(m, space)?.id ?? null : parentOf(m, id);
    const move = to => (space ? arrangeFolders(m => moveSpace(m, space, { folder: to })) : changeFolders(m => moveFolder(m, id, { into: to })));
    return [
      { label: homes.length ? "Back" : "Back (no other folder here)", icon: "chevron-left", action: () => this.showMoves(false) },
      ...(now === null ? [] : [this.closing("Out of the folder", "x", () => move(null))]),
      ...homes.map(f => ({ ...this.closing(pathOf(m, f.id), "folder", () => move(f.id)), checked: f.id === now })),
    ];
  }

  chooseColor(token) {
    const id = this.options.space;
    if (spaces().some(s => s.id === id)) setShared("space.colors", { ...(shared("space.colors") ?? {}), [id]: token });
    closeOverlay(props().overlay);
  }

  render(t) {
    const { menu: kind } = this.options;
    const menu = this.moving ? this.moveItems() : kind === "space" ? this.spaceItems() : kind === "folder" ? this.folderItems() : kind === "agent" ? this.agentItems() : this.machines();
    const scrolls = menu.length > 9 && (this.moving || kind === "machines");
    const selected = shared("space.colors")?.[this.options.space] ?? DEFAULT_COLOR;
    return v_flex().id("sheet-side-menu").track_focus(this.focus).w_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .when(scrolls, el => el.h(300).overflow_y_scrollbar().mode("hover").track_scroll(this.scroll))
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          if (this.colors) { this.colors = false; this.colorAt = -1; }
          else if (this.moving) this.showMoves(false);
          else closeOverlay(props().overlay);
        } else if ((e.key === "up" || e.key === "down") && menu.length) {
          this.colorAt = -1;
          this.at = (this.at + (e.key === "down" ? 1 : menu.length - 1)) % menu.length;
          if (scrolls) this.scroll.scroll_to_item(this.at);
        } else if (this.colors && (e.key === "left" || e.key === "right")) {
          const count = PALETTE.length;
          this.colorAt = this.colorAt < 0 ? (e.key === "right" ? 0 : count - 1)
            : (this.colorAt + (e.key === "right" ? 1 : count - 1)) % count;
        } else if (e.key === "enter") {
          if (this.colors && this.colorAt >= 0) this.chooseColor(PALETTE[this.colorAt][0]);
          else menu[this.at]?.action();
        } else return;
        cx.stop_propagation();
        cx.notify();
      })
      .children(menu.flatMap((item, i) => {
        const color = !this.moving && item.label === "Color"; // a folder can have this name
        const row = h_flex().id(`menu-item-${i}`).h(31).px(8).gap(9).rounded(7).items_center().flex_none()
          .text_color(t.foreground).when(i === this.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
          .on_click((_e, cx) => {
            this.at = i;
            item.action();
            cx.notify();
          })
          .when(Boolean(item.problem), el => el.opacity(0.6).tooltip(item.problem))
          .child(icon(item.icon, 14).text_color(t.muted))
          .child(div().flex_1().truncate().child(item.label))
          .when(Boolean(item.hint), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(item.hint)))
          .when(item.checked, el => el.child(icon("check", 14)))
          .when(Boolean(item.more), el => el.child(icon("chevron-right", 11).text_color(t.dim)))
          .when(color, el => el.child(icon(`chevron-${this.colors ? "down" : "right"}`, 11).text_color(t.dim)));
        if (item.separated) return [v_flex().flex_none().child(div().mx(7).my(4).h(1).bg(t.border)).child(row)];
        if (!color || !this.colors) return [row];
        return [row, h_flex().h(33).px(6).gap(3).items_center().children(PALETTE.map(([token, name], j) =>
          h_flex().id(`swatch-${token}`).size(28).items_center().justify_center().rounded(5)
            .tooltip(name).cursor_pointer().hover(s => s.bg(t.hover))
            .when(j === this.colorAt, el => el.bg(t.selected))
            .on_click(() => this.chooseColor(token))
            .child(h_flex().size(16).items_center().justify_center().rounded(4).bg(markFill(t, token))
              .when(token === selected, el => el.child(icon("check", 11).text_color(t.chrome))))))];
      }));
  }
}

function machinesFromSpaces() {
  const result = new Map([[null, null]]);
  for (const space of spaces()) {
    const name = space.machine ?? null;
    if (!result.get(name) || space.active) result.set(name, space);
  }
  return result;
}
