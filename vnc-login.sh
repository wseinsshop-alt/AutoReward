#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
set -euo pipefail

service=rust404promo
data_dir=/var/lib/rust404promo
auth_file="$data_dir/Xauthority"
web_root=/usr/share/novnc
web_port=6080
vnc_port=15901

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

tiger=false
case "$#:$*" in
  0:) ;;
  1:--tiger) tiger=true ;;
  1:--help|1:-h) printf '%s\n' 'Использование: sudo bash vnc-login.sh [--tiger]'; exit 0 ;;
  *) fail 'Использование: sudo bash vnc-login.sh [--tiger]' ;;
esac

[[ $EUID == 0 ]] || fail 'Запусти помощник через sudo bash.'
command -v x11vnc >/dev/null || fail 'Запусти install.sh, чтобы установить x11vnc.'
if [[ $tiger == false ]] && { ! command -v websockify >/dev/null || [[ ! -r $web_root/vnc.html ]]; }; then
  fail 'Сначала обнови AutoReward и запусти install.sh, чтобы установить noVNC.'
fi

if ! systemctl is-active --quiet "$service.service" || [[ ! -s $auth_file ]]; then
  fail "Графический сеанс ещё не готов. Проверь: journalctl -u $service -n 30 --no-pager"
fi

umask 077
exec 9>/run/rust404promo-login.lock
flock -n 9 || fail 'Сеанс входа уже запущен. Закрой предыдущий сеанс в SSH через Ctrl+C.'

session_dir="$(mktemp -d)"
vnc_pid=''
web_pid=''
cleanup() {
  local pid
  for pid in "$web_pid" "$vnc_pid"; do
    if [[ -n $pid ]]; then
      kill "$pid" 2>/dev/null || true
    fi
  done
  for pid in "$web_pid" "$vnc_pid"; do
    if [[ -n $pid ]]; then
      wait "$pid" 2>/dev/null || true
    fi
  done
  rm -rf -- "$session_dir"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

chmod 0711 "$session_dir"
install -d -m 0700 -o "$service" "$session_dir/auth"
password_file="$session_dir/auth/passwd"
vnc_log="$session_dir/x11vnc.log"
web_log="$session_dir/websockify.log"

printf 'Введи временный пароль из 8 латинских букв и цифр дважды. На вопрос Write password нажми Enter.\n'
runuser -u "$service" -- x11vnc -storepasswd "$password_file" || fail 'Временный пароль не создан.'
[[ -s $password_file ]] || fail 'Временный пароль не создан.'

runuser -u "$service" -- x11vnc -norc -display :99 -auth "$auth_file" \
  -localhost -listen 127.0.0.1 -no6 -rfbport "$vnc_port" -rfbauth "$password_file" \
  -forever -noshm >"$vnc_log" 2>&1 9>&- &
vnc_pid=$!
pids=("$vnc_pid")
logs=("$vnc_log")

if [[ $tiger == false ]]; then
  runuser -u "$service" -- websockify --web="$web_root" \
    "127.0.0.1:$web_port" "127.0.0.1:$vnc_port" >"$web_log" 2>&1 9>&- &
  web_pid=$!
  pids+=("$web_pid")
  logs+=("$web_log")
fi

ready=false
for ((i = 0; i < 50; i++)); do
  if ! kill -0 "${pids[@]}" 2>/dev/null; then
    break
  fi
  if grep -Fqx "PORT=$vnc_port" "$vnc_log" &&
     { [[ $tiger == true ]] ||
       curl --noproxy '*' -fsS --max-time 1 -o /dev/null "http://127.0.0.1:$web_port/vnc.html" 2>/dev/null; }; then
    ready=true
    break
  fi
  sleep 0.1
done
if [[ $ready == false ]]; then
  tail -n 8 "${logs[@]}" >&2
  fail 'Не удалось открыть сеанс входа. Проверь сообщения выше.'
fi

if [[ $tiger == true ]]; then
  printf '\nВведи в TigerVNC на своём компьютере\n  127.0.0.1::15900\n'
else
  printf '\nОткрой в браузере на своём компьютере\n'
  printf '  http://127.0.0.1:16080/vnc.html?autoconnect=1&resize=scale\n'
fi
printf 'Введи временный пароль. После входа в Steam закрой просмотр и нажми здесь Ctrl+C.\n\n'

wait -n "${pids[@]}" || true
tail -n 8 "${logs[@]}" >&2
fail 'Сеанс входа завершился. Чтобы подключиться снова, повтори команду SSH.'
