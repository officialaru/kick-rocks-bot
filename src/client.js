import { Client, Events, GatewayIntentBits } from 'discord.js';
import { getGuildId } from './gameData.js';
import { createInteractionHandler } from './interactions.js';
import { registerCommands } from './deploy-commands.js';
import { handleAutoModMessage } from './moderation.js';
import { warningStore } from './warnings.js';

/**
 * Gateway intents used:
 * - Guilds: slash commands, channels, roles
 * - GuildMessages: read new messages for auto-mod
 * - MessageContent: read message text for invite and scam link checks (privileged)
 *
 * GuildMembers is not needed. The bot does not scan the member list.
 */
export function createBotClient({ store = warningStore } = {}) {
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
  });

  const onInteraction = createInteractionHandler({ warningStore: store });

  client.on(Events.InteractionCreate, (interaction) => {
    void onInteraction(interaction);
  });

  client.on(Events.MessageCreate, (message) => {
    void handleAutoModMessage(message, store).catch((error) => {
      console.error('Auto-mod failed:', error);
    });
  });

  client.once(Events.ClientReady, async (readyClient) => {
    const guildId = getGuildId();
    console.log(`Logged in as ${readyClient.user.tag}.`);
    try {
      const count = await registerCommands(readyClient, guildId);
      console.log(`Registered ${count} slash commands in server ${guildId}.`);
    } catch (error) {
      console.error(
        `Could not register slash commands in server ${guildId}. Check that the bot is in that server.`,
        error,
      );
    }
  });

  client.on(Events.Error, (error) => {
    console.error('Discord client error:', error);
  });

  client.on(Events.Warn, (message) => {
    console.warn('Discord client warning:', message);
  });

  return client;
}
