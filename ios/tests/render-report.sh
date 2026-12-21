#!/bin/bash
# Produces the real PDF pages in the iOS Simulator so the layout can be reviewed without a device.
set -euo pipefail
cd "$(dirname "$0")/../.."
out="$PWD/build/report-pages"
app="$PWD/build/RenderReport.app"
mkdir -p "$out" "$app"
for page in ios/tests/report-pages/*.html.gz; do gunzip -c "$page" > "$app/$(basename "$page" .gz)"; done
cp report-pages.js "$app/"
for logo in CarolLakeHydraulicsMachiningLogo CarolLakeMetalWorksLogo; do
  sips -s format png "ios/CylinderIQ/Assets.xcassets/$logo.imageset/Logo.jpg" --out "$app/$logo.png" >/dev/null
done
for pair in CFBundleIdentifier:ca.clmw.cylinderiq.render CFBundleExecutable:RenderReport CFBundleName:RenderReport \
  CFBundlePackageType:APPL CFBundleVersion:1 CFBundleShortVersionString:1.0; do
  /usr/libexec/PlistBuddy -c "Add :${pair%%:*} string ${pair#*:}" "$app/Info.plist" >/dev/null
done
xcrun -sdk iphonesimulator swiftc -target "$(uname -m)-apple-ios17.0-simulator" -parse-as-library \
  ios/CylinderIQ/ReportPDF.swift ios/tests/RenderReport.swift -o "$app/RenderReport"
codesign --force --sign - "$app"
device=$(xcrun simctl list devices available -j | node -e '
  const d=JSON.parse(require("fs").readFileSync(0)).devices;
  console.log(Object.keys(d).filter(k=>/iOS/.test(k)).sort().reverse().flatMap(k=>d[k]).find(x=>/iPad/.test(x.name)).udid)')
xcrun simctl boot "$device"
trap 'xcrun simctl shutdown "$device"' EXIT
xcrun simctl bootstatus "$device" >/dev/null
xcrun simctl install "$device" "$app"
xcrun simctl launch --console "$device" ca.clmw.cylinderiq.render > "$out/log.txt" 2>&1 &
launched=$!
for _ in $(seq 120); do grep -qE '^(DONE|FAIL)' "$out/log.txt" 2>/dev/null && break; kill -0 $launched 2>/dev/null || break; sleep 1; done
grep -E 'PASS|FAIL|DONE' "$out/log.txt" || cat "$out/log.txt"
cp "$(xcrun simctl get_app_container "$device" ca.clmw.cylinderiq.render data)/Documents/"* "$out/"
grep -q '^DONE' "$out/log.txt"
