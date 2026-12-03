/**
 * Auto-Cleaner & Watermark Sanitizer for Youplix
 * Strips ads, external group names, phone numbers, payment details, and promotional links.
 * Attaches official clean Youplix VIP branding: "🎬 Posted By Youplix \n📞 03270321760"
 */

const POSTER_FOOTER = `🎬 *Posted By Youplix*`;
const MEDIA_FOOTER = ''; // No extra footer on trailers/documents

const SPAM_KEYWORDS = [
    'jazzcash', 'easypaisa', 'paytm', 'phonepe', 'gpay', 'upi', 'bank transfer', 'account no', 'account number',
    'payment', 'paid group', 'vip group', 'join group', 'join channel', 'fee', 'fees', 'rs.', 'rs', 'inr', 'pkr',
    'admin number', 'contact admin', 'dm for', 'inbox me', 'send screenshot', 'payment proof', 'vip membership',
    'subscribe', 't.me/', 'chat.whatsapp.com', 'wa.me/', 'instagram.com', 'bit.ly', 'cutt.ly', 'tinyurl.com',
    'posted by', 'shared by', 'uploaded by', 'credit', 'credits'
];

/**
 * Checks if text contains any blocked words or links from user's custom blocklist
 */
function containsBlockedContent(text, blockedList = []) {
    if (!text || !Array.isArray(blockedList) || blockedList.length === 0) return false;
    const lower = text.toLowerCase();
    return blockedList.some(item => {
        if (!item) return false;
        const cleanItem = item.trim().toLowerCase();
        return cleanItem && lower.includes(cleanItem);
    });
}

/**
 * Checks if a text message is pure spam / promotional text without actual media content
 */
function isSpamOnly(text, hasMedia = false, blockedList = []) {
    if (hasMedia) return false;
    if (!text) return true;

    const lower = text.toLowerCase();
    
    // If text has custom blocked items
    if (containsBlockedContent(text, blockedList)) {
        return true;
    }

    // If text has payment or join triggers and no movie title/media
    const hasSpamKeyword = SPAM_KEYWORDS.some(k => lower.includes(k) && !lower.includes('03270321760') && !lower.includes('03172719162') && !lower.includes('447743236156'));
    const hasPhone = /(?:\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4,6}/.test(text) && !text.includes('03270321760') && !text.includes('03172719162') && !text.includes('447743236156');
    const hasLink = /(https?:\/\/[^\s]+|chat\.whatsapp\.com\/[^\s]+|t\.me\/[^\s]+)/i.test(text);

    if ((hasSpamKeyword || hasLink || hasPhone) && text.length < 500) {
        return true;
    }
    return false;
}

/**
 * Cleans a caption by removing other group promotional text, external links, phone numbers, payment info.
 * Appends the clean Youplix footer:
 * 🎬 *Posted By Youplix*
 * 📞 03270321760
 */
function cleanCaption(rawText, customFooter = POSTER_FOOTER, blockedList = []) {
    if (!rawText) {
        return customFooter ? `${customFooter}` : '';
    }

    const lines = rawText.split('\n');
    const cleanedLines = [];

    for (let line of lines) {
        let trimmed = line.trim();
        if (!trimmed) continue;
        const lower = trimmed.toLowerCase();

        // 1. Skip custom blocked phrases or words
        if (containsBlockedContent(trimmed, blockedList)) {
            continue;
        }

        // 2. Skip external invite links / social channels
        if (/(chat\.whatsapp\.com|t\.me\/|wa\.me\/|joinchat|telegram\.me|instagram\.com|tiktok\.com|youtube\.com\/@)/i.test(lower)) {
            continue;
        }

        // 3. Skip other group branding/footers/watermarks (e.g. "Posted by X", "Shared by Y", "VIP Group", "Fees")
        if (
            (lower.includes('posted by') || lower.includes('shared by') || lower.includes('uploaded by') || lower.includes('channel') || lower.includes('group') || lower.includes('admin') || lower.includes('owner') || lower.includes('fees') || lower.includes('fee') || lower.includes('payment') || lower.includes('easypaisa') || lower.includes('jazzcash') || lower.includes('contact') || lower.includes('whatsapp')) &&
            !lower.includes('youplix') &&
            !lower.includes('03270321760') &&
            !lower.includes('03172719162') &&
            !lower.includes('447743236156')
        ) {
            continue;
        }

        // 4. Remove all external phone numbers from the line (preserve our numbers 03270321760, 03172719162 and 447743236156)
        let sanitizedLine = trimmed;
        if (!sanitizedLine.includes('03270321760') && !sanitizedLine.includes('03172719162') && !sanitizedLine.includes('447743236156')) {
            sanitizedLine = sanitizedLine.replace(/(?:\+?\d{1,3}[-.\s]?)?03\d{2}[-.\s]?\d{7}/g, '');
            sanitizedLine = sanitizedLine.replace(/(?:\+92|92)?[-.\s]?3\d{2}[-.\s]?\d{7}/g, '');
            sanitizedLine = sanitizedLine.replace(/\+?\d{10,14}/g, '');
        }

        // 5. Remove any HTTP / HTTPS URLs (unless internal or needed)
        sanitizedLine = sanitizedLine.replace(/https?:\/\/[^\s]+/gi, '');

        // 6. Clean extraneous trailing dashes, bullets or symbols leftover from removed text
        sanitizedLine = sanitizedLine.replace(/^[-•*~_|\s]+$/, '').trim();

        if (sanitizedLine.length > 0) {
            cleanedLines.push(sanitizedLine);
        }
    }

    let result = cleanedLines.join('\n').trim();

    // Attach Youplix clean footer ONLY if not explicitly disabled (e.g. 'off', 'none', empty)
    const isFooterOff = !customFooter || ['off', 'none', 'clean', 'false', '0'].includes(String(customFooter).trim().toLowerCase());
    if (!isFooterOff) {
        result = result ? `${result}\n\n${customFooter}` : customFooter;
    }

    return result;
}

module.exports = {
    POSTER_FOOTER,
    MEDIA_FOOTER,
    isSpamOnly,
    containsBlockedContent,
    cleanCaption
};
