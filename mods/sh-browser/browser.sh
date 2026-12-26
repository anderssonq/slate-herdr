#!/bin/sh
# Runs terminal-browser for the Browser module of Slate Herdr, apart from any other terminal-browser of this person:
# its own profile, settings and daemon, no telemetry, and none of what its first run writes (agent skills, editor settings).
#
#   browser.sh start <url>    the page itself, in the Herdr terminal that shows it (does not return while it is open)
#   browser.sh find           is terminal-browser installed: exit 0 or 3
#   browser.sh ctl <json>     one request to the open browser: prints its answer. Exit 4: none is open. Exit 6: it is open and does not answer
#   browser.sh servers        the local servers that listen: "<pid>\t<port>\t<program>\t<folder>" per line
#   browser.sh stop           ends the browser and its daemon
#
# SLATE_BROWSER_HOME moves the data folder.
set -u
data=${SLATE_BROWSER_HOME:-$HOME/.local/share/slate-browser}
uid=$(id -u)
# Short on purpose: a unix socket path holds 103 bytes, and a longer one fails with no message.
run=/tmp/slate-browser-$uid-$(printf %s "$data" | cksum | cut -d' ' -f1)

find_app() {
  for app in "$(command -v terminal-browser 2>/dev/null)" /opt/homebrew/bin/terminal-browser /usr/local/bin/terminal-browser "$HOME/.local/bin/terminal-browser"; do
    [ -n "$app" ] && [ -x "$app" ] && return 0
  done
  return 3
}

# The sockets of the browser are in here: only a real folder of this user, closed to the others, is good.
private_run() {
  mkdir -m 700 "$run" 2>/dev/null
  [ -d "$run" ] && [ ! -L "$run" ] && [ "$(/usr/bin/stat -f '%u %Lp' "$run")" = "$uid 700" ] && return 0
  echo "Not a private folder: $run" >&2
  return 5
}

# One line out, one line back. Not nc: it closes its side after the request, and the browser then drops the answer.
ask() {
  /usr/bin/perl -MIO::Socket::UNIX -e '
    $SIG{ALRM} = sub { exit 6 }; alarm 4;
    my $s = IO::Socket::UNIX->new(Peer => $ARGV[0]) or exit 1;
    print $s "$ARGV[1]\n"; $s->flush; my $line = <$s>; print $line if defined $line;' "$1" "$2" 2>/dev/null
}

environment() {
  export XDG_DATA_HOME="$data/data" XDG_STATE_HOME="$data/state" XDG_CACHE_HOME="$data/cache" XDG_RUNTIME_DIR="$run"
  export TERMINAL_BROWSER_CONFIG_DIR="$data/config" TERMINAL_BROWSER_APPDATA="$data/profile"
  export TERMINAL_BROWSER_NO_CHROME=1 TERMINAL_BROWSER_NO_TELEMETRY=1 DO_NOT_TRACK=1
  # Herdr draws Kitty images, but a terminal that nobody shows yet does not answer the question.
  export PIXEL_SKIP_GRAPHICS_CHECK=1
}

prepare() {
  umask 077
  mkdir -p "$data/config" "$data/profile" "$data/state/terminal-browser"
  [ -f "$data/config/settings.json" ] || printf '%s\n' '{"telemetry.usage":"off","telemetry.crashReports":"off","updates.check":"off","search.suggestions":"off"}' > "$data/config/settings.json"
  # Its first run links agent skills and edits editor settings. These two files say that it is done.
  real=$(readlink -f "$app") && root=$(cd "$(dirname "$real")/.." && pwd -P)
  echo no > "$data/state/terminal-browser/skills-choice"
  [ -f "$root/VERSION" ] && printf '%s %s\n' "$(tr -d '\n' < "$root/VERSION")" "$root" > "$data/state/terminal-browser/setup-version"
}

case ${1:-} in
  find) find_app ;;
  start)
    find_app || { echo "terminal-browser is not installed" >&2; exit 3; }
    private_run || exit 5
    prepare
    environment
    exec "$app" open "${2:?url}" ;;
  ctl)
    private_run || exit 5
    for sock in "$run"/terminal-browser-*/instances/*.sock; do
      [ -S "$sock" ] || continue
      out=$(ask "$sock" "${2:?json}")
      # A page that never stops working holds the answer. The browser is there all the same.
      [ $? -eq 6 ] && exit 6
      # A browser that crashed leaves its socket behind: ask the next one.
      [ -n "$out" ] && { printf '%s\n' "$out"; exit 0; }
    done
    exit 4 ;;
  servers)
    list=$(lsof -nP -iTCP -sTCP:LISTEN -a -u "$uid" -Fpcn 2>/dev/null | awk '
      /^p/ { pid = substr($0, 2) } /^c/ { name = substr($0, 2) }
      /^n/ { n = split($0, part, ":"); port = part[n]; if (!seen[pid, port]++) print pid "\t" port "\t" name }')
    [ -n "$list" ] || exit 0
    pids=$(printf '%s\n' "$list" | cut -f1 | sort -u | paste -sd, -)
    { lsof -a -d cwd -p "$pids" -Fpn 2>/dev/null; echo ===; printf '%s\n' "$list"; } | awk -F'\t' '
      /^===$/ { rows = 1; next }
      !rows && /^p/ { pid = substr($0, 2) } !rows && /^n/ { cwd[pid] = substr($0, 2) }
      rows { print $0 "\t" cwd[$1] }' ;;
  stop)
    find_app || exit 0
    [ -d "$run" ] || exit 0
    private_run || exit 5
    environment
    "$app" shutdown >/dev/null 2>&1
    exit 0 ;;
  *) echo "usage: browser.sh start <url> | find | ctl <json> | servers | stop" >&2; exit 2 ;;
esac
