// Functions/GameSystem/ChristmasLetterSystem.js
// 聖誕信件活動：匿名寫信 → 12/25 起每日可開一封（別人寫的匿名信）
// Christmas Letter Event: anonymous letters → one open per day from Dec 25
//
// 修正：module.exports 漏了 handleWriteSubmit（以及 handleOpenLetter / handleStats / showEventHome / showWriteModal），
//       導致 Startup.js 呼叫 ChristmasLetterSystem.handleWriteSubmit 時噴 TypeError。
//       覆蓋 Functions/GameSystem/ChristmasLetterSystem.js 即可。
//
// 修正 2：活動訊息上的數字是貼出當下算好的靜態文字，之後有人寫信或開信都不會自己變。
//       現在會記住活動訊息的位置，有人寫信／開信就自動改那則訊息（不用手動按）；
//       另外保留「🔄 重新整理 Refresh」按鈕當備用。
//       因為同一則訊息是大家共用的，上面改放伺服器總計；個人數字請按「📊 統計」。
//
// 修正 3：存檔位置改跟玩家資料同一個資料夾（PLAYER_DATA_DIR），重新部署不會被清掉；
//       舊位置若有資料會自動搬過去。寫檔改成先寫 .tmp 再改名，避免中斷時檔案損壞。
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
    if (typeof all[g].opened !== 'object') all[g].opened = {};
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
    const totalOpened = gd.letters.reduce((sum, l) => sum + (Array.isArray(l.openedBy) ? l.openedBy.length : 0), 0);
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
        .setFooter({ text: '所有信件都是匿名的 · 你的個人數字請按 📊 統計 · All letters are anonymous; press 📊 for your own stats' })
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
function rememberEventMessage(guildId, channelId, messageId) {
    const all = readAll();
    const gd = guildData(all, guildId);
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
        rememberEventMessage(interaction.guild.id, interaction.channelId, interaction.message.id);
        return interaction.update(buildEventView(interaction.guild.id));
    }

    await interaction.reply(buildEventView(interaction.guild.id));
    const msg = await interaction.fetchReply().catch(() => null);
    if (msg?.id) rememberEventMessage(interaction.guild.id, msg.channelId || interaction.channelId, msg.id);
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
        const openedBy = Array.isArray(l.openedBy) ? l.openedBy.length : 0;
        return [
            `**#${idx}** — 作者 Author: <@${l.authorId}>`,
            `📅 ${l.createdAt?.slice(0, 10) || '?'} ｜ 🎁 已被開啟 Opened: ${openedBy} 次`,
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
        const openedBy = Array.isArray(l.openedBy) ? l.openedBy.length : 0;
        return [
            `**#${idx}** — 作者 Author: <@${l.authorId}>`,
            `📅 ${l.createdAt?.slice(0, 10) || '?'} ｜ 🎁 已被開啟 Opened: ${openedBy} 次`,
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
    myOpened[today] = { letterId: letter.id, authorId: letter.authorId, openedAt: new Date().toISOString() };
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

// 我的統計
async function handleStats(client, interaction) {
    const all = readAll();
    const gd = guildData(all, interaction.guild.id);
    const myLetters = gd.letters.filter(l => l.authorId === interaction.user.id).length;
    const myOpened = Object.values(gd.opened[interaction.user.id] || {});
    const openedToday = myOpened.some(o => o.openedAt?.startsWith(todayKey()));
    const embed = new EmbedBuilder()
        .setColor(0x8e44ad)
        .setTitle('📊 你的聖誕信件統計 Your Christmas Letter Stats')
        .addFields(
            { name: '✉️ 你寫了 Letters written', value: `${myLetters}`, inline: true },
            { name: '🎁 你開了 Letters opened', value: `${myOpened.length}`, inline: true },
            { name: '📬 伺服器總數 Server total', value: `${gd.letters.length}`, inline: true },
            { name: '📅 今日開信 Opened today?', value: openedToday
                ? '已開過，明天再來 / Done — back tomorrow'
                : '還沒開，快去開！ / Not yet — go open one!', inline: false }
        );
    return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
}

// 按鈕入口
async function handleButton(client, interaction) {
    const id = interaction.customId;
    if (id === 'xmas_write') return showWriteModal(client, interaction);
    if (id === 'xmas_open') return handleOpenLetter(client, interaction);
    if (id === 'xmas_stats') return handleStats(client, interaction);
    if (id === 'xmas_home') return showEventHome(client, interaction);
    if (id.startsWith('xmas_history_')) return handleHistoryButton(client, interaction);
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
    isAdmin
};
