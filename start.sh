#!/usr/bin/env bash
set -e

echo "========================================================"
echo "  🚀 Remote MCP Hub Server (Linux VDS / VPS)"
echo "  Cloudflare Tunnel + Bearer Authentication"
echo "========================================================"
echo ""

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
    echo "❌ [ОШИБКА] Node.js не установлен!"
    echo "Запустите сначала установку: ./install.sh"
    exit 1
fi

if [ ! -d "node_modules" ]; then
    echo "[*] Установка зависимостей npm..."
    npm install --no-audit --no-fund
fi

# Запуск сервера с автоматическим поднятием Cloudflare Tunnel
node src/server.js --tunnel