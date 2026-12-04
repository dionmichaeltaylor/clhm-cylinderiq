# Carol Lake Inspects: CLHM-first pilot

Carol Lake Inspects is the display name for the same iPhone/iPad project. Preserve the existing app bundle identifier and private repository. Carol Lake Hydraulics and Machining (CLHM) is the first available workspace. Carol Lake Metal Works (CLMW) stays branded but locked as Coming later in this release; there is no CLMW production data, sign-in grant, or routing enabled by this change.

## iPad acceptance

1. Cold-launch into the branded animation. Verify it is brief, responsive and respects Reduce Motion. Check portrait and landscape. Verify both company marks against the approved artwork.
2. In a preview with no server connected, use synthetic records only. Production access must be based on the signed-in employee's authorized division, not the selection stored on the device or the label on a button. Verify a CLMW-only employee cannot open CLHM; verify a CLHM employee cannot access another division through a crafted request or stale selection.
3. Start a new CLHM inspection on a sample job. Enter multiple required parts with quantities and an Other description; confirm missing information is flagged before submission. Save photos, quit, and reopen. Keep a previously saved report intact when editing a revision. Verify the disassembly PDF is readable, contains only selected parts, and has no assembly QC or prior-job notes.
4. Exit after submitting disassembly. Later, reopen the same job and select Start Assembly. Confirm the exact submitted disassembly revision is linked, without re-entering equipment details. Complete assembly and QC, then generate the two separate PDFs and combined job package. Verify the original disassembly stays unchanged if edited into a later revision.
5. After the approved deployment and permissions are in place, exercise read-only job lookup on test job 59024. Validate the exact item before testing a clearly marked sample upload or a staff-only email. Email first goes to Dion's work inbox, not customers.

## App branding sources

Logo image sets are raster exports of approved artwork from CLHM's SharePoint Company Branding library, not recreated artwork:
- Carol Lake Metal Works: `20260716-Logo-BlackandWhite-CLMW.pdf`, JAC Black & White.
- Carol Lake Hydraulics and Machining: `Hydraulics.pdf`, CLHM variant without the division tagline.

## Field use: offline delivery milestone

Once an employee's CLHM access has been verified, allow protected offline drafts and finalized reports for that same employee and division. Show distinct Local draft, Ready to submit, Pending connection, Sent, and Needs review states. Persist selected photos, reports and source revisions. After reconnect, require current authorization and positive Monday match before activating Submit pending. This is a deliberate submit, not silent background emailing. A report revision must keep a stable delivery ID and retries must never re-send successful Monday or mail legs. Keep the report and its prior job association if permissions changed or the job no longer matches. Allow synthetic-only preview when there has never been a verified sign-in. Test airplane mode, cold restart, failure and reconnect, permission revocation, separate assembly and package continuity, and duplicate/retry prevention before calling field delivery live. Test on approved sample job 59024 only; never send to customers.
