#!/usr/bin/env bash
set -e

echo "============================================================================="
echo "  🚀 Remote MCP Hub | Установщик для Linux VDS / VPS Серверов"
echo "============================================================================="
echo ""

cd "$(dirname "$0")"

# 1. Проверка и автоматическая установка Node.js (если отсутствует)
echo "[1/4] Проверка Node.js в системе..."
if ! command -v node >/dev/null 2>&1; then
    echo "  - Node.js не найден. Попытка автоматической установки Node.js 20 LTS..."
    if command -v apt-get >/dev/null 2>&1; then
        export DEBIAN_FRONTEND=noninteractive
        apt-get update -y && apt-get install -y curl
        curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
        apt-get install -y nodejs
    elif command -v dnf >/dev/null 2>&1; then
        dnf module install -y nodejs:20/common || dnf install -y nodejs npm
    elif command -v yum >/dev/null 2>&1; then
        curl -fsSL https://rpm.nodesource.com/setup_20.x | bash -
        yum install -y nodejs
    elif command -v apk >/dev/null 2>&1; then
        apk add --no-cache nodejs npm curl
    elif command -v pacman >/dev/null 2>&1; then
        pacman -Sy --noconfirm nodejs npm curl
    else
        echo "❌ [ОШИБКА] Не удалось автоматически установить Node.js. Установите Node.js 18+ вручную."
        exit 1
    fi
fi

NODE_VER=$(node -v)
echo "  + Node.js готов ($NODE_VER)"

# 2. Установка зависимостей проекта
echo ""
echo "[2/4] Установка NPM зависимостей..."
npm install --no-audit --no-fund

# 3. Загрузка Cloudflare Tunnel (cloudflared)
echo ""
echo "[3/4] Подготовка модуля Cloudflare Tunnel..."
mkdir -p bin

ARCH="$(uname -m)"
if [ "$ARCH" = "x86_64" ]; then
    ARCH="amd64"
elif [ "$ARCH" = "aarch64" ] || [ "$ARCH" = "arm64" ]; then
    ARCH="arm64"
fi

if [ ! -f "bin/cloudflared" ]; then
    echo "  - Скачивание официального бинарника cloudflared (linux-$ARCH)..."
    DOWNLOAD_URL="https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$ARCH"
    if curl -fsSL "$DOWNLOAD_URL" -o bin/cloudflared; then
        chmod +x bin/cloudflared
        echo "  + Cloudflare Tunnel успешно установлен в bin/cloudflared"
    else
        echo "  - Не удалось предварительно загрузить cloudflared, сервер скачает его при запуске."
    fi
else
    chmod +x bin/cloudflared
    echo "  + Cloudflare Tunnel уже готов (bin/cloudflared)"
fi

# 4. Создание начального config.json (если нет)
echo ""
echo "[4/4] Проверка конфигурации..."
if [ ! -f "config.json" ]; then
    cp config.example.json config.json 2>/dev/null || true
    echo "  + Создан файл конфигурации config.json"
fi

chmod +x *.sh 2>/dev/null || true

echo ""
echo "============================================================================="
echo "  🎉 УСТАНОВКА УСПЕШНО ЗАВЕРШЕНА!"
echo "============================================================================="
echo ""
echo "  Варианты запуска сервера:"
echo ""
echo "  1️⃣  Быстрый запуск в текущей SSH-сессии (с туннелем):"
echo "      👉 ./start.sh"
echo ""
echo "  2️⃣  Запуск в фоновом режиме 24/7 (как служба systemd):"
echo "      👉 sudo ./service.sh install"
echo "      (сервер будет работать непрерывно даже после закрытия терминала)"
echo ""
echo "============================================================================="
echo ""