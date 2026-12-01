# Adapting Balm for a business

Balm fits an outpatient clinic or a company's contracted therapy practice. The
[Northwind Freight example](../examples/northwind-freight/README.md) shows how a
regional carrier can use it for occupational therapy appointments.
Start in a separate checkout for your edition, using the [local launch
instructions](../RUN-LOCALLY.md) to confirm the seed works first.

## Name and colour

Use `APP_NAME` and `PRIMARY_COLOR` in a private setup answers file with
`OWNER_EMAIL`. Stop dev, then run `rer setup --answers PATH --non-interactive`
and restart with `rer dev`. On an existing install use its saved owner email.
Setup writes `src/branding.json` and updates the button accent and readable
foreground in `public/rer-theme.css`. Adjust `--rer-link` and `--rer-focus` there if needed,
and verify colour contrast. Set the practice name separately in
**Clinic → Clinic details**. That name appears on booking, forms, invoices
and other practice records. Setup applies the app identity to the local app,
including sign-in, the lobby and the patient portal. The development launcher
appends **Dev** to the app name. The marketing site has its own copy and
artwork in `src/site` and `public/site`.

## Public booking and client directory

Set these keys in [src/balm/customization.json](../src/balm/customization.json),
then restart the app. For production builds, set the file before building.

| Key | What to set |
| --- | --- |
| `publicBooking` | An object with `heading` and `introduction` strings for the open `/book` page. This copy is displayed in English. The built-in Spanish booking page keeps its translated instructions. |
| `clientCategory` | A category label and a list of `choices` with stable `value` strings and display `label`s. Use a short value such as `north-yard` and keep it when the label changes. |
| `clientReferenceLabel` | The label for one optional text field, up to 80 characters, on the staff client form, list and file. Choose a stable label for one business identifier. |

Use `null` for each customization you don't need. The reference is entered
in **Clients → Add a client** or **Edit details**, by the owner or staff with
reception access. Online bookings and move-ins start with a blank reference.
In **Clients**, search by name or, as the owner or reception, by reference.
With a category configured, the owner or reception can assign it on the
same form. Staff can filter by category within their existing client scope.
Clients begin unassigned. Retired category values remain visible in files
until staff change or clear them.

The reference and category travel with the client in a whole-installation
`.rer` archive.
Use the same customization in the destination checkout to display it after
restore. See [Back up and restore](backup.md) for the archive workflow.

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
