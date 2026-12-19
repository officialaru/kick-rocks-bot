import { Routes } from 'discord.js';
import { commands } from './commands.js';

export function getCommandData() {
  return commands.map((command) => command.data.toJSON());
}

/**
 * Registers slash commands on one server. Guild commands show up right away.
 */
export async function registerCommands(client, guildId) {
  const result = await client.rest.put(
    Routes.applicationGuildCommands(client.user.id, guildId),
    { body: getCommandData() },
  );
  return Array.isArray(result) ? result.length : 0;
}
