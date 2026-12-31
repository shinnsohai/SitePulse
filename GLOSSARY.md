# Site Pulse by Clarity E&C

Records who worked on a Singapore construction site, when, where and on which scope, with enough evidence to settle payroll and client billing.

## Language

### People

**Worker**:
A person whose attendance is recorded. A worker is always registered by an admin and never signs themselves up.
_Avoid_: User, employee, staff

**Admin**:
A person who registers workers, sets up packages, reviews attendance and signs timecards as supervisor.
_Avoid_: Supervisor (that is who a worker asks for help on site, not a role here), manager

**Super Admin**:
An admin who can also manage companies and other admins. There is always at least one.
_Avoid_: Owner, root

**Company admin**:
An admin who looks after chosen companies only. They see and handle a worker whose Work Permit company or payout company is one of them, and nobody else. Two company admins can share a worker. They read the shared lists, such as packages and trades, but do not change them.
_Avoid_: Site admin

**All companies**:
Said of an admin who sees every worker, also those of companies added later and those without a company. A Super Admin always does.

**Work Permit company**:
The company that holds a worker's work permit.
_Avoid_: Named employer (the older name), employer

**Payout company**:
The company that pays a worker, whose logo is on their timecard. Often the same as the Work Permit company.
_Avoid_: Employer, client

**E-sign**:
A signature that a worker or an admin drew once and that signs their timecards. A new one replaces it, but what was already signed keeps the old one.
_Avoid_: Signature image, digital signature

**Worker ID**:
The identifier a worker signs in with, usually their FIN. An admin can correct it.
_Avoid_: Username, pass ID, worker code

**PIN**:
The preset digits that prove a worker ID belongs to the person signing in.
_Avoid_: Password, passcode, pass

**Trade**:
The kind of work or position a worker is employed for, such as Rigger or Lifting Supervisor, chosen from a list the admin keeps. Screens call it "Trade / designation". An attendance record keeps the trade the worker had at clock-in. Two names for the same trade can be merged: one stays, for past records too, and the other is deleted.
_Avoid_: Role, job, skill

**Certificate**:
Proof that a worker may do a kind of work, such as Hot Work, chosen from a list the admin keeps. It has an expiry and can have photos or PDFs. A worker can hold several, but one of each kind. A renewal takes its place, and the older copy is kept.
_Avoid_: Permit (the older name), work permit (that is the WP No)

**Waiting for check**:
Said of a certificate or a new face that a worker sent and no admin has accepted or rejected yet. Until then the one held before still counts.
_Avoid_: Pending, submitted

**Expiry date**:
The last day on which a certificate or work permit is valid. A certificate that never ends has "No expiry". Where nobody has entered anything it is "Not recorded".
_Avoid_: Due date, renewal date

**Detail report**:
A worker's note that something in their own details is wrong. It is open until an admin closes it, perhaps with an answer.
_Avoid_: Correction (that is about attendance times), complaint

**Notice**:
A message an admin posts to everyone, one site or one package. It is shown until its last day or until an admin takes it down, and keeps who has read it. If its words or photos change, it is unread again for everyone.
_Avoid_: Announcement, alert (alerts go to admins)

**Site**:
A place where work is done, chosen from a list the admin keeps. Each package is at one site, and a worker's sites are those of their packages. A worker without a package may have a site label of their own.
_Avoid_: Location, area

**PPE issued**:
One protective item given to a worker, or that a worker adds as already held, with its issue date and proof photos. It is In use, Damaged (reported by the worker) or Returned.
_Avoid_: Gear, equipment

**PPE type** and **Sub-category**:
What kind of item it is, such as Safety Shoes, and its variety or size, such as Size 9. The admin keeps both lists.

**Proof photo**:
A photo that shows the PPE was issued, added by an admin or sent by the worker. An item can have several.
_Avoid_: Evidence, which means face photos

### Work scope

**Package**:
A main scope of work at one site, such as Lifting or Scaffolding. The same work at two sites is two packages. It may have a geofence.
_Avoid_: Project, job, site

**Sub-package**:
A zone or level within one package, such as FAB B1 or Water Tank. Workers see it labelled "Area".
_Avoid_: Location, section

**Assigned**:
Said of the packages and sub-packages an admin has given a worker. A worker may still clock in to another package; the record then says it was not one of theirs.

**Headcount map**:
The map on the Overview of where workers clocked in on a day. It shows the place of each clock-in, not where a worker is now.
_Avoid_: live map, tracking

**Geofence**:
The circle around a package's own position inside which a worker is expected to clock in and out.
_Avoid_: Boundary, zone

**Location uncertain**:
Said of a clock-in or clock-out where the phone's GPS was too vague to tell inside the geofence from outside. The record is flagged, but is not counted as outside.
_Avoid_: Outside, no GPS

**Location alert**:
Notice that a worker clocked in or out outside the geofence. It is new until an admin marks it seen, and stays on record after that.
_Avoid_: Violation, breach

### Attendance

**Shift**:
Which half of the day the work belongs to: Day or Night. It is a label, not a period worked.
_Avoid_: Using "shift" for a single period worked; say attendance record

**Attendance record**:
One period worked by one worker: a clock-in and, once it happens, its clock-out.
_Avoid_: Log, entry, timesheet

**Open record**:
An attendance record still waiting for its clock-out. A worker has at most one.
_Avoid_: Open shift, active session

**Attendance date**:
The day a record counts towards. For a Night shift this is the day the night began, even when the clock-in is after midnight.
_Avoid_: Clock-in date

**Missed clock-out**:
A record left open too long to be a single shift. It is flagged and has no hours.
_Avoid_: Expired shift, auto clock-out

**Not clocked in**:
Said of an active worker without any attendance record on a day. Those with approved leave are counted apart.
_Avoid_: Absent, no-show (the reason is not known, and they may be on the night shift)

**Correction**:
A worker's request to change the times of one of their records, or to add a day that has none. It is pending until an admin approves it, perhaps with other times, or rejects it with a note. What the record said before is kept.
_Avoid_: Edit, amendment, dispute

**Leave request**:
A worker's request to be away for one or more whole days, as Annual leave, Urgent leave, MC or Other, perhaps with a photo. It is pending until an admin approves or rejects it. An approved one can later be cancelled by an admin.
_Avoid_: Absence, day off, holiday

**Overlap** (of leave):
Two or more workers assigned to the same package who are away on the same day, whatever the type. Requests that wait for a decision count too.

**Leave photo**:
The photo sent with a leave request, such as a medical certificate. Each opening is recorded, and it is deleted 12 months after the last day.
_Avoid_: Proof photo (that is for PPE), attachment

**Reminder**:
A message to a worker's phone, 12 and 14 hours after clocking in, that their record is still open. Workers turn it on themselves.
_Avoid_: Alert (alerts go to admins), notice

### Timecards

**Timecard**:
One worker's hours for one month, day by day, as printed on the company's Monthly Timesheet.
_Avoid_: Payslip, claim

**NT**, **OT** and **Bonus**:
The hours of a day in order: the first 8, the next 2, and all beyond. They are hours, not money.
_Avoid_: Pay, allowance

**Other**:
Hours that an admin adds to a day or takes off it, with a reason that the worker sees.
_Avoid_: Correction (that changes the times of a record)

**Late clock-in**:
A clock-in after the start time of the sub-package, or of the package when the sub-package has none of its own. It counts from the real time, unless an admin accepts it with a reason.
_Avoid_: Violation, penalty

**Clock-out rule**:
How many minutes before a full or half hour a worker may clock out and still get the full time. There is one for everyone, and a worker can have their own.
_Avoid_: Rounding up (the hours of a day are still rounded down), grace period

**Signed on behalf**:
Said of a day that an admin signed, with their own e-sign and a reason, because the worker did not.
_Avoid_: Signed for (it hides who signed)

**Reviewed**:
Said of a finished day whose hours an admin has looked at. It locks nothing, and ends when the hours change. Workers see it as "Checked".
_Avoid_: Approved (that is a whole month, with an e-sign), signed

**Closed early**:
Said of a month that an admin ends for one worker on their last working day, because they go on leave or resign. It can then be signed and approved before the month is over.
_Avoid_: Locked (that is an approved timecard), early approval

**Approved timecard**:
A month that an admin signed as supervisor. It is locked, until a Super Admin opens it again.
_Avoid_: Closed, final

### Logs

**Log entry**:
One thing that an admin did, with the time, what it was about, and the values before and after. A button for many workers makes one entry.
_Avoid_: Audit trail, history (that is what one record or timecard shows about itself), attendance log (that is an attendance record)

**Site Pulse**, as the one who did it:
Said of a change that the app made by itself, such as marking a missed clock-out.
_Avoid_: System, bot

### Verification

**Enrolment**:
The one-time capture of a worker's face that later scans are compared with.
_Avoid_: Registration (that is an admin adding the worker)

**Face change**:
A new face that a worker sends to replace the enrolled one. The old face works until an admin has compared both photos and accepted it.
_Avoid_: Enrolment, which is the first capture

**Face distance**:
How far a live face is from the enrolled face. Lower is closer, and below the threshold is a match.
_Avoid_: Match score, similarity, confidence (all suggest that higher is better)

**Face evidence**:
The photo taken at a clock-in or clock-out, together with the enrolled face it was compared with at that moment. It does not change when the worker enrols again.
_Avoid_: Current face, profile photo

**Phone**:
The device and browser a worker signs in and clocks with, recognised by a hidden ID kept in that browser. A cleared browser counts as another phone.
_Avoid_: Account, session

**Phone alert**:
Notice that a worker used a phone that is new for them, or one that another worker used in the last 30 days. It is new until an admin marks it OK.
_Avoid_: Fraud, violation

**Flagged**:
Said of a record that was accepted but needs an admin's judgement, because of a geofence breach, an uncertain location, a face mismatch or a missed clock-out.
_Avoid_: Rejected, invalid, error
