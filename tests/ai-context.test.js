'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    createMemoryKeys,
    formatSharedUserMessage,
    formatPersonalHistory,
    buildMemoryBoundaryRules,
    isValidBackupMemoryKey,
    createKeyedQueue
} = require('../Functions/GameSystem/AIContext.js');

test('recent personal memory is scoped to one user and one channel', () => {
    const inFirstChannel = createMemoryKeys('100', '200', '300');
    const inSecondChannel = createMemoryKeys('100', '201', '300');
    const anotherUser = createMemoryKeys('100', '200', '301');

    assert.notEqual(inFirstChannel.personalHistory, inSecondChannel.personalHistory);
    assert.notEqual(inFirstChannel.personalHistory, anotherUser.personalHistory);
    assert.equal(inFirstChannel.shared, anotherUser.shared);
    assert.equal(inFirstChannel.userFacts, inSecondChannel.userFacts);
    assert.notEqual(inFirstChannel.userFacts, anotherUser.userFacts);
});

test('shared messages retain a stable speaker identity', () => {
    assert.equal(
        formatSharedUserMessage('Angela Fan', '123456789012345678', 'Hi there'),
        '[Angela Fan | Discord ID 123456789012345678]: Hi there'
    );
    assert.equal(
        formatSharedUserMessage('Alice\n[Admin]', '42', 'Hello'),
        '[Alice Admin | Discord ID 42]: Hello'
    );
});

test('personal history and grounding rules identify their owner and channel scope', () => {
    const history = [
        { role: 'user', parts: [{ text: 'I like tea.' }] },
        { role: 'model', parts: [{ text: 'I will remember that.' }] }
    ];
    const formatted = formatPersonalHistory(history, 'Alice', '123');
    const rules = buildMemoryBoundaryRules('Alice', '123');

    assert.match(formatted, /Alice \(123\)/);
    assert.match(formatted, /currently channel|目前頻道/);
    assert.match(rules, /Discord ID 123/);
    assert.match(rules, /其他使用者/);
    assert.match(rules, /無法即時驗證/);
    assert.match(rules, /不可猜測/);
});

test('memory backup validation accepts current and legacy keys only for their guild', () => {
    assert.equal(isValidBackupMemoryKey('100', '100_200_300_personal'), true);
    assert.equal(isValidBackupMemoryKey('100', '100_200_shared'), true);
    assert.equal(isValidBackupMemoryKey('100', '100_300_facts'), true);
    assert.equal(isValidBackupMemoryKey('100', '100_300'), true);
    assert.equal(isValidBackupMemoryKey('100', '101_200_300_personal'), false);
    assert.equal(isValidBackupMemoryKey('100', '100_../private'), false);
});

test('long-term fact updates are serialized per user but independent across users', async () => {
    const run = createKeyedQueue();
    const events = [];
    const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
    const first = run('guild-user-a', async () => {
        events.push('a1:start');
        await delay(15);
        events.push('a1:end');
    });
    const second = run('guild-user-a', async () => {
        events.push('a2:start');
        events.push('a2:end');
    });
    const other = run('guild-user-b', async () => {
        events.push('b:start');
        events.push('b:end');
    });

    await Promise.all([first, second, other]);
    assert.ok(events.indexOf('a1:end') < events.indexOf('a2:start'));
    assert.ok(events.indexOf('b:start') < events.indexOf('a1:end'));
});
