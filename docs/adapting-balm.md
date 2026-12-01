# Maintain an adapted Balm checkout

Keep the commit you started from in your Git history. Put business-specific
source and configuration in small commits and keep a copy in your own Git
repository. A `.rer` archive protects database records. Keep the source revision,
any settings outside the database and any integration secrets in their own
appropriate stores so you can rebuild the same installation.

## Rehearse a seed upgrade

Use the next Balm release tag and read its entry in [CHANGELOG.md](../CHANGELOG.md).
The commands below use `upstream` as the Balm remote. If your checkout still
points to Balm as `origin`, use `origin` in the fetch command and skip adding a
remote. The example upgrades to `v0.2.1`; substitute your target tag.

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
   source revision first. Check the owner and a narrower staff role, the parts
   of the app you changed, and the exported records. Run the focused tests and
   `rer verify`. Keep the original checkout and archive available until those
   checks pass.

Use the reviewed merge in your business branch once the rehearsal passes.
When you next start your existing installation, check that its forward
migrations have applied and repeat the application checks. To go back after a
schema change, restore the pre-upgrade archive into an empty checkout of its
recorded revision.
