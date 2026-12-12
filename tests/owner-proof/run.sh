set -euo pipefail
test "$(id -u)" != 0
ulimit -u 768
export BALM_UI_SCREENSHOTS="$PROOF/screens"
export NODE_OPTIONS="--import=$PWD/tests/owner-proof/modules.mjs"
# Do not stream errors containing private links, cookies or patient paths.
result=0
python3 tests/owner-proof/watch.py >"$PROOF/output" 2>&1 || result=$?
unset NODE_OPTIONS
echo "OWN-001 exit $result"
grep -E '^(OWN-001: cached|OWN-001: clean-checkout|OWN-001 clean start passed at )' "$PROOF/output" || :
if [ "$result" != 0 ]; then
  python3 tests/owner-proof/diagnostics.py
fi
node tests/owner-proof/results.mjs
test "$result" = 0
