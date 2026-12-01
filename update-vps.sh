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

# 2. Ensure npm packages (including Baileys) are up to date
echo "📦 Checking dependencies..."
npm install --omit=dev

# 3. Safely sync client entrypoints & libraries without corrupting wrapper files
if [ -d "/root/YouplixClients" ]; then
    echo "🔄 Syncing latest engine to all client bots..."
    for client_dir in /root/YouplixClients/*/; do
        [ -d "$client_dir" ] || continue
        if [ ! -L "${client_dir}lib" ]; then
            rm -rf "${client_dir}lib"
            ln -s /root/Youplix-V1/lib "${client_dir}lib"
        fi
        cat << 'EOF' > "${client_dir}bot.js"
// Youplix Auto-Updating Client Bot Entrypoint
process.env.YOUPLIX_IS_CLIENT = 'true';
process.env.YOUPLIX_INSTANCE_DIR = __dirname;
require("/root/Youplix-V1/bot.js");
EOF
    done
fi

# 4. Restart ALL bot processes cleanly in PM2
echo "🚀 Restarting all PM2 bots..."
pm2 restart all

echo "=========================================================="
echo "✅ YOUPLIX V1 UPDATED AND RESTARTED SUCCESSFULLY!"
echo "=========================================================="
pm2 status
