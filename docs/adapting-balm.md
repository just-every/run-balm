# Maintain an adapted Balm checkout

Keep the commit you started from in your Git history. Put business-specific
source and configuration in small commits and keep a copy in your own Git
repository. A `.rer` archive protects database records. Keep the source revision,
any settings outside the database and any integration secrets in their own
appropriate stores so you can rebuild the same installation.

## Add a local client quantity

Set `quantityLabel` in `src/balm/client-fields.json` to show an optional
whole-number field for the owner and reception. They can enter it on create
and edit, see it on the Clients list and search for an exact value. Existing
records start empty. A blank field clears a value, while omitting
`clientQuantity` from a `client.save` command preserves it. The database
column is `bm_clients.local_quantity` and travels in `rer export`.
Use a new migration if you need to change the meaning of previously recorded
values. The [Kettle & Crumb example](../examples/kettle-and-crumb/README.md)
uses it for a weekly production forecast.

## Rehearse a seed upgrade

Use the next Balm release tag and read its entry in [CHANGELOG.md](../CHANGELOG.md).
The commands below use `upstream` as the Balm remote. If your checkout still
points to Balm as `origin`, use `origin` in the fetch command and skip adding a
remote. Substitute your target tag for `v0.2.1`.

1. Commit your source changes and record the current commit with
   `git rev-parse HEAD`. Stop the running app and take a private local archive
   using [Back up and restore](backup.md). Record the archive's source revision
   so you can recover with precisely those migration files and that runner.
2. Rehearse the merge in a separate Git worktree with no installation state:

   ```sh
   git remote add upstream https://github.com/just-every/run-balm.git
   git fetch upstream tag v0.2.1
   git worktree add --detach ../balm-upgrade HEAD
   cd ../balm-upgrade
   git merge --no-commit --no-ff v0.2.1
   git diff --name-only --diff-filter=U
   ```

3. Resolve shared source changes against both sides. Review the resolved
   `package.json` and `pnpm-lock.yaml` together and preserve your edition's
   branding and settings. Preserve all migration filenames and bytes already
   applied on either side. Compare newly added migrations by their full
   filenames and dependencies. If the same name was applied with different
   bytes, stop and reconcile the histories before updating an installation.
   Make any further schema changes in a new forward migration.
4. Stage the resolved source files. If `sources.lock.json` conflicts, stage
   either side as a starting point, then regenerate the lock from the full
   staged tree and check it:

   ```sh
   node scripts/edition-authoring/cli.mjs lock
   git add sources.lock.json
   node scripts/edition-authoring/cli.mjs check
   ```

5. In the rehearsal checkout run `rer install`, then try importing the local
   archive **before** running setup. If the newer checkout refuses the archive,
   follow the [schema mismatch recovery](backup.md#restore) on the recorded
   source revision first. Follow the restore walkthrough through setup with the
   archived owner before starting dev. Check the owner and a narrower staff role, the parts
   of the app you changed, and the exported records. Run the focused tests and
   `rer verify`. When updating the runner, check both the owner link and
   `rer dev --as` for a real invited staff account. The local app and the
   runner need to agree on how the scoped staff link is redeemed. Keep the
   original checkout and archive available until those checks pass.

Once the rehearsal passes, commit the merge in that worktree and record its
commit with `git rev-parse HEAD`. Switch back to the business checkout, then
run the following with the recorded merge commit:

```sh
git merge --ff-only REVIEWED_MERGE_COMMIT
rer install
rer dev
```

The fast-forward is refused if the business branch moved after you started
the rehearsal. In that case, rehearse against the current branch tip.
Check that dev applied the forward migrations and repeat the application
checks. To go back after a schema change, restore the pre-upgrade archive
into an empty checkout of its recorded revision.

### Balm v0.2.0 to v0.2.1 rehearsal

The Kettle & Crumb branding, theme, client quantity migration and example
files merged cleanly. The release updated package and release metadata plus
demo sign-in behavior. A second rehearsal editing the heading of
`CHANGELOG.md` on both sides produced conflicts in the changelog and
`sources.lock.json`. Keep business release notes with your example, and
resolve the source conflict before regenerating the lock.
