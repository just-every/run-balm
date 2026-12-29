# Changelog

## 0.2.14 — 2026-12-29

Saving weekly hours now keeps every break, even when you only change another day. Previously, a day with more than ten breaks could lose the later ones on save. For example, changing Tuesday could make Monday’s 4:00–4:15 pm break appear available.

If a break is incomplete or a week has more than 50 working intervals, Balm rejects the save and keeps the previous hours. Balm cannot reconstruct breaks lost before this update. Compare weekly hours with your original schedule and re-enter any missing breaks on v0.2.14. Saving weekly hours also clears the practitioner’s location assignments for reports. Note those assignments before saving and reapply them afterward.

Keep rer 0.2.282, your current records, installation settings and migration history. No new migrations. Reload open Clinic pages after updating.

To go back, stop writes and scheduled work. Use v0.2.13 for inspection only with the current records and settings. Do not save weekly hours there or restore an older database. Return to v0.2.14 and check the hours before resuming writes.

## 0.2.13 — 2026-12-27

The room you choose stays selected when you open a day from its week and when you return to an earlier start. If that start is now taken, Balm names the room and time and says to check again. Rooms has a short guide to finding the starts that fit a service, and phones and touch screens show the full time of short visits.

Showing a time does not reserve it, and a gap can include a break. Check the service length under Show available times in online booking. To compare two lengths, change only the service and check again.

Keep rer 0.2.282 and existing installation settings. No new migrations.

To go back, serve v0.2.12 again on the same data and settings. Appointments, rooms and moves stay. Opening a day from a room’s week drops the room again, and a return to a taken start can show the first room on a phone. Refresh open scheduler tabs after either switch.

## 0.2.12 — 2026-12-27

The room schedule shows which starts fit the selected service duration and explains when a stale selection is no longer available. A move checks the destination without treating the old appointment as a conflict. Cancellation reopens the interval.

Keep rer 0.2.282 and existing installation settings. No new migrations.

To go back, serve v0.2.11 again on the same data and settings. Appointments, moves and cancellations stay. The list of starts that fit and the reason a choice went stale go away until you return. Refresh open scheduler tabs after either switch.

## 0.2.11 — 2026-12-24

An agent's first request reaches the owner, who can answer it after opening Balm from the linked Business.

- **A call that waits** tells the agent how to put it on the owner's Today. The owner opens Balm from the Business and answers there. No email is needed; Balm still asks for the authenticator.
- **Your own agent, without a Business.** Make a key at `/agents/keys`. It may look at the clinic's setup, or also work on services, rooms, equipment, the intake form and the clinic's identity. Stop ends it at once. It never opens patient records or staff access. Without a linked Business there is no company policy, so what a working key may do runs at once.
- **Records coming in.** In a linked Balm the owner can turn agents' move-in proposals off and on. The owner's own Move in stays open.
- **Erasure and old backups.** An older backup given with a later one as its journal is still refused when a client or staff member was erased in between: restore the later one. The backup guide now says where both files belong. Without a journal, a fresh copy cannot know about later erasures.
- **Email.** Sign-in mail is sent after the page answers, ended sign-ins are cleaned up, and Clinic says when email does not reach staff.
- Dependencies are updated to releases without known advisories. Uses @runeditrun/rer 0.2.282.

**Update from 0.2.10.** Let running agent work finish, stop Balm and save a backup, then apply migrations 0149 through 0152 in order. Requests from a linked Business that still wait are closed and nothing runs: the agent asks again. Someone signed in by the setup token or `rer signin` can read and pause, and opens Balm from the Business or signs in by email before answering.

**Undo.** Let running agent work finish, save a backup and serve 0.2.10 on the same database. Leave migrations 0149 through 0152 in place. Patient records, staff and the company policy carry on. Until you update again, keys made at `/agents/keys` answer 401 and there is no import switch.

## 0.2.10 — 2026-12-12

Balm uses @runeditrun/rer 0.2.245 to check local owner sign-in over loopback. Staff still need their authenticator. Business can verify the active clinic owner and revoke one agent’s access while other agents keep working.

When upgrading from 0.2.8, back up the clinic and apply migrations 0145 through 0148 in order. Preserve the database, settings and migration history. Keep unexpired access denials during recovery. Installer grants and mailbox verification stay with the original installation.

## 0.2.9 — 2026-12-12

Business can verify the clinic’s active owner and revoke one agent’s access while other agents keep working. Staff sign-in and authenticator requirements stay in place.

Apply migrations 0145 through 0148 in order. Restoring a backup keeps unexpired access denials. Installer grants and proof of mailbox ownership stay with the original installation.

## 0.2.8 — 2026-12-06

Balm’s local development preview keeps clinic setup files private while preserving online booking and public branding. Pins @runeditrun/rer 0.2.208.

## 0.2.7 — 2026-12-03

Balm uses the company name from setup on sign-in pages, confirmation links and sign-in emails. Installations without a company name use the product name. No database migrations.

## 0.2.6 — 2026-12-03

Pins @runeditrun/rer 0.2.186 and exposes the Worker-origin owner mail proof through operator-auth so `rer smoke` verifies deployed owner mail delivery without adding any owner step or touching patient-mail BAA holds. Refreshes `src/modules/operator-auth` to rer 0.2.186 and handles failed or off staff invitation delivery honestly by showing the owner the single-use sign-in link once instead of claiming an email was sent. No database migrations.

## 0.2.5 — 2026-12-03

Balm shows the US Good Faith Estimate notice, the federal (CMS) dispute text and the scheduling coverage question only to a US clinic. A clinic whose setup answers record another country (a locale region, a currency other than USD or a time zone outside the US) books online with what its form shows, and its portal carries no US estimate notice. US clinics are unchanged. No database migrations.

## 0.2.4 — 2026-12-03

Balm accepts clinic currency in company answers and displays it on public service prices. Setup and deploy disclose that card collection supports USD. New deposits, card charges and pay links are unavailable for other currencies. Booking without online payment still works. No database migrations.

## 0.2.3 (2 Dec 2026)

- **A clinic set up by an agent opens filled and bookable.** `rer setup --answers FILE` with a `company` object (name, time zone, address, services, practitioners with their sign-in email, weekly hours): on its first start Balm takes the clinic's name, zone and address, its services, its practitioners and their hours, and opens online booking at `/book`. Balm's defaults when none are given: an initial evaluation and a follow-up visit, weekdays 08:00–17:00. Setup prints what it applied and assumed. Every write is the installer's, audited, and never over what the owner set.
- Setup's company name and time zone become a new clinic's name and zone; the demo's `/book` names the owner's Hosting and patient mode step it skips.
- A service with no price shows none on `/book`.
- When a single visit moves, its original slot is offered to the waitlist, the offer shows on the calendar, openings match by service, and stale portal moves are refused.
- Pin rer 0.2.178 (from 0.2.161): a restore holds every restored staff member until the owner invites them again from **Clinic**.

## 0.2.2 (2 Dec 2026)

- **A rehearsal booking before the owner arrives.** An installer may set `BALM_INSTALL_PATIENT_MODE=demo` on a new install: online booking then takes synthetic patients through to intake, recorded as the installer's choice and shown on every owner page, while desk entry and imports wait for the owner. Choosing Hosting and patient mode and setting up his own authenticator stay the owner's two first-run steps. Migration `0144_balm_patient_mode_chosen_by.sql`.
- The clinic and patient shells use the setup name in browser titles. Longer names wrap in the navigation.
- Pin rer 0.2.161 (from 0.2.140): `rer setup` then `rer deploy` publishes the setup name with no commit step.
- The company agent door and Business settings move to Base f2a1828c (rer 0.2.158): a Business token is refused until the Business's first signed policy binds it, and erasing a person retires them from the Business roster. Back up first; migration `0143_business_retired.sql` adds the `bs_retired` table only.

## 0.2.1 (29 Nov 2026)

- **The demo opens on the clinic.** In a platform demo the configured owner's own session carries the staff second step, so Start demo lands on the sample clinic rather than the authenticator screen. Real installations still require an authenticator for every staff session. No migrations.

## 0.2.0 (27 Nov 2026)

- **A demo that follows the release.** Each published release redeploys the Balm demo at its tag, on rer 0.2.140 (0.1.4's rer 0.2.80 pin could not deploy a hosted demo). Adds 45 forward-only migrations (0101 to 0142). Back up first with `rer export` or `rer run backup:hosted`.

- **Automatic encrypted backups.** On Clinic → Backups the owner points Balm at an S3-compatible bucket they control and pastes the public half of a key pair made with `rer run backup:keygen`; Balm then writes the whole clinic there as an encrypted `.rer` archive on a schedule (or at **Back up now**), never deleting or overwriting one, and shows the recovery point on the owner's schedule. `rer run backup:drill` proves the newest backup restores into a scratch copy; `backup:restore` makes a `.rer` for `rer import`. Balm never holds the private key, so a lost key cannot be recovered.
- **Move in from the downloaded report.** The page gives WebPT, SimplePractice and Cliniko download paths, reads documented patient CSV/Excel fields and WebPT Scheduled Visits, and explains what stays behind. The 100-record limit is removed: large imports use bounded groups, with a 1,284-patient import/repeat/undo proven. Jane’s unverified native headers are plainly unavailable instead of asking for hand conversion.
- **Correct the authorization that was denied.** CO-197 asks for a new authorization recorded after the denial, cites it and puts it in the corrected 837P. ERA files accept payer-loop REF*2U and a selected payer when N1 carries only its name, while identity mismatches still refuse.
- **A usable clinic day and client file.** Setup uses the owner’s staff name; simultaneous No room visits have separate clickable lanes; waitlist bookings reuse intake; authorization warnings name only the excess visits once; and the access audit groups reads while keeping every original row.
- **Honest delivery and payment instructions.** Statements offer card payment only when Stripe is connected. Local email suppression says Not sent, leaves sent timestamps empty and keeps case steps proposed.

- **The owner-picked app look.** Today opens as the clinic's day: clinician columns of visit cards that always print their start time and, once attended, their note state (Signed or Note to sign), the selected patient's panel beside them with authorization, eligibility, copay, plan of care, a denied claim's proposed fix and the case agent. The week fits all seven days for one practitioner; phones get a one-practitioner agenda. Every screen shares one shell, cards and type (Newsreader titles, Inter text), dates read "Oct 16, 2026", claim numbers are short, payer reasons are written out, amounts are grouped ("$2,480.00"), and every dropdown has its chevron 14 px inside the border.
- **Insurance setup from the page alone.** The Insurance page says in plain words what insurance billing needs (billing details, payers with a fee schedule, provider enrollment, and a clearinghouse such as Claim.MD or Availity only for electronic sending), what works today without a clearinghouse and what waits on one, and links the new docs page [Insurance billing](https://run-balm.com/docs/insurance). Every setup field says where its value comes from. The clearinghouse submitter ID and each payer's receiver ID are optional until electronic sending is turned on; until then claim files name the practice by its tax ID and the payer by its payer ID. A missing or malformed value comes back as an error naming the field.
- **Eligibility by hand.** Staff record a check made by phone or on the payer's website, with who said so and the reference; it counts as the eligibility check for the patient's case.
- **A held claim always has a way out.** Each reason the claim check holds a claim names what is wrong and links to where it is fixed; **Check the claim again** reads the current fee schedule. Voiding an invoice withdraws its unsent claim instead of failing with "Someone changed this at the same time", and adding a payer whose payer ID is already listed names that payer instead. An insured visit's invoice defaults to the payer's fee schedule, so invoice and claim agree. The owner enters their first and last name in **Clinic → You** (a local install starts as "Owner").
- **Cases name the next step.** A stage waiting on the clinic links to what moves it: record eligibility, fix a held claim, download a claim file, or upload the payer's 835. Cases explains what moves a case to paid or denied and takes the 835 and 277CA uploads itself. A downloaded claim file is no longer called sent.

## 0.1.0 (17 Oct 2026)

Balm's first release: practice software for a US outpatient physical, occupational or speech therapy clinic with 1 to 10 practitioners, which you run on your own computer or in your own Cloudflare account. It books, takes intake, keeps signed treatment notes and plans of care, reminds patients, bills them and takes their payments, with every access to a client file audited. It is MIT licensed and charges nothing.

### What an owner gets

- **Clinic setup.** Clinic name, time zone (filled in from your browser, US zones first), tax ID and address; services with a length and a price in dollars; practitioners with their profession, NPI and credentials, and reception staff; each practitioner's weekly hours with breaks, set with checkboxes and times. A first-run checklist shows what is left.
- **Staff and roles.** Invite practitioners and reception to sign in (a hosted Balm emails the invitation). Practitioners see only the clients they are booked with; reception sees every file but never intake answers or notes; setting someone **Inactive** stops their access on the next page they open. On your computer, `rer dev --as their@email` signs in as an invited person.
- **Schedule.** A day or week calendar by practitioner or room, in the clinic's time zone. Book, move (by the form or a drag) and cancel visits at any 5-minute start inside the practitioner's hours; a visit that overlaps the practitioner or the room is refused. Recurring series show every conflicting date before saving, and one visit or the rest of a series can be moved or canceled.
- **Online booking.** Share `/book`: a new patient picks a service, a practitioner and a real open quarter hour (2 hours to 60 days ahead) and lands on their private intake link, which is also emailed. A time someone else just took is refused, with the patient's details kept and the open times offered.
- **Intake.** The patient sends the form once from their private link; the answers are bound to the form version and readable only by their practitioner and the owner. Change the questions with the form builder: prepare a new version, then publish it.
- **Waitlist.** A visit canceled at least two hours ahead is offered by email to everyone waiting whose practitioner, service and dates fit; the first to accept is booked, and the others are told it is taken.
- **Treatment notes.** PT, OT and speech templates for evaluations, daily notes, progress reports and discharge summaries. Drafts keep every revision; the author signs the exact latest revision with their name and credentials, the note locks, and later changes are signed addenda. CPT minutes give 8-minute-rule units on the note and its invoice. The schedule shows which visits still need a signed note.
- **Plan of care.** The therapist signs a plan of care and sends it to the referring physician, who certifies it once from a private emailed link without an account; the case and schedule show it signed or not.
- **Scribe.** With your own Anthropic or OpenAI-compatible key, entered on Clinic, the scribe drafts an unsigned note in the visit's template from dictation or bullet points; it never signs.
- **Invoices and payments.** Prepare an invoice from an attended visit; a person approves it, and only then is it numbered and its downloadable file fixed, so every download is the same bytes. Record payments received elsewhere once per reference. With your own Stripe account, a patient saves a card from their private link with your authorization, the desk checks them in and charges the copay in one action with a numbered receipt, and an approved invoice is charged to the card or paid from a pay link sent by email. The patient's link shows a statement across visits, receipts and per-visit superbills (CPT, ICD-10, NPI, tax ID) as PDFs.
- **Automatic reminders.** Balm emails reminders on the lead times you set (for example a day and an hour before), one per lead time and never two at once; the patient confirms or asks for a new time from the email's private link, and the file shows each reminder's outcome. Moved visits get a new schedule; canceled visits stop their reminders. Reminder text an agent or staff prepares under **Invoices and reminders** is separate: you approve it and send it yourself.
- **Secure messages.** Patient and clinic exchange messages on a private page; the email holds only a generic notice and the link, never clinical text, and only the owner and treating practitioners read the content.
- **Access audit.** Every opening of a client file, read of intake answers or notes, change, download and agent read is listed in words on that file, append-only, for the owner only.
- **Agent access.** An owner-made key lets an assistant read names, appointments and invoices and prepare invoices, reminder text and intake form versions; only a signed-in person approves them, and each approval keeps the digest of what was approved. Agents never read notes or intake answers.
- **Move in from Cliniko.** Upload Cliniko's patient export, check the preview (US MM/DD/YYYY dates by default; a date that reads either way is flagged), import it, read the journal with the original file, and undo it without losing patients who have since been booked or edited.
- **Your data.** Balm runs on your computer with `npx -y @runeditrun/rer dev just-every/run-balm`, or in your own Cloudflare account with `rer deploy` and your own SendGrid or Resend sender. `rer export` and `rer import` back up and restore the clinic on your computer; `rer run backup:hosted` and `rer run restore:hosted` do the same for a hosted clinic. A client or staff member with no health records can be erased, and an older backup cannot bring them back.
- Pinned `@runeditrun/rer` 0.2.43.

### Not in this release

- Insurance billing: no eligibility checks, authorizations, claims (Claim.MD or Availity), ERA posting, denials, or Medicare therapy-cap (KX) tracking. Superbills let patients claim from their insurer themselves.
- Text messages: reminders, waitlist offers and pay links go by email. Texting is built behind a Twilio adapter but stays off until your clinic's US A2P 10DLC registration is approved and its settings are deployed; there are no inbound texts.
- A signed-in patient portal, home exercise programs, insurance card or document uploads, and signed consent forms (the intake has a required consent checkbox).
- Telehealth video, referrals and fax, the case agent, reports, and multi-location clinics.
- Moving in from WebPT, SimplePractice or Jane, or moving appointments, notes and balances from Cliniko (patients only).
- Online payment and the scribe on RER Managed hosting, which says "not available yet" until its outbound relay ships; both work on your own computer and your own Cloudflare account.
- Balm is new: keep real patient data out of it until your clinic has completed its own privacy review.

### Back up first

Balm keeps health records, so make a backup before you change anything, and keep it somewhere private and encrypted.

**On your computer**, in your `run-balm` folder:

```sh
rer dev --stop
rer export --output exports/balm-before-0.1.0.rer
```

**Hosted**, from the folder you deploy from, with the Cloudflare settings you give `rer deploy`:

```sh
rer run backup:hosted -- --environment NAME
```

Leave out `--environment NAME` if you deployed without one. `rer export` saves only the clinic on your computer and refuses a hosted address; the hosted backup is one SQL file in `exports/`, readable only by you. [Back up and restore](docs/backup.md) shows how to restore either.

**If you ran Balm from `main` before this release**, back up as above, then `git pull` and `rer dev` on your computer, or `git pull` and `rer deploy` for a hosted copy. The migrations apply in order and keep your clinic.

### Known issues

- On your computer, the cancel confirmation still says "Balm emails [patient] that it is canceled"; no email leaves your computer, and the visit is canceled correctly.
- On your computer, a waitlist offer is recorded as "Not emailed" and its private acceptance link is not shown, so the offer can only be accepted on a hosted Balm.
- ICD-10 diagnoses are typed under **Visit codes** for the superbill; notes keep diagnoses as free text.
- Recording a payment larger than the invoice's outstanding amount is refused, but the message says "Someone changed this at the same time" instead of naming the amount; nothing is recorded.

### Fixed during release review

- **Saving a card and paying online work on a new Stripe account**: a Stripe account opened now starts on Stripe's newest API version, which refused Balm's Checkout with "The `payment_method_types` parameter is no longer supported", so patients could neither save a card on file nor pay a balance from their link. Balm now names the Stripe API version it is tested against (`2026-09-30.endive`) on every Stripe call and on the webhook it creates, and asks Checkout for card with `allowed_payment_method_types`. Copays charged to the card on file at check-in are unchanged.
- **Back up a hosted clinic**: `rer run backup:hosted -- --environment NAME` saves the hosted clinic's whole database as one SQL file in `exports/`, readable only by you, and `rer run restore:hosted -- --input FILE` restores it into a fresh copy of Balm before setup (a copy that already holds data is refused). The deploy page's take-down steps and Back up and restore name these commands; `rer export` saves only the clinic on your computer and refuses a hosted address.
- **Automatic reminders**: each lead time sends one reminder, never two at once. A visit booked after one or more lead times have passed gets a single reminder at the next minute, and later lead times still send on schedule. The Clinic page says so.
- **Reminders say one thing**: Clinic's automatic visit reminders are the ones Balm emails; **Invoices and reminders → Prepared reminders** is text you approve, download and send yourself, and each page says how it differs from the other.
- **Booking**: staff can book or move a visit to any 5-minute start inside the practitioner's hours (4:10 is no longer refused as "outside weekly hours"); online booking still offers quarter hours, and the forms say both.
- **Staff on your computer**: the Clinic page says to select **Invite to sign in** before `rer dev --as their@email`, and says only the command once they are invited.
- **Texting**: the hint links to the deploy guide's settings where texting is set up, and is no longer repeated under Online payments.
- **On your computer, Balm no longer says it emailed anyone**: bookings, plans of care, secure messages, pay links, receipts, the waitlist and the patient's booking page say no email leaves this computer, and show the private link where there is one.
- **Smaller fixes**: deactivated staff see a page that says their access is off instead of raw JSON; an NPI entered as a provider number fills Billing identifiers; Visit codes shows CPT billed from a signed note; the access audit names actions in words ("Opened the file") and counts "All N entries"; the Stripe refusal says when a key is incomplete; the physician's signed page shows the Balm header once; Check in and Mark attended no longer touch; the built-in intake form has no made-up publish date; time zones show their current names (Asia/Kolkata, Europe/Kyiv); the deploy page says to stop `rer dev` first; the restore refusals are explained in plain words.
