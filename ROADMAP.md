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
1. **Shop trial.** Run a real job in this build on a real cylinder with the people who will use it. Fix what slows them down.
2. **Import old GoCanvas reports.** Bring past jobs in from a GoCanvas CSV export, so "Watch for" starts with real history. Needs one sample export to match the columns.
3. **Share history between iPads.** History, shop notes and limits are saved on each device today.
4. **Photo learning.** See below.
5. **Monday.com.** Built and filing on the real board (see below).
6. **Metal Works.** Its own side of the app, with its own colours and forms.

## The whole job, passed from person to person

Asked for by the shop on 2026-12-22. Every step must be short and quick. The admin says who does what, on the People page.

Built:

1. **Receiving** (coordinator): opens the job, takes photos and notes what they see, and sends it to the technicians.
2. **Disassembly** (technician): as before. Ticking a bore sends it to the machinists at once, and the technician finishes everything else meanwhile. The app suggests the tick from the notes, photo marks and readings.
3. **Bore inspection** (machinist, only when ticked): the readings, notes and photos fill in the disassembly report, which always carries the machinist's own results at the end of the rod or tube section. The machinist answers whether each bore needs line boring. A yes joins the parts list by itself, can't be unticked, and is checked off again at assembly.
4. **Disassembly QC check**: the report cannot be submitted until every part is in and this is done.
5. **Assembly** (technician): as before.

People are alerted when something reaches them: by email from the admin site straight away, and by a notification on the device. While the app is closed, iOS decides when the device may look. An instant push needs an Apple developer account and a certificate that allows it.

6. **Paint QC** (labourer): starts on its own when the assembly passes QC. Shows the colour to use: Gloss black for a black cylinder, otherwise the colour in the report, otherwise the brand's colour from Shop settings.
7. **Shipping check**: starts on its own after paint. Blue wrapped (and why not), a sticker with the job #, PO # and customer #, strapped to a pallet in good shape, and a last look. The complete package then goes out again with both checks in it.

Practice job 91396-01 runs all of this on one device, already filled in.

Receiving is the first page and starts every job. Roles on the People page: Coordinator (opens jobs, which go to the receiver by themselves), Receiver, Tech, Machinist, QC and Shop support (paint and shipping). One person can have any number of them. **Handoff testing** on the People page lets admins and owners do their own QC check; turn it off before the shop starts.

Receiving asks only for photos, whether the ports came in plugged, what we plugged them with, the cylinder's colour and any observations. The plugs go on the parts list for the quote.

Next: real push notifications once there is an Apple developer account.

Later: shipping and receiving staff, sandblasting, and Metal Works (large buckets, blades). The list of steps should belong to the type of job, so a bucket can have different steps from a cylinder without a second app. Jobs made before this keep opening, editing and resubmitting as they do now.

Monday stays the shop's job board. The app does not need its own.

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

Online: `admin/` is a private site for people, roles, iPads and shop settings, with its own sign-in. People sign in to the app with their work email and a password, and managers set each person's company, role and job there. See `admin/README.md`. It replaces the unused Microsoft sign-in plan in `backend/staff-access.mjs` unless the company asks for that later.

## Machine list and autofill by unit number

The admin site's Machines tab holds every customer machine. Admins and owners search, add, edit, remove, import an Excel or CSV file and download the list. An import shows new and changed rows first, never removes anything and ignores blank cells. Connected iPads keep a copy for offline use and ask for a new one only after a change. In the app, a tech types a unit number and taps the machine; nothing fills in on its own. Real customer lists stay out of this repository.

## Built: one email sender for every iPad

An owner sets the sender on the admin site under Shop settings. It is saved after a test email works, and every connected iPad picks it up. A report submitted without a connection sends itself once the app is open and online.

## Built: smart parts list

Notes and photo marks fill in the parts list, with the reason beside each part. Damage that needs a decision is only suggested. Parts removed by hand stay removed. The disassembly report shows the parts on page 1 and the full list again just before the sign-off.

## Built: watch-for notes from past jobs

Twelve notes by cylinder type and model, counted from the shop's 2024 to 2026 inspection reports. They show at the step where they help, stay in the app and never print on a report. The raw reports are not kept in this repository.

## Built: real job numbers and job backup

The shop overview has two sides, Shop jobs and Practice. A shop job starts from its 5-digit E2 number (a second cylinder is -02) and needs a connected iPad. Numbers starting with 91 stay practice jobs. A mistyped number can be fixed until the inspection is submitted.

Each shop job, with its photos and videos, is copied to the admin site while the iPad is online. A photo is stored once. Every iPad keeps its own copy of a job, so one never overwrites another. Get a job from backup brings a job onto any connected iPad, which redraws the reports without emailing them again. PDFs of older revisions are not redrawn. Practice jobs are not backed up. The free hosting plan holds 5 GB; the site's Job backups page shows the space used and removes old jobs.

## Built: cylinder history

Every submitted shop job adds a short row to a shared history on the admin site: what was found and what it needed, with no photos and no names. Old GoCanvas exports are imported on the site's History page; importing a file again changes nothing. Connected iPads keep a copy for offline use. The first page of a job shows past jobs for that machine (same serial, or same unit and customer), what keeps coming back and how long since the last one. Cylinder history on the shop overview finds any machine or job. A row stays when its backup is removed. Seal kits are never counted as recurring, and none of this goes on a report.

## Built: Monday.com

Each admin connects their own Monday on the admin site with an API token; an owner can also do it for another admin. Everyone else is set to one admin and files through that connection, so Metal Works can have its own later. A submitted report goes in the Documents column of the item whose E2 Order# matches, as well as by email. Waiting reports are tried again by themselves. One match files on its own, more than one asks which, none waits. Files are only added: nothing on a board is changed or removed. A practice job (91xxx) is filed only if someone made an item with its number. The 00000 demo never is.

A new job fills its blanks from the Monday item, and a past job in Cylinder history can open the files on its item, which is where the old GoCanvas reports are. Cylinder history can also search item names for a unit number, which finds jobs that were never in the GoCanvas files and counts how often each cylinder has been in. Technicians never get quotes, purchase orders or invoices: the site leaves out files named as one or carrying the item's quote or PO number. Archived items are not found. Filing a report has worked on the real board.
