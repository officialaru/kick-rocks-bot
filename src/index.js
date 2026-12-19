import { createBotClient } from './client.js';
import { getGuildId, getTokenOrExit } from './gameData.js';

const token = getTokenOrExit();
const client = createBotClient();

console.log(`Starting Kick Rocks! bot for server ${getGuildId()}...`);

client.login(token).catch((error) => {
  console.error(
    'Could not log in to Discord. Check DISCORD_TOKEN. If Discord rejects the bot, also check that the Message Content Intent is enabled in the Developer Portal.',
    error.message ?? error,
  );
  process.exit(1);
});
