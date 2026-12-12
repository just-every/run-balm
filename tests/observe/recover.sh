set -euo pipefail
test "$GITHUB_REF" = refs/heads/sd/12326-balm
test "$GITHUB_SHA" = "$(git rev-parse HEAD)"
work=$(mktemp -d "$RUNNER_TEMP/restore.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
prior=9e2a0f217b6ec31cc810dbd89a1ea74f7c5d2b78
candidate=6d0091c05dae7fda0c9ffbaaf2ae19a33c01d007
git init -q "$work/old"
git -C "$work/old" fetch --no-tags --no-recurse-submodules --depth=1 https://github.com/just-every/run-balm.git "$prior" "$candidate"
git -C "$work/old" checkout -q --detach "$prior"
test "$(git -C "$work/old" rev-parse 'HEAD^{tree}')" = e1d864790c5968ff7721b85c933e74ca540c361b
mkdir "$work"/{next,empty}
for name in next empty; do
  git -C "$work/old" archive "$candidate" | tar xf - -C "$work/$name"
  ln -s "$PWD/node_modules" "$work/$name/node_modules"
done
export CLOUDFLARE_CF_FETCH_ENABLED=false
unset RER_JOB_POLICY RER_LOCAL_OPERATION RER_LOCAL_STATE_PATH
(cd "$work/old" && pnpm install --frozen-lockfile)
node tests/observe/restore.mjs "$work"
