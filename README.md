# CylinderIQ by CLHM
Private working title for Carol Lake Hydraulics and Machining's cylinder inspection app.

This is a portable, browser-only prototype with fictional records. It is not a native iOS build and is not connected to JobBOSS or Monday.com. Do not enter real work data.

## Try it
Open `index.html` in a current desktop browser, or serve this folder on an authorized private HTTPS host. Use **Open prefilled sample inspection** to try missing-field checks, followed by assembly and separate or combined reports. **Simulate QR launch** works without a camera or hosting; the sample label is for the iOS scanner.

## Test
Run `node test.cjs` from this folder with a current Node.js runtime. There are no package dependencies. Tests cover interaction logic, not actual iPhone/iPad hardware, audio, camera, or live integrations.

## Native pilot boundary
One adaptive iPhone/iPad app; durable local drafts and evidence; technician disassembly sign-off; separate assembly QC/report; source-linked app-only history from earlier GoCanvas files or native jobs; and verified filing to the current Monday job. The live branded demo remains separate from this source package. Do not commit credentials, signing keys, customer documents, real inspection records, or exported media. Keep the repository private. Native implementation, signing, TestFlight, and production data connections are not included.

## iPhone and iPad package
`ios/CylinderIQ.xcodeproj` wraps the tested, bundled demo in a universal iOS/iPadOS workbench. The native QR scanner can recognize the fictional tag; the manual path always works. The demo also includes local report previews, a rule-based review preview, a local template option, and an exception queue. No data is sent to live services. Use only sample evidence in this build.

`bash ios/scripts/build-demo.sh` on a Mac with Xcode builds an **unsigned** device package. An unsigned IPA cannot be installed as-is. For a signed run, open the project in Xcode, select your signing team and matching provisioning, then build for your registered device or archive for App Store Connect. Keep credentials out of source, artifacts, and chat.
