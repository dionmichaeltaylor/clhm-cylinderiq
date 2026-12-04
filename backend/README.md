# CylinderIQ integration pilot (not deployed)

A one-job, one-board pilot. No credentials, real job numbers, or mailbox access are included in source or the IPA. This code was tested against simulated services, not against a live board or mailbox. Run backend tests with `node backend/test.mjs` (Node 22+).

## Before exposing the endpoints
- Put the service behind approved HTTPS hosting with no direct public access to the unencrypted localhost listener. Configure a single worker with a persistent local receipt volume. Set rate limits and audit outcomes by operation ID; never log tokens, report contents or attachments. Keep auth enabled.
- Use a Microsoft Entra single-tenant API registration with a v2 audience and delegated `access_as_user` scope, and a separate iOS public client. Configure its client ID and the approved tester object IDs. See the device pilot below.
- Have CLHM put a scoped Monday credential into the hosting platform's secret storage as `MONDAY_API_TOKEN`. Restrict its access to the approved board, and independently configure the exact E2 order and correct Files column. The backend never takes board, item or column IDs from the device, and it reads the file back before claiming success. Personal tokens inherit the person's access; prefer a dedicated restricted service identity or OAuth connection.
- For app-owned email, have CLHM IT create/approve a dedicated shared mailbox, such as inspections@clmw.ca. Grant a separate application principal **Application Mail.Send** through Exchange Online Application RBAC scoped to only that mailbox, with no overlapping tenant-wide Entra mail grant. Test denial on a different mailbox before enabling the route; don't send real reports to verify permissions. Configure only a fixed, approved internal recipient list. The service defaults to email sending off. The Outlook Drafts path is not exposed in the device pilot.
- Before production, implement durable per-report identifiers/receipts and a no-replay state for ambiguous uploads or sends, trusted PDF generation/validation, auditable recipient selection, and sign-off checks. Run a named internal TEST-only job and verify access, receipt reconciliation, and duplicate handling. A Graph 202 means accepted, not delivered.

## Configuration
Non-secret: ENTRA_TENANT_ID, ENTRA_API_CLIENT_ID, ENTRA_MOBILE_CLIENT_ID, PILOT_USER_OBJECT_IDS (comma-separated), MONDAY_PILOT_BOARD_ID, MONDAY_PILOT_E2, MONDAY_E2_COLUMN_ID, MONDAY_FILES_COLUMN_ID, MONDAY_API_VERSION, PORT.
Optional app-mailbox pilot: ENABLE_INTERNAL_TEST_MAIL (off unless explicitly true), SERVICE_MAILBOX, MAIL_APP_CLIENT_ID, PILOT_MAIL_RECIPIENTS (comma-separated).
Secret store only: MONDAY_API_TOKEN, optional ENTRA_API_CLIENT_SECRET for delegated drafts, optional MAIL_APP_CLIENT_SECRET for the separately scoped app mailbox.

Exposed POST endpoints: /v1/job/lookup and /v1/delivery/test. Both require an approved-user bearer token.

## Device delivery pilot
The iPhone/iPad **Delivery test** screen supports an offline preview and, in a configured build only, a live internal test. It deliberately creates a server-side fictional one-page TEST PDF. It never sends actual inspection records, and any recipient data supplied by the device is ignored. The older write endpoints are not exposed. Only `POST /v1/delivery/test` writes; request fields are `e2`, a UUID `receiptId` and `confirmation: "RUN INTERNAL TEST"`.

1. Deploy behind CLHM-approved HTTPS hosting and configure `PILOT_RECEIPT_DIR` as a persistent, private absolute path on a local volume (single server and worker). The server intentionally holds an unconfirmed write for manual reconciliation rather than retrying it. Do not delete the journal when redeploying.
2. Approve one E2 and its exact private Monday board/Files column. Configure one separate app mailbox scoped by Exchange RBAC, and set a vetted internal roster. A domain match is only a guard; verify that each address is an internal employee or test mailbox, not a forwarding address, group with external members, or customer. No user-entered recipient reaches the server in this pilot.
3. Configure a single-tenant Entra public client with registered callback `cylinderiq-clhm-auth://oauth/callback`, and authorize its `api://<API application id>/access_as_user` scope. The approved user's object ID must be allowlisted in the backend. The device uses the system web sign-in session with authorization-code PKCE. Confirm redirect, issuer, audience and permissions with IT before distribution.
4. Pass the non-secret configuration JSON via `CYLINDERIQ_PILOT_CONFIG` when running `bash ios/scripts/build-demo.sh`: keys `origin` (HTTPS deployment origin), `tenant`, `mobile`, `api`, and `e2`. Never include a Monday token, Microsoft client secret, or another credential in this JSON. Sign the resulting IPA through the approved Apple route.
5. Open **Delivery test**, use **Preview without sending**, then run the live test on the named E2 from one tester's device. Verify the identical sample attachment in Monday Files and the intended internal inbox(es). A Graph 202 proves acceptance only. The app reuses its receipt on that device; repeat on the same install to verify it does not duplicate either delivery. Do not use a different device for this first test.

Regular inspection Submit still records locally; native live report submission, durable recipient administration with internal directory verification, and production rollout require separate validation. The default IPA does not include a deployment origin.
