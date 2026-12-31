# Slate Herdr

A black and white window for a person who runs coding agents all day. Spaces and agents are on the left, the
terminals are in the middle, and a 40 px rail on the right opens one tool at a time beside them: Files, Search,
Changes, Git, Vault, Agents or Browser. The sidebars and the tab row are dark glass over the blurred desktop. The
terminal and the open module are solid cards, 8 px from the edges. Nearly everything is a warm off-white on
almost black. The color comes from the content: code, diffs, file and program icons, and a small square for each
space.

![Slate Herdr](preview.png)

## What you see

One row: sidebar 268 px, work column (the rest), side panel 348 px, rail 40 px. No title bar. The macOS window
buttons are at [12, 16]. A 1 px line, foreground at 10 %, goes around the window.

**Colors.** Two theme files, dark and light. The system appearance picks one.

| Use | Theme name | Dark | Light |
|---|---|---|---|
| Glass | `canvas`, `chrome` | `#14120B` at 74 % | `#F1F1F1` at 84 % |
| Cards, terminal, menus | `surface`, `popover` | `#1B1913` | `#FBFBFB` |
| Selected, hover, filled buttons | `raised`, `hover`, `selected` | `#2D2B26` | `#E9E9E9` |
| Lines of cards | `border` | `#2E2C26` | `#D8D8D8` |
| Outline of fields and pills | `input` | `#6A6854` | `#767676` |
| Text | `foreground` | `#EDECEC` | `#121212` |
| Second text, resting icons | `muted`, `dim` | `#969592` | `#666666` |
| Main button, count badges | `solid`, `accent`, `ring` | `#EDECEC` | `#26251E` |
| Added line: sign, fill | `diff_add`, `diff_add_bg` | `#3FBF8F`, `#1F2D22` | `#0F760F`, `#DFECDF` |
| Removed line: sign, fill | `diff_del`, `diff_del_bg` | `#F65F5F`, `#351F1A` | `#B92C2C`, `#F5E3E3` |
| Changed word: added, removed | `diff_add_word`, `diff_del_word` | `#2A4A35`, `#5A2B24` | `#BFE0C2`, `#F2C4C4` |
| Code in a diff: comment, string | `code_comment`, `code_string` | `#B5B4AE`, `#E3B878` | `#565656`, `#7A4700` |
| Code in a diff: number, keyword | `code_number`, `code_keyword` | `#8FBFF0`, `#D7A5E8` | `#1F5490`, `#7A2E9C` |

`working`, `blocked` and `done` have the text color on purpose. Four accents (`mark_1` to `mark_4`: `#F54E00`,
`#C08532`, `#3A6A9F`, `#238636`) color the nodes of the note graph and mean nothing. Links in notes are
underlined, in the text color. A `link` color (`#EB5600`, light `#B83F00`) is in the themes, but nothing draws with it yet.

**Type.** System UI font: 13 for text, 14 weight 600 for a module title, 12 for section titles and 11 for
captions. Code is 12 in the mono font of the person. Cards have a radius of 8, rows and text fields 4. Buttons
are pills, 24 or 28 px high.

**Left to right:**

1. **Sidebar** (glass). A 46 px top row with the fold button, and a square "Search or run" field: it opens a popup that
   finds spaces, agents and commands in one list. **Spaces**:
   a 10 px square with a radius of 2 in the color of the space (or its letter, an option), the name, the branch, the commits ahead, and for a space with agents a seal: the shape of the
   most urgent state and the count. A press on the seal shows a 28 px row for each agent under the space, and a press on a row goes to its
   pane. An agent that needs you shows although the space is closed. Then folders and a folded
   "Archived". **Agents**, under a divider that can be dragged: the groups Needs you, Done, Working and Idle,
   each with its count. A row has the icon of the program, the space, the task, the age and a 12 px shape. The
   footer is 32 px: the machine, the Usage pill and Settings. An option (and a button in the top row) joins both in one list: every
   space shows its agents and their helpers, and a strip on top, outside the scroll area, holds the agents that need you and the pinned ones.
2. **Work.** A 46 px tab row with tabs of 30 px. The active tab has the fill of the terminal card and joins it
   with no line between them. At the right end, a button shows or hides the side panel. Below, the terminal card:
   a 32 px header (program, folder, branch, state, a button for the
   subagents at work and one for the changed files) and the terminal, with a padding of [6, 18].
3. **Side panel.** One card, 340 px and an 8 px gutter. The module header is 44 px: the name, a short context,
   the module's buttons, Expand. Under it, sections with 28 px headers that fold and can be dragged to resize:
   - **Files**: Tree (26 px rows, file icons, M and U at the right) and Preview (an editor with line numbers).
     The preview starts folded, and a press on a file opens it. The same is true for Diff, Commit and Note below.
   - **Search**: the Find field; Match case, Whole word, Regex and Replace; the scopes Files, Vault and Commits;
     the results by file with a count. The match is brighter. With Replace on, the old text is struck through
     with the new one beside it.
   - **Changes**: Staged and Not staged, with +N and −N; the diff with Split, Wrap, Whole file and Viewed; the
     commit message, Commit N files and Stage all.
   - **Git**: the branch, which opens a list; Fetch, Pull, Push, Branch and Stash; the open pull request of the
     branch; History with its lanes, initials and branch chips; the selected commit; Refs, folded.
   - **Vault**: the notes tree, the note as a page, and a local graph that the Views button shows.
   - **Agents**: a summary (title, state, model, time, and the tokens of the main agent and of the subagents apart),
     then a timeline by turns: each message of the person opens a turn, with one summary line for the steps of the
     main agent (a press shows them), the files changed in that turn, and a card (with no bar) for each subagent under
     the step that launched it. Above the list, a horizontal session map (time left to right, at most 4 lanes) shows
     which subagents ran at the same time and for how long; a press on a branch opens that subagent, one on a turn
     number scrolls to the turn. "Subagents · n" swaps the timeline for the Working and Finished lists. A press shows
     the detail of the main agent or of a subagent in place of the view (at full width, beside it): Result, Steps and
     Prompt tabs.
4. **Rail** (glass). Six round 32 px buttons with 18 px line icons, 4 px apart. The open module has a `raised`
   circle. Changes and Agents have a 15 px badge with a count. The button at the bottom hides the panel.

**Usage** is a dialog of 880 x 620: a sentence of forecast for each agent, then a card for each one. A limit is
a big percent over a ruler. The solid part is used, the striped part is the forecast, and a tick marks an even
pace. Under it, the week as a line against the even pace.

## How it behaves

**Agent status** is a shape in the text color, never a color.

| Status | Shape | In the list |
|---|---|---|
| blocked | triangle | "Needs you", first |
| done | check | "Done", until you look at it |
| working | a pulse line | "Working" |
| idle | pause | "Idle" |

A subagent of the focused pane adds one to the badge of its rail button while it works. When it finishes, a
notice says `<type> finished`, and a press on the notice opens the module.

**Worktrees.** In a repo with two or more git worktrees, Files, Search, Changes and Git have a 28 px bar under the header: the branch
shown, its folder or "following the pane", and how many others changed. A press opens the list: the branch, the agent inside, the files,
+N −N, the commits over the base and a Review button. A pick holds for the four modules and for every pane of the repo, until × or the end
of the run. It never changes by itself, because these modules write. The Changes button of the rail has a 6 px dot when another worktree
changed since it was last shown.

**Rail and keys.** A press on a module shows it. On the open module it hides the panel, and on another one it
switches. `⇧⌘E` Files, `⇧⌘F` Search, `⇧⌘G` Changes, `⇧⌘H` Git, `⇧⌘O` Vault, `⇧⌘M` full width, `⇧⌘B` even out panes, `⇧⌘U` Usage, `⇧⌘P` Search or run.
Drag a rail button to move it. The order is kept.

**Full width** hides the work column, and the panel takes its place. The left sidebar stays. The next press gives the
old width back. From 700 px, Changes puts the file lists in a 260 px column and the diff beside them. The line between them can be
dragged (180 px at least, and 320 px stay for the diff), and a double click on it goes back to 260 px.

**Hover.** A row or an icon button gets the `hover` fill, and an icon button has a tooltip. On a space or an agent
the archive button appears. On the Usage pill a small card opens with the limits of each agent, and that is when
they are read.

**Presses.** A section header folds, and a double press makes it the only one open. A section with nothing in it stays folded to its
header until something comes; then it is as the person left it. A search result opens in the
module that owns it, at the line. A commit shows its files, and a file its diff. A wikilink opens the note. A
right-click opens a menu in the trees, the lists, the history and the results.

**Writes.** Stage, unstage and Fetch run at once. Every other git write, Stage all too, opens a card with what will happen, reads
the repo again at "yes", and does nothing when it changed. Pull is fast-forward only and push never forces.
Deleted files go to the Trash. A save compares the file with what was loaded and never overwrites a newer one.
"Send to agent" pastes a path in the prompt and does not press Enter.

**Motion.** By default no mark of a working agent moves: an endless animation makes Herdr draw the whole window all the time. The light on the top edge
of a pane whose agent works only fades in and out. With the option Animations on, an arc that turns once
every 900 ms takes the place of the pulse, and the light breathes over 3 s. With it off, only the bar of Browser moves, while a page loads.

## Built from

**The layout tree** (`layouts/slate-herdr.json`), cloned from the shipped `main` of Herdr 0.1.21:

```
root  row, window_blur, background and colors.background #00000000, terminal_opacity 0
├ body         row, resizable: the sidebar border can be dragged
│ ├ sidebar      column 268 (min 44, max 480)
│ │ ├ sidebar-top     46  sh-side { part: "top" }, window_drag
│ │ ├ sidebar-lists       spaces, agents: sh-side { part: "spaces" | "agents" }, min 90 each
│ │ └ sidebar-footer  32  sh-usage { part: "foot" }
│ └ work-panel   row, resizable: so can the panel border
│   ├ work         column
│   │ ├ tabs            46  sh-tabs, window_drag
│   │ ├ work-body           sheet-left-margin (8, hidden) · sheet > main · sheet-right-margin 8
│   │ └ work-bottom      8
│   └ side-panel   row 348 (min 280, max 10000), padding [8, 0]
│     ├ side-gutter-left 8  hidden, shown in full width
│     ├ side-body           stack: files, search, changes, git, vault, subagents, browser (a column: its bar, and the page while one is open)
│     └ side-gutter      8
└ rail         40  sh-rail
```

`main` is the terminal block: header `sh-pane` 32, `surface`, radius 8, gap 1, `lone` on, focus line 1 px in
`accent`. `sidebar`, `work`, `side-panel` and `rail` have the glass color as a hex with alpha. The options are
Pane gaps, Sidebar view (Two lists, or One list, which hides the `agents` block), Sidebar button, Space marks, Helpers, Animations (Off by default) and Window glass (Off puts `chrome` on those four and the root).

**The mods:**

| Mod | What it is |
|---|---|
| `sh-side` | A clone of the shipped `sheet-side`, plus shapes, folders, Archived, the agents of a space, the one-list view and the reader of the worktrees |
| `sh-tabs` | A clone of the shipped `sheet-tabs`: joined 30 px tabs, one panel button, and while the tab is split a button that evens out its panes |
| `sh-pane` | A clone of the shipped `sheet-pane`, the header of a terminal: a soft light on the top edge while the agent works, and buttons to its subagents and its changes |
| `sh-rail` | The rail, its badges, full width, and the glass colors when the appearance changes |
| `sh-files`, `sh-search`, `sh-changes`, `sh-git`, `sh-vault`, `sh-subagents`, `sh-browser` | One module each |
| `sh-replace` | The review dialog of Replace: checks, writes, Undo |
| `sh-menu` | The right-click menu of a terminal: the items of the shipped `menu`, and two that split the pane and start an installed agent. The root `terminal_menu` of the layout names it |
| `sh-palette` | The popup of "Search or run": spaces, agents and commands. No block of the layout holds it; `mod.open` shows it |
| `sh-usage` | The footer (`part: "foot"`) and the Usage dialog (`role: "dialog"`) |

It also uses the shipped `sheet-side` (the machines menu), the icons of the shipped `pane`, and the
shipped dialogs, menus and notices.

**How they talk.** A mod cannot import from another one, so each folder has its own copy of the files it shares
(`lib/` has the originals). A module asks another to open something with
`setShared("slate-herdr.open", { id, at, module, path, line })`, then `layout.select`. A request is good for 5
seconds and runs once. A right-click menu is a second copy of the same mod in a popup, with `props.menu`: it draws
the rows, and the first copy does the work. The folded sections, the rail order and the diff settings are in `shared()` too.

**`herdr` functions:** `agents`, `appHome`, `checking`, `closeOverlay`, `commands`, `exec`, `focused`, `hc`, `home`, `keys`,
`knownAgents`, `layout`, `layoutOptions`, `layouts`, `machines`, `nextCommand`, `notify`, `openOverlay`, `panes`, `pickFolder`,
`props`, `readTextFile`, `run`, `setAgentOrder`, `setShared`, `settings`, `shared`, `spaces`, `terminals`, `theme`, `themes`,
`updates`, `watchFolder`, `window`, `writeTextFile`.

**Commands:** `layout.select`, `layout.show`, `layout.hide`, `layout.toggle`, `layout.resize`; `terminal.paste`,
`terminal.pin`, `terminal.peek`; `pane.focus`, `pane.split`, `pane.zoom`, `pane.rename`, `pane.close`; `terminal.right_click`, `terminal.park`; `space.new`, `space.close`, `space.rename`, `space.move`,
`space.select`; `tab.select`, `tab.close`, `tab.move`, `tab.rename`, `tab.next`, `tab.prev`; `window.close`,
`window.minimize`, `window.maximize`; `mod.open`, `app.settings`.

**Programs:** `git`; `rg` (else `git grep`); `gh` for pull requests; `/usr/bin/trash`, `find`, `stat`, `awk`,
`sips`, `open` and `osascript` for files, pictures and the clipboard; `/usr/bin/jq` and `pgrep` for Agents;
`/usr/bin/security`, `plutil` and `curl` for the limits of Claude Code; `opencode stats`.

**What it reads for agents.** Agents: `hc get <terminal> --json` gives the process, then
`~/.claude/sessions/<pid>.json` gives the session, and its `subagents/` folder under `~/.claude/projects` has one
meta file and one transcript for each; the transcript of the main agent is the `<session>.jsonl` beside it. Usage: the last `token_count` line of `~/.codex/sessions`; for Claude Code
one `GET https://api.anthropic.com/api/oauth/usage` with the login of the Keychain, when you point at Usage or
open it.

**Art.** Line icons, 24 x 24, stroke 1.5 with round ends, as SVG files in the mods. The file icons are Material
Icon Theme. `layouts/slate-herdr.svg` is the picture in Settings → Look.

## Watch out

- **Glass needs the whole chain.** `window_blur`, a clear root, a clear `colors.background` and
  `terminal_opacity: 0`. A theme color name cannot carry alpha, so the glass is a hex in the layout, and the rail
  has to rewrite it when the appearance changes. Do it with a compare-and-swap, only when it differs.
- **Read only what is on screen.** A module reads while it is the active child and the panel shows. Changes, Git,
  Agents, the rail and the pane header also wait for `window()?.visible`: in a covered window they read nothing, so "Loading…"
  behind another app is normal.
- **`localStorage` belongs to one mod.** Vault keeps its folder there, so it also writes it to
  `shared("slate-herdr.vault")`, when it is chosen and at each start. Search reads `shared("herdsidian.vault")` first,
  which Herdsidian sets, and then that one.
- **The `cx` of a render dies after it.** Start every wait from `cx.spawn`, and give each read a ticket, so a late
  answer about the last folder or pane is dropped.
- **No command evens out panes.** `sh-tabs` changes the `size.weight` of the tab in the `herdr-app` document of herdr-core: `doc.get`, then
  `doc.set` with the version it read, one JSON-RPC line each through `hc connect`. Change nothing but the weights.
- **`TextView.markdown` has no height in its first frame,** so a scroll area around it goes back to the top. Keep the last height as `min_h`.
- **`v_resizable` keeps its sizes by group id.** To set new sizes from code, change the id. It comes from
  `gpui-base`, not from `gpui-kit`.
- **An `Editor` does not report a right press.** Wrap it in a `div` and listen there.
- **Find the subagents by process, never by folder.** Two panes can be in one folder. If Claude runs under a
  wrapper, try the children of the process. A transcript repeats the same usage on each line of one message, so
  count it once for each message id.
- **The files of Claude Code have no public format.** Say so in words when they cannot be read.
- **Clones do not get updates.** After a Herdr update, compare `sh-side`, `sh-tabs` and `sh-pane` with the shipped mods, and
  `sh-palette` with `frame/palette`, and `sh-menu` with `menu`.
- **`image()` draws only below the app home.** Changes copies pictures to the temporary folder and reaches them
  through one link, `slate-herdr-images`, in the app home.
- **Limits.** Text files over 1 MiB are not edited. Replace takes 5,000 matches. Git asks GitHub once a minute at
  most, or every 20 seconds while a check runs. Agents is for Claude Code only.
- **It assumes** macOS 15 or later (`/usr/bin/trash`), `/usr/bin/jq`, and the shipped `sheet-*` mods. The modules of the panel read this Mac, not other machines.
  Vault asks for a folder the first time, or uses the one Herdsidian has.

## Done when

- `herdr-app check` passes for the fifteen `sh-*` mods, and `herdr-app status` has an empty `errors` list.
- The active tab and the terminal card look like one surface, and the desktop shows blurred behind the rest.
- Each module key opens its module, hides it when pressed again, and switches from another one. The rail marks
  the right button, and the open module is the same after a restart.
- `⇧⌘M` fills the window with the module, and a second press gives the same width back.
- A blocked agent is under "Needs you" with a triangle, and a working one has a pulse line. No status has
  a color.
- A press on a file in Files opens it in Preview. A change made outside while you edit stops the save.
- With one file changed, the rail shows 1, Changes draws its diff, and Stage moves it to Staged. Commit asks first.
- Search finds one word in a file, in a commit and in a note of the vault chosen in Vault. A press on the file result opens Files at that line.
- With Replace on, nothing is written before "Replace N matches", and Undo gives the same bytes back.
- Git draws the lanes of a merge. Push shows a card, and no command has a force flag.
- A wikilink in Vault opens the other note, and Graph shows the notes around it.
- In a Claude Code pane with two subagents at work, the badge shows 2 and Agents shows both, in the timeline and under "Subagents · 2", with their steps.
- The light appearance changes every surface, the glass too.
