#!/bin/bash
# Produces the real PDF pages in the iOS Simulator so the layout can be reviewed without a device.
set -euo pipefail
cd "$(dirname "$0")/../.."
out="$PWD/build/report-pages"
mkdir -p "$out"
for page in ios/tests/report-pages/*.html.gz; do gunzip -c "$page" > "$out/$(basename "$page" .gz)"; done
for logo in CarolLakeHydraulicsMachiningLogo CarolLakeMetalWorksLogo; do
  sips -s format png "ios/CylinderIQ/Assets.xcassets/$logo.imageset/Logo.jpg" --out "$out/$logo.png" >/dev/null
done
xcrun -sdk iphonesimulator swiftc -target "$(uname -m)-apple-ios17.0-simulator" -parse-as-library \
  ios/CylinderIQ/ReportPDF.swift ios/tests/RenderReport.swift -o "$out/render"
device=$(xcrun simctl list devices available -j | node -e '
  const d=JSON.parse(require("fs").readFileSync(0)).devices;
  console.log(Object.keys(d).filter(k=>/iOS/.test(k)).sort().reverse().flatMap(k=>d[k]).find(x=>/iPad/.test(x.name)).udid)')
xcrun simctl boot "$device"
trap 'xcrun simctl shutdown "$device"' EXIT
xcrun simctl bootstatus "$device" >/dev/null
xcrun simctl spawn "$device" "$out/render" "$out"
rm -f "$out"/*.html "$out/render" "$out"/CarolLake*.png
