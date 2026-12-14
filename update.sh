#!/usr/bin/env bash
set -euo pipefail
[[ $EUID == 0 && -d /opt/rust404-promo/current ]] || exit 1
systemctl is-active --quiet rust404promo || exit 0
[[ ! -e /run/systemd/system/rust404promo.service.d/90-test.conf && ! -e /var/lib/rust404promo/login.enabled ]] || exit 0
exec 8>/run/reward-update.lock
flock 8
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
git clone -q --depth=1 --branch main https://github.com/wseinsshop-alt/AutoReward.git "$tmp/src"
cd "$tmp/src"
rev=$(git rev-parse HEAD)
marker=/opt/rust404-promo/updated-revision
[[ ! -f $marker || $(cat "$marker") != "$rev" ]] || exit 0
bash -n install.sh
/opt/rust404-node/bin/node --check index.cjs
printf '\n\n\n\nyes\n' | bash install.sh
echo "$rev" > "$marker"
