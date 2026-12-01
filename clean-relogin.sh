#!/bin/bash
# Youplix V1 - Clean WhatsApp Sessions & Re-Login Script (Main + All Clients)
# Preserves database, VIPs, and routes while clearing broken/logged-out WhatsApp sessions.
set -e

echo "=========================================================="
echo "🧹 CLEANING OLD WHATSAPP SESSIONS (MAIN + ALL CLIENTS)"
echo "=========================================================="

# 1. Stop all PM2 processes first to prevent lock conflicts
pm2 stop all 2>/dev/null || true

# 2. Clean Main Bot WhatsApp session & stale pairing artifacts
echo "🗑️ Clearing Main Bot session..."
rm -rf /root/Youplix-V1/sessions/main/*
rm -f /root/Youplix-V1/pairing_code.json /root/Youplix-V1/pairing_code.txt /root/Youplix-V1/qr.png
mkdir -p /root/Youplix-V1/sessions/main

# 3. Clean ALL Client Bots WhatsApp sessions
if [ -d "/root/YouplixClients" ]; then
    for client_dir in /root/YouplixClients/*/; do
        [ -d "$client_dir" ] || continue
        client_name=$(basename "$client_dir")
        echo "🗑️ Clearing Client Bot session: $client_name"
        rm -rf "${client_dir}sessions/auth/"*
        rm -f "${client_dir}pairing_code.json" "${client_dir}pairing_code.txt" "${client_dir}qr.png"
        mkdir -p "${client_dir}sessions/auth"
    done
fi

# 4. Flush old PM2 logs so fresh QR / Pairing Codes are clean and easy to read
pm2 flush 2>/dev/null || true

# 5. Restart all PM2 bots
echo "🚀 Starting all bots fresh..."
pm2 restart all

echo ""
echo "=========================================================="
echo "✅ ALL SESSIONS CLEANED & BOTS RESTARTED!"
echo "=========================================================="
echo "👉 Main Bot ka QR / Pairing Code dekhne ke liye run karein:"
echo "   pm2 logs youplix-main --lines 50"
echo ""
echo "👉 Kisi client bot ka code dekhne ke liye run karein:"
echo "   pm2 logs youplix-client-<naam> --lines 50"
echo "=========================================================="
