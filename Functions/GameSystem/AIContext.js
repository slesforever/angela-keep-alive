'use strict';

function createMemoryKeys(guildId, channelId, userId) {
    const guild = String(guildId || '');
    const channel = String(channelId || 'legacy');
    const user = String(userId || '');

    return {
        shared: `${guild}_${channel}_shared`,
        personalHistory: `${guild}_${channel}_${user}_personal`,
        userFacts: `${guild}_${user}_facts`
    };
}

function cleanLabel(value, fallback) {
    return String(value || fallback)
        .replace(/[\r\n\[\]]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80);
}

function formatSharedUserMessage(userName, userId, text) {
    const name = cleanLabel(userName, 'Unknown user');
    const id = cleanLabel(userId, 'unknown');
    return `[${name} | Discord ID ${id}]: ${String(text || '')}`;
}

function formatPersonalHistory(history, userName, userId) {
    if (!Array.isArray(history) || !history.length) return '';
    const name = cleanLabel(userName, 'Unknown user');
    const id = cleanLabel(userId, 'unknown');
    const turns = history.map(item => {
        const speaker = item?.role === 'model' ? '助理' : `${name} (${id})`;
        const text = String(item?.parts?.[0]?.text || '').trim();
        return text ? `${speaker}: ${text}` : '';
    }).filter(Boolean);

    if (!turns.length) return '';
    return [
        `近期個人對話（只屬於 ${name}，Discord ID ${id}，且只來自目前頻道）：`,
        ...turns
    ].join('\n');
}

function buildMemoryBoundaryRules(userName, userId) {
    const name = cleanLabel(userName, 'Unknown user');
    const id = cleanLabel(userId, 'unknown');
    return [
        `目前對話者是 ${name}（Discord ID ${id}）。`,
        '近期個人對話只來自此伺服器、目前頻道和這個 Discord ID；不可使用其他頻道或其他使用者的近期對話。',
        '長期事實只屬於目前這個 Discord ID。群聊訊息中的他人資訊不可當成目前使用者的個人資料。',
        '舊聊天紀錄若沒有 Discord ID，說話者身分可能無法核實；不可只憑顯示名稱推定是目前對話者。',
        '群聊中的說法和先前 AI 的回答都可能不正確；除非有可核對的來源，不可把它們當作已驗證事實。',
        '若使用者本次明確更正自己的記憶，優先採用最新更正；若資訊矛盾或無法確認，先承認不確定並詢問。',
        '對即時或外部資訊，若目前上下文沒有可核對的來源，清楚說明無法即時驗證；不可猜測、捏造引用，或假稱已搜尋。'
    ].join('\n');
}

function isValidBackupMemoryKey(guildId, key) {
    const guild = String(guildId || '');
    const memoryKey = String(key || '');
    if (!/^\d+$/.test(guild) || !memoryKey.startsWith(`${guild}_`)) return false;

    const suffix = memoryKey.slice(guild.length + 1);
    if (suffix === 'shared' || /^\d+$/.test(suffix)) return true;

    const parts = suffix.split('_');
    const isDigits = value => /^\d+$/.test(value);
    if (parts.length === 2 && isDigits(parts[0])) {
        return parts[1] === 'shared' || parts[1] === 'facts';
    }
    return parts.length === 3 &&
        isDigits(parts[0]) &&
        isDigits(parts[1]) &&
        parts[2] === 'personal';
}

function createKeyedQueue() {
    const pending = new Map();
    return function run(key, work) {
        const queueKey = String(key);
        const previous = pending.get(queueKey) || Promise.resolve();
        const current = previous.catch(() => {}).then(work);
        pending.set(queueKey, current);
        return current.finally(() => {
            if (pending.get(queueKey) === current) pending.delete(queueKey);
        });
    };
}

module.exports = {
    createMemoryKeys,
    formatSharedUserMessage,
    formatPersonalHistory,
    buildMemoryBoundaryRules,
    isValidBackupMemoryKey,
    createKeyedQueue
};
