// What the module does with the six writes of lib git-ops.js: the reason a menu row is dimmed, the press that opens the card, its words, and
// the copy of the way back. Functions of the module view `view` (main.js); the writes are GitGate's.
import { agents, notify, panes } from "herdr";
import { confirmText } from "./git-actions.js";
import { isOp, opReason, opText } from "./git-ops.js";
import { agentLines } from "./git-view-model.js";

const contextOf = (view, target) => ({ snap: view.read.snap, stashes: view.refs.stashes, target });

// For the rows of a menu: (action) -> why it cannot run on `target`, or null.
export const whyNotOf = (view, target) => (action) => opReason(action, { ...contextOf(view, target), running: view.lock.busy });

// Opens the card and writes nothing; words when it cannot run. target: lib opReason.
export function askOp(view, action, target, cx) {
  const reason = view.gate.ask(action, contextOf(view, target));
  if (reason) { notify({ title: reason, level: "info" }); return; }
  view.branches.close();
  view.startInput(cx);
  cx.notify();
}

// The text and the notes of a card, of these six and of the others.
export function cardWords(card, input) {
  if (isOp(card.action)) {
    const [text, ...notes] = opText(card, input);
    return { text, notes };
  }
  return { text: confirmText(card, input), notes: card.action === "switch" ? agentLines({ agents: agents(), panes: panes(), root: card.root }) : [] };
}

export function copyBack(command, cx) {
  cx.write_to_clipboard(command);
  notify({ title: "Command copied", level: "success" });
}
