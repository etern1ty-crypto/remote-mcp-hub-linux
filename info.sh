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

# Получаем публичный IP сервера
PUBLIC_IP=$(curl -s4 --max-time 2 https://api.ipify.org 2>/dev/null || curl -s4 --max-time 2 https://ifconfig.me 2>/dev/null || true)

echo " Вариант 1 (Cloudflare Tunnel - HTTPS):"
if [ -n "$URL" ]; then
    echo " 👉 $URL"
else
    echo " (Туннель создается... Проверьте логи через: sudo ./service.sh logs)"
fi

if [ -n "$PUBLIC_IP" ]; then
    echo ""
    echo " Вариант 2 (Прямое подключение по IP сервера):"
    echo " 👉 http://${PUBLIC_IP}:3800/sse"
fi

echo ""
echo "------------------------------------------------------------"
echo ""

if [ -n "$TOKEN" ]; then
    echo "🔑 BEARER TOKEN (вставьте в поле Token):"
    echo "👉 $TOKEN"
else
    echo "🔑 BEARER TOKEN: не найден в config.json"
fi

echo ""
echo "============================================================"
echo "  👉 В Notion AI: Authentication выберите [ Bearer ]"
echo "============================================================"
echo ""