# Adapt Balm for your business

Start in a separate checkout or worktree. Follow the [checkout launch](../README.md#run-it-on-your-computer) once to see the generic seed. Use a fresh checkout for the adaptation so its owner, branding and records are independent.

| Change | Where to make it |
| --- | --- |
| Installed app name and brand colour | Pass `APP_NAME` and `PRIMARY_COLOR` in a private setup answers file. Setup saves those source values in `src/branding.json` and uses them for the app lockup and sign-in presentation. Set the patient-facing clinic name separately in first run or **Clinic → Clinic details**. |
| Page colours | Edit the `--rer-accent`, `--rer-link` and `--rer-focus` tokens in `public/rer-theme.css` and use `public/fonts/fonts.css` for app hover and focus tokens if needed. Use a foreground with at least 4.5:1 contrast against the accent background. |
| Patient-facing booking text | Set `publicBooking.heading` and `publicBooking.introduction` in `src/balm/customization.json`. The live `/book` form reads plain text from this file. The separate run site is built from the seed's edition and run-site sources. |
| Client category | Set `clientCategory.label` and supply `choices` with stable `value` strings and display `label`s in `src/balm/customization.json`. Use distinct, short lowercase values such as `north-yard`, and keep those values stable if you rename a label. |
| Minimum online booking notice | In **Clinic → Services**, set **Minimum booking notice (minutes)** for each service. This setting controls which public times are offered and which submitted bookings are accepted. New generic services default to 120 minutes. |

To use a setup answers file, create the Git-ignored `.rer/answers/` directory
with mode 0700. Copy the example to `.rer/answers/custom.json`, set mode 0600 before adding private values, and run
`rer setup --answers PATH --non-interactive` before `rer dev`.
Use [local operations](../RUN-LOCALLY.md) for launcher and container recovery.

With a client category enabled, open **Clients → Add a client** or
**Edit details** as the owner or reception. The list displays the category
and filters by it inside the same staff role's existing client scope. Records
created online, imported or already present start **Unassigned**. Staff can
fill in the category later. If a choice is retired, its existing value stays
on the client file until staff change or clear it.

`rer export` carries category values in `bm_clients.client_category`, and
`rer import` restores them. Keep the same customization in the restored
checkout so it can display the saved labels. Keep the archive private and
follow the usual [backup and restore steps](../README.md#back-up-and-restore).

After checking the changes in the app, stop it with `rer dev --stop` and run
`pnpm run test:balm` and `pnpm run test:archive`. When the source changes are
final, refresh the edition source lock with `node scripts/edition-authoring/cli.mjs lock`
and check it with `node scripts/edition-authoring/cli.mjs check`. Commit the
adaptation locally before running `rer verify`, which includes a clean-checkout test.

The [Northwind Freight example](../examples/northwind-freight/README.md)
shows the files, settings and a synthetic walkthrough for one business.
