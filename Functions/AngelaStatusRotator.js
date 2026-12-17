// Functions/AngelaStatusRotator.js
// Angela 隨機狀態輪播：加權台詞池、每 10 分鐘更換、特殊台詞低機率、避免連續重複。
// Angela random status rotation: weighted line pools, 10-minute refresh,
// rare lines with low chance, never the same line twice in a row.
'use strict';
const { ActivityType } = require('discord.js');

const POOLS = {
    daily: [
        "I'm still here. Continue.",
        'It seems rather quiet today.',
        'I wonder what everyone is doing.',
        'Another peaceful day, perhaps.',
        "I've been watching the conversations.",
        'You may continue. I am listening.',
        'Someone has something to share, I presume?',
        'That was an interesting conversation.',
        "I wasn't expecting that.",
        "Please, don't mind me.",
        'I see. How interesting.',
        "There's no need to rush.",
        'I shall leave this running.',
        'It appears that someone is having fun.',
        'I wonder what will happen next.',
    ],
    library: [
        'The Library remains open.',
        'Another book awaits its reader.',
        'There is still much to be recorded.',
        'I wonder what the next volume will contain.',
        "Please return your books when you're done.",
        'Every story has its place here.',
        'The shelves are getting rather full.',
        'A new page has been turned.',
        'The records are being updated.',
        'I shall keep the lights on.',
        'The Library has not closed its doors.',
        'Some stories are worth remembering.',
    ],
    dry: [
        'I was not expecting this level of chaos.',
        'Must I really deal with this?',
        'That certainly happened.',
        "I shall pretend I didn't see that.",
        'Interesting choice of words.',
        'I have no comment.',
        'Please behave. Or at least try.',
        "I see we're doing this again.",
        'This is becoming a habit.',
        "I suppose that's one way to do it.",
        'My expectations were already low.',
        'I shall add that to the records.',
        'That was certainly unnecessary.',
        'I would appreciate a little silence.',
        'How troublesome.',
    ],
    server: [
        'Someone has joined the Library.',
        'Welcome. Make yourself comfortable.',
        'It seems someone has returned.',
        'The usual people are here.',
        'Someone is sharing something again.',
        'I wonder who will speak first.',
        'The chat is moving rather quickly.',
        'A new notification. How exciting.',
        'I see someone is still awake.',
        'It seems the Library is alive tonight.',
        "Don't forget to take a break.",
        'Someone should start a conversation.',
        'I wonder where everyone went.',
        'The silence is rather noticeable.',
        "I'll be here if you need anything.",
    ],
    rare: [
        '...I remember this place.',
        'Some things never change.',
        'I wonder if anyone remembers.',
        'The records are incomplete.',
        'Perhaps it is better this way.',
        'Not everything needs an answer.',
        'I shall remember this moment.',
        'For now, let things remain as they are.',
        "It is getting late, isn't it?",
        'The Library is still waiting.',
        'I wonder how long this will last.',
        'Until the next time, then.',
    ],
};

// 權重：日常 35 / 伺服器 30 / 幽默 20 / 圖書館 10 / 特殊 5
const WEIGHTS = { daily: 35, server: 30, dry: 20, library: 10, rare: 5 };
const INTERVAL_MS = 10 * 60 * 1000; // 每 10 分鐘

let lastKey = null;
let lastLine = null;

function pickPool() {
    const entries = Object.entries(WEIGHTS);
    // 深夜（0–5 點）稍微偏向安靜類台詞
    const hourLocal = new Date().getHours();
    const bias = hourLocal < 5 ? { server: 22, daily: 40 } : null;
    const weights = entries.map(([key]) => (bias && bias[key] != null ? bias[key] : WEIGHTS[key]));
    const total = weights.reduce((a, b) => a + b, 0);
    let roll = Math.random() * total;
    for (let i = 0; i < entries.length; i++) {
        roll -= weights[i];
        if (roll <= 0) return entries[i][0];
    }
    return 'daily';
}

function pickLine(key) {
    const pool = POOLS[key];
    let line = pool[Math.floor(Math.random() * pool.length)];
    // 避免連續出現相同台詞
    if (pool.length > 1) {
        let guard = 0;
        while (line === lastLine && guard++ < 5) {
            line = pool[Math.floor(Math.random() * pool.length)];
        }
    }
    return line;
}

function nextStatus() {
    let key = pickPool();
    // 特殊台詞出現後，下一次優先回到普通台詞
    if (lastKey === 'rare' && key === 'rare') key = 'daily';
    const line = pickLine(key);
    lastKey = key;
    lastLine = line;
    return line;
}

function startStatusRotation(client) {
    const apply = () => {
        try {
            client.user.setPresence({
                status: 'idle',
                activities: [{
                    name: 'customstatus',
                    type: ActivityType.Custom,
                    state: nextStatus(),
                }],
            });
        } catch (err) {
            console.error('[Status] 輪播更新失敗:', err.message);
        }
    };

    apply(); // 啟動時立刻套用一次
    const timer = setInterval(apply, INTERVAL_MS);
    if (timer.unref) timer.unref();
}

module.exports = { startStatusRotation, nextStatus, POOLS, WEIGHTS, INTERVAL_MS };
