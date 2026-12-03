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

fail() {
  printf '\nОшибка установки. %s\n' "$1" >&2
  exit 1
}

stage() {
  printf '\n[%s/4] %s\n' "$1" "$2"
}

banner() {
  local color='' reset=''
  if [[ -t 1 && ${TERM:-dumb} != dumb && ! -v NO_COLOR ]]; then
    color=$'\033[1;36m'
    reset=$'\033[0m'
  fi
  printf '\n%s' "$color"
  cat <<'BANNER'
    _  _    ___    _  _
   | || |  / _ \  | || |
   | || |_| | | | | || |_
   |__   _| |_| | |__   _|
      |_|  \___/     |_|
       A U T O R E W A R D
BANNER
  printf '%s\n' "$reset"
}

prompt() {
  local answer
  printf '%s [%s]: ' "$1" "$2" >&2
  IFS= read -r answer || fail 'Ввод прерван.'
  printf '%s' "${answer:-$2}"
}

usage() {
  printf '%s\n' 'Использование: sudo bash install.sh [--test]' \
    'Без параметров — установка или обновление с обычным расписанием.' \
    '--test — временные проверки каждые две минуты. Возможна дневная попытка активации.' \
    'Enter в вопросах расписания сохраняет показанные значения.'
}

test_mode=false
case "$#:$*" in
  0:) ;;
  1:--test) test_mode=true ;;
  1:--help|1:-h) usage; exit 0 ;;
  *) usage >&2; exit 2 ;;
esac

[[ $EUID == 0 ]] || fail 'Запусти установщик через sudo bash install.sh.'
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

banner
printf 'Установка AutoReward на VPS\n'
printf 'Нажми Enter, чтобы оставить значение в квадратных скобках.\n\n'
while true; do
  time="$(prompt 'Время первой проверки в формате ЧЧ:ММ' "$default_time")" || exit 1
  if [[ $time =~ ^([01][0-9]|2[0-3]):([0-5][0-9])$ ]]; then
    hour="${BASH_REMATCH[1]}"
    minute="${BASH_REMATCH[2]}"
    break
  fi
  printf 'Введи время от 00:00 до 23:59.\n' >&2
done

while true; do
  zone="$(prompt 'Часовой пояс, например Europe/Moscow или Etc/UTC' "$default_zone")" || exit 1
  if valid_zone "$zone"; then
    break
  fi
  printf 'Часовой пояс не найден. Примеры: Europe/Moscow, Etc/UTC.\n' >&2
done

while true; do
  window="$(prompt 'Сколько минут продолжать проверки после начала' "$default_window")" || exit 1
  if valid_minutes "$window"; then
    break
  fi
  printf 'Введи число от 1 до 120.\n' >&2
done

while true; do
  interval="$(prompt 'Пауза между проверками в минутах' "$default_interval")" || exit 1
  if valid_minutes "$interval"; then
    break
  fi
  printf 'Введи число от 1 до 120.\n' >&2
done

printf '\nНастройки службы\n  Служба              %s\n  Начало              %s (%s)\n  Ожидание кнопки     %s мин.\n  Интервал проверок   %s мин.\n\n' \
  "$service" "$time" "$zone" "$window" "$interval"
if [[ $test_mode == true ]]; then
  printf 'Тестовый режим: проверка каждые 2 минуты.\n'
fi
if [[ -f "$unit_path" ]]; then
  printf 'Существующая служба будет перезапущена. Профиль браузера и журнал попытки сохранятся.\n'
fi
answer="$(prompt 'Установить и запустить? Введи yes или да' 'нет')" || exit 1
case "${answer,,}" in
  y|yes|д|да) ;;
  *) printf 'Установка отменена.\n'; exit 0 ;;
esac

exec 9>/run/rust404promo-install.lock
flock -n 9 || fail 'Другой экземпляр установщика уже запущен.'

# Keep package prompts from interrupting an SSH install or restarting sshd.
stage 1 'Установка системных пакетов'
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l
apt-get update
apt-get install -y ca-certificates curl xz-utils tzdata xvfb xauth x11vnc novnc websockify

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

stage 2 'Подготовка Node.js 22'
node="$node_dir/bin/node"
if [[ ! -x $node || $("$node" --version) != v22.* ]]; then
  node_url=https://nodejs.org/dist/latest-v22.x
  curl -fsSLo "$downloads/SHASUMS256.txt" "$node_url/SHASUMS256.txt"
  archive="$(awk -v arch="$node_arch" '
    $2 ~ ("^node-v22[.][0-9]+[.][0-9]+-linux-" arch "[.]tar[.]xz$") { print $2; exit }
  ' "$downloads/SHASUMS256.txt")"
  [[ -n $archive ]] || fail 'Не удалось найти архив Node.js 22.'
  curl -fsSLo "$downloads/$archive" "$node_url/$archive"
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

stage 3 'Установка приложения и Chromium'
install -d -m 0755 "$app_dir/releases"
release="$(mktemp -d "$app_dir/releases/release.XXXXXXXX")"
chmod 0755 "$release"
for file in "${app_files[@]}"; do
  install -m 0644 "$source_dir/$file" "$release/$file"
done
(
  cd -- "$release"
  npm ci --ignore-scripts --no-audit --no-fund
)
playwright_cli="$release/node_modules/playwright/cli.js"
"$node" "$playwright_cli" install-deps chromium
runuser -u "$service" -- env HOME="$data_dir" "$node" "$playwright_cli" install --no-shell chromium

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

stage 4 'Запуск службы systemd'
# Keep the old program and settings available if systemd cannot start the update.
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
    systemctl start "$service.service" || true
  else
    systemctl disable "$service.service" || true
    rm -f -- "$unit_path"
    systemctl daemon-reload
  fi
  fail "Не удалось запустить службу. Журнал: journalctl -u $service -n 30 --no-pager"
fi

printf '\nГотово. Служба %s запущена и добавлена в автозагрузку.\n' "$service"
printf 'Расписание: %s (%s), окно %s мин., интервал %s мин.\n' "$time" "$zone" "$window" "$interval"
if [[ -f "$test_override" ]]; then
  printf 'Временный режим включён. Проверки каждые 2 минуты.\n'
fi
printf '\nПервый вход в Steam\n'
printf 'На своём компьютере открой PowerShell или терминал. Подставь IP своего VPS вместо SERVER_IP.\n'
printf 'Через браузер\n'
printf '  ssh -t -o ExitOnForwardFailure=yes -L 127.0.0.1:16080:127.0.0.1:6080 root@SERVER_IP bash %s/current/vnc-login.sh\n' "$app_dir"
printf 'Через TigerVNC\n'
printf '  ssh -t -o ExitOnForwardFailure=yes -L 127.0.0.1:15900:127.0.0.1:15901 root@SERVER_IP bash %s/current/vnc-login.sh --tiger\n' "$app_dir"
printf 'Если входишь под другим пользователем, укажи его вместо root и добавь sudo перед bash.\n'
printf 'Задай временный пароль. Открой адрес, который покажет помощник, и оставь SSH открытым.\n'
printf '\nЖурнал службы:\n  sudo journalctl -u %s -n 30 --no-pager\n\n' "$service"
