# CylinderIQ integration pilot (not deployed)

A one-job, one-board pilot. No credentials, real job numbers, or mailbox access are included in source or the IPA. This code was tested against simulated services, not against a live board or mailbox. Run backend tests with `node backend/test.mjs` (Node 22+).

## Before exposing the endpoints
- Put the service behind approved HTTPS hosting with no direct public access to the unencrypted localhost listener. Configure a single worker until a durable receipt store is added. Set rate limits and audit outcomes by operation ID; never log tokens, report contents or attachments. Keep auth enabled.
- Use a Microsoft Entra single-tenant API registration with a v2 audience and delegated `access_as_user` scope, and a separate iOS public client using the approved MSAL sign-in flow. Configure its client ID and the approved tester object IDs. The prototype IPA does not yet consume these endpoints.
- Have CLHM put a scoped Monday credential into the hosting platform's secret storage as `MONDAY_API_TOKEN`. Restrict its access to the approved board, and independently configure the exact E2 order and correct Files column. The backend never takes board, item or column IDs from the device, and it reads the file back before claiming success. Personal tokens inherit the person's access; prefer a dedicated restricted service identity or OAuth connection.
- For app-owned email, have CLHM IT create/approve a dedicated shared mailbox, such as inspections@clmw.ca. Grant a separate application principal **Application Mail.Send** through Exchange Online Application RBAC scoped to only that mailbox, with no overlapping tenant-wide Entra mail grant. Test denial on a different mailbox before enabling the route; don't send real reports to verify permissions. Configure only one approved internal test recipient. The service defaults to email sending off. The optional Outlook Drafts route instead requires delegated Mail.ReadWrite and saves into the authenticated user's mailbox. It is not required for the app-mailbox route.
- Before production, implement durable per-report identifiers/receipts and a no-replay state for ambiguous uploads or sends, trusted PDF generation/validation, auditable recipient selection, and sign-off checks. Run a named internal TEST-only job and verify access, receipt reconciliation, and duplicate handling. A Graph 202 means accepted, not delivered.

## Configuration
Non-secret: ENTRA_TENANT_ID, ENTRA_API_CLIENT_ID, ENTRA_MOBILE_CLIENT_ID, PILOT_USER_OBJECT_IDS (comma-separated), MONDAY_PILOT_BOARD_ID, MONDAY_PILOT_E2, MONDAY_E2_COLUMN_ID, MONDAY_FILES_COLUMN_ID, MONDAY_API_VERSION, PORT.
Optional app-mailbox pilot: ENABLE_INTERNAL_TEST_MAIL (off unless explicitly true), SERVICE_MAILBOX, MAIL_APP_CLIENT_ID, PILOT_MAIL_RECIPIENT.
Secret store only: MONDAY_API_TOKEN, optional ENTRA_API_CLIENT_SECRET for delegated drafts, optional MAIL_APP_CLIENT_SECRET for the separately scoped app mailbox.

Endpoints: POST /v1/job/lookup, /v1/report/test, /v1/mail/draft, /v1/mail/send-test; all require a verified approved-user bearer token. Internal test writes require an explicit confirmation and a stable UUID receipt. The IPA sends nothing to these endpoints until a reviewed runtime integration is added.
