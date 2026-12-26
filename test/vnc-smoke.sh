#!/usr/bin/env bash
# Exercise the real PID marker, start.sh, Xvfb, Chromium and loopback VNC.
# No external site, account or systemd unit is used by this test.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT

# Build the same PID/start-time lease in a private fixture.
owner=$BASHPID
read -r owner_stat < "/proc/$owner/stat"
read -ra owner_fields <<< "${owner_stat##*) }"
printf '%s %s\n' "$owner" "${owner_fields[19]}" > "$tmp/manual"
[[ -s $tmp/manual ]]

sed -e "s@/run/rust404promo-manual@$tmp/manual@g" \
    -e "s@/opt/h1reward/current/slot.cjs@$tmp/peer@g" \
    "$root/start.sh" > "$tmp/start.sh"
export TEST_PLAYWRIGHT="$root/node_modules/playwright"
cd "$tmp"
touch eco.enabled peer

cat > check.sh <<'CHECK'
set -euo pipefail
[[ $REWARD_MANUAL == 1 && $REWARD_ECO == 0 && $DISPLAY == :99 ]]
[[ -s $XAUTHORITY ]]
xwininfo -root >/dev/null

node <<'NODE'
const { chromium } = require(process.env.TEST_PLAYWRIGHT);
(async () => {
  const browser = await chromium.launch({
    headless: false, executablePath: chromium.executablePath(), timeout: 20000,
  });
  try {
    const page = await browser.newPage();
    await page.goto('data:text/html,<title>Manual X11 smoke</title>');
    if (await page.title() !== 'Manual X11 smoke') throw Error('Unexpected page title');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
NODE

x11vnc -storepasswd test1234 "$PWD/vnc-pass" >/dev/null 2>&1
x11vnc -norc -display "$DISPLAY" -auth "$XAUTHORITY" \
  -localhost -listen 127.0.0.1 -no6 -rfbport 15901 \
  -rfbauth "$PWD/vnc-pass" -forever -noshm > vnc.log 2>&1 &
vnc_pid=$!
trap 'kill "$vnc_pid" 2>/dev/null || true; wait "$vnc_pid" 2>/dev/null || true' EXIT
ready=false
for ((i=0;i<100;i++)); do
  kill -0 "$vnc_pid" 2>/dev/null || break
  if grep -Fqx 'PORT=15901' vnc.log; then ready=true; break; fi
  sleep 0.1
done
if [[ $ready != true ]]; then cat vnc.log >&2; exit 1; fi
banner="$(timeout 5 bash -c 'head -c 12 < /dev/tcp/127.0.0.1/15901')"
[[ $banner == RFB* ]]
CHECK

timeout 90 bash "$tmp/start.sh" bash "$tmp/check.sh"

# A stalled but still live SSH owner must not re-enter manual mode.
touch -d '6 minutes ago' "$tmp/manual"
bash "$tmp/start.sh" bash -c '[[ $REWARD_ECO == 1 && ! -v REWARD_MANUAL ]]'
# Reject a legacy PID-only marker and a mismatched process identity.
printf '%s\n' "$owner" > "$tmp/manual"
bash "$tmp/start.sh" bash -c '[[ $REWARD_ECO == 1 && ! -v REWARD_MANUAL ]]'
printf '%s %s\n' "$owner" "$((owner_fields[19]+1))" > "$tmp/manual"
bash "$tmp/start.sh" bash -c '[[ $REWARD_ECO == 1 && ! -v REWARD_MANUAL ]]'
# Simulate session cleanup: normal eco mode must resume.
rm -f -- "$tmp/manual"
bash "$tmp/start.sh" bash -c '[[ $REWARD_ECO == 1 && ! -v REWARD_MANUAL ]]'
echo 'AutoReward · real Xvfb / Chromium / VNC smoke test passed'
