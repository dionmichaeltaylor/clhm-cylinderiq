# Carol Lake Inspects roadmap

The goal: a finished, easy app that keeps the full story of every cylinder, from teardown to reassembly, in one package that can be reviewed later. Shop employees should be able to use it without training.

The order below is a proposal. No dates are set.

## Done
- Disassembly inspection, linked assembly report and QC sign-off.
- Photos, notes, markup and short videos in every section.
- Shop assistant: checks readings, limits, clearances, torque, test pressure and parts against the notes. Works on every iPad, offline.
- Writing help on newer iPads: tidies notes and drafts findings with Apple's on-device model. No cost, and nothing leaves the iPad.
- Linked damage reminders: damaged chrome or a bent rod (0.015 in runout or more) prompts a gland bushing check, and similar pairs for the bore, piston and teardown debris.
- Readings, notes, photos and parts that do not agree are flagged to the technician before submitting, and never shown in a report. What the old seals looked like is an optional tap list in Disassembly; the likely cause is a reminder for the technician only. General repair guidance (finish readings, bulged or scored tubes, stuck glands, dirty oil, drift, cracks) works the same way. Shop limits come first. Answers are single taps where possible, sizes can be marked not measured, the unit is asked once, and ordinary measuring differences get a gentle message or none.
- NDT results and photos sit with the rod or tube they belong to.
- Jobs saved by earlier builds are tested to open, edit and resubmit in every new build.
- Watch for: shop notes and past issues for the cylinder being inspected.
- Damage markers on photos: numbered circles, notes, close-ups and a plain-English "Damage found" list in the report.
- One complete package per job, in the app's design.
- Email from the app: the disassembly report first, then the complete package.
- Separate colours for Hydraulics & Machining and Metal Works reports.

## Next
1. **Shop trial.** Run this build on a real cylinder with the people who will use it. Fix what slows them down.
2. **Import old GoCanvas reports.** Bring past jobs in from a GoCanvas CSV export, so "Watch for" starts with real history. Needs one sample export to match the columns.
3. **Share history between iPads.** History, shop notes and limits are saved on each device today.
4. **Photo learning.** See below.
5. **Monday.com.** Look up a job by E2 number and file the finished package to it.
6. **Metal Works.** Its own side of the app, with its own colours and forms.

Staff sign-in is needed before Monday.com or anything else that uses a shared company server.

## Shop assistant
Built from two free parts: the shop's own rules, and the model Apple includes on newer iPads (M-series or A17 Pro, iPadOS 26 or later, Apple Intelligence on). There is no AI account, key or server.

Still to come:
- **Name the damage.** After a technician circles a spot, suggest the type. Damage markers already keep the original photo, the type and the position, which is what training needs. It also needs a way to gather photos from each iPad, and about 100 examples of one type for a first trial. Rod scoring first.
- **Find the damage.** Circle suspected damage on a new photo, for the technician to accept or remove. Needs several hundred examples of each type.

Rules it must follow:
- It only suggests. The technician accepts, edits or rejects every suggestion before it reaches a report.
- It never fills in a measurement, torque, pressure or QC result, and never signs or releases a job.
- The inspection always works without it, including with no connection.
- A draft that changes a reading, a part or a damage word is thrown out.

## Decisions needed
- Where shared history is kept, and who hosts it.
- Who approves the measurement limits.
- Who the demo is for, and when.
- Whether customers ever receive these reports.
- Whether Metal Works uses the same inspection or a different form.

## Admin site and staff access

Online: `admin/` is a private site for people, roles, iPads and shop settings, with its own sign-in. The app connects by QR code. See `admin/README.md`. It replaces the unused Microsoft sign-in plan in `backend/staff-access.mjs` unless the company asks for that later.

## Next: machine list and autofill by unit number

Waiting on the spreadsheet column headings. The admin site gets a Machines tab: upload the sheets, see new, changed, duplicate and missing-serial rows, then save. In the app, a unit number brings up matching machines; one tap fills in customer, serial and brand/model, all still editable. If two customers share a unit number, both are shown and the tech chooses. Connected iPads keep a copy for offline use. If the sheets list cylinders per machine, part numbers, seal kits and original sizes can follow.

## Built: one email sender for every iPad

An owner sets the sender on the admin site under Shop settings. It is saved after a test email works, and every connected iPad picks it up. A report submitted without a connection sends itself once the app is open and online.

## Built: smart parts list

Notes and photo marks fill in the parts list, with the reason beside each part. Damage that needs a decision is only suggested. Parts removed by hand stay removed. The disassembly report shows the parts on page 1 and the full list again just before the sign-off.

## Built: watch-for notes from past jobs

Twelve notes by cylinder type and model, counted from the shop's 2024 to 2026 inspection reports. They show at the step where they help, stay in the app and never print on a report. The raw reports are not kept in this repository.
