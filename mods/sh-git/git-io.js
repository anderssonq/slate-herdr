// The Herdr side of Git: the io the gate and the reads get, Send to agent. Everything pure is elsewhere.
import { exec, readTextFile, run, focused, notify } from "herdr";
import { sendText } from "./send.js";

export const io = { exec, readTextFile };

// Copies the plan's text, focuses the agent's terminal and pastes only when the focus reached it. Never presses Enter.
// `guard.sending` blocks a second send while one runs. -> false when nothing was started.
export function sendToAgent(cx, guard, plan) {
  if (!plan.ok) return false;
  return sendText(cx, guard, plan, { run, focused, notify });
}
