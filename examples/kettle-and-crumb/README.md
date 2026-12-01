# Kettle & Crumb

Kettle & Crumb is a fictional independent bakery in Auckland that supplies
40 cafés. It uses this example for scheduling wholesale pickups and keeping
a weekly production forecast per café. Use synthetic data. Balm still has
US clinic terminology, patient forms and USD billing. This example exercises
scheduling and client administration, and leaves bakery billing and New
Zealand localisation for a separate adaptation.

## Set up a fresh example

From the Balm source checkout, create a separate worktree and apply the
example files there:

```sh
git worktree add --detach ../kettle-and-crumb HEAD
cd ../kettle-and-crumb
cp examples/kettle-and-crumb/client-fields.json src/balm/client-fields.json
git apply examples/kettle-and-crumb/theme.patch
rer install
umask 077
mkdir -p .rer/local
install -m 600 examples/kettle-and-crumb/setup.example.json .rer/local/kettle-and-crumb.json
rer setup --answers .rer/local/kettle-and-crumb.json --non-interactive
rer dev
```

Setup writes the app name and installer colour. The theme patch sets the live
booking page's accent, links and focus indicator. Keep the resulting branding,
theme and field definition in your business commits for later upgrades and
restores. After setup, use `git status --short` to review the changed source
files. Stage your adaptation, regenerate the source lock with
`node scripts/edition-authoring/cli.mjs lock`, stage the regenerated lock, and
run `node scripts/edition-authoring/cli.mjs check` before committing.

## Enter the bakery's settings

1. Finish owner setup. On **Your clinic’s time zone**, enter **Kettle &
   Crumb** as the clinic name and select **Pacific/Auckland**. In **Clinic →
   Hosting and patient mode → Change patient mode**, select **Demo: synthetic
   data only**, enter a reason, and confirm the change.
2. Add one practitioner named **Wholesale pickup desk**. Give the desk weekday
   hours of 07:00–11:00. Add a 15-minute **Collect a wholesale bread order**
   service with zero price, since the bakery invoices outside this app.
   The public `/book` service and staff options use this customer-facing
   wording.
3. In **Clinic → Concurrent patients**, set the desk
   capacity and service capacity to **2**, then enable **Let patients book
   this service online at times with a place left** on that service. One
   counter can serve two prepaid pickups per slot. Check online that a
   slot survives one booking and disappears after the second.
4. In **Clients**, add café contacts such as Rimu Café and Totara Coffee with
   weekly forecasts of **80** and **45** loaves. Search for **80** on that same
   page. Amounts are whole numbers; a blank field means the forecast is
   unknown and zero is a recorded forecast.

## Hand off the desk and rehearse recovery

Add an active **Reception** staff member with a synthetic email such as
`desk@kettle-and-crumb.example`. Follow [the second-account walkthrough](../../docs/ACCESS-MATRIX.md#check-a-second-account-locally).
Reception can edit forecasts and schedule pickups. The owner controls
staff, service capacity and appointment settings.

Follow [Back up and restore](../../docs/backup.md#restore) in a fresh worktree
at your recorded business commit. After restore, confirm both café
forecasts, the Auckland time zone, service capacity and reception role.
Sign in again with both accounts and check the same access boundaries.
For a seed update, follow [Maintain an adapted Balm checkout](../../docs/adapting-balm.md).
