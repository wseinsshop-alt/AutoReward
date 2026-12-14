#!/usr/bin/env bash
# WorkingDirectory is the service's private data directory.
set -euo pipefail
paired=false
if [[ -f /opt/h1reward/current/slot.cjs && -f browser-profile/Default/Preferences && ! -f login.enabled ]]; then
  paired=true
fi
if [[ ( -f eco.enabled || $paired == true ) && ${PROMO_TEST_MODE:-0} != 1 ]]; then
  export REWARD_ECO=1
  exec "$@"
fi
export REWARD_ECO=0
exec xvfb-run -n 99 -f "$PWD/Xauthority" -s "-screen 0 1280x900x24 -nolisten tcp" "$@"
