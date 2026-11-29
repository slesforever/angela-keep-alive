'use strict';

const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChannelSelectMenuBuilder,
    ChannelType,
    EmbedBuilder,
    MessageFlags,
    PermissionFlagsBits,
    StringSelectMenuBuilder
} = require('discord.js');
const { getLanguage, setLanguage } = require('./LanguageSystem.js');
const ServerConfigStorage = require('./ServerConfigStorage.js');
const TranslationSystem = require('./TranslationSystem.js');
const LevelSystem = require('./LevelSystem.js');
const AnnounceSystem = require('./AnnounceSystem.js');
const StarboardSystem = require('./StarboardSystem.js');
const AuditSystem = require('./AuditSystem.js');
const AIChatSystem = require('./AIChatSystem.js');
const { setNotifyChannel } = require('../LimbusNewscheck.js');
const Policy = require('./SettingsPanelPolicy.js');

const COMPONENT_PREFIX = 'settings';
const OPTION_BY_KEY = new Map(Policy.SERVER_SETTING_OPTIONS.map(option => [option.key, option]));

function text(language, zh, en) {
    return language === 'en' ? en : zh;
}

function channelMention(channelId, language) {
    return channelId ? `<#${channelId}>` : text(language, '未設定', 'Not set');
}

function makePersonalPanel(userId, language = getLanguage(userId)) {
    const current = language === 'en' ? 'English' : '繁體中文';
    const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(text(language, '個人設定', 'Personal settings'))
        .setDescription(text(
            language,
            '這裡只會更改你自己的偏好設定。',
            'Only your personal preferences can be changed here.'
        ))
        .addFields({
            name: text(language, '回覆語言', 'Reply language'),
            value: current,
            inline: true
        });
    const languageMenu = new StringSelectMenuBuilder()
        .setCustomId(`${COMPONENT_PREFIX}:personal:language:${userId}`)
        .setPlaceholder(text(language, '選擇你的語言', 'Choose your language'))
        .addOptions(
            { label: 'English', value: 'en', description: 'Use English for bot replies' },
            { label: '繁體中文', value: 'zh', description: '使用繁體中文回覆' }
        );
    return {
        embeds: [embed],
        components: [new ActionRowBuilder().addComponents(languageMenu)],
        flags: MessageFlags.Ephemeral
    };
}

function readLegacySettings(legacyConfigAccess) {
    try {
        if (typeof legacyConfigAccess === 'function') return legacyConfigAccess() || {};
        if (typeof legacyConfigAccess?.read === 'function') return legacyConfigAccess.read() || {};
        return {};
    } catch (error) {
        console.warn('[Settings] Could not read legacy settings:', error.message);
        return {};
    }
}

async function getEffectiveServerConfig(client, guild, legacyConfigAccess) {
    const guildId = guild.id;
    const beforeRestore = ServerConfigStorage.getGuildConfig(guildId);
    if (beforeRestore.storageChannelId) {
        await ServerConfigStorage.restoreGuildConfig(
            client,
            guildId,
            beforeRestore.storageChannelId
        ).catch(() => false);
    }

    const stored = ServerConfigStorage.getGuildConfig(guildId);
    const legacy = readLegacySettings(legacyConfigAccess);
    const translation = TranslationSystem.getTranslationConfig(guildId) || {};
    const aiChannelId = AIChatSystem.getAiChannel(guildId) || '';

    return {
        ...stored,
        notifyChannelId: stored.notifyChannelId || legacy.notifyChannelId || '',
        rateUpChannelId: stored.rateUpChannelId || legacy.rateUpChannelId || '',
        newsChannelId: stored.newsChannelId || legacy.newsChannelId || '',
        levelChannelId: stored.levelChannelId || LevelSystem.getLevelChannel(guildId) || '',
        announceChannelId: stored.announceChannelId || AnnounceSystem.getAnnounceConfig()[guildId] || '',
        starboardChannelId: stored.starboardChannelId || StarboardSystem.getStarboardChannel(guildId) || '',
        auditChannelId: stored.auditChannelId || AuditSystem.getAuditChannel(guildId) || '',
        translationOutputChannelId: stored.translationOutputChannelId || translation.output || '',
        translationSourceChannelIds: stored.translationSourceChannelIds.length
            ? stored.translationSourceChannelIds
            : (Array.isArray(translation.sources) ? translation.sources : []),
        aiChannelId,
        aiMemoryChannelId: AIChatSystem.getMemoryChannel(guildId) || '',
        aiPersona: stored.aiPersona ||
            (aiChannelId ? AIChatSystem.getChannelPersona(guildId, aiChannelId) : '') ||
            'default'
    };
}

function settingValue(setting, config, language) {
    if (setting.key === 'translationSourceChannelIds') {
        const channels = config.translationSourceChannelIds || [];
        return channels.length
            ? channels.slice(0, 10).map(id => `<#${id}>`).join(', ') +
                (channels.length > 10 ? `, +${channels.length - 10}` : '')
            : text(language, '未設定', 'Not set');
    }
    if (setting.key === 'aiPersona') {
        const persona = Policy.AI_PERSONAS.find(item => item.value === config.aiPersona);
        return persona ? (language === 'en' ? persona.en : persona.zh) : 'Angela';
    }
    return channelMention(config[setting.key], language);
}

async function makeServerPanel(client, guild, ownerId, legacyConfigAccess, notice = '') {
    const language = getLanguage(ownerId);
    const config = await getEffectiveServerConfig(client, guild, legacyConfigAccess);
    const fields = Policy.SERVER_SETTING_OPTIONS.map(setting => ({
        name: language === 'en' ? setting.en : setting.zh,
        value: settingValue(setting, config, language).slice(0, 1024),
        inline: true
    }));
    const description = [
        text(language, '選擇下方項目設定頻道或 AI 人格。此面板只限伺服器管理員使用。', 'Choose a setting below to update a channel or AI persona. This panel is for server administrators only.'),
        !config.storageChannelId
            ? text(language, '⚠️ 尚未設定資料儲存頻道；其他設定目前只會保存在記憶體。首次設定儲存頻道會限制頻道可見權限，面板會先要求確認。', '⚠️ No settings storage channel is configured; other changes remain in memory only. First-time storage setup changes channel visibility and will ask you to confirm.')
            : '',
        notice
    ].filter(Boolean).join('\n\n');
    const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(text(language, `${guild.name}｜伺服器設定`, `${guild.name} | Server settings`))
        .setDescription(description.slice(0, 4000))
        .addFields(fields)
        .setFooter({ text: text(language, '設定面板為私人訊息；每次操作都會重新檢查管理員權限。', 'This private panel rechecks administrator permissions for every action.') });
    const categoryMenu = new StringSelectMenuBuilder()
        .setCustomId(`${COMPONENT_PREFIX}:server:category:${guild.id}:${ownerId}`)
        .setPlaceholder(text(language, '選擇要設定的項目', 'Choose a setting'))
        .addOptions(Policy.SERVER_SETTING_OPTIONS.map(setting => ({
            label: language === 'en' ? setting.en : setting.zh,
            value: setting.key
        })));
    const stopAI = new ButtonBuilder()
        .setCustomId(`${COMPONENT_PREFIX}:server:ai-off-confirm:${guild.id}:${ownerId}`)
        .setLabel(text(language, '關閉 AI 與記憶備份', 'Disable AI and memory backups'))
        .setStyle(ButtonStyle.Danger);
    return {
        embeds: [embed],
        components: [
            new ActionRowBuilder().addComponents(categoryMenu),
            new ActionRowBuilder().addComponents(stopAI)
        ],
    };
}

function makeChannelPicker(guildId, ownerId, key, language) {
    const setting = OPTION_BY_KEY.get(key);
    if (!setting || setting.kind !== 'channel' && setting.kind !== 'storage') return null;
    const selector = new ChannelSelectMenuBuilder()
        .setCustomId(`${COMPONENT_PREFIX}:server:channel:${guildId}:${ownerId}:${key}`)
        .setPlaceholder(text(
            language,
            `選擇「${setting.zh}」頻道`,
            `Choose a channel for ${setting.en}`
        ))
        .setChannelTypes(ChannelType.GuildText)
        .setMinValues(1)
        .setMaxValues(1);
    const rows = [new ActionRowBuilder().addComponents(selector)];
    rows.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`${COMPONENT_PREFIX}:server:back:${guildId}:${ownerId}`)
            .setLabel(text(language, '返回設定中心', 'Back to settings'))
            .setStyle(ButtonStyle.Secondary)
    ));
    return {
        content: text(
            language,
            `請選擇要設為「${setting.zh}」的文字頻道。`,
            `Select the text channel for ${setting.en}.`
        ),
        embeds: [],
        components: rows
    };
}

function makePersonaPicker(guildId, ownerId, language) {
    const selector = new StringSelectMenuBuilder()
        .setCustomId(`${COMPONENT_PREFIX}:server:persona:${guildId}:${ownerId}`)
        .setPlaceholder(text(language, '選擇 AI 人格', 'Choose an AI persona'))
        .addOptions(Policy.AI_PERSONAS.map(persona => ({
            label: language === 'en' ? persona.en : persona.zh,
            value: persona.value
        })));
    return {
        content: text(language, '選擇要套用到伺服器 AI 頻道的人格。', 'Choose the persona for the server AI channel.'),
        embeds: [],
        components: [
            new ActionRowBuilder().addComponents(selector),
            new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId(`${COMPONENT_PREFIX}:server:back:${guildId}:${ownerId}`)
                    .setLabel(text(language, '返回設定中心', 'Back to settings'))
                    .setStyle(ButtonStyle.Secondary)
            )
        ]
    };
}

function makeStorageConfirmation(guildId, ownerId, language) {
    const embed = new EmbedBuilder()
        .setColor(0xed4245)
        .setTitle(text(language, '確認設定私人儲存頻道', 'Confirm private storage channel'))
        .setDescription(text(
            language,
            '選擇頻道後，Angela 會拒絕 @everyone 查看，並授予機器人讀取與寫入權限。一般成員可能因此無法再查看該頻道。只有在你確認頻道可設為私人時繼續。',
            'After selection, Angela will deny @everyone access and grant the bot read/write access. Regular members may lose access to that channel. Continue only if this channel can be private.'
        ));
    return {
        embeds: [embed],
        components: [
            new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId(`${COMPONENT_PREFIX}:server:storage-open:${guildId}:${ownerId}`)
                    .setLabel(text(language, '繼續選擇頻道', 'Choose storage channel'))
                    .setStyle(ButtonStyle.Danger),
                new ButtonBuilder()
                    .setCustomId(`${COMPONENT_PREFIX}:server:back:${guildId}:${ownerId}`)
                    .setLabel(text(language, '取消', 'Cancel'))
                    .setStyle(ButtonStyle.Secondary)
            )
        ]
    };
}

function makeAiOffConfirmation(guildId, ownerId, language) {
    const embed = new EmbedBuilder()
        .setColor(0xed4245)
        .setTitle(text(language, '確認關閉 AI', 'Confirm AI shutdown'))
        .setDescription(text(
            language,
            '這會停止 AI 回覆與自動記憶備份，但不會刪除已保存的記憶檔或 Discord 備份訊息。',
            'This stops AI replies and automated memory backups. It does not delete saved memory files or Discord backup messages.'
        ));
    return {
        embeds: [embed],
        components: [
            new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId(`${COMPONENT_PREFIX}:server:ai-off:${guildId}:${ownerId}`)
                    .setLabel(text(language, '確認關閉', 'Disable AI'))
                    .setStyle(ButtonStyle.Danger),
                new ButtonBuilder()
                    .setCustomId(`${COMPONENT_PREFIX}:server:back:${guildId}:${ownerId}`)
                    .setLabel(text(language, '取消', 'Cancel'))
                    .setStyle(ButtonStyle.Secondary)
            )
        ]
    };
}

function adminDenied(language) {
    return {
        content: text(language, '❌ 此面板僅限伺服器管理員使用。', '❌ This panel is only available to server administrators.'),
        flags: MessageFlags.Ephemeral
    };
}

async function openPersonal(interaction) {
    return interaction.reply(makePersonalPanel(interaction.user.id));
}

async function openServer(client, interaction, legacyConfigAccess) {
    const language = getLanguage(interaction.user.id);
    if (!interaction.guild || !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
        return interaction.reply(adminDenied(language));
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
        const payload = await makeServerPanel(client, interaction.guild, interaction.user.id, legacyConfigAccess);
        return interaction.editReply(payload);
    } catch (error) {
        console.error('[Settings] Could not open server panel:', error);
        return interaction.editReply({
            content: text(language, '❌ 無法載入伺服器設定。', '❌ Could not load server settings.')
        });
    }
}

async function saveConfigPatch(client, guildId, patch) {
    return ServerConfigStorage.saveGuildConfigToDiscord(client, guildId, patch);
}

function buildFirstTimeMigrationPatch(guildId, legacyConfigAccess) {
    const aiChannelId = AIChatSystem.getAiChannel(guildId) || '';
    return Policy.buildLegacySettingsPatch({
        legacyConfig: readLegacySettings(legacyConfigAccess),
        levelChannelId: LevelSystem.getLevelChannel(guildId),
        announceChannelId: AnnounceSystem.getAnnounceConfig()[guildId],
        starboardChannelId: StarboardSystem.getStarboardChannel(guildId),
        auditChannelId: AuditSystem.getAuditChannel(guildId),
        translationConfig: TranslationSystem.getTranslationConfig(guildId),
        aiChannelId,
        aiMemoryChannelId: AIChatSystem.getMemoryChannel(guildId),
        aiPersona: aiChannelId ? AIChatSystem.getChannelPersona(guildId, aiChannelId) : ''
    });
}

async function configureStorageChannel(client, guild, channelId, legacyConfigAccess) {
    const guildId = guild.id;
    let hasSavedConfig = false;
    const currentStorage = ServerConfigStorage.getGuildConfig(guildId).storageChannelId;
    if (currentStorage) {
        hasSavedConfig = await ServerConfigStorage.restoreGuildConfig(client, guildId, currentStorage);
    }
    if (!hasSavedConfig && channelId !== currentStorage) {
        hasSavedConfig = await ServerConfigStorage.restoreGuildConfig(client, guildId, channelId);
    }

    const migrationPatch = hasSavedConfig
        ? {}
        : buildFirstTimeMigrationPatch(guildId, legacyConfigAccess);
    const saved = await ServerConfigStorage.setStorageChannel(
        client,
        guild,
        channelId,
        migrationPatch
    );
    if (!saved) return { ok: false, migrated: false };
    if (hasSavedConfig) return { ok: true, migrated: false };
    return { ok: true, migrated: true };
}

async function applyChannelSetting(client, interaction, key, channel, legacyConfigAccess) {
    const guildId = interaction.guild.id;
    const channelId = channel.id;
    let patch = { [key]: channelId };
    let notice;

    switch (key) {
        case 'storageChannelId': {
            const result = await configureStorageChannel(client, interaction.guild, channelId, legacyConfigAccess);
            if (!result.ok) {
                notice = text(
                    getLanguage(interaction.user.id),
                    '設定儲存頻道或搬移舊資料失敗。請確認機器人有管理身分組權限，以及讀取歷史、傳送訊息與嵌入連結權限；頻道權限可能已部分調整。',
                    'Setting the storage channel or migrating legacy data failed. Check the bot has Manage Roles, Read Message History, Send Messages, and Embed Links; channel permissions may have been partially changed.'
                );
                return { persisted: false, notice };
            }
            notice = result.migrated
                ? text(getLanguage(interaction.user.id), '儲存頻道已設定，舊有頻道設定也已搬移。', 'Storage is set and existing settings have been migrated.')
                : text(getLanguage(interaction.user.id), '儲存頻道已更新；原有伺服器設定已保留。', 'Storage is updated and existing server settings were preserved.');
            return { persisted: true, notice };
        }
        case 'notifyChannelId':
            setNotifyChannel(channelId);
            if (typeof legacyConfigAccess?.save === 'function') legacyConfigAccess.save({ notifyChannelId: channelId });
            break;
        case 'rateUpChannelId':
        case 'newsChannelId':
            if (typeof legacyConfigAccess?.save === 'function') legacyConfigAccess.save({ [key]: channelId });
            break;
        case 'levelChannelId':
            LevelSystem.setLevelChannel(guildId, channelId);
            break;
        case 'announceChannelId':
            AnnounceSystem.setAnnounceChannel(guildId, channelId);
            break;
        case 'starboardChannelId':
            StarboardSystem.setStarboardChannel(guildId, channelId);
            break;
        case 'auditChannelId':
            AuditSystem.setAuditChannel(guildId, channelId);
            break;
        case 'translationOutputChannelId':
            TranslationSystem.setTranslationOutput(guildId, channelId);
            break;
        case 'translationSourceChannelIds': {
            const current = ServerConfigStorage.getGuildConfig(guildId);
            const translation = TranslationSystem.getTranslationConfig(guildId);
            const currentSources = current.translationSourceChannelIds.length
                ? current.translationSourceChannelIds
                : (translation.sources || []);
            const sources = Policy.toggleChannelId(currentSources, channelId);
            const added = sources.includes(channelId);
            TranslationSystem.setTranslationConfig(guildId, {
                output: current.translationOutputChannelId || translation.output,
                sources
            });
            patch = { translationSourceChannelIds: sources };
            notice = added
                ? text(getLanguage(interaction.user.id), `已加入翻譯來源：${channel}。`, `Added ${channel} as a translation source.`)
                : text(getLanguage(interaction.user.id), `已移除翻譯來源：${channel}。`, `Removed ${channel} as a translation source.`);
            break;
        }
        case 'aiChannelId': {
            const current = ServerConfigStorage.getGuildConfig(guildId);
            const persona = current.aiPersona ||
                (AIChatSystem.getAiChannel(guildId)
                    ? AIChatSystem.getChannelPersona(guildId, AIChatSystem.getAiChannel(guildId))
                    : '') ||
                'default';
            AIChatSystem.setAiChannel(guildId, channelId, persona);
            patch = { aiChannelId: channelId, aiPersona: persona };
            break;
        }
        case 'aiMemoryChannelId':
            break;
        default:
            return {
                persisted: false,
                notice: text(getLanguage(interaction.user.id), '找不到這個設定項目。', 'Unknown settings item.')
            };
    }

    const persisted = await saveConfigPatch(client, guildId, patch);
    if (key === 'aiMemoryChannelId') AIChatSystem.setMemoryChannel(guildId, channelId);
    if (!notice) {
        notice = persisted
            ? text(getLanguage(interaction.user.id), `已更新 ${OPTION_BY_KEY.get(key)?.zh || '設定'}。`, `Updated ${OPTION_BY_KEY.get(key)?.en || 'setting'}.`)
            : text(getLanguage(interaction.user.id), '設定已暫存，但尚未寫入 Discord。請先設定資料儲存頻道。', 'The setting is in memory but not saved to Discord. Configure a settings storage channel first.');
    } else if (!persisted) {
        notice += ' ' + text(getLanguage(interaction.user.id), '目前尚未寫入 Discord，請先設定資料儲存頻道。', 'It is not saved to Discord until a storage channel is configured.');
    }
    return { persisted, notice };
}

async function handleComponent(client, interaction, legacyConfigAccess) {
    const customId = interaction.customId || '';
    if (!customId.startsWith(`${COMPONENT_PREFIX}:`)) return false;

    const language = getLanguage(interaction.user.id);
    const parts = customId.split(':');

    if (parts[1] === 'personal') {
        const ownerId = parts[3];
        if (ownerId !== interaction.user.id || parts[2] !== 'language' || !interaction.isStringSelectMenu?.()) {
            await interaction.reply({ content: text(language, '❌ 這個個人設定面板不屬於你。', '❌ This personal settings panel is not yours.'), flags: MessageFlags.Ephemeral });
            return true;
        }
        const selectedLanguage = interaction.values?.[0];
        if (!['en', 'zh'].includes(selectedLanguage)) {
            await interaction.reply({ content: text(language, '❌ 無效的語言選項。', '❌ Invalid language option.'), flags: MessageFlags.Ephemeral });
            return true;
        }
        setLanguage(ownerId, selectedLanguage);
        const payload = makePersonalPanel(ownerId, selectedLanguage);
        delete payload.flags;
        await interaction.update(payload);
        return true;
    }

    if (parts[1] !== 'server') return false;
    const action = parts[2];
    const guildId = parts[3];
    const ownerId = parts[4];
    if (!Policy.isAuthorizedServerPanelInteraction(
        interaction,
        ownerId,
        guildId,
        PermissionFlagsBits.Administrator
    )) {
        await interaction.reply(adminDenied(language));
        return true;
    }

    try {
        if (action === 'category' && interaction.isStringSelectMenu?.()) {
            const key = interaction.values?.[0];
            const setting = OPTION_BY_KEY.get(key);
            if (!setting) {
                await interaction.reply({ content: text(language, '❌ 找不到這個設定項目。', '❌ Unknown setting.'), flags: MessageFlags.Ephemeral });
                return true;
            }
            if (setting.kind === 'storage') {
                await interaction.update(makeStorageConfirmation(guildId, ownerId, language));
                return true;
            }
            if (setting.kind === 'persona') {
                await interaction.update(makePersonaPicker(guildId, ownerId, language));
                return true;
            }
            const payload = makeChannelPicker(guildId, ownerId, key, language);
            await interaction.update(payload);
            return true;
        }

        if (action === 'storage-open' && interaction.isButton?.()) {
            await interaction.update(makeChannelPicker(guildId, ownerId, 'storageChannelId', language));
            return true;
        }

        if (action === 'back' && interaction.isButton?.()) {
            await interaction.deferUpdate();
            const payload = await makeServerPanel(client, interaction.guild, ownerId, legacyConfigAccess);
            await interaction.editReply(payload);
            return true;
        }

        if (action === 'channel' && interaction.isChannelSelectMenu?.()) {
            const key = parts[5];
            const channelId = interaction.values?.[0];
            const channel = interaction.channels?.get(channelId) ||
                interaction.guild.channels.cache.get(channelId);
            if (!channel || channel.guildId !== guildId || channel.type !== ChannelType.GuildText) {
                await interaction.reply({ content: text(language, '❌ 請選擇同一伺服器中的文字頻道。', '❌ Select a text channel in this server.'), flags: MessageFlags.Ephemeral });
                return true;
            }
            await interaction.deferUpdate();
            const result = await applyChannelSetting(client, interaction, key, channel, legacyConfigAccess);
            const payload = await makeServerPanel(client, interaction.guild, ownerId, legacyConfigAccess, result.notice);
            await interaction.editReply(payload);
            return true;
        }

        if (action === 'persona' && interaction.isStringSelectMenu?.()) {
            const persona = interaction.values?.[0];
            if (!Policy.AI_PERSONAS.some(option => option.value === persona)) {
                await interaction.reply({ content: text(language, '❌ 無效的 AI 人格。', '❌ Invalid AI persona.'), flags: MessageFlags.Ephemeral });
                return true;
            }
            await interaction.deferUpdate();
            const currentChannel = AIChatSystem.getAiChannel(guildId);
            if (currentChannel) AIChatSystem.setAiChannel(guildId, currentChannel, persona);
            const persisted = await saveConfigPatch(client, guildId, { aiPersona: persona });
            const notice = persisted
                ? text(language, 'AI 人格已更新。', 'AI persona updated.')
                : text(language, 'AI 人格已暫存，但尚未寫入 Discord；請設定資料儲存頻道。', 'AI persona is in memory but not saved to Discord; configure a storage channel.');
            const payload = await makeServerPanel(client, interaction.guild, ownerId, legacyConfigAccess, notice);
            await interaction.editReply(payload);
            return true;
        }

        if (action === 'ai-off-confirm' && interaction.isButton?.()) {
            await interaction.update(makeAiOffConfirmation(guildId, ownerId, language));
            return true;
        }

        if (action === 'ai-off' && interaction.isButton?.()) {
            await interaction.deferUpdate();
            const persisted = await saveConfigPatch(client, guildId, {
                aiChannelId: '',
                aiMemoryChannelId: '',
                aiPersona: ''
            });
            AIChatSystem.setAiChannel(guildId, null);
            AIChatSystem.setMemoryChannel(guildId, null);
            const notice = persisted
                ? text(language, 'AI 回覆與自動備份已關閉；現有記憶沒有刪除。', 'AI replies and automatic backups are disabled; saved memories were not deleted.')
                : text(language, 'AI 回覆與自動備份已暫停，但變更尚未寫入 Discord。', 'AI replies and automatic backups are disabled, but the change is not saved to Discord.');
            const payload = await makeServerPanel(client, interaction.guild, ownerId, legacyConfigAccess, notice);
            await interaction.editReply(payload);
            return true;
        }
    } catch (error) {
        console.error('[Settings] Panel action failed:', error);
        if (interaction.deferred || interaction.replied) {
            await interaction.editReply({
                content: text(language, '❌ 設定失敗，請確認頻道權限後重試。', '❌ The setting failed. Check channel permissions and try again.'),
                embeds: [],
                components: []
            }).catch(() => {});
        } else {
            await interaction.reply({
                content: text(language, '❌ 設定失敗，請確認頻道權限後重試。', '❌ The setting failed. Check channel permissions and try again.'),
                flags: MessageFlags.Ephemeral
            }).catch(() => {});
        }
        return true;
    }

    await interaction.reply({
        content: text(language, '這個設定按鈕已失效，請重新開啟設定中心。', 'This settings control is no longer valid. Reopen the settings panel.'),
        flags: MessageFlags.Ephemeral
    });
    return true;
}

module.exports = {
    openPersonal,
    openServer,
    handleComponent
};
