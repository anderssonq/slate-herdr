// The worktree bar under the header of Files, Search, Changes and Git, and its list (adapted from Herdsidian's worktrees-view.js).
// The list comes from sh-side and the pick goes to shared(), so the four modules show one worktree. Canonical copy: lib/worktree-bar.js.
import { div, svg } from "gpui-kit";
import { agents, checking, focused, layout, notify, panes, run, setShared, shared, spaces } from "herdr";
import { RADIUS, SIZE, TYPE } from "./tokens.js";
import { Button } from "./ui.js";
import { panelState, routeModule } from "./panel.js";
import { PIN_KEY, STARTED, WORKTREES_KEY, agentName, agentsOf, changedElsewhere, deepest, listFor, nameOf, pinOf, placeOf, rootOf } from "./worktrees.js";

const OPEN_KEY = "slate-herdr.open";
const ROWS_SHOWN = 6;
const DOT = 6;
const FOLLOW = "Follow the focused pane";
let sequence = 0;

const folderOf = (path) => path.split("/").filter(Boolean).pop() ?? path;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const countText = ({ count, ahead }) => [count === null ? "" : count === 0 ? "No changes" : plural(count, "file"), ahead > 0 ? plural(ahead, "commit") : ""]
  .filter(Boolean).join(" · ");
const dot = (t, on) => {
  const el = div().size(DOT).flex_none().rounded(DOT / 2);
  return on ? el.bg(t.foreground) : el;
};

// The place Changes and Git show: the focused folder, or the picked worktree of its repo.
export const placeNow = () => placeOf({ cwd: focused()?.cwd ?? null, on: null }, shared(PIN_KEY));

export class WorktreeBar {
  // `dir`: the folder of the icons of the mod.
  constructor(dir, cx) {
    this.dir = dir;
    this.open = false;
    this.handle = cx.focus_handle();
    this.back = null; // the pane that had the keyboard when the list opened
    // shared() is kept on disk. sh-side clears it at the start too, but a sidebar that is hidden then does not run.
    if (checking() || globalThis[STARTED]) return;
    globalThis[STARTED] = true;
    for (const key of [PIN_KEY, WORKTREES_KEY]) if ((shared(key) ?? null) !== null) setShared(key, null);
  }

  // The list has the keyboard: the keys of the module must not act.
  hasKeys() {
    return this.open && this.handle.is_focused() === true;
  }

  // The list closes and the keyboard goes back to its pane, unless another one has it by now.
  close() {
    if (!this.open) return;
    this.open = false;
    if (this.back && (focused()?.pane ?? this.back) === this.back) run("pane.focus", { pane: this.back });
  }

  toggle(cx) {
    if (this.open) this.close();
    else {
      this.open = true;
      this.back = focused()?.pane ?? null;
      this.handle.focus();
    }
    cx.notify();
  }

  // null follows the pane. -> whether the pick was stored: the worktree can have left the list.
  pick(path, cwd, cx) {
    const pin = path === null ? null : pinOf(listFor(shared(WORKTREES_KEY), cwd), path, cwd);
    if (path === null || pin) setShared(PIN_KEY, pin);
    this.close();
    cx.notify();
    return path === null || pin !== null;
  }

  // Shows what the HEAD of a worktree adds to its base, in Git: the work an agent already committed.
  review(path, cwd, cx) {
    const at = Date.now(), state = panelState(layout());
    if (!state.modules.includes("git")) { notify({ title: "Git is not in this layout", level: "info" }); return; }
    if (!this.pick(path, cwd, cx)) return;
    setShared(OPEN_KEY, { id: `w${at.toString(36)}-${++sequence}`, at, module: "git", review: path });
    // routeModule hides the panel when the module is the one shown.
    if (state.active === "git" && !state.hidden) return;
    for (const [name, args] of routeModule(state, "git", null)) run(name, args);
  }

  // `cwd`: the focused folder, before the pick. `now`: the folder the module really shows, when it can stay behind (an unsaved edit in
  // Files): the bar always names that one, because the writes go there. null when there is nothing to choose.
  render(t, cwd, now = null) {
    const list = listFor(shared(WORKTREES_KEY), cwd), { pin } = placeOf({ cwd }, shared(PIN_KEY));
    if (!list && !pin) { this.open = false; return null; }
    const trees = list?.trees ?? [], asked = pin ?? rootOf(list, cwd) ?? cwd;
    const at = now === null || (now === cwd && !pin) ? asked : deepest(trees, now)?.path ?? now;
    const bar = div().flex().flex_col().flex_none().w_full().border_b(1).border_color(t.border).child(this.bar(t, { trees, pin, asked, shown: at, cwd }));
    return this.open && list ? bar.child(this.list(t, { trees, pin, shown: at, cwd })) : bar;
  }

  bar(t, { trees, pin, asked, shown, cwd }) {
    const note = shown !== asked ? `not on ${folderOf(asked)} yet` : pin ? folderOf(pin) : "following the pane";
    const tree = trees.find((one) => one.path === shown), changed = changedElsewhere({ trees }, shown).length;
    const toggle = div().id("worktree-toggle").flex().items_center().h(SIZE.changeRow).flex_1().min_w(0).pl(16).pr(8).gap(8).cursor_pointer()
      .hover((s) => s.bg(t.hover)).tooltip(pin ? `Showing ${shown}` : "Choose the worktree to show").on_click((_e, cx) => this.toggle(cx))
      .child(svg(`${this.dir}/git.svg`).size(12).flex_none().text_color(t.muted))
      .child(div().min_w(0).truncate().text_size(TYPE.overline).text_color(t.foreground).child(tree ? nameOf(tree) : folderOf(shown)))
      .child(div().flex_1().min_w(0).truncate().text_size(TYPE.caption).text_color(t.muted).child(note))
      .when(changed > 0, (el) => el.child(div().id("worktree-activity").flex().flex_none().items_center().gap(5).text_size(TYPE.caption)
        .text_color(t.foreground).child(dot(t, true)).child(`${changed} changed`)))
      .child(svg(`${this.dir}/chevron-${this.open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.muted));
    return div().id("worktree-bar").flex().items_center().w_full().when(Boolean(pin), (el) => el.bg(t.raised)).child(toggle)
      .when(Boolean(pin), (el) => el.child(Button("worktree-follow", t, { icon: `${this.dir}/close.svg`, variant: "ghost", size: "sm", tip: FOLLOW,
        onClick: (_e, cx) => this.pick(null, cwd, cx) })).pr(10));
  }

  list(t, { trees, pin, shown, cwd }) {
    const inside = agentsOf(trees, { agents: agents(), panes: panes(), spaces: spaces(), on: null });
    return div().id("worktree-list").flex().flex_col().flex_none().w_full().max_h((ROWS_SHOWN + 0.5) * SIZE.changeRow).overflow_y_scroll().track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.keystroke !== "escape") return;
        this.close();
        cx.stop_propagation();
        cx.notify();
      })
      .child(this.row(t, "worktree-row-follow", pin === null, (cx) => this.pick(null, cwd, cx)).child(dot(t, false))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(FOLLOW)))
      .children(trees.map((tree) => this.tree(t, tree, { pin, shown, cwd, inside: inside.get(tree.path) ?? [] })));
  }

  row(t, id, selected, onPress) {
    return div().id(id).flex().items_center().h(SIZE.changeRow).flex_none().w_full().pl(16).pr(10).gap(8).text_size(TYPE.overline).cursor_pointer()
      .rounded(RADIUS.row).when(selected, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => onPress(cx));
  }

  tree(t, tree, { pin, shown, cwd, inside }) {
    const [first] = inside, words = (text) => div().flex_none().text_size(TYPE.caption).text_color(t.muted).child(text);
    const who = first && `${agentName(first)}${first.status === "working" ? ", working" : ""}${inside.length > 1 ? ` +${inside.length - 1}` : ""}`;
    const lines = [tree.add > 0 && `+${tree.add}`, tree.del > 0 && `−${tree.del}`].filter(Boolean).join(" ");
    return this.row(t, `worktree-row-${tree.path}`, pin === tree.path, (cx) => this.pick(tree.path, cwd, cx)).tooltip(tree.path)
      .child(dot(t, tree.active && tree.path !== shown))
      .child(div().min_w(0).truncate().text_color(t.foreground).child(nameOf(tree)))
      .child(div().flex_1().min_w(0).truncate().text_size(TYPE.caption).text_color(t.muted).child(who || folderOf(tree.path)))
      .child(words([countText(tree), lines].filter(Boolean).join(" ")))
      .when(tree.ahead > 0, (el) => el.child(Button(`worktree-review-${tree.path}`, t, { label: "Review", variant: "outline", size: "sm",
        tip: "Show its commits in Git", onClick: (_e, cx) => this.review(tree.path, cwd, cx) })));
  }
}
