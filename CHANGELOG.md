# Changelog

Versions follow [SemVer](https://semver.org): a new feature raises the second number, a fix the third one. Each version is a git tag.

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
