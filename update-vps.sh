#!/bin/bash
# Youplix V1 - One-Click Git Update Script for VPS
set -e

echo "=========================================================="
echo "🔄 PULLING LATEST YOUPLIX V1 UPDATES FROM GITHUB"
echo "=========================================================="

cd /root/Youplix-V1

# 1. Pull latest code
git pull origin main

# 2. Install any new dependencies if package.json changed
npm install --omit=dev

# 3. Restart bot processes cleanly
pm2 restart youplix-main

echo "=========================================================="
echo "✅ UPDATED AND RESTARTED SUCCESSFULLY!"
echo "=========================================================="
pm2 status
