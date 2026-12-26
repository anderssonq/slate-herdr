#!/bin/zsh
# Opens a second Herdr window with Slate Herdr and invented data: three projects, a vault, stand-in agents, subagents and usage.
# It has its own HOME, app home, state folder and herdr-core session, so your spaces, terminals, settings and vault stay as they are.
# Only its browser gets your real HOME, for the keychain; its profile, settings and sockets are its own.
# The pictures of the README come from it (scripts/film.sh).
#
#   scripts/demo.sh                 start (DEMO_SIZE=1440x900 and DEMO_ZOOM=1 set the window)
#   scripts/demo.sh stop [--clean]  quit it and stop its core; --clean also deletes its folder
#   scripts/demo.sh do <command> …  run one herdr-app command in the demo
#   scripts/demo.sh shot <file>     save its window as a PNG
#   scripts/demo.sh cue '<json>'    do what a press would do (see scripts/demo/driver.js)
#
# DEMO_DIR picks its folder (default: $TMPDIR/shd). Its name must start with "shd". Keep it short: there are unix sockets inside.
# Adapted from the demo of Herdsidian. macOS only.
set -euo pipefail

repo=${0:A:h:h}
dir=${DEMO_DIR:-${TMPDIR:-/tmp}/shd}
dir=${${dir%/}//\/\//\/}
if [[ ${dir:t} != shd* || $dir == *[[:space:]\'\"\\]* ]]; then
  print -u2 "DEMO_DIR must be a folder with no spaces or quotes and a name that starts with shd (got: '$dir')."
  exit 2
fi
mkdir -p "${dir:h}"
dir=${dir:h:A}/${dir:t}  # the real path, so HOME matches the folders Herdr shows
marker=$dir/.slate-herdr-demo
home=$dir/home
browser_run=/tmp/slate-browser-$(id -u)-$(printf %s "$dir/browser" | cksum | cut -d' ' -f1)  # the sockets: the same name as in browser.sh
demo_env=(
  HOME="$home" PATH="$dir/bin:$PATH" HERDR_APP_HOME="$dir/app" XDG_CONFIG_HOME="$dir/cfg" XDG_STATE_HOME="$dir/st"
  XDG_DATA_HOME="$dir/share" XDG_CACHE_HOME="$dir/cache" XDG_RUNTIME_DIR="$dir/rt" HC_SESSION=shd
  # No update downloads and no telemetry from a throwaway window.
  HERDR_RELEASES_URL=http://127.0.0.1:9 HERDR_TELEMETRY=0 DO_NOT_TRACK=1
)
# Dropped: what a Herdr terminal exports to point hc at your own core, and what could lead a mod to your own Kiro or GitHub data.
demo_run=(env -u HC_TERMINAL_SOCKET -u HC_TERMINAL_ID -u HC_RUNTIME -u HC_SCOPE -u KIRO_HOME -u GH_TOKEN -u GITHUB_TOKEN "${demo_env[@]}")
in_demo() { "${demo_run[@]}" "$@"; }
answers() { in_demo herdr-app status 2>/dev/null | grep -q '"layout"'; }
# Is this pid a process of this demo?
is_demo_pid() {
  [[ -n ${1:-} ]] || return 1
  local env_words; env_words=$(ps eww -p "$1" 2>/dev/null || true)
  (( ${${(s: :)env_words}[(Ie)HERDR_APP_HOME=$dir/app]} )) && return 0
  # herdr-core can start through launchd with another environment: it is the demo's when it holds files inside the demo folder.
  lsof -p "$1" -Fn 2>/dev/null | grep -F "n$dir/" >/dev/null
}
# Ends a demo process and waits until it is gone; fails when it stays.
end_pid() {
  is_demo_pid "${1:-}" || return 0
  kill "$1" 2>/dev/null || true
  for _ in {1..20}; do kill -0 "$1" 2>/dev/null || return 0; sleep 0.25; done
  print -u2 "Process $1 of the demo did not end."
  return 1
}
# Quits the window and ends the core recorded at start; fails when one of them stays. It never asks hc for its status: that would
# start a core. A folder without the marker is not the demo's: nothing in it is read, ended or deleted.
stop_demo() {
  [[ -f $marker ]] || return 0
  if answers; then in_demo herdr-app do app.quit >/dev/null 2>&1 || true; fi
  local f ended=0
  for f in "$dir/app.pid" "$dir/core.pid" "$dir/site.pid"; do
    if [[ -f $f ]]; then if end_pid "$(<$f)"; then rm -f "$f"; else ended=1; fi; fi
  done
  # A window that crashed did not end its browser. With none open this does nothing.
  if [[ -d $dir/browser ]]; then in_demo sh "$dir/app/mods/sh-browser/browser.sh" stop >/dev/null 2>&1 || true; fi
  # Stand-in agents and core helpers can outlive both. The folder goes to awk through the environment, so awk never finds itself.
  local pids=(${(f)"$(ps -axo pid=,command= | SHD="$dir/" awk 'index($0, ENVIRON["SHD"] "agent.sh") || index($0, "--socket " ENVIRON["SHD"] "rt/") { print $1 }')"})
  if (( ${#pids} )); then kill ${pids[@]} 2>/dev/null || true; fi
  return $ended
}

case ${1:-start} in
  start) ;;
  stop)
    if [[ ! -f $marker ]]; then print "No demo in $dir."; exit 0; fi
    stop_demo || exit 1
    if [[ ${2:-} == --clean ]]; then rm -rf "$dir" "$browser_run"; print "Stopped. Deleted $dir."; else print "Stopped."; fi
    exit 0 ;;
  do) shift; in_demo herdr-app do "$@"; exit ;;
  shot) in_demo herdr-app shot "${${2:?usage: scripts/demo.sh shot <file>}:A}"; exit ;;
  cue)
    print -r -- "${2:?usage: scripts/demo.sh cue <json>}" | /usr/bin/jq -c --arg id "$(uuidgen)" '. + {id: $id}' > "$dir/app/cue.tmp"
    mv "$dir/app/cue.tmp" "$dir/app/cue.json"
    exit 0 ;;
  *) print -u2 "usage: scripts/demo.sh [start | stop [--clean] | do <command> | shot <file> | cue <json>]"; exit 2 ;;
esac

if answers; then print -u2 "The demo already runs in $dir. Stop it first: scripts/demo.sh stop"; exit 1; fi
# Every start is fresh, and only a folder this script made is deleted.
if [[ -e $dir ]]; then
  if [[ ! -f $marker ]]; then print -u2 "$dir exists and is not a demo folder: not touched."; exit 2; fi
  stop_demo || exit 1
  rm -rf "$dir"
fi
mkdir -p "$dir"/{app/layouts,app/themes,app/mods,cfg,st,share,cache,rt,home} && : > "$marker"
chmod 700 "$dir/rt"

# The layout as it ships, then the invented data.
cp "$repo"/layouts/slate-herdr.{json,svg} "$dir/app/layouts/"
cp "$repo"/themes/slate_herdr*.json "$dir/app/themes/"
cp -R "$repo"/mods/sh-* "$dir/app/mods/"
cp "$repo/keys.json" "$dir/app/keys.json"
node "$repo/scripts/demo/data.js" "$dir"
work=$home/code

# The demo copies of three mods also listen to `cue`.
for kind in rail search subagents; do
  main=$dir/app/mods/sh-$kind/main.js
  cp "$repo/scripts/demo/driver.js" "${main:h}/demo-driver.js"
  { print -r -- 'import { attach } from "./demo-driver.js";'; sed "s/^  init(_props, cx) {\$/&\\
    attach(this, cx, \"$kind\");/" "$main"; } > "$main.new"
  grep -q "attach(this, cx, \"$kind\")" "$main.new" || { print -u2 "sh-$kind has no init(_props, cx) line to attach to."; exit 1; }
  mv "$main.new" "$main"
done

# Browser: a profile of its own in the demo folder. With the false HOME, Chromium waits for ever for the keychain, so it gets the real one.
browser=$dir/app/mods/sh-browser/browser.sh
sed "s|^set -u\$|&; export HOME='$HOME' SLATE_BROWSER_HOME='$dir/browser'|" "$browser" > "$browser.new"
grep -q "SLATE_BROWSER_HOME='$dir" "$browser.new" || { print -u2 "browser.sh has no set -u line to change."; exit 1; }
mv "$browser.new" "$browser"

# Dark, the welcome seen, the vault chosen, the scopes of Search on and the sections open.
version=$(herdr-app --version | awk '{print $NF}')
print -r -- "{\"zoom\":${DEMO_ZOOM:-1},\"appearance\":\"dark\",\"sounds\":{\"enabled\":false}}" > "$dir/app/settings.json"
print -r -- "{\"last_run\":\"$version\",\"presented\":[]}" > "$dir/app/update-notes.json"
size=${DEMO_SIZE:-1440x900}
print -r -- "{\"state\":\"windowed\",\"bounds\":[80.0,60.0,${size%x*}.0,${size#*x}.0]}" > "$dir/app/window.json"
/usr/bin/jq -n --arg vault "$home/Vault" '
  def open($sizes): {v: 1, sizes: $sizes, collapsed: [], hidden: [], max: null, before: null, epoch: 0};
  { layout: "slate-herdr", "frame.welcomed": "finished", "herdsidian.vault": $vault,
    "slate-herdr.search": {v: 1, case: false, word: false, regex: false, scopes: ["files", "vault", "commits"]},
    "slate-herdr.sections.files": open({tree: 300}), "slate-herdr.sections.changes": open({lists: 230}),
    "slate-herdr.sections.git": (open({history: 330, refs: 200}) | .collapsed = ["refs"]),
    "slate-herdr.sections.vault": open({notes: 230, graph: 250}),
    "slate-herdr.sections.subagents": open({working: 180, finished: 180}) }' > "$dir/app/shared.json"

# A stand-in agent: it reports a state to Herdr (OSC 7501), prints its lines and waits. agent.sh <state> <app> <title> <lines>
# The claude-code one also keeps the files a session keeps: its own pid, and fresh times for what still works.
cat > "$dir/agent.sh" <<AGENT
#!/bin/zsh
printf '\e]2;%s\a' "\$3"
if [[ \$4 == api ]]; then
  mkdir -p '$home/.claude/sessions'
  # The session id is the one of scripts/demo/data.js.
  print -r -- "{\"pid\":\$\$,\"sessionId\":\"demo0000-0000-4000-8000-000000000001\",\"cwd\":\"$work/acme-api\",\"startedAt\":\$(( (\$(date +%s) - 1200) * 1000 )),\"version\":\"demo\"}" > '$home/.claude/sessions/'\$\$.json
fi
clear; cat '$dir/talk/'\$4.txt
report() {
  while kill -0 \$\$ 2>/dev/null; do
    printf '\e]7501;state=%s:app=%s\a' "\$1" "\$2"
    if [[ \$3 == api ]]; then touch '$home/.claude/statusline/.usage-cache.json' '$home/.claude/projects/'*/*/subagents/agent-a[12]*.jsonl; fi
    sleep 5
  done
}
report "\$1" "\$2" "\$4" &
trap 'kill \$! 2>/dev/null' EXIT
trap 'exit 0' HUP TERM
stty -echo  # a key that lands here by accident does not show in a picture
while true; do print -n '\n> '; read -r line || exit 0; done
AGENT
chmod +x "$dir/agent.sh"

# Until the start succeeds, a failure ends the demo instead of leaving a stale window.
started=no
cleanup() { [[ $started == yes ]] || { print -u2 "The demo did not start: see $dir/app.log"; stop_demo || true; }; }
trap cleanup EXIT
# zsh skips the EXIT trap when a signal lands inside a function.
trap 'cleanup; exit 130' INT; trap 'cleanup; exit 143' TERM HUP
# Started without the function, so that $! is the app and not a shell around it.
"${demo_run[@]}" nohup herdr-app >"$dir/app.log" 2>&1 &
print $! > "$dir/app.pid"
for _ in {1..40}; do answers && break; sleep 0.5; done
answers || exit 1
# The demo's core, checked before any agent starts: never your own.
core=$(in_demo hc server status --json 2>/dev/null | sed -n 's/.*"pid": *\([0-9]*\).*/\1/p' | tail -1)
is_demo_pid "$core" || { print -u2 "The core of the demo is not separate from yours."; exit 1; }
print "$core" > "$dir/core.pid"

open() {  # open <space|tab> <folder> <state> <app> <title> <lines>
  in_demo herdr-app do "$1.new" "$(/usr/bin/jq -nc --arg kind "$1" --arg folder "$work/$2" --arg name "$2" --arg agent "$dir/agent.sh" '
    {folder: $folder, argv: ([$agent] + $ARGS.positional)} + (if $kind == "space" then {name: $name} else {} end)' --args -- "${@:3}")" >/dev/null
}
open space acme-infra working codex "Pin Terraform" infra
open space acme-web done codex "Dashboard quota" web
open space acme-api working claude-code "Rate limit per key" api
open tab acme-api blocked codex "Migration review" review
open tab acme-api idle kiro-cli "Explain the index" explain
in_demo herdr-app do tab.select '{"index":1}' >/dev/null

# The web app of acme-web, for Browser: http://localhost:4321/
(cd "$work/acme-web" && exec "${demo_run[@]}" node "$repo/scripts/demo/site.js" 4321 >"$dir/site.log" 2>&1) &
print $! > "$dir/site.pid"
for _ in {1..20}; do curl -fs http://localhost:4321/ 2>/dev/null | grep -q "<title>Acme dashboard" && break; sleep 0.25; done
kill -0 "$(<"$dir/site.pid")" 2>/dev/null || print -u2 "The invented page is not there: is port 4321 in use? The rest of the demo works. See $dir/site.log"
started=yes
print "The demo runs in $dir. Stop it with: scripts/demo.sh stop --clean"
