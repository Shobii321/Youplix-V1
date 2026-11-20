#!/bin/bash
# Youplix V1 - Bulletproof One-Click Git Update Script for VPS
set -e

echo "=========================================================="
echo "🔄 PULLING LATEST YOUPLIX V1 UPDATES FROM GITHUB"
echo "=========================================================="

cd /root/Youplix-V1

# 1. Fetch & Hard-Reset to ensure no local conflict blocks the update
git fetch origin main
git reset --hard origin/main

# 2. Sync latest lib & bot code to all deployed client bot instances
if [ -d "/root/YouplixClients" ]; then
    echo "🔄 Syncing latest engine to all client bots..."
    cp -rf lib/* /root/YouplixClients/*/lib/ 2>/dev/null || true
    cp -f bot.js /root/YouplixClients/*/bot.js 2>/dev/null || true
fi

# 3. Restart ALL bot processes cleanly in PM2
echo "🚀 Restarting all PM2 bots..."
pm2 restart all

echo "=========================================================="
echo "✅ YOUPLIX V1 UPDATED AND RESTARTED SUCCESSFULLY!"
echo "=========================================================="
pm2 status
