#!/bin/bash
# Youplix V1 - VPS Setup & Deployment Script for Ubuntu / Debian
set -e

echo "=========================================================="
echo "👑 YOUPLIX V1 - MULTI-TENANT VPS AUTOMATED DEPLOYMENT 👑"
echo "=========================================================="

# 1. Update system packages and install tools
echo "📦 [1/6] Updating system packages and installing Aria2c, FFmpeg..."
apt-get update -y
apt-get install -y aria2 ffmpeg curl

# Install yt-dlp binary if missing
if ! command -v yt-dlp &> /dev/null; then
    echo "🟢 Installing latest yt-dlp binary..."
    curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp
    chmod a+rx /usr/local/bin/yt-dlp
fi

# 2. Check and Install Node.js if missing
if ! command -v node &> /dev/null; then
    echo "🟢 [2/6] Installing Node.js LTS (v22)..."
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
    apt-get install -y nodejs
else
    echo "✅ [2/6] Node.js is already installed ($(node -v))"
fi

# 3. Check and Install PM2 globally
if ! command -v pm2 &> /dev/null; then
    echo "🟢 [3/6] Installing PM2 globally..."
    npm install -g pm2
else
    echo "✅ [3/6] PM2 is already installed ($(pm2 -v))"
fi

# 4. Setup directories
echo "📁 [4/6] Setting up Youplix directories..."
mkdir -p /root/Youplix-V1
mkdir -p /root/YouplixClients
mkdir -p /root/Youplix-V1/sessions/main
mkdir -p /root/Youplix-V1/database/backups
mkdir -p /root/Youplix-V1/logs
mkdir -p /root/Youplix-V1/downloads/temp

cd /root/Youplix-V1

# 5. Install dependencies
echo "📦 [5/6] Installing NPM dependencies..."
npm install --omit=dev

# 6. Verify automated tests
echo "🧪 Running isolation verification tests..."
npm test

# 7. Start Main Bot in PM2
echo "🚀 [6/6] Launching Main Bot with PM2..."
pm2 delete youplix-main 2>/dev/null || true
pm2 start ecosystem.config.js
pm2 save

echo ""
echo "=========================================================="
echo "🎉 YOUPLIX V1 MAIN BOT IS RUNNING ON YOUR VPS!"
echo "=========================================================="
echo "👉 To view QR code or Pairing Code, run:"
echo "   pm2 logs youplix-main"
echo ""
echo "👉 Open WhatsApp > Linked Devices > Scan QR / Enter Code."
echo "=========================================================="
