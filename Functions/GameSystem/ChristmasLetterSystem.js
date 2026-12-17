// Functions/GameSystem/ChristmasLetterSystem.js
// 聖誕信件活動：匿名寫信 → 12/25 起每日可開一封（別人寫的匿名信）
'use strict';
const fs = require('fs');
const path = require('path');
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { getOrCreatePlayer, savePlayerData } = require('./PacksAndData.js');

const DATA_PATH = path.join(process.cwd(), 'data', 'christmas-letters.json');
const OPEN_MONTH = 12;   // 12 月
const OPEN_DAY = 25;     // 25 日開始才能開信

function readAll() { try { return fs.existsSync(DATA_PATH) ? JSON.parse(fs.readFileSync(DATA_PATH, 'utf8')) : {}; } catch { return {}; } }
function writeAll(data) { fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true }); fs.writeFileSync(DATA_PATH, JSON.stringify(data, null, 2), 'utf8'); }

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

// ─── /event 指令入口 ─────────────────────────────────────────────
async function handleEvent(client, interaction) {
    const sub = interaction.options?.getString('type') || 'christmas';
    if (sub === 'christmas') return showEventHome(client, interaction);
    return showEventHome(client, interaction);
}

// 活動主畫面：按鈕寫信 / 開信 / 看統計
async function showEventHome(client, interaction) {
    const all = readAll();
    const gd = guildData(all, interaction.guild.id);
    const myLetters = gd.letters.filter(l => l.authorId === interaction.user.id).length;
    const openedCount = Object.keys(gd.opened[interaction.user.id] || {}).length;
    const canOpenNow = isAfterChristmas();

    const embed = new EmbedBuilder()
        .setColor(0xc0392b)
        .setTitle('🎄 聖誕信件活動')
        .setDescription([
            '寫一封信給這個伺服器裡的某個人。',
            '沒有人知道是誰寫的，也不會有人知道你要給誰。',
            '',
            '**怎麼玩：**',
            '1. 按下面「寫一封信」寫你想說的話（完全匿名）',
            '2. 12 月 25 日開始，每天可以打開一封別人寫的信',
            '3. 同一個人寫的信你只會收到一次，不會重複',
            '',
            `📬 目前伺服器累積：**${gd.letters.length}** 封信`,
            `✉️ 你已經寫了：**${myLetters}** 封`,
            `🎁 你已經打開了：**${openedCount}** 封`,
            canOpenNow ? '**聖誕節已到，可以開信了！**' : '**還沒到 12/25，開信功能聖誕節當天才會解鎖。**'
        ].join('\n'))
        .setFooter({ text: '所有信件都是匿名的 · 連機器人也只會在開信那一刻告訴你內容' })
        .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('xmas_write').setLabel('寫一封信').setEmoji('✍️').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('xmas_open').setLabel('打開一封信').setEmoji('🎁').setStyle(ButtonStyle.Success).setDisabled(!canOpenNow),
        new ButtonBuilder().setCustomId('xmas_stats').setLabel('我的統計').setEmoji('📊').setStyle(ButtonStyle.Secondary)
    );

    if (interaction.isButton()) {
        return interaction.update({ embeds: [embed], components: [row] });
    }
    return interaction.reply({ embeds: [embed], components: [row] });
}

// 寫信 Modal 提交
async function handleWriteSubmit(client, interaction) {
    const content = interaction.fields.getTextInputValue('xmas_letter_content').trim();
    if (!content) {
        return interaction.reply({ content: '信件內容不能空白啦。', flags: 64 });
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
    writeAll(all);
    const myLetters = gd.letters.filter(l => l.authorId === interaction.user.id).length;
    return interaction.reply({
        content: `🎄 信寫好了，已經放進聖誕襪裡。\n你總共寫了 **${myLetters}** 封。\n12 月 25 日開始每天可以來開一封別人寫的信！`,
        flags: 64
    });
}

// 打開一封信（每天一次，不重複收到同一個人的信）
async function handleOpenLetter(client, interaction) {
    if (!isAfterChristmas()) {
        return interaction.reply({ content: '還沒到 12 月 25 日喔，再等一下下。', flags: 64 });
    }
    const all = readAll();
    const gd = guildData(all, interaction.guild.id);
    const today = todayKey();
    const myOpened = gd.opened[interaction.user.id] || {};

    // 防重複：同一天已開過
    if (myOpened[today]) {
        return interaction.reply({ content: '今天的信已經開過了，明天再來吧。', flags: 64 });
    }

    // 找出我還沒開過、也不是我寫的信
    const alreadyAuthors = new Set(Object.values(myOpened).map(l => l.authorId));
    const pool = gd.letters.filter(l => l.authorId !== interaction.user.id && !alreadyAuthors.has(l.authorId));
    if (!pool.length) {
        return interaction.reply({ content: '信都被你開完了，沒有新的了。\n（或者你已經開過每個人寫的信，等明年吧。）', flags: 64 });
    }

    // 隨機挑一封（不自動排除我認識的人，保持驚喜）
    const idx = Math.floor(Math.random() * pool.length);
    const letter = pool[idx];
    letter.openedBy.push(interaction.user.id);
    myOpened[today] = { letterId: letter.id, authorId: letter.authorId, openedAt: new Date().toISOString() };
    gd.opened[interaction.user.id] = myOpened;
    writeAll(all);

    // 給一點 Starcoins 當驚喜（用現有經濟系統）
    let rewardText = '';
    try {
        const player = getOrCreatePlayer(client, interaction.user.id, interaction.user.username || 'Player');
        if (player) {
            const amount = 100 + Math.floor(Math.random() * 5) * 50;
            player.starCoins = (Number(player.starCoins) || 0) + amount;
            savePlayerData(client, player);
            rewardText = `\n🎁 額外獲得 **${amount} Starcoins** 當聖誕小禮物！`;
        }
    } catch (e) {
        console.error('[Xmas] 獎勵發放失敗:', e.message);
    }

    const embed = new EmbedBuilder()
        .setColor(0x27ae60)
        .setTitle('🎄 你打開了一封信')
        .setDescription(letter.content)
        .setFooter({ text: '這封信是匿名的，你不會知道是誰寫的。明天還可以再開一封。' })
        .setTimestamp();
    return interaction.reply({ embeds: [embed], content: rewardText.trim() || undefined, flags: 64 });
}

// 我的統計
async function handleStats(client, interaction) {
    const all = readAll();
    const gd = guildData(all, interaction.guild.id);
    const myLetters = gd.letters.filter(l => l.authorId === interaction.user.id).length;
    const myOpened = Object.values(gd.opened[interaction.user.id] || {});
    const embed = new EmbedBuilder()
        .setColor(0x8e44ad)
        .setTitle('📊 你的聖誕信件統計')
        .addFields(
            { name: '✉️ 你寫了幾封', value: `${myLetters} 封`, inline: true },
            { name: '🎁 你打開了幾封', value: `${myOpened.length} 封`, inline: true },
            { name: '📬 伺服器總信件數', value: `${gd.letters.length} 封`, inline: true },
            { name: '📅 今日是否已開信', value: myOpened.some(o => o.openedAt?.startsWith(todayKey())) ? '已開過，明天再來' : '還沒開，快去開！', inline: false }
        );
    return interaction.reply({ embeds: [embed], flags: 64 });
}

// 按鈕入口
async function handleButton(client, interaction) {
    const id = interaction.customId;
    if (id === 'xmas_write') return showWriteModal(client, interaction);
    if (id === 'xmas_open') return handleOpenLetter(client, interaction);
    if (id === 'xmas_stats') return handleStats(client, interaction);
    if (id === 'xmas_home') return showEventHome(client, interaction);
}
function showWriteModal(client, interaction) {
    const { ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
    const modal = new ModalBuilder().setCustomId('xmas_letter_modal').setTitle('🎄 寫一封匿名聖誕信');
    modal.addComponents(
        new ActionRowBuilder().addComponents(
            new TextInputBuilder()
                .setCustomId('xmas_letter_content')
                .setLabel('想說的話（不會顯示你是誰）')
                .setStyle(TextInputStyle.Paragraph)
                .setMinLength(1)
                .setMaxLength(1500)
                .setPlaceholder('想對伺服器裡的某個人說什麼呢？完全匿名。')
                .setRequired(true)
        )
    );
    return interaction.showModal(modal);
}

module.exports = { handleEvent, handleButton };
