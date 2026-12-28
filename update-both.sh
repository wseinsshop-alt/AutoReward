#!/usr/bin/env bash
# Update both existing installations without starting a browser login.
set -euo pipefail

fail() { printf 'Ошибка — %s\n' "$*" >&2; exit 1; }
[[ $EUID == 0 && $# == 0 ]] || fail 'Запустите sudo bash update-both.sh без параметров.'
export GIT_TERMINAL_PROMPT=0
exec 8>/run/reward-update.lock
flock -n 8 || fail 'Уже идёт обновление.'
exec 9>/run/rust404promo-login.lock
exec 10>/run/h1reward-login.lock
if ! flock -n 9 || ! flock -n 10; then fail 'Завершите ручной вход и повторите команду.'; fi

projects=(AutoReward H1Reward)
services=(rust404promo h1reward)
apps=(/opt/rust404-promo /opt/h1reward)
for service in "${services[@]}"; do
  [[ -s /etc/systemd/system/$service.service ]] || fail "Сначала установите $service."
  [[ ! -f /var/lib/$service/login.enabled && ! -f /run/systemd/system/$service.service.d/90-test.conf ]] ||
    fail "Завершите ручной вход или тестовый режим $service."
done

# Fetch both revisions before restarting either service. Leave local edits alone.
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
sources=()
for project in "${projects[@]}"; do
  url="https://github.com/wseinsshop-alt/$project.git"
  src="/root/$project"
  if [[ -d $src/.git && $(git -C "$src" remote get-url origin) == "$url" &&
        $(git -C "$src" branch --show-current) == main && -z $(git -C "$src" status --porcelain) ]]; then
    git -C "$src" fetch --quiet origin main
    git -C "$src" merge --ff-only FETCH_HEAD
    [[ $(git -C "$src" rev-parse HEAD) == "$(git -C "$src" rev-parse FETCH_HEAD)" ]] ||
      fail "В $src есть локальные коммиты. Проверьте ветку main."
  else
    printf '  %s · использую временную копию с GitHub.\n' "$project"
    src="$tmp/$project"
    git clone --quiet --depth=1 --branch main "$url" "$src"
  fi
  bash -n "$src/install.sh"
  sources+=("$src")
done

for i in "${!projects[@]}"; do
  printf '\n  Обновление %s\n' "${projects[i]}"
  bash "${sources[i]}/install.sh" --yes
  git -C "${sources[i]}" rev-parse HEAD > "${apps[i]}/updated-revision"
  printf '  ✓ %s обновлён\n' "${projects[i]}"
done

result=0
for app in "${apps[@]}"; do
  bash "$app/current/install.sh" --check || result=1
done
if (( result )); then
  fail 'Обе установки завершены. Диагностика нашла ошибки, проверьте вывод выше.'
fi
printf '\n  Обе службы обновлены. Меню открывается командой\n  sudo bash /opt/rust404-promo/current/install.sh --menu\n'
