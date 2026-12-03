// Functions/LimbusNewscheck.js
// Twitter Nitter RSS + Steam 官方新聞 API + YouTube 頻道網址動態監測
//
// 本版為優化版，與原版行為一致，差別在：
//   1. 狀態檔改存 PLAYER_DATA_DIR，重啟不再遺失去重進度
//   2. 狀態改為 debounce + 原子寫入（.tmp → rename），不再卡 event loop
//   3. Nitter 節點加入失敗退避，避免失敗時每輪硬打
//   4. Twitter / Steam / YouTube 各自獨立輪詢節奏
//   5. 影片改挑接近 2Mbps 的畫質，不再先抓最大檔
//   6. 手動測試不再下載影片，避免 interaction 逾時
//   7. 通知頻道只 fetch 一次，不再每個帳號抓一次
//   8. Steam 抓 10 則（靠 recentIds 去重），降低漏新聞機率
//   9. 移除已停用的 X 直抓解析程式碼
//  10. lastFetchedId 一律取最大 snowflake，避免排序不一致造成漏抓
//  11. 縮短延遲：Steam/YouTube 60s、Twitter 180s，快取與節點冷卻同步調短
//  12. 一次補多則時不再漏訊息：送出成功才推進 lastFetchedId，失敗的下一輪自動補送
//  13. 單則失敗不再中斷整批，訊息之間加入間隔並自動重試一次
//  14. Steam 附件過大時退回純文字公告，避免整則被丟棄；去重清單容量 20 → 200
//  15. 狀態檔遺失時先從通知頻道歷史還原進度，不再直接建立新基準把停機期間的新聞吞掉
//  16. 加入看門狗：某來源超過 3 個週期沒成功取得資料就強制重試並警告
//  17. client 被 Watchdog 重生後會自動接回，不再抱著已銷毀的 client 無聲停擺
//  18. Steam 找不到上次識別碼時自動放大到 50 則，補回較長時間的缺口
//  19. 啟動時會記錄「距上次進度幾分鐘」，方便判斷這次補發的範圍
//  20. 推特來源改為三段式：官方 X API（X_BEARER_TOKEN）→ 自訂 RSS（TWITTER_RSS_FEEDS）→ Nitter 節點
//  21. Nitter 節點清單改為定期從公開健康清單自動更新，節點掛掉不用再改程式
//  22. 手動測試會清掉節點冷卻並重試全部來源；全部失敗時直接提示該怎麼設定
//  23. 免費 Nitter 節點已全數失效：沒有可用來源時推特監測自動停用，
//      不再每輪刷錯誤；手動測試會直接說明要設定什麼。Nitter 需 TWITTER_NITTER=on 才會嘗試
//  24. 新增 twitterapi.io 直讀時間軸（TWITTERAPI_IO_KEY）：RSS.app 等轉換器已抓不到 X，
//      這是最便宜的可用管道；預設輪詢放寬到 10 分鐘，避免按量計費爆掉
//  25. 免費 Nitter 節點換成 2026/12 實測還活著的站點（mie.foundation、xitter、teapaw 系列），
//      推特監測恢復預設啟用、不需要任何金鑰；要關掉請設 TWITTER_NITTER=off
//  26. 金鑰來源（X_BEARER_TOKEN／TWITTERAPI_IO_KEY）失效時不再整個掛掉：
//      例如 X API 回 401 就暫停 30 分鐘並自動退回免費 Nitter 節點，手動測試也會說明該刪哪個變數
//
// 可直接覆蓋 Functions/LimbusNewscheck.js

const { EmbedBuilder, AttachmentBuilder } = require('discord.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);

const fetch = (...args) => import('node-fetch').then(({ default: fetch }) => fetch(...args));

const MONITORED_USERS = (process.env.TARGET_USERS || 'LimbusCompany_B,ProjMoonStudio')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

let notifyChannelId = process.env.NOTIFY_CHANNEL_ID || '1402282604165730348';
const PING_ROLE = process.env.PING_ROLE_MENTION || '<@&1406984068725211177>';
const STEAM_APP_ID = '1973530';

// 各來源獨立節奏
const CHECK_INTERVAL = Number(process.env.CHECK_INTERVAL_MS || 60 * 1000);
let TWITTER_CHECK_INTERVAL = Number(process.env.TWITTER_CHECK_INTERVAL_MS || 3 * 60 * 1000);
// 必須小於輪詢間隔，否則每兩輪會被跳過一次，實際延遲直接翻倍
const TWITTER_MIN_FETCH_GAP_MS = Number(process.env.TWITTER_MIN_FETCH_GAP_MS || 2 * 60 * 1000);
const TWITTER_CACHE_TTL_MS = Number(process.env.TWITTER_CACHE_TTL_MS || 4 * 60 * 1000);

const STEAM_NEWS_COUNT_AUTO = Number(process.env.STEAM_NEWS_COUNT_AUTO || 10);
const STEAM_NEWS_COUNT_MANUAL = Number(process.env.STEAM_NEWS_COUNT_MANUAL || 5);
const STEAM_FETCH_TIMEOUT_MS = Number(process.env.STEAM_FETCH_TIMEOUT_MS || 5000);

// 影片目標碼率：挑最接近這個值的變體，避免先抓最大檔而超限失敗
const TARGET_VIDEO_BITRATE = Number(process.env.TARGET_VIDEO_BITRATE || 2000000);
const MAX_VIDEO_BYTES = 24 * 1024 * 1024;

const STEAM_CLAN_IMAGE_BASE = 'https://steamcdn-a.akamaihd.net/steamcommunity/public/images/clans/';

// 一次補很多則時，訊息之間留一點間隔，避免撞到 Discord 的頻道速率限制
const SEND_GAP_MS = Number(process.env.NEWS_SEND_GAP_MS || 1200);
const SEND_RETRY_DELAY_MS = Number(process.env.NEWS_SEND_RETRY_DELAY_MS || 4000);

const YOUTUBE_HANDLE = (process.env.YOUTUBE_HANDLE || 'ProjectMoonOfficial').replace(/^@/, '');
const YOUTUBE_PAGE_URL = process.env.YOUTUBE_PAGE_URL || `https://www.youtube.com/@${YOUTUBE_HANDLE}`;

// 2026/12 實測存活、且 RSS 有實際推文內容的免費節點（舊的 netbub / xcancel / poast 已死）
const TIMELINE_ENDPOINTS = (process.env.X_TIMELINE_ENDPOINTS ||
    'https://nitter.mie.foundation/{user}/rss,https://xitter.cf/{user}/rss,https://teapaw.org/{user}/rss,https://xitter.gq/{user}/rss,https://nitter.gq/{user}/rss,https://teapawt.net/{user}/rss,https://goyimx.com/{user}/rss')
    .split(',')
    .map(s => s.trim().replace(/\/$/, ''))
    .filter(Boolean);

// 推特來源優先順序：官方 X API → twitterapi.io → 每個帳號的自訂 RSS → 免費 Nitter 節點（預設）
const X_BEARER_TOKEN = String(process.env.X_BEARER_TOKEN || process.env.TWITTER_BEARER_TOKEN || '').trim();
// twitterapi.io：讀公開推文用，不需要自己的 X 帳號，按「回傳的推文數」計費（約 $0.15／1000 則）
const TWITTERAPI_IO_KEY = String(process.env.TWITTERAPI_IO_KEY || process.env.TWITTERAPI_KEY || '').trim();
const TWITTER_RSS_FEEDS = parseFeedMap(process.env.TWITTER_RSS_FEEDS || '');

// 免費 Nitter 節點：部分站點仍正常供應 RSS（見上面的清單），所以預設就走免費路線，不用任何金鑰。
// 節點會來來去去，掛掉時程式有退避 + 動態清單；不想用可設 TWITTER_NITTER=off 整段關掉。
const TWITTER_NITTER_ENABLED = !/^(0|off|false|no)$/i.test(String(process.env.TWITTER_NITTER || '').trim());
const TWITTER_SOURCE = X_BEARER_TOKEN
    ? 'x_api'
    : (TWITTERAPI_IO_KEY
        ? 'twitterapi_io'
        : (TWITTER_RSS_FEEDS.size ? 'custom_rss' : (TWITTER_NITTER_ENABLED ? 'nitter' : 'disabled')));
const TWITTER_DISABLED = TWITTER_SOURCE === 'disabled';

// twitterapi.io 按回傳的推文數計費，每 3 分鐘抓一次會很貴；沒有手動指定間隔時自動放寬到 10 分鐘
if (!process.env.TWITTER_CHECK_INTERVAL_MS && TWITTER_SOURCE === 'twitterapi_io') {
    TWITTER_CHECK_INTERVAL = 10 * 60 * 1000;
}

// 例：TWITTER_RSS_FEEDS="LimbusCompany_B=https://rss.app/feeds/xxx.xml,ProjMoonStudio=https://..."
function parseFeedMap(raw) {
    const map = new Map();
    for (const part of String(raw).split(',')) {
        const eq = part.indexOf('=');
        if (eq <= 0) continue;
        const handle = part.slice(0, eq).trim().replace(/^@/, '').toLowerCase();
        const url = part.slice(eq + 1).trim();
        if (handle && /^https?:\/\//i.test(url)) map.set(handle, url);
    }
    return map;
}

// 狀態檔跟著其他玩家資料一起走，Render 重啟不會清空
const DATA_DIR = process.env.PLAYER_DATA_DIR || path.join(process.cwd(), 'data');
const STATE_FILE = path.join(DATA_DIR, 'newscheck-state.json');
const RECENT_TTL_MS = 30 * 60 * 1000;

const TWITTER_NODE_MIN_COOLDOWN_MS = Number(process.env.TWITTER_NODE_MIN_COOLDOWN_MS || 30 * 1000);
const TWITTER_NODE_MAX_COOLDOWN_MS = Number(process.env.TWITTER_NODE_MAX_COOLDOWN_MS || 5 * 60 * 1000);

let loopTimer = null;
let twitterTimer = null;
let supervisorTimer = null;
let twitterLock = false;
let steamLock = false;
let youtubeLock = false;

// Watchdog 重生時會先 client.destroy() 再登入，
// 這裡保留最新可用的 client，讓監測循環能接回去，而不是一直抱著死掉的物件。
let activeClient = null;
let clientDownLogged = false;

function bindClient(client) {
    if (client && client !== activeClient) {
        activeClient = client;
        console.log('[LimbusNewscheck] 已綁定 Discord client');
    }
    return activeClient;
}

function isClientUsable(client) {
    if (!client) return false;
    // 已連上 gateway 就一定能用；還在連線中就讓 REST 先試；
    // 只有確定被 destroy 又沒 ready 才視為不可用。
    if (typeof client.isReady === 'function' && client.isReady()) return true;
    return client.destroyed !== true;
}

// 每個來源的健康狀態：太久沒成功取得資料就由看門狗強制重試
const sourceHealth = {
    steam: { name: 'Steam', interval: CHECK_INTERVAL, lastOkAt: 0, lastRunAt: 0 },
    youtube: { name: 'YouTube', interval: CHECK_INTERVAL, lastOkAt: 0, lastRunAt: 0 },
    twitter: { name: 'Twitter', interval: TWITTER_CHECK_INTERVAL, lastOkAt: 0, lastRunAt: 0 }
};

function triggerCheck(key, client = null) {
    if (key === 'twitter' && TWITTER_DISABLED) return;
    const health = sourceHealth[key];
    const target = bindClient(client);
    if (health) health.lastRunAt = Date.now();

    if (!isClientUsable(target)) {
        if (!clientDownLogged) {
            clientDownLogged = true;
            console.warn('[LimbusNewscheck] client 目前不可用（可能正在重生），監測暫停，恢復後會自動接回');
        }
        return;
    }
    clientDownLogged = false;

    if (key === 'steam') void checkSteamUpdates(target, false, null);
    else if (key === 'youtube') void checkYouTubeUpdates(target, false, null);
    else if (key === 'twitter') void checkTwitterUpdates(target, false, null);
}

function startSupervisor() {
    if (supervisorTimer) return;

    supervisorTimer = setInterval(() => {
        const now = Date.now();

        for (const key of Object.keys(sourceHealth)) {
            if (key === 'twitter' && TWITTER_DISABLED) continue;
            const health = sourceHealth[key];
            const staleFor = now - health.lastOkAt;
            const threshold = Math.max(health.interval * 3, 5 * 60 * 1000);

            if (staleFor < threshold) continue;
            if (now - health.lastRunAt < health.interval) continue;

            console.warn(`⚠️ [LimbusNewscheck] ${health.name} 已 ${Math.round(staleFor / 60000)} 分鐘沒有成功取得資料，強制重試`);
            triggerCheck(key);
        }
    }, 60_000);

    if (typeof supervisorTimer.unref === 'function') supervisorTimer.unref();
}

const userStates = new Map(); // userId -> { lastFetchedId, recentIds, lastRequestAt }
const feedCache = new Map(); // userId -> { fetchedAt, items }

// Nitter 節點退避
const nodeFailures = new Map();
const nodeCooldownUntil = new Map();

const steamState = {
    lastSteamNewsId: null,
    recentIds: new Map()
};
const youtubeState = {
    channelId: null,
    lastVideoId: null,
    lastPublishedAt: null,
    recentIds: new Map()
};

function ensureStateDir() {
    if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
    }
}

function getUserState(userId) {
    if (!userStates.has(userId)) {
        userStates.set(userId, {
            lastFetchedId: null,
            recentIds: new Map(),
            lastRequestAt: 0
        });
    }
    return userStates.get(userId);
}

function cleanupRecent(map) {
    const now = Date.now();
    for (const [id, ts] of map.entries()) {
        if (now - ts > RECENT_TTL_MS) {
            map.delete(id);
        }
    }
}

function rememberRecent(map, id) {
    cleanupRecent(map);
    map.set(String(id), Date.now());
}

function isRecent(map, id) {
    cleanupRecent(map);
    return map.has(String(id));
}

function truncateText(str, maxLen = 100) {
    if (!str) return '';
    const clean = String(str).trim();
    return clean.length > maxLen ? clean.slice(0, maxLen) + '...' : clean;
}

function escapeRegExp(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractBlock(xml, tagName) {
    const regex = new RegExp(`<${escapeRegExp(tagName)}\\b[\\s\\S]*?</${escapeRegExp(tagName)}>`, 'g');
    return [...xml.matchAll(regex)].map(m => m[0]);
}

function extractTag(block, tagName) {
    const regex = new RegExp(`<${escapeRegExp(tagName)}(?:\\s[^>]*)?>([\\s\\S]*?)</${escapeRegExp(tagName)}>`, 'i');
    return block.match(regex)?.[1]?.trim() ?? null;
}

function extractAttr(block, tagName, attrName) {
    const regex = new RegExp(`<${escapeRegExp(tagName)}\\b[^>]*${escapeRegExp(attrName)}=["']([^"']+)["'][^>]*>`, 'i');
    return block.match(regex)?.[1]?.trim() ?? null;
}

function decodeXmlEntities(text) {
    return String(text)
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, ' ');
}

function stripHtml(text) {
    return String(text || '')
        .replace(/<\/?[^>]+(>|$)/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function normalizeSteamContents(raw = '') {
    return String(raw).replace(/\{STEAM_CLAN_IMAGE\}/g, STEAM_CLAN_IMAGE_BASE);
}

function extractSteamImages(raw = '') {
    const text = normalizeSteamContents(raw);
    const images = [];

    for (const m of text.matchAll(/\[img\]([\s\S]*?)\[\/img\]/gi)) {
        const url = m[1].trim();
        if (/^https?:\/\//i.test(url)) images.push(url);
    }

    return [...new Set(images)];
}

function stripSteamContent(raw = '') {
    return normalizeSteamContents(raw)
        .replace(/\[img\][\s\S]*?\[\/img\]/gi, '')
        .replace(/<\/?[^>]+(>|$)/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function guessFileExtension(contentType = '', url = '') {
    const ct = String(contentType).toLowerCase();
    if (ct.includes('image/png')) return 'png';
    if (ct.includes('image/jpeg')) return 'jpg';
    if (ct.includes('image/jpg')) return 'jpg';
    if (ct.includes('image/gif')) return 'gif';
    if (ct.includes('image/webp')) return 'webp';

    const cleanUrl = String(url).split('?')[0].toLowerCase();
    const match = cleanUrl.match(/\.([a-z0-9]{3,4})$/);
    if (match?.[1]) return match[1];

    return 'png';
}

async function downloadSteamImage(url, itemGid, index) {
    try {
        const response = await fetchWithTimeout(url, {}, STEAM_FETCH_TIMEOUT_MS);
        if (!response.ok) return null;

        const contentType = response.headers.get('content-type') || '';
        const ext = guessFileExtension(contentType, url);
        const filename = `steam-${itemGid}-${index + 1}.${ext}`;
        const buffer = Buffer.from(await response.arrayBuffer());

        return new AttachmentBuilder(buffer, { name: filename });
    } catch (_) {
        return null;
    }
}

async function buildSteamAnnouncementPayload(item) {
    const imageUrls = extractSteamImages(item.contents || '');
    const cleanContent = stripSteamContent(item.contents || '');

    const summary = cleanContent.length > 900
        ? `${cleanContent.slice(0, 900)}...`
        : (cleanContent || '（沒有內容）');

    const attachments = [];
    const downloaded = await Promise.all(
        imageUrls.slice(0, 10).map((url, idx) => downloadSteamImage(url, item.gid, idx))
    );

    for (const file of downloaded) {
        if (file) attachments.push(file);
    }

    const embeds = [];

    const firstEmbed = new EmbedBuilder()
        .setTitle(`📢 ${item.title}`)
        .setURL(item.url)
        .setDescription(summary)
        .setColor(0x1a3a6c)
        .setFooter({ text: `來源: Steam 官方新聞中心 | 識別碼: ${item.gid}` })
        .setTimestamp();

    if (attachments[0]) {
        firstEmbed.setImage(`attachment://${attachments[0].name}`);
    }

    embeds.push(firstEmbed);

    for (let i = 1; i < attachments.length && embeds.length < 10; i++) {
        embeds.push(
            new EmbedBuilder()
                .setColor(0x1a3a6c)
                .setImage(`attachment://${attachments[i].name}`)
                .setFooter({ text: `圖片 ${i + 1}/${attachments.length}` })
        );
    }

    return { embeds, files: attachments };
}

// ── 狀態持久化 ───────────────────────────────────────────────

function loadState() {
    try {
        if (!fs.existsSync(STATE_FILE)) return;

        const raw = fs.readFileSync(STATE_FILE, 'utf8');
        const data = JSON.parse(raw);

        if (data?.savedAt) {
            const gapMs = Date.now() - Date.parse(data.savedAt);
            if (Number.isFinite(gapMs) && gapMs > 10 * 60 * 1000) {
                console.log(`🕒 [LimbusNewscheck] 距上次儲存進度已 ${Math.round(gapMs / 60000)} 分鐘，會嘗試補發這段時間的新聞`);
            }
        }

        if (data?.users && typeof data.users === 'object') {
            for (const [userId, info] of Object.entries(data.users)) {
                const state = getUserState(userId);
                state.lastFetchedId = info?.lastFetchedId ? String(info.lastFetchedId) : null;
                state.recentIds.clear();

                if (Array.isArray(info?.recentIds)) {
                    for (const id of info.recentIds) {
                        state.recentIds.set(String(id), Date.now());
                    }
                }
            }
        }

        if (data?.steam) {
            steamState.lastSteamNewsId = data.steam.lastSteamNewsId ? String(data.steam.lastSteamNewsId) : null;
            steamState.recentIds.clear();

            if (Array.isArray(data.steam.recentIds)) {
                for (const id of data.steam.recentIds) {
                    steamState.recentIds.set(String(id), Date.now());
                }
            }
        }

        if (data?.youtube) {
            youtubeState.channelId = data.youtube.channelId ? String(data.youtube.channelId) : null;
            youtubeState.lastVideoId = data.youtube.lastVideoId ? String(data.youtube.lastVideoId) : null;
            youtubeState.lastPublishedAt = data.youtube.lastPublishedAt ? String(data.youtube.lastPublishedAt) : null;
            youtubeState.recentIds.clear();

            if (Array.isArray(data.youtube.recentIds)) {
                for (const id of data.youtube.recentIds) {
                    youtubeState.recentIds.set(String(id), Date.now());
                }
            }
        }
    } catch (err) {
        console.warn(`[LimbusNewscheck] 載入狀態失敗：${err.message}`);
    }
}

function serializeState() {
    const users = {};
    for (const [userId, state] of userStates.entries()) {
        cleanupRecent(state.recentIds);
        users[userId] = {
            lastFetchedId: state.lastFetchedId,
            recentIds: [...state.recentIds.keys()].slice(-200)
        };
    }

    cleanupRecent(steamState.recentIds);
    cleanupRecent(youtubeState.recentIds);

    return {
        users,
        steam: {
            lastSteamNewsId: steamState.lastSteamNewsId,
            recentIds: [...steamState.recentIds.keys()].slice(-200)
        },
        youtube: {
            channelId: youtubeState.channelId,
            lastVideoId: youtubeState.lastVideoId,
            lastPublishedAt: youtubeState.lastPublishedAt,
            recentIds: [...youtubeState.recentIds.keys()].slice(-200)
        },
        savedAt: new Date().toISOString()
    };
}

// debounce：一輪內多次呼叫只寫一次，且不阻塞 event loop
let saveTimer = null;
let savePending = false;

function saveState() {
    savePending = true;
    if (saveTimer) return;

    saveTimer = setTimeout(() => {
        saveTimer = null;
        void flushState();
    }, 1500);

    if (typeof saveTimer.unref === 'function') saveTimer.unref();
}

async function flushState() {
    if (!savePending) return;
    savePending = false;

    const tmpFile = `${STATE_FILE}.tmp`;
    try {
        ensureStateDir();
        await fs.promises.writeFile(tmpFile, JSON.stringify(serializeState(), null, 2), 'utf8');
        await fs.promises.rename(tmpFile, STATE_FILE);
    } catch (err) {
        console.warn(`[LimbusNewscheck] 儲存狀態失敗：${err.message}`);
    }
}

// Render 重啟後狀態檔若被清掉，原本會直接建立新基準，停機期間的新聞就永遠不補發。
// 這裡先從通知頻道最近的訊息把上次進度撈回來，撈不到才真的建立新基準。
async function recoverPointersFromChannel(client) {
    const twitterMissing = MONITORED_USERS.filter(user => !getUserState(user).lastFetchedId);
    const needsSteam = !steamState.lastSteamNewsId;
    const needsYoutube = !youtubeState.lastVideoId;

    if (!needsSteam && !needsYoutube && !twitterMissing.length) return 0;
    if (!isClientUsable(client)) return 0;

    const channel = await client.channels.fetch(notifyChannelId).catch(() => null);
    if (!channel?.messages?.fetch) return 0;

    const messages = await channel.messages.fetch({ limit: 100 }).catch(() => null);
    if (!messages?.size) return 0;

    let steamId = null;
    let youtubeId = null;
    const tweetIds = new Map();

    // 由新到舊，每個來源取最近一次送出的那一則
    for (const msg of messages.values()) {
        for (const embed of msg.embeds || []) {
            if (steamId) continue;
            const match = String(embed?.footer?.text || '').match(/識別碼:\s*(\d+)/);
            if (match) steamId = match[1];
        }

        const text = msg.content || '';

        if (!youtubeId) {
            const match = text.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]{11})/);
            if (match) youtubeId = match[1];
        }

        for (const match of text.matchAll(/(?:vx|fx)twitter\.com\/([A-Za-z0-9_]+)\/status\/(\d+)/g)) {
            const handle = match[1].toLowerCase();
            if (!tweetIds.has(handle)) tweetIds.set(handle, match[2]);
        }
    }

    let recovered = 0;

    if (needsSteam && steamId) {
        steamState.lastSteamNewsId = steamId;
        recovered++;
        console.log(`🧩 [Steam] 已從通知頻道歷史還原上次進度：${steamId}`);
    }

    if (needsYoutube && youtubeId) {
        youtubeState.lastVideoId = youtubeId;
        recovered++;
        console.log(`🧩 [YouTube] 已從通知頻道歷史還原上次進度：${youtubeId}`);
    }

    for (const user of twitterMissing) {
        const id = tweetIds.get(user.toLowerCase());
        if (!id) continue;
        getUserState(user).lastFetchedId = id;
        recovered++;
        console.log(`🧩 [Twitter][${user}] 已從通知頻道歷史還原上次進度：${id}`);
    }

    if (recovered) {
        saveState();
        await flushState();
    }

    return recovered;
}

// ── 共用工具 ─────────────────────────────────────────────────

function fetchWithTimeout(url, options = {}, timeoutMs = 4500) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    return fetch(url, {
        ...options,
        signal: controller.signal,
        headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            ...(options.headers || {})
        }
    }).finally(() => clearTimeout(timeout));
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// 送訊息：失敗先等一會重試一次；仍失敗且有備援 payload 就改送備援（例如拿掉附件）
async function sendWithRetry(channel, payload, fallbackBuilder = null) {
    let lastError = null;

    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            return await channel.send(payload);
        } catch (error) {
            lastError = error;
            if (attempt === 0) await sleep(SEND_RETRY_DELAY_MS);
        }
    }

    if (fallbackBuilder) {
        return channel.send(await fallbackBuilder());
    }

    throw lastError;
}

function withTimeout(promise, timeoutMs, label) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timeout (${timeoutMs}ms)`)), timeoutMs);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function compareSnowflakeIds(a, b) {
    if (a === b) return 0;

    const aNum = /^\d+$/.test(String(a));
    const bNum = /^\d+$/.test(String(b));

    if (aNum && bNum) {
        const aa = BigInt(a);
        const bb = BigInt(b);
        return aa > bb ? 1 : -1;
    }

    return String(a).localeCompare(String(b));
}

function compareTweetFreshness(a, b) {
    const aTime = Date.parse(a?.createdAt || '');
    const bTime = Date.parse(b?.createdAt || '');

    if (Number.isFinite(aTime) && Number.isFinite(bTime) && aTime !== bTime) {
        return bTime - aTime;
    }

    return compareSnowflakeIds(b?.id || '', a?.id || '');
}

// 一律取最大 snowflake，不依賴排序結果
function pickNewestId(items) {
    if (!items?.length) return null;
    return items
        .map(item => String(item.id))
        .reduce((a, b) => (compareSnowflakeIds(a, b) >= 0 ? a : b));
}

// ── Nitter 節點退避 ──────────────────────────────────────────

function isNodeReady(nodeTemplate) {
    return (nodeCooldownUntil.get(nodeTemplate) || 0) <= Date.now();
}

function markNodeOk(nodeTemplate) {
    nodeFailures.delete(nodeTemplate);
    nodeCooldownUntil.delete(nodeTemplate);
}

function markNodeFailed(nodeTemplate) {
    const failures = (nodeFailures.get(nodeTemplate) || 0) + 1;
    nodeFailures.set(nodeTemplate, failures);

    const backoff = Math.min(
        TWITTER_NODE_MAX_COOLDOWN_MS,
        TWITTER_NODE_MIN_COOLDOWN_MS * 2 ** (failures - 1)
    );

    nodeCooldownUntil.set(nodeTemplate, Date.now() + backoff);
    console.warn(`⚠️ [Twitter] ${nodeTemplate} 失敗 ${failures} 次，冷卻 ${Math.round(backoff / 1000)}s`);
}

// ── 節點清單自動更新 + 其他推特來源 ─────────────────────────

const NITTER_DISCOVERY_URL = process.env.NITTER_DISCOVERY_URL || 'https://status.d420.de/api/v1/instances';
const NITTER_DISCOVERY_TTL_MS = Number(process.env.NITTER_DISCOVERY_TTL_MS || 30 * 60 * 1000);

let discoveredNodes = [];
let discoveredAt = 0;

// Nitter 節點來來去去，改成定期抓公開的節點健康清單，不用每次改程式
async function discoverNitterNodes() {
    if (discoveredNodes.length && Date.now() - discoveredAt < NITTER_DISCOVERY_TTL_MS) return discoveredNodes;
    discoveredAt = Date.now();

    try {
        const res = await fetchWithTimeout(NITTER_DISCOVERY_URL, { headers: { accept: 'application/json' } }, 6000);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const data = await res.json();
        const hosts = Array.isArray(data?.hosts) ? data.hosts : [];
        const nodes = hosts
            .filter(h => h?.rss === true && typeof h?.url === 'string')
            .sort((a, b) => (b.points || 0) - (a.points || 0))
            .slice(0, 6)
            .map(h => `${h.url.replace(/\/$/, '')}/{user}/rss`);

        if (nodes.length) {
            discoveredNodes = nodes;
            console.log(`🔎 [Twitter] 已更新 Nitter 節點清單（${nodes.length} 個）`);
        }
    } catch (err) {
        console.warn(`⚠️ [Twitter] 取得 Nitter 節點清單失敗：${err.message}`);
    }

    return discoveredNodes;
}

function getAllNodes() {
    return [...new Set([...TIMELINE_ENDPOINTS, ...discoveredNodes])];
}

// 官方 X API（需要 X_BEARER_TOKEN，Basic 方案以上才有時間軸讀取權）
async function fetchTweetItemsFromXApi(userId) {
    const headers = { authorization: `Bearer ${X_BEARER_TOKEN}` };

    const userRes = await fetchWithTimeout(
        `https://api.twitter.com/2/users/by/username/${encodeURIComponent(userId)}`,
        { headers },
        8000
    );
    if (!userRes.ok) throw new Error(`X API 帳號查詢失敗 HTTP ${userRes.status}`);

    const userJson = await userRes.json();
    const accountId = userJson?.data?.id;
    if (!accountId) throw new Error('X API 查不到這個帳號');

    const timelineRes = await fetchWithTimeout(
        `https://api.twitter.com/2/users/${accountId}/tweets?max_results=20&exclude=replies,retweets&tweet.fields=created_at,text`,
        { headers },
        10000
    );
    if (!timelineRes.ok) throw new Error(`X API 時間軸查詢失敗 HTTP ${timelineRes.status}`);

    const timeline = await timelineRes.json();
    const items = (Array.isArray(timeline?.data) ? timeline.data : [])
        .map(tweet => ({
            id: String(tweet.id),
            link: `https://vxtwitter.com/${userId}/status/${tweet.id}`,
            title: tweet.text ? decodeXmlEntities(tweet.text) : null,
            createdAt: tweet.created_at || null,
        }));

    if (!items.length) throw new Error('X API 沒有回傳推文');
    items.sort(compareTweetFreshness);
    return items;
}

// twitterapi.io：讀公開時間軸，不需要自己的 X 帳號，按回傳推文數計費
async function fetchTweetItemsFromTwitterApiIO(userId) {
    const url = `https://api.twitterapi.io/twitter/user/last_tweets?userName=${encodeURIComponent(userId)}&includeReplies=false`;
    const res = await fetchWithTimeout(url, { headers: { 'X-API-Key': TWITTERAPI_IO_KEY } }, 10000);
    if (!res.ok) throw new Error(`twitterapi.io HTTP ${res.status}`);

    const json = await res.json();
    const tweets = Array.isArray(json?.tweets)
        ? json.tweets
        : (Array.isArray(json?.data?.tweets) ? json.data.tweets : []);

    const items = tweets
        .filter(tweet => tweet?.id && !tweet.isReply && !tweet.isRetweet)
        .map(tweet => ({
            id: String(tweet.id),
            link: `https://vxtwitter.com/${userId}/status/${tweet.id}`,
            title: tweet.text ? decodeXmlEntities(tweet.text) : null,
            createdAt: tweet.createdAt || null,
        }));

    if (!items.length) throw new Error('twitterapi.io 沒有回傳推文（可能是金鑰額度用完）');
    items.sort(compareTweetFreshness);
    return items;
}

// 自訂 RSS（自己架的 Nitter、RSS.app 之類產生的來源）
async function fetchTweetItemsFromCustomFeed(userId) {
    const feedUrl = TWITTER_RSS_FEEDS.get(String(userId).toLowerCase());
    if (!feedUrl) return null;

    const res = await fetchWithTimeout(
        feedUrl,
        { headers: { accept: 'application/rss+xml,application/xml,text/xml,*/*' } },
        10000
    );
    if (!res.ok) throw new Error(`自訂 RSS HTTP ${res.status}`);

    const items = parseTwitterItems(await res.text());
    if (!items.length) throw new Error('自訂 RSS 沒有可解析的推文');
    return items;
}

function twitterSourceHint() {
    if (X_BEARER_TOKEN) return '\n\n💡 偵測到 `X_BEARER_TOKEN` 這把金鑰無法使用（401 代表過期或方案不支援讀時間軸）。把它從環境變數刪掉後重新部署，就會自動改用免費 Nitter 節點。';
    if (TWITTERAPI_IO_KEY) return '\n\n💡 偵測到 `TWITTERAPI_IO_KEY` 但無法取得推文（可能是額度用完或金鑰失效）。把它刪掉後重新部署，就會自動改用免費 Nitter 節點。';
    return '\n\n💡 免費 Nitter 節點是義工在跑，偶爾會集體掛掉。可以過一陣子再試，或設定 `X_TIMELINE_ENDPOINTS` 換成別的節點；想要穩定就設 `TWITTERAPI_IO_KEY`（twitterapi.io，按量計費）或官方 `X_BEARER_TOKEN`。';
}

// 金鑰失效（例如 X API 401）時不要整段掛掉，暫停該來源後自動退回免費 Nitter 節點
let xApiCooldownUntil = 0;
let twitterApiIoCooldownUntil = 0;
const KEYED_SOURCE_COOLDOWN_MS = Number(process.env.TWITTER_KEY_COOLDOWN_MS || 30 * 60 * 1000);

async function fetchTweetItemsForUser(userId, options = {}) {
    const ignoreCooldown = options.ignoreCooldown === true;

    if (X_BEARER_TOKEN && (ignoreCooldown || Date.now() > xApiCooldownUntil)) {
        try {
            return await fetchTweetItemsFromXApi(userId);
        } catch (err) {
            xApiCooldownUntil = Date.now() + KEYED_SOURCE_COOLDOWN_MS;
            console.warn(`⚠️ [Twitter] 官方 X API 不可用（${err.message}），暫停 ${Math.round(KEYED_SOURCE_COOLDOWN_MS / 60000)} 分鐘並改用免費 Nitter 節點`);
        }
    }

    if (TWITTERAPI_IO_KEY && (ignoreCooldown || Date.now() > twitterApiIoCooldownUntil)) {
        try {
            return await fetchTweetItemsFromTwitterApiIO(userId);
        } catch (err) {
            twitterApiIoCooldownUntil = Date.now() + KEYED_SOURCE_COOLDOWN_MS;
            console.warn(`⚠️ [Twitter] twitterapi.io 不可用（${err.message}），暫停 ${Math.round(KEYED_SOURCE_COOLDOWN_MS / 60000)} 分鐘並改用免費 Nitter 節點`);
        }
    }

    if (TWITTER_RSS_FEEDS.has(String(userId).toLowerCase())) {
        try {
            return await fetchTweetItemsFromCustomFeed(userId);
        } catch (err) {
            console.warn(`⚠️ [Twitter] @${userId} 自訂 RSS 失敗，改用 Nitter：${err.message}`);
        }
    }

    await discoverNitterNodes();
    return fetchTweetItemsFromAllNodes(userId, options);
}

// ── 解析 ─────────────────────────────────────────────────────

function parseTwitterItems(xml) {
    const blocks = extractBlock(xml, 'item');
    const items = [];

    for (const block of blocks) {
        const link = extractTag(block, 'link');
        const guid = extractTag(block, 'guid');
        const title = extractTag(block, 'title');
        const pubDate = extractTag(block, 'pubDate');

        const rawLink = (link || guid || title || '').trim();
        const cleanLink = rawLink.replace(/^http:\/\//i, 'https://').split('#')[0].split('?')[0];
        const tweetKey = extractTweetKey(cleanLink) || extractTweetKey(guid) || extractTweetKey(title);

        if (!tweetKey) continue;

        const xLink = cleanLink.replace(/^https:\/\/[^/]+/, 'https://vxtwitter.com');

        items.push({
            id: String(tweetKey),
            link: xLink,
            title: title ? decodeXmlEntities(title) : null,
            createdAt: pubDate || null,
        });
    }

    return items;
}

function parseYouTubeItems(xml) {
    const blocks = extractBlock(xml, 'entry');
    const items = [];

    for (const block of blocks) {
        const videoId = extractTag(block, 'yt:videoId') || extractTag(block, 'videoId');
        const title = extractTag(block, 'title');
        const published = extractTag(block, 'published');
        const link = extractAttr(block, 'link', 'href') || (videoId ? `https://www.youtube.com/watch?v=${videoId}` : null);

        if (!videoId || !link) continue;

        items.push({
            id: String(videoId),
            link,
            title: title ? decodeXmlEntities(title) : null,
            published: published ? new Date(published).toISOString() : null,
        });
    }

    return items;
}

function extractTweetKey(urlOrId) {
    if (!urlOrId) return null;

    const text = String(urlOrId).trim();

    const statusMatch = text.match(/status\/(\d+)/i);
    if (statusMatch) return statusMatch[1];

    const numericMatch = text.match(/\b(\d{10,})\b/);
    if (numericMatch) return numericMatch[1];

    return text.replace(/^https:\/\/[^/]+/, '').split('?')[0].split('#')[0];
}

// ── 影片下載 ─────────────────────────────────────────────────

async function downloadTweetVideo(item) {
    const variants = Array.isArray(item?.videoVariants) && item.videoVariants.length
        ? item.videoVariants
        : (item?.videoUrl ? [{ url: item.videoUrl, bitrate: 0 }] : []);
    if (!variants.length) return null;

    // 由接近目標碼率排起，避免先抓最大檔而超限
    const ordered = [...new Map(variants.map(v => [v.url, v])).values()]
        .sort((a, b) => Math.abs((a.bitrate || 0) - TARGET_VIDEO_BITRATE) - Math.abs((b.bitrate || 0) - TARGET_VIDEO_BITRATE));

    const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'angela-x-video-'));
    try {
        for (const [index, variant] of ordered.entries()) {
            const outputPath = path.join(tempDir, `tweet-${item.id}-${index}.mp4`);
            try {
                await execFileAsync('curl', [
                    '--fail',
                    '--silent',
                    '--show-error',
                    '--location',
                    '--connect-timeout', '5',
                    '--max-time', '45',
                    '--max-filesize', String(MAX_VIDEO_BYTES),
                    '--user-agent', 'Mozilla/5.0',
                    '--output', outputPath,
                    variant.url,
                ], {
                    timeout: 50000,
                    killSignal: 'SIGKILL',
                });
                const stat = await fs.promises.stat(outputPath);
                if (!stat.size || stat.size > MAX_VIDEO_BYTES) continue;
                const buffer = await fs.promises.readFile(outputPath);
                return new AttachmentBuilder(buffer, { name: `x-${item.id}.mp4` });
            } catch (_) {
                // 這個畫質失敗就試下一個
            }
        }
        return null;
    } finally {
        await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
}

// ── Twitter 抓取 ─────────────────────────────────────────────

async function fetchTweetItemsFromNode(nodeTemplate, userId) {
    const url = nodeTemplate.replace('{user}', encodeURIComponent(userId));
    const errors = [];

    try {
        const result = await execFileAsync('curl', [
            '--silent',
            '--show-error',
            '--location',
            '--compressed',
            '--connect-timeout', '4',
            '--max-time', '7',
            '--user-agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            '--header', 'Accept: application/rss+xml,application/xml,text/xml,*/*;q=0.8',
            url,
        ], {
            maxBuffer: 3 * 1024 * 1024,
        });
        const items = parseTwitterItems(result.stdout);
        if (items.length) return items;
        errors.push('curl 回應沒有可解析的推文');
    } catch (error) {
        const detail = error.stderr ? String(error.stderr).trim().slice(0, 180) : error.message;
        errors.push(`curl ${detail}`);
    }

    try {
        const response = await fetchWithTimeout(url, {
            headers: {
                Accept: 'application/rss+xml,application/xml,text/xml,*/*;q=0.8',
            },
        }, 4500);

        if (!response.ok) {
            errors.push(`node-fetch HTTP ${response.status}`);
        } else {
            const text = await response.text();
            const items = parseTwitterItems(text);
            if (items.length) return items;
            errors.push('node-fetch 回應沒有可解析的推文');
        }
    } catch (error) {
        errors.push(`node-fetch ${error.message}`);
    }

    throw new Error(`${nodeTemplate}：${errors.join('；')}`);
}

async function fetchTweetItemsFromAllNodes(userId, { ignoreCooldown = false } = {}) {
    const nodes = getAllNodes();
    const ready = ignoreCooldown ? nodes : nodes.filter(isNodeReady);

    if (!ready.length) {
        throw new Error('所有 Nitter 來源都在冷卻中');
    }

    const results = await Promise.allSettled(
        ready.map(async (nodeTemplate) => {
            try {
                const items = await fetchTweetItemsFromNode(nodeTemplate, userId);
                markNodeOk(nodeTemplate);
                return { nodeTemplate, items };
            } catch (error) {
                markNodeFailed(nodeTemplate);
                throw error;
            }
        })
    );

    const merged = [];
    const seen = new Set();
    const failures = [];

    for (const result of results) {
        if (result.status !== 'fulfilled') {
            failures.push(result.reason?.message || '未知來源錯誤');
            continue;
        }

        for (const item of result.value.items || []) {
            if (!item?.id || !item?.link) continue;
            if (seen.has(item.id)) continue;
            seen.add(item.id);
            merged.push(item);
        }
    }

    if (!merged.length) {
        throw new Error(`所有 Nitter RSS 來源都失敗：${failures.join(' | ') || '沒有有效回應'}`);
    }

    merged.sort(compareTweetFreshness);
    return merged;
}

// ── Twitter 監測 ─────────────────────────────────────────────

async function checkTwitterUpdates(client, isManual = false, messageContext = null, targetUserId = null) {
    if (TWITTER_DISABLED) {
        if (isManual && messageContext) {
            await messageContext.reply({
                content: [
                    '⚠️ **推特監測目前是關閉狀態**',
                    '偵測到環境變數 `TWITTER_NITTER=off`，所以不會去抓推特。',
                    '',
                    '要恢復的話，把 `TWITTER_NITTER` 刪掉（或設成 on）後重新部署即可，免費 Nitter 節點就會重新啟用。',
                    '',
                    '若想更穩定，也可以設 `TWITTERAPI_IO_KEY`（twitterapi.io，按量計費）或官方 `X_BEARER_TOKEN`。',
                    '',
                    'Steam 與 YouTube 監測不受影響，官方公告照常推送。'
                ].join('\n'),
                allowedMentions: { parse: [] }
            }).catch(() => { });
        }
        return;
    }

    if (twitterLock) {
        if (!isManual) console.log('⏳ [Twitter] 上一輪尚未完成，略過本輪');
        return;
    }

    client = bindClient(client);
    if (!isClientUsable(client)) {
        console.warn('[LimbusNewscheck] client 不可用，本輪 Twitter 檢查略過');
        return;
    }

    twitterLock = true;

    try {
        const usersToCheck = targetUserId ? [targetUserId] : MONITORED_USERS;

        // 手動測試時清掉冷卻，確保真的重新試過所有來源
        if (isManual) {
            nodeCooldownUntil.clear();
            nodeFailures.clear();
        }

        if (!isManual) {
            console.log(`⏳ Angela 正在檢查官方帳號：${usersToCheck.map(u => '@' + u).join(', ')} ...`);
        }

        const manualLines = [];
        const manualFiles = [];
        const manualErrors = [];

        let channel = null;

        for (const userId of usersToCheck) {
            const state = getUserState(userId);

            let feedItems;
            const now = Date.now();
            const cached = feedCache.get(userId);

            if (!isManual && state.lastRequestAt && now - state.lastRequestAt < TWITTER_MIN_FETCH_GAP_MS) {
                continue;
            }
            state.lastRequestAt = now;

            try {
                feedItems = await withTimeout(
                    fetchTweetItemsForUser(userId, { ignoreCooldown: isManual }),
                    12000,
                    `@${userId} X timeline`
                );
                feedCache.set(userId, { fetchedAt: Date.now(), items: feedItems });
            } catch (err) {
                const cachedIsUsable = cached && now - cached.fetchedAt <= TWITTER_CACHE_TTL_MS && cached.items?.length;
                if (cachedIsUsable) {
                    feedItems = cached.items;
                    console.warn(`⚠️ [Twitter] @${userId} 最新來源失敗，使用最近成功快取：${err.message}`);
                } else {
                    const msg = `@${userId}：${err.message}`;
                    console.warn(`⚠️ [Twitter] ${msg}`);
                    if (isManual) manualErrors.push(msg);
                    continue;
                }
            }

            if (!feedItems?.length) {
                const msg = `@${userId}：推文資料不完整`;
                if (isManual) manualErrors.push(msg);
                continue;
            }

            sourceHealth.twitter.lastOkAt = Date.now();

            if (!state.lastFetchedId && !isManual) {
                state.lastFetchedId = pickNewestId(feedItems);
                rememberRecent(state.recentIds, state.lastFetchedId);
                saveState();
                console.log(`📦 [Twitter][${userId}] 建立初始推文快取：${state.lastFetchedId}`);
                continue;
            }

            if (isManual) {
                // 手動測試不下載影片，避免 interaction 逾時
                const previewItems = feedItems.slice(0, 3);
                const preview = previewItems.map((item, idx) => {
                    const titlePart = item.title ? `**${truncateText(item.title, 100)}**\n` : '';
                    const datePart = item.createdAt ? `\n🕒 ${item.createdAt}` : '';
                    return `${idx + 1}. ${titlePart}${item.link}${datePart}`;
                });
                manualLines.push(`**@${userId}**\n${preview.join('\n\n')}`);
                continue;
            }

            let newItems = [];
            const seenIndex = feedItems.findIndex(item => item.id === state.lastFetchedId);

            if (seenIndex >= 0) {
                newItems = feedItems.slice(0, seenIndex);
            } else if (state.lastFetchedId) {
                newItems = feedItems.filter(item => compareSnowflakeIds(item.id, state.lastFetchedId) > 0);
            }

            newItems = [...new Map(newItems.map(item => [item.id, item])).values()]
                .filter(item => !isRecent(state.recentIds, item.id));
            newItems.sort((a, b) => compareSnowflakeIds(a.id, b.id));

            if (!newItems.length) {
                console.log(`ℹ️ [Twitter][${userId}] 沒有新推文`);
                continue;
            }

            let allDelivered = true;

            try {
                if (!channel) {
                    channel = await client.channels.fetch(notifyChannelId);
                }

                if (channel) {
                    let isFirst = true;
                    for (const item of newItems) {
                        try {
                            const videoFile = await downloadTweetVideo(item);
                            const titleLine = item.title ? `**${truncateText(item.title, 120)}**\n` : '';
                            const videoNote = videoFile ? '\n🎬 影片已附加，可在 Discord 直接完整播放。' : '';
                            await sendWithRetry(channel, {
                                content: `${isFirst ? `🔔 ${PING_ROLE} **偵測到 @${userId} 發布了新訊息：**\n\n` : ''}${titleLine}${item.link}${videoNote}`,
                                files: videoFile ? [videoFile] : [],
                                allowedMentions: isFirst ? { parse: ['roles'] } : { parse: [] }
                            });
                            // 只有真的送出才標記已處理
                            rememberRecent(state.recentIds, item.id);
                            isFirst = false;
                            await sleep(SEND_GAP_MS);
                        } catch (e) {
                            allDelivered = false;
                            console.error(`[Twitter][${userId}] 推文 ${item.id} 發送失敗，下一輪重試：${e.message}`);
                            break;
                        }
                    }
                } else {
                    allDelivered = false;
                }
            } catch (e) {
                allDelivered = false;
                console.error(`[Twitter][${userId}] 發送訊息失敗：${e.message}`);
            }

            // 全部送出才把指針推到最新；有失敗就留在原位，下一輪靠 recentIds 去重後補送
            if (allDelivered) {
                state.lastFetchedId = pickNewestId(feedItems);
            }
            saveState();
        }

        if (isManual && messageContext) {
            if (manualLines.length) {
                let fullText = `🔔 ${PING_ROLE} **[推特手動測試成功]**\n\n${manualLines.join('\n\n')}`;
                if (fullText.length > 1950) {
                    fullText = fullText.slice(0, 1900) + '\n\n*(部分預覽內容因長度限制已截斷)*';
                }

                await messageContext.reply({
                    content: fullText,
                    files: manualFiles,
                    allowedMentions: { parse: ['roles'] }
                });
            } else {
                const extra = manualErrors.length ? `\n\n失敗項目：\n${manualErrors.join('\n')}` : '';
                await messageContext.reply(`❌ **手動測試未取得有效推文。**${extra}${twitterSourceHint()}`);
            }
        }
    } catch (error) {
        console.warn(`⚠️ Twitter 擷取異常 (${error.message})`);
        if (isManual && messageContext) {
            await messageContext.reply(`❌ 系統執行 Twitter 協定中斷：${error.message}`);
        }
    } finally {
        twitterLock = false;
    }
}

// ── Steam 官方新聞 API ──────────────────────────────────────

async function checkSteamUpdates(client, isManual = false, messageContext = null) {
    if (steamLock) {
        if (!isManual) console.log('⏳ [Steam] 上一輪尚未完成，略過本輪');
        return;
    }

    client = bindClient(client);
    if (!isClientUsable(client)) {
        console.warn('[LimbusNewscheck] client 不可用，本輪 Steam 檢查略過');
        return;
    }

    steamLock = true;

    try {
        const newsCount = isManual ? STEAM_NEWS_COUNT_MANUAL : STEAM_NEWS_COUNT_AUTO;

        const response = await fetchWithTimeout(
            `https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${STEAM_APP_ID}&count=${newsCount}&format=json`,
            {},
            STEAM_FETCH_TIMEOUT_MS
        );

        if (!response.ok) {
            if (isManual && messageContext) {
                await messageContext.reply(`❌ Steam API 回應異常，狀態碼: ${response.status}`);
            }
            return;
        }

        const data = await response.json();
        let newsItems = Array.isArray(data?.appnews?.newsitems) ? data.appnews.newsitems : [];

        if (!newsItems.length) {
            if (isManual && messageContext) {
                await messageContext.reply('❌ 未能獲取到 Steam 任何有效公告。');
            }
            return;
        }

        // 停機太久時 10 則不夠：找不到上次的識別碼就放大到 50 則再抓一次，避免中間的公告被跳過
        if (!isManual && steamState.lastSteamNewsId && !newsItems.some(item => String(item.gid) === steamState.lastSteamNewsId)) {
            if (newsCount < 50) {
                const wideResponse = await fetchWithTimeout(
                    `https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${STEAM_APP_ID}&count=50&format=json`,
                    {},
                    STEAM_FETCH_TIMEOUT_MS
                ).catch(() => null);

                if (wideResponse?.ok) {
                    const wideData = await wideResponse.json().catch(() => null);
                    const wideItems = Array.isArray(wideData?.appnews?.newsitems) ? wideData.appnews.newsitems : [];
                    if (wideItems.length > newsItems.length) newsItems = wideItems;
                }
            }

            if (!newsItems.some(item => String(item.gid) === steamState.lastSteamNewsId)) {
                console.warn('[Steam] 停機期間的公告超出可抓取範圍，較舊的幾則可能無法補發');
            }
        }

        sourceHealth.steam.lastOkAt = Date.now();

        const newestItem = newsItems[0];
        const currentId = String(newestItem.gid);

        if (!steamState.lastSteamNewsId && !isManual) {
            steamState.lastSteamNewsId = currentId;
            rememberRecent(steamState.recentIds, currentId);
            saveState();
            console.log(`📦 [Steam News] 成功建立初始公告快取識別碼：${newestItem.gid}`);
            return;
        }

        const unseen = [];
        const seenIndex = newsItems.findIndex(item => String(item.gid) === steamState.lastSteamNewsId);

        if (seenIndex >= 0) {
            unseen.push(...newsItems.slice(0, seenIndex));
        } else if (steamState.lastSteamNewsId) {
            for (const item of newsItems) {
                if (compareSnowflakeIds(String(item.gid), steamState.lastSteamNewsId) > 0) {
                    unseen.push(item);
                }
            }
        }

        const uniqueUnseen = [...new Map(unseen.map(item => [String(item.gid), item])).values()]
            .filter(item => !isRecent(steamState.recentIds, String(item.gid)));
        uniqueUnseen.sort((a, b) => compareSnowflakeIds(String(a.gid), String(b.gid)));

        if (isManual) {
            const preview = newsItems.slice(0, 3).map(item => {
                const images = extractSteamImages(item.contents || '');
                const cleanContent = stripSteamContent(item.contents || '').substring(0, 220);
                const imageNote = images.length ? `\n🖼 ${images.length} 張圖片` : '';
                return `**${item.title}**\n${cleanContent}${cleanContent.length >= 220 ? '...' : ''}${imageNote}\n${item.url}`;
            }).join('\n\n');

            const steamEmbed = new EmbedBuilder()
                .setTitle(`📢 Steam 官方新聞 (手動測試)`)
                .setURL(newestItem.url)
                .setDescription(preview || `### **${newestItem.title}**`)
                .setColor(0x1a3a6c)
                .setFooter({ text: `來源: Steam 官方新聞中心 | 最新識別碼: ${newestItem.gid}` })
                .setTimestamp();

            const latestImages = extractSteamImages(newestItem.contents || '');
            const latestFiles = (await Promise.all(
                latestImages.slice(0, 10).map((url, idx) => downloadSteamImage(url, newestItem.gid, idx))
            )).filter(Boolean);

            if (latestFiles[0]) {
                steamEmbed.setImage(`attachment://${latestFiles[0].name}`);
            }

            if (messageContext) {
                await messageContext.reply({
                    content: `🔔 ${PING_ROLE} **Steam 手動測試成功**`,
                    embeds: [steamEmbed],
                    files: latestFiles,
                    allowedMentions: { parse: ['roles'] }
                });
            }
            return;
        }

        if (!uniqueUnseen.length) {
            console.log(`ℹ️ [Steam] 沒有新公告`);
            return;
        }

        let allDelivered = true;

        try {
            const channel = await client.channels.fetch(notifyChannelId);

            if (!channel) {
                allDelivered = false;
            } else {
                let firstMessage = true;

                for (const item of uniqueUnseen) {
                    try {
                        const payload = await buildSteamAnnouncementPayload(item);

                        await sendWithRetry(channel, {
                            content: firstMessage
                                ? `🔔 ${PING_ROLE} **監測到邊獄巴士有 ${uniqueUnseen.length} 則全新 Steam 公告發布！**`
                                : undefined,
                            embeds: payload.embeds,
                            files: payload.files,
                            allowedMentions: firstMessage ? { parse: ['roles'] } : { parse: [] }
                        }, async () => ({
                            // 附件太大或下載不完整時，退回純文字公告，至少不讓這則消失
                            content: firstMessage
                                ? `🔔 ${PING_ROLE} **監測到邊獄巴士有 ${uniqueUnseen.length} 則全新 Steam 公告發布！**`
                                : undefined,
                            embeds: [
                                new EmbedBuilder()
                                    .setTitle(`📢 ${item.title}`)
                                    .setURL(item.url)
                                    .setDescription(
                                        stripSteamContent(item.contents || '').slice(0, 900) || '（沒有內容）'
                                    )
                                    .setColor(0x1a3a6c)
                                    .setFooter({ text: `來源: Steam 官方新聞中心 | 識別碼: ${item.gid}` })
                            ],
                            allowedMentions: firstMessage ? { parse: ['roles'] } : { parse: [] }
                        }));

                        // 只有真的送出才標記已處理
                        rememberRecent(steamState.recentIds, String(item.gid));
                        firstMessage = false;
                        await sleep(SEND_GAP_MS);
                    } catch (e) {
                        allDelivered = false;
                        console.error(`[Steam] 公告 ${item.gid} 發送失敗，下一輪重試：${e.message}`);
                        break;
                    }
                }
            }
        } catch (e) {
            allDelivered = false;
            console.error(`[Steam] 發送訊息失敗：${e.message}`);
        }

        // 全部送出才把指針推到最新，避免中途失敗的公告被永久跳過
        if (allDelivered) {
            steamState.lastSteamNewsId = currentId;
        }
        saveState();
    } catch (err) {
        console.warn(`⚠️ Steam 公告同步故障 (${err.message})`);
        if (isManual && messageContext) {
            await messageContext.reply(`❌ Steam 同步失敗：${err.message}`);
        }
    } finally {
        steamLock = false;
    }
}

// ── YouTube 頻道監測 (透過網址進行) ────────────────────────

async function resolveYouTubeChannelId(pageUrl = YOUTUBE_PAGE_URL) {
    const candidates = [
        `${pageUrl}/videos`,
        pageUrl,
    ];

    const patterns = [
        /"channelId":"(UC[^"]+)"/,
        /"channelId\\":\\"(UC[^\\"]+)\\"/,
        /"externalId":"(UC[^"]+)"/,
        /"browseId":"(UC[^"]+)"/,
        /https:\/\/www\.youtube\.com\/channel\/(UC[\w-]+)/,
        /canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]+)"/,
        /itemprop="identifier" content="(UC[\w-]+)"/
    ];

    for (const targetUrl of candidates) {
        try {
            const response = await fetchWithTimeout(targetUrl, {}, 12000);
            if (!response.ok) continue;

            const html = await response.text();
            for (const pattern of patterns) {
                const match = html.match(pattern);
                if (match?.[1]) return match[1];
            }
        } catch (_) {}
    }

    return null;
}

async function fetchYouTubeItems(channelId) {
    const url = `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`;
    const response = await fetchWithTimeout(url, {}, 12000);

    if (!response.ok) {
        throw new Error(`YouTube RSS HTTP 錯誤! 狀態碼: ${response.status} ( Channel ID: ${channelId} )`);
    }

    const xml = await response.text();
    const items = parseYouTubeItems(xml);

    if (!items.length) {
        throw new Error('YouTube RSS 解析失敗');
    }

    return items;
}

async function checkYouTubeUpdates(client, isManual = false, messageContext = null) {
    if (youtubeLock) {
        if (!isManual) console.log('⏳ [YouTube] 上一輪尚未完成，略過本輪');
        return;
    }

    client = bindClient(client);
    if (!isClientUsable(client)) {
        console.warn('[LimbusNewscheck] client 不可用，本輪 YouTube 檢查略過');
        return;
    }

    youtubeLock = true;

    try {
        let channelId = youtubeState.channelId;

        if (!channelId) {
            console.log(`📡 [YouTube] 正在從網址解析頻道 ID：${YOUTUBE_PAGE_URL} ...`);
            channelId = await resolveYouTubeChannelId(YOUTUBE_PAGE_URL);
            if (channelId) {
                youtubeState.channelId = channelId;
                saveState();
                console.log(`✅ [YouTube] 從網址解析成功，頻道 ID 為：${channelId}`);
            }
        }

        if (!channelId) {
            throw new Error(`無法從網址 ${YOUTUBE_PAGE_URL} 取得頻道 ID`);
        }

        let feedItems;
        try {
            feedItems = await fetchYouTubeItems(channelId);
        } catch (rssErr) {
            console.warn(`⚠️ [YouTube] RSS 擷取失敗 (${rssErr.message})，重新從網址解析 Channel ID...`);
            channelId = await resolveYouTubeChannelId(YOUTUBE_PAGE_URL);
            if (channelId) {
                youtubeState.channelId = channelId;
                saveState();
                feedItems = await fetchYouTubeItems(channelId);
            } else {
                throw rssErr;
            }
        }

        if (!feedItems.length) {
            if (isManual && messageContext) {
                await messageContext.reply('❌ 未能獲取到 YouTube 頻道影片。');
            }
            return;
        }

        sourceHealth.youtube.lastOkAt = Date.now();

        if (!youtubeState.lastVideoId && !isManual) {
            youtubeState.lastVideoId = feedItems[0].id;
            youtubeState.lastPublishedAt = feedItems[0].published || new Date().toISOString();
            rememberRecent(youtubeState.recentIds, feedItems[0].id);
            saveState();
            console.log(`📦 [YouTube] 成功建立初始影片快取：${feedItems[0].id}`);
            return;
        }

        if (isManual) {
            const preview = feedItems.slice(0, 3).map((item, idx) => {
                const titleLine = item.title ? `**${truncateText(item.title, 100)}**\n` : '';
                return `${idx + 1}. ${titleLine}${item.link}`;
            }).join('\n\n');

            let fullText = `📺 **YouTube 頻道測試 (${YOUTUBE_PAGE_URL})：**\n\n${preview}`;
            if (fullText.length > 1950) {
                fullText = fullText.slice(0, 1900) + '\n\n*(預覽內容已截斷)*';
            }

            if (messageContext) {
                await messageContext.reply({
                    content: fullText,
                    allowedMentions: { parse: [] }
                });
            }
            return;
        }

        let newItems = [];
        const seenIndex = feedItems.findIndex(item => item.id === youtubeState.lastVideoId);

        if (seenIndex >= 0) {
            newItems = feedItems.slice(0, seenIndex);
        } else if (youtubeState.lastPublishedAt) {
            const lastTime = Date.parse(youtubeState.lastPublishedAt) || 0;
            newItems = feedItems.filter(item => {
                const t = item.published ? Date.parse(item.published) : 0;
                return t > lastTime;
            });
        }

        newItems = [...new Map(newItems.map(item => [item.id, item])).values()]
            .filter(item => !isRecent(youtubeState.recentIds, item.id));
        newItems.reverse();

        if (!newItems.length) {
            console.log('ℹ️ [YouTube] 沒有新影片');
            return;
        }

        let allDelivered = true;

        try {
            const channel = await client.channels.fetch(notifyChannelId);

            if (!channel) {
                allDelivered = false;
            } else {
                // 先把要送的內容切成數段，才能逐段記錄「哪些影片已經送出去了」
                const chunks = [];
                let chunkItems = [];
                let chunkText = `🔔 ${PING_ROLE} **@${YOUTUBE_HANDLE} 發布了 ${newItems.length} 部新影片：**\n\n`;

                for (const item of newItems) {
                    const titleLine = item.title ? `**${truncateText(item.title, 120)}**\n` : '';
                    const itemBlock = `${titleLine}${item.link}\n\n`;

                    if ((chunkText + itemBlock).length > 1900) {
                        chunks.push({ text: chunkText, items: chunkItems });
                        chunkText = itemBlock;
                        chunkItems = [item];
                    } else {
                        chunkText += itemBlock;
                        chunkItems.push(item);
                    }
                }

                if (chunkItems.length) {
                    chunks.push({ text: chunkText, items: chunkItems });
                }

                let isFirst = true;
                for (const part of chunks) {
                    try {
                        await sendWithRetry(channel, {
                            content: part.text.trim(),
                            allowedMentions: isFirst ? { parse: ['roles'] } : { parse: [] }
                        });

                        for (const item of part.items) {
                            rememberRecent(youtubeState.recentIds, item.id);
                        }
                        isFirst = false;
                        await sleep(SEND_GAP_MS);
                    } catch (e) {
                        allDelivered = false;
                        console.error(`[YouTube] 發送訊息失敗，下一輪重試：${e.message}`);
                        break;
                    }
                }
            }
        } catch (e) {
            allDelivered = false;
            console.error(`[YouTube] 發送訊息失敗：${e.message}`);
        }

        // 全部送出才把指針推到最新，避免中途失敗的影片被永久跳過
        if (allDelivered) {
            youtubeState.lastVideoId = feedItems[0].id;
            youtubeState.lastPublishedAt = feedItems[0].published || new Date().toISOString();
        }
        saveState();
    } catch (err) {
        console.warn(`⚠️ YouTube 同步故障 (${err.message})`);
        if (isManual && messageContext) {
            await messageContext.reply(`❌ YouTube 同步失敗：${err.message}`);
        }
    } finally {
        youtubeLock = false;
    }
}

// ── 頻道動態設定功能 ──────────────────────────────────────────

function setNotifyChannel(channelId) {
    if (!channelId) return false;
    notifyChannelId = String(channelId);
    return true;
}

function getNotifyChannel() {
    return notifyChannelId;
}

// ── 啟動定時循環 ─────────────────────────────────────────────

function startNewsCheckLoop(client) {
    bindClient(client);

    if (globalThis.__NEWSCHECK_LOOP_STARTED__) {
        // 監測循環已存在：只更新 client 綁定，讓 Watchdog 重生後能自動接回
        console.log('ℹ️ [LimbusNewscheck] 已啟動過，更新 client 綁定（沿用既有循環）');
        return;
    }
    globalThis.__NEWSCHECK_LOOP_STARTED__ = true;

    loadState();

    const startedAt = Date.now();
    sourceHealth.steam.lastOkAt = startedAt;
    sourceHealth.youtube.lastOkAt = startedAt;
    sourceHealth.twitter.lastOkAt = startedAt;

    // 啟動時先補回進度，再各跑一次
    void (async () => {
        try {
            await recoverPointersFromChannel(client);
        } catch (err) {
            console.warn(`[LimbusNewscheck] 從通知頻道還原進度失敗：${err.message}`);
        }

        triggerCheck('steam', client);
        triggerCheck('youtube', client);
        triggerCheck('twitter', client);
    })();

    // Steam / YouTube 較便宜，維持 2 分鐘
    loopTimer = setInterval(() => {
        triggerCheck('steam');
        triggerCheck('youtube');
    }, CHECK_INTERVAL);

    // 推特需要可用來源（官方 X API 或自訂 RSS）；沒有來源就整段停用，不建立計時器
    if (!TWITTER_DISABLED) {
        twitterTimer = setInterval(() => {
            triggerCheck('twitter');
        }, TWITTER_CHECK_INTERVAL);
    }

    startSupervisor();

    if (typeof loopTimer.unref === 'function') loopTimer.unref();
    if (twitterTimer && typeof twitterTimer.unref === 'function') twitterTimer.unref();

    const twitterSource = TWITTER_DISABLED
        ? '未啟用（需 TWITTERAPI_IO_KEY 或 X_BEARER_TOKEN）'
        : (TWITTER_SOURCE === 'x_api'
            ? '官方 X API'
            : (TWITTER_SOURCE === 'twitterapi_io'
                ? `twitterapi.io（每 ${TWITTER_CHECK_INTERVAL / 60000} 分鐘）`
                : (TWITTER_SOURCE === 'custom_rss' ? '自訂 RSS' : `免費 Nitter 節點（${getAllNodes().length} 個）`)));

    console.log(`✅ [LimbusNewscheck] 監測循環啟動，Steam/YouTube ${CHECK_INTERVAL / 1000}s（含看門狗）；推特：${twitterSource}`);
}

module.exports = {
    checkTwitterUpdates,
    checkSteamUpdates,
    checkYouTubeUpdates,
    startNewsCheckLoop,
    setNotifyChannel,
    getNotifyChannel
};
