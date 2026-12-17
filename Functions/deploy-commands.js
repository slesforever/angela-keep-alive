// Functions/deploy-commands.js
// 手動註冊指令；Startup.js 上線時也會以同一套核心指令註冊到各伺服器。
const {
    Client,
    Events,
    GatewayIntentBits,
    SlashCommandBuilder,
    PermissionFlagsBits,
    ChannelType
} = require('discord.js');

const admin = PermissionFlagsBits.Administrator;
const commands = [
    new SlashCommandBuilder().setName('pull_limbuscompany').setDescription('Open the LightSeeds extraction menu'),
    new SlashCommandBuilder().setName('pack_limbuscompany').setDescription('View your inventory and resources'),
    new SlashCommandBuilder().setName('list_limbuscompany').setDescription('View gacha pool rates and full item list'),
    new SlashCommandBuilder().setName('battle').setDescription('Pick a difficulty and battle for LightSeeds'),
    new SlashCommandBuilder().setName('party').setDescription('View and manage your battle team'),
    new SlashCommandBuilder().setName('sinner').setDescription('View Sinner details and list'),
    new SlashCommandBuilder().setName('equip').setDescription('Change Identity / equipment'),
    new SlashCommandBuilder().setName('threads').setDescription('Check your Threads and resources'),
    new SlashCommandBuilder().setName('md').setDescription('Open or check Mirror Dungeon progress'),
    new SlashCommandBuilder().setName('rank').setDescription('View your level and XP progress').addUserOption(o => o.setName('target').setDescription("View another player's level (default: you)")),
    new SlashCommandBuilder().setName('leaderboard').setDescription('View the level leaderboard TOP 10').addStringOption(o => o.setName('period').setDescription('Leaderboard period').addChoices({ name: 'All time', value: 'all' }, { name: 'This month', value: 'month' })),
    new SlashCommandBuilder().setName('language').setDescription('Choose the display language').addStringOption(o => o.setName('language').setDescription('Language').setRequired(true).addChoices({ name: '繁體中文', value: 'zh' }, { name: 'English', value: 'en' })),
    new SlashCommandBuilder().setName('sc').setDescription('🌟 Starcoins economy')
        .addSubcommand(s => s.setName('pay').setDescription('Pay Starcoins to another player').addUserOption(o => o.setName('target').setDescription('Recipient').setRequired(true)).addIntegerOption(o => o.setName('amount').setDescription('Amount to pay').setRequired(true).setMinValue(1)))
        .addSubcommand(s => s.setName('work').setDescription('Work for Starcoins'))
        .addSubcommand(s => s.setName('bank').setDescription('Deposit, withdraw, or check bank Starcoins').addStringOption(o => o.setName('action').setDescription('Bank action').setRequired(true).addChoices({ name: 'Deposit', value: 'deposit' }, { name: 'Withdraw', value: 'withdraw' }, { name: 'Balance', value: 'balance' })).addIntegerOption(o => o.setName('amount').setDescription('Amount (for deposit/withdraw)').setMinValue(1))),
    new SlashCommandBuilder().setName('gamble').setDescription('Bet Starcoins on a 50/50 gamble').addIntegerOption(o => o.setName('amount').setDescription('Bet amount (10–50000)').setRequired(true).setMinValue(10).setMaxValue(50000)),
    new SlashCommandBuilder().setName('gayrate').setDescription("Measure the target's gay rate").addUserOption(o => o.setName('target').setDescription('Target to test (default: you)')),
    new SlashCommandBuilder().setName('lesbianrate').setDescription("Measure the target's lesbian rate").addUserOption(o => o.setName('target').setDescription('Target to test (default: you)')),
    new SlashCommandBuilder().setName('join').setDescription('Join your current voice channel'),
    new SlashCommandBuilder().setName('play').setDescription('Play music from YouTube or SoundCloud (playlists supported)').addStringOption(o => o.setName('musiclink').setDescription('Music or playlist URL').setRequired(true)),
    new SlashCommandBuilder().setName('leave').setDescription('Leave the current voice channel'),
    new SlashCommandBuilder().setName('marry').setDescription('View marriage status or send a marriage request')
        .addSubcommand(s => s.setName('status').setDescription('View your marriage status and spouse'))
        .addSubcommand(s => s.setName('request').setDescription('Send a marriage request to a user').addUserOption(o => o.setName('target').setDescription('User to marry').setRequired(true))),
    new SlashCommandBuilder().setName('divorce').setDescription('Divorce; leave target empty to list spouses').addUserOption(o => o.setName('target').setDescription('Spouse to divorce')),
    new SlashCommandBuilder().setName('status').setDescription("View the bot's current runtime status"),
    new SlashCommandBuilder().setName('setchannel').setDescription('Admin: set Angela system notification channels').setDefaultMemberPermissions(admin)
        .addStringOption(o => o.setName('type').setDescription('Channel type to set').setRequired(true).addChoices(
            { name: '🟢 系統上線通知 System online', value: 'notify' }, { name: '📢 Rate Up 公告 Gacha news', value: 'rateup' }, { name: '📰 新聞與社群 News & socials', value: 'news' },
            { name: '⬆️ 升級公告 Level-up', value: 'level' }, { name: '📣 Sles 公告 Announcements', value: 'announce' }, { name: '⭐ 星星榜 Starboard', value: 'starboard' },
            { name: '📚 紀錄 Audit log', value: 'audit' }, { name: '🌐 翻譯輸出 Translation output', value: 'translate-output' }, { name: '🌐 翻譯來源 Translation source', value: 'translate-source' }, { name: '🤖 AI 自動回覆 AI replies', value: 'ai' }, { name: '🧠 AI 記憶庫 AI memory', value: 'ai-memory' }))
        .addChannelOption(o => o.setName('target_channel').setDescription('Target text channel').addChannelTypes(ChannelType.GuildText).setRequired(true)),
    new SlashCommandBuilder().setName('setlevelchannel').setDescription('Admin: set the level-up announcement channel').setDefaultMemberPermissions(admin).addChannelOption(o => o.setName('target_channel').setDescription('Target channel').addChannelTypes(ChannelType.GuildText).setRequired(true)),
    new SlashCommandBuilder().setName('setannouncechannel').setDescription('Admin: set the global announcement channel').setDefaultMemberPermissions(admin).addChannelOption(o => o.setName('target_channel').setDescription('Target channel').addChannelTypes(ChannelType.GuildText).setRequired(true)),
    new SlashCommandBuilder().setName('givestarcoins').setDescription('👑 Sles only: grant Starcoins').setDefaultMemberPermissions(admin).addIntegerOption(o => o.setName('amount').setDescription('Amount').setRequired(true).setMinValue(1)).addUserOption(o => o.setName('target').setDescription('Target').setRequired(true)),
    new SlashCommandBuilder().setName('takelightseeds').setDescription('👑 Sles only: deduct LightSeeds from a player').setDefaultMemberPermissions(admin).addIntegerOption(o => o.setName('amount').setDescription('Amount').setRequired(true).setMinValue(1)).addUserOption(o => o.setName('target').setDescription('Target').setRequired(true)),
    new SlashCommandBuilder().setName('givelightseeds').setDescription('👑 Sles only: grant LightSeeds (single player or everyone)').setDefaultMemberPermissions(admin),
    new SlashCommandBuilder().setName('givefragments').setDescription('👑 Sles only: grant Identity Fragments (single player or everyone)').setDefaultMemberPermissions(admin),
    new SlashCommandBuilder().setName('givescrolls').setDescription('👑 Sles only: grant Extraction Tickets (single player or everyone)').setDefaultMemberPermissions(admin),
    new SlashCommandBuilder().setName('givethreads').setDescription('👑 Sles only: grant Threads (single player or everyone)').setDefaultMemberPermissions(admin),
    new SlashCommandBuilder().setName('announce').setDescription('👑 Sles only: broadcast a global announcement').setDefaultMemberPermissions(admin).addStringOption(o => o.setName('message').setDescription('Message content').setRequired(true)),
    new SlashCommandBuilder().setName('shop').setDescription('Open the shop UI'),
    new SlashCommandBuilder().setName('shop-add').setDescription('👑 Sles only: add a shop item').setDefaultMemberPermissions(admin).addStringOption(o => o.setName('name').setDescription('Item name').setRequired(true)).addStringOption(o => o.setName('info').setDescription('Item info')).addIntegerOption(o => o.setName('lightseeds').setDescription('LightSeeds price').setMinValue(0)).addIntegerOption(o => o.setName('starcoins').setDescription('StarCoins price').setMinValue(0)).addIntegerOption(o => o.setName('minlevel').setDescription('Minimum level').setMinValue(0)).addIntegerOption(o => o.setName('stock').setDescription('Stock (empty = unlimited)').setMinValue(1)),
    new SlashCommandBuilder().setName('shop-remove').setDescription('👑 Sles only: remove a shop item').setDefaultMemberPermissions(admin).addStringOption(o => o.setName('item_id').setDescription('Item ID').setRequired(true)),
    new SlashCommandBuilder().setName('shop-confirm').setDescription('👑 Sles only: confirm a purchase code was delivered').setDefaultMemberPermissions(admin).addStringOption(o => o.setName('code').setDescription('Purchase code').setRequired(true)),
    new SlashCommandBuilder().setName('giveaway-create').setDescription('Create a giveaway (Admin)').setDefaultMemberPermissions(admin).addStringOption(o => o.setName('prize_name').setDescription('Prize name').setRequired(true)).addIntegerOption(o => o.setName('winners').setDescription('Number of winners').setRequired(true).setMinValue(1).setMaxValue(20)).addStringOption(o => o.setName('prize_info').setDescription('Prize info')).addIntegerOption(o => o.setName('max_participants').setDescription('Max participants').setMinValue(1).setMaxValue(10000)).addIntegerOption(o => o.setName('min_level').setDescription('Minimum level').setMinValue(0).setMaxValue(100)).addIntegerOption(o => o.setName('entry_lightseeds').setDescription('Entry cost: LightSeeds').setMinValue(0)).addIntegerOption(o => o.setName('entry_starcoins').setDescription('Entry cost: StarCoins').setMinValue(0)).addIntegerOption(o => o.setName('prize_lightseeds').setDescription('Prize: LightSeeds').setMinValue(0)).addIntegerOption(o => o.setName('prize_starcoins').setDescription('Prize: StarCoins').setMinValue(0)).addIntegerOption(o => o.setName('duration').setDescription('Duration in minutes').setMinValue(1).setMaxValue(10080)),
    new SlashCommandBuilder().setName('giveaway-end').setDescription('End a giveaway early').setDefaultMemberPermissions(admin).addStringOption(o => o.setName('id').setDescription('Giveaway ID').setRequired(true)),
    new SlashCommandBuilder().setName('profile').setDescription('View your full profile (level, stats, marriage, title, bio)').addUserOption(o => o.setName('target').setDescription('View another player (default: you)')),
    new SlashCommandBuilder().setName('updateprofile').setDescription('Edit your profile (2 times per day)')
        .addStringOption(o => o.setName('bio').setDescription('Self-introduction (max 500 chars)').setMaxLength(500))
        .addStringOption(o => o.setName('origin').setDescription('Your background (max 300 chars)').setMaxLength(300))
        .addStringOption(o => o.setName('image_url').setDescription('Background image URL (banner)'))
        .addAttachmentOption(o => o.setName('banner').setDescription('Upload a banner image directly'))
        .addStringOption(o => o.setName('title').setDescription('Title to equip (leave empty to remove)')),
    new SlashCommandBuilder().setName('title').setDescription('View or equip your titles')
        .addStringOption(o => o.setName('action').setDescription('Action').setRequired(true).addChoices({ name: 'List', value: 'list' }, { name: 'Equip', value: 'equip' }, { name: 'Unequip', value: 'unequip' }))
        .addStringOption(o => o.setName('name').setDescription('Title name to equip')),
    new SlashCommandBuilder().setName('checkin').setDescription('Daily check-in — longer streaks, better rewards'),
    new SlashCommandBuilder().setName('randomlywifu').setDescription('Randomly pick a server member as your waifu (just for fun)'),
    new SlashCommandBuilder().setName('event').setDescription('Limited-time events (Admin only)').addStringOption(o => o.setName('type').setDescription('Event type').setRequired(true).addChoices({ name: '🎄 聖誕信件 Christmas Letters', value: 'christmas' }, { name: '📜 信件歷史 Letter History', value: 'history' })).addIntegerOption(o => o.setName('page').setDescription('History page number (10 per page)').setMinValue(1)),
    new SlashCommandBuilder().setName('whatsup').setDescription('See what is happening in the server right now'),
    new SlashCommandBuilder().setName('help').setDescription('Show all Angela slash commands'),
].map(command => command.toJSON());

const token = (process.env.DISCORD_TOKEN || '').trim();

if (!token) {
    console.error('❌ 請設定環境變數 DISCORD_TOKEN');
    process.exitCode = 1;
} else {
    const client = new Client({
        intents: [GatewayIntentBits.Guilds]
    });

    client.once(Events.ClientReady, async () => {
        try {
            // 由登入後的 client.application.id 識別 App，
            // 不再要求另外設定 CLIENT_ID。
            await client.application.commands.set([]);

            let registeredGuilds = 0;
            for (const guild of client.guilds.cache.values()) {
                await guild.commands.set(commands);
                registeredGuilds++;
            }

            console.log(
                `✅ Slash Commands 註冊完成：${registeredGuilds} 個 Guild`
            );
        } catch (err) {
            console.error('❌ 註冊失敗:', err.message);
            process.exitCode = 1;
        } finally {
            client.destroy();
        }
    });

    client.login(token).catch(err => {
        console.error('❌ Discord 登入失敗:', err.message);
        process.exitCode = 1;
    });
}
