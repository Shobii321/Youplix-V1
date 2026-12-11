const fs = require('node:fs');
const path = require('node:path');
const { proto } = require('@whiskeysockets/baileys');

const pakistanDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
});

function dateKey(timestamp) {
    return pakistanDate.format(timestamp);
}

function postKey(group, id) {
    return JSON.stringify([group, id]);
}

function deliveryKey(group, id, target) {
    return JSON.stringify([group, id, target]);
}

function createDailyForwardArchive(directory) {
    let day;
    let journal;
    const posts = new Map();
    const removed = new Set();
    const delivered = new Set();

    function apply(entry) {
        if (entry.type === 'post') {
            const key = postKey(entry.group, entry.id);
            if (!removed.has(key)) posts.set(key, entry);
        } else if (entry.type === 'delete') {
            const key = postKey(entry.group, entry.id);
            removed.add(key);
            posts.delete(key);
        } else if (entry.type === 'delivered') {
            delivered.add(deliveryKey(entry.group, entry.id, entry.target));
        }
    }

    function openToday() {
        const today = dateKey(Date.now());
        if (today === day) return today;
        day = today;
        journal = path.join(directory, `daily-forward-${day}.jsonl`);
        posts.clear();
        removed.clear();
        delivered.clear();
        try {
            for (const line of fs.readFileSync(journal, 'utf8').split('\n')) {
                if (!line) continue;
                try { apply(JSON.parse(line)); } catch {}
            }
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }
        for (const name of fs.readdirSync(directory)) {
            const oldDay = name.match(/^daily-forward-(\d{4}-\d{2}-\d{2})\.jsonl$/)?.[1];
            if (oldDay && oldDay < day) {
                try { fs.unlinkSync(path.join(directory, name)); } catch {}
            }
        }
        return today;
    }

    function append(entry) {
        fs.appendFileSync(journal, '\n' + JSON.stringify(entry), 'utf8');
        apply(entry);
    }

    function capture(msg) {
        const { remoteJid: group, id } = msg.key || {};
        if (!group?.endsWith('@g.us') || !id || !msg.message) return;

        let message = msg.message;
        while (message.ephemeralMessage?.message || message.documentWithCaptionMessage?.message) {
            message = message.ephemeralMessage?.message || message.documentWithCaptionMessage.message;
        }
        if (message.protocolMessage?.type === 0 && message.protocolMessage.key?.id) {
            remove({ remoteJid: group, id: message.protocolMessage.key.id });
            return;
        }
        if (message.viewOnceMessage || message.viewOnceMessageV2 || message.viewOnceMessageV2Extension) return;
        const media = message.imageMessage || message.videoMessage || message.documentMessage;
        if (!media || media.viewOnce || (msg.key.fromMe && media.contextInfo?.isForwarded)) return;

        const timestamp = Number(msg.messageTimestamp) * 1000;
        if (!Number.isFinite(timestamp) || timestamp <= 0 || dateKey(timestamp) !== openToday()) return;
        const key = postKey(group, id);
        if (posts.has(key) || removed.has(key)) return;

        const encoded = proto.WebMessageInfo.encode({
            key: msg.key,
            message,
            messageTimestamp: msg.messageTimestamp
        }).finish();
        append({ type: 'post', group, id, timestamp, message: Buffer.from(encoded).toString('base64') });
    }

    function remove({ remoteJid: group, id } = {}) {
        if (!group?.endsWith('@g.us') || !id) return;
        openToday();
        if (!removed.has(postKey(group, id))) append({ type: 'delete', group, id });
    }

    function list(group) {
        const date = openToday();
        const entries = [...posts.values()]
            .filter(entry => entry.group === group)
            .sort((a, b) => a.timestamp - b.timestamp);
        return { date, entries };
    }

    function hasPost(entry) {
        openToday();
        return posts.has(postKey(entry.group, entry.id));
    }

    function wasDelivered(group, id, target) {
        openToday();
        return delivered.has(deliveryKey(group, id, target));
    }

    function markDelivered(group, id, target) {
        if (!group?.endsWith('@g.us') || !id || !target?.endsWith('@g.us')) return;
        if (!wasDelivered(group, id, target)) append({ type: 'delivered', group, id, target });
    }

    return { capture, remove, list, hasPost, wasDelivered, markDelivered };
}

function decodePost(entry) {
    return proto.WebMessageInfo.decode(Buffer.from(entry.message, 'base64'));
}

module.exports = { createDailyForwardArchive, decodePost, dateKey };
