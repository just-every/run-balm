#!/bin/bash
# Branch-only measurement. Neither the caller nor its installed rer is modified.
set -euo pipefail
test "$GITHUB_REF" = refs/heads/sd/balm-trace-12124-1
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
test -z "$(git status --porcelain)"
work=$(mktemp -d "$RUNNER_TEMP/owner-network.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
mkdir "$work"/{seed,base,home,results,tmp}
git archive HEAD | tar -x -C "$work/seed"
echo "Branch $GITHUB_SHA"
cp -a --reflink=auto "$RUNNER_TEMP/pnpm-store" "$work/store"
cp -a --reflink=auto "$PLAYWRIGHT_BROWSERS_PATH" "$work/browsers"
cd "$work/seed"
clean=(env -i "PATH=$(dirname "$(command -v node)"):/usr/local/bin:/usr/bin:/bin"
  HOME="$work/home" TMPDIR="$work/tmp" LANG=C.UTF-8 CI=true WRANGLER_SEND_METRICS=false
  PLAYWRIGHT_BROWSERS_PATH="$work/browsers" PLAYWRIGHT_SKIP_BROWSER_GC=1
  npm_config_store_dir="$work/store" PROOF="$work/results")
"${clean[@]}" bash tests/owner-proof/prepare.sh
# Run the real commands unprivileged. Only the new namespace's lo is up.
# The kernel destroys the entire PID namespace on exit, even detached workers.
sudo unshare --net --pid --fork --mount-proc --kill-child bash -ec '
  ip link set lo up
  ip -brief address
  test -z "$(ip route show default)"
  test -z "$(ip -6 route show default)"
  uid=$1 gid=$2
  shift 2
  exec setpriv --reuid="$uid" --regid="$gid" --clear-groups --no-new-privs "$@"
' -- "$(id -u)" "$(id -g)" "${clean[@]}" bash tests/owner-proof/run.sh
