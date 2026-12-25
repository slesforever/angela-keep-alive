// Functions/GameSystem/ChristmasLetterSystem.js
// 聖誕信件活動：匿名寫信 → 12/25 起每日可開一封（別人寫的匿名信）
// Christmas Letter Event: anonymous letters → one open per day from Dec 25
//
// 修正：module.exports 漏了 handleWriteSubmit（以及 handleOpenLetter / handleStats / showEventHome / showWriteModal），
//       導致 Startup.js 呼叫 ChristmasLetterSystem.handleWriteSubmit 時噴 TypeError。
//
// 修正 2：活動訊息上的數字是貼出當下算好的靜態文字，之後有人寫信或開信都不會自己變。
//       現在會記住活動訊息的位置，有人寫信／開信就自動改那則訊息（不用手動按）。
//
// 修正 3：存檔位置改跟玩家資料同一個資料夾（PLAYER_DATA_DIR）；寫檔改成先寫 .tmp 再改名。
//
// 修正 4（本次）：
//   1) 修好「今天明明已經開過信，📊 統計 卻顯示今天還沒開」：
//      開信時間存的是 UTC（toISOString），但「今天」是用台北時間算的。
//      台北時間凌晨 0:00～8:00 開的信，UTC 日期還是前一天，用字串開頭比對就會對不上。
//      現在改成直接看「以日期為 key 的開信紀錄」有沒有今天的 key（跟防止重複開信用的是同一個判斷），不會再誤判。
//   2) 📊 統計 變成完整儀表板：
//      伺服器總信數、被開過幾次、參與人數、今天開信人次，加上自己的寫了幾封／被開過幾次／收到幾封／今天開過了嗎。
//      下面多了兩顆按鈕：
//        📜 我寫的信 → 一封一封列出來，可以按 🗑️ 刪除（會再確認一次）
//        💌 我收到的信 → 回頭看自己抽到過的每封信的內容
//   3) 從私人訊息（統計、我的信…）按「🔄 重新整理」時，不會再把那則私人訊息記成活動訊息，
//      原本這樣會把真正的活動訊息位置蓋掉，害自動更新失效。
'use strict';
const fs = require('fs');
const path = require('path');
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { getOrCreatePlayer, savePlayerData } = require('./PacksAndData.js');

// 存檔位置跟著玩家資料走（PLAYER_DATA_DIR 指向持久碟），重新部署才不會被清掉
const DATA_DIR = process.env.PLAYER_DATA_DIR || path.join(process.cwd(), 'data');
const DATA_PATH = path.join(DATA_DIR, 'christmas-letters.json');
const LEGACY_DATA_PATH = path.join(process.cwd(), 'data', 'christmas-letters.json');
const OPEN_MONTH = 12;   // 12 月
const OPEN_DAY = 25;     // 25 日開始才能開信

// 舊版把檔案存在程式目錄下；換到 PLAYER_DATA_DIR 後第一次啟動自動搬過去，已有的信不會不見
function migrateLegacyData() {
    try {
        if (DATA_PATH === LEGACY_DATA_PATH) return;
        if (fs.existsSync(DATA_PATH) || !fs.existsSync(LEGACY_DATA_PATH)) return;
        fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });
        fs.copyFileSync(LEGACY_DATA_PATH, DATA_PATH);
        console.log('[Xmas] 已把舊的聖誕信件資料搬到 PLAYER_DATA_DIR');
    } catch (err) {
        console.warn(`[Xmas] 舊資料搬移失敗：${err.message}`);
    }
}
migrateLegacyData();

// 實際使用的存檔路徑：優先持久碟，沒有權限寫就退回程式目錄
let activeDataPath = fs.existsSync(DATA_PATH) || !fs.existsSync(LEGACY_DATA_PATH) ? DATA_PATH : LEGACY_DATA_PATH;
console.log(`[Xmas] 信件資料檔：${activeDataPath}`);

function readAll() { try { return fs.existsSync(activeDataPath) ? JSON.parse(fs.readFileSync(activeDataPath, 'utf8')) : {}; } catch { return {}; } }

// 先寫 .tmp 再改名，避免寫到一半斷線把整個檔案弄壞；
// PLAYER_DATA_DIR 沒掛好、沒權限時自動退回程式目錄，不要讓寫信整個壞掉
function writeAll(data) {
    const json = JSON.stringify(data, null, 2);
    const targets = [activeDataPath, activeDataPath === DATA_PATH ? LEGACY_DATA_PATH : DATA_PATH];
    let lastError = null;

    for (const target of targets) {
        try {
            fs.mkdirSync(path.dirname(target), { recursive: true });
            const tmp = `${target}.tmp`;
            fs.writeFileSync(tmp, json, 'utf8');
            fs.renameSync(tmp, target);
            if (target !== activeDataPath) console.warn(`[Xmas] 無法寫入 ${activeDataPath}，改存 ${target}`);
            activeDataPath = target;
            return target;
        } catch (err) {
            lastError = err;
        }
    }

    throw lastError;
}

function guildData(all, g) {
    if (!all[g]) all[g] = { letters: [], opened: {} };
    if (!Array.isArray(all[g].letters)) all[g].letters = [];
    if (typeof all[g].opened !== 'object' || all[g].opened === null) all[g].opened = {};
    return all[g];
}
function todayKey() {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const get = t => parts.find(p => p.type === t)?.value || '';
    return `${get('year')}-${get('month')}-${get('day')}`;
}
function isAfterChristmas() {
    const now = new Date();
    const taipei = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Taipei' }));
    return taipei.getMonth() + 1 === OPEN_MONTH && taipei.getDate() >= OPEN_DAY
        || (taipei.getMonth() + 1 > OPEN_MONTH);
}
const SUPER_ADMIN_ID = '1330463890122735642';

function isAdmin(interaction) {
    return interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)
        || interaction.user.id === SUPER_ADMIN_ID;
}
function denyAdmin(interaction) {
    return interaction.reply({
        content: '⛔ 這個活動介面只有伺服器管理員可以開啟，一般成員請使用管理員貼出的活動按鈕。\n⛔ This event menu is for server administrators only. Members, please use the buttons on the event message posted by an admin.',
        flags: MessageFlags.Ephemeral
    });
}

// ─── 共用小工具 ────────────────────────────────────────────────
const LETTERS_PER_PAGE = 5;    // 我的信：一頁 5 封
const RECEIVED_PER_PAGE = 3;   // 我收到的信：一頁 3 封（內容比較長）

function clip(text, max) {
    const t = String(text || '');
    return t.length > max ? `${t.slice(0, max)}…` : t;
}
function oneLine(text, max) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    return t.length > max ? `${t.slice(0, max)}…` : t;
}
function openedTimesOf(letter) {
    return Array.isArray(letter?.openedBy) ? letter.openedBy.length : 0;
}
function isEphemeralMessage(interaction) {
    return !!interaction.message?.flags?.has?.(MessageFlags.Ephemeral);
}
// 從公開活動訊息按進來 → 回一則私人訊息；從私人訊息按進來 → 直接改那一則，不要愈按愈多則
function respond(interaction, payload) {
    if (isEphemeralMessage(interaction)) return interaction.update(payload);
    return interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
}
function backToStatsRow() {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('xmas_stats').setLabel('◀ 回統計 Back to stats').setStyle(ButtonStyle.Secondary)
    );
}
function pageNumber(raw, totalPages) {
    const n = parseInt(raw, 10);
    return Math.min(Math.max(1, Number.isFinite(n) ? n : 1), totalPages);
}

// ─── /event 指令入口（僅限管理員）────────────────────────────────
async function handleEvent(client, interaction) {
    if (!isAdmin(interaction)) return denyAdmin(interaction);
    const sub = interaction.options?.getString('type') || 'christmas';
    if (sub === 'history') return showHistory(client, interaction);
    return showEventHome(client, interaction);
}

// 活動訊息只放「伺服器總計」，個人數字在 📊 統計 裡（因為同一則訊息是大家共用的）
function buildEventView(guildId) {
    const all = readAll();
    const gd = guildData(all, guildId);
    const totalLetters = gd.letters.length;
    const totalOpened = gd.letters.reduce((sum, l) => sum + openedTimesOf(l), 0);
    const participants = new Set(gd.letters.map(l => l.authorId)).size;
    const canOpenNow = isAfterChristmas();

    const embed = new EmbedBuilder()
        .setColor(0xc0392b)
        .setTitle('🎄 聖誕信件活動 Christmas Letter Event')
        .setDescription([
            '**寫一封信給這個伺服器裡的某個人。**',
            '**Write a letter to someone in this server.**',
            '',
            '沒有人知道是誰寫的，也不會有人知道你要給誰。',
            'No one will know who wrote it, and no one will know who it is for.',
            '',
            '**怎麼玩 / How to play：**',
            '1. 按下面「✍️ 寫信」寫你想說的話（完全匿名）',
            '1. Press "✍️ Write" below and tell us what you want to say (fully anonymous)',
            '2. 12 月 25 日開始，每天可以打開一封別人寫的信',
            '2. Starting December 25, you may open one letter written by someone else each day',
            '3. 同一個人寫的信你只會收到一次，不會重複',
            '3. You will never receive a letter from the same writer twice',
            '',
            `📬 伺服器累積 Server total：**${totalLetters}** 封`,
            `🎁 已被開啟 Opened：**${totalOpened}** 次`,
            `👥 參與人數 Participants：**${participants}** 人`,
            canOpenNow
                ? '**聖誕節已到，可以開信了！Christmas is here — you can open letters now!**'
                : '**還沒到 12/25，開信功能聖誕節當天才會解鎖。Unlocking on December 25.**'
        ].join('\n'))
        .setFooter({ text: '所有信件都是匿名的 · 你的個人數字、自己的信、抽到的信請按 📊 統計 · All letters are anonymous; press 📊 for your own stats' })
        .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('xmas_write').setLabel('✍️ 寫信 Write').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('xmas_open').setLabel('🎁 開信 Open One').setStyle(ButtonStyle.Success).setDisabled(!canOpenNow),
        new ButtonBuilder().setCustomId('xmas_stats').setLabel('📊 統計 My Stats').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('xmas_home').setLabel('🔄 重新整理 Refresh').setStyle(ButtonStyle.Secondary)
    );

    return { embeds: [embed], components: [row] };
}

// 記住活動訊息的位置，之後有人寫信／開信就能自動改它
// 修正 4-3：從私人訊息按重新整理時不要把私人訊息記成活動訊息
function rememberEventMessage(interaction, channelId, messageId) {
    if (isEphemeralMessage(interaction)) return;
    const all = readAll();
    const gd = guildData(all, interaction.guild.id);
    if (gd.eventMessage?.messageId === messageId) return;
    gd.eventMessage = { channelId, messageId };
    writeAll(all);
}

// 有人寫信或開信後，把活動訊息上的數字改成最新的
async function refreshEventMessage(client, guildId) {
    try {
        const gd = guildData(readAll(), guildId);
        const meta = gd.eventMessage;
        if (!meta?.channelId || !meta?.messageId) return;

        const channel = await client.channels.fetch(meta.channelId).catch(() => null);
        const msg = channel?.messages?.fetch
            ? await channel.messages.fetch(meta.messageId).catch(() => null)
            : null;
        if (!msg) return;

        await msg.edit(buildEventView(guildId));
    } catch (err) {
        console.warn(`[Xmas] 更新活動訊息失敗：${err.message}`);
    }
}

// 活動主畫面：按鈕寫信 / 開信 / 看統計（中英雙語）
async function showEventHome(client, interaction) {
    if (interaction.isButton()) {
        rememberEventMessage(interaction, interaction.channelId, interaction.message.id);
        return interaction.update(buildEventView(interaction.guild.id));
    }

    await interaction.reply(buildEventView(interaction.guild.id));
    const msg = await interaction.fetchReply().catch(() => null);
    if (msg?.id) rememberEventMessage(interaction, msg.channelId || interaction.channelId, msg.id);
}

// 管理員專用：查看所有信件與作者（平日匿名，出事時追責用）
async function showHistory(client, interaction) {
    const all = readAll();
    const gd = guildData(all, interaction.guild.id);
    if (!gd.letters.length) {
        return interaction.reply({
            content: '📭 這個伺服器還沒有任何信件。\n📭 No letters have been written in this server yet.',
            flags: MessageFlags.Ephemeral
        });
    }

    const lettersNewestFirst = gd.letters.slice().reverse();
    const PAGE_SIZE = 10;
    const totalPages = Math.max(1, Math.ceil(lettersNewestFirst.length / PAGE_SIZE));
    const pageOpt = interaction.options?.getInteger?.('page');
    const page = Math.min(Math.max(1, pageOpt || 1), totalPages);
    const start = (page - 1) * PAGE_SIZE;

    const lines = lettersNewestFirst.slice(start, start + PAGE_SIZE).map((l, i) => {
        const idx = lettersNewestFirst.length - start - i;
        const preview = l.content.length > 80 ? `${l.content.slice(0, 80)}…` : l.content;
        return [
            `**#${idx}** — 作者 Author: <@${l.authorId}>`,
            `📅 ${l.createdAt?.slice(0, 10) || '?'} ｜ 🎁 已被開啟 Opened: ${openedTimesOf(l)} 次`,
            `> ${preview.replace(/\n/g, ' ')}`
        ].join('\n');
    });

    const embed = new EmbedBuilder()
        .setColor(0x8e44ad)
        .setTitle('📜 信件歷史紀錄（管理員專用）Letter History (Admin Only)')
        .setDescription([
            `總計 Total：**${gd.letters.length}** 封信。`,
            '作者資訊僅管理員可見，平常仍維持匿名；必要時用於追溯處理。',
            'Author info is visible to admins only — letters stay anonymous for everyone else; use this for moderation if something goes wrong.',
            '',
            ...lines
        ].join('\n'))
        .setFooter({ text: `第 Page ${page} / ${totalPages} 頁 · 每頁 10 封 10 per page` })
        .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`xmas_history_${page - 1}`).setLabel('◀ 上一頁 Prev').setStyle(ButtonStyle.Secondary).setDisabled(page <= 1),
        new ButtonBuilder().setCustomId(`xmas_history_${page + 1}`).setLabel('下一頁 Next ▶').setStyle(ButtonStyle.Secondary).setDisabled(page >= totalPages)
    );
    return interaction.reply({ embeds: [embed], components: [row], flags: MessageFlags.Ephemeral });
}

// 歷史分頁按鈕
async function handleHistoryButton(client, interaction) {
    if (!isAdmin(interaction)) return denyAdmin(interaction);
    const all = readAll();
    const gd = guildData(all, interaction.guild.id);
    if (!gd.letters.length) {
        return interaction.update({ embeds: [new EmbedBuilder().setColor(0x8e44ad).setTitle('📜 信件歷史 Letter History').setDescription('沒有任何信件。 / No letters yet.')], components: [] });
    }
    const lettersNewestFirst = gd.letters.slice().reverse();
    const PAGE_SIZE = 10;
    const totalPages = Math.max(1, Math.ceil(lettersNewestFirst.length / PAGE_SIZE));
    const page = Math.min(Math.max(1, parseInt(interaction.customId.split('_').pop(), 10) || 1), totalPages);
    const start = (page - 1) * PAGE_SIZE;

    const lines = lettersNewestFirst.slice(start, start + PAGE_SIZE).map((l, i) => {
        const idx = lettersNewestFirst.length - start - i;
        const preview = l.content.length > 80 ? `${l.content.slice(0, 80)}…` : l.content;
        return [
            `**#${idx}** — 作者 Author: <@${l.authorId}>`,
            `📅 ${l.createdAt?.slice(0, 10) || '?'} ｜ 🎁 已被開啟 Opened: ${openedTimesOf(l)} 次`,
            `> ${preview.replace(/\n/g, ' ')}`
        ].join('\n');
    });

    const embed = new EmbedBuilder()
        .setColor(0x8e44ad)
        .setTitle('📜 信件歷史紀錄（管理員專用）Letter History (Admin Only)')
        .setDescription([
            `總計 Total：**${gd.letters.length}** 封信。`,
            '',
            ...lines
        ].join('\n'))
        .setFooter({ text: `第 Page ${page} / ${totalPages} 頁 · 每頁 10 封 10 per page` })
        .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`xmas_history_${page - 1}`).setLabel('◀ 上一頁 Prev').setStyle(ButtonStyle.Secondary).setDisabled(page <= 1),
        new ButtonBuilder().setCustomId(`xmas_history_${page + 1}`).setLabel('下一頁 Next ▶').setStyle(ButtonStyle.Secondary).setDisabled(page >= totalPages)
    );
    return interaction.update({ embeds: [embed], components: [row] });
}

// 寫信 Modal 提交
async function handleWriteSubmit(client, interaction) {
    const content = interaction.fields.getTextInputValue('xmas_letter_content').trim();
    if (!content) {
        return interaction.reply({ content: '信件內容不能空白。 / The letter cannot be empty.', flags: MessageFlags.Ephemeral });
    }
    const all = readAll();
    const gd = guildData(all, interaction.guild.id);
    gd.letters.push({
        id: `${interaction.guild.id}_${Date.now()}_${Math.floor(Math.random() * 1e6)}`,
        authorId: interaction.user.id,
        content: content.slice(0, 1500),
        createdAt: new Date().toISOString(),
        openedBy: []
    });
    try {
        writeAll(all);
    } catch (err) {
        console.error('[Xmas] 寫入信件失敗:', err.message);
        return interaction.reply({
            content: `❌ 信沒有存進去：${err.message}\n❌ The letter could not be saved. 請通知管理員檢查存檔資料夾權限。`,
            flags: MessageFlags.Ephemeral
        });
    }
    await refreshEventMessage(client, interaction.guild.id);
    const myLetters = gd.letters.filter(l => l.authorId === interaction.user.id).length;
    return interaction.reply({
        content: `🎄 信寫好了，已經放進聖誕襪裡。你總共寫了 **${myLetters}** 封。12 月 25 日開始每天可以來開一封別人寫的信！\n🎄 Your letter has been placed in the Christmas stocking. You have written **${myLetters}** in total. Starting December 25, come back each day to open one letter from someone else!`,
        flags: MessageFlags.Ephemeral
    });
}

// 打開一封信（每天一次，不重複收到同一個人的信）
async function handleOpenLetter(client, interaction) {
    if (!isAfterChristmas()) {
        return interaction.reply({ content: '還沒到 12 月 25 日喔，再等一下下。\nIt is not December 25 yet — hang in there!', flags: MessageFlags.Ephemeral });
    }
    const all = readAll();
    const gd = guildData(all, interaction.guild.id);
    const today = todayKey();
    const myOpened = gd.opened[interaction.user.id] || {};

    // 防重複：同一天已開過
    if (myOpened[today]) {
        return interaction.reply({ content: '今天的信已經開過了，明天再來吧。\nYou have already opened today\'s letter — come back tomorrow!', flags: MessageFlags.Ephemeral });
    }

    // 找出我還沒開過、也不是我寫的信
    const alreadyAuthors = new Set(Object.values(myOpened).map(l => l.authorId));
    const pool = gd.letters.filter(l => l.authorId !== interaction.user.id && !alreadyAuthors.has(l.authorId));
    if (!pool.length) {
        return interaction.reply({ content: '信都被你開完了，沒有新的了。（或者你已經開過每個人寫的信，等明年吧。）\nYou have opened every letter available — see you next year!', flags: MessageFlags.Ephemeral });
    }

    // 隨機挑一封（不自動排除我認識的人，保持驚喜）
    const idx = Math.floor(Math.random() * pool.length);
    const letter = pool[idx];
    if (!Array.isArray(letter.openedBy)) letter.openedBy = [];
    letter.openedBy.push(interaction.user.id);
    // 用日期當 key（跟上面防重複、跟 📊 統計 的「今天開過了嗎」都是同一個判斷）
    myOpened[today] = { letterId: letter.id, authorId: letter.authorId, date: today, openedAt: new Date().toISOString() };
    gd.opened[interaction.user.id] = myOpened;
    writeAll(all);
    await refreshEventMessage(client, interaction.guild.id);

    // 給一點 Starcoins 當驚喜（用現有經濟系統）
    let rewardText = '';
    try {
        const player = getOrCreatePlayer(client, interaction.user.id, interaction.user.username || 'Player');
        if (player) {
            const amount = 100 + Math.floor(Math.random() * 5) * 50;
            player.starCoins = (Number(player.starCoins) || 0) + amount;
            savePlayerData(client, player);
            rewardText = `\n🎁 額外獲得 Also received **${amount} Starcoins**！`;
        }
    } catch (e) {
        console.error('[Xmas] 獎勵發放失敗:', e.message);
    }

    const embed = new EmbedBuilder()
        .setColor(0x27ae60)
        .setTitle('🎄 你打開了一封信 You opened a letter')
        .setDescription(letter.content)
        .setFooter({ text: '這封信是匿名的。明天還可以再開一封。 · This letter is anonymous. Come back tomorrow for another one.' })
        .setTimestamp();
    return interaction.reply({ embeds: [embed], content: rewardText.trim() || undefined, flags: MessageFlags.Ephemeral });
}

// 📊 統計：伺服器總計 + 自己的數字（修正 4-1：今天開過了嗎改用日期 key 判斷）
async function handleStats(client, interaction) {
    const all = readAll();
    const gd = guildData(all, interaction.guild.id);
    const uid = interaction.user.id;
    const today = todayKey();

    const totalLetters = gd.letters.length;
    const totalOpenedTimes = gd.letters.reduce((sum, l) => sum + openedTimesOf(l), 0);
    const participants = new Set(gd.letters.map(l => l.authorId)).size;
    const openedTodayCount = Object.values(gd.opened).filter(map => map && map[today]).length;

    const myLetters = gd.letters.filter(l => l.authorId === uid);
    const myOpenedMap = gd.opened[uid] || {};
    const myReceivedCount = Object.keys(myOpenedMap).length;
    const openedToday = !!myOpenedMap[today];
    const myOpenedTimes = myLetters.reduce((sum, l) => sum + openedTimesOf(l), 0);

    const embed = new EmbedBuilder()
        .setColor(0x8e44ad)
        .setTitle('📊 聖誕信件統計 Christmas Letter Stats')
        .addFields(
            {
                name: '🌍 全伺服器 Server',
                value: [
                    `✉️ 總信數 Letters: **${totalLetters}** 封`,
                    `🎁 被開過 Opened: **${totalOpenedTimes}** 次`,
                    `👥 參與人數 Participants: **${participants}** 人`,
                    `📅 今天開信人次 Opened today: **${openedTodayCount}** 人`
                ].join('\n'),
                inline: false
            },
            {
                name: '🙋 你 You',
                value: [
                    `✍️ 你寫的 Written: **${myLetters.length}** 封（被開過 **${myOpenedTimes}** 次）`,
                    `💌 你收到的 Received: **${myReceivedCount}** 封`,
                    `📅 今天開過了嗎 Opened today? ${openedToday
                        ? '✅ 已開過，明天再來 / Done — back tomorrow'
                        : '❌ 還沒開，快去開！ / Not yet — go open one!'}`
                ].join('\n'),
                inline: false
            }
        )
        .setFooter({ text: '📜 看／刪自己寫的信 · 💌 回頭看抽到的信 · Press the buttons below' })
        .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('xmas_letters_1').setLabel(`📜 我寫的信 (${myLetters.length})`).setStyle(ButtonStyle.Primary).setDisabled(!myLetters.length),
        new ButtonBuilder().setCustomId('xmas_recv_1').setLabel(`💌 我收到的信 (${myReceivedCount})`).setStyle(ButtonStyle.Primary).setDisabled(!myReceivedCount),
        new ButtonBuilder().setCustomId('xmas_stats').setLabel('🔄 重新整理 Refresh').setStyle(ButtonStyle.Secondary)
    );

    return respond(interaction, { embeds: [embed], components: [row] });
}

// 📜 我寫的信（可刪除）
async function showMyLetters(interaction, page) {
    const all = readAll();
    const gd = guildData(all, interaction.guild.id);
    const mine = gd.letters.filter(l => l.authorId === interaction.user.id).reverse(); // 新的在上面

    if (!mine.length) {
        return respond(interaction, {
            embeds: [new EmbedBuilder()
                .setColor(0x8e44ad)
                .setTitle('📜 我寫的信 My letters')
                .setDescription('你還沒有寫過信。按活動訊息上的「✍️ 寫信」寫一封吧！\nYou have not written any letters yet. Press "✍️ Write" on the event message.')],
            components: [backToStatsRow()]
        });
    }

    const totalPages = Math.max(1, Math.ceil(mine.length / LETTERS_PER_PAGE));
    const p = pageNumber(page, totalPages);
    const start = (p - 1) * LETTERS_PER_PAGE;
    const slice = mine.slice(start, start + LETTERS_PER_PAGE);

    const lines = slice.map((l, i) => {
        const idx = mine.length - start - i;
        return `**#${idx}** · ${l.createdAt?.slice(0, 10) || '?'} · 🎁 被開過 ${openedTimesOf(l)} 次\n> ${oneLine(l.content, 100)}`;
    });

    const embed = new EmbedBuilder()
        .setColor(0x8e44ad)
        .setTitle('📜 我寫的信 My letters')
        .setDescription([
            `你總共寫了 **${mine.length}** 封。 You have written **${mine.length}** letters.`,
            '',
            ...lines
        ].join('\n'))
        .setFooter({ text: `第 Page ${p} / ${totalPages} 頁 · 每頁 ${LETTERS_PER_PAGE} 封 · 按下面的 🗑️ 可以刪掉自己的信` })
        .setTimestamp();

    const delRow = new ActionRowBuilder();
    slice.forEach((l, i) => {
        const idx = mine.length - start - i;
        delRow.addComponents(
            new ButtonBuilder().setCustomId(`xmas_del_${l.id}`).setLabel(`🗑️ 刪除 #${idx}`).setStyle(ButtonStyle.Danger)
        );
    });

    const navRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`xmas_letters_${p - 1}`).setLabel('◀ 上一頁 Prev').setStyle(ButtonStyle.Secondary).setDisabled(p <= 1),
        new ButtonBuilder().setCustomId(`xmas_letters_${p + 1}`).setLabel('下一頁 Next ▶').setStyle(ButtonStyle.Secondary).setDisabled(p >= totalPages),
        new ButtonBuilder().setCustomId('xmas_stats').setLabel('◀ 回統計 Back').setStyle(ButtonStyle.Secondary)
    );

    return respond(interaction, { embeds: [embed], components: [delRow, navRow] });
}

// 刪除前再確認一次
async function confirmDelete(interaction, letterId) {
    const all = readAll();
    const gd = guildData(all, interaction.guild.id);
    const letter = gd.letters.find(l => l.id === letterId);

    if (!letter || letter.authorId !== interaction.user.id) {
        return respond(interaction, {
            embeds: [new EmbedBuilder()
                .setColor(0xe67e22)
                .setTitle('⚠️ 找不到這封信 Letter not found')
                .setDescription('這封信可能已經刪掉了。\nThis letter may already have been deleted.')],
            components: [backToStatsRow()]
        });
    }

    const embed = new EmbedBuilder()
        .setColor(0xe74c3c)
        .setTitle('🗑️ 確定要刪除這封信嗎？ Delete this letter?')
        .setDescription(clip(letter.content, 1200))
        .addFields({ name: '🎁 已被開啟 Opened', value: `${openedTimesOf(letter)} 次`, inline: true })
        .setFooter({ text: '刪掉之後這封信不會再被抽到，也救不回來。已經抽到的人還是看得到內容。' });

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`xmas_delok_${letter.id}`).setLabel('🗑️ 確認刪除 Delete').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('xmas_letters_1').setLabel('↩️ 取消 Cancel').setStyle(ButtonStyle.Secondary)
    );

    return respond(interaction, { embeds: [embed], components: [row] });
}

// 真的刪掉（只能刪自己的）
async function deleteMyLetter(client, interaction, letterId) {
    const all = readAll();
    const gd = guildData(all, interaction.guild.id);
    const letter = gd.letters.find(l => l.id === letterId);

    if (!letter || letter.authorId !== interaction.user.id) {
        return respond(interaction, {
            embeds: [new EmbedBuilder()
                .setColor(0xe67e22)
                .setTitle('⚠️ 找不到這封信 Letter not found')
                .setDescription('這封信可能已經刪掉了。\nThis letter may already have been deleted.')],
            components: [backToStatsRow()]
        });
    }

    gd.letters = gd.letters.filter(l => l.id !== letterId);
    writeAll(all);
    await refreshEventMessage(client, interaction.guild.id);

    const remaining = gd.letters.filter(l => l.authorId === interaction.user.id).length;
    return respond(interaction, {
        embeds: [new EmbedBuilder()
            .setColor(0x2ecc71)
            .setTitle('✅ 已刪除 Deleted')
            .setDescription(`這封信已經刪掉了。你現在還有 **${remaining}** 封信。\nThe letter has been deleted. You now have **${remaining}** letters.`)],
        components: [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('xmas_letters_1').setLabel('📜 回我的信 Back to my letters').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId('xmas_stats').setLabel('📊 回統計 Back to stats').setStyle(ButtonStyle.Secondary)
        )]
    });
}

// 💌 我收到的信（回頭看抽到過的內容）
async function showReceived(interaction, page) {
    const all = readAll();
    const gd = guildData(all, interaction.guild.id);
    const myOpenedMap = gd.opened[interaction.user.id] || {};
    const entries = Object.entries(myOpenedMap)
        .map(([date, o]) => ({ date, ...o }))
        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)); // 新的在上面

    if (!entries.length) {
        return respond(interaction, {
            embeds: [new EmbedBuilder()
                .setColor(0x8e44ad)
                .setTitle('💌 我收到的信 Letters I opened')
                .setDescription('你還沒開過信。12 月 25 日開始每天可以開一封。\nYou have not opened any letters yet. From December 25 you can open one each day.')],
            components: [backToStatsRow()]
        });
    }

    const totalPages = Math.max(1, Math.ceil(entries.length / RECEIVED_PER_PAGE));
    const p = pageNumber(page, totalPages);
    const start = (p - 1) * RECEIVED_PER_PAGE;
    const slice = entries.slice(start, start + RECEIVED_PER_PAGE);

    const fields = slice.map((o, i) => {
        const idx = entries.length - start - i;
        const letter = gd.letters.find(l => l.id === o.letterId);
        return {
            name: `#${idx} · ${o.date || '?'}`,
            value: letter ? clip(letter.content, 900) : '（這封信已被作者刪除 / deleted by the author）'
        };
    });

    const embed = new EmbedBuilder()
        .setColor(0x27ae60)
        .setTitle('💌 我收到的信 Letters I opened')
        .setDescription(`你總共收到 **${entries.length}** 封。 You have received **${entries.length}** letters.`)
        .addFields(...fields)
        .setFooter({ text: `第 Page ${p} / ${totalPages} 頁 · 每頁 ${RECEIVED_PER_PAGE} 封 · 這些信都是匿名的` })
        .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`xmas_recv_${p - 1}`).setLabel('◀ 上一頁 Prev').setStyle(ButtonStyle.Secondary).setDisabled(p <= 1),
        new ButtonBuilder().setCustomId(`xmas_recv_${p + 1}`).setLabel('下一頁 Next ▶').setStyle(ButtonStyle.Secondary).setDisabled(p >= totalPages),
        new ButtonBuilder().setCustomId('xmas_stats').setLabel('◀ 回統計 Back').setStyle(ButtonStyle.Secondary)
    );

    return respond(interaction, { embeds: [embed], components: [row] });
}

// 按鈕入口
async function handleButton(client, interaction) {
    const id = interaction.customId;

    if (id === 'xmas_write') return showWriteModal(client, interaction);
    if (id === 'xmas_open') return handleOpenLetter(client, interaction);
    if (id === 'xmas_stats') return handleStats(client, interaction);
    if (id === 'xmas_home') return showEventHome(client, interaction);
    if (id.startsWith('xmas_history_')) return handleHistoryButton(client, interaction);

    // 我的信 / 我收到的信 / 刪除
    if (id === 'xmas_letters') return showMyLetters(interaction, 1);
    let m = id.match(/^xmas_letters_(\d+)$/);
    if (m) return showMyLetters(interaction, m[1]);

    if (id === 'xmas_recv') return showReceived(interaction, 1);
    m = id.match(/^xmas_recv_(\d+)$/);
    if (m) return showReceived(interaction, m[1]);

    if (id.startsWith('xmas_delok_')) return deleteMyLetter(client, interaction, id.slice('xmas_delok_'.length));
    if (id.startsWith('xmas_del_')) return confirmDelete(interaction, id.slice('xmas_del_'.length));
}

function showWriteModal(client, interaction) {
    const { ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
    const modal = new ModalBuilder().setCustomId('xmas_letter_modal').setTitle('匿名聖誕信 Anonymous Letter');
    modal.addComponents(
        new ActionRowBuilder().addComponents(
            new TextInputBuilder()
                .setCustomId('xmas_letter_content')
                .setLabel('想說的話 Your message（匿名 anonymous）')
                .setStyle(TextInputStyle.Paragraph)
                .setMinLength(1)
                .setMaxLength(1500)
                .setPlaceholder('想對伺服器裡的某個人說什麼呢？完全匿名。 / What do you want to say? Fully anonymous.')
                .setRequired(true)
        )
    );
    return interaction.showModal(modal);
}

module.exports = {
    handleEvent,
    handleButton,
    handleHistoryButton,
    handleWriteSubmit,
    handleOpenLetter,
    handleStats,
    showEventHome,
    showWriteModal,
    showMyLetters,
    showReceived,
    confirmDelete,
    deleteMyLetter,
    isAdmin
};
