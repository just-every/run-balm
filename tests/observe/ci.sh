#!/bin/bash
# Temporary topic measurement. The command under test archives the clean parent.
set -euo pipefail
test "$GITHUB_REF" = refs/heads/sd/12326-balm
test "$GITHUB_SHA" = "$(git rev-parse HEAD)"
parent=6d0091c05dae7fda0c9ffbaaf2ae19a33c01d007
work=$(mktemp -d "$RUNNER_TEMP/loopback.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
mkdir "$work"/{home,tmp,result}
cp -r tests/observe "$work/driver"
cp -a --reflink=auto "$RUNNER_TEMP/pnpm-store" "$work/store"
cp -a --reflink=auto "$PLAYWRIGHT_BROWSERS_PATH" "$work/browsers"
git init -q "$work/seed"
cd "$work/seed"
git fetch --no-tags --no-recurse-submodules --depth=1 https://github.com/just-every/run-balm.git "$parent"
git checkout -q --detach FETCH_HEAD
test "$(git rev-parse HEAD)" = "$parent"
git show -s --format='Clean candidate %H tree %T'
curl -fsSL --max-time 45 https://registry.npmjs.org/@runeditrun/rer/-/rer-0.2.245.tgz -o ../rer.tgz
echo '1905c2ca3d677c52d5f6ceefa21606157000e3594a2b8d324875519026c8e3ae  ../rer.tgz' | sha256sum -c -
tar xzf ../rer.tgz -C ..
clean=(env -i PATH="$(dirname "$(command -v node)"):/usr/local/bin:/usr/bin:/bin"
  HOME="$work/home" TMPDIR="$work/tmp" LANG=C.UTF-8 CI=true WRANGLER_SEND_METRICS=false
  PLAYWRIGHT_BROWSERS_PATH="$work/browsers" PLAYWRIGHT_SKIP_BROWSER_GC=1
  npm_config_store_dir="$work/store" OUT="$work/result" DRIVER="$work/driver")
"${clean[@]}" bash -euc '
  node -v
  pnpm -v
  strace --version
  node scripts/edition-authoring/cli.mjs check >/dev/null
  pnpm install --frozen-lockfile --offline
  pnpm run deps
  pnpm exec playwright install --with-deps webkit
  pnpm exec playwright --version
  diff -qr ../package node_modules/@runeditrun/rer
  ln -s "$PWD/node_modules" ../driver/node_modules
  cp tests/staff-second-step.mjs ../driver/
  node ../driver/instrument.mjs
'
test -z "$(git status --porcelain)"
sudo unshare --net --pid --fork --kill-child --mount-proc bash -ec '
  ip link set lo up
  ip -brief address
  test -z "$(ip route show default)"
  test -z "$(ip -6 route show default)"
  uid=$1 gid=$2
  shift 2
  exec setpriv --reuid="$uid" --regid="$gid" --clear-groups --no-new-privs "$@"
' -- "$(id -u)" "$(id -g)" "${clean[@]}" bash ../driver/isolated.sh
