#!/data/data/com.termux/files/usr/bin/bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRIPT="$ROOT/huawei_node.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

bash -n "$SCRIPT"
HOME="$TMP" GISELLE_ALLOW_NON_TERMUX=1 bash "$SCRIPT" help >/dev/null
HOME="$TMP" GISELLE_ALLOW_NON_TERMUX=1 bash "$SCRIPT" config >/dev/null
CONFIG="$TMP/.config/giselle/huawei-node.env"
test -f "$CONFIG"
mode="$(stat -c '%a' "$CONFIG")"
test "$mode" = '600'

mkdir -p "$TMP/bin"
cat > "$TMP/bin/am" <<'STUB'
#!/bin/sh
printf '%s\n' "$*" >> "$GISELLE_AM_CAPTURE"
exit 0
STUB
chmod +x "$TMP/bin/am"
export GISELLE_AM_CAPTURE="$TMP/am-args.txt"
HOME="$TMP" PATH="$TMP/bin:$PATH" GISELLE_ALLOW_NON_TERMUX=1 \
  bash "$SCRIPT" dial --sim movitel --number '+258 84-123-4567' --confirm --mode chooser \
  > "$TMP/dial-output.txt"
grep -q 'android.intent.action.DIAL' "$TMP/am-args.txt"
grep -q 'com.android.phone.extra.slot 0' "$TMP/am-args.txt"
grep -q 'SIM Movitel (SIM 1)' "$TMP/dial-output.txt"

if HOME="$TMP" GISELLE_ALLOW_NON_TERMUX=1 bash "$SCRIPT" dial --sim movitel --number 123456 --mode chooser >/dev/null 2>&1; then
  echo 'dial without --confirm unexpectedly succeeded' >&2
  exit 1
fi
if HOME="$TMP" GISELLE_ALLOW_NON_TERMUX=1 bash "$SCRIPT" dial --sim unknown --number 123456 --confirm >/dev/null 2>&1; then
  echo 'invalid SIM unexpectedly succeeded' >&2
  exit 1
fi
if HOME="$TMP" GISELLE_ALLOW_NON_TERMUX=1 bash "$SCRIPT" dial --sim tmcel --number 'abc' --confirm >/dev/null 2>&1; then
  echo 'invalid phone number unexpectedly succeeded' >&2
  exit 1
fi

# The optional 3-second cloud poller must enforce approvals and at-most-once
# handling without ever making a real HTTP request or touching Android.
mkdir -p "$TMP/bridge-bin" "$TMP/bridge-home"
cat > "$TMP/bridge-bin/curl" <<'STUB'
#!/bin/bash
set -e
url="${@: -1}"
data=''
while (($#)); do
  if [[ "$1" == --data ]]; then data="${2:-}"; shift 2; else shift; fi
done
if [[ "$url" == *'/api/v1/hardware/commands/next?'* ]]; then
  printf '%s\n200' "$GISELLE_TEST_COMMAND"
elif [[ "$url" == *'/api/v1/hardware/commands/'*/result ]]; then
  printf '%s' "$data" > "$GISELLE_RESULT_CAPTURE"
  printf '\n200'
else
  printf 'unexpected URL' >&2
  exit 2
fi
STUB
cat > "$TMP/bridge-bin/input" <<'STUB'
#!/bin/sh
printf '%s\n' "$*" >> "$GISELLE_INPUT_CAPTURE"
STUB
chmod +x "$TMP/bridge-bin/curl" "$TMP/bridge-bin/input"
export GISELLE_ALLOW_NON_TERMUX=1
export GISELLE_HOME="$TMP/bridge-home"
export GISELLE_API_URL='https://space.example'
export GISELLE_HARDWARE_TOKEN='h123456789012345678901234567890'
export GISELLE_ALLOW_REMOTE_TAPS=1
export GISELLE_INPUT_COMMAND="$TMP/bridge-bin/input"
export GISELLE_RESULT_CAPTURE="$TMP/bridge-result.json"
export GISELLE_INPUT_CAPTURE="$TMP/input-calls.txt"
export PATH="$TMP/bridge-bin:$PATH"
TAP_ID='0123456789abcdef0123456789abcdef'
export GISELLE_TEST_COMMAND="{\"command_id\":\"$TAP_ID\",\"action\":\"tap\",\"parameters\":{\"x\":120,\"y\":460},\"human_approved\":true}"
bash -c 'source "$1" help >/dev/null; poll_hardware_once' _ "$SCRIPT"
grep -qx 'tap 120 460' "$TMP/input-calls.txt"
grep -q '"success":true' "$TMP/bridge-result.json"
# Re-delivery is acknowledged as suppressed and never taps a second time.
bash -c 'source "$1" help >/dev/null; execute_hardware_command "$GISELLE_TEST_COMMAND"' _ "$SCRIPT"
test "$(wc -l < "$TMP/input-calls.txt")" -eq 1
grep -q 'duplicate command suppressed' "$TMP/bridge-result.json"

CALL_ID='abcdef0123456789abcdef0123456789'
export GISELLE_TEST_COMMAND="{\"command_id\":\"$CALL_ID\",\"action\":\"call\",\"parameters\":{\"number\":\"+258841234567\",\"sim\":\"movitel\"},\"human_approved\":true}"
export GISELLE_ALLOW_REMOTE_CALLS=0
export GISELLE_ALLOW_DIRECT_CALL=0
if command -v termux-telephony-call >/dev/null 2>&1; then
  echo 'test harness unexpectedly has a real Termux call tool' >&2
  exit 1
fi
bash -c 'source "$1" help >/dev/null; poll_hardware_once' _ "$SCRIPT"
grep -q 'call blocked' "$TMP/bridge-result.json"
echo 'Huawei node shell and cloud bridge tests passed'
