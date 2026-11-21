'use strict';

const {
    EmbedBuilder,
    MessageFlags,
    PermissionFlagsBits,
} = require('discord.js');
const play = require('play-dl');
const voice = require('@discordjs/voice');

const MAX_QUEUE_SIZE = 25;
const MAX_TRACKED_QUEUE_MESSAGES = 10;
const DISCONNECT_GRACE_MS = 10_000;
const LOOP_MODES = new Set(['off', 'track', 'queue']);
const LOOP_LABELS = {
    off: '關閉',
    track: '單曲循環',
    queue: '整個佇列循環',
};

function createMusicSystem({
    playApi = play,
    voiceApi = voice,
    logger = console,
    maxQueueSize = MAX_QUEUE_SIZE,
    disconnectGraceMs = DISCONNECT_GRACE_MS,
} = {}) {
    const guildQueues = new Map();

    const idleStatus = voiceApi.AudioPlayerStatus?.Idle || 'idle';
    const readyStatus = voiceApi.VoiceConnectionStatus?.Ready || 'ready';
    const disconnectedStatus = voiceApi.VoiceConnectionStatus?.Disconnected || 'disconnected';
    const destroyedStatus = voiceApi.VoiceConnectionStatus?.Destroyed || 'destroyed';

    function cleanText(value, maxLength = 80) {
        return String(value || '未知')
            .replace(/[\r\n\t]+/g, ' ')
            .replace(/@/g, '@\u200b')
            .replace(/[`*_~|]/g, ' ')
            .trim()
            .slice(0, maxLength) || '未知';
    }

    function formatDuration(seconds) {
        const total = Number(seconds);
        if (!Number.isFinite(total) || total <= 0) return '未知時長';

        const hours = Math.floor(total / 3600);
        const minutes = Math.floor((total % 3600) / 60);
        const remainingSeconds = Math.floor(total % 60);
        if (hours) {
            return `${hours}:${String(minutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')}`;
        }
        return `${minutes}:${String(remainingSeconds).padStart(2, '0')}`;
    }

    function buildQueueEmbed(state, notice = '') {
        const current = state?.current;
        const upcoming = state?.queue || [];
        const status = state?.player?.state?.status;
        const statusLabel = status === voiceApi.AudioPlayerStatus?.Paused
            ? '已暫停'
            : status === voiceApi.AudioPlayerStatus?.Buffering
                ? '載入中'
                : current
                    ? '播放中'
                    : '閒置';

        const lines = [
            current
                ? `**目前播放（${statusLabel}）：** ${cleanText(current.title, 55)}\n<${current.url}> · ${formatDuration(current.durationInSec)} · 點播者：${cleanText(current.requesterName, 20)}`
                : '**目前播放：** 無',
            '',
            `**待播順序（${upcoming.length} 首）：**`,
        ];

        if (upcoming.length) {
            for (const [index, track] of upcoming.entries()) {
                lines.push(
                    `**${String(index + 1).padStart(2, '0')}.** ${cleanText(track.title, 48)} · ${formatDuration(track.durationInSec)} · ${cleanText(track.requesterName, 16)} · <${track.url}>`
                );
            }
        } else {
            lines.push('佇列目前是空的。');
        }

        if (notice) lines.push('', cleanText(notice, 180));

        return new EmbedBuilder()
            .setTitle('🎵 音樂播放佇列')
            .setColor(0x5865f2)
            .setDescription(lines.join('\n').slice(0, 4000))
            .setFooter({
                text: `循環：${LOOP_LABELS[state?.loopMode || 'off']} · 最多可排隊 ${maxQueueSize} 首`,
            });
    }

    async function reply(interaction, payload, { ephemeral = false } = {}) {
        const message = typeof payload === 'string' ? { content: payload } : { ...payload };
        if (ephemeral) message.flags = MessageFlags.Ephemeral;

        if (interaction.deferred && interaction.editReply) {
            return interaction.editReply(message);
        }
        if (interaction.replied && interaction.followUp) {
            return interaction.followUp(message);
        }
        return interaction.reply(message);
    }

    async function sendNotice(state, content) {
        const client = state?.client;
        const channelId = state?.lastTextChannelId;
        if (!client || !channelId) return;

        try {
            const channel =
                client.channels?.cache?.get(channelId) ||
                await client.channels?.fetch?.(channelId);
            if (channel?.isTextBased?.()) {
                await channel.send({
                    content,
                    allowedMentions: { parse: [] },
                });
            }
        } catch (error) {
            logger.warn?.('[MusicSystem] 無法發送播放狀態通知:', error.message);
        }
    }

    function updateQueueMessage(state, notice = '') {
        if (!state?.queueMessages?.size) return Promise.resolve();
        const embed = buildQueueEmbed(state, notice);
        const messages = [...state.queueMessages];
        state.updatePromise = state.updatePromise
            .catch(() => {})
            .then(async () => {
                const results = await Promise.allSettled(
                    messages.map(message => message.edit({ embeds: [embed] }))
                );
                results.forEach((result, index) => {
                    if (result.status === 'rejected') {
                        state.queueMessages.delete(messages[index]);
                    }
                });
            });
        return state.updatePromise;
    }

    function destroyStream(state) {
        const stream = state?.stream;
        state.stream = null;
        if (stream && !stream.destroyed && typeof stream.destroy === 'function') {
            stream.destroy();
        }
    }

    function disposeState(guildId, state) {
        if (!state || state.closing) return;
        state.closing = true;
        state.playToken += 1;
        if (state.disconnectTimer) clearTimeout(state.disconnectTimer);
        state.disconnectTimer = null;
        state.queue.length = 0;
        state.current = null;
        state.resource = null;
        destroyStream(state);

        try {
            if (state.player.state.status !== idleStatus) {
                state.player.stop(true);
            }
        } catch (error) {
            logger.warn?.('[MusicSystem] 清理播放器時發生錯誤:', error.message);
        }

        if (guildQueues.get(guildId) === state) {
            guildQueues.delete(guildId);
        }
    }

    function handleConnectionLost(guildId, state, reason) {
        if (guildQueues.get(guildId) !== state || state.closing) return;
        const connection = state.connection;
        disposeState(guildId, state);
        void updateQueueMessage(state, reason);
        void sendNotice(state, `⚠️ ${reason}`);
        if (connection?.state?.status !== destroyedStatus) {
            try {
                connection?.destroy?.();
            } catch {}
        }
    }

    function onConnectionStateChange(guildId, state, _oldState, newState) {
        if (guildQueues.get(guildId) !== state || state.closing) return;

        if (newState.status === readyStatus) {
            if (state.disconnectTimer) clearTimeout(state.disconnectTimer);
            state.disconnectTimer = null;
            return;
        }

        if (newState.status === destroyedStatus) {
            handleConnectionLost(guildId, state, '語音連線已結束，播放佇列已清除。');
            return;
        }

        if (newState.status === disconnectedStatus && !state.disconnectTimer) {
            state.disconnectTimer = setTimeout(() => {
                state.disconnectTimer = null;
                if (state.connection.state?.status === disconnectedStatus) {
                    handleConnectionLost(guildId, state, '語音連線中斷，播放佇列已清除。');
                }
            }, disconnectGraceMs);
            state.disconnectTimer.unref?.();
        }
    }

    function handlePlayerIdle(guildId, state) {
        if (guildQueues.get(guildId) !== state || state.closing || state.advancing) return;

        const finished = state.current;
        destroyStream(state);
        state.current = null;
        state.resource = null;

        if (finished && !state.skipRequested && !state.currentFailed) {
            if (state.loopMode === 'track') {
                state.queue.unshift(finished);
            } else if (state.loopMode === 'queue') {
                state.queue.push(finished);
            }
        }

        state.skipRequested = false;
        state.currentFailed = false;
        void updateQueueMessage(state);
        void playNext(guildId, state).catch(error => {
            logger.error?.('[MusicSystem] 播放下一首時發生錯誤:', error);
        });
    }

    function handlePlayerError(guildId, state, error) {
        if (guildQueues.get(guildId) !== state || state.closing) return;
        const failedTrack = error?.resource?.metadata;
        if (
            (failedTrack && failedTrack !== state.current) ||
            (error?.resource && state.resource && error.resource !== state.resource) ||
            !state.current
        ) {
            return;
        }
        logger.error?.(`[MusicSystem] Guild ${guildId} 播放錯誤:`, error);
        state.currentFailed = true;
        state.skipRequested = false;
        void sendNotice(state, '⚠️ 目前歌曲播放失敗，正在嘗試播放下一首。');

        if (state.player.state.status === idleStatus) {
            handlePlayerIdle(guildId, state);
        } else {
            state.player.stop(true);
        }
    }

    function createGuildState(guildId, connection, client, channelId) {
        const player = voiceApi.createAudioPlayer({
            behaviors: {
                noSubscriber: voiceApi.NoSubscriberBehavior?.Pause,
            },
        });
        const state = {
            guildId,
            connection,
            player,
            queue: [],
            current: null,
            resource: null,
            loopMode: 'off',
            stream: null,
            advancing: false,
            closing: false,
            currentFailed: false,
            skipRequested: false,
            playToken: 0,
            disconnectTimer: null,
            client,
            lastTextChannelId: channelId,
            queueMessages: new Set(),
            updatePromise: Promise.resolve(),
        };

        player.on(voiceApi.AudioPlayerStatus.Idle, () => handlePlayerIdle(guildId, state));
        player.on('stateChange', () => {
            void updateQueueMessage(state);
        });
        player.on('error', error => handlePlayerError(guildId, state, error));
        connection.on('stateChange', (oldState, newState) => {
            onConnectionStateChange(guildId, state, oldState, newState);
        });
        connection.on('error', error => {
            logger.error?.(`[MusicSystem] Guild ${guildId} 語音連線錯誤:`, error);
            handleConnectionLost(guildId, state, '語音連線發生錯誤，播放佇列已清除。');
        });
        connection.subscribe(player);
        guildQueues.set(guildId, state);
        return state;
    }

    function getGuildState(guildId) {
        return guildQueues.get(String(guildId)) || null;
    }

    function getQueueSnapshot(guildId) {
        const state = getGuildState(guildId);
        return {
            exists: Boolean(state),
            current: state?.current ? { ...state.current } : null,
            queue: state?.queue.map(track => ({ ...track })) || [],
            loopMode: state?.loopMode || 'off',
            playerStatus: state?.player?.state?.status || idleStatus,
        };
    }

    async function playNext(guildId, state) {
        if (
            state.advancing ||
            state.closing ||
            guildQueues.get(guildId) !== state ||
            state.player.state.status !== idleStatus
        ) {
            return;
        }

        state.advancing = true;
        while (state.queue.length && !state.closing) {
            const track = state.queue.shift();
            state.current = track;
            state.resource = null;
            state.currentFailed = false;
            state.skipRequested = false;
            const token = ++state.playToken;
            void updateQueueMessage(state);

            let source;
            try {
                source = await playApi.stream(track.url, {
                    quality: 2,
                    discordPlayerCompatibility: true,
                });
                if (!source?.stream) {
                    throw new Error('YouTube 沒有提供可播放的音訊串流。');
                }
            } catch (error) {
                if (state.closing || guildQueues.get(guildId) !== state) {
                    state.advancing = false;
                    return;
                }
                if (token !== state.playToken) {
                    state.current = null;
                    state.advancing = false;
                    state.skipRequested = false;
                    state.currentFailed = false;
                    void updateQueueMessage(state);
                    return playNext(guildId, state);
                }

                state.current = null;
                state.currentFailed = false;
                logger.warn?.(`[MusicSystem] 無法播放 ${track.url}:`, error.message);
                void sendNotice(state, `⚠️「${cleanText(track.title, 60)}」無法播放，已略過並繼續佇列。`);
                continue;
            }

            if (
                state.closing ||
                guildQueues.get(guildId) !== state ||
                token !== state.playToken
            ) {
                source.stream.destroy?.();
                if (state.closing || guildQueues.get(guildId) !== state) {
                    state.advancing = false;
                    return;
                }
                state.current = null;
                state.advancing = false;
                state.skipRequested = false;
                state.currentFailed = false;
                void updateQueueMessage(state);
                return playNext(guildId, state);
            }

            try {
                state.stream = source.stream;
                const resource = voiceApi.createAudioResource(source.stream, {
                    inputType: source.type,
                    metadata: track,
                });
                state.resource = resource;
                state.player.play(resource);
                state.advancing = false;
                void updateQueueMessage(state);
                return;
            } catch (error) {
                destroyStream(state);
                state.current = null;
                state.resource = null;
                logger.warn?.(`[MusicSystem] 無法建立音訊資源 ${track.url}:`, error.message);
                void sendNotice(state, `⚠️「${cleanText(track.title, 60)}」無法播放，已略過並繼續佇列。`);
            }
        }

        state.current = null;
        state.advancing = false;
        void updateQueueMessage(state);
    }

    async function resolveTrack(input, requester) {
        const query = String(input || '').trim();
        if (!query) {
            const error = new Error('請輸入 YouTube 影片連結或搜尋關鍵字。');
            error.userFacing = true;
            throw error;
        }

        let kind = false;
        try {
            kind = await playApi.validate(query);
        } catch (error) {
            logger.warn?.('[MusicSystem] 驗證 YouTube 來源失敗，改用搜尋判斷:', error.message);
        }

        if (kind === 'yt_playlist') {
            const error = new Error('首版只支援單支 YouTube 影片，播放清單尚未開放。');
            error.userFacing = true;
            throw error;
        }

        if (kind && kind !== 'yt_video' && kind !== 'search') {
            const error = new Error('目前只支援 YouTube 影片連結或搜尋關鍵字。');
            error.userFacing = true;
            throw error;
        }

        let video;
        if (kind === 'yt_video') {
            try {
                const info = await playApi.video_basic_info(query);
                video = info?.video_details;
            } catch (error) {
                logger.warn?.('[MusicSystem] 讀取 YouTube 影片資訊失敗:', error.message);
                const userError = new Error('無法讀取這支 YouTube 影片；請確認影片公開且可播放。');
                userError.userFacing = true;
                throw userError;
            }
        } else {
            if (/^https?:\/\//i.test(query)) {
                const error = new Error('這個連結不是支援的 YouTube 單曲影片連結。');
                error.userFacing = true;
                throw error;
            }

            let results;
            try {
                results = await playApi.search(query, {
                    limit: 1,
                    source: { youtube: 'video' },
                });
            } catch (error) {
                logger.warn?.('[MusicSystem] YouTube 搜尋失敗:', error.message);
                const userError = new Error('YouTube 搜尋暫時失敗，請稍後重試或直接貼上影片連結。');
                userError.userFacing = true;
                throw userError;
            }
            video = results?.[0];
        }

        if (!video) {
            const error = new Error('找不到可播放的 YouTube 影片，請換個關鍵字試試。');
            error.userFacing = true;
            throw error;
        }
        if (video.live || !Number.isFinite(Number(video.durationInSec)) || Number(video.durationInSec) <= 0) {
            const error = new Error('目前不支援直播或沒有有效時長的影片。');
            error.userFacing = true;
            throw error;
        }

        let videoUrl = video.url;
        try {
            const parsed = new URL(videoUrl);
            const host = parsed.hostname.toLowerCase();
            const isYoutubeHost = [
                'youtube.com',
                'www.youtube.com',
                'm.youtube.com',
                'music.youtube.com',
                'youtu.be',
                'www.youtu.be',
            ].includes(host);
            if (!isYoutubeHost) throw new Error('非 YouTube 網域');

            const videoId =
                video.id ||
                parsed.searchParams.get('v') ||
                (host.includes('youtu.be') ? parsed.pathname.slice(1).split('/')[0] : '') ||
                parsed.pathname.match(/\/(?:shorts|live|embed)\/([^/?]+)/)?.[1];
            if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
                throw new Error('無法確認 YouTube 影片 ID');
            }
            videoUrl = `https://youtu.be/${videoId}`;
        } catch {
            const error = new Error('無法確認影片網址，請換個 YouTube 連結或搜尋詞。');
            error.userFacing = true;
            throw error;
        }

        if (!videoUrl) {
            const error = new Error('這支影片沒有可用的 YouTube 網址。');
            error.userFacing = true;
            throw error;
        }

        return {
            title: cleanText(video.title || 'YouTube 影片', 100),
            url: videoUrl,
            durationInSec: Number(video.durationInSec),
            durationRaw: video.durationRaw || formatDuration(video.durationInSec),
            thumbnail: video.thumbnails?.[0]?.url || null,
            requesterId: requester.id,
            requesterName: cleanText(requester.username || requester.globalName || '使用者', 32),
            requestedAt: Date.now(),
        };
    }

    async function getRequesterVoiceChannel(interaction) {
        const guild = interaction.guild;
        if (!guild) return null;
        let member = interaction.member;
        if (guild.members?.fetch) {
            member = await guild.members.fetch(interaction.user.id).catch(() => member);
        }
        return member?.voice?.channel || null;
    }

    async function ensureVoiceConnection(interaction, voiceChannel) {
        const guild = interaction.guild;
        const guildId = String(interaction.guildId || guild?.id || '');
        if (!guildId || !guild) {
            const error = new Error('音樂播放只能在伺服器中使用。');
            error.userFacing = true;
            throw error;
        }

        let botMember = guild.members?.me;
        if (!botMember && guild.members?.fetchMe) {
            botMember = await guild.members.fetchMe().catch(() => null);
        }
        if (botMember && voiceChannel.permissionsFor) {
            const permissions = voiceChannel.permissionsFor(botMember);
            if (
                !permissions?.has(PermissionFlagsBits.Connect) ||
                !permissions?.has(PermissionFlagsBits.Speak)
            ) {
                const error = new Error('Angela 需要此語音頻道的「連線」與「發言」權限。');
                error.userFacing = true;
                throw error;
            }
        }

        let connection = voiceApi.getVoiceConnection(guildId);
        if (connection?.state?.status === destroyedStatus) connection = null;

        if (connection?.joinConfig?.channelId && connection.joinConfig.channelId !== voiceChannel.id) {
            const error = new Error('Angela 已在另一個語音頻道；請先使用 `/leave` 再重新播放。');
            error.userFacing = true;
            throw error;
        }

        let createdConnection = false;
        if (!connection) {
            try {
                connection = voiceApi.joinVoiceChannel({
                    channelId: voiceChannel.id,
                    guildId,
                    adapterCreator: guild.voiceAdapterCreator,
                    selfDeaf: true,
                });
                createdConnection = true;
            } catch (error) {
                logger.error?.('[MusicSystem] 加入語音頻道失敗:', error);
                const userError = new Error('無法加入語音頻道，請確認 Angela 有連線權限。');
                userError.userFacing = true;
                throw userError;
            }
        }

        try {
            if (connection.state?.status !== readyStatus) {
                await voiceApi.entersState(connection, readyStatus, 15_000);
            }
        } catch (error) {
            if (createdConnection) connection.destroy?.();
            logger.error?.('[MusicSystem] 等待語音連線就緒失敗:', error);
            const userError = new Error('語音連線逾時，請稍後再試。');
            userError.userFacing = true;
            throw userError;
        }

        return { connection, guildId };
    }

    function getOrCreateGuildState(guildId, connection, client, channelId) {
        const existing = guildQueues.get(guildId);
        if (existing && existing.connection === connection && !existing.closing) {
            existing.client = client;
            existing.lastTextChannelId = channelId || existing.lastTextChannelId;
            return existing;
        }
        if (existing) disposeState(guildId, existing);
        return createGuildState(guildId, connection, client, channelId);
    }

    async function handlePlay(client, interaction) {
        if (!interaction.guildId || !interaction.guild) {
            return reply(interaction, '❌ 音樂播放只能在伺服器中使用。', { ephemeral: true });
        }

        await interaction.deferReply();
        try {
            const voiceChannel = await getRequesterVoiceChannel(interaction);
            if (!voiceChannel) {
                return reply(interaction, '❌ 請先加入語音頻道，再使用 `/play`。');
            }

            const track = await resolveTrack(
                interaction.options.getString('musiclink'),
                interaction.user
            );
            const guildId = String(interaction.guildId);
            const existing = guildQueues.get(guildId);
            if (existing?.queue.length >= maxQueueSize) {
                return reply(
                    interaction,
                    `❌ 待播清單已滿（最多 ${maxQueueSize} 首），請等歌曲播放或先清理佇列。`
                );
            }

            const { connection } = await ensureVoiceConnection(interaction, voiceChannel);
            const state = getOrCreateGuildState(
                guildId,
                connection,
                client,
                interaction.channelId || interaction.channel?.id
            );
            if (state.queue.length >= maxQueueSize) {
                return reply(
                    interaction,
                    `❌ 待播清單已滿（最多 ${maxQueueSize} 首），請等歌曲播放或先清理佇列。`
                );
            }

            state.queue.push(track);
            const position = state.queue.length;
            if (state.player.state.status === idleStatus && !state.advancing) {
                await playNext(guildId, state);
            }
            await updateQueueMessage(state);

            if (state.current !== track && !state.queue.includes(track)) {
                return reply(interaction, `⚠️「${cleanText(track.title, 80)}」無法開始播放，已略過。請嘗試其他影片。`);
            }

            const isNowPlaying = state.current === track;
            return reply(
                interaction,
                `✅ 已${isNowPlaying ? '開始播放' : `加入待播第 ${position} 位`}: **${cleanText(track.title, 100)}** · ${formatDuration(track.durationInSec)}`
            );
        } catch (error) {
            if (!error.userFacing) {
                logger.error?.('[MusicSystem] 加入歌曲失敗:', error);
            }
            return reply(
                interaction,
                `❌ ${error.userFacing ? error.message : '歌曲加入或播放失敗，請稍後重試。'}`
            );
        }
    }

    async function handleQueue(_client, interaction) {
        if (!interaction.guildId) {
            return reply(interaction, '❌ 音樂佇列只能在伺服器中查看。', { ephemeral: true });
        }

        const guildId = String(interaction.guildId);
        const state = guildQueues.get(guildId);
        const result = await interaction.reply({
            embeds: [buildQueueEmbed(state)],
        });
        if (state) {
            state.lastTextChannelId = interaction.channelId || interaction.channel?.id || state.lastTextChannelId;
            if (interaction.fetchReply) {
                const message = await interaction.fetchReply().catch(() => null);
                if (message?.edit) {
                    state.queueMessages.add(message);
                    while (state.queueMessages.size > MAX_TRACKED_QUEUE_MESSAGES) {
                        state.queueMessages.delete(state.queueMessages.values().next().value);
                    }
                    await updateQueueMessage(state);
                }
            } else if (result?.edit) {
                state.queueMessages.add(result);
            }
        }
        return result;
    }

    async function handleSkip(_client, interaction) {
        const guildId = String(interaction.guildId || '');
        const state = guildQueues.get(guildId);
        if (!guildId || !interaction.guild) {
            return reply(interaction, '❌ 音樂控制只能在伺服器中使用。', { ephemeral: true });
        }
        if (!state?.current) {
            return reply(interaction, 'ℹ️ 目前沒有正在播放的歌曲。', { ephemeral: true });
        }

        const title = cleanText(state.current.title, 80);
        const hasNext = state.queue.length > 0;
        state.skipRequested = true;
        state.playToken += 1;

        if (state.player.state.status !== idleStatus) {
            state.player.stop(true);
        } else if (!state.advancing) {
            handlePlayerIdle(guildId, state);
        }

        return reply(
            interaction,
            `⏭️ 已略過 **${title}**${hasNext ? '，準備播放下一首。' : '，佇列已空。'}`
        );
    }

    async function handlePause(_client, interaction) {
        const state = guildQueues.get(String(interaction.guildId || ''));
        if (!interaction.guildId || !interaction.guild) {
            return reply(interaction, '❌ 音樂控制只能在伺服器中使用。', { ephemeral: true });
        }
        if (!state?.current) {
            return reply(interaction, 'ℹ️ 目前沒有正在播放的歌曲。', { ephemeral: true });
        }
        if (state.player.state.status === voiceApi.AudioPlayerStatus?.Paused) {
            return reply(interaction, 'ℹ️ 歌曲已經暫停。', { ephemeral: true });
        }
        if (!state.player.pause()) {
            return reply(interaction, '❌ 目前無法暫停這首歌曲，請稍後再試。', { ephemeral: true });
        }
        return reply(interaction, `⏸️ 已暫停 **${cleanText(state.current.title, 80)}**。`);
    }

    async function handleResume(_client, interaction) {
        const state = guildQueues.get(String(interaction.guildId || ''));
        if (!interaction.guildId || !interaction.guild) {
            return reply(interaction, '❌ 音樂控制只能在伺服器中使用。', { ephemeral: true });
        }
        if (!state?.current) {
            return reply(interaction, 'ℹ️ 目前沒有暫停中的歌曲。', { ephemeral: true });
        }
        if (state.player.state.status !== voiceApi.AudioPlayerStatus?.Paused) {
            return reply(interaction, 'ℹ️ 歌曲目前沒有暫停。', { ephemeral: true });
        }
        if (!state.player.unpause()) {
            return reply(interaction, '❌ 目前無法恢復播放，請稍後再試。', { ephemeral: true });
        }
        return reply(interaction, `▶️ 已恢復播放 **${cleanText(state.current.title, 80)}**。`);
    }

    async function handleLoop(_client, interaction) {
        const guildId = String(interaction.guildId || '');
        const state = guildQueues.get(guildId);
        if (!guildId || !interaction.guild) {
            return reply(interaction, '❌ 音樂控制只能在伺服器中使用。', { ephemeral: true });
        }

        const mode = interaction.options.getString('mode');
        if (!LOOP_MODES.has(mode)) {
            return reply(interaction, '❌ 循環模式無效，請選擇關閉、單曲或整個佇列。', { ephemeral: true });
        }
        if (!state || (!state.current && !state.queue.length)) {
            return reply(interaction, 'ℹ️ 目前沒有播放佇列，無法設定循環模式。', { ephemeral: true });
        }

        state.loopMode = mode;
        await updateQueueMessage(state);
        return reply(interaction, `🔁 循環模式已設為 **${LOOP_LABELS[mode]}**。`);
    }

    function stop(guildId) {
        const normalizedGuildId = String(guildId || '');
        const state = guildQueues.get(normalizedGuildId);
        if (!state) return false;
        disposeState(normalizedGuildId, state);
        void updateQueueMessage(state, '播放已停止，佇列已清空。');
        return true;
    }

    function handlesCommand(commandName) {
        return ['play', 'queue', 'skip', 'pause', 'resume', 'loop'].includes(commandName);
    }

    async function handleInteraction(client, interaction) {
        switch (interaction.commandName) {
            case 'play': return handlePlay(client, interaction);
            case 'queue': return handleQueue(client, interaction);
            case 'skip': return handleSkip(client, interaction);
            case 'pause': return handlePause(client, interaction);
            case 'resume': return handleResume(client, interaction);
            case 'loop': return handleLoop(client, interaction);
            default: return false;
        }
    }

    return {
        buildQueueEmbed,
        formatDuration,
        getQueueSnapshot,
        handleInteraction,
        handleLoop,
        handlePause,
        handlePlay,
        handleQueue,
        handleResume,
        handleSkip,
        handlesCommand,
        stop,
    };
}

const musicSystem = createMusicSystem();

module.exports = {
    ...musicSystem,
    createMusicSystem,
    formatDuration: musicSystem.formatDuration,
    MAX_QUEUE_SIZE,
};
