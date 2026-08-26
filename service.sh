#!/usr/bin/env bash
set -e

SERVICE_NAME="remote-mcp-hub"
SERVICE_FILE="/etc/systemd/system/${SERVICE_NAME}.service"
APP_DIR="$(cd "$(dirname "$0")" && pwd)"
NODE_PATH="$(which node 2>/dev/null || echo "/usr/bin/node")"

ACTION="${1:-help}"

case "$ACTION" in
  install)
    if [ "$EUID" -ne 0 ]; then
      echo "❌ Для установки службы требуются права root. Запустите: sudo ./service.sh install"
      exit 1
    fi

    echo "[*] Создание службы systemd: $SERVICE_FILE..."
    cat <<EOF > "$SERVICE_FILE"
[Unit]
Description=Remote MCP Hub Server (Cloudflare Tunnel + Bearer Auth)
After=network.target network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${SUDO_USER:-root}
WorkingDirectory=$APP_DIR
ExecStart=$NODE_PATH $APP_DIR/src/server.js --tunnel
Restart=always
RestartSec=5
Environment=NODE_ENV=production
Environment=PORT=3800

# Security limits
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
EOF

    echo "[*] Перезагрузка демона systemd и запуск службы..."
    systemctl daemon-reload
    systemctl enable "$SERVICE_NAME"
    systemctl restart "$SERVICE_NAME"

    echo ""
    echo "============================================================================="
    echo "  ✅ Служба $SERVICE_NAME успешно установлена и запущена 24/7!"
    echo "============================================================================="
    echo ""
    echo "  Полезные команды:"
    echo "  - Посмотреть статус и URL туннеля:  sudo ./service.sh logs"
    echo "  - Проверить статус:                 sudo ./service.sh status"
    echo "  - Перезапустить службу:             sudo ./service.sh restart"
    echo "  - Остановить службу:                sudo ./service.sh stop"
    echo ""
    echo "[*] Ожидание поднятия туннеля (показ последних логов)..."
    sleep 3
    journalctl -o cat -u "$SERVICE_NAME" -n 20 --no-pager
    ;;

  status)
    systemctl status "$SERVICE_NAME"
    ;;

  logs)
    echo "[*] Просмотр чистых логов в реальном времени (Ctrl+C для выхода)..."
    journalctl -o cat -u "$SERVICE_NAME" -f
    ;;

  info)
    $APP_DIR/info.sh
    ;;

  restart)
    if [ "$EUID" -ne 0 ]; then
      echo "❌ Требуются права root. Запустите: sudo ./service.sh restart"
      exit 1
    fi
    echo "[*] Перезапуск службы $SERVICE_NAME..."
    systemctl restart "$SERVICE_NAME"
    echo "✅ Служба перезапущена."
    ;;

  stop)
    if [ "$EUID" -ne 0 ]; then
      echo "❌ Требуются права root. Запустите: sudo ./service.sh stop"
      exit 1
    fi
    echo "[*] Остановка службы $SERVICE_NAME..."
    systemctl stop "$SERVICE_NAME"
    echo "✅ Служба остановлена."
    ;;

  uninstall)
    if [ "$EUID" -ne 0 ]; then
      echo "❌ Требуются права root. Запустите: sudo ./service.sh uninstall"
      exit 1
    fi
    echo "[*] Удаление службы $SERVICE_NAME..."
    systemctl stop "$SERVICE_NAME" 2>/dev/null || true
    systemctl disable "$SERVICE_NAME" 2>/dev/null || true
    rm -f "$SERVICE_FILE"
    systemctl daemon-reload
    echo "✅ Служба $SERVICE_NAME удалена."
    ;;

  *)
    echo "Использование: ./service.sh {install|status|logs|restart|stop|uninstall}"
    echo ""
    echo "  install   - Установить и запустить сервер как фоновую службу 24/7 (systemd)"
    echo "  status    - Проверить статус службы"
    echo "  logs      - Смотреть логи и URL туннеля в реальном времени"
    echo "  restart   - Перезапустить службу"
    echo "  stop      - Остановить службу"
    echo "  uninstall - Удалить службу systemd"
    ;;
esac