# Emailing reports directly from the app

Works like a scan-to-email printer. The app signs in to one sender mailbox over TLS and sends the saved PDF itself. No server, Mail app or Gmail app is needed. Recipients can use any email provider.

## One-time setup on each device

1. Use a mailbox kept only for sending reports, not a person's own account.
2. For Gmail: turn on 2-Step Verification, then create an **app password** in the Google Account.
3. In the app: **Reports → a report → Email report → Set up sender**. Enter the address and app password, then tap **Save and send test email**.

4. Under **Email report → Default recipients**, add or remove the addresses every new report starts with. Editing the addresses on one report does not change this list.

The password is stored in that device's Keychain. Never put it in this repository, the build configuration or chat. If a device is lost, revoke the app password in the Google Account.

## Email on Submit

Once a sender is set up, each finished stage is emailed to the default recipients and the Files window is skipped. Submitting the disassembly emails the disassembly report. Submitting an assembly that meets its QC criteria emails the complete package: teardown, assembly, photos and video stills in one PDF. An assembly put on hold emails the assembly report, because no package exists yet. Videos are attached while the whole email stays under 18 MB; the email names any that were left out, and they stay with the report in the app. Practice reports are emailed too, marked TEST. Saving a copy, reopening the app or reopening a job never sends an email, and a revision that was already sent is not sent again automatically. With no connection the PDF is still saved, and the app says it was not sent. Reports shows Emailed, Not emailed or Email not confirmed for each PDF.

To turn this off on a device, remove its default recipients or its sender.

## Limits

- The server must accept a password sign-in on port 465 with TLS. Gmail and Yahoo do. Microsoft 365 and iCloud senders do not work this way; their users can still receive reports.
- An app password gives access to the whole sender mailbox, which is why it should be a dedicated one.
- Anyone using the device can email a report to any address. There is no recipient allowlist.
- "Sent" means the mail server accepted the message, not that it reached an inbox.
- An unconfirmed send is never repeated automatically.
