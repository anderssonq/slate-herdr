#!/bin/sh
# Shows a note or a file in the side panel of Slate Herdr: a note of the vault in Vault, any other file in Files.
# For the agent in a terminal, when the person asks to see what it wrote.
#
#   open.sh <path>[:line]     path:line:column works too; the column is not used
#
# Prints which module got it. Exit 2: wrong use. 3: no such file, or its folder cannot be read.
# 4: no Herdr window here, no Slate Herdr loaded in it, or no jq. 5: refused, with the reason. 6: Herdr did not answer in time.
# HERDR_APP_HOME picks another Herdr.
set -u
say() { printf 'slate-open: %s\n' "$1" >&2; }

[ $# -eq 1 ] && [ -n "$1" ] || { echo "usage: slate-open <path>[:line]" >&2; exit 2; }
path=$1 line=0
# A name can end in ":12" itself, so the whole text is tried first.
for _ in line column; do
  [ -e "$path" ] && break
  tail=${path##*:}
  case $tail in ''|"$path"|*[!0-9]*) break ;; esac
  path=${path%:*} line=$tail
done
[ -f "$path" ] || { say "no such file: $path"; exit 3; }

case $path in */*) dir=${path%/*} ;; *) dir=. ;; esac
name=${path##*/}
# As typed and with the links of the folder followed: Herdr can know the folder by either.
typed=$(CDPATH= cd -- "${dir:-/}" && pwd -L) && real=$(CDPATH= cd -- "${dir:-/}" && pwd -P) || { say "cannot read the folder: $dir"; exit 3; }

command -v herdr-app >/dev/null && command -v jq >/dev/null || { say "needs herdr-app and jq on this machine"; exit 4; }
box=${HERDR_APP_HOME:-$HOME/.config/herdr-app}/slate-open
umask 077
mkdir -p "$box" || exit 4
# What an answer that came too late left behind.
find "$box" -name 'reply-*.json' -mmin +5 -delete 2>/dev/null
id=$(date +%s)-$$
request=$box/request-$id.json reply=$box/reply-$id.json
trap 'rm -f "$request" "$reply"' EXIT
trap 'exit 130' INT TERM

jq -n --arg at "$(date +%s)" --arg typed "${typed%/}/$name" --arg real "${real%/}/$name" --arg line "$line" \
  '{at: (($at | tonumber) * 1000), paths: ([$typed, $real] | unique), line: ($line | tonumber)}' > "$request" || { say "cannot write in $box"; exit 4; }

if ! out=$(herdr-app do "sh-rail.open-$id" 2>&1); then say "Herdr did not take it: $out"; exit 4; fi

tries=0
while [ ! -s "$reply" ]; do
  tries=$((tries + 1))
  [ "$tries" -le 30 ] || { say "Herdr did not answer in time. It can still open; if not, check that the Slate Herdr layout is the one shown"; exit 6; }
  sleep 0.1
done
text=$(jq -r '.text' "$reply")
if [ "$(jq -r '.ok' "$reply")" = true ]; then printf '%s\n' "$text"; else say "$text"; exit 5; fi
