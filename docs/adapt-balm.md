# Adapting Balm for a business

Balm fits an outpatient clinic or a company's contracted therapy practice. The
[Northwind Freight example](../examples/northwind-freight/README.md) shows how a
regional carrier can use it for occupational physical therapy appointments.
Start in a separate checkout for your edition, using the [local launch
instructions](../RUN-LOCALLY.md) to confirm the seed works first.

## Name and colour

Use `APP_NAME` and `PRIMARY_COLOR` in a private setup answers file with
`OWNER_EMAIL`. Stop dev, then run `rer setup --answers PATH --non-interactive`
and restart with `rer dev`. On an existing install use its saved owner email.
Setup writes `src/branding.json` and updates the button accent and readable
foreground in `public/rer-theme.css`. Set the practice name separately in
**Clinic → Clinic details**. That name appears on booking, forms, invoices
and other practice records. Setup applies the app identity to the local app,
including sign-in, the lobby and the patient portal. The marketing site has
its own copy and artwork in `src/site` and `public/site`.

## Public booking and client directory

Set these keys in [src/balm/customization.json](../src/balm/customization.json),
then restart the app. For production builds, set the file before building.

| Key | What to set |
| --- | --- |
| `publicBooking` | An object with `heading` and `introduction` strings for the open `/book` page. The existing patient matching, privacy and intake instructions still apply. |
| `clientReferenceLabel` | The label for one optional text field, up to 80 characters, on the staff client form, list and file. Choose a stable label for one business identifier. |

Use `null` for each customization you don't need. The reference is entered
in **Clients → Add a client** or **Edit details**, by the owner or staff with
reception access. Online bookings and move-ins start with a blank reference.
In **Clients**, search by name or, with reception access, by reference. The
owner can use **Download client directory CSV** to export the names and
reference from the same search. Treat the file as a private clinic record.
The download is audited and includes no clinical details. The reference is
also carried in a whole-installation `.rer` archive.

For the native command API, use `client.save` with `localReference`. Omit
the key to preserve its value on an update. Submit a blank value to clear
it. If you turn the field off, Balm hides saved values while retaining them
in the installation. Keep the meaning of a configured field stable, or
explicitly migrate its existing values before reusing the field.

## Booking rule

In **Clinic → Services**, set **Minimum booking notice (minutes)** on the
applicable service. Balm defaults to 120 minutes and uses the configured
value for the times it offers and when the patient submits a booking.
Staff can arrange an earlier visit from the schedule.

For an edition you intend to commit, review setup's changes to branding and
stage only the intended source. Regenerate `sources.lock.json` with
`node scripts/edition-authoring/cli.mjs lock` and run the same command with
`check` after changing an edition-owned file. Keep answers files, client
exports, runtime state and credentials out of Git.
