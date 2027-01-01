#!/bin/sh
# Lists the other coding agents of this space. For the agent in a terminal of Herdr, before it offers to share work. It only reads.
#
#   peers.sh
#
# First line: this space, this terminal, and if it is the leader. Then one line for each other agent, with tabs between the columns:
# address, program, state, leader or -, folder where it runs (the root of its repo, the folder itself when it is no repo, - when not known).
# A tab or a new line in the name of a folder shows as `?`.
# State: free, busy, waiting (it needs the person) or unknown (the program does not say; never take it as free).
# Exit 2: wrong use. 4: not in a terminal of Herdr, no space, no jq, or Herdr does not answer.
set -u
say() { printf 'slate-peers: %s\n' "$1" >&2; }

[ $# -eq 0 ] || { echo "usage: slate-peers" >&2; exit 2; }
me=${HC_TERMINAL_ID:-}
[ -n "$me" ] || { say "this is not a terminal of Herdr"; exit 4; }
command -v hc >/dev/null && command -v jq >/dev/null || { say "needs hc and jq"; exit 4; }

own=$(hc get "$me" --json 2>/dev/null) || { say "Herdr does not answer"; exit 4; }
space=$(printf '%s' "$own" | jq -r '.labels["herdr.space"] // empty')
[ -n "$space" ] || { say "this terminal is in no space"; exit 4; }
# `hc ls` prints no labels, so the leader comes from a second list.
all=$(hc ls --json --label "herdr.space=$space" 2>/dev/null) && heads=$(hc ls --json --label "herdr.space=$space" --label slate.leader=1 2>/dev/null) \
  && [ -n "$all" ] && [ -n "$heads" ] || { say "Herdr does not answer"; exit 4; }

lead=$(printf '%s' "$heads" | jq -r --arg me "$me" 'if any(.terminals[]; .address == $me) then "yes" else "no" end' 2>/dev/null) \
  || { say "cannot read the answer of Herdr"; exit 4; }
# Shells and other programs are no agents. A terminal of another machine is left out: its folder is not here.
rows=$(printf '%s' "$all" | jq -r --arg me "$me" --argjson heads "$heads" '
  ["claude-code", "claude", "codex", "opencode", "gemini", "kiro", "grok", "copilot", "cursor", "amp"] as $agents
  | ($heads.terminals | map(.address)) as $lead
  | .terminals[] | select(.address != $me and .state == "live" and (.address | contains("/") | not))
  | .agent as $agent | select($agents | index($agent))
  | (if (.status | type) == "object" then .status.state else .status end) as $s
  | [.address, $agent,
     (if $s == "idle" or $s == "done" then "free" elif $s == "working" then "busy" elif $s == "blocked" then "waiting" else "unknown" end),
     (.address as $a | if ($lead | index($a)) then "leader" else "-" end)] | @tsv' 2>/dev/null) || { say "cannot read the answer of Herdr"; exit 4; }

printf 'space\t%s\tyou\t%s\tleader\t%s\n' "$space" "$me" "$lead"
[ -n "$rows" ] || { echo "no other agent in this space"; exit 0; }
tab=$(printf '\t')
printf '%s\n' "$rows" | while IFS=$tab read -r address agent state role; do
  # The folder of `hc ls` is the one where the terminal opened. The agent can run in another one: `hc get` knows it.
  dir=$(hc get "$address" --json 2>/dev/null </dev/null | jq -r '[.foreground.cwd, .cwd] | map(select(. != null and . != "")) | first // empty' 2>/dev/null)
  root=-
  if [ -n "$dir" ]; then root=$(git -C "$dir" rev-parse --show-toplevel 2>/dev/null) || root=$dir; fi
  # One line for each agent, whatever the name of its folder holds.
  printf '%s\t%s\t%s\t%s\t%s\n' "$address" "$agent" "$state" "$role" "$(printf '%s' "$root" | tr '\t\n' '??')"
done
