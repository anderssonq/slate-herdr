#!/bin/sh
# Claude Code SubagentStop hook for slate-herdr.
# Appends one end record {"v":1,"agent_id","agent_type","at"} per finished subagent to
# $HOME/.local/state/slate-herdr/subagents/<session_id>.jsonl. Stores ids and the time only,
# never message text. Prints nothing and always exits 0.
exec >/dev/null 2>&1
umask 077
command -v /usr/bin/jq >/dev/null || exit 0
# jq reads the hook input, checks both ids (\z: a trailing newline does not match) and prints
# "<session_id> <record>" on one line; it prints nothing when the input is not valid.
out=$(/usr/bin/jq -nr 'def keep: . > 31 and (. < 127 or . > 159) and . != 8232 and . != 8233 and (. < 8203 or . > 8207) and (. < 8234 or . > 8238) and (. < 8288 or . > 8288) and (. < 8294 or . > 8297) and . != 65279;
  input | objects
  | select((.session_id | type == "string" and test("^[A-Za-z0-9-]{1,64}\\z"))
    and (.agent_id | type == "string" and test("^[A-Za-z0-9_-]{1,64}\\z")))
  | "\(.session_id) " + ({v: 1, agent_id: .agent_id,
      agent_type: (.agent_type | if type == "string" then explode | map(select(keep)) | implode | .[0:64] else "" end),
      at: (now * 1000 | floor)} | tojson)') || exit 0
[ -n "$out" ] || exit 0
sid=${out%% *}
line=${out#* }
dir="$HOME/.local/state/slate-herdr/subagents"
mkdir -p "$dir" || exit 0
{ printf '%s\n' "$line" >> "$dir/$sid.jsonl"; } 2>/dev/null
exit 0
