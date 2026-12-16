#!/usr/bin/env bash
# Run with bash from any directory. The preview must not contact a server.
set -euo pipefail
cd "$(dirname "$0")/.."
export NO_COLOR=1 LC_ALL=C.UTF-8
bash -n install.sh
grep -Fq 'flock -w 900 7' install.sh
grep -Fq 'executablePath: chromium.executablePath()' install.sh
grep -Fq 'web_port=6080' vnc-login.sh
grep -Fq 'vnc_port=15901' vnc-login.sh
grep -Fq 'xvfb-run -n 99' start.sh
help=$(bash install.sh --help)
[[ $help == *--preview* ]]
preview=$(COLUMNS=80 bash install.sh --preview)
[[ $preview == *'ПРЕДПРОСМОТР'* && $preview == *'AutoReward'* ]]
[[ $preview == *'04/04'* && $preview == *'journalctl -u rust404promo '* ]]
[[ $preview != *$'\033'* ]]
bash -n vnc-login.sh
bash -n start.sh
launcher="$PWD/start.sh"
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
(
  cd "$tmp"
  unset PROMO_TEST_MODE
  cat > xvfb-run <<'MOCK'
#!/bin/bash
echo "display=$REWARD_ECO"
MOCK
  chmod +x xvfb-run
  export PATH="$tmp:$PATH"
  [[ $(bash "$launcher" false) == display=0 ]]
  touch eco.enabled
  [[ $(bash "$launcher" bash -c 'echo "$REWARD_ECO"') == 1 ]]
  [[ $(PROMO_TEST_MODE=1 bash "$launcher" false) == display=0 ]]
)
[[ $preview == *'03:01  →  03:03'* && $preview == *'16080:127.0.0.1:6080'* ]]
compact=$(COLUMNS=28 bash install.sh --preview)
[[ $compact != *'█'* && $compact == *'AutoReward'* ]]
if bash install.sh --preview --invalid >/dev/null 2>&1; then exit 1; fi
[[ $preview == *'План установки'* && $preview == *'│'* && $preview != *'запущен'* ]]
[[ $compact == *'04/04'* && $compact != *'│'* ]]
# Keep copyable shell commands on one line even when the terminal wraps them.
while IFS= read -r line; do
  [[ $line == '  sudo '* || $line == '  ssh '* || ${#line} -le 28 ]]
done <<<"$compact"
echo 'AutoReward · проверка установщика пройдена'
