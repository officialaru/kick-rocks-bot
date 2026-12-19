import {
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { game } from './gameData.js';
import {
  buildFaqListPayload,
  buildFaqTopicPayload,
  buildLinksPayload,
  buildTopicPayload,
  isKnownFaqTopic,
} from './content.js';
import {
  buildWarningLogEmbed,
  buildWarningRemovedLogEmbed,
  isModerator,
  sendModLog,
  truncate,
} from './moderation.js';

function ephemeral(content) {
  return { content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } };
}

function formatDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'unknown time';
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function baseCommand(name, description) {
  return new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    .setDMPermission(false);
}

function modCommand(name, description) {
  return baseCommand(name, description).setDefaultMemberPermissions(
    PermissionFlagsBits.ModerateMembers,
  );
}

async function requireModerator(interaction) {
  if (!interaction.inGuild() || !interaction.guild) {
    await interaction.reply(ephemeral('Only moderators can use this command.'));
    return null;
  }
  const member = await interaction.guild.members
    .fetch(interaction.user.id)
    .catch(() => interaction.member);
  if (!isModerator(member)) {
    await interaction.reply(ephemeral('Only moderators can use this command.'));
    return null;
  }
  return member;
}

async function fetchTargetMember(interaction, user) {
  return interaction.guild.members.fetch(user.id).catch(() => null);
}

const FACT_COMMANDS = [
  {
    name: 'howtoplay',
    description: 'Learn how to play Kick Rocks!.',
    topic: 'how-to-play',
  },
  {
    name: 'prices',
    description: 'See Kick Rocks! prices in Robux.',
    topic: 'prices',
  },
  {
    name: 'rebirth',
    description: 'See how rebirth works and the Kick Power needed.',
    topic: 'rebirth',
  },
  {
    name: 'spin',
    description: 'See how the daily wheel spin works, with prizes and odds.',
    topic: 'daily-spin',
  },
  {
    name: 'vip',
    description: 'See the V.I.P. pass price and where the VIP tag shows.',
    topic: 'vip',
  },
  {
    name: 'prefixes',
    description: 'See how [DEV], [TESTER], and [VIP] prefixes work.',
    topic: 'prefixes',
  },
  {
    name: 'status',
    description: 'See if Kick Rocks! is published and the latest saved build.',
    topic: 'release-status',
  },
];

const factCommands = FACT_COMMANDS.map(({ name, description, topic }) => ({
  name,
  data: baseCommand(name, description),
  async execute(interaction) {
    await interaction.reply(buildTopicPayload(topic));
  },
}));

const faqCommand = {
  name: 'faq',
  data: baseCommand('faq', 'Get a quick answer from the Kick Rocks! FAQ.').addStringOption(
    (option) =>
      option
        .setName('topic')
        .setDescription('Pick a topic. Leave empty to list all topics.')
        .setRequired(false)
        .addChoices(
          ...game.faqTopics.map((topic) => ({
            name: topic.label.slice(0, 100),
            value: topic.key.slice(0, 100),
          })),
        ),
  ),
  async execute(interaction) {
    const topic = interaction.options.getString('topic');
    if (topic && isKnownFaqTopic(topic)) {
      await interaction.reply(buildFaqTopicPayload(topic));
      return;
    }
    await interaction.reply(buildFaqListPayload());
  },
};

const linksCommand = {
  name: 'links',
  data: baseCommand('links', 'Get the Kick Rocks! group and Discord links.'),
  async execute(interaction) {
    await interaction.reply(buildLinksPayload());
  },
};

const warnCommand = {
  name: 'warn',
  data: modCommand('warn', 'Give a member a warning. Staff only.')
    .addUserOption((option) =>
      option.setName('user').setDescription('The member to warn.').setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName('reason')
        .setDescription('Why this member is getting a warning.')
        .setRequired(true)
        .setMaxLength(500),
    ),
  async execute(interaction, ctx) {
    const moderator = await requireModerator(interaction);
    if (!moderator) return;

    const user = interaction.options.getUser('user', true);
    const reason = interaction.options.getString('reason', true).trim();
    if (!reason) {
      await interaction.reply(ephemeral('Give a reason for the warning.'));
      return;
    }

    const target = await fetchTargetMember(interaction, user);
    if (!target) {
      await interaction.reply(ephemeral('That user is not in this server.'));
      return;
    }
    if (target.id === interaction.user.id) {
      await interaction.reply(ephemeral('You cannot warn yourself.'));
      return;
    }
    if (target.user.bot) {
      await interaction.reply(ephemeral('Bots cannot be warned.'));
      return;
    }
    if (isModerator(target)) {
      await interaction.reply(ephemeral('You can only warn members who are not staff.'));
      return;
    }

    let warning;
    try {
      warning = await ctx.warningStore.addWarning({
        guildId: interaction.guildId,
        userId: target.id,
        moderatorId: moderator.id,
        reason,
        source: 'manual',
      });
    } catch (error) {
      console.error('Could not save warning:', error);
      await interaction.reply(ephemeral('I could not save that warning. Check the bot logs.'));
      return;
    }

    const logged = await sendModLog(interaction.guild, {
      embeds: [buildWarningLogEmbed(warning)],
      allowedMentions: { parse: [] },
    });

    const logLine = logged
      ? 'It was logged in the mod channel.'
      : `#${game.discord.modLogChannel} was not found or could not be reached, so the warning was not logged there.`;
    await interaction.reply(
      ephemeral(`Warning \`${warning.id}\` saved for <@${target.id}>. ${logLine}`),
    );
  },
};

const warningsCommand = {
  name: 'warnings',
  data: modCommand('warnings', 'List warnings for a member. Staff only.').addUserOption((option) =>
    option.setName('user').setDescription('The member to check.').setRequired(true),
  ),
  async execute(interaction, ctx) {
    const moderator = await requireModerator(interaction);
    if (!moderator) return;

    const user = interaction.options.getUser('user', true);
    let warnings;
    try {
      warnings = await ctx.warningStore.getWarnings(interaction.guildId, user.id);
    } catch (error) {
      console.error('Could not read warnings:', error);
      await interaction.reply(ephemeral('I could not read the warnings. Check the bot logs.'));
      return;
    }

    if (warnings.length === 0) {
      await interaction.reply(ephemeral(`No warnings for <@${user.id}>.`));
      return;
    }

    const shown = warnings.slice(0, 8);
    const lines = shown.map((warning) => {
      const source = warning.source === 'automod' ? 'auto-mod' : `<@${warning.moderatorId}>`;
      return `\`${warning.id}\` • ${formatDate(warning.createdAt)} • ${source} — ${truncate(warning.reason, 220)}`;
    });
    const embed = new EmbedBuilder()
      .setColor(0xe74c3c)
      .setTitle(`Warnings for ${user.username}`.slice(0, 256))
      .setDescription(lines.join('\n'))
      .setFooter({
        text:
          warnings.length > shown.length
            ? `Showing newest ${shown.length} of ${warnings.length} warnings.`
            : `${warnings.length} warning${warnings.length === 1 ? '' : 's'}.`,
      });

    await interaction.reply({
      embeds: [embed],
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  },
};

const delwarnCommand = {
  name: 'delwarn',
  data: modCommand('delwarn', 'Remove a warning by ID. Staff only.')
    .addUserOption((option) =>
      option
        .setName('user')
        .setDescription('The member who has the warning.')
        .setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName('warning_id')
        .setDescription('The warning ID to remove.')
        .setRequired(true)
        .setMaxLength(20),
    ),
  async execute(interaction, ctx) {
    const moderator = await requireModerator(interaction);
    if (!moderator) return;

    const user = interaction.options.getUser('user', true);
    const warningId = interaction.options
      .getString('warning_id', true)
      .trim()
      .replace(/^[`#]+|[`#]+$/g, '');
    if (!warningId) {
      await interaction.reply(ephemeral('Give the warning ID to remove.'));
      return;
    }

    let removed;
    try {
      removed = await ctx.warningStore.removeWarning(
        interaction.guildId,
        user.id,
        warningId,
      );
    } catch (error) {
      console.error('Could not remove warning:', error);
      await interaction.reply(ephemeral('I could not remove that warning. Check the bot logs.'));
      return;
    }

    if (!removed) {
      await interaction.reply(
        ephemeral(`No warning \`${truncate(warningId, 32)}\` was found for <@${user.id}>.`),
      );
      return;
    }

    const logged = await sendModLog(interaction.guild, {
      embeds: [buildWarningRemovedLogEmbed(removed, moderator.id)],
      allowedMentions: { parse: [] },
    });

    const logLine = logged
      ? 'It was logged in the mod channel.'
      : `#${game.discord.modLogChannel} was not found or could not be reached, so the removal was not logged there.`;
    await interaction.reply(
      ephemeral(`Warning \`${removed.id}\` removed for <@${user.id}>. ${logLine}`),
    );
  },
};

export const commands = [
  ...factCommands,
  faqCommand,
  linksCommand,
  warnCommand,
  warningsCommand,
  delwarnCommand,
];

export const commandMap = new Map(commands.map((command) => [command.name, command]));
