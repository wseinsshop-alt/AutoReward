#!/usr/bin/env bash
# Update the pair, or retry only H1Reward after a partial upgrade.
set -euo pipefail

fail() { printf 'Ошибка — %s\n' "$*" >&2; exit 1; }
case "$#:${1:-}" in
  0:) projects=(AutoReward H1Reward)
      services=(rust404promo h1reward)
      apps=(/opt/rust404-promo /opt/h1reward) ;;
  1:--h1-only) projects=(H1Reward)
      services=(h1reward)
      apps=(/opt/h1reward) ;;
  1:--help|1:-h)
    printf '%s\n' 'sudo bash update-both.sh              Обновить обе службы' \
      'sudo bash update-both.sh --h1-only    Обновить только H1Reward'
    exit 0 ;;
  *) fail 'Проверьте параметры. См. bash update-both.sh --help.' ;;
esac
[[ $EUID == 0 ]] || fail 'Запустите с правами root.'
export GIT_TERMINAL_PROMPT=0
exec 8>/run/reward-update.lock
flock -n 8 || fail 'Уже идёт обновление.'
exec 9>/run/rust404promo-login.lock
exec 10>/run/h1reward-login.lock
if ! flock -n 9 || ! flock -n 10; then fail 'Завершите ручной вход и повторите команду.'; fi

for service in "${services[@]}"; do
  [[ -s /etc/systemd/system/$service.service ]] || fail "Сначала установите $service."
  [[ ! -f /var/lib/$service/login.enabled && ! -f /run/systemd/system/$service.service.d/90-test.conf ]] ||
    fail "Завершите ручной вход или тестовый режим $service."
done

# Fetch selected revisions before restarting a service. Leave local edits alone.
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
  fail 'Обновление завершено. Диагностика нашла ошибки, проверьте вывод выше.'
fi
printf '\n  Проверка пройдена. Меню открывается командой\n  sudo bash %s/current/install.sh --menu\n' "${apps[0]}"
