An agent key lets an assistant read the clinic's working state and prepare work. A signed-in person approves every preparation; the approval is recorded with the SHA-256 of the exact content approved.

Create a key in **Agent access** (owner only). It is shown once, lasts 30 days, and stops working at once when revoked or when the owner's account changes. Send it as `Authorization: Bearer <key>`.

## Read

`GET /api/balm/agent/context` returns settings, staff names, services, practitioner hours, upcoming and recent appointments (with client names), invoices and drafts. It never includes treatment notes or intake answers. Each read adds an `agent.context` row to the access audit of every client it names.

`GET /api/balm/commands` lists the preparations and the approvals that answer them.

## Prepare

`POST /api/balm/agent/command` with a JSON body `{"name": "...", "input": {...}}`:

| Command | Input | Result | A person approves with |
| --- | --- | --- | --- |
| `invoice.prepare` | `appointmentId`; optional `amountCents` (integer cents; default is the service price) | A draft invoice freezing the clinic, client, practitioner, service, date and amount. The appointment must be marked attended and have no live invoice. | `invoice.approve` (owner or reception), which numbers it and fixes its downloadable bytes. It is refused if any frozen fact has changed. |
| `reminder.prepare` | `appointmentId` | The exact reminder text (to, subject, body) for an upcoming booked appointment whose client has an email. | `reminder.approve` (owner or reception). The approved text downloads from `/api/balm/reminders/<id>.txt`; Balm does not send this text (automatic visit reminders, set on **Clinic**, are emailed by Balm itself). Refused if the appointment changed. |
| `intake.prepare` | `title`; `questions`: 1–40 of `{id, label, type: short\|long\|yes\|date, required}` | A draft intake form version. | `intake.publish` (owner). It becomes the current version for new intake links. |

Any other command through the agent door returns 403. The same command names, plus the approvals and every staff command, are available to signed-in people at `POST /api/balm/command` with their session cookie and a same-origin `Origin` header.

## Errors

Errors return `{"error": "...", "code": "..."}` with 400 (invalid input), 401 (key missing, expired or revoked), 403 (not allowed for this actor), 404 (not found or not visible), 409 (changed, already decided or conflicting) or 429.


## Scoped keys and small read doors

The owner chooses permissions under Agent access. The default UI choice reads only the schedule. For custom combinations, native `agent.create` accepts `scopes` as an array of the names below (or a space-separated string). Unknown or empty lists are refused. Existing keys and older callers omitting `scopes` retain the original assistant workspace and three preparation permissions; they do not gain any new read door. Revoke and replace them to narrow access. Keys remain bound to the live owner and cannot read clinical notes, intake answers or record exports, approve work or send webhooks.

| Permission | Public door |
| --- | --- |
| `appointments.read` | `GET /api/balm/agent/appointments`: visit IDs, patient IDs, practitioner and service IDs, times and status |
| `patients.read` | `GET /api/balm/agent/patients`: patient ID, name, date of birth, email and phone |
| `charges.read` | `GET /api/balm/agent/charges`: invoice IDs, patient and visit IDs, number, status and cents |
| `payments.read` | `GET /api/balm/agent/payments`: recorded invoice payments and payer takebacks, successful card receipts and posted external account movements, with kind, cents and dates |
| `context.read` | The original `GET /api/balm/agent/context` workspace described above |
| `invoice.prepare`, `reminder.prepare`, `intake.prepare` | Only the named preparation at `POST /api/balm/agent/command` |

Read responses contain `records`, `limit` (100 by default, at most 300) and `nextCursor`. Send `?limit=100&after=<nextCursor>` until `nextCursor` is null. Records are ordered by their stable opaque ID. The payment feed emits a card receipt or external account movement once, excluding duplicate invoice allocations; signed payer takebacks and account adjustment or write-off kinds remain explicitly labeled. Keys keep the existing prepare-only write boundary. Each listed patient is audited; revocation and the key's scope are checked again in the D1 transaction. An API key never authenticates the native `/api/balm/command` door.

## Owner-approved webhooks

Under **Agent access → Webhooks**, the owner adds a public HTTPS destination, selects **Booking** or **Payment posted**, and records consent for that type. Balm shows the signing secret once and seals it at rest. Copy it directly into the receiving tool's secret manager. Existing destinations retain their booking consent.

New bookings and invoice payments recorded by staff with **Record a payment received** create events. Under the destination, select the event and confirm the send. Use **Older notifications** to page through pending events. Balm sends each approved event to that destination once. Webhook sending is unavailable on RER Managed.

Booking JSON contains `id`, `type` (`appointment.booked`), `createdAt` and `appointmentId`. Payment JSON contains `id`, `type` (`payment.posted`), `createdAt` and `paymentId`. The payment ID is an opaque value that matches the event ID and the record ID in the separately authorized `payments.read` feed. The webhook carries no amount, tender, reference, invoice or patient details.

`Balm-Signature` contains `t=<Unix seconds>,v1=<hex HMAC-SHA256>`. Verify the HMAC over the exact UTF-8 bytes of `t + "." + body`, compare in constant time, reject timestamps outside five minutes, and deduplicate by event ID. `Idempotency-Key` identifies the one durable attempt. A 2xx means receiving-server acceptance only. A redirect or 4xx is `refused`. A 5xx, timeout or network exception is `uncertain`. Pending or uncertain attempts stay in delivery history. Balm checks current owner authority, the destination's consent and event type before sending.

Native commands are `integration.hook.create` (`url`, `consent:true`, optional `eventType` defaulting to `appointment.booked`), `integration.hook.revoke` (`id`), and `integration.hook.deliver` (`hookId`, `eventId`, `confirm:true`). Only the signed-in owner can run them. CLI archive restores retain events and delivery history with sending disabled. Set up and authorize a new destination for future events. Delivery history stays with the patient and participates in approved retention destruction.

## Reviewed record exports

Patients request a record under their portal's **Your patient record** panel. The owner sees the 30-day deadline on the schedule, prepares a fixed package, reviews both originals and explicitly releases the digest. The patient then downloads the fixed PDF and FHIR R4 JSON from the same portal session. Every preparation, release and download is audited. There is no clinical export scope for API and agent keys.

The partial exporter produces US Core 6.1.0 Patient and clinical DocumentReference resources for notes, revisions and addenda, intake, visits, measures, programs, alerts, imported notes, plans, diagnoses and episodes. It also includes authorizations, claim-level remittances, coverage, billing facts, messages, pain and adherence, profile submissions and available issued statement, estimate and invoice and chart, consent, identity, insurance, message and exercise originals. Patient, recorded visit diagnoses, attended visits, practitioner names and clinic identity additionally use the corresponding US Core profiles. Completion status, family-name components and organization activity are never guessed; missing facts are explicitly unknown. Credential and link fields are excluded; professional signer credentials are kept. Both formats state omissions. Partial deliveries remain visible on the owner queue and do not establish complete fulfillment. All record requests preserve their records from destruction; partial release cannot clear that hold. A future complete-fulfillment workflow must establish when preservation can end. The PDF renders text and describes attached originals. Shared multi-patient transport batches, remaining original categories, complete structured clinical-resource mappings and complete terminology-validated interoperability remain pending. Independent offline HL7 validation of a synthetic record has no errors, with one encounter-type code warning; full terminology validation remains unavailable. The clinic must continue its existing complete-record process. Record packages travel in archives and are destroyed only by the existing digest-approved retention process.


## Guardian and patient profile defaults

The owner grants a parent or legal guardian access on a minor's chart only after recording a verification of authority and confidential-care restrictions. A separate guardian email signs in through the same one-use email-link form. The guardian explicitly selects among the granted children; every request checks the current grant, selected child, patient version and age under 18. Shared patient email or an intake signature alone never grants access. Revoking a grant ends that guardian's sessions and their opened payment links. Restores keep the audited grants but exclude links and sessions. Ct approval of these defaults and fuller confidential-minor handling remain pending.

The portal accepts contact and insurance updates for clinic review. It keeps an immutable submitted payload and audit entry, shows the update in the chart, and never changes a sign-in address or verified payer or claim automatically. The owner applies the exact digest-reviewed submission only after verifying identity and the new contact or complete insurance facts. Client-version changes refuse stale proposals. Contact application revokes patient or guardian sessions and private payment links; coverage application resets eligibility without sending a claim or changing issued documents. SMS sign-in uses the existing configured Twilio adapter: five-minute one-use six-digit codes, at most five wrong attempts, salted code hashes, generic responses, unique live patient phone and the portal's existing address and patient quotas. Shared numbers grant nothing. Live US sender proof is not held.

Finance preparation requires the explicit `finance.reconcile.prepare` scope; legacy keys gain no finance access. It accepts `month` in YYYY-MM form and prepares cited settlement review items without sending a request or issuing a refund. See [cash sales and finance preparations](/docs/retail-and-reconciliation).

Migration preparation requires an explicit `migration.prepare` scope. Call `movein.prepare` with `provider`, `files` (each has `kind`, `name` and `csv`), optional `dateFormat`, `practitionerId`, `serviceId` and `expectedTotals`. The assistant receives mapping targets, counts and diagnostic codes, without patient values or custom-field samples. Clinical note files are refused. The signed-in owner uses Move in to review the full mapping, omitted fields with source examples and reconciliation. Both the exact mapping and cutover need separate approval. A key cannot apply or undo the import.
