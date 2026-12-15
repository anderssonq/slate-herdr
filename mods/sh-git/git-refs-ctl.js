// What a press in the Refs section of Git does (AC-D4-REF-2): fold a group, show the commit of a branch or a tag, show a stash.
// Functions of the module view `view` (main.js); the list and what it remembers are in git-refs-view.js.
import { marksFor } from "./git-hub-ctl.js";

// A branch or a tag: its commit, in History and in the detail. A stash stands in for a commit in the detail only.
export function showRef(view, row, cx) {
  if (row.kind === "stash") {
    const { hash, base, message, at } = view.refs.stashes.find((s) => s.hash === row.sha);
    view.select(hash, cx, { hash, parents: [base], subject: message, author: "", at });
    view.openDetail(cx);
  } else view.showCommit(row.sha, cx, true);
  cx.notify();
}

function press(view, key, cx) {
  const { snap } = view.read;
  view.focus.focus();
  if (view.refs.toggle(snap, key)) { cx.notify(); return; }
  const row = view.refs.rowOf(snap, key);
  if (row) showRef(view, row, cx);
}

// menu(key, event, cx): the right press on a row.
export const refsSection = (view, t, dark, snap, menu) => view.refs.render(t, dark, { snap, selected: view.selected, now: Date.now(), marks: marksFor(view) }, {
  item: (key, cx) => press(view, key, cx), menu,
});
