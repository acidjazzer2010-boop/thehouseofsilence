#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

echo "===================================================================="
echo "  СБОРКА И ПУБЛИКАЦИЯ ЗАШИФРОВАННОГО РЕЛИЗА // ОСОБНЯК БЕЗМОЛВИЕ"
echo "===================================================================="

if ! command -v python3 >/dev/null 2>&1; then
  echo "[ОШИБКА] python3 не найден."
  exit 1
fi

if ! python3 -c "import cryptography" >/dev/null 2>&1; then
  echo "[ИНФО] Устанавливаю cryptography..."
  python3 -m pip install cryptography
fi

echo "[1/3] Очистка старой сборки и шифрование ассетов в dist_encrypted..."
rm -rf dist_encrypted
python3 encrypt_assets.py

if ! command -v git >/dev/null 2>&1 || ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "[ИНФО] Git-репозиторий не обнаружен. Сборка готова локально в dist_encrypted."
  exit 0
fi

REMOTE_URL="$(git config --get remote.origin.url || true)"
if [ -z "$REMOTE_URL" ]; then
  echo "[ИНФО] Remote origin не настроен. Сборка готова локально в dist_encrypted."
  exit 0
fi

read -r -p "Введите ветку для публикации [по умолчанию: gh-pages]: " USER_BRANCH
DEPLOY_BRANCH="${USER_BRANCH:-gh-pages}"

read -r -p "Опубликовать dist_encrypted в $REMOTE_URL (ветка $DEPLOY_BRANCH)? [Y/n]: " CONFIRM_PUSH
if [[ "${CONFIRM_PUSH:-Y}" =~ ^[Nn]$ ]]; then
  echo "[ИНФО] Публикация пропущена. Файлы готовы в dist_encrypted."
  exit 0
fi

echo "[2/3] Подготовка коммита в dist_encrypted..."
(
  cd dist_encrypted
  rm -rf .git
  git init -q
  git checkout -b "$DEPLOY_BRANCH" -q
  git add -A
  git commit -m "Deploy encrypted runtime vault build" -q
  echo "[3/3] Отправка в удалённый репозиторий ($DEPLOY_BRANCH)..."
  git push --force "$REMOTE_URL" "$DEPLOY_BRANCH"
)

echo "[ГОТОВО] Зашифрованная сборка успешно опубликована в ветку $DEPLOY_BRANCH!"
