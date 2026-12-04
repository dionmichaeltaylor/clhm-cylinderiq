# CLHM standalone shop test

Open **CLHM Shop Test** on iPhone or iPad. This is a local, fictional workbench:
it requires no login, Microsoft 365, Monday token, or internet connection. It
never sends, syncs, authorizes release, or loads a real job. Keep company and
customer records out of this test space. Shop test storage and PDF archives are
separate from both the tutorial and any authorized work account.

- **TEST 91001-01:** Three missing entries are deliberate. On Review, jump to
  each missing reading, photo and quantity (use training evidence only).
- **TEST 91002-01:** Starts from intake with no inspection findings filled in.
- **New local intake:** Add a fictional unit and serial. Park a draft to switch
  jobs; reopen it from the queue. If a save fails, the open draft remains.
- **Parts hold:** After saving the disassembly PDF, mark the job Waiting on Parts;
  clear that local hold to start the linked assembly. The hold is not released by
  a PDF save, refresh or reopen.
- **Assembly:** Counter-verify the parts and fill the required documented
  evidence. No test readings are authoritative OEM settings. Pause drafts or
  record a QC hold. Save the separate PDF and, when eligible, the complete
  package. All exported test PDFs are marked as non-production.
- **Local report queue:** Submission is kept before the PDFs are generated.
  The separate assembly PDF must finish saving before the combined package.
  A local save can show **Saving**, **Waiting to save**, **Needs retry**, or
  **Saved on device**. Tap **Retry report saving** if needed. Closing and
  reopening Shop Test automatically resumes missing local saves without opening
  Files again. It never uploads these reports.
- **Reports:** Tap the folder to view the retained PDFs and export exact
  revisions to Files. For offline testing, choose On My iPad or On My iPhone.
  Test files are not queued for future upload.

Hardware smoke test: in airplane mode start 91001-01, park and reopen a second
draft, close/relaunch, finish disassembly, try a parts hold, then complete
assembly. Return immediately after the first Save to Files sheet and check
that the combined package is saved before the job shows Complete. Try reopening
a job that had a paused assembly and verify it opens the submitted report, not
the old draft. Open both PDFs from Reports.
