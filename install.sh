#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
set -euo pipefail

service=rust404promo
data_dir=/var/lib/rust404promo
node_dir=/opt/rust404-node
app_dir=/opt/rust404-promo
unit_path="/etc/systemd/system/$service.service"
test_override="/run/systemd/system/$service.service.d/90-test.conf"
source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

accent='' second='' bold='' green='' red='' reset=''
if [[ -t 1 && -t 2 && ${TERM:-dumb} != dumb && ! -v NO_COLOR ]]; then
  accent=$'\033[1;31m' second=$'\033[1;33m'
  if [[ $TERM == *256color* || ${COLORTERM:-} == truecolor ]]; then
    accent=$'\033[38;5;209m' second=$'\033[38;5;222m'
  fi
  bold=$'\033[1m' green=$'\033[1;32m' red=$'\033[1;31m' reset=$'\033[0m'
fi

phases=(
  'Пакеты Ubuntu и доступ к экрану'
  'Node.js 22'
  'Браузер и приложение'
  'Запуск по расписанию'
)

banner() {
  local width=${COLUMNS:-} size
  if [[ -z $width && -t 0 ]] && size=$(stty size 2>/dev/null); then width=${size##* }; fi
  width=${width:-80}
  printf '\n'
  if [[ $width =~ ^[0-9]{1,3}$ ]] && (( 10#$width >= 54 )); then
    printf '  %s%s %s%s%s\n' "$accent" '▄▀▀▄ █  █ ▀▀█▀▀ ▄▀▀▄' "$second" '█▀▀▄ █▀▀▀ █   █ ▄▀▀▄ █▀▀▄ █▀▀▄' "$reset"
    printf '  %s%s %s%s%s\n' "$accent" '█▄▄█ █  █   █   █  █' "$second" '█▄▄▀ █▀▀  █ █ █ █▄▄█ █▄▄▀ █  █' "$reset"
    printf '  %s%s %s%s%s\n' "$accent" '█  █ ▀▄▄▀   █   ▀▄▄▀' "$second" '█ ▀▄ █▄▄▄ ▀▄▀▄▀ █  █ █ ▀▄ █▄▄▀' "$reset"
    printf '\n'
  fi
  printf '  %sAutoReward%s  /  Промокод 404 Rust\n' "$bold" "$reset"
  printf '  %s%s%s  ·  Ubuntu 22.04 или 24.04  /  Chromium\n' "$second" "$1" "$reset"
}

section() {
  printf '\n  %s◆%s  %s%s%s\n\n' "$accent" "$reset" "$bold" "$1" "$reset"
}

stage() {
  local i total=${#phases[@]}
  printf '\n  %s' "$accent"
  for ((i=1; i<=total; i++)); do
    if (( i < $1 )); then printf '━'
    elif (( i == $1 )); then printf '●'
    else printf '·'; fi
  done
  printf '%s  %02d/%02d  %s%s%s\n' "$reset" "$1" "$total" "$bold" "${phases[$1-1]}" "$reset"
}

fail() {
  printf '\n  %s×%s  %s\n\n' "$red" "$reset" "$1" >&2
  exit 1
}

# Only package managers use this helper. Keep interactive prompts on the terminal.
task() {
  local label=$1 log code started=$SECONDS
  shift
  printf '         %s›%s  %s\n' "$second" "$reset" "$label"
  if [[ ${INSTALL_VERBOSE:-0} == 1 ]]; then
    "$@"
    return
  fi
  log=$(mktemp) || return 1
  if "$@" >"$log" 2>&1; then
    rm -f -- "$log"
    if (( SECONDS - started >= 5 )); then
      printf '         %s✓%s  %s с\n' "$green" "$reset" "$((SECONDS-started))"
    fi
  else
    code=$?
    printf '  %s×%s  %s (код %d)\n' "$red" "$reset" "$label" "$code" >&2
    tail -n 25 "$log" >&2
    rm -f -- "$log"
    return "$code"
  fi
}

commands() {
  section 'Управление на VPS'
  printf '  Статус    sudo systemctl status rust404promo --no-pager\n'
  printf '  Журнал    sudo journalctl -u rust404promo -n 30 -f\n\n'
}

next_steps() {
  section 'Вход через Steam'
  printf '  В терминале компьютера замените SERVER_IP адресом VPS.\n'
  printf '  Для другого пользователя замените root и добавьте sudo перед bash.\n'
  printf '\n  %sБраузер%s  ·  команда для компьютера\n\n' "$second" "$reset"
  printf '  ssh -t -o ExitOnForwardFailure=yes -L 127.0.0.1:16080:127.0.0.1:6080 root@SERVER_IP bash %s/current/vnc-login.sh\n' "$app_dir"
  printf '\n  Задайте временный пароль и откройте ссылку из терминала.\n'
  printf '  Войдите через Steam и вернитесь на страницу промокода.\n'
  printf '  Закройте просмотр и нажмите Ctrl+C в терминале подключения.\n'
  printf '\n  %sTigerVNC%s  ·  другой способ входа\n\n' "$second" "$reset"
  printf '  ssh -t -o ExitOnForwardFailure=yes -L 127.0.0.1:15900:127.0.0.1:15901 root@SERVER_IP bash %s/current/vnc-login.sh --tiger\n' "$app_dir"
  commands
}

done_message() {
  printf '         %s✓%s  %s\n' "$green" "$reset" "$1"
}

prompt() {
  local answer
  printf '  %s  %s[%s]%s  ›  ' "$1" "$second" "$2" "$reset" >&2
  IFS= read -r answer || fail 'Ввод прерван.'
  answer="${answer%$'\r'}"
  answer="${answer:-$2}"
  if [[ ! -t 0 ]]; then
    printf '%s\n' "$answer" >&2
  fi
  printf '%s' "$answer"
}

schedule_summary() {
  local i minute_of_day
  printf '\n  %s%s%s  ·  %s  ·  окно %s мин.  ·  шаг %s мин.\n' "$second" "$time" "$reset" "$zone" "$window" "$interval"
  printf '  Проверки  '
  for ((i=0; i<10#$window; i+=10#$interval)); do
    if (( i >= 5 * 10#$interval )); then printf '  …'; break; fi
    minute_of_day=$(( (10#${time%:*} * 60 + 10#${time#*:} + i) % 1440 ))
    if (( i > 0 )); then printf '  →  '; fi
    printf '%02d:%02d' "$((minute_of_day/60))" "$((minute_of_day%60))"
  done
  printf '\n'
}

case "${1:-}" in
  --preview)
    [[ $# == 1 ]] || fail 'Используйте --preview отдельно.'
    banner 'ПРЕДПРОСМОТР'
    printf '\n  Пример установки. Изменения не вносятся.\n'
    time=03:01 zone=Europe/Moscow window=9 interval=2
    schedule_summary
    for ((step=1; step<=${#phases[@]}; step++)); do stage "$step"; done
    next_steps
    exit 0 ;;
  --help|-h)
    printf '%s\n' 'AutoReward  /  Промокод 404 Rust' '  sudo bash install.sh [--test]' '  --test  Проверка каждые две минуты. Возможен реальный клик.' \
      '  bash install.sh --preview    Пример без установки и без root' \
      '  INSTALL_VERBOSE=1            Полный вывод установки пакетов' \
      '  NO_COLOR=1                   Отключить цвет'
    exit 0 ;;
esac

test_mode=false
case "$#:$*" in
  0:) ;;
  1:--test) test_mode=true ;;
  *) fail 'Неизвестный параметр. См. bash install.sh --help.' ;;
esac

[[ $EUID == 0 ]] || fail 'Запустите установщик через sudo bash install.sh.'
[[ -f /etc/os-release && -d /run/systemd/system ]] ||
  fail 'Требуется Ubuntu с работающим systemd.'
# shellcheck source=/etc/os-release
. /etc/os-release
case "${ID:-} ${VERSION_ID:-}" in
  'ubuntu 22.04'|'ubuntu 24.04') ;;
  *) fail 'Установщик поддерживает Ubuntu 22.04 и 24.04.' ;;
esac

case "$(uname -m)" in
  x86_64) node_arch=x64 ;;
  aarch64) node_arch=arm64 ;;
  *) fail 'Поддерживаются процессоры x86_64 и aarch64.' ;;
esac

app_files=(index.cjs schedule.cjs package.json package-lock.json vnc-login.sh)
for file in "${app_files[@]}"; do
  [[ -f "$source_dir/$file" ]] || fail "В каталоге проекта нет $file."
done

saved_setting() {
  local value=''
  if [[ -f $unit_path ]]; then
    value="$(sed -n "s/^Environment=$1=//p" "$unit_path" | tail -n 1)"
  fi
  printf '%s' "${value:-$2}"
}

saved_hour="$(saved_setting PROMO_HOUR 03)"
saved_minute="$(saved_setting PROMO_MINUTE 01)"
default_time=03:01
if [[ $saved_hour =~ ^([01][0-9]|2[0-3])$ && $saved_minute =~ ^[0-5][0-9]$ ]]; then
  default_time="$saved_hour:$saved_minute"
fi

valid_zone() {
  [[ $1 =~ ^[A-Za-z][A-Za-z0-9_+/-]*$ && $1 != posix/* && $1 != right/* &&
     $1 != localtime && $1 != posixrules ]] &&
    { [[ ! -d /usr/share/zoneinfo ]] ||
      { [[ -f "/usr/share/zoneinfo/$1" ]] && [[ $(head -c 4 "/usr/share/zoneinfo/$1") == TZif ]]; }; }
}

valid_minutes() {
  [[ $1 =~ ^[1-9][0-9]{0,2}$ ]] && (( $1 <= 120 ))
}

default_zone="$(saved_setting PROMO_TIME_ZONE Europe/Moscow)"
valid_zone "$default_zone" || default_zone=Europe/Moscow
default_window="$(saved_setting PROMO_WINDOW_MINUTES 9)"
valid_minutes "$default_window" || default_window=9
default_interval="$(saved_setting PROMO_INTERVAL_MINUTES 2)"
valid_minutes "$default_interval" || default_interval=2

mode='УСТАНОВКА'
[[ ! -f $unit_path ]] || mode='ОБНОВЛЕНИЕ'
banner "$mode"
section 'Настройка расписания'
printf '  Enter оставляет значение в квадратных скобках.\n\n'
while true; do
  time="$(prompt 'Время старта (ЧЧ:ММ)' "$default_time")" || exit 1
  if [[ $time =~ ^([01][0-9]|2[0-3]):([0-5][0-9])$ ]]; then
    hour="${BASH_REMATCH[1]}"
    minute="${BASH_REMATCH[2]}"
    break
  fi
  printf '    Введите время от 00:00 до 23:59.\n' >&2
done

while true; do
  zone="$(prompt 'Часовой пояс' "$default_zone")" || exit 1
  if valid_zone "$zone"; then
    break
  fi
  printf '    Часовой пояс не найден. Попробуйте Europe/Moscow или Etc/UTC.\n' >&2
done

while true; do
  window="$(prompt 'Окно проверок (мин.)' "$default_window")" || exit 1
  if valid_minutes "$window"; then
    break
  fi
  printf '    Введите число от 1 до 120.\n' >&2
done

while true; do
  interval="$(prompt 'Интервал между проверками (мин.)' "$default_interval")" || exit 1
  if valid_minutes "$interval"; then
    break
  fi
  printf '    Введите число от 1 до 120.\n' >&2
done

section 'Проверка настроек'
schedule_summary
if [[ $test_mode == true ]]; then
  printf '\n  Внимание! В режиме --test возможен реальный клик сразу после старта.\n  Проверка каждые 2 минуты до перезагрузки или отключения режима.\n'
fi
if [[ -f "$unit_path" ]]; then
  printf '\n  Служба перезапустится с текущим профилем браузера.\n'
fi
printf '\n'
answer="$(prompt 'Установить и запустить? (да / yes)' 'нет')" || exit 1
case "${answer,,}" in
  y|yes|д|да) ;;
  *) printf '\n  Установка отменена.\n'; exit 0 ;;
esac

exec 9>/run/rust404promo-install.lock
flock -n 9 || fail 'Другой экземпляр установщика уже запущен.'

# Keep package prompts from interrupting an SSH install or restarting sshd.
stage 1
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l
task 'Обновление списка пакетов' apt-get update || fail 'Не удалось обновить список пакетов Ubuntu.'
task 'Установка системных зависимостей' apt-get install -y ca-certificates curl xz-utils tzdata xvfb xauth x11vnc novnc websockify ||
  fail 'Не удалось установить системные пакеты. Подробности выше.'
done_message 'Системные пакеты готовы.'

downloads="$(mktemp -d)"
release=''
keep_release=false
cleanup() {
  rm -rf -- "$downloads"
  if [[ -n $release && $keep_release == false ]]; then
    rm -rf -- "$release"
  fi
}
trap cleanup EXIT

stage 2
node="$node_dir/bin/node"
if [[ ! -x $node || $("$node" --version) != v22.* ]]; then
  printf '         ›  Загрузка Node.js и проверка контрольной суммы\n'
  node_url=https://nodejs.org/dist/latest-v22.x
  curl --retry 3 -fsSLo "$downloads/SHASUMS256.txt" "$node_url/SHASUMS256.txt"
  archive="$(awk -v arch="$node_arch" '
    $2 ~ ("^node-v22[.][0-9]+[.][0-9]+-linux-" arch "[.]tar[.]xz$") { print $2; exit }
  ' "$downloads/SHASUMS256.txt")"
  [[ -n $archive ]] || fail 'Не удалось найти архив Node.js 22.'
  curl --retry 3 -fsSLo "$downloads/$archive" "$node_url/$archive"
  (
    cd -- "$downloads"
    awk -v file="$archive" '$2 == file' SHASUMS256.txt | sha256sum -c -
  )
  install -d -m 0755 "$node_dir"
  tar -xJf "$downloads/$archive" --strip-components=1 -C "$node_dir"
fi
export PATH="$node_dir/bin:$PATH"

"$node" -e 'new Intl.DateTimeFormat("en", { timeZone: process.argv[1] })' "$zone" ||
  fail 'Node.js не распознал выбранный часовой пояс.'

if ! id "$service" >/dev/null 2>&1; then
  useradd --system --create-home --home-dir "$data_dir" --shell /usr/sbin/nologin "$service"
fi
install -d -m 0700 -o "$service" -g "$(id -gn "$service")" "$data_dir"
done_message "Node.js $("$node" --version) готов."

stage 3
install -d -m 0755 "$app_dir/releases"
release="$(mktemp -d "$app_dir/releases/release.XXXXXXXX")"
chmod 0755 "$release"
for file in "${app_files[@]}"; do
  install -m 0644 "$source_dir/$file" "$release/$file"
done
(
  cd -- "$release" && task 'Зависимости приложения' npm ci --ignore-scripts --no-audit --no-fund
) || fail 'Не удалось установить зависимости приложения.'
playwright_cli="$release/node_modules/playwright/cli.js"
task 'Системные библиотеки Chromium' "$node" "$playwright_cli" install-deps chromium || fail 'Не удалось установить пакеты для Chromium.'
task 'Проверка и загрузка Chromium' runuser -u "$service" -- env HOME="$data_dir" PLAYWRIGHT_BROWSERS_PATH="$data_dir/.cache/ms-playwright" "$node" "$playwright_cli" install --no-shell chromium ||
  fail 'Не удалось установить Chromium. Подробности выше.'
task 'Проверка Chromium от имени службы' runuser -u "$service" -- env HOME="$data_dir" PLAYWRIGHT_BROWSERS_PATH="$data_dir/.cache/ms-playwright" "$node" -e '
  const { chromium } = require(process.argv[1])
  require("node:child_process").execFileSync(chromium.executablePath(), ["--version"], { timeout: 15000 })
' "$release/node_modules/playwright" || fail 'Chromium не запустился. Проверьте библиотеки, права и разрешение на запуск файлов в каталоге службы.'
done_message 'Приложение и Chromium готовы.'

cat > "$downloads/new.service" <<UNIT
[Unit]
Description=404 Rust daily promo browser
Wants=network-online.target
After=network-online.target

[Service]
Type=notify
NotifyAccess=all
TimeoutStartSec=90s
User=$service
WorkingDirectory=$data_dir
Environment=HOME=$data_dir
Environment=PLAYWRIGHT_BROWSERS_PATH=$data_dir/.cache/ms-playwright
Environment=LANG=C.UTF-8
Environment=PROMO_HOUR=$hour
Environment=PROMO_MINUTE=$minute
Environment=PROMO_TIME_ZONE=$zone
Environment=PROMO_WINDOW_MINUTES=$window
Environment=PROMO_INTERVAL_MINUTES=$interval
UMask=0077
ExecStart=/usr/bin/xvfb-run -n 99 -f $data_dir/Xauthority -s "-screen 0 1280x900x24 -nolisten tcp" $node $app_dir/current/index.cjs
Restart=always
RestartSec=15

[Install]
WantedBy=multi-user.target
UNIT

stage 4
# Keep the old program and settings available if systemd cannot start the update.
was_active=false
if systemctl is-active --quiet "$service.service"; then was_active=true; fi
previous_release="$(readlink "$app_dir/current" || true)"
if [[ -f "$unit_path" ]]; then
  cp -- "$unit_path" "$downloads/previous.service"
fi
if [[ -f "$test_override" ]]; then
  cp -- "$test_override" "$downloads/previous-test.conf"
fi
if [[ $test_mode == true ]]; then
  printf '[Service]\nEnvironment=PROMO_TEST_MODE=1\n' > "$downloads/test.conf"
fi

switch_release() {
  local target="$1"
  local link_dir
  link_dir="$(mktemp -d "$app_dir/.switch.XXXXXXXX")"
  ln -s -- "$target" "$link_dir/current"
  mv -Tf -- "$link_dir/current" "$app_dir/current"
  rmdir -- "$link_dir"
}

switch_release "$release"
keep_release=true
start_service() {
  if [[ $test_mode == true ]]; then
    install -D -m 0644 "$downloads/test.conf" "$test_override" || return 1
  else
    rm -f -- "$test_override" || return 1
  fi
  install -m 0644 "$downloads/new.service" "$unit_path" &&
    systemctl daemon-reload &&
    systemctl restart "$service.service" &&
    systemctl is-active --quiet "$service.service" &&
    systemctl enable "$service.service"
}

if ! start_service; then
  systemctl stop "$service.service" || true
  if [[ -f "$downloads/previous-test.conf" ]]; then
    install -D -m 0644 "$downloads/previous-test.conf" "$test_override"
  else
    rm -f -- "$test_override"
  fi
  if [[ -n $previous_release ]]; then
    switch_release "$previous_release"
  else
    rm -f -- "$app_dir/current"
  fi
  keep_release=false
  if [[ -f "$downloads/previous.service" ]]; then
    install -m 0644 "$downloads/previous.service" "$unit_path"
    systemctl daemon-reload
    if [[ $was_active == true ]]; then systemctl start "$service.service" || true; fi
  else
    systemctl disable "$service.service" || true
    rm -f -- "$unit_path"
    systemctl daemon-reload
  fi
  fail "Не удалось запустить службу. Журнал: journalctl -u $service -n 30 --no-pager"
fi

printf '\n  %s✓%s  AutoReward  ·  служба %s запущена\n\n' "$green" "$reset" "$service"
if [[ $test_mode == true ]]; then
  printf '  Временный режим · проверка каждые 2 минуты.\n'
else
  schedule_summary
fi
next_steps
