#!/usr/bin/env bash
# Run with bash from any directory. The preview must not contact a server.
set -euo pipefail
cd "$(dirname "$0")/.."
export NO_COLOR=1 LC_ALL=C.UTF-8
bash -n install.sh
bash -n update-both.sh
[[ $(bash update-both.sh --help) == *--h1-only* ]]
if bash update-both.sh --h1-only --invalid >/dev/null 2>&1; then exit 1; fi
grep -Fq 'flock -w 900 7' install.sh
grep -Fq 'executablePath: chromium.executablePath()' install.sh
grep -Fq 'web_port=6080' vnc-login.sh
grep -Fq 'vnc_port=15901' vnc-login.sh
grep -Fq 'xvfb-run -n 99' start.sh
help=$(bash install.sh --help)
[[ $help == *--preview* && $help == *--check* && $help == *--yes* ]]
if bash install.sh --yes --test >/dev/null 2>&1; then exit 1; fi
if bash install.sh --yes --check >/dev/null 2>&1; then exit 1; fi
preview=$(COLUMNS=80 bash install.sh --preview)
[[ $preview == *'ПРЕДПРОСМОТР'* && $preview == *'AutoReward'* ]]
[[ $preview == *'04/04'* && $preview == *'journalctl -u rust404promo '* ]]
[[ $preview != *$'\033'* ]]
bash -n vnc-login.sh
bash -n start.sh
[[ $help == *--menu* && $help == *--status* ]]
menu_script="$PWD/install.sh"
menu=$(cd / && COLUMNS=28 bash "$menu_script" --menu-preview)
[[ $menu == *'ПРИМЕР'* && $menu == *'Изменить расписание'* && $menu != *$'\033'* ]]
while IFS= read -r line; do [[ ${#line} -le 28 ]]; done <<<"$menu"
if bash install.sh --menu --yes >/dev/null 2>&1; then exit 1; fi
launcher="$PWD/start.sh"
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
(
  cd "$tmp"
  unset PROMO_TEST_MODE
  cat > xvfb-run <<'MOCK'
#!/bin/bash
echo "display=$REWARD_ECO"
MOCK
  chmod +x xvfb-run
  export PATH="$tmp:$PATH"
  [[ $(bash "$launcher" false) == display=0 ]]
  touch eco.enabled
  [[ $(bash "$launcher" bash -c 'echo "$REWARD_ECO"') == 1 ]]
  [[ $(PROMO_TEST_MODE=1 bash "$launcher" false) == display=0 ]]
)
[[ $preview == *'05:00  →  05:02  →  05:04  →  05:06  →  05:08'* && $preview == *'16080:127.0.0.1:6080'* ]]
compact=$(COLUMNS=28 bash install.sh --preview)
[[ $compact != *'█'* && $compact == *'AutoReward'* ]]
if bash install.sh --preview --invalid >/dev/null 2>&1; then exit 1; fi
[[ $preview == *'План установки'* && $preview == *'│'* && $preview != *'запущен'* ]]
[[ $compact == *'04/04'* && $compact != *'│'* ]]
# Keep copyable shell commands on one line even when the terminal wraps them.
while IFS= read -r line; do
  [[ $line == '  sudo '* || $line == '  ssh '* || ${#line} -le 28 ]]
done <<<"$compact"
# Test the installer helpers without touching the actual package database.
(
  source <(sed -n '/^apt_retry() {$/,/^apt_task() {$/p' install.sh | sed '$d')
  tmp="$(mktemp -d)"
  trap 'rm -rf -- "$tmp"' EXIT
  export count_file="$tmp/count"
  sleep() { :; }
  mock_apt() {
    local n=0
    [[ ! -f $count_file ]] || read -r n < "$count_file"
    printf '%s\n' "$((n+1))" > "$count_file"
    if (( n < 2 )); then
      echo 'E: Could not get lock /var/lib/dpkg/lock-frontend' >&2
      return 100
    fi
    return 0
  }
  apt_retry mock_apt
  [[ $(cat "$count_file") == 3 ]]
  mock_failure() { echo 'E: Unable to locate package' >&2; return 100; }
  if apt_retry mock_failure; then exit 1; else [[ $? == 100 ]]; fi
  mock_nested() {
    [[ -f $APT_CONFIG && $DEBIAN_FRONTEND == noninteractive ]]
    grep -Fq 'DPkg::Lock::Timeout "120";' "$APT_CONFIG"
    apt-config dump | grep -F 'DPkg::Lock::Timeout "120";' >/dev/null
  }
  chromium_dependencies mock_nested
  grep -Fq "chromium_dependencies" install.sh
)

# Exercise the public CLI without connecting to the host's systemd.
(
  mock_dir=$(mktemp -d)
  trap 'rm -rf -- "$mock_dir"' EXIT
  export PATH="$mock_dir:$PATH"
  cat > "$mock_dir/systemctl" <<'STUB'
#!/usr/bin/env bash
[[ $2 == *.service ]] || exit 91
case $1 in
  is-active) echo "${MOCK_STATE:-active}" ;;
  is-enabled) echo enabled ;;
  start|restart|stop) echo "action $*" ;;
  *) exit 92 ;;
esac
STUB
  printf '%s\n' '#!/usr/bin/env bash' 'echo "logs $*"' > "$mock_dir/journalctl"
  chmod +x "$mock_dir/"*
  [[ $(bash install.sh --status) == *'rust404promo.service'*'active'*'enabled'* ]]
  if MOCK_STATE=inactive bash install.sh --status >/dev/null; then exit 1; fi
  [[ $(bash install.sh --logs) == 'logs -u rust404promo.service -n 50 --no-pager' ]]
  for verb in start stop restart; do
    [[ $(bash install.sh "--$verb") == "action $verb rust404promo.service" ]]
  done
  if bash install.sh --stop --start >/dev/null 2>&1; then exit 1; fi
  switched=$(printf '6\n2\n2\n0\n' | bash install.sh --menu)
  [[ $switched == *'logs -u h1reward.service -n 50 --no-pager'* ]]
  result=$(printf '4\nno\n5\nда\n0\n' | bash install.sh --menu)
  [[ $result != *'action stop'* && $result == *'action restart rust404promo.service'* ]]
)

(
  # Test diagnostics with simulated transport and systemd responses.
  source <(sed -n '/^check_https() {$/,/^}$/p; /^check_schedule() {$/,/^}$/p' install.sh)
  done_message() { echo "$1"; }
  curl() { echo "$http"; return "${transport:-0}"; }
  http=200
  check_https https://example.invalid >/dev/null
  http=403
  if check_https https://example.invalid >/dev/null; then exit 1; fi
  for http in 401 403; do
    output=$(check_https 'https://store.404rust.ru/api/portal/session?project=vanilla2x')
    [[ $output == *'без профиля'* && $output != *DNS* ]]
  done
  http=500
  if check_https https://example.invalid >/dev/null; then exit 1; fi
  for transport in 6 7 28 60; do
    if msg=$(check_https https://example.invalid); then exit 1; fi
    if [[ $transport == 6 ]]; then [[ $msg == *DNS* ]]; else [[ $msg != *DNS* ]]; fi
  done
  service=example
  unit_path=$(mktemp)
  trap 'rm -f -- "$unit_path"' EXIT
  printf 'Environment=%s\n' PROMO_HOUR=19 PROMO_MINUTE=30 PROMO_TIME_ZONE=Europe/Moscow PROMO_WINDOW_MINUTES=10 PROMO_INTERVAL_MINUTES=2 > "$unit_path"
  systemctl() { echo "$mock_settings"; }
  mock_settings="$(sed 's/^Environment=//' "$unit_path" | tr '\n' ' ')OTHER=private"
  output=$(check_schedule)
  [[ $output != *private* && $output == *'PROMO_HOUR=19'* ]]
  mock_settings=${mock_settings/PROMO_HOUR=19/PROMO_HOUR=05}
  if check_schedule >/dev/null; then exit 1; fi
  # Numeric equality in both directions, including digits invalid in octal.
  set_clock() {
    sed -i -E "s/PROMO_HOUR=.*/PROMO_HOUR=$1/; s/PROMO_MINUTE=.*/PROMO_MINUTE=$2/" "$unit_path"
    mock_settings=$(sed -n 's/^Environment=//p' "$unit_path" |
      sed -E "s/PROMO_HOUR=.*/PROMO_HOUR=$3/; s/PROMO_MINUTE=.*/PROMO_MINUTE=$4/" | tr '\n' ' ')
  }
  previous_clock=''
  for pair in '05 00 5 0' '5 0 05 00' '08 09 8 9' '00 00 0 0' '23 59 23 59'; do
    read -r h m hh mm <<< "$pair"
    set_clock "$h" "$m" "$hh" "$mm"
    check_schedule >/dev/null
  done
  for pair in '05 00 6 0' '05 00 5 1' '05 00 24 0' '05 00 5 60' '05 00 x 0' '05 00 5 0+0'; do
    read -r h m hh mm <<< "$pair"
    set_clock "$h" "$m" "$hh" "$mm"
    if check_schedule >/dev/null; then exit 1; fi
  done
  set_clock 19 30 5 0
  previous_clock=$'PROMO_HOUR=5\nPROMO_MINUTE=0'
  time=19:30
  check_schedule >/dev/null
  [[ $time == 05:00 ]]
  output=$(check_schedule report)
  [[ $output == *DropInPaths* ]]
  set_clock 19 30 6 0
  if check_schedule >/dev/null; then exit 1; fi
)

echo 'AutoReward · проверка установщика пройдена'
