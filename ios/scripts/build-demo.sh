#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
out="$PWD/build"
mkdir -p "$out"
xcodebuild -project ios/CylinderIQ.xcodeproj -target CylinderIQ -configuration Release -sdk iphoneos \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CONFIGURATION_BUILD_DIR="$out/device" build
app="$out/device/CylinderIQ.app"
test -f "$app/index.html"
test -f "$app/sample-job-tag-qr.svg"
test -f "$app/CylinderIQ"
plutil -p "$app/Info.plist"
mkdir -p "$out/package/Payload"
ditto "$app" "$out/package/Payload/CylinderIQ.app"
(cd "$out/package" && /usr/bin/zip -q -r "$out/CylinderIQ-unsigned.ipa" Payload)
unzip -t "$out/CylinderIQ-unsigned.ipa" >/dev/null
echo "Unsigned device package produced. It cannot be installed or uploaded to TestFlight as-is."
