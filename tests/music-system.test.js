'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { test } = require('node:test');
const {
    AudioPlayerStatus,
    NoSubscriberBehavior,
    VoiceConnectionStatus,
} = require('@discordjs/voice');
const { createMusicSystem } = require('../Functions/GameSystem/MusicSystem.js');

class FakeAudioPlayer extends EventEmitter {
    constructor() {
        super();
        this.state = { status: AudioPlayerStatus.Idle };
    }

    play(resource) {
        const oldState = this.state;
        this.state = { status: AudioPlayerStatus.Buffering, resource };
        this.emit('stateChange', oldState, this.state);
        const bufferingState = this.state;
        this.state = {
            status: AudioPlayerStatus.Playing,
            resource,
            playbackDuration: 0,
        };
        this.emit('stateChange', bufferingState, this.state);
        return resource;
    }

    stop() {
        if (this.state.status === AudioPlayerStatus.Idle) return false;
        this.transitionToIdle();
        return true;
    }

    pause() {
        if (![AudioPlayerStatus.Playing, AudioPlayerStatus.Buffering].includes(this.state.status)) {
            return false;
        }
        const oldState = this.state;
        this.state = {
            status: AudioPlayerStatus.Paused,
            resource: oldState.resource,
            playbackDuration: oldState.playbackDuration || 0,
        };
        this.emit('stateChange', oldState, this.state);
        return true;
    }

    unpause() {
        if (this.state.status !== AudioPlayerStatus.Paused) return false;
        const oldState = this.state;
        this.state = {
            status: AudioPlayerStatus.Playing,
            resource: oldState.resource,
            playbackDuration: oldState.playbackDuration || 0,
        };
        this.emit('stateChange', oldState, this.state);
        return true;
    }

    finish() {
        if (this.state.status === AudioPlayerStatus.Idle) return false;
        this.transitionToIdle();
        return true;
    }

    transitionToIdle() {
        const oldState = this.state;
        this.state = { status: AudioPlayerStatus.Idle };
        this.emit('stateChange', oldState, this.state);
        this.emit(AudioPlayerStatus.Idle, oldState, this.state);
    }
}

class FakeVoiceConnection extends EventEmitter {
    constructor(guildId, channelId) {
        super();
        this.joinConfig = { guildId, channelId };
        this.state = { status: VoiceConnectionStatus.Ready };
        this.destroyed = false;
    }

    subscribe(player) {
        this.player = player;
        return { unsubscribe() {} };
    }

    transition(status) {
        const oldState = this.state;
        this.state = { status };
        this.emit('stateChange', oldState, this.state);
    }

    destroy() {
        this.destroyed = true;
        this.transition(VoiceConnectionStatus.Destroyed);
    }
}

function makeVideo(title, id) {
    return {
        id,
        url: `https://www.youtube.com/watch?v=${id}`,
        title,
        durationInSec: 185,
        durationRaw: '3:05',
        live: false,
        thumbnails: [],
    };
}

function makeHarness({ disconnectGraceMs = 10_000, stream } = {}) {
    const connections = new Map();
    const players = new Map();
    const sentNotices = [];
    const searchCalls = [];
    const playApi = {
        validate: async input => {
            if (/^https:\/\/(?:www\.)?youtube\.com\//i.test(input)) return 'yt_video';
            return /^https?:\/\//i.test(input) ? false : 'search';
        },
        search: async query => {
            searchCalls.push(query);
            const id = Buffer.from(query).toString('hex').slice(0, 11).padEnd(11, 'a');
            return [makeVideo(query, id)];
        },
        video_basic_info: async url => ({ video_details: makeVideo('Direct video', url.split('v=')[1]) }),
        stream: stream || (async () => ({ stream: new PassThrough(), type: 'arbitrary' })),
    };
    const voiceApi = {
        AudioPlayerStatus,
        NoSubscriberBehavior,
        VoiceConnectionStatus,
        createAudioPlayer: () => {
            const player = new FakeAudioPlayer();
            return player;
        },
        createAudioResource: (input, options) => ({ input, options }),
        getVoiceConnection: guildId => connections.get(guildId) || null,
        joinVoiceChannel: ({ guildId, channelId }) => {
            const connection = new FakeVoiceConnection(guildId, channelId);
            connections.set(guildId, connection);
            return connection;
        },
        entersState: async connection => connection,
    };
    const system = createMusicSystem({
        playApi,
        voiceApi,
        logger: { warn() {}, error() {} },
        disconnectGraceMs,
    });
    const client = {
        channels: {
            cache: new Map(),
            fetch: async channelId => client.channels.cache.get(channelId) || null,
        },
    };

    function makeInteraction(commandName, guildId, { input, mode, voiceChannelId } = {}) {
        const channelId = `text-${guildId}`;
        const voiceChannel = {
            id: voiceChannelId || `voice-${guildId}`,
            permissionsFor: () => ({ has: () => true }),
        };
        const member = { voice: { channel: voiceChannel } };
        const guild = {
            id: guildId,
            voiceAdapterCreator: {},
            members: {
                me: { id: 'bot-user' },
                fetch: async () => member,
                fetchMe: async () => ({ id: 'bot-user' }),
            },
        };
        const replies = [];
        const edits = [];
        const queueMessage = {
            edit: async payload => {
                edits.push(payload);
                return queueMessage;
            },
        };
        const channel = {
            id: channelId,
            isTextBased: () => true,
            send: async payload => {
                sentNotices.push(payload);
                return payload;
            },
        };
        client.channels.cache.set(channelId, channel);

        const interaction = {
            commandName,
            guildId,
            guild,
            user: { id: `user-${guildId}`, username: `listener-${guildId}` },
            member,
            channel,
            channelId,
            deferred: false,
            replied: false,
            options: {
                getString: name => name === 'musiclink' ? input : name === 'mode' ? mode : null,
            },
            deferReply: async () => {
                interaction.deferred = true;
            },
            reply: async payload => {
                replies.push(payload);
                interaction.replied = true;
                return payload;
            },
            editReply: async payload => {
                replies.push(payload);
                interaction.replied = true;
                return payload;
            },
            followUp: async payload => {
                replies.push(payload);
                return payload;
            },
            fetchReply: async () => queueMessage,
        };

        return { interaction, replies, edits, queueMessage };
    }

    return {
        client,
        connections,
        makeInteraction,
        players,
        searchCalls,
        sentNotices,
        system,
    };
}

async function settleAsyncEvents() {
    for (let index = 0; index < 4; index += 1) {
        await new Promise(resolve => setImmediate(resolve));
    }
}

test('YouTube search adds songs in order and queue view shows current and upcoming tracks', async t => {
    const harness = makeHarness();
    const { system, client, makeInteraction, connections } = harness;
    const guildId = 'guild-order';
    t.after(() => system.stop(guildId));

    for (const title of ['first song', 'second song', 'third song']) {
        const { interaction } = makeInteraction('play', guildId, { input: title });
        await system.handlePlay(client, interaction);
    }

    const snapshot = system.getQueueSnapshot(guildId);
    assert.equal(snapshot.current.title, 'first song');
    assert.deepEqual(snapshot.queue.map(track => track.title), ['second song', 'third song']);
    assert.equal(connections.get(guildId).player.state.status, AudioPlayerStatus.Playing);

    const { interaction: queueInteraction, replies, edits } = makeInteraction('queue', guildId);
    await system.handleQueue(client, queueInteraction);
    const description = replies[0].embeds[0].toJSON().description;
    assert.match(description, /目前播放.*first song/);
    assert.ok(description.indexOf('**01.** second song') < description.indexOf('**02.** third song'));

    connections.get(guildId).player.finish();
    await settleAsyncEvents();
    assert.equal(system.getQueueSnapshot(guildId).current.title, 'second song');
    assert.ok(edits.length > 0, 'the previously opened queue panel is refreshed after track changes');

    const oldResource = connections.get(guildId).player.state.resource;
    connections.get(guildId).player.finish();
    await settleAsyncEvents();
    const player = connections.get(guildId).player;
    const nextResource = player.state.resource;
    player.emit('error', { resource: oldResource, message: 'late error from previous song' });
    assert.equal(player.state.resource, nextResource, 'a late error must not stop the next song');
});

test('skip, pause, and resume only control the selected guild player', async t => {
    const harness = makeHarness();
    const { system, client, makeInteraction, connections } = harness;
    const firstGuild = 'guild-one';
    const secondGuild = 'guild-two';
    t.after(() => {
        system.stop(firstGuild);
        system.stop(secondGuild);
    });

    await system.handlePlay(client, makeInteraction('play', firstGuild, { input: 'one' }).interaction);
    await system.handlePlay(client, makeInteraction('play', firstGuild, { input: 'two' }).interaction);
    await system.handlePlay(client, makeInteraction('play', secondGuild, { input: 'other guild' }).interaction);

    await system.handlePause(client, makeInteraction('pause', firstGuild).interaction);
    assert.equal(system.getQueueSnapshot(firstGuild).playerStatus, AudioPlayerStatus.Paused);
    assert.equal(system.getQueueSnapshot(secondGuild).playerStatus, AudioPlayerStatus.Playing);
    const repeatedPause = makeInteraction('pause', firstGuild);
    await system.handlePause(client, repeatedPause.interaction);
    assert.match(repeatedPause.replies[0].content, /已經暫停/);

    await system.handleResume(client, makeInteraction('resume', firstGuild).interaction);
    assert.equal(system.getQueueSnapshot(firstGuild).playerStatus, AudioPlayerStatus.Playing);
    const repeatedResume = makeInteraction('resume', firstGuild);
    await system.handleResume(client, repeatedResume.interaction);
    assert.match(repeatedResume.replies[0].content, /沒有暫停/);

    await system.handleSkip(client, makeInteraction('skip', firstGuild).interaction);
    await settleAsyncEvents();
    assert.equal(system.getQueueSnapshot(firstGuild).current.title, 'two');
    assert.equal(system.getQueueSnapshot(secondGuild).current.title, 'other guild');
});

test('single-track and whole-queue loop modes preserve their ordering', async t => {
    const harness = makeHarness();
    const { system, client, makeInteraction, connections } = harness;
    const guildId = 'guild-loop';
    t.after(() => system.stop(guildId));

    await system.handlePlay(client, makeInteraction('play', guildId, { input: 'loop one' }).interaction);
    await system.handlePlay(client, makeInteraction('play', guildId, { input: 'loop two' }).interaction);
    await system.handleLoop(client, makeInteraction('loop', guildId, { mode: 'track' }).interaction);

    connections.get(guildId).player.finish();
    await settleAsyncEvents();
    assert.equal(system.getQueueSnapshot(guildId).current.title, 'loop one');
    assert.deepEqual(system.getQueueSnapshot(guildId).queue.map(track => track.title), ['loop two']);

    await system.handleLoop(client, makeInteraction('loop', guildId, { mode: 'queue' }).interaction);
    connections.get(guildId).player.finish();
    await settleAsyncEvents();
    assert.equal(system.getQueueSnapshot(guildId).current.title, 'loop two');
    assert.deepEqual(system.getQueueSnapshot(guildId).queue.map(track => track.title), ['loop one']);

    await system.handleLoop(client, makeInteraction('loop', guildId, { mode: 'off' }).interaction);
    connections.get(guildId).player.finish();
    await settleAsyncEvents();
    assert.equal(system.getQueueSnapshot(guildId).current.title, 'loop one');
    assert.deepEqual(system.getQueueSnapshot(guildId).queue, []);
});

test('empty queues and unsupported links return clear results without joining voice', async () => {
    const harness = makeHarness();
    const { system, client, makeInteraction, connections } = harness;
    const emptyQueue = makeInteraction('queue', 'empty-guild');
    await system.handleQueue(client, emptyQueue.interaction);
    assert.match(emptyQueue.replies[0].embeds[0].toJSON().description, /佇列目前是空的/);

    const emptySkip = makeInteraction('skip', 'empty-guild');
    await system.handleSkip(client, emptySkip.interaction);
    assert.match(emptySkip.replies[0].content, /沒有正在播放/);

    const invalidPlay = makeInteraction('play', 'invalid-guild', { input: 'https://example.com/not-music' });
    await system.handlePlay(client, invalidPlay.interaction);
    assert.match(invalidPlay.replies.at(-1).content, /不是支援的 YouTube/);
    assert.equal(connections.has('invalid-guild'), false);
});

test('a direct YouTube video link is accepted as a single track', async t => {
    const harness = makeHarness();
    const { system, client, makeInteraction } = harness;
    const guildId = 'guild-direct-link';
    t.after(() => system.stop(guildId));

    const directLink = 'https://www.youtube.com/watch?v=abcdefghijk';
    const { interaction, replies } = makeInteraction('play', guildId, { input: directLink });
    await system.handlePlay(client, interaction);

    assert.equal(system.getQueueSnapshot(guildId).current.title, 'Direct video');
    assert.match(replies.at(-1).content, /Direct video/);
});

test('a failed YouTube stream is skipped and the following track starts', async t => {
    const badId = Buffer.from('broken track').toString('hex').slice(0, 11).padEnd(11, 'a');
    const goodId = Buffer.from('working track').toString('hex').slice(0, 11).padEnd(11, 'a');
    let releaseFirstStream;
    let notifyFirstStreamStarted;
    const firstStreamStarted = new Promise(resolve => { notifyFirstStreamStarted = resolve; });
    const blockedFirstStream = new Promise(resolve => { releaseFirstStream = resolve; });
    const harness = makeHarness({
        stream: async url => {
            if (url.endsWith(badId)) {
                notifyFirstStreamStarted();
                await blockedFirstStream;
                throw new Error('stream unavailable');
            }
            return { stream: new PassThrough(), type: 'arbitrary' };
        },
    });
    const { system, client, makeInteraction } = harness;
    const guildId = 'guild-stream-error';
    t.after(() => system.stop(guildId));

    const failedPlay = makeInteraction('play', guildId, { input: 'broken track' });
    const failedPlayPromise = system.handlePlay(client, failedPlay.interaction);
    await firstStreamStarted;
    await system.handlePlay(client, makeInteraction('play', guildId, { input: 'working track' }).interaction);
    releaseFirstStream();
    await failedPlayPromise;
    await settleAsyncEvents();

    assert.equal(system.getQueueSnapshot(guildId).current.title, 'working track');
    assert.match(failedPlay.replies.at(-1).content, /無法開始播放/);
});

test('skip while a YouTube stream is loading cancels it and starts the next song', async t => {
    const firstId = Buffer.from('loading track').toString('hex').slice(0, 11).padEnd(11, 'a');
    let releaseFirstStream;
    let notifyFirstStreamStarted;
    const firstStreamStarted = new Promise(resolve => { notifyFirstStreamStarted = resolve; });
    const blockedFirstStream = new Promise(resolve => { releaseFirstStream = resolve; });
    const harness = makeHarness({
        stream: async url => {
            if (url.endsWith(firstId)) {
                notifyFirstStreamStarted();
                await blockedFirstStream;
            }
            return { stream: new PassThrough(), type: 'arbitrary' };
        },
    });
    const { system, client, makeInteraction } = harness;
    const guildId = 'guild-skip-loading';
    t.after(() => system.stop(guildId));

    const loadingPlay = makeInteraction('play', guildId, { input: 'loading track' });
    const loadingPromise = system.handlePlay(client, loadingPlay.interaction);
    await firstStreamStarted;
    await system.handlePlay(client, makeInteraction('play', guildId, { input: 'next track' }).interaction);
    await system.handleSkip(client, makeInteraction('skip', guildId).interaction);
    releaseFirstStream();
    await loadingPromise;
    await settleAsyncEvents();

    assert.equal(system.getQueueSnapshot(guildId).current.title, 'next track');
});

test('voice disconnection clears the server queue and reports the interruption', async t => {
    const harness = makeHarness({ disconnectGraceMs: 0 });
    const { system, client, makeInteraction, connections, sentNotices } = harness;
    const guildId = 'guild-disconnect';
    t.after(() => system.stop(guildId));

    await system.handlePlay(client, makeInteraction('play', guildId, { input: 'disconnect me' }).interaction);
    const connection = connections.get(guildId);
    connection.transition(VoiceConnectionStatus.Disconnected);
    await new Promise(resolve => setTimeout(resolve, 10));
    await settleAsyncEvents();

    assert.equal(system.getQueueSnapshot(guildId).exists, false);
    assert.equal(connection.destroyed, true);
    assert.ok(sentNotices.some(notice => /語音連線中斷/.test(notice.content)));
});
