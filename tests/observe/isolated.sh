set -eu
test "$(id -u)" != 0
ulimit -u 768
export BALM_UI_SCREENSHOTS="$OUT/shots"
export NODE_OPTIONS="--import=$DRIVER/load.mjs"
status=0
python3 ../driver/watch.py >"$OUT/private" 2>&1 || status=$?
unset NODE_OPTIONS
echo "Clean start exit $status"
grep -E '^OWN-001(: cached|: clean-checkout| clean start passed at )' "$OUT/private" || :
if [ "$status" -ne 0 ]; then
  grep -Eo '([a-zA-Z]+Error|ERR_[A-Z_]+|[a-zA-Z0-9_-]+\.mjs:[0-9]+:[0-9]+|ENOSPC|ECONNREFUSED|ENOENT|EACCES)' "$OUT/private" | tail -35
fi
node ../driver/summary.mjs
test "$status" = 0
