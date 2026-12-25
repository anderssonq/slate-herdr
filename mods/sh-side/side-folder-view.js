// Folders of the Spaces list, the part that touches Herdr: the stored model, "New space here", a folder's header and
// the popup that asks a name. The model itself is side-folders.js.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { closeOverlay, machines, notify, props, run, setShared, shared, spaces } from "herdr";
import { AgentList } from "./agents.js";
import { archive } from "./side-archive-view.js";
import { NAME_MAX, addFolder, cleanName, folderById, folderOf, foldersRecord, listSpaces, moveSpace, readFolders, renameFolder } from "./side-folders.js";

const FOLDERS_KEY = "space.folders";
const PARENTS_KEY = "space.folders.parents";
const WAITING_KEY = "folders.newSpaces";
const WAIT = 60000;
const INDENT = 14;

export const indent = (depth) => 8 + INDENT * depth;
export const loadFolders = () => readFolders(shared(FOLDERS_KEY), shared(PARENTS_KEY));

// Writes only what `change` changed: every write redraws every mod.
export function changeFolders(change) {
  const before = loadFolders();
  const next = change(before);
  if (next === before) return;
  const differs = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
  if (differs(next.parents, before.parents)) setShared(PARENTS_KEY, next.parents);
  if (differs(foldersRecord(next), foldersRecord(before))) setShared(FOLDERS_KEY, foldersRecord(next));
}

// The same, for a change that needs a place for every space: the store may not list them all yet.
export const arrangeFolders = (change) => changeFolders((m) => change(listSpaces(m, spaces().map((s) => s.id))));

// Listed first: the real order then puts it last, and Restore finds its old place in the store.
export function archiveSpace(id) {
  arrangeFolders((m) => m);
  archive("spaces", id);
}

// "New space here": the command gives no id, so the press waits in the mod's storage (the menu closes at once) and the
// list files the first space on that machine that was not there before (R130).
function waiting() {
  try {
    const value = JSON.parse(localStorage.getItem(WAITING_KEY) ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch { return []; }
}

// Why no space can be made in the folder now; null when it can. The spaces of a machine that is not ready are not all
// listed, so an old one would pass for the new one when it is back.
export function newSpaceProblem(folder) {
  if (machines().some((m) => (m.name ?? null) === folder.on && m.layout === "ready")) return null;
  return `${folder.on ?? "This computer"} is not ready: no space can be made there now.`;
}

export function newSpaceIn(folder) {
  const problem = newSpaceProblem(folder);
  const press = { folder: folder.id, on: folder.on, known: spaces().map((s) => s.id), at: Date.now() };
  try {
    if (problem) throw new Error(problem);
    run("space.new", { machine: folder.on ?? "" });
  } catch (e) {
    notify({ title: "New space failed", body: String(e?.message ?? e), level: "error" });
    return;
  }
  localStorage.setItem(WAITING_KEY, JSON.stringify([...waiting(), press]));
}

export function fileNewSpaces(m, sp, now) {
  const presses = waiting();
  if (!presses.length) return m;
  const filed = [];
  let next = m;
  const left = presses.filter((p) => {
    if (now - p.at > WAIT) return false;
    const made = sp.find((s) => (s.machine ?? null) === p.on && !p.known.includes(s.id) && !filed.includes(s.id));
    if (!made) return true;
    filed.push(made.id);
    next = moveSpace(next, made.id, { folder: p.folder });
    return false;
  });
  if (left.length < presses.length) localStorage.setItem(WAITING_KEY, JSON.stringify(left.map((p) => ({ ...p, known: [...p.known, ...filed] }))));
  return next;
}

// `state`: the most urgent one of the agents in it; a folded folder shows it. `isTarget`: a space dragged over it would go in.
export function folderRow(t, { name, depth, folded, count, state, id }, isTarget) {
  const held = `${count} ${count === 1 ? "space" : "spaces"}`;
  return h_flex().id(`folder-${id}`).h(28).pl(indent(depth)).pr(8).gap(9).flex_none().items_center().rounded(7).text_color(t.muted)
    .when(isTarget, el => el.bg(t.selected)).when(!isTarget, el => el.hover(s => s.bg(t.hover))).cursor_pointer()
    .tooltip([name, held, state === "blocked" ? "one needs you" : "", folded ? "click to open" : "click to fold"].filter(Boolean).join(" · "))
    .child(h_flex().w(15).flex_none().justify_center().child(svg("mods/workspace-chrome/folder.svg").size(14).flex_none().text_color(t.dim)))
    .child(div().flex_1().min_w(0).truncate().font_medium().child(name))
    .when(isTarget, el => el.child(div().flex_none().text_size(11).text_color(t.foreground).child("Move here")))
    .when(folded && state && state !== "idle", el => el.child(AgentList.mark(t, state, true)))
    .when(folded, el => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(String(count))))
    .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none().text_color(t.dim));
}

function nameProblem(text) {
  const length = [...cleanName(text)].length;
  if (!length) return "Type a name for the folder.";
  return length > NAME_MAX ? `A name has ${NAME_MAX} characters at most; this one has ${length}.` : null;
}

// The popup that asks a folder's name. options: { rename: folderId } | { parent: folderId } (a subfolder) | { space: id }
// (a folder that takes the place of this space and holds it).
export class FolderName {
  constructor(options, cx) {
    this.options = options;
    this.problem = null;
    this.input = InputState.new({ value: options.rename ? folderById(loadFolders(), options.rename)?.name ?? "" : "", placeholder: "Folder name" });
    this.input.on("change", (_e, cx) => { this.problem = null; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.submit(cx));
    this.input.focus();
    // The menu that opened this popup gives the keyboard back when it closes, after the first focus.
    cx.timer.after(600, () => this.input.focus());
  }

  submit(cx) {
    const name = this.input.value();
    this.problem = nameProblem(name);
    if (!this.problem) {
      this.save(name);
      closeOverlay(props().overlay);
    }
    cx.notify();
  }

  save(name) {
    const { rename, parent, space } = this.options;
    if (rename) { changeFolders((m) => renameFolder(m, rename, name)); return; }
    const id = `fd${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    if (parent) { changeFolders((m) => addFolder(m, { id, name, parent })); return; }
    const on = spaces().find((s) => s.id === space)?.machine ?? null;
    arrangeFolders((m) => moveSpace(addFolder(m, { id, name, on, parent: folderOf(m, space)?.id, dest: { before: space } }), space, { folder: id }));
  }

  render(t) {
    const button = (id, label, primary, action) => h_flex().id(id).h(28).px(12).items_center().rounded(8).border_1()
      .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
      .text_size(12.5).font_medium().cursor_pointer().hover(s => s.opacity(0.88)).on_click(action).child(label);
    const { rename, parent } = this.options;
    return v_flex().w_full().min_h(0).p(16).gap(12).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        closeOverlay(props().overlay);
        cx.stop_propagation();
      })
      .child(div().text_size(14).font_semibold().child(rename ? "Rename folder" : parent ? "New subfolder" : "New folder"))
      .child(h_flex().id("folder-name-input").h(32).px(8).items_center().rounded(4).border_1().border_color(t.input).bg(t.surface)
        .child(Input.new(this.input).flex_1().min_w(0).text_size(13).text_color(t.foreground)))
      .when(this.problem !== null, el => el.child(div().text_size(12).text_color(t.foreground).child(this.problem)))
      .child(h_flex().gap(8).justify_end()
        .child(button("folder-name-cancel", "Cancel", false, () => closeOverlay(props().overlay)))
        .child(button("folder-name-ok", rename ? "Rename" : "Create", true, (_e, cx) => this.submit(cx))));
  }
}
