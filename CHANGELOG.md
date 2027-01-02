# Changelog

Versions follow [SemVer](https://semver.org): a new feature raises the second number, a fix the third one. Each version is a git tag.

## 1.15.0

After an update, copy the skill `slate-leader` again if you use it. The mods, the layout, the keys and the themes work as before.

### Changed
- `slate-leader`: the leader no longer shares work with the other agents. It reads their terminals, asks one a short question when the screen does not say it, and tells you who does what. To split a task, use subagents.

## 1.14.0

After an update, copy this mod: `sh-side`. The layout, the keys and the themes do not change.

### Added
- `slate-peers`: a command that lists the other agents of the space, with their state, their repo and the leader.
- `slate-leader`: a skill for Claude Code. The leader shows a plan, shares the parts with the agents of its space, and checks the result. Both are optional: [how to add them](docs/MAINTAINING.md#30-a-leader-that-knows-the-space).

## 1.13.2

After an update, copy this mod: `sh-vault`. The layout, the keys and the themes do not change.

### Fixed
- A note opened in Vault from another module while the open note has unsaved edits shows the question Save, Discard or Cancel at once.

## 1.13.1

After an update, copy these mods: `sh-git` and `sh-files`. The layout, the keys and the themes do not change.

### Fixed
- A row of the right-click menu of Git, and a commit opened in Git from another module, show their result at once.
- New file, New folder and Rename in the right-click menu of Files give the keyboard to the name field.
- A file opened in Files from another module, and the changes of its right-click menu, no longer show "This view could not be re-rendered".
- A line opened from another module in the file that Files shows already is selected.

## 1.13.0

After an update, copy these mods: `sh-side`, `sh-changes`, `sh-rail` and `sh-pane`. The layout, the keys and the themes do not change.

### Added
- Changes shows every repo of a folder that holds several, such as a project with one repo for the api and one for the app: one group for
  each, with its branch and its files. Commit and Stage all work on one repo, and say which. The number in the rail and in the pane header
  is the sum.
- Right-click an agent to mark it as the leader of its space. It has a hat, a bold name and a pin. Agents find it with
  `hc ls --json --label slate.leader=1`.
- A line joins a space to its agents, the Agents list shows the color of the space, and a pinned agent has a small pin.

### Fixed
- A file opened in Changes from another module shows its diff at once, not at the next read.

## 1.12.0

After an update, copy this mod: `sh-rail`. The layout, the keys and the themes do not change.

### Added
- Ask the agent in a terminal to open a note or a file, and it shows in Vault or Files. The agent runs `slate-open <path>[:line]`, which
  you link once (section 28 of `docs/MAINTAINING.md`). While the window draws nothing (covered, minimized or behind a locked screen), the
  last request waits and opens when the window shows.

## 1.11.0

After an update, copy these mods: `sh-subagents`, `sh-rail` and `sh-pane`. The layout, the keys and the themes do not change.

### Added
- The Subagents module is now Agents. It shows the main agent of the focused Claude Code session too: its state, model, time and
  tokens, and what it did in each turn.
- Timeline view: one block per message you sent, with a folded line of steps, the files changed in that turn and a card for each
  subagent it launched. A nested subagent sits under its parent.
- A map of the session above the list: one line for the main agent and one branch for each subagent, from left to right by time. The
  length of a branch is how long the subagent took. Press a branch to open that subagent; press a turn number to go to that turn.
- The detail has a Prompt tab with the instruction a subagent received, and the main agent has Result and Steps too.

### Changed
- The text of a subagent that kept writing after it finished is read to the end.
- Blocks that the harness adds to a message are not shown as your text.

### Known limits
- A file in the list of files changed does not open Changes yet.

## 1.10.1

After an update, copy these mods: `sh-changes`, `sh-git`, `sh-files`, `sh-side`, `sh-vault`, `sh-browser`, `sh-rail`, `sh-pane` and
`sh-subagents`. The layout, the keys and the themes do not change.

### Changed
- Herdr draws and reads less while nothing changes. Changes, Git, Files and the sidebar draw again only when a read brings something new,
  and Git reads the history only when a branch, a tag or a HEAD moved. In the demo window, with an agent that writes files and Files shown:
  from 6-8 % of CPU to 4-6 %. At rest it is the same as before, 2-5 %.
- Files, Vault and the sidebar wait for a short quiet (0.6 s, at most 2.5 s) after a burst of writes before they read again. Vault reads
  nothing while it is hidden, and reads when you show it.
- While another app is in front, Changes, Git, Files and the count of the rail read at a third of their rate. The notice of a finished
  subagent keeps its rate.
- The list of local servers of Browser reads when you show it and every 30 s, not every 5 s.
- The header of a pane with no working subagent reads every 15 s.

## 1.10.0

After an update, copy these mods: `sh-menu` (new), `sh-vault`, `sh-files`, `sh-rail` and `sh-palette`. Also copy
`layouts/slate-herdr.json`. The keys and the themes do not change.

### Added
- Right-click a terminal: "Split right and open an agent" and "Split down and open an agent". Beside the menu opens a list of the agents
  you have installed, and the one you pick starts in the new pane.

### Changed
- Vault: going back to reading (the pencil, Done or `⌘E`) saves the note. A note that changed on disk is still not overwritten: it asks.
- Vault has a new icon, a cut gem.

### Fixed
- New note, New folder, New file and Rename no longer fail with "this input state has been released" after a layout switch.

## 1.9.0

After an update, copy these mods: `sh-pane`, `sh-side`, `sh-tabs`, `sh-subagents` and `sh-git`. Also copy `layouts/slate-herdr.json` and
its picture, `layouts/slate-herdr.svg`. The keys and the themes do not change.

### Added
- Settings → Look → Animations, Off by default. On brings back the arc that turns and the light that breathes while an agent works.

### Changed
- A working agent has a still pulse in place of the arc that turned: in the sidebar, the tabs and Subagents. The running checks of Git use
  it too. The light of the pane is still.
- Herdr uses less CPU while an agent works: in the demo window, from 13-20 % to 3-5 %.

### For contributors
- `npm run types` checks the types of `lib/` with TypeScript. The mods are still plain JavaScript, with no build step.

## 1.8.0

After an update, copy these mods: `sh-browser` (new), `sh-rail`, `sh-side`, `sh-vault` and `sh-subagents`. Also copy
`layouts/slate-herdr.json`. The keys and the themes do not change. Browser needs `brew install terminal-browser`.

### Added
- Browser: a real Chromium in the side panel, with tabs, an address bar, back, forward and reload. It lists the local servers that run now.
- A `⌘`-click on a web link in a terminal, or a press on one in Vault or Subagents, asks where to open it: here, in your browser, or copy it.
- One list: a second view of the left sidebar, with every agent and its helpers under its space. The agents that need you, then the
  pinned ones, stay in a strip on top. Two lists is still the default. Change it with the button over the sidebar, or in
  Settings → Look → Sidebar view.

## 1.7.1

Nothing to copy: the mods, the layout, the themes and `keys.json` do not change.

### Fixed
- The tests of Git no longer go red at times when git is slow. They wait for the reads after a write, not a fixed time.

## 1.7.0

After an update, copy these mods: `sh-vault` and `sh-tabs`. Also add `cmd-shift-b` of `keys.json` to your keys. The layout and the themes
do not change.

### Added
- Even out panes: every pane of the tab gets the same size. A button in the tab row (only while the tab is split), `⇧⌘B`, or
  "Even out panes" in Search or run.

### Fixed
- Vault keeps your place. The tree stays where it was when a note opens, and a note comes back to the line you were on after Edit, Save
  and Done, or after you look at another note. Edit opens near the lines you were reading.

## 1.6.0

After an update, copy these mods: `sh-subagents`, `sh-rail`, `sh-pane` and `sh-side`. Also copy `layouts/slate-herdr.json`. The keys and the
themes do not change.

### Added
- Spaces show their agents: a seal on the row says the most urgent state and how many there are. A press on it opens them under the space,
  and a press on an agent goes to its pane. One that needs you shows by itself. A folded folder and the narrow rail show the state too.
- The border of the left sidebar can be dragged, like the one of the side panel. The rail at the right stays fixed.

### Changed
- In a narrow sidebar the name of a space stays whole and its branch gives way.
- "Search or run" has its own mark: the Herdr ram in the dark with an S on it.

### Fixed
- Subagents no longer stays on "Loading…". When Herdr leaves a call without an answer, the module, the number of subagents in the rail and the
  button in the pane header give it up and read again. The list shows before the steps are read.

## 1.5.0

After an update, copy these mods: `sh-subagents`, `sh-rail` and `sh-pane`. Delete the old `mods/sh-subagents/subagents-steps-view.js`. The
layout, the themes and `keys.json` do not change.

### Added
- A press on a subagent opens its detail, with a Result tab and a Steps tab. In the narrow panel it takes the place of the lists, with a
  button back; at full width it is beside them.
- The result is whole, with no "Show all". Each step says how long it took and shows short paths. "Only failed" keeps the failed steps,
  and a press on a step shows its text as written.

### Fixed
- A subagent that its parent stops no longer stays as Working. It shows as Stopped, in Finished, and leaves the counts.

## 1.4.0

After an update, copy these mods: `sh-files`, `sh-usage` and `sh-rail`. Also copy `layouts/slate-herdr.json` and the two themes
(`slate_herdr.json` and `slate_herdr_light.json`). `keys.json` does not change.

### Added
- Open a file in a standalone editor window, with the same preview, editing and save guards as the Files panel. Close and Escape ask
  before you lose unsaved edits.
- Brighter syntax colors and clearer text selection in both themes.
- Usage reads current OpenCode versions, with the full stats (tokens, sessions, prompts, cost). The footer shows the change in the last
  five hours as a share of the seven-day total.

### Fixed
- The side panel resizes only at the border between the work area and the panel. The sidebar and the rail no longer move, the rail
  buttons are centered and there is no gap between the panel and the rail.

## 1.3.0

After an update, copy these mods: `sh-side`, `sh-rail`, `sh-files`, `sh-search`, `sh-changes`, `sh-git`, `sh-vault`, `sh-subagents`,
`sh-replace` and `sh-usage`. The layout, the themes and `keys.json` do not change.

### Added
- Review the work that an agent does in another git worktree, with no new space and no change of focus. A bar under the header of Files,
  Search, Changes and Git lists the worktrees of the repo, with their changed files, their commits and the agent inside. A press shows
  that worktree in the four modules, and × follows the focused pane again. A dot marks the worktrees that changed since you last saw
  them. Review opens Git with what the branch adds to its base. The bar shows only in a repo with two or more worktrees.
- The file column of Changes in full width can be dragged to another width. It is kept, and a double click on the line goes back to 260 px.
- A section with nothing in it folds to its header and leaves its room to the others: Working, Finished and Steps in Subagents, Preview in
  Files, Commit and Refs in Git, Note and Graph in Vault. It opens again, as you left it, when something comes.

### Fixed
- Replace is off while the results of Search are of another worktree than the one shown, and the search runs again there.

## 1.2.0

### Added
- While an agent works, a soft light breathes on the top edge of its pane. It fades in when the agent starts and out when it stops.
  It takes the place of the circle that turned in the header.
- The header of a pane has a small button with the subagents that work in it, and one with the changed files of its folder. A press
  opens Subagents or Changes on that pane. Each one shows only while there is something to see.
  After an update, copy `mods/sh-pane` and `layouts/slate-herdr.json` too.

### Fixed
- The circle of a Working subagent turns, as in the sidebar. One with no activity for 10 minutes stays still.

## 1.1.0

### Added
- "Search or run" finds spaces and agents, next to every command: by name, branch, machine, task, program or state. `⇧⌘P` opens it.
  After an update, copy `mods/sh-palette` too and merge the new key of `keys.json`.
- Subagents shows the result as Markdown: titles, lists, tables, code and links. "Show all" uses the free height.

### Fixed
- Long lines of a subagent's result no longer sit on top of each other, and its lists and code keep their indent.

## 1.0.1

### Fixed
- Search finds notes in the vault you choose in the Vault module. Before, it saw only the vault of Herdsidian. A query on
  screen runs again when you choose another vault. After an update, open Vault once.
- `npm test` skips the one test that needs a private file of the owner, so a clone does not fail on it.

## 1.0.0

First public version.

- The layout: spaces and agents, terminals, one side panel and a rail, in dark and light glass.
- Six modules in the panel: Files, Search with Replace, Changes, Git, Vault and Subagents.
- Usage in the footer, with a forecast of the week.
- Folders and an Archived section for spaces and agents.
- A demo window with invented data, and the recipe to build the layout from an empty folder.
