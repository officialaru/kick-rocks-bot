import { Client, Events, GatewayIntentBits } from 'discord.js';
import { getGuildId, getTokenOrExit } from './gameData.js';
import { registerCommands } from './deploy-commands.js';
import { formatSetupSummary, setupGuild } from './setup.js';

const token = getTokenOrExit();
const guildId = getGuildId();
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, async () => {
  let exitCode = 0;
  try {
    const guild = await client.guilds.fetch(guildId);
    await guild.fetch();

    const summary = await setupGuild(guild);
    console.log(formatSetupSummary(summary));

    const count = await registerCommands(client, guildId);
    console.log(`Slash commands registered in server ${guildId}: ${count}`);

    if (
      summary.messages.some((message) => message.status === 'failed') ||
      summary.channels.unavailable.length > 0
    ) {
      exitCode = 1;
      console.error('Setup finished with problems. Read the warnings above.');
    }
  } catch (error) {
    exitCode = 1;
    const hint = [50001, 10004].includes(error.code)
      ? ` Check that the bot is in server ${guildId} and that DISCORD_GUILD_ID is correct.`
      : '';
    console.error(`Setup failed: ${error.message ?? error}.${hint}`);
  } finally {
    await client.destroy();
    process.exitCode = exitCode;
  }
});

client.login(token).catch((error) => {
  console.error('Could not log in to Discord. Check DISCORD_TOKEN.', error.message ?? error);
  process.exit(1);
});
