// The right-click menu of a pane as plain data: its rows, the agents it offers, where the list of agents opens and what a press runs.
// Pure: no imports. main.js draws it.

export const MENU = { row: 31, pad: 5 };
export const LIST = { width: 210, rows: 12 };
const MARGIN = 8;

// The machine of the pane's space: agents are looked for where the pane runs. null = this Mac.
export function machineOf(pane, spaces) {
  const tab = pane?.tab;
  return spaces.find((s) => (s.tabs ?? []).some(({ id }) => id === tab))?.machine ?? null;
}

// The rows: { id, label, icon, command, args } runs a command, { id, label, icon, agents: direction } opens the list of agents.
// `last` = a line above it. target = { pane, terminal }, the ones that were clicked.
export function paneRows({ target, panes, terminals }) {
  const { pane, terminal } = target ?? {};
  const term = terminals.find(({ address }) => address === terminal);
  // A kept sub-agent can go back under its parent, still running.
  const parent = term?.parent && terminals.find(({ address }) => address === term.parent);
  // Once they go to the program, Shift+right-click still opens this menu.
  const toProgram = term?.labels?.["herdr.right-click"] === "program";
  // A terminal shown outside a tab has no pane to split, zoom or close: its pane is the id of the block.
  const inTab = panes.some((p) => p.pane === pane);
  const row = (id, label, icon, command, args) => ({ id, label, icon, command, args });
  return [
    ...(inTab ? [
      row("rename", "Rename", "square-pen", "pane.rename", { pane }),
      row("split-right", "Split right", "panel-right", "pane.split", { direction: "right", pane }),
      { id: "agent-right", label: "Split right and open an agent", icon: "panel-right", agents: "right" },
      row("split-down", "Split down", "panel-bottom", "pane.split", { direction: "down", pane }),
      { id: "agent-down", label: "Split down and open an agent", icon: "panel-bottom", agents: "down" },
      row("zoom", "Zoom", "square", "pane.zoom", { pane }),
    ] : []),
    ...(term ? [toProgram
      ? row("right-click", "Use Herdr right-click menu", "terminal", "terminal.right_click", { terminal, to: "menu" })
      : row("right-click", "Send right-clicks to pane", "terminal", "terminal.right_click", { terminal, to: "program" })] : []),
    ...(parent ? [row("send-back", `Send back to ${parent.name || parent.address}`, "terminal", "terminal.park", { terminal })] : []),
    ...(inTab ? [{ ...row("close", "Close pane", "x", "pane.close", { pane }), last: true }] : []),
  ];
}

// The agents that can start, in the order Herdr gives them (most picked first).
export const installedAgents = (known) => (Array.isArray(known) ? known.filter((a) => a?.installed && Array.isArray(a.run) && a.run.length > 0) : []);

// What a press on an agent runs: the pane that was clicked is split and the agent starts in the new one.
export const startAgent = (agent, direction, pane) => ["pane.split", { direction, pane, argv: agent.run }];

export const listHeight = (count) => Math.min(count, LIST.rows) * MENU.row + 2 * MENU.pad;

// Where the list opens: beside the menu, its first row level with row `index`; at the left when the right has no room, and always inside the
// window. `box` is the menu in window pixels; sizes grow with the zoom, places do not. An unknown box or window gives "pointer".
export function listPlace({ box, index, count, viewport, zoom = 1 }) {
  if (![box?.x, box?.y, box?.width, viewport?.width, viewport?.height].every(Number.isFinite)) return "pointer";
  const width = LIST.width * zoom, height = listHeight(count) * zoom;
  const right = box.x + box.width;
  const x = right + width + MARGIN <= viewport.width ? right : box.x - width;
  const y = box.y + index * MENU.row * zoom;
  const inside = (at, room, view) => Math.max(MARGIN, Math.min(at, view - room - MARGIN));
  return { x: inside(x, width, viewport.width), y: inside(y, height, viewport.height) };
}

export const step = (at, by, count) => (count ? (at + by + count) % count : 0);
