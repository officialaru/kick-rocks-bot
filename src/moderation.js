import { ChannelType, EmbedBuilder, PermissionFlagsBits } from 'discord.js';
import { game, getGuildId } from './gameData.js';

const MOD_LOG_COLOR = 0xe74c3c;

const blockedLinkRules = game.moderation.blockedLinks.map((rule) => ({
  ...rule,
  regex: new RegExp(rule.pattern, 'i'),
}));

const bypassRoleNames = game.moderation.staffBypassRoles.map((name) => name.toLowerCase());
const moderatorRoleDef = game.discord.roles.find((role) => role.key === 'moderator');

export function truncate(text, max = 1024) {
  const value = String(text ?? '');
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1))}…`;
}

export function isTextChannel(channel) {
  return (
    channel?.type === ChannelType.GuildText ||
    channel?.type === ChannelType.GuildAnnouncement
  );
}

function hasAnyRole(member, names) {
  const cache = member?.roles?.cache;
  if (!cache) return false;
  return names.some((name) =>
    cache.some((role) => role.name?.toLowerCase() === name.toLowerCase()),
  );
}

function hasPermission(member, flag) {
  return typeof member?.permissions?.has === 'function' && member.permissions.has(flag);
}

/**
 * A member counts as a moderator when they have Administrator, the Moderator
 * role, or a permission that staff use (Moderate Members or Manage Messages).
 */
export function isModerator(member) {
  if (!member) return false;
  if (hasPermission(member, PermissionFlagsBits.Administrator)) return true;
  if (hasAnyRole(member, bypassRoleNames)) return true;
  return (
    hasPermission(member, PermissionFlagsBits.ModerateMembers) ||
    hasPermission(member, PermissionFlagsBits.ManageMessages)
  );
}

/**
 * Returns the first blocked link found in a message, or null.
 * Rules come from data/game.json -> moderation.blockedLinks.
 */
export function findBlockedLink(content) {
  if (typeof content !== 'string' || content.length === 0) return null;

  // Discord clients wrap links in angle brackets to hide embeds: <https://...>
  const normalized = content.replace(/<([^<>]+)>/g, '$1');

  for (const rule of blockedLinkRules) {
    const match = rule.regex.exec(normalized);
    if (match) {
      return {
        type: rule.type,
        label: rule.label,
        reason: rule.reason,
        match: match[0],
      };
    }
  }
  return null;
}

export function getModLogChannel(guild) {
  const name = game.discord.modLogChannel.toLowerCase();
  const channel = guild?.channels?.cache?.find(
    (item) => item.name?.toLowerCase() === name && isTextChannel(item),
  );
  return channel ?? null;
}

function describePayload(payload) {
  try {
    const summary = {
      content: payload?.content,
      embeds: payload?.embeds?.map((embed) =>
        typeof embed.toJSON === 'function' ? embed.toJSON() : embed,
      ),
    };
    return truncate(JSON.stringify(summary), 1500);
  } catch {
    return '[unprintable log payload]';
  }
}

/**
 * Sends a log entry to the private mod channel. Returns false and prints the
 * entry to the console when the channel is missing or the send fails.
 */
export async function sendModLog(guild, payload) {
  const channel = getModLogChannel(guild);
  if (!channel) {
    console.warn(
      `[mod-log] #${game.discord.modLogChannel} was not found. Log entry: ${describePayload(payload)}`,
    );
    return false;
  }
  try {
    await channel.send(payload);
    return true;
  } catch (error) {
    console.error(`[mod-log] Could not send a log to #${game.discord.modLogChannel}:`, error);
    console.warn(`[mod-log] Unsent log entry: ${describePayload(payload)}`);
    return false;
  }
}

function userField(userId) {
  return `<@${userId}> (\`${userId}\`)`;
}

export function buildWarningLogEmbed(warning) {
  const auto = warning.source === 'automod';
  return new EmbedBuilder()
    .setColor(MOD_LOG_COLOR)
    .setTitle(auto ? 'Auto-mod warning' : 'Member warned')
    .addFields(
      { name: 'Member', value: userField(warning.userId), inline: true },
      { name: 'Warning ID', value: `\`${warning.id}\``, inline: true },
      {
        name: 'Moderator',
        value: auto ? 'Auto-mod' : `<@${warning.moderatorId}>`,
        inline: true,
      },
      { name: 'Reason', value: truncate(warning.reason, 1024), inline: false },
    )
    .setTimestamp(new Date(warning.createdAt));
}

export function buildWarningRemovedLogEmbed(removed, removedById) {
  return new EmbedBuilder()
    .setColor(0x95a5a6)
    .setTitle('Warning removed')
    .addFields(
      { name: 'Member', value: userField(removed.userId), inline: true },
      { name: 'Warning ID', value: `\`${removed.id}\``, inline: true },
      { name: 'Removed by', value: `<@${removedById}>`, inline: true },
      { name: 'Original reason', value: truncate(removed.reason, 1024), inline: false },
      {
        name: 'Original source',
        value: removed.source === 'automod' ? 'Auto-mod' : `<@${removed.moderatorId}>`,
        inline: false,
      },
    )
    .setTimestamp();
}

export function buildAutoModLogEmbed({ warning, hit, message, deleted }) {
  return buildWarningLogEmbed(warning)
    .setTitle('Auto-mod: blocked link')
    .addFields(
      { name: 'Link type', value: truncate(hit.label, 1024), inline: true },
      {
        name: 'Message deleted',
        value: deleted ? 'Yes' : 'No. Check the bot permissions.',
        inline: true,
      },
      { name: 'Channel', value: `<#${message.channelId}>`, inline: true },
      {
        name: 'Message text',
        value: truncate(message.content || '_(no text)_', 1024),
        inline: false,
      },
    );
}

export function buildReportLogEmbed({ reporter, where, details }) {
  return new EmbedBuilder()
    .setColor(0x3498db)
    .setTitle('New report')
    .addFields(
      {
        name: 'Reporter',
        value: `<@${reporter.id}> (${reporter.tag ?? reporter.username ?? 'unknown'})`,
        inline: false,
      },
      { name: 'Where', value: truncate(where || 'Not given.', 1024), inline: false },
      { name: 'What happened', value: truncate(details, 1024), inline: false },
    )
    .setTimestamp();
}

/**
 * Deletes a blocked invite or scam link, records an auto-mod warning, logs it
 * to the mod channel, and leaves a short notice that deletes itself.
 * Staff and bots are skipped. Only the configured server is moderated.
 */
export async function handleAutoModMessage(message, store, { guildId = getGuildId() } = {}) {
  if (!message?.guild || !message.author || message.author.bot) return null;
  if (message.guild.id !== guildId) return null;

  const hit = findBlockedLink(message.content);
  if (!hit) return null;

  const member =
    message.member ??
    (await message.guild.members.fetch(message.author.id).catch(() => null));
  if (isModerator(member)) return null;

  let deleted = false;
  try {
    await message.delete();
    deleted = true;
  } catch (error) {
    console.error('Auto-mod could not delete a message:', error);
  }

  let warning;
  try {
    warning = await store.addWarning({
      guildId: message.guild.id,
      userId: message.author.id,
      moderatorId: message.client.user.id,
      reason: hit.reason,
      source: 'automod',
    });
  } catch (error) {
    console.error('Auto-mod could not save a warning:', error);
    warning = {
      id: 'not-saved',
      guildId: message.guild.id,
      userId: message.author.id,
      moderatorId: message.client.user.id,
      reason: hit.reason,
      source: 'automod',
      createdAt: new Date().toISOString(),
    };
  }

  await sendModLog(message.guild, {
    embeds: [buildAutoModLogEmbed({ warning, hit, message, deleted })],
    allowedMentions: { parse: [] },
  });

  if (deleted && typeof message.channel?.send === 'function') {
    const subject = hit.type === 'invite' ? 'Invite links are' : 'Scam links are';
    try {
      const notice = await message.channel.send({
        content: `${subject} not allowed here. The bot removed that link and logged it for moderators.`,
        allowedMentions: { parse: [] },
      });
      setTimeout(() => {
        notice.delete().catch(() => {});
      }, 8000).unref?.();
    } catch (error) {
      console.error('Auto-mod could not send a channel notice:', error);
    }
  }

  return { hit, warning, deleted };
}

export { moderatorRoleDef };
