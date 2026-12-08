# Shared helpers for the simulator checks.
BUNDLE="com.harshyadav.linkup.k7q2"
t() { local secs=$1; shift; perl -e 'alarm shift; exec @ARGV' "$secs" "$@"; }
log() { echo "[$(date +%H:%M:%S)] $*" | tee -a "$OUT/$LOGNAME_"; }

pick_iphones() { # prints N iPhone UDIDs from the newest iOS runtime that has enough
  xcrun simctl list devices available -j | python3 -c '
import json, re, sys
n = int(sys.argv[1])
devs = json.load(sys.stdin)["devices"]
def ver(k):
    m = re.search(r"iOS-(\d+)-(\d+)", k)
    return (int(m.group(1)), int(m.group(2))) if m else (0, 0)
for k in sorted((k for k in devs if "iOS" in k), key=ver, reverse=True):
    phones = [d["udid"] for d in devs[k] if d["name"].startswith("iPhone") and "Pro Max" not in d["name"]]
    if len(phones) >= n:
        print(" ".join(phones[:n])); break
' "$1"
}

boot_and_install() { # udid app
  local D=$1 APP=$2
  log "booting $D"
  t 60 xcrun simctl boot "$D" 2>&1 | tail -1
  t 420 xcrun simctl bootstatus "$D" 2>&1 | tail -1
  log "booted $D (rc=$?)"
  t 120 xcrun simctl install "$D" "$APP" && log "installed on $D" || log "install failed on $D"
  t 20 xcrun simctl privacy "$D" grant location "$BUNDLE" >/dev/null 2>&1 || true
  t 20 xcrun simctl privacy "$D" grant microphone "$BUNDLE" >/dev/null 2>&1 || true
  t 20 xcrun simctl status_bar "$D" override --time "21:41" --dataNetwork hide --wifiMode failed --cellularMode notSupported --batteryState discharging --batteryLevel 64 >/dev/null 2>&1 || true
}

shot() { # udid file
  t 30 xcrun simctl io "$1" screenshot "$OUT/$2" >/dev/null 2>&1 && log "screenshot $2" || log "screenshot $2 failed"
}

launch() { # udid args...
  local D=$1; shift
  t 150 xcrun simctl launch "$D" "$BUNDLE" "$@" >/dev/null 2>&1 && log "launched on $D $*" || log "launch failed on $D $*"
}

quit() { t 20 xcrun simctl terminate "$1" "$BUNDLE" >/dev/null 2>&1 || true; }
