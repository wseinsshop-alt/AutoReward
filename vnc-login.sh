#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
set -euo pipefail

service=rust404promo
data_dir=/var/lib/rust404promo
auth_file="$data_dir/Xauthority"

if [[ $EUID != 0 ]]; then
  printf 'Запусти через sudo bash vnc-login.sh.\n' >&2
  exit 1
fi

if ! systemctl is-active --quiet "$service.service" || [[ ! -s $auth_file ]]; then
  printf 'Графический сеанс ещё не готов. Проверь journalctl -u %s -n 30 --no-pager.\n' "$service" >&2
  exit 1
fi

password_dir="$(mktemp -d)"
trap 'rm -f -- "$password_dir/passwd"; rmdir -- "$password_dir"' EXIT
chown "$service" "$password_dir"
password_file="$password_dir/passwd"

printf 'Задай временный пароль VNC. Он нужен только для этого подключения.\n'
runuser -u "$service" -- x11vnc -storepasswd "$password_file"
[[ -s $password_file ]] || exit 1

printf '\nАдрес TigerVNC через SSH-туннель: 127.0.0.1::15900\n'
printf 'После входа в браузер закрой TigerVNC и останови доступ через Ctrl+C.\n\n'
runuser -u "$service" -- x11vnc -display :99 -auth "$auth_file" \
  -localhost -listen 127.0.0.1 -rfbport 5900 -rfbauth "$password_file" -forever -noshm
