set -euo pipefail
echo "Node $(node -v), pnpm $(pnpm -v)"
strace --version
base=c4adcf0a12743c31f429782cf729096f36994837
git init -q ../base
git -C ../base fetch -q --no-recurse-submodules --depth=1 --no-tags https://github.com/runeditrun/base.git "$base"
git -C ../base checkout -q --detach FETCH_HEAD
test "$(git -C ../base rev-parse HEAD)" = "$base"
echo "Base $base"
tarball=$(node ../base/scripts/rer-package.mjs --out "$PWD/..")
sha256sum "$tarball"
tar -xzf "$tarball" -C ..
cmp ../package/cli/owner-entry-probe.mjs ../base/cli/owner-entry-probe.mjs
cmp ../package/cli/owner-loopback.mjs ../base/cli/owner-loopback.mjs
git init -q
git apply tests/owner-proof/measure.patch
node tests/owner-proof/pair.mjs "$tarball"
git add -f .
node scripts/edition-authoring/cli.mjs lock >/dev/null
git add sources.lock.json
git -c user.name=Test -c user.email=test@example.invalid commit -qm 'Disposable browser measurement'
git show -s --format='Scratch %H tree %T'
node scripts/edition-authoring/cli.mjs check >/dev/null
pnpm install --frozen-lockfile --offline
diff -qr ../package node_modules/@runeditrun/rer
pnpm run deps
pnpm exec playwright install --with-deps webkit
pnpm exec playwright --version
git diff --exit-code --quiet
