#!/bin/bash
# Two simulated iPhones run Linkup side by side and must find each other and swap messages,
# including after one app is killed and relaunched (store-and-forward catch-up).
set -uo pipefail
OUT="$1"
APP="$2"
BUNDLE="com.harshyadav.linkup.k7q2"
mkdir -p "$OUT"
log() { echo "$*" | tee -a "$OUT/e2e.txt"; }

read -r A B <<<"$(xcrun simctl list devices available -j | python3 -c '
import json, re, sys
devs = json.load(sys.stdin)["devices"]
def ver(k):
    m = re.search(r"iOS-(\d+)-(\d+)", k)
    return (int(m.group(1)), int(m.group(2))) if m else (0, 0)
for k in sorted((k for k in devs if "iOS" in k), key=ver, reverse=True):
    phones = [d["udid"] for d in devs[k] if d["name"].startswith("iPhone")]
    if len(phones) >= 2:
        print(phones[0], phones[1]); break
')"
log "simulators: $A $B"
[ -n "${A:-}" ] && [ -n "${B:-}" ] || { log "no simulators"; exit 1; }

for D in "$A" "$B"; do
  xcrun simctl boot "$D" 2>/dev/null || true
done
for D in "$A" "$B"; do
  xcrun simctl bootstatus "$D" -b >/dev/null 2>&1 || true
  xcrun simctl install "$D" "$APP"
  xcrun simctl privacy "$D" grant location "$BUNDLE" 2>/dev/null || true
  xcrun simctl privacy "$D" grant microphone "$BUNDLE" 2>/dev/null || true
  xcrun simctl status_bar "$D" override --time "21:41" --dataNetwork hide --wifiMode failed --cellularMode notSupported --batteryState discharging --batteryLevel 64 2>/dev/null || true
done
xcrun simctl location "$A" set 18.98400,72.82000 2>/dev/null || true
xcrun simctl location "$B" set 18.98472,72.82041 2>/dev/null || true

report() { # device -> json text
  local C
  C="$(xcrun simctl get_app_container "$1" "$BUNDLE" data 2>/dev/null)"
  cat "$C/Documents/selftest.json" 2>/dev/null || echo '{}'
}
field() { python3 -c "import json,sys; print(json.loads(sys.argv[1]).get(sys.argv[2], 0))" "$1" "$2"; }

log "--- round 1: both phones chatting"
xcrun simctl launch "$A" "$BUNDLE" -autotest Asha >/dev/null
xcrun simctl launch "$B" "$BUNDLE" -autotest Bilal >/dev/null
sleep 14
log "--- round 2: Bilal's app is killed while Asha keeps sending"
xcrun simctl terminate "$B" "$BUNDLE" || true
sleep 16
log "--- round 3: Bilal reopens the app and must catch up"
xcrun simctl launch "$B" "$BUNDLE" -autotest Bilal >/dev/null
sleep 34

RA="$(report "$A")"; RB="$(report "$B")"
log "Asha:  $RA"
log "Bilal: $RB"
xcrun simctl io "$A" screenshot "$OUT/e2e-asha.png" >/dev/null 2>&1 || true
xcrun simctl io "$B" screenshot "$OUT/e2e-bilal.png" >/dev/null 2>&1 || true

PASS=1
[ "$(field "$RA" connected)" -ge 1 ] || { log "FAIL Asha not linked"; PASS=0; }
[ "$(field "$RB" connected)" -ge 1 ] || { log "FAIL Bilal not linked"; PASS=0; }
[ "$(field "$RA" fromOthers)" -ge 7 ] || { log "FAIL Asha got too few messages"; PASS=0; }
[ "$(field "$RB" fromOthers)" -ge 7 ] || { log "FAIL Bilal missed messages sent while his app was closed"; PASS=0; }
[ "$(field "$RA" voiceFromOthers)" -ge 1 ] || { log "FAIL Asha got no voice note"; PASS=0; }
[ "$(field "$RB" voiceFromOthers)" -ge 1 ] || { log "FAIL Bilal got no voice note"; PASS=0; }

log "--- screenshots for design review"
xcrun simctl terminate "$A" "$BUNDLE" || true
xcrun simctl launch "$A" "$BUNDLE" -demo >/dev/null; sleep 6
xcrun simctl io "$A" screenshot "$OUT/demo-chat.png" >/dev/null 2>&1 || true
xcrun simctl terminate "$A" "$BUNDLE" || true
xcrun simctl launch "$A" "$BUNDLE" -demo -showCrew >/dev/null; sleep 6
xcrun simctl io "$A" screenshot "$OUT/demo-crew.png" >/dev/null 2>&1 || true
xcrun simctl terminate "$A" "$BUNDLE" || true
xcrun simctl uninstall "$A" "$BUNDLE" || true
xcrun simctl install "$A" "$APP"
xcrun simctl launch "$A" "$BUNDLE" >/dev/null; sleep 6
xcrun simctl io "$A" screenshot "$OUT/demo-setup.png" >/dev/null 2>&1 || true

if [ "$PASS" = 1 ]; then log "E2E PASS"; exit 0; else log "E2E FAIL"; exit 1; fi
