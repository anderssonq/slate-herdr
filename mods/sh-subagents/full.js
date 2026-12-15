// Full width, one path for the rail key and the module header button (ADR-0009). Reads layout() each time; keeps no state.
import { layout, run, shared, setShared } from "herdr";
import { FULL_KEY, panelState, routeFull } from "./panel.js";

export const fullOn = () => panelState(layout()).full;

export function toggleFull() {
  const { commands, record } = routeFull(panelState(layout()), shared(FULL_KEY));
  setShared(FULL_KEY, record);
  for (const [name, args] of commands) run(name, args);
}

// onToggle uses no cx: a stale one must not matter.
export const fullProps = () => ({ on: fullOn(), onToggle: () => toggleFull() });
