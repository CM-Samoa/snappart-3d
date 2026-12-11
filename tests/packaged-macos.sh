#!/bin/bash
# Launch the packaged macOS app and require a ready boot log plus a non-blank window.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p test-results
LOG="${SNAPPART_BOOT_LOG:-$PWD/test-results/boot.log}"
SHOT="${SNAPPART_SHOT:-$PWD/test-results/macos-window.png}"
rm -f "$LOG" "$SHOT"

if [[ -n "${SNAPPART_APP:-}" ]]; then
  APP="$SNAPPART_APP"
else
  APP=$(find src-tauri/target/release/bundle/macos -name '*.app' -maxdepth 2 | head -1)
fi
if [[ -z "${APP}" || ! -d "${APP}" ]]; then
  echo "No packaged .app was found under src-tauri/target/release/bundle/macos"
  exit 1
fi
BIN="$APP/Contents/MacOS/snappart-3d"
if [[ ! -x "$BIN" ]]; then
  BIN=$(find "$APP/Contents/MacOS" -type f ! -name '*.dylib' | head -1)
fi
FIX="$HOME/snappart-fixtures"
rm -rf "$FIX"
mkdir -p "$FIX"
cp tests/fixtures/* "$FIX/"
node tests/ollama-mock.mjs >/tmp/snappart-ollama-mock.log 2>&1 &
MOCK_PID=$!
for _ in $(seq 1 50); do
  if curl -sf http://127.0.0.1:18114/api/tags >/dev/null; then break; fi
  sleep 0.1
done
export SNAPPART_FIXTURES="$FIX"
export SNAPPART_OLLAMA_URL="http://127.0.0.1:18114/v1/"
echo "Launching $BIN"
SNAPPART_BOOT_LOG="$LOG" SNAPPART_FIXTURES="$FIX" SNAPPART_OLLAMA_URL="http://127.0.0.1:18114/v1/" "$BIN" >/tmp/snappart-stdout.log 2>/tmp/snappart-stderr.log &
PID=$!
cleanup() {
  kill "$PID" >/dev/null 2>&1 || true
  wait "$PID" >/dev/null 2>&1 || true
  kill "$MOCK_PID" >/dev/null 2>&1 || true
}
trap cleanup EXIT

SHOTS="$PWD/test-results/macos-shots"
rm -rf "$SHOTS"
mkdir -p "$SHOTS"
shot_n=0
seen=0
capture_step() {
  local win
  win=$(swift - << 'SWIFT'
import CoreGraphics
let info = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as! [[String: Any]]
for window in info {
  let owner = (window[kCGWindowOwnerName as String] as? String) ?? ""
  let name = (window[kCGWindowName as String] as? String) ?? ""
  let layer = (window[kCGWindowLayer as String] as? Int) ?? 0
  let ownerMatch = owner.range(of: "snappart", options: .caseInsensitive) != nil
  let nameMatch = name.range(of: "SnapPart", options: .caseInsensitive) != nil
  if layer == 0 && (ownerMatch || nameMatch) {
    if let number = window[kCGWindowNumber as String] as? Int {
      print(number)
      break
    }
  }
}
SWIFT
)
  if [[ -n "$win" ]]; then
    shot_n=$((shot_n + 1))
    screencapture -l "$win" -o "$SHOTS/$(printf '%02d' "$shot_n").png" || true
  fi
}

# WKWebView has no webdriver, so this job records the live window while the
# packaged checks run. The Windows job clicks the buttons and the save dialog.
ready=0
for _ in $(seq 1 90); do
  if [[ -f "$LOG" ]]; then
    marks=$(grep -c -E 'import-ok|merge-ok|ollama-ok|^ready' "$LOG" || true)
    if [[ "${marks:-0}" -gt "$seen" ]]; then
      capture_step
      seen=$marks
    fi
  fi
  if [[ -f "$LOG" ]] && grep -q $'^ready\t' "$LOG" && grep -q 'packaged checks passed' "$LOG"; then
    ready=1
    break
  fi
  if [[ -f "$LOG" ]] && grep -q $'^error\t' "$LOG"; then
    echo "The packaged checks reported an error"
    cat "$LOG" || true
    exit 1
  fi
  if ! kill -0 "$PID" >/dev/null 2>&1; then
    echo "The app exited before it reported ready"
    echo "---- stdout ----"
    cat /tmp/snappart-stdout.log || true
    echo "---- stderr ----"
    cat /tmp/snappart-stderr.log || true
    echo "---- boot log ----"
    cat "$LOG" 2>/dev/null || true
    exit 1
  fi
  sleep 1
done

echo "---- boot log ----"
cat "$LOG" 2>/dev/null || true
for need in 'import-ok cylinder-binary.stl' 'import-ok cylinder-ascii.stl' 'import-ok wedge.obj' 'import-ok plate.3mf' 'merge-ok' 'ollama-ok' 'gemma4:12b' 'packaged checks passed'; do
  if ! grep -q "$need" "$LOG"; then
    echo "Missing packaged check result: $need"
    exit 1
  fi
done
if [[ "$ready" -ne 1 ]]; then
  echo "The packaged app did not report that the toolbar and bed were ready"
  exit 1
fi
if grep -q $'^error\t' "$LOG"; then
  echo "The boot log contains an error"
  exit 1
fi
python3 - "$LOG" << 'PY'
import pathlib, sys
text = pathlib.Path(sys.argv[1]).read_text()
ok = False
for line in text.splitlines():
    if not line.startswith("ready\t"):
        continue
    if "toolbar=1" in line and "viewport=1" in line and "canvas=1" in line and "errors=0" in line:
        beds = [part for part in line.split() if part.startswith("bed=")]
        if beds and int(beds[0].split("=", 1)[1]) > 0:
            ok = True
if not ok:
    raise SystemExit("The ready line did not confirm the toolbar, viewport, canvas, and bed")
PY

sleep 2
osascript -e 'tell application "System Events" to set frontmost of first process whose unix id is '"$PID"' to true' || true
WIN=$(swift - << 'SWIFT'
import CoreGraphics
let info = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as! [[String: Any]]
for window in info {
  let owner = (window[kCGWindowOwnerName as String] as? String) ?? ""
  let name = (window[kCGWindowName as String] as? String) ?? ""
  let layer = (window[kCGWindowLayer as String] as? Int) ?? 0
  let ownerMatch = owner.range(of: "snappart", options: .caseInsensitive) != nil
  let nameMatch = name.range(of: "SnapPart", options: .caseInsensitive) != nil
  if layer == 0 && (ownerMatch || nameMatch) {
    if let number = window[kCGWindowNumber as String] as? Int {
      print(number)
      break
    }
  }
}
SWIFT
)
if [[ -z "${WIN}" ]]; then
  echo "Could not find the SnapPart window to screenshot"
  exit 1
fi
screencapture -l "$WIN" -o "$SHOT"
node tests/check-screenshot.mjs "$SHOT" --crop-top 38
echo "macOS packaged app rendered"
