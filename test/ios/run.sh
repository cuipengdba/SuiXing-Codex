#!/usr/bin/env bash
set -euo pipefail
case "$IOS_VERSION" in 17.5|18.5) ;; *) exit 2 ;; esac
dir="$PWD/ios-results"
mkdir -p "$dir"
model=com.apple.CoreSimulator.SimDeviceType.iPhone-14-Pro
runtime="com.apple.CoreSimulator.SimRuntime.iOS-${IOS_VERSION/./-}"
device=$(xcrun simctl create "SuiXing iPhone 14 Pro" "$model" "$runtime")
echo "Model $model, runtime $runtime"
server=''
cleanup() {
  if [ -n "$server" ]; then kill "$server" 2>/dev/null || true; fi
  xcrun simctl shutdown "$device" || true
  xcrun simctl delete "$device" || true
}
trap cleanup EXIT
xcrun simctl boot "$device"
xcrun simctl bootstatus "$device" -b
xcrun simctl list devices booted
node test/ios/site.mjs > "$dir/events.txt" 2>&1 &
server=$!
for i in {1..15}; do
  if curl -fsS http://127.0.0.1:38248/ready; then break; fi
  sleep 1
done
kill -0 "$server"
xcrun simctl openurl "$device" http://127.0.0.1:38248/
for i in {1..100}; do
  if grep -q 'IOS_TEST_\(FAIL\|PASS\)' "$dir/events.txt"; then break; fi
  sleep 2
done
cat "$dir/events.txt"
sleep 1
xcrun simctl io "$device" screenshot "$dir/safari.png"
if grep -q 'IOS_TEST_FAIL' "$dir/events.txt"; then exit 1; fi
grep -q 'IOS_TEST_PASS' "$dir/events.txt"
