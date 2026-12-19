import {
  ChannelType,
  OverwriteType,
  PermissionFlagsBits,
} from 'discord.js';
import { game } from './gameData.js';
import { buildSetupMessagePlan, SETUP_FOOTER_PREFIX } from './content.js';
import { isTextChannel } from './moderation.js';

const P = PermissionFlagsBits;

function combine(flags) {
  return flags.reduce((bits, flag) => bits | flag, 0n);
}

function overwrite(id, type, { allow = [], deny = [] } = {}) {
  return { id, type, allow: combine(allow), deny: combine(deny) };
}

function parseHexColor(hex) {
  if (!/^#[0-9a-f]{6}$/i.test(hex ?? '')) {
    throw new Error(`Invalid role color "${hex}" in data/game.json. Use a hex color like "#F1C40F".`);
  }
  return Number.parseInt(hex.slice(1), 16);
}

function buildChannelOverwrites(def, { everyone, moderator, botMember }) {
  const modAllow = [
    P.ViewChannel,
    P.SendMessages,
    P.ReadMessageHistory,
    P.EmbedLinks,
    P.AttachFiles,
    P.ManageMessages,
  ];

  if (def.mode === 'staff') {
    return [
      overwrite(everyone.id, OverwriteType.Role, { deny: [P.ViewChannel] }),
      overwrite(moderator.id, OverwriteType.Role, { allow: modAllow }),
      overwrite(botMember.id, OverwriteType.Member, { allow: modAllow }),
    ];
  }

  if (def.mode === 'read-only') {
    return [
      overwrite(everyone.id, OverwriteType.Role, {
        allow: [P.ViewChannel, P.ReadMessageHistory, P.AddReactions],
        deny: [
          P.SendMessages,
          P.CreatePublicThreads,
          P.CreatePrivateThreads,
          P.SendMessagesInThreads,
        ],
      }),
      overwrite(moderator.id, OverwriteType.Role, { allow: modAllow }),
    ];
  }

  if (def.mode === 'open') {
    return [
      overwrite(everyone.id, OverwriteType.Role, {
        allow: [
          P.ViewChannel,
          P.SendMessages,
          P.EmbedLinks,
          P.AttachFiles,
          P.AddReactions,
          P.ReadMessageHistory,
          P.UseExternalEmojis,
          P.CreatePublicThreads,
          P.SendMessagesInThreads,
        ],
      }),
    ];
  }

  throw new Error(`Unknown channel mode "${def.mode}" for #${def.name} in data/game.json.`);
}

function hasSetupMarker(message, marker, botId) {
  if (botId && message.author?.id !== botId) return false;
  return message.embeds?.some((embed) => {
    const footer = embed.footer?.text ?? '';
    return footer === marker || footer.startsWith(`${marker} `);
  }) ?? false;
}

/**
 * Finds a bot setup message by its footer marker, first in the pinned messages
 * and then among the last 50 messages in the channel.
 */
export async function findSetupMessage(channel, key) {
  const marker = `${SETUP_FOOTER_PREFIX}${key}`;
  const botId = channel.client?.user?.id;
  let existing = null;

  try {
    const pinned = await channel.messages.fetchPinned();
    existing = pinned.find((message) => hasSetupMarker(message, marker, botId)) ?? null;
  } catch (error) {
    console.warn(`Could not read pinned messages in #${channel.name}: ${error.message ?? error}`);
  }

  if (!existing) {
    try {
      const recent = await channel.messages.fetch({ limit: 50 });
      existing = recent.find((message) => hasSetupMarker(message, marker, botId)) ?? null;
    } catch (error) {
      console.warn(`Could not read recent messages in #${channel.name}: ${error.message ?? error}`);
    }
  }

  return existing;
}

/**
 * Posts a setup message unless a bot message with the same footer marker is
 * already pinned or among the last 50 messages in the channel.
 */
export async function ensureSetupMessage(channel, key, payload, { pin = true } = {}) {
  const existing = await findSetupMessage(channel, key);

  if (existing) {
    return {
      status: 'skipped',
      messageId: existing.id,
      pinned: Boolean(existing.pinned),
      note: null,
    };
  }

  const sent = await channel.send(payload);
  let pinned = false;
  let note = null;
  if (pin) {
    try {
      await sent.pin('Kick Rocks! setup');
      pinned = true;
    } catch (error) {
      note = `Could not pin ${key} in #${channel.name}: ${error.message ?? error}`;
    }
  }

  return { status: 'posted', messageId: sent.id, pinned, note };
}

/**
 * Creates missing roles and channels, then posts and pins the setup messages.
 * Existing roles, channels and marked bot messages are skipped, so it is safe
 * to run again.
 */
export async function setupGuild(guild) {
  const summary = {
    guildId: guild.id,
    guildName: guild.name,
    roles: { created: [], skipped: [] },
    channels: { created: [], skipped: [], unavailable: [] },
    messages: [],
    welcomeCleanup: { removed: false, channelName: null, note: null },
    warnings: [],
  };

  await Promise.all([guild.roles.fetch(), guild.channels.fetch()]);

  const me =
    guild.members.me ?? (await guild.members.fetch(guild.client.user.id).catch(() => null));
  if (!me) {
    throw new Error('The bot could not find its own server member. Re-invite the bot and try again.');
  }
  if (!me.permissions.has(PermissionFlagsBits.Administrator)) {
    throw new Error(
      'The bot needs the Administrator permission to run setup. Re-invite the bot with Administrator.',
    );
  }

  // 1. Roles. Existing roles are reused by name.
  const rolesByKey = {};
  for (const def of game.discord.roles) {
    const existing = guild.roles.cache.find(
      (role) => role.name.toLowerCase() === def.name.toLowerCase(),
    );
    if (existing) {
      summary.roles.skipped.push(def.name);
      rolesByKey[def.key] = existing;
      continue;
    }

    const options = {
      name: def.name,
      colors: { primaryColor: parseHexColor(def.color) },
      hoist: Boolean(def.hoist),
      mentionable: Boolean(def.mentionable),
      reason: 'Kick Rocks! bot setup',
    };
    if (Array.isArray(def.permissions) && def.permissions.length > 0) {
      options.permissions = def.permissions.reduce((bits, name) => {
        const flag = PermissionFlagsBits[name];
        if (flag === undefined) {
          throw new Error(`Unknown role permission "${name}" in data/game.json.`);
        }
        return bits | flag;
      }, 0n);
    }

    const created = await guild.roles.create(options);
    summary.roles.created.push(def.name);
    rolesByKey[def.key] = created;
  }

  const moderatorRole = rolesByKey.moderator;
  if (!moderatorRole) {
    throw new Error('The Moderator role could not be created or found.');
  }

  // 2. Channels. Existing channels are reused by name. New channels get
  // explicit permissions: open, read-only (staff can post), or staff-only.
  const channelsByKey = {};
  for (const [index, def] of game.discord.channels.entries()) {
    const matches = guild.channels.cache.filter(
      (channel) => channel.name?.toLowerCase() === def.name.toLowerCase(),
    );
    const existing = matches.find((channel) => isTextChannel(channel)) ?? matches.first();
    if (existing) {
      summary.channels.skipped.push(`#${def.name}`);
      if (isTextChannel(existing)) {
        channelsByKey[def.key] = existing;
      } else {
        summary.channels.unavailable.push(`#${def.name}`);
        summary.warnings.push(
          `#${def.name} already exists but is not a text channel. The bot skipped it and could not post there.`,
        );
      }
      continue;
    }

    // Use the plan order as the starting position, so #welcome lands at the
    // top and #commands lands next to #general.
    const created = await guild.channels.create({
      name: def.name,
      type: ChannelType.GuildText,
      topic: def.topic,
      position: index,
      permissionOverwrites: buildChannelOverwrites(def, {
        everyone: guild.roles.everyone,
        moderator: moderatorRole,
        botMember: me,
      }),
      reason: 'Kick Rocks! bot setup',
    });
    summary.channels.created.push(`#${def.name}`);
    channelsByKey[def.key] = created;
  }

  // 3. Pinned setup messages. Existing marked messages are skipped.
  const plan = buildSetupMessagePlan({ mentions: channelsByKey });
  for (const item of plan) {
    const channel = channelsByKey[item.channelKey];
    if (!channel) {
      summary.messages.push({
        key: item.key,
        channelKey: item.channelKey,
        channelName: null,
        status: 'skipped',
        pinned: false,
        note: 'channel unavailable',
      });
      continue;
    }

    try {
      const result = await ensureSetupMessage(channel, item.key, item.payload);
      summary.messages.push({
        key: item.key,
        channelKey: item.channelKey,
        channelName: channel.name,
        ...result,
      });
      if (result.note) summary.warnings.push(result.note);
    } catch (error) {
      const message = error.message ?? String(error);
      summary.messages.push({
        key: item.key,
        channelKey: item.channelKey,
        channelName: channel.name,
        status: 'failed',
        pinned: false,
        note: message,
      });
      summary.warnings.push(`Could not post ${item.key} in #${channel.name}: ${message}`);
    }
  }

  // 4. The welcome message now lives in #welcome. Remove the old one from
  // #general if it is still there, so the move is safe on an existing server.
  const oldWelcomeChannel = channelsByKey.general;
  if (oldWelcomeChannel) {
    summary.welcomeCleanup.channelName = oldWelcomeChannel.name;
    const oldWelcome = await findSetupMessage(oldWelcomeChannel, 'welcome');
    if (oldWelcome) {
      try {
        await oldWelcome.delete();
        summary.welcomeCleanup.removed = true;
      } catch (error) {
        summary.welcomeCleanup.note = `Could not remove the old welcome message from #${oldWelcomeChannel.name}: ${error.message ?? error}`;
        summary.warnings.push(summary.welcomeCleanup.note);
      }
    }
  }

  return summary;
}

function listOrNone(items) {
  return items.length > 0 ? items.join(', ') : 'none';
}

export function formatSetupSummary(summary) {
  const lines = [];
  lines.push(`Kick Rocks! setup finished for ${summary.guildName} (${summary.guildId}).`);
  lines.push('');
  lines.push(`Roles created: ${listOrNone(summary.roles.created)}`);
  lines.push(`Roles skipped (already existed): ${listOrNone(summary.roles.skipped)}`);
  lines.push(`Channels created: ${listOrNone(summary.channels.created)}`);
  lines.push(`Channels skipped (already existed): ${listOrNone(summary.channels.skipped)}`);
  if (summary.channels.unavailable.length > 0) {
    lines.push(`Channels not usable: ${listOrNone(summary.channels.unavailable)}`);
  }
  if (summary.welcomeCleanup?.removed) {
    lines.push(`Old welcome message removed from #${summary.welcomeCleanup.channelName}.`);
  }
  lines.push('Bot messages:');
  for (const message of summary.messages) {
    const where = message.channelName ? `#${message.channelName}` : message.channelKey;
    const label = `${where} [${message.key}]`;
    if (message.status === 'posted') {
      lines.push(`  - posted${message.pinned ? ' and pinned' : ''}: ${label}`);
    } else if (message.status === 'skipped') {
      lines.push(
        `  - skipped (already exists): ${label}${message.note ? ` (${message.note})` : ''}`,
      );
    } else {
      lines.push(`  - failed: ${label}${message.note ? ` (${message.note})` : ''}`);
    }
  }
  if (summary.warnings.length > 0) {
    lines.push('');
    lines.push('Warnings:');
    for (const warning of summary.warnings) lines.push(`  - ${warning}`);
  }
  lines.push('');
  lines.push('Next: run "npm start" to start the bot. Setup and bot start both register the slash commands.');
  return lines.join('\n');
}
