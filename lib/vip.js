/**
 * Youplix V1 - Isolated VIP Membership Manager
 * Strictly isolated per bot instance. Each bot stores and manages its own VIPs
 * in its own database/data.json.
 */

const fs = require('fs');
const path = require('path');
const { formatJid } = require('./forwarder');
const { getBotEnvironment } = require('./environment');
const { createDatabase } = require('./database');

let activeDb = null;

function getActiveDb() {
    if (!activeDb) {
        const env = getBotEnvironment();
        activeDb = createDatabase(env);
    }
    return activeDb;
}

function setVipDatabase(db) {
    activeDb = db;
}

/**
 * Format timestamp to readable date string (e.g. 25-Aug-2026)
 */
function formatDate(timestamp) {
    if (!timestamp) return 'N/A';
    const d = new Date(timestamp);
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

/**
 * Finds payment QR code image if placed in the bot directory
 */
function findPaymentQrImage() {
    const env = getBotEnvironment();
    const possibleNames = [
        'payment_qr.png', 'payment_qr.jpg', 'payment_qr.jpeg',
        'qr_payment.png', 'qr_payment.jpg', 'qr_payment.jpeg',
        'easypaisa_qr.png', 'easypaisa_qr.jpg', 'jazzcash_qr.png', 'jazzcash_qr.jpg'
    ];

    for (const name of possibleNames) {
        const fullPath = path.join(env.rootDir, name);
        if (fs.existsSync(fullPath)) {
            return fullPath;
        }
    }
    return null;
}

/**
 * Add or extend a VIP member in the bot's isolated database
 */
function addVipMember(phoneOrJid, days = 30, amount = 200, name = 'Member', plan = 'Monthly VIP (20 Movies/Day + Seasons)') {
    const db = getActiveDb();
    const cleanJid = formatJid(phoneOrJid);
    if (!cleanJid) return { success: false, message: '❌ Invalid phone number or JID' };

    const result = db.addVipMember(cleanJid, days, amount, name, plan);
    if (result.success) {
        const now = Date.now();
        const daysLeft = Math.ceil((result.member.expiryDate - now) / (1000 * 60 * 60 * 24));
        return {
            ...result,
            daysLeft,
            expiryFormatted: formatDate(result.member.expiryDate)
        };
    }
    return result;
}

/**
 * Remove a VIP member from the bot's isolated database
 */
function removeVipMember(query) {
    const db = getActiveDb();
    if (!query) return { success: false, message: 'Please specify a phone number or name.' };

    const member = db.getVipMember(query);
    if (!member) {
        return { success: false, message: `❌ Koi VIP member nahi mila: "${query}"` };
    }

    db.removeVipMember(query);
    return {
        success: true,
        member
    };
}

/**
 * Get details of a VIP member
 */
function getVipMember(query) {
    const db = getActiveDb();
    return db.getVipMember(query);
}

/**
 * Get all VIP members list from the bot's isolated database
 */
function getAllVipMembers() {
    const db = getActiveDb();
    const members = db.getAllVipMembers();
    return members.map(m => ({
        ...m,
        expiryFormatted: formatDate(m.expiryDate),
        startFormatted: formatDate(m.startDate)
    }));
}

/**
 * Check VIP expirations and send auto reminders (2 Days Before Expiry)
 */
async function checkVipExpirations(sock, ownerJid) {
    const db = getActiveDb();
    if (!sock) return;

    const members = db.getAllVipMembers();
    if (members.length === 0) return;

    const now = Date.now();

    for (const member of members) {
        const diffMs = member.expiryDate - now;
        const daysLeft = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

        // 1. Send Auto-Reminder when 2 days or 1 day is left and reminder not sent yet
        if (daysLeft <= 2 && daysLeft > 0 && !member.reminderSent && member.status === 'active') {
            try {
                const reminderText = 
`⚠️ *YOUPLIX VIP MEMBERSHIP EXPIRY REMINDER* ⚠️

Assalam-o-Alaikum *${member.name || 'VIP Member'}*! ✨
Aapki Youplix VIP Subscription me sirf *${daysLeft} din* baqi reh gaye hain! ⏳

📅 *Expiry Date:* ${formatDate(member.expiryDate)}
🍿 *Plan:* Daily 20 Movies & 3/4 Seasons HD Delivery

Apni uninterrupted service jari rakhne ke liye renewal fee send karein:

💳 *PAYMENT ACCOUNTS (Scan QR ya Direct Transfer):*
• *Account Title:* Shoaib
• *Easypaisa:* 03172719162
• *JazzCash:* 03172719162
• *NayaPay:* 03172719162
• *Raast ID:* 03172719162
• *Monthly Fee:* Rs. ${member.amount || 200}

📸 _QR Code scan karke ya number par send karke screenshot bhejein:_
📞 *WhatsApp Contact:* 03270321760

Shukriya! 👑`;

                const qrImagePath = findPaymentQrImage();
                if (qrImagePath) {
                    await sock.sendMessage(member.jid, {
                        image: fs.readFileSync(qrImagePath),
                        caption: reminderText
                    });
                } else {
                    await sock.sendMessage(member.jid, { text: reminderText });
                }

                member.reminderSent = true;
                db.data.updatedAt = Date.now();
                db._saveToDisk();
                console.log(`🔔 [VIP REMINDER]: Sent 2-day expiry alert to ${member.phone} (${member.name})`);

                if (ownerJid) {
                    await sock.sendMessage(ownerJid, {
                        text: `📢 *[VIP AUTO-REMINDER SENT]*\n\n👤 *Member:* ${member.name} (\`${member.phone}\`)\n⏳ *Days Left:* ${daysLeft} din\n📅 *Expiry:* ${formatDate(member.expiryDate)}\n💰 *Amount:* Rs. ${member.amount}\n💳 *Title:* Shoaib (03172719162)`
                    });
                }
            } catch (err) {
                console.error(`[VIP REMINDER ERROR] ${member.phone}:`, err.message);
            }
        }

        // 2. Mark Expired and Notify
        if (daysLeft <= 0 && member.status === 'active' && !member.expiredNotified) {
            member.status = 'expired';
            member.expiredNotified = true;
            db.data.updatedAt = Date.now();
            db._saveToDisk();

            try {
                const expiredText = 
`❌ *YOUPLIX VIP MEMBERSHIP EXPIRED* ❌

Assalam-o-Alaikum *${member.name || 'Member'}*!
Aapki Youplix VIP Subscription expire ho chuki hai. 

💳 *Renewal Accounts:*
• *Account Title:* Shoaib
• *Easypaisa / JazzCash / NayaPay / Raast:* 03172719162

🍿 Dubara activate karwane ke liye payment proof is WhatsApp number par send karein:
📞 *03270321760*

Shukriya! 👑`;

                await sock.sendMessage(member.jid, { text: expiredText });
                console.log(`⚠️ [VIP EXPIRED]: Notified ${member.phone}`);

                if (ownerJid) {
                    await sock.sendMessage(ownerJid, {
                        text: `⚠️ *[VIP MEMBER EXPIRED]*\n\n👤 *Member:* ${member.name} (\`${member.phone}\`)\n📅 *Expired On:* ${formatDate(member.expiryDate)}\n_Command to renew: \`.addvip ${member.phone} 30\`_`
                    });
                }
            } catch (err) {}
        }
    }
}

module.exports = {
    setVipDatabase,
    addVipMember,
    removeVipMember,
    getVipMember,
    getAllVipMembers,
    checkVipExpirations,
    findPaymentQrImage,
    formatDate
};
