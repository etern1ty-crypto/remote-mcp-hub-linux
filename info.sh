#!/usr/bin/env bash
set -e

APP_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$APP_DIR"

echo ""
echo "============================================================"
echo "         📡 ДАННЫЕ ДЛЯ ПОДКЛЮЧЕНИЯ К NOTION AI / CLAUDE"
echo "============================================================"
echo ""

# 1. Получаем Bearer Token из config.json
TOKEN=""
if [ -f "config.json" ]; then
    TOKEN=$(grep -o '"bearerToken": *"[^"]*"' config.json | head -n1 | cut -d'"' -f4)
fi

# 2. Получаем URL туннеля из .tunnel_info или логов systemd
URL=""
if [ -f ".tunnel_info" ]; then
    URL=$(grep -o '"url": *"[^"]*"' .tunnel_info | head -n1 | cut -d'"' -f4)
fi

if [ -z "$URL" ]; then
    # Проверяем логи systemd
    URL=$(journalctl -o cat -u remote-mcp-hub -n 50 2>/dev/null | grep -o 'https://[^ ]*\.trycloudflare\.com/sse' | tail -n1 || true)
fi

if [ -n "$URL" ]; then
    echo "🔗 MCP SERVER URL (вставьте в поле URL):"
    echo "$URL"
else
    echo "🔗 MCP SERVER URL:"
    echo "Туннель запускается... Проверьте логи через: sudo ./service.sh logs"
fi

echo ""
echo "------------------------------------------------------------"
echo ""

if [ -n "$TOKEN" ]; then
    echo "🔑 BEARER TOKEN (вставьте в поле Token):"
    echo "$TOKEN"
else
    echo "🔑 BEARER TOKEN: не найден в config.json"
fi

echo ""
echo "============================================================"
echo "  👉 В Notion AI: Authentication выберите [ Bearer ]"
echo "============================================================"
echo ""