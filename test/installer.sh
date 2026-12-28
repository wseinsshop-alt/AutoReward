#!/usr/bin/env bash
# Run with bash from any directory. The preview must not contact a server.
set -euo pipefail
cd "$(dirname "$0")/.."
export NO_COLOR=1 LC_ALL=C.UTF-8
bash -n install.sh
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

echo 'AutoReward · проверка установщика пройдена'
