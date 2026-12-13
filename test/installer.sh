#!/usr/bin/env bash
# Run with bash from any directory. The preview must not contact a server.
set -euo pipefail
cd "$(dirname "$0")/.."
export NO_COLOR=1
bash -n install.sh
help=$(bash install.sh --help)
[[ $help == *--preview* ]]
preview=$(COLUMNS=80 bash install.sh --preview)
[[ $preview == *'ПРЕДПРОСМОТР'* && $preview == *'AutoReward'* ]]
[[ $preview == *'04/04'* && $preview == *'journalctl -u rust404promo '* ]]
[[ $preview != *$'\033'* ]]
bash -n vnc-login.sh
[[ $preview == *'03:01  →  03:03'* && $preview == *'16080:127.0.0.1:6080'* ]]
compact=$(COLUMNS=28 bash install.sh --preview)
[[ $compact != *'█'* && $compact == *'AutoReward'* ]]
if bash install.sh --preview --invalid >/dev/null 2>&1; then exit 1; fi
echo 'AutoReward · проверка установщика пройдена'
