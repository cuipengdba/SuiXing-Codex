#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
sdk="$ANDROID_HOME"
tools="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-35/android.jar"
out="$(mktemp -d)"
"$sdk/emulator/emulator" @sxPhone -no-snapshot -no-window -no-audio -no-boot-anim -gpu swiftshader_indirect -cores 2 -memory 2048 -camera-back none -camera-front none >"$out/emulator.log" 2>&1 &
emulator=$!
node site.mjs &
server=$!
finish() {
  if [ "$?" -ne 0 ]; then
    tail -n 40 "$out/emulator.log"
    timeout 6 adb logcat -d -s SxSmoke AndroidRuntime | tail -n 80 || true
  fi
  timeout 5 adb emu kill || true
  kill "$emulator" "$server" 2>/dev/null || true
}
trap finish EXIT
mkdir -p "$out/classes" "$out/dex"
javac -encoding UTF-8 -source 8 -target 8 -bootclasspath "$platform" -d "$out/classes" Smoke.java
"$tools/d8" --min-api 29 --lib "$platform" --output "$out/dex" "$out"/classes/org/suixing/emulatortest/*.class
"$tools/aapt2" link -I "$platform" --manifest AndroidManifest.xml -o "$out/app.apk"
zip -qj "$out/app.apk" "$out/dex/classes.dex"
"$tools/zipalign" -f 4 "$out/app.apk" "$out/aligned.apk"
keytool -genkeypair -alias fixture -keyalg RSA -dname "CN=Ephemeral Emulator Fixture" -validity 1 -keystore "$out/test.p12" -storepass ephemeral -keypass ephemeral
"$tools/apksigner" sign --ks "$out/test.p12" --ks-pass pass:ephemeral "$out/aligned.apk"
kill -0 "$emulator"
timeout 90 adb wait-for-device
for attempt in $(seq 1 120); do
  if [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = '1' ]; then break; fi
  sleep 2
done
test "$(adb shell getprop sys.boot_completed | tr -d '\r')" = '1'
adb shell getprop ro.build.version.sdk
adb shell input keyevent 82
adb reverse tcp:38247 tcp:38247
adb install "$out/aligned.apk"
adb logcat -c
adb shell am start -W -n org.suixing.emulatortest/.Smoke
for attempt in $(seq 1 50); do
  adb logcat -d -s SxSmoke:I > "$out/results"
  if grep -q 'ANDROID_TEST_PASS' "$out/results"; then cat "$out/results"; exit 0; fi
  if grep -q 'ANDROID_TEST_FAIL' "$out/results"; then exit 1; fi
  sleep 2
done
exit 1
