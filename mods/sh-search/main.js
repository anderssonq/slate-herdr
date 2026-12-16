// Search module of Slate Herdr (plan 3.3, Wave C, R59): a Find field, the toggles (Match case, Whole word, Regex), the scope row (Files, Vault,
// Commits) and one section, Results, with the hits grouped by file. A click or ↵ on a hit opens it in the module that owns it (an open request,
// ADR-0012); ⇥ expands it in place; ⌘↵ and the hit menu send it to the agent. Search draws no file and writes nothing (AC-C-SRCH-18):
// the Replace field only draws the new text; the review and the write are in the dialog of sh-replace (R98).
// The pure parts are in search.js and search-model.js, the host calls in search-io.js, the drawing in search-*-view.js.
// Every async start goes through cx.spawn of a live handler cx (R26): render starts nothing of its own. Colors come from theme() (ADR-0003).
import { View, div } from "gpui-kit";
import { InputState, ScrollHandle } from "gpui-base";
import { spaces, panes, focused, agents, shared, setShared, theme, settings, layout, run, props, checking, nextCommand, openOverlay } from "herdr";
import { isDark } from "./tokens.js";
import { Button, card, moduleHeader, divider, footer, sectionStack } from "./ui.js";
import { locate } from "./files-tree.js";
import { nextPlace } from "./file-kit.js";
import { PIN_KEY, WORKTREES_KEY, deepest, listFor, placeOf, readPin } from "./worktrees.js";
import { WorktreeBar } from "./worktree-bar.js";
import { panelState } from "./panel.js";
import { iconFor, iconsOn } from "./file-icons.js";
import { pickAgent } from "./agent-send.js";
import { fullProps } from "./full.js";
import { MENU_KEY, pendingMenu } from "./menu.js";
import { MenuPopup, openMenu } from "./menu-view.js";
import { readSections, toggleCollapsed, toggleMax } from "./sections.js";
import {
  PREFS_KEY, SCOPES, SECTIONS, SECTIONS_KEY, readPrefs, togglePref, toggleScope, toggleButtons, scopePills, scopePlan, newTyping, typed, isLatest,
  runQueue, hitKey, groupHits, capHits, capLine, headerText, searchState, footerOf, stepHit, commitLines, contextView, toggleExpand, isExpanded, landContext,
  sendPlan, openPlan, hitMenu, groupMenu, readTarget, folderRequest, reviewReason, reviewSpec, undoSpec, replaceTarget,
} from "./search-model.js";
import { detectEngine, runScope, readPreview, readCommit, vaultRoot, sendToAgent } from "./search-io.js";
import { findArea } from "./search-find-view.js";
import { resultsBody } from "./search-results-view.js";

const MOD = "sh-search";
const OPEN_KEY = "slate-herdr.open";
// The ids of the menu requests this mod ran: a second copy of the mod shares the runtime and must not run them again.
const MENU_DONE_KEY = "slate-herdr.menu.done";
// The mods share one global: sh-replace calls what waits here after it changed files. It tells nothing else, and nothing goes to shared().
const REPLACED = Symbol.for("slate-herdr.replaced");
const ICONS = "mods/sh-search";
const MAC_ONLY = "Works on this Mac only";
const LABEL = { files: "Files", vault: "Vault", commits: "Commits" };

export default class Module extends View {
  init(_props, cx) {
    // A popup copy of this mod (a right-click menu) draws the menu only: nothing is read, run or timed.
    this.popup = Boolean(props()?.menu);
    if (this.popup) return;
    this.field = InputState.new({ placeholder: "Find" });
    this.fieldFocused = false;
    this.field.on("focus", () => { this.fieldFocused = true; });
    this.field.on("blur", () => { this.fieldFocused = false; });
    this.field.on("change", (_e, c) => this.changed(c));
    this.replaceField = InputState.new({ placeholder: "Replace with" });
    this.replaceField.on("change", (_e, c) => this.schedule(c));
    this.replacing = false;
    this.focus = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.guard = { sending: false };
    this.memory = {};
    this.worktrees = new WorktreeBar("mods/sh-search", cx);
    this.context = null;
    this.typing = newTyping();
    this.queue = runQueue();
    this.runSeq = 0;
    this.clearedSeq = 0;
    // The engine is asked in init and kept on this view, never at module level (R68).
    this.engine = null;
    this.redetect = false;
    this.result = null;
    this.groups = [];
    this.loading = false;
    this.selected = null;
    this.expanded = [];
    this.contexts = {};
    this.notices = {};
    this.folded = new Set();
    this.indexOf = {};
    // The folder filter (view memory) and the id of the last Find in folder request; an old one found at start is not fresh, so it never runs.
    this.filter = null;
    this.folderHandled = null;
    // A request found at start is never run: shared() is persisted.
    const found = shared(MENU_KEY);
    this.menuHandled = new Set(typeof found?.id === "string" ? [found.id] : []);
    if (checking()) return;
    this.engineReady = new Promise((resolve) => { this.engineKnown = resolve; });
    cx.spawn(async (c) => {
      this.engine = await detectEngine();
      this.engineKnown(this.engine);
      c.notify();
    });
    // A replace (or its undo) changed files: search again.
    cx.spawn(async (c) => {
      for (;;) {
        await new Promise((resolve) => { (globalThis[REPLACED] ??= []).push(resolve); });
        this.runNow(c);
      }
    });
    // Tab is bound in keys.json (mod:sh-search): it reaches the mod as the command `expand`.
    cx.spawn(async (c) => {
      for (;;) {
        let name;
        try {
          name = await nextCommand();
        } catch {
          return;
        }
        if (name === "expand") this.expandSelected(c);
        c.notify();
      }
    });
  }

  // ---- state read from shared(): the toggles, the scopes and the Results section ----

  prefs() {
    return readPrefs(shared(PREFS_KEY));
  }

  sections() {
    return readSections(shared(SECTIONS_KEY), SECTIONS);
  }

  store(state) {
    setShared(SECTIONS_KEY, state);
  }

  // The folder Files shows (the same two functions Files uses, ADR-0012): a click inside a mod keeps the place.
  place() {
    const raw = shared(PIN_KEY), seen = locate({ space: spaces().find((s) => s.active), focus: focused(), panes: panes() });
    const located = { ...placeOf(seen, raw), focus: seen.cwd, asked: readPin(raw)?.path ?? null };
    const next = nextPlace(this.context, { ...located, key: JSON.stringify([located.cwd ?? null, located.on ?? null]) }, focused());
    this.context = next;
    // A change of place drops the filter: its folder belongs to the old one.
    if (this.filter && (this.filter.cwd !== next.cwd || this.filter.on !== next.on)) this.filter = null;
    return next;
  }

  agent() {
    const pick = pickAgent({ agents: agents(), focused: focused(), spaces: spaces(), memory: this.memory });
    this.memory = pick.memory;
    return pick.agent;
  }

  // The folder a hit (or a group) lives in: hit.root, the one its run searched (R72-1); only a hit without one falls back to the vault or the place.
  rootOf(hit, place) {
    return hit.root ?? (hit.scope === "vault" ? vaultRoot() : place.cwd);
  }

  // ---- the run: 250 ms after the last key, at once for a toggle or a scope (AC-C-SRCH-22) ----

  changed(cx) {
    // Typing means the field has the keyboard; make sure of it, from a task (an event handler does not move the focus itself).
    if (!this.fieldFocused) cx.spawn(async () => { this.field.focus(); });
    this.schedule(cx);
  }

  // A key in the Find or the Replace field.
  schedule(cx) {
    const key = typed(this.typing, this.field.value());
    this.typing = key.typing;
    if (key.action === "clear") { this.clear(); cx.notify(); return; }
    cx.spawn(async (c) => {
      await c.sleep(key.wait);
      if (isLatest(this.typing, key.ticket)) this.runNow(c);
    });
  }

  clear() {
    this.clearedSeq = this.runSeq;
    this.result = null;
    this.groups = [];
    this.loading = false;
    this.selected = null;
    this.expanded = [];
    this.contexts = {};
    this.notices = {};
  }

  runNow(cx) {
    const query = this.field.value();
    if (query.trim() === "") { this.clear(); cx.notify(); return; }
    const place = this.place();
    const request = { id: ++this.runSeq, query, prefs: this.prefs(), place: { cwd: place.cwd, on: place.on }, vault: vaultRoot(), tree: this.treeOf(place), folder: this.filter?.folder ?? "", replace: this.replacing ? this.replaceField.value() : undefined };
    this.vaultAsked = request.vault;
    this.treeAsked = request.tree;
    this.loading = true;
    const step = this.queue.ask(request);
    if (step.start) this.start(step.start, cx);
    cx.notify();
  }

  // One run at a time; the newest request waits in one slot and an older answer is never drawn (ADR-0013).
  start(request, cx) {
    cx.spawn(async (c) => {
      const outcome = await this.execute(request);
      const step = this.queue.settle(request.id, outcome);
      if (step.start) this.start(step.start, c);
      else this.loading = false;
      if (step.draw && request.id > this.clearedSeq) this.land(step.draw, request);
      c.notify();
    });
  }

  async engineNow() {
    if (this.redetect) { this.redetect = false; this.engine = await detectEngine(); }
    return this.engine ?? this.engineReady;
  }

  async execute(request) {
    const engine = await this.engineNow();
    const plan = scopePlan({ scopes: request.prefs.scopes, place: request.place, vault: request.vault, folder: request.folder });
    const parts = await Promise.all(SCOPES.filter((scope) => plan[scope]).map(async (scope) => {
      const step = plan[scope];
      if (!step.run) return { scope, ok: false, text: step.text };
      return { scope, ...(await runScope({ scope, root: step.root, engine, prefs: request.prefs, query: request.query, folder: request.folder, replace: request.replace })) };
    }));
    if (parts.some((p) => !p.ok && /^Search could not start/.test(p.text))) this.redetect = true;
    return { parts };
  }

  // The answer of the last run: the hits of every scope, capped together; a scope that did not run or failed says so in words.
  land({ parts }, request) {
    const by = { files: [], vault: [], commits: [] };
    const notes = [];
    let cut = false, trimmed = false;
    for (const p of parts) {
      if (p.ok) { by[p.scope] = p.hits; cut = cut || p.cut; trimmed = trimmed || p.capped; } else notes.push({ scope: p.scope, label: LABEL[p.scope], text: p.text });
    }
    const capped = capHits(by);
    const okCount = parts.filter((p) => p.ok).length;
    this.result = { request, hits: capped.hits, cap: capLine(capped.capped || cut || trimmed, capped.hits.length), notes, failed: okCount === 0 && notes.length > 0 };
    this.groups = groupHits(capped.hits);
    if (!capped.hits.some((h) => hitKey(h) === this.selected)) this.selected = null;
    this.expanded = [];
    this.contexts = {};
    this.notices = {};
  }

  // A toggle or a scope press blurs the field (the press takes the focus); the person goes on typing, so it takes the focus back.
  toggle(id, cx) {
    this.field.focus();
    setShared(PREFS_KEY, togglePref(this.prefs(), id));
    this.runNow(cx);
    cx.notify();
  }

  scope(id, cx) {
    this.field.focus();
    const next = toggleScope(this.prefs(), id);
    if (!next.ok) return;
    setShared(PREFS_KEY, next.prefs);
    this.runNow(cx);
    cx.notify();
  }

  // ---- Replace: draw the new text, open the review or the way back (AC-D5-SRCH-1, 2) ----

  toggleReplace(cx) {
    this.replacing = !this.replacing;
    const field = this.replacing ? this.replaceField : this.field;
    cx.spawn(async () => { field.focus(); });
    this.runNow(cx);
    cx.notify();
  }

  reviewReason() {
    if (this.moved()) return "Searching this worktree";
    return reviewReason({
      query: this.field.value(), remote: this.place().on != null, files: Boolean(this.filter) || this.prefs().scopes.includes("files"),
      engine: this.engine, hits: this.result?.hits ?? [],
    });
  }

  // The review is about what is on screen: the request of the run that is drawn, with the new text as it is in the field now.
  openReview(only) {
    if (!this.reviewReason()) openOverlay(reviewSpec(this.result.request, this.replaceField.value(), only));
  }

  // The Find in folder request (D1): read in render, marked handled, then the work goes through cx.spawn (the render cx dies after render).
  // A request for the root drops the filter; a folder outside the root changes nothing.
  consumeFolder(cx) {
    const place = this.place();
    const found = folderRequest(shared(OPEN_KEY), { handled: this.folderHandled, now: Date.now(), root: place.cwd });
    if (!found) return;
    this.folderHandled = found.id;
    if (found.outside) return;
    this.filter = found.folder ? { folder: found.folder, cwd: place.cwd, on: place.on } : null;
    cx.spawn(async (c) => {
      this.field.focus();
      if (this.field.value().trim() !== "") this.runNow(c);
      c.notify();
    });
  }

  // Another vault than the one of the results on screen: search again by itself, once for each change.
  followVault(cx) {
    const vault = vaultRoot();
    if (!this.result || this.result.request.vault === vault) { this.vaultAsked = undefined; return; }
    if (this.vaultAsked === vault || !this.prefs().scopes.includes("vault")) return;
    this.vaultAsked = vault;
    cx.spawn(async (c) => this.runNow(c));
  }

  // The worktree a place is in; null when its repo has one only, as before there was a bar.
  treeOf(place) {
    return place.pin ?? deepest(listFor(shared(WORKTREES_KEY), place.cwd)?.trees ?? [], place.cwd)?.path ?? null;
  }

  // The results, and a Replace of them, are of another worktree than the one the bar names. A repo with no list keeps them, as before.
  moved() {
    const tree = this.treeOf(this.place()), was = this.result?.request;
    return Boolean(was) && tree !== null && (was.tree ?? this.treeOf({ cwd: was.place.cwd })) !== tree;
  }

  followWorktree(cx) {
    const tree = this.treeOf(this.place());
    if (!this.moved() || this.treeAsked === tree) return;
    this.treeAsked = tree;
    cx.spawn(async (c) => this.runNow(c));
  }

  // The clear Button: the whole folder again, with the same query and the stored scopes.
  clearFolder(cx) {
    this.filter = null;
    this.field.focus();
    this.runNow(cx);
    cx.notify();
  }

  // ---- selection and keys: each key is read once, here (R64-1) ----

  // The hits in the order they are drawn, without the groups that are folded.
  visible() {
    return this.groups.filter((g) => !this.folded.has(g.key)).flatMap((g) => g.hits);
  }

  selectedHit() {
    return this.visible().find((h) => hitKey(h) === this.selected) ?? null;
  }

  // ↑ ↓ move the selection, ↵ opens it, ⌘↵ sends it, Esc drops it. With no hit selected ↵ and ⌘↵ do nothing (Q-B4-7).
  keyDown(e, cx) {
    if (this.worktrees.hasKeys()) return;
    const keys = {
      up: () => this.move(-1, cx), down: () => this.move(1, cx), enter: () => this.act(cx, (hit) => this.openHit(hit, cx)),
      "cmd-enter": () => this.act(cx, (hit) => this.sendHit(hit, cx)), escape: () => this.deselect(cx),
    };
    const press = keys[e.keystroke];
    if (press && press()) cx.stop_propagation();
  }

  act(_cx, fn) {
    const hit = this.selectedHit();
    if (hit) fn(hit);
    return Boolean(hit);
  }

  move(delta, cx) {
    const key = stepHit(this.visible(), this.selected, delta);
    if (key === null) return false;
    this.selected = key;
    const at = this.indexOf[key];
    if (at !== undefined) cx.spawn(async () => { this.scroll.scroll_to_item(at); });
    cx.notify();
    return true;
  }

  deselect(cx) {
    if (this.selected === null) return false;
    this.selected = null;
    cx.notify();
    return true;
  }

  expandSelected(cx) {
    const hit = this.selectedHit();
    if (hit) this.expandHit(hit, false, cx);
  }

  // A press on a hit row: it keeps the keyboard in the Find field (the click blurs it), selects the hit and opens it like ↵.
  clickHit(hit, cx) {
    this.field.focus();
    this.selected = hitKey(hit);
    this.openHit(hit, cx);
    cx.notify();
  }

  // A press on a group header folds or opens that group only.
  clickGroup(group, cx) {
    this.field.focus();
    const folded = new Set(this.folded);
    if (folded.has(group.key)) folded.delete(group.key); else folded.add(group.key);
    this.folded = folded;
    cx.notify();
  }

  // ---- open: one request in shared() and the route to the target module (AC-C-SRCH-26 to 30) ----

  openHit(hit, cx) {
    const key = hitKey(hit);
    const plan = openPlan({ hit, place: this.place(), vault: vaultRoot(), state: panelState(layout()) });
    if (plan.ok) {
      this.notices = { ...this.notices, [key]: null };
      setShared(OPEN_KEY, plan.request);
      for (const [name, args] of plan.commands) run(name, args);
      cx.notify();
      return;
    }
    // The target is not there: no request, no route; the hit expands in place and the words say why.
    this.notices = { ...this.notices, [key]: plan.reason };
    if (plan.fallback === "expand") this.expandHit(hit, true, cx);
    cx.notify();
  }

  // ⇥: the hit opens in place with 2 lines above and below (a commit: 4 more lines of its message); a second ⇥ folds it.
  expandHit(hit, openOnly, cx) {
    const key = hitKey(hit);
    if (isExpanded(this.expanded, key)) {
      if (!openOnly) this.expanded = toggleExpand(this.expanded, key);
      cx.notify();
      return;
    }
    this.expanded = toggleExpand(this.expanded, key);
    if (!this.contexts[key]) this.readContext(hit, key, cx);
    cx.notify();
  }

  readContext(hit, key, cx) {
    const place = this.place();
    const land = (ctx) => { this.contexts = landContext(this.contexts, this.expanded, key, ctx); };
    // R22: a remote place reads nothing on this Mac for Files and Commits. The check uses the CURRENT place on purpose: the safe direction.
    if (place.on != null && hit.scope !== "vault") { land({ kind: "message", message: MAC_ONLY }); return; }
    const root = this.rootOf(hit, place);
    if (!root) { land({ kind: "message", message: hit.scope === "vault" ? "No vault folder set" : "No folder for this space" }); return; }
    cx.spawn(async (c) => {
      if (hit.scope === "commits") {
        const out = await readCommit(root, hit.hash);
        land(out.ok ? { kind: "commit", lines: commitLines(out.text) } : { kind: "message", message: "Could not read the commit" });
      } else {
        const file = await readPreview(`${root}/${hit.path}`);
        land(contextView({ size: file.size, text: file.text, line: hit.line }));
      }
      c.notify();
    });
  }

  // ---- Send to agent: `path:line` or the hash, paste only (AC-C-SRCH-36) ----

  sendHit(hit, cx) {
    const place = this.place();
    const plan = sendPlan({ hit, root: this.rootOf(hit, place), agent: this.agent(), remote: place.on != null });
    if (plan.ok) sendToAgent(cx, this.guard, plan);
  }

  // ---- right-click menus and their requests (ADR-0010) ----

  openHitMenu(hit, event, cx) {
    const place = this.place();
    const menu = hitMenu({ hit, root: this.rootOf(hit, place), remote: place.on != null, agent: this.agent(), modules: panelState(layout()).modules, replace: this.menuReplace() });
    openMenu(event, cx, { mod: MOD, items: menu.items, target: menu.target, texts: menu.texts });
  }

  // What the menus need for their Replace row: nothing while the field is closed.
  menuReplace() {
    return this.replacing ? { reason: this.reviewReason() } : undefined;
  }

  openGroupMenu(group, event, cx) {
    const menu = groupMenu({ group, root: this.rootOf(group, this.place()), replace: this.menuReplace() });
    openMenu(event, cx, { mod: MOD, items: menu.items, target: { scope: group.scope, path: group.path }, texts: menu.texts });
  }

  // The one request a popup row posted, run once: only for this mod, younger than 5 s, not run before (by this copy or another).
  // Open, Send and Replace start from a task: the popup posts, this copy does.
  consumeMenu(cx) {
    const done = (Array.isArray(shared(MENU_DONE_KEY)) ? shared(MENU_DONE_KEY) : []).filter((id) => typeof id === "string");
    const request = pendingMenu(shared(MENU_KEY), { mod: MOD, handled: new Set([...this.menuHandled, ...done]), now: Date.now() });
    if (!request) return;
    this.menuHandled.add(request.id);
    setShared(MENU_DONE_KEY, [...done, request.id].slice(-8));
    const only = replaceTarget(request);
    if (only) { cx.spawn(async () => { this.openReview(only); }); return; }
    const hit = readTarget(request.target);
    if (!hit) return;
    if (request.op === "open") cx.spawn(async (c) => { this.openHit(hit, c); c.notify(); });
    else if (request.op === "send") cx.spawn(async (c) => { this.sendHit(hit, c); c.notify(); });
  }

  // ---- render ----

  // The file icon of a Files or Vault group header, only when Files (the owner of the icon set) is in the layout.
  groupIcon(g, dark) {
    if (g.scope === "commits" || !iconsOn(panelState(layout()).modules)) return null;
    const parent = g.folder ? g.folder.slice(g.folder.lastIndexOf("/") + 1) : null;
    return iconFor({ name: g.title, parent, dir: false, dark });
  }

  resultsModel(font, dark) {
    const result = this.result;
    const state = searchState({ ran: Boolean(result), loading: this.loading, error: result?.failed ? result.notes[0].text : null, hits: result?.hits ?? [] });
    return {
      kind: state.kind, text: state.text, font, replacing: this.replacing, cap: result?.cap ?? "", notes: result?.notes ?? [],
      groups: this.groups.map((g) => ({
        key: g.key, scope: g.scope, path: g.path, root: g.root, title: g.title, folder: g.folder, icon: this.groupIcon(g, dark), count: g.count, folded: this.folded.has(g.key),
        rows: g.hits.map((hit) => {
          const key = hitKey(hit);
          const context = isExpanded(this.expanded, key) ? this.contexts[key] ?? { kind: "loading" } : null;
          return { key, hit, selected: key === this.selected, context, notice: this.notices[key] ?? null };
        }),
      })),
    };
  }

  // The Maximize button of the Results header (the shared section header icon, as in the other modules).
  resultsHeader(t, sections) {
    const full = sections.max === "results";
    const onMax = () => this.store(toggleMax(this.sections(), "results", SECTIONS));
    return {
      buttons: [Button("max-results", t, { icon: `${ICONS}/${full ? "restore" : "maximize"}.svg`, variant: "ghost", size: "md", tip: full ? "Restore" : "Maximize", onClick: onMax })],
      onToggle: () => this.store(toggleCollapsed(this.sections(), "results")),
      onMax,
    };
  }

  render(cx) {
    const t = theme(), dark = isDark(t);
    if (this.popup) return MenuPopup.render(t, dark, props(), cx);
    this.place();
    this.consumeMenu(cx);
    this.consumeFolder(cx);
    this.followVault(cx);
    this.followWorktree(cx);
    const prefs = this.prefs(), sections = this.sections();
    const font = settings()?.font_family ?? null;
    const on = {
      group: (g, c) => this.clickGroup(g, c), groupMenu: (g, e, c) => this.openGroupMenu(g, e, c),
      hit: (hit, c) => this.clickHit(hit, c), hitMenu: (hit, e, c) => this.openHitMenu(hit, e, c),
    };
    let body = null;
    if (!sections.collapsed.includes("results")) {
      const built = resultsBody(t, dark, this.resultsModel(font, dark), on, this.scroll);
      this.indexOf = built.indexOf;
      body = built.view;
    }
    const header = moduleHeader(t, { name: "Search", context: this.result && !this.result.failed ? headerText(this.result) : "", full: fullProps() });
    const find = findArea(t, dark, {
      field: this.field, font, toggles: toggleButtons(prefs), scopes: scopePills(prefs), folder: this.filter?.folder ?? "",
      replace: this.replacing ? { field: this.replaceField, reason: this.reviewReason() } : null,
    }, {
      toggle: (id, c) => this.toggle(id, c), scope: (id, c) => this.scope(id, c), clearFolder: (c) => this.clearFolder(c),
      replace: (c) => this.toggleReplace(c), review: () => this.openReview(null), undo: () => openOverlay(undoSpec()),
    });
    const stack = sectionStack(t, { module: "search", state: sections, spec: SECTIONS, bodies: { results: body }, headers: { results: this.resultsHeader(t, sections) } });
    const keys = footerOf(this.engine);
    const bar = footer(t, div().flex_1().min_w(0).truncate().child(keys.hints.join(" · ")), div().flex_none().child(keys.engine));
    const place = this.place(), worktrees = place.on != null ? null : this.worktrees.render(t, place.focus ?? null, place.cwd ?? null);
    return card(t, dark, header, worktrees, find, divider(t), stack, bar).id("search").track_focus(this.focus).on_key_down((e, c) => this.keyDown(e, c));
  }
}
