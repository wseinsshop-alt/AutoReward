#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
set -euo pipefail

service=rust404promo
data_dir=/var/lib/rust404promo
auth_file="$data_dir/Xauthority"
web_root=/usr/share/novnc
web_port=6080
vnc_port=15901
accent='' second='' bold='' red='' reset=''
if [[ -t 1 && -t 2 && ${TERM:-dumb} != dumb && ! -v NO_COLOR ]]; then
  accent=$'\033[1;31m' second=$'\033[1;33m'
  if [[ $TERM == *256color* || ${COLORTERM:-} == truecolor ]]; then
    accent=$'\033[38;5;209m' second=$'\033[38;5;222m'
  fi
  bold=$'\033[1m' red=$'\033[1;31m' reset=$'\033[0m'
fi

section() {
  printf '\n  %s◆%s  %s%s%s\n\n' "$accent" "$reset" "$bold" "$1" "$reset"
}

fail() {
  {
    printf '\n  %s×  Ошибка%s\n' "$red" "$reset"
    printf '  %s\n' "$@"
    printf '\n'
  } >&2
  exit 1
}

tiger=false
mode='Браузер через SSH'
case "$#:$*" in
  0:) ;;
  1:--tiger) tiger=true; mode='TigerVNC через SSH' ;;
  1:--help|1:-h) printf '%s\n' 'Использование: sudo bash vnc-login.sh [--tiger]'; exit 0 ;;
  *) fail 'Использование: sudo bash vnc-login.sh [--tiger]' ;;
esac

section 'AutoReward · Вход в Steam'
printf '  %s\n' "$mode"

[[ $EUID == 0 ]] || fail 'Запустите помощник через sudo bash.'
command -v x11vnc >/dev/null || fail 'Запустите install.sh, чтобы установить x11vnc.'
if [[ $tiger == false ]] && { ! command -v websockify >/dev/null || [[ ! -r $web_root/vnc.html ]]; }; then
  fail 'Сначала обновите AutoReward и запустите install.sh, чтобы установить noVNC.'
fi

service_group="$(id -gn "$service" 2>/dev/null)" ||
  fail "Системный пользователь $service не найден. Повторно запустите install.sh."

command -v xwininfo >/dev/null || fail 'Обновите установку: необходим пакет x11-utils.'
umask 077
exec 9>/run/rust404promo-login.lock
flock -n 9 || fail 'Сеанс входа уже запущен. Закройте предыдущий сеанс в SSH через Ctrl+C.'
exec 10>/run/h1reward-login.lock
flock -n 10 || fail 'Закройте ручной сеанс H1Reward перед входом в AutoReward.'
exec 7>/run/reward-install.lock
flock -sn 7 || fail 'Дождитесь завершения установки или обновления.'
systemctl is-active --quiet "$service.service" ||
  fail 'Служба AutoReward не запущена.' "sudo systemctl restart $service && journalctl -u $service -n 30 --no-pager"

manual_started=false
marker_tmp=''
session_dir="$(mktemp -d)"
vnc_pid=''
web_pid=''
# Called indirectly by the EXIT trap.
# shellcheck disable=SC2329
cleanup() {
  trap '' HUP INT TERM PIPE
  local pid i
  # Revoke first, even if a transport refuses to exit. Give Playwright time
  # to flush the persistent profile before systemd stops the whole cgroup.
  if [[ $manual_started == true ]]; then
    rm -f /run/rust404promo-manual
  fi
  for pid in "$web_pid" "$vnc_pid"; do
    if [[ -n $pid ]]; then
      kill "$pid" 2>/dev/null || true
    fi
  done
  for pid in "$web_pid" "$vnc_pid"; do
    if [[ -n $pid ]]; then
      for ((i=0; i<30; i++)); do
        kill -0 "$pid" 2>/dev/null || break
        sleep 0.1
      done
      kill -KILL "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
    fi
  done
  rm -rf -- "$session_dir"
  if [[ -n $marker_tmp ]]; then rm -f -- "$marker_tmp"; fi
  if [[ $manual_started == true ]]; then
    for ((i=0; i<10; i++)); do
      timeout 2 systemctl is-active --quiet "$service.service" || break
      sleep 1
    done
    timeout 5 systemctl --no-block restart "$service.service" || printf '%s\n' 'Проверьте журнал rust404promo.' >&2
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

chmod 0711 "$session_dir"
install -d -m 0700 -o "$service" -g "$service_group" "$session_dir/auth"
password_file="$session_dir/auth/passwd"
session_auth_file="$session_dir/auth/Xauthority"
vnc_log="$session_dir/x11vnc.log"
web_log="$session_dir/websockify.log"

section '1/3 · Временный пароль'
printf '  %s\n' 'Придумайте пароль из 8 латинских букв и цифр.' \
  'Введите его дважды. На вопрос Write password нажмите Enter.'
runuser -u "$service" -- x11vnc -storepasswd "$password_file" || fail 'Временный пароль не создан.'
[[ -s $password_file ]] || fail 'Временный пароль не создан.'

section '2/3 · Запуск подключения'
printf '  %s\n' 'Дождитесь сообщения «Подключение готово».'
manual_started=true
owner=$BASHPID
read -r owner_stat < "/proc/$owner/stat"
read -ra owner_fields <<< "${owner_stat##*) }"
[[ ${owner_fields[19]:-} =~ ^[0-9]+$ ]] || fail 'Не удалось определить время запуска сеанса.'
marker_tmp=$(mktemp /run/rust404promo-manual.XXXXXX)
printf '%s %s\n' "$owner" "${owner_fields[19]}" > "$marker_tmp"
chmod 0644 "$marker_tmp"
mv -f -- "$marker_tmp" /run/rust404promo-manual
marker_tmp=''
systemctl restart "$service.service" || fail 'Не удалось запустить ручной браузер. Проверьте journalctl -u rust404promo.'
display_ready=false
for ((i=0; i<30; i++)); do
  if [[ -s $auth_file ]] && timeout 2 runuser -u "$service" -- env DISPLAY=:99 XAUTHORITY="$auth_file" xwininfo -root >/dev/null 2>&1; then
    display_ready=true
    break
  fi
  sleep 1
done
if [[ $display_ready != true ]]; then
  journalctl -u "$service.service" -n 25 --no-pager >&2 || true
  fail 'Xvfb не подготовил экран. Последние записи службы приведены выше.'
fi
install -m 0600 -o "$service" -g "$service_group" -- "$auth_file" "$session_auth_file" ||
  fail 'Не удалось подготовить файл авторизации X11.'
setpriv --pdeathsig TERM runuser -u "$service" -- env DISPLAY=:99 XAUTHORITY="$session_auth_file" \
  x11vnc -norc -display :99 -auth "$session_auth_file" \
  -localhost -listen 127.0.0.1 -no6 -rfbport "$vnc_port" -rfbauth "$password_file" \
  -forever -noshm >"$vnc_log" 2>&1 9>&- 10>&- 7>&- &
vnc_pid=$!
pids=("$vnc_pid")
logs=("$vnc_log")

if [[ $tiger == false ]]; then
  setpriv --pdeathsig TERM runuser -u "$service" -- websockify --web="$web_root" \
    "127.0.0.1:$web_port" "127.0.0.1:$vnc_port" >"$web_log" 2>&1 9>&- 10>&- 7>&- &
  web_pid=$!
  pids+=("$web_pid")
  logs+=("$web_log")
fi

ready=false
for ((i = 0; i < 150; i++)); do
  for pid in "${pids[@]}"; do
    kill -0 "$pid" 2>/dev/null || break 2
  done
  if grep -Fqx "PORT=$vnc_port" "$vnc_log" &&
     { [[ $tiger == true ]] ||
       curl --noproxy '*' -fsS --max-time 1 -o /dev/null "http://127.0.0.1:$web_port/vnc.html" 2>/dev/null; }; then
    ready=true
    break
  fi
  sleep 0.1
done
if [[ $ready == false ]]; then
  tail -n 20 "${logs[@]}" >&2
  fail 'Не удалось открыть сеанс входа. Проверьте сообщения выше.'
fi

section '3/3 · Подключение готово'
if [[ $tiger == true ]]; then
  printf '  В TigerVNC на своём компьютере введите адрес с двумя двоеточиями\n\n'
  printf '    %s127.0.0.1::15900%s\n' "$second" "$reset"
else
  printf '  Откройте адрес в браузере на своём компьютере\n\n'
  printf '    %shttp://127.0.0.1:16080/vnc.html?autoconnect=1&resize=scale%s\n' "$second" "$reset"
fi
printf '\n  %s\n' 'Для подключения используйте временный пароль. Оставьте окно SSH открытым.' \
  'Первое подключение ожидается 10 минут. После отключения есть 60 секунд на возврат.' \
  'Лимит сеанса — 2 часа. Чтобы завершить вход сразу, нажмите Ctrl+C.'
printf '\n'

# Both TigerVNC and websockify end up on the same IPv4 loopback listener.
# Count ESTABLISHED server sockets only. HTTP requests for vnc.html, the
# listener itself and TIME_WAIT must not start or prolong a viewing session.
watch_viewers() {
  local port pid rc deadline updated connected=false limit=$((SECONDS + 7200))
  printf -v port '%04X' "$vnc_port"
  deadline=$((SECONDS + 600))
  while :; do
    for pid in "${pids[@]}"; do
      kill -0 "$pid" 2>/dev/null || return 1
    done
    [[ -f /run/rust404promo-manual ]] || return 0
    (( SECONDS < limit )) || return 0
    updated=$(stat -c %Y /run/rust404promo-manual) || return 1
    (( EPOCHSECONDS - updated < 300 )) || return 0
    touch -c /run/rust404promo-manual || return 1
    if awk -v addr="0100007F:$port" '
      $2 == addr && $4 == "01" { found=1 }
      END { if (!found) exit 1 }
    ' /proc/net/tcp; then
      connected=true
    else
      if [[ $connected == true ]]; then
        connected=false
        deadline=$((SECONDS + 60))
        printf '%s\n' 'Просмотр отключён. На переподключение есть 60 секунд.'
      fi
      if (( SECONDS >= deadline )); then
        return 0
      fi
    fi
    # Timed read distinguishes terminal EOF from an idle SSH connection.
    if IFS= read -r -t 1 _; then
      continue
    else
      rc=$?
      (( rc > 128 )) || return 0
    fi
  done
}

if watch_viewers; then
  printf '%s\n' 'Ручной вход завершён. Возврат к расписанию.'
else
  tail -n 8 "${logs[@]}" >&2
  fail 'Сеанс входа завершился. Чтобы подключиться снова, повторите команду SSH.'
fi
