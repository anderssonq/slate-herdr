// What the branch list of Git does (AC-D4-BR-1 to 3): open, close, and the press that asks for a switch. The list and a card are never
// open together. Functions of the module view `view` (main.js); the list is git-branches-view.js, the write is GitGate's.
import { reasonOf } from "./git-view-model.js";

export function toggleBranches(view, cx) {
  if (view.branches.open) { closeBranches(view, cx); return; }
  view.gate.cancel();
  view.branches.show();
  view.focusSoon(view.branches.filter, cx);
  cx.notify();
}

// The keyboard goes back to the module.
function closeBranches(view, cx) {
  view.branches.close();
  view.focus.focus();
  cx.notify();
}

// Asks to switch to `ref` ({ full, sha } as drawn): opens the card, writes nothing. `drawn` is the snapshot on screen at the press: the
// yes compares with its status text, also when a newer read landed after that draw (R134).
export function askSwitch(view, ref, drawn, cx) {
  if (view.read?.state !== "ready" || view.remote()) return;
  if (view.gate.press("switch", { ...view.read.snap, statusText: drawn.statusText }, ref)) closeBranches(view, cx);
}

export const branchList = (view, t, dark, snap) =>
  view.branches.render(t, dark, { snap, reason: reasonOf("switch", snap, view.lock.busy), now: Date.now() }, {
    // A row kept from a list that closed does nothing.
    pick: (branch, cx) => { if (view.branches.open) askSwitch(view, branch, snap, cx); },
    close: (cx) => closeBranches(view, cx),
  });
