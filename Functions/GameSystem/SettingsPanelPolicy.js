'use strict';

const SERVER_SETTING_OPTIONS = [
    { key: 'notifyChannelId', kind: 'channel', zh: '系統上線通知', en: 'Bot notifications' },
    { key: 'rateUpChannelId', kind: 'channel', zh: 'Rate Up 公告', en: 'Rate Up announcements' },
    { key: 'newsChannelId', kind: 'channel', zh: '新聞與社群動態', en: 'News and social updates' },
    { key: 'levelChannelId', kind: 'channel', zh: '升級公告', en: 'Level-up notices' },
    { key: 'announceChannelId', kind: 'channel', zh: 'Sles 公告接收', en: 'Sles announcements' },
    { key: 'starboardChannelId', kind: 'channel', zh: '星星榜', en: 'Starboard' },
    { key: 'auditChannelId', kind: 'channel', zh: '管理紀錄', en: 'Audit logs' },
    { key: 'translationOutputChannelId', kind: 'channel', zh: '翻譯輸出', en: 'Translation output' },
    { key: 'translationSourceChannelIds', kind: 'channel', zh: '翻譯來源', en: 'Translation sources' },
    { key: 'aiChannelId', kind: 'channel', zh: 'AI 對話頻道', en: 'AI reply channel' },
    { key: 'aiMemoryChannelId', kind: 'channel', zh: 'AI 記憶備份頻道', en: 'AI memory backup channel' },
    { key: 'aiPersona', kind: 'persona', zh: 'AI 人格', en: 'AI persona' },
    { key: 'storageChannelId', kind: 'storage', zh: '設定資料儲存頻道', en: 'Settings storage channel' }
];

const AI_PERSONAS = [
    { value: 'default', zh: 'Angela — 冷靜可靠', en: 'Angela — Calm and reliable' },
    { value: 'tsundere', zh: '安潔菈 — 傲嬌但關心人', en: 'Angela — Tsundere and caring' },
    { value: 'scholar', zh: '博士 — 博學易懂', en: 'Scholar — Knowledgeable and clear' },
    { value: 'buddy', zh: '小安 — 輕鬆像朋友', en: 'An — Casual and friendly' },
    { value: 'satono', zh: '光鑽 — 溫柔努力', en: 'Satono — Gentle and earnest' }
];

const RETIRED_SETTING_COMMANDS = [
    'language',
    'setchannel',
    'setaichannel',
    'setstoragechannel',
    'serverconfig',
    'setlevelchannel',
    'setannouncechannel',
    'setaimemory',
    'aioff'
];

function isAuthorizedServerPanelInteraction(interaction, ownerId, guildId, administratorFlag) {
    if (!interaction?.user?.id || !interaction?.guildId) return false;
    if (interaction.user.id !== String(ownerId)) return false;
    if (interaction.guildId !== String(guildId)) return false;
    return interaction.memberPermissions?.has?.(administratorFlag) === true;
}

function buildLegacySettingsPatch({
    legacyConfig = {},
    levelChannelId = '',
    announceChannelId = '',
    starboardChannelId = '',
    auditChannelId = '',
    translationConfig = {},
    aiChannelId = '',
    aiMemoryChannelId = '',
    aiPersona = ''
} = {}) {
    return {
        notifyChannelId: String(legacyConfig.notifyChannelId || ''),
        rateUpChannelId: String(legacyConfig.rateUpChannelId || ''),
        newsChannelId: String(legacyConfig.newsChannelId || ''),
        levelChannelId: String(levelChannelId || ''),
        announceChannelId: String(announceChannelId || ''),
        starboardChannelId: String(starboardChannelId || ''),
        auditChannelId: String(auditChannelId || ''),
        translationOutputChannelId: String(translationConfig.output || ''),
        translationSourceChannelIds: Array.isArray(translationConfig.sources)
            ? [...new Set(translationConfig.sources.filter(Boolean).map(String))]
            : [],
        aiChannelId: String(aiChannelId || ''),
        aiMemoryChannelId: String(aiMemoryChannelId || ''),
        aiPersona: String(aiPersona || '')
    };
}

function toggleChannelId(channelIds, channelId) {
    const current = Array.isArray(channelIds) ? channelIds.map(String) : [];
    const selected = String(channelId);
    return current.includes(selected)
        ? current.filter(id => id !== selected)
        : [...current, selected];
}

module.exports = {
    SERVER_SETTING_OPTIONS,
    AI_PERSONAS,
    RETIRED_SETTING_COMMANDS,
    isAuthorizedServerPanelInteraction,
    buildLegacySettingsPatch,
    toggleChannelId
};
