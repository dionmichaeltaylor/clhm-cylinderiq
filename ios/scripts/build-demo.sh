#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
out="$PWD/build"
mkdir -p "$out"
xcodebuild -project ios/CylinderIQ.xcodeproj -target CylinderIQ -configuration Release -sdk iphoneos \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CONFIGURATION_BUILD_DIR="$out/device" build
app="$out/device/CylinderIQ.app"
test -f "$app/index.html"
test -f "$app/report-pages.js"
test -f "$app/sample-395.js"
test -f "$app/sample-job-tag-qr.svg"
test -f "$app/CylinderIQ"
# Keep the app's own design when it is built with the iOS 26 tools.
/usr/libexec/PlistBuddy -c 'Add :UIDesignRequiresCompatibility bool true' "$app/Info.plist"
# Lets iOS wake the app now and then to look for new work.
/usr/libexec/PlistBuddy -c 'Add :UIBackgroundModes array' -c 'Add :UIBackgroundModes:0 string fetch' \
  -c 'Add :BGTaskSchedulerPermittedIdentifiers array' -c 'Add :BGTaskSchedulerPermittedIdentifiers:0 string ca.clmw.cylinderiq.work' "$app/Info.plist"
# Give each GitHub build a distinct, valid iOS build number without changing the app bundle ID.
if [[ "${GITHUB_RUN_NUMBER:-}" =~ ^[1-9][0-9]{0,3}$ ]]; then
  /usr/libexec/PlistBuddy -c "Set :CFBundleVersion ${GITHUB_RUN_NUMBER}" "$app/Info.plist"
fi
# Optional approved non-secret runtime configuration. Default artifacts have no live destination.
if [[ -n "${CYLINDERIQ_PILOT_CONFIG:-}" ]]; then
  node -e '
    const c=JSON.parse(process.argv[1]);const u=new URL(c.origin);
    const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
    if(u.protocol!=="https:"||u.pathname!=="/"||u.username||u.password||u.search||u.hash||
       !uuid.test(c.tenant)||!uuid.test(c.mobile)||!uuid.test(c.api)||!/^\d{5}(-\d{2})?$/.test(c.e2))process.exit(1);
    const {tenant,mobile,api,e2}=c;process.stdout.write(JSON.stringify({origin:u.origin,tenant,mobile,api,e2,productionEnabled:c.productionEnabled===true,mondayLookupEnabled:c.mondayLookupEnabled===true,staffAccessEnabled:c.staffAccessEnabled===true,advisoryEnabled:c.advisoryEnabled===true,savedPdfEmailTestEnabled:c.savedPdfEmailTestEnabled===true}));
  ' "$CYLINDERIQ_PILOT_CONFIG" > "$app/DeliveryPilot.json"
  /usr/libexec/PlistBuddy -c 'Add :CFBundleURLTypes array'     -c 'Add :CFBundleURLTypes:0 dict' -c 'Add :CFBundleURLTypes:0:CFBundleURLSchemes array'     -c 'Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string cylinderiq-clhm-auth' "$app/Info.plist"
fi
# A shop build names its admin site. It then opens only for people who sign in with an email and password from that site.
if [[ -n "${CLHM_ADMIN_SITE:-}" ]]; then
  node -e 'const u=new URL(process.argv[1]);if(u.protocol!=="https:"||u.pathname!=="/"||u.username||u.password||u.search||u.hash)process.exit(1);process.stdout.write(JSON.stringify({site:u.origin}))' "$CLHM_ADMIN_SITE" > "$app/AdminSite.json"
fi
plutil -p "$app/Info.plist"
mkdir -p "$out/package/Payload"
ditto "$app" "$out/package/Payload/CylinderIQ.app"
(cd "$out/package" && /usr/bin/zip -q -r "$out/CylinderIQ-unsigned.ipa" Payload)
unzip -t "$out/CylinderIQ-unsigned.ipa" >/dev/null
echo "Unsigned device package produced. It cannot be installed or uploaded to TestFlight as-is."
