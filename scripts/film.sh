#!/bin/zsh
# Makes every picture of the README from the demo (scripts/demo.sh): preview.png, docs/demo.gif, docs/<module>.png and docs/one-list.png.
# Usage: scripts/film.sh. It needs macOS, ffmpeg, Google Chrome, terminal-browser and a screen of 1920x1080 or more.
# Keep the demo window in view while it runs (about 3 minutes): a covered window reads no data. It takes the keyboard when it opens.
set -euo pipefail

repo=${0:A:h:h}
export DEMO_DIR=${TMPDIR:-/tmp}/shdf DEMO_SIZE=1664x1040 DEMO_ZOOM=1.15
demo=$repo/scripts/demo.sh
chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
work=$(mktemp -d "${TMPDIR:-/tmp}/slate-film.XXXXXX")
cleanup() { "$demo" stop --clean || true; rm -rf "$work"; }
trap cleanup EXIT
# zsh skips the EXIT trap when a signal lands inside a function.
trap 'cleanup; exit 130' INT; trap 'cleanup; exit 143' TERM HUP
FPS=12
zmodload zsh/datetime

page() {  # page <hash> <png>
  "$chrome" --headless=new --user-data-dir="$work/chrome" --hide-scrollbars --force-device-scale-factor=1 --default-background-color=00000000 \
    --window-size=1920,1200 --screenshot="$2" "file://$repo/scripts/demo/frame.html#$1" 2>/dev/null
}
page back "$work/back.png"; page hole-80 "$work/hole-80.png"; page hole-40 "$work/hole-40.png"

run() { "$demo" do "$@" >/dev/null; }
cue() { "$demo" cue "$1"; }
open() { cue "$(/usr/bin/jq -nc --arg m "$1" --arg p "$2" '{open: {module: $m, path: $p}}')"; }
# The window is 1664x1040 at x 128 and y 80 (40 in the film, over the caption): the same numbers are in scripts/demo/frame.html.
# still <png>: the window on the backdrop. panel <png>: its right side only, for the module pictures.
still() {
  "$demo" shot "$work/still.png" >/dev/null
  ffmpeg -v error -y -i "$work/back.png" -i "$work/still.png" -i "$work/hole-80.png" -filter_complex "[0][1]overlay=128:80[a];[a][2]overlay,format=rgb24" -frames:v 1 "$1"
}
panel() { still "$work/panel.png"; ffmpeg -v error -y -i "$work/panel.png" -vf "crop=556:1038:1236:81" -frames:v 1 "$1"; }

# view <split|unified>: the option of the left sidebar, as Settings writes it.
view() {
  /usr/bin/jq --arg v "$1" '.layouts["slate-herdr"].sidebar_view = $v' "$DEMO_DIR/app/settings.json" > "$DEMO_DIR/app/settings.new"
  mv "$DEMO_DIR/app/settings.new" "$DEMO_DIR/app/settings.json"
}

# Only the invented page may be in a picture: with no page open, Browser lists the real servers of this Mac.
page_open() { sh "$DEMO_DIR/app/mods/sh-browser/browser.sh" ctl '{"id":"film","cmd":"targets"}' 2>/dev/null | grep -q "Acme dashboard"; }
need_page() { page_open || { print -u2 "Browser does not show the invented page, so no picture is made of it."; exit 1; }; }

# scene <seconds> <key> <caption>: films the window for that long, one caption below it.
n=0 shots=0
scene() {
  local cap=$work/cap$((++shots)).png dir=$work/scene$shots i from=$EPOCHREALTIME
  mkdir "$dir"
  for ((i = 0; i < $1 * FPS; i++)); do
    "$demo" shot "$dir/$(printf %04d $i).png" >/dev/null
    local wait=$(( from + (i + 1.0) / FPS - EPOCHREALTIME ))
    if (( wait > 0 )); then sleep $wait; fi
  done
  page "cap|$2|$3" "$cap"
  ffmpeg -v error -y -i "$work/back.png" -framerate $FPS -i "$dir/%04d.png" -i "$work/hole-40.png" -i "$cap" \
    -filter_complex "[0][1]overlay=128:40[a];[a][2]overlay[b];[b][3]overlay,scale=960:600:flags=lanczos,format=rgb24" -r $FPS "$work/out$shots-%04d.png"
  local f
  for f in "$work"/out$shots-*.png; do mv "$f" "$work/film-$(printf %05d $n).png"; n=$((n + 1)); done
}

"$demo"
kill -0 "$(<"$DEMO_DIR/site.pid")" 2>/dev/null || { print -u2 "Free port 4321 first: the pictures need the invented page."; exit 1; }
api=$(cd "$DEMO_DIR/home/code/acme-api" && pwd -P) vault=$(cd "$DEMO_DIR/home/Vault" && pwd -P)
run layout.resize '{"id":"side-panel","px":440}'
sleep 12  # the first notice ("Codex needs you") leaves by itself

# ---- the pictures; they also load every module once, so the film has no "Loading…" ----
open files "$api/src/middleware/rate-limit.ts"; sleep 4; panel "$repo/docs/files.png"
run sh-rail.search; sleep 2
cue '{"find":"rate limit","replace":"quota"}'; sleep 3; panel "$repo/docs/search.png"
run sh-rail.git; sleep 5; panel "$repo/docs/git.png"
run sh-rail.vault; sleep 3; open vault "$vault/Projects/Acme API.md"; sleep 3; panel "$repo/docs/vault.png"
run sh-rail.subagents; sleep 5; cue '{"pick":"a3plan"}'; sleep 3; panel "$repo/docs/subagents.png"
run sh-usage.open; sleep 4; still "$work/usage.png"; run sh-usage.open
ffmpeg -v error -y -i "$work/usage.png" -vf "crop=1012:714:454:244" -frames:v 1 "$repo/docs/usage.png"
run sh-rail.browser; cue '{"browse":"http://localhost:4321/"}'
for _ in {1..25}; do page_open && break; sleep 1; done
need_page; sleep 3; still "$repo/docs/browser.png"
view unified; sleep 3; still "$work/one.png"; view split
ffmpeg -v error -y -i "$work/one.png" -vf "crop=308:480:129:81" -frames:v 1 "$repo/docs/one-list.png"
run sh-rail.changes; sleep 4; open changes "$api/src/routes/index.ts"; sleep 3; panel "$repo/docs/changes.png"; still "$repo/preview.png"

# ---- the film ----
run layout.hide '{"id":"side-panel"}'; sleep 1
scene 2.5 "" "Your agents, sorted by who needs you"
run sh-rail.files; sleep 0.3
scene 2.5 "⇧⌘E" "Files: the tree and an editor"
run sh-rail.search; cue '{"find":"rate limit"}'; sleep 0.8
scene 2.5 "⇧⌘F" "Search: code, notes and commits at once"
cue '{"find":"rate limit","replace":"quota"}'; sleep 0.8
scene 2 "⇧⌘F" "Replace: read every change before it is written"
run sh-rail.changes; sleep 0.8
scene 3 "⇧⌘G" "Changes: the diff, stage by hunk, commit"
run sh-rail.git; sleep 0.8
scene 3 "⇧⌘H" "Git: history, branches and pull requests"
run sh-rail.vault; sleep 0.8
scene 3 "⇧⌘O" "Vault: your Obsidian notes and their graph"
run sh-rail.subagents; cue '{"pick":"a2review"}'; sleep 0.8
scene 2 "" "Subagents: each step, live"
cue '{"pick":"a3plan"}'; sleep 0.4
scene 2 "" "Subagents: and what they handed back"
run sh-rail.browser; sleep 1.5; need_page
scene 3 "" "Browser: the page, beside the agent that builds it"
run sh-usage.open; sleep 1.2
scene 3 "⇧⌘U" "Usage: will the week last?"
run sh-usage.open; run sh-rail.changes; run sh-rail.full; sleep 1
scene 3 "⇧⌘M" "Full width, when a diff needs room"

ffmpeg -v error -y -framerate $FPS -i "$work/film-%05d.png" -filter_complex \
  "split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle" -loop 0 "$repo/docs/demo.gif"
print "Made $(ls -lh "$repo/docs/demo.gif" | awk '{print $5}') of GIF, $n frames at $FPS a second."
