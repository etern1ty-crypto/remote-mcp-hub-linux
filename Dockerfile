FROM node:20-alpine

WORKDIR /app

RUN apk add --no-cache curl bash libc6-compat

COPY package*.json ./
RUN npm install --production --no-audit --no-fund

COPY . .

# Download cloudflared inside container
RUN mkdir -p bin && \
    ARCH=$(uname -m) && \
    if [ "$ARCH" = "x86_64" ]; then CF_ARCH="amd64"; elif [ "$ARCH" = "aarch64" ] || [ "$ARCH" = "arm64" ]; then CF_ARCH="arm64"; else CF_ARCH="amd64"; fi && \
    curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$CF_ARCH" -o bin/cloudflared && \
    chmod +x bin/cloudflared

EXPOSE 3800

CMD ["node", "src/server.js", "--tunnel"]