'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    SERVER_SETTING_OPTIONS,
    AI_PERSONAS,
    RETIRED_SETTING_COMMANDS,
    isAuthorizedServerPanelInteraction,
    buildLegacySettingsPatch,
    toggleChannelId
} = require('../Functions/GameSystem/SettingsPanelPolicy.js');

function interaction({ userId = '10', guildId = '20', admin = true } = {}) {
    return {
        user: { id: userId },
        guildId,
        memberPermissions: { has: flag => admin && flag === 'ADMIN' }
    };
}

test('server setting categories cover the old channel, AI, persona, and storage controls', () => {
    const keys = new Set(SERVER_SETTING_OPTIONS.map(option => option.key));
    for (const key of [
        'notifyChannelId',
        'rateUpChannelId',
        'newsChannelId',
        'levelChannelId',
        'announceChannelId',
        'starboardChannelId',
        'auditChannelId',
        'translationOutputChannelId',
        'translationSourceChannelIds',
        'aiChannelId',
        'aiMemoryChannelId',
        'aiPersona',
        'storageChannelId'
    ]) {
        assert.ok(keys.has(key), `Missing settings panel field ${key}`);
    }
    assert.ok(AI_PERSONAS.some(persona => persona.value === 'satono'));
});

test('administrator panel checks guild, current owner, and permissions each time', () => {
    assert.equal(isAuthorizedServerPanelInteraction(interaction(), '10', '20', 'ADMIN'), true);
    assert.equal(isAuthorizedServerPanelInteraction(interaction({ admin: false }), '10', '20', 'ADMIN'), false);
    assert.equal(isAuthorizedServerPanelInteraction(interaction({ userId: '11' }), '10', '20', 'ADMIN'), false);
    assert.equal(isAuthorizedServerPanelInteraction(interaction({ guildId: '21' }), '10', '20', 'ADMIN'), false);
    assert.equal(isAuthorizedServerPanelInteraction(interaction(), '10', '20', 'OTHER'), false);
});

test('first-time storage migration carries all existing local settings, including AI memory', () => {
    const patch = buildLegacySettingsPatch({
        legacyConfig: { notifyChannelId: '1', rateUpChannelId: '2', newsChannelId: '3' },
        levelChannelId: '4',
        announceChannelId: '5',
        starboardChannelId: '6',
        auditChannelId: '7',
        translationConfig: { output: '8', sources: ['9', '9', null] },
        aiChannelId: '10',
        aiMemoryChannelId: '11',
        aiPersona: 'satono'
    });

    assert.deepEqual(patch, {
        notifyChannelId: '1',
        rateUpChannelId: '2',
        newsChannelId: '3',
        levelChannelId: '4',
        announceChannelId: '5',
        starboardChannelId: '6',
        auditChannelId: '7',
        translationOutputChannelId: '8',
        translationSourceChannelIds: ['9'],
        aiChannelId: '10',
        aiMemoryChannelId: '11',
        aiPersona: 'satono'
    });
});

test('translation source selection toggles one channel without losing the others', () => {
    assert.deepEqual(toggleChannelId(['1', '2'], '2'), ['1']);
    assert.deepEqual(toggleChannelId(['1'], '3'), ['1', '3']);
});

test('retired setting commands are explicitly listed for cleanup', () => {
    for (const name of ['language', 'setchannel', 'setaichannel', 'setstoragechannel', 'serverconfig', 'setlevelchannel', 'setannouncechannel', 'setaimemory', 'aioff']) {
        assert.ok(RETIRED_SETTING_COMMANDS.includes(name), `Missing retired command ${name}`);
    }
});
