#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

echo "========================================================"
echo "  СБОРКА ЗАШИФРОВАННОГО РЕЛИЗА // ОСОБНЯК БЕЗМОЛВИЕ"
echo "========================================================"

if ! command -v python3 >/dev/null 2>&1; then
  echo "[ОШИБКА] python3 не найден."
  exit 1
fi

if ! python3 -c "import cryptography" >/dev/null 2>&1; then
  echo "[ИНФО] Устанавливаю cryptography..."
  python3 -m pip install cryptography
fi

echo "[1/2] Шифрую ассеты и формирую dist_encrypted..."
python3 encrypt_assets.py
echo "[2/2] Готово! Зашифрованная сборка лежит в папке: dist_encrypted"
