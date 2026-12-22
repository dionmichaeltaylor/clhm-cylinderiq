# Carol Lake Inspects admin site

A private site for deciding who can use the app. It holds names, roles, connected iPads, the email sender, report emails, shop limits and watch-for notes. It also holds the machine list and a short history of past jobs, and backup copies of shop jobs with their photos and videos, which only connected iPads and signed-in admins can reach. Practice jobs and finished PDFs are not kept here.

## Put it online (about 15 minutes, no commands)

1. Make a free account at cloudflare.com, in the shop owner's name. Turn on its two-step sign-in.
2. In the dashboard open **Workers & Pages**, choose **Create application**, and make the plain starter ("Hello World") Worker. Name it `carol-lake-admin`. **Do not import the repository on this screen:** it can publish the whole `main` branch, source files included.
3. Open the new project's **Settings**, then **Build**, connect GitHub, pick this repository and check every setting before saving:
   - Git branch: `claude/direct-report-email`
   - Root directory: `admin`
   - Build command: leave empty
   - Deploy command: `npm run release`
4. In that same Build section, under **Variables and secrets**, add a **Secret** named `SETUP_CODE` with at least 12 characters that only you know. Start a build. The release step passes the code to the site.
5. Open the site address it gives you **right away**, enter your name and the setup code, and confirm with your fingerprint, face or device PIN.
6. Print the recovery codes. Add a second owner.
7. Once you can sign in, the setup code does nothing. Delete it from the Build list.

Do not use anyone else's login, and never put the setup code in the repository or a chat.

## Who can open the app

Every build opens only for people who sign in. The app takes the site's address from the name of the GitHub account. If the site ever moves, open **Settings**, **Secrets and variables**, **Actions**, **Variables** in GitHub and add `CLHM_ADMIN_SITE` with the new address, such as `https://carol-lake-admin.example.workers.dev`. After a move, managers set up their sign-in again with a recovery code and everyone signs in to the app again.

1. On **People**, add the person with their work email, company, role and job.
2. The site shows a starter password once. Give it to them.
3. In the app they sign in with both, then choose their own password.

Someone who forgets their password gets a new starter password the same way. Only people a manager has added can sign in.

## Roles

| | Technician | Admin | Owner |
|---|---|---|---|
| The app: inspections, assembly, QC sign-off, reports | Yes | Yes | Yes |
| This site: technicians and shop settings | | Yes | Yes |
| This site: admins and owners | | | Yes |

## How it behaves

- A starter password works for 7 days and has to be replaced at the first sign-in. An admin sign-in link works once, for 24 hours.
- Passwords are kept only as a slow, salted scramble (`scramble` in `shop.mjs`). Nobody can read one, and this site never opens with one: managers use a passkey.
- Company decides which side of the app a person gets. Only CLHM has anything to open so far, so someone set to CLMW alone can't sign in yet.
- Resetting a password leaves signed-in devices alone. Lock a lost device, or turn the person off.
- Turning someone off locks their iPad at its next check: on opening the app, on returning to it, or within about 5 minutes. Offline, it locks after the number of days set on the site (7 to start). Jobs saved on it are kept.
- Five wrong codes or passwords in a row pause that sign-in for 15 minutes.
- The app's rules stop ordinary misuse. They are not protection against someone who takes an iPad apart.

## Email sender

An owner sets it under **Shop settings**. Use a mailbox kept only for the app, with an app password. It is stored in this site's private database, sent only to connected iPads that are turned on, and never shown on the site again. If an iPad is lost, turn it off, delete the app password at Google, and save a new one here.

## Monday

Each admin pastes their own Monday API token on the **Monday** page. It is tried first, stored in this site's private database, used only by the site, and never sent to an iPad or shown again. It can do whatever that person can do in Monday, but the site only reads jobs and adds files. Turning an admin off, or making them a technician, deletes their token here. If it may have leaked, make a new one in Monday: the old one stops working at once.

A board is used when it has an **E2 Order#** column (text or numbers) and a **Documents** files column. New ones join by themselves. People without their own connection use the admin they are set to, or the only one there is.

Technicians do not get quotes, purchase orders or invoices. A file counts as one when its name says so, or carries the number in the item's **E2 Quote#** or **Customer PO#** column.

## Who does what

On the People page, tick what each person does: coordinator, receiver, tech, machinist, QC, shop support (paint and shipping). That decides what reaches them in the app. Once anyone is ticked for QC checks, other people's disassembly reports wait for one. Work held by someone who is turned off goes back for anyone to pick up.

A job that is sent is a frozen copy, picked up by one person. Finished work is cleared after a week (`work.mjs`).

Give a person an email for alerts and they hear the moment work is waiting for them or an answer is back. Alerts go out from the sending email under Shop settings. If one cannot be sent, the work still arrives in the app.

## Work on it

`npm test` runs the rules. `npm run dev` starts a local copy; put `SETUP_CODE=...` in `.dev.vars`, which is never committed.
