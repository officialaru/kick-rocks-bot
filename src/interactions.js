import {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { game } from './gameData.js';
import {
  REPORT_BUTTON_ID,
  REPORT_MODAL_ID,
  ROLE_BUTTON_PREFIX,
} from './content.js';
import { buildReportLogEmbed, getModLogChannel } from './moderation.js';
import { commandMap } from './commands.js';

function ephemeral(content) {
  return { content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } };
}

function inGuild(interaction) {
  return Boolean(interaction.inGuild() && interaction.guild);
}

async function handleRoleToggle(interaction) {
  if (!inGuild(interaction)) {
    await interaction.reply(ephemeral('Role buttons only work inside the Kick Rocks! server.'));
    return;
  }

  const roleDef = game.discord.roles.find(
    (role) =>
      role.selfAssignable && interaction.customId === `${ROLE_BUTTON_PREFIX}${role.key}`,
  );
  if (!roleDef) {
    await interaction.reply(
      ephemeral('That role button is not set up anymore. Ask a moderator to run setup again.'),
    );
    return;
  }

  const guild = interaction.guild;
  const [member, me] = await Promise.all([
    guild.members.fetch(interaction.user.id).catch(() => null),
    guild.members.me
      ? Promise.resolve(guild.members.me)
      : guild.members.fetch(guild.client.user.id).catch(() => null),
  ]);
  const role = guild.roles.cache.find(
    (item) => item.name.toLowerCase() === roleDef.name.toLowerCase(),
  );

  if (!member || !role) {
    await interaction.reply(
      ephemeral(
        `The **${roleDef.pingLabel}** role is not set up. Ask a moderator to run setup again.`,
      ),
    );
    return;
  }

  if (!me || role.position >= me.roles.highest.position) {
    await interaction.reply(
      ephemeral(
        `I cannot assign the **${roleDef.pingLabel}** role yet. A moderator needs to move my bot role above it.`,
      ),
    );
    return;
  }

  try {
    if (member.roles.cache.has(role.id)) {
      await member.roles.remove(role, 'Self-assigned ping role removed');
      await interaction.reply(ephemeral(`Removed the **${roleDef.pingLabel}** ping role.`));
    } else {
      await member.roles.add(role, 'Self-assigned ping role added');
      await interaction.reply(
        ephemeral(`Added the **${roleDef.pingLabel}** ping role. You will get pinged for it.`),
      );
    }
  } catch (error) {
    console.error('Role button failed:', error);
    await interaction.reply(
      ephemeral('I could not update that role. Check that my bot role is above it.'),
    );
  }
}

async function handleReportOpen(interaction) {
  if (!inGuild(interaction)) {
    await interaction.reply(ephemeral('Reports only work inside the Kick Rocks! server.'));
    return;
  }

  const detailsInput = new TextInputBuilder()
    .setCustomId('details')
    .setLabel('What happened?')
    .setStyle(TextInputStyle.Paragraph)
    .setPlaceholder('Tell us what happened. Add names, dates, or channel names if useful.')
    .setMinLength(10)
    .setMaxLength(1000)
    .setRequired(true);

  const whereInput = new TextInputBuilder()
    .setCustomId('where')
    .setLabel('Where did it happen? (optional)')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('For example: #bugs, #general, or in the game')
    .setMaxLength(100)
    .setRequired(false);

  const modal = new ModalBuilder()
    .setCustomId(REPORT_MODAL_ID)
    .setTitle('Report a problem')
    .addComponents(
      new ActionRowBuilder().addComponents(detailsInput),
      new ActionRowBuilder().addComponents(whereInput),
    );

  await interaction.showModal(modal);
}

async function handleReportSubmit(interaction) {
  if (!inGuild(interaction)) {
    await interaction.reply(ephemeral('Reports only work inside the Kick Rocks! server.'));
    return;
  }

  const guild = interaction.guild;
  const details = interaction.fields.getTextInputValue('details').trim();
  let where = '';
  try {
    where = interaction.fields.getTextInputValue('where').trim();
  } catch {
    // "where" is optional. Treat a missing field as left blank.
    where = '';
  }
  const modChannel = getModLogChannel(guild);
  const moderatorRole = guild.roles.cache.find(
    (role) => role.name.toLowerCase() === 'moderator',
  );

  if (!modChannel || !moderatorRole) {
    console.error(
      `Report could not be sent: ${!modChannel ? 'mod-log channel missing' : 'Moderator role missing'}.`,
    );
    await interaction.reply(
      ephemeral(
        'I could not send your report because the staff setup is incomplete. Please tell a moderator directly.',
      ),
    );
    return;
  }

  try {
    await modChannel.send({
      content: `<@&${moderatorRole.id}> new report from <@${interaction.user.id}>`,
      embeds: [buildReportLogEmbed({ reporter: interaction.user, where, details })],
      allowedMentions: { roles: [moderatorRole.id] },
    });
  } catch (error) {
    console.error('Could not send a report to the mod channel:', error);
    await interaction.reply(
      ephemeral('I could not send your report right now. Please tell a moderator directly.'),
    );
    return;
  }

  await interaction.reply(ephemeral('Thanks. Your report was sent to the moderators.'));
}

export function createInteractionHandler({ warningStore }) {
  return async function handleInteraction(interaction) {
    try {
      if (interaction.isChatInputCommand()) {
        if (!inGuild(interaction)) {
          await interaction.reply(
            ephemeral('This command only works in the Kick Rocks! server.'),
          );
          return;
        }
        const command = commandMap.get(interaction.commandName);
        if (!command) return;
        await command.execute(interaction, { warningStore });
        return;
      }

      if (interaction.isButton()) {
        if (interaction.customId === REPORT_BUTTON_ID) {
          await handleReportOpen(interaction);
        } else if (interaction.customId.startsWith(ROLE_BUTTON_PREFIX)) {
          await handleRoleToggle(interaction);
        }
        return;
      }

      if (interaction.isModalSubmit() && interaction.customId === REPORT_MODAL_ID) {
        await handleReportSubmit(interaction);
      }
    } catch (error) {
      console.error('Interaction failed:', error);
      try {
        if (interaction.isRepliable()) {
          const payload = ephemeral('Something went wrong. Please try again in a moment.');
          if (interaction.replied || interaction.deferred) {
            await interaction.followUp(payload);
          } else {
            await interaction.reply(payload);
          }
        }
      } catch (replyError) {
        console.error('Could not send an error reply:', replyError);
      }
    }
  };
}
