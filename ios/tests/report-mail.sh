#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
swiftc -parse-as-library ios/CylinderIQ/ReportMail.swift ios/tests/ReportMailFixtures.swift -o /tmp/cylinderiq-mail
node ios/tests/fake-smtp.mjs &
server=$!
trap 'kill $server' EXIT
sleep 1
/tmp/cylinderiq-mail
