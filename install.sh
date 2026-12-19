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
  'Подготовка VPS'
  'Установка Node.js'
  'Установка браузера'
  'Запуск службы'
)
hints=(
  'Пакеты и виртуальный экран'
  'Версия 22 и npm'
  'Playwright и Chromium'
  'Расписание и systemd'
)

# Keep the installer self-contained for downloads and SSH sessions.
ui_width=${COLUMNS:-}
if [[ -z $ui_width && -t 1 ]] && ui_size=$(stty size 2>/dev/null <&1); then
  ui_width=${ui_size##* }
fi
if [[ $ui_width =~ ^[0-9]{1,4}$ ]] && (( 10#$ui_width > 0 )); then
  ui_width=$((10#$ui_width))
else
  ui_width=80
fi

banner() {
  printf '\n'
  if (( ui_width >= 60 )); then
    printf '  %s%s %s%s%s\n' "$accent" '▄▀▀▄ █  █ ▀▀█▀▀ ▄▀▀▄' "$second" '█▀▀▄ █▀▀▀ █   █ ▄▀▀▄ █▀▀▄ █▀▀▄' "$reset"
    printf '  %s%s %s%s%s\n' "$accent" '█▄▄█ █  █   █   █  █' "$second" '█▄▄▀ █▀▀  █ █ █ █▄▄█ █▄▄▀ █  █' "$reset"
    printf '  %s%s %s%s%s\n' "$accent" '█  █ ▀▄▄▀   █   ▀▄▄▀' "$second" '█ ▀▄ █▄▄▄ ▀▄▀▄▀ █  █ █ ▀▄ █▄▄▀' "$reset"
    printf '  %s%s%s   /   %s\n' "$bold" 'AutoReward' "$reset" 'Промокод 404 Rust'
    printf '  %s%s%s   ·   %s\n' "$second" "$1" "$reset" 'Ubuntu 22.04 / 24.04  ·  Node.js 22'
  else
    printf '  %s%s%s' "$accent" 'AutoReward' "$reset"
    if (( ui_width < 32 )); then printf '\n  '; else printf '  ·  '; fi
    printf '%s%s%s\n' "$second" "$1" "$reset"
  fi
}

section() {
  printf '\n  %s◆%s  %s%s%s\n' "$accent" "$reset" "$bold" "$1" "$reset"
}

# The preview is a plan. The progress bar is for the running installer only.
preview_plan() {
  local LC_ALL=C.UTF-8 i total=${#phases[@]}
  section 'План установки'
  for ((i=0; i<total; i++)); do
    printf '  %s%02d/%02d%s  %s' "$accent" "$((i+1))" "$total" "$reset" "${phases[i]}"
    if (( ui_width >= 60 )); then
      printf '%*s%s│%s  %s' "$((22-${#phases[i]}))" '' "$second" "$reset" "${hints[i]}"
    fi
    printf '\n'
  done
}

stage() {
  local LC_ALL=C.UTF-8 i total=${#phases[@]}
  printf '\n  %s%02d/%02d%s  %s%s%s' "$accent" "$1" "$total" "$reset" "$bold" "${phases[$1-1]}" "$reset"
  if (( ui_width >= 48 )); then
    printf '%*s%s' "$((22-${#phases[$1-1]}))" '' "$second"
    for ((i=1; i<=total; i++)); do
      if (( i <= $1 )); then printf '━━'; else printf '┄┄'; fi
    done
    printf '%s' "$reset"
  fi
  printf '\n'
}

fail() {
  printf '\n  %s×%s  %s\n\n' "$red" "$reset" "$1" >&2
  exit 1
}

# Only package managers use this helper. Keep interactive prompts on the terminal.
task() {
  local label=$1 log code started=$SECONDS
  shift
  printf '    %s›%s  %s\n' "$second" "$reset" "$label"
  if [[ ${INSTALL_VERBOSE:-0} == 1 ]]; then
    "$@"
    return
  fi
  log=$(mktemp) || return 1
  if "$@" >"$log" 2>&1; then
    rm -f -- "$log"
    if (( SECONDS - started >= 5 )); then
      printf '    %s✓%s  %s с\n' "$green" "$reset" "$((SECONDS-started))"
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
  printf '  %s\n' 'sudo systemctl status rust404promo --no-pager' \
    'sudo journalctl -u rust404promo -n 30 -f'
  printf '\n'
}

next_steps() {
  section 'Вход через Steam'
  printf '  SERVER_IP — адрес VPS.\n'
  if (( ui_width >= 68 )); then
    printf '  Для входа без root замените логин и добавьте sudo перед bash.\n'
  else
    printf '  Для входа без root укажите\n  свой логин и добавьте sudo\n  перед bash.\n'
  fi
  printf '\n  %sБраузер%s  ·  на компьютере\n\n' "$second" "$reset"
  printf '  ssh -t -o ExitOnForwardFailure=yes -L 127.0.0.1:16080:127.0.0.1:6080 root@SERVER_IP bash %s/current/vnc-login.sh\n' "$app_dir"
  printf '\n  Задайте временный пароль.\n  Перейдите по ссылке.\n'
  printf '  Войдите через Steam.\n  Откройте промокод.\n'
  printf '  Закройте просмотр.\n  В терминале — Ctrl+C.\n'
  printf '\n  %sTigerVNC%s  ·  запасной вход\n\n' "$second" "$reset"
  printf '  ssh -t -o ExitOnForwardFailure=yes -L 127.0.0.1:15900:127.0.0.1:15901 root@SERVER_IP bash %s/current/vnc-login.sh --tiger\n' "$app_dir"
  commands
}

done_message() {
  printf '         %s✓%s  %s\n' "$green" "$reset" "$1"
}

prompt() {
  local answer
  printf '  %s' "$1" >&2
  if (( ui_width < 60 )); then printf '\n' >&2; fi
  printf '  %s[%s]%s  ›  ' "$second" "$2" "$reset" >&2
  IFS= read -r answer || fail 'Ввод прерван.'
  answer="${answer%$'\r'}"
  answer="${answer#"${answer%%[![:space:]]*}"}"
  answer="${answer%"${answer##*[![:space:]]}"}"
  answer="${answer:-${3-$2}}"
  if [[ ! -t 0 ]]; then
    printf '%s\n' "$answer" >&2
  fi
  printf '%s' "$answer"
}

schedule_summary() {
  local i minute_of_day columns=2
  printf '\n  %s%s%s  ·  %s\n  Окно %s мин. · шаг %s мин.\n' "$second" "$time" "$reset" "$zone" "$window" "$interval"
  printf '  '
  for ((i=0; i<10#$window; i+=10#$interval)); do
    if (( i >= 5 * 10#$interval )); then printf '  …'; break; fi
    minute_of_day=$(( (10#${time%:*} * 60 + 10#${time#*:} + i) % 1440 ))
    if (( i > 0 )); then
      if (( columns + 10 > ui_width )); then
        printf '\n  '
        columns=2
      else
        printf '  →  '
        columns=$((columns+5))
      fi
    fi
    columns=$((columns+5))
    printf '%02d:%02d' "$((minute_of_day/60))" "$((minute_of_day%60))"
  done
  printf '\n'
}

case "${1:-}" in
  --preview)
    [[ $# == 1 ]] || fail 'Используйте --preview отдельно.'
    banner 'ПРЕДПРОСМОТР'
    printf '  Без изменений на сервере.\n'
    time=05:00 zone=Europe/Moscow window=10 interval=2
    schedule_summary
    preview_plan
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

app_files=(slot.cjs index.cjs schedule.cjs package.json package-lock.json vnc-login.sh start.sh)
for file in "${app_files[@]}"; do
  [[ -f "$source_dir/$file" ]] || fail "В каталоге проекта нет $file."
done

exec 9>/run/rust404promo-install.lock
flock -n 9 || fail 'Другой экземпляр установщика уже запущен.'

saved_setting() {
  local value=''
  if [[ -f $unit_path ]]; then
    value="$(sed -n "s/^Environment=$1=//p" "$unit_path" | tail -n 1)"
  fi
  printf '%s' "${value:-$2}"
}

saved_hour="$(saved_setting PROMO_HOUR 05)"
saved_minute="$(saved_setting PROMO_MINUTE 00)"
default_time=05:00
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
default_window="$(saved_setting PROMO_WINDOW_MINUTES 10)"
valid_minutes "$default_window" || default_window=10
default_interval="$(saved_setting PROMO_INTERVAL_MINUTES 2)"
valid_minutes "$default_interval" || default_interval=2

mode='УСТАНОВКА'
[[ ! -f $unit_path ]] || mode='ОБНОВЛЕНИЕ'
banner "$mode"
section 'Настройка расписания'
printf '  Enter оставляет значение в квадратных скобках.\n\n'
while true; do
  time="$(prompt 'Время старта (ЧЧ:ММ)' "$default_time")" || exit 1
  if [[ $time =~ ^[[:space:]]*([01]?[0-9]|2[0-3]):([0-5][0-9])[[:space:]]*$ ]]; then
    printf -v hour '%02d' "$((10#${BASH_REMATCH[1]}))"
    minute="${BASH_REMATCH[2]}"
    time="$hour:$minute"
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

# AutoReward and H1Reward share system packages and a versioned Chromium build.
# Serialize full installs so apt, AppArmor, and the shared browser cache cannot race.
exec 7>/run/reward-install.lock
flock -w 900 7 || fail 'Не удалось дождаться общего установщика AutoReward/H1Reward.'

# Keep package prompts from interrupting an SSH install or restarting sshd.
stage 1
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l
# Run APT-backed commands with bounded retries on package-manager lock contention.
# Do not remove locks, stop unattended-upgrades, or retry unrelated failures.
apt_retry() {
  local attempt rc log
  log=$(mktemp) || return 1
  for ((attempt=1; attempt<=6; attempt++)); do
    if LC_ALL=C "$@" 2>&1 | tee "$log"; then
      rm -f -- "$log"
      return 0
    else
      rc=$?
    fi
    if (( attempt == 6 )) || ! grep -Eiq 'Could not get lock|Unable to acquire .*lock|Unable to lock (directory|the administration directory)|is another process using it' "$log"; then
      rm -f -- "$log"
      return "$rc"
    fi
    printf '    › APT занят другим процессом. Повтор %s/6 через 15 с.\n' "$((attempt+1))"
    sleep 15
  done
}

# Playwright runs apt-get itself; pass the same lock/retry options to its children.
chromium_dependencies() (
  local config
  config=$(mktemp) || return 1
  trap 'rm -f -- "$config"' EXIT
  cat > "$config" <<'APT'
DPkg::Lock::Timeout "120";
Acquire::Retries "2";
Acquire::http::Timeout "30";
Acquire::https::Timeout "30";
DPkg::Options { "--force-confold"; };
APT
  export APT_CONFIG="$config" DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l
  apt_retry "$@"
)

apt_task() {
  local label=$1
  shift
  INSTALL_VERBOSE=1 task "$label" apt_retry apt-get \
    -o DPkg::Lock::Timeout=120 \
    -o Acquire::Retries=2 \
    -o Acquire::http::Timeout=30 -o Acquire::https::Timeout=30 \
    -o Dpkg::Options::=--force-confold \
    "$@" </dev/null
}
apt_task 'Обновление списка пакетов' update || fail 'Не удалось обновить список пакетов Ubuntu.'
apt_task 'Установка системных зависимостей' install -y util-linux ca-certificates curl xz-utils tzdata xvfb xauth x11-utils x11vnc novnc websockify ||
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
  cd -- "$release" && task 'Зависимости приложения' npm ci --cache "$downloads/npm-cache" --ignore-scripts --no-audit --no-fund
) || fail 'Не удалось установить зависимости приложения.'
playwright_cli="$release/node_modules/playwright/cli.js"
INSTALL_VERBOSE=1 task 'Системные библиотеки Chromium' chromium_dependencies "$node" "$playwright_cli" install-deps chromium || fail 'Не удалось установить пакеты для Chromium.'
# Shared, read-only browser build. Never share cookies or profile directories.
pw_version=$("$node" -p "require('$release/node_modules/playwright/package.json').version")
browser_dir="/opt/reward-chromium/$pw_version"
install -d -m 0755 /opt/reward-chromium "$browser_dir"
(
  umask 022
  flock -x 8
  task 'Проверка и загрузка Chromium' env PLAYWRIGHT_BROWSERS_PATH="$browser_dir" PLAYWRIGHT_SKIP_BROWSER_GC=1 "$node" "$playwright_cli" install --no-shell chromium
) 8>/opt/reward-chromium/install.lock || fail 'Не удалось установить Chromium.'
task 'Проверка запуска Chromium от имени службы' runuser -u "$service" -- env HOME="$data_dir" PLAYWRIGHT_BROWSERS_PATH="$browser_dir" "$node" -e '
  const { chromium } = require(process.argv[1])
  // --no-shell installs full Chromium, not the optional headless-shell binary.
  chromium.launch({ headless: true, executablePath: chromium.executablePath(), timeout: 20000 })
    .then(async browser => {
      try {
        const page = await browser.newPage();
        await page.goto("data:text/html,<title>AutoReward</title>");
        if (await page.title() !== "AutoReward") throw Error("Chromium page check failed");
      } finally { await browser.close(); }
    })
    .catch(error => { console.error(error.message); process.exitCode = 1 })
' "$release/node_modules/playwright" || fail 'Chromium не запускается от имени службы. Проверьте библиотеки, права и разрешение на запуск файлов в каталоге службы.'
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
Environment=PLAYWRIGHT_BROWSERS_PATH=$browser_dir
Environment=LANG=C.UTF-8
Environment=PROMO_HOUR=$hour
Environment=PROMO_MINUTE=$minute
Environment=PROMO_TIME_ZONE=$zone
Environment=PROMO_WINDOW_MINUTES=$window
Environment=PROMO_INTERVAL_MINUTES=$interval
UMask=0077
ExecStart=/bin/bash $app_dir/current/start.sh $node $app_dir/current/index.cjs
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

first_slot=false
[[ -f $app_dir/current/slot.cjs ]] || first_slot=true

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
if [[ $first_slot == true && -f /opt/h1reward/current/slot.cjs &&
      -f /var/lib/h1reward/browser-profile/Default/Preferences &&
      ! -f /var/lib/h1reward/login.enabled && ! -f /var/lib/h1reward/eco.enabled &&
      ! -e /run/systemd/system/h1reward.service.d/90-test.conf ]] &&
   ! pgrep -u h1reward -x x11vnc >/dev/null 2>&1; then
  systemctl try-restart h1reward.service || printf 'Проверьте состояние службы h1reward.\n' >&2
fi

next_steps
