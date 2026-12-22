#!/usr/bin/env bash
set -euo pipefail
case "$IOS_VERSION" in 17.5|18.5) ;; *) exit 2 ;; esac
xcodebuild -version
df -h "$RUNNER_TEMP"
available() {
  xcrun simctl list runtimes --json | python3 -c 'import sys,json
sys.exit(0 if any(r["isAvailable"] and r["name"]=="iOS "+sys.argv[1] for r in json.load(sys.stdin)["runtimes"]) else 1)' "$IOS_VERSION"
}
xcrun simctl list runtimes
if ! available; then
  if ! xcodebuild -downloadPlatform iOS -buildVersion "$IOS_VERSION"; then
    if [ "$IOS_VERSION" != 17.5 ]; then exit 1; fi
    # Apple publishes the iOS 17.5 image in its simulator runtime catalog.
    dmg="$RUNNER_TEMP/ios-17.5.dmg"
    curl -fLSs --proto '=https' --proto-redir '=https' --retry 2 --max-time 650 \
      https://download.developer.apple.com/Developer_Tools/iOS_17.5_Simulator_Runtime/iOS_17.5_Simulator_Runtime.dmg -o "$dmg"
    test "$(stat -f %z "$dmg")" = 7336630623
    xcrun simctl runtime add "$dmg" --move
  fi
fi
for n in {1..25}; do
  if available; then xcrun simctl list runtimes; exit 0; fi
  sleep 3
done
xcrun simctl list runtimes
exit 1
