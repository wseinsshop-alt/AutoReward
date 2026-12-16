#!/usr/bin/env bash
# WorkingDirectory is the service's private data directory.
set -euo pipefail

auth_file="$PWD/Xauthority"
# A previous root-run release could leave a root-owned cookie file behind.
# The service now runs as rust404promo, so remove only a stale file it cannot own.
if [[ -e "$auth_file" && ! -O "$auth_file" ]]; then
  rm -f -- "$auth_file"
fi
umask 0077

# Root's temporary VNC session marker overrides automatic eco mode.
if [[ -r /run/rust404promo-manual ]] && read -r owner < /run/rust404promo-manual &&
   [[ $owner =~ ^[1-9][0-9]*$ && -d /proc/$owner ]]; then
  export REWARD_MANUAL=1 REWARD_ECO=0
  exec xvfb-run -n 99 -f "$auth_file" -s "-screen 0 1280x900x24 -nolisten tcp" "$@"
fi
unset REWARD_MANUAL
paired=false
if [[ -f /opt/h1reward/current/slot.cjs && -f browser-profile/Default/Preferences && ! -f login.enabled ]]; then
  paired=true
fi
if [[ ( -f eco.enabled || $paired == true ) && ${PROMO_TEST_MODE:-0} != 1 ]]; then
  export REWARD_ECO=1
  exec "$@"
fi
export REWARD_ECO=0
exec xvfb-run -n 99 -f "$auth_file" -s "-screen 0 1280x900x24 -nolisten tcp" "$@"
