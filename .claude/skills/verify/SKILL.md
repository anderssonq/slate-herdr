---
name: verify
description: Proves that a change works in the real Herdr window, not only in tests. Loads each touched mod, shows its view like a user, takes shots and checks for real content. Use it before you report a change to a mod, lib/, a theme or the layout as done, and when someone asks to verify, test live or check the window.
---

# Verify in the Herdr window

Green tests are not proof: 2111 tests once passed while Changes and Git stayed on "Loading…" in the real window.

Run `scripts/check.sh` first. Do not run a test suite and this walk at the same time: load makes timing tests fail.

## 0. Rules

- **Say it first.** Before a step that changes what the person sees (another module, a window that comes to the front, a layout, an install), say what will happen and how to restore it. Write down the state before you change it.
- `layout.select` shows a module. The only other layout commands of this walk are `layout.show` and `layout.hide`, for a side panel that is hidden (step 4). Never `layout.set` (it deletes saved clicks) or `layout.clone` (it switches the layout and rewrites files).
- Ask, and wait for a yes, before `layout.switch`, before you install a mod into the app home, and before you change `settings.json` of the real window.
- Only look. Do not press actions that write (commit, discard, delete, save, send) in the real window; use the demo window for those.
- Shots go to a scratch folder outside the repo. They can show private code and notes: never commit or publish them.
- Stop only windows you started, with their own stop command. Never `pkill herdr`.

```bash
APP="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
SHOTS=$(mktemp -d "${TMPDIR:-/tmp}/verify.XXXXXX")
DEMO="${DEMO_DIR:-${TMPDIR:-/tmp}/shd}"
```

Shell variables do not live between two tool calls: print the three values and write them out in later commands.

## 1. Choose the window

List the touched mods from `git status --short` and `git diff --name-only main...HEAD`. A change in `lib/` touches every mod that holds a copy of that file (`ls mods/*/<file>`).

The real window runs the **installed** copy, not the repo. For each touched mod, and for a touched theme:

```bash
diff -rq mods/<mod> "$APP/mods/<mod>"
diff -rq themes "$APP/themes" | grep slate_herdr
```

- **No output:** use the real window (steps 2 to 4).
- **Different:** a shot of the real window proves the old code. Ask for the install, or use the demo window (step 5), and name the window in the report.

For a layout change, `npm run compare` does the same check.

## 2. Preconditions

Each of these gives a false "Loading…":

```bash
ioreg -n Root -d1 -a | grep -A1 CGSSessionScreenIsLocked
osascript -e 'tell application "System Events" to name of first process whose frontmost is true'
herdr-app status
```

- Screen not locked: the first command prints nothing, or `<false/>`.
- Herdr in front: the second prints `Herdr`.
- Slate layout shown: `layout` is `slate-herdr`.
- After an install, wait 20 s before you judge.

Mods read only while the window is visible, so an app that covers Herdr stops every reader. `herdr-app shot` still works then, and shows old or missing content.

If the screen is locked, stop and report "not verified: screen locked". If another app is in front, say that Herdr comes to the front, note the name of that app, and then:

```bash
osascript -e 'tell application "Herdr" to activate'
```

## 3. Load check

For each touched mod, then once for the window:

```bash
herdr-app check "$PWD/mods/<mod>"
herdr-app status
```

`check` must pass and `errors` must be `[]`. `check` does not lay out the mod, does not wait for async states and ignores themes, so it never replaces the shots.

## 4. Walk the change

Save the module that shows now, to restore it at the end. An empty answer means the default, `files`:

```bash
jq -r '.nodes["side-body"].active // "files"' "$APP/layouts/.state/slate-herdr.json"
jq -c '.nodes["side-panel"].hidden // false' "$APP/layouts/.state/slate-herdr.json"
```

If the side panel is hidden, say so and show it with `herdr-app do layout.show '{"id":"side-panel"}'`; hide it again at the end with `layout.hide`.

Where each mod shows:

| Mod | How to see it |
|---|---|
| `sh-files`, `sh-search`, `sh-changes`, `sh-git`, `sh-vault`, `sh-subagents` | child `files`, `search`, `changes`, `git`, `vault`, `subagents` of `side-body` |
| `sh-replace` | the Review dialog: Search → Replace → Review…. No command or cue opens it, and the Replace field inside Search belongs to `sh-search`. Ask the person for that press in the demo window, or report it as not verified |
| `sh-rail`, `sh-side`, `sh-tabs`, `sh-pane` | always on screen: right rail, left sidebar, tab row, pane header |
| `sh-usage` | foot of the left sidebar; `herdr-app do sh-usage.open` opens the dialog, the same command closes it |
| `sh-menu` | a right click on a terminal; no command opens it with a target, so press it in the demo window or ask the person |
| `sh-palette` | `herdr-app do mod.open '{"name":"sh-palette"}'` opens it, the same command closes it |

The theme for the file name is `appearance` in `$APP/settings.json`; when it is absent, the system setting (`defaults read -g AppleInterfaceStyle` prints `Dark`, or an error in light mode).

For each touched view:

```bash
herdr-app do layout.select '{"stack":"side-body","child":"<child>"}'
sleep 12
herdr-app shot "$SHOTS/<child>-<theme>.png"
```

The mods read again every 5 to 10 s while the window is visible, so a shorter wait can show the old state.

Then **open the PNG and look at it**. A file that exists proves nothing. The view passes only when:

- it shows real content (rows, text, a diff), and what it shows agrees with a source you read yourself, for example `git status --short` for Changes or `git log --oneline -5` for Git;
- there is no "Loading…", no error text and no empty frame. An empty state ("No changes") passes only when the source is empty too;
- the change itself is visible. If it needs a press or typed text to show, use the demo window (step 5) or ask the person for that press. If nobody did it, report that part as not verified.

On "Loading…": repeat step 2, wait 20 s and take a second shot. Then do the same read outside Herdr. If it still says "Loading…" with Herdr in front, it is a bug: report it with the shot. A usual cause is work that starts with the `cx` of render instead of `cx.spawn`.

Check the front app again after the last shot. When it is no longer Herdr, the person moved on: a shot with real content still counts, repeat one that shows "Loading…" or old data.

**Restore:** select the saved module again and close what you opened. Bring the earlier app back only if Herdr is still in front; never take the front from an app the person just opened.

## 5. The other theme, and code that is not installed

The layout has a dark and a light theme (`slate_herdr`, `slate_herdr_light`), and each touched view needs one shot in each. `herdr-app do app.theme` does not change between dark and light, so take the other theme in the demo window. It runs the mods, themes and layout **of the repo** with invented data and its own settings. Say first that a second Herdr window opens and takes the keyboard.

Start it and bring it to the front. It starts dark:

```bash
scripts/demo.sh
osascript -e "tell application \"System Events\" to set frontmost of (first process whose unix id is $(cat "$DEMO/app.pid")) to true"
sleep 20
```

For each touched view, in dark when the real window did not give that shot:

```bash
scripts/demo.sh do layout.select '{"stack":"side-body","child":"<child>"}'
sleep 12
scripts/demo.sh shot "$SHOTS/<child>-<theme>-demo.png"
```

The demo must stay in front too: before each shot, the front process id (`osascript -e 'tell application "System Events" to unix id of first process whose frontmost is true'`) equals the number in `$DEMO/app.pid`.

Then change it to light and take the light shots with the same block:

```bash
jq '.appearance = "light"' "$DEMO/app/settings.json" > "$DEMO/app/settings.new" && mv "$DEMO/app/settings.new" "$DEMO/app/settings.json"
sleep 5
```

`scripts/demo.sh cue '<json>'` stands in for a press or typed text (see `scripts/demo/driver.js`). The demo has the state of a person who already chose a vault, so it does not prove a first run.

Only when you have read every PNG and need no more shots, end it (this deletes its folder) and restore the front app with the rule of step 4:

```bash
scripts/demo.sh stop --clean
```

## 6. Report

- The window used (real or demo) and the path of the shots folder.
- One line per touched view and theme: `content shown`, with what you saw and the source it agrees with, or the exact failure (the text on screen, the `check` output, the `errors` entry).
- What was not verified, and why. Never report a view without a shot as verified.
- What you restored.
