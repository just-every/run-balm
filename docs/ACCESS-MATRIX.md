# Staff access

The owner assigns and revokes each job in **Clinic → Staff**. Job changes and deactivation take effect on the next request, including an existing session. A command checks the staff version again in its write transaction. Refusals are audited without submitted clinical text, including an inactive staff session. The owner downloads the latest access refusals from Clinic → Staff.

| Job | Reads | Writes |
| --- | --- | --- |
| Owner | All clinic records; every clinical read audited | Existing owner administration and approvals |
| Practitioner | Their calendar, treating-patient files, their own notes; care-team grants and recorded emergency access as before | Their calendar, clinical records and their own signatures |
| Reception | Clinic calendar, administrative files and billing; no note text, clinical intake or chart search | Existing reception work; no owner administration or clinical signatures |
| Biller | Administrative patient files, invoices, signed charge facts, claims and financial reports/CSVs; no note text, intake answers, chart document metadata, operational reports or owner settings | Invoices and recorded payments; exact-digest adjustment/credit/refund preparation and approval; patient payment links/plans/reminders; coverage, authorization, eligibility, claim, batch, acknowledgment, remittance and recognized-expense billing commands. Estimate requests/preparation (owner issues), and preparation of a selected signed-note release for a recorded payer request/appeal. Note release text is available only after exact-PDF owner review/approval, for seven days or until revoked. No clinical attestations, calendar writes, patient identity changes or configuration |
| PTA/COTA/SLPA assistant, student, clinical fellow | Their own calendar and treating-patient files, with existing clinical read audits | Own note drafts, revisions and objective measures (assistants: daily templates only, never evaluation codes); author signature submitted to a named licensed supervisor. An explicit documentation review uses the already configured clinic model and includes the supervision rule. Students/fellows never finalize independently. Assistants finalize daily notes only under an explicit named-author state/current-payer rule with dated source permissions; a named therapist separately attests actual supervision before claiming. No clinical addendum, billing, emergency opening, calendar write or administration |
| Supervisor | Practitioner access plus the exact notes submitted to them and their review history. Submission alone grants no other patient-file access or contact/demographic details. Returning the note revokes that access until the author submits again | Own practitioner work; co-sign or return their named submissions. No editing another author's revision |
| Location manager | Schedule and visit-count reports for the one assigned location; each named patient audited | Book existing location patients, move/cancel visits, and check in without charging, in assigned rooms only. Both source and destination are guarded; no patient-file or other commands |

## Check a second account locally

1. In the owner's browser, open **Clinic → Staff** and add an active staff
   member with a different email. Choose **Reception** for scheduling and
   client details, or choose a narrower job from the table for a different task.
2. Select **Enable local sign-in**. Development suppresses email. Run
   `rer dev --as desk@example.com` from the same checkout, leaving the existing
   server running. Open that person's private `RER_OPEN` link in a separate
   browser profile and enroll a separate authenticator. On hosted installs use
   **Invite to sign in** and let the staff member open their own invitation.
3. As Reception, open **Schedule** and **Clients**. Try `/app/clinic` and
   `/api/balm/access-refusals.csv` directly and expect HTTP 403. Confirm any
   client record shows only administrative information and the intake status.
4. Back in the owner profile, deactivate the staff member. Refresh the staff
   profile to confirm its existing session loses access. Reactivate the staff
   member when they should work again.

These steps exercise Balm's application access. Local backup and restore use
your computer account and can read the database directly. Give reception the
app session only and keep the checkout, backups and shell access with whoever
administers the installation.

New commands default to refusal for billers, supervised staff and location managers until explicitly included. Agent keys keep their existing preparation-only permissions and never become staff.

**Locations** group treatment rooms. The owner assigns a room before it is used; a room with visits cannot be moved to another location because that would change historical scope. Visits with an unassigned room or no room are excluded from a location manager's view. Location managers cannot follow a patient link or obtain an unscoped clinic state. Their choices include only patient names previously scheduled at their location, active practitioner/service names and their assigned rooms.

**Supervision** records an immutable author signature on the exact note revision. The revision and measures freeze while awaiting review. A named, active licensed supervisor of the author’s recorded PT, OT or SLP discipline can return it with a reason; that history remains and the author saves a new revision before submitting again. Co-signing records the actual supervision (in the room, on site or general) and locks the note with both signatures and a digest binding them. Existing care-team and emergency readers retain audited access. Each payer’s owner-recorded rule states whether supervised visits are billable, their minimum supervision and rendering clinician; an unrecorded rule refuses claiming. Medicare students require in-room supervision and Medicare assistants/students bill under the therapist. Confirm the rule in **Clinic → Supervised visit billing**. A visit with conflicting rendering supervisors is refused rather than guessed.

ct approved the billing/draft-only baseline on 22 October 2026 with changes. Assistants never author evaluations, re-evaluations, progress reports, discharge summaries or plans of care, or charge evaluation codes. Students and fellows may draft them for co-signature. ROLE-002 includes location-scoped booking, rescheduling, cancellation and charge-free check-in, plus biller-prepared, owner-approved signed-note releases for payer requests/appeals. The owner books a patient’s first visit at a location before the manager can book them there. The signed release PDF is immutable, and access expires after seven days or immediate owner revocation; Balm never sends it. CHART-008 now includes owner-recorded dated state/current-payer permission for assistant daily signatures, immutable author signatures, revocation for future notes and a separate signed named-therapist supervision record before claiming. This closes CHART-008’s supplied ct ruling and its remaining gaps. Evaluation templates/codes remain refused, and students/fellows always require co-signature. AGENT-003 carries the same authority in grounded review; INS-013 must carry these state/payer permissions for future secondary-payer work.

Owners filter Operational reports and every CSV by location. Visit/evaluation locations come from their room; assign weekly hours to a location in Clinic for utilization. Plans count once at the source note’s visit location (the latest plan for an episode), with completion for the entire course. Referrals use the first episode visit’s location. Unassigned records remain explicit; anonymous retained business facts keep their opaque location id. SCHED-007 inherits these filters when it adds service availability by location.

**Staff second step.** Every staff job above completes its own authenticator verification before opening patient records. The owner controls the clinic-wide setting, idle timeout and remote session sign-out at **Staff security**. The default idle timeout is 15 minutes; a shared workstation should be signed out when leaving it. Authenticator seeds are encrypted. One-use recovery codes are shown once during verified setup; there is no email-only reset or administrative bypass. Factors, recovery codes and device proofs do not travel in exports, and a restored clinic enrolls fresh factors. SEC-001 remains partial for ct approval of these conservative defaults and federated role-mapping proof.
