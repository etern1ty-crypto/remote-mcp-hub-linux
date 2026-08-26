#!/usr/bin/env bash
set -e

SERVICE_NAME="remote-mcp-hub"
APP_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$APP_DIR"

echo "========================================================"
echo "  🔄 Перезапуск Remote MCP Hub Server..."
echo "========================================================"
echo ""

# Проверяем, запущена ли служба systemd
if systemctl is-active --quiet "$SERVICE_NAME" 2>/dev/null; then
    echo "[*] Обнаружена активная служба systemd ($SERVICE_NAME). Перезапуск..."
    if [ "$EUID" -ne 0 ]; then
        sudo systemctl restart "$SERVICE_NAME"
    else
        systemctl restart "$SERVICE_NAME"
    fi
    echo "✅ Служба перезапущена! Получение актуального URL туннеля..."
    sleep 2
    journalctl -u "$SERVICE_NAME" -n 25 --no-pager
    exit 0
fi

# Если не systemd, завершаем любые старые запущенные процессы сервера и cloudflared
echo "[*] Остановка предыдущих процессов сервера..."
pkill -f "src/server.js" 2>/dev/null || true
pkill -f "bin/cloudflared" 2>/dev/null || true
sleep 1

echo "[*] Запуск сервера с новым туннелем..."
exec ./start.sh