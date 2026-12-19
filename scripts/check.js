import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ChannelType,
  Client,
  Collection,
  GatewayIntentBits,
  MessageFlags,
  PermissionsBitField,
  PermissionFlagsBits,
} from 'discord.js';
import { game, GAME_DATA_PATH } from '../src/gameData.js';
import * as content from '../src/content.js';
import { commands, commandMap } from '../src/commands.js';
import { getCommandData } from '../src/deploy-commands.js';
import { createBotClient } from '../src/client.js';
import { createInteractionHandler } from '../src/interactions.js';
import {
  buildAutoModLogEmbed,
  buildReportLogEmbed,
  buildWarningLogEmbed,
  buildWarningRemovedLogEmbed,
  findBlockedLink,
  handleAutoModMessage,
  isModerator,
  sendModLog,
} from '../src/moderation.js';
import { setupGuild } from '../src/setup.js';
import { WarningStore } from '../src/warnings.js';

let checks = 0;
function check(label, fn) {
  checks += 1;
  try {
    fn();
  } catch (error) {
    console.error(`FAILED: ${label}`);
    throw error;
  }
}

async function checkAsync(label, fn) {
  checks += 1;
  try {
    await fn();
  } catch (error) {
    console.error(`FAILED: ${label}`);
    throw error;
  }
}

function toJson(value) {
  return value && typeof value.toJSON === 'function' ? value.toJSON() : value;
}

function validateEmbed(embed) {
  const json = toJson(embed);
  assert.ok(json, 'embed must exist');
  if (json.title !== undefined) assert.ok(json.title.length <= 256, 'embed title over 256');
  if (json.description !== undefined) {
    assert.ok(json.description.length <= 4096, 'embed description over 4096');
  }
  const fields = json.fields ?? [];
  assert.ok(fields.length <= 25, 'embed has more than 25 fields');
  for (const field of fields) {
    assert.ok(field.name.length >= 1 && field.name.length <= 256, 'bad field name length');
    assert.ok(field.value.length >= 1 && field.value.length <= 1024, 'bad field value length');
  }
  if (json.footer?.text !== undefined) {
    assert.ok(json.footer.text.length <= 2048, 'footer over 2048');
  }
  return json;
}

function validatePayload(payload, label = 'payload') {
  const embeds = payload.embeds ?? [];
  assert.ok(embeds.length <= 10, `${label}: more than 10 embeds`);
  let total = 0;
  for (const embed of embeds) {
    const json = validateEmbed(embed);
    total +=
      (json.title?.length ?? 0) +
      (json.description?.length ?? 0) +
      (json.footer?.text?.length ?? 0) +
      (json.author?.name?.length ?? 0) +
      (json.fields ?? []).reduce((sum, field) => sum + field.name.length + field.value.length, 0);
  }
  assert.ok(total <= 6000, `${label}: embed total ${total} is over 6000`);

  const rows = payload.components ?? [];
  assert.ok(rows.length <= 5, `${label}: more than 5 component rows`);
  for (const row of rows) {
    const json = toJson(row);
    assert.ok(json.components.length >= 1 && json.components.length <= 5, 'bad button row size');
    for (const component of json.components) {
      if (component.custom_id !== undefined) {
        assert.ok(component.custom_id.length <= 100, 'custom_id over 100');
      }
      if (component.label !== undefined) {
        assert.ok(component.label.length <= 80, 'button label over 80');
      }
    }
  }
  if (payload.content !== undefined) {
    assert.ok(payload.content.length <= 2000, `${label}: content over 2000`);
  }
  return payload;
}

function payloadText(payload) {
  const embeds = (payload.embeds ?? []).map(toJson);
  return [payload.content ?? '', JSON.stringify(embeds)].join('\n');
}

const FORBIDDEN_PRIVATE_IDS = [
  '2121332183',
  '2124994538',
  '2123570540',
  '2121116168',
  '2120876187',
  '3747475192',
  '10787128590',
  '137047664214458',
  '687610516',
  '823246360',
  '823246359',
];

const renderedOutputs = [];
function remember(payload, label) {
  validatePayload(payload, label);
  renderedOutputs.push({ label, text: payloadText(payload), payload });
  return payload;
}

// ---------------------------------------------------------------------------
// 1. Game data
// ---------------------------------------------------------------------------

const rawGameData = await readFile(GAME_DATA_PATH, 'utf8');

check('data: status is unpublished with build 386', () => {
  assert.equal(game.game.status.published, false);
  assert.equal(game.game.status.label, 'coming soon');
  assert.equal(game.game.status.latestSavedBuild, 386);
});

check('data: server, links and required channels exist', () => {
  assert.equal(game.discord.serverId, '1583681830450897009');
  assert.equal(game.discord.serverName, 'Kick Rocks!');
  assert.equal(game.links.group, 'https://www.roblox.com/share/g/6812421');
  assert.equal(game.links.discordInvite, 'https://discord.gg/KRzg69y');
  const channels = game.discord.channels.map((channel) => channel.name);
  for (const required of [
    'welcome',
    'announcements',
    'rules',
    'how-to-play',
    'faq',
    'sneak-peeks',
    'bugs',
    'suggestions',
    'general',
    'commands',
    'off-topic',
    'roles',
    'mod-log',
  ]) {
    assert.ok(channels.includes(required), `missing channel #${required}`);
  }
  assert.ok(channels.indexOf('welcome') < channels.indexOf('announcements'), '#welcome should be at the top');
  assert.equal(channels.indexOf('commands'), channels.indexOf('general') + 1, '#commands should sit next to #general');
  const commandsChannel = game.discord.channels.find((channel) => channel.name === 'commands');
  assert.equal(commandsChannel.mode, 'read-only');
  assert.match(commandsChannel.topic, /slash commands/i);
});

check('data: required roles exist and only ping roles self-assign', () => {
  const roles = game.discord.roles.map((role) => role.name);
  for (const required of [
    'Moderator',
    'Tester',
    'Developer',
    'VIP',
    'Announcements ping',
    'Game updates ping',
  ]) {
    assert.ok(roles.includes(required), `missing role ${required}`);
  }
  const selfAssignable = game.discord.roles
    .filter((role) => role.selfAssignable)
    .map((role) => role.name);
  assert.deepEqual(selfAssignable, ['Announcements ping', 'Game updates ping']);
  const moderator = game.discord.roles.find((role) => role.key === 'moderator');
  assert.ok(moderator.permissions.includes('ModerateMembers'));
  assert.ok(moderator.permissions.includes('ManageMessages'));
});

check('data: no private Roblox IDs are stored', () => {
  for (const id of FORBIDDEN_PRIVATE_IDS) {
    assert.ok(!rawGameData.includes(id), `private ID ${id} found in data/game.json`);
  }
});

check('data: V.I.P. price matches between store and VIP section', () => {
  const pass = game.store.gamePasses.find((item) => item.name === 'V.I.P.');
  assert.equal(pass.priceRobux, game.vip.priceRobux);
  assert.equal(game.vip.priceRobux, 249);
});

// ---------------------------------------------------------------------------
// 2. Slash command definitions
// ---------------------------------------------------------------------------

const REQUIRED_COMMANDS = [
  'howtoplay',
  'prices',
  'rebirth',
  'spin',
  'vip',
  'prefixes',
  'faq',
  'status',
  'links',
  'warn',
  'warnings',
  'delwarn',
];

check('commands: all required slash commands are defined', () => {
  for (const name of REQUIRED_COMMANDS) {
    assert.ok(commandMap.has(name), `missing slash command /${name}`);
  }
  assert.equal(commands.length, REQUIRED_COMMANDS.length);
  const names = commands.map((command) => command.name);
  assert.equal(new Set(names).size, names.length, 'duplicate command name');
});

check('commands: registered JSON is valid for Discord', () => {
  const data = getCommandData();
  assert.equal(data.length, REQUIRED_COMMANDS.length);
  for (const command of data) {
    assert.match(command.name, /^[a-z0-9_-]{1,32}$/);
    assert.ok(command.description.length >= 1 && command.description.length <= 100);
    assert.ok(Buffer.byteLength(JSON.stringify(command), 'utf8') <= 8000, `${command.name} too large`);
    const optionNames = (command.options ?? []).map((option) => option.name);
    assert.equal(new Set(optionNames).size, optionNames.length, `${command.name} duplicate option`);
    for (const option of command.options ?? []) {
      for (const choice of option.choices ?? []) {
        assert.ok(choice.name.length <= 100 && choice.value.length <= 100);
      }
      assert.ok((option.choices?.length ?? 0) <= 25, `${command.name} has too many choices`);
    }
  }
  assert.equal(data.find((command) => command.name === 'faq').options[0].choices.length, game.faqTopics.length);
});

// ---------------------------------------------------------------------------
// 3. Rendered content and payload limits
// ---------------------------------------------------------------------------

check('content: every FAQ answer renders under Discord limits', () => {
  assert.ok(game.faqTopics.length >= 10);
  for (const topic of game.faqTopics) {
    assert.ok(content.faqAnswer(topic.key).length > 80, `${topic.key} answer is too short`);
    remember(content.buildFaqTopicPayload(topic.key), `faq:${topic.key}`);
  }
  remember(content.buildFaqListPayload(), 'faq:list');
});

check('content: /status says not published, coming soon, and build 386', () => {
  const payload = remember(content.buildStatusPayload(), 'status');
  const text = payloadText(payload);
  assert.match(text, /not published yet/i);
  assert.match(text, /coming soon/i);
  assert.match(text, /386/);
  assert.doesNotMatch(text, /is (?:out|live|published) now/i);
});

check('content: /spin lists the bible prizes, odds, and cash note', () => {
  const payload = remember(content.buildTopicPayload('daily-spin'), 'spin');
  const text = payloadText(payload);
  for (const expected of [
    '1 free spin every 24 hours',
    'Cash (small)',
    '10%',
    'Cash (common, also the fallback)',
    'about 36% total across the two cash prizes',
    'Amethyst',
    '22%',
    'x2 Kick Power for 15 minutes',
    '20%',
    'x2 Cash',
    '18%',
    'x2 Gemstone Luck',
    '8%',
    'x2 Mutation Luck',
    '3%',
    'Golden Ruby',
    '2%',
    'x2 Server Luck',
    '1%',
    'No speed or weights',
    'If a prize cannot be given, the spin pays cash instead.',
    'exact split is not confirmed yet',
  ]) {
    assert.ok(text.includes(expected), `spin answer missing: ${expected}`);
  }
});

check('content: /prices lists every price and no private IDs', () => {
  const payload = remember(content.buildTopicPayload('prices'), 'prices');
  const text = payloadText(payload);
  for (const expected of [
    'x2 Cash',
    '2x Kick Power',
    'V.I.P.',
    'Mutation Luck',
    'Gemstone Luck',
    '199 Robux',
    '249 Robux',
    '99 Robux',
    'Quartz',
    '24 Robux',
    'Amethyst',
    '89 Robux',
    'Sapphire',
    'Diamond',
    '899 Robux',
    'Cash packs',
    'Server Luck',
    '1199 Robux',
    'x10 Offline Cash',
    'Rebirth Skip',
    'Price not confirmed yet',
    'Spin packages',
    'Refunds are handled by Roblox support',
  ]) {
    assert.ok(text.includes(expected), `prices answer missing: ${expected}`);
  }
});

check('content: /rebirth, /vip, /prefixes, /howtoplay facts are present', () => {
  const rebirth = payloadText(remember(content.buildTopicPayload('rebirth'), 'rebirth'));
  for (const expected of [
    '500',
    '2,000',
    '4,500',
    '8,000',
    '12,500',
    '18,000',
    '24,500',
    '32,000',
    '40,500',
    '50,000',
    'Every rebirth after 10',
    'keeps Kick Power only',
    'Price not confirmed yet',
  ]) {
    assert.ok(rebirth.includes(expected), `rebirth answer missing: ${expected}`);
  }

  const vip = payloadText(remember(content.buildTopicPayload('vip'), 'vip'));
  for (const expected of [
    '249 Robux',
    '[VIP]',
    'Chat messages',
    'custom player list',
    'Overhead nametag',
    'Plot owner signs',
    'leaderboards',
    'below Developer and Tester',
  ]) {
    assert.ok(vip.includes(expected), `vip answer missing: ${expected}`);
  }

  const prefixes = payloadText(remember(content.buildTopicPayload('prefixes'), 'prefixes'));
  for (const expected of [
    '[DEV]',
    '[TESTER]',
    '[VIP]',
    'purple',
    'light blue',
    'gold',
    'DEV > TESTER > VIP',
    '12 minutes',
    '6 hours',
    'given by staff',
  ]) {
    assert.ok(prefixes.includes(expected), `prefixes answer missing: ${expected}`);
  }

  const gems = payloadText(remember(content.buildTopicPayload('gems'), 'gems'));
  for (const expected of [
    'Index',
    'income value',
    'locked cards',
    'tracked per player',
    'podiums for gems',
    'wooden sign',
    'not confirmed yet',
  ]) {
    assert.ok(gems.includes(expected), `gems answer missing: ${expected}`);
  }

  const speed = payloadText(remember(content.buildTopicPayload('speed'), 'speed'));
  for (const expected of [
    'Speed upgrades cost cash',
    'Each level costs more than the last',
    'Run speed caps at **55**',
    'not confirmed yet',
  ]) {
    assert.ok(speed.includes(expected), `speed answer missing: ${expected}`);
  }

  const howtoplay = payloadText(remember(content.buildTopicPayload('how-to-play'), 'howtoplay'));
  for (const expected of [
    'Kick a rock',
    'Place gems on your plot podiums',
    'Speed upgrades',
    'old cash shop for Kick Power is disabled',
    'Lift weights',
    'Rebirth',
    'not published yet',
    'coming soon',
  ]) {
    assert.ok(howtoplay.includes(expected), `howtoplay answer missing: ${expected}`);
  }
});

check('content: /links uses the group and Discord invite', () => {
  const payload = remember(content.buildLinksPayload(), 'links');
  const text = payloadText(payload);
  assert.ok(text.includes('https://www.roblox.com/share/g/6812421'));
  assert.ok(text.includes('https://discord.gg/KRzg69y'));
  const buttons = payload.components[0].toJSON().components;
  assert.ok(buttons.some((button) => button.url === 'https://www.roblox.com/share/g/6812421'));
  assert.ok(buttons.some((button) => button.url === 'https://discord.gg/KRzg69y'));
  assert.ok(!buttons.some((button) => button.url?.includes('roblox.com/games')));
});

check('content: setup plan messages fit limits and cover the FAQ', () => {
  const mentions = Object.fromEntries(
    game.discord.channels.map((channel, index) => [
      channel.key,
      { id: String(100000000000000000n + BigInt(index)) },
    ]),
  );
  const plan = content.buildSetupMessagePlan({ mentions });
  const keys = plan.map((item) => item.key);
  assert.ok(keys.includes('rules'));
  assert.ok(keys.includes('how_to_play'));
  assert.ok(keys.includes('roles'));
  assert.ok(keys.includes('welcome'));
  const faqKeys = keys.filter((key) => key.startsWith('faq_'));
  assert.equal(faqKeys.length, 2, 'FAQ should fit in two setup messages');

  for (const item of plan) {
    remember(item.payload, `setup:${item.key}`);
    for (const embed of item.payload.embeds) {
      const json = toJson(embed);
      assert.ok(
        json.footer?.text === `${content.SETUP_FOOTER_PREFIX}${item.key}`,
        `${item.key} is missing its setup marker`,
      );
    }
  }

  const faqText = plan
    .filter((item) => item.key.startsWith('faq_'))
    .map((item) => payloadText(item.payload))
    .join('\n');
  for (const topic of game.faqTopics) {
    assert.ok(faqText.includes(`**${topic.label}**`), `setup FAQ missing ${topic.label}`);
  }

  const rules = plan.find((item) => item.key === 'rules').payload;
  const rulesText = payloadText(rules);
  assert.ok(rulesText.includes('No fake free Robux or fake giveaways'));
  assert.ok(rulesText.toLowerCase().includes('never promises free robux'));

  const welcomeItem = plan.find((item) => item.key === 'welcome');
  assert.equal(welcomeItem.channelKey, 'welcome', 'welcome message must be posted in #welcome');
  const welcome = welcomeItem.payload;
  const welcomeText = payloadText(welcome);
  assert.ok(welcomeText.includes('https://www.roblox.com/share/g/6812421'));
  assert.ok(welcomeText.includes('https://discord.gg/KRzg69y'));
  assert.ok(welcomeText.includes('not published yet'));
  assert.ok(welcomeText.includes('386'));
  assert.ok(welcomeText.includes('<#'));
  const welcomeButtons = welcome.components[0].toJSON().components;
  assert.ok(welcomeButtons.some((button) => button.custom_id === content.REPORT_BUTTON_ID));
  assert.ok(welcomeButtons.some((button) => button.url === 'https://www.roblox.com/share/g/6812421'));
  assert.ok(welcomeButtons.some((button) => button.url === 'https://discord.gg/KRzg69y'));

  const roles = plan.find((item) => item.key === 'roles').payload;
  const roleButtons = roles.components[0].toJSON().components;
  assert.deepEqual(
    roleButtons.map((button) => button.custom_id),
    ['role_ping:announcements_ping', 'role_ping:game_updates_ping'],
  );
  assert.deepEqual(
    roleButtons.map((button) => button.label),
    ['Announcements', 'Game updates'],
  );
});

check('content: no rendered output leaks private IDs', () => {
  for (const output of renderedOutputs) {
    for (const id of FORBIDDEN_PRIVATE_IDS) {
      assert.ok(!output.text.includes(id), `${output.label} leaks private ID ${id}`);
    }
  }
});

// ---------------------------------------------------------------------------
// 4. Slash command execution with fake interactions (no Discord connection)
// ---------------------------------------------------------------------------

function fakeOptions(values = {}) {
  return {
    getString: (name) => values[name] ?? null,
    getUser: (name) => values[name] ?? null,
  };
}

async function runFactCommand(name, options = {}) {
  const replies = [];
  const interaction = {
    commandName: name,
    inGuild: () => true,
    guild: { id: '1' },
    options: fakeOptions(options),
    async reply(payload) {
      replies.push(payload);
      return { id: 'reply' };
    },
    async followUp(payload) {
      replies.push(payload);
      return { id: 'followup' };
    },
  };
  const command = commandMap.get(name);
  await command.execute(interaction, { warningStore: null });
  assert.equal(replies.length, 1, `/${name} should reply once`);
  return replies[0];
}

await checkAsync('commands: fact commands answer from the data file', async () => {
  for (const name of ['howtoplay', 'prices', 'rebirth', 'spin', 'vip', 'prefixes', 'status', 'links']) {
    const reply = await runFactCommand(name);
    remember(reply, `reply:${name}`);
  }
  const statusText = payloadText(await runFactCommand('status'));
  assert.ok(statusText.includes('not published yet'));
  assert.ok(statusText.includes('coming soon'));
  assert.ok(statusText.includes('386'));

  const list = await runFactCommand('faq');
  const listText = payloadText(list);
  for (const topic of game.faqTopics) assert.ok(listText.includes(topic.label));

  const topicReply = await runFactCommand('faq', { topic: 'daily-spin' });
  const topicText = payloadText(topicReply);
  assert.ok(topicText.includes('Prize'));
  assert.ok(topicText.includes('36%'));

  const unknownReply = await runFactCommand('faq', { topic: 'does-not-exist' });
  assert.ok(payloadText(unknownReply).includes('Kick Rocks! FAQ'));
});

// ---------------------------------------------------------------------------
// 4b. Moderation commands and button/modal handlers with fake interactions
// ---------------------------------------------------------------------------

function fakeCommandInteraction(name, options, guild, userId = 'mod-1') {
  const replies = [];
  return {
    replies,
    interaction: {
      commandName: name,
      guild,
      guildId: guild.id,
      user: { id: userId },
      inGuild: () => true,
      options: fakeOptions(options),
      replied: false,
      deferred: false,
      isRepliable: () => true,
      async reply(payload) {
        replies.push(payload);
        this.replied = true;
        return { id: 'reply' };
      },
      async followUp(payload) {
        replies.push(payload);
        return { id: 'followup' };
      },
    },
  };
}

function fakeButtonInteraction({ customId, guild, userId = 'member-1' }) {
  const replies = [];
  const modals = [];
  return {
    replies,
    modals,
    interaction: {
      customId,
      guild,
      guildId: guild.id,
      user: { id: userId, username: 'member', tag: 'member#0001' },
      inGuild: () => true,
      isChatInputCommand: () => false,
      isButton: () => true,
      isModalSubmit: () => false,
      isRepliable: () => true,
      replied: false,
      deferred: false,
      async reply(payload) {
        replies.push(payload);
        this.replied = true;
        return { id: 'reply' };
      },
      async followUp(payload) {
        replies.push(payload);
        return { id: 'followup' };
      },
      async showModal(modal) {
        modals.push(modal.toJSON());
      },
    },
  };
}

await checkAsync('commands: /warn, /warnings, and /delwarn use the store and mod log', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'kick-rocks-modcommands-'));
  try {
    const store = new WarningStore({ filePath: join(tempDir, 'warnings.json') });
    const logs = [];
    const modChannel = {
      id: 'ch-mod',
      name: 'mod-log',
      type: ChannelType.GuildText,
      async send(payload) {
        logs.push(payload);
        return { id: 'log-message' };
      },
    };
    const modMember = memberWith({ roles: ['Moderator'] });
    modMember.id = 'mod-1';
    modMember.user = { id: 'mod-1', bot: false };
    const target = memberWith();
    target.id = 'member-1';
    target.user = { id: 'member-1', bot: false };
    const guild = {
      id: '1583681830450897009',
      channels: { cache: new Collection([[modChannel.id, modChannel]]) },
      members: {
        async fetch(id) {
          if (id === 'mod-1') return modMember;
          if (id === 'member-1') return target;
          throw new Error(`Unknown member ${id}`);
        },
      },
    };

    const warnCall = fakeCommandInteraction(
      'warn',
      { user: { id: 'member-1', username: 'member' }, reason: 'Posting fake giveaways' },
      guild,
    );
    await commandMap.get('warn').execute(warnCall.interaction, { warningStore: store });
    assert.equal(warnCall.replies.length, 1);
    assert.equal(warnCall.replies[0].flags, MessageFlags.Ephemeral);
    assert.match(warnCall.replies[0].content, /saved for/);
    assert.match(warnCall.replies[0].content, /logged in the mod channel/);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].embeds[0].toJSON().title, 'Member warned');
    const warnings = await store.getWarnings(guild.id, 'member-1');
    assert.equal(warnings.length, 1);
    const warningId = warnings[0].id;

    const listCall = fakeCommandInteraction(
      'warnings',
      { user: { id: 'member-1', username: 'member' } },
      guild,
    );
    await commandMap.get('warnings').execute(listCall.interaction, { warningStore: store });
    assert.equal(listCall.replies.length, 1);
    assert.equal(listCall.replies[0].flags, MessageFlags.Ephemeral);
    const listEmbed = listCall.replies[0].embeds[0].toJSON();
    assert.ok(listEmbed.description.includes(warningId));
    assert.ok(listEmbed.description.includes('Posting fake giveaways'));
    validatePayload({ embeds: listCall.replies[0].embeds }, 'warnings-list');

    const delCall = fakeCommandInteraction(
      'delwarn',
      { user: { id: 'member-1', username: 'member' }, warning_id: `\`${warningId}\`` },
      guild,
    );
    await commandMap.get('delwarn').execute(delCall.interaction, { warningStore: store });
    assert.equal(delCall.replies.length, 1);
    assert.match(delCall.replies[0].content, /removed for/);
    assert.equal(logs.length, 2);
    assert.equal(logs[1].embeds[0].toJSON().title, 'Warning removed');
    assert.equal((await store.getWarnings(guild.id, 'member-1')).length, 0);

    const blockedCall = fakeCommandInteraction(
      'warn',
      { user: { id: 'member-1', username: 'member' }, reason: 'Should not save' },
      guild,
      'member-1',
    );
    await commandMap.get('warn').execute(blockedCall.interaction, { warningStore: store });
    assert.match(blockedCall.replies[0].content, /Only moderators/);
    assert.equal((await store.getWarnings(guild.id, 'member-1')).length, 0);
    assert.equal(logs.length, 2);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

await checkAsync('interactions: ping role button adds and removes the role', async () => {
  const role = { id: 'role-ann', name: 'Announcements ping', position: 1 };
  const memberRoles = new Collection();
  const added = [];
  const removed = [];
  const member = {
    id: 'member-1',
    roles: {
      cache: memberRoles,
      async add(item) {
        memberRoles.set(item.id, item);
        added.push(item.id);
      },
      async remove(item) {
        memberRoles.delete(item.id);
        removed.push(item.id);
      },
    },
  };
  const guild = {
    id: 'g-roles',
    roles: { cache: new Collection([[role.id, role]]) },
    members: {
      me: { roles: { highest: { position: 5 } } },
      async fetch(id) {
        if (id === 'member-1') return member;
        throw new Error(`Unknown member ${id}`);
      },
    },
  };
  const handler = createInteractionHandler({ warningStore: null });

  const addClick = fakeButtonInteraction({ customId: 'role_ping:announcements_ping', guild });
  await handler(addClick.interaction);
  assert.equal(addClick.replies.length, 1);
  assert.equal(addClick.replies[0].flags, MessageFlags.Ephemeral);
  assert.match(addClick.replies[0].content, /Added/);
  assert.deepEqual(added, ['role-ann']);
  assert.equal(memberRoles.has('role-ann'), true);

  const removeClick = fakeButtonInteraction({ customId: 'role_ping:announcements_ping', guild });
  await handler(removeClick.interaction);
  assert.equal(removeClick.replies.length, 1);
  assert.match(removeClick.replies[0].content, /Removed/);
  assert.deepEqual(removed, ['role-ann']);
  assert.equal(memberRoles.has('role-ann'), false);
});

await checkAsync('interactions: report button opens a modal and submit pings moderators', async () => {
  const logs = [];
  const modChannel = {
    id: 'ch-mod',
    name: 'mod-log',
    type: ChannelType.GuildText,
    async send(payload) {
      logs.push(payload);
      return { id: 'report-message' };
    },
  };
  const modRole = { id: 'role-mod', name: 'Moderator' };
  const guild = {
    id: 'g-report',
    channels: { cache: new Collection([[modChannel.id, modChannel]]) },
    roles: { cache: new Collection([[modRole.id, modRole]]) },
  };
  const handler = createInteractionHandler({ warningStore: null });

  const button = fakeButtonInteraction({ customId: 'report:open', guild });
  await handler(button.interaction);
  assert.equal(button.modals.length, 1);
  assert.equal(button.modals[0].custom_id, 'report:modal');
  assert.equal(button.modals[0].title, 'Report a problem');
  assert.deepEqual(
    button.modals[0].components.map((row) => row.components[0].custom_id),
    ['details', 'where'],
  );

  const replies = [];
  const submit = {
    customId: 'report:modal',
    guild,
    guildId: guild.id,
    user: { id: 'member-1', username: 'member', tag: 'member#0001' },
    inGuild: () => true,
    isChatInputCommand: () => false,
    isButton: () => false,
    isModalSubmit: () => true,
    isRepliable: () => true,
    replied: false,
    deferred: false,
    fields: {
      getTextInputValue: (name) =>
        name === 'details' ? 'Someone posted a scam link in general.' : '#general',
    },
    async reply(payload) {
      replies.push(payload);
      this.replied = true;
      return { id: 'reply' };
    },
    async followUp(payload) {
      replies.push(payload);
      return { id: 'followup' };
    },
  };
  await handler(submit);
  assert.equal(replies.length, 1);
  assert.equal(replies[0].flags, MessageFlags.Ephemeral);
  assert.match(replies[0].content, /sent to the moderators/);
  assert.equal(logs.length, 1);
  assert.ok(logs[0].content.includes('<@&role-mod>'));
  assert.deepEqual(logs[0].allowedMentions, { roles: ['role-mod'] });
  assert.equal(logs[0].embeds[0].toJSON().title, 'New report');
  validatePayload({ embeds: logs[0].embeds }, 'report-log');
});

// ---------------------------------------------------------------------------
// 5. Moderation helpers
// ---------------------------------------------------------------------------

check('moderation: invite links are blocked', () => {
  const cases = [
    'join https://discord.gg/abc123',
    'discord.gg/xyz',
    'https://discord.com/invite/KRzg69y',
    'discordapp.com/invite/TestCode',
    '<https://discord.gg/hidden>',
    'DISCORD.GG/UPPER',
    'https://discord.me/community',
  ];
  for (const text of cases) {
    const hit = findBlockedLink(text);
    assert.ok(hit, `invite not blocked: ${text}`);
    assert.equal(hit.type, 'invite');
  }
});

check('moderation: common scam links are blocked', () => {
  const cases = [
    'free robux at free-robux.xyz',
    'go to https://robuxgenerator.com/claim',
    'www.robux-gift.net',
    'https://claim-robux.com now',
    'free-nitro.xyz',
    'discordnitro.gift/claim',
    'https://steamcommunlty.com/trade',
    'https://steamcommunity.com/gifts/12345',
    'roblox-gift.com',
    'https://rblxlogin.net/verify',
    'https://freegiftcards.com',
  ];
  for (const text of cases) {
    const hit = findBlockedLink(text);
    assert.ok(hit, `scam link not blocked: ${text}`);
    assert.equal(hit.type, 'scam');
  }
});

check('moderation: normal links and talk are not blocked', () => {
  const cases = [
    'Kick Rocks! is coming soon on Roblox.',
    'Join the group: https://www.roblox.com/share/g/6812421',
    'https://www.roblox.com/games/123456789',
    'https://discord.com/channels/1583681830450897009/123456789',
    'https://www.youtube.com/watch?v=abc123',
    'I want free robux but I know that is a scam.',
    'discord.gift/abc123',
    'https://github.com/example/repo',
  ];
  for (const text of cases) {
    assert.equal(findBlockedLink(text), null, `normal text blocked: ${text}`);
  }
});

function memberWith({ admin = false, roles = [], moderate = false, manageMessages = false } = {}) {
  const roleCache = new Collection(
    roles.map((name, index) => [`role-${index}`, { id: `role-${index}`, name }]),
  );
  const flags = new PermissionsBitField(0n);
  if (admin) flags.add(PermissionFlagsBits.Administrator);
  if (moderate) flags.add(PermissionFlagsBits.ModerateMembers);
  if (manageMessages) flags.add(PermissionFlagsBits.ManageMessages);
  return { roles: { cache: roleCache }, permissions: flags };
}

await checkAsync('moderation: auto-mod deletes a scam link, warns, and logs', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'kick-rocks-automod-'));
  try {
    const store = new WarningStore({ filePath: join(tempDir, 'warnings.json') });
    const logs = [];
    const notices = [];
    const guildId = game.discord.serverId;
    const modChannel = {
      id: 'mod-log-id',
      name: 'mod-log',
      type: ChannelType.GuildText,
      async send(payload) {
        logs.push(payload);
        return { id: 'log-message' };
      },
    };
    const user = { id: 'user-1', bot: false, username: 'tester' };
    const channel = {
      id: 'general-id',
      async send(payload) {
        notices.push(payload);
        return { async delete() {} };
      },
    };
    const guild = {
      id: guildId,
      channels: { cache: new Collection([[modChannel.id, modChannel]]) },
      members: { async fetch() { return memberWith(); } },
    };
    const message = {
      guild,
      guildId,
      author: user,
      member: memberWith(),
      channelId: channel.id,
      channel,
      client: { user: { id: 'bot-1' } },
      content: 'free robux at https://free-robux.xyz',
      deleted: false,
      async delete() {
        this.deleted = true;
      },
    };

    const result = await handleAutoModMessage(message, store, { guildId });
    assert.ok(result);
    assert.equal(result.deleted, true);
    assert.equal(message.deleted, true);
    assert.equal(result.hit.type, 'scam');
    assert.equal(logs.length, 1);
    assert.ok(logs[0].embeds[0].toJSON().title.includes('Auto-mod'));
    assert.equal(notices.length, 1);
    assert.ok(!notices[0].content.includes('@'));
    const warnings = await store.getWarnings(guildId, user.id);
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].source, 'automod');
    remember({ embeds: logs[0].embeds }, 'automod-log');
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

await checkAsync('moderation: staff posts and normal talk are left alone', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'kick-rocks-automod-'));
  try {
    const store = new WarningStore({ filePath: join(tempDir, 'warnings.json') });
    const guildId = game.discord.serverId;
    const guild = {
      id: guildId,
      channels: { cache: new Collection() },
      members: { async fetch() { return memberWith({ roles: ['Moderator'] }); } },
    };
    const makeMessage = (content, member) => ({
      guild,
      guildId,
      author: { id: 'user-2', bot: false },
      member,
      channelId: 'general-id',
      channel: { id: 'general-id', async send() { throw new Error('should not send'); } },
      client: { user: { id: 'bot-1' } },
      content,
      deleted: false,
      async delete() {
        this.deleted = true;
      },
    });

    const staffMessage = makeMessage('https://discord.gg/abc123', memberWith({ roles: ['Moderator'] }));
    assert.equal(await handleAutoModMessage(staffMessage, store, { guildId }), null);
    assert.equal(staffMessage.deleted, false);

    const normalMessage = makeMessage('Kick Rocks! is coming soon.', memberWith());
    assert.equal(await handleAutoModMessage(normalMessage, store, { guildId }), null);
    assert.equal(normalMessage.deleted, false);

    const otherGuild = makeMessage('https://discord.gg/abc123', memberWith());
    otherGuild.guild = { ...guild, id: 'other-guild' };
    assert.equal(await handleAutoModMessage(otherGuild, store, { guildId }), null);
    assert.equal(otherGuild.deleted, false);

    assert.equal((await store.getWarnings(guildId, 'user-2')).length, 0);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

check('moderation: moderator permission checks', () => {
  assert.equal(isModerator(memberWith()), false);
  assert.equal(isModerator(memberWith({ roles: ['Moderator'] })), true);
  assert.equal(isModerator(memberWith({ moderate: true })), true);
  assert.equal(isModerator(memberWith({ admin: true })), true);
  assert.equal(isModerator(null), false);
});

check('moderation: warning and report log embeds fit limits', () => {
  const warning = {
    id: 'abc12345',
    guildId: '1',
    userId: '2',
    moderatorId: '3',
    reason: 'Test reason',
    source: 'manual',
    createdAt: new Date().toISOString(),
  };
  validateEmbed(buildWarningLogEmbed(warning));
  validateEmbed(buildWarningRemovedLogEmbed(warning, '3'));
  validateEmbed(
    buildAutoModLogEmbed({
      warning: { ...warning, source: 'automod', id: 'not-saved' },
      hit: { type: 'invite', label: 'Discord invite link', reason: 'Posted a Discord invite link' },
      message: { content: 'https://discord.gg/test', channelId: '4' },
      deleted: true,
    }),
  );
  validateEmbed(
    buildReportLogEmbed({
      reporter: { id: '5', tag: 'user#0001' },
      where: '#general',
      details: 'A test report with enough detail.',
    }),
  );
});

// ---------------------------------------------------------------------------
// 6. Warning store
// ---------------------------------------------------------------------------

await checkAsync('warnings: add, order, persist, remove, and concurrent writes', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'kick-rocks-warnings-'));
  try {
    const filePath = join(tempDir, 'runtime', 'warnings.json');
    const store = new WarningStore({ filePath });
    const first = await store.addWarning({
      guildId: 'g1',
      userId: 'u1',
      moderatorId: 'm1',
      reason: 'first',
      source: 'manual',
    });
    const second = await store.addWarning({
      guildId: 'g1',
      userId: 'u1',
      moderatorId: 'bot1',
      reason: 'second',
      source: 'automod',
    });
    await store.addWarning({
      guildId: 'g1',
      userId: 'u2',
      moderatorId: 'm1',
      reason: 'other user',
    });
    await store.addWarning({
      guildId: 'g2',
      userId: 'u1',
      moderatorId: 'm1',
      reason: 'other guild',
    });

    const listed = await store.getWarnings('g1', 'u1');
    assert.equal(listed.length, 2);
    assert.equal(listed[0].id, second.id);
    assert.equal(listed[1].id, first.id);

    const reloaded = new WarningStore({ filePath });
    assert.equal((await reloaded.getWarnings('g1', 'u1')).length, 2);
    assert.equal(await reloaded.removeWarning('g1', 'u1', 'missing-id'), null);
    const removed = await reloaded.removeWarning('g1', 'u1', first.id);
    assert.equal(removed.reason, 'first');
    assert.equal((await reloaded.getWarnings('g1', 'u1')).length, 1);

    const concurrent = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        reloaded.addWarning({
          guildId: 'g1',
          userId: 'u3',
          moderatorId: 'm1',
          reason: `bulk ${index}`,
        }),
      ),
    );
    assert.equal(new Set(concurrent.map((warning) => warning.id)).size, 6);
    const finalStore = new WarningStore({ filePath });
    assert.equal((await finalStore.getWarnings('g1', 'u3')).length, 6);

    const parsed = JSON.parse(await readFile(filePath, 'utf8'));
    assert.equal(parsed.warnings.length, 9);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 7. Setup logic with a fake guild (no Discord connection)
// ---------------------------------------------------------------------------

function makeFakeGuild() {
  const guildId = '999999999999999999';
  const botId = '888888888888888888';
  const roles = new Collection();
  const everyone = { id: guildId, name: '@everyone', position: 0 };
  roles.set(guildId, everyone);

  let roleSequence = 0;
  let channelSequence = 0;
  let messageSequence = 0;

  const botRole = { id: '777777777777777777', name: 'Kick Rocks Bot', position: 100 };
  const me = {
    id: botId,
    user: { id: botId },
    permissions: new PermissionsBitField(PermissionFlagsBits.Administrator),
    roles: { highest: botRole },
  };

  const channels = new Collection();

  const guild = {
    id: guildId,
    name: 'Kick Rocks!',
    client: { user: { id: botId } },
    roles: {
      everyone,
      cache: roles,
      async fetch() {
        return roles;
      },
      async create(options) {
        roleSequence += 1;
        const role = {
          id: `70${String(roleSequence).padStart(16, '0')}`,
          name: options.name,
          position: roleSequence,
          color: options.colors?.primaryColor,
          hoist: options.hoist,
          mentionable: options.mentionable,
          permissions: new PermissionsBitField(options.permissions ?? 0n),
        };
        roles.set(role.id, role);
        return role;
      },
    },
    channels: {
      cache: channels,
      async fetch() {
        return channels;
      },
      async create(options) {
        channelSequence += 1;
        const messages = [];
        const channel = {
          id: `60${String(channelSequence).padStart(16, '0')}`,
          name: options.name,
          type: options.type,
          topic: options.topic,
          permissionOverwrites: options.permissionOverwrites,
          client: { user: { id: botId } },
          sentPayloads: [],
          async send(payload) {
            messageSequence += 1;
            const message = {
              id: `50${String(messageSequence).padStart(16, '0')}`,
              author: { id: botId },
              embeds: (payload.embeds ?? []).map((embed) => embed.toJSON()),
              pinned: false,
              deleted: false,
              async pin() {
                this.pinned = true;
                return this;
              },
              async delete() {
                this.deleted = true;
                const index = messages.indexOf(this);
                if (index !== -1) messages.splice(index, 1);
                return this;
              },
            };
            messages.push(message);
            channel.sentPayloads.push(payload);
            return message;
          },
          messages: {
            async fetchPinned() {
              return new Collection(messages.filter((m) => m.pinned).map((m) => [m.id, m]));
            },
            async fetch() {
              return new Collection(messages.map((m) => [m.id, m]));
            },
          },
        };
        channels.set(channel.id, channel);
        return channel;
      },
    },
    members: {
      me,
      async fetch(id) {
        if (id === botId) return me;
        throw new Error(`Unknown member ${id}`);
      },
    },
  };

  return { guild, botId };
}

await checkAsync('setup: creates missing items, reuses #general, posts and pins', async () => {
  const { guild } = makeFakeGuild();
  // Simulate the real server: #general already exists before setup runs, and
  // it still holds the old pinned welcome message from an earlier setup run.
  const oldGeneral = await guild.channels.create({ name: 'general', type: ChannelType.GuildText, topic: 'old' });
  const oldWelcome = await oldGeneral.send({
    embeds: [{ toJSON: () => ({ footer: { text: 'Kick Rocks! setup:welcome' } }) }],
  });
  await oldWelcome.pin();

  const plan = content.buildSetupMessagePlan();
  const first = await setupGuild(guild);

  assert.equal(first.roles.created.length, game.discord.roles.length);
  assert.equal(first.roles.skipped.length, 0);
  assert.ok(first.channels.skipped.includes('#general'));
  assert.equal(first.channels.created.length, game.discord.channels.length - 1);
  assert.equal(first.channels.unavailable.length, 0);
  assert.equal(first.warnings.length, 0);

  const posted = first.messages.filter((message) => message.status === 'posted');
  const skippedMessages = first.messages.filter((message) => message.status === 'skipped');
  assert.equal(posted.length, plan.length);
  assert.equal(skippedMessages.length, 0);
  assert.ok(posted.every((message) => message.pinned === true), 'every setup message should be pinned');

  for (const required of ['#welcome', '#announcements', '#rules', '#how-to-play', '#faq', '#sneak-peeks', '#bugs', '#suggestions', '#commands', '#off-topic', '#roles', '#mod-log']) {
    assert.ok(first.channels.created.includes(required), `setup did not create ${required}`);
  }

  const roles = [...guild.roles.cache.values()];
  assert.equal(roles.filter((role) => role.name === 'Moderator').length, 1);
  assert.equal(roles.find((role) => role.name === 'Moderator').permissions.has(PermissionFlagsBits.ModerateMembers), true);
  assert.equal(roles.find((role) => role.name === 'Announcements ping').mentionable, true);
  assert.equal(roles.find((role) => role.name === 'Game updates ping').mentionable, true);
  assert.equal(roles.find((role) => role.name === 'VIP').mentionable, false);

  const channels = [...guild.channels.cache.values()];
  const general = channels.find((channel) => channel.name === 'general');
  assert.equal(general.topic, 'old', 'existing #general should not be changed');
  assert.equal(general.sentPayloads.length, 1, 'no new message may be posted in #general');
  assert.equal(oldWelcome.deleted, true, 'the old welcome message in #general must be deleted');
  assert.equal(first.welcomeCleanup.removed, true, 'setup summary should report the old welcome removal');
  const welcomeChannel = channels.find((channel) => channel.name === 'welcome');
  assert.equal(welcomeChannel.sentPayloads.length, 1);
  assert.equal(welcomeChannel.sentPayloads[0].embeds[0].toJSON().footer.text, 'Kick Rocks! setup:welcome');
  assert.equal(welcomeChannel.topic, game.discord.channels.find((channel) => channel.name === 'welcome').topic);
  const welcomeOverwrite = welcomeChannel.permissionOverwrites.find((item) => item.id === guild.id);
  assert.ok(welcomeOverwrite.allow & PermissionFlagsBits.ViewChannel, '#welcome must be viewable by everyone');
  assert.ok(welcomeOverwrite.deny & PermissionFlagsBits.SendMessages, '#welcome must block @everyone sends');
  const commandsChannel = channels.find((channel) => channel.name === 'commands');
  const commandsOverwrite = commandsChannel.permissionOverwrites.find((item) => item.id === guild.id);
  assert.ok(commandsOverwrite.allow & PermissionFlagsBits.ViewChannel, '#commands must be viewable by everyone');
  assert.ok(commandsOverwrite.deny & PermissionFlagsBits.SendMessages, '#commands must block @everyone sends');
  assert.match(commandsChannel.topic, /slash commands/i);

  const modLog = channels.find((channel) => channel.name === 'mod-log');
  const everyoneOverwrite = modLog.permissionOverwrites.find((item) => item.id === guild.id);
  assert.ok(everyoneOverwrite.deny & PermissionFlagsBits.ViewChannel, 'mod-log must be hidden from @everyone');
  const moderatorRole = roles.find((role) => role.name === 'Moderator');
  const modOverwrite = modLog.permissionOverwrites.find((item) => item.id === moderatorRole.id);
  assert.ok(modOverwrite.allow & PermissionFlagsBits.ViewChannel, 'Moderator must see mod-log');

  const rulesChannel = channels.find((channel) => channel.name === 'rules');
  const rulesOverwrite = rulesChannel.permissionOverwrites.find((item) => item.id === guild.id);
  assert.ok(rulesOverwrite.deny & PermissionFlagsBits.SendMessages, 'read-only channels must block @everyone sends');

  const totalChannelCount = channels.length;
  const totalRoleCount = roles.length;

  // Second run: everything already exists, so nothing new is created or posted.
  const second = await setupGuild(guild);
  assert.equal(second.roles.created.length, 0);
  assert.equal(second.roles.skipped.length, game.discord.roles.length);
  assert.equal(second.channels.created.length, 0);
  assert.equal(second.channels.skipped.length, game.discord.channels.length);
  assert.equal(second.messages.filter((message) => message.status === 'posted').length, 0);
  assert.equal(second.messages.filter((message) => message.status === 'skipped').length, plan.length);
  assert.equal(guild.channels.cache.size, totalChannelCount);
  assert.equal(guild.roles.cache.size, totalRoleCount);
  assert.equal(second.welcomeCleanup.removed, false, 'second run has no old welcome to remove');
  assert.equal(welcomeChannel.sentPayloads.length, 1, 'second run must not post a second welcome message');
  assert.equal(second.warnings.length, 0);
});

await checkAsync('setup: refuses to run without Administrator', async () => {
  const { guild } = makeFakeGuild();
  guild.members.me.permissions = new PermissionsBitField(PermissionFlagsBits.ManageChannels);
  await assert.rejects(() => setupGuild(guild), /Administrator/);
});

// ---------------------------------------------------------------------------
// 8. Client construction and interaction handler wiring
// ---------------------------------------------------------------------------

await checkAsync('client: needs Guilds, GuildMessages, MessageContent only', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'kick-rocks-client-'));
  try {
    const store = new WarningStore({ filePath: join(tempDir, 'warnings.json') });
    const client = createBotClient({ store });
    assert.ok(client instanceof Client);
    assert.equal(client.options.intents.has(GatewayIntentBits.Guilds), true);
    assert.equal(client.options.intents.has(GatewayIntentBits.GuildMessages), true);
    assert.equal(client.options.intents.has(GatewayIntentBits.MessageContent), true);
    assert.equal(client.options.intents.has(GatewayIntentBits.GuildMembers), false);
    client.destroy();
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

await checkAsync('client: interaction handler is created', async () => {
  const handler = createInteractionHandler({ warningStore: null });
  assert.equal(typeof handler, 'function');
});

console.log(`All offline checks passed (${checks} checks).`);
console.log(`FAQ setup pages: ${content.buildFaqSetupPayloads().length}`);
console.log('No Discord connection was made. Live slash commands, buttons, and setup still need a real bot token.');
