<h1 align="center">Slate Herdr</h1>

<p align="center"><i>One black window for your agents, your code and your notes.</i></p>

<p align="center">
  <a href="https://herdr.dev"><img src="https://img.shields.io/badge/Herdr-layout-EDECEC?labelColor=1B1913" alt="Herdr layout" /></a>
  <img src="https://img.shields.io/badge/macOS-tested-EDECEC?labelColor=1B1913&logo=apple&logoColor=white" alt="Tested on macOS" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-EDECEC?labelColor=1B1913" alt="MIT license" /></a>
</p>

<p align="center">
  <img src="docs/demo.gif" width="960" alt="Slate Herdr in 31 seconds: the agents list, then Files, Search, Replace, Changes, Git, Vault, Agents, Browser and Usage beside a Claude Code terminal, and a full width diff" />
</p>

<p align="center"><sub>31 seconds, invented data. <code>scripts/demo.sh</code> opens the same window on your Mac.</sub></p>

Slate Herdr is a layout for the [Herdr](https://herdr.dev) app. Your spaces and agents are on the left and
your terminals are in the middle. On the right, a narrow rail opens one tool at a time: **Files, Search,
Changes, Git, Vault, Agents** and **Browser**. The window itself is black and white: the color comes from your code, your diffs
and your icons.

![Slate Herdr: three spaces and five agents on the left, a Claude Code terminal in the middle, and the Changes module with a diff and the commit box on the right](preview.png)

## Why I built it

I love black, and I love monochrome. I wanted a window I could look at all day, where nothing shines
unless it matters.

I also wanted to stop jumping between apps. My day is a terminal full of agents, a git client, an editor to
check what they wrote, and Obsidian. Those are my everyday tools, so I put them in one place.

Three things shaped it:

- **The look of Cursor.** Its warm, almost black theme was the starting point for the colors.
- **The mods people publish for Herdr**, above all the ones by
  [Stefano Ginella](https://github.com/stefanoginella). See [Thanks](#thanks).
- **The way I work.** I keep project notes, standards and daily logs in Obsidian. Agents read them, do the
  work and write back. I plan, hand out tasks and review. This layout is that loop on one screen.

### It started as Herdsidian

[Herdsidian](https://github.com/anderssonq/herdsidian), my first layout, is the base of this one. It puts an
Obsidian vault next to your agents, and it is about notes. I did not want to change that, so I left it as it is
and made something like a fork.

Slate Herdr is the more personal one. It is more compact, and it has more of the tools I use today, all working
together: search and replace, a fuller Git, subagents, a usage forecast. Notes are one tool among them.

**Which one is for you?** If your day is about your notes, take Herdsidian. If you want all your tools in one
black window, take this one. You can install both and switch with `⌃⇧L`.

## The modules

| Module | Key | What you do there |
|---|---|---|
| **Files** | `⇧⌘E` | Browse, edit, move, rename and create files. Open a file in its own Slate window from its menu. Git marks, undo and the Trash. |
| **Search** | `⇧⌘F` | Search files, notes and commits at once. Replace across files after you review each change. |
| **Changes** | `⇧⌘G` | Read the diff, stage a file or one hunk, mark files as viewed, commit. |
| **Git** | `⇧⌘H` | History with its graph, branches, tags, stashes, compare, pull requests. |
| **Vault** | `⇧⌘O` | Read and edit an Obsidian vault, or any folder of Markdown, with a local graph. |
| **Agents** | rail | Follow a Claude Code session turn by turn: what the main agent did, the subagents it launched and what each one handed back. |
| **Browser** | rail | Open your local servers or any page in a real Chromium, in tabs. A web link asks where to open: here, in your browser, or copy it. |
| **Usage** | `⇧⌘U` | See how much of your limits is gone, and if the week will last. |

<table>
  <tr>
    <td width="33%"><img src="docs/files.png" alt="Files: the tree with git marks over the preview of a TypeScript file" /></td>
    <td width="33%"><img src="docs/search.png" alt="Search: results in files, notes and commits, with the new text beside the old one" /></td>
    <td width="33%"><img src="docs/changes.png" alt="Changes: staged and not staged files, a diff and the commit box" /></td>
  </tr>
  <tr>
    <td align="center"><b>Files</b></td><td align="center"><b>Search and Replace</b></td><td align="center"><b>Changes</b></td>
  </tr>
  <tr>
    <td><img src="docs/git.png" alt="Git: the pull request of the branch, the history graph and the selected commit" /></td>
    <td><img src="docs/vault.png" alt="Vault: the notes, a project note with its links and the local graph" /></td>
    <td><img src="docs/subagents.png" alt="Agents: two subagents working, two finished, and the result and steps of one of them" /></td>
  </tr>
  <tr>
    <td align="center"><b>Git</b></td><td align="center"><b>Vault</b></td><td align="center"><b>Agents</b></td>
  </tr>
</table>

**Agents: the session, turn by turn.** A summary has the title, the state and the tokens, the main agent and its subagents apart. Below it,
each message of yours opens a turn, with what the main agent did and a card for each subagent under the step that launched it. The list of
subagents is one press away. The main agent and each subagent have a detail: Result, Steps and Prompt. It only reads, only Claude Code on
this Mac. It shows the files changed in each turn (no jump to Changes yet) and a session map of which subagents ran at once.

**Browser: the page, beside the agent that builds it.** A real Chromium in the side panel, with tabs, an address bar, back, forward
and reload. While no page is open it lists the local servers that run now, so `localhost` is one press away. A `⌘`-click on a web link
in a terminal, or a press on one in Vault or Agents, asks where to open it: here, in your browser, or copy it. It needs
[terminal-browser](https://github.com/zenbu-labs/terminal-browser): `brew install terminal-browser`.

![Browser: a Claude Code terminal in the middle, and on the right the local page it works on, with its tab and the address localhost:4321](docs/browser.png)

**"Write a note and open it."** Ask the agent in the terminal, and the note shows in Vault, or the file in Files at its line. The agent runs
`slate-open <path>[:line]`, a small script you link once: [how to add it](docs/MAINTAINING.md#28-open-a-note-or-a-file-from-a-terminal).

**"What are the others doing?"** Mark a Claude Code agent as the leader of its space and give it the `slate-leader` skill. It reads the terminals
of the other agents, asks one a short question when the screen does not say it, and tells you who does what and who waits for you:
[how to add it](docs/MAINTAINING.md#30-a-leader-that-knows-the-space).

**One search for everything.** `⇧⌘P`, or a press on "Search or run", finds a space by its name, branch or machine,
an agent by its task, space, program or state ("needs you"), and every command. `↵` takes you there.

**Agents by what they need.** The list on the left groups them: Needs you, Done, Working, Idle. The state is
a shape, not a color: a triangle, a check, a pulse, a pause. Spaces can go in folders, and both spaces
and agents can be archived without closing anything.

**One list, if you prefer.** The button over the sidebar, or Settings → Look → Sidebar view, joins Spaces and Agents: every space
shows its agents and their helpers, and the ones that need you stay in a strip on top. Two lists is the default.

<p align="center"><img src="docs/one-list.png" width="308" alt="The left sidebar as one list: the agent that needs you in a strip on top, then three spaces with their agents under them" /></p>

**Agents in their space.** A space with agents has a seal at the right of its row: the shape of the most urgent state and how
many there are. A press on it shows them under the space, and a press on one takes you to its pane. One that needs you shows by itself.

**The pane tells you what goes on in it.** A soft light stays on its top edge while the agent works. Two small buttons
appear when there is something to see: the subagents at work and the changed files. A press opens them at the right.

**A second agent, one right-click away.** Right-click a terminal and pick "Split right and open an agent", or "Split down". The agents
you have installed open beside the menu, and the one you pick starts in the new pane.

**Send to agent.** Files, Search, Git and Vault can paste a path or a reference into the prompt of your agent. It never presses Enter.

**Worktrees.** When an agent works in another git worktree, a bar in Files, Search, Changes and Git lets you pick that worktree and
review it from where you are. Nothing switches by itself: a dot tells you that another one changed.

**Several repos in one folder.** Open an agent in the parent folder of your api, web and app repos, and Changes shows the files of each
one in its own group. A commit goes to one repo, and the button says which.

**A leader for each space.** Right-click an agent and mark it as the leader: it gets a hat and stays on top. A line joins each space to its
agents, and in the Agents list a small square has the color of the space.

**Full width.** `⇧⌘M` gives the module the whole work area. Changes then shows the diff in two columns, beside the files. Drag the line between them to resize.

**Glass, dark and light.** The desktop shows blurred behind the sidebars, while terminals and modules stay
solid. The theme follows the system. Settings → Look turns the glass off.

**Still by default.** The marks of a working agent do not move, because an endless animation makes Herdr draw the whole window all the
time. If you prefer them alive, turn them on in Settings → Look → Animations: an arc turns in place of the pulse, and the light of the pane breathes.

<details>
<summary><b>Usage, up close</b></summary>

![Usage: the 5 hour and 7 day limits of Claude Code with their forecast, and a chart of the week against an even pace](docs/usage.png)

The solid bar is what you used, the striped part is where you are heading, and the line is an even pace.
Claude Code and Codex show limits, Kiro shows the credits of the month, and opencode shows tokens, sessions and
prompts for the last 7 days. Grok needs the status line hook of Herdsidian.

</details>

## Install

Needs the Herdr app and macOS 15 or later (Delete uses its `trash` program). Built and tested with Herdr 0.1.21.

Ask an agent, from a Herdr terminal:

> Read ~/.config/herdr-app/AGENTS.md, then add this layout: herdr.dev/layouts/anderssonq/slate-herdr

Then press `⇧⌘O` and choose your vault.

<details>
<summary>By hand</summary>

```sh
git clone https://github.com/anderssonq/slate-herdr.git
cd slate-herdr
app=~/.config/herdr-app
cp layouts/slate-herdr.json layouts/slate-herdr.svg "$app/layouts/"
mkdir -p "$app/themes" && cp themes/slate_herdr*.json "$app/themes/"
cp -R mods/sh-* "$app/mods/"
```

Add the sections of this repo's `keys.json` to `~/.config/herdr-app/keys.json`, and keep the ones you have.
Then switch:

```sh
for m in "$app"/mods/sh-*; do herdr-app check "$m"; done
herdr-app do layout.switch '{"name":"slate-herdr"}'
```

`⌃⇧L` goes to the next layout. Your own layout is not changed.

</details>

<details>
<summary>Optional programs</summary>

| Program | Without it |
|---|---|
| [ripgrep](https://github.com/BurntSushi/ripgrep) | Search uses `git grep`, and Replace is off. |
| [gh](https://cli.github.com), logged in | Git shows no pull requests. |
| [terminal-browser](https://github.com/zenbu-labs/terminal-browser) (`brew install terminal-browser`) | Browser opens no pages. |
| `jq` (macOS 15 or later has it) | `slate-open` and `slate-peers` do not work. |
| The `SubagentStop` hook in [`hooks/`](hooks) | A subagent that was left behind can stay as Working. [How to add it](docs/MAINTAINING.md#the-subagentstop-hook-delivery-1b-r180-to-r184). |

</details>

## Keys

| Key | Action |
|---|---|
| `⇧⌘E` `⇧⌘F` `⇧⌘G` `⇧⌘H` `⇧⌘O` | Files, Search, Changes, Git, Vault. The key of the open module hides it. |
| `⇧⌘M` | Full width, and back |
| `⇧⌘B` | Even out panes: every pane of the tab gets the same size. Also a button in the tab row while the tab is split |
| `⇧⌘U` | Usage |
| `⇧⌘P` | Search or run: spaces, agents and commands |
| `⌘S` | Save, in Files and Vault |
| `⌘E` / `⌘↵` | Vault: edit, or save and read / send the note to the agent |
| `⇥` | Search: open a result in place |
| `j` `k` / `]` `[` | Changes: next and previous file / hunk |
| `s` `w` `f` `v` | Changes: split, wrap, whole file, viewed |

Drag the buttons of the rail to reorder them. Every key is in [`keys.json`](keys.json).

## What it runs and stores

Mods can run programs, so here is what these do.

- **Git writes wait for you.** Stage, unstage and Fetch run at once. Stage all, commit, push, pull, switch,
  stash, delete and discard show a card first. Pull is fast-forward only, push never forces, and nothing runs `git reset` or
  `git clean`.
- **Files go to the Trash**, never straight to deleted. A save stops when the file changed on disk since you
  opened it. Replace writes only what you checked in the review. The last
  replace has an Undo until Herdr restarts, unless it was very big: the review tells you before.
- **Even out panes** changes the pane sizes in Herdr's own layout document, with `hc connect`. For a space on another machine it does
  so there.
- **Network.** There are four uses. Git talks to your remotes: Fetch, Pull and Push. `gh` reads the open
  pull requests while Git is open. Usage asks Anthropic for your limits. Browser loads the pages you open.
- **Your Claude Code login.** Usage reads the token from the macOS Keychain, or from
  `~/.claude/.credentials.json`, to make that one request to `api.anthropic.com`. It runs when you point at
  Usage or open it. The token is not stored or printed. To avoid it, do not point at or open Usage, or put
  another mod in the `sidebar-footer` block of the layout.
- **Browser has a profile of its own** in `~/.local/share/slate-browser`: it does not read the logins, history or passwords of your
  browser. It starts when you open a page and ends when you close it or close Herdr. While it runs, programs on your Mac can drive its
  pages through a local DevTools port, so do not leave it open on pages where that matters.
- **Agents only reads** the session files in `~/.claude`. Their text stays in memory.
- **Other files of your agents.** Usage also reads the session files of Codex, Kiro and Grok, and runs
  `opencode stats`.
- **State** is in Herdr's own storage (`shared.json` and `data/`). The usage history, and the end times that the
  optional hook writes, are in `~/.local/state/slate-herdr/`. A commit
  message you have not used yet is kept in `shared.json`, so do not type secrets in it. Picture previews are copied to your temporary folder.
- **`slate-open`** puts a path and a line in `slate-open/` of the app home, and deletes them when it ends.
- **Your layout file.** The rail updates the glass colors in the installed layout when the system changes
  between dark and light. Browser adds the block of its page while one is open.

## What it is not

- **Not an IDE.** It is for reading, checking and small fixes. It has no language server and no debugger.
- **Not an Obsidian replacement.** The graph is one step around the open note, and there are no plugins.
- **Not for Linux or Windows yet.** It uses macOS programs such as `trash`, and I only test there.
- **Agents is for Claude Code only**, and it reads files with no public format: an update can break it.
- **The modules read this Mac only.** In a space on another machine the terminals work as always, and most modules
  say "Works on this Mac only".

More limits, and how each module works inside, are in the [maintainer guide](docs/MAINTAINING.md).

## Build your own

[`RECIPE.md`](RECIPE.md) is a brief that another agent can build this layout from, starting with an empty
folder. To change this one:

```sh
npm run lint         # files, colors, shared copies, risky calls
npm run types        # types of lib/, needs TypeScript 5 or later (tsc) in PATH
npm test             # Node's own test runner, nothing to install
scripts/demo.sh      # a separate window with invented data; `scripts/demo.sh stop --clean` ends it
scripts/film.sh      # makes the pictures of this page again (ffmpeg, Chrome and terminal-browser)
```

The tests need Herdr installed. On a busy machine a few `live-cx` tests can fail: run those alone.
[`CHANGELOG.md`](CHANGELOG.md) says what each version brings.

## Thanks

This layout stands on mods that other people published. Thank you.

**[herdr-powertools](https://github.com/stefanoginella/herdr-powertools) by
[Stefano Ginella](https://github.com/stefanoginella)** is the biggest influence. These mods made mine richer in two ways:
they gave me ideas, and parts of their code are built into my modules. So what you see here is a mix of Stefano's
work and mine:

| Built in from herdr-powertools | Where it is in Slate Herdr |
|---|---|
| Agent Usage | The pace and the forecasts of Usage |
| File Explorer | The file icons, the selection and the file operations of Files |
| Git Diff | The code colors of Changes |
| Git Panel | The refs and the pull requests of Git |
| Spaces Sidebar | The folders of Spaces |

Also:

- **[Herdr](https://herdr.dev)**, for an app that is open to all of this. The left sidebar, the tabs, the header of a
  terminal and the palette are changed copies of its own.
- **[Herdsidian](https://github.com/anderssonq/herdsidian)**, the base of this layout. Much of the code of Files, Changes,
  Git, Vault and Usage started there.
- **[terminal-browser](https://github.com/zenbu-labs/terminal-browser) by Zenbu Labs**, the program that draws the pages of Browser.
- **[Cursor](https://cursor.com)**, for the look, and **[Obsidian](https://obsidian.md)**, for the way I keep my notes.
- **[Material Icon Theme](https://github.com/material-extensions/vscode-material-icon-theme)**, for the file icons.
- Everyone who shares their work at [herdr.dev/layouts](https://herdr.dev/layouts) and
  [herdr.dev/mods](https://herdr.dev/mods). If you made something with Herdr, share it too.

## License

[MIT](LICENSE). The parts that come from herdr-powertools and Herdr are Apache-2.0, and the file icons are MIT.
[`NOTICE`](NOTICE) lists each file and where it comes from.

Slate Herdr is a personal project. It has no affiliation with Herdr, Cursor, Obsidian or Anthropic.
