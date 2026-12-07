#!/bin/bash
# Design screenshots on one simulated iPhone: chat, crew finder, first-run setup.
set -uo pipefail
OUT="$1"; APP="$2"; LOGNAME_="shots.txt"
mkdir -p "$OUT"
source "$(dirname "$0")/simlib.sh"
read -r A <<<"$(pick_iphones 1)"
[ -n "${A:-}" ] || { log "no simulator"; exit 1; }
boot_and_install "$A" "$APP"
t 20 xcrun simctl location "$A" set 18.98400,72.82000 >/dev/null 2>&1 || true
launch "$A" -demo; sleep 8; shot "$A" demo-chat.png; quit "$A"
launch "$A" -demo -showCrew; sleep 8; shot "$A" demo-crew.png; quit "$A"
launch "$A"; sleep 8; shot "$A" demo-setup.png; quit "$A"
t 60 xcrun simctl shutdown "$A" >/dev/null 2>&1 || true
ls "$OUT"/demo-*.png >/dev/null 2>&1 && { log "SHOTS OK"; exit 0; } || { log "SHOTS FAILED"; exit 1; }
