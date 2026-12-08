#!/bin/bash
# Two simulated iPhones run Linkup side by side and must find each other and swap texts and a voice note,
# including after one app is killed and relaunched (store-and-forward catch-up).
set -uo pipefail
OUT="$1"; APP="$2"; LOGNAME_="e2e.txt"
mkdir -p "$OUT"
source "$(dirname "$0")/simlib.sh"
read -r A B <<<"$(pick_iphones 2)"
log "simulators: ${A:-none} ${B:-none}"
[ -n "${A:-}" ] && [ -n "${B:-}" ] || { log "no simulators"; exit 1; }
boot_and_install "$A" "$APP"
boot_and_install "$B" "$APP"
t 20 xcrun simctl location "$A" set 18.98400,72.82000 >/dev/null 2>&1 || true
t 20 xcrun simctl location "$B" set 18.98472,72.82041 >/dev/null 2>&1 || true

report() {
  local C n
  for n in 1 2 3; do
    C="$(t 150 xcrun simctl get_app_container "$1" "$BUNDLE" data 2>/dev/null)"
    if [ -n "$C" ] && [ -f "$C/Documents/selftest.json" ]; then cat "$C/Documents/selftest.json"; return; fi
    sleep 5
  done
  echo '{}'
}
field() { python3 -c "import json,sys; print(int(json.loads(sys.argv[1]).get(sys.argv[2], 0)))" "$1" "$2" 2>/dev/null || echo 0; }

log "round 1: both phones chatting (each sends 6 texts + a voice note)"
launch "$A" -autotest Asha
launch "$B" -autotest Bilal
sleep 45
log "mid: Bilal $(report "$B" | tr -d '\n ')"
log "round 2: Bilal's app is killed; Asha sends 3 more while he's gone"
quit "$B"
sleep 40
log "round 3: Bilal reopens the app and must catch up on the 3 he missed"
launch "$B" -autotest Bilal
sleep 70

RA="$(report "$A")"; RB="$(report "$B")"
log "Asha:  $(echo "$RA" | tr -d '\n ')"
log "Bilal: $(echo "$RB" | tr -d '\n ')"
shot "$A" e2e-asha.png
shot "$B" e2e-bilal.png

PASS=1
[ "$(field "$RA" connected)" -ge 1 ] || { log "FAIL Asha not linked"; PASS=0; }
[ "$(field "$RB" connected)" -ge 1 ] || { log "FAIL Bilal not linked"; PASS=0; }
[ "$(field "$RA" fromOthers)" -ge 7 ] || { log "FAIL Asha got too few messages"; PASS=0; }
[ "$(field "$RB" fromOthers)" -ge 10 ] || { log "FAIL Bilal missed messages sent while his app was closed"; PASS=0; }
[ "$(field "$RA" voiceFromOthers)" -ge 1 ] || { log "FAIL Asha got no voice note"; PASS=0; }
[ "$(field "$RB" voiceFromOthers)" -ge 1 ] || { log "FAIL Bilal got no voice note"; PASS=0; }
if [ "$PASS" = 1 ]; then log "E2E PASS"; exit 0; else log "E2E FAIL"; exit 1; fi
