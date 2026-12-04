# Balm: agent instructions

Balm is a Run Edit Run seed at just-every/run-balm with the run site run-balm.com.
Run commands from the seed root. In a package-pinned seed, `rer VERB` means
`npx -y --cache .rer-home/npm @runeditrun/rer@PIN VERB`, where `PIN` is the
exact `@runeditrun/rer` version in `package.json`.

## Launch for review

Run `rer dev` for a local look. It sets up a fresh checkout on its own.
Share the ready address and keep `RER_OPEN`, a sign-in credential, private to
the owner. Stop with `rer dev --stop` before building or verifying.

## Set up for a company

Run `rer install`, then `rer setup --answers PATH --non-interactive` with
a private mode-0600 JSON file keyed by `rer-setup.json`. Use the company's
approved details and owner mailbox. Keep answers, credentials and sign-in
links out of Git and logs. Use `rer dev` to check setup and sign-in locally.
Follow [bring-it-up](https://github.com/runeditrun/agent-harness/blob/main/skills/bring-it-up/SKILL.md)
for handover and owner approvals.

## Change, deploy and prove

Read `CONTRACT.md` and the seed notes below. Change the UI, rules, schema or
infrastructure to meet the company’s requirements. Run typecheck, the tests
your change touches and `rer build`. Exercise the affected journeys. CI runs
`rer verify`. Use the owner-approved account and settings for
`rer deploy`. After an authorized deployment, run `rer smoke` against that
environment and check the declared job and its cleanup. Use synthetic records
and local mail sinks during development. The owner handles provider sign-in
and payments.

Every private route and server function checks the native session and role
itself; a route guard is not enough. A lookup by a request-derived name uses
`Object.hasOwn`. Deploy secrets and mail settings go in a private mode-0600
`--env-file`, never in deploy.json or on a command line.

## Take an update

Follow [take-update](https://github.com/runeditrun/agent-harness/blob/main/skills/take-update/SKILL.md)
to merge the release tag and rehearse schema changes on restored data.
For a rer pin move, run `node /path/to/base/foundation/pin-move.mjs --to VERSION`
from the seed root. Review the reported migrations and run the door tests.
Regenerate the edition source lock after the last source or documentation change.

## Agent door and data

Keep the shared [agent door](https://github.com/runeditrun/base/blob/main/modules/agent-door/ADOPTING.md)
and its declared conformance journey current with the rer pin. Enforce live
authority, scoped grants and consent at the server. Require native human
approval when the door declares it. Preserve audit and erasure guarantees.

Keep applied migrations byte-for-byte and put schema changes in new numbered
files. Back up before destructive work and rehearse restore in an empty
destination. Use the product’s signed-in move-in flow to review and reconcile
incoming records. Keep exports private and follow
[backup-and-restore](https://github.com/runeditrun/agent-harness/blob/main/skills/backup-and-restore/SKILL.md).
List new Markdown in `docs/site.json` as a page or GitHub-only file.

<!-- The sections above are Base's, regenerated from Base's foundation/template/AGENTS.md. Everything below is this seed's own and is kept as it is. -->

## Work on Balm

Read [README.md](README.md), [ACCEPTANCE.md](ACCEPTANCE.md), and [CONTRACT.md](CONTRACT.md).
Product HTTP doors are in `src/balm/http.ts`, commands in `src/balm/domain/`, and
screens in `src/balm/ui/`. Keep the deploy, project, edition, Worker, D1, and
package identities stable. D1 migrations are append-only in `migrations/core/`.

The owner chooses Hosting and patient mode in Clinic settings and records the
hosting and BAA evidence for real patients. Booking creation answers 409 until
a mode permits it. The owner enrolls their own authenticator at Staff security.
Agents leave enrollment to the owner. Balm has no email-only reset.

Use `BALM_INSTALL_PATIENT_MODE=demo` on a new install to rehearse public booking
and intake with synthetic patients. This setting permits synthetic bookings
through `/book`. The owner controls patient mode and in-app patient creation.
`rer demo` has its own data and booking mode. Review the owner steps and company
answers in [README.md](README.md) and [ONBOARDING.md](ONBOARDING.md).

Every write rechecks live authority in the same D1 batch. Native human sessions
approve agent preparations. Keep treatment notes and intake answers out of
agent context and reception views. Audit every clinical read and keep
`bm_audit` append-only and free of client personal details.

Use `pnpm run test:balm` and `pnpm run test:archive` for changed product and
archive flows. Use `pnpm run typecheck` for source changes. Keep the suite within
`test-budget.json` and use real application paths with fixtures at the provider
edge. Run Base's publication scan on the exact tree before a public push.

For adopted contract changes run `node scripts/contract-docs.mjs write CLAUSE`
with the affected clause IDs, then `node scripts/contract-docs.mjs check`.
`CONTRACT.md` is the source for the acceptance and claim projections.
Lander-Regenerate: node scripts/edition-authoring/cli.mjs lock
Run `node scripts/edition-authoring/cli.mjs check` after regenerating the lock.
