# Carol Lake Inspects roadmap

The goal: a finished, easy app that keeps the full story of every cylinder, from teardown to reassembly, in one package that can be reviewed later. Shop employees should be able to use it without training.

The order below is a proposal. No dates are set.

## Done
- Disassembly inspection, linked assembly report and QC sign-off.
- Photos, notes, markup and short videos in every section.
- Damage markers on photos: numbered circles, notes, close-ups and a plain-English "Damage found" list in the report.
- One complete package per job, in the app's design.
- Email from the app: the disassembly report first, then the complete package.
- Separate colours for Hydraulics & Machining and Metal Works reports.

## Next
1. **Shop trial.** Run this build on a real cylinder with the people who will use it. Fix what slows them down.
2. **Measurement checks.** Flag readings that are out of tolerance or out of round, using limits the shop approves. Works offline.
3. **AI assistant.** See below.
4. **Cylinder history.** Past jobs, earlier readings and repeat failures for the same serial number.
5. **Monday.com.** Look up a job by E2 number and file the finished package to it.
6. **Metal Works.** Its own side of the app, with its own colours and forms.

Staff sign-in is needed before the assistant, Monday.com or anything else that uses a shared company server.

## AI assistant
A helper inside each inspection. In order of build:

1. **Write it up.** The technician types or dictates rough notes, and the assistant turns them into a clear finding.
2. **Check it over.** Before Submit, it points out missing readings, missing photos and answers that disagree with each other.
3. **Summarize the job.** It drafts the findings and the repair scope for the estimator.
4. **Ask about a job.** "When did we last see this cylinder?" Needs cylinder history first.
5. **Look at photos.** It circles suspected damage with a note for the technician to accept or remove. Damage markers already keep the original photo, the damage type and its position, which is what training needs. Still needed: a way to gather those photos from each iPad, and a few hundred examples of each type. Rod scoring first.

Rules it must follow:
- It only suggests. The technician accepts, edits or rejects every suggestion before it reaches a report.
- It never fills in a measurement, torque, pressure or QC result, and never signs or releases a job.
- The inspection always works without it, including with no connection.
- Its access key stays on a company server, never in the app.

What exists today: screens and server code for a small note and scope helper. It is switched off. It only arranges fixed phrases from a list of findings, so it is a starting point and not the assistant described here.

## Decisions needed
- What job information may be sent to an AI provider: findings only, or also notes, readings and photos? Customer names can be left out either way.
- Which AI provider, and a monthly spending limit.
- Who hosts the company server.
- Who approves the measurement limits.
- Who the demo is for, and when.
- Whether customers ever receive these reports.
- Whether Metal Works uses the same inspection or a different form.
