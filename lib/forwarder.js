const { generateForwardMessageContent } = require('@whiskeysockets/baileys');
const { cleanCaption, POSTER_FOOTER } = require('./cleaner');

function formatJid(input) {
    if (!input) return null;
    let clean = input.trim();

    // If already full JID
    if (clean.endsWith('@g.us') || clean.endsWith('@s.whatsapp.net')) {
        return clean;
    }

    // Strip characters like +, -, spaces
    clean = clean.replace(/[^0-9]/g, '');

    // Format phone number to WhatsApp JID
    if (clean.startsWith('03')) {
        clean = '92' + clean.slice(1);
    }

    if (clean.length >= 10 && clean.length <= 15) {
        return `${clean}@s.whatsapp.net`;
    }

    // If it looks like a group timestamp ID e.g. 120363426065602556
    if (clean.startsWith('120') && clean.length > 15) {
        return `${clean}@g.us`;
    }

    return null;
}

/**
 * Unwrap nested container messages (ephemeral, viewOnce, documentWithCaption, etc.)
 */
function unwrapMessage(msgObj) {
    if (!msgObj) return msgObj;
    let m = msgObj;
    let iterations = 0;
    while (m && iterations < 5) {
        if (m.ephemeralMessage?.message) {
            m = m.ephemeralMessage.message;
        } else if (m.viewOnceMessageV2?.message) {
            m = m.viewOnceMessageV2.message;
        } else if (m.viewOnceMessage?.message) {
            m = m.viewOnceMessage.message;
        } else if (m.documentWithCaptionMessage?.message) {
            m = m.documentWithCaptionMessage.message;
        } else {
            break;
        }
        iterations++;
    }
    return m;
}

/**
 * Forwards quoted or original message directly to target JID without downloading
 * Attaches clean Youplix branding ONLY to posters/images. Trailers & documents stay clean.
 */
async function forwardWithoutDownload(sock, msg, targetJid, customPosterFooter = POSTER_FOOTER, isManualFwd = false, blockedList = [], { forwardQuoted = true } = {}) {
    if (!msg || !msg.message || !targetJid) return null;

    let rawMessage = unwrapMessage(msg.message);

    const contextInfo = rawMessage?.extendedTextMessage?.contextInfo ||
                        rawMessage?.imageMessage?.contextInfo ||
                        rawMessage?.videoMessage?.contextInfo ||
                        rawMessage?.documentMessage?.contextInfo ||
                        rawMessage?.audioMessage?.contextInfo ||
                        rawMessage?.stickerMessage?.contextInfo;

    let messageToForward = { ...rawMessage };

    // If user quoted a message (e.g. .fwd command)
    if (forwardQuoted && contextInfo?.quotedMessage) {
        messageToForward = { ...unwrapMessage(contextInfo.quotedMessage) };
    }

    const isFooterDisabled = !customPosterFooter || ['off', 'none', 'clean', 'false', '0'].includes(String(customPosterFooter).trim().toLowerCase());

    // 1. Photos / Posters -> Attach clean footer ONLY if not disabled
    if (messageToForward.imageMessage) {
        messageToForward.imageMessage = { ...messageToForward.imageMessage };
        let footer = isFooterDisabled ? '' : (customPosterFooter || POSTER_FOOTER);
        messageToForward.imageMessage.caption = cleanCaption(messageToForward.imageMessage.caption, footer, blockedList);
    } 
    // 2. Videos / Trailers -> Clean ads, 100% clean with NO forced footer
    else if (messageToForward.videoMessage) {
        messageToForward.videoMessage = { ...messageToForward.videoMessage };
        messageToForward.videoMessage.caption = cleanCaption(messageToForward.videoMessage.caption, '', blockedList);
    } 
    // 3. Documents / Files -> Clean ads, 100% clean with NO forced footer
    else if (messageToForward.documentMessage) {
        messageToForward.documentMessage = { ...messageToForward.documentMessage };
        messageToForward.documentMessage.caption = cleanCaption(messageToForward.documentMessage.caption, '', blockedList);
    } 
    // 4. Text Messages
    else if (messageToForward.extendedTextMessage) {
        let footer = isFooterDisabled ? '' : (customPosterFooter || POSTER_FOOTER);
        messageToForward.extendedTextMessage = { ...messageToForward.extendedTextMessage };
        messageToForward.extendedTextMessage.text = cleanCaption(messageToForward.extendedTextMessage.text, footer, blockedList);
    } else if (messageToForward.conversation) {
        let footer = isFooterDisabled ? '' : (customPosterFooter || POSTER_FOOTER);
        messageToForward.conversation = cleanCaption(messageToForward.conversation, footer, blockedList);
    }

    try {
        // Generate WhatsApp forward message protobuf (preserves all media keys & hash)
        const forwardContent = generateForwardMessageContent({
            key: msg.key,
            message: messageToForward
        }, { force: true });

        // Direct relay to target JID
        return await sock.relayMessage(targetJid, forwardContent, {});
    } catch (err) {
        console.error('[FORWARD RELAY ERROR, TRYING FALLBACK]:', err.message);
        try {
            return await sock.relayMessage(targetJid, messageToForward, {});
        } catch (err2) {
            return await sock.sendMessage(targetJid, {
                forward: {
                    key: msg.key,
                    message: messageToForward
                },
                force: true
            });
        }
    }
}

module.exports = {
    formatJid,
    forwardWithoutDownload
};
