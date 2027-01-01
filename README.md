# Site Pulse by Clarity E&C

Attendance for construction crews. Workers clock in and out on a phone with a preset ID, a face scan and GPS. Admins see headcount, exceptions and payroll-ready records.

Next.js 16 (App Router), TypeScript, Tailwind CSS, shadcn/ui, Recharts, Supabase and face-api.js.

## Set up

You need Node.js 20.9 or later and a Supabase project.

### 1. Install

```powershell
npm install
```

The face models are already in `public/models`. To download them again:

```powershell
npm run models:download
```

### 2. Add your keys

```powershell
Copy-Item .env.local.example .env.local
```

Fill in `.env.local` from Supabase, **Project Settings > API**. The service role key must stay on the server.

### 3. Create the database

**With the Supabase CLI:**

```powershell
npx supabase login
```

```powershell
npx supabase init
```

```powershell
npx supabase link --project-ref your-project-ref
```

```powershell
npx supabase db push --include-seed
```

Leave out `--include-seed` for production: the sample workers have public PINs.

**Or in the browser:** open the Supabase SQL Editor and run each file in `supabase/migrations` in number order, then `supabase/seed.sql`.

Both ways also create the private storage buckets for photos.

### 4. Create your admin account

```powershell
npm run create-admin -- you@company.com "Your Name"
```

It asks for a password. Only accounts created this way can open `/admin`, even if sign-ups are open on your Supabase project. The first account becomes a **Super Admin** when the migrations run after it was made. On a new project, add `super_admin` at the end of the command. After that, add other admins in the app under **Admins**.

### 5. Run

```powershell
npm run dev
```

- Worker portal: http://localhost:3000/worker (sample login `W001` / `1234`)
- Admin dashboard: http://localhost:3000/admin

Browsers allow the camera and GPS only on `localhost` or HTTPS. To try it on a phone on the same Wi-Fi, run `npm run dev:https` and open `https://<your-computer-ip>:3000`. The phone will warn about the certificate.

Before going live, set each package's real location in **Packages**. The sample coordinates are examples.

## Deploy to Vercel

`vercel.json` runs the app in Dublin (`dub1`), beside the Supabase project in Ireland (`eu-west-1`), because one page asks the database several questions. If the database moves, change the region with it, for example `sin1` for Singapore.

1. In the Vercel project, open **Settings > Environment Variables** and add `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` for **Production**, with the values from **Supabase > Project Settings > API**.
2. Run every migration on that Supabase project before the code that needs it goes live, and create an admin account (steps 3 and 4 above).
3. Open **Deployments** and choose **Redeploy**. The two `NEXT_PUBLIC_` values are read when the app is built, so changing them does nothing until then.

If a setting is missing, the worker and admin pages name it.

## Turn on reminders

Once the app is live, open `supabase/schedule-reminders.sql`, put your app's address in place of `YOUR-APP`, and run it once in the Supabase SQL Editor. Every 10 minutes the database then asks the app to send the clock-out reminders that are due and to delete old leave photos. There are no keys to copy: the app makes its own and keeps them in a table that only the server can read. If the job has not finished properly for an hour, **Overview** says so.

Workers turn reminders on for their own phone, under **Clock** or **My details**. On an iPhone, iOS 16.4 or later is needed, and the app must first be added to the home screen and opened from there.

## Close the app for a short time

Set `BACK_SOON` in Vercel and redeploy. Every page then says "We will be back soon" in all languages, nothing can be saved, and no reminders go out. With a word of 8 letters or more as the value, opening `/admin?open=THE-WORD` or `/worker?open=THE-WORD` lets that one browser in, for testing. Remove the setting and redeploy to open the app again.

## Move to another Supabase project

Supabase cannot change the region of a project. `npm run move -- copy` fills a new project with everything from the old one: data, admin accounts with their passwords, and files. `npm run move -- check` compares the two. The old project is only read.

1. Create the new project with the same **Data access** boxes as the old one.
2. Copy `scripts/move/settings.example` to `move/settings.env` and fill it in. Put the database certificate from **Database > Settings > SSL Configuration** in the same folder. Git ignores that folder.
3. Run `npm run move -- build`, which runs every migration on the new project, then the copy. The copy asks before it empties the new project, and refuses if that one already has its own clock-ins.
4. On the day itself, set `BACK_SOON`, run `supabase/move/close-old.sql` in the old project, and copy again. `reopen-old.sql` undoes it.

## Commands

| Command | What it does |
|---|---|
| `npm run build` | Production build |
| `npm run typecheck` | TypeScript check |
| `npm run lint` | ESLint |
| `npm test` | Clock-in rules, reports, key screens, and the migrations and access rules on an in-process Postgres |

## How it works

**Sign-in.** PINs are 4 to 8 digits and stored as bcrypt hashes, so nobody can read them back. Five wrong PINs lock a worker for 15 minutes. **Reset PIN** on the Workers page sets a new one without the rest of the worker form, unlocks them, and shows whether wrong PINs were typed. If none were counted, the worker is probably typing another Worker ID. Digits typed with a Bengali, Tamil or other keyboard count as normal digits. A PIN set by an admin lasts until the next sign-in, when the worker must choose their own; simple ones such as 1234 are refused. Workers from before this was added are invited to change theirs, but not forced.

**Face match.** The browser reads a 128-number descriptor from the photo. The server compares it with the enrolled one, so the enrolled face is never sent to a phone and the score cannot simply be typed in. A distance below 0.55 is a match (`src/lib/face-match.ts`).

**Trade / designation.** One field, chosen from a list. Admins keep the list on the **Trades** page, or add one from the dropdown while adding a worker. The page shows how many workers, people clocked in, certificates due and attendance records each trade has. Open a trade to see its workers and move some to another trade. **Merge** joins two names for the same trade: workers and attendance records get the name that stays, the other is deleted, and it cannot be undone. A trade in use cannot be deleted, only switched off or merged. Each attendance record keeps the trade the worker had at clock-in, so changing a worker's trade does not alter past records. Renaming or merging a trade does, but approved timecards keep the name they were approved with.

**Site > Package > Sub-package.** Each package belongs to one site. Packages from before this was added sit under **No site yet** until an admin chooses one, and keep working. Workers are assigned to packages and, if you like, sub-packages; their site follows from the package. The Workers page groups people this way, and someone with two packages is listed under both. When clocking in, workers see their own packages first. They can choose another one, and the record then says that it is not one of theirs.

**Geofence map.** Each package has its own circle, set on a map under **Packages**: tap to place it, drag the pin to move it, drag the white dot or type metres to change the distance. The map is [Leaflet](https://leafletjs.com) with OneMap tiles from the Singapore Land Authority, whose credit line must stay visible. Clicking a distance on an alert or record shows that clocking beside the circle as it is set today.

**Worker details.** Each worker has a FIN, a Work Permit company, a payout company, a WP number, nationality, date of birth, passport number, and any number of certificates and packages. Certificate names and sites come from **Workers > Lists**. Only admins can read all of these. Under **My details**, workers see their own name, trade, certificates, face, site, packages and work permit, with most of the work permit number hidden. **Something is wrong** sends a note to **Overview**, where an admin corrects the worker, closes the report and can answer. A worker can have one open report at a time.

**Companies.** A Super Admin keeps the list under **Companies**, each with a logo. Every worker can have a Work Permit company and a payout company, which starts the same. The payout company is the one on the timecard. Employers typed before this was added became the first companies. A new name shows on every worker who has that company. A company that a worker has cannot be deleted, only switched off. In CSV files the headings are **WP Company** and **Payout Company**; the older **Named Employer** still works. Logos are kept in the private `company-logos` bucket.

**Admins and Super Admins.** An admin does everything about attendance, workers and scope. A Super Admin can also manage companies and other admins under **Admins**: add one with a first password, change a role, set a new password, or remove an account. The app sends no emails, so pass the password on yourself. It opens nothing except the page for choosing their own. Nobody can change or remove their own account there, and there is always at least one Super Admin. The older role `site_admin` means the same as `admin`.

**Company admins.** Under **Admins**, a Super Admin chooses the companies of each admin, or **All companies**. An admin with chosen companies sees only workers whose Work Permit company or payout company is one of them, on every page, photo and export. When a worker has one of each, both admins can do everything for that worker, and the first approval of a month locks it for both. The worker's companies as they are now decide this, also for older records. Company admins cannot move a worker away from their companies or replace a company of another admin, and can only read the shared lists: sites, packages and their hours, trades, certificate types, PPE types, public holidays and the meal break. Their notices reach only workers of their companies. Admins from before this was added keep all companies. The rules are in the database, in `023_company_admins.sql`: a new table about workers needs the "own companies only" policy, and a trigger too if a `security definer` function writes to it.

**Logs.** Super Admins see under **Logs** what every admin did and when: each change with the values before and after and the reason that was given, sign-ins, failed sign-ins, and files that were exported. What the app did by itself, such as marking a missed clock-out, is listed as done by Site Pulse and can be hidden. FIN, passport and work permit numbers, dates of birth, PINs and passwords only show that they changed. A button for many workers, or an imported file, is one entry. The database writes these entries itself in the same step as the change, except for sign-ins, exports and admin accounts, which the server writes. Nobody can change or delete an entry in the app. Entries go after 24 months. Changes made directly in Supabase, for example in its SQL Editor, are not listed. A new table that admins change needs its own triggers and words: see `021_admin_logs.sql` and `src/lib/admin-logs.ts`.

**E-signs.** Workers draw theirs once under **My details**, and admins under **My account**. Drawing a new one replaces it; days that were already signed keep the old one. Drawings are kept in the private `signatures` bucket, which even an admin account cannot read directly. Admins can see whether a worker has one, but not the drawing.

**Timecards.** They start in December 2026. The hours of a day are worked out in the database, from the attendance records and the start and end times of the package (**Packages > Edit**), or of the sub-package when it has its own:

- Coming early adds nothing, and staying late counts up to the real clock-out.
- A late clock-in, even by a minute, counts from the real time and is listed on **Overview**. An admin can accept it with a reason, and then it counts from the start time.
- A shift starts when its first place of work does, so moving to a sub-package that starts later takes nothing off.
- The meal break comes off once a day (1 hour when the day is over 6 hours).
- Clocking out a few minutes early can still count as the full time. Under **Rules**, set how many minutes before a full or half hour are allowed: for everyone, or for the workers you tick. With 10, 21:50 counts as 22:00 and 21:20 as 21:30, while 21:49 stays 21:49. It starts at 0, which changes nothing. The attendance record keeps the real time, and the timecard says what it counts as. When someone changes package during a shift, only the last clock-out counts this way.
- The rest is rounded down to the half hour. The first 8 hours are NT, the next 2 are OT, and what is left is Bonus.
- **Other** holds hours that an admin adds or takes off, with a reason that the worker sees.

A sub-package follows the hours of its package until you turn off **Same as the package** when editing it. New times and a new meal break count from a date you choose. **Rules** also has the meal break and the public holidays, which only colour the day. Add each new year's holidays there once the Ministry of Manpower has published them.

Under **My days > My timecard**, workers sign each finished day, or all at once, and then the month after it ends. When the hours of a signed day change, its signature goes and the worker is asked again. After a warning, an admin can sign a day for a worker: the sheet then shows the admin's own e-sign, marked "on behalf". A day without a clock-out cannot be signed until its times are corrected.

**Reviewing days.** Admins need not wait for the month to end to check hours. **Mark reviewed** works on one day or all finished days of a worker's timecard, on the ticked workers under **Timecards**, and on everyone for one day under **Timecards > By day**. It can come before or after the worker signs, and it locks nothing: when the hours change, the day comes back to review. A day without a clock-out cannot be reviewed yet. Workers see that a day was checked, but not by whom, and nothing is added to the Excel or PDF. A month can be approved with days that were not reviewed, after a warning.

Under **Timecards**, admins approve one or many workers after the month ends. That stores a copy and locks the month, until a Super Admin opens it again. The list warns when hours beyond 8 a day come near or pass 72 in the month, the usual limit for overtime. **Closing a month early.** For someone who goes on leave or resigns, tick them under **Timecards** and press **Close early**, or use their own timecard. Give the last working day and why. After that day, or on it once they have clocked out, they can sign the month and an admin can approve it without waiting for the month to end. **Overview** lists these until they are approved. Workers see the last day, but not the reason. Nobody is stopped from clocking in: work after the last day ends the early closing, and an approved month opens again by itself. Signed days stay signed, the approved copy stays in the history, and the whole month is approved again when it ends.

The Excel file has one sheet for each worker, and the PDF one page, both in the company's own layout.

**Expiry dates.** Each certificate, and the work permit, can have a last valid day, entered on the certificate, on the worker or by CSV. A certificate can also have "No expiry". From 60 days before, workers see a warning on **Clock** and admins see a list on **Overview**. It turns red for admins 30 days before. In the last 7 days, and once expired, it turns red for the worker too and moves above **Clock In**. Nobody is blocked from clocking in. A date that is not filled in shows "Not recorded" to admins and gives no warning. **Workers > Show > Expiry not recorded** lists who still needs one.

**Notices.** Under **Notices**, admins post a message to everyone, one site or one package, with a last day if you like. Workers see it above **Clock In** until they press **I have read this**. It never stops them from clocking in. Someone clocked in on a package that is not theirs also sees its notices. **Read by** lists who has read it and who has not. A notice can have up to 5 photos. Admins can edit, take down, post again or delete one. If its words or photos change, it says so and everyone is asked to read it again. Workers find current and old notices under **Notices**. The app does not translate notices: admins can add their own Bengali, Tamil or Chinese words, and otherwise the English is shown.

**Certificates.** The **Certificates** page lists every certificate, with filters for the kind, expiry, missing files and what waits for a check. Each can have up to 6 photos or PDFs of up to 5 MB, which go straight from the browser to the private `certificates` bucket. **Renew** keeps the older copy as history. Workers can send their own under **My details**. Those show under **Overview** and count once an admin accepts them, after checking the date. The worker sees the reason if one is rejected. Where a worker's certificates are changed in the worker form or by CSV, the database keeps both in step.

**Changing a face.** Under **My details** a worker can send a new photo of their face. The old one works until an admin compares both photos on **Overview** and accepts it.

**Certificate files.** **Certificates > Download files** saves a ZIP of the certificates shown, or of the ticked workers only. It has one folder for each worker, named by Worker ID and name, such as `W001_Tan Wei Ming`, with files such as `Work at Height_exp 2027-06-30.pdf`, or `EXPIRED` in place of `exp`. An Excel list inside has every certificate and marks the ones without a file. Older copies and certificates that wait for a check are left out. The browser makes the ZIP, and starts another after about 200 MB. Each download is written in **Logs** first. A worker's own panel has the same button for that worker.

**Correcting and deleting workers.** An admin can correct a Worker ID under **Edit**; the worker signs in with the new one from then on. While the Worker ID and FIN are the same, changing the FIN changes both. The form warns when the last letter of a FIN does not fit its numbers, and **Show > FIN may be mistyped** lists those workers. **Delete** removes a worker for good, with their attendance, timecards, leave, certificates, PPE, e-sign, photos and files, after the admin types the Worker ID. It is refused while a timecard of theirs is approved. The logs keep who deleted whom. For someone who left, switch them off instead, which keeps the records.

**Import and export.** **Workers > Import CSV** has a template with one column for each current certificate, package and PPE type. In a certificate column, write its expiry date, such as 31/12/2027, or No expiry, which also gives the worker that certificate. Files saved with the older "Permit" headers still work. In a package column, write its sub-packages separated by `;`, or Yes for the whole package. A new Worker ID adds a worker. An existing one changes only the filled cells, and PPE is added but never removed. **Export** saves the workers shown as Excel or CSV with the same columns, so the CSV can be edited and imported again. PINs are never exported.

**PPE.** Admins set up PPE types and their sub-categories under **PPE > PPE types**, then issue items to a worker with a date and up to 6 proof photos of 5 MB each. Workers see their own items under **My PPE**. With **Add my PPE** they can register what they already have, choosing only from the active PPE types and sub-categories and sending at least one photo. Admins see these marked **Added by worker**. Workers can also send proof photos for an item that has none, and report damage with optional photos. They can add, change and remove photos until they send them; after that only an admin can. Photos are made smaller in the browser before they are uploaded. Reports show on the overview until an admin replaces the item, marks it returned, or marks it still usable. Photos are kept in the private `ppe-photos` bucket.

**Outside the site.** A worker outside the geofence can still clock in and out. The record is saved as `Flagged` with the position and distance, and the worker is told at once and sees it under **Clock** for 30 days. Admins get a count on **Overview** and a list there until they mark each alert seen. The attendance record keeps the location for good. Alerts show only inside the app, which checks for new ones every minute while **Overview** is open.

**Uncertain location.** The phone gets up to 15 seconds to improve its GPS. If the reading is still too vague to tell inside from outside, the record is `Flagged` as "Location Uncertain" and is not counted as outside.

**Phones.** Each sign-in, clock-in and clock-out saves the phone type, browser, screen size, IP address and a hidden ID that stays in the browser after signing out. Admins get an alert when a worker uses a phone that is new for them, and a stronger one when two workers used the same phone within 30 days. Nobody is blocked. A worker's first phone raises no alert. Clearing the browser, a private window, another browser, or opening the app from an iPhone's home screen for the first time all count as a new phone. These details are deleted after 12 months; the attendance record stays.

**Overview.** Every figure, bar, slice and day opens the records that it counts. What waits for an admin (late clock-ins, new faces, phones to check and so on) stands above them in one card, a line each with its count. The lists start closed, and a click opens one. A list with nothing in it is not shown; a red count is the more urgent kind.

**Headcount map.** Under the figures on **Overview**, a map shows where workers clocked in on the chosen day, as bubbles with a headcount. Bubbles join when zoomed out and split when zoomed in. A mouse over one (or a tap on a phone) shows its packages and shifts, and a click zooms in until it cannot be split, then lists the workers. Tick boxes beside the map choose packages, and **Still clocked in** hides those who clocked out; both change only the map. A red ring means that someone inside clocked in outside the site, and the dashed green circles are the packages' geofences. **Enlarge** opens it nearly full screen. In the page, click the map before scrolling to zoom, and on a phone use two fingers. It shows the place of the clock-in, not where people are now, and says how many workers have no position, such as on a day added by a correction.

**Not clocked in.** On the Attendance page, **Not clocked in** lists the active workers without a record on a day, today to begin with. It refreshes every minute. Boxes split them into those who worked Day or Night last time (someone on nights is not late in the morning), those not seen for 7 days, and those on approved leave, who are counted apart. Buttons show how many are missing in each package. The filters go by the packages a worker is assigned to, and any record that day counts as clocked in. **Overview** has the same number, and opens this list.

**Attendance dashboard.** On the Attendance page, **Dashboard view** shows a whole month: every worker's first in and last out for each day, missed clock-outs in red, and the daily headcount. Switch each day between times, claim times and hours. Claim times (HHMM) round the start up to the next hour and the finish to the nearest hour, so 07:04 to 19:30 becomes 0800 to 2000. **Copy claim HHMM** and **Export** give one row for each worker shown. Click a name or a day for its records and photos. It refreshes every 5 minutes; the normal view refreshes every minute.

**My attendance.** Under **My days**, workers see a calendar of their own records, month by month: days, hours, and anything to check. Tapping a day shows its times, package and area. Hours are from clock in to clock out, not paid hours. Workers can only see their own records.

**Corrections.** Under **My days**, a worker can ask to change the times of a record from the last 14 days, or to add a day that has no record, with a reason. Admins decide under **Overview > Corrections to decide**: they can approve other times than those asked for, and must say why when they reject. Nothing changes until then. An approved record is marked **Corrected** in the table, the dashboard and the exports, and keeps the times it had, the reason and who approved it. A day added this way has no photo or GPS.

**Leave and MC.** Under **My days > Leave and MC**, a worker sends dates, a type (Annual leave, Urgent leave, MC or Other), an optional note and one optional photo. The first day can be up to 30 days ago and the last day up to a year ahead, and requests cannot overlap. Admins decide on **Overview** or **Leave**, and must say why when they reject. A worker can cancel a request until it is decided; after approval only an admin can. Approved leave shows on the worker's calendar and on the attendance dashboard, and its exports have a **Leave Days** column. Every calendar day in the range counts, Sundays too. The app keeps no leave balances, and nobody on leave is blocked from clocking in.

**Leave calendar.** **Leave > Calendar** shows a month with everyone who is away or has asked to be, and can be limited to some packages. A day is marked when two or more workers assigned to the same package are away together, whatever the type. Click a day for the names and to decide requests.

**Leave photos.** These can be medical certificates, so they are kept apart in the private `leave-photos` bucket, which even an admin account cannot read directly. Only admins and the worker who sent a photo can open it, and each opening is saved with a name and time, which admins can see on the request. Photos are deleted 12 months after the last day of the leave. The dates, type, note and answer stay.

**Clock-out reminders.** A worker who turned them on gets a message 12 and 14 hours after clocking in, if they are still clocked in. It arrives up to 10 minutes late, and only if the phone is on and has signal. On a shared phone, reminders go to whoever turned them on last. **Overview** lists everyone clocked in for over 12 hours and says when each was reminded.

**Languages.** Workers choose English, Bengali, Tamil or Chinese under every page or in **My details**. The choice stays on that phone. The last three are marked **Trial** until someone who speaks the language has checked every phrase in `src/lib/i18n/phrases.ts`; then take it out of `ON_TRIAL` in `src/lib/i18n/translator.ts`. The admin pages are in English.

**Side bar.** On wide screens the admin menu is at the left and can be collapsed to icons; each computer remembers this. On phones and small tablets it opens with **Menu**. **Expand all** and **Collapse all** work on the groups in **Workers** and on **Packages**.

**Speed.** Phones keep the face-check files after the first visit, and start fetching them on the sign-in page. Photos keep the same link for up to 45 minutes, so browsers do not download them again at each refresh. A page opened in the last 30 seconds shows at once when you return to it. Packages, sites, trades, certificate names and PPE types are kept on the server until an admin changes one, or for 5 minutes if they are changed directly in Supabase. Attendance is always read live. Workers can add the app to their home screen.

**Face mismatch.** Nothing is saved at first. The worker can scan again or send the record as `Flagged`. A record with no GPS position cannot be sent.

**Dates.** All dates are Singapore time. A night shift clocked in before 06:00 counts for the previous day.

**Missed clock-out.** A record left open for 16 hours is marked `Flagged` with no hours the next time an admin opens or exports attendance, or when that worker clocks in again. Check these before payroll.

**Photos.** Stored privately as `{worker_id}/{date}_{in|out}_{time}.jpg`, with the enrolled face as `reference_{id}.jpg`. Every clock-in and clock-out also keeps the enrolled face it was compared with. **Reset face** and an accepted new face delete that photo only if no record uses it, so past evidence does not change. Admins see them through links that expire after an hour.

The look follows `DESIGN.md`, the words used in the code are defined in `GLOSSARY.md`, the reasons behind two key choices are in `docs/adr`, and the original brief is `docs/spec.md`.

## Limits to know about

- **Not proof against deliberate fraud.** There is no liveness check, so a printed photo may pass, and GPS can be faked on a modified phone. Admins should review the photos.
- **Shared phones raise alerts.** There is no kiosk mode yet for one phone that a whole crew uses.
- **Phone checks can be avoided.** Someone can clear the browser, which shows as a new phone, or hand over their own phone. Compare the photos.
- **Personal data.** FINs, passport and work permit numbers, dates of birth, IP addresses, face data and photos are personal data under Singapore's PDPA. Get consent and decide how long to keep them. The app deletes leave photos after 12 months, but no other photos.
- **No silent editing of attendance.** Admins change a record by approving a worker's correction, or on the worker's timecard with a reason. The old times are kept.
- **Timecards show hours, not pay.** Sundays and public holidays count like any other day and only differ in colour.
